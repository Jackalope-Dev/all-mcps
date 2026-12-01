import { eq, type SQL, sql } from 'drizzle-orm';
import type { DrizzleD1Database } from 'drizzle-orm/d1';
import { listingSignals, servers } from '../db/schema';
import { upsertSignals } from './signalStore';

/**
 * listing_signals.install_source for the servers row in scope, as a select
 * field (servers is at D1's column cap, so it lives on the side table; no row
 * reads as null).
 */
export const installSourceColumn = sql<
  string | null
>`(SELECT ls_src.install_source FROM listing_signals AS ls_src WHERE ls_src.server_id = ${servers.id})`;

/**
 * SQL twin of `!mayReplaceInstall(row, 'readme' | 'llm' | 'heuristic')`
 * (lib/installSource.ts, kept free of the schema for client bundles): the
 * row's install belongs to the registry, its owner or an admin, so no
 * automated pass may claim, replace or clear it.
 */
export const installProtectedSql: SQL = sql`(EXISTS (SELECT 1 FROM listing_signals AS ls_src WHERE ls_src.server_id = ${servers.id} AND ls_src.install_source IN ('registry', 'owner', 'admin')) OR coalesce(${servers.setupSource}, '') IN ('owner', 'admin'))`;

type Db = DrizzleD1Database<any>;

/** A listing's install_source (null when it has no listing_signals row). */
export async function readInstallSource(
  db: Db,
  id: string,
): Promise<string | null> {
  const [row] = await db
    .select({ installSource: listingSignals.installSource })
    .from(listingSignals)
    .where(eq(listingSignals.serverId, id))
    .limit(1);
  return row?.installSource ?? null;
}

/**
 * A servers UPDATE whose `installSource` key (when present) goes to
 * listing_signals in the same batch: the install columns and who wrote them
 * land together or not at all.
 */
export function updateServerAndInstallSource(
  db: Db,
  id: string,
  updates: Record<string, unknown>,
) {
  const { installSource, ...columns } = updates;
  const writes = [
    ...(Object.keys(columns).length > 0
      ? [db.update(servers).set(columns).where(eq(servers.id, id))]
      : []),
    ...(installSource === undefined
      ? []
      : [
          upsertSignals(db, id, {
            installSource: (installSource as string | null) ?? null,
          }),
        ]),
  ];
  if (writes.length === 0) return Promise.resolve([]);
  return db.batch(writes as [(typeof writes)[number]]);
}
