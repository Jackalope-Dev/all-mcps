import {
  and,
  count,
  countDistinct,
  eq,
  gte,
  isNotNull,
  isNull,
  sql,
  sum,
} from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import serversData from '../data/mcp-servers.json';
import { apiAccessLogs, servers, stdioVerifications } from '../db/schema';
import {
  CALLER_LABELS,
  type CallerClass,
  ENDPOINT_LABELS,
  type Endpoint,
} from './accessLog';
import { getCatalogCount } from './catalogCount';
import { swrEdgeCache } from './edgeCache';
import { computeQualityScore } from './qualityScore';

/**
 * Named AI assistants and their crawlers — the honest "AI is reading us" signal.
 * Deliberately excludes generic web/SEO crawlers (Amazonbot, Applebot, Metabot,
 * Bytespider, CCBot, DuckDuckBot, YandexBot, Bingbot) and the catch-all
 * 'bot'/'agent'/'browser'/'unknown' buckets — those hit the same API routes but
 * aren't AI systems, so lumping them into "AI Reads" would overstate the signal.
 */
export const AI_SYSTEM_CLASSES: CallerClass[] = [
  'claude',
  'claudebot',
  'chatgpt',
  'gptbot',
  'gemini',
  'perplexity',
  'copilot',
  'cursor',
  'windsurf',
  'jackalope',
];

export type CallerBreakdown = {
  class: CallerClass;
  label: string;
  hits: number;
};

/** One day of traffic — total hits vs the subset from named AI systems. Zero-filled for days with no rows. */
type DailyTrendPoint = { date: string; total: number; ai: number };

export type EndpointBreakdown = {
  endpoint: Endpoint;
  label: string;
  hits: number;
};

export type CountryBreakdown = { country: string; hits: number };

export type SiteStats = {
  /**
   * Servable listings, always from getCatalogCount (lib/catalogCount.ts), the
   * one count every page shows. Overlaid on each read, so it is never as old
   * as the 24h aggregates below.
   */
  totalServers: number;
  /** When totalServers was counted (ISO), or null when it is the snapshot's. */
  totalServersAsOf: string | null;
  categoryCount: number;
  aiReads30d: number;
  aiSystemCount: number;
  activeAiSystems: string[];
  /** Non-AI crawler/bot hits (generic bots, Amazonbot, Metabot, etc.) over the last 30 days — kept separate from aiReads30d so the two signals never get conflated. */
  botCrawlerReads30d: number;
  /** Full caller-class breakdown over the last 30 days, ordered by hits desc — powers the /trust page. */
  callerBreakdown30d: CallerBreakdown[];
  /** Daily total vs AI-system hits for the last 30 days, oldest first, zero-filled — powers the /trust page trend chart. */
  dailyTrend30d: DailyTrendPoint[];
  /** Which API surfaces get hit, last 30 days, ordered by hits desc. */
  endpointBreakdown30d: EndpointBreakdown[];
  /** Top request-origin countries, last 30 days, ordered by hits desc (max 8). */
  topCountries30d: CountryBreakdown[];
  countryCount: number;
  totalViews: number;
  totalCopies: number;
  totalUpvotes: number;
  toolsIndexed: number;
  verifiedCount: number;
  toolsSourceBreakdown: {
    introspected: number;
    readme: number;
    unparsed: number;
  };
  stdioVerifyStats: {
    totalTested: number;
    okCount: number;
    /** Started, then asked for API keys or config: the install works. */
    needsCredentialsCount: number;
    /** Installed but never completed the MCP handshake. */
    handshakeFailedCount: number;
    /** The package would not install. */
    installFailedCount: number;
    avgDurationMs: number;
  };
  /**
   * Null when the live scan failed. Never filled from the 114-listing snapshot
   * next to live totals: /trust showed "0 / 1 / 1 / 38 / 74" under a
   * 34k-server catalog that way.
   */
  qualityTierBreakdown: {
    Excellent: number;
    Great: number;
    Good: number;
    Fair: number;
    Emerging: number;
  } | null;
  reciprocalBadgeCount: number;
  recentCommitCount30d: number;
};

/**
 * Sandbox outcomes as /trust and the comparison pages state them. "Pass rate"
 * used to be ok / all runs, but a third of runs time out (the check fell
 * over, no signal about the server), and a server that starts and asks for
 * API keys installed fine. So: started out of the runs with a clear answer.
 * A cached stats copy from before the breakdown existed (the shared
 * copy is kept up to 24h) has none; reading it as zeros showed "100% started", so
 * callers show no share until `hasBreakdown`.
 */
export function sandboxSummary(sv: SiteStats['stdioVerifyStats']) {
  const needsCredentials = sv.needsCredentialsCount ?? 0;
  const handshakeFailed = sv.handshakeFailedCount ?? 0;
  const installFailed = sv.installFailedCount ?? 0;
  const started = sv.okCount + needsCredentials;
  return {
    hasBreakdown: sv.needsCredentialsCount != null,
    tried: sv.totalTested,
    needsCredentials,
    handshakeFailed,
    installFailed,
    started,
    conclusive: started + handshakeFailed + installFailed,
  };
}

/** Same rule as lib/servability.ts: the listings browse, search and the exports serve. */
function servable() {
  return and(eq(servers.status, 'active'), isNull(servers.staleFlaggedAt));
}

/** Helper to compute quality tier breakdown from an array of server objects */
function calcQualityTiers(serverList: any[]): {
  Excellent: number;
  Great: number;
  Good: number;
  Fair: number;
  Emerging: number;
} {
  const breakdown = { Excellent: 0, Great: 0, Good: 0, Fair: 0, Emerging: 0 };
  for (const s of serverList) {
    try {
      const q = computeQualityScore(s as any);
      if (breakdown[q.tier] !== undefined) {
        breakdown[q.tier]++;
      }
    } catch {
      breakdown.Emerging++;
    }
  }
  return breakdown;
}

let cachedSiteStats: CachedSiteStats | null = null;
// 30-day aggregates over every access-log row (~1.5M rows read per refresh):
// a day stale is invisible, a 10-minute refresh was ~$30/month of D1.
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

let memoizedSnapshotFallback: SiteStats | null = null;

function getSnapshotFallback(): SiteStats {
  if (memoizedSnapshotFallback) return memoizedSnapshotFallback;

  const snapshotServers = (serversData as any[]).filter(
    (s) => s.status !== 'removed',
  );
  const snapshotTotal = snapshotServers.length;
  const snapshotCategories = new Set(snapshotServers.map((s) => s.category))
    .size;
  const snapshotViews = snapshotServers.reduce(
    (acc, s) => acc + (Number(s.views) || 0),
    0,
  );
  const snapshotCopies = snapshotServers.reduce(
    (acc, s) => acc + (Number(s.copies) || 0),
    0,
  );
  const snapshotUpvotes = snapshotServers.reduce(
    (acc, s) => acc + (Number(s.upvotes) || 0),
    0,
  );
  // Same rule as the Verified badge (isVerifiedListing): a verified owner or
  // vendor-official. Premium is paid and never counts as verified.
  const snapshotVerified = snapshotServers.filter(
    (s) => s.ownerVerified || s.isOfficial,
  ).length;
  const snapshotTools = snapshotServers.reduce((acc, s) => {
    if (Array.isArray(s.tools)) return acc + s.tools.length;
    try {
      const tools = JSON.parse(s.tools || '[]');
      return acc + (Array.isArray(tools) ? tools.length : 0);
    } catch {
      return acc;
    }
  }, 0);

  const snapshotIntrospected = snapshotServers.filter(
    (s) => s.toolsSource === 'introspected',
  ).length;
  const snapshotReadme = snapshotServers.filter(
    (s) =>
      s.toolsSource === 'readme' ||
      (Array.isArray(s.tools) && s.tools.length > 0 && !s.toolsSource),
  ).length;
  const snapshotUnparsed = Math.max(
    0,
    snapshotTotal - snapshotIntrospected - snapshotReadme,
  );

  const snapshotReciprocalBadges = snapshotServers.filter(
    (s) => s.reciprocalBadgeOk,
  ).length;
  const snapshotCutoff30d = Date.now() - 30 * 24 * 60 * 60 * 1000;
  const snapshotRecentCommits = snapshotServers.filter(
    (s) =>
      s.lastCommitAt && new Date(s.lastCommitAt).getTime() >= snapshotCutoff30d,
  ).length;
  const snapshotQualityTiers = calcQualityTiers(snapshotServers);

  memoizedSnapshotFallback = {
    totalServers: snapshotTotal,
    totalServersAsOf: null,
    categoryCount: snapshotCategories,
    aiReads30d: 0,
    aiSystemCount: 0,
    activeAiSystems: [],
    botCrawlerReads30d: 0,
    callerBreakdown30d: [],
    dailyTrend30d: [],
    endpointBreakdown30d: [],
    topCountries30d: [],
    countryCount: 0,
    totalViews: snapshotViews,
    totalCopies: snapshotCopies,
    totalUpvotes: snapshotUpvotes,
    toolsIndexed: snapshotTools,
    verifiedCount: snapshotVerified,
    toolsSourceBreakdown: {
      introspected: snapshotIntrospected,
      readme: snapshotReadme,
      unparsed: snapshotUnparsed,
    },
    // No sandbox data in the snapshot — zeros, never invented sample numbers.
    stdioVerifyStats: {
      totalTested: 0,
      okCount: 0,
      needsCredentialsCount: 0,
      handshakeFailedCount: 0,
      installFailedCount: 0,
      avgDurationMs: 0,
    },
    qualityTierBreakdown: snapshotQualityTiers,
    reciprocalBadgeCount: snapshotReciprocalBadges,
    recentCommitCount30d: snapshotRecentCommits,
  };

  return memoizedSnapshotFallback;
}

/**
 * Retrieves 100% real aggregate platform statistics.
 * Queries D1 database tables (api_access_logs, servers) in production,
 * and derives exact metrics from the static catalog snapshot in dev mode.
 */
let inflightSiteStats: Promise<SiteStats> | null = null;

// v4: v3 copies carried the snapshot's 0s for the listing signals and the
// sandbox runs (Dec 2026). Seed a new key's R2 copy before deploying, or every
// colo loads cold; seeded with an old timestamp, it serves at once and
// refreshes in the background.
const SHARED_CACHE_KEY = 'site-stats/v4';

/**
 * Total age a cached copy is kept (served stale while it refreshes). Must
 * exceed CACHE_TTL_MS, or copies expire as they go stale and `/` computes
 * the stats inline.
 */
const SHARED_CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

type CachedSiteStats = { data: SiteStats; timestamp: number };

/**
 * Stale-while-revalidate via swrEdgeCache: per colo, plus one global copy in
 * R2. Computing the stats takes eight D1 aggregates (six over the 30-day
 * api_access_logs window) plus a paged scan of every active listing: 28-45s
 * on a busy D1. With only the per-colo Cache API in front of it, every colo
 * without a copy ran that inline inside the `/` render and blew the 25s
 * memory-queue timeout (open-next.config.ts) — "TimeoutError: The operation
 * was aborted due to timeout" on GET /. Now a cold colo seeds from R2, and an
 * expired copy is returned at once and recomputed in waitUntil.
 */
export async function getSiteStats(): Promise<SiteStats> {
  const [stats, catalog] = await Promise.all([
    getAggregateSiteStats(),
    getCatalogCount(),
  ]);
  return catalog
    ? { ...stats, totalServers: catalog.count, totalServersAsOf: catalog.asOf }
    : stats;
}

async function getAggregateSiteStats(): Promise<SiteStats> {
  if (
    cachedSiteStats &&
    Date.now() - cachedSiteStats.timestamp < CACHE_TTL_MS
  ) {
    return cachedSiteStats.data;
  }
  // Concurrent renders on one isolate share one lookup.
  inflightSiteStats ??= swrEdgeCache(
    SHARED_CACHE_KEY,
    { freshMs: CACHE_TTL_MS, maxAgeSeconds: SHARED_CACHE_MAX_AGE_MS / 1000 },
    querySiteStats,
  )
    .then((data) => {
      if (!data) return cachedSiteStats?.data ?? getSnapshotFallback();
      cachedSiteStats = { data, timestamp: Date.now() };
      return data;
    })
    .finally(() => {
      inflightSiteStats = null;
    });
  return inflightSiteStats;
}

/**
 * Rows per quality-tier page. Each slim row is well under 1 KB, so a page
 * stays a few MB of heap however large the catalog grows.
 */
const QUALITY_TIER_PAGE_SIZE = 2000;

/**
 * Quality tier counts across every active listing, scored one keyset page at a
 * time. Loading all ~32k active rows at once (on every edge-cache miss, inside
 * the homepage render) pushed `/` over the Worker memory limit. Returns null
 * when the catalog is empty so the caller falls back to the snapshot.
 */
async function queryQualityTiers(
  db: any,
): Promise<SiteStats['qualityTierBreakdown'] | null> {
  const totals = { Excellent: 0, Great: 0, Good: 0, Fair: 0, Emerging: 0 };
  let scored = 0;
  let afterRowid: number | null = null;
  for (;;) {
    const rows = await withRetries('tier page', () =>
      queryQualityTierPage(db, afterRowid),
    );
    if (rows.length === 0) break;
    const page = calcQualityTiers(
      rows.map((r) => ({ ...r, tools: new Array(Number(r.toolsCount) || 0) })),
    );
    for (const tier of Object.keys(totals) as (keyof typeof totals)[]) {
      totals[tier] += page[tier];
    }
    scored += rows.length;
    if (rows.length < QUALITY_TIER_PAGE_SIZE) break;
    afterRowid = rows[rows.length - 1].rowid;
  }
  return scored > 0 ? totals : null;
}

/** Waits before each retry of a stats query. */
const RETRY_DELAYS_MS = [500, 2000];

/**
 * Retries with backoff: in prod a tier page failed twice back to back, so an
 * immediate retry alone doesn't ride out whatever D1 hit.
 */
async function withRetries<T>(label: string, fn: () => Promise<T>): Promise<T> {
  for (const delay of RETRY_DELAYS_MS) {
    try {
      return await fn();
    } catch (err) {
      console.warn(`[getSiteStats] ${label} failed, retrying:`, d1Cause(err));
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  return fn();
}

/**
 * Drizzle wraps D1 errors as "Failed query: <sql>"; the D1 reason (timeout,
 * overload, reset) is only on `cause`.
 */
function d1Cause(err: unknown): string {
  const cause = (err as { cause?: unknown })?.cause;
  const pick = (e: unknown) =>
    e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  return cause ? pick(cause) : pick(err);
}

function queryQualityTierPage(
  db: any,
  afterRowid: number | null,
): Promise<{ rowid: number; toolsCount: number }[]> {
  // Only the columns computeQualityScore reads, never heavy text (readme, aiOverview, etc.).
  return db
    .select({
      // Paged on rowid, not id: (status, rowid) walks idx_servers_status in
      // order, while ordering by id re-sorts every active row on each page.
      rowid: sql<number>`rowid`,
      id: servers.id,
      url: servers.url,
      healthStatus: servers.healthStatus,
      remoteEndpointUrl: servers.remoteEndpointUrl,
      remoteEndpointHealthy: servers.remoteEndpointHealthy,
      isOfficial: servers.isOfficial,
      ownerVerified: servers.ownerVerified,
      isVerifiedActive: servers.isVerifiedActive,
      toolsSource: servers.toolsSource,
      websiteVerified: servers.websiteVerified,
      isPremium: servers.isPremium,
      reciprocalBadgeOk: servers.reciprocalBadgeOk,
      authType: servers.authType,
      githubStars: servers.githubStars,
      npmDownloads: servers.npmDownloads,
      copies: servers.copies,
      upvotes: servers.upvotes,
      views: servers.views,
      lastCommitAt: servers.lastCommitAt,
      // Truncated/counted in SQL: the score only needs description length
      // (ramps out at 400 chars) and the tool count.
      description: sql<string>`substr(${servers.description}, 1, 500)`,
      toolsCount: sql<number>`case when ${servers.tools} is not null and json_valid(${servers.tools}) then json_array_length(${servers.tools}) else 0 end`,
      installCommand: servers.installCommand,
      installPackage: servers.installPackage,
      suggestedInstallCommand: servers.suggestedInstallCommand,
      vulnScannedAt: servers.vulnScannedAt,
      vulnCriticalCount: servers.vulnCriticalCount,
      vulnHighCount: servers.vulnHighCount,
    })
    .from(servers)
    .where(
      afterRowid === null
        ? servable()
        : and(servable(), sql`rowid > ${afterRowid}`),
    )
    .orderBy(sql`rowid`)
    .limit(QUALITY_TIER_PAGE_SIZE);
}

/** A one-row aggregate: D1 returns counts as numbers and sums as numbers or strings. */
type AggregateRow = Record<string, number | string | null | undefined>;

const EMPTY_STDIO_VERIFY_STATS: SiteStats['stdioVerifyStats'] = {
  totalTested: 0,
  okCount: 0,
  needsCredentialsCount: 0,
  handshakeFailedCount: 0,
  installFailedCount: 0,
  avgDurationMs: 0,
};

/** Sandbox outcome counts across every stdio verification run. Throws on a D1 failure. */
async function queryStdioVerifyStats(
  db: any,
): Promise<SiteStats['stdioVerifyStats']> {
  const rows = await db
    .select({
      totalTested: count(),
      okCount: sql<number>`sum(case when ${stdioVerifications.status} = 'ok' then 1 else 0 end)`,
      needsCredentialsCount: sql<number>`sum(case when ${stdioVerifications.status} = 'needs_credentials' then 1 else 0 end)`,
      handshakeFailedCount: sql<number>`sum(case when ${stdioVerifications.status} = 'handshake_failed' then 1 else 0 end)`,
      installFailedCount: sql<number>`sum(case when ${stdioVerifications.status} = 'install_failed' then 1 else 0 end)`,
      avgDurationMs: sql<number>`avg(case when ${stdioVerifications.status} = 'ok' then ${stdioVerifications.durationMs} else null end)`,
    })
    .from(stdioVerifications);
  const r = rows[0];
  return {
    totalTested: Number(r?.totalTested ?? 0),
    okCount: Number(r?.okCount ?? 0),
    needsCredentialsCount: Number(r?.needsCredentialsCount ?? 0),
    handshakeFailedCount: Number(r?.handshakeFailedCount ?? 0),
    installFailedCount: Number(r?.installFailedCount ?? 0),
    avgDurationMs: Math.round(Number(r?.avgDurationMs ?? 0)),
  };
}

/**
 * Live stats from D1, or null when D1 is unreachable (callers fall back to the
 * snapshot). `stale` is the copy being refreshed, if any.
 */
async function querySiteStats(
  stale: SiteStats | null,
): Promise<SiteStats | null> {
  const now = Date.now();
  let db: any = null;
  try {
    const { getCloudflareContext } = await import('@opennextjs/cloudflare');
    const ctx = await getCloudflareContext();
    if (ctx?.env && (ctx.env as any).DB) {
      db = drizzle((ctx.env as any).DB);
    }
  } catch {
    // Local dev or no Cloudflare binding
  }

  if (!db) return null;

  try {
    const cutoff = new Date(now - 30 * 24 * 60 * 60 * 1000);
    const inWindow = gte(apiAccessLogs.createdAt, cutoff);

    // One query at a time, each retried, each failure confined to its own
    // fields (null here, then the last good copy's values below). D1 runs a
    // database's queries one after another, so these used to sit in a single
    // Promise.all that only queued them: the ones at the back, behind the
    // 30-day access-log scans, failed on every refresh, and a blanket
    // `.catch(() => [])` turned that into the bundled snapshot's numbers. In
    // Dec 2026 /trust showed 0 live handshakes, 0 sandbox runs and 2 verified
    // listings (D1 had 18,475, 16,273 and 482), and /advertise 0 API
    // requests, cached for a day. The listing aggregates are cheap; they go
    // first, the access-log scans after them.
    const run = <T>(
      label: string,
      query: () => Promise<T>,
    ): Promise<T | null> =>
      withRetries(label, query).catch((err: unknown) => {
        console.error(`[getSiteStats] ${label} failed:`, d1Cause(err));
        return null;
      });

    const serverStatsRows = await run<AggregateRow[]>('catalog totals', () =>
      db
        .select({
          totalServers: count(),
          totalViews: sum(servers.totalViews),
          totalCopies: sum(servers.copies),
          totalUpvotes: sum(servers.upvotes),
          categories: countDistinct(servers.category),
          totalTools: sql<number>`sum(case when ${servers.tools} is not null then json_array_length(${servers.tools}) else 0 end)`,
        })
        .from(servers)
        .where(servable()),
    );
    // Without the core catalog aggregate (a D1 reset) the result would be
    // mostly the bundled snapshot, and caching it would show its listing
    // count on / and /trust for the 24h the shared copy lives. Keep the last
    // good copy.
    if (!serverStatsRows?.[0]) return null;

    const serverExtraRows = await run<AggregateRow[]>('listing signals', () =>
      db
        .select({
          introspected: sql<number>`sum(case when ${servers.toolsSource} = 'introspected' then 1 else 0 end)`,
          readme: sql<number>`sum(case when ${servers.toolsSource} = 'readme' then 1 else 0 end)`,
          reciprocalBadges: sql<number>`sum(case when ${servers.reciprocalBadgeOk} = 1 then 1 else 0 end)`,
          // gte(), not a bare `${cutoff}`: Drizzle then encodes the Date through
          // the column's timestamp mapping. D1 rejects a raw JS Date parameter.
          recentCommits: sql<number>`sum(case when ${gte(servers.lastCommitAt, cutoff)} then 1 else 0 end)`,
          // Matches the Verified badge (isVerifiedListing): a verified owner or
          // vendor-official. Premium is paid and never counts as verified.
          verified: sql<number>`sum(case when ${servers.ownerVerified} = 1 or ${servers.isOfficial} = 1 then 1 else 0 end)`,
        })
        .from(servers)
        .where(servable()),
    );

    const stdioVerifyStats =
      (await run('sandbox stats', () => queryStdioVerifyStats(db))) ??
      stale?.stdioVerifyStats ??
      EMPTY_STDIO_VERIFY_STATS;

    const countryRows = await run<AggregateRow[]>('country count', () =>
      db
        .select({ uniqueCountries: countDistinct(apiAccessLogs.ipCountry) })
        .from(apiAccessLogs)
        .where(inWindow),
    );

    const callerClassRows = await run<
      { callerClass: CallerClass; hits: number }[]
    >('caller breakdown', () =>
      db
        .select({ callerClass: apiAccessLogs.callerClass, hits: count() })
        .from(apiAccessLogs)
        .where(inWindow)
        .groupBy(apiAccessLogs.callerClass)
        .orderBy(sql`count() desc`),
    );

    // Daily hits by caller class (aggregated into total vs AI in JS below) — powers the trend chart.
    const dailyRows = await run<
      { date: string; callerClass: CallerClass; hits: number }[]
    >('daily trend', () =>
      db
        .select({
          date: sql<string>`date(${apiAccessLogs.createdAt}, 'unixepoch')`.as(
            'day',
          ),
          callerClass: apiAccessLogs.callerClass,
          hits: count(),
        })
        .from(apiAccessLogs)
        .where(inWindow)
        .groupBy(
          sql`date(${apiAccessLogs.createdAt}, 'unixepoch')`,
          apiAccessLogs.callerClass,
        ),
    );

    const endpointRows = await run<{ endpoint: Endpoint; hits: number }[]>(
      'endpoint breakdown',
      () =>
        db
          .select({ endpoint: apiAccessLogs.endpoint, hits: count() })
          .from(apiAccessLogs)
          .where(inWindow)
          .groupBy(apiAccessLogs.endpoint)
          .orderBy(sql`count() desc`),
    );

    const topCountryRows = await run<
      { country: string | null; hits: number }[]
    >('top countries', () =>
      db
        .select({ country: apiAccessLogs.ipCountry, hits: count() })
        .from(apiAccessLogs)
        .where(and(inWindow, isNotNull(apiAccessLogs.ipCountry)))
        .groupBy(apiAccessLogs.ipCountry)
        .orderBy(sql`count() desc`)
        .limit(8),
    );

    // Last: the paged scan of every active listing is the longest step. When
    // it fails, keep the last good breakdown rather than drop it.
    const qualityTierRows = await queryQualityTiers(db).catch((err) => {
      console.error('[getSiteStats] quality tier scan failed:', d1Cause(err));
      return stale?.qualityTierBreakdown ?? null;
    });

    const fallback = getSnapshotFallback();
    // Where a query failed: the last good copy, else (cold start) the snapshot.
    const prev = stale ?? fallback;
    const countries = countryRows?.[0]
      ? Number(countryRows[0].uniqueCountries ?? 0)
      : prev.countryCount;

    const callerRows: { callerClass: CallerClass; hits: number }[] =
      callerClassRows ??
      prev.callerBreakdown30d.map((b) => ({
        callerClass: b.class,
        hits: b.hits,
      }));

    // "AI Reads" — only the named AI assistants/crawlers, ordered by hits desc (SQL already sorted this).
    const aiRows = callerRows.filter(
      (r) => r.callerClass && AI_SYSTEM_CLASSES.includes(r.callerClass),
    );
    const hits = aiRows.reduce((acc, r) => acc + Number(r.hits || 0), 0);
    const callersCount = aiRows.length;
    const activeCallers: string[] = aiRows
      .map((r) => CALLER_LABELS[r.callerClass] || r.callerClass)
      .slice(0, 5);

    // Everything else that isn't a named AI system, a real browser, or unclassified —
    // generic crawlers (Amazonbot, Metabot, Bytespider, etc.) and the catch-all 'bot'/'agent' buckets.
    const botCrawlerHits = callerRows
      .filter(
        (r) =>
          r.callerClass &&
          !AI_SYSTEM_CLASSES.includes(r.callerClass) &&
          r.callerClass !== 'browser' &&
          r.callerClass !== 'unknown',
      )
      .reduce((acc, r) => acc + Number(r.hits || 0), 0);

    const callerBreakdown: CallerBreakdown[] = callerRows.map((r) => ({
      class: r.callerClass,
      label: CALLER_LABELS[r.callerClass] || r.callerClass,
      hits: Number(r.hits || 0),
    }));

    // Zero-fill every day in the window so the trend chart has a continuous 30-point line,
    // even on days with no traffic at all.
    const dayMap = new Map<string, { total: number; ai: number }>();
    for (let i = 29; i >= 0; i--) {
      const key = new Date(Date.now() - i * 24 * 60 * 60 * 1000)
        .toISOString()
        .slice(0, 10);
      dayMap.set(key, { total: 0, ai: 0 });
    }
    for (const r of dailyRows ?? []) {
      const bucket = dayMap.get(r.date);
      if (!bucket) continue; // outside the zero-filled window (cutoff boundary)
      const rowHits = Number(r.hits || 0);
      bucket.total += rowHits;
      if (r.callerClass && AI_SYSTEM_CLASSES.includes(r.callerClass))
        bucket.ai += rowHits;
    }
    const dailyTrend: DailyTrendPoint[] =
      dailyRows === null
        ? (stale?.dailyTrend30d ?? [])
        : Array.from(dayMap.entries()).map(([date, v]) => ({
            date,
            total: v.total,
            ai: v.ai,
          }));

    const endpointBreakdown: EndpointBreakdown[] =
      endpointRows === null
        ? prev.endpointBreakdown30d
        : endpointRows.map((r) => ({
            endpoint: r.endpoint,
            label: ENDPOINT_LABELS[r.endpoint] || r.endpoint,
            hits: Number(r.hits || 0),
          }));

    const topCountries: CountryBreakdown[] =
      topCountryRows === null
        ? prev.topCountries30d
        : topCountryRows
            .filter((r) => r.country)
            .map((r) => ({
              country: r.country as string,
              hits: Number(r.hits || 0),
            }));

    const dbTotal = Number(
      serverStatsRows[0]?.totalServers ?? fallback.totalServers,
    );
    const dbViews = Number(
      serverStatsRows[0]?.totalViews ?? fallback.totalViews,
    );
    const dbCopies = Number(
      serverStatsRows[0]?.totalCopies ?? fallback.totalCopies,
    );
    const dbUpvotes = Number(
      serverStatsRows[0]?.totalUpvotes ?? fallback.totalUpvotes,
    );
    const dbCategories = Number(
      serverStatsRows[0]?.categories ?? fallback.categoryCount,
    );
    const dbTools = Number(serverStatsRows[0]?.totalTools ?? 0);

    const extra = serverExtraRows?.[0];
    const introspectedCount = Number(
      extra?.introspected ?? prev.toolsSourceBreakdown.introspected,
    );
    const readmeCount = Number(
      extra?.readme ?? prev.toolsSourceBreakdown.readme,
    );
    const unparsedCount = Math.max(
      0,
      (dbTotal || fallback.totalServers) - introspectedCount - readmeCount,
    );

    const dbReciprocalBadges = Number(
      extra?.reciprocalBadges ?? prev.reciprocalBadgeCount,
    );
    const dbRecentCommits = Number(
      extra?.recentCommits ?? prev.recentCommitCount30d,
    );
    const dbVerified = Number(extra?.verified ?? prev.verifiedCount);

    const result: SiteStats = {
      // Replaced by getCatalogCount on read (getSiteStats); kept so a copy
      // read with no catalog count still has a live-ish total.
      totalServers: dbTotal > 0 ? dbTotal : fallback.totalServers,
      totalServersAsOf: dbTotal > 0 ? new Date(now).toISOString() : null,
      categoryCount: dbCategories > 0 ? dbCategories : fallback.categoryCount,
      aiReads30d: hits,
      aiSystemCount: callersCount,
      activeAiSystems: activeCallers,
      botCrawlerReads30d: botCrawlerHits,
      callerBreakdown30d: callerBreakdown,
      dailyTrend30d: dailyTrend,
      endpointBreakdown30d: endpointBreakdown,
      topCountries30d: topCountries,
      countryCount: countries,
      totalViews: dbViews,
      totalCopies: dbCopies,
      totalUpvotes: dbUpvotes,
      toolsIndexed: dbTools > 0 ? dbTools : fallback.toolsIndexed,
      verifiedCount: dbVerified,
      toolsSourceBreakdown: {
        introspected: introspectedCount,
        readme: readmeCount,
        unparsed: unparsedCount,
      },
      stdioVerifyStats,
      qualityTierBreakdown: qualityTierRows,
      reciprocalBadgeCount: dbReciprocalBadges,
      recentCommitCount30d: dbRecentCommits,
    };

    return result;
  } catch (err) {
    console.error('[getSiteStats] Error querying D1:', err);
    return null;
  }
}
