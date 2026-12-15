import { DatabaseSync } from 'node:sqlite';
import { drizzle } from 'drizzle-orm/d1';
import { describe, expect, it } from 'vitest';
import { acquireLease, releaseLease } from './cronLease';

/** node:sqlite behind a minimal D1 shim, with just job_cursors. */
function leaseDb() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(
    'CREATE TABLE job_cursors (name TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL, updated_at INTEGER NOT NULL)',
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
          return { results: sqlite.prepare(query).all(...(params as never[])) };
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
  return drizzle(shim as never);
}

const TTL = 10 * 60_000;
const t0 = new Date('2026-12-09T07:30:00Z');
const at = (ms: number) => new Date(t0.getTime() + ms);

describe('acquireLease', () => {
  it('lets one run in and keeps an overlapping run out', async () => {
    const db = leaseDb();
    const first = await acquireLease(db, 'ingest:registry', TTL, t0);
    expect(first).toBeTruthy();
    // The next 15-minute tick starts while the first run is still going.
    expect(await acquireLease(db, 'ingest:registry', TTL, at(5_000))).toBe(
      null,
    );
  });

  it('is per name: another source still runs', async () => {
    const db = leaseDb();
    expect(await acquireLease(db, 'ingest:registry', TTL, t0)).toBeTruthy();
    expect(await acquireLease(db, 'ingest:npm', TTL, t0)).toBeTruthy();
  });

  it('is free again once released', async () => {
    const db = leaseDb();
    const token = await acquireLease(db, 'ingest:registry', TTL, t0);
    await releaseLease(db, 'ingest:registry', token as string);
    expect(
      await acquireLease(db, 'ingest:registry', TTL, at(1_000)),
    ).toBeTruthy();
  });

  it('expires, so a crashed run never wedges the job', async () => {
    const db = leaseDb();
    await acquireLease(db, 'ingest:registry', TTL, t0);
    expect(
      await acquireLease(db, 'ingest:registry', TTL, at(TTL - 60_000)),
    ).toBe(null);
    expect(
      await acquireLease(db, 'ingest:registry', TTL, at(TTL + 1_000)),
    ).toBeTruthy();
  });

  it("a stale holder's release does not free the new holder's lease", async () => {
    const db = leaseDb();
    const old = await acquireLease(db, 'ingest:registry', TTL, t0);
    const fresh = await acquireLease(
      db,
      'ingest:registry',
      TTL,
      at(TTL + 1_000),
    );
    expect(fresh).toBeTruthy();
    await releaseLease(db, 'ingest:registry', old as string);
    expect(
      await acquireLease(db, 'ingest:registry', TTL, at(TTL + 2_000)),
    ).toBe(null);
  });
});
