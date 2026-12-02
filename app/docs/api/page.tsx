import type { Metadata } from 'next';
import Link from 'next/link';
import { ArticleLayout } from '@/components/content/ArticleLayout';
import { CopyCommand } from '@/components/content/CopyCommand';
import { CopyBlock } from '@/components/ui/CopyBlock';
import type { TocItem } from '@/components/ui/TableOfContents';
import {
  API_ENDPOINTS,
  curlFor,
  MCP_SERVER_PACKAGE_VERSION,
  MCP_SERVER_SETUP,
} from '@/lib/apiDocs';
import { serializeJsonLd } from '@/lib/jsonLd';

export const metadata: Metadata = {
  title: 'AllMCPs API Documentation',
  description:
    'Public AllMCPs REST API for searching MCP servers, fetching listing markdown, health checks, and badges. Built for AI agents and developer integrations.',
  alternates: { canonical: 'https://allmcps.com/docs/api' },
  openGraph: {
    images: [
      {
        url: 'https://allmcps.com/og/default.png',
        width: 1200,
        height: 630,
        alt: 'AllMCPs',
      },
    ],
    title: 'AllMCPs API Documentation',
    description:
      'Search MCP servers, fetch markdown docs, and integrate the AllMCPs directory into agents and tools.',
    url: 'https://allmcps.com/docs/api',
    type: 'website',
  },
};

const endpointId = (path: string) =>
  `ep-${path
    .replace(/^\/api\//, '')
    .replace(/[^a-z0-9]+/gi, '-')
    .replace(/-+$/, '')}`;

const TOC: TocItem[] = [
  { id: 'quick-start', text: 'Quick start' },
  { id: 'mcp-server', text: 'Use AllMCPs as an MCP server' },
  { id: 'endpoints', text: 'Endpoints' },
  ...API_ENDPOINTS.map((ep) => ({
    id: endpointId(ep.path),
    text: ep.title,
    level: 3,
  })),
  { id: 'category-filtering', text: 'Category filtering' },
  { id: 'auth', text: 'Scoped agent auth' },
  { id: 'versioning', text: 'Versioning & deprecation' },
  { id: 'discovery', text: 'Agent discovery' },
];

export default function ApiDocsPage() {
  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'TechArticle',
        headline: 'AllMCPs Directory API Documentation',
        description: metadata.description,
        url: 'https://allmcps.com/docs/api',
        author: {
          '@type': 'Organization',
          name: 'AllMCPs',
          url: 'https://allmcps.com',
        },
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          {
            '@type': 'ListItem',
            position: 1,
            name: 'Home',
            item: 'https://allmcps.com',
          },
          {
            '@type': 'ListItem',
            position: 2,
            name: 'Documentation',
            item: 'https://allmcps.com/docs/api',
          },
          {
            '@type': 'ListItem',
            position: 3,
            name: 'API Reference',
            item: 'https://allmcps.com/docs/api',
          },
        ],
      },
    ],
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
      />
      <ArticleLayout
        path="/docs/api"
        crumbs={[{ label: 'Home', href: '/' }, { label: 'API reference' }]}
        title="AllMCPs API Documentation"
        lede={
          <p>
            Public, CORS-friendly endpoints for searching MCP servers, embedding
            badges, and plugging the AllMCPs directory into AI agents. No API
            key required for read endpoints. Also available as the official{' '}
            <code>allmcps-server</code> CLI / MCP server on npm, and as a full{' '}
            <Link href="/api/v1/openapi.json">AllMCPs OpenAPI spec</Link>.
          </p>
        }
        meta={<span>REST · JSON · v1</span>}
        toc={TOC}
        progress={false}
      >
        <div className="api-resources">
          <Link
            href="/api/v1/openapi.json"
            className="btn btn-primary btn-sm"
            target="_blank"
          >
            OpenAPI JSON ↗
          </Link>
          <Link
            href="/llms.txt"
            className="btn btn-ghost btn-sm"
            target="_blank"
          >
            llms.txt ↗
          </Link>
          <Link
            href="/.well-known/api-catalog"
            className="btn btn-ghost btn-sm"
            target="_blank"
          >
            API catalog ↗
          </Link>
          <Link
            href="/.well-known/oauth-protected-resource"
            className="btn btn-ghost btn-sm"
            target="_blank"
          >
            OAuth scopes ↗
          </Link>
          <a
            href="https://www.npmjs.com/package/allmcps-server"
            className="btn btn-ghost btn-sm"
            target="_blank"
            rel="noopener noreferrer"
          >
            allmcps-server CLI on npm ↗
          </a>
        </div>

        <h2 id="quick-start">Quick start</h2>
        <p>Search the directory from any HTTP client or agent:</p>
        <CopyCommand command='curl "https://allmcps.com/api/v1/search?q=postgres&limit=5"' />
        <p>
          The same reference as Markdown, for agents:{' '}
          <a href="/docs/api.md">/docs/api.md</a>.
        </p>

        <h2 id="mcp-server">Use AllMCPs as an MCP server</h2>
        <p>
          The <code>allmcps-server</code> npm package (version{' '}
          {MCP_SERVER_PACKAGE_VERSION}, Node.js 18+) runs AllMCPs as a local
          stdio MCP server. It bridges to the remote endpoint at{' '}
          <code>https://allmcps.com/api/mcp</code>, so the tool set is always
          the live one, and you can also connect to that endpoint directly.
          Version 2.0.0 renamed the <code>submit_mcp</code> tool to{' '}
          <code>submit_mcp_server</code>.
        </p>
        <h3>Claude Code</h3>
        <p>Local (stdio), through the npm package:</p>
        <CopyCommand command={MCP_SERVER_SETUP.claudeCodeLocal} />
        <p>Or the remote endpoint, with nothing to install:</p>
        <CopyCommand command={MCP_SERVER_SETUP.claudeCodeRemote} />
        <p>
          Run <code>/mcp</code> inside Claude Code to check the server is
          connected.
        </p>
        <h3>Claude Desktop</h3>
        <p>
          Settings → Developer → Edit Config, merge this into{' '}
          <code>mcpServers</code> in <code>claude_desktop_config.json</code>,
          then fully quit and reopen Claude Desktop:
        </p>
        <CopyBlock
          code={MCP_SERVER_SETUP.claudeDesktopConfig}
          title="claude_desktop_config.json"
          language="json"
        />
        <p>
          To use the remote endpoint instead, add it in the app: Customize →
          Connectors → Add custom connector, then paste{' '}
          <code>https://allmcps.com/api/mcp</code>.
        </p>
        <h3>CLI mode</h3>
        <p>
          With a subcommand, the same package is a scriptable CLI over the REST
          API. Each command prints JSON to stdout:
        </p>
        <CopyBlock code={MCP_SERVER_SETUP.cli} language="bash" />
        <p>
          Tools include <code>search_mcp_servers</code>,{' '}
          <code>get_mcp_install_config</code>, <code>get_mcp_alternatives</code>
          , <code>compare_mcp_servers</code>, <code>recommend_mcp_stack</code>,{' '}
          <code>list_mcp_categories</code> and <code>submit_mcp_server</code>.
          Call <code>tools/list</code> for every tool and its full input schema.
          Other clients:{' '}
          <Link href="/mcp/allmcps-server">the allmcps-server listing</Link> has
          configs for 13 of them.
        </p>

        <h2 id="endpoints">Endpoints</h2>
        <ul className="api-endpoints">
          {API_ENDPOINTS.map((ep) => {
            const isUrl = ep.example.startsWith('http');
            return (
              <li key={ep.path + ep.method} id={endpointId(ep.path)}>
                <article className="api-endpoint">
                  <div className="api-endpoint-head">
                    <span
                      className={`api-method api-method--${ep.method.toLowerCase()}`}
                    >
                      {ep.method}
                    </span>
                    <code className="api-path">{ep.path}</code>
                  </div>
                  <h3 className="api-endpoint-title">{ep.title}</h3>
                  <p className="api-endpoint-desc">{ep.desc}</p>
                  <CopyCommand command={curlFor(ep.method, ep.example)} />
                  {ep.sample ? (
                    <CopyBlock
                      code={ep.sample}
                      title="Example response (trimmed)"
                      language="json"
                    />
                  ) : null}
                  {isUrl ? (
                    <a
                      href={ep.example}
                      className="api-try"
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Open example ↗
                    </a>
                  ) : null}
                </article>
              </li>
            );
          })}
        </ul>

        <h2 id="category-filtering">Category filtering</h2>
        <p>
          <code>/api/v1/search?category=</code> accepts any of the three forms
          returned by <Link href="/api/v1/categories">/api/v1/categories</Link>{' '}
          — the full stored <code>name</code> (emoji included), the plain{' '}
          <code>label</code>, or the <code>slug</code>. Matching is
          case-insensitive and ignores surrounding whitespace, so all three
          requests below return the same listings, and the response echoes back
          the canonical category it resolved to. Combine it with <code>q=</code>{' '}
          to apply both filters at once.
        </p>
        <CopyBlock
          code={`curl "https://allmcps.com/api/v1/search?category=databases&limit=5"
curl "https://allmcps.com/api/v1/search?category=Databases&limit=5"
curl --get --data-urlencode "category=🗄️ Databases" "https://allmcps.com/api/v1/search?limit=5"

# Both filters: Postgres servers within Databases only
curl "https://allmcps.com/api/v1/search?q=postgres&category=databases"`}
        />
        <p>
          A category the directory doesn&apos;t have returns <code>400</code>{' '}
          with <code>{'{ "error": "unknown_category" }'}</code> — an empty{' '}
          <code>servers</code> array always means &quot;this category has no
          matching listings&quot;, never &quot;that category name was
          wrong&quot;.
        </p>

        <h2 id="auth">Scoped agent auth</h2>
        <p>
          Read endpoints (search, servers, categories, markdown, health) need no
          auth at all. Endpoints that mutate a listing require a scoped Bearer
          token — register via <code>POST /api/v1/agent/register</code>,
          requesting only the scopes you need in an optional <code>scopes</code>{' '}
          array (omit it to receive the full set below). A token used against an
          endpoint it wasn&apos;t granted a scope for gets back{' '}
          <code>
            403 {'{'}
            "error":"insufficient_scope","requiredScope":"...","grantedScopes":[...]
            {'}'}
          </code>{' '}
          — never a silent failure or a downgraded response.
        </p>
        <table>
          <thead>
            <tr>
              <th>Scope</th>
              <th>Grants</th>
              <th>Required by</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>
                <code>listings:claim</code>
              </td>
              <td>
                Claim ownership of an existing listing via DNS TXT, site badge,
                or GitHub README proof. No other write access.
              </td>
              <td>
                <code>POST /api/v1/agent/claim</code>
              </td>
            </tr>
            <tr>
              <td colSpan={3}>
                <code>POST /api/v1/agent/revoke</code> needs a valid (unrevoked)
                Bearer token but no specific scope — any token can always revoke
                itself.
              </td>
            </tr>
          </tbody>
        </table>
        <p>
          Machine-readable copies of this table:{' '}
          <Link href="/.well-known/oauth-protected-resource">
            /.well-known/oauth-protected-resource
          </Link>{' '}
          (<code>scopes_supported</code>), the{' '}
          <code>
            components.securitySchemes.agentBearerAuth.flows.clientCredentials.scopes
          </code>{' '}
          map in the <Link href="/api/v1/openapi.json">OpenAPI spec</Link>, and{' '}
          <a href="/auth.md">/auth.md</a>&apos;s frontmatter, for the full
          registration → claim flow with example requests.
        </p>

        <h2 id="versioning">Versioning &amp; deprecation policy</h2>
        <p>
          The API is URL-versioned (<code>/api/v1/...</code>); fields are added,
          not removed or repurposed, within a version. If an endpoint is ever
          deprecated it will carry a <code>Deprecation: true</code> response
          header and, once a removal date is set, a <code>Sunset</code> header,
          for at least 90 days before removal — announced on the{' '}
          <Link href="/blog">blog</Link>. Nothing in v1 is currently deprecated.
        </p>

        <h2 id="discovery">Agent discovery</h2>
        <ul>
          <li>
            <code>Link</code> response headers on every page point at this docs
            URL, the API catalog, and OAuth metadata.
          </li>
          <li>
            Markdown negotiation: send <code>Accept: text/markdown</code> or
            append <code>?format=md</code> / <code>.md</code> to listing, blog,
            or category URLs.
          </li>
          <li>
            Machine catalog: <Link href="/data.json">/data.json</Link> and{' '}
            <Link href="/llms-full.txt">/llms-full.txt</Link>.
          </li>
        </ul>

        <p className="prose-callout">
          Questions or partnership ideas?{' '}
          <Link href="/contact">Contact us</Link>.
        </p>
      </ArticleLayout>
    </>
  );
}
