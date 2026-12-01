import { DatabaseSync } from 'node:sqlite';
import { getTableConfig } from 'drizzle-orm/sqlite-core';
import { describe, expect, it } from 'vitest';
import { listingSignals, servers, stdioVerifications } from '../../db/schema';
import {
  type BackfillListing,
  backfillStatements,
  describeInstall,
  indexRegistryInstalls,
  planRegistryBackfill,
  renderStatement,
} from './registryBackfill';
import type { RegistryEntry } from './sources';

// Fictional publishers (brainscanner.dev and friends). Never real projects.
const now = new Date('2026-12-01T00:00:00Z');

function entry(
  name: string,
  pkg: Record<string, unknown>,
  extra: Record<string, unknown> = {},
): RegistryEntry {
  return {
    server: {
      name,
      description: 'A server.',
      repository: { url: `https://github.com/${name.split('/').pop()}/repo` },
      packages: [{ transport: { type: 'stdio' }, ...pkg }],
      ...extra,
    },
  } as RegistryEntry;
}

const REGISTRY: RegistryEntry[] = [
  // Needs a subcommand to start: `npx -y brain-scanner mcp`.
  entry('dev.brainscanner/brain', {
    registryType: 'npm',
    identifier: 'brain-scanner',
    packageArguments: [{ type: 'positional', value: 'mcp' }],
  }),
  // Needs the user's own folder.
  entry('dev.files/files', {
    registryType: 'npm',
    identifier: '@files/server',
    packageArguments: [
      { type: 'positional', valueHint: 'allowed_directory', isRequired: true },
    ],
  }),
  // A local HTTP server, not stdio.
  entry('dev.runner/runner', {
    registryType: 'pypi',
    identifier: 'runner-mcp',
    packageArguments: [{ type: 'positional', value: 'serve' }],
    transport: { type: 'streamable-http', url: 'http://127.0.0.1:8000/mcp' },
  }),
  // Plain package, nothing extra.
  entry('dev.plain/plain', { registryType: 'pypi', identifier: 'plain-mcp' }),
  // Same package declared two different ways: left alone.
  entry('dev.twice/a', { registryType: 'npm', identifier: 'twice' }),
  entry('dev.twice/b', {
    registryType: 'npm',
    identifier: 'twice',
    packageArguments: [{ type: 'positional', value: 'stdio' }],
  }),
  // A `-p pkg bin` form we had that the registry drops.
  entry('dev.kit/kit', { registryType: 'npm', identifier: 'video-kit' }),
];

function row(over: Partial<BackfillListing>): BackfillListing {
  return {
    id: 'x',
    install_kind: 'stdio',
    install_command: 'npx',
    install_args: null,
    install_package: null,
    install_confidence: 'high',
    install_source: null,
    setup_source: null,
    has_setup_steps: 0,
    ...over,
  };
}

const index = indexRegistryInstalls(REGISTRY, now);

describe('indexRegistryInstalls', () => {
  it('keys packages like ingest dedupe and drops conflicting declarations', () => {
    expect([...index.byKey.keys()].sort()).toEqual([
      'npm:@files/server',
      'npm:brain-scanner',
      'npm:video-kit',
      'pypi:plain-mcp',
      'pypi:runner-mcp',
    ]);
    expect([...index.ambiguous]).toEqual(['npm:twice']);
  });
});

describe('planRegistryBackfill', () => {
  it('adds the arguments the registry declares, matching a pinned or differently cased package', () => {
    const plan = planRegistryBackfill(
      index,
      [
        row({
          id: 'brain',
          install_args: '["-y","Brain-Scanner@latest"]',
          install_package: 'Brain-Scanner@latest',
        }),
      ],
      { restructured: 'all' },
    );
    expect(plan.matched).toBe(1);
    expect(plan.changes).toHaveLength(1);
    const [c] = plan.changes;
    expect(describeInstall(c.before)).toBe(
      'npx -y Brain-Scanner@latest [high]',
    );
    expect(describeInstall(c.after)).toBe('npx -y brain-scanner mcp [high]');
    expect(c.after.installSource).toBe('registry');
    expect(c.kind).toBe('restructured');
    expect(c.commandChanged).toBe(true);
  });

  it('classifies an appended subcommand as adds-args', () => {
    const plan = planRegistryBackfill(index, [
      row({
        id: 'brain',
        install_args: '["-y","brain-scanner"]',
        install_package: 'brain-scanner',
      }),
    ]);
    expect(plan.changes[0].kind).toBe('adds-args');
  });

  it('only stamps install_source when ours already is the registry install', () => {
    const plan = planRegistryBackfill(index, [
      row({
        id: 'same',
        install_command: 'uvx',
        install_args: '["plain-mcp"]',
        install_package: 'plain-mcp',
      }),
      row({
        id: 'stamped',
        install_command: 'uvx',
        install_args: '["plain-mcp"]',
        install_package: 'plain-mcp',
        install_source: 'registry',
      }),
    ]);
    expect(plan.changes).toEqual([]);
    expect(plan.agree).toEqual(['same']);
  });

  it('marks placeholders as medium and a confidence-only change as such', () => {
    const plan = planRegistryBackfill(index, [
      row({
        id: 'files',
        install_args: '["-y","@files/server","<allowed_directory>"]',
        install_package: '@files/server',
      }),
    ]);
    expect(plan.changes[0]).toMatchObject({
      kind: 'confidence',
      commandChanged: false,
      needsInput: true,
      after: { installConfidence: 'medium' },
    });
  });

  it('keeps a local HTTP server low and writes its setup step only where none exists', () => {
    const local = {
      install_command: 'uvx',
      install_args: '["runner-mcp","serve"]',
      install_package: 'runner-mcp',
    };
    const plan = planRegistryBackfill(index, [
      row({ id: 'bare', ...local }),
      row({ id: 'has-steps', ...local, has_setup_steps: 1 }),
    ]);
    expect(plan.changes.map((c) => [c.id, c.writeSetup, c.localHttp])).toEqual([
      ['bare', true, true],
      ['has-steps', false, true],
    ]);
    expect(plan.changes[0].after.installConfidence).toBe('low');
  });

  it('never touches an owner or admin install', () => {
    const plan = planRegistryBackfill(index, [
      row({
        id: 'owned',
        install_args: '["-y","brain-scanner"]',
        install_package: 'brain-scanner',
        install_source: 'owner',
      }),
      row({
        id: 'admin-steps',
        install_args: '["-y","brain-scanner"]',
        install_package: 'brain-scanner',
        setup_source: 'admin',
      }),
    ]);
    expect(plan.skippedPerson).toBe(2);
    expect(plan.changes).toEqual([]);
    expect(plan.agree).toEqual([]);
  });

  it('keeps a command the sandbox proved starts unless asked', () => {
    const kit = row({
      id: 'kit',
      install_args: '["-y","-p","video-kit","video-mcp"]',
      install_package: 'video-kit',
      verify_status: 'ok',
      verify_tool_count: 4,
      verify_package: 'video-kit',
    });
    const plan = planRegistryBackfill(index, [kit]);
    expect(plan.changes).toEqual([]);
    expect(plan.skippedVerified.map((c) => c.id)).toEqual(['kit']);
    expect(
      planRegistryBackfill(index, [kit], {
        includeVerified: true,
        restructured: 'all',
      }).changes,
    ).toHaveLength(1);
    // A pass on a package the listing no longer claims proves nothing.
    expect(
      planRegistryBackfill(index, [{ ...kit, verify_package: 'other' }], {
        restructured: 'all',
      }).changes,
    ).toHaveLength(1);
  });

  it('writes restructured commands only as asked: never, where ours never passed the sandbox, or all', () => {
    // video-kit: we have `npx -y -p video-kit video-mcp`, the registry `npx -y video-kit`.
    const kit = (id: string, over: Partial<BackfillListing> = {}) =>
      row({
        id,
        install_args: '["-y","-p","video-kit","video-mcp"]',
        install_package: 'video-kit',
        ...over,
      });
    const rows = [
      kit('never'),
      kit('failed', { verify_status: 'install_failed', verify_tool_count: 0 }),
      kit('timeout', { verify_status: 'timeout' }),
      kit('handshake', { verify_status: 'handshake_failed' }),
      // It started and asked for a key: ours works, it is not a failure.
      kit('creds', { verify_status: 'needs_credentials' }),
      // A test in progress, and the sandbox's own error: no verdict yet.
      kit('pending', { verify_status: 'pending' }),
      kit('error', { verify_status: 'error' }),
      // Started but listed no tools: not proven, but it did not fail either.
      kit('ok-no-tools', { verify_status: 'ok', verify_tool_count: 0 }),
      kit('passed', {
        verify_status: 'ok',
        verify_tool_count: 3,
        verify_package: 'video-kit',
      }),
    ];
    const ids = (cs: { id: string }[]) => cs.map((c) => c.id);
    const written = ['never', 'failed', 'timeout', 'handshake'];
    const inconclusive = ['creds', 'pending', 'error', 'ok-no-tools'];

    const skip = planRegistryBackfill(index, rows);
    expect(skip.changes).toEqual([]);
    expect(ids(skip.skippedRestructured)).toEqual([
      ...written,
      ...inconclusive,
    ]);
    expect(ids(skip.skippedVerified)).toEqual(['passed']);

    const unverified = planRegistryBackfill(index, rows, {
      restructured: 'unverified',
    });
    expect(
      unverified.changes.map((c) => [c.id, c.sandbox, c.verifyStatus]),
    ).toEqual([
      ['never', 'never', null],
      ['failed', 'failed', 'install_failed'],
      ['timeout', 'failed', 'timeout'],
      ['handshake', 'failed', 'handshake_failed'],
    ]);
    expect(unverified.changes.every((c) => c.commandChanged)).toBe(true);
    expect(
      unverified.skippedRestructured.map((c) => [c.id, c.sandbox]),
    ).toEqual([
      ['creds', 'inconclusive'],
      ['pending', 'inconclusive'],
      ['error', 'inconclusive'],
      ['ok-no-tools', 'ok'],
    ]);
    expect(ids(unverified.skippedVerified)).toEqual(['passed']);

    const all = planRegistryBackfill(index, rows, { restructured: 'all' });
    expect(ids(all.changes)).toEqual([...written, ...inconclusive]);
    expect(ids(all.skippedVerified)).toEqual(['passed']);
  });

  it('writes added arguments whatever the mode, unless the sandbox passed ours', () => {
    const brain = (id: string, over: Partial<BackfillListing> = {}) =>
      row({
        id,
        install_args: '["-y","brain-scanner"]',
        install_package: 'brain-scanner',
        ...over,
      });
    const plan = planRegistryBackfill(index, [
      brain('failed', { verify_status: 'timeout' }),
      brain('passed', { verify_status: 'ok', verify_tool_count: 2 }),
    ]);
    expect(plan.changes.map((c) => [c.id, c.kind])).toEqual([
      ['failed', 'adds-args'],
    ]);
    expect(plan.skippedVerified.map((c) => c.id)).toEqual(['passed']);
  });

  it('ignores remote installs, unmatched packages and ambiguous ones', () => {
    const plan = planRegistryBackfill(index, [
      row({ id: 'remote', install_kind: 'remote', install_command: null }),
      row({ id: 'nomatch', install_package: 'someone-else' }),
      row({ id: 'twice', install_package: 'twice' }),
    ]);
    expect(plan.scanned).toBe(2);
    expect(plan.matched).toBe(0);
  });
});

describe('renderStatement', () => {
  it('inlines values as SQL literals, quotes doubled', () => {
    const plan = planRegistryBackfill(index, [
      row({
        id: "o'brain",
        install_args: '["-y","brain-scanner"]',
        install_package: 'brain-scanner',
      }),
    ]);
    const [update] = backfillStatements(plan).map(renderStatement);
    expect(update).toContain(`install_args = '["-y","brain-scanner","mcp"]'`);
    expect(update).toContain(`WHERE id = 'o''brain' AND`);
    expect(update).not.toContain('?');
  });
});

describe('backfillStatements', () => {
  // Run the SQL for real: servers, listing_signals and stdio_verifications
  // with the schema's columns, in SQLite.
  function database() {
    const db = new DatabaseSync(':memory:');
    for (const table of [servers, listingSignals, stdioVerifications]) {
      const { name, columns } = getTableConfig(table);
      const key = name === 'listing_signals' ? 'server_id' : 'id';
      db.exec(
        `CREATE TABLE ${name} (${columns
          .map((c) => (c.name === key ? `${c.name} TEXT PRIMARY KEY` : c.name))
          .join(', ')})`,
      );
    }
    return db;
  }
  const listing = (id: string, args: string[], pkg: string, cmd = 'npx') =>
    row({
      id,
      install_command: cmd,
      install_args: JSON.stringify(args),
      install_package: pkg,
    });

  it('writes the install with its source, guards people and clears the sandbox verdict', () => {
    const db = database();
    const rows = [
      listing("o'brain", ['-y', 'brain-scanner'], 'brain-scanner'),
      listing('owned', ['-y', 'brain-scanner'], 'brain-scanner'),
      listing(
        'files',
        ['-y', '@files/server', '<allowed_directory>'],
        '@files/server',
      ),
      listing('runner', ['runner-mcp', 'serve'], 'runner-mcp', 'uvx'),
      listing('same', ['plain-mcp'], 'plain-mcp', 'uvx'),
    ];
    const insert = db.prepare(
      'INSERT INTO servers (id, install_kind, install_command, install_args, install_package, install_confidence, install_needs_config) VALUES (?, ?, ?, ?, ?, ?, 1)',
    );
    for (const r of rows) {
      insert.run(
        r.id,
        'stdio',
        r.install_command,
        r.install_args,
        r.install_package,
        'high',
      );
      db.prepare(
        "INSERT INTO stdio_verifications (id, server_id, status) VALUES (?, ?, 'ok')",
      ).run(r.id, r.id);
    }
    // The plan was made before the owner took the listing over.
    const plan = planRegistryBackfill(index, rows);
    db.exec(
      "INSERT INTO listing_signals (server_id, install_source) VALUES ('owned', 'owner')",
    );
    for (const stmt of backfillStatements(plan)) db.exec(renderStatement(stmt));

    const get = (id: string) =>
      db
        .prepare(
          'SELECT s.install_args, s.install_confidence, s.install_needs_config, s.setup_steps, ls.install_source, v.status FROM servers s LEFT JOIN listing_signals ls ON ls.server_id = s.id LEFT JOIN stdio_verifications v ON v.server_id = s.id WHERE s.id = ?',
        )
        .get(id);
    expect(get("o'brain")).toEqual({
      install_args: '["-y","brain-scanner","mcp"]',
      install_confidence: 'high',
      install_needs_config: null,
      setup_steps: null,
      install_source: 'registry',
      status: null,
    });
    // The owner's install, source and sandbox verdict are untouched.
    expect(get('owned')).toMatchObject({
      install_args: '["-y","brain-scanner"]',
      install_source: 'owner',
      status: 'ok',
    });
    // Confidence only: same command, so the verdict still holds.
    expect(get('files')).toMatchObject({
      install_confidence: 'medium',
      install_source: 'registry',
      status: 'ok',
      install_needs_config: 1,
    });
    expect(get('runner')).toMatchObject({
      install_confidence: 'low',
      install_source: 'registry',
    });
    expect(String(get('runner')?.setup_steps)).toContain(
      'uvx runner-mcp serve',
    );
    expect(get('same')).toMatchObject({
      install_args: '["plain-mcp"]',
      install_source: 'registry',
    });
  });
});
