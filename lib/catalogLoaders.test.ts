import { DatabaseSync } from 'node:sqlite';
import { getTableConfig } from 'drizzle-orm/sqlite-core';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { servers as serversTable } from '@/db/schema';

/**
 * The bounded catalog loaders that replaced whole-catalog scans on category,
 * /best, random, llms-full.txt and index routes. Regression: with ~27k active
 * listings (~30MB tools JSON, ~15MB AI text) those routes hit exceededMemory,
 * e.g. /best/google-workspace. Runs the real queries against node:sqlite behind
 * a minimal D1 shim, as searchActiveServers.test.ts does.
 */

const sqlite = new DatabaseSync(':memory:');

const d1Shim = {
  prepare(query: string) {
    let params: unknown[] = [];
    const stmt = {
      bind(...p: unknown[]) {
        params = p;
        return stmt;
      },
      async all() {
        return {
          results: sqlite.prepare(query).all(...(params as never[])),
        };
      },
      async raw() {
        return sqlite
          .prepare(query)
          .all(...(params as never[]))
          .map((row) => Object.values(row));
      },
      async run() {
        sqlite.prepare(query).run(...(params as never[]));
        return { success: true, meta: {}, results: [] };
      },
    };
    return stmt;
  },
};

vi.mock('@opennextjs/cloudflare', () => ({
  getCloudflareContext: async () => ({ env: { DB: d1Shim }, ctx: {} }),
}));

const {
  getRankingCandidates,
  getRandomActiveServers,
  getRelatedServers,
  getCategoryRanking,
  getTopicRanking,
  hydrateServersByIds,
  iterateActiveServers,
  iterateActiveServersLight,
} = await import('./servers');
const { getAllTagsWithCounts, getServersForTag } = await import('./tags');

const DEV = '💻 Developer Tools';
const COMMS = '💬 Communication';

const ROWS: {
  id: string;
  name: string;
  description: string;
  category: string;
  status?: string;
  tags?: string[];
}[] = [
  {
    id: 'a-gdrive',
    name: 'GDrive MCP',
    description: 'Google Drive access.',
    category: DEV,
    tags: ['google-workspace'],
  },
  {
    id: 'b-gmail',
    name: 'Gmail Agent',
    description: 'Read Google mail.',
    category: COMMS,
    tags: ['gmail', 'google-workspace'],
  },
  {
    id: 'c-git',
    name: 'Git Tools',
    description: 'Local git.',
    category: DEV,
    tags: ['git'],
  },
  {
    id: 'd-googleplex',
    name: 'Googleplex Toys',
    description: 'Not the company.',
    category: DEV,
  },
  {
    id: 'e-removed',
    name: 'Old Google',
    description: 'Retired.',
    category: DEV,
    status: 'removed',
    tags: ['google-workspace'],
  },
  {
    id: 'f-slack',
    name: 'Slack',
    description: 'Chat.',
    category: COMMS,
    tags: ['slack'],
  },
];

beforeAll(() => {
  const cols = getTableConfig(serversTable).columns.map((c) =>
    c.name === 'id' ? 'id TEXT PRIMARY KEY' : c.name,
  );
  sqlite.exec(`CREATE TABLE servers (${cols.join(', ')})`);
  const insert = sqlite.prepare(
    `INSERT INTO servers (id, name, url, description, category, status, tools, ai_overview, ai_doc, github_stars, tags, views, copies, upvotes, is_official)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0)`,
  );
  for (const r of ROWS) {
    insert.run(
      r.id,
      r.name,
      `https://github.com/example/${r.id}`,
      r.description,
      r.category,
      r.status ?? 'active',
      JSON.stringify([
        { name: 'do_thing', description: 'Does it', inputSchema: { big: 1 } },
      ]),
      'A long generated overview.',
      // Indexable (writeup + strong traction): related links only point at
      // listings search engines may index.
      'Our writeup.',
      1500,
      JSON.stringify(r.tags ?? []),
    );
  }
});

const ids = (servers: Array<{ id: string }>) => servers.map((s) => s.id).sort();

describe('getRankingCandidates', () => {
  it('returns slim active rows for one category, without tools or AI text', async () => {
    const rows = await getRankingCandidates({ category: DEV });
    expect(ids(rows)).toEqual(['a-gdrive', 'c-git', 'd-googleplex']);
    expect(rows[0]).not.toHaveProperty('tools');
    expect(rows[0]).not.toHaveProperty('aiOverview');
  });

  it('prefilters by keyword in name or description, within the category', async () => {
    expect(ids(await getRankingCandidates({ keywords: ['google'] }))).toEqual([
      'a-gdrive',
      'b-gmail',
      'd-googleplex',
    ]);
    expect(
      ids(
        await getRankingCandidates({ category: COMMS, keywords: ['google'] }),
      ),
    ).toEqual(['b-gmail']);
  });
});

describe('getTopicRanking', () => {
  it('scopes a keyword topic to LIKE matches, then keeps exact word matches', async () => {
    // LIKE '%google%' also finds d-googleplex; the ranking drops it.
    const topic = {
      slug: 'google-workspace',
      match: ['google'],
      title: 'Google Workspace',
      lead: '',
      faq: [],
    } as never;
    const { total, top } = await getTopicRanking(topic);
    expect(total).toBe(2);
    expect(ids(top).sort()).toEqual(['a-gdrive', 'b-gmail']);
  });

  it('is empty for a topic with neither keywords nor a category', async () => {
    const topic = { slug: 'none', title: 'None', lead: '', faq: [] } as never;
    expect(await getTopicRanking(topic)).toEqual({ total: 0, top: [] });
  });
});

describe('getCategoryRanking', () => {
  it('returns the category ranked, with its size', async () => {
    const { total, top } = await getCategoryRanking(DEV);
    expect(total).toBe(3);
    expect(ids(top).sort()).toEqual(['a-gdrive', 'c-git', 'd-googleplex']);
  });
});

describe('hydrateServersByIds', () => {
  it('returns full rows in the requested order with tools trimmed', async () => {
    const rows = await hydrateServersByIds(['f-slack', 'a-gdrive']);
    expect(rows.map((s) => s.id)).toEqual(['f-slack', 'a-gdrive']);
    expect(rows[0].tools).toEqual([
      { name: 'do_thing', description: 'Does it' },
    ]);
  });
});

describe('iterateActiveServers', () => {
  it('pages through every active listing exactly once, in id order', async () => {
    const pages: string[][] = [];
    for await (const page of iterateActiveServers(2)) {
      pages.push(page.map((s) => s.id));
    }
    expect(pages).toEqual([
      ['a-gdrive', 'b-gmail'],
      ['c-git', 'd-googleplex'],
      ['f-slack'],
    ]);
  });
});

describe('getRandomActiveServers', () => {
  it('samples at most n active rows from the category', async () => {
    const rows = await getRandomActiveServers(2, COMMS);
    expect(rows.length).toBe(2);
    expect(ids(rows)).toEqual(['b-gmail', 'f-slack']);
  });
});

describe('iterateActiveServersLight', () => {
  it('pages through every servable listing once, as slim rows', async () => {
    const pages: string[][] = [];
    for await (const page of iterateActiveServersLight(2)) {
      pages.push(page.map((s) => s.id));
      expect(page[0]).not.toHaveProperty('tools');
      expect(page[0]).not.toHaveProperty('aiOverview');
    }
    expect(pages).toEqual([
      ['a-gdrive', 'b-gmail'],
      ['c-git', 'd-googleplex'],
      ['f-slack'],
    ]);
  });
});

describe('tag scans', () => {
  it('counts tags across every page of the catalog', async () => {
    const tags = await getAllTagsWithCounts();
    const count = (slug: string) => tags.find((t) => t.slug === slug)?.count;
    expect(count('google-workspace')).toBe(2);
    expect(count('slack')).toBe(1);
  });

  it('keeps only the matches for one tag', async () => {
    const { servers } = await getServersForTag('google-workspace');
    expect(ids(servers)).toEqual(['a-gdrive', 'b-gmail']);
  });
});

describe('getRelatedServers', () => {
  it('ranks same-category listings first, tops up from other categories, and hydrates the winners', async () => {
    const [current] = await hydrateServersByIds(['a-gdrive']);
    const related = await getRelatedServers(current, 4);
    expect(ids(related.slice(0, 2))).toEqual(['c-git', 'd-googleplex']);
    expect(ids(related.slice(2))).toEqual(['b-gmail', 'f-slack']);
    // Full public rows for the winners, not the slim ranking rows.
    expect(related[0].aiOverview).toBe('A long generated overview.');
    expect(related[0].tools).toEqual([
      { name: 'do_thing', description: 'Does it' },
    ]);
  });

  it('stops at the same category when it fills the limit', async () => {
    const [current] = await hydrateServersByIds(['a-gdrive']);
    const related = await getRelatedServers(current, 2);
    expect(ids(related)).toEqual(['c-git', 'd-googleplex']);
  });
});
