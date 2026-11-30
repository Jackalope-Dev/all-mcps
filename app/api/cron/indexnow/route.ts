import { getCloudflareContext } from '@opennextjs/cloudflare';
import { and, desc, eq, isNull, ne, or, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import { NextResponse } from 'next/server';
import { indexnowUrls, jobCursors, servers } from '../../../../db/schema';
import { getAllPosts } from '../../../../lib/blog';
import { isCronAuthorized } from '../../../../lib/cronAuth';
import {
  type IndexNowEntry,
  LISTING_HUBS,
  listingFingerprint,
  listingUrl,
  SITE_ORIGIN,
  seedIndexNowState,
  submitChangedUrls,
} from '../../../../lib/indexnow';
import { indexableListingSql } from '../../../../lib/listingIndexability';
import { STATIC_PAGE_LASTMOD } from '../../../../lib/sitemapHelpers';

/**
 * Daily IndexNow catch-up. IndexNow is a "this URL just changed" signal, so
 * this only sends URLs whose current version was never accepted (see
 * lib/indexnow.ts): indexable listings whose writeup (ai_doc_at) is new since
 * their last 200/202, blog posts whose `updated` date changed, and static
 * pages whose STATIC_PAGE_LASTMOD date changed. A listing the real-time
 * approve/republish ping already sent has a matching row and is skipped, so a
 * change goes out once, from whichever path gets there first. Hubs (/browse
 * for listings, /blog for posts) ride along only when an item they list is
 * sent in this run. A quiet day sends nothing.
 *
 * The first run (no `indexnow:seeded` cursor) records every current URL's
 * version and sends nothing, rather than treating the whole site as new.
 *
 * Listings are filtered to the indexable ones, the same set the listings
 * sitemap submits. A new listing is usually approved before its writeup
 * exists, so it is noindexed and outside the sitemap at first; pinging it then
 * is what made Bing flag "important pages missing in sitemaps".
 * (Google ignores IndexNow either way.)
 */
const MAX_URLS = 100;
const SEEDED_CURSOR = 'indexnow:seeded';

/** SQL twin of listingFingerprint (ai_doc_at is stored in epoch seconds). */
const listingFingerprintSql = sql<string>`CAST(CAST(coalesce(${servers.aiDocAt}, 0) AS INTEGER) AS TEXT)`;
const listingUrlSql = sql<string>`${`${SITE_ORIGIN}/mcp/`} || ${servers.id}`;

function indexableListings() {
  return and(
    eq(servers.status, 'active'),
    isNull(servers.staleFlaggedAt),
    indexableListingSql(),
  );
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

    const staticEntries: IndexNowEntry[] = Object.entries(
      STATIC_PAGE_LASTMOD,
    ).map(([p, date]) => ({
      url: p === '/' ? SITE_ORIGIN : `${SITE_ORIGIN}${p}`,
      fingerprint: date,
    }));
    let blogEntries: IndexNowEntry[] = [];
    try {
      blogEntries = getAllPosts().map((p) => ({
        url: `${SITE_ORIGIN}/blog/${p.slug}`,
        fingerprint: p.updated,
        hubs: ['/blog'],
      }));
    } catch {
      /* blog optional at runtime */
    }

    const [seeded] = await db
      .select({ value: jobCursors.value })
      .from(jobCursors)
      .where(eq(jobCursors.name, SEEDED_CURSOR))
      .limit(1);
    if (!seeded) {
      await seedIndexNowState(db, [...staticEntries, ...blogEntries]);
      // Listings in one statement; real-time pings that got in first keep
      // their rows.
      await db.run(sql`INSERT INTO ${indexnowUrls} (url, fingerprint, submitted_at)
        SELECT ${listingUrlSql}, ${listingFingerprintSql}, unixepoch()
        FROM ${servers} WHERE ${indexableListings()}
        ON CONFLICT (url) DO NOTHING`);
      const now = new Date();
      await db
        .insert(jobCursors)
        .values({
          name: SEEDED_CURSOR,
          value: now.toISOString(),
          updatedAt: now,
        })
        .onConflictDoNothing();
      return NextResponse.json({
        success: true,
        seeded: true,
        submitted: 0,
        message: 'seeded IndexNow state, submitted nothing',
      });
    }

    // Indexable listings whose current writeup was never accepted.
    const pending = await db
      .select({ id: servers.id, aiDocAt: servers.aiDocAt })
      .from(servers)
      .leftJoin(indexnowUrls, eq(indexnowUrls.url, listingUrlSql))
      .where(
        and(
          indexableListings(),
          or(
            isNull(indexnowUrls.url),
            ne(indexnowUrls.fingerprint, listingFingerprintSql),
          ),
        ),
      )
      .orderBy(desc(sql`coalesce(${servers.aiDocAt}, 0)`))
      .limit(MAX_URLS);
    const listingEntries: IndexNowEntry[] = pending.map((s) => ({
      url: listingUrl(s.id),
      fingerprint: listingFingerprint(s.aiDocAt),
      hubs: LISTING_HUBS,
    }));

    // Priority: changed static pages → posts → listings.
    const result = await submitChangedUrls(
      db,
      [...staticEntries, ...blogEntries, ...listingEntries],
      { max: MAX_URLS },
    );

    return NextResponse.json({
      success: result.status === null || result.submitted.length > 0,
      submitted: result.submitted.length,
      status: result.status,
      pendingListings: pending.length,
      message:
        result.status === null
          ? 'nothing changed, submitted nothing'
          : `submitted ${result.submitted.length} URLs, IndexNow answered ${result.status}`,
    });
  } catch (error) {
    console.error('IndexNow cron error:', error);
    return NextResponse.json(
      { error: 'Internal Server Error' },
      { status: 500 },
    );
  }
}
