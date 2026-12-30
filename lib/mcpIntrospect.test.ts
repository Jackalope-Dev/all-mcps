import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  callMcpEndpoint,
  introspectToolsJson,
  partialScanOf,
  toToolDefinitions,
} from './mcpIntrospect';
import { buildSecurityProfile } from './securityProfile';

const URL = 'https://mcp.example.com/mcp';

function respondWith(res: () => Response) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => res()),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('callMcpEndpoint error reporting', () => {
  it('treats a 401 with WWW-Authenticate as a healthy OAuth server', async () => {
    respondWith(
      () =>
        new Response(null, {
          status: 401,
          headers: {
            'www-authenticate':
              'Bearer resource_metadata="https://mcp.example.com/.well-known/oauth-protected-resource"',
          },
        }),
    );
    const r = await callMcpEndpoint(URL);
    expect(r).toMatchObject({ ok: true, authRequired: true });
  });

  it('reports status and body for a non-JSON-RPC error body', async () => {
    respondWith(
      () =>
        new Response(JSON.stringify({ error: 'blocked by policy' }), {
          status: 403,
          headers: { 'content-type': 'application/json' },
        }),
    );
    const r = await callMcpEndpoint(URL);
    expect(r.ok).toBe(false);
    expect(r.error).toBe('HTTP 403: {"error":"blocked by policy"}');
  });

  it('keeps a real JSON-RPC error message on a non-2xx status', async () => {
    respondWith(
      () =>
        new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            error: { code: -32600, message: 'Bad protocol version' },
          }),
          { status: 400, headers: { 'content-type': 'application/json' } },
        ),
    );
    const r = await callMcpEndpoint(URL);
    expect(r).toEqual({
      ok: false,
      error: 'Bad protocol version',
      httpStatus: 400,
    });
  });

  it('includes status and raw error when a JSON-RPC error has no message', async () => {
    respondWith(
      () =>
        new Response(
          JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32001 } }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    );
    const r = await callMcpEndpoint(URL);
    expect(r).toEqual({
      ok: false,
      error: 'initialize failed (HTTP 200, error {"code":-32001})',
    });
  });

  it('uses a bare string error from a 2xx body', async () => {
    respondWith(
      () =>
        new Response(JSON.stringify({ error: 'quota exceeded' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    const r = await callMcpEndpoint(URL);
    expect(r).toEqual({ ok: false, error: 'quota exceeded' });
  });
});

describe('callMcpEndpoint block signals for the health-cron backoff', () => {
  it('reports the status and Retry-After of a rate-limited answer', async () => {
    respondWith(
      () =>
        new Response('Too many requests', {
          status: 429,
          headers: { 'retry-after': '3600' },
        }),
    );
    const r = await callMcpEndpoint(URL);
    expect(r).toMatchObject({
      ok: false,
      httpStatus: 429,
      retryAfterSeconds: 3600,
    });
  });

  it('keeps the ban text and status of a JSON-RPC error answer', async () => {
    respondWith(
      () =>
        new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            error: {
              code: -32003,
              message:
                'Agent identification and administrator verification are required. 0 further unauthorized attempts remain before an automatic ban.',
            },
          }),
          { status: 401, headers: { 'content-type': 'application/json' } },
        ),
    );
    const r = await callMcpEndpoint(URL);
    expect(r.ok).toBe(false);
    expect(r.httpStatus).toBe(401);
    expect(r.error).toContain('attempts remain');
  });

  it('identifies itself with the AllMCPs health-check User-Agent', async () => {
    const fetchMock = vi.fn(
      async (_url: string, _init?: RequestInit) =>
        new Response(null, { status: 503 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    await callMcpEndpoint(URL);
    const headers = fetchMock.mock.calls[0]?.[1]?.headers as Record<
      string,
      string
    >;
    expect(headers['User-Agent']).toBe(
      'AllMCPs-HealthCheck/1.0 (+https://allmcps.com/contact)',
    );
  });
});

describe('callMcpEndpoint tools/list pagination', () => {
  type Page = { tools: { name: string }[]; nextCursor?: string } | 'fail';

  /**
   * A server that answers initialize, accepts the initialized notification,
   * and serves tools/list from `pages`, keyed by the cursor it was sent
   * ('' for the first page).
   */
  function pagedServer(pages: (cursor: string) => Page) {
    const listCalls: { cursor: string; session?: string }[] = [];
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      const json = (payload: unknown) =>
        new Response(JSON.stringify(payload), {
          status: 200,
          headers: {
            'content-type': 'application/json',
            'mcp-session-id': 'sess-1',
          },
        });
      if (body.method === 'initialize') {
        return json({
          jsonrpc: '2.0',
          id: body.id,
          result: { serverInfo: { name: 'paged', version: '1.0.0' } },
        });
      }
      if (body.method === 'notifications/initialized') {
        return new Response(null, { status: 202 });
      }
      const cursor = body.params?.cursor ?? '';
      const headers = new Headers(init?.headers);
      listCalls.push({
        cursor,
        session: headers.get('mcp-session-id') ?? undefined,
      });
      const page = pages(cursor);
      if (page === 'fail') return new Response('boom', { status: 500 });
      return json({ jsonrpc: '2.0', id: body.id, result: page });
    });
    vi.stubGlobal('fetch', fetchMock);
    return listCalls;
  }

  const tools = (prefix: string, n: number) =>
    Array.from({ length: n }, (_, i) => ({ name: `${prefix}${i}` }));

  it('follows nextCursor on the same session until the last page', async () => {
    const calls = pagedServer((cursor) => {
      if (cursor === '') return { tools: tools('a', 40), nextCursor: 'c40' };
      if (cursor === 'c40') return { tools: tools('b', 40), nextCursor: 'c80' };
      return { tools: tools('c', 5) };
    });
    const r = await callMcpEndpoint(URL);
    expect(r.ok).toBe(true);
    expect(r.tools).toHaveLength(85);
    expect(r.tools?.at(-1)?.name).toBe('c4');
    expect(calls.map((c) => c.cursor)).toEqual(['', 'c40', 'c80']);
    expect(calls.every((c) => c.session === 'sess-1')).toBe(true);
    expect(r.result).toMatchObject({ tools: expect.any(Array) });
    expect(r.result).not.toHaveProperty('nextCursor');
    expect(r.toolPagesRead).toBe(3);
    expect(r.toolsPartial).toBe(false);
    expect(partialScanOf(r)).toBeUndefined();
  });

  it('stops at a repeated cursor instead of looping', async () => {
    const calls = pagedServer((cursor) =>
      cursor === ''
        ? { tools: tools('a', 2), nextCursor: 'same' }
        : { tools: tools(`p${calls.length}-`, 2), nextCursor: 'same' },
    );
    const r = await callMcpEndpoint(URL);
    expect(r.ok).toBe(true);
    expect(calls.map((c) => c.cursor)).toEqual(['', 'same']);
    expect(r.tools).toHaveLength(4);
  });

  it('stops when a page repeats tools it already sent', async () => {
    let n = 0;
    const calls = pagedServer(() => ({
      tools: tools('a', 3),
      nextCursor: `fresh-${n++}`,
    }));
    const r = await callMcpEndpoint(URL);
    expect(calls).toHaveLength(2);
    expect(r.tools).toHaveLength(3);
  });

  it('reads at most 20 pages and reports the unread cursor', async () => {
    const calls = pagedServer((cursor) => {
      const page = cursor === '' ? 0 : Number(cursor);
      return { tools: tools(`p${page}-`, 2), nextCursor: String(page + 1) };
    });
    const r = await callMcpEndpoint(URL);
    expect(calls).toHaveLength(20);
    expect(r.tools).toHaveLength(40);
    expect(r.result).toMatchObject({ nextCursor: '20' });
    expect(r.toolsPartial).toBe(true);
    expect(partialScanOf(r)).toEqual({ pagesRead: 20 });
  });

  it('keeps the pages it read when a later page fails', async () => {
    const calls = pagedServer((cursor) => {
      if (cursor === '') return { tools: tools('a', 40), nextCursor: 'c40' };
      if (cursor === 'c40') return { tools: tools('b', 40), nextCursor: 'c80' };
      return 'fail';
    });
    const r = await callMcpEndpoint(URL);
    expect(r.ok).toBe(true);
    expect(calls).toHaveLength(3);
    expect(r.tools).toHaveLength(80);
    expect(r.result).toMatchObject({ nextCursor: 'c80' });
    // Two pages read; the third failed with tools still unread.
    expect(partialScanOf(r)).toEqual({ pagesRead: 2 });
  });

  it('returns only the requested page when the caller names a cursor', async () => {
    const calls = pagedServer((cursor) => ({
      tools: tools(cursor, 2),
      nextCursor: 'next',
    }));
    const r = await callMcpEndpoint(URL, { params: { cursor: 'c40' } });
    expect(calls.map((c) => c.cursor)).toEqual(['c40']);
    expect(r.tools).toHaveLength(2);
    expect(r.result).toMatchObject({ nextCursor: 'next' });
    // Paging by hand is not a scan: nothing to report as partial.
    expect(partialScanOf(r)).toBeUndefined();
  });

  it('does not page methods other than tools/list', async () => {
    const calls = pagedServer(() => ({
      tools: tools('a', 2),
      nextCursor: 'next',
    }));
    const r = await callMcpEndpoint(URL, { method: 'resources/list' });
    expect(calls).toHaveLength(1);
    expect(r.tools).toBeUndefined();
    expect(r.result).toMatchObject({ nextCursor: 'next' });
  });
});

describe('tool annotations', () => {
  // A dispatcher whose name and description don't say that it can write.
  const dispatcher = {
    name: 'scan_callTool',
    description: 'Invoke one discovered capability by exact name.',
    inputSchema: { type: 'object' },
  };
  const listTools = (tools: unknown[]) =>
    respondWith(
      () =>
        new Response(
          JSON.stringify({ jsonrpc: '2.0', id: 1, result: { tools } }),
          {
            status: 200,
            headers: { 'content-type': 'application/json' },
          },
        ),
    );

  it('carries the hints from the handshake into the security profile', async () => {
    listTools([
      {
        ...dispatcher,
        annotations: { readOnlyHint: false, destructiveHint: true },
      },
    ]);
    const r = await callMcpEndpoint(URL);
    const profile = buildSecurityProfile(
      toToolDefinitions(r.tools ?? []),
      undefined,
      new Date(0),
    );
    expect(profile.capabilities).toEqual(['destructive', 'writes']);
    expect(profile.annotatedTools).toBe(1);
  });

  it('stores only boolean hints', async () => {
    listTools([
      {
        ...dispatcher,
        annotations: {
          title: 'Call a tool',
          readOnlyHint: 'yes',
          openWorldHint: true,
        },
      },
    ]);
    const stored = JSON.parse((await introspectToolsJson(URL)) as string);
    expect(stored[0].annotations).toEqual({ openWorldHint: true });
  });

  it('adds nothing for a tool without usable hints', async () => {
    listTools([dispatcher, { ...dispatcher, name: 'b', annotations: null }]);
    const stored = JSON.parse((await introspectToolsJson(URL)) as string);
    expect(stored[0]).not.toHaveProperty('annotations');
    expect(stored[1]).not.toHaveProperty('annotations');
  });
});

describe('callMcpEndpoint protocol version negotiation', () => {
  const versionError = (supported: string[]) =>
    new Response(
      JSON.stringify({
        jsonrpc: '2.0',
        error: {
          code: -32600,
          message: `MCP-Protocol-Version must be ${supported[0]}.`,
          data: { supportedProtocolVersions: supported },
        },
        id: null,
      }),
      { status: 400, headers: { 'content-type': 'application/json' } },
    );

  it('retries initialize once with a version the server supports', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(versionError(['2026-07-28']))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            error: { code: -32001, message: 'A Bearer API token is required.' },
            id: null,
          }),
          {
            status: 401,
            headers: { 'www-authenticate': 'Bearer realm="Example API"' },
          },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);
    const r = await callMcpEndpoint(URL);
    expect(r).toMatchObject({ ok: true, authRequired: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const retry = fetchMock.mock.calls[1][1] as RequestInit;
    expect(
      (retry.headers as Record<string, string>)['MCP-Protocol-Version'],
    ).toBe('2026-07-28');
    expect(JSON.parse(String(retry.body)).params.protocolVersion).toBe(
      '2026-07-28',
    );
  });

  it('does not retry again when the retry is refused the same way', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(versionError(['2026-07-28']))
      .mockResolvedValueOnce(versionError(['2026-07-28']));
    vi.stubGlobal('fetch', fetchMock);
    const r = await callMcpEndpoint(URL);
    expect(r.ok).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not retry when the server lists the version we sent', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(versionError(['2025-06-18', '2026-07-28']));
    vi.stubGlobal('fetch', fetchMock);
    const r = await callMcpEndpoint(URL);
    expect(r.ok).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
