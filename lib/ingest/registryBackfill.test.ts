import { describe, expect, it } from 'vitest';
import {
  type BackfillListing,
  backfillStatements,
  describeInstall,
  indexRegistryInstalls,
  planRegistryBackfill,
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
    const plan = planRegistryBackfill(index, [
      row({
        id: 'brain',
        install_args: '["-y","Brain-Scanner@latest"]',
        install_package: 'Brain-Scanner@latest',
      }),
    ]);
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
      planRegistryBackfill(index, [kit], { includeVerified: true }).changes,
    ).toHaveLength(1);
    // A pass on a package the listing no longer claims proves nothing.
    expect(
      planRegistryBackfill(index, [{ ...kit, verify_package: 'other' }])
        .changes,
    ).toHaveLength(1);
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

describe('backfillStatements', () => {
  it('writes the install, guards people, clears the sandbox verdict and stamps agreements', () => {
    const plan = planRegistryBackfill(index, [
      row({
        id: "o'brain",
        install_args: '["-y","brain-scanner"]',
        install_package: 'brain-scanner',
      }),
      row({
        id: 'files',
        install_args: '["-y","@files/server","<allowed_directory>"]',
        install_package: '@files/server',
      }),
      row({
        id: 'runner',
        install_command: 'uvx',
        install_args: '["runner-mcp","serve"]',
        install_package: 'runner-mcp',
      }),
      row({
        id: 'same',
        install_command: 'uvx',
        install_args: '["plain-mcp"]',
        install_package: 'plain-mcp',
      }),
    ]);
    const sql = backfillStatements(plan);
    expect(sql[0]).toBe(
      `UPDATE servers SET install_kind = 'stdio', install_command = 'npx', install_args = '["-y","brain-scanner","mcp"]', install_package = 'brain-scanner', install_confidence = 'high', install_source = 'registry', install_needs_config = NULL WHERE id = 'o''brain' AND coalesce(install_source, '') NOT IN ('owner', 'admin') AND coalesce(setup_source, '') NOT IN ('owner', 'admin');`,
    );
    expect(sql[1]).toBe(
      `DELETE FROM stdio_verifications WHERE server_id = 'o''brain' AND EXISTS (SELECT 1 FROM servers WHERE id = 'o''brain' AND install_source = 'registry');`,
    );
    // Confidence only: same command, so the sandbox verdict still holds.
    expect(sql[2]).toContain("install_confidence = 'medium'");
    expect(sql[2]).not.toContain('install_needs_config');
    expect(sql[3]).toContain("WHERE id = 'runner'");
    expect(sql[4]).toMatch(
      /^UPDATE servers SET setup_steps = .*uvx runner-mcp serve.*setup_source = 'extracted', setup_extracted_at = 1796083200 WHERE id = 'runner' AND setup_steps IS NULL AND install_source = 'registry';$/,
    );
    expect(sql.at(-1)).toBe(
      `UPDATE servers SET install_source = 'registry' WHERE id IN ('same') AND coalesce(install_source, '') NOT IN ('owner', 'admin') AND coalesce(setup_source, '') NOT IN ('owner', 'admin');`,
    );
  });
});
