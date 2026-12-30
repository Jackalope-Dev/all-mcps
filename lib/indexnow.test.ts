import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LAST_RESPONSE_CURSOR,
  listingFingerprint,
  notifyListingsIndexed,
  seedIndexNowState,
  submitChangedUrls,
} from './indexnow';
import { indexnowTestDb } from './testing/indexnowDb';

const indexable = {
  id: 'awwwards-mcp',
  status: 'active',
  aiDoc: 'Our writeup.',
  aiDocAt: new Date('2026-11-20T10:00:00Z'),
  toolsSource: 'introspected',
  installNeedsConfig: null,
  remoteEndpointHealthy: null,
  githubStars: 1200,
  npmDownloads: 8000,
  staleFlaggedAt: null,
};

const accepted = () => new Response(null, { status: 202 });
const sentUrls = (fetchMock: ReturnType<typeof vi.fn>, call = 0) =>
  JSON.parse(fetchMock.mock.calls[call][1].body).urlList;

describe('notifyListingsIndexed', () => {
  let t: ReturnType<typeof indexnowTestDb>;
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    t = indexnowTestDb();
    fetchMock = vi.fn().mockImplementation(async () => accepted());
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('pings an indexable listing with its hub and records it', async () => {
    await notifyListingsIndexed(t.db, [indexable]);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://api.indexnow.org/indexnow',
    );
    expect(sentUrls(fetchMock)).toEqual([
      'https://allmcps.com/browse',
      'https://allmcps.com/mcp/awwwards-mcp',
    ]);
    expect(t.state()).toEqual({
      'https://allmcps.com/browse': 'hub',
      'https://allmcps.com/mcp/awwwards-mcp': String(
        Date.parse('2026-11-20T10:00:00Z') / 1000,
      ),
    });
  });

  // Bing flags a pinged URL that the sitemap leaves out as an important page
  // missing from the sitemap, and the sitemap only lists indexable listings.
  it('skips a listing without a writeup yet', async () => {
    await notifyListingsIndexed(t.db, [{ ...indexable, aiDoc: null }]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends an unchanged listing (and its hub) only once', async () => {
    await notifyListingsIndexed(t.db, [indexable]);
    await notifyListingsIndexed(t.db, [indexable]);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('sends it again once its writeup changes', async () => {
    await notifyListingsIndexed(t.db, [indexable]);
    await notifyListingsIndexed(t.db, [
      { ...indexable, aiDocAt: new Date('2026-11-29T10:00:00Z') },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sentUrls(fetchMock, 1)).toEqual([
      'https://allmcps.com/browse',
      'https://allmcps.com/mcp/awwwards-mcp',
    ]);
  });

  it('records nothing when IndexNow refuses, so the change is retried', async () => {
    fetchMock.mockImplementationOnce(
      async () => new Response('Too Many Requests', { status: 429 }),
    );
    const failed = await notifyListingsIndexed(t.db, [indexable]);
    expect(failed).toEqual({ submitted: [], status: 429 });
    expect(t.state()).toEqual({});
    const last = t.sqlite
      .prepare('SELECT value FROM job_cursors WHERE name = ?')
      .get(LAST_RESPONSE_CURSOR);
    expect(last?.value).toBe('429 for 2 URLs');

    await notifyListingsIndexed(t.db, [indexable]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(Object.keys(t.state())).toHaveLength(2);
  });

  it('batches several listings into one request with the hub once', async () => {
    await notifyListingsIndexed(t.db, [
      indexable,
      { ...indexable, id: 'other-mcp' },
    ]);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(sentUrls(fetchMock)).toEqual([
      'https://allmcps.com/browse',
      'https://allmcps.com/mcp/awwwards-mcp',
      'https://allmcps.com/mcp/other-mcp',
    ]);
  });
});

describe('submitChangedUrls', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('keeps a hub page its own version when it rides along as a hub', async () => {
    const t = indexnowTestDb();
    const fetchMock = vi.fn().mockImplementation(async () => accepted());
    vi.stubGlobal('fetch', fetchMock);
    const browse = {
      url: 'https://allmcps.com/browse',
      fingerprint: '2026-10-14',
    };
    await seedIndexNowState(t.db, [browse]);
    await submitChangedUrls(t.db, [
      {
        url: 'https://allmcps.com/mcp/x',
        fingerprint: '1',
        hubs: ['/browse'],
      },
    ]);
    expect(t.state()['https://allmcps.com/browse']).toBe('2026-10-14');
    // So the static-page check doesn't see it as changed.
    await submitChangedUrls(t.db, [browse]);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('lets the seed replace a hub placeholder but not a real version', async () => {
    const t = indexnowTestDb();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async () => accepted()),
    );
    await submitChangedUrls(t.db, [
      { url: 'https://allmcps.com/mcp/x', fingerprint: '1', hubs: ['/browse'] },
    ]);
    await seedIndexNowState(t.db, [
      { url: 'https://allmcps.com/browse', fingerprint: '2026-10-14' },
      { url: 'https://allmcps.com/mcp/x', fingerprint: '2' },
    ]);
    expect(t.state()).toEqual({
      'https://allmcps.com/browse': '2026-10-14',
      'https://allmcps.com/mcp/x': '1',
    });
  });

  it('ignores URLs on other hosts', async () => {
    const t = indexnowTestDb();
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const result = await submitChangedUrls(t.db, [
      { url: 'https://example.com/x', fingerprint: '1' },
    ]);
    expect(result.status).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('listingFingerprint', () => {
  it('is the writeup time in epoch seconds from a Date or raw seconds', () => {
    const d = new Date('2026-11-20T10:00:00Z');
    expect(listingFingerprint(d)).toBe(String(d.getTime() / 1000));
    expect(listingFingerprint(d.getTime() / 1000)).toBe(
      String(d.getTime() / 1000),
    );
    expect(listingFingerprint(null)).toBe('0');
  });
});
