/**
 * Backfill: give existing listings the install their publisher declared in the
 * official MCP Registry, stamped listing_signals.install_source = 'registry'.
 *
 * Until install_source existed (drizzle/0078_install_source.sql), every pass
 * that writes install_* was last-writer-wins, so README and LLM picks replaced
 * registry declarations and dropped the arguments servers need to start
 * (`rea` needs `mcp`, `excel-mcp-server` needs `stdio`). Ingest only writes the
 * registry install for new listings; this brings the existing ones in line,
 * using the same code (lib/ingest/registryBackfill.ts).
 *
 * Never writes to the database. It reads the public registry and the listings
 * (an exported JSON file, or a read-only SELECT through wrangler), then writes a
 * reviewable SQL file and prints counts and sample diffs. Apply the file
 * yourself with `wrangler d1 execute ... --remote --file=<path>`.
 *
 * The SQL goes to .backfill/, never drizzle/: `wrangler d1 migrations apply`
 * runs every drizzle/*.sql, so a backfill file left there would be applied as a
 * migration.
 *
 * Usage:
 *   bunx tsx scripts/backfill-registry-installs.ts --listings listings.json
 *   bunx tsx scripts/backfill-registry-installs.ts --from-d1   # read-only SELECT
 * Options:
 *   --registry <file>  use a saved registry dump (JSON array of entries) instead of fetching
 *   --save-registry <file>  save the fetched entries for a repeat run
 *   --out <file>       SQL output path (default .backfill/registry-installs-<date>.sql)
 *
 *   --include-verified also replace commands the sandbox proved start (skipped by default)
 *   --include-restructured also write rows whose command, package or argument
 *                      order would change (by default only added arguments and
 *                      confidence changes are written)
 *
 * Export query for --listings (after the migration; before it, use
 * NULL AS install_source):
 *   SELECT s.id, s.install_kind, s.install_command, s.install_args,
 *     s.install_package, s.install_confidence, ls.install_source, s.setup_source,
 *     s.setup_steps IS NOT NULL AS has_setup_steps, v.status AS verify_status,
 *     v.tool_count AS verify_tool_count, v.tested_package AS verify_package
 *   FROM servers s LEFT JOIN stdio_verifications v ON v.server_id = s.id
 *     LEFT JOIN listing_signals ls ON ls.server_id = s.id
 *   WHERE s.status = 'active' AND s.install_kind = 'stdio'
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  type BackfillListing,
  backfillStatements,
  describeInstall,
  indexRegistryInstalls,
  planRegistryBackfill,
} from '../lib/ingest/registryBackfill';
import { REGISTRY_BASE, type RegistryEntry } from '../lib/ingest/sources';

const DB_NAME = 'all-mcps';
// Same as scripts/backfill-install-hints.ts: this login has several accounts.
const ACCOUNT_ID = '1a04a617cf42aaaba19b44365dd7c882';
const SAMPLE_DIFFS = 20;

function flag(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function fetchRegistry(): Promise<RegistryEntry[]> {
  const out: RegistryEntry[] = [];
  let cursor: string | undefined;
  for (let page = 0; ; page++) {
    const url = new URL(`${REGISTRY_BASE}/v0.1/servers`);
    url.searchParams.set('limit', '100');
    url.searchParams.set('version', 'latest');
    if (cursor) url.searchParams.set('cursor', cursor);
    let body: { servers?: RegistryEntry[]; metadata?: { nextCursor?: string } };
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'AllMCPs-Backfill' },
        signal: AbortSignal.timeout(30_000),
      }).catch(() => null);
      if (res?.ok) {
        body = await res.json();
        break;
      }
      if (attempt >= 3) {
        throw new Error(
          `registry page ${page} failed: ${res?.status ?? 'network'}`,
        );
      }
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    }
    out.push(...(body.servers ?? []));
    cursor = body.metadata?.nextCursor;
    if (page % 50 === 0) console.log(`  registry: ${out.length} entries…`);
    if (!cursor) return out;
  }
}

const SELECT = (withSource: boolean) =>
  'SELECT s.id, s.install_kind, s.install_command, s.install_args, s.install_package, s.install_confidence, ' +
  (withSource ? 'ls.install_source, ' : 'NULL AS install_source, ') +
  's.setup_source, s.setup_steps IS NOT NULL AS has_setup_steps, ' +
  'v.status AS verify_status, v.tool_count AS verify_tool_count, v.tested_package AS verify_package ' +
  'FROM servers s LEFT JOIN stdio_verifications v ON v.server_id = s.id ' +
  (withSource ? 'LEFT JOIN listing_signals ls ON ls.server_id = s.id ' : '') +
  "WHERE s.status = 'active' AND s.install_kind = 'stdio'";

/** Read-only: a SELECT through wrangler. Falls back to no install_source before the migration. */
function readListingsFromD1(): BackfillListing[] {
  const run = (sql: string) =>
    JSON.parse(
      execFileSync(
        'node',
        [
          'scripts/run-bin.mjs',
          'wrangler',
          'd1',
          'execute',
          DB_NAME,
          '--remote',
          '--json',
          `--command=${sql}`,
        ],
        {
          env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID },
          maxBuffer: 1024 * 1024 * 200,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      ),
    );
  try {
    return run(SELECT(true))[0]?.results ?? [];
  } catch (err) {
    if (!String((err as { stdout?: string }).stdout).includes('install_source'))
      throw err;
    console.log(
      '  install_source not found (migration not applied yet): reading without it',
    );
    return run(SELECT(false))[0]?.results ?? [];
  }
}

/** Accepts a plain array or wrangler's `[{ results: [...] }]`. */
function readListingsFile(file: string): BackfillListing[] {
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (Array.isArray(parsed) && parsed[0] && 'results' in parsed[0]) {
    return parsed[0].results;
  }
  return parsed;
}

async function main() {
  const listingsFile = flag('--listings');
  if (!listingsFile && !process.argv.includes('--from-d1')) {
    console.error(
      'Pass --listings <export.json> or --from-d1 (see the header).',
    );
    process.exit(1);
  }
  const now = new Date();

  const registryFile = flag('--registry');
  console.log(
    registryFile
      ? `Reading registry from ${registryFile}`
      : 'Fetching the MCP Registry…',
  );
  const entries: RegistryEntry[] = registryFile
    ? JSON.parse(fs.readFileSync(registryFile, 'utf8'))
    : await fetchRegistry();
  const saveRegistry = flag('--save-registry');
  if (saveRegistry) fs.writeFileSync(saveRegistry, JSON.stringify(entries));

  console.log('Reading listings…');
  const listings = listingsFile
    ? readListingsFile(listingsFile)
    : readListingsFromD1();

  const index = indexRegistryInstalls(entries, now);
  const planned = planRegistryBackfill(index, listings, {
    includeVerified: process.argv.includes('--include-verified'),
  });
  // Some declarations are wrong (an executable the package does not ship),
  // so by default only changes that add to the command we already have are
  // written; the rest are listed for review.
  const skipRestructured = !process.argv.includes('--include-restructured');
  const restructured = planned.changes.filter((x) => x.kind === 'restructured');
  const plan = skipRestructured
    ? {
        ...planned,
        changes: planned.changes.filter((x) => x.kind !== 'restructured'),
      }
    : planned;
  const statements = backfillStatements(plan);

  const date = now.toISOString().slice(0, 10);
  const outPath = path.resolve(
    flag('--out') ?? path.join('.backfill', `registry-installs-${date}.sql`),
  );
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const c = plan.changes;
  const count = (pred: (x: (typeof c)[number]) => boolean) =>
    c.filter(pred).length;
  const summary = [
    `registry entries: ${entries.length} (${index.withInstall} with an npm/PyPI install, ${index.byKey.size} packages, ${index.ambiguous.size} declared differently by two entries and skipped)`,
    `active stdio listings: ${plan.scanned}`,
    `matched a registry package: ${plan.matched}`,
    `skipped, owner or admin install: ${plan.skippedPerson}`,
    `skipped, our command passed the sandbox (ok, tools listed) and the registry's differs: ${plan.skippedVerified.length}${process.argv.includes('--include-verified') ? '' : ' (--include-verified to replace them too)'}`,
    `already the registry install (install_source stamped): ${plan.agree.length}`,
    ...(skipRestructured
      ? [
          `skipped, different command, package or arguments: ${restructured.length} (--include-restructured to write them)`,
        ]
      : []),
    `install replaced: ${c.length}`,
    `  same command, arguments added: ${count((x) => x.kind === 'adds-args')}`,
    `  different command, package or arguments: ${count((x) => x.kind === 'restructured')}`,
    `  confidence only: ${count((x) => x.kind === 'confidence')}`,
    `  sandbox verdict cleared (command changed): ${count((x) => x.commandChanged)}`,
    `  needs the user's own values (<placeholders> in the command): ${count((x) => /<[^>]+>/.test(x.after.installArgs ?? ''))}`,
    `  local HTTP/SSE server (low confidence): ${count((x) => x.localHttp)}, setup step written: ${count((x) => x.writeSetup)}`,
  ];
  const header = [
    `-- Generated by scripts/backfill-registry-installs.ts on ${now.toISOString()}.`,
    '-- Writes the MCP Registry install, and listing_signals.install_source = registry. Owner/admin rows are guarded in each WHERE.',
    ...summary.map((l) => `-- ${l}`),
    '',
  ].join('\n');
  fs.writeFileSync(outPath, `${header}\n${statements.join('\n')}\n`);

  console.log('');
  for (const l of summary) console.log(l);
  console.log(
    `\nSample diffs (${SAMPLE_DIFFS}; restructured ones are not written unless --include-restructured):`,
  );
  // Spread the sample over the kinds of change rather than the first 20 ids.
  const sample = [
    ...c.filter((x) => x.kind === 'adds-args' && !x.localHttp).slice(0, 7),
    ...restructured.filter((x) => !x.localHttp).slice(0, 7),
    ...c.filter((x) => x.localHttp).slice(0, 3),
    ...c.filter((x) => x.kind === 'confidence' && !x.localHttp).slice(0, 3),
  ].slice(0, SAMPLE_DIFFS);
  for (const x of sample) {
    console.log(
      `  ${x.id} (${x.kind})\n    - ${describeInstall(x.before)}\n    + ${describeInstall(x.after)}`,
    );
  }
  console.log(
    `\nWrote ${statements.length} statements to ${path.relative(process.cwd(), outPath)}`,
  );
  console.log('Dry run only: nothing was written to the database.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
