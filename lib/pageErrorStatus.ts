/**
 * A page render that failed answers 503 with Retry-After, never a cacheable
 * 500.
 *
 * Page renders fail almost only when D1 is overloaded around the cron ticks
 * ("D1 DB is overloaded", "Network connection lost"; Nov 2026), after the one
 * retry in lib/d1Retry.ts. Next answers those with its error page and a 500.
 * A 503 with Retry-After says the same thing to people and says "come back
 * shortly" to crawlers, which treat a run of 500s as a broken URL. no-store
 * keeps the error page out of every cache; ISR itself never stores a failed
 * render, so the next request renders the page afresh.
 */

const RETRY_AFTER_SECONDS = 60;

export function softenPageError(
  request: Request,
  response: Response,
): Response {
  if (response.status !== 500) return response;
  if (request.method !== 'GET' && request.method !== 'HEAD') return response;
  const type = response.headers.get('content-type') ?? '';
  if (!type.startsWith('text/html')) return response;
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', 'no-store');
  headers.set('Retry-After', String(RETRY_AFTER_SECONDS));
  console.warn(
    `[page-error] ${new URL(request.url).pathname} rendered a 500; answered 503`,
  );
  return new Response(response.body, {
    status: 503,
    statusText: 'Service Unavailable',
    headers,
  });
}

const COMPARE_PATH = /^\/mcp\/[^/]+\/vs\/[^/]+$/;

/**
 * A compare page whose listings are both gone answers 410, not 404.
 *
 * The vs page redirects whenever either listing still exists (see
 * removedCompareFallback in lib/listingRedirect.ts), so a 404 that reaches
 * here means neither does. Next pages can only 404; 410 tells crawlers the
 * pair is gone for good, so they drop it sooner than a 404 they keep retrying.
 */
export function goneForRemovedCompare(
  request: Request,
  response: Response,
): Response {
  if (response.status !== 404) return response;
  if (request.method !== 'GET' && request.method !== 'HEAD') return response;
  if (!COMPARE_PATH.test(new URL(request.url).pathname)) return response;
  return new Response(response.body, {
    status: 410,
    statusText: 'Gone',
    headers: response.headers,
  });
}

const REMOVED_LISTING_PATH =
  /^\/mcp\/[^/]+(?:\/(?:readme|alternatives|claim|embed))?$/;

/**
 * Retired directory URLs that used to exist at scale before indexability and
 * tag-vocabulary tightening: ~24k free-form `/tags/<slug>` hubs, shrunk hub
 * pagination (`/page/N`), and legacy `/compare/<slugs>` paths. Answering 410
 * tells Googlebot to drop them from its crawl queue instead of retrying 404s.
 */
const RETIRED_DIRECTORY_PATH =
  /^(?:\/tags\/[^/]+(?:\/page\/\d+)?|\/categories\/[^/]+\/page\/\d+|\/(?:official|remote-mcp-servers)\/page\/\d+|\/compare\/[^/]+)$/;

/**
 * A deleted listing page (or its subroutes) or retired directory route answers
 * 410, not 404.
 *
 * Active listings answer 200, merged duplicates answer 308 via
 * redirectIfListingMoved, and offline-but-claimable rows stay 200 (noindex).
 * A 404 on /mcp/<id> (or /mcp/<id>.md), /tags/<slug>, shrunk /page/<n> hub
 * pagination, or /compare/<slugs> means the URL is gone for good; 410 signals
 * Googlebot to purge it instead of retrying indefinitely.
 */
export function goneForRemovedListing(
  request: Request,
  response: Response,
): Response {
  if (response.status !== 404) return response;
  if (request.method !== 'GET' && request.method !== 'HEAD') return response;
  const pathname = new URL(request.url).pathname;
  if (
    !REMOVED_LISTING_PATH.test(pathname) &&
    !RETIRED_DIRECTORY_PATH.test(pathname)
  ) {
    return response;
  }
  return new Response(response.body, {
    status: 410,
    statusText: 'Gone',
    headers: response.headers,
  });
}

const SITEMAP_PATH = /^\/(?:sitemap(?:-index)?\.xml|sitemap\/[^/]+\.xml)$/;

/**
 * Strip Next.js RSC Vary headers from XML sitemap responses and normalize
 * Content-Type to include UTF-8 charset. Next App Router attaches
 * `Vary: rsc, next-router-state-tree, ...` to route handlers and metadata
 * routes, which fragments CDN caching and adds noise to XML endpoints.
 */
export function cleanSitemapHeaders(
  request: Request,
  response: Response,
): Response {
  if (response.status !== 200) return response;
  if (request.method !== 'GET' && request.method !== 'HEAD') return response;
  if (!SITEMAP_PATH.test(new URL(request.url).pathname)) return response;
  const vary = response.headers.get('vary');
  const type = response.headers.get('content-type') ?? '';
  const needsContentTypeFix =
    type.startsWith('application/xml') && !type.includes('charset');
  if (!vary && !needsContentTypeFix) return response;
  const headers = new Headers(response.headers);
  if (vary) headers.delete('vary');
  if (needsContentTypeFix) {
    headers.set('content-type', 'application/xml; charset=utf-8');
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
