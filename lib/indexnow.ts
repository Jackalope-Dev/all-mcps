/**
 * IndexNow — notify Bing/Yandex/etc. when a URL is new or its content changed.
 * Key file lives at public/{KEY}.txt and is served at https://allmcps.com/{KEY}.txt
 *
 * Every submission goes through submitChangedUrls, which keeps one row per URL
 * in indexnow_urls (the content fingerprint at the last 200/202). A URL is sent
 * only when its fingerprint differs from that row, and the row is written only
 * after IndexNow accepted it, so each change goes out exactly once whether the
 * real-time approve/republish ping or the daily cron (app/api/cron/indexnow)
 * gets to it first. Resubmitting unchanged URLs is what makes Bing Webmaster
 * flag the key as "batch mode".
 */

import { getCloudflareContext } from '@opennextjs/cloudflare';
import { inArray, sql } from 'drizzle-orm';
import type { DrizzleD1Database } from 'drizzle-orm/d1';
import { indexnowUrls, jobCursors } from '../db/schema';
import { isServerRowIndexable } from './listingIndexability';

type Db = DrizzleD1Database<any>;

const INDEXNOW_KEY = 'c7fa82e1d09b4f658a2e3f4b5c6d7e8f';
const HOST = 'allmcps.com';
export const SITE_ORIGIN = `https://${HOST}`;
const KEY_LOCATION = `${SITE_ORIGIN}/${INDEXNOW_KEY}.txt`;
const ENDPOINT = 'https://api.indexnow.org/indexnow';
/** IndexNow takes 10,000 per request; nothing here sends near that many. */
const MAX_URLS_PER_REQUEST = 10_000;
/** D1 allows 100 bound parameters per statement. */
const PARAM_CHUNK = 90;
/** job_cursors row holding the last IndexNow answer, for diagnosing 4xx/429s. */
export const LAST_RESPONSE_CURSOR = 'indexnow:last-response';

/** Placeholder version for a hub URL that only ever went out as a hub. */
const HUB_FINGERPRINT = 'hub';

/** The hub a new listing shows up on. */
export const LISTING_HUBS = ['/browse'];

export type IndexNowEntry = {
  /** Absolute https://allmcps.com URL. */
  url: string;
  /** Content version; the URL is sent again only when this changes. */
  fingerprint: string;
  /**
   * Hub paths that list this URL. A hub is sent along with a newly sent item,
   * never on its own, so it goes out at most once per change it shows.
   */
  hubs?: string[];
};

export type IndexNowResult = {
  /** URLs sent (changed items plus their hubs); empty when nothing changed. */
  submitted: string[];
  /** IndexNow's HTTP status, 0 for a network error, null when nothing was sent. */
  status: number | null;
};

function absolute(path: string): string {
  if (path.startsWith('http')) return path;
  return path === '/' ? SITE_ORIGIN : `${SITE_ORIGIN}${path}`;
}

export function listingUrl(id: string): string {
  return `${SITE_ORIGIN}/mcp/${id}`;
}

/**
 * A listing's fingerprint is when its writeup was generated (ai_doc_at, epoch
 * seconds): the content we own, and usually the moment it becomes indexable.
 * Stars, health and upstream commits change too often to count as a change
 * worth a ping. Must match listingFingerprintSql.
 */
export function listingFingerprint(aiDocAt: unknown): string {
  if (aiDocAt === null || aiDocAt === undefined) return '0';
  const ms =
    aiDocAt instanceof Date
      ? aiDocAt.getTime()
      : typeof aiDocAt === 'number'
        ? aiDocAt * 1000
        : new Date(String(aiDocAt)).getTime();
  return Number.isFinite(ms) ? String(Math.floor(ms / 1000)) : '0';
}

/**
 * POST one batch to IndexNow. Returns the HTTP status (0 on a network error)
 * and never throws.
 */
async function postIndexNow(urlList: string[]): Promise<number> {
  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({
        host: HOST,
        key: INDEXNOW_KEY,
        keyLocation: KEY_LOCATION,
        urlList,
      }),
    });
    if (res.status === 200 || res.status === 202) return res.status;
    const text = await res.text().catch(() => '');
    // Nothing is recorded on a failure, so the daily cron sends the same
    // change again; no retry here.
    if (res.status === 429) {
      console.warn('IndexNow rate-limited (429):', text.slice(0, 200));
    } else {
      console.error(`IndexNow failed (${res.status}):`, text.slice(0, 200));
    }
    return res.status;
  } catch (e) {
    console.error('IndexNow network error:', e);
    return 0;
  }
}

async function storedFingerprints(
  db: Db,
  urls: string[],
): Promise<Map<string, string>> {
  const stored = new Map<string, string>();
  for (let i = 0; i < urls.length; i += PARAM_CHUNK) {
    const rows = await db
      .select({ url: indexnowUrls.url, fingerprint: indexnowUrls.fingerprint })
      .from(indexnowUrls)
      .where(inArray(indexnowUrls.url, urls.slice(i, i + PARAM_CHUNK)));
    for (const r of rows) stored.set(r.url, r.fingerprint);
  }
  return stored;
}

/**
 * Records fingerprints as submitted. `keepFingerprint` rows only bump
 * submitted_at on conflict: a hub's own content version (e.g. its
 * STATIC_PAGE_LASTMOD date) must survive being sent as a hub.
 */
async function recordSubmitted(
  db: Db,
  rows: { url: string; fingerprint: string }[],
  submittedAt: Date,
  keepFingerprint = false,
): Promise<void> {
  // 3 params per row.
  const chunk = Math.floor(PARAM_CHUNK / 3);
  for (let i = 0; i < rows.length; i += chunk) {
    await db
      .insert(indexnowUrls)
      .values(rows.slice(i, i + chunk).map((r) => ({ ...r, submittedAt })))
      .onConflictDoUpdate({
        target: indexnowUrls.url,
        set: keepFingerprint
          ? { submittedAt: sql`excluded.submitted_at` }
          : {
              fingerprint: sql`excluded.fingerprint`,
              submittedAt: sql`excluded.submitted_at`,
            },
      });
  }
}

/**
 * Seeds the baseline without submitting: stores each entry's fingerprint
 * unless the URL already has a real one (a hub sent before the seed only has
 * the placeholder). Used by the cron's first run so an empty table doesn't
 * turn into a whole-site submission.
 */
export async function seedIndexNowState(
  db: Db,
  entries: { url: string; fingerprint: string }[],
): Promise<void> {
  const submittedAt = new Date();
  const chunk = Math.floor(PARAM_CHUNK / 3);
  for (let i = 0; i < entries.length; i += chunk) {
    await db
      .insert(indexnowUrls)
      .values(
        entries.slice(i, i + chunk).map((e) => ({
          url: e.url,
          fingerprint: e.fingerprint,
          submittedAt,
        })),
      )
      .onConflictDoUpdate({
        target: indexnowUrls.url,
        set: { fingerprint: sql`excluded.fingerprint` },
        setWhere: sql`${indexnowUrls.fingerprint} = ${HUB_FINGERPRINT}`,
      });
  }
}

/** Drops URLs' state so their next ping counts as new (e.g. a republish). */
export async function forgetIndexNowUrls(
  db: Db,
  urls: string[],
): Promise<void> {
  for (let i = 0; i < urls.length; i += PARAM_CHUNK) {
    await db
      .delete(indexnowUrls)
      .where(inArray(indexnowUrls.url, urls.slice(i, i + PARAM_CHUNK)));
  }
}

async function recordLastResponse(
  db: Db,
  status: number,
  count: number,
): Promise<void> {
  const now = new Date();
  const value = `${status} for ${count} URL${count === 1 ? '' : 's'}`;
  await db
    .insert(jobCursors)
    .values({ name: LAST_RESPONSE_CURSOR, value, updatedAt: now })
    .onConflictDoUpdate({
      target: jobCursors.name,
      set: { value, updatedAt: now },
    });
}

/**
 * Submits the entries whose fingerprint changed since their last successful
 * submission (or that were never submitted), plus the hubs those entries list
 * under, in one request. Records state only on 200/202, so a failed or
 * rate-limited request is retried by the next cron run and nothing else.
 * `max` caps the changed items per call; the rest wait for the next run.
 */
export async function submitChangedUrls(
  db: Db,
  entries: IndexNowEntry[],
  { max = 100 }: { max?: number } = {},
): Promise<IndexNowResult> {
  const byUrl = new Map<string, IndexNowEntry>();
  for (const e of entries) {
    if (typeof e.url === 'string' && e.url.startsWith(`${SITE_ORIGIN}`)) {
      byUrl.set(e.url, e);
    }
  }
  if (byUrl.size === 0) return { submitted: [], status: null };

  const stored = await storedFingerprints(db, [...byUrl.keys()]);
  const changed = [...byUrl.values()]
    .filter((e) => stored.get(e.url) !== e.fingerprint)
    .slice(0, Math.min(max, MAX_URLS_PER_REQUEST));
  if (changed.length === 0) return { submitted: [], status: null };

  const changedUrls = new Set(changed.map((e) => e.url));
  const hubUrls = [
    ...new Set(changed.flatMap((e) => (e.hubs ?? []).map(absolute))),
  ].filter((u) => !changedUrls.has(u));
  const urlList = [...hubUrls, ...changedUrls].slice(0, MAX_URLS_PER_REQUEST);

  const status = await postIndexNow(urlList);
  try {
    await recordLastResponse(db, status, urlList.length);
  } catch (e) {
    console.error('IndexNow: could not record the last response', e);
  }
  if (status !== 200 && status !== 202) return { submitted: [], status };

  const now = new Date();
  await recordSubmitted(
    db,
    changed.map((e) => ({ url: e.url, fingerprint: e.fingerprint })),
    now,
  );
  // A hub row first created here gets a placeholder fingerprint; the seed
  // replaces it with the page's real version when the hub is a static page.
  await recordSubmitted(
    db,
    hubUrls.map((url) => ({ url, fingerprint: HUB_FINGERPRINT })),
    now,
    true,
  );
  return { submitted: urlList, status };
}

type ListingRow = Parameters<typeof isServerRowIndexable>[0] & {
  id: string;
  aiDocAt?: unknown;
};

/**
 * Pings IndexNow for listing pages that are indexable and new or changed
 * (see listingFingerprint), with /browse alongside. A fresh listing has no
 * writeup yet, so it is noindexed and left out of the listings sitemap;
 * pinging it anyway is what made Bing flag "important pages missing in
 * sitemaps". The daily cron sends it once its writeup lands. Never throws.
 */
export async function notifyListingsIndexed(
  db: Db,
  rows: ListingRow[],
): Promise<IndexNowResult> {
  const entries = rows.filter(isServerRowIndexable).map((row) => ({
    url: listingUrl(row.id),
    fingerprint: listingFingerprint(row.aiDocAt),
    hubs: LISTING_HUBS,
  }));
  if (entries.length === 0) return { submitted: [], status: null };
  try {
    return await submitChangedUrls(db, entries);
  } catch (e) {
    console.error('IndexNow notify failed:', e);
    return { submitted: [], status: null };
  }
}

/**
 * For request handlers: notifyListingsIndexed after the response is sent
 * (waitUntil), so the state write isn't cut off with the request. Never throws.
 */
export function notifyListingIndexedInBackground(
  db: Db,
  row: ListingRow,
): void {
  const task = notifyListingsIndexed(db, [row]);
  try {
    const { ctx } = getCloudflareContext();
    ctx?.waitUntil?.(task);
  } catch {
    // Outside a Worker request (tests, scripts): the promise still runs.
  }
}
