import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { drizzle } from 'drizzle-orm/d1';
import { getTableConfig } from 'drizzle-orm/sqlite-core';
import { servers } from '@/db/schema';

/**
 * Test-only: an in-memory node:sqlite database behind a minimal D1 shim (as in
 * lib/testing/emailDb.ts) with the tables IndexNow reads and writes: servers,
 * job_cursors and indexnow_urls (from its migration).
 */
export function indexnowTestDb() {
  const sqlite = new DatabaseSync(':memory:');
  const cols = getTableConfig(servers).columns.map((c) =>
    c.name === 'id' ? 'id TEXT PRIMARY KEY' : c.name,
  );
  sqlite.exec(`CREATE TABLE servers (${cols.join(', ')})`);
  sqlite.exec(
    'CREATE TABLE job_cursors (name TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL, updated_at INTEGER NOT NULL)',
  );
  sqlite.exec(
    readFileSync(
      new URL('../../drizzle/0077_indexnow_urls.sql', import.meta.url),
      'utf8',
    ),
  );

  const shim = {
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

  /** url → fingerprint, as stored. */
  const state = () =>
    Object.fromEntries(
      sqlite
        .prepare('SELECT url, fingerprint FROM indexnow_urls ORDER BY url')
        .all()
        .map((r) => [r.url, r.fingerprint]),
    );

  return { sqlite, shim, db: drizzle(shim as never), state };
}
