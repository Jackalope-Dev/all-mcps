import { defineCloudflareConfig } from '@opennextjs/cloudflare';
import r2IncrementalCache from '@opennextjs/cloudflare/overrides/incremental-cache/r2-incremental-cache';
import { withRegionalCache } from '@opennextjs/cloudflare/overrides/incremental-cache/regional-cache';
import { MemoryQueue } from '@opennextjs/cloudflare/overrides/queue/memory-queue';

// R2-backed ISR cache (binding: NEXT_INC_CACHE_R2_BUCKET, see wrangler.jsonc) so
// revalidate-based pages (e.g. app/mcp/[id], app/best/[topic], app/clients/[client],
// app/categories/[slug]) actually persist across requests instead of every request
// past the generateStaticParams set re-rendering from scratch. Wrapped in
// withRegionalCache so repeat reads inside a Cloudflare colo hit the free Cache API
// instead of burning R2 Class B GetObject calls (~9.95M/month without it).
//
// tagCache is left as the default ("dummy") — this codebase never calls
// revalidateTag/revalidatePath, so we bypass it on regional hits and disable
// shouldLazilyUpdateOnCacheHit (which on Next 16 otherwise fires a background
// R2 GetObject on every single Cache API hit). Explicit refreshes via
// lib/listingPageRefresh.ts update R2 + the refreshing colo immediately, and
// other colos pick up the new render within defaultLongLivedTtlSec (30 min).
//
// A real queue is required alongside the R2 cache. The default ("dummy") throws
// on every stale hit, and "direct" (used here until 2026-10) revalidates with a
// plain global fetch() to https://allmcps.com/..., which never re-enters this
// Worker — so stale pages were served forever (listings showed missing logos,
// nofollow on links that had earned dofollow, week-old health checks).
// memoryQueue sends the revalidation HEAD through the WORKER_SELF_REFERENCE
// service binding (see wrangler.jsonc), de-duped per isolate.
//
// Its default 10s timeout aborted slower background re-renders of `/` (logged
// as "TimeoutError: The operation was aborted due to timeout" against the
// visitor request that triggered them), leaving the page stale until the next
// attempt. 25s stays under the 30s waitUntil budget after the response is sent.
export default defineCloudflareConfig({
  incrementalCache: withRegionalCache(r2IncrementalCache, {
    mode: 'long-lived',
    defaultLongLivedTtlSec: 1800,
    shouldLazilyUpdateOnCacheHit: false,
    bypassTagCacheOnCacheHit: true,
  }),
  queue: new MemoryQueue({ revalidationTimeoutMs: 25_000 }),
});
