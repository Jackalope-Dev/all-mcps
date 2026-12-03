import { getCloudflareContext } from '@opennextjs/cloudflare';
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
} from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import { NextResponse } from 'next/server';
import {
  autoDecisions,
  listingSignals,
  reports,
  serverHealthChecks,
  servers,
  stdioVerifications,
} from '../../../../db/schema';
import {
  decideIngestPromote,
  decideSubmission,
  GATE_EVIDENCE_COLUMNS,
  gateEvidenceFromRow,
  getGateModes,
  markActed,
  PENDING_GATES,
  recordDecision,
  submitterSignals,
} from '../../../../lib/autoDecision';
import { isCronAuthorized } from '../../../../lib/cronAuth';
import { getGithubToken } from '../../../../lib/githubAuth';
import { assessInstallRisk } from '../../../../lib/installRisk';
import {
  approvePendingListing,
  rejectPendingListing,
} from '../../../../lib/listingApproval';
import { refreshListingPageInBackground } from '../../../../lib/listingPageRefresh';
import {
  reviewColumns,
  toolNamesFromJson,
  triageListing,
  triageReadme,
  triageSiteText,
} from '../../../../lib/listingReview';
import {
  bareName,
  checkRegistry,
  npmPackageFor,
} from '../../../../lib/packageRegistry';
import {
  checkRepo,
  isRepoGoneConfirmed,
  REPO_GONE_CONFIRM_MS,
  type RepoStatus,
} from '../../../../lib/repoCheck';
import { githubRepoSlug, isPackageRepoMismatch } from '../../../../lib/repoUrl';
import {
  hasStrongPoisoning,
  type PoisoningFinding,
} from '../../../../lib/securityProfile';
import { upsertSignals } from '../../../../lib/signalStore';
import {
  assessStaleness,
  downFromHistory,
  evidenceReasons,
  type HealthHistorySummary,
  isRepoAlive,
  JEV_REJECT_MCP_CEILING,
  mayHideListing,
  parseStaleReasons,
  pendingAutoRemoveReason,
  type StalenessInput,
  shouldAutoRemove,
} from '../../../../lib/staleness';
import { checkEndpoint } from '../../../../lib/tools/discoverRemoteEndpoint';
import {
  findTyposquatTarget,
  type PopularPackage,
} from '../../../../lib/typosquat';

/**
 * Keeps unavailable, fake and unsafe listings out of the catalog, in stages —
 * see lib/staleness.ts for the rules (stale means unavailable, never old) and
 * why removal is never immediate. Paying listings are never hidden.
 *
 * Bounded phases per tick, cheapest first so a slow registry or Jev never
 * starves the assessment that does the actual work:
 *
 *   1. registry   ask npm/PyPI whether a batch of install packages are
 *                 deprecated or gone (each package at most every 30 days)
 *   2. repo       check the source URL of pending listings and suspect active
 *                 ones (GitHub API; each at most weekly, and a 404 is
 *                 re-checked after a day to confirm it)
 *   3. assess     re-run the stale rules over a batch of active listings
 *                 (each at most every 7 days), flag / unflag, and remove
 *                 listings whose auto-removable reasons outlived the grace period
 *   4. triage     ask Jev for a curator recommendation on pending listings and
 *                 freshly flagged ones, for the admin triage queue (once per
 *                 listing; an unanswered attempt is retried after a day)
 *   5. pending    move ingested pending listings to 'removed' when the source
 *                 is confirmed gone or Jev's reject is backed by a low MCP
 *                 probability (lib/staleness.ts pendingAutoRemoveReason).
 *   6. gates      run the automation gates (lib/autoDecision.ts) over pending
 *                 listings: record what each would decide and, for gates an
 *                 admin switched to live, act on it.
 *
 * Every phase skips work done recently, so once the catalog has been swept a
 * tick only touches new listings and ones whose window has come round.
 */

const REGISTRY_BATCH = 60;
const REGISTRY_CONCURRENCY = 8;
const REGISTRY_RECHECK_MS = 30 * 24 * 60 * 60 * 1000;
/**
 * Minimum gap between assessments of one listing. Once the catalog has been
 * swept, ticks only pick up new listings and ones due again, so a quiet tick
 * reads a few rows and writes nothing. A flagged listing is still reached well
 * inside its 30-day grace period.
 */
const ASSESS_RECHECK_MS = 7 * 24 * 60 * 60 * 1000;
/** After an unanswered or unusable Jev triage, wait this long before asking again. */
const TRIAGE_RETRY_MS = 24 * 60 * 60 * 1000;
const ASSESS_BATCH = 400;
const REPO_BATCH = 120;
const REPO_CONCURRENCY = 8;
const REPO_RECHECK_MS = 7 * 24 * 60 * 60 * 1000;
const PENDING_ACT_BATCH = 200;
const GATE_BATCH = 100;
/** Active imports this recent still get a Jev triage pass (see phase 4). */
const RECENT_IMPORT_MS = 14 * 24 * 60 * 60 * 1000;
const TRIAGE_BATCH = 48;
const TRIAGE_CONCURRENCY = 8;
/** How many top npm packages the typosquat check compares against. */
const POPULAR_PACKAGE_POOL = 400;
const MALICIOUS_REPORT_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
/** Ids per reports query, under D1's 100-bound-parameter cap with room for the filters. */
const REPORT_ID_CHUNK = 90;
/** Statements per db.batch — each is a single-row update with a handful of params. */
const WRITE_CHUNK = 50;

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, worker),
  );
  return results;
}

async function runChunked(db: any, statements: unknown[]): Promise<void> {
  for (let i = 0; i < statements.length; i += WRITE_CHUNK) {
    const chunk = statements.slice(i, i + WRITE_CHUNK);
    if (chunk.length > 0) await db.batch(chunk as any);
  }
}

function safeParseArray(raw: string): PoisoningFinding[] {
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

/** Most-downloaded npm installs in the catalog: what a typosquat would imitate. */
async function loadPopularNpmPackages(db: any): Promise<PopularPackage[]> {
  const rows: { pkg: string | null; downloads: number | null }[] = await db
    .select({ pkg: servers.installPackage, downloads: servers.npmDownloads })
    .from(servers)
    .where(
      and(
        eq(servers.status, 'active'),
        inArray(servers.installCommand, ['npx', 'bunx', 'npm']),
        gt(servers.npmDownloads, 999),
      ),
    )
    .orderBy(desc(servers.npmDownloads))
    .limit(POPULAR_PACKAGE_POOL);
  const out: PopularPackage[] = [];
  for (const r of rows) {
    if (r.pkg) out.push({ name: bareName(r.pkg), downloads: r.downloads ?? 0 });
  }
  return out;
}

/** Distinct reporters with an open 'malicious' report per listing, last 30 days. */
async function countMaliciousReporters(
  db: any,
  ids: string[],
  now: Date,
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  const since = new Date(now.getTime() - MALICIOUS_REPORT_WINDOW_MS);
  for (let i = 0; i < ids.length; i += REPORT_ID_CHUNK) {
    const rows: { serverId: string; n: number }[] = await db
      .select({
        serverId: reports.serverId,
        n: sql<number>`count(distinct ${reports.reporterIpHash})`,
      })
      .from(reports)
      .where(
        and(
          inArray(reports.serverId, ids.slice(i, i + REPORT_ID_CHUNK)),
          eq(reports.reason, 'malicious'),
          eq(reports.status, 'open'),
          isNotNull(reports.reporterIpHash),
          gt(reports.createdAt, since),
        ),
      )
      .groupBy(reports.serverId);
    for (const r of rows) counts.set(r.serverId, Number(r.n));
  }
  return counts;
}

/**
 * The current run of failed health checks per listing: everything after its
 * newest healthy check (lib/staleness.ts downFromHistory). Listings without a
 * failure since their last healthy check are absent. `column` 'healthy' is
 * the listing's own site; 'remoteHealthy' its remote endpoint, where checks
 * that didn't probe one (null) count as neither.
 */
async function loadFailureStreaks(
  db: any,
  ids: string[],
  column: 'healthy' | 'remoteHealthy' = 'healthy',
): Promise<Map<string, HealthHistorySummary>> {
  const out = new Map<string, HealthHistorySummary>();
  const c = serverHealthChecks;
  const col = c[column];
  for (let i = 0; i < ids.length; i += REPORT_ID_CHUNK) {
    const last = db
      .select({
        sid: c.serverId,
        lastOk: sql<
          number | null
        >`max(case when ${col} = 1 then ${c.checkedAt} end)`.as('last_ok'),
      })
      .from(c)
      .where(inArray(c.serverId, ids.slice(i, i + REPORT_ID_CHUNK)))
      .groupBy(c.serverId)
      .as('l');
    // Raw aggregates come back as epoch seconds, not Dates.
    const rows: {
      serverId: string;
      lastOk: number | null;
      firstFail: number;
      fails: number;
    }[] = await db
      .select({
        serverId: c.serverId,
        lastOk: last.lastOk,
        firstFail: sql<number>`min(${c.checkedAt})`,
        fails: sql<number>`count(*)`,
      })
      .from(c)
      .innerJoin(last, eq(last.sid, c.serverId))
      .where(
        and(
          eq(col, false),
          or(isNull(last.lastOk), sql`${c.checkedAt} > ${last.lastOk}`),
        ),
      )
      .groupBy(c.serverId);
    for (const r of rows) {
      out.set(r.serverId, {
        lastHealthyAt: r.lastOk == null ? null : new Date(r.lastOk * 1000),
        firstFailAt: new Date(r.firstFail * 1000),
        fails: Number(r.fails),
      });
    }
  }
  return out;
}

export async function POST(req: Request) {
  try {
    if (!(await isCronAuthorized(req))) {
      return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
    }

    let env: any;
    try {
      const ctx = await getCloudflareContext();
      env = ctx.env;
    } catch {
      throw new Error('Could not get Cloudflare context.');
    }
    if (!env?.DB) throw new Error('Database binding not found');
    const db = drizzle(env.DB as any);
    const now = new Date();

    // ── 1. Registry ────────────────────────────────────────────────────────
    // NULL registry_checked_at (never checked, or no signals row) sorts first.
    const registryRows = await db
      .select({
        id: servers.id,
        installCommand: servers.installCommand,
        installPackage: servers.installPackage,
        packageMissingAt: listingSignals.packageMissingAt,
      })
      .from(servers)
      .leftJoin(listingSignals, eq(listingSignals.serverId, servers.id))
      .where(
        and(
          eq(servers.status, 'active'),
          isNotNull(servers.installPackage),
          inArray(servers.installCommand, [
            'npx',
            'bunx',
            'npm',
            'uvx',
            'pip',
            'pipx',
            'pip3',
          ]),
          or(
            isNull(listingSignals.registryCheckedAt),
            lt(
              listingSignals.registryCheckedAt,
              new Date(now.getTime() - REGISTRY_RECHECK_MS),
            ),
          ),
        ),
      )
      .orderBy(asc(listingSignals.registryCheckedAt))
      .limit(REGISTRY_BATCH);

    const registryResults = await mapWithConcurrency(
      registryRows,
      REGISTRY_CONCURRENCY,
      async (r) => ({
        row: r,
        status: await checkRegistry(r.installCommand, r.installPackage),
      }),
    );
    const registryCounts = { deprecated: 0, missing: 0, unknown: 0 };
    await runChunked(
      db,
      registryResults.map(({ row, status }) => {
        if (status.kind === 'unknown') {
          registryCounts.unknown++;
          // Only advance the cursor; an inconclusive answer must not clear
          // or set either signal.
          return upsertSignals(db, row.id, { registryCheckedAt: now });
        }
        if (status.kind === 'deprecated') registryCounts.deprecated++;
        if (status.kind === 'missing') registryCounts.missing++;
        return upsertSignals(db, row.id, {
          registryCheckedAt: now,
          packageRepo: status.kind === 'missing' ? null : (status.repo ?? null),
          packageDeprecated:
            status.kind === 'deprecated' ? status.message : null,
          // Keep the first-seen date while it stays missing.
          packageMissingAt:
            status.kind === 'missing' ? (row.packageMissingAt ?? now) : null,
        });
      }),
    );

    // ── 2. Repo ────────────────────────────────────────────────────────────
    // Pending listings were never health-checked, and active ones the health
    // cron saw offline/archived or the sweep flagged are the likely-dead ones.
    const githubToken = getGithubToken(env);
    const repoRows = await db
      .select({
        id: servers.id,
        url: servers.url,
        websiteUrl: servers.websiteUrl,
        status: servers.status,
        repoStatus: listingSignals.repoStatus,
        repoGoneCount: listingSignals.repoGoneCount,
        repoFirstGoneAt: listingSignals.repoFirstGoneAt,
      })
      .from(servers)
      .leftJoin(listingSignals, eq(listingSignals.serverId, servers.id))
      .where(
        and(
          or(
            eq(servers.status, 'pending'),
            and(
              eq(servers.status, 'active'),
              or(
                isNotNull(servers.staleFlaggedAt),
                inArray(servers.healthStatus, ['offline', 'archived']),
              ),
            ),
          ),
          or(
            isNull(listingSignals.repoCheckedAt),
            lt(
              listingSignals.repoCheckedAt,
              new Date(now.getTime() - REPO_RECHECK_MS),
            ),
            // A first 404 comes back after a day to be confirmed.
            and(
              eq(listingSignals.repoStatus, 'gone'),
              lt(listingSignals.repoGoneCount, 2),
              lt(
                listingSignals.repoCheckedAt,
                new Date(now.getTime() - REPO_GONE_CONFIRM_MS),
              ),
            ),
          ),
        ),
      )
      // Human submissions first: they're what an admin is waiting on, and the
      // automation gates can't decide them until the repo has been checked.
      .orderBy(
        sql`CASE WHEN ${servers.submitterEmail} IS NULL THEN 1 ELSE 0 END`,
        asc(listingSignals.repoCheckedAt),
      )
      .limit(REPO_BATCH);

    const repoResults = await mapWithConcurrency(
      repoRows,
      REPO_CONCURRENCY,
      async (row) => ({
        row,
        check: await checkRepo(row.url, githubToken, row.websiteUrl),
      }),
    );
    const repoCounts = { gone: 0, confirmedGone: 0, archived: 0, unknown: 0 };
    await runChunked(
      db,
      repoResults.map(({ row, check }) => {
        const { status, stars } = check;
        if (status === 'unknown') {
          repoCounts.unknown++;
          return upsertSignals(db, row.id, { repoCheckedAt: now });
        }
        const wasGone = row.repoStatus === 'gone';
        const isGone = status === 'gone';
        if (isGone) repoCounts.gone++;
        if (status === 'archived') repoCounts.archived++;
        const goneCount = isGone ? (row.repoGoneCount ?? 0) + 1 : 0;
        const firstGoneAt = isGone ? (row.repoFirstGoneAt ?? now) : null;
        const nowConfirmed =
          isGone && isRepoGoneConfirmed(goneCount, firstGoneAt, now);
        if (nowConfirmed && (row.repoGoneCount ?? 0) < 2)
          repoCounts.confirmedGone++;
        return upsertSignals(db, row.id, {
          repoStatus: status,
          repoCheckedAt: now,
          ...(stars !== null ? { repoStars: stars } : {}),
          repoGoneCount: goneCount,
          repoFirstGoneAt: firstGoneAt,
          // The source appearing or disappearing is new evidence: ask Jev
          // again, and have the stale rules look at it on the next pass
          // instead of waiting out the weekly window.
          ...(wasGone !== isGone || nowConfirmed
            ? {
                triageVerdict: null,
                triageReason: null,
                triageAttemptedAt: null,
                staleCheckedAt: null,
              }
            : {}),
        });
      }),
    );

    // ── 3. Assess ──────────────────────────────────────────────────────────
    const assessRows = await db
      .select({
        id: servers.id,
        isPremium: servers.isPremium,
        isOfficial: servers.isOfficial,
        featuredUntil: servers.featuredUntil,
        categorySponsorUntil: servers.categorySponsorUntil,
        ownerUserId: servers.ownerUserId,
        npmDownloads: servers.npmDownloads,
        healthStatus: servers.healthStatus,
        toolsSource: servers.toolsSource,
        installNeedsConfig: servers.installNeedsConfig,
        remoteEndpointHealthy: servers.remoteEndpointHealthy,
        installKind: servers.installKind,
        staleFlaggedAt: servers.staleFlaggedAt,
        curatorKeptAt: listingSignals.curatorKeptAt,
        packageMissingAt: listingSignals.packageMissingAt,
        repoForkOf: listingSignals.repoForkOf,
        mcpProbability: listingSignals.mcpProbability,
        staleReasons: listingSignals.staleReasons,
        registryCheckedAt: listingSignals.registryCheckedAt,
        repoStatus: listingSignals.repoStatus,
        repoGoneCount: listingSignals.repoGoneCount,
        repoFirstGoneAt: listingSignals.repoFirstGoneAt,
        triageVerdict: listingSignals.triageVerdict,
        url: servers.url,
        installCommand: servers.installCommand,
        installArgs: servers.installArgs,
        installPackage: servers.installPackage,
        // assessInstallRisk also checks the endpoint for a temporary host.
        remoteEndpointUrl: servers.remoteEndpointUrl,
        packageRepo: listingSignals.packageRepo,
        // Only the findings, not the whole profile JSON, for 400 rows.
        poisoning: sql<
          string | null
        >`json_extract(${listingSignals.securityProfile}, '$.poisoning')`,
      })
      .from(servers)
      .leftJoin(listingSignals, eq(listingSignals.serverId, servers.id))
      .where(
        and(
          eq(servers.status, 'active'),
          or(
            isNull(listingSignals.staleCheckedAt),
            lt(
              listingSignals.staleCheckedAt,
              new Date(now.getTime() - ASSESS_RECHECK_MS),
            ),
          ),
        ),
      )
      .orderBy(asc(listingSignals.staleCheckedAt))
      .limit(ASSESS_BATCH);

    const [
      popularPackages,
      maliciousReporters,
      failureStreaks,
      endpointStreaks,
    ] = await Promise.all([
      loadPopularNpmPackages(db),
      countMaliciousReporters(
        db,
        assessRows.map((r) => r.id),
        now,
      ),
      // A GitHub listing's health is its repo, which 'repo-gone' covers.
      loadFailureStreaks(
        db,
        assessRows.filter((r) => !githubRepoSlug(r.url)).map((r) => r.id),
      ),
      loadFailureStreaks(
        db,
        assessRows.filter((r) => r.installKind === 'remote').map((r) => r.id),
        'remoteHealthy',
      ),
    ]);

    let flagged = 0;
    let unflagged = 0;
    let removed = 0;
    const assessStatements: unknown[] = [];
    for (const r of assessRows) {
      const npmName = npmPackageFor(r);
      const listingRepo = githubRepoSlug(r.url);
      const input: StalenessInput = {
        now,
        isPremium: r.isPremium,
        isOfficial: r.isOfficial,
        featuredUntil: r.featuredUntil,
        categorySponsorUntil: r.categorySponsorUntil,
        ownerUserId: r.ownerUserId,
        curatorKeptAt: r.curatorKeptAt,
        toolsSource: r.toolsSource,
        installNeedsConfig: r.installNeedsConfig,
        remoteEndpointHealthy: r.remoteEndpointHealthy,
        installKind: r.installKind,
        packageMissing: r.packageMissingAt != null,
        mcpProbability: r.mcpProbability,
        repoGoneConfirmed: isRepoGoneConfirmed(
          r.repoGoneCount,
          r.repoFirstGoneAt,
          now,
        ),
        repoAlive: isRepoAlive(r.repoStatus, r.healthStatus),
        // A deprecated package still installs, so it still counts as alive.
        packageAlive: r.registryCheckedAt != null && r.packageMissingAt == null,
        siteDown: downFromHistory(failureStreaks.get(r.id), now),
        endpointDown: downFromHistory(endpointStreaks.get(r.id), now),
        triageVerdict: r.triageVerdict,
        toolPoisoning: hasStrongPoisoning(
          r.poisoning ? safeParseArray(r.poisoning) : null,
        ),
        installRisk: assessInstallRisk(r).length > 0,
        typosquatOf: npmName
          ? findTyposquatTarget(npmName, r.npmDownloads, popularPackages)
          : null,
        packageRepoMismatch: isPackageRepoMismatch(
          r.packageRepo,
          listingRepo,
          r.repoForkOf,
        ),
        maliciousReporters: maliciousReporters.get(r.id) ?? 0,
      };
      const reasons = assessStaleness(input);

      // Paid for right now: never hidden (Caden, Nov 2026). Findings are
      // kept on the signals row and logged for an admin, and a flag set
      // before the payment started is lifted.
      if (reasons.length > 0 && !mayHideListing(input)) {
        console.warn(
          `[stale-sweep] paying listing ${r.id} not hidden despite: ${reasons.join(',')}`,
        );
        assessStatements.push(
          upsertSignals(db, r.id, {
            staleCheckedAt: now,
            staleReasons: reasons.join(','),
          }),
        );
        if (r.staleFlaggedAt) {
          unflagged++;
          assessStatements.push(
            db
              .update(servers)
              .set({ staleFlaggedAt: null })
              .where(eq(servers.id, r.id)),
          );
        }
        continue;
      }

      if (reasons.length === 0) {
        assessStatements.push(
          upsertSignals(db, r.id, { staleCheckedAt: now, staleReasons: null }),
        );
        if (r.staleFlaggedAt) {
          unflagged++;
          assessStatements.push(
            db
              .update(servers)
              .set({ staleFlaggedAt: null })
              .where(eq(servers.id, r.id)),
          );
        }
        continue;
      }

      // Keep the original flag date while the listing keeps matching — the
      // grace period runs from the first sighting, not the latest.
      const flaggedAt = r.staleFlaggedAt ?? now;
      const remove = shouldAutoRemove(reasons, flaggedAt, now);
      const changedReasons =
        evidenceReasons(parseStaleReasons(r.staleReasons)).join(',') !==
        evidenceReasons(reasons).join(',');
      assessStatements.push(
        upsertSignals(db, r.id, {
          staleCheckedAt: now,
          staleReasons: reasons.join(','),
          // New evidence means Jev's earlier recommendation is out of date.
          ...(changedReasons
            ? { triageVerdict: null, triageReason: null }
            : {}),
        }),
      );
      if (!r.staleFlaggedAt || remove) {
        if (!r.staleFlaggedAt) flagged++;
        if (remove) removed++;
        assessStatements.push(
          db
            .update(servers)
            .set({
              staleFlaggedAt: flaggedAt,
              ...(remove ? { status: 'removed' } : {}),
            })
            .where(and(eq(servers.id, r.id), eq(servers.status, 'active'))),
        );
      }
    }
    await runChunked(db, assessStatements);

    // ── 4. Triage ──────────────────────────────────────────────────────────
    // Without a current Jev verdict: pending listings, flagged active ones,
    // and active listings imported in the last RECENT_IMPORT_MS — imports that
    // went live without triage (the 2026-10-13 registry batch published 5,593
    // before imports moved to pending). A reject on one of those hides it via
    // the 'jev-reject' stale rule; it never removes it.
    // Paid priority first, then pending, flagged, recent imports; oldest first.
    const triageRows = await db
      .select({
        id: servers.id,
        name: servers.name,
        description: servers.description,
        url: servers.url,
        websiteUrl: servers.websiteUrl,
        aiOverview: servers.aiOverview,
        tools: servers.tools,
        installKind: servers.installKind,
        installCommand: servers.installCommand,
        installPackage: servers.installPackage,
        remoteEndpointUrl: servers.remoteEndpointUrl,
        githubStars: servers.githubStars,
        npmDownloads: servers.npmDownloads,
        lastCommitAt: servers.lastCommitAt,
        repoForkOf: listingSignals.repoForkOf,
        staleReasons: listingSignals.staleReasons,
        repoStatus: listingSignals.repoStatus,
        repoStars: listingSignals.repoStars,
        status: servers.status,
        sandboxStatus: stdioVerifications.status,
        toolCount: stdioVerifications.toolCount,
      })
      .from(servers)
      .leftJoin(listingSignals, eq(listingSignals.serverId, servers.id))
      .leftJoin(stdioVerifications, eq(stdioVerifications.serverId, servers.id))
      .where(
        and(
          isNull(listingSignals.triageVerdict),
          or(
            isNull(listingSignals.triageAttemptedAt),
            lt(
              listingSignals.triageAttemptedAt,
              new Date(now.getTime() - TRIAGE_RETRY_MS),
            ),
          ),
          or(
            eq(servers.status, 'pending'),
            and(
              eq(servers.status, 'active'),
              isNotNull(servers.staleFlaggedAt),
            ),
            and(
              eq(servers.status, 'active'),
              isNull(servers.submitterEmail),
              gt(servers.createdAt, new Date(now.getTime() - RECENT_IMPORT_MS)),
            ),
          ),
        ),
      )
      .orderBy(
        desc(servers.reviewPriority),
        sql`CASE WHEN ${servers.submitterEmail} IS NULL THEN 1 ELSE 0 END`,
        sql`CASE WHEN ${servers.status} = 'pending' THEN 0 WHEN ${servers.staleFlaggedAt} IS NOT NULL THEN 1 ELSE 2 END`,
        asc(servers.createdAt),
      )
      .limit(TRIAGE_BATCH);

    const triaged = await mapWithConcurrency(
      triageRows,
      TRIAGE_CONCURRENCY,
      async (r) => {
        // One request each: whether the named endpoint answers, and what a
        // hosted listing's own site says when there's no README to read.
        const [endpoint, readme] = await Promise.all([
          r.remoteEndpointUrl ? checkEndpoint(r.remoteEndpointUrl) : null,
          triageReadme(r.url, r.aiOverview, githubToken).then(
            (text) => text ?? triageSiteText(r.url, r.websiteUrl),
          ),
        ]);
        return {
          id: r.id,
          endpoint,
          triage: await triageListing(
            { name: r.name, description: r.description, url: r.url },
            {
              sandboxStatus:
                r.sandboxStatus && r.sandboxStatus !== 'pending'
                  ? r.sandboxStatus
                  : null,
              toolCount: r.toolCount,
              toolNames: toolNamesFromJson(r.tools),
              websiteUrl: r.websiteUrl,
              installKind: r.installKind,
              installCommand: r.installCommand,
              installPackage: r.installPackage,
              remoteEndpointUrl: r.remoteEndpointUrl,
              endpointLive: endpoint?.live ?? null,
              endpointAuth: endpoint?.authType ?? null,
              // Pending listings get no health-cron stars; the repo check's
              // count stands in.
              githubStars: r.githubStars ?? r.repoStars,
              npmDownloads: r.npmDownloads,
              lastCommitAt: r.lastCommitAt,
              repoForkOf: r.repoForkOf,
              staleReasons: parseStaleReasons(r.staleReasons),
              readme,
              repoStatus: r.repoStatus as RepoStatus | null,
            },
          ),
          isActive: r.status === 'active',
        };
      },
    );
    // Pending rows get no health cron, so this check is the endpoint reading
    // the automation gates use (lib/autoDecision.ts liveEndpoint). A check
    // that learned nothing (live null: timeout, bot wall, 5xx) keeps the last
    // reading instead of overwriting a live endpoint with "unhealthy".
    await runChunked(
      db,
      triaged
        .filter((t) => t.endpoint && !t.isActive)
        .map(({ id, endpoint }) =>
          db
            .update(servers)
            .set({
              ...(endpoint?.live == null
                ? {}
                : { remoteEndpointHealthy: endpoint.live }),
              ...(endpoint?.live ? { remoteEndpointHealthyAt: now } : {}),
              remoteEndpointCheckedAt: now,
              authType: sql`COALESCE(${servers.authType}, ${endpoint?.authType ?? null})`,
            })
            .where(eq(servers.id, id)),
        ),
    );
    const answered = triaged.filter((t) => t.triage.verdict !== null);
    // Every attempt is stamped, answered or not, so a listing Jev can't judge
    // waits TRIAGE_RETRY_MS instead of being re-asked every tick.
    await runChunked(
      db,
      triaged.map(({ id, triage, isActive }) =>
        upsertSignals(db, id, {
          triageAttemptedAt: now,
          ...(triage.verdict !== null
            ? {
                ...reviewColumns(triage, now),
                triageVerdict: triage.verdict,
                triageReason: triage.reason,
                triageConfidence: triage.verdictConfidence,
              }
            : {}),
          // A reject on a live listing can hide it (lib/staleness.ts
          // 'jev-reject'); reassess on the next pass rather than next week.
          ...(isActive && triage.verdict === 'reject'
            ? { staleCheckedAt: null }
            : {}),
        }),
      ),
    );

    // ── 5. Pending auto-remove ─────────────────────────────────────────────
    // Ingested rows only (no submitter email). 'removed', not deleted, so an
    // admin can republish anything this got wrong.
    const pendingRows = await db
      .select({
        id: servers.id,
        submitterEmail: servers.submitterEmail,
        repoGoneCount: listingSignals.repoGoneCount,
        repoFirstGoneAt: listingSignals.repoFirstGoneAt,
        triageVerdict: listingSignals.triageVerdict,
        triageReason: listingSignals.triageReason,
        mcpProbability: listingSignals.mcpProbability,
        sandboxStatus: stdioVerifications.status,
      })
      .from(servers)
      .innerJoin(listingSignals, eq(listingSignals.serverId, servers.id))
      .leftJoin(stdioVerifications, eq(stdioVerifications.serverId, servers.id))
      .where(
        and(
          eq(servers.status, 'pending'),
          isNull(servers.submitterEmail),
          // Pre-filter to rows pendingAutoRemoveReason can act on, so
          // rows it will always skip don't take up the batch every tick.
          or(
            sql`${listingSignals.repoGoneCount} >= 2`,
            and(
              eq(listingSignals.triageVerdict, 'reject'),
              lt(listingSignals.mcpProbability, JEV_REJECT_MCP_CEILING),
            ),
          ),
        ),
      )
      .limit(PENDING_ACT_BATCH);

    const autoRemoveStatements: unknown[] = [];
    for (const r of pendingRows) {
      const reason = pendingAutoRemoveReason({
        submitted: Boolean(r.submitterEmail),
        sandboxProven:
          r.sandboxStatus === 'ok' || r.sandboxStatus === 'needs_credentials',
        repoGoneConfirmed: isRepoGoneConfirmed(
          r.repoGoneCount,
          r.repoFirstGoneAt,
          now,
        ),
        triageVerdict: r.triageVerdict,
        mcpProbability: r.mcpProbability,
      });
      if (!reason) continue;
      autoRemoveStatements.push(
        db
          .update(servers)
          .set({ status: 'removed' })
          .where(and(eq(servers.id, r.id), eq(servers.status, 'pending'))),
        upsertSignals(db, r.id, {
          triageReason: `Auto-removed — ${reason}`,
        }),
      );
    }
    await runChunked(db, autoRemoveStatements);
    const autoRemoved = autoRemoveStatements.length / 2;

    // ── 6. Automation gates ────────────────────────────────────────────────
    // See lib/autoDecision.ts. Shadow gates only record; live gates act with
    // the same side effects as an admin click (lib/listingApproval.ts).
    const modes = await getGateModes(db);
    const gateCounts: Record<string, Record<string, number>> = {};
    for (const gate of PENDING_GATES) {
      if (modes[gate] === 'off') continue;
      const counts = { approve: 0, reject: 0, hold: 0, acted: 0 };
      gateCounts[gate] = counts;
      const rows = await db
        .select({
          ...GATE_EVIDENCE_COLUMNS,
          id: servers.id,
          triageReason: listingSignals.triageReason,
        })
        .from(servers)
        .innerJoin(listingSignals, eq(listingSignals.serverId, servers.id))
        .leftJoin(
          stdioVerifications,
          eq(stdioVerifications.serverId, servers.id),
        )
        .leftJoin(
          autoDecisions,
          and(
            eq(autoDecisions.serverId, servers.id),
            eq(autoDecisions.gate, gate),
          ),
        )
        .where(
          and(
            eq(servers.status, 'pending'),
            gate === 'submission'
              ? isNotNull(servers.submitterEmail)
              : isNull(servers.submitterEmail),
            or(
              and(
                isNotNull(listingSignals.triageVerdict),
                isNotNull(listingSignals.repoStatus),
              ),
              sql`${listingSignals.repoGoneCount} >= 2`,
            ),
            or(
              isNull(autoDecisions.id),
              // Re-decide a hold only once newer evidence has arrived.
              and(
                eq(autoDecisions.decision, 'hold'),
                // (an endpoint found or repaired by discovery counts).
                sql`${autoDecisions.createdAt} < max(coalesce(${listingSignals.reviewedAt}, 0), coalesce(${listingSignals.repoCheckedAt}, 0), coalesce(${servers.remoteEndpointHealthyAt}, 0))`,
              ),
            ),
          ),
        )
        .orderBy(desc(servers.reviewPriority), asc(servers.createdAt))
        .limit(GATE_BATCH);

      const signals =
        gate === 'submission'
          ? await submitterSignals(
              db,
              rows.map((r) => r.id),
            )
          : new Map();
      for (const row of rows) {
        const evidence = gateEvidenceFromRow(
          { ...row, ...signals.get(row.id) },
          now,
        );
        const result =
          gate === 'submission'
            ? decideSubmission(evidence)
            : decideIngestPromote(evidence);
        if (!result) continue;
        counts[result.decision]++;
        const live = modes[gate] === 'live';
        await recordDecision(db, {
          gate,
          serverId: row.id,
          decision: result.decision,
          reason: result.reasons.join(' · '),
          evidence: { ...evidence, triageReason: row.triageReason },
          mode: live ? 'live' : 'shadow',
        });
        if (!live || result.decision === 'hold') continue;

        const done =
          result.decision === 'approve'
            ? await approvePendingListing(db, row.id)
            : await rejectPendingListing(db, row.id, {
                feedback: `We couldn't reach the source for ${row.name} — ${result.reasons.join('; ')}. If the repository has moved or was private, you're welcome to update the link and resubmit.`,
                reasons: ['broken'],
                source: 'gate',
                decidedBy: null,
              });
        if (done) {
          counts.acted++;
          await markActed(db, gate, row.id);
          if (result.decision === 'approve')
            refreshListingPageInBackground(row.id);
        }
      }
    }

    return NextResponse.json({
      success: true,
      registry: { checked: registryRows.length, ...registryCounts },
      repo: { checked: repoRows.length, ...repoCounts },
      assess: { checked: assessRows.length, flagged, unflagged, removed },
      triage: { attempted: triageRows.length, answered: answered.length },
      pending: { autoRemoved },
      gates: gateCounts,
    });
  } catch (error: any) {
    console.error('stale-sweep error:', error);
    return NextResponse.json(
      { error: error?.message || 'Internal Server Error' },
      { status: 500 },
    );
  }
}
