import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { SQL } from 'drizzle-orm';
import { getTableConfig, SQLiteSyncDialect } from 'drizzle-orm/sqlite-core';
import { describe, expect, it } from 'vitest';
import { listingSignals, servers, stdioVerifications } from '../../db/schema';
import { type BackfillListing, registryPackageKey } from './registryBackfill';
import {
  planRegistryRefresh,
  refreshRegistryInstalls,
} from './registryRefresh';
import type { IngestCandidate } from './sources';

// Fictional publishers. Never real projects.
const now = new Date('2026-12-01T00:00:00Z');

function candidate(
  pkg: string,
  args: string[],
  over: Partial<IngestCandidate> = {},
): IngestCandidate {
  return {
    name: pkg,
    url: `https://github.com/example/${pkg}`,
    description: 'A server.',
    source: 'official-registry',
    installCommand: 'npx',
    installPackage: pkg,
    installArgs: args,
    ...over,
  };
}

// What an updated-since registry read returned.
const CANDIDATES = [
  candidate('brain-scanner', ['-y', 'brain-scanner', 'mcp']),
  candidate('video-kit', ['-y', 'video-kit']),
  candidate('plain-mcp', ['plain-mcp'], { installCommand: 'uvx' }),
  // npm search only names the package: not a declaration to follow.
  candidate('npm-only', ['-y', 'npm-only', 'serve'], { source: 'npm' }),
];

function row(
  id: string,
  args: string[],
  over: Partial<BackfillListing> = {},
): BackfillListing {
  const pkg = args.find((a) => !a.startsWith('-') && a !== 'video-mcp') ?? '';
  return {
    id,
    install_kind: 'stdio',
    install_command: 'npx',
    install_args: JSON.stringify(args),
    install_package: pkg,
    install_confidence: 'high',
    install_source: null,
    setup_source: null,
    has_setup_steps: 0,
    verify_status: null,
    verify_tool_count: null,
    verify_package: null,
    ...over,
  };
}

const KIT = ['-y', '-p', 'video-kit', 'video-mcp'];
const PASSED = {
  verify_status: 'ok',
  verify_tool_count: 3,
  verify_package: 'video-kit',
};

describe('planRegistryRefresh', () => {
  it('writes added arguments', () => {
    const plan = planRegistryRefresh(
      CANDIDATES,
      [row('brain', ['-y', 'brain-scanner'])],
      now,
    );
    expect(plan.changes).toHaveLength(1);
    expect(plan.changes[0]).toMatchObject({
      id: 'brain',
      kind: 'adds-args',
      commandChanged: true,
      after: {
        installArgs: '["-y","brain-scanner","mcp"]',
        installSource: 'registry',
      },
    });
  });

  it('writes a restructured command where ours failed or was never tested', () => {
    const plan = planRegistryRefresh(
      CANDIDATES,
      [
        row('kit-handshake', KIT, {
          verify_status: 'handshake_failed',
          verify_tool_count: 0,
        }),
        row('kit-timeout', KIT, { verify_status: 'timeout' }),
        row('kit-install', KIT, { verify_status: 'install_failed' }),
        row('kit-never', KIT),
      ],
      now,
    );
    expect(plan.changes.map((c) => [c.id, c.kind, c.sandbox])).toEqual([
      ['kit-handshake', 'restructured', 'failed'],
      ['kit-timeout', 'restructured', 'failed'],
      ['kit-install', 'restructured', 'failed'],
      ['kit-never', 'restructured', 'never'],
    ]);
    expect(plan.changes[0].after.installArgs).toBe('["-y","video-kit"]');
  });

  it('keeps a restructured command the sandbox passed', () => {
    const plan = planRegistryRefresh(
      CANDIDATES,
      [
        row('kit-passed', KIT, PASSED),
        // ok without tools is not proof, but it is not a failure either.
        row('kit-ok-no-tools', KIT, { verify_status: 'ok' }),
      ],
      now,
    );
    expect(plan.changes).toEqual([]);
    expect(plan.skippedVerified.map((c) => c.id)).toEqual(['kit-passed']);
    expect(plan.skippedRestructured.map((c) => c.id)).toEqual([
      'kit-ok-no-tools',
    ]);
  });

  it('keeps a restructured command whose result is inconclusive', () => {
    const plan = planRegistryRefresh(
      CANDIDATES,
      [
        // Started and asked for a key: ours runs.
        row('kit-creds', KIT, { verify_status: 'needs_credentials' }),
        row('kit-pending', KIT, { verify_status: 'pending' }),
        row('kit-error', KIT, { verify_status: 'error' }),
      ],
      now,
    );
    expect(plan.changes).toEqual([]);
    expect(plan.skippedRestructured.map((c) => c.id)).toEqual([
      'kit-creds',
      'kit-pending',
      'kit-error',
    ]);
  });

  it('never touches an owner or admin install', () => {
    const plan = planRegistryRefresh(
      CANDIDATES,
      [
        row('owner', ['-y', 'brain-scanner'], { install_source: 'owner' }),
        row('admin', KIT, { install_source: 'admin' }),
        row('admin-steps', ['-y', 'brain-scanner'], { setup_source: 'admin' }),
      ],
      now,
    );
    expect(plan.skippedPerson).toBe(3);
    expect(plan.changes).toEqual([]);
    expect(plan.agree).toEqual([]);
  });

  it('only stamps the source when the install is unchanged', () => {
    const plan = planRegistryRefresh(
      CANDIDATES,
      [
        row('plain', ['plain-mcp'], { install_command: 'uvx' }),
        row('plain-stamped', ['plain-mcp'], {
          install_command: 'uvx',
          install_source: 'registry',
        }),
      ],
      now,
    );
    expect(plan.changes).toEqual([]);
    expect(plan.agree).toEqual(['plain']);
  });

  it('ignores candidates from sources other than the registry', () => {
    const plan = planRegistryRefresh(
      CANDIDATES,
      [row('npm-only', ['-y', 'npm-only'])],
      now,
    );
    expect(plan.matched).toBe(0);
  });
});

describe('refreshRegistryInstalls', () => {
  const dialect = new SQLiteSyncDialect();

  // servers, listing_signals and stdio_verifications with the schema's
  // columns, behind the three calls the refresh makes on a D1 drizzle db.
  function database() {
    const sqlite = new DatabaseSync(':memory:');
    for (const table of [servers, listingSignals, stdioVerifications]) {
      const { name, columns } = getTableConfig(table);
      const key = name === 'listing_signals' ? 'server_id' : 'id';
      sqlite.exec(
        `CREATE TABLE ${name} (${columns
          .map((c) => (c.name === key ? `${c.name} TEXT PRIMARY KEY` : c.name))
          .join(', ')})`,
      );
    }
    const prepared = (q: SQL) => {
      const { sql, params } = dialect.sqlToQuery(q);
      return { stmt: sqlite.prepare(sql), params: params as SQLInputValue[] };
    };
    const db = {
      all: async (q: SQL) => {
        const { stmt, params } = prepared(q);
        return stmt.all(...params);
      },
      // The D1 binding: writes go straight to it as one batch.
      $client: {
        prepare: (text: string) => ({
          bind: (...params: SQLInputValue[]) => ({ text, params }),
        }),
        batch: async (stmts: { text: string; params: SQLInputValue[] }[]) => {
          sqlite.exec('BEGIN');
          for (const { text, params } of stmts) {
            sqlite.prepare(text).run(...params);
          }
          sqlite.exec('COMMIT');
        },
      },
    };
    return {
      sqlite,
      db: db as unknown as Parameters<typeof refreshRegistryInstalls>[0],
    };
  }

  function seed(sqlite: DatabaseSync, rows: BackfillListing[]) {
    for (const r of rows) {
      sqlite
        .prepare(
          "INSERT INTO servers (id, status, install_kind, install_command, install_args, install_package, install_confidence, setup_source) VALUES (?, 'active', 'stdio', ?, ?, ?, 'high', ?)",
        )
        .run(
          r.id,
          r.install_command,
          r.install_args,
          r.install_package,
          r.setup_source ?? null,
        );
      if (r.install_source) {
        sqlite
          .prepare(
            'INSERT INTO listing_signals (server_id, install_source) VALUES (?, ?)',
          )
          .run(r.id, r.install_source);
      }
      if (r.verify_status) {
        sqlite
          .prepare(
            'INSERT INTO stdio_verifications (id, server_id, status, tool_count, tested_package) VALUES (?, ?, ?, ?, ?)',
          )
          .run(
            r.id,
            r.id,
            r.verify_status,
            r.verify_tool_count ?? null,
            r.verify_package ?? null,
          );
      }
    }
    const ids = new Map<string, string[]>();
    for (const r of rows) {
      const key = registryPackageKey(r.install_command, r.install_package);
      if (key) ids.set(key, [...(ids.get(key) ?? []), r.id]);
    }
    return ids;
  }

  const ROWS = [
    row('brain', ['-y', 'brain-scanner'], { verify_status: 'timeout' }),
    row('kit-failed', KIT, { verify_status: 'install_failed' }),
    row('kit-passed', KIT, PASSED),
    row('kit-creds', KIT, { verify_status: 'needs_credentials' }),
    row('owner', ['-y', 'brain-scanner'], { install_source: 'owner' }),
    row('plain', ['plain-mcp'], { install_command: 'uvx' }),
  ];

  const get = (sqlite: DatabaseSync, id: string) =>
    sqlite
      .prepare(
        'SELECT s.install_args, ls.install_source, v.status FROM servers s LEFT JOIN listing_signals ls ON ls.server_id = s.id LEFT JOIN stdio_verifications v ON v.server_id = s.id WHERE s.id = ?',
      )
      .get(id);

  it('writes the registry install with its source, clears the sandbox result and stamps unchanged ones', async () => {
    const { sqlite, db } = database();
    const ids = seed(sqlite, ROWS);
    const result = await refreshRegistryInstalls(db, CANDIDATES, ids, {
      now,
      maxChanges: 40,
      deadline: Date.now() + 60_000,
    });
    expect(result).toEqual({
      matched: 6,
      replaced: 2,
      restructured: 1,
      stamped: 1,
      skippedPerson: 1,
      skippedVerified: 1,
      skippedRestructured: 1,
      deferred: 0,
    });
    expect(get(sqlite, 'brain')).toEqual({
      install_args: '["-y","brain-scanner","mcp"]',
      install_source: 'registry',
      status: null,
    });
    expect(get(sqlite, 'kit-failed')).toEqual({
      install_args: '["-y","video-kit"]',
      install_source: 'registry',
      status: null,
    });
    expect(get(sqlite, 'kit-passed')).toEqual({
      install_args: JSON.stringify(KIT),
      install_source: null,
      status: 'ok',
    });
    expect(get(sqlite, 'kit-creds')).toEqual({
      install_args: JSON.stringify(KIT),
      install_source: null,
      status: 'needs_credentials',
    });
    expect(get(sqlite, 'owner')).toEqual({
      install_args: '["-y","brain-scanner"]',
      install_source: 'owner',
      status: null,
    });
    expect(get(sqlite, 'plain')).toEqual({
      install_args: '["plain-mcp"]',
      install_source: 'registry',
      status: null,
    });

    // The next run over the same entries has nothing left to do.
    const again = await refreshRegistryInstalls(db, CANDIDATES, ids, {
      now,
      maxChanges: 40,
      deadline: Date.now() + 60_000,
    });
    expect(again).toMatchObject({ replaced: 0, stamped: 0, deferred: 0 });
  });

  it('stops at the per-run cap and reports the rest as deferred', async () => {
    const { sqlite, db } = database();
    const ids = seed(sqlite, ROWS);
    const result = await refreshRegistryInstalls(db, CANDIDATES, ids, {
      now,
      maxChanges: 1,
      deadline: Date.now() + 60_000,
    });
    expect(result).toMatchObject({ replaced: 1, deferred: 1 });
    expect(get(sqlite, 'kit-failed')).toMatchObject({
      install_source: null,
      status: 'install_failed',
    });
  });
});
