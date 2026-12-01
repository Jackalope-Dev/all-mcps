import { eq } from 'drizzle-orm';
import type { DrizzleD1Database } from 'drizzle-orm/d1';
import { listingSignals } from '../db/schema';
import {
  buildSecurityProfile,
  type PartialToolScan,
  parseSecurityProfile,
  type SandboxObservations,
  scanWindowChanged,
  type ToolDefinition,
  toolsChanged,
} from './securityProfile';
import { upsertSignals } from './signalStore';

/**
 * Rebuild and store a listing's security profile from freshly observed tools.
 * Shared by the E2B result route and the health cron's live remote handshake,
 * so both transports feed the same profile and the same change detection.
 *
 * Sandbox observations from a previous run are kept when this run has none
 * (a remote handshake never has any), so a health-cron pass does not erase
 * what the sandbox saw.
 *
 * `partialScan` is this run's paging outcome, never carried over: a run that
 * read the whole list (or did not page) stores none, which clears the
 * "partial scan" note a previous run left.
 */
export async function storeSecurityProfile(
  db: DrizzleD1Database<any>,
  serverId: string,
  tools: ToolDefinition[],
  sandbox: SandboxObservations | undefined,
  now: Date,
  opts: {
    /** Set when tools/list paging stopped early; see PartialToolScan. */
    partialScan?: PartialToolScan;
    /** The stored profile JSON when the caller already loaded it; skips the read. */
    previousRaw?: string | null;
  } = {},
): Promise<{ changed: boolean }> {
  let raw = opts.previousRaw;
  if (raw === undefined) {
    const [row] = await db
      .select({ securityProfile: listingSignals.securityProfile })
      .from(listingSignals)
      .where(eq(listingSignals.serverId, serverId))
      .limit(1);
    raw = row?.securityProfile ?? null;
  }
  const previous = parseSecurityProfile(raw);
  const next = buildSecurityProfile(
    tools,
    sandbox ?? previous?.sandbox,
    now,
    opts.partialScan,
  );
  const changed = toolsChanged(previous, next);
  // Same tools, but the classifier now reads them differently: rewrite so a
  // rule fix reaches stored profiles without waiting for the tools to change.
  const reclassified =
    previous != null &&
    JSON.stringify(previous.toolsByCapability) !==
      JSON.stringify(next.toolsByCapability);
  // The scan read a different part of the list than last time (the whole
  // list after a partial one, or the reverse, or stopped at another page):
  // not reported as a change (see toolsChanged), but rewritten so the stored
  // tools and the partial-scan note match what was just read.
  const rescanned = previous != null && scanWindowChanged(previous, next);
  // An unchanged tool surface with no new sandbox data needs no write — the
  // health cron revisits remote listings every 15 minutes.
  if (previous && !changed && !reclassified && !rescanned && !sandbox) {
    return { changed: false };
  }
  await upsertSignals(db, serverId, {
    securityProfile: JSON.stringify(next),
    ...(changed ? { toolsChangedAt: now } : {}),
  });
  return { changed };
}
