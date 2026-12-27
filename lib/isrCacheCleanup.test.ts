import { describe, expect, it, vi } from 'vitest';
import {
  type IncrementalCacheBucket,
  ISR_CACHE_PREFIX,
  purgeStaleIncrementalCache,
} from './isrCacheCleanup';

function fakeBucket(initialKeys: string[]) {
  const keys = new Set(initialKeys);
  const listCalls: {
    prefix?: string;
    delimiter?: string;
    cursor?: string;
    limit?: number;
  }[] = [];
  const deleteCalls: string[][] = [];

  const bucket: IncrementalCacheBucket = {
    list: vi.fn(async (opts = {}) => {
      listCalls.push(opts);
      const prefix = opts.prefix ?? '';
      const matching = [...keys].filter((k) => k.startsWith(prefix)).sort();
      if (opts.delimiter === '/') {
        const prefixes = new Set<string>();
        const objects: { key: string }[] = [];
        for (const k of matching) {
          const rest = k.slice(prefix.length);
          const slash = rest.indexOf('/');
          if (slash >= 0) {
            prefixes.add(prefix + rest.slice(0, slash + 1));
          } else {
            objects.push({ key: k });
          }
        }
        return {
          objects,
          delimitedPrefixes: [...prefixes].sort(),
          truncated: false,
        };
      }
      const limit = opts.limit ?? 1000;
      const start = opts.cursor ? Number(opts.cursor) : 0;
      const slice = matching.slice(start, start + limit);
      const next = start + slice.length;
      return {
        objects: slice.map((key) => ({ key })),
        delimitedPrefixes: [],
        truncated: next < matching.length,
        cursor: next < matching.length ? String(next) : undefined,
      };
    }),
    delete: vi.fn(async (toDelete: string | string[]) => {
      const batch = Array.isArray(toDelete) ? toDelete : [toDelete];
      deleteCalls.push(batch);
      for (const k of batch) keys.delete(k);
    }),
  };

  return { bucket, keys, listCalls, deleteCalls };
}

describe('purgeStaleIncrementalCache', () => {
  it('makes a single delimited list call and touches nothing when only the active build exists', async () => {
    const { bucket, keys, listCalls, deleteCalls } = fakeBucket([
      `${ISR_CACHE_PREFIX}build-now/a.cache`,
      `${ISR_CACHE_PREFIX}build-now/b.cache`,
      'app-cache/rankings.json',
    ]);

    const result = await purgeStaleIncrementalCache(bucket, 'build-now');

    expect(result).toEqual({
      currentBuildId: 'build-now',
      stalePrefixes: 0,
      scanned: 0,
      deleted: 0,
    });
    expect(listCalls).toEqual([
      {
        prefix: ISR_CACHE_PREFIX,
        delimiter: '/',
        cursor: undefined,
        limit: 1000,
      },
    ]);
    expect(deleteCalls).toEqual([]);
    expect(keys.size).toBe(3);
  });

  it('deletes only stale build prefixes and preserves the current build and app-cache', async () => {
    const { bucket, keys, listCalls, deleteCalls } = fakeBucket([
      `${ISR_CACHE_PREFIX}build-old-1/page1.cache`,
      `${ISR_CACHE_PREFIX}build-old-1/page2.cache`,
      `${ISR_CACHE_PREFIX}build-old-2/page3.cache`,
      `${ISR_CACHE_PREFIX}build-now/live1.cache`,
      `${ISR_CACHE_PREFIX}build-now/live2.cache`,
      'app-cache/catalog-count.json',
    ]);

    const result = await purgeStaleIncrementalCache(bucket, 'build-now');

    expect(result).toEqual({
      currentBuildId: 'build-now',
      stalePrefixes: 2,
      scanned: 3,
      deleted: 3,
    });
    // Never lists inside build-now/
    expect(listCalls.map((c) => c.prefix)).toEqual([
      ISR_CACHE_PREFIX,
      `${ISR_CACHE_PREFIX}build-old-1/`,
      `${ISR_CACHE_PREFIX}build-old-2/`,
    ]);
    expect(deleteCalls).toHaveLength(2);
    expect([...keys].sort()).toEqual([
      'app-cache/catalog-count.json',
      `${ISR_CACHE_PREFIX}build-now/live1.cache`,
      `${ISR_CACHE_PREFIX}build-now/live2.cache`,
    ]);
  });
});
