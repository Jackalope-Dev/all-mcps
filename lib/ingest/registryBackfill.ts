/**
 * Pure planning for scripts/backfill-registry-installs.ts and registry
 * ingest's refresh (./registryRefresh.ts): which existing listings should
 * carry the install their publisher declared in the official MCP Registry,
 * and the SQL that writes it.
 *
 * The install comes from the same code new listings get it from
 * (registryEntryToCandidate + newListingInstallColumns), so a backfilled row
 * reads exactly as if ingest had just created it. Listings match a registry
 * package the way ingest dedupe does (normalizePackageKey on the runner's
 * ecosystem), with a pinned version (`pkg@1.2.3`, `pkg==1.2.3`) ignored.
 */

import { type SQL, sql } from 'drizzle-orm';
import { SQLiteSyncDialect } from 'drizzle-orm/sqlite-core';
import { parseArgsJson } from '../installConfig';
import { mayReplaceInstall } from '../installSource';
import { bareName, registryFor } from '../packageRegistry';
import type { VerificationStatus } from '../stdioVerification';
import { normalizePackageKey } from '../urlDedup';
import { newListingInstallColumns } from './installColumns';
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

/**
 * The listings the backfill plans over, in BackfillListing's shape: active
 * stdio listings with who wrote their install and the sandbox's verdict.
 * Ingest's refresh narrows it with `AND s.id IN (...)`.
 */
export const BACKFILL_LISTING_SELECT =
  'SELECT s.id, s.install_kind, s.install_command, s.install_args, s.install_package, s.install_confidence, ' +
  'ls.install_source, s.setup_source, s.setup_steps IS NOT NULL AS has_setup_steps, ' +
  'v.status AS verify_status, v.tool_count AS verify_tool_count, v.tested_package AS verify_package ' +
  'FROM servers s LEFT JOIN stdio_verifications v ON v.server_id = s.id ' +
  'LEFT JOIN listing_signals ls ON ls.server_id = s.id ' +
  "WHERE s.status = 'active' AND s.install_kind = 'stdio'";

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

/** The match key for a listing's or registry entry's package (ingest dedupe's key, version pins ignored). */
export function registryPackageKey(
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
  return indexCandidateInstalls(
    entries.map(registryEntryToCandidate).filter((c) => c != null),
    now,
  );
}

/**
 * Registry candidates (already built from entries, as ingest's fetch returns
 * them) → the install each declared package gets. Candidates from other
 * sources are ignored: only the registry is a publisher's declaration.
 */
export function indexCandidateInstalls(
  candidates: IngestCandidate[],
  now: Date,
): RegistryIndex {
  const byKey = new Map<string, RegistryTarget>();
  const ambiguous = new Set<string>();
  let withInstall = 0;
  for (const candidate of candidates) {
    if (candidate.source !== 'official-registry') continue;
    if (!candidate.installCommand || !candidate.installPackage) continue;
    const install = newListingInstallColumns(candidate, now);
    const key = registryPackageKey(
      candidate.installCommand,
      candidate.installPackage,
    );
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

/**
 * What the stdio sandbox said about the command we have now:
 *   never         no stdio_verifications row
 *   failed        a result that says the command does not work
 *   inconclusive  a result that does not: needs_credentials (it started and
 *                 asked for a key), pending (a test in progress), error (the
 *                 sandbox itself failed), or a status this code does not know
 *   ok            started; proven only with tools listed, on the package the
 *                 listing still claims (`verifiedWorking`)
 */
type SandboxState = 'never' | 'failed' | 'inconclusive' | 'ok';

/** Sandbox statuses (lib/stdioVerification.ts) that say the command itself does not work. */
const COMMAND_FAILED: ReadonlySet<string> = new Set([
  'timeout',
  'handshake_failed',
  'install_failed',
] satisfies VerificationStatus[]);

function sandboxState(status: string | null | undefined): SandboxState {
  if (status == null) return 'never';
  if (status === 'ok') return 'ok';
  return COMMAND_FAILED.has(status) ? 'failed' : 'inconclusive';
}

export type BackfillChange = {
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
  sandbox: SandboxState;
  /** stdio_verifications.status for the current command, if tested. */
  verifyStatus: string | null;
};

/**
 * Which restructured changes (different command, package or argument order)
 * to write. Some registry declarations are wrong (an executable the package
 * does not ship), so a command that differs from ours is a bigger bet than
 * one that only adds arguments:
 *   skip        none (the default)
 *   unverified  only where our command was never tested or the sandbox says
 *               it does not work (timeout, handshake_failed, install_failed)
 *   all         every one
 */
export type RestructuredMode = 'skip' | 'unverified' | 'all';

export type BackfillOptions = {
  /** Also replace commands the sandbox proved start (off by default). */
  includeVerified?: boolean;
  restructured?: RestructuredMode;
};

export type BackfillPlan = {
  scanned: number;
  matched: number;
  /** Owner or admin wrote the install or the setup steps. */
  skippedPerson: number;
  /** The sandbox started our command and listed tools; the registry's differs. */
  skippedVerified: BackfillChange[];
  /** Restructured changes the mode left out. */
  skippedRestructured: BackfillChange[];
  /** Already the registry's install: only install_source is stamped. */
  agree: string[];
  changes: BackfillChange[];
};

/**
 * Which active stdio listings get the registry's install, and which already
 * have it. The one rule for the hand-run backfill and ingest's refresh of
 * listings whose registry entry changed.
 */
export function planRegistryBackfill(
  index: RegistryIndex,
  listings: BackfillListing[],
  opts: BackfillOptions = {},
): BackfillPlan {
  const restructured = opts.restructured ?? 'skip';
  const plan: BackfillPlan = {
    scanned: 0,
    matched: 0,
    skippedPerson: 0,
    skippedVerified: [],
    skippedRestructured: [],
    agree: [],
    changes: [],
  };
  for (const row of listings) {
    if (row.install_kind !== 'stdio') continue;
    plan.scanned++;
    const key = registryPackageKey(row.install_command, row.install_package);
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
      sandbox: sandboxState(row.verify_status),
      verifyStatus: row.verify_status ?? null,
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
    if (
      kind === 'restructured' &&
      (restructured === 'skip' ||
        (restructured === 'unverified' &&
          change.sandbox !== 'never' &&
          change.sandbox !== 'failed'))
    ) {
      plan.skippedRestructured.push(change);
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

/**
 * Owner and admin installs stay theirs even if one was written after the
 * listings were read. install_source lives in listing_signals (servers is at
 * D1's column cap); setup_source is on servers.
 */
const NOT_A_PERSON = sql.raw(
  `coalesce(servers.setup_source, '') NOT IN ('owner', 'admin') AND NOT EXISTS ` +
    `(SELECT 1 FROM listing_signals AS ls_src WHERE ls_src.server_id = servers.id AND ls_src.install_source IN ('owner', 'admin'))`,
);

/** install_source = 'registry' for the guarded servers rows `where` selects (listing_signals rows may not exist yet). */
function stampRegistry(where: SQL): SQL {
  return sql`INSERT INTO listing_signals (server_id, install_source) SELECT servers.id, 'registry' FROM servers WHERE ${where} AND ${NOT_A_PERSON} ON CONFLICT(server_id) DO UPDATE SET install_source = excluded.install_source;`;
}

/** The listing now carries the registry install (its stamp landed). */
const isRegistry = (id: string) =>
  sql`EXISTS (SELECT 1 FROM listing_signals WHERE server_id = ${id} AND install_source = 'registry')`;

/**
 * Statements that write one change. Run them in one D1 batch: the stamp, the
 * setup step and the sandbox reset key off the guarded UPDATE having landed.
 */
export function changeStatements(c: BackfillChange): SQL[] {
  const a = c.after;
  const out = [
    sql`UPDATE servers SET install_kind = ${a.installKind}, install_command = ${a.installCommand}, install_args = ${a.installArgs}, install_package = ${a.installPackage}, install_confidence = ${a.installConfidence}${
      // The sandbox's "installed but never finished the handshake" was
      // about the old command, often the very argument now added.
      c.commandChanged ? sql.raw(', install_needs_config = NULL') : sql.raw('')
    } WHERE id = ${c.id} AND ${NOT_A_PERSON};`,
    stampRegistry(sql`servers.id = ${c.id}`),
  ];
  if (c.writeSetup && 'setupSteps' in a) {
    const extractedAt = Math.floor(a.setupExtractedAt.getTime() / 1000);
    out.push(
      sql`UPDATE servers SET setup_steps = ${a.setupSteps}, setup_note = ${a.setupNote}, setup_source_url = ${a.setupSourceUrl}, setup_source = 'extracted', setup_extracted_at = ${extractedAt} WHERE id = ${c.id} AND setup_steps IS NULL AND ${isRegistry(c.id)};`,
    );
  }
  // The sandbox only retests on its 7/30-day windows; no row reads as
  // never tested, which the batch picks up first (as approve_edit does).
  if (c.commandChanged) {
    out.push(
      sql`DELETE FROM stdio_verifications WHERE server_id = ${c.id} AND ${isRegistry(c.id)};`,
    );
  }
  return out;
}

/** D1 binds at most 100 parameters per statement. */
const STAMP_CHUNK = 90;

/** install_source = 'registry' for listings that already carry the registry install. */
export function stampStatements(ids: string[]): SQL[] {
  const out: SQL[] = [];
  for (let i = 0; i < ids.length; i += STAMP_CHUNK) {
    const chunk = ids.slice(i, i + STAMP_CHUNK).map((id) => sql`${id}`);
    out.push(stampRegistry(sql`servers.id IN (${sql.join(chunk, sql`, `)})`));
  }
  return out;
}

/** The plan as SQL statements (parameterized; `renderStatement` for a file). */
export function backfillStatements(plan: BackfillPlan): SQL[] {
  return [
    ...plan.changes.flatMap(changeStatements),
    ...stampStatements(plan.agree),
  ];
}

function sqlLiteral(v: unknown): string {
  if (v == null) return 'NULL';
  if (typeof v === 'number') return String(v);
  return `'${String(v).replace(/'/g, "''")}'`;
}

const dialect = new SQLiteSyncDialect();

/** A statement with its values inlined, for a reviewable `wrangler d1 execute --file`. */
export function renderStatement(stmt: SQL): string {
  const { sql: text, params } = dialect.sqlToQuery(stmt);
  const parts = text.split('?');
  if (parts.length !== params.length + 1) {
    throw new Error(`cannot inline ${params.length} params into: ${text}`);
  }
  return parts.reduce((acc, part, i) => acc + sqlLiteral(params[i - 1]) + part);
}

/** `npx -y rea` style one-liner for the dry-run diff. */
export function describeInstall(cols: InstallColumns): string {
  const args = parseArgsJson(cols.installArgs) ?? [];
  return `${[cols.installCommand, ...args].filter(Boolean).join(' ')} [${cols.installConfidence ?? '-'}]`;
}
