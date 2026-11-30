import { describe, expect, it } from 'vitest';
import { buildListingMetaDescription, buildListingTitle } from './listingMeta';

const tool = { name: 't', description: '' };

describe('buildListingMetaDescription', () => {
  it('describes the listing from its own data', () => {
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
      'Query Postgres databases in plain English. 3 tools verified live, no known vulnerabilities, runs locally, 1.2k GitHub stars.',
    );
  });

  it('never claims a clean scan for unscanned or vulnerable servers', () => {
    expect(
      buildListingMetaDescription({ aiSummary: 'X', vulnScannedAt: null }),
    ).toBe('X.');
    expect(
      buildListingMetaDescription({
        aiSummary: 'X',
        vulnScannedAt: new Date(),
        vulnHighCount: 2,
      }),
    ).toBe('X. 2 high-severity advisories.');
    expect(
      buildListingMetaDescription({
        aiSummary: 'X',
        vulnScannedAt: new Date(),
        vulnLowCount: 1,
      }),
    ).toBe('X.');
  });

  it('does not call README-parsed tools verified', () => {
    expect(
      buildListingMetaDescription({
        aiSummary: 'X',
        tools: [tool],
        toolsSource: 'readme',
        remoteEndpointUrl: 'https://x.dev/mcp',
      }),
    ).toBe('X. 1 tool, remote server.');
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

  it('ends a long summary on a full sentence before the facts', () => {
    expect(
      buildListingMetaDescription({
        description:
          'Fast screenshot capture tool optimized for Claude Vision API. Automatically tiles full pages into 1072x1072 chunks for optimal AI processing with configurable viewports.',
        tools: [tool, tool, tool],
        installKind: 'stdio',
      }),
    ).toBe(
      'Fast screenshot capture tool optimized for Claude Vision API. 3 tools, runs locally.',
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
      'Raw text.',
    );
  });
});

describe('buildListingTitle', () => {
  it('leads with the Claude and Cursor intent when it fits', () => {
    expect(buildListingTitle('ViewMax MCP')).toBe(
      'ViewMax MCP Server for Claude & Cursor',
    );
    expect(buildListingTitle('Supabase')).toBe(
      'Supabase MCP Server for Claude & Cursor',
    );
  });

  it('does not double up "Server"', () => {
    expect(buildListingTitle('GitHub MCP Server')).toBe(
      'GitHub MCP Server for Claude & Cursor',
    );
  });

  it('falls back to shorter patterns for long names', () => {
    expect(buildListingTitle('Cloudflare Workers MCP')).toBe(
      'Cloudflare Workers MCP Server for Claude',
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
    );
    expect(title.length).toBeLessThanOrEqual(48);
    expect(title).not.toContain('…');
  });
});
