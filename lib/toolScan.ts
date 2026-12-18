import { parseSecurityProfile } from './securityProfile';
import type { Server, ServerTool } from './servers';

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

/**
 * Most tools /mcp/[id] sends to the browser, and how much parameter-schema
 * JSON (characters) they may carry between them. The tool list goes to a
 * client component, so every byte is serialized into the RSC payload, inlined
 * again into the HTML, and both copies land in the ISR cache. A handful of
 * listings store megabytes of tools (pipeworx 8,270 tools / 7.8 MB, magent
 * 800 tools / 3.6 MB, codeofaxel-kiln 856 / 1.7 MB), and rendering those
 * whole hit "Worker exceeded memory limit" on every visit (Dec 2026).
 */
const PAGE_TOOL_LIMIT = 300;
const PAGE_TOOL_PARAMS_BUDGET = 200_000;
const PAGE_TOOL_DESCRIPTION_MAX = 600;

type PageTools = {
  /** The tools to render: at most PAGE_TOOL_LIMIT, in stored order. */
  tools: ServerTool[];
  /** How many tools the listing stores. */
  total: number;
  /** Rendered tools whose parameter schema was left out to fit the budget. */
  withoutParams: number;
  /** ~4 chars/token context cost of every stored tool, not just the rendered ones. */
  approxTokens: number;
};

/**
 * The listing's tools cut down to what the page can afford to ship: the first
 * PAGE_TOOL_LIMIT tools, descriptions capped, and parameter schemas kept in
 * order until PAGE_TOOL_PARAMS_BUDGET is spent (later tools keep their name
 * and description). Small lists pass through unchanged.
 */
export function boundToolsForPage(tools: ServerTool[]): PageTools {
  let chars = 0;
  let paramsLeft = PAGE_TOOL_PARAMS_BUDGET;
  let withoutParams = 0;
  const kept: ServerTool[] = [];
  for (const [i, tool] of tools.entries()) {
    const paramsJson = tool.parameters ? JSON.stringify(tool.parameters) : '';
    chars +=
      tool.name.length + (tool.description?.length ?? 0) + paramsJson.length;
    if (i >= PAGE_TOOL_LIMIT) continue;
    const description =
      tool.description && tool.description.length > PAGE_TOOL_DESCRIPTION_MAX
        ? `${tool.description.slice(0, PAGE_TOOL_DESCRIPTION_MAX - 1).trimEnd()}…`
        : tool.description;
    const fits = paramsJson.length <= paramsLeft;
    if (fits) paramsLeft -= paramsJson.length;
    else withoutParams += 1;
    kept.push({
      name: tool.name,
      description,
      parameters: fits ? tool.parameters : undefined,
    });
  }
  return {
    tools: kept,
    total: tools.length,
    withoutParams,
    approxTokens: Math.round(chars / 4),
  };
}
