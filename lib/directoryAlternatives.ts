import { getCatalogCount } from './catalogCount';
import { getSiteStats, sandboxSummary } from './siteStats';

/**
 * Facts behind the /smithery-alternatives, /glama-alternatives,
 * /pulsemcp-alternatives and /mcpservers-alternatives pages. Competitor facts are what each site said
 * about itself on FACTS_CHECKED_LABEL, with the page they came from, so every
 * cell can be checked. Re-check them (and bump the date) when you edit a page.
 * AllMCPs's own numbers are live (getDirectoryNumbers).
 */

export const FACTS_CHECKED_LABEL = 'December 1, 2026';

/** mcpservers.org was checked later than the first three. */
export const MCPSERVERS_CHECKED_LABEL = 'December 10, 2026';

export type CompetitorKey = 'smithery' | 'glama' | 'pulsemcp' | 'mcpservers';

export type FactRow =
  | 'listings'
  | 'account'
  | 'installs'
  | 'testing'
  | 'hosting'
  | 'price';

export const FACT_ROW_LABELS: Record<FactRow, string> = {
  listings: 'Servers listed',
  account: 'Account needed to browse',
  installs: 'Install configs',
  testing: 'Testing and health checks',
  hosting: 'Hosting or proxy',
  price: 'Price',
};

export const FACT_ROWS = Object.keys(FACT_ROW_LABELS) as FactRow[];

type Competitor = {
  name: string;
  url: string;
  /** Where the listing count and most cells come from. */
  source: string;
  /** When its facts were checked, if not on FACTS_CHECKED_LABEL. */
  checked?: string;
  facts: Record<FactRow, string>;
};

export const COMPETITORS: Record<CompetitorKey, Competitor> = {
  smithery: {
    name: 'Smithery',
    url: 'https://smithery.ai/servers',
    source: 'https://smithery.ai/future',
    facts: {
      listings: '215 (smithery.ai/servers)',
      account: 'No',
      installs:
        'Direct MCP URLs for verified servers. Smithery server URLs, the CLI and the SDKs stopped working on October 31, 2026.',
      testing: 'None stated',
      hosting:
        'Proxy and managed identity shut down on October 31, 2026. Smithery is now part of Arcade, which offers hosted toolkits.',
      price: 'Free to browse',
    },
  },
  glama: {
    name: 'Glama',
    url: 'https://glama.ai/mcp/servers',
    source: 'https://glama.ai/mcp/servers',
    facts: {
      listings: '134,406 (glama.ai/mcp/servers)',
      account: 'No',
      installs:
        'Setup from each project’s README on the listing page; some servers can be deployed on Glama',
      testing:
        'Checks licenses, tests whether servers start, and grades repository maintenance (Glama’s own description)',
      hosting: 'Offers MCP hosting and an MCP gateway',
      price:
        'Directory is free to browse; hosting, the gateway and a chat workspace are separate products',
    },
  },
  pulsemcp: {
    name: 'PulseMCP',
    url: 'https://www.pulsemcp.com/servers',
    source: 'https://www.pulsemcp.com/servers',
    facts: {
      listings: '21,490 (pulsemcp.com/servers)',
      account: 'No',
      installs:
        'On the listings we checked (GitHub, Playwright), a link to the server’s server.json file and, for remote servers, the endpoint URL; no config block per client',
      testing: 'None shown on its listing pages',
      hosting: 'None',
      price: 'Free; no paid plans shown',
    },
  },
  mcpservers: {
    name: 'mcpservers.org',
    url: 'https://mcpservers.org',
    source: 'https://mcpservers.org',
    checked: MCPSERVERS_CHECKED_LABEL,
    facts: {
      listings:
        '26,000+ official and community servers (its homepage description)',
      account: 'Not checked',
      installs:
        'A one-line install command on each server page, next to the README and related servers',
      testing: 'None shown on the server pages we checked',
      hosting:
        'None in its navigation (Remote Servers, Topics, Agent Skills, WebMCP, Blog, Advertise, Submit)',
      price:
        'Free to submit, with review within 2 weeks; a $39 Premium Submit is reviewed within 24 hours. Sponsor placements are $399 a month (sidebar) and $2,500 a month (featured).',
    },
  },
};

export type DirectoryNumbers = {
  /** Servable listings (lib/catalogCount.ts), or null when no count loaded. */
  listings: number | null;
  /** Null when only the bundled snapshot answered (D1 down on a cold start). */
  verifiedOrOfficial: number | null;
  /** Listings whose tool list came from a live tools/list handshake. */
  liveTools: number | null;
  sandbox: ReturnType<typeof sandboxSummary>;
};

/**
 * AllMCPs's own figures, from the same stats /trust shows. Never a number
 * from the bundled 114-listing snapshot: when that is all there is, the
 * counts are null and the pages leave them out.
 */
export async function getDirectoryNumbers(): Promise<DirectoryNumbers> {
  const [stats, catalog] = await Promise.all([
    getSiteStats(),
    getCatalogCount(),
  ]);
  // The snapshot fallback has no sandbox data; live stats always do.
  const live = stats.stdioVerifyStats.totalTested > 0;
  return {
    listings: catalog?.count ?? null,
    verifiedOrOfficial: live ? stats.verifiedCount : null,
    liveTools: live ? stats.toolsSourceBreakdown.introspected : null,
    sandbox: sandboxSummary(stats.stdioVerifyStats),
  };
}

const fmt = (n: number) => n.toLocaleString('en-US');

/** The AllMCPs column of the comparison table, from live numbers. */
export function allmcpsFacts(n: DirectoryNumbers): Record<FactRow, string> {
  const sandbox =
    n.sandbox.tried > 0
      ? `Sandbox start test on ${fmt(n.sandbox.tried)} stdio packages (${fmt(n.sandbox.started)} started); `
      : 'Sandbox start test on stdio packages; ';
  return {
    listings:
      n.listings != null
        ? `${fmt(n.listings)} (live count)`
        : 'Live count unavailable right now',
    account:
      'No. Browsing, install configs, the API and the MCP server need no sign-in.',
    installs:
      'Configs for 13 clients, including the claude mcp add command, on listings with a confirmed install command. Listings without one say so.',
    testing: `${sandbox}live tools/list handshakes; scheduled health checks. These show a server responds, not that every tool works.`,
    hosting: 'None. AllMCPs lists servers; it does not host or proxy them.',
    price:
      'Free to browse and to list. Optional paid placements from $5, labelled and kept out of organic ranking.',
  };
}

/** "AllMCPs lists N servers, of which M are Verified owner or Official." */
export function catalogSentence(n: DirectoryNumbers): string {
  if (n.listings == null) return '';
  const verified =
    n.verifiedOrOfficial != null
      ? `, of which ${fmt(n.verifiedOrOfficial)} are Verified owner or Official`
      : '';
  return `AllMCPs lists ${fmt(n.listings)} servers${verified}.`;
}
