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
  type SQL,
  sql,
} from 'drizzle-orm';
import type { drizzle } from 'drizzle-orm/d1';
import { listingSignals, servers } from '../db/schema';
import { installProtectedSql, installSourceColumn } from './installSourceSql';

/**
 * Which listings the ai-content cron spends its LLM budget on, and in what
 * order. The catalog is far larger than a day of enrichment, so the order
 * decides whether people find a fresh writeup on the pages they actually open.
 *
 * Each tick fills its batch in this order:
 *   1. Changed: the listing's source moved on since its writeup — the health
 *      cron set listing_signals.content_changed_at (new README, release or
 *      tools) after servers.ai_enriched_at. A writeup that describes an old
 *      version is worse than none, so these jump the queue, but at most once
 *      per CHANGED_MIN_INTERVAL_MS (see there).
 *   2. Never enriched (or summarized without a writeup), by demand.
 *   3. Stale, by demand: 90 days for a listing anyone uses, 180 days for one
 *      with no views, copies or upvotes and under 10 stars / 100 npm downloads.
 *      Nobody is reading those pages, and a change still refreshes them via (1).
 * Install validation and metadata passes take whatever slots are left.
 *
 * Every pass is limited to servable listings (lib/servability.ts): a listing
 * the stale sweep has flagged is out of search and noindexed, so a writeup for
 * it reaches nobody. Unmodified forks with no traction of their own are held
 * too: the stale sweep flags them, and the upstream listing already has the
 * writeup. A listing with no README to read and a too-short description costs
 * no LLM call either way — the route marks it thin before calling the model.
 *
 * The pure functions below are the same rules as the SQL, for tests and for
 * anyone reading a single row.
 */

export const CONTENT_STALE_MS = 90 * 24 * 60 * 60 * 1000;
export const LOW_DEMAND_STALE_MS = 180 * 24 * 60 * 60 * 1000;
const DEMAND_MIN_STARS = 10;
const DEMAND_MIN_NPM = 100;
const FORK_HOLD_MAX_STARS = 10;

export type DemandInput = {
  views?: number | null;
  copies?: number | null;
  upvotes?: number | null;
  githubStars?: number | null;
  npmDownloads?: number | null;
};

/** Anyone uses or looks at this listing. */
export function hasDemand(r: DemandInput): boolean {
  return (
    (r.views ?? 0) > 0 ||
    (r.copies ?? 0) > 0 ||
    (r.upvotes ?? 0) > 0 ||
    (r.githubStars ?? 0) >= DEMAND_MIN_STARS ||
    (r.npmDownloads ?? 0) >= DEMAND_MIN_NPM
  );
}

/** How old a writeup may get before the stale pass refreshes it. */
export function staleAfterMs(r: DemandInput): number {
  return hasDemand(r) ? CONTENT_STALE_MS : LOW_DEMAND_STALE_MS;
}

/** An unmodified fork with no traction of its own: not worth a writeup. */
export function isHeldFromEnrichment(r: {
  repoForkOf?: string | null;
  githubStars?: number | null;
}): boolean {
  return r.repoForkOf != null && (r.githubStars ?? 0) < FORK_HOLD_MAX_STARS;
}

type Instant = Date | string | number | null | undefined;

function toMs(v: Instant): number | null {
  if (v == null) return null;
  const ms = v instanceof Date ? v.getTime() : new Date(v).getTime();
  return Number.isNaN(ms) ? null : ms;
}

/** The source changed after the current writeup was generated. */
export function needsChangeRefresh(r: {
  aiEnrichedAt?: Instant;
  contentChangedAt?: Instant;
}): boolean {
  const enriched = toMs(r.aiEnrichedAt);
  const changed = toMs(r.contentChangedAt);
  return enriched != null && changed != null && changed > enriched;
}

// --- SQL mirrors of the rules above -------------------------------------

/** Active and not flagged — lib/servability.ts. */
export const servableWhere = and(
  eq(servers.status, 'active'),
  isNull(servers.staleFlaggedAt),
) as SQL;

/** NOT isHeldFromEnrichment. Needs listing_signals left-joined. */
const notHeldWhere = sql`NOT (${listingSignals.repoForkOf} IS NOT NULL AND coalesce(${servers.githubStars}, 0) < ${FORK_HOLD_MAX_STARS})`;

/** hasDemand. */
const demandWhere = sql`(${servers.views} > 0 OR ${servers.copies} > 0 OR ${servers.upvotes} > 0 OR coalesce(${servers.githubStars}, 0) >= ${DEMAND_MIN_STARS} OR coalesce(${servers.npmDownloads}, 0) >= ${DEMAND_MIN_NPM})`;

/**
 * Most-used first. Leads with idx_servers_status_popularity's columns so D1
 * walks the index and stops after the batch instead of sorting the catalog.
 */
const demandOrder = [
  desc(servers.views),
  desc(servers.copies),
  desc(servers.upvotes),
  sql`${servers.githubStars} IS NULL`,
  desc(servers.githubStars),
  desc(servers.npmDownloads),
  asc(servers.createdAt),
];

type Db = ReturnType<typeof drizzle>;

/** Columns a claimed row needs, without the ai_* blobs (Worker memory). */
const claimColumns = {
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
  aiEnrichedAt: servers.aiEnrichedAt,
};

/**
 * Minimum gap between refreshes of one writeup by the changed pass. Busy repos
 * edit their README or cut a release most days, and each refresh rewrote the
 * whole page body and moved its sitemap lastmod and JSON-LD dateModified. In
 * Nov 2026 a quarter of the listings sitemap claimed a same-day change, and a
 * page whose LLM text is rewritten daily reads as auto-generated, the pattern
 * the 2026 spam updates demoted. A change still lands, at most monthly.
 */
const CHANGED_MIN_INTERVAL_MS = 30 * 24 * 60 * 60 * 1000;

/** A changed row whose refresh failed waits this long before it is tried again. */
const CHANGED_RETRY_MS = 24 * 60 * 60 * 1000;
/** Failed refreshes of one change before it is dropped back to the normal cycle. */
export const CHANGED_MAX_FAILURES = 3;

/**
 * Pass 1: writeups older than their listing's latest source change. A row
 * whose refresh just failed backs off for CHANGED_RETRY_MS, so one listing
 * with a persistent LLM error can't take a slot every tick.
 */
export function changedCandidates(db: Db, now: Date, limit: number) {
  return db
    .select(claimColumns)
    .from(servers)
    .innerJoin(listingSignals, eq(listingSignals.serverId, servers.id))
    .where(
      and(
        changedDueWhere(now),
        or(
          isNull(listingSignals.contentRefreshFailedAt),
          lt(
            listingSignals.contentRefreshFailedAt,
            new Date(now.getTime() - CHANGED_RETRY_MS),
          ),
        ),
      ),
    )
    .orderBy(...demandOrder)
    .limit(limit);
}

/**
 * Pass 2 (ids only, for the atomic claim subquery): never enriched, or
 * summarized without a writeup. A summarized row whose writeup was skipped
 * carries aiDoc = '' and drops out.
 */
export function newCandidateIds(db: Db, limit: number) {
  return db
    .select({ id: servers.id })
    .from(servers)
    .leftJoin(listingSignals, eq(listingSignals.serverId, servers.id))
    .where(
      and(
        servableWhere,
        notHeldWhere,
        or(
          isNull(servers.aiEnrichedAt),
          and(isNull(servers.aiDoc), isNotNull(servers.aiSummary)),
        ),
      ),
    )
    .orderBy(...demandOrder)
    .limit(limit);
}

/** Pass 3: writeups past staleAfterMs for their listing's demand. */
export function staleCandidates(db: Db, now: Date, limit: number) {
  const demandCutoff = new Date(now.getTime() - CONTENT_STALE_MS);
  const quietCutoff = new Date(now.getTime() - LOW_DEMAND_STALE_MS);
  return db
    .select(claimColumns)
    .from(servers)
    .leftJoin(listingSignals, eq(listingSignals.serverId, servers.id))
    .where(
      and(
        servableWhere,
        notHeldWhere,
        isNotNull(servers.aiEnrichedAt),
        or(
          lt(servers.aiEnrichedAt, quietCutoff),
          and(lt(servers.aiEnrichedAt, demandCutoff), demandWhere),
        ),
      ),
    )
    .orderBy(...demandOrder)
    .limit(limit);
}

/** Never-enriched servable listings that are not held — the backlog size. */
export async function countNewBacklog(db: Db): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)` })
    .from(servers)
    .leftJoin(listingSignals, eq(listingSignals.serverId, servers.id))
    .where(and(servableWhere, notHeldWhere, isNull(servers.aiEnrichedAt)));
  return Number(row?.n ?? 0);
}

/** Listings whose writeup is due under the stale rule. */
export async function countStaleDue(db: Db, now: Date): Promise<number> {
  const demandCutoff = new Date(now.getTime() - CONTENT_STALE_MS);
  const quietCutoff = new Date(now.getTime() - LOW_DEMAND_STALE_MS);
  const [row] = await db
    .select({ n: sql<number>`count(*)` })
    .from(servers)
    .leftJoin(listingSignals, eq(listingSignals.serverId, servers.id))
    .where(
      and(
        servableWhere,
        notHeldWhere,
        isNotNull(servers.aiEnrichedAt),
        or(
          lt(servers.aiEnrichedAt, quietCutoff),
          and(lt(servers.aiEnrichedAt, demandCutoff), demandWhere),
        ),
      ),
    );
  return Number(row?.n ?? 0);
}

/** Writeups waiting on a source change. */
export async function countChanged(db: Db, now: Date): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)` })
    .from(servers)
    .innerJoin(listingSignals, eq(listingSignals.serverId, servers.id))
    .where(changedDueWhere(now));
  return Number(row?.n ?? 0);
}

/** Changed since its writeup, and that writeup is past the minimum interval. */
function changedDueWhere(now: Date) {
  return and(
    servableWhere,
    notHeldWhere,
    isNotNull(servers.aiEnrichedAt),
    gt(listingSignals.contentChangedAt, servers.aiEnrichedAt),
    lt(servers.aiEnrichedAt, new Date(now.getTime() - CHANGED_MIN_INTERVAL_MS)),
  );
}

// --- Install pass --------------------------------------------------------

/**
 * A real writeup exists (excludes NULL and the '' skip marker). octet_length,
 * not `!= ''`: it reads the stored size without loading the writeup from its
 * overflow pages, and the install walk tests it on every row it pages over.
 */
export const hasWriteup = sql`octet_length(${servers.aiDoc}) > 0`;

/** Index entries per page of the install-candidate walk. */
const INSTALL_SCAN_PAGE = 1000;
/** Ids per claim UPDATE, well under D1's 100 bound parameters. */
const INSTALL_CLAIM_CHUNK = 50;

type InstallPass = {
  /** ?pass=install: also takes rows still queued for a writeup, and re-checks. */
  installOnly: boolean;
  /** A listing with no install found is re-checked at most once before this. */
  recheckBefore: Date;
};

/**
 * Due for an install pick (cheap columns only). Also the claim's guard. An
 * install the registry, the owner or an admin wrote is never due: the pick
 * could not replace it (lib/installSource.ts), so claiming it only spends a
 * README fetch and a Jev call.
 */
function installDueWhere({ installOnly, recheckBefore }: InstallPass): SQL {
  const due = installOnly
    ? or(
        isNull(servers.installExtractedAt),
        // No install found last time, but the repo has moved on since (a README
        // often gains its install command later). At most weekly, so busy repos
        // don't re-pick on every commit.
        and(
          isNull(servers.installPackage),
          gt(servers.lastCommitAt, servers.installExtractedAt),
          lt(servers.installExtractedAt, recheckBefore),
        ),
      )
    : isNull(servers.installExtractedAt);
  return and(due, sql`NOT ${installProtectedSql}`) as SQL;
}

/**
 * Whether an active row is an install candidate. ai_doc (the large writeup)
 * comes last so SQLite only compares it for rows that pass the cheap tests.
 */
function installCandidateWhere(pass: InstallPass): SQL {
  return and(
    isNull(servers.staleFlaggedAt),
    installDueWhere(pass),
    // The regular pass waits for a write-up, which picks an install itself;
    // install-only runs also take listings still queued for one, skipping
    // only those marked thin (aiDoc '').
    pass.installOnly
      ? or(isNull(servers.aiDoc), hasWriteup)
      : and(isNotNull(servers.aiEnrichedAt), hasWriteup),
  ) as SQL;
}

type ScanCursor = {
  views: number;
  copies: number;
  upvotes: number;
  rid: number;
};

/**
 * Up to `limit` install candidates, most-used first (views, copies, upvotes).
 *
 * This used to be the subquery of one `UPDATE … WHERE id IN (SELECT …
 * ORDER BY views, upvotes, created_at LIMIT n)`. That ORDER BY skipped
 * `copies`, so it could not follow idx_servers_status_popularity: D1 had to
 * read every eligible active row (whole rows, ai_doc writeups included) and
 * sort them to return 24. Once the install backlog thinned, that was most of
 * the catalog on every run, and the statement failed in production several
 * times a day ("Failed query: update servers set install_extracted_at …").
 *
 * Now each statement walks at most INSTALL_SCAN_PAGE entries in index order
 * (keyset on views, copies, upvotes, rowid) and only reports which of them
 * qualify, so no single query scans the catalog and the walk stops as soon as
 * the batch is full.
 */
export async function installCandidateIds(
  db: Db,
  pass: InstallPass,
  limit: number,
): Promise<string[]> {
  const ids: string[] = [];
  if (limit <= 0) return ids;
  const candidate = installCandidateWhere(pass);
  let after: ScanCursor | null = null;
  for (;;) {
    const rows: (ScanCursor & { id: string | null })[] = await db
      .select({
        rid: sql<number>`rowid`,
        views: servers.views,
        copies: servers.copies,
        upvotes: servers.upvotes,
        id: sql<string | null>`CASE WHEN ${candidate} THEN ${servers.id} END`,
      })
      .from(servers)
      .where(
        after === null
          ? eq(servers.status, 'active')
          : and(
              eq(servers.status, 'active'),
              sql`(${servers.views}, ${servers.copies}, ${servers.upvotes}, rowid) < (${after.views}, ${after.copies}, ${after.upvotes}, ${after.rid})`,
            ),
      )
      .orderBy(
        desc(servers.views),
        desc(servers.copies),
        desc(servers.upvotes),
        sql`rowid desc`,
      )
      .limit(INSTALL_SCAN_PAGE);
    for (const r of rows) {
      if (!r.id) continue;
      ids.push(r.id);
      if (ids.length >= limit) return ids;
    }
    if (rows.length < INSTALL_SCAN_PAGE) return ids;
    const last = rows[rows.length - 1];
    after = {
      views: Number(last.views),
      copies: Number(last.copies),
      upvotes: Number(last.upvotes),
      rid: Number(last.rid),
    };
  }
}

/**
 * Claims install candidates picked by installCandidateIds. The UPDATE
 * re-checks that each row is still due, so an overlapping run that picked the
 * same ids can't claim them twice: a claimed row's install_extracted_at is
 * now, which is neither NULL nor before recheckBefore.
 */
export async function claimInstallIds(
  db: Db,
  pass: InstallPass,
  claimTime: Date,
  ids: string[],
) {
  const claimed: {
    id: string;
    name: string;
    url: string;
    description: string;
    category: string;
    tools: string | null;
    remoteEndpointUrl?: string | null;
    setupSource?: string | null;
  }[] = [];
  for (let i = 0; i < ids.length; i += INSTALL_CLAIM_CHUNK) {
    const rows = await db
      .update(servers)
      .set({ installExtractedAt: claimTime })
      .where(
        and(
          inArray(servers.id, ids.slice(i, i + INSTALL_CLAIM_CHUNK)),
          installDueWhere(pass),
        ),
      )
      .returning({
        id: servers.id,
        name: servers.name,
        url: servers.url,
        description: servers.description,
        category: servers.category,
        tools: servers.tools,
        remoteEndpointUrl: servers.remoteEndpointUrl,
        // No install_source: a protected row is never claimed (installDueWhere).
        setupSource: servers.setupSource,
      });
    claimed.push(...rows);
  }
  // Keep the walk's demand order (RETURNING order is unspecified).
  const order = new Map(ids.map((id, i) => [id, i]));
  return claimed.sort(
    (a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0),
  );
}
