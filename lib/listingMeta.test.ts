import { describe, expect, it } from 'vitest';
import { buildListingMetaDescription, buildListingTitle } from './listingMeta';

const tool = { name: 't', description: '' };

describe('buildListingMetaDescription', () => {
  it('describes the listing from its own data and appends client setup CTA when it fits', () => {
    expect(
      buildListingMetaDescription({
        aiSummary: 'Query Postgres databases in plain English.',
        description: 'raw',
        tools: [tool, tool, tool],
        toolsSource: 'introspected',
        installKind: 'stdio',
        githubStars: 1234,
        vulnScannedAt: new Date(),
        vulnCriticalCount: 0,
        vulnHighCount: 0,
        vulnMediumCount: 0,
        vulnLowCount: 0,
      }),
    ).toBe(
      'Query Postgres databases in plain English. 3 tools verified live, no known vulnerabilities, runs locally, 1.2k GitHub stars. Claude, Cursor & Windsurf config.',
    );
  });

  it('never claims a clean scan for unscanned or vulnerable servers', () => {
    expect(
      buildListingMetaDescription({ aiSummary: 'X', vulnScannedAt: null }),
    ).toBe('X. Install config for Claude, Cursor & Windsurf.');
    expect(
      buildListingMetaDescription({
        aiSummary: 'X',
        vulnScannedAt: new Date(),
        vulnHighCount: 2,
      }),
    ).toBe(
      'X. 2 high-severity advisories. Install config for Claude, Cursor & Windsurf.',
    );
    expect(
      buildListingMetaDescription({
        aiSummary: 'X',
        vulnScannedAt: new Date(),
        vulnLowCount: 1,
      }),
    ).toBe('X. Install config for Claude, Cursor & Windsurf.');
  });

  it('does not call README-parsed tools verified', () => {
    expect(
      buildListingMetaDescription({
        aiSummary: 'X',
        tools: [tool],
        toolsSource: 'readme',
        remoteEndpointUrl: 'https://x.dev/mcp',
      }),
    ).toBe(
      'X. 1 tool, remote server. Install config for Claude, Cursor & Windsurf.',
    );
  });

  it('drops trailing facts instead of cutting mid-word to stay within 160', () => {
    const desc = buildListingMetaDescription({
      aiSummary: 'a'.repeat(95),
      tools: [tool, tool],
      toolsSource: 'introspected',
      installKind: 'stdio',
      githubStars: 500,
      vulnScannedAt: new Date(),
    });
    expect(desc.length).toBeLessThanOrEqual(160);
    expect(desc.endsWith('.')).toBe(true);
    expect(desc).not.toContain('GitHub stars');
  });

  it('ends a long summary on a full sentence before the facts and client CTA', () => {
    expect(
      buildListingMetaDescription({
        description:
          'Fast screenshot capture tool optimized for Claude Vision API. Automatically tiles full pages into 1072x1072 chunks for optimal AI processing with configurable viewports.',
        tools: [tool, tool, tool],
        installKind: 'stdio',
      }),
    ).toBe(
      'Fast screenshot capture tool optimized for Claude Vision API. 3 tools, runs locally. Install config for Claude, Cursor & Windsurf.',
    );
  });

  it('never cuts the summary mid-word with an ellipsis', () => {
    const desc = buildListingMetaDescription({
      description:
        'Remote MCP tools for generating video, images, music, speech, and sound effects through ViewMax Studio hosted models with pricing discovery and async task polling for every render',
      tools: Array.from({ length: 11 }, () => tool),
      installKind: 'remote',
    });
    expect(desc).not.toContain('…');
    expect(desc.length).toBeLessThanOrEqual(160);
    expect(desc).toMatch(/\.$/);
  });

  it('falls back to the raw description when there is no AI summary', () => {
    expect(buildListingMetaDescription({ description: 'Raw text.' })).toBe(
      'Raw text. Install config for Claude, Cursor & Windsurf.',
    );
  });
});

describe('buildListingTitle', () => {
  it('surfaces install, tool count and config when tools are known', () => {
    expect(
      buildListingTitle('Metmuseum', {
        tools: [tool, tool, tool, tool],
      }),
    ).toBe('Metmuseum MCP Server: Install, 4 Tools & Config');
    expect(
      buildListingTitle('JobsPipe', {
        tools: Array.from({ length: 9 }, () => tool),
      }),
    ).toBe('JobsPipe MCP Server: Install, 9 Tools & Config');
    expect(
      buildListingTitle('Cloudflare Workers MCP', {
        tools: Array.from({ length: 8 }, () => tool),
      }),
    ).toBe('Cloudflare Workers MCP Server: Setup & 8 Tools');
  });

  it('leads with install intent for Claude and Cursor when tool count is unknown', () => {
    expect(buildListingTitle('ViewMax MCP')).toBe(
      'ViewMax MCP Server: Install for Claude & Cursor',
    );
    expect(buildListingTitle('Supabase')).toBe(
      'Supabase MCP Server: Install for Claude & Cursor',
    );
  });

  it('does not double up "Server"', () => {
    expect(buildListingTitle('GitHub MCP Server')).toBe(
      'GitHub MCP Server: Install for Claude & Cursor',
    );
  });

  it('falls back to shorter patterns for long names', () => {
    expect(buildListingTitle('Cloudflare Workers MCP')).toBe(
      'Cloudflare Workers MCP Server: Install & Config',
    );
    expect(buildListingTitle('maxaeo/maxaeo-ai-visibility-mcp')).toBe(
      'maxaeo/maxaeo-ai-visibility-mcp: Config & Tools',
    );
    expect(buildListingTitle('just-every/mcp-screenshot-website-fast')).toBe(
      'just-every/mcp-screenshot-website-fast Server',
    );
  });

  it('stays within the 48-char budget', () => {
    const title = buildListingTitle(
      'An Extremely Long Listing Name That Goes On Well Past Any Budget',
      { tools: [tool, tool, tool] },
    );
    expect(title.length).toBeLessThanOrEqual(48);
    expect(title).not.toContain('…');
  });
});
