import { parseSecurityProfile } from './securityProfile';
import type { Server } from './servers';

/** The stored tool list came from a tools/list scan that stopped with tools unread. */
export type PartialToolList = { toolCount: number; pagesRead: number };

/**
 * Whether the listing's stored tools are only part of the server's list, read
 * from the partial-scan note on its security profile (listing_signals).
 *
 * The note describes the tools the profile was built from, so it is used only
 * while servers.tools is still that live list (same count, introspected). A
 * README-parsed or sandbox list written since gets no note. Null for complete
 * scans: nothing is shown for them.
 */
export function partialToolList(
  server: Pick<Server, 'tools' | 'toolsSource' | 'securityProfile'>,
): PartialToolList | null {
  const profile = parseSecurityProfile(server.securityProfile);
  const scan = profile?.partialScan;
  const toolCount = server.tools?.length ?? 0;
  if (
    !scan ||
    toolCount === 0 ||
    server.toolsSource !== 'introspected' ||
    profile.toolCount !== toolCount
  ) {
    return null;
  }
  return { toolCount, pagesRead: scan.pagesRead };
}

/** "800+" for a partial list, else the plain count. For count badges. */
export function toolCountLabel(
  count: number,
  partial: PartialToolList | null,
): string {
  return partial ? `${count}+` : String(count);
}

/** "800 tools indexed across 20 pages (partial scan: the server lists more than we read)" */
export function partialToolListNote(partial: PartialToolList): string {
  const tools = `${partial.toolCount} tool${partial.toolCount === 1 ? '' : 's'}`;
  const pages = `${partial.pagesRead} page${partial.pagesRead === 1 ? '' : 's'}`;
  return `${tools} indexed across ${pages} (partial scan: the server lists more than we read)`;
}
