import { CATEGORY_MAX_PAGES, HUB_PAGE_SIZE } from './categoryPagination';
import { swrEdgeCache } from './edgeCache';
import { isReferenceServer } from './featuredStatus';
import { MIN_INDEXABLE_LISTINGS_PER_HUB } from './hubIndexability';
import {
  getIndexableRankingRows,
  relatedRankingScore,
  type Server,
} from './servers';

/**
 * The curated hubs: /official, /remote-mcp-servers and /new. Each is a view
 * of the listings search engines already get (lib/listingIndexability.ts),
 * never a wider set: a hub only links pages we index ourselves, and a hub
 * with too few of them is noindex and left out of the sitemap, the same rule
 * as category hubs (lib/hubIndexability.ts).
 */
export type CuratedHubKey = 'official' | 'remote' | 'new';

export const CURATED_HUB_PATHS: Record<CuratedHubKey, string> = {
  official: '/official',
  remote: '/remote-mcp-servers',
  new: '/new',
};

export const CURATED_HUB_KEYS = Object.keys(
  CURATED_HUB_PATHS,
) as CuratedHubKey[];

/** /new is one page: the latest listings, not an archive. */
export const NEW_HUB_LIMIT = HUB_PAGE_SIZE;
const RANKED_HUB_LIMIT = CATEGORY_MAX_PAGES * HUB_PAGE_SIZE;

export type CuratedHubLists = {
  /** Listing ids per hub, in the order the hub shows them. */
  ids: Record<CuratedHubKey, string[]>;
  /** Listings each hub holds in all (a ranked hub lists at most 600). */
  totals: Record<CuratedHubKey, number>;
  /** When the newest listing on /new was added (ISO), for the sitemap. */
  newestAddedAt: string | null;
};

type HubRow = Pick<
  Server,
  | 'id'
  | 'isOfficial'
  | 'officialSource'
  | 'installKind'
  | 'remoteEndpointUrl'
  | 'createdAt'
>;

/** Vendor-published: the Official label. Reference servers carry their own. */
function isOfficialRow(s: HubRow): boolean {
  return !!s.isOfficial && !isReferenceServer(s);
}

/** Same rule as the "remote server" fact on listings (lib/listingMeta.ts). */
function isRemoteRow(s: HubRow): boolean {
  return !!s.remoteEndpointUrl || s.installKind === 'remote';
}

function addedMs(s: HubRow): number {
  const at = s.createdAt as unknown;
  if (at instanceof Date) return at.getTime();
  // Raw D1 rows carry epoch seconds; cached and snapshot rows ISO strings.
  if (typeof at === 'number') return at < 1e12 ? at * 1000 : at;
  const ms = at ? new Date(at as string).getTime() : 0;
  return Number.isNaN(ms) ? 0 : ms;
}

/**
 * Split the indexable listings into the three hubs. Official and remote are
 * ranked by the site-wide score; /new is by date added. `rows` must already
 * be the indexable set: nothing here widens it.
 */
export function buildCuratedHubLists<T extends HubRow>(
  rows: T[],
  score: (row: T) => number,
): CuratedHubLists {
  const ranked = [...rows].sort((a, b) => score(b) - score(a));
  const official = ranked.filter(isOfficialRow);
  const remote = ranked.filter(isRemoteRow);
  const newest = [...rows]
    .filter((r) => addedMs(r) > 0)
    .sort((a, b) => addedMs(b) - addedMs(a))
    .slice(0, NEW_HUB_LIMIT);
  const toIds = (list: T[]) => list.slice(0, RANKED_HUB_LIMIT).map((r) => r.id);
  return {
    ids: {
      official: toIds(official),
      remote: toIds(remote),
      new: toIds(newest),
    },
    totals: {
      official: official.length,
      remote: remote.length,
      new: newest.length,
    },
    newestAddedAt: newest[0]
      ? new Date(addedMs(newest[0])).toISOString()
      : null,
  };
}

/** Hourly, like the category hubs, so the hubs and the sitemap agree. */
const CACHE = { freshMs: 60 * 60 * 1000, maxAgeSeconds: 2 * 24 * 60 * 60 };

/**
 * The hub lists, or null when D1 can't say which listings are indexable
 * (build time, a failed read). Null means "show nothing and stay out of the
 * index", never "show everything".
 */
export async function getCuratedHubLists(): Promise<CuratedHubLists | null> {
  return swrEdgeCache<CuratedHubLists>('curated-hubs/v1', CACHE, async () => {
    const rows = await getIndexableRankingRows();
    // Zero rows is a cold or broken read, never a real result: don't cache it.
    if (!rows || rows.length === 0) return null;
    return buildCuratedHubLists(rows, (r) => relatedRankingScore(r));
  });
}

/** A hub is indexable only with enough listings to be worth a page. */
export function isCuratedHubIndexable(
  key: CuratedHubKey,
  lists: CuratedHubLists | null,
): boolean {
  return (lists?.totals[key] ?? 0) >= MIN_INDEXABLE_LISTINGS_PER_HUB;
}

/** Pages a hub has (page 1 included). */
export function curatedHubPageCount(
  key: CuratedHubKey,
  lists: CuratedHubLists,
): number {
  return Math.max(1, Math.ceil(lists.ids[key].length / HUB_PAGE_SIZE));
}
