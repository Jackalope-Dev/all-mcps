import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notifyListingsIndexed } from '../../../../lib/indexnow';
import { STATIC_PAGE_LASTMOD } from '../../../../lib/sitemapHelpers';
import { indexnowTestDb } from '../../../../lib/testing/indexnowDb';

let t = indexnowTestDb();
let posts: { slug: string; updated: string }[] = [];

vi.mock('@opennextjs/cloudflare', () => ({
  getCloudflareContext: async () => ({ env: { DB: t.shim } }),
}));
vi.mock('../../../../lib/cronAuth', () => ({
  isCronAuthorized: async () => true,
}));
vi.mock('../../../../lib/blog', () => ({ getAllPosts: () => posts }));

const { POST } = await import('./route');
const run = async () =>
  (await POST(new Request('https://allmcps.com/api/cron/indexnow'))).json();

// On SEARCH_TRAFFIC_LISTINGS, so indexable while active whatever else it has.
const LISTED = 'agntor-mcp';
const sec = (iso: string) => Date.parse(iso) / 1000;

function insertListing(id: string, aiDocAt: number | null, status = 'active') {
  t.sqlite
    .prepare(
      'INSERT INTO servers (id, name, status, ai_doc, ai_doc_at) VALUES (?, ?, ?, ?, ?)',
    )
    .run(id, id, status, 'Writeup.', aiDocAt);
}

describe('IndexNow cron', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    t = indexnowTestDb();
    posts = [
      { slug: 'old-post', updated: '2026-10-01' },
      { slug: 'new-post', updated: '2026-11-01' },
    ];
    fetchMock = vi
      .fn()
      .mockImplementation(async () => new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('seeds every current URL on its first run and submits nothing', async () => {
    insertListing(LISTED, sec('2026-11-20T00:00:00Z'));
    insertListing('kagisearch-kagimcp', null, 'removed');

    const body = await run();
    expect(body).toMatchObject({ seeded: true, submitted: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
    const state = t.state();
    expect(state[`https://allmcps.com/mcp/${LISTED}`]).toBe(
      String(sec('2026-11-20T00:00:00Z')),
    );
    expect(state['https://allmcps.com/mcp/kagisearch-kagimcp']).toBeUndefined();
    expect(state['https://allmcps.com/blog/new-post']).toBe('2026-11-01');
    expect(state['https://allmcps.com']).toBe(STATIC_PAGE_LASTMOD['/']);

    // A quiet day after the seed sends nothing either.
    expect(await run()).toMatchObject({ submitted: 0, status: null });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends each change once, with the hubs that list it', async () => {
    insertListing(LISTED, sec('2026-11-20T00:00:00Z'));
    await run();

    // A new indexable listing, a rewritten writeup and an edited post.
    insertListing('kagisearch-kagimcp', sec('2026-11-29T00:00:00Z'));
    t.sqlite
      .prepare('UPDATE servers SET ai_doc_at = ? WHERE id = ?')
      .run(sec('2026-11-30T00:00:00Z'), LISTED);
    posts[1] = { slug: 'new-post', updated: '2026-11-30' };

    const body = await run();
    expect(body).toMatchObject({ submitted: 5, status: 200 });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).urlList).toEqual([
      'https://allmcps.com/blog',
      'https://allmcps.com/browse',
      'https://allmcps.com/blog/new-post',
      `https://allmcps.com/mcp/${LISTED}`,
      'https://allmcps.com/mcp/kagisearch-kagimcp',
    ]);

    // Already accepted: the next run sends nothing.
    expect(await run()).toMatchObject({ submitted: 0 });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('skips a listing the real-time ping already sent', async () => {
    await run();
    insertListing(LISTED, sec('2026-11-29T00:00:00Z'));
    await notifyListingsIndexed(t.db, [
      {
        id: LISTED,
        status: 'active',
        aiDoc: 'Writeup.',
        aiDocAt: new Date('2026-11-29T00:00:00Z'),
        staleFlaggedAt: null,
      },
    ]);
    expect(fetchMock).toHaveBeenCalledOnce();

    expect(await run()).toMatchObject({ submitted: 0 });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('retries a change IndexNow refused on the next run', async () => {
    await run();
    insertListing(LISTED, sec('2026-11-29T00:00:00Z'));
    fetchMock.mockImplementationOnce(
      async () => new Response(null, { status: 403 }),
    );
    expect(await run()).toMatchObject({ submitted: 0, status: 403 });
    expect(await run()).toMatchObject({ submitted: 2, status: 200 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
