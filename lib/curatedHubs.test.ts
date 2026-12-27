import { describe, expect, it } from 'vitest';
import {
  buildCuratedHubLists,
  type CuratedHubLists,
  curatedHubPageCount,
  isCuratedHubIndexable,
  NEW_HUB_LIMIT,
} from './curatedHubs';
import { MIN_INDEXABLE_LISTINGS_PER_HUB } from './hubIndexability';

type Row = Parameters<typeof buildCuratedHubLists>[0][number] & {
  score: number;
};

const row = (id: string, over: Partial<Row> = {}): Row => ({
  id,
  isOfficial: false,
  officialSource: null,
  installKind: 'stdio',
  remoteEndpointUrl: null,
  createdAt: '2026-11-01T00:00:00.000Z',
  score: 0,
  ...over,
});

const build = (rows: Row[]) => buildCuratedHubLists(rows, (r) => r.score);

describe('buildCuratedHubLists', () => {
  it('lists vendor-official servers by score, without reference servers', () => {
    const lists = build([
      row('community', { score: 99 }),
      row('vendor-low', { isOfficial: true, score: 1 }),
      row('vendor-high', { isOfficial: true, score: 5 }),
      row('reference', {
        isOfficial: true,
        officialSource: 'reference',
        score: 50,
      }),
    ]);
    expect(lists.ids.official).toEqual(['vendor-high', 'vendor-low']);
    expect(lists.totals.official).toBe(2);
  });

  it('lists servers with a hosted endpoint or a remote install', () => {
    const lists = build([
      row('local', { score: 9 }),
      row('hosted', { remoteEndpointUrl: 'https://x.dev/mcp', score: 2 }),
      row('remote-install', { installKind: 'remote', score: 3 }),
    ]);
    expect(lists.ids.remote).toEqual(['remote-install', 'hosted']);
  });

  it('lists the newest additions first, capped, whatever their score', () => {
    const rows = Array.from({ length: NEW_HUB_LIMIT + 5 }, (_, i) =>
      row(`s${i}`, {
        // Epoch seconds, as raw D1 rows carry them.
        createdAt: (1_780_000_000 + i * 86_400) as unknown as string,
        score: -i,
      }),
    );
    const lists = build(rows);
    expect(lists.ids.new).toHaveLength(NEW_HUB_LIMIT);
    expect(lists.ids.new[0]).toBe(`s${NEW_HUB_LIMIT + 4}`);
    expect(lists.newestAddedAt).toBe(
      new Date(
        (1_780_000_000 + (NEW_HUB_LIMIT + 4) * 86_400) * 1000,
      ).toISOString(),
    );
  });
});

describe('curated hub gates', () => {
  const lists = (n: number): CuratedHubLists => ({
    ids: {
      official: Array.from({ length: n }, (_, i) => `o${i}`),
      remote: [],
      new: [],
    },
    totals: { official: n, remote: 0, new: 0 },
    newestAddedAt: null,
  });

  it('keeps a thin or unavailable hub out of the index', () => {
    expect(isCuratedHubIndexable('official', null)).toBe(false);
    expect(
      isCuratedHubIndexable(
        'official',
        lists(MIN_INDEXABLE_LISTINGS_PER_HUB - 1),
      ),
    ).toBe(false);
    expect(
      isCuratedHubIndexable('official', lists(MIN_INDEXABLE_LISTINGS_PER_HUB)),
    ).toBe(true);
    expect(
      isCuratedHubIndexable('remote', lists(MIN_INDEXABLE_LISTINGS_PER_HUB)),
    ).toBe(false);
  });

  it('pages a hub 60 listings at a time', () => {
    expect(curatedHubPageCount('remote', lists(0))).toBe(1);
    expect(curatedHubPageCount('official', lists(60))).toBe(1);
    expect(curatedHubPageCount('official', lists(61))).toBe(2);
  });
});
