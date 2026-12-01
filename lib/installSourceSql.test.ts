import { DatabaseSync } from 'node:sqlite';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import { getTableConfig } from 'drizzle-orm/sqlite-core';
import { beforeEach, describe, expect, it } from 'vitest';
import { listingSignals, servers } from '../db/schema';
import {
  installProtectedSql,
  installSourceColumn,
  readInstallSource,
  updateServerAndInstallSource,
} from './installSourceSql';

/**
 * install_source lives in listing_signals because servers is at D1's column
 * cap, so every read is a subquery and every write a second statement. This
 * runs them against a real SQLite engine (node:sqlite) behind a minimal D1
 * binding shim, including the UPDATE … RETURNING claim with a subquery.
 */
let sqlite: DatabaseSync;

function statement(query: string) {
  let params: unknown[] = [];
  const stmt = {
    bind(...p: unknown[]) {
      params = p;
      return stmt;
    },
    async all() {
      return {
        results: sqlite.prepare(query).all(...(params as never[])),
        success: true,
        meta: {},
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
}

const d1Shim = {
  prepare: statement,
  async batch(stmts: ReturnType<typeof statement>[]) {
    const out = [];
    for (const s of stmts) out.push(await s.all());
    return out;
  },
};

const db = drizzle(d1Shim as never);

beforeEach(() => {
  sqlite = new DatabaseSync(':memory:');
  for (const table of [servers, listingSignals]) {
    const { name, columns } = getTableConfig(table);
    const key = name === 'servers' ? 'id' : 'server_id';
    sqlite.exec(
      `CREATE TABLE ${name} (${columns
        .map((c) => (c.name === key ? `${c.name} TEXT PRIMARY KEY` : c.name))
        .join(', ')})`,
    );
  }
  const insert = sqlite.prepare(
    'INSERT INTO servers (id, setup_source, install_command) VALUES (?, ?, ?)',
  );
  insert.run('registry', null, 'npx');
  insert.run('llm', null, 'npx');
  insert.run('owner-steps', 'owner', 'npx');
  insert.run('legacy', null, 'npx');
  sqlite.exec(
    "INSERT INTO listing_signals (server_id, install_source) VALUES ('registry', 'registry'), ('llm', 'llm')",
  );
});

describe('installProtectedSql / installSourceColumn', () => {
  it('reads the source from listing_signals and protects declared installs', async () => {
    const rows = await db
      .select({
        id: servers.id,
        source: installSourceColumn,
        protected: sql<number>`${installProtectedSql}`,
      })
      .from(servers)
      .orderBy(servers.id);
    expect(rows).toEqual([
      { id: 'legacy', source: null, protected: 0 },
      { id: 'llm', source: 'llm', protected: 0 },
      { id: 'owner-steps', source: null, protected: 1 },
      { id: 'registry', source: 'registry', protected: 1 },
    ]);
  });

  it('works inside an UPDATE guard and its RETURNING', async () => {
    const claimed = await db
      .update(servers)
      .set({ installExtractedAt: new Date(0) })
      .where(sql`NOT ${installProtectedSql}`)
      .returning({ id: servers.id, installSource: installSourceColumn });
    expect(claimed.sort((a, b) => a.id.localeCompare(b.id))).toEqual([
      { id: 'legacy', installSource: null },
      { id: 'llm', installSource: 'llm' },
    ]);
  });
});

describe('updateServerAndInstallSource', () => {
  it('writes the install and its source together, creating the signals row', async () => {
    await updateServerAndInstallSource(db, 'legacy', {
      installCommand: 'uvx',
      installSource: 'readme',
    });
    expect(await readInstallSource(db, 'legacy')).toBe('readme');
    const [row] = await db
      .select({ cmd: servers.installCommand })
      .from(servers)
      .where(eq(servers.id, 'legacy'));
    expect(row.cmd).toBe('uvx');
  });

  it('clears the source with null and leaves it alone when absent', async () => {
    await updateServerAndInstallSource(db, 'llm', { installSource: null });
    expect(await readInstallSource(db, 'llm')).toBeNull();
    await updateServerAndInstallSource(db, 'registry', {
      installExtractedAt: new Date(0),
    });
    expect(await readInstallSource(db, 'registry')).toBe('registry');
  });
});
