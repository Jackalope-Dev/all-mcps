import { describe, expect, it } from 'vitest';
import {
  clampAtWord,
  clampDescription,
  clampTitle,
  fullPageTitle,
  pageTitle,
} from './metaText';

describe('pageTitle', () => {
  it('keeps the site suffix when the whole title fits in 65 chars', () => {
    const t = pageTitle('MCP Server Docker Image: Run Stdio Servers');
    expect(t).toEqual({
      text: 'MCP Server Docker Image: Run Stdio Servers',
      withSuffix: true,
    });
    expect(fullPageTitle(t)).toBe(
      'MCP Server Docker Image: Run Stdio Servers | AllMCPs',
    );
  });

  it('drops the suffix before cutting the title itself', () => {
    const t = pageTitle(
      'MCP Structured Tool Output: outputSchema and structuredContent',
    );
    expect(t.withSuffix).toBe(false);
    expect(fullPageTitle(t)).toBe(
      'MCP Structured Tool Output: outputSchema and structuredContent',
    );
  });

  it('cuts a long title at a word boundary with no ellipsis', () => {
    const { text } = pageTitle(
      'MCP Tool Annotations: readOnlyHint, destructiveHint, and What Clients Do With Them',
    );
    expect(text).toBe('MCP Tool Annotations: readOnlyHint, destructiveHint');
    expect(text).not.toContain('…');
  });
});

describe('clampTitle', () => {
  it('prefers a subtitle break that keeps most of the title', () => {
    expect(
      clampTitle(
        'MCP Progress Notifications and Subscriptions: Handling Long-Running Tasks and Live Updates',
        65,
      ),
    ).toBe('MCP Progress Notifications and Subscriptions');
  });

  it('never ends on a dangling connector', () => {
    expect(
      clampTitle(
        'Multi Round-Trip Requests: Porting MCP Servers Off Server-Initiated Calls',
        50,
      ),
    ).toBe('Multi Round-Trip Requests: Porting MCP Servers');
  });
});

describe('clampDescription', () => {
  it('leaves text within the budget alone', () => {
    expect(clampDescription('Short and done', 155)).toBe('Short and done');
  });

  it('ends on the last full sentence that fits', () => {
    expect(
      clampDescription(
        'Long-running MCP tools often fail silently in Claude and Cursor. Here is how to implement progress tokens. And a third sentence that will not fit at all.',
        110,
      ),
    ).toBe(
      'Long-running MCP tools often fail silently in Claude and Cursor. Here is how to implement progress tokens.',
    );
  });

  it('falls back to a clause boundary and closes it with a period', () => {
    const out = clampDescription(
      'A complete guide to authenticating and securing remote MCP servers over HTTP and SSE, featuring OAuth 2.0 PKCE, JWT bearer tokens and more',
      120,
    );
    expect(out).toBe(
      'A complete guide to authenticating and securing remote MCP servers over HTTP and SSE, featuring OAuth 2.0 PKCE.',
    );
    expect(out.length).toBeLessThanOrEqual(120);
  });

  it('does not trade a later sentence end for an earlier comma', () => {
    expect(
      clampDescription(
        "The model never reads your code, only your tool's name, description, and schema. Here is how to write descriptions a model picks reliably every time.",
        120,
      ),
    ).toBe(
      "The model never reads your code, only your tool's name, description, and schema.",
    );
  });
});

describe('clampAtWord', () => {
  it('keeps a word that ends exactly at the limit', () => {
    expect(clampAtWord('alpha beta gamma', 10)).toBe('alpha beta');
  });
});
