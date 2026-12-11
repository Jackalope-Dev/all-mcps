import { type SQL, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import type { BrowseParams } from './browseParams';
import { swrEdgeCache } from './edgeCache';
import { OFFICIAL_BOOST, OWNER_VERIFIED_BOOST } from './search';
import { recordSearchMiss } from './searchMisses';
import { servableSql } from './servability';
import {
  type DirectoryFeedItem,
  getFeedItemsByIds,
  searchActiveServerIds,
  snapshotFeedPage,
} from './servers';

/**
 * Server-side search, filter, sort and paging for /browse.
 *
 * The grid used to download the whole catalog (50+ pages of 1,000 rows) and
 * filter it in the browser: tens of megabytes before search worked, a ranking
 * that differed from the API's, and guessed facets (a "Python" filter that
 * matched any name containing "py"). Now every facet is a column test in SQL,
 * text queries go through the same hybrid ranker as /api/v1/search and the
 * MCP server, and the browser receives one page at a time.
 */

export type BrowseResult = {
  /** Organic results. Paid status never changes their order. */
  items: DirectoryFeedItem[];
  /**
   * The labelled "Featured" slot: up to FEATURED_SLOTS paid listings (Premium
   * or an active featured boost) that match the same query and filters, on
   * page one only. Rendered as its own labelled row above the organic list.
   */
  featured: DirectoryFeedItem[];
  /** Matching listings; null on pages after the first, which skip the count. */
  total: number | null;
  /** True when `total` hit the search pool cap, so "500+" is the honest count. */
  capped: boolean;
  /**
   * D1 could not answer and no cached copy exists, so the empty lists mean
   * "try again", not "nothing matches". /api/browse answers 503 for it: sent
   * as a 200 it read as zero results and sat in the edge cache for 5 minutes.
   */
  unavailable?: boolean;
};

/** Ranked search results considered for facets and sorting. */
const SEARCH_POOL = 500;
/** Paid listings shown in the labelled Featured row on page one. */
const FEATURED_SLOTS = 3;
const CACHE_TTL_SECONDS = 300;

/** Install runners per language: the stack filter reads the real install, not the name. */
const STACK_COMMANDS: Record<NonNullable<BrowseParams['stack']>, string[]> = {
  typescript: ['npx', 'bunx', 'npm', 'node', 'pnpm', 'yarn', 'deno'],
  python: ['uvx', 'uv', 'pip', 'pip3', 'pipx', 'python', 'python3'],
  go: ['go'],
  rust: ['cargo'],
};

/** True when anything narrows the set besides the text query and category. */
function hasFacets(p: BrowseParams): boolean {
  return Boolean(
    p.client || p.stack || p.transport || p.pricing || p.auth || p.verified,
  );
}

const VERIFIED_SQL =
  "(s.tools_source = 'introspected' OR s.remote_endpoint_healthy = 1 OR s.install_needs_config IS NOT NULL)";

/** trustMultiplier in lib/search.ts: Official, else owner-verified. Never paid status. */
const TRUST_SQL = `(CASE WHEN s.is_official = 1 THEN ${OFFICIAL_BOOST} WHEN s.owner_verified = 1 THEN ${OWNER_VERIFIED_BOOST} ELSE 1.0 END)`;

function facetConditions(p: BrowseParams): SQL[] {
  const out: SQL[] = [sql.raw(servableSql('s'))];
  if (p.category) out.push(sql`s.category = ${p.category}`);
  if (p.client) {
    // compatible_clients is sparse, so a mention in the listing text counts too
    // (the grid's old rule), now evaluated in SQLite.
    const like = `%${p.client}%`;
    out.push(
      sql`(lower(coalesce(s.compatible_clients, '')) LIKE ${like} OR lower(s.name || ' ' || coalesce(s.description, '')) LIKE ${like})`,
    );
  }
  if (p.stack) {
    out.push(
      sql`lower(coalesce(s.install_command, '')) IN (${sql.join(
        STACK_COMMANDS[p.stack].map((c) => sql`${c}`),
        sql`, `,
      )})`,
    );
  }
  if (p.transport === 'remote') {
    out.push(
      sql`(s.install_kind = 'remote' OR s.remote_endpoint_url IS NOT NULL)`,
    );
  } else if (p.transport === 'stdio') {
    out.push(sql`s.install_kind = 'stdio'`);
  }
  if (p.pricing)
    out.push(sql`lower(coalesce(s.pricing_model, '')) = ${p.pricing}`);
  if (p.auth) out.push(sql`lower(coalesce(s.auth_type, '')) = ${p.auth}`);
  if (p.verified) out.push(sql.raw(VERIFIED_SQL));
  return out;
}

/**
 * Premium or an active featured boost (lib/featuredStatus.ts isFeaturedListing).
 *
 * Written as two index lookups because the plain OR form
 * (`is_premium = 1 OR coalesce(featured_until, 0) > ?`) can use neither index:
 * SQLite walked every servable row and loaded each one to find the handful of
 * paid listings, 0.1-2.3 s a query on prod D1. The id set is the same (every
 * caller's WHERE already holds servableSql, so status = 'active' here drops
 * nothing), found in a few ms.
 */
function featuredSql(nowSec: number): SQL {
  return sql`s.rowid IN (SELECT rowid FROM servers WHERE status = 'active' AND is_premium = 1 UNION ALL SELECT rowid FROM servers WHERE status = 'active' AND featured_until > ${nowSec})`;
}

/**
 * A-Z key matching what the card shows (parseServerName in lib/displayName.ts):
 * `s.name` is usually "org/repo" and the card titles the repo part, so sorting
 * the raw name ordered rows by org ("acme/postgres" before "beta/accessibility").
 * The key is the text after the last "/" (SQLite has no lastIndexOf: rtrim the
 * name by every character except "/" to get the prefix, then skip its length),
 * with "-"/"_" read as spaces like humanize(). A bare "mcp" repo is titled by
 * its org, so those sort by the org instead.
 */
const NAME_LEAF_SQL = `substr(s.name, length(rtrim(s.name, replace(s.name, '/', ''))) + 1)`;
const DISPLAY_NAME_SORT_SQL = `replace(replace(ltrim(CASE WHEN lower(${NAME_LEAF_SQL}) = 'mcp' AND instr(s.name, '/') > 0 THEN s.name ELSE ${NAME_LEAF_SQL} END, '@'), '-', ' '), '_', ' ')`;

/**
 * ORDER BY for a sort mode. Popular mirrors engagementScore in lib/search.ts
 * (with step functions standing in for the logs, which SQLite lacks);
 * trending divides raw engagement by listing age in days + 2 so newer
 * listings with activity rise. Both are weighted by the same quality
 * multiplier (trust lift included), and so is relevance with no text query
 * (views). Literal metrics (most viewed/upvoted, newest, A-Z) stay literal.
 * Paid status is not an input: Featured listings get the labelled slot
 * (selectFeatured), never a better organic position.
 */
function orderBy(p: BrowseParams, nowSec: number, ranked: boolean): SQL {
  const quality =
    sql.raw(`(CASE WHEN s.health_status = 'archived' THEN 0.6 WHEN s.health_status = 'offline' THEN 0.5 ELSE 1.0 END)
    * (CASE WHEN ${VERIFIED_SQL} THEN 1.15 ELSE 1.0 END) * ${TRUST_SQL}`);
  const starPoints =
    sql.raw(`(CASE WHEN coalesce(s.github_stars, 0) >= 10000 THEN 12
    WHEN coalesce(s.github_stars, 0) >= 1000 THEN 9
    WHEN coalesce(s.github_stars, 0) >= 100 THEN 6
    WHEN coalesce(s.github_stars, 0) >= 10 THEN 3 ELSE 0 END)`);
  const npmPoints =
    sql.raw(`(CASE WHEN coalesce(s.npm_downloads, 0) >= 100000 THEN 10
    WHEN coalesce(s.npm_downloads, 0) >= 10000 THEN 8
    WHEN coalesce(s.npm_downloads, 0) >= 1000 THEN 6
    WHEN coalesce(s.npm_downloads, 0) >= 100 THEN 4
    WHEN coalesce(s.npm_downloads, 0) >= 10 THEN 2 ELSE 0 END)`);
  switch (p.sort) {
    case 'relevance':
      // A text search arrives ranked (the trust lift is already in that
      // order); with no query, relevance is views with the same lift.
      return ranked
        ? sql`j.key ASC`
        : sql`s.views * ${sql.raw(TRUST_SQL)} DESC, s.views DESC, s.id`;
    case 'popular':
      return sql`(s.upvotes * 5 + s.copies + s.views * 0.05 + ${starPoints} + ${npmPoints}) * ${quality} DESC, s.created_at DESC, s.id`;
    case 'trending':
      return sql`(s.upvotes * 10 + s.copies * 4 + s.views * 0.1
        + min(coalesce(s.github_stars, 0) * 0.1, 40) + min(coalesce(s.npm_downloads, 0) * 0.05, 25))
        * ${quality}
        / ((${nowSec} - coalesce(s.created_at, ${nowSec})) / 86400.0 + 2) DESC, s.created_at DESC, s.id`;
    case 'most_upvoted':
      return sql`s.upvotes DESC, coalesce(s.github_stars, 0) DESC, s.id`;
    case 'most_viewed':
      return sql`s.views DESC, s.id`;
    case 'newest':
      return sql`s.created_at DESC, s.id DESC`;
    case 'alpha':
      return sql`${sql.raw(DISPLAY_NAME_SORT_SQL)} COLLATE NOCASE ASC, s.name COLLATE NOCASE ASC, s.id`;
  }
}

/** Page ids + total for params, entirely in SQL. `rankedIds` scopes and orders a text search. */
async function selectPage(
  db: ReturnType<typeof drizzle>,
  p: BrowseParams,
  rankedIds: string[] | null,
  now: Date,
): Promise<{ ids: string[]; total: number | null; featuredIds: string[] }> {
  const nowSec = Math.floor(now.getTime() / 1000);
  // One bound parameter however many ids: json_each unpacks the array in
  // SQLite, which also gives each id its rank (j.key) for relevance order.
  const from = rankedIds
    ? // CROSS JOIN pins json_each as the outer loop, so each id is one primary-key
      // lookup. As a plain JOIN SQLite scanned every servers row against the id
      // list: 12.4M rows read and ~3s per query for 402 ids on prod D1 (6ms now),
      // which failed outright when D1 was busy (500s on /api/browse).
      sql`json_each(${JSON.stringify(rankedIds)}) j CROSS JOIN servers s ON s.id = j.value`
    : sql`servers s`;
  const where = sql.join(facetConditions(p), sql` AND `);
  const firstPage = p.offset === 0;
  const [rows, countRows, featuredRows] = await Promise.all([
    db.all<{ id: string }>(
      sql`SELECT s.id AS id FROM ${from} WHERE ${where} ORDER BY ${orderBy(p, nowSec, rankedIds != null)} LIMIT ${p.limit} OFFSET ${p.offset}`,
    ),
    // The grid keeps page one's total, so later pages skip the count scan.
    firstPage
      ? db.all<{ n: number }>(
          sql`SELECT count(*) AS n FROM ${from} WHERE ${where}`,
        )
      : Promise.resolve(null),
    // The labelled Featured row: paid listings that match the same search and
    // filters, in their organic order. Kept out of the organic ORDER BY.
    firstPage
      ? db.all<{ id: string }>(
          sql`SELECT s.id AS id FROM ${from} WHERE ${where} AND ${featuredSql(nowSec)} ORDER BY ${orderBy(p, nowSec, rankedIds != null)} LIMIT ${FEATURED_SLOTS}`,
        )
      : Promise.resolve([]),
  ]);
  return {
    ids: rows.map((r) => r.id),
    total: countRows ? Number(countRows[0]?.n ?? 0) : null,
    featuredIds: featuredRows.map((r) => r.id),
  };
}

function cacheKey(p: BrowseParams): string {
  // v5: A-Z sorts by the displayed name, not the org prefix. v4: Official /
  // owner-verified trust lift in relevance, popular and trending. v3: organic
  // order no longer puts paid listings first.
  return `browse/v5/${JSON.stringify(p)}`;
}

async function getDb(): Promise<ReturnType<typeof drizzle> | null> {
  try {
    const { getCloudflareContext } = await import('@opennextjs/cloudflare');
    const ctx = await getCloudflareContext();
    const env = ctx?.env as { DB?: unknown } | undefined;
    return env?.DB ? drizzle(env.DB as any) : null;
  } catch {
    return null;
  }
}

export async function browseCatalog(
  p: BrowseParams,
  now = new Date(),
): Promise<BrowseResult> {
  const db = await getDb();
  if (!db) {
    // Local dev without D1: newest-first snapshot, unfiltered.
    const { items, total } = snapshotFeedPage(p.offset, p.limit);
    return { items, featured: [], total, capped: false };
  }

  // Stale-while-revalidate, kept per colo and globally in R2: the search and
  // count scan took up to ~55s on a busy D1, and a per-colo cache alone
  // missed for most visitors (thin traffic per colo), so a tap on a homepage
  // "Popular" chip often waited on the full search.
  const cached = await swrEdgeCache(
    cacheKey(p),
    { freshMs: CACHE_TTL_SECONDS * 1000, maxAgeSeconds: 24 * 60 * 60 },
    () => searchPage(db, p, now),
  );
  if (!cached) {
    return {
      items: [],
      featured: [],
      total: 0,
      capped: false,
      unavailable: true,
    };
  }
  const { ids, total, capped, featuredIds } = cached;
  // One hydrate for both lists; a featured listing is often on the page too.
  const all = await getFeedItemsByIds([...new Set([...ids, ...featuredIds])]);
  const byId = new Map(all.map((s) => [s.id, s]));
  const pick = (list: string[]) =>
    list
      .map((id) => byId.get(id))
      .filter((s): s is DirectoryFeedItem => Boolean(s));
  const items = pick(ids);
  // A whole page of cached ids that hydrates to nothing is D1 failing under
  // getFeedItemsByIds (it falls back to the small bundled snapshot), not 30
  // listings removed at once.
  if (ids.length > 0 && items.length === 0) {
    return { items, featured: [], total, capped, unavailable: true };
  }
  return { items, featured: pick(featuredIds), total, capped };
}

async function searchPage(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  p: BrowseParams,
  now: Date,
): Promise<{
  ids: string[];
  total: number | null;
  capped: boolean;
  featuredIds: string[];
} | null> {
  let rankedIds: string[] | null = null;
  let capped = false;
  if (p.q) {
    rankedIds = await searchActiveServerIds({
      query: p.q,
      category: p.category,
      limit: SEARCH_POOL,
      vectorTopK: 30,
    });
    // D1 failed and the search fell back to the bundled snapshot (~114
    // listings). A page built from that would be cached for a day, so return
    // nothing cacheable; a stale copy, if any, is still served.
    if (rankedIds === null) return null;
    capped = rankedIds.length >= SEARCH_POOL;
  }

  const page =
    rankedIds && rankedIds.length === 0
      ? { ids: [], total: 0, featuredIds: [] }
      : await selectPage(db, p, rankedIds, now);

  // A text search that found nothing is demand we can't meet. Facet misses are
  // the visitor narrowing too far, not a gap in the catalog.
  if (p.q && page.total === 0 && !hasFacets(p) && p.offset === 0) {
    await recordSearchMiss(db, p.q, 'browse', now);
  }

  return {
    ids: page.ids,
    total: page.total,
    capped,
    featuredIds: page.featuredIds,
  };
}
