import { getCloudflareContext } from '@opennextjs/cloudflare';
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  or,
  sql,
} from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import { NextResponse } from 'next/server';
import { listingSignals, servers } from '../../../../db/schema';
import { generateListingContent } from '../../../../lib/aiContent';
import {
  CHANGED_MAX_FAILURES,
  changedCandidates,
  claimInstallIds,
  countChanged,
  countNewBacklog,
  countStaleDue,
  hasWriteup,
  installCandidateIds,
  newCandidateIds,
  servableWhere,
  staleCandidates,
} from '../../../../lib/aiContentQueue';
import { DEFAULT_SUBMIT_CATEGORY } from '../../../../lib/categories';
import { isCronAuthorized } from '../../../../lib/cronAuth';
import { cleanListingDescription } from '../../../../lib/description';
import { getGithubToken } from '../../../../lib/githubAuth';
import { installCacheFromSubmission } from '../../../../lib/installConfig';
import { mayReplaceInstall } from '../../../../lib/installSource';
import {
  installProtectedSql,
  installSourceColumn,
  updateServerAndInstallSource,
} from '../../../../lib/installSourceSql';
import {
  fetchGithubReadme,
  parseGithubUrl,
} from '../../../../lib/listingEnrich';
import {
  reviewColumns,
  reviewListing,
  shouldSkipAiWriteup,
} from '../../../../lib/listingReview';
import {
  classifyListingFields,
  installHintToCache,
  pickInstallCommand,
} from '../../../../lib/listingSignals';
import {
  packageBelongsElsewhere,
  runsBarePackage,
} from '../../../../lib/packageRegistry';
import { parseServerTools } from '../../../../lib/servers';
import { upsertSignals } from '../../../../lib/signalStore';
import { classifyTags } from '../../../../lib/tagClassifier';

/**
 * AI content pass — writes the unique per-listing content layer (summary, overview,
 * use cases, features, faq, envVars, authType, pricingModel, license, tags, compatibleClients)
 * that turns scraped README-mirror pages into rich, original listings.
 *
 * Also validates/replaces install_kind/install_command/install_args/install_package,
 * which used to come solely from a regex/heuristic README parser (lib/tools/parseInstallHint.ts
 * via the health cron). That parser routinely mistook mentioned third-party installer CLIs,
 * debugging tools, and generic framework dependencies for the listing's own install command —
 * an LLM reading the README with context can tell those apart, and voids the field entirely
 * (rather than guessing) when it isn't confident. See installExtractedAt in db/schema.ts.
 */

// Kept at 6 so a single run executes within Cloudflare's HTTP edge timeout (~100s,
// each concurrent LLM call takes ~15-20s). Dynamic via ?batchSize= (capped at 24).
// The dedicated jobs Worker's cron passes batchSize=24 (custom-worker.ts
// AI_CONTENT_JOBS_DEDICATED): it calls the route in-process, so the edge
// timeout doesn't apply, and it runs in its own isolate.
const DEFAULT_BATCH_SIZE = 6;
// Claim step is a single atomic UPDATE ... WHERE id IN (subquery), so raising
// this is safe against double-claims even under concurrent callers. Was
// bumped to 10 for throughput, then reverted: the real constraint isn't
// OpenAI's rate limit (accommodates far more), it's that this endpoint runs
// in the same shared Worker instance as live page traffic — confirmed in
// practice, 10 x parallel_calls=3 (up to 30 concurrent README fetches +
// OpenAI calls) correlated with "Worker exceeded memory limit" and hung-
// request errors on real /mcp/[id] page loads during a backfill run. Back to
// the original conservative value; don't raise this again without a way to
// isolate backfill load from production traffic (e.g. a separate Worker/
// queue) rather than just retuning the number. That isolation now exists
// (the all-mcps-jobs Worker), but throughput is raised via batch size there,
// not this per-wave width, which still bounds one isolate's peak memory.
const CONCURRENCY = 6;
const MIN_MATERIAL_CHARS = 30;
/** Minimum gap before an install-only run re-checks a listing it found no install for. */
const INSTALL_RECHECK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * aiDoc = '' marks "writeup attempted, nothing to write" (thin README / JEV skip).
 * Without it, a row that already had a summary still matched the doc-backfill
 * claim (aiDoc IS NULL AND aiSummary IS NOT NULL), so the same few rows were
 * re-claimed and re-skipped every tick, taking every batch slot while the
 * never-enriched backlog sat untouched. Every reader treats '' as "no writeup"
 * (they all trim/compare to ''), and aiDocAt is left alone so sitemap lastmod
 * stays honest. Rows without a summary are unaffected: aiEnrichedAt already
 * keeps them out of the claim.
 */
/**
 * Install columns for a listing the extractor found no confident command for:
 * the submitter's or owner's own command when there is one, else cleared.
 * Clearing outright erased a command an owner had confirmed working (and took
 * the listing out of the sandbox, which only tests rows with an install).
 */
async function submittedOrClearedInstall(
  db: ReturnType<typeof drizzle>,
  id: string,
) {
  const [row] = await db
    .select({
      command: servers.suggestedInstallCommand,
      args: servers.suggestedInstallArgs,
    })
    .from(servers)
    .where(eq(servers.id, id))
    .limit(1);
  const submitted = installCacheFromSubmission(row?.command, row?.args);
  // A submitter's unchecked suggestion ranks with the automated picks: an
  // owner's own command arrives through an approved revision instead.
  return submitted
    ? { ...submitted, installSource: 'heuristic' as const }
    : {
        installKind: null,
        installCommand: null,
        installArgs: null,
        installPackage: null,
        installConfidence: null,
        installSource: null,
      };
}

async function markWriteupSkipped(
  db: ReturnType<typeof drizzle>,
  id: string,
): Promise<void> {
  await db
    .update(servers)
    .set({ aiDoc: '' })
    .where(
      and(
        eq(servers.id, id),
        isNull(servers.aiDoc),
        isNotNull(servers.aiSummary),
      ),
    );
}

type ClaimedRow = {
  id: string;
  name: string;
  url: string;
  description: string;
  category: string;
  tools: string | null;
  remoteEndpointUrl?: string | null;
  /** Who wrote the setup steps; an owner's or admin's install is kept. */
  setupSource?: string | null;
  /** Who wrote the install (lib/installSource.ts); a registry, owner or admin install is kept. */
  installSource?: string | null;
  installKind?: string | null;
  installCommand?: string | null;
  previousEnrichedAt?: Date | null;
  /** Claimed because its source changed (pass 1): failures back off. */
  changed?: boolean;
  pass: 'writeup' | 'install' | 'metadata';
};

/**
 * Claim re-check rows only if no overlapping run got there first: each row's
 * UPDATE also requires ai_enriched_at to still hold the value we read, and
 * RETURNING says which claims won. One statement per row, in one batch.
 */
async function claimReclaimable<
  T extends { id: string; aiEnrichedAt: Date | null },
>(db: ReturnType<typeof drizzle>, rows: T[], claimTime: Date): Promise<T[]> {
  if (rows.length === 0) return [];
  const results = (await db.batch(
    rows.map((r) =>
      db
        .update(servers)
        .set({ aiEnrichedAt: claimTime })
        .where(
          and(
            eq(servers.id, r.id),
            r.aiEnrichedAt
              ? eq(servers.aiEnrichedAt, r.aiEnrichedAt)
              : isNull(servers.aiEnrichedAt),
          ),
        )
        .returning({ id: servers.id }),
    ) as any,
  )) as { id: string }[][];
  const won = new Set(results.flat().map((r) => r.id));
  return rows.filter((r) => won.has(r.id));
}

/** A re-claimed writeup row: releases back to its previous ai_enriched_at on failure. */
function toReclaimed(c: {
  id: string;
  name: string;
  url: string;
  description: string;
  category: string;
  tools: string | null;
  remoteEndpointUrl?: string | null;
  setupSource?: string | null;
  installSource?: string | null;
  installKind?: string | null;
  installCommand?: string | null;
  aiEnrichedAt: Date | null;
}): ClaimedRow {
  return {
    id: c.id,
    name: c.name,
    url: c.url,
    description: c.description,
    category: c.category,
    tools: c.tools,
    remoteEndpointUrl: c.remoteEndpointUrl,
    setupSource: c.setupSource,
    installSource: c.installSource,
    installKind: c.installKind,
    installCommand: c.installCommand,
    previousEnrichedAt: c.aiEnrichedAt,
    pass: 'writeup',
  };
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
    const githubToken = getGithubToken(env);
    const claimTime = new Date();

    const url = new URL(req.url);
    const queryBatch = Number(
      url.searchParams.get('batchSize') || url.searchParams.get('limit'),
    );
    const batchSize =
      Number.isFinite(queryBatch) && queryBatch > 0
        ? Math.min(Math.floor(queryBatch), 24)
        : DEFAULT_BATCH_SIZE;
    // ?pass=install claims only install picks: README + registry checks and at
    // most one Jev call each, no OpenAI. Run as extra jobs per tick so the
    // install backlog isn't limited to the slots left over after write-ups,
    // which are capped for OpenAI spend (see AI_CONTENT_DEDICATED_RUNS).
    const installOnly = url.searchParams.get('pass') === 'install';
    const recheckBefore = new Date(claimTime.getTime() - INSTALL_RECHECK_MS);

    // Order and eligibility live in lib/aiContentQueue.ts. Install-only runs
    // (?pass=install) skip the write-up passes entirely.
    // Pass 1: writeups older than their listing's latest source change.
    // Claimed like stale re-checks: a failure releases back to the previous
    // ai_enriched_at, so the row stays ahead of the queue.
    const claimedChanged: ClaimedRow[] = installOnly
      ? []
      : (
          await claimReclaimable(
            db,
            await changedCandidates(db, claimTime, batchSize),
            claimTime,
          )
        ).map((c) => ({ ...toReclaimed(c), changed: true }));

    // Pass 2: atomically claim the highest-demand never-enriched or
    // missing-writeup listings.
    const newSlots = installOnly ? 0 : batchSize - claimedChanged.length;
    const claimedNew =
      newSlots > 0
        ? ((await db
            .update(servers)
            .set({ aiEnrichedAt: claimTime })
            .where(inArray(servers.id, newCandidateIds(db, newSlots)))
            .returning({
              id: servers.id,
              name: servers.name,
              url: servers.url,
              description: servers.description,
              category: servers.category,
              tools: servers.tools,
              remoteEndpointUrl: servers.remoteEndpointUrl,
              setupSource: servers.setupSource,
              installSource: installSourceColumn,
              installKind: servers.installKind,
              installCommand: servers.installCommand,
            })) as Omit<ClaimedRow, 'pass'>[])
        : [];

    const claimedWriteup: ClaimedRow[] = claimedNew.map((c) => ({
      ...c,
      pass: 'writeup' as const,
    }));

    // Pass 3: writeups past their demand-based age (90 or 180 days).
    let claimedStale: ClaimedRow[] = [];
    const staleSlots = newSlots - claimedNew.length;
    if (staleSlots > 0) {
      const candidates = await claimReclaimable(
        db,
        await staleCandidates(db, claimTime, staleSlots),
        claimTime,
      );
      if (candidates.length > 0) {
        claimedStale = candidates.map((c) => toReclaimed(c));
      }
    }

    let claimedInstall: ClaimedRow[] = [];
    let claimedMetadata: ClaimedRow[] = [];
    const writeupCount =
      claimedChanged.length + claimedWriteup.length + claimedStale.length;
    const leftover = batchSize - writeupCount;
    if (leftover > 0) {
      // Eligibility, order and the bounded index walk: lib/aiContentQueue.ts.
      const installPass = { installOnly, recheckBefore };
      const installClaim = await claimInstallIds(
        db,
        installPass,
        claimTime,
        await installCandidateIds(db, installPass, leftover),
      );
      claimedInstall = installClaim.map((c) => ({
        ...c,
        pass: 'install' as const,
      }));
    }

    const leftoverAfterInstall = leftover - claimedInstall.length;
    if (!installOnly && leftoverAfterInstall > 0) {
      const metaRows = await db
        .select({
          id: servers.id,
          name: servers.name,
          url: servers.url,
          description: servers.description,
          category: servers.category,
          tools: servers.tools,
          remoteEndpointUrl: servers.remoteEndpointUrl,
        })
        .from(servers)
        .where(
          and(
            servableWhere,
            hasWriteup,
            or(isNull(servers.authType), isNull(servers.pricingModel)),
          ),
        )
        .orderBy(desc(servers.views), asc(servers.createdAt))
        .limit(leftoverAfterInstall);
      claimedMetadata = metaRows.map((c) => ({
        ...c,
        pass: 'metadata' as const,
      }));
    }

    const claimed = [
      ...claimedChanged,
      ...claimedWriteup,
      ...claimedStale,
      ...claimedInstall,
      ...claimedMetadata,
    ];
    const stats = {
      claimed: claimed.length,
      claimedChanged: claimedChanged.length,
      claimedNew: claimedWriteup.length,
      claimedStale: claimedStale.length,
      claimedInstall: claimedInstall.length,
      claimedMetadata: claimedMetadata.length,
      enriched: 0,
      skippedThin: 0,
      skippedJev: 0,
      skippedEmpty: 0,
      installPicked: 0,
      metadataFilled: 0,
      failed: 0,
      budgetStopped: false,
    };
    const keep = new Set<string>();
    let budgetHit = false;

    for (let i = 0; i < claimed.length && !budgetHit; i += CONCURRENCY) {
      const chunk = claimed.slice(i, i + CONCURRENCY);

      const results = await Promise.all(
        chunk.map(async (server) => {
          const gh = parseGithubUrl(server.url);
          const readme = gh
            ? await fetchGithubReadme(gh.owner, gh.repo, githubToken, gh)
            : null;
          const cleanedDesc = cleanListingDescription(server.description) || '';
          const signalInput = {
            name: server.name,
            description: server.description,
            url: server.url,
            readme,
          };

          if (server.pass === 'metadata') {
            const fields = await classifyListingFields(signalInput);
            return { server, fields };
          }

          if (server.pass === 'install') {
            const hint = await pickInstallCommand(signalInput);
            return { server, hint };
          }

          if (!readme && cleanedDesc.length < MIN_MATERIAL_CHARS) {
            return { server, thin: true as const };
          }

          const review = await reviewListing({
            name: server.name,
            description: server.description,
            url: server.url,
          });
          if (review.reviewed) {
            await upsertSignals(db, server.id, reviewColumns(review));
          }
          if (shouldSkipAiWriteup(review)) {
            return { server, skipJev: true as const };
          }

          const [fields, hint] = await Promise.all([
            classifyListingFields(signalInput),
            pickInstallCommand(signalInput),
          ]);
          const outcome = await generateListingContent({
            name: server.name,
            description: server.description,
            category: fields.category || server.category,
            isCategoryConfirmed: Boolean(fields.category),
            url: server.url,
            readme,
            tools: parseServerTools(server.tools),
            remoteEndpointUrl: server.remoteEndpointUrl,
            omitStructured: true,
          });
          return { server, outcome, fields, hint };
        }),
      );

      for (const r of results) {
        if ('thin' in r) {
          stats.skippedThin++;
          await markWriteupSkipped(db, r.server.id);
          keep.add(r.server.id);
          continue;
        }
        if ('skipJev' in r) {
          stats.skippedJev++;
          await markWriteupSkipped(db, r.server.id);
          keep.add(r.server.id);
          continue;
        }
        if (r.server.pass === 'metadata' && 'fields' in r && r.fields) {
          const fields = r.fields;
          const updatePayload: Record<string, unknown> = {};
          // Fill only, like authType: pricing an owner or admin set outlasts
          // the model's guess.
          if (fields.pricingModel)
            updatePayload.pricingModel = sql`COALESCE(${servers.pricingModel}, ${fields.pricingModel})`;
          // Fill only: an auth type set by hand outlasts the model's guess.
          if (fields.authType)
            updatePayload.authType = sql`COALESCE(${servers.authType}, ${fields.authType})`;
          if (
            fields.category &&
            r.server.category === DEFAULT_SUBMIT_CATEGORY
          ) {
            updatePayload.category = fields.category;
          }
          if (Object.keys(updatePayload).length > 0) {
            await db
              .update(servers)
              .set(updatePayload as any)
              .where(eq(servers.id, r.server.id));
            stats.metadataFilled++;
          }
          keep.add(r.server.id);
          continue;
        }
        if ('hint' in r && r.server.pass === 'install') {
          // installDueWhere already skips protected rows; checking here too
          // keeps every install write behind the one rule.
          const cached = !mayReplaceInstall(r.server, 'llm')
            ? {}
            : r.hint
              ? { ...installHintToCache(r.hint), installSource: 'llm' as const }
              : await submittedOrClearedInstall(db, r.server.id);
          await updateServerAndInstallSource(db, r.server.id, {
            ...cached,
            installExtractedAt: claimTime,
          });
          stats.installPicked++;
          keep.add(r.server.id);
          continue;
        }
        const o = 'outcome' in r ? r.outcome : undefined;
        if (o?.status === 'ok') {
          const updatePayload: Record<string, unknown> = {
            aiSummary: o.content.summary,
            aiOverview: o.content.overview || null,
            aiDoc: o.content.doc || null,
            aiDocAt: claimTime,
            aiUseCases: o.content.useCases.length
              ? JSON.stringify(o.content.useCases)
              : null,
            aiFeatures: o.content.features.length
              ? JSON.stringify(o.content.features)
              : null,
            aiEnvVars: o.content.envVars.length
              ? JSON.stringify(o.content.envVars)
              : null,
            aiFaq: o.content.faq.length ? JSON.stringify(o.content.faq) : null,
            aiFaqAt: claimTime,
          };

          const fields = 'fields' in r ? r.fields : undefined;
          const category = fields?.category || o.content.category;
          if (category && r.server.category === DEFAULT_SUBMIT_CATEGORY) {
            updatePayload.category = category;
          }
          // Fill only: every refresh used to replace pricing an owner had set
          // (Opus Growth, Dec 2026: "Paid with a 7-day trial" went back to
          // the model's 'freemium'). People correct it in the dashboard or
          // admin edit; the model only fills an empty field.
          const pricingModel = fields?.pricingModel || o.content.pricingModel;
          if (pricingModel)
            updatePayload.pricingModel = sql`COALESCE(${servers.pricingModel}, ${pricingModel})`;
          // Fill only, like endpoint discovery: a refresh used to replace a
          // hand-set auth type (Bitpont: 'other', keyless discovery but
          // authorized actions) with the model's 'none' on every rewrite.
          const authType = fields?.authType || o.content.authType;
          if (authType)
            updatePayload.authType = sql`COALESCE(${servers.authType}, ${authType})`;
          if (o.content.license) updatePayload.license = o.content.license;
          if (
            o.content.compatibleClients &&
            o.content.compatibleClients.length > 0
          ) {
            updatePayload.compatibleClients = JSON.stringify(
              o.content.compatibleClients,
            );
          }

          updatePayload.installExtractedAt = claimTime;
          const hint = 'hint' in r ? r.hint : undefined;
          const cached = hint ? installHintToCache(hint) : null;
          // The writeup's own install pick never went through the registry
          // check pickInstallCommand applies to README candidates, so it could
          // land on a tool the README merely uses (`npx -y playwright-core`,
          // `npx -y shadcn@latest`) and ship it as the listing's install.
          // A launcher given this listing's own args is left alone.
          const llmInstall = o.content.install;
          const llmPackage =
            llmInstall?.kind === 'stdio'
              ? (llmInstall.package ??
                llmInstall.args?.[llmInstall.args.length - 1])
              : null;
          const llmInstallForeign =
            !cached &&
            !!llmPackage &&
            llmInstall?.kind === 'stdio' &&
            runsBarePackage(llmInstall.args, llmPackage) &&
            (await packageBelongsElsewhere(
              llmInstall.command,
              llmPackage,
              r.server.url,
            ));
          const install = cached || (llmInstallForeign ? null : llmInstall);
          if (!mayReplaceInstall(r.server, 'llm')) {
            // Keep the registry's, owner's or admin's install
            // (lib/installSource.ts).
          } else if (cached) {
            Object.assign(updatePayload, cached, { installSource: 'llm' });
          } else if (install && 'kind' in install) {
            updatePayload.installSource = 'llm';
            updatePayload.installKind = install.kind;
            updatePayload.installCommand =
              install.kind === 'stdio' ? (install.command ?? null) : null;
            updatePayload.installArgs =
              install.kind === 'stdio' &&
              install.args &&
              install.args.length > 0
                ? JSON.stringify(install.args)
                : null;
            updatePayload.installPackage = install.package ?? null;
            updatePayload.installConfidence = install.confidence;
          } else {
            Object.assign(
              updatePayload,
              await submittedOrClearedInstall(db, r.server.id),
            );
          }

          // Tags from the fixed vocabulary, confirmed by Jev against the new
          // writeup and install data (lib/tagClassifier.ts). null = Jev
          // unavailable: keep whatever tags the listing already has.
          const tags = await classifyTags({
            name: r.server.name,
            description: r.server.description,
            url: r.server.url,
            aiSummary: o.content.summary,
            aiOverview: o.content.overview,
            tools: r.server.tools,
            installKind: ('installKind' in updatePayload
              ? updatePayload.installKind
              : r.server.installKind) as string | null,
            installCommand: ('installCommand' in updatePayload
              ? updatePayload.installCommand
              : r.server.installCommand) as string | null,
          });
          if (tags) updatePayload.tags = JSON.stringify(tags);

          await updateServerAndInstallSource(db, r.server.id, updatePayload);
          stats.enriched++;
          keep.add(r.server.id);
        } else if (o?.status === 'skip' && o.reason === 'empty') {
          // The model had nothing usable to say about this input. Retrying
          // the same input next tick gets the same answer, and a released
          // never-enriched row goes straight back to the top of the claim
          // order, so treat it like a thin skip: record the attempt (the
          // 90-day stale re-check picks it up again) instead of releasing it.
          stats.skippedEmpty++;
          await markWriteupSkipped(db, r.server.id);
          keep.add(r.server.id);
        } else {
          stats.failed++;
          if (o?.status === 'budget') budgetHit = true;
          // The summary line only counts failures; this says which listing
          // and why (LLM error code, empty/unusable output, budget stop).
          console.warn(
            `[ai-content] ${r.server.pass} failed for ${r.server.id}: ${
              o ? `${o.status} (${o.reason})` : 'no outcome'
            }`,
          );
        }
      }
    }

    // Release every claimed row we didn't complete: failures, plus anything left unprocessed
    // when a budget stop broke the loop. Never-enriched releases return to NULL (top
    // priority again); stale re-checks release back to their previous ai_enriched_at, not
    // NULL, so a re-check that keeps failing doesn't masquerade as brand-new backlog.
    const unreleased = claimed.filter((c) => !keep.has(c.id));
    const releaseNew = unreleased
      .filter((c) => c.pass === 'writeup' && c.previousEnrichedAt === undefined)
      .map((c) => c.id);
    const releaseStale = unreleased.filter(
      (c) => c.pass === 'writeup' && c.previousEnrichedAt !== undefined,
    );
    const releaseInstall = unreleased
      .filter((c) => c.pass === 'install')
      .map((c) => c.id);
    if (releaseNew.length > 0) {
      await db
        .update(servers)
        .set({ aiEnrichedAt: null })
        .where(inArray(servers.id, releaseNew));
    }
    for (const row of releaseStale) {
      await db
        .update(servers)
        .set({ aiEnrichedAt: row.previousEnrichedAt })
        .where(eq(servers.id, row.id));
    }
    // A failed refresh of a changed row backs off (see changedCandidates);
    // after CHANGED_MAX_FAILURES the change is dropped and the row waits for
    // the normal demand-based cycle.
    const failedChanged = releaseStale.filter((c) => c.changed);
    if (failedChanged.length > 0) {
      await db.batch(
        failedChanged.map((c) =>
          db
            .insert(listingSignals)
            .values({
              serverId: c.id,
              contentRefreshFailedAt: claimTime,
              contentRefreshFailures: 1,
            })
            .onConflictDoUpdate({
              target: listingSignals.serverId,
              set: {
                contentRefreshFailedAt: claimTime,
                contentRefreshFailures: sql`CASE WHEN ${listingSignals.contentRefreshFailures} + 1 >= ${CHANGED_MAX_FAILURES} THEN 0 ELSE ${listingSignals.contentRefreshFailures} + 1 END`,
                contentChangedAt: sql`CASE WHEN ${listingSignals.contentRefreshFailures} + 1 >= ${CHANGED_MAX_FAILURES} THEN NULL ELSE ${listingSignals.contentChangedAt} END`,
              },
            }),
        ) as any,
      );
    }
    // A refreshed changed row starts the next change with a clean count.
    const refreshedChanged = claimed
      .filter((c) => c.changed && keep.has(c.id))
      .map((c) => c.id);
    if (refreshedChanged.length > 0) {
      await db
        .update(listingSignals)
        .set({ contentRefreshFailedAt: null, contentRefreshFailures: 0 })
        .where(inArray(listingSignals.serverId, refreshedChanged));
    }
    if (releaseInstall.length > 0) {
      await db
        .update(servers)
        .set({ installExtractedAt: null })
        .where(inArray(servers.id, releaseInstall));
    }
    stats.budgetStopped = budgetHit;

    // Install-only runs go many per tick; the backlog counts below each scan
    // every active listing, so they're left to the regular run's summary.
    if (installOnly) {
      return NextResponse.json({
        success: true,
        ...stats,
        // A short batch means the backlog is empty; the scheduler skips the
        // tick's remaining install-only runs (CronJob.drainable).
        drained: stats.claimedInstall < batchSize,
        message: `AI content (install-only): picked ${stats.installPicked} of ${stats.claimedInstall} claimed, failed ${stats.failed}.`,
      });
    }

    const [remaining, dueForRecheck, changedWaiting] = await Promise.all([
      countNewBacklog(db),
      countStaleDue(db, new Date()),
      countChanged(db, new Date()),
    ]);

    const [{ installRemaining }] = await db
      .select({ installRemaining: sql<number>`count(*)` })
      .from(servers)
      .where(
        and(
          servableWhere,
          isNull(servers.installExtractedAt),
          sql`NOT ${installProtectedSql}`,
        ),
      );

    const [{ docRemaining }] = await db
      .select({ docRemaining: sql<number>`count(*)` })
      .from(servers)
      .where(and(servableWhere, isNull(servers.aiDoc)));

    return NextResponse.json({
      success: true,
      ...stats,
      remaining,
      dueForRecheck,
      changedWaiting,
      installRemaining,
      docRemaining,
      githubAuth: Boolean(githubToken),
      message:
        `AI content: enriched ${stats.enriched} (${stats.claimedChanged} changed, ${stats.claimedNew} new, ${stats.claimedStale} re-checked), ` +
        `install ${stats.installPicked}, metadata ${stats.metadataFilled}, ` +
        `skipped-thin ${stats.skippedThin}, skipped-jev ${stats.skippedJev}, skipped-empty ${stats.skippedEmpty}, failed ${stats.failed}${
          stats.budgetStopped ? ' (stopped — LLM spend cap/outage)' : ''
        }. ~${changedWaiting} changed since writeup, ~${remaining} never-enriched, ~${dueForRecheck} due for re-check, ~${installRemaining} install-unchecked, ~${docRemaining} without a writeup.`,
    });
  } catch (error: any) {
    // Drizzle wraps the D1 error in `cause`; its message is the actual reason
    // ("Failed query: ..." alone doesn't say what D1 objected to). Log both as
    // strings: Workers Logs kept only the stack of the Error object, so the
    // message and cause never reached the dashboard.
    console.error(
      'AI content cron error:',
      String(error?.message ?? error),
      String(error?.cause?.message ?? ''),
      error?.stack ?? '',
    );
    return NextResponse.json(
      { error: error?.message || 'Internal Server Error' },
      { status: 500 },
    );
  }
}
