/**
 * Registry ingest's refresh of listings it already has: when a publisher
 * changes the install their MCP Registry entry declares, the listing follows.
 *
 * Ingest reads only entries updated since its last run (`updated_since`) and
 * used to drop every one whose package was already listed. Now those entries
 * go through the same planning as scripts/backfill-registry-installs.ts
 * (planRegistryBackfill) with the same guards:
 *   - owner and admin installs are never touched (mayReplaceInstall)
 *   - a command the sandbox proved starts (ok, tools listed) is kept
 *   - a restructured command (different command, package or argument order)
 *     is written only where ours never passed the sandbox
 *   - a changed command clears the sandbox result so the new one is tested
 *   - install_source = 'registry' lands in listing_signals in the same batch
 */

import { type SQL, sql } from 'drizzle-orm';
import type { drizzle } from 'drizzle-orm/d1';
import { SQLiteSyncDialect } from 'drizzle-orm/sqlite-core';
import {
  BACKFILL_LISTING_SELECT,
  type BackfillListing,
  type BackfillOptions,
  type BackfillPlan,
  changeStatements,
  indexCandidateInstalls,
  planRegistryBackfill,
  stampStatements,
} from './registryBackfill';
import type { IngestCandidate } from './sources';

type Db = ReturnType<typeof drizzle>;

/** The backfill's default, plus restructured rows whose command never passed the sandbox. */
const REFRESH_OPTIONS: BackfillOptions = { restructured: 'unverified' };

/** What a registry run should do to the listings its entries match. Pure. */
export function planRegistryRefresh(
  candidates: IngestCandidate[],
  listings: BackfillListing[],
  now: Date,
): BackfillPlan {
  return planRegistryBackfill(
    indexCandidateInstalls(candidates, now),
    listings,
    REFRESH_OPTIONS,
  );
}

export type RegistryRefreshResult = {
  /** Active stdio listings whose package an updated registry entry declares. */
  matched: number;
  /** Installs rewritten to the registry's. */
  replaced: number;
  restructured: number;
  /** Already the registry's install: install_source stamped. */
  stamped: number;
  skippedPerson: number;
  skippedVerified: number;
  skippedRestructured: number;
  /** Changes left for the next run (cap or deadline). */
  deferred: number;
};

/** D1 binds at most 100 parameters per statement. */
const ID_CHUNK = 90;
/** Changes per D1 batch (up to 4 statements each). */
const CHANGES_PER_BATCH = 10;

async function readListings(db: Db, ids: string[]) {
  const out: BackfillListing[] = [];
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    const chunk = ids.slice(i, i + ID_CHUNK).map((id) => sql`${id}`);
    out.push(
      ...(await db.all<BackfillListing>(
        sql`${sql.raw(BACKFILL_LISTING_SELECT)} AND s.id IN (${sql.join(chunk, sql`, `)})`,
      )),
    );
  }
  return out;
}

const dialect = new SQLiteSyncDialect();

/**
 * Raw statements as one D1 batch (one transaction). Straight to the D1
 * binding: drizzle's d1 batch() reads `.stmt` off each query, which a
 * `db.run(sql)` raw query doesn't have, so every refresh batch with
 * parameters threw "Cannot read properties of undefined (reading 'bind')"
 * and no install was ever refreshed (Dec 2026).
 */
function runBatch(db: Db, statements: SQL[]) {
  const d1 = db.$client;
  return d1.batch(
    statements.map((s) => {
      const { sql: text, params } = dialect.sqlToQuery(s);
      return d1.prepare(text).bind(...params);
    }),
  );
}

/**
 * Bring matched listings in line with their updated registry entries. At most
 * `maxChanges` installs per run, and none started after `deadline`; the rest
 * are reported as deferred so the caller keeps its cursor.
 */
export async function refreshRegistryInstalls(
  db: Db,
  candidates: IngestCandidate[],
  /** Listing ids by registryPackageKey, from ingest's read of what is on file. */
  idsByPackageKey: Map<string, string[]>,
  opts: { now: Date; maxChanges: number; deadline: number },
): Promise<RegistryRefreshResult> {
  const index = indexCandidateInstalls(candidates, opts.now);
  const ids = [
    ...new Set(
      [...index.byKey.keys()].flatMap((k) => idsByPackageKey.get(k) ?? []),
    ),
  ];
  const plan = planRegistryBackfill(
    index,
    ids.length ? await readListings(db, ids) : [],
    REFRESH_OPTIONS,
  );
  const result: RegistryRefreshResult = {
    matched: plan.matched,
    replaced: 0,
    restructured: 0,
    stamped: 0,
    skippedPerson: plan.skippedPerson,
    skippedVerified: plan.skippedVerified.length,
    skippedRestructured: plan.skippedRestructured.length,
    deferred: 0,
  };

  const todo = plan.changes.slice(0, opts.maxChanges);
  result.deferred = plan.changes.length - todo.length;
  for (let i = 0; i < todo.length; i += CHANGES_PER_BATCH) {
    if (Date.now() > opts.deadline) {
      result.deferred += todo.length - i;
      break;
    }
    const group = todo.slice(i, i + CHANGES_PER_BATCH);
    // One batch per group: each change's install, stamp and sandbox reset
    // land together (D1 runs a batch as one transaction).
    await runBatch(db, group.flatMap(changeStatements));
    result.replaced += group.length;
    result.restructured += group.filter(
      (c) => c.kind === 'restructured',
    ).length;
  }
  const stamps = stampStatements(plan.agree);
  if (stamps.length > 0) {
    await runBatch(db, stamps);
    result.stamped = plan.agree.length;
  }
  return result;
}
