/**
 * Who wrote a listing's install_* columns, and which writer may replace them.
 *
 * Several passes write the same five columns: registry ingest, the health
 * cron's README parse, the enrich cron, the ai-content install and writeup
 * passes, the sandbox's guess retirement, admin edits and owner revisions.
 * Before listing_signals.install_source existed the last writer won, so the
 * publisher's own MCP Registry declaration (`npx -y rea mcp`) was replaced by a
 * README or LLM guess that dropped the arguments it needs to start.
 *
 * One rule, used by every writer: a stronger source is never replaced by a
 * weaker one. admin > owner > registry > everything automated (readme, llm,
 * heuristic) and legacy rows (null). Equal rank may replace: a registry
 * refresh replaces a registry install, and the automated passes keep their
 * existing rules between themselves (installExtractedAt etc.).
 *
 * The source is stored in listing_signals, not on servers (D1's 100-column
 * cap): reads go through lib/installSourceSql.ts, writes through
 * updateServerAndInstallSource or upsertSignals in the same batch.
 */

import { installCacheFromSubmission } from './installConfig';

const INSTALL_SOURCES = [
  'registry',
  'owner',
  'admin',
  'readme',
  'llm',
  'heuristic',
] as const;

export type InstallSource = (typeof INSTALL_SOURCES)[number];

const RANK: Record<InstallSource, number> = {
  admin: 3,
  owner: 2,
  registry: 1,
  readme: 0,
  llm: 0,
  heuristic: 0,
};

function isInstallSource(v: unknown): v is InstallSource {
  return (
    typeof v === 'string' && (INSTALL_SOURCES as readonly string[]).includes(v)
  );
}

function rankOf(source: InstallSource | null): number {
  return source ? RANK[source] : 0;
}

export type InstallOwnership = {
  installSource?: string | null;
  /** servers.setup_source: owner or admin setup steps carry the install they were written with. */
  setupSource?: string | null;
};

/**
 * The effective source of a row's install: install_source, or the person who
 * wrote its setup steps when that ranks higher. An owner's or admin's steps
 * (a local HTTP server kept at low confidence so the steps show) were the
 * first install this rule protected, before install_source existed.
 */
export function currentInstallSource(
  row: InstallOwnership,
): InstallSource | null {
  const own = isInstallSource(row.installSource) ? row.installSource : null;
  const setup =
    row.setupSource === 'owner' || row.setupSource === 'admin'
      ? row.setupSource
      : null;
  return rankOf(setup) > rankOf(own) ? setup : own;
}

/** Whether `writer` may replace (or clear) the row's install columns. */
export function mayReplaceInstall(
  row: InstallOwnership,
  writer: InstallSource,
): boolean {
  return rankOf(writer) >= rankOf(currentInstallSource(row));
}

/**
 * install_source for an install resolved from listing text
 * (lib/installConfig.ts ResolvedInstall.source): parsed from a README or
 * description is 'readme'; an endpoint-shaped URL or a name-based guess is
 * 'heuristic'.
 */
export function installSourceOfResolved(
  source: 'description' | 'heuristic' | 'cached' | 'submitted' | 'endpoint',
): InstallSource {
  return source === 'description' ? 'readme' : 'heuristic';
}

/**
 * Install columns for a person's own command: an owner's approved revision or
 * an admin's edit. Null when the command names no package. Stated as fact
 * (high), since a person who runs the server wrote it.
 */
export function personInstallColumns(
  command: string | null | undefined,
  args: string | string[] | null | undefined,
  who: 'owner' | 'admin',
) {
  const cache = installCacheFromSubmission(command, args);
  return cache
    ? {
        ...cache,
        installConfidence: 'high' as const,
        installSource: who satisfies InstallSource,
      }
    : null;
}
