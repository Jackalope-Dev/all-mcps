import { describe, expect, it } from 'vitest';
import {
  githubRepoToCandidate,
  githubRepoUrlFrom,
  type IngestCandidate,
  ingestRejectReason,
  npmObjectToCandidate,
  parseServerList,
  README_SOURCES,
  registryEntryToCandidate,
} from './sources';

const OFFICIAL = 'io.modelcontextprotocol.registry/official';

describe('parseServerList', () => {
  const awesome = README_SOURCES[0];
  const reference = README_SOURCES[1];

  it('reads only the server section, with sub-headings as categories', () => {
    const md = [
      '## Clients',
      '- [Some Client](https://github.com/a/client) - not a server',
      '## Server Implementations',
      '### 🗄️ Databases',
      '- [Postgres MCP](https://github.com/a/pg-mcp) 🐍 - Query <b>Postgres</b> with `SQL`',
      '- [Awesome Lists](https://github.com/x/awesome-x) - skipped',
      '- [Anchor](#databases)',
      '## Tutorials',
      '- [Guide](https://example.com/guide) - not a server',
    ].join('\n');
    expect(parseServerList(md, awesome)).toEqual([
      {
        name: 'Postgres MCP',
        url: 'https://github.com/a/pg-mcp',
        description: '🐍 - Query Postgres with SQL',
        category: '🗄️ Databases',
        source: 'awesome-list',
      },
    ]);
  });

  it('resolves repo-relative links and skips archived reference servers', () => {
    const md = [
      '## 🌟 Reference Servers',
      '- **[Fetch](src/fetch)** - Web content fetching',
      '### Archived',
      '- **[Old](src/old)** - gone',
    ].join('\n');
    const out = parseServerList(md, reference);
    expect(out.map((c) => c.url)).toEqual([
      'https://github.com/modelcontextprotocol/servers/tree/main/src/fetch',
    ]);
  });
});

describe('registryEntryToCandidate', () => {
  it('skips entries the registry does not consider active and latest', () => {
    const server = {
      name: 'io.github.a/b',
      repository: { url: 'https://github.com/a/b' },
    };
    expect(
      registryEntryToCandidate({
        server,
        _meta: { [OFFICIAL]: { status: 'deleted' } },
      }),
    ).toBeNull();
    expect(
      registryEntryToCandidate({
        server,
        _meta: { [OFFICIAL]: { isLatest: false } },
      }),
    ).toBeNull();
    expect(registryEntryToCandidate({ server: { name: 'x' } })).toBeNull();
  });

  it('replaces a generic leaf name with the GitHub owner/repo', () => {
    const c = registryEntryToCandidate({
      server: {
        name: 'io.github.acme/mcp',
        repository: { url: 'https://github.com/acme/widgets.git' },
      },
    });
    expect(c?.name).toBe('acme/widgets');
  });

  it('carries the declared stdio package and the publisher endpoint', () => {
    const c = registryEntryToCandidate({
      server: {
        name: 'io.github.a/weather',
        title: 'Weather',
        description: 'Forecasts',
        repository: { url: 'https://github.com/a/weather' },
        websiteUrl: 'https://weather.brainscanner.dev',
        packages: [
          {
            registryType: 'pypi',
            identifier: 'weather-mcp',
            transport: { type: 'stdio' },
          },
        ],
        remotes: [
          {
            type: 'streamable-http',
            url: 'https://weather.brainscanner.dev/mcp',
          },
        ],
      },
    });
    expect(c).toMatchObject({
      name: 'Weather',
      installCommand: 'uvx',
      installPackage: 'weather-mcp',
      remoteEndpointUrl: 'https://weather.brainscanner.dev/mcp',
      websiteUrl: 'https://weather.brainscanner.dev',
    });
  });

  it('ignores hosted proxies of someone else’s server', () => {
    const c = registryEntryToCandidate({
      server: {
        name: 'io.github.a/b',
        repository: { url: 'https://github.com/a/b' },
        remotes: [
          {
            type: 'streamable-http',
            url: 'https://server.smithery.ai/@a/b/mcp',
          },
        ],
      },
    });
    expect(c?.remoteEndpointUrl).toBeUndefined();
  });
});

describe('npm candidates', () => {
  it('extracts GitHub repo URLs from npm repository strings', () => {
    expect(githubRepoUrlFrom('git+https://github.com/a/b.git')).toBe(
      'https://github.com/a/b',
    );
    expect(githubRepoUrlFrom('git@github.com:a/b.git')).toBe(
      'https://github.com/a/b',
    );
    expect(githubRepoUrlFrom('https://gitlab.com/a/b')).toBeNull();
  });

  it('needs a GitHub repo and some downloads', () => {
    const pkg = {
      name: 'weather-mcp',
      description: 'Forecasts',
      links: { repository: 'git+https://github.com/a/weather-mcp.git' },
    };
    expect(
      npmObjectToCandidate({ downloads: { monthly: 10 }, package: pkg }),
    ).toBeNull();
    expect(
      npmObjectToCandidate({
        downloads: { monthly: 500 },
        package: { ...pkg, links: {} },
      }),
    ).toBeNull();
    expect(
      npmObjectToCandidate({ downloads: { monthly: 500 }, package: pkg }),
    ).toMatchObject({
      url: 'https://github.com/a/weather-mcp',
      installCommand: 'npx',
      installPackage: 'weather-mcp',
      source: 'npm',
    });
  });
});

describe('githubRepoToCandidate', () => {
  it('applies the star floor and keeps archived/fork for the quality floor', () => {
    const repo = {
      name: 'weather-mcp',
      html_url: 'https://github.com/a/weather-mcp',
      description: 'Forecasts',
      homepage: 'https://weather.brainscanner.dev',
      stargazers_count: 12,
      archived: true,
    };
    expect(githubRepoToCandidate({ ...repo, stargazers_count: 2 })).toBeNull();
    expect(githubRepoToCandidate(repo)).toMatchObject({
      archived: true,
      githubStars: 12,
      websiteUrl: 'https://weather.brainscanner.dev',
      source: 'github-topic',
    });
  });
});

describe('ingestRejectReason', () => {
  const base: IngestCandidate = {
    name: 'Weather MCP',
    url: 'https://github.com/a/weather-mcp',
    description: 'Forecasts for any city',
    source: 'npm',
  };

  it('passes a normal server', () => {
    expect(ingestRejectReason(base)).toBeNull();
  });

  it('rejects missing descriptions, archived repos and starless forks', () => {
    expect(ingestRejectReason({ ...base, description: '  ' })).toBe(
      'no description',
    );
    expect(ingestRejectReason({ ...base, archived: true })).toBe(
      'archived repo',
    );
    expect(ingestRejectReason({ ...base, fork: true, githubStars: 0 })).toBe(
      'fork with no stars',
    );
    expect(
      ingestRejectReason({ ...base, fork: true, githubStars: 3 }),
    ).toBeNull();
  });

  it('rejects adult content at any quality', () => {
    expect(
      ingestRejectReason({
        ...base,
        name: 'Acme Clips',
        url: 'https://brainscanner.dev/mcp',
        description: 'Search adult short-form video: clips and creators.',
        source: 'official-registry',
      }),
    ).toBe('adult content');
  });

  it("rejects the templated network's site boilerplate", () => {
    expect(
      ingestRejectReason({
        ...base,
        name: 'Site',
        url: 'https://brainscanner.dev',
        description:
          "Brainscanner: the site's own MCP server — calculator, enquiry (enquiry = a human handoff, not a purchase)",
        source: 'official-registry',
      }),
    ).toBe('templated site network');
    expect(
      ingestRejectReason({
        ...base,
        description: 'Search the docs site and its own MCP server changelog',
      }),
    ).toBeNull();
  });

  it('rejects scaffold names as whole words only', () => {
    for (const name of [
      'mcp-test',
      'Demo Server',
      'my-first-mcp',
      'mcp template',
    ]) {
      expect(ingestRejectReason({ ...base, name }), name).toBe(
        'scaffold or demo name',
      );
    }
    expect(
      ingestRejectReason({ ...base, url: 'https://github.com/a/mcp-starter' }),
    ).toBe('scaffold or demo name');
    for (const name of [
      'testrail-mcp',
      'Demographics MCP',
      'Templated Docs',
      'Contest Tracker',
    ]) {
      expect(ingestRejectReason({ ...base, name }), name).toBeNull();
    }
  });
});

describe('placeholder URLs from sample configs', () => {
  it('drops a registry websiteUrl and remote that are documentation hosts', () => {
    const c = registryEntryToCandidate({
      server: {
        name: 'io.github.acme/brain-scanner',
        description: 'Scans brains.',
        repository: { url: 'https://github.com/acme/brain-scanner' },
        websiteUrl: 'https://mcp.example.com:8443/mcp',
        remotes: [
          { type: 'streamable-http', url: 'https://mcp.example.com:8443/mcp' },
        ],
      },
    });
    expect(c?.url).toBe('https://github.com/acme/brain-scanner');
    expect(c?.websiteUrl).toBeUndefined();
    expect(c?.remoteEndpointUrl).toBeUndefined();
  });

  it('skips a website-only registry entry whose website is a placeholder', () => {
    expect(
      registryEntryToCandidate({
        server: {
          name: 'io.example/thing',
          description: 'x',
          websiteUrl: 'https://your-server.example.com',
        },
      }),
    ).toBeNull();
  });
});

describe('self-hosted registry remotes', () => {
  it('does not store a localhost remote as the endpoint', () => {
    const c = registryEntryToCandidate({
      server: {
        name: 'io.github.acme/brain-scanner',
        description: 'Scans brains.',
        repository: { url: 'https://github.com/acme/brain-scanner' },
        remotes: [
          { type: 'streamable-http', url: 'http://localhost:8000/mcp' },
        ],
      },
    });
    expect(c?.url).toBe('https://github.com/acme/brain-scanner');
    expect(c?.remoteEndpointUrl).toBeUndefined();
  });
});

describe('registry package arguments and transport', () => {
  const entry = (pkg: Record<string, unknown>) =>
    registryEntryToCandidate({
      server: {
        name: 'io.github.acme/widgets',
        description: 'Widgets.',
        repository: { url: 'https://github.com/acme/widgets' },
        packages: [pkg as never],
      },
    });

  it('appends positional packageArguments after the package', () => {
    const c = entry({
      registryType: 'pypi',
      identifier: 'widgets-mcp',
      runtimeHint: 'uvx',
      packageArguments: [{ type: 'positional', value: 'serve' }],
      transport: { type: 'stdio' },
    });
    expect(c).toMatchObject({
      installCommand: 'uvx',
      installPackage: 'widgets-mcp',
      installArgs: ['widgets-mcp', 'serve'],
    });
    expect(c?.installNeedsInput).toBeUndefined();
    expect(c?.localHttp).toBeUndefined();
  });

  it('writes named arguments as --name value, and leaves optional unset ones out', () => {
    const c = entry({
      registryType: 'npm',
      identifier: '@acme/widgets',
      packageArguments: [
        { type: 'named', name: '--profile', value: 'storefront' },
        { type: 'named', name: '--mcp' },
        { type: 'named', name: '--port', format: 'number' },
        { type: 'named', name: '--path', default: '/mcp' },
        {
          type: 'named',
          name: '--root',
          isRequired: true,
          format: 'filepath',
          valueHint: 'folder',
        },
        {
          type: 'named',
          name: '--token',
          value: 'Bearer {token}',
          variables: { token: { isRequired: true, isSecret: true } },
        },
      ],
    });
    expect(c?.installArgs).toEqual([
      '-y',
      '@acme/widgets',
      '--profile',
      'storefront',
      '--mcp',
      '--root',
      '<folder>',
      '--token',
      'Bearer <token>',
    ]);
    expect(c?.installNeedsInput).toBe(true);
  });

  it('puts runtimeArguments before the package, for the runtime they name', () => {
    expect(
      entry({
        registryType: 'pypi',
        identifier: 'widgets-mcp',
        runtimeHint: 'uvx',
        runtimeArguments: [{ type: 'named', name: '--python', value: '3.12' }],
        packageArguments: [{ type: 'positional', value: 'serve' }],
      })?.installArgs,
    ).toEqual(['--python', '3.12', 'widgets-mcp', 'serve']);

    // `--from pkg cmd` already names the package: it is not repeated.
    expect(
      entry({
        registryType: 'pypi',
        identifier: 'recon-tool',
        runtimeHint: 'uvx',
        runtimeArguments: [
          { type: 'positional', value: '--from' },
          { type: 'positional', value: 'recon-tool' },
          { type: 'positional', value: 'recon' },
        ],
      })?.installArgs,
    ).toEqual(['--from', 'recon-tool', 'recon']);

    // Arguments for a runtime we do not run (python -m …) are dropped, and
    // the command is marked as not exactly the declared one.
    const python = entry({
      registryType: 'pypi',
      identifier: 'memphora',
      runtimeHint: 'python',
      runtimeArguments: [
        { type: 'positional', value: '-m' },
        { type: 'positional', value: 'memphora_mcp.server' },
      ],
    });
    expect(python?.installArgs).toEqual(['memphora']);
    expect(python?.installInexact).toBe(true);

    // A bare word first would make npx run the package `mcp` instead.
    const misplaced = entry({
      registryType: 'npm',
      identifier: '@unpaper/cli',
      runtimeHint: 'npx',
      runtimeArguments: [{ type: 'positional', value: 'mcp' }],
    });
    expect(misplaced?.installArgs).toEqual(['-y', '@unpaper/cli']);
    expect(misplaced?.installInexact).toBe(true);
  });

  it('keeps a local Streamable HTTP package as a local server, never an endpoint', () => {
    // Runner MCP's server.json, Dec 2026.
    const c = entry({
      registryType: 'pypi',
      identifier: 'aifordable-runner-mcp',
      runtimeHint: 'uvx',
      packageArguments: [{ type: 'positional', value: 'serve' }],
      transport: {
        type: 'streamable-http',
        url: 'http://127.0.0.1:8000/mcp',
        headers: [
          {
            name: 'Authorization',
            value: 'Bearer {token}',
            isRequired: true,
            isSecret: true,
          },
        ],
      },
    });
    expect(c).toMatchObject({
      installCommand: 'uvx',
      installPackage: 'aifordable-runner-mcp',
      installArgs: ['aifordable-runner-mcp', 'serve'],
      localHttp: {
        type: 'streamable-http',
        url: 'http://127.0.0.1:8000/mcp',
        headerNames: ['Authorization'],
        sourceUrl:
          'https://registry.modelcontextprotocol.io/v0.1/servers/io.github.acme%2Fwidgets/versions/latest',
      },
    });
    expect(c?.remoteEndpointUrl).toBeUndefined();
  });

  it('prefers a stdio package over a local HTTP one', () => {
    const c = registryEntryToCandidate({
      server: {
        name: 'io.github.acme/widgets',
        repository: { url: 'https://github.com/acme/widgets' },
        packages: [
          {
            registryType: 'npm',
            identifier: '@acme/widgets-http',
            transport: { type: 'sse', url: 'http://localhost:3000/sse' },
          },
          { registryType: 'npm', identifier: '@acme/widgets' },
        ],
      },
    });
    expect(c?.installPackage).toBe('@acme/widgets');
    expect(c?.localHttp).toBeUndefined();
  });
});
