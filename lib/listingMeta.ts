import { clampAtWord, clampDescription } from './metaText';
import type { Server } from './servers';

const MAX_DESCRIPTION = 160;
/** Room for the root layout's " | AllMCPs" suffix within ~60 chars. */
const MAX_TITLE = 48;

type MetaInput = Partial<
  Pick<
    Server,
    | 'aiSummary'
    | 'description'
    | 'tools'
    | 'toolsSource'
    | 'installKind'
    | 'remoteEndpointUrl'
    | 'githubStars'
    | 'vulnScannedAt'
    | 'vulnCriticalCount'
    | 'vulnHighCount'
    | 'vulnMediumCount'
    | 'vulnLowCount'
  >
>;

function formatCount(n: number): string {
  if (n >= 1000) {
    const k = n / 1000;
    return `${k >= 10 ? Math.round(k) : k.toFixed(1).replace(/\.0$/, '')}k`;
  }
  return String(n);
}

/**
 * Facts about this listing, most distinctive first. Every page used to end
 * with the same stock sentence, which reads as templated catalog copy across
 * thousands of URLs; these come from the listing's own data instead.
 */
function listingFacts(s: MetaInput): string[] {
  const facts: string[] = [];

  const toolCount = s.tools?.length ?? 0;
  if (toolCount > 0) {
    const noun = toolCount === 1 ? 'tool' : 'tools';
    facts.push(
      s.toolsSource === 'introspected'
        ? `${toolCount} ${noun} verified live`
        : `${toolCount} ${noun}`,
    );
  }

  if (s.vulnScannedAt) {
    const severe = (s.vulnCriticalCount ?? 0) + (s.vulnHighCount ?? 0);
    const total = severe + (s.vulnMediumCount ?? 0) + (s.vulnLowCount ?? 0);
    if (severe > 0) {
      facts.push(
        `${severe} high-severity ${severe === 1 ? 'advisory' : 'advisories'}`,
      );
    } else if (total === 0) {
      facts.push('no known vulnerabilities');
    }
  }

  if (s.remoteEndpointUrl || s.installKind === 'remote') {
    facts.push('remote server');
  } else if (s.installKind === 'stdio') {
    facts.push('runs locally');
  }

  const stars = s.githubStars ?? 0;
  if (stars >= 25) facts.push(`${formatCount(stars)} GitHub stars`);

  return facts;
}

/**
 * Client-setup suffixes for /mcp/[id] meta descriptions, ordered longest to
 * shortest so the richest fit lands within the 160-char snippet budget.
 */
const INSTALL_CTAS = [
  'Install config for Claude, Cursor & Windsurf.',
  'Config for Claude, Cursor & Windsurf.',
  'Claude, Cursor & Windsurf config.',
  'Claude & Cursor config.',
] as const;

type TitleInput = Partial<Pick<Server, 'tools'>>;

/**
 * <title> for /mcp/[id] (before the " | AllMCPs" suffix). Differentiates the
 * listing from the upstream GitHub repo by surfacing concrete install/config
 * value and tool count when available, then falls back to shorter patterns for
 * long names.
 */
export function buildListingTitle(displayName: string, s?: TitleInput): string {
  const base = displayName.trim();
  const cleanName = /mcp/i.test(base) ? base : `${base} MCP`;
  const serverName = /server$/i.test(cleanName)
    ? cleanName
    : `${cleanName} Server`;
  const toolCount = s?.tools?.length ?? 0;
  const toolNoun = toolCount === 1 ? 'Tool' : 'Tools';

  const candidates =
    toolCount > 0
      ? [
          `${serverName}: Install, ${toolCount} ${toolNoun} & Config`,
          `${serverName}: Setup & ${toolCount} ${toolNoun}`,
          `${cleanName}: Install & ${toolCount} ${toolNoun}`,
          `${cleanName}: ${toolCount} ${toolNoun} & Config`,
          `${cleanName}: Config & Tools`,
          serverName,
        ]
      : [
          `${serverName}: Install for Claude & Cursor`,
          `${serverName} for Claude & Cursor`,
          `${serverName}: Install & Config`,
          `${serverName} for Claude`,
          `${cleanName}: Config & Tools`,
          serverName,
        ];
  const fit = candidates.find((c) => c.length <= MAX_TITLE);
  return fit ?? clampAtWord(cleanName, MAX_TITLE);
}

function appendInstallCta(base: string): string {
  for (const cta of INSTALL_CTAS) {
    const candidate = base ? `${base} ${cta}` : cta;
    if (candidate.length <= MAX_DESCRIPTION) return candidate;
  }
  return base;
}

export function buildListingMetaDescription(s: MetaInput): string {
  // Prefer the LLM-written one-liner — the raw description is often scraped
  // chrome that duplicates the upstream repo's snippet. A long one is cut on
  // a sentence or clause boundary (never mid-word) before any facts go on.
  const raw = (s.aiSummary?.trim() || s.description || '').trim();
  const summary = clampDescription(raw, MAX_DESCRIPTION).replace(/\.+$/, '');
  const lead = summary && !/[!?]$/.test(summary) ? `${summary}.` : summary;

  // Drop trailing facts until it fits, rather than cutting mid-word. Once the
  // facts fit, append the richest Claude/Cursor/Windsurf config CTA that still
  // fits within the 160-char snippet budget.
  const facts = listingFacts(s);
  while (facts.length > 0) {
    const tail = facts.join(', ');
    const withFacts =
      `${lead} ${tail.charAt(0).toUpperCase()}${tail.slice(1)}.`.trim();
    if (withFacts.length <= MAX_DESCRIPTION) {
      return appendInstallCta(withFacts);
    }
    facts.pop();
  }
  return appendInstallCta(lead);
}
