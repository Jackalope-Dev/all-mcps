/**
 * Matches the default prefix baked into @opennextjs/cloudflare's R2 incremental
 * cache adapter (DEFAULT_PREFIX in overrides/internal.js). Keys look like
 * `incremental-cache/<OPEN_NEXT_BUILD_ID>/<hash>.<cacheType>`.
 */
export const ISR_CACHE_PREFIX = 'incremental-cache/';

type R2ListPage = {
  objects: { key: string }[];
  delimitedPrefixes?: string[];
  truncated: boolean;
  cursor?: string;
};

export type IncrementalCacheBucket = {
  list(options?: {
    prefix?: string;
    delimiter?: string;
    cursor?: string;
    limit?: number;
  }): Promise<R2ListPage>;
  delete(keys: string | string[]): Promise<void>;
};

type IsrCleanupResult = {
  currentBuildId: string;
  stalePrefixes: number;
  scanned: number;
  deleted: number;
};

/**
 * Purges incremental-cache entries belonging to previous deploys without
 * scanning the active build's objects.
 *
 * Listing with `delimiter: '/'` discovers the top-level `<buildId>/` prefixes
 * in a single R2 ListObjects call (Class A). When no old builds exist — the
 * common case — the cron returns immediately instead of paginating over
 * ~150k active cache entries every 4 hours.
 */
export async function purgeStaleIncrementalCache(
  bucket: IncrementalCacheBucket,
  currentBuildId: string,
): Promise<IsrCleanupResult> {
  const currentPrefix = `${ISR_CACHE_PREFIX}${currentBuildId}/`;
  const stalePrefixes: string[] = [];
  let prefixCursor: string | undefined;

  do {
    const page = await bucket.list({
      prefix: ISR_CACHE_PREFIX,
      delimiter: '/',
      cursor: prefixCursor,
      limit: 1000,
    });
    for (const prefix of page.delimitedPrefixes ?? []) {
      if (prefix !== currentPrefix && prefix.startsWith(ISR_CACHE_PREFIX)) {
        stalePrefixes.push(prefix);
      }
    }
    prefixCursor = page.truncated ? page.cursor : undefined;
  } while (prefixCursor);

  let scanned = 0;
  let deleted = 0;

  for (const stalePrefix of stalePrefixes) {
    let cursor: string | undefined;
    do {
      const page = await bucket.list({
        prefix: stalePrefix,
        cursor,
        limit: 1000,
      });
      const keys = page.objects.map((obj) => obj.key);
      scanned += keys.length;
      if (keys.length > 0) {
        await bucket.delete(keys);
        deleted += keys.length;
      }
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
  }

  return {
    currentBuildId,
    stalePrefixes: stalePrefixes.length,
    scanned,
    deleted,
  };
}
