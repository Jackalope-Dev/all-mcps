import type { Metadata } from 'next';
import Link from 'next/link';
import type React from 'react';
import { ArticleLayout } from '@/components/content/ArticleLayout';
import { FaqSection } from '@/components/ui/FaqSection';
import type { TocItem } from '@/components/ui/TableOfContents';
import { getDirectoryNumbers } from '@/lib/directoryAlternatives';
import { serializeJsonLd } from '@/lib/jsonLd';
import { STATIC_PAGE_LASTMOD } from '@/lib/sitemapHelpers';

// The "who AllMCPs is for" numbers are live (lib/siteStats.ts). D1 is not
// reachable at build, so a prerender would bake in the snapshot fallback;
// same reason as /trust.
export const dynamic = 'force-dynamic';

const PATH = '/find-mcp-servers';
const URL = `https://allmcps.com${PATH}`;
const TITLE = 'How to Find MCP Servers: Registries and Directories Compared';
const DESCRIPTION =
  'Where to find MCP servers for Claude, Cursor and other AI agents: the official registry, the reference servers, five directories compared, and a checklist for choosing one.';

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: URL },
  openGraph: {
    images: [
      {
        url: 'https://allmcps.com/og/default.png',
        width: 1200,
        height: 630,
        alt: 'AllMCPs',
      },
    ],
    title: `${TITLE} | AllMCPs`,
    description: DESCRIPTION,
    url: URL,
  },
  twitter: {
    card: 'summary_large_image',
    title: `${TITLE} | AllMCPs`,
    description: DESCRIPTION,
  },
};

const faqs = [
  {
    q: 'What is the best way to find MCP servers for AI agents?',
    a: 'Start from the job, not the server name. If you already know the vendor (GitHub, Stripe, Sentry), check that vendor’s documentation for an official server first. Otherwise search a directory by task: AllMCPs, Glama, PulseMCP, mcp.so and Smithery all index thousands of servers and add signals the raw registry lacks, such as maintenance status, popularity and install snippets. Use the official MCP Registry when you need the canonical package name and publisher for a server you have already picked.',
  },
  {
    q: 'What are the alternatives to browsing GitHub to find MCP servers?',
    a: 'The official MCP Registry (registry.modelcontextprotocol.io) for canonical metadata, directories such as AllMCPs, Glama, PulseMCP, mcp.so and Smithery for search and comparison, and the catalog built into your AI client. The modelcontextprotocol/servers repository on GitHub no longer keeps a list of community servers: it holds a small set of reference implementations and points to the registry for everything else.',
  },
  {
    q: 'Is there an official list of MCP servers?',
    a: 'Yes. The official MCP Registry at registry.modelcontextprotocol.io is the canonical metadata catalog, built in the open by MCP contributors, with a search page and a REST API. It records who publishes a server and where its package lives. It does not rank servers or tell you which one is maintained, which is the gap directories fill.',
  },
  {
    q: 'What should I look for when choosing an MCP server?',
    a: 'Check who publishes it (the vendor itself or a third party), when it was last updated, whether it runs locally over stdio or remotely over HTTP, how it authenticates, how many tools it loads into your context, which of those tools can write or delete, its license, and whether it has known security advisories. Then test it with a client or the MCP Inspector before giving it real credentials.',
  },
  {
    q: 'How do I install an MCP server once I have found one?',
    a: 'Local servers are added to your client’s MCP configuration file as a command (usually npx or uvx) plus arguments; remote servers are added by URL. The exact file and format differ between Claude Desktop, Claude Code, Cursor, Windsurf and VS Code. Each AllMCPs listing shows a ready-to-paste config per client, and the install guide walks through each client step by step.',
  },
  {
    q: 'Are MCP directories safe to install from?',
    a: 'A directory listing is not a security review. Directories, including AllMCPs, index public servers; most do not audit the code. Treat any server like other software that gets real permissions: prefer official or actively maintained servers, read the tool list before enabling it, and use scoped, least-privilege credentials.',
  },
];

const jsonLd = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'TechArticle',
      headline: TITLE,
      name: TITLE,
      description: DESCRIPTION,
      url: URL,
      dateModified: STATIC_PAGE_LASTMOD[PATH],
      publisher: {
        '@type': 'Organization',
        name: 'AllMCPs',
        url: 'https://allmcps.com',
      },
    },
    {
      '@type': 'FAQPage',
      mainEntity: faqs.map((f) => ({
        '@type': 'Question',
        name: f.q,
        acceptedAnswer: { '@type': 'Answer', text: f.a },
      })),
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
          name: 'Guides',
          item: 'https://allmcps.com/guides',
        },
        {
          '@type': 'ListItem',
          position: 3,
          name: 'Find MCP Servers',
          item: URL,
        },
      ],
    },
  ],
};

const tocItems: TocItem[] = [
  { id: 'short-answer', text: 'The short answer' },
  { id: 'three-layers', text: 'Registry, directory, client catalog' },
  { id: 'where-to-look', text: 'Where to look, compared' },
  { id: 'who-allmcps-is-for', text: 'Who AllMCPs is for' },
  { id: 'which-to-use', text: 'Which one to use when' },
  { id: 'choosing', text: 'How to choose a server' },
  { id: 'install', text: 'Installing what you found' },
  { id: 'faq', text: 'FAQ' },
];

function Ext({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

export default async function FindMcpServersPage() {
  const n = await getDirectoryNumbers();
  const fmt = (v: number) => v.toLocaleString('en-US');
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
      />
      <ArticleLayout
        path={PATH}
        crumbs={[
          { label: 'Guides', href: '/guides' },
          { label: 'Find MCP Servers' },
        ]}
        title="How to find MCP servers"
        lede={
          <>
            Where MCP servers are listed, what each place is good for, and how
            to pick a server you can trust with real credentials.
          </>
        }
        toc={tocItems}
      >
        <h2 id="short-answer">The short answer</h2>
        <p>
          There are three kinds of places to find a Model Context Protocol (MCP)
          server: the <strong>official MCP Registry</strong>, independent{' '}
          <strong>directories</strong> (AllMCPs, Glama, PulseMCP, mcp.so,
          Smithery), and the <strong>catalog inside your AI client</strong>. Use
          a directory to search by the job you need done and compare options,
          the registry to confirm a server&rsquo;s canonical package and
          publisher, and your client&rsquo;s catalog when you want a one-click
          install of a well-known integration.
        </p>
        <p>
          If you already know the product you want to connect (GitHub, Stripe,
          Sentry, Notion), check that vendor&rsquo;s own documentation first.
          Many vendors now publish an official server, and it is usually the
          best-maintained option.
        </p>

        <h2 id="three-layers">Registry, directory, client catalog</h2>
        <ul>
          <li>
            <strong>The registry</strong> is the metadata layer. It records a
            standard description of each published server: its name, its
            namespace (tied to a GitHub identity or domain the publisher
            controls), and where its package lives. It is built to be read by
            other software. It does not rank or review anything.
          </li>
          <li>
            <strong>A directory</strong> is built for people (and agents)
            deciding between options: search, categories, popularity and
            maintenance signals, comparisons and install snippets.
          </li>
          <li>
            <strong>A client catalog</strong> is the connector or extension list
            built into an AI application. It is the shortest path to installing
            a mainstream integration, and usually the smallest selection.
          </li>
        </ul>
        <p>
          We cover how these fit together for server authors in{' '}
          <Link href="/blog/mcp-registry-vs-directory-publish-official-registry">
            MCP registry vs MCP directory
          </Link>
          .
        </p>

        <h2 id="where-to-look">Where to look, compared</h2>
        <p>
          Figures and features below are what each site reported about itself at
          the end of November 2026. Counts are not comparable between sites,
          because each one decides differently what counts as a server and how
          to handle duplicates and forks.
        </p>
        <table>
          <thead>
            <tr>
              <th>Source</th>
              <th>What it is</th>
              <th>Best for</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>
                <Ext href="https://registry.modelcontextprotocol.io/">
                  Official MCP Registry
                </Ext>
              </td>
              <td>
                The canonical metadata catalog, built in the open by MCP
                contributors. Search page plus a REST API.
              </td>
              <td>
                Confirming the real package name and publisher of a server;
                programmatic discovery.
              </td>
            </tr>
            <tr>
              <td>
                <Ext href="https://github.com/modelcontextprotocol/servers">
                  modelcontextprotocol/servers
                </Ext>
              </td>
              <td>
                Seven reference implementations (Everything, Fetch, Filesystem,
                Git, Memory, Sequential Thinking, Time). It no longer lists
                community servers and points to the registry instead.
              </td>
              <td>
                Learning how a server is built; a safe first server to try.
              </td>
            </tr>
            <tr>
              <td>
                <Link href="/browse">AllMCPs</Link>
              </td>
              <td>
                Independent directory with search by task, per-client install
                configs, side-by-side comparison and alternatives pages,
                protocol health checks, security advisories, and a free API and
                MCP server for agents.
              </td>
              <td>
                Comparing options for a job and copying a working config for
                your client; letting an agent search the catalog itself.
              </td>
            </tr>
            <tr>
              <td>
                <Ext href="https://glama.ai/mcp/servers">Glama</Ext>
              </td>
              <td>
                The largest index by its own count (about 133,000 servers).
                Letter grades for license, quality and maintenance; sorting by
                usage, downloads and GitHub stars. Also sells a gateway and
                hosting.
              </td>
              <td>
                Exhaustive coverage and long-tail servers; filtering by language
                or hosting type.
              </td>
            </tr>
            <tr>
              <td>
                <Ext href="https://www.pulsemcp.com/servers">PulseMCP</Ext>
              </td>
              <td>
                A daily-updated directory (about 21,500 servers) that labels
                listings as reference, official provider or community and sorts
                by estimated weekly visitors.
              </td>
              <td>
                Seeing what is popular right now; separating official servers
                from community ones.
              </td>
            </tr>
            <tr>
              <td>
                <Ext href="https://mcp.so/">mcp.so</Ext>
              </td>
              <td>
                An independent community directory (about 21,000 servers,
                roughly 1,700 of them remote) that also lists MCP clients.
                Submissions go live after review.
              </td>
              <td>Browsing community submissions and client applications.</td>
            </tr>
            <tr>
              <td>
                <Ext href="https://smithery.ai/">Smithery</Ext>
              </td>
              <td>
                A catalog of MCP servers and toolkits with managed
                authentication, now part of Arcade. Its site says the earlier
                Smithery proxy and managed identity were shut down on 31 October
                2026 (<Link href="/smithery-alternatives">what changed</Link>).
              </td>
              <td>
                Hosted toolkits where sign-in and credentials are handled for
                you.
              </td>
            </tr>
            <tr>
              <td>Your client&rsquo;s catalog</td>
              <td>
                The connector or extension list inside Claude, Cursor, VS Code
                and other clients.
              </td>
              <td>One-click installs of mainstream, vendor-backed servers.</td>
            </tr>
          </tbody>
        </table>

        <h3>What AllMCPs does differently</h3>
        <p>
          This guide is published by AllMCPs, so weigh this part accordingly.
          What we try to do that a raw list does not:
        </p>
        <ul>
          <li>
            <strong>Search by the job.</strong>{' '}
            <Link href="/browse">Search</Link>,{' '}
            <Link href="/categories">categories</Link> and editorial{' '}
            <Link href="/best">best-of pages</Link> start from what you want the
            agent to do.
          </li>
          <li>
            <strong>Show whether a server answers.</strong> Where possible a
            listing is checked against a live <code>tools/list</code> handshake,
            and a subset of local servers get an automated install attempt in a
            sandbox. Coverage is published on <Link href="/trust">/trust</Link>.
            These checks confirm the server responds to the protocol, not that
            every tool behaves correctly.
          </li>
          <li>
            <strong>Keep payment out of ranking.</strong> Paid placements are
            labelled Featured or Sponsored and never change a listing&rsquo;s
            organic order or its Verified status. The rules are on the{' '}
            <Link href="/about">about page</Link>.
          </li>
          <li>
            <strong>Work for agents too.</strong> The catalog is available as{' '}
            <Link href="/docs/api">a REST API</Link>, a remote MCP server at{' '}
            <code>https://allmcps.com/api/mcp</code>, and{' '}
            <a href="/llms.txt">llms.txt</a>, so an assistant can search,
            compare and fetch install configs without scraping.
          </li>
        </ul>
        <p>
          Where others are stronger: Glama indexes far more servers, the
          official registry is the source of truth for publisher identity, and a
          client&rsquo;s own catalog is the easiest install when the server you
          want is in it.
        </p>

        <h2 id="who-allmcps-is-for">Who AllMCPs is for</h2>
        <p>
          AllMCPs is for developers who want to find a server for a job and
          install it themselves in Claude Code, Claude Desktop, Cursor,
          Windsurf, VS Code or another client, and for agents that search the
          catalog through the API or MCP server. The numbers, live:
        </p>
        <ul>
          <li>
            {n.listings != null ? (
              <strong>{fmt(n.listings)} servers listed. </strong>
            ) : null}
            Free to browse, with no account. Listing a server is free too.
          </li>
          {n.sandbox.tried > 0 ? (
            <li>
              <strong>
                {fmt(n.sandbox.tried)} stdio packages sandbox-tested.
              </strong>{' '}
              {fmt(n.sandbox.started)} installed and started. The most adopted
              servers that passed are listed with configs on{' '}
              <Link href="/tested-mcp-servers/windsurf">
                sandbox-tested servers
              </Link>
              .
            </li>
          ) : null}
          {n.verifiedOrOfficial != null ? (
            <li>
              <strong>
                {fmt(n.verifiedOrOfficial)} Verified owner or Official listings.
              </strong>{' '}
              Verified means the owner proved control of the listing; Official
              means the company behind the product publishes it. Neither can be
              bought.
            </li>
          ) : null}
          <li>
            <strong>Configs for 13 clients</strong> on every listing with a
            confirmed install command, including the <code>claude mcp add</code>{' '}
            command for Claude Code.
          </li>
        </ul>
        <p>
          It is not the right pick if you want servers hosted for you or sign-in
          handled for you (AllMCPs does not host or proxy servers), or if you
          need every server that exists (Glama indexes more). How AllMCPs
          compares to each:{' '}
          <Link href="/smithery-alternatives">Smithery alternatives</Link>,{' '}
          <Link href="/glama-alternatives">Glama alternatives</Link> and{' '}
          <Link href="/pulsemcp-alternatives">PulseMCP alternatives</Link>.
        </p>

        <h2 id="which-to-use">Which one to use when</h2>
        <ul>
          <li>
            <strong>&ldquo;I need a server that does X.&rdquo;</strong> Search a
            directory by task, then open two or three candidates side by side.
            On AllMCPs every listing has an alternatives page and a{' '}
            <Link href="/compare">compare view</Link>.
          </li>
          <li>
            <strong>
              &ldquo;I want the official server for a product.&rdquo;
            </strong>{' '}
            Check the vendor&rsquo;s docs, then confirm the package name in the
            official registry. Directories mark official servers, but the vendor
            is the authority.
          </li>
          <li>
            <strong>&ldquo;I want to see everything that exists.&rdquo;</strong>{' '}
            Use the largest indexes (Glama, the official registry API) and
            expect duplicates, forks and abandoned projects.
          </li>
          <li>
            <strong>
              &ldquo;I want my agent to find servers itself.&rdquo;
            </strong>{' '}
            Give it a catalog with an API or MCP endpoint: the official registry
            API, Glama&rsquo;s directory API, or the{' '}
            <Link href="/docs/api">AllMCPs API</Link> and MCP server.
          </li>
          <li>
            <strong>
              &ldquo;I want a set of servers that work together.&rdquo;
            </strong>{' '}
            Start from a workflow: the <Link href="/stack">stack builder</Link>{' '}
            and <Link href="/prompts">agent prompts</Link> group servers by the
            task they complete together.
          </li>
        </ul>

        <h2 id="choosing">How to choose a server once you have candidates</h2>
        <p>
          Finding servers is the easy part. Most searches return several that
          claim to do the same thing. Check these before you install one:
        </p>
        <ol>
          <li>
            <strong>Publisher.</strong> Is it published by the vendor whose
            product it connects to, or by a third party? Official servers are
            not automatically better, but they track API changes.
          </li>
          <li>
            <strong>Maintenance.</strong> Look at the last commit or release and
            at open issues. A server untouched for many months may not support
            the current protocol revision.
          </li>
          <li>
            <strong>Transport.</strong> Local (stdio) servers run on your
            machine and can reach local files; remote (HTTP) servers need no
            install but send your requests to someone else&rsquo;s
            infrastructure. See{' '}
            <Link href="/mcp-transports">MCP transports explained</Link>.
          </li>
          <li>
            <strong>Authentication.</strong> OAuth with scoped access is
            preferable to pasting a long-lived API key into a config file.
          </li>
          <li>
            <strong>Tool count.</strong> Every tool definition is loaded into
            the model&rsquo;s context. A server with dozens of tools you will
            not use costs tokens and accuracy on every request; see{' '}
            <Link href="/blog/mcp-tool-overload-context-budgets">
              tool overload and context budgets
            </Link>
            .
          </li>
          <li>
            <strong>What it can change.</strong> Read the tool list and note
            which tools write, delete, send or pay. Prefer servers that mark
            read-only and destructive tools accurately.
          </li>
          <li>
            <strong>License and advisories.</strong> Confirm the license suits
            your use and check for known vulnerabilities in the package. The{' '}
            <Link href="/mcp-security">security guide</Link> covers what to
            review.
          </li>
          <li>
            <strong>A real test.</strong> Connect it with the MCP Inspector or a
            throwaway client profile before giving it production credentials.
            Our{' '}
            <Link href="/blog/mcp-inspector-remote-server-checklist">
              Inspector acceptance checklist
            </Link>{' '}
            lists what to verify on a remote server, and the{' '}
            <Link href="/blog/remote-mcp-cost-per-task-budget-template">
              cost-per-task template
            </Link>{' '}
            helps estimate what a paid remote server will cost in use.
          </li>
        </ol>

        <h2 id="install">Installing what you found</h2>
        <p>
          Local servers are added to your client&rsquo;s MCP configuration as a
          command and arguments (most often <code>npx</code> or <code>uvx</code>
          ); remote servers are added by URL. The file and format differ per
          client. The <Link href="/guide">install guide</Link> covers the
          general pattern, the <Link href="/clients">client pages</Link> cover
          Claude Desktop, Claude Code, Cursor, Windsurf, VS Code and others, and{' '}
          <Link href="/blog/how-to-install-mcp-servers-in-claude-cursor-windsurf-and-vs-code">
            this walkthrough
          </Link>{' '}
          shows the same server installed in four clients. If a server does not
          show up after install, start with{' '}
          <Link href="/mcp-troubleshooting">troubleshooting</Link>.
        </p>

        <FaqSection
          headingId="faq"
          title="Frequently Asked Questions"
          items={faqs.map((f) => ({ question: f.q, answer: f.a }))}
        />
      </ArticleLayout>
    </>
  );
}
