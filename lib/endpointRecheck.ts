import { eq } from 'drizzle-orm';
import type { DrizzleD1Database } from 'drizzle-orm/d1';
import { servers } from '../db/schema';
import {
  backoffSummary,
  CLEARED_BACKOFF,
  type EndpointProbeOutcome,
  nextBackoffState,
} from './endpointBackoff';
import {
  callMcpEndpoint,
  type McpResult,
  type McpTool,
  partialScanOf,
  toToolDefinitions,
} from './mcpIntrospect';
import { storeSecurityProfile } from './securityProfileStore';
import { upsertSignals } from './signalStore';
import { isSafeSubmissionUrl } from './urlSafety';

type EndpointRow = {
  id: string;
  url: string;
  remoteEndpointUrl: string | null;
  installKind: string | null;
  installPackage: string | null;
  /** The stored tools JSON, to tell whether the handshake changed it. */
  tools?: string | null;
};

/** servers.tools JSON for a handshake that listed tools, else null. */
export function liveToolsJson(outcome: {
  ok: boolean;
  tools?: McpTool[];
}): string | null {
  if (!outcome.ok || !outcome.tools?.length) return null;
  return JSON.stringify(toToolDefinitions(outcome.tools));
}

/** This handshake's paging outcome, as the health cron stores it. */
export function manualPartialScan(
  outcome: Pick<McpResult, 'ok' | 'toolPagesRead' | 'toolsPartial'>,
) {
  return partialScanOf(outcome);
}

/** The hosted endpoint the health cron handshakes for this listing, if any. */
function listingEndpoint(row: EndpointRow): string | null {
  if (row.remoteEndpointUrl) return row.remoteEndpointUrl;
  if (
    row.installKind === 'remote' &&
    row.installPackage &&
    row.installPackage !== row.url
  ) {
    return row.installPackage;
  }
  return null;
}

/**
 * Admin "Check health" and an approved endpoint edit: drop any backoff and
 * handshake the endpoint now, so a fixed endpoint (or one that has unblocked
 * us) doesn't wait out a 30-day pause. Records the answer the way the health
 * cron would, starting a fresh backoff if it still fails. Never throws.
 */
export async function recheckEndpointNow(
  db: DrizzleD1Database<any>,
  row: EndpointRow,
  now: Date = new Date(),
): Promise<{ endpoint: string | null; healthy: boolean | null; note: string }> {
  const endpoint = listingEndpoint(row);
  try {
    if (!endpoint || !isSafeSubmissionUrl(endpoint)) {
      await upsertSignals(db, row.id, CLEARED_BACKOFF);
      return { endpoint: null, healthy: null, note: 'No hosted endpoint.' };
    }
    const outcome: EndpointProbeOutcome &
      Pick<McpResult, 'tools' | 'toolPagesRead' | 'toolsPartial'> =
      await callMcpEndpoint(endpoint, {
        method: 'tools/list',
      }).catch(() => ({ ok: false, error: 'Connection failed.' }));
    const state = nextBackoffState(null, endpoint, outcome, now);
    const toolsJson = liveToolsJson(outcome);
    await db
      .update(servers)
      .set({
        remoteEndpointHealthy: outcome.ok,
        remoteEndpointCheckedAt: now,
        ...(outcome.ok ? { remoteEndpointHealthyAt: now } : {}),
        // The tools the endpoint lists now, as the health cron would store
        // them, so an owner's "my tools changed" is fixed by one click.
        ...(toolsJson
          ? {
              tools: toolsJson,
              toolsSource: 'introspected',
              toolsCheckedAt: now,
              toolsError: null,
            }
          : {}),
      })
      .where(eq(servers.id, row.id));
    // The profile beside the tools carries the "partial scan" note the page
    // shows. Without this a manual check replaced the tools with the 20 pages
    // read and left no note, so 800 of Bitpont's 1,253 tools read as the
    // whole list until the health cron came round (Dec 2026).
    if (toolsJson && outcome.tools) {
      await storeSecurityProfile(
        db,
        row.id,
        toToolDefinitions(outcome.tools),
        undefined,
        now,
        { partialScan: manualPartialScan(outcome) },
      );
    }
    await upsertSignals(db, row.id, {
      ...state,
      // New tool text is new source material for the writeup (the ai-content
      // cron refreshes rows changed since their enrichment).
      ...(toolsJson && toolsJson !== row.tools
        ? { contentChangedAt: now }
        : {}),
    });
    return {
      endpoint,
      healthy: outcome.ok,
      note: outcome.ok
        ? 'Endpoint answered.'
        : (backoffSummary(state, now) ?? 'Endpoint failed.'),
    };
  } catch (error) {
    console.error(`[endpoint-recheck] ${row.id} failed`, error);
    return { endpoint, healthy: null, note: 'Recheck failed.' };
  }
}
