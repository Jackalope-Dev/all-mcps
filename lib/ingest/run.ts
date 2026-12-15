import { and, eq, gt, lt, or } from 'drizzle-orm';
import type { drizzle } from 'drizzle-orm/d1';
import { servers } from '../../db/schema';
import { DEFAULT_SUBMIT_CATEGORY, normalizeCategory } from '../categories';
import { classifyCategory } from '../categoryClassifier';
import { withD1Retry } from '../d1Retry';
import { cleanListingDescription } from '../description';
import { parseServerName } from '../displayName';
import { isGenericListingName } from '../genericName';
import { fetchGithubRepo, parseGithubUrl } from '../listingEnrich';
import { buildListingSlug } from '../listingIntake';
import { alignListings } from '../listingReview';
import { registryFor } from '../packageRegistry';
import { checkRepo, classifyRepoResponse, type RepoStatus } from '../repoCheck';
import { upsertSignals } from '../signalStore';
import {
  findNearDuplicateCandidates,
  normalizeNameSiteKey,
  normalizePackageKey,
  normalizeUrlKey,
} from '../urlDedup';
import { isSafeSubmissionUrl, normalizeUrl } from '../urlSafety';
import { newListingInstallColumns } from './installColumns';
import { registryPackageKey } from './registryBackfill';
import {
  type RegistryRefreshResult,
  refreshRegistryInstalls,
} from './registryRefresh';
import { findRepoIdentityMismatch } from './repoIdentity';
import { type IngestCandidate, ingestRejectReason } from './sources';

type Db = ReturnType<typeof drizzle>;

export type IngestOptions = {
  now: Date;
  /** New listings to create this run; the rest wait for the next one. */
  maxNew: number;
  /** Stop starting new candidates after this epoch-ms. */
  deadline: number;
  githubToken: string | null;
  /**
   * Installs of existing listings to bring in line with their updated
   * registry entries this run (registry candidates only; 0 turns it off).
   */
  maxInstallRefresh?: number;
};

export type IngestResult = {
  fetched: number;
  belowFloor: Record<string, number>;
  alreadyListed: number;
  inserted: number;
  flagged: number;
  sameProject: number;
  deadOnArrival: number;
  /** New candidates left for the next run (cap or deadline reached). */
  deferred: number;
  /** Existing listings' installs refreshed from their registry entries. */
  installRefresh?: RegistryRefreshResult;
  /** The refresh threw: new listings still went ahead; keep the cursor. */
  installRefreshFailed?: boolean;
};

function packageKeyOf(
  command: string | null | undefined,
  pkg: string | null | undefined,
): string | null {
  return normalizePackageKey(registryFor(command), pkg);
}

/**
 * Keys of everything already on file, any status, so a removed or pending row
 * still blocks a re-import. Four short columns rather than whole rows: this
 * is the one full read per run. `idsByPackage` (version pins ignored, as the
 * registry backfill matches) finds the listings an updated registry entry
 * declares.
 */
async function loadExistingKeys(db: Db) {
  const rows = await db
    .select({
      id: servers.id,
      url: servers.url,
      installCommand: servers.installCommand,
      installPackage: servers.installPackage,
    })
    .from(servers);
  const urlKeys = new Set<string>();
  const packageKeys = new Set<string>();
  const idsByPackage = new Map<string, string[]>();
  for (const r of rows) {
    urlKeys.add(normalizeUrlKey(r.url));
    const pk = packageKeyOf(r.installCommand, r.installPackage);
    if (pk) packageKeys.add(pk);
    const rk = registryPackageKey(r.installCommand, r.installPackage);
    if (!rk) continue;
    const ids = idsByPackage.get(rk);
    if (ids) ids.push(r.id);
    else idsByPackage.set(rk, [r.id]);
  }
  return { urlKeys, packageKeys, idsByPackage };
}

/**
 * New candidates, strongest first: a hosted endpoint someone can connect to,
 * then a known repo with stars, then an installable package. A run inserts at
 * most MAX_NEW, so when a burst outruns it (the registry took ~2k entries a
 * day in Dec 2026) the ones a user can actually use land first and the rest
 * wait for the next run. Stable, so equal candidates keep source order.
 */
export function rankBySignal(fresh: IngestCandidate[]): IngestCandidate[] {
  const score = (c: IngestCandidate) =>
    (c.remoteEndpointUrl ? 4 : 0) +
    Math.min(Math.log10((c.githubStars ?? 0) + 1), 3) +
    (parseGithubUrl(c.url) ? 1 : 0) +
    (c.installPackage ? 1 : 0);
  return fresh
    .map((c, i) => ({ c, i, s: score(c) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((x) => x.c);
}

/**
 * Exact-key dedupe against the catalog and within the batch, plus the quality
 * floor. Pure, so the "what is new" rule is tested without a database.
 */
export function selectNewCandidates(
  candidates: IngestCandidate[],
  existing: { urlKeys: Set<string>; packageKeys: Set<string> },
): {
  fresh: IngestCandidate[];
  alreadyListed: number;
  belowFloor: Record<string, number>;
} {
  const belowFloor: Record<string, number> = {};
  const seenUrl = new Set(existing.urlKeys);
  const seenPkg = new Set(existing.packageKeys);
  const fresh: IngestCandidate[] = [];
  let alreadyListed = 0;
  for (const raw of candidates) {
    const url = normalizeUrl(raw.url);
    if (!isSafeSubmissionUrl(url)) {
      belowFloor['unsafe url'] = (belowFloor['unsafe url'] ?? 0) + 1;
      continue;
    }
    const c = { ...raw, url };
    const urlKey = normalizeUrlKey(url);
    const pkgKey = packageKeyOf(c.installCommand, c.installPackage);
    if (seenUrl.has(urlKey) || (pkgKey && seenPkg.has(pkgKey))) {
      alreadyListed++;
      continue;
    }
    const reason = ingestRejectReason(c);
    if (reason) {
      belowFloor[reason] = (belowFloor[reason] ?? 0) + 1;
      continue;
    }
    seenUrl.add(urlKey);
    if (pkgKey) seenPkg.add(pkgKey);
    fresh.push(c);
  }
  return { fresh, alreadyListed, belowFloor };
}

/**
 * First free id for `name`: the slug, else slug-2, slug-3… Ids under
 * `slug-` are a range (`-` sorts just before `.`), not `LIKE 'slug-%'`: D1
 * rejects a LIKE pattern over 50 bytes ("pattern too complex"), and a long
 * registry name failed the whole ingest run (Dec 2026).
 */
async function freeListingId(db: Db, name: string): Promise<string> {
  const base = buildListingSlug(name);
  const taken = new Set(
    (
      await db
        .select({ id: servers.id })
        .from(servers)
        .where(
          or(
            eq(servers.id, base),
            and(gt(servers.id, `${base}-`), lt(servers.id, `${base}.`)),
          ),
        )
    ).map((r) => r.id),
  );
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

type SourceCheck = {
  status: RepoStatus;
  stars: number | null;
  fork: boolean;
  description: string | null;
  homepage: string | null;
};

/** One look at the source: GitHub's API for repos (stars, fork, archived), a HEAD otherwise. */
async function checkSource(
  c: IngestCandidate,
  token: string | null,
): Promise<SourceCheck> {
  const gh = parseGithubUrl(c.url);
  if (gh) {
    try {
      const res = await fetchGithubRepo(gh.owner, gh.repo, token);
      if (!res.ok) {
        return {
          status: classifyRepoResponse(res.status),
          stars: null,
          fork: false,
          description: null,
          homepage: null,
        };
      }
      const data = res.data as typeof res.data & { fork?: boolean };
      return {
        status: classifyRepoResponse(200, data),
        stars: data.stargazers_count ?? null,
        fork: Boolean(data.fork),
        description: data.description ?? null,
        homepage: data.homepage ?? null,
      };
    } catch {
      return {
        status: 'unknown',
        stars: null,
        fork: false,
        description: null,
        homepage: null,
      };
    }
  }
  const check = await checkRepo(c.url, token, c.websiteUrl);
  return {
    status: check.status,
    stars: check.stars,
    fork: false,
    description: null,
    homepage: null,
  };
}

/**
 * Near-duplicate verdict for a candidate the exact keys let through.
 * 'skip' when Jev is sure it is the same project (a duplicate only splits
 * traffic and reviews); a reason string when a human should look; null when
 * clear. Without Jev, only a corroborated match (same name+site, or same
 * website host) is flagged — a shared name alone is common and meaningless.
 */
async function nearDuplicateVerdict(
  db: Db,
  c: IngestCandidate,
): Promise<'skip' | string | null> {
  const near = await findNearDuplicateCandidates(db, {
    url: c.url,
    name: c.name,
    websiteUrl: c.websiteUrl,
  });
  let flag: string | null = null;
  for (const other of near) {
    const alignment = await alignListings(
      { name: c.name, description: c.description, url: c.url },
      { name: other.name, description: other.description, url: other.url },
    );
    if (alignment === 'same') return 'skip';
    if (alignment === 'different') continue;
    if (alignment === 'needs_review') {
      flag ??= `Jev: needs review vs '${other.id}'`;
      continue;
    }
    const sameNameSite =
      normalizeNameSiteKey(c.name, c.websiteUrl) !== '' &&
      normalizeNameSiteKey(c.name, c.websiteUrl) ===
        normalizeNameSiteKey(other.name, other.websiteUrl);
    if (sameNameSite) flag ??= `possible duplicate of '${other.id}'`;
  }
  return flag;
}

/**
 * The name a new listing is stored under. Sources hand us raw repo or package ids,
 * and a repo literally called `mcp` (`corsair-dev/mcp`) or a bare `mcp` then shows
 * as "MCP" in the digest, search and LLM context. Those get the readable form
 * ("Corsair Dev MCP"). An `@scope/pkg` name with no install package is kept: the
 * install fallback guesses the npm package from it.
 */
export function listingNameFor(c: IngestCandidate): string {
  if (!isGenericListingName(c.name)) return c.name;
  if (c.name.trim().startsWith('@') && !c.installPackage) return c.name;
  return parseServerName(c.name, c.url).displayName;
}

/**
 * Insert new candidates as pending, ingested listings (no submitterEmail), so
 * the stale sweep, Jev triage, the imported-listing gate and auto-promote
 * take it from there exactly as they do for the weekly script's imports.
 */
export async function ingestCandidates(
  db: Db,
  candidates: IngestCandidate[],
  opts: IngestOptions,
): Promise<IngestResult> {
  const existing = await withD1Retry('ingest existing keys', () =>
    loadExistingKeys(db),
  );
  const selected = selectNewCandidates(candidates, existing);
  const { alreadyListed, belowFloor } = selected;
  const fresh = rankBySignal(selected.fresh);
  const result: IngestResult = {
    fetched: candidates.length,
    belowFloor,
    alreadyListed,
    inserted: 0,
    flagged: 0,
    sameProject: 0,
    deadOnArrival: 0,
    deferred: 0,
  };

  // Entries already listed: their install follows the registry's when it
  // changed (same rule and guards as the backfill). Before the new listings,
  // whose source checks can use up the deadline.
  const maxInstallRefresh = opts.maxInstallRefresh ?? 0;
  if (
    maxInstallRefresh > 0 &&
    candidates.some((c) => c.source === 'official-registry')
  ) {
    try {
      result.installRefresh = await refreshRegistryInstalls(
        db,
        candidates,
        existing.idsByPackage,
        {
          now: opts.now,
          maxChanges: maxInstallRefresh,
          deadline: opts.deadline,
        },
      );
    } catch (err) {
      const cause = (err as { cause?: unknown })?.cause;
      console.warn(
        '[ingest] registry install refresh failed:',
        err instanceof Error ? err.message.slice(0, 300) : String(err),
        cause instanceof Error ? `cause: ${cause.message}` : '',
      );
      result.installRefreshFailed = true;
    }
  }

  for (let i = 0; i < fresh.length; i++) {
    if (result.inserted >= opts.maxNew || Date.now() > opts.deadline) {
      result.deferred = fresh.length - i;
      break;
    }
    const c = fresh[i];

    const source = await checkSource(c, opts.githubToken);
    if (source.status === 'gone' || source.status === 'archived') {
      result.deadOnArrival++;
      continue;
    }
    const checked: IngestCandidate = {
      ...c,
      githubStars: source.stars ?? c.githubStars,
      fork: c.fork || source.fork,
      description: c.description || source.description || '',
      websiteUrl:
        c.websiteUrl ||
        (source.homepage && isSafeSubmissionUrl(source.homepage)
          ? source.homepage
          : undefined),
    };
    const lateReason = ingestRejectReason(checked);
    if (lateReason) {
      belowFloor[lateReason] = (belowFloor[lateReason] ?? 0) + 1;
      continue;
    }

    const dup = await nearDuplicateVerdict(db, checked);
    if (dup === 'skip') {
      result.sameProject++;
      continue;
    }
    const repoMismatch = findRepoIdentityMismatch(checked);
    const reviewFlagged = Boolean(dup || repoMismatch);

    let category = normalizeCategory(checked.category);
    if (category === DEFAULT_SUBMIT_CATEGORY) {
      const classified = await classifyCategory(
        {
          name: checked.name,
          description: checked.description,
          url: checked.url,
        },
        category,
      );
      if (classified.fromJev) category = classified.category;
    }

    // install_source goes to listing_signals (servers is at D1's column cap).
    const { installSource, ...install } =
      newListingInstallColumns(checked, opts.now) ?? {};
    const remoteEndpointUrl =
      checked.remoteEndpointUrl &&
      isSafeSubmissionUrl(checked.remoteEndpointUrl)
        ? checked.remoteEndpointUrl
        : null;
    // `existing` was loaded when the run started. A run that overlapped this
    // one (the run lease in app/api/cron/ingest keeps them apart, unless one
    // outlives the lease) may have inserted this entry since: on Dec 9-10
    // 2026 two runs did, a few seconds apart, and left twin listings.
    const [taken] = await db
      .select({ id: servers.id })
      .from(servers)
      .where(eq(servers.url, checked.url))
      .limit(1);
    if (taken) {
      result.sameProject++;
      continue;
    }

    const name = listingNameFor(checked);
    const id = await freeListingId(db, name);

    try {
      await db.insert(servers).values({
        id,
        name,
        url: checked.url,
        websiteUrl: checked.websiteUrl || null,
        description:
          cleanListingDescription(checked.description) ||
          'No description provided.',
        category,
        // modelcontextprotocol reference servers are the one Official grant
        // made without an admin: the repo itself is the evidence.
        ...(checked.url
          .toLowerCase()
          .includes('github.com/modelcontextprotocol/servers')
          ? {
              isOfficial: true,
              officialSource: 'reference',
              officialEvidenceUrl: checked.url,
            }
          : { isOfficial: false }),
        status: 'pending',
        reviewFlagged,
        githubStars: checked.githubStars ?? null,
        remoteEndpointUrl,
        createdAt: opts.now,
        ...install,
      });
    } catch (err) {
      // A concurrent run took the id, or a constraint we did not foresee:
      // skip this one, the next run retries it.
      console.warn(`[ingest] insert failed for ${id}:`, err);
      continue;
    }

    // The source check above is the same evidence the stale sweep's repo
    // phase gathers, so record it now: the imported-listing gate waits for
    // repoStatus before it decides, and pending rows get no health checks.
    await upsertSignals(db, id, {
      discoveredVia: checked.source,
      ...(installSource ? { installSource } : {}),
      ...(source.status !== 'unknown'
        ? {
            repoStatus: source.status,
            repoCheckedAt: opts.now,
            repoGoneCount: 0,
          }
        : {}),
      ...(source.stars !== null ? { repoStars: source.stars } : {}),
    });

    result.inserted++;
    if (reviewFlagged) result.flagged++;
  }
  return result;
}
