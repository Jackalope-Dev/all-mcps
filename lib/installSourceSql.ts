import { type SQL, sql } from 'drizzle-orm';
import { servers } from '../db/schema';

/**
 * SQL twin of `!mayReplaceInstall(row, 'readme' | 'llm' | 'heuristic')`
 * (lib/installSource.ts, kept free of the schema for client bundles): the
 * row's install belongs to the registry, its owner or an admin, so no
 * automated pass may claim, replace or clear it.
 */
export const installProtectedSql: SQL = sql`(coalesce(${servers.installSource}, '') IN ('registry', 'owner', 'admin') OR coalesce(${servers.setupSource}, '') IN ('owner', 'admin'))`;
