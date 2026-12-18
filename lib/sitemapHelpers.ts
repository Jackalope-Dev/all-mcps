/**
 * Shared helpers for multi-file sitemaps (core / listings / secondary).
 * Keeps lastmod honest so crawlers can trust change signals.
 */

import { and, eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import serversData from '../data/mcp-servers.json';
import { servers as serversTable } from '../db/schema';
import { INDEXABLE_COMPARE_PAIRS } from './comparePairs';
import { errorMessage } from './d1Retry';
import { swrEdgeCache } from './edgeCache';
import { isListingIndexable } from './listingIndexability';

/**
 * Safely parses and normalizes any date input into a valid Date object.
 * Handles Date objects, Unix timestamps (seconds or ms), ISO strings,
 * SQLite datetime strings ("YYYY-MM-DD HH:MM:SS"), null, undefined,
 * or invalid strings, always returning a valid Date instance.
 *
 * Includes a year-range sanity check (2000–2100) to catch double-scaled
 * timestamps — e.g. when Drizzle `mode:'timestamp'` multiplies a value
 * already stored as milliseconds by 1000 again.
 */
export function safeDateISO(val: unknown): string {
  const MIN_YEAR = 2000;
  const MAX_YEAR = 2100;
  const now = new Date();

  function plausible(d: Date): boolean {
    if (Number.isNaN(d.getTime())) return false;
    const y = d.getFullYear();
    return y >= MIN_YEAR && y <= MAX_YEAR;
  }

  function rescue(d: Date): Date | null {
    const fixed = new Date(Math.floor(d.getTime() / 1000));
    return plausible(fixed) ? fixed : null;
  }

  let d: Date = now;

  if (val) {
    if (val instanceof Date) {
      if (plausible(val)) {
        d = val;
      } else {
        d = rescue(val) ?? now;
      }
    } else if (typeof val === 'number') {
      if (!Number.isNaN(val) && val > 0) {
        let parsed = new Date(val);
        if (plausible(parsed)) {
          d = parsed;
        } else {
          parsed = new Date(val * 1000);
          if (plausible(parsed)) {
            d = parsed;
          } else {
            d = rescue(new Date(val)) ?? rescue(new Date(val * 1000)) ?? now;
          }
        }
      }
    } else if (typeof val === 'string') {
      let str = val.trim();
      if (str && str !== 'null' && str !== 'undefined') {
        if (/^\d{4}-\d{2}-\d{2}\s\d{2}:\d{2}:\d{2}/.test(str)) {
          str = `${str.replace(' ', 'T')}Z`;
        }
        // Bare YYYY-MM-DD (static content ship dates)
        if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
          str = `${str}T12:00:00.000Z`;
        }
        const parsed = new Date(str);
        if (plausible(parsed)) {
          d = parsed;
        } else if (!Number.isNaN(parsed.getTime())) {
          d = rescue(parsed) ?? now;
        }
      }
    }
  }

  if (!plausible(d)) {
    d = now;
  }

  return d.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/**
 * Content ship / last editorial update dates for static marketing pages.
 * Update these when the page body meaningfully changes — never use "now"
 * on every request (that teaches crawlers to ignore lastmod).
 */
export const STATIC_PAGE_LASTMOD: Record<string, string> = {
  '/': '2026-12-16',
  '/browse': '2026-12-01',
  '/categories': '2026-10-14',
  '/best': '2026-11-11',
  '/clients': '2026-12-16',
  '/about': '2026-11-30',
  '/docs/api': '2026-12-01',
  '/blog': '2026-08-07',
  '/contact': '2026-10-14',
  '/submit': '2026-10-14',
  '/terms': '2026-10-31',
  '/privacy': '2026-11-03',
  '/guides': '2026-12-16',
  '/what-is-mcp': '2026-08-04',
  '/find-mcp-servers': '2026-12-01',
  '/smithery-alternatives': '2026-12-01',
  '/glama-alternatives': '2026-12-01',
  '/pulsemcp-alternatives': '2026-12-01',
  '/mcpservers-alternatives': '2026-12-10',
  '/official': '2026-12-10',
  '/remote-mcp-servers': '2026-12-10',
  '/new': '2026-12-10',
  '/tested-mcp-servers/windsurf': '2026-12-01',
  '/tested-mcp-servers/cursor': '2026-12-01',
  '/tested-mcp-servers/claude-desktop': '2026-12-01',
  '/tested-mcp-servers/claude-code': '2026-12-01',
  '/tested-mcp-servers/vs-code': '2026-12-01',
  '/guide': '2026-08-04',
  '/build-mcp-server': '2026-10-14',
  '/mcp-security': '2026-08-04',
  '/deploy-mcp-server': '2026-10-14',
  '/mcp-troubleshooting': '2026-08-07',
  '/mcp-protocol-versioning': '2026-08-22',
  '/mcp-transports': '2026-09-17',
  '/state-of-mcp': '2026-12-16',
  '/pricing': '2026-12-01',
  '/tools': '2026-10-14',
  '/tools/openapi-to-mcp': '2026-08-05',
  '/tools/protocol-inspector': '2026-08-05',
  '/tools/config-generator': '2026-08-05',
  '/tools/config-validator': '2026-08-05',
  '/tools/token-calculator': '2026-10-14',
  '/tools/config-auditor': '2026-09-23',
  '/tools/playground': '2026-09-23',
  '/prompts': '2026-10-14',
  '/badge-generator': '2026-11-10',
  '/trust': '2026-12-16',
  '/stack': '2026-10-14',
  '/compare': '2026-09-23',
  '/tags': '2026-10-22',
  '/best/seo': '2026-12-16',
  '/mcp-for-seo': '2026-08-23',
  '/lucky': '2026-10-14',
  '/advertise': '2026-11-05',
  '/best/figma': '2026-11-11',
  '/best/obsidian': '2026-11-11',
  '/best/shopify': '2026-11-11',
  '/best/gmail': '2026-11-11',
  '/best/redis': '2026-11-11',
  '/best/cloudflare': '2026-11-11',
  '/best/supabase': '2026-11-11',
  '/best/confluence': '2026-11-11',
  '/best/bigquery': '2026-11-11',
  '/best/n8n': '2026-11-11',
  '/best/salesforce': '2026-11-11',
  '/best/terraform': '2026-11-11',
  '/clients/claude-desktop': '2026-12-16',
  '/clients/cursor': '2026-12-16',
  '/clients/cline': '2026-12-16',
  '/clients/windsurf': '2026-12-16',
  '/clients/claude-code': '2026-12-16',
  '/clients/vs-code': '2026-12-16',
  '/clients/zed': '2026-09-23',
  '/clients/codex': '2026-09-23',
  '/clients/gemini-cli': '2026-09-23',
  '/clients/jetbrains': '2026-09-23',
  '/clients/roo-code': '2026-09-23',
  '/clients/continue': '2026-09-23',
  '/clients/lm-studio': '2026-09-23',
};

export type SitemapServer = {
  id: string;
  /** Read by isListingIndexable (generic-slug and submitted checks). */
  name?: string | null;
  url?: string | null;
  healthStatus?: string | null;
  isOfficial?: number | boolean | null;
  ownerVerified?: number | boolean | null;
  humanSubmitted?: number | boolean | null;
  category?: string | null;
  lastCheckedAt?: unknown;
  createdAt?: unknown;
  created_at?: unknown;
  /** Content-change timestamps — see listingLastMod. */
  aiDocAt?: unknown;
  aiFaqAt?: unknown;
  lastCommitAt?: unknown;
  stars?: number | null;
  githubStars?: number | null;
  downloads?: number | null;
  npmDownloads?: number | null;
  views?: number | null;
  copies?: number | null;
  upvotes?: number | null;
  hasAiDoc?: number | boolean | null;
  toolsSource?: string | null;
  installNeedsConfig?: Date | string | number | null;
  remoteEndpointHealthy?: boolean | number | null;
  remoteEndpointHealthyAt?: Date | string | number | null;
  staleFlagged?: number | boolean | null;
};

// Only the columns sitemap.ts (SitemapServer) actually reads — the servers table
// carries ~70 columns including large AI-generated text blobs (aiSummary,
// aiOverview, tools JSON, etc.) that a full `db.select()` would otherwise pull
// across every active row on every sitemap shard request.
const SITEMAP_SERVER_COLUMNS = {
  id: serversTable.id,
  name: serversTable.name,
  url: serversTable.url,
  healthStatus: serversTable.healthStatus,
  isOfficial: serversTable.isOfficial,
  ownerVerified: serversTable.ownerVerified,
  humanSubmitted: sql<number>`${serversTable.submitterEmail} IS NOT NULL`,
  category: serversTable.category,
  lastCheckedAt: serversTable.lastCheckedAt,
  createdAt: serversTable.createdAt,
  aiDocAt: serversTable.aiDocAt,
  aiFaqAt: serversTable.aiFaqAt,
  lastCommitAt: serversTable.lastCommitAt,
  githubStars: serversTable.githubStars,
  npmDownloads: serversTable.npmDownloads,
  views: serversTable.views,
  copies: serversTable.copies,
  upvotes: serversTable.upvotes,
  // Boolean, not the doc itself — curated compare pairs are only submitted
  // when both sides have a writeup (lib/comparePairs.ts).
  // octet_length reads the stored size without loading the text, which for a
  // writeup sits in overflow pages: `ai_doc != ''` loaded it for every active
  // row on every page of the scan (5-15x slower per page on prod D1).
  hasAiDoc: sql<number>`coalesce(octet_length(${serversTable.aiDoc}), 0) > 0`,
  // Feed isListingIndexable's proof-it-runs check (hasVerifiedRun).
  toolsSource: serversTable.toolsSource,
  installNeedsConfig: serversTable.installNeedsConfig,
  remoteEndpointHealthy: serversTable.remoteEndpointHealthy,
  remoteEndpointHealthyAt: serversTable.remoteEndpointHealthyAt,
  staleFlagged: sql<number>`${serversTable.staleFlaggedAt} IS NOT NULL`,
};

/** How long a sitemap's D1 read is reused before it's queried again. */
const SITEMAP_CACHE_SECONDS = 3600;

/**
 * Rows per sitemap scan page. Slim rows are a few hundred bytes, so a page is
 * a few MB of heap at most however large the catalog grows.
 */
const SITEMAP_PAGE_SIZE = 2000;

/**
 * Everything the sitemap routes need from the catalog, folded down while it is
 * scanned so no request ever holds every listing row at once. Holding the full
 * ~32k-row catalog (plus its cached copy and the rendered XML) is what
 * pushed /sitemap/core.xml and /sitemap/listings.xml over the Worker memory
 * limit. Plain JSON so it can be cached.
 */
export type SitemapSummary = {
  /** Newest listingLastMod (epoch ms) per raw category value ('' when unset). */
  categoryLastMs: Record<string, number>;
  /** Indexable listings in catalog order, for the listings shard. */
  listings: { id: string; lastmod: string }[];
  /** lastmod of curated compare-pair listings that are themselves indexable. */
  comparePairLastMod: Record<string, string>;
};

const COMPARE_PAIR_IDS = new Set(
  INDEXABLE_COMPARE_PAIRS.flatMap((p) => [p.a, p.b]),
);

/** Folds sitemap rows into a SitemapSummary one page at a time. */
export function createSitemapSummarizer() {
  const seen = new Set<string>();
  const summary: SitemapSummary = {
    categoryLastMs: {},
    listings: [],
    comparePairLastMod: {},
  };
  return {
    add(rows: SitemapServer[]) {
      for (const s of rows) {
        if (!s.id || seen.has(s.id)) continue;
        seen.add(s.id);
        const lastmod = listingLastMod(s);
        const ms = new Date(lastmod).getTime();
        const cat = s.category || '';
        if (!Number.isNaN(ms) && ms > (summary.categoryLastMs[cat] ?? 0)) {
          summary.categoryLastMs[cat] = ms;
        }
        // Only listings the page itself leaves indexable (see /mcp/[id] metadata).
        const indexable = isListingIndexable({
          id: s.id,
          name: s.name,
          url: s.url,
          healthStatus: s.healthStatus,
          isOfficial: s.isOfficial,
          ownerVerified: s.ownerVerified,
          humanSubmitted: s.humanSubmitted,
          lastCommitAt: s.lastCommitAt as Date | string | number | null,
          hasAiDoc: Boolean(s.hasAiDoc),
          toolsSource: s.toolsSource,
          installNeedsConfig: s.installNeedsConfig,
          remoteEndpointHealthy: s.remoteEndpointHealthy,
          remoteEndpointHealthyAt: s.remoteEndpointHealthyAt,
          githubStars: s.githubStars ?? s.stars,
          npmDownloads: s.npmDownloads ?? s.downloads,
          staleFlagged: Boolean(s.staleFlagged),
        });
        if (!indexable) continue;
        summary.listings.push({ id: s.id, lastmod });
        // A curated compare page is indexable only while both sides are.
        if (COMPARE_PAIR_IDS.has(s.id)) {
          summary.comparePairLastMod[s.id] = lastmod;
        }
      }
    },
    /** Null when no listing was added, so callers can tell "empty" apart. */
    result(): SitemapSummary | null {
      return seen.size > 0 ? summary : null;
    },
  };
}

/**
 * One paged D1 scan of every active listing, folded into a SitemapSummary, or
 * null when D1 isn't reachable (or has no active rows).
 *
 * Returns null rather than falling back here so callers can tell "D1 said
 * nothing" apart from "D1 wasn't available" — the difference between a
 * legitimately empty catalog and a build-time render with no binding.
 */
async function fetchSitemapSummaryFromD1(): Promise<SitemapSummary | null> {
  try {
    const { getCloudflareContext } = await import('@opennextjs/cloudflare');
    const ctx = await getCloudflareContext({ async: true });
    if (!ctx?.env || !(ctx.env as any).DB) return null;

    const db = drizzle((ctx.env as any).DB);
    const summarizer = createSitemapSummarizer();
    let afterRowid: number | null = null;
    for (;;) {
      // Paged on rowid, not id: (status, rowid) walks idx_servers_status in
      // order (see queryQualityTiers in lib/siteStats.ts).
      const rows: (SitemapServer & { rowid: number })[] = await db
        .select({ rowid: sql<number>`rowid`, ...SITEMAP_SERVER_COLUMNS })
        .from(serversTable)
        .where(
          afterRowid === null
            ? eq(serversTable.status, 'active')
            : and(
                eq(serversTable.status, 'active'),
                sql`rowid > ${afterRowid}`,
              ),
        )
        .orderBy(sql`rowid`)
        .limit(SITEMAP_PAGE_SIZE);
      if (rows.length === 0) break;
      summarizer.add(rows);
      if (rows.length < SITEMAP_PAGE_SIZE) break;
      afterRowid = rows[rows.length - 1].rowid;
    }
    return summarizer.result();
  } catch (e: any) {
    const msg = e?.message || e?.cause?.message || String(e);
    if (msg.includes('no such table') || msg.includes('D1_ERROR')) {
      console.warn('[sitemap] D1 not available, falling back.');
    } else {
      console.error(
        '[sitemap] Failed to fetch D1 for sitemap:',
        errorMessage(e),
      );
    }
    return null;
  }
}

/** Thrown inside the cache so a failed scan is never stored. */
class SitemapSummaryUnavailable extends Error {}

/**
 * The folded scan, stale-while-revalidate per colo and globally in R2.
 * Fresh for an hour; an older copy (up to a week) is served at once while one
 * background rescan per isolate per minute refreshes it.
 */
const SITEMAP_SUMMARY_CACHE_KEY = 'sitemap-summary/v4';
const SITEMAP_SUMMARY_CACHE = {
  freshMs: SITEMAP_CACHE_SECONDS * 1000,
  maxAgeSeconds: 7 * 24 * 60 * 60,
  // lastmod values are strings the sitemap prints as is.
  rawDates: true,
};

/**
 * Caches the folded D1 scan rather than the rendered sitemap. The routes are
 * `force-dynamic` on purpose: an ISR sitemap gets prerendered at build time,
 * when there's no D1 binding, which froze a fallback-shaped sitemap into the
 * cache for a full revalidate window on every deploy. Caching here keeps that
 * from costing a catalog scan per crawl hit.
 *
 * This used to be Next's unstable_cache. Once its hour was up, every isolate
 * that served a sitemap revalidated it in the background, and a revalidation
 * that failed (D1 overloaded) left the entry stale, so the next hit in each
 * isolate started another 16-page scan. On Dec 17 2026 that was ~115 full
 * scans in a day (1,837 pages at ~170ms of D1 time each) for a summary meant
 * to be read once an hour, and ~150 of them failed part way, adding load to
 * the very overload they failed on. swrEdgeCache shares one fresh copy across
 * colos through R2 and throttles background reloads per isolate.
 */
async function getCachedSitemapSummaryFromD1(): Promise<SitemapSummary> {
  const summary = await swrEdgeCache(
    SITEMAP_SUMMARY_CACHE_KEY,
    SITEMAP_SUMMARY_CACHE,
    fetchSitemapSummaryFromD1,
  );
  // Only a cold load (no copy anywhere) can fail here: a stale copy is
  // returned while its reload runs in the background.
  if (!summary) throw new SitemapSummaryUnavailable();
  return summary;
}

/**
 * After a failed scan, this isolate serves the last good summary for a while.
 * A failed scan caches nothing, so without this every crawler hit rescanned
 * the catalog while D1 was rejecting work as overloaded.
 */
const SCAN_FAILURE_COOLDOWN_MS = 5 * 60 * 1000;
let lastScanFailureAt = 0;
let lastGoodSummary: SitemapSummary | null = null;

/**
 * The last good summary, kept globally in R2 (under the ISR bucket's
 * app-cache/ prefix, which isr-cache-cleanup leaves alone). The per-isolate
 * copy above is empty in a fresh isolate, so a scan that failed there (D1
 * overloaded at a cron tick) fell through to the bundled sample, and
 * /sitemap/listings.xml answered an empty <urlset> with a 200 from that
 * isolate for the whole cooldown (seen 2026-11-10). Raw JSON, no date
 * reviving: lastmod values stay strings.
 */
const SHARED_SUMMARY_KEY = 'app-cache/sitemap-summary/v3-last-good';
/** Each isolate refreshes the shared copy at most this often. */
const SHARED_WRITE_INTERVAL_MS = 30 * 60 * 1000;
let sharedWrittenAt = 0;

async function summaryBucket(): Promise<R2Bucket | null> {
  try {
    const { getCloudflareContext } = await import('@opennextjs/cloudflare');
    const { env } = await getCloudflareContext({ async: true });
    return (
      (env as { NEXT_INC_CACHE_R2_BUCKET?: R2Bucket })
        .NEXT_INC_CACHE_R2_BUCKET ?? null
    );
  } catch {
    return null;
  }
}

async function readSharedSummary(): Promise<SitemapSummary | null> {
  try {
    const obj = await (await summaryBucket())?.get(SHARED_SUMMARY_KEY);
    if (!obj) return null;
    const summary = JSON.parse(await obj.text()) as SitemapSummary;
    return summary.listings?.length ? summary : null;
  } catch {
    return null;
  }
}

function saveSharedSummary(summary: SitemapSummary): void {
  if (!summary.listings.length) return;
  if (Date.now() - sharedWrittenAt < SHARED_WRITE_INTERVAL_MS) return;
  sharedWrittenAt = Date.now();
  void summaryBucket()
    .then((b) => b?.put(SHARED_SUMMARY_KEY, JSON.stringify(summary)))
    .catch(() => {
      // Best-effort: the next isolate to scan writes it.
    });
}

/**
 * How long a sitemap request waits on the catalog before answering from the
 * last good summary. A cold scan (the first hit after a deploy, or after the
 * hourly expiry) takes 10-15s wall and ~2s CPU. Clients that fetch all three
 * shards at once gave up first, and the requests left waiting on that scan
 * were cancelled by the runtime as hung (16 in one hour on 2026-11-23, during
 * a run of deploys). The scan keeps going in the background, so the cache
 * still fills and later requests get fresh data.
 */
const SCAN_WAIT_MS = 4000;

/** Thrown when the scan outlives SCAN_WAIT_MS; the scan itself carries on. */
class SitemapScanSlow extends Error {}

/** This isolate's running scan, so concurrent requests don't each start one. */
let scanInFlight: Promise<SitemapSummary> | null = null;

/** Lets `p` finish after the response is sent (no-op without a request context). */
async function finishInBackground(p: Promise<unknown>): Promise<void> {
  try {
    const { getCloudflareContext } = await import('@opennextjs/cloudflare');
    const { ctx } = await getCloudflareContext({ async: true });
    ctx?.waitUntil?.(p.catch(() => {}));
  } catch {
    // No request context (build, tests): nothing to extend.
  }
}

/** The cached scan, bounded by SCAN_WAIT_MS for this request. */
async function scanWithDeadline(): Promise<SitemapSummary> {
  // Another request in this isolate is already scanning: don't wait on its
  // promise (that wait is what got cancelled as hung) or start a second scan.
  if (scanInFlight) throw new SitemapScanSlow();
  const scan = getCachedSitemapSummaryFromD1().then((summary) => {
    lastGoodSummary = summary;
    saveSharedSummary(summary);
    return summary;
  });
  scanInFlight = scan;
  void scan
    .catch(() => {})
    .finally(() => {
      if (scanInFlight === scan) scanInFlight = null;
    });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new SitemapScanSlow()), SCAN_WAIT_MS);
  });
  try {
    return await Promise.race([scan, deadline]);
  } catch (e) {
    if (e instanceof SitemapScanSlow) void finishInBackground(scan);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** Catalog summary for sitemap generation (D1 when available). */
export async function getSitemapSummary(): Promise<SitemapSummary> {
  let summary: SitemapSummary | null = null;

  if (Date.now() - lastScanFailureAt < SCAN_FAILURE_COOLDOWN_MS) {
    summary = lastGoodSummary;
  } else
    try {
      summary = await scanWithDeadline();
    } catch (e) {
      if (e instanceof SitemapScanSlow) {
        // Answer now from the last good copy (this isolate's, else R2's below).
        summary = lastGoodSummary;
      } else if (e instanceof SitemapSummaryUnavailable) {
        // The scan itself just failed: retrying it at once only adds D1 load.
        lastScanFailureAt = Date.now();
        summary = lastGoodSummary;
      } else {
        // The cache layer failed (e.g. no request context). Retry uncached
        // before falling back to the bundled sample, so a cache problem costs a
        // query instead of shipping a sitemap missing almost every listing.
        console.error('[sitemap] Cached D1 read failed, querying directly:', e);
        summary = await fetchSitemapSummaryFromD1();
      }
    }
  if (summary) return summary;

  // No good scan in this isolate yet: the global last good copy, before the
  // bundled sample (which holds almost no indexable listings).
  summary = await readSharedSummary();
  if (summary) {
    lastGoodSummary = summary;
    return summary;
  }

  const summarizer = createSitemapSummarizer();
  summarizer.add(
    (serversData as Array<SitemapServer & { status?: string }>).filter(
      (s) => s.status !== 'removed',
    ),
  );
  return (
    summarizer.result() ?? {
      categoryLastMs: {},
      listings: [],
      comparePairLastMod: {},
    }
  );
}

/**
 * Newest listing lastmod among categories satisfying `match` (category and
 * topic hubs, the sitemap index), or the /categories ship date when none do.
 */
export function categoryLastMod(
  summary: SitemapSummary,
  match: (category: string) => boolean,
): string {
  let maxMs = 0;
  for (const [cat, ms] of Object.entries(summary.categoryLastMs)) {
    if (ms > maxMs && match(cat)) maxMs = ms;
  }
  return maxMs > 0
    ? new Date(maxMs).toISOString().replace(/\.\d{3}Z$/, 'Z')
    : safeDateISO(STATIC_PAGE_LASTMOD['/categories']);
}

/**
 * Newest genuine *content* change to a listing page: the writeup or FAQ we
 * generated, plus the upstream repo's last commit. Returns 0 when none are
 * known.
 *
 * Deliberately excludes `lastCheckedAt` — the health cron rewrites that every
 * ~15 min on a non-content event, and letting it drive lastmod made every
 * listing look freshly updated on every crawl, which teaches crawlers to stop
 * trusting the signal (same reasoning as the STATIC_PAGE_LASTMOD rule).
 * `aiEnrichedAt` and `installExtractedAt` are excluded for the same reason:
 * the ai-content queue stamps them when it claims a row, including passes
 * that skip it or rewrite nothing, so in Oct 2026 they put ~87% of the
 * listings sitemap at an October lastmod.
 */
function listingContentMs(server: SitemapServer): number {
  let maxMs = 0;
  for (const v of [server.aiDocAt, server.aiFaqAt, server.lastCommitAt]) {
    if (v === null || v === undefined) continue;
    const t = new Date(safeDateISO(v)).getTime();
    if (!Number.isNaN(t) && t > maxMs) maxMs = t;
  }
  return maxMs;
}

export function listingLastMod(server: SitemapServer): string {
  const contentMs = listingContentMs(server);
  if (contentMs > 0) {
    return new Date(contentMs).toISOString().replace(/\.\d{3}Z$/, 'Z');
  }
  return safeDateISO(server.createdAt || server.created_at);
}
