import { HEALTH_CHECK_USER_AGENT, parseRetryAfter } from './endpointBackoff';
import type { PartialToolScan, ToolDefinition } from './securityProfile';
import { isSafeSubmissionUrl, safeFetch } from './urlSafety';

/**
 * Minimal server-side MCP (Streamable HTTP) client used by the live Protocol
 * Inspector and the health cron. Running the handshake server-side sidesteps
 * browser CORS and keeps SSRF checks (isSafeSubmissionUrl) in one place.
 *
 * Supports both response shapes a compliant server may return: a single JSON
 * body (application/json) or an SSE stream (text/event-stream).
 */

export type McpTool = {
  name: string;
  description?: string;
  inputSchema?: unknown;
  annotations?: ToolDefinition['annotations'];
};

const TOOL_HINTS = [
  'readOnlyHint',
  'destructiveHint',
  'openWorldHint',
] as const;

/** The hints the security profile reads, dropping anything that isn't a boolean. */
function toolAnnotations(raw: unknown): ToolDefinition['annotations'] {
  if (!raw || typeof raw !== 'object') return undefined;
  const source = raw as Record<string, unknown>;
  const hints: NonNullable<ToolDefinition['annotations']> = {};
  for (const key of TOOL_HINTS) {
    const value = source[key];
    if (typeof value === 'boolean') hints[key] = value;
  }
  return Object.keys(hints).length > 0 ? hints : undefined;
}

/**
 * Handshake tools in the shape servers.tools stores and the security profile
 * reads. Every handshake path goes through here, so none of them can drop the
 * annotations: without them a tool the server marks destructive is listed as
 * read-only whenever its name and description don't give it away.
 */
export function toToolDefinitions(tools: McpTool[]): ToolDefinition[] {
  return tools.map((t) => ({
    name: t.name,
    description: t.description,
    parameters: t.inputSchema,
    ...(t.annotations ? { annotations: t.annotations } : {}),
  }));
}

const PROTOCOL_VERSION = '2025-06-18';
const CLIENT_INFO = { name: 'AllMCPs Inspector', version: '1.0.0' };
const TIMEOUT_MS = 12000;
/**
 * tools/list pages read per handshake. A server that pages its tools (Bitpont
 * sends 40 per page) is followed through nextCursor up to this many pages;
 * the cap and the repeated-cursor check stop a buggy server from looping.
 */
const MAX_TOOL_PAGES = 20;

export type McpResult = {
  ok: boolean;
  error?: string;
  /**
   * True when the endpoint answered with a spec-compliant 401 + WWW-Authenticate
   * (RFC 9728 protected-resource pattern) rather than failing to respond at all.
   * That's a *healthy*, correctly-configured OAuth-protected MCP server, not a
   * broken one — see the health-cron comment where this is consumed. A generic
   * probe that only checks "did initialize succeed anonymously" can't tell these
   * apart, which is a real, reported failure mode for other MCP directories.
   */
  authRequired?: boolean;
  authResourceMetadataUrl?: string;
  /** HTTP status of a failed answer, when the endpoint gave one. */
  httpStatus?: number;
  /** The endpoint's Retry-After, in seconds, when it sent one. */
  retryAfterSeconds?: number;
  serverInfo?: { name?: string; version?: string };
  tools?: McpTool[];
  /** tools/list pages read, when the call followed nextCursor. */
  toolPagesRead?: number;
  /**
   * True when paging stopped with a nextCursor still pending (page cap, time
   * budget, or a later page failing): `tools` is only part of the server's list.
   */
  toolsPartial?: boolean;
  result?: unknown;
};

/** Carries the HTTP status/headers a plain Error would otherwise throw away. */
class HttpStatusError extends Error {
  status: number;
  wwwAuthenticate: string | null;
  retryAfterSeconds?: number;
  constructor(
    status: number,
    wwwAuthenticate: string | null,
    body = '',
    retryAfterSeconds?: number,
  ) {
    const snippet = body.replace(/\s+/g, ' ').trim().slice(0, 200);
    super(snippet ? `HTTP ${status}: ${snippet}` : `HTTP ${status}`);
    this.name = 'HttpStatusError';
    this.status = status;
    this.wwwAuthenticate = wwwAuthenticate;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

function extractJsonRpc(text: string, contentType: string, id: number): any {
  if (contentType.includes('text/event-stream')) {
    let match: any = null;
    for (const line of text.split(/\r?\n/)) {
      const t = line.trim();
      if (!t.startsWith('data:')) continue;
      const payload = t.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      try {
        const msg = JSON.parse(payload);
        if (msg && (msg.result !== undefined || msg.error !== undefined)) {
          if (msg.id === id) return msg;
          if (match === null) match = msg;
        }
      } catch {
        /* skip non-JSON frames */
      }
    }
    return match;
  }
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function isJsonRpcMessage(msg: any): boolean {
  return (
    msg != null &&
    (msg.result !== undefined ||
      (msg.error != null && typeof msg.error === 'object'))
  );
}

/**
 * A JSON-RPC error's message, or a bare string some servers send as `error`.
 * With neither, the fallback carries the HTTP status and the raw error so a
 * message-less error (e.g. {"code":-32001}) is still diagnosable.
 */
function errorText(error: any, status: number, fallback: string): string {
  if (typeof error === 'string' && error) return error;
  if (typeof error?.message === 'string' && error.message) return error.message;
  const raw = JSON.stringify(error)?.slice(0, 200);
  return `${fallback} (HTTP ${status}${raw ? `, error ${raw}` : ''})`;
}

/**
 * A server that only speaks newer protocol versions may refuse ours with a
 * JSON-RPC error listing the ones it supports (SportQuanta, Dec 2026: HTTP 400
 * "MCP-Protocol-Version must be 2026-07-28"). Returns the version to retry
 * initialize with, or null. Never the version just sent, so the handshake
 * retries at most once.
 */
function protocolVersionToRetry(msg: any, sent: string): string | null {
  const supported = msg?.error?.data?.supportedProtocolVersions;
  if (!Array.isArray(supported)) return null;
  const versions = supported.filter(
    (v): v is string => typeof v === 'string' && v.trim() !== '',
  );
  if (versions.length === 0 || versions.includes(sent)) return null;
  return versions[0];
}

async function rpc(
  endpoint: string,
  body: object,
  id: number,
  headers: Record<string, string>,
  sessionId?: string,
  timeoutMs = TIMEOUT_MS,
): Promise<{
  msg: any;
  status: number;
  sessionId?: string;
  retryAfterSeconds?: number;
}> {
  const h: Record<string, string> = {
    'User-Agent': HEALTH_CHECK_USER_AGENT,
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    'MCP-Protocol-Version': PROTOCOL_VERSION,
    ...headers,
  };
  if (sessionId) h['Mcp-Session-Id'] = sessionId;

  const res = await safeFetch(endpoint, {
    method: 'POST',
    headers: h,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const returnedSession = res.headers.get('mcp-session-id') || sessionId;
  const retryAfterSeconds = parseRetryAfter(res.headers.get('retry-after'));
  const text = await res.text();

  // Checked before any body parsing — confirmed in practice against a real
  // OAuth-protected server (RFC 9728) that its 401 body is valid JSON but not
  // JSON-RPC-shaped (e.g. {"error":"invalid or missing mcp credentials"}),
  // which would otherwise parse "successfully" via extractJsonRpc below and
  // silently skip the throw, masking a healthy auth-required server as a
  // generic "initialize failed".
  if (res.status === 401) {
    const wwwAuthenticate = res.headers.get('www-authenticate');
    if (wwwAuthenticate) throw new HttpStatusError(401, wwwAuthenticate);
  }

  if (!res.ok && !text) {
    throw new HttpStatusError(
      res.status,
      res.headers.get('www-authenticate'),
      '',
      retryAfterSeconds,
    );
  }
  const msg = extractJsonRpc(text, res.headers.get('content-type') || '', id);
  // A non-2xx body like {"error":"forbidden"} parses as JSON but is not a
  // JSON-RPC error (that needs an error *object*). Treating it as one hid the
  // status and body behind a bare "initialize failed", so report them instead.
  if (!res.ok && !isJsonRpcMessage(msg))
    throw new HttpStatusError(
      res.status,
      res.headers.get('www-authenticate'),
      text,
      retryAfterSeconds,
    );
  return {
    msg,
    status: res.status,
    sessionId: returnedSession || undefined,
    retryAfterSeconds,
  };
}

/**
 * Follow tools/list's nextCursor (MCP pagination) on the same session and
 * return the first page's result with every page's tools. The later pages
 * share one TIMEOUT_MS budget, so paging adds at most one timeout to a
 * handshake. A page that fails, times out, repeats a cursor or adds no new
 * tool ends the walk with the pages already read: a partial list is better
 * than reporting a working server as broken, and the next check tries again.
 * nextCursor is left on the result only when the walk stopped early.
 */
async function readRemainingToolPages(
  endpoint: string,
  first: { tools: any[]; nextCursor?: unknown },
  headers: Record<string, string>,
  sessionId?: string,
): Promise<{ result: Record<string, unknown>; pages: number }> {
  const tools = [...first.tools];
  let pages = 1;
  const names = new Set(tools.map((t) => String(t?.name)));
  const seen = new Set<string>();
  const deadline = Date.now() + TIMEOUT_MS;
  let cursor = typeof first.nextCursor === 'string' ? first.nextCursor : '';
  for (let page = 2; cursor && page <= MAX_TOOL_PAGES; page++) {
    const remaining = deadline - Date.now();
    if (seen.has(cursor) || remaining <= 0) break;
    seen.add(cursor);
    const id = page + 1;
    let msg: any;
    try {
      ({ msg } = await rpc(
        endpoint,
        { jsonrpc: '2.0', id, method: 'tools/list', params: { cursor } },
        id,
        headers,
        sessionId,
        remaining,
      ));
    } catch {
      break;
    }
    if (!Array.isArray(msg?.result?.tools)) break;
    const fresh = (msg.result.tools as any[]).filter(
      (t) => !names.has(String(t?.name)),
    );
    if (fresh.length === 0) break;
    for (const t of fresh) names.add(String(t?.name));
    tools.push(...fresh);
    pages++;
    const next = msg.result.nextCursor;
    cursor = typeof next === 'string' ? next : '';
  }
  const { nextCursor: _firstCursor, ...rest } = first;
  return {
    result: cursor
      ? { ...rest, tools, nextCursor: cursor }
      : { ...rest, tools },
    pages,
  };
}

/**
 * Connect to a remote MCP endpoint, run the initialize handshake, and invoke
 * `method` (defaults to tools/list). Returns a normalized result.
 */
export async function callMcpEndpoint(
  url: string,
  opts: {
    headers?: Record<string, string>;
    method?: string;
    params?: unknown;
  } = {},
): Promise<McpResult> {
  const targetUrl = url?.trim() || '';
  if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
    return { ok: false, error: 'Enter a valid http(s) MCP endpoint URL.' };
  }
  if (!isSafeSubmissionUrl(targetUrl)) {
    return { ok: false, error: 'That URL is not a permitted public endpoint.' };
  }

  const headers = opts.headers || {};
  const method = opts.method || 'tools/list';
  // The version this probe speaks; initialize may switch it to one the
  // server says it supports (see protocolVersionToRetry).
  let protocolVersion = PROTOCOL_VERSION;
  const versionHeaders = () => ({
    'MCP-Protocol-Version': protocolVersion,
    ...headers,
  });
  const initialize = () =>
    rpc(
      targetUrl,
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion,
          capabilities: {},
          clientInfo: CLIENT_INFO,
        },
      },
      1,
      versionHeaders(),
    );

  try {
    // 1. initialize
    let init: Awaited<ReturnType<typeof rpc>>;
    try {
      init = await initialize();
      const retryVersion = protocolVersionToRetry(init.msg, protocolVersion);
      if (retryVersion) {
        protocolVersion = retryVersion;
        init = await initialize();
      }
    } catch (e) {
      // A spec-compliant 401 here means "real MCP server, OAuth required" —
      // never try to complete the flow ourselves (out of scope for a health
      // probe, and the whole point is not to fake anonymous success: a
      // server that *does* answer initialize without auth to please health
      // checkers breaks real clients the same way, confirmed independently
      // by other MCP server operators — see the health-cron caller).
      if (
        e instanceof HttpStatusError &&
        e.status === 401 &&
        e.wwwAuthenticate
      ) {
        const match = e.wwwAuthenticate.match(/resource_metadata="([^"]+)"/i);
        return {
          ok: true,
          authRequired: true,
          authResourceMetadataUrl: match?.[1],
        };
      }
      throw e;
    }
    if (!init.msg)
      return {
        ok: false,
        error: 'No JSON-RPC response from the endpoint (is it an MCP server?).',
      };
    if (init.msg.error)
      return {
        ok: false,
        error: errorText(init.msg.error, init.status, 'initialize failed'),
        ...(init.status >= 400 ? { httpStatus: init.status } : {}),
        retryAfterSeconds: init.retryAfterSeconds,
      };
    const serverInfo = init.msg.result?.serverInfo;
    const session = init.sessionId;

    // 2. notifications/initialized (best-effort; ignore transport hiccups)
    try {
      await safeFetch(targetUrl, {
        method: 'POST',
        headers: {
          'User-Agent': HEALTH_CHECK_USER_AGENT,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          'MCP-Protocol-Version': protocolVersion,
          ...(session ? { 'Mcp-Session-Id': session } : {}),
          ...headers,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          method: 'notifications/initialized',
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      /* non-fatal */
    }

    // 3. target method
    const call = await rpc(
      targetUrl,
      { jsonrpc: '2.0', id: 2, method, params: opts.params ?? {} },
      2,
      versionHeaders(),
      session,
    );
    if (!call.msg)
      return { ok: false, error: `No response to ${method}.`, serverInfo };
    if (call.msg.error)
      return {
        ok: false,
        error: errorText(call.msg.error, call.status, `${method} failed`),
        serverInfo,
      };

    let result = call.msg.result;
    let toolPagesRead: number | undefined;
    // A caller that names a cursor (the inspector, paging by hand) gets just
    // that page; otherwise read every page so the stored list is complete.
    if (
      method === 'tools/list' &&
      Array.isArray(result?.tools) &&
      !(opts.params as { cursor?: unknown } | undefined)?.cursor
    ) {
      const paged = await readRemainingToolPages(
        targetUrl,
        result,
        versionHeaders(),
        session,
      );
      result = paged.result;
      toolPagesRead = paged.pages;
    }

    const tools =
      method === 'tools/list' && Array.isArray(result?.tools)
        ? (result.tools as any[]).map((t) => {
            const annotations = toolAnnotations(t.annotations);
            return {
              name: String(t.name),
              description: t.description ? String(t.description) : undefined,
              inputSchema: t.inputSchema,
              ...(annotations ? { annotations } : {}),
            };
          })
        : undefined;

    return {
      ok: true,
      serverInfo,
      tools,
      ...(toolPagesRead != null
        ? {
            toolPagesRead,
            toolsPartial: typeof result?.nextCursor === 'string',
          }
        : {}),
      result,
    };
  } catch (e: any) {
    const msg =
      e?.name === 'TimeoutError'
        ? 'Connection timed out.'
        : e?.message || 'Connection failed.';
    return e instanceof HttpStatusError
      ? {
          ok: false,
          error: msg,
          httpStatus: e.status,
          retryAfterSeconds: e.retryAfterSeconds,
        }
      : { ok: false, error: msg };
  }
}

/**
 * What to store about a tools/list call's paging: the pages read when it
 * stopped with tools left unread, else undefined (the whole list was read).
 */
export function partialScanOf(r: McpResult): PartialToolScan | undefined {
  return r.toolsPartial ? { pagesRead: r.toolPagesRead ?? 1 } : undefined;
}

/**
 * An open endpoint's tools as the servers.tools JSON the health cron writes
 * (name, description, parameters, annotations), or null when it needs auth or listed none.
 * Used at intake and endpoint discovery so pending listings carry their tool
 * names: the brochure check (lib/listingPolicy.ts) reads them, and before
 * this a pending hosted listing had none, so Holos33 passed it. Never throws.
 */
export async function introspectToolsJson(url: string): Promise<string | null> {
  try {
    const r = await callMcpEndpoint(url, { method: 'tools/list' });
    if (!r.ok || !r.tools?.length) return null;
    return JSON.stringify(toToolDefinitions(r.tools));
  } catch {
    return null;
  }
}
