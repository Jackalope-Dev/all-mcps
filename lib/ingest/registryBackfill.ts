/**
 * Pure planning for scripts/backfill-registry-installs.ts: which existing
 * listings should carry the install their publisher declared in the official
 * MCP Registry, and the SQL that writes it.
 *
 * The install comes from the same code new listings get it from
 * (registryEntryToCandidate + newListingInstallColumns), so a backfilled row
 * reads exactly as if ingest had just created it. Listings match a registry
 * package the way ingest dedupe does (normalizePackageKey on the runner's
 * ecosystem), with a pinned version (`pkg@1.2.3`, `pkg==1.2.3`) ignored.
 */

import { parseArgsJson } from '../installConfig';
import { mayReplaceInstall } from '../installSource';
import { bareName, registryFor } from '../packageRegistry';
import { normalizePackageKey } from '../urlDedup';
import { newListingInstallColumns } from './run';
import {
  type IngestCandidate,
  type RegistryEntry,
  registryEntryToCandidate,
} from './sources';

/** One active listing as exported from D1 (snake_case, as `wrangler d1 execute --json` returns it). */
export type BackfillListing = {
  id: string;
  install_kind: string | null;
  install_command: string | null;
  install_args: string | null;
  install_package: string | null;
  install_confidence: string | null;
  install_source?: string | null;
  setup_source?: string | null;
  /** 1 when the listing already has setup steps (SQLite boolean). */
  has_setup_steps?: number | boolean | null;
  /** stdio_verifications.status and tool_count for the listing, if tested. */
  verify_status?: string | null;
  verify_tool_count?: number | null;
  /** The package that sandbox run installed. */
  verify_package?: string | null;
};

type InstallColumns = {
  installKind: string | null;
  installCommand: string | null;
  installArgs: string | null;
  installPackage: string | null;
  installConfidence: string | null;
};

type RegistryInstall = NonNullable<ReturnType<typeof newListingInstallColumns>>;

type RegistryTarget = {
  install: RegistryInstall;
  candidate: IngestCandidate;
};

export type RegistryIndex = {
  byKey: Map<string, RegistryTarget>;
  /** Keys two registry entries declare differently: left alone. */
  ambiguous: Set<string>;
  /** Registry entries that produced a candidate with an npm/PyPI install. */
  withInstall: number;
};

function packageKey(
  command: string | null | undefined,
  pkg: string | null | undefined,
): string | null {
  return normalizePackageKey(registryFor(command), pkg ? bareName(pkg) : pkg);
}

const COLUMN_KEYS = [
  'installKind',
  'installCommand',
  'installArgs',
  'installPackage',
  'installConfidence',
] as const;

function sameInstall(a: InstallColumns, b: InstallColumns): boolean {
  return COLUMN_KEYS.every((k) => (a[k] ?? null) === (b[k] ?? null));
}

/** Registry entries → the install each declared package gets, by package key. */
export function indexRegistryInstalls(
  entries: RegistryEntry[],
  now: Date,
): RegistryIndex {
  const byKey = new Map<string, RegistryTarget>();
  const ambiguous = new Set<string>();
  let withInstall = 0;
  for (const entry of entries) {
    const candidate = registryEntryToCandidate(entry);
    if (!candidate?.installCommand || !candidate.installPackage) continue;
    const install = newListingInstallColumns(candidate, now);
    const key = packageKey(candidate.installCommand, candidate.installPackage);
    if (!install || !key) continue;
    withInstall++;
    const seen = byKey.get(key);
    if (seen && !sameInstall(seen.install, install)) ambiguous.add(key);
    if (!seen) byKey.set(key, { install, candidate });
  }
  for (const key of ambiguous) byKey.delete(key);
  return { byKey, ambiguous, withInstall };
}

function currentColumns(row: BackfillListing): InstallColumns {
  const args = parseArgsJson(row.install_args);
  return {
    installKind: row.install_kind,
    installCommand: row.install_command,
    // Compare the args, not how the JSON happened to be spelled.
    installArgs: args ? JSON.stringify(args) : row.install_args,
    installPackage: row.install_package,
    installConfidence: row.install_confidence,
  };
}

/**
 * How a change alters what runs: only the confidence; the same command with
 * arguments added (`npx -y rea` → `npx -y rea mcp`); or a different command,
 * package or argument order.
 */
type ChangeKind = 'confidence' | 'adds-args' | 'restructured';

type BackfillChange = {
  id: string;
  before: InstallColumns;
  after: RegistryInstall;
  kind: ChangeKind;
  /** What gets run changed (not just the confidence): the sandbox verdict is stale. */
  commandChanged: boolean;
  /** Write the registry's setup step (local HTTP package, listing has no steps yet). */
  writeSetup: boolean;
  localHttp: boolean;
  needsInput: boolean;
};

export type BackfillPlan = {
  scanned: number;
  matched: number;
  /** Owner or admin wrote the install or the setup steps. */
  skippedPerson: number;
  /** The sandbox started our command and listed tools; the registry's differs. */
  skippedVerified: BackfillChange[];
  /** Already the registry's install: only install_source is stamped. */
  agree: string[];
  changes: BackfillChange[];
};

/** Which active stdio listings get the registry's install, and which already have it. */
export function planRegistryBackfill(
  index: RegistryIndex,
  listings: BackfillListing[],
  /** Also replace commands the sandbox proved start (off by default). */
  opts: { includeVerified?: boolean } = {},
): BackfillPlan {
  const plan: BackfillPlan = {
    scanned: 0,
    matched: 0,
    skippedPerson: 0,
    skippedVerified: [],
    agree: [],
    changes: [],
  };
  for (const row of listings) {
    if (row.install_kind !== 'stdio') continue;
    plan.scanned++;
    const key = packageKey(row.install_command, row.install_package);
    const target = key ? index.byKey.get(key) : undefined;
    if (!target) continue;
    plan.matched++;
    if (
      !mayReplaceInstall(
        { installSource: row.install_source, setupSource: row.setup_source },
        'registry',
      )
    ) {
      plan.skippedPerson++;
      continue;
    }
    const before = currentColumns(row);
    const writeSetup = 'setupSteps' in target.install && !row.has_setup_steps;
    if (sameInstall(before, target.install) && !writeSetup) {
      if (row.install_source !== 'registry') plan.agree.push(row.id);
      continue;
    }
    const kind = changeKind(before, target.install);
    const change: BackfillChange = {
      id: row.id,
      before,
      after: target.install,
      kind,
      commandChanged: kind !== 'confidence',
      writeSetup,
      localHttp: Boolean(target.candidate.localHttp),
      needsInput: Boolean(target.candidate.installNeedsInput),
    };
    // A command the sandbox installed, started and listed tools from is
    // proven; a registry declaration is only stated, and some are wrong
    // (an executable that is not there, the package named twice).
    if (
      change.commandChanged &&
      verifiedWorking(row) &&
      !opts.includeVerified
    ) {
      plan.skippedVerified.push(change);
      continue;
    }
    plan.changes.push(change);
  }
  return plan;
}

function verifiedWorking(row: BackfillListing): boolean {
  return (
    row.verify_status === 'ok' &&
    (row.verify_tool_count ?? 0) > 0 &&
    (row.verify_package == null || row.verify_package === row.install_package)
  );
}

const AUTO_YES = new Set(['-y', '--yes']);

function changeKind(before: InstallColumns, after: InstallColumns): ChangeKind {
  if (
    (['installCommand', 'installArgs', 'installPackage'] as const).every(
      (k) => (before[k] ?? null) === (after[k] ?? null),
    )
  ) {
    return 'confidence';
  }
  const strip = (raw: string | null) =>
    (parseArgsJson(raw) ?? []).filter((a) => !AUTO_YES.has(a));
  const was = strip(before.installArgs);
  const now = strip(after.installArgs);
  const sameStart =
    before.installCommand === after.installCommand &&
    before.installPackage === after.installPackage &&
    was.length <= now.length &&
    was.every((a, i) => now[i] === a);
  return sameStart ? 'adds-args' : 'restructured';
}

function sqlStr(v: string | null | undefined): string {
  return v == null ? 'NULL' : `'${v.replace(/'/g, "''")}'`;
}

/**
 * Owner and admin installs stay theirs even if one was written after the
 * export. install_source lives in listing_signals (servers is at D1's column
 * cap); setup_source is on servers.
 */
const NOT_A_PERSON =
  `coalesce(servers.setup_source, '') NOT IN ('owner', 'admin') AND NOT EXISTS ` +
  `(SELECT 1 FROM listing_signals AS ls_src WHERE ls_src.server_id = servers.id AND ls_src.install_source IN ('owner', 'admin'))`;

/** install_source = 'registry' for the guarded servers rows `where` selects (listing_signals rows may not exist yet). */
function stampRegistry(where: string): string {
  return (
    `INSERT INTO listing_signals (server_id, install_source) ` +
    `SELECT servers.id, 'registry' FROM servers WHERE ${where} AND ${NOT_A_PERSON} ` +
    `ON CONFLICT(server_id) DO UPDATE SET install_source = excluded.install_source;`
  );
}

/** The listing now carries the registry install (its stamp landed). */
const isRegistry = (id: string) =>
  `EXISTS (SELECT 1 FROM listing_signals WHERE server_id = ${sqlStr(id)} AND install_source = 'registry')`;

const STAMP_CHUNK = 200;

/** The plan as SQL statements for `wrangler d1 execute --file`. */
export function backfillStatements(plan: BackfillPlan): string[] {
  const out: string[] = [];
  for (const c of plan.changes) {
    const a = c.after;
    out.push(
      `UPDATE servers SET install_kind = ${sqlStr(a.installKind)}, ` +
        `install_command = ${sqlStr(a.installCommand)}, ` +
        `install_args = ${sqlStr(a.installArgs)}, ` +
        `install_package = ${sqlStr(a.installPackage)}, ` +
        `install_confidence = ${sqlStr(a.installConfidence)}` +
        // The sandbox's "installed but never finished the handshake" was
        // about the old command, often the very argument now added.
        (c.commandChanged ? ', install_needs_config = NULL' : '') +
        ` WHERE id = ${sqlStr(c.id)} AND ${NOT_A_PERSON};`,
      stampRegistry(`servers.id = ${sqlStr(c.id)}`),
    );
    if (c.writeSetup && 'setupSteps' in a) {
      const extractedAt = Math.floor(a.setupExtractedAt.getTime() / 1000);
      out.push(
        `UPDATE servers SET setup_steps = ${sqlStr(a.setupSteps)}, ` +
          `setup_note = ${sqlStr(a.setupNote)}, ` +
          `setup_source_url = ${sqlStr(a.setupSourceUrl)}, ` +
          `setup_source = 'extracted', setup_extracted_at = ${extractedAt} ` +
          `WHERE id = ${sqlStr(c.id)} AND setup_steps IS NULL AND ${isRegistry(c.id)};`,
      );
    }
    // The sandbox only retests on its 7/30-day windows; no row reads as
    // never tested, which the batch picks up first (as approve_edit does).
    if (c.commandChanged) {
      out.push(
        `DELETE FROM stdio_verifications WHERE server_id = ${sqlStr(c.id)} AND ${isRegistry(c.id)};`,
      );
    }
  }
  for (let i = 0; i < plan.agree.length; i += STAMP_CHUNK) {
    const ids = plan.agree
      .slice(i, i + STAMP_CHUNK)
      .map(sqlStr)
      .join(', ');
    out.push(stampRegistry(`servers.id IN (${ids})`));
  }
  return out;
}

/** `npx -y rea` style one-liner for the dry-run diff. */
export function describeInstall(cols: InstallColumns): string {
  const args = parseArgsJson(cols.installArgs) ?? [];
  return `${[cols.installCommand, ...args].filter(Boolean).join(' ')} [${cols.installConfidence ?? '-'}]`;
}
