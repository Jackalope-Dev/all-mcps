import { getCloudflareContext } from '@opennextjs/cloudflare';
import { and, asc, desc, eq, notInArray } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import { NextResponse } from 'next/server';
import {
  listingSignals,
  serverHealthChecks,
  servers,
} from '../../../../db/schema';
import { isCronAuthorized } from '../../../../lib/cronAuth';
import { cronServerColumns } from '../../../../lib/cronServerColumns';
import {
  backoffChanged,
  type EndpointBackoffState,
  nextBackoffState,
  shouldProbeEndpoint,
} from '../../../../lib/endpointBackoff';
import { getGithubToken, githubApiHeaders } from '../../../../lib/githubAuth';
import {
  batchableRepoSlug,
  fetchRepoSnapshotRest,
  fetchRepoSnapshots,
  type RepoSnapshot,
} from '../../../../lib/githubBatch';
import { healthDueSql, healthPrioritySql } from '../../../../lib/healthTier';
import {
  resolveInstallConfig,
  resolveInstallFromText,
  toCachedInstallFields,
} from '../../../../lib/installConfig';
import {
  type InstallSource,
  installSourceOfResolved,
  mayReplaceInstall,
} from '../../../../lib/installSource';
import {
  fetchListingReadme,
  isCatalogReadme,
  parseGithubUrl,
} from '../../../../lib/listingEnrich';
import {
  listingRenderChanged,
  refreshListingPages,
} from '../../../../lib/listingPageRefresh';
import { callMcpEndpoint, partialScanOf } from '../../../../lib/mcpIntrospect';
import {
  npmPackageFor,
  packageOwnership,
} from '../../../../lib/packageRegistry';
import { readTextCapped } from '../../../../lib/readCapped';
import { githubRepoSlug } from '../../../../lib/repoUrl';
import type {
  PartialToolScan,
  ToolDefinition,
} from '../../../../lib/securityProfile';
import { storeSecurityProfile } from '../../../../lib/securityProfileStore';
import { upsertSignals } from '../../../../lib/signalStore';
import { parseToolsFromReadme } from '../../../../lib/tools/parseToolsFromReadme';
import { probeRemoteEndpoint } from '../../../../lib/tools/verifyRemoteEndpoint';
import { isSafeSubmissionUrl } from '../../../../lib/urlSafety';
import { websiteHasReciprocalBadge } from '../../../../lib/verification';

/**
 * Best-effort npm last-month downloads for a package name. Returns null if not on npm.
 *
 * Guards against a degenerate-name quirk in npm's API: querying a name that isn't a real
 * package (e.g. "." from a misparsed "pip install ." dev instruction) can return HTTP 200
 * with a registry-wide aggregate instead of a 404 — observed as 674 billion "downloads"
 * for a single listing. A valid per-package response always echoes the queried name back
 * in `package`; the aggregate response omits it, so checking that field rejects it. The
 * ceiling below is a second backstop against any other npm response shape carrying an
 * implausible count — no real single package sees anywhere near that volume.
 *
 * 'missing' (not a package, or npm 404s it) is a definite answer and clears the stored
 * count; null is a hiccup and keeps it. Treating both as a hiccup kept counts borrowed
 * from a previous, wrong install package forever (shadcn's 46M on listings that had
 * since moved to their own package).
 */
async function fetchNpmDownloads(
  pkg: string,
): Promise<number | 'missing' | null> {
  const name = pkg.trim();
  if (
    !name ||
    /^[.\-_]+$/.test(name) ||
    /\s/.test(name) ||
    name.includes('://')
  )
    return 'missing';
  try {
    const res = await fetch(
      `https://api.npmjs.org/downloads/point/last-month/${encodeURIComponent(name)}`,
      {
        headers: { 'User-Agent': 'AllMCPs-Health-Checker' },
        signal: AbortSignal.timeout(8000),
      },
    );
    if (res.status === 404) return 'missing';
    if (!res.ok) return null;
    const data = (await res.json()) as { downloads?: number; package?: string };
    if (typeof data.downloads !== 'number' || data.package !== name)
      return null;
    // No real single npm package has ever cleared ~1B monthly downloads.
    if (data.downloads > 1_000_000_000) return null;
    return data.downloads;
  } catch {
    return null;
  }
}

/**
 * Monthly downloads at which a count is checked against the package's own
 * metadata. Below it a wrong attribution barely moves rankings, and skipping
 * the check keeps registry calls to the few listings it matters for.
 */
const NPM_OWNERSHIP_CHECK_MIN = 10_000;

/**
 * The listing's npm downloads, or null. Only a real npm install has them: a
 * non-npm listing keeps null rather than borrowing a same-named package's
 * count. A large count must also belong to the listing: many installs run a
 * generic tool (`npx shadcn@latest add …`, `npx playwright-core install`), and
 * crediting that tool's downloads gave UI kits 46M and a test runner 490M.
 */
async function resolveNpmDownloads(server: HealthRow): Promise<number | null> {
  const npmName = npmPackageFor(server);
  if (!npmName) return null;
  const fetched = await fetchNpmDownloads(npmName);
  if (fetched === 'missing') return null;
  if (fetched === null) return server.npmDownloads ?? null;
  // Only a GitHub listing can be matched against the package's source repo.
  if (fetched < NPM_OWNERSHIP_CHECK_MIN || !githubRepoSlug(server.url))
    return fetched;
  const owned = await packageOwnership(
    server.installCommand,
    server.installPackage,
    server.url,
  );
  if (owned === null) return server.npmDownloads ?? null;
  return owned ? fetched : null;
}

/** README text at `path` on the default branch, or null (missing, or a catalog README). */
async function fetchReadmeText(
  slug: string,
  path: string,
): Promise<string | null> {
  try {
    const res = await fetch(
      `https://raw.githubusercontent.com/${slug}/HEAD/${path}`,
      {
        headers: { 'User-Agent': 'AllMCPs-Health-Checker' },
        signal: AbortSignal.timeout(10000),
      },
    );
    if (!res.ok) return null;
    // A catalog README describes other servers; nothing here may read it
    // as this listing's (see isCatalogReadme).
    const text = await readTextCapped(res, MAX_README_BYTES);
    const [owner, repo] = slug.split('/');
    return isCatalogReadme(text, owner, repo) ? null : text;
  } catch {
    return null;
  }
}

/**
 * Listings per run. Due listings come first (lib/healthTier.ts: popular ones
 * daily, the long tail weekly); GitHub repos are read 50 to a GraphQL query
 * and READMEs are downloaded only when their blob id changed, so most
 * listings cost one npm call at most.
 */
const BATCH_SIZE = 150;
/** Listings checked at once. Each makes a few sequential fetches. */
const CONCURRENCY = 6;
/**
 * Bounds server_health_checks per listing — see db/schema.ts for why. At the
 * daily cadence of the busiest listings, 96 rows is about three months of
 * history; enough for the detail page's trend strip.
 */
const HEALTH_HISTORY_LIMIT = 96;
/** Statements per db.batch. */
const WRITE_CHUNK = 40;
/**
 * Body caps for the README and website reads (lib/readCapped.ts). One
 * listing's website served a 62 MB binary, and reading it whole put every
 * fast cron tick over the Worker's memory limit for days (Dec 2026); its
 * results are written at the end of the batch, so it stayed due and did it
 * again on the next tick.
 */
const MAX_README_BYTES = 512 * 1024;
const MAX_WEBSITE_BYTES = 1024 * 1024;
/** A cached endpoint must fail twice this far apart before its install is cleared. */
const ENDPOINT_CONFIRM_MS = 24 * 60 * 60 * 1000;

type Db = ReturnType<typeof drizzle>;
type HealthRow = Awaited<ReturnType<typeof selectDueListings>>[number];

async function selectDueListings(db: Db, now: Date) {
  return db
    .select({
      ...cronServerColumns,
      readmeHash: listingSignals.readmeHash,
      latestReleaseTag: listingSignals.latestReleaseTag,
      endpointFailures: listingSignals.endpointFailures,
      endpointRetryAt: listingSignals.endpointRetryAt,
      endpointBlockedReason: listingSignals.endpointBlockedReason,
      endpointBackoffUrl: listingSignals.endpointBackoffUrl,
      installSource: listingSignals.installSource,
    })
    .from(servers)
    .leftJoin(listingSignals, eq(listingSignals.serverId, servers.id))
    .where(and(eq(servers.status, 'active'), healthDueSql(now)))
    .orderBy(healthPrioritySql(), asc(servers.lastCheckedAt))
    .limit(BATCH_SIZE);
}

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

type CheckResult = {
  statements: unknown[];
  installHintUpdated: boolean;
  contentChanged: boolean;
  pageChanged: boolean;
};

async function checkListing(
  db: Db,
  server: HealthRow,
  snapshot: RepoSnapshot | undefined,
  repoSlug: string | null,
  now: Date,
): Promise<CheckResult> {
  let isVerifiedActive = false;
  let healthStatus = 'unknown';
  // True when the check could not reach a verdict this pass (GitHub rate
  // limit or outage): keep the last verdict and record no history row.
  let inconclusive = false;
  // Two independent reciprocal-backlink signals, tracked separately so the
  // repo README badge and the custom-website backlink never overwrite each
  // other on listings that have both. `reciprocalBadgeOk` below is the
  // derived aggregate persisted for the rest of the app.
  let readmeBadgeOk = server.readmeBadgeOk;
  let websiteBacklinkOk = server.websiteBacklinkOk;
  let githubStars: number | null = server.githubStars ?? null;
  let toolsJson: string | null = server.tools ?? null;
  let toolsCheckedAt: Date | null = server.toolsCheckedAt ?? null;
  let toolsError: string | null = server.toolsError ?? null;
  let toolsSource: string | null = server.toolsSource ?? null;
  let lastCommitAt: Date | null = server.lastCommitAt ?? null;
  // undefined = GitHub was not asked this pass; leave the stored value alone.
  let repoForkOf: string | null | undefined;
  let repoCreatedAt: Date | null | undefined;
  let readmeHash = server.readmeHash ?? null;
  let latestReleaseTag = server.latestReleaseTag ?? null;
  let contentChanged = false;
  // Set only when this pass completed a live tools/list, so the security
  // profile is rebuilt from tools we just saw, never from a README guess.
  let liveTools: ToolDefinition[] | null = null;
  // Set with liveTools when that tools/list stopped paging with tools unread.
  let liveToolsPartial: PartialToolScan | undefined;
  let remoteEndpointHealthy: boolean | null =
    server.remoteEndpointHealthy ?? null;
  let remoteEndpointCheckedAt: Date | null =
    server.remoteEndpointCheckedAt ?? null;
  // Endpoint handshakes back off after failures and stop when the endpoint
  // says it blocked us (lib/endpointBackoff.ts). While paused, the endpoint's
  // health and last-checked time stay as last seen: still "Unreachable" with
  // its real date, never re-stamped as checked.
  const backoffPrev: EndpointBackoffState = {
    endpointFailures: server.endpointFailures ?? 0,
    endpointRetryAt: server.endpointRetryAt ?? null,
    endpointBlockedReason: server.endpointBlockedReason ?? null,
    endpointBackoffUrl: server.endpointBackoffUrl ?? null,
  };
  // Null = no endpoint handshake this pass.
  let backoffNext: EndpointBackoffState | null = null;

  const npmDownloads = await resolveNpmDownloads(server);

  let readmeText: string | null = null;

  try {
    if (repoSlug) {
      if (!snapshot || snapshot.kind === 'error') {
        inconclusive = true;
      } else if (snapshot.kind === 'missing') {
        healthStatus = 'offline';
      } else {
        githubStars = snapshot.stars;
        if (snapshot.pushedAt) lastCommitAt = snapshot.pushedAt;
        // Feeds the stale sweep's unmodified-fork rule.
        repoForkOf = snapshot.forkOf;
        // With stars, spots bought stars (lib/repoStars.ts).
        repoCreatedAt = snapshot.createdAt;
        if (snapshot.archived) {
          healthStatus = 'archived';
        } else {
          isVerifiedActive = true;
          healthStatus = 'healthy';
        }

        // A changed README or a new release is new source material for the
        // writeup; the ai-content cron refreshes rows whose
        // content_changed_at is newer than their enrichment. A first
        // sighting only records the hash: it is not a change.
        if (
          (server.readmeHash &&
            snapshot.readmeOid &&
            snapshot.readmeOid !== server.readmeHash) ||
          (server.latestReleaseTag &&
            snapshot.latestReleaseTag &&
            snapshot.latestReleaseTag !== server.latestReleaseTag)
        ) {
          contentChanged = true;
        }
        const readmeChanged =
          snapshot.readmeOid != null && snapshot.readmeOid !== readmeHash;
        readmeHash = snapshot.readmeOid ?? readmeHash;
        latestReleaseTag = snapshot.latestReleaseTag ?? latestReleaseTag;

        // Everything below reads the README, so it only runs when the README
        // changed (or was never read for tools/install). An unchanged blob id
        // means the badge, tool list and install hint we stored still hold.
        const needsReadme =
          readmeChanged ||
          toolsCheckedAt == null ||
          (!server.installExtractedAt && !server.installKind);
        if (needsReadme && snapshot.readmePath) {
          // A monorepo deep link reads its own folder's README; the snapshot's
          // README is the repo root's, which describes every package in it.
          readmeText = parseGithubUrl(server.url)?.path
            ? await fetchListingReadme(server.url)
            : await fetchReadmeText(repoSlug, snapshot.readmePath);
        }
        if (readmeText) {
          readmeBadgeOk = websiteHasReciprocalBadge(readmeText, server.id);
        }

        // GitHub-linked listings are almost always stdio packages (npx/uvx/pip), not a
        // live HTTP endpoint, so the tools/list handshake below never applies to them —
        // this is the only source of tool data they'll ever get. Never overwrite a real
        // live-introspected result with a weaker guess.
        if (readmeText && toolsSource !== 'introspected') {
          toolsCheckedAt = now;
          const parsedTools = parseToolsFromReadme(readmeText);
          // No tools section is the README's style, not a failure, so it
          // records no toolsError (that once filled ~12k rows and buried the
          // real handshake failures). Any earlier tools/source are left alone.
          if (parsedTools.length > 0) {
            toolsJson = JSON.stringify(parsedTools);
            toolsSource = 'readme';
            toolsError = null;
          }
        }
      }
    } else if (!isSafeSubmissionUrl(server.url)) {
      healthStatus = 'offline';
    } else {
      const pingRes = await fetch(server.url, {
        method: 'HEAD',
        signal: AbortSignal.timeout(8000),
      }).catch(() => null);
      if (pingRes && pingRes.status < 500) {
        isVerifiedActive = true;
        healthStatus = 'healthy';
      } else {
        const getRes = await fetch(server.url, {
          method: 'GET',
          signal: AbortSignal.timeout(8000),
        }).catch(() => null);
        if (getRes && getRes.status < 500) {
          isVerifiedActive = true;
          healthStatus = 'healthy';
        } else {
          healthStatus = 'offline';
        }
      }

      // The primary URL can be the very endpoint that blocked us (a listing
      // whose url is its hosted endpoint): no handshake while it's paused.
      if (
        isVerifiedActive &&
        shouldProbeEndpoint(backoffPrev, server.url, now)
      ) {
        const introspection = await callMcpEndpoint(server.url, {
          method: 'tools/list',
        });
        toolsCheckedAt = now;
        if (
          introspection.ok &&
          introspection.tools &&
          introspection.tools.length > 0
        ) {
          liveToolsPartial = partialScanOf(introspection);
          liveTools = introspection.tools.map((t) => ({
            name: t.name,
            description: t.description,
            parameters: t.inputSchema,
          }));
          toolsJson = JSON.stringify(liveTools);
          toolsSource = 'introspected';
          toolsError = null;
        } else if (introspection.authRequired) {
          // Spec-compliant 401 + WWW-Authenticate (RFC 9728) — a real,
          // correctly-configured OAuth-protected MCP server, not a broken
          // one. isVerifiedActive/healthStatus above already reflect this
          // as healthy; this message just needs to not read as a failure.
          toolsError =
            'Requires authentication (OAuth) — tools not introspected by the automated check.';
        } else if (
          !introspection.ok &&
          (await probeRemoteEndpoint(server.url)).verdict === 'not-mcp'
        ) {
          // Most non-GitHub listings link a product or docs page, not an
          // endpoint: it serves HTML to the handshake (or 404s it) and to an
          // SSE GET. That is a website with nothing to introspect, not a
          // broken server, so it records no error. ~7k rows of "HTTP 405" /
          // "No JSON-RPC response" were exactly this.
          toolsError = null;
        } else {
          toolsError = (
            introspection.ok
              ? 'Endpoint responded but returned no tools.'
              : introspection.error || 'Unknown error'
          ).slice(0, 500);
          // Expected, per-listing condition — already recorded on the row as
          // toolsError. console.warn keeps it out of error-level alerting.
          console.warn(
            `[health-cron] tools/list failed for ${server.id} (${server.url}): ${toolsError}`,
          );
        }
      }
    }
  } catch {
    healthStatus = 'offline';
  }

  // Secondary connection method: a listing can declare a hosted endpoint
  // alongside its primary install (e.g. a stdio bridge package that proxies
  // to a real remote server). When present, always prefer a live tools/list
  // handshake against it over whatever the primary path above found — it's
  // the authoritative source the owner pointed us at, not a README guess.
  // Independent try/catch so a flaky remote endpoint can't blow away the
  // primary path's result for this run.
  if (
    server.remoteEndpointUrl &&
    shouldProbeEndpoint(backoffPrev, server.remoteEndpointUrl, now)
  ) {
    try {
      const remoteIntrospection = await callMcpEndpoint(
        server.remoteEndpointUrl,
        { method: 'tools/list' },
      );
      backoffNext = nextBackoffState(
        backoffPrev,
        server.remoteEndpointUrl,
        remoteIntrospection,
        now,
      );
      toolsCheckedAt = now;
      // A successful initialize means the endpoint is up and speaking MCP,
      // tracked separately from healthStatus/isVerifiedActive (which read the
      // *primary* url) so a transient endpoint blip can't trip repo-archival
      // unpublish logic. See lib/qualityScore.ts for where this feeds scoring.
      remoteEndpointHealthy = remoteIntrospection.ok;
      remoteEndpointCheckedAt = now;
      if (
        remoteIntrospection.ok &&
        remoteIntrospection.tools &&
        remoteIntrospection.tools.length > 0
      ) {
        liveToolsPartial = partialScanOf(remoteIntrospection);
        liveTools = remoteIntrospection.tools.map((t) => ({
          name: t.name,
          description: t.description,
          parameters: t.inputSchema,
        }));
        toolsJson = JSON.stringify(liveTools);
        toolsSource = 'introspected';
        toolsError = null;
      } else if (remoteIntrospection.authRequired) {
        toolsError =
          'Requires authentication (OAuth) — tools not introspected by the automated check.';
      } else {
        toolsError = (
          remoteIntrospection.ok
            ? 'Remote endpoint responded but returned no tools.'
            : remoteIntrospection.error || 'Unknown error'
        ).slice(0, 500);
      }
    } catch {
      // A thrown error (network failure, timeout) means the endpoint didn't
      // respond — tools data is left as-is so a blip doesn't erase a good
      // tool list, but health explicitly reflects this as down.
      remoteEndpointHealthy = false;
      remoteEndpointCheckedAt = now;
      backoffNext = nextBackoffState(
        backoffPrev,
        server.remoteEndpointUrl,
        { ok: false, error: 'Connection failed.' },
        now,
      );
    }
  }

  // The website backlink is a separate public-content check from the repo
  // README badge above, so it writes its own signal and never overwrites the
  // README result. Premium listings are checked too: payment doesn't earn
  // dofollow, only the live badge does (lib/linkRel.ts).
  if (server.websiteUrl && isSafeSubmissionUrl(server.websiteUrl)) {
    try {
      const siteRes = await fetch(server.websiteUrl, {
        method: 'GET',
        signal: AbortSignal.timeout(10000),
      });
      websiteBacklinkOk =
        siteRes.ok &&
        websiteHasReciprocalBadge(
          await readTextCapped(siteRes, MAX_WEBSITE_BYTES),
          server.id,
        );
    } catch {
      websiteBacklinkOk = false;
    }
  }

  const reciprocalBadgeOk = readmeBadgeOk || websiteBacklinkOk;

  // Install hint: README first, then description, then deterministic resolve.
  //
  // Skipped entirely once the AI pipeline has validated this listing's install
  // (installExtractedAt set, see db/schema.ts): that pass reads the whole README with
  // context and is the documented source of truth — including when its verdict is
  // "no confident install" and it deliberately voids the fields to null. A regex
  // cannot tell a debugging CLI or an installer CLI from the server itself, so
  // without this guard it reinstated exactly the guesses the LLM had rejected.
  let installFields: ReturnType<typeof toCachedInstallFields> | null = null;
  let installFieldsSource: InstallSource | null = null;
  let installHintUpdated = false;
  // A README parse never replaces (or clears) an install the registry, the
  // owner or an admin wrote (lib/installSource.ts).
  const installReplaceable = mayReplaceInstall(server, 'readme');
  // An unchanged README is not read this pass, so there is nothing new to
  // resolve from: keep the install we already have rather than recompute it
  // from the name and description alone.
  if (
    installReplaceable &&
    !server.installExtractedAt &&
    (readmeText || !server.installKind)
  ) {
    const fromReadme = readmeText
      ? resolveInstallFromText(readmeText, {
          id: server.id,
          name: server.name,
          url: server.url,
        })
      : null;
    // toCachedInstallFields returns null when a resolved install must not be cached,
    // so a README hint that fails that bar falls through to the deterministic resolve.
    installFields = fromReadme ? toCachedInstallFields(fromReadme) : null;
    if (installFields) {
      installHintUpdated = true;
      installFieldsSource = 'readme';
    } else {
      const resolved = resolveInstallConfig({
        id: server.id,
        name: server.name,
        url: server.url,
        description: server.description,
      });
      // Never persist a heuristic: a package name guessed from the listing
      // name can be a stranger's package, and caching it borrows that
      // package's downloads and registry status.
      if (resolved.source !== 'heuristic') {
        installFields = toCachedInstallFields(resolved);
        if (installFields) {
          installHintUpdated = true;
          installFieldsSource = installSourceOfResolved(resolved.source);
        }
      }
    }
  }

  // A cached remote endpoint is a URL we hand to clients as "connect here". Before
  // caching a *new or changed* endpoint, ask it directly, and refuse to store one the
  // probe proves is not MCP. Inconclusive results change nothing; see
  // lib/tools/verifyRemoteEndpoint.ts. Re-verifying endpoints that rot after being
  // cached is scripts/verify-cached-remote-endpoints.ts.
  let clearInstallFields = false;
  if (
    installFields?.installKind === 'remote' &&
    installFields.installPackage !== server.installPackage
  ) {
    const probe = await probeRemoteEndpoint(installFields.installPackage);
    if (probe.verdict === 'not-mcp') {
      installFields = null;
      clearInstallFields = server.installKind === 'remote';
    }
  }

  // A cached remote install (installKind 'remote') is the URL we hand clients
  // as "connect here", and used to be checked only once, when first cached.
  // Handshake it every pass like a declared remoteEndpointUrl: live tools
  // when it answers, and if a probe proves it no longer speaks MCP (an HTML
  // page, a 404) the install is cleared rather than left on the page.
  const cachedEndpoint =
    !server.remoteEndpointUrl &&
    !clearInstallFields &&
    (installFields?.installKind ?? server.installKind) === 'remote'
      ? (installFields?.installPackage ?? server.installPackage)
      : null;
  if (
    cachedEndpoint &&
    cachedEndpoint !== server.url &&
    isSafeSubmissionUrl(cachedEndpoint) &&
    shouldProbeEndpoint(backoffPrev, cachedEndpoint, now)
  ) {
    const handshake = await callMcpEndpoint(cachedEndpoint, {
      method: 'tools/list',
    }).catch(() => null);
    backoffNext = nextBackoffState(
      backoffPrev,
      cachedEndpoint,
      handshake ?? { ok: false, error: 'Connection failed.' },
      now,
    );
    remoteEndpointCheckedAt = now;
    if (handshake?.ok || handshake?.authRequired) {
      remoteEndpointHealthy = true;
      if (handshake.ok && handshake.tools && handshake.tools.length > 0) {
        liveToolsPartial = partialScanOf(handshake);
        liveTools = handshake.tools.map((t) => ({
          name: t.name,
          description: t.description,
          parameters: t.inputSchema,
        }));
        toolsJson = JSON.stringify(liveTools);
        toolsSource = 'introspected';
        toolsError = null;
        toolsCheckedAt = now;
      }
    } else {
      // One bad answer (a deploy's 404, a CDN error page) is not proof. The
      // install is cleared only when the previous check, at least a day
      // earlier, also failed, and never for an owner-managed listing.
      const failedBefore =
        server.remoteEndpointHealthy === false &&
        server.remoteEndpointCheckedAt != null &&
        now.getTime() - new Date(server.remoteEndpointCheckedAt).getTime() >=
          ENDPOINT_CONFIRM_MS;
      remoteEndpointHealthy = false;
      if (failedBefore && !server.ownerUserId && installReplaceable) {
        const probe = await probeRemoteEndpoint(cachedEndpoint);
        if (probe.verdict === 'not-mcp') {
          installFields = null;
          clearInstallFields = true;
          remoteEndpointHealthy = null;
        }
      } else if (server.remoteEndpointHealthy === false) {
        // Keep the first failure's timestamp so the day-apart rule measures
        // from the first sighting.
        remoteEndpointCheckedAt = server.remoteEndpointCheckedAt ?? now;
      }
    }
  }

  // An archived repo is no longer unpublished here: its code (and usually
  // its package) is still there to run, read-only, so it is not stale
  // (lib/staleness.ts). It ranks lower instead. A repo that is actually gone
  // goes through the stale sweep's confirmed 'repo-gone' rule.

  if (inconclusive) {
    isVerifiedActive = Boolean(server.isVerifiedActive);
    healthStatus = server.healthStatus || 'unknown';
  }

  if (liveTools && liveTools.length > 0) {
    const { changed } = await storeSecurityProfile(
      db,
      server.id,
      liveTools,
      undefined,
      now,
      { partialScan: liveToolsPartial },
    );
    if (changed) contentChanged = true;
  }

  const statements: unknown[] = [
    db
      .update(servers)
      .set({
        lastCheckedAt: now,
        isVerifiedActive,
        healthStatus,
        reciprocalBadgeOk,
        readmeBadgeOk,
        websiteBacklinkOk,
        badgeLastCheckedAt: now,
        githubStars,
        lastCommitAt,
        npmDownloads,
        tools: toolsJson,
        toolsCheckedAt,
        toolsError,
        toolsSource,
        remoteEndpointHealthy,
        remoteEndpointCheckedAt,
        ...(remoteEndpointHealthy === true
          ? { remoteEndpointHealthyAt: now }
          : {}),
        ...(installFields
          ? {
              installKind: installFields.installKind,
              installCommand: installFields.installCommand,
              installArgs: installFields.installArgs,
              installPackage: installFields.installPackage,
              installConfidence: installFields.installConfidence,
            }
          : clearInstallFields
            ? {
                installKind: null,
                installCommand: null,
                installArgs: null,
                installPackage: null,
                installConfidence: null,
              }
            : {}),
      })
      .where(eq(servers.id, server.id)),
    // Who wrote the install, beside it in the same batch (servers is at D1's
    // column cap, so it lives in listing_signals).
    ...(installFields || clearInstallFields
      ? [
          upsertSignals(db, server.id, {
            installSource: installFields ? installFieldsSource : null,
          }),
        ]
      : []),
  ];

  const backoffWrite =
    backoffNext && backoffChanged(backoffPrev, backoffNext)
      ? backoffNext
      : null;
  if (
    repoForkOf !== undefined ||
    readmeHash !== (server.readmeHash ?? null) ||
    latestReleaseTag !== (server.latestReleaseTag ?? null) ||
    contentChanged ||
    backoffWrite
  ) {
    statements.push(
      upsertSignals(db, server.id, {
        ...(repoForkOf !== undefined ? { repoForkOf } : {}),
        ...(repoCreatedAt ? { repoCreatedAt } : {}),
        readmeHash,
        latestReleaseTag,
        ...(contentChanged ? { contentChangedAt: now } : {}),
        ...(backoffWrite ?? {}),
      }),
    );
  }

  // Bounded health-check history for the detail-page trend strip. An
  // inconclusive pass records nothing, so a GitHub rate limit never shows up
  // as downtime. Insert, then trim this listing to the newest
  // HEALTH_HISTORY_LIMIT in one statement.
  if (!inconclusive) {
    statements.push(
      db.insert(serverHealthChecks).values({
        serverId: server.id,
        checkedAt: now,
        healthy: isVerifiedActive,
        detail: isVerifiedActive ? null : healthStatus,
        // Only meaningfully set when this listing has a remoteEndpointUrl.
        remoteHealthy: server.remoteEndpointUrl ? remoteEndpointHealthy : null,
      }),
      db
        .delete(serverHealthChecks)
        .where(
          and(
            eq(serverHealthChecks.serverId, server.id),
            notInArray(
              serverHealthChecks.id,
              db
                .select({ id: serverHealthChecks.id })
                .from(serverHealthChecks)
                .where(eq(serverHealthChecks.serverId, server.id))
                .orderBy(desc(serverHealthChecks.checkedAt))
                .limit(HEALTH_HISTORY_LIMIT),
            ),
          ),
        ),
    );
  }

  return {
    statements,
    installHintUpdated,
    contentChanged,
    pageChanged: listingRenderChanged(server, { websiteBacklinkOk }),
  };
}

export async function POST(req: Request) {
  try {
    if (!(await isCronAuthorized(req))) {
      return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
    }

    let env: CloudflareEnv | undefined;
    try {
      const ctx = await getCloudflareContext();
      env = ctx.env;
    } catch {
      throw new Error('Could not get Cloudflare context.');
    }

    if (!env?.DB) {
      throw new Error('Database binding not found');
    }

    const db = drizzle(env.DB as any);
    const githubToken = getGithubToken(env);
    const now = new Date();

    const batch = await selectDueListings(db, now);
    if (batch.length === 0) {
      return NextResponse.json({
        success: true,
        message: 'No listings due for a health check.',
      });
    }

    // One GraphQL round trip per 50 GitHub repos; REST per repo without a token.
    const slugs = new Map<string, string>();
    for (const s of batch) {
      const slug = batchableRepoSlug(s.url);
      if (slug) slugs.set(s.id, slug);
    }
    const uniqueSlugs = [...new Set(slugs.values())];
    const restHeaders = githubApiHeaders(
      null,
      'application/vnd.github+json',
      'AllMCPs-Health-Checker',
    );
    const snapshots: Map<string, RepoSnapshot> = githubToken
      ? await fetchRepoSnapshots(uniqueSlugs, githubToken)
      : new Map(
          await mapWithConcurrency(
            uniqueSlugs,
            CONCURRENCY,
            async (slug) =>
              [slug, await fetchRepoSnapshotRest(slug, restHeaders)] as const,
          ),
        );

    const results = await mapWithConcurrency(batch, CONCURRENCY, (server) => {
      const slug = slugs.get(server.id) ?? null;
      return checkListing(
        db,
        server,
        slug ? snapshots.get(slug) : undefined,
        slug,
        now,
      );
    });

    const statements = results.flatMap((r) => r.statements);
    for (let i = 0; i < statements.length; i += WRITE_CHUNK) {
      await db.batch(statements.slice(i, i + WRITE_CHUNK) as any);
    }

    const pagesToRefresh = batch
      .filter((_, i) => results[i].pageChanged)
      .map((s) => s.id);
    const pages = await refreshListingPages(pagesToRefresh, env);

    const installHintsUpdated = results.filter(
      (r) => r.installHintUpdated,
    ).length;
    const contentChanged = results.filter((r) => r.contentChanged).length;
    return NextResponse.json({
      success: true,
      processed: batch.length,
      installHintsUpdated,
      contentChanged,
      pagesRefreshed: pages.refreshed.length,
      pageRefreshFailed: pages.failed,
      message: `Verified ${batch.length} servers (${installHintsUpdated} install hints, ${contentChanged} content changes, ${pages.refreshed.length}/${pagesToRefresh.length} pages refreshed).`,
    });
  } catch (error) {
    console.error('Cron error:', error);
    return NextResponse.json(
      { error: 'Internal Server Error' },
      { status: 500 },
    );
  }
}
