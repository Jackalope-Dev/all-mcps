import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  checkEndpoint,
  discoverRemoteEndpoint,
  endpointCandidates,
  judgeCandidate,
  repoOwnerMatchesSite,
  siteOf,
} from './discoverRemoteEndpoint';

const handshake = JSON.stringify({
  jsonrpc: '2.0',
  id: 1,
  result: {
    protocolVersion: '2025-06-18',
    capabilities: {},
    serverInfo: { name: 'brain-scanner', version: '1.0.0' },
  },
});
const oauthChallenge =
  'Bearer resource_metadata="https://brainscanner.dev/.well-known/oauth-protected-resource/mcp"';

const urls = (c: { url: string }[]) => c.map((x) => x.url);

describe('siteOf', () => {
  it('reduces a host to its registrable site', () => {
    expect(siteOf('www.brainscanner.dev')).toBe('brainscanner.dev');
    expect(siteOf('api.brainscanner.dev')).toBe('brainscanner.dev');
    expect(siteOf('app.brainscanner.co.uk')).toBe('brainscanner.co.uk');
  });

  it('keeps each shared-hosting tenant separate', () => {
    expect(siteOf('brain.vercel.app')).toBe('brain.vercel.app');
    expect(siteOf('other.vercel.app')).not.toBe(siteOf('brain.vercel.app'));
  });
});

describe('repoOwnerMatchesSite', () => {
  it('accepts a site named for the repo owner', () => {
    expect(
      repoOwnerMatchesSite(
        'https://github.com/brainscanner-io/brain-scanner',
        'https://www.brainscanner.io/',
      ),
    ).toBe(true);
  });

  it("rejects a wrapper that points its website at someone else's product", () => {
    expect(
      repoOwnerMatchesSite(
        'https://github.com/someone/acme-mcp',
        'https://acme.com/',
      ),
    ).toBe(false);
  });
});

describe('endpointCandidates', () => {
  it('asks the endpoints the listing names before anything else', () => {
    const c = endpointCandidates({
      url: 'https://brainscanner.dev/',
      stated: ['https://connect.brainscanner.dev/'],
    });
    expect(c[0]).toEqual({
      url: 'https://connect.brainscanner.dev/',
      source: 'stated',
    });
  });

  it('asks a listing URL that is itself an endpoint before the catalog beside it', () => {
    const c = endpointCandidates({
      url: 'https://www.acme.dev/mcp/sanctions',
      websiteUrl: 'https://www.acme.dev/mcp/sanctions',
    });
    expect(c[0]).toEqual({
      url: 'https://www.acme.dev/mcp/sanctions',
      source: 'stated',
    });
    expect(urls(c)).toContain('https://www.acme.dev/mcp');
  });

  it("doesn't treat a code host path or a bare api host as the listing's endpoint", () => {
    expect(endpointCandidates({ url: 'https://github.com/acme/mcp' })).toEqual(
      [],
    );
    expect(
      endpointCandidates({ url: 'https://api.brainscanner.dev/' }).find(
        (c) => c.source === 'stated',
      ),
    ).toBeUndefined();
  });

  it('guesses the usual paths and subdomains on a hosted product site', () => {
    expect(
      urls(endpointCandidates({ url: 'https://www.brainscanner.dev/' })),
    ).toEqual([
      'https://www.brainscanner.dev/mcp',
      'https://www.brainscanner.dev/api/mcp',
      'https://mcp.brainscanner.dev/mcp',
      'https://mcp.brainscanner.dev/',
      'https://api.brainscanner.dev/mcp',
    ]);
  });

  it('puts URLs the listing states ahead of guesses', () => {
    const c = endpointCandidates({
      url: 'https://brainscanner.dev/agents',
      description: 'Connect at https://connect.brainscanner.dev/mcp.',
      pages: [
        {
          url: 'https://brainscanner.dev/agents',
          html: '<a href="https://app.brainscanner.dev/mcp">endpoint</a>',
        },
      ],
    });
    expect(c.slice(0, 2)).toEqual([
      { url: 'https://connect.brainscanner.dev/mcp', source: 'stated' },
      { url: 'https://app.brainscanner.dev/mcp', source: 'linked' },
    ]);
  });

  it('prefers the endpoint over its linked sub-resources', () => {
    const c = endpointCandidates({
      url: 'https://brainscanner.dev/agents',
      pages: [
        {
          url: 'https://brainscanner.dev/agents',
          html: 'Catalog: https://brainscanner.dev/mcp/catalog — connect to https://brainscanner.dev/mcp',
        },
      ],
    });
    expect(c[0]).toEqual({
      url: 'https://brainscanner.dev/mcp',
      source: 'linked',
    });
  });

  it("ignores another site's endpoint linked from the page", () => {
    const c = endpointCandidates({
      url: 'https://brainscanner.dev/',
      pages: [
        {
          url: 'https://brainscanner.dev/',
          html: 'Works with https://mcp.othervendor.com/mcp and docs at https://brainscanner.dev/docs/mcp',
        },
      ],
    });
    expect(urls(c)).not.toContain('https://mcp.othervendor.com/mcp');
    expect(urls(c)).not.toContain('https://brainscanner.dev/docs/mcp');
  });

  it('never guesses on a directory or code host', () => {
    expect(
      endpointCandidates({ url: 'https://smithery.ai/server/brain-scanner' }),
    ).toEqual([]);
    expect(
      endpointCandidates({ url: 'https://github.com/someone/acme-mcp' }),
    ).toEqual([]);
  });

  it('uses a code-host listing website only when the owner is named for it', () => {
    const own = endpointCandidates({
      url: 'https://github.com/brainscanner-io/brain-scanner',
      websiteUrl: 'https://www.brainscanner.io/',
    });
    expect(urls(own)).toContain('https://api.brainscanner.io/mcp');
    const foreign = endpointCandidates({
      url: 'https://github.com/someone/acme-mcp',
      websiteUrl: 'https://acme.com/',
    });
    expect(foreign).toEqual([]);
  });

  it('only guesses paths on a subdomain or shared host', () => {
    expect(
      urls(endpointCandidates({ url: 'https://prices.brainscanner.dev/' })),
    ).toEqual([
      'https://prices.brainscanner.dev/mcp',
      'https://prices.brainscanner.dev/api/mcp',
    ]);
    expect(
      urls(endpointCandidates({ url: 'https://brain.vercel.app/' })),
    ).toEqual([
      'https://brain.vercel.app/mcp',
      'https://brain.vercel.app/api/mcp',
    ]);
  });
});

describe('judgeCandidate', () => {
  it('reads an open server as no auth', () => {
    expect(
      judgeCandidate(
        { status: 200, contentType: 'application/json', body: handshake },
        'guessed',
      ),
    ).toEqual({ match: true, authType: 'none' });
  });

  it('reads an RFC 9728 challenge as OAuth', () => {
    expect(
      judgeCandidate(
        {
          status: 401,
          contentType: 'application/json',
          wwwAuthenticate: oauthChallenge,
          body: '',
        },
        'guessed',
      ),
    ).toEqual({ match: true, authType: 'oauth' });
  });

  it('accepts a plain Bearer challenge as an API key only when stated', () => {
    const facts = {
      status: 401,
      contentType: 'application/json',
      wwwAuthenticate: 'Bearer realm="Brain Scanner API"',
      body: '{"error":"unauthorized"}',
    };
    expect(judgeCandidate(facts, 'stated')).toEqual({
      match: true,
      authType: 'api_key',
    });
    // A guessed /api/mcp behind a product API's auth wall proves nothing.
    expect(judgeCandidate(facts, 'guessed').match).toBe(false);
  });

  it("won't guess a hosting platform's own server onto a listing", () => {
    const facts = {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        result: {
          protocolVersion: '2025-06-18',
          serverInfo: { name: 'storefront-renderer', version: '0.1.0' },
        },
      }),
    };
    expect(judgeCandidate(facts, 'guessed').match).toBe(false);
    expect(judgeCandidate(facts, 'stated').match).toBe(true);
  });

  it('rejects a web page', () => {
    expect(
      judgeCandidate(
        { status: 200, contentType: 'text/html', body: '<html></html>' },
        'stated',
      ).match,
    ).toBe(false);
  });
});

describe('discoverRemoteEndpoint', () => {
  afterEach(() => vi.unstubAllGlobals());

  it("finds the endpoint a GitHub listing's server.json declares", async () => {
    // The repo owner isn't named for the product's site, so nothing is
    // guessed there; only the registry manifest names the endpoint.
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (
          url ===
          'https://raw.githubusercontent.com/jdoe/acme-mcp/HEAD/server.json'
        ) {
          return new Response(
            JSON.stringify({
              remotes: [
                { type: 'streamable-http', url: 'https://mcp.acme.dev/mcp' },
              ],
            }),
          );
        }
        if (init?.method && url === 'https://mcp.acme.dev/mcp') {
          return new Response('{}', {
            status: 401,
            headers: { 'www-authenticate': oauthChallenge },
          });
        }
        return new Response('nope', { status: 404 });
      }),
    );
    await expect(
      discoverRemoteEndpoint({
        url: 'https://github.com/jdoe/acme-mcp',
        websiteUrl: 'https://acme.dev/',
      }),
    ).resolves.toEqual({
      url: 'https://mcp.acme.dev/mcp',
      authType: 'oauth',
      source: 'stated',
    });
  });

  it('returns the best-ranked candidate that answers', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (!init?.method) {
          return new Response('<html>Welcome</html>', {
            headers: { 'content-type': 'text/html' },
          });
        }
        if (url === 'https://api.brainscanner.dev/mcp') {
          return new Response('{}', {
            status: 401,
            headers: {
              'content-type': 'application/json',
              'www-authenticate': oauthChallenge,
            },
          });
        }
        return new Response('<html>Not found</html>', {
          status: 404,
          headers: { 'content-type': 'text/html' },
        });
      }),
    );
    await expect(
      discoverRemoteEndpoint({ url: 'https://brainscanner.dev/' }),
    ).resolves.toEqual({
      url: 'https://api.brainscanner.dev/mcp',
      authType: 'oauth',
      source: 'guessed',
    });
  });

  it('skips a guessed endpoint another listing already owns for the next one', async () => {
    // acme.dev hosts two products: its flagship answers at /mcp, and this
    // listing's own server answers at mcp.acme.dev.
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (!init?.method) {
          return new Response('<html>Welcome</html>', {
            headers: { 'content-type': 'text/html' },
          });
        }
        if (
          url === 'https://acme.dev/mcp' ||
          url === 'https://mcp.acme.dev/mcp'
        ) {
          return new Response(handshake, {
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response('<html>Not found</html>', {
          status: 404,
          headers: { 'content-type': 'text/html' },
        });
      }),
    );
    const asked: string[] = [];
    const isClaimedElsewhere = async (url: string) => {
      asked.push(url);
      return url === 'https://acme.dev/mcp';
    };
    await expect(
      discoverRemoteEndpoint({
        url: 'https://acme.dev/provider-trust',
        isClaimedElsewhere,
      }),
    ).resolves.toEqual({
      url: 'https://mcp.acme.dev/mcp',
      authType: 'none',
      source: 'guessed',
    });
    expect(asked).toContain('https://acme.dev/mcp');
  });

  it('keeps an owned endpoint the description names outright', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) =>
        init?.method
          ? new Response(handshake, {
              headers: { 'content-type': 'application/json' },
            })
          : new Response('<html>Welcome</html>', {
              headers: { 'content-type': 'text/html' },
            }),
      ),
    );
    const isClaimedElsewhere = vi.fn(async () => true);
    await expect(
      discoverRemoteEndpoint({
        url: 'https://acme.dev/',
        description: 'Connect at https://gateway.acme.dev/mcp',
        isClaimedElsewhere,
      }),
    ).resolves.toMatchObject({
      url: 'https://gateway.acme.dev/mcp',
      source: 'stated',
    });
    expect(isClaimedElsewhere).not.toHaveBeenCalled();
  });

  it('returns null when every answering endpoint belongs to another listing', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) =>
        init?.method
          ? new Response(handshake, {
              headers: { 'content-type': 'application/json' },
            })
          : new Response('<html>Welcome</html>', {
              headers: { 'content-type': 'text/html' },
            }),
      ),
    );
    await expect(
      discoverRemoteEndpoint({
        url: 'https://acme.dev/',
        isClaimedElsewhere: async () => true,
      }),
    ).resolves.toBeNull();
  });

  it('returns null when nothing answers, including on network errors', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new Error('getaddrinfo ENOTFOUND')),
    );
    await expect(
      discoverRemoteEndpoint({ url: 'https://brainscanner.dev/' }),
    ).resolves.toBeNull();
  });

  it("finds a server named only in the site's llms.txt", async () => {
    // The homepage links nothing, and no guess reaches `prod-mcp.`.
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (!init?.method && url === 'https://brainscanner.dev/llms.txt') {
          return new Response(
            'Claude Code: `claude mcp add --transport http scan https://prod-mcp.brainscanner.dev/mcp`\nProduction MCP: https://prod-mcp.brainscanner.dev/mcp.',
            { headers: { 'content-type': 'text/plain' } },
          );
        }
        if (!init?.method) {
          return new Response('<html>Welcome</html>', {
            headers: { 'content-type': 'text/html' },
          });
        }
        if (url === 'https://prod-mcp.brainscanner.dev/mcp') {
          return new Response(handshake, {
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response('nope', { status: 404 });
      }),
    );
    await expect(
      discoverRemoteEndpoint({ url: 'https://brainscanner.dev/' }),
    ).resolves.toEqual({
      url: 'https://prod-mcp.brainscanner.dev/mcp',
      authType: 'none',
      source: 'linked',
    });
  });

  it('reads a listing submitted by its markdown guide', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (
          !init?.method &&
          url === 'https://brainscanner.dev/install/agent.md'
        ) {
          return new Response(
            'Connect at https://connect.brainscanner.dev/mcp to start.',
            { headers: { 'content-type': 'text/markdown; charset=utf-8' } },
          );
        }
        if (url === 'https://connect.brainscanner.dev/mcp' && init?.method) {
          return new Response('{}', {
            status: 401,
            headers: { 'www-authenticate': oauthChallenge },
          });
        }
        return new Response('nope', { status: 404 });
      }),
    );
    await expect(
      discoverRemoteEndpoint({
        url: 'https://brainscanner.dev/install/agent.md',
      }),
    ).resolves.toEqual({
      url: 'https://connect.brainscanner.dev/mcp',
      authType: 'oauth',
      source: 'linked',
    });
  });
});

describe('checkEndpoint', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('reads a handshake as live', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(handshake)),
    );
    await expect(
      checkEndpoint('https://mcp.brainscanner.dev/mcp'),
    ).resolves.toEqual({ live: true, authType: 'none' });
  });

  it('reads an open handshake as oauth when the endpoint publishes resource metadata', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === 'https://brainscanner.dev/mcp')
        return new Response(handshake);
      if (
        url === 'https://brainscanner.dev/.well-known/oauth-protected-resource'
      ) {
        return new Response(
          JSON.stringify({
            resource: 'https://brainscanner.dev/mcp',
            authorization_servers: ['https://brainscanner.dev'],
          }),
        );
      }
      return new Response('Not found', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      checkEndpoint('https://brainscanner.dev/mcp'),
    ).resolves.toEqual({ live: true, authType: 'oauth' });
    expect(fetchMock.mock.calls.map((c) => String(c[0]))).toEqual([
      'https://brainscanner.dev/mcp',
      'https://brainscanner.dev/.well-known/oauth-protected-resource/mcp',
      'https://brainscanner.dev/.well-known/oauth-protected-resource',
    ]);
  });

  it('keeps "none" when the metadata names another origin or cannot be read', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) =>
        String(input).includes('/.well-known/')
          ? new Response(
              JSON.stringify({
                resource: 'https://acme.example/mcp',
                authorization_servers: ['https://acme.example'],
              }),
            )
          : new Response(handshake),
      ),
    );
    await expect(
      checkEndpoint('https://brainscanner.dev/mcp'),
    ).resolves.toEqual({ live: true, authType: 'none' });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes('/.well-known/')) {
          throw new Error('Too many subrequests.');
        }
        return new Response(handshake);
      }),
    );
    await expect(
      checkEndpoint('https://brainscanner.dev/mcp'),
    ).resolves.toEqual({ live: true, authType: 'none' });
  });

  it('keeps "none" when the metadata covers the site, not the endpoint', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) =>
        String(input).includes('/.well-known/')
          ? new Response(
              JSON.stringify({
                resource: 'https://brainscanner.dev',
                authorization_servers: ['https://brainscanner.dev'],
              }),
            )
          : new Response(handshake),
      ),
    );
    await expect(
      checkEndpoint('https://brainscanner.dev/api/mcp'),
    ).resolves.toEqual({ live: true, authType: 'none' });
  });

  it('does not follow a metadata redirect to a private host', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/.well-known/')) {
        return new Response(null, {
          status: 302,
          headers: { location: 'http://169.254.169.254/latest/meta-data/' },
        });
      }
      return new Response(handshake);
    });
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      checkEndpoint('https://brainscanner.dev/mcp'),
    ).resolves.toEqual({ live: true, authType: 'none' });
    expect(
      fetchMock.mock.calls.some((c) => String(c[0]).includes('169.254')),
    ).toBe(false);
  });

  it('reads a web page or a 404 as not live', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response('<html>Docs</html>', {
            headers: { 'content-type': 'text/html' },
          }),
      ),
    );
    await expect(
      checkEndpoint('https://brainscanner.dev/mcp'),
    ).resolves.toEqual({ live: false, authType: null });
  });

  it("doesn't call an endpoint dead when it could not be asked", async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValue(new Error('Too many subrequests.'));
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      checkEndpoint('https://mcp.brainscanner.dev/mcp'),
    ).resolves.toEqual({ live: null, authType: null });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('blocked', { status: 403 })),
    );
    await expect(
      checkEndpoint('https://mcp.brainscanner.dev/mcp'),
    ).resolves.toEqual({ live: null, authType: null });
  });

  it('answers on the second try after one failed request', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockRejectedValueOnce(new Error('connection reset'))
        .mockResolvedValueOnce(
          new Response('{}', {
            status: 401,
            headers: { 'www-authenticate': oauthChallenge },
          }),
        ),
    );
    await expect(
      checkEndpoint('https://mcp.brainscanner.dev/mcp'),
    ).resolves.toEqual({ live: true, authType: 'oauth' });
  });
});
