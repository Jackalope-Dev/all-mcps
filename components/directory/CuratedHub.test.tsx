import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CuratedHubLists } from '@/lib/curatedHubs';

const state: { lists: CuratedHubLists | null } = { lists: null };

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
  useRouter: () => ({ push: () => {} }),
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: any) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('../ImpressionTracker', () => ({
  ImpressionBeacon: ({ children }: any) => <>{children}</>,
}));
vi.mock('@/lib/curatedHubs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/curatedHubs')>()),
  getCuratedHubLists: async () => state.lists,
}));
vi.mock('@/lib/servers', () => ({
  hydrateServersByIds: async (ids: string[]) =>
    ids.map((id) => ({
      id,
      name: `Server ${id}`,
      description: 'Does a thing.',
      category: '💻 Developer Tools',
      createdAt: new Date('2026-12-03T10:00:00Z'),
    })),
}));

import { CuratedHubPage, curatedHubMetadata } from './CuratedHub';

const ids = (n: number) => Array.from({ length: n }, (_, i) => `s${i}`);

function lists(official: number): CuratedHubLists {
  return {
    ids: { official: ids(official), remote: ids(2), new: ids(6) },
    totals: { official, remote: 2, new: 6 },
    newestAddedAt: '2026-12-03T10:00:00.000Z',
  };
}

const render = async (hub: 'official' | 'remote' | 'new', page = 1) =>
  renderToStaticMarkup(await CuratedHubPage({ hub, page }));

describe('curated hub pages', () => {
  beforeEach(() => {
    state.lists = lists(130);
  });

  it('lists a page of servers with collection, breadcrumb and FAQ data', async () => {
    const out = await render('official');
    expect(out).toContain(
      '<h1 class="text-page-title">Official MCP servers</h1>',
    );
    expect(out).toContain('130 MCP servers published by the company');
    expect(out.match(/href="\/mcp\/s\d+"/g)).toHaveLength(60);
    expect(out).toContain('"@type":"CollectionPage"');
    expect(out).toContain('"numberOfItems":130');
    expect(out).toContain('"@type":"BreadcrumbList"');
    expect(out).toContain('"@type":"FAQPage"');
    expect(out).toContain('href="/official/page/3"');
    // Filtered browse views are robots-blocked: the crawlable href is clean.
    expect(out).not.toContain('href="/browse?');
  });

  it('continues on later pages without repeating the FAQ', async () => {
    const out = await render('official', 3);
    expect(out.match(/href="\/mcp\/s\d+"/g)).toHaveLength(10);
    expect(out).toContain('"position":121');
    expect(out).not.toContain('FAQPage');
    await expect(render('official', 4)).rejects.toThrow('NOT_FOUND');
  });

  it('shows when each listing on /new was added', async () => {
    const out = await render('new');
    expect(out).toContain('<time dateTime="2026-12-03">Dec 3, 2026</time>');
  });

  it('is noindex when thin or when the list is unavailable', async () => {
    expect((await curatedHubMetadata('official', 1)).robots).toBeUndefined();
    expect((await curatedHubMetadata('remote', 1)).robots).toEqual({
      index: false,
      follow: true,
    });
    state.lists = null;
    expect((await curatedHubMetadata('official', 1)).robots).toEqual({
      index: false,
      follow: true,
    });
    expect(await render('official')).toContain('not available right now');
  });

  it('uses no em or en dashes in its copy', async () => {
    for (const hub of ['official', 'remote', 'new'] as const) {
      // The shared row prints a dash for "no stars"; that is not hub copy.
      const copy = (await render(hub)).replace(
        /<div class="dir-stats[\s\S]*?<\/div>/g,
        '',
      );
      expect(copy).not.toMatch(/[–—]/);
    }
  });
});
