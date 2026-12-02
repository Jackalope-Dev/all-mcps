/**
 * Content of the API reference, shared by /docs/api (HTML) and /docs/api.md
 * (its Markdown twin for agents), so the two never drift apart.
 *
 * Sample responses are real responses from the live API (December 2026),
 * trimmed to a few fields and one item. Field values change with the catalog.
 */

const SITE = 'https://allmcps.com';

export type ApiEndpoint = {
  method: 'GET' | 'POST';
  path: string;
  title: string;
  desc: string;
  example: string;
  /** Trimmed real response, pretty-printed JSON. */
  sample?: string;
};

const json = (v: unknown) => JSON.stringify(v, null, 2);

const SEARCH_SAMPLE = json({
  total: 1,
  query: 'postgres',
  category: null,
  servers: [
    {
      id: 'postgres',
      name: 'postgres',
      description:
        'PostgreSQL MCP — query databases, inspect schemas, explain queries.',
      category: '🗄️ Databases',
      url: 'https://github.com/ofershap/mcp-server-postgres',
      isOfficial: false,
      ownerVerified: false,
      isVerifiedActive: true,
      qualityScore: 51,
      installKind: 'stdio',
      installConfidence: 'high',
      envVars: ['DATABASE_URL'],
      claudeConfigSnippet: {
        mcpServers: {
          postgres: {
            command: 'npx',
            args: ['-y', 'mcp-pg-server'],
            env: { DATABASE_URL: '' },
          },
        },
      },
      detailUrl: `${SITE}/mcp/postgres`,
      markdownUrl: `${SITE}/mcp/postgres.md`,
    },
  ],
  sponsor: null,
});

const SERVER_SAMPLE = json({
  server: {
    id: 'allmcps-server',
    name: 'AllMCPs Server',
    url: 'https://github.com/Jackalope-Dev/allmcps-server',
    category: '🔗 Aggregators',
    isOfficial: true,
    ownerVerified: true,
    healthStatus: 'healthy',
    qualityScore: 84,
    qualityTier: 'Excellent',
    installKind: 'stdio',
    installPackage: 'allmcps-server',
    installConfidence: 'high',
    toolsSource: 'introspected',
    toolsPartial: false,
    configs: [
      {
        client: 'claude-code',
        label: 'Claude Code',
        format: 'shell',
        locations: [],
        snippet:
          'claude mcp add --transport http allmcps-server https://allmcps.com/api/mcp',
        note: 'Run in your terminal, then run /mcp in Claude Code to sign in if the server asks.',
      },
    ],
    detailUrl: `${SITE}/mcp/allmcps-server`,
    markdownUrl: `${SITE}/mcp/allmcps-server.md`,
  },
});

const CATEGORIES_SAMPLE = json({
  success: true,
  count: 54,
  categories: [
    {
      name: '☁️ Cloud Platforms',
      label: 'Cloud Platforms',
      emoji: '☁️',
      slug: 'cloud-platforms',
      group: 'Cloud & Systems',
    },
  ],
});

const HEALTH_SAMPLE = json({
  status: 'ok',
  service: 'AllMCPs API',
  timestamp: '2026-12-02T01:18:52.583Z',
  version: '1.0.0',
});

export const API_ENDPOINTS: ApiEndpoint[] = [
  {
    method: 'GET',
    path: '/api/v1/search',
    title: 'Search servers',
    desc: 'Keyword, semantic and category search over listed servers, ranked toward ones we have seen run. Optional transport=stdio|remote and verified=1 filters. Returns install hints with confidence scores.',
    example: `${SITE}/api/v1/search?q=github&limit=5`,
    sample: SEARCH_SAMPLE,
  },
  {
    method: 'GET',
    path: '/api/v1/servers/{id}',
    title: 'Get server by ID',
    desc: 'Single listing, wrapped in a top-level "server" object: read response.server, not the response itself. It carries the quality score, popularity signals, public metadata, and a configs array with ready-to-paste setup for each MCP client (Claude Desktop, Claude Code, Cursor, VS Code, Windsurf, Cline, Zed, Codex, Gemini CLI, JetBrains, Roo Code, Continue, LM Studio). configs is null when the install is not confirmed. toolsPartial is true (with toolsPagesRead) when our tools/list scan stopped before the end, so tools holds only part of the server\'s list. Pending, rejected and flagged listings return 404.',
    example: `${SITE}/api/v1/servers/github-github-mcp-server`,
    sample: SERVER_SAMPLE,
  },
  {
    method: 'GET',
    path: '/api/v1/mcp/{id}/markdown',
    title: 'Markdown detail',
    desc: 'LLM-friendly Markdown for a listing. Also available via Accept: text/markdown on /mcp/{id}.',
    example: `${SITE}/mcp/github-github-mcp-server.md`,
  },
  {
    method: 'GET',
    path: '/api/v1/health',
    title: 'Service health',
    desc: 'Lightweight health probe for monitors and agents.',
    example: `${SITE}/api/v1/health`,
    sample: HEALTH_SAMPLE,
  },
  {
    method: 'GET',
    path: '/api/badge/{id}',
    title: 'SVG badge',
    desc: 'Dynamic badge for READMEs and docs. Use dofollow links when embedding for reciprocal SEO.',
    example: `${SITE}/api/badge/github-github-mcp-server?style=shield`,
  },
  {
    method: 'POST',
    path: '/api/v1/submit',
    title: 'Agent submission',
    desc: 'Submit a new MCP listing programmatically (requires email). Accepts the same optional enrichment fields as the /api/mcp submit_mcp_server tool (tags, license, authType, pricingModel, maintenanceStatus, compatibleClients, supportUrl, suggested install command/args). Human form is /submit.',
    example: `POST ${SITE}/api/v1/submit`,
  },
  {
    method: 'GET',
    path: '/api/v1/categories',
    title: 'List categories',
    desc: 'Every category AllMCPs accepts, with label, emoji, slug, and group — use to pick a valid "category" value before submitting.',
    example: `${SITE}/api/v1/categories`,
    sample: CATEGORIES_SAMPLE,
  },
  {
    method: 'POST',
    path: '/api/v1/agent/register',
    title: 'Agent registration',
    desc: 'Register an AI agent with email to receive a 6-digit verification code.',
    example: `POST ${SITE}/api/v1/agent/register`,
  },
  {
    method: 'POST',
    path: '/api/v1/agent/register/confirm',
    title: 'Confirm registration & mint Bearer token',
    desc: 'Exchange 6-digit confirmation code for an amcp_... agent Bearer token.',
    example: `POST ${SITE}/api/v1/agent/register/confirm`,
  },
  {
    method: 'POST',
    path: '/api/v1/agent/claim',
    title: 'Claim listing via agent',
    desc: 'Claim an MCP server listing programmatically using DNS TXT record, site badge, or GitHub README proof.',
    example: `POST ${SITE}/api/v1/agent/claim`,
  },
  {
    method: 'POST',
    path: '/api/v1/agent/revoke',
    title: 'Revoke agent token',
    desc: 'Revoke an active agent Bearer token.',
    example: `POST ${SITE}/api/v1/agent/revoke`,
  },
  {
    method: 'POST',
    path: '/api/v1/inspect',
    title: 'Live MCP inspector',
    desc: 'Proxy tools/list (and related methods) against a remote MCP endpoint for debugging.',
    example: `POST ${SITE}/api/v1/inspect`,
  },
  {
    method: 'GET',
    path: '/api/mcp',
    title: 'Remote MCP server',
    desc: "AllMCPs itself as a remote MCP server (protocol 2026-07-28, plus initialize-based 2025-11-25 and earlier): search with transport and verified-only filters, per-client install configs, alternatives, side-by-side comparison, stack recommendations, categories, boosting, and a fully schema'd submit_mcp_server tool (call tools/list for the exact enum values). Also available as the allmcps-server npm package (stdio bridge to this same endpoint).",
    example: `${SITE}/api/mcp`,
  },
];

/** Copyable curl for an endpoint example (GET URL or "POST <url>"). */
export function curlFor(method: string, example: string): string {
  const url = example.replace(/^POST\s+/, '');
  if (method === 'POST') {
    return `curl -X POST "${url}" -H "Content-Type: application/json" -d '{}'`;
  }
  return `curl "${url}"`;
}

/** npm version the setup below was checked against. */
export const MCP_SERVER_PACKAGE_VERSION = '2.2.0';

/** The setup commands, from the allmcps-server README and lib/clientConfigs. */
export const MCP_SERVER_SETUP = {
  claudeCodeLocal:
    'claude mcp add --transport stdio allmcps -- npx -y allmcps-server',
  claudeCodeRemote:
    'claude mcp add --transport http allmcps https://allmcps.com/api/mcp',
  claudeDesktopConfig: json({
    mcpServers: {
      allmcps: {
        command: 'npx',
        args: ['-y', 'allmcps-server'],
      },
    },
  }),
  cli: `npx allmcps-server search postgres      # search the directory
npx allmcps-server categories           # list every category
npx allmcps-server server <id>          # full detail for one listing
npx allmcps-server help                 # usage`,
} as const;

/** /docs/api.md: the same reference as /docs/api, as Markdown. */
export function apiDocsMarkdown(): string {
  const s = MCP_SERVER_SETUP;
  const lines: string[] = [
    '# AllMCPs API Documentation',
    '',
    `> Public, CORS-friendly endpoints for searching MCP servers, embedding badges, and plugging the AllMCPs directory into AI agents. No API key required for read endpoints. HTML version: ${SITE}/docs/api. OpenAPI spec: ${SITE}/api/v1/openapi.json`,
    '',
    '## Quick start',
    '',
    'Search the directory from any HTTP client or agent:',
    '',
    '```bash',
    'curl "https://allmcps.com/api/v1/search?q=postgres&limit=5"',
    '```',
    '',
    '## Use AllMCPs as an MCP server',
    '',
    `The \`allmcps-server\` npm package (version ${MCP_SERVER_PACKAGE_VERSION}, Node.js 18+) runs AllMCPs as a local stdio MCP server. It bridges to the remote endpoint at ${SITE}/api/mcp, so the tool set is always the live one. You can also connect to that endpoint directly. Version 2.0.0 renamed the \`submit_mcp\` tool to \`submit_mcp_server\`.`,
    '',
    '### Claude Code',
    '',
    'Local (stdio), through the npm package:',
    '',
    '```bash',
    s.claudeCodeLocal,
    '```',
    '',
    'Or the remote endpoint, with nothing to install:',
    '',
    '```bash',
    s.claudeCodeRemote,
    '```',
    '',
    'Run `/mcp` inside Claude Code to check the server is connected.',
    '',
    '### Claude Desktop',
    '',
    'Settings → Developer → Edit Config, merge this into `mcpServers` in `claude_desktop_config.json`, then fully quit and reopen Claude Desktop:',
    '',
    '```json',
    s.claudeDesktopConfig,
    '```',
    '',
    'To use the remote endpoint instead, add it in the app: Customize → Connectors → Add custom connector, then paste `https://allmcps.com/api/mcp`.',
    '',
    '### CLI mode',
    '',
    'With a subcommand, the same package is a scriptable CLI over the REST API. Each command prints JSON to stdout:',
    '',
    '```bash',
    s.cli,
    '```',
    '',
    'Tools include `search_mcp_servers`, `get_mcp_install_config`, `get_mcp_alternatives`, `compare_mcp_servers`, `recommend_mcp_stack`, `list_mcp_categories` and `submit_mcp_server`. Call `tools/list` for every tool and its full input schema.',
    '',
    '## Endpoints',
    '',
  ];
  for (const ep of API_ENDPOINTS) {
    lines.push(
      `### ${ep.title}`,
      '',
      `\`${ep.method} ${ep.path}\``,
      '',
      ep.desc,
      '',
      '```bash',
      curlFor(ep.method, ep.example),
      '```',
      '',
    );
    if (ep.sample) {
      lines.push(
        'Example response (trimmed):',
        '',
        '```json',
        ep.sample,
        '```',
        '',
      );
    }
  }
  lines.push(
    '## Category filtering',
    '',
    '`/api/v1/search?category=` accepts the full stored `name` (emoji included), the plain `label`, or the `slug` returned by `/api/v1/categories`. Matching is case-insensitive. A category the directory does not have returns `400` with `{ "error": "unknown_category" }`; an empty `servers` array always means the category has no matching listings.',
    '',
    '## Scoped agent auth',
    '',
    `Read endpoints (search, servers, categories, markdown, health) need no auth. Endpoints that change a listing need a scoped Bearer token from \`POST /api/v1/agent/register\`. A token without the required scope gets \`403 {"error":"insufficient_scope","requiredScope":"...","grantedScopes":[...]}\`. The \`listings:claim\` scope covers \`POST /api/v1/agent/claim\`; any valid token can revoke itself with \`POST /api/v1/agent/revoke\`. Full flow: ${SITE}/auth.md`,
    '',
    '## Versioning & deprecation policy',
    '',
    'The API is URL-versioned (`/api/v1/...`). Fields are added, not removed or repurposed, within a version. A deprecated endpoint carries a `Deprecation: true` header and, once a removal date is set, a `Sunset` header, for at least 90 days before removal. Nothing in v1 is currently deprecated.',
    '',
    '## Agent discovery',
    '',
    `- llms.txt: ${SITE}/llms.txt`,
    `- Full catalog as Markdown: ${SITE}/llms-full.txt`,
    `- Structured catalog: ${SITE}/data.json`,
    `- Per-listing Markdown: ${SITE}/mcp/{id}.md`,
    `- API catalog: ${SITE}/.well-known/api-catalog`,
    '',
  );
  return lines.join('\n');
}
