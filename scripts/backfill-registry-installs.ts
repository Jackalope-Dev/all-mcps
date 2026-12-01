/**
 * Backfill: give existing listings the install their publisher declared in the
 * official MCP Registry, stamped listing_signals.install_source = 'registry'.
 *
 * Until install_source existed (drizzle/0078_install_source.sql), every pass
 * that writes install_* was last-writer-wins, so README and LLM picks replaced
 * registry declarations and dropped the arguments servers need to start
 * (`rea` needs `mcp`, `excel-mcp-server` needs `stdio`). This brings existing
 * listings in line once; from then on registry ingest refreshes a listing when
 * its entry changes (lib/ingest/registryRefresh.ts). Both plan with the same
 * code (lib/ingest/registryBackfill.ts).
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
 *   --include-restructured=unverified
 *                      write those only where our current command was never
 *                      tested or the sandbox says it does not work
 *                      (stdio_verifications status timeout, handshake_failed,
 *                      install_failed). Passing rows, and inconclusive ones
 *                      (needs_credentials: it started; pending: a test in
 *                      progress; error: the sandbox failed), stay as they are.
 *                      Written rows have their sandbox result cleared so the
 *                      new command is tested next. Ingest's registry refresh
 *                      applies the same rule.
 *   --samples <n>      sample diffs to print (default 20)
 *
 * Export query for --listings: BACKFILL_LISTING_SELECT in
 * lib/ingest/registryBackfill.ts, through `wrangler d1 execute --json`.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  BACKFILL_LISTING_SELECT,
  type BackfillChange,
  type BackfillListing,
  backfillStatements,
  describeInstall,
  indexRegistryInstalls,
  planRegistryBackfill,
  type RestructuredMode,
  renderStatement,
} from '../lib/ingest/registryBackfill';
import { REGISTRY_BASE, type RegistryEntry } from '../lib/ingest/sources';

const DB_NAME = 'all-mcps';
// Same as scripts/backfill-install-hints.ts: this login has several accounts.
const ACCOUNT_ID = '1a04a617cf42aaaba19b44365dd7c882';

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

/** Read-only: a SELECT through wrangler. */
function readListingsFromD1(): BackfillListing[] {
  const out = execFileSync(
    'node',
    [
      'scripts/run-bin.mjs',
      'wrangler',
      'd1',
      'execute',
      DB_NAME,
      '--remote',
      '--json',
      `--command=${BACKFILL_LISTING_SELECT}`,
    ],
    {
      env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID },
      maxBuffer: 1024 * 1024 * 200,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  return JSON.parse(out)[0]?.results ?? [];
}

function restructuredMode(): RestructuredMode {
  const arg = process.argv.find((a) => a.startsWith('--include-restructured'));
  if (!arg) return 'skip';
  if (arg === '--include-restructured') return 'all';
  if (arg === '--include-restructured=unverified') return 'unverified';
  console.error(`Unknown ${arg}: use --include-restructured[=unverified].`);
  process.exit(1);
}

/** `12 (install_failed 7, timeout 5)` */
function byStatus(changes: BackfillChange[]): string {
  const counts = new Map<string, number>();
  for (const c of changes) {
    const k = c.verifyStatus ?? 'never tested';
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const parts = [...counts]
    .sort((a, b) => b[1] - a[1])
    .map(([k, n]) => `${k} ${n}`);
  return `${changes.length}${parts.length ? ` (${parts.join(', ')})` : ''}`;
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
  const mode = restructuredMode();
  const plan = planRegistryBackfill(index, listings, {
    includeVerified: process.argv.includes('--include-verified'),
    restructured: mode,
  });
  const statements = backfillStatements(plan).map(renderStatement);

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
    `skipped, our command passed the sandbox (ok, tools listed) and the registry's differs: ${plan.skippedVerified.length}, ${plan.skippedVerified.filter((x) => x.kind === 'adds-args').length} of them only adding arguments${process.argv.includes('--include-verified') ? '' : ' (--include-verified to replace them too)'}`,
    `already the registry install (install_source stamped): ${plan.agree.length}`,
    `skipped, different command, package or arguments (restructured: ${mode}): ${byStatus(plan.skippedRestructured)}${mode === 'skip' ? ' (--include-restructured[=unverified] to write them)' : ''}`,
    `install replaced: ${c.length}`,
    `  same command, arguments added: ${count((x) => x.kind === 'adds-args')}`,
    `  different command, package or arguments: ${count((x) => x.kind === 'restructured')}`,
    `    never tested: ${count((x) => x.kind === 'restructured' && x.sandbox === 'never')}`,
    `    sandbox says it does not work: ${byStatus(c.filter((x) => x.kind === 'restructured' && x.sandbox === 'failed'))}`,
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
  const samples = Number(flag('--samples')) || 20;
  const restructured = (mode === 'skip' ? plan.skippedRestructured : c).filter(
    (x) => x.kind === 'restructured',
  );
  console.log(
    `\nSample diffs (${samples}${mode === 'skip' ? '; restructured ones are not written' : ''}):`,
  );
  // Spread the sample over the kinds of change rather than the first ids;
  // with restructured rows included, they are what needs reviewing.
  const sample =
    mode === 'skip'
      ? [
          ...c
            .filter((x) => x.kind === 'adds-args' && !x.localHttp)
            .slice(0, 7),
          ...restructured.filter((x) => !x.localHttp).slice(0, 7),
          ...c.filter((x) => x.localHttp).slice(0, 3),
          ...c
            .filter((x) => x.kind === 'confidence' && !x.localHttp)
            .slice(0, 3),
        ].slice(0, samples)
      : spread(restructured, samples);
  for (const x of sample) {
    console.log(
      `  ${x.id} (${x.kind}, sandbox: ${x.verifyStatus ?? 'never tested'})\n    - ${describeInstall(x.before)}\n    + ${describeInstall(x.after)}`,
    );
  }
  console.log(
    `\nWrote ${statements.length} statements to ${path.relative(process.cwd(), outPath)}`,
  );
  console.log('Dry run only: nothing was written to the database.');
}

/** n items spaced evenly through the list (ids are alphabetical: not just the a-c publishers). */
function spread<T>(list: T[], n: number): T[] {
  if (list.length <= n) return list;
  return Array.from(
    { length: n },
    (_, i) => list[Math.floor((i * list.length) / n)],
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
