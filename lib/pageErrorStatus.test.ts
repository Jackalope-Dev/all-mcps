import { describe, expect, it, vi } from 'vitest';
import {
  cleanSitemapHeaders,
  goneForRemovedCompare,
  goneForRemovedListing,
  softenPageError,
} from './pageErrorStatus';

const page = (status: number, type = 'text/html; charset=utf-8') =>
  new Response('<html>error</html>', {
    status,
    headers: { 'content-type': type, 'cache-control': 's-maxage=3600' },
  });
const get = new Request('https://allmcps.com/mcp/x');

describe('softenPageError', () => {
  it('turns a failed page render into an uncacheable 503 with Retry-After', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const res = softenPageError(get, page(500));
    expect(res.status).toBe(503);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(res.headers.get('Retry-After')).toBe('60');
    expect(await res.text()).toBe('<html>error</html>');
  });

  it('leaves everything else alone', () => {
    for (const res of [page(200), page(404), page(500, 'application/json')]) {
      expect(softenPageError(get, res)).toBe(res);
    }
    const post = new Request('https://allmcps.com/mcp/x', { method: 'POST' });
    const failed = page(500);
    expect(softenPageError(post, failed)).toBe(failed);
  });
});

describe('goneForRemovedCompare', () => {
  const vs = new Request('https://allmcps.com/mcp/a/vs/b');

  it('turns a compare 404 into a 410', () => {
    expect(goneForRemovedCompare(vs, page(404)).status).toBe(410);
  });

  it('leaves other paths and statuses alone', () => {
    const listing404 = page(404);
    expect(goneForRemovedCompare(get, listing404)).toBe(listing404);
    const ok = page(200);
    expect(goneForRemovedCompare(vs, ok)).toBe(ok);
    const deeper = new Request('https://allmcps.com/mcp/a/vs/b/extra');
    const deeper404 = page(404);
    expect(goneForRemovedCompare(deeper, deeper404)).toBe(deeper404);
  });
});

describe('goneForRemovedListing', () => {
  it('turns 404s on deleted listing pages, subroutes, and retired directory paths into 410', () => {
    for (const path of [
      '/mcp/deleted-server',
      '/mcp/deleted-server.md',
      '/mcp/deleted-server/readme',
      '/mcp/deleted-server/alternatives',
      '/mcp/deleted-server/claim',
      '/mcp/deleted-server/embed',
      '/tags/retired-free-form-tag',
      '/tags/python/page/9',
      '/categories/databases/page/7',
      '/official/page/5',
      '/remote-mcp-servers/page/4',
      '/compare/old-a-vs-old-b',
    ]) {
      const res = goneForRemovedListing(
        new Request(`https://allmcps.com${path}`),
        page(404),
      );
      expect(res.status, path).toBe(410);
      expect(res.statusText).toBe('Gone');
    }
  });

  it('leaves non-404s, non-GET/HEAD methods, and unrelated paths alone', () => {
    const ok = page(200);
    expect(goneForRemovedListing(get, ok)).toBe(ok);
    const moved = page(308);
    expect(goneForRemovedListing(get, moved)).toBe(moved);
    const post404 = page(404);
    expect(
      goneForRemovedListing(
        new Request('https://allmcps.com/mcp/x', { method: 'POST' }),
        post404,
      ),
    ).toBe(post404);
    const other404 = page(404);
    expect(
      goneForRemovedListing(
        new Request('https://allmcps.com/categories/nope'),
        other404,
      ),
    ).toBe(other404);
    const deeper404 = page(404);
    expect(
      goneForRemovedListing(
        new Request('https://allmcps.com/mcp/x/unknown-subroute'),
        deeper404,
      ),
    ).toBe(deeper404);
  });
});

describe('cleanSitemapHeaders', () => {
  const xml = (type = 'application/xml') =>
    new Response('<urlset/>', {
      status: 200,
      headers: {
        'content-type': type,
        vary: 'rsc, next-router-state-tree, next-router-prefetch',
        'cache-control': 'public, max-age=3600',
      },
    });

  it('strips Next.js RSC Vary headers and normalizes charset on sitemap routes', async () => {
    for (const path of [
      '/sitemap.xml',
      '/sitemap-index.xml',
      '/sitemap/core.xml',
      '/sitemap/listings.xml',
      '/sitemap/secondary.xml',
    ]) {
      const res = cleanSitemapHeaders(
        new Request(`https://allmcps.com${path}`),
        xml(),
      );
      expect(res.headers.get('vary')).toBeNull();
      expect(res.headers.get('content-type')).toBe(
        'application/xml; charset=utf-8',
      );
      expect(res.headers.get('cache-control')).toBe('public, max-age=3600');
      expect(await res.text()).toBe('<urlset/>');
    }
  });

  it('leaves non-sitemap routes and non-200 responses untouched', () => {
    const html = page(200);
    expect(cleanSitemapHeaders(get, html)).toBe(html);
    const err = page(500, 'application/xml');
    expect(
      cleanSitemapHeaders(new Request('https://allmcps.com/sitemap.xml'), err),
    ).toBe(err);
  });
});
