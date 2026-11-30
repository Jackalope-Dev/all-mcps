import { browseCatalog } from '@/lib/browse';
import { parseBrowseParams } from '@/lib/browseParams';

/**
 * Search, filter, sort and page the directory for the /browse grid — see
 * lib/browse.ts. On-site UI only (not the public /api/v1 contract), so it is
 * unversioned and not logged as external API access. Responses are short-lived
 * at the edge; lib/browse.ts also caches the ranked page ids for 5 minutes.
 */
export async function GET(request: Request) {
  const params = parseBrowseParams(new URL(request.url).searchParams);
  const result = await browseCatalog(params);
  if (result.unavailable) {
    // Never cacheable: the grid shows "Couldn't load results" with a retry.
    return Response.json(
      { error: 'Search is temporarily unavailable.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  return Response.json(result, {
    headers: {
      'Cache-Control': 'public, max-age=60, s-maxage=300',
      'Content-Type': 'application/json; charset=utf-8',
    },
  });
}
