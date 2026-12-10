import { describe, expect, it } from 'vitest';
import { newListingInstallColumns } from './installColumns';
import { listingNameFor, rankBySignal, selectNewCandidates } from './run';
import type { IngestCandidate } from './sources';

const c = (over: Partial<IngestCandidate>): IngestCandidate => ({
  name: 'Weather MCP',
  url: 'https://github.com/a/weather-mcp',
  description: 'Forecasts',
  source: 'official-registry',
  ...over,
});

describe('selectNewCandidates', () => {
  it('drops anything already on file by URL key or package key', () => {
    const existing = {
      urlKeys: new Set(['github.com/a/weather-mcp']),
      packageKeys: new Set(['npm:@a/maps']),
    };
    const out = selectNewCandidates(
      [
        c({ url: 'https://www.github.com/A/Weather-MCP.git' }),
        c({
          name: 'Maps',
          url: 'https://github.com/other/maps',
          installCommand: 'npx',
          installPackage: '@a/maps',
        }),
        c({ name: 'Tides', url: 'https://github.com/a/tides' }),
      ],
      existing,
    );
    expect(out.alreadyListed).toBe(2);
    expect(out.fresh.map((x) => x.name)).toEqual(['Tides']);
  });

  it('keeps the first of two sources listing the same repo', () => {
    const out = selectNewCandidates(
      [
        c({ source: 'official-registry' }),
        c({ source: 'awesome-list', url: 'https://github.com/a/weather-mcp/' }),
      ],
      { urlKeys: new Set(), packageKeys: new Set() },
    );
    expect(out.fresh).toHaveLength(1);
    expect(out.fresh[0].source).toBe('official-registry');
    expect(out.alreadyListed).toBe(1);
  });

  it('counts floor rejections and unsafe URLs by reason', () => {
    const out = selectNewCandidates(
      [
        c({ url: 'http://localhost:3000' }),
        c({ url: 'https://github.com/a/x', description: '' }),
        c({ url: 'https://github.com/a/demo-mcp' }),
      ],
      { urlKeys: new Set(), packageKeys: new Set() },
    );
    expect(out.fresh).toEqual([]);
    expect(out.belowFloor).toEqual({
      'unsafe url': 1,
      'no description': 1,
      'scaffold or demo name': 1,
    });
  });
});

describe('listingNameFor', () => {
  it('gives a label-only repo a readable name', () => {
    expect(
      listingNameFor(
        c({ name: 'acme/mcp', url: 'https://github.com/acme/mcp' }),
      ),
    ).toBe('Acme MCP');
    expect(listingNameFor(c({ name: 'Weather MCP' }))).toBe('Weather MCP');
  });

  it('keeps an @scope/pkg name the install fallback depends on', () => {
    expect(listingNameFor(c({ name: '@acme/mcp' }))).toBe('@acme/mcp');
    expect(
      listingNameFor(
        c({
          name: '@acme/mcp',
          installCommand: 'npx',
          installPackage: '@acme/mcp',
        }),
      ),
    ).toBe('Acme MCP');
  });
});

describe('newListingInstallColumns', () => {
  const now = new Date('2026-12-01T00:00:00Z');

  it('stores the declared args at high confidence', () => {
    expect(
      newListingInstallColumns(
        c({
          installCommand: 'uvx',
          installPackage: 'weather-mcp',
          installArgs: ['weather-mcp', 'serve'],
        }),
        now,
      ),
    ).toEqual({
      installKind: 'stdio',
      installCommand: 'uvx',
      installArgs: '["weather-mcp","serve"]',
      installPackage: 'weather-mcp',
      installConfidence: 'high',
      installSource: 'registry',
    });
  });

  it('marks an npm hit as our guess, not a declaration', () => {
    expect(
      newListingInstallColumns(
        c({ source: 'npm', installCommand: 'npx', installPackage: '@a/w' }),
        now,
      )?.installSource,
    ).toBe('heuristic');
  });

  it('keeps the bare package default when no args were declared', () => {
    expect(
      newListingInstallColumns(
        c({ installCommand: 'npx', installPackage: '@a/weather' }),
        now,
      )?.installArgs,
    ).toBe('["-y","@a/weather"]');
  });

  it('marks args that need the user’s own values as medium', () => {
    expect(
      newListingInstallColumns(
        c({
          installCommand: 'npx',
          installPackage: '@a/weather',
          installArgs: ['-y', '@a/weather', '--root', '<folder>'],
          installNeedsInput: true,
        }),
        now,
      )?.installConfidence,
    ).toBe('medium');
  });

  it('turns a local HTTP package into a setup step instead of a stdio config', () => {
    const cols = newListingInstallColumns(
      c({
        name: 'Runner MCP',
        url: 'https://github.com/Blacksp1d3r/runner-mcp',
        installCommand: 'uvx',
        installPackage: 'aifordable-runner-mcp',
        installArgs: ['aifordable-runner-mcp', 'serve'],
        localHttp: {
          type: 'streamable-http',
          url: 'http://127.0.0.1:8000/mcp',
          headerNames: ['Authorization'],
          sourceUrl:
            'https://registry.modelcontextprotocol.io/v0.1/servers/io.github.Blacksp1d3r%2Frunner-mcp/versions/latest',
        },
      }),
      now,
    );
    expect(cols).toMatchObject({
      installKind: 'stdio',
      installArgs: '["aifordable-runner-mcp","serve"]',
      // Low keeps it out of every generated config (isUnverifiedInstall).
      installConfidence: 'low',
      installSource: 'registry',
      setupSteps:
        '[{"label":"Start the server","command":"uvx aifordable-runner-mcp serve"}]',
      setupSource: 'extracted',
      setupSourceUrl:
        'https://registry.modelcontextprotocol.io/v0.1/servers/io.github.Blacksp1d3r%2Frunner-mcp/versions/latest',
      setupExtractedAt: now,
    });
    expect(cols && 'setupNote' in cols ? cols.setupNote : null).toBe(
      'Runs as a local Streamable HTTP server, not over stdio. Start it, then add http://127.0.0.1:8000/mcp to your MCP client as a Streamable HTTP server. Your client must send the Authorization header.',
    );
    expect(cols).not.toHaveProperty('remoteEndpointUrl');
  });

  it('quotes placeholder args in the setup command', () => {
    const cols = newListingInstallColumns(
      c({
        installCommand: 'npx',
        installPackage: '@a/weather',
        installArgs: ['-y', '@a/weather', '--root', '<folder>'],
        localHttp: {
          type: 'sse',
          url: null,
          headerNames: [],
          sourceUrl: null,
        },
      }),
      now,
    );
    expect(cols && 'setupSteps' in cols ? cols.setupSteps : null).toBe(
      `[{"label":"Start the server","command":"npx -y @a/weather --root '<folder>'"}]`,
    );
  });
});

describe('rankBySignal', () => {
  const c = (name: string, extra: Partial<IngestCandidate> = {}) =>
    ({
      name,
      url: `https://example.com/${name}`,
      description: 'x',
      source: 'official-registry',
      ...extra,
    }) as IngestCandidate;

  it('puts usable listings first and keeps source order among equals', () => {
    const ranked = rankBySignal([
      c('bare-a'),
      c('starred', { url: 'https://github.com/o/starred', githubStars: 500 }),
      c('hosted', { remoteEndpointUrl: 'https://mcp.example.com/mcp' }),
      c('bare-b'),
      c('package', { installPackage: 'pkg' }),
    ]).map((x) => x.name);
    expect(ranked).toEqual([
      'hosted',
      'starred',
      'package',
      'bare-a',
      'bare-b',
    ]);
  });
});
