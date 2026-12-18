import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AdoptionSignals } from '../components/ui/AdoptionSignals';
import { SecurityProfileCard } from '../components/ui/SecurityProfileCard';
import { buildSecurityProfile } from './securityProfile';
import { formatServerAsMarkdown, type Server } from './servers';
import {
  boundToolsForPage,
  partialToolList,
  partialToolListNote,
  toolCountLabel,
} from './toolScan';

const now = new Date('2026-12-01T00:00:00Z');
const tools = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    name: `get_thing_${i}`,
    description: 'Read a thing.',
  }));

/** Bitpont's shape: 800 of 1,244 tools stored after 20 pages. */
function server(opts: { partial: boolean; count?: number }): Server {
  const list = tools(opts.count ?? 800);
  return {
    id: 'paged',
    name: 'acme/paged',
    url: 'https://mcp.example.com/mcp',
    description: 'A paged server.',
    category: 'Developer Tools',
    isOfficial: false,
    status: 'active',
    createdAt: '2026-01-01',
    tools: list,
    toolsSource: 'introspected',
    securityProfile: JSON.stringify(
      buildSecurityProfile(
        list,
        undefined,
        now,
        opts.partial ? { pagesRead: 20 } : undefined,
      ),
    ),
  };
}

describe('partialToolList', () => {
  it('reads the partial-scan note for the stored tools', () => {
    expect(partialToolList(server({ partial: true }))).toEqual({
      toolCount: 800,
      pagesRead: 20,
    });
  });

  it('is null for a complete scan', () => {
    expect(partialToolList(server({ partial: false }))).toBeNull();
  });

  it('is null when the stored tools are no longer the scanned list', () => {
    const s = server({ partial: true });
    // A README parse or a sandbox run replaced servers.tools since.
    expect(partialToolList({ ...s, toolsSource: 'readme' })).toBeNull();
    expect(partialToolList({ ...s, tools: tools(12) })).toBeNull();
    expect(partialToolList({ ...s, securityProfile: null })).toBeNull();
  });
});

describe('partial tool list copy', () => {
  it('labels counts and says what was read', () => {
    const p = { toolCount: 800, pagesRead: 20 };
    expect(toolCountLabel(800, p)).toBe('800+');
    expect(toolCountLabel(800, null)).toBe('800');
    expect(partialToolListNote(p)).toBe(
      '800 tools indexed across 20 pages (partial scan: the server lists more than we read)',
    );
    expect(partialToolListNote({ toolCount: 1, pagesRead: 1 })).toBe(
      '1 tool indexed across 1 page (partial scan: the server lists more than we read)',
    );
  });

  it('says the classification covers the indexed tools on the security card', () => {
    const html = renderToStaticMarkup(
      <SecurityProfileCard server={server({ partial: true })} />,
    );
    expect(html).toContain(
      '800 tools indexed across 20 pages (partial scan: the server lists more than we read)',
    );
    expect(html).toContain(
      'The read/write classification below covers those tools only',
    );
    const complete = renderToStaticMarkup(
      <SecurityProfileCard server={server({ partial: false })} />,
    );
    expect(complete).toContain('From the 800 tools this server returned');
    expect(complete).not.toContain('partial scan');
  });

  it('marks the tools tile as partial', () => {
    const p = partialToolList(server({ partial: true }));
    // The panel needs two signals to render; views is the second.
    const html = renderToStaticMarkup(
      <AdoptionSignals toolCount={800} toolsPartial={p} views={10} />,
    );
    expect(html).toContain('800+');
    expect(html).toContain('partial scan');
    expect(
      renderToStaticMarkup(<AdoptionSignals toolCount={800} views={10} />),
    ).not.toContain('partial scan');
  });

  it('notes a partial list in the listing markdown', () => {
    const md = formatServerAsMarkdown(server({ partial: true }));
    expect(md).toContain(
      '## Tools\nCapabilities this server exposes over MCP:\n\n800 tools indexed across 20 pages (partial scan: the server lists more than we read). The list below covers those tools only.\n',
    );
    expect(formatServerAsMarkdown(server({ partial: false }))).not.toContain(
      'partial scan',
    );
  });
});

describe('boundToolsForPage', () => {
  const schema = (chars: number) => ({
    type: 'object',
    properties: { q: { type: 'string', description: 'x'.repeat(chars) } },
  });

  it('passes a small list through unchanged', () => {
    const list = tools(5).map((t) => ({ ...t, parameters: schema(10) }));
    const bounded = boundToolsForPage(list);
    expect(bounded.tools).toEqual(list);
    expect(bounded.total).toBe(5);
    expect(bounded.withoutParams).toBe(0);
  });

  it('caps the count and the schema bytes but counts every tool', () => {
    // magent's shape: 800 tools with ~4.5 KB schemas each (3.6 MB in all).
    const list = tools(800).map((t) => ({ ...t, parameters: schema(4500) }));
    const bounded = boundToolsForPage(list);
    expect(bounded.total).toBe(800);
    expect(bounded.tools).toHaveLength(300);
    expect(JSON.stringify(bounded.tools).length).toBeLessThan(300_000);
    expect(bounded.tools[0].parameters).toBeDefined();
    expect(bounded.tools[299].parameters).toBeUndefined();
    expect(bounded.withoutParams).toBeGreaterThan(200);
    // The context-cost badge still describes the whole list.
    expect(bounded.approxTokens).toBeGreaterThan(800 * 1000);
  });

  it('shortens very long descriptions', () => {
    const [tool] = boundToolsForPage([
      { name: 'big', description: 'd'.repeat(5000) },
    ]).tools;
    expect(tool.description?.length).toBe(600);
  });
});
