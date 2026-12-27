import { getCloudflareContext } from '@opennextjs/cloudflare';
import { NextResponse } from 'next/server';
import { isCronAuthorized } from '../../../../lib/cronAuth';
import { purgeStaleIncrementalCache } from '../../../../lib/isrCacheCleanup';

/**
 * Actively purges orphaned `incremental-cache/<oldBuildId>/` prefixes left
 * behind by previous deploys (a 7-day bucket lifecycle rule acts as backstop).
 * Uses `delimiter: '/'` prefix discovery in `lib/isrCacheCleanup.ts` so ticks
 * with no stale builds finish in a single R2 ListObjects call instead of
 * scanning ~150k active cache objects every 4 hours.
 */
export async function POST(req: Request) {
  try {
    if (!(await isCronAuthorized(req))) {
      return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
    }

    const currentBuildId = process.env.OPEN_NEXT_BUILD_ID;
    if (!currentBuildId) {
      // Can't tell current from stale without a build ID — do nothing rather
      // than risk deleting the active build's cache.
      return NextResponse.json({ skipped: 'no OPEN_NEXT_BUILD_ID' });
    }

    let env: CloudflareEnv | undefined;
    try {
      const ctx = await getCloudflareContext();
      env = ctx.env;
    } catch {
      throw new Error('Could not get Cloudflare context.');
    }

    const bucket = env?.NEXT_INC_CACHE_R2_BUCKET;
    if (!bucket) {
      return NextResponse.json({ skipped: 'no R2 bucket binding' });
    }

    const result = await purgeStaleIncrementalCache(bucket, currentBuildId);
    return NextResponse.json(result);
  } catch (error) {
    console.error('[isr-cache-cleanup] failed', error);
    return NextResponse.json({ error: 'Cleanup failed.' }, { status: 500 });
  }
}
