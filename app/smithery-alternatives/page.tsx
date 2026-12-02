import type { Metadata } from 'next';
import Link from 'next/link';
import type React from 'react';
import { ArticleLayout } from '@/components/content/ArticleLayout';
import { DirectoryComparisonTable } from '@/components/content/DirectoryComparisonTable';
import { FaqSection } from '@/components/ui/FaqSection';
import type { TocItem } from '@/components/ui/TableOfContents';
import {
  FACTS_CHECKED_LABEL,
  getDirectoryNumbers,
} from '@/lib/directoryAlternatives';
import { serializeJsonLd } from '@/lib/jsonLd';
import { STATIC_PAGE_LASTMOD } from '@/lib/sitemapHelpers';

// Live AllMCPs numbers (lib/siteStats.ts). D1 is not reachable at build, so a
// prerender would bake in the snapshot fallback; same reason as /trust.
export const dynamic = 'force-dynamic';

const PATH = '/smithery-alternatives';
const URL = `https://allmcps.com${PATH}`;
const TITLE = 'Smithery Alternatives After the Oct 31 Proxy Shutdown';
const DESCRIPTION =
  'Smithery shut down its MCP proxy on October 31, 2026. What stopped working, how to fix your config, and the directories to use instead, compared.';
const SMITHERY_NOTICE = 'https://smithery.ai/future';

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
    q: 'Is Smithery shutting down?',
    a: 'Not completely. On October 31, 2026 Smithery shut down its MCP proxy and managed identity: server URLs on run.tools and server.smithery.ai, the Smithery API, Connect, Toolbox, accounts, API keys, the CLI and the SDKs stopped working. smithery.ai stays up as a public directory of MCP servers, and Smithery is now part of Arcade.',
  },
  {
    q: 'My MCP config points at a Smithery URL and stopped working. What do I do?',
    a: 'Replace the Smithery URL with the vendor’s own MCP URL, or install the server locally from its package. Find the server in a directory, copy its config for your client, and restart the client. On AllMCPs each listing with a confirmed install command shows the config for 13 clients, including the claude mcp add command for Claude Code.',
  },
  {
    q: 'What is the best free alternative to Smithery?',
    a: 'It depends on what you used Smithery for. To find servers: Glama has the largest index, PulseMCP labels official and community servers, the official MCP Registry has canonical package and publisher data, and AllMCPs is free with no account and gives per-client install configs. To have someone host servers and handle sign-in, look at Arcade (which now owns Smithery) or Glama’s hosting. AllMCPs does not host servers.',
  },
  {
    q: 'Does AllMCPs host MCP servers like Smithery did?',
    a: 'No. AllMCPs is a directory: it lists servers, shows install configs, and runs checks such as a sandbox start test, but it does not host servers or proxy connections. Local servers run on your machine; remote servers are reached at the vendor’s own URL.',
  },
];

const tocItems: TocItem[] = [
  { id: 'short-answer', text: 'The short answer' },
  { id: 'what-changed', text: 'What changed on October 31' },
  { id: 'fix-config', text: 'Fixing a config that used Smithery' },
  { id: 'compared', text: 'Alternatives compared' },
  { id: 'others-better', text: 'Where others are a better fit' },
  { id: 'allmcps-fit', text: 'Where AllMCPs fits' },
  { id: 'faq', text: 'FAQ' },
];

function Ext({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

export default async function SmitheryAlternativesPage() {
  const numbers = await getDirectoryNumbers();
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
        citation: SMITHERY_NOTICE,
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
            name: 'Smithery alternatives',
            item: URL,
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
        path={PATH}
        crumbs={[
          { label: 'Guides', href: '/guides' },
          { label: 'Smithery alternatives' },
        ]}
        title="Smithery alternatives"
        lede={
          <>
            What stopped working when Smithery shut down its proxy, how to fix a
            config that pointed at it, and where to find servers now.
          </>
        }
        toc={tocItems}
      >
        <h2 id="short-answer">The short answer</h2>
        <p>
          Smithery shut down its MCP proxy and managed identity on October 31,
          2026. Server URLs on <code>run.tools</code> and{' '}
          <code>server.smithery.ai</code>, the Smithery CLI and its SDKs stopped
          working. <code>smithery.ai</code> stays up as a public directory, and
          Smithery is now part of Arcade (
          <Ext href={SMITHERY_NOTICE}>Smithery&rsquo;s notice</Ext>). If your
          config used a Smithery URL, switch to the vendor&rsquo;s own MCP URL
          or a local install. To find those, use a directory: Glama (the largest
          index), PulseMCP, the official MCP Registry, or AllMCPs (free, no
          account, install configs for 13 clients). If you want servers hosted
          for you with sign-in handled, look at Arcade or Glama&rsquo;s hosting
          instead. AllMCPs does not host servers.
        </p>

        <h2 id="what-changed">What changed on October 31, 2026</h2>
        <p>
          From <Ext href={SMITHERY_NOTICE}>smithery.ai/future</Ext>, as of{' '}
          {FACTS_CHECKED_LABEL}:
        </p>
        <ul>
          <li>
            <strong>Stopped working:</strong> server URLs on{' '}
            <code>run.tools</code> and <code>server.smithery.ai</code>; the
            Smithery API, Connect and Toolbox; accounts and API keys; the CLI
            and the SDKs.
          </li>
          <li>
            <strong>Still running:</strong> smithery.ai as a public directory of
            MCP servers. For verified servers it shows the direct MCP URL
            instead of a proxied one.
          </li>
          <li>
            <strong>Smithery&rsquo;s advice:</strong> switch to the
            vendor&rsquo;s official MCP URL; for ready-made integrations such as
            Gmail or Slack, it points to Arcade.
          </li>
        </ul>

        <h2 id="fix-config">Fixing a config that used Smithery</h2>
        <ol>
          <li>
            Find the entries in your client config whose URL contains{' '}
            <code>run.tools</code> or <code>server.smithery.ai</code>, or whose
            command starts the server through the Smithery CLI.
          </li>
          <li>
            Look up the same server and check whether its vendor runs an
            official remote endpoint or publishes a package you can run locally.
          </li>
          <li>
            Replace the entry. For a remote server in Claude Code, that is{' '}
            <code>
              claude mcp add --transport http &lt;name&gt; &lt;url&gt;
            </code>
            ; for a local one, the package&rsquo;s <code>npx</code> or{' '}
            <code>uvx</code> command. Each AllMCPs listing with a confirmed
            install shows the exact config for your client.
          </li>
          <li>
            Restart the client and check the tools load. If they don&rsquo;t,
            see <Link href="/mcp-troubleshooting">troubleshooting</Link>.
          </li>
        </ol>
        <p>
          If the server needs an API key or OAuth, you now set that up yourself,
          where Smithery used to hold the credentials. The{' '}
          <Link href="/mcp-security">security guide</Link> covers scoped,
          least-privilege keys.
        </p>

        <h2 id="compared">Smithery alternatives compared</h2>
        <DirectoryComparisonTable
          competitors={['smithery', 'glama', 'pulsemcp']}
          numbers={numbers}
        />
        <p>
          The{' '}
          <Ext href="https://registry.modelcontextprotocol.io/">
            official MCP Registry
          </Ext>{' '}
          is not in the table because it is a metadata catalog rather than a
          directory: it records each server&rsquo;s canonical name, publisher
          and package, and does not rank or test servers. Use it to confirm you
          have the real package.
        </p>

        <h2 id="others-better">Where others are a better fit</h2>
        <ul>
          <li>
            <strong>
              You want servers hosted, with sign-in handled for you.
            </strong>{' '}
            That was Smithery&rsquo;s main job, and AllMCPs does not do it.
            Arcade (which now owns Smithery) offers hosted toolkits, and Glama
            offers MCP hosting and a gateway.
          </li>
          <li>
            <strong>You want the largest possible index.</strong> Glama lists
            about four times as many servers as AllMCPs and also tests whether
            servers start. See{' '}
            <Link href="/glama-alternatives">Glama alternatives</Link> for the
            full comparison.
          </li>
          <li>
            <strong>You want to see what is popular.</strong> PulseMCP sorts by
            estimated weekly visitors and labels official, reference and
            community servers.
          </li>
        </ul>

        <h2 id="allmcps-fit">Where AllMCPs fits</h2>
        <p>
          This page is published by AllMCPs, so weigh this part accordingly.
          AllMCPs is a directory for finding a server and installing it
          yourself:
        </p>
        <ul>
          <li>
            <strong>Free, no account.</strong> Browsing, install configs, the{' '}
            <Link href="/docs/api">API</Link> and the MCP server need no
            sign-in.
          </li>
          <li>
            <strong>Configs you can paste.</strong> Listings with a confirmed
            install command show configs for 13 clients, including the{' '}
            <code>claude mcp add</code> command for Claude Code. Listings
            without a confirmed command say so instead of guessing.
          </li>
          <li>
            <strong>Checks you can read.</strong>
            {numbers.sandbox.tried > 0 ? (
              <>
                {' '}
                {numbers.sandbox.tried.toLocaleString('en-US')} stdio packages
                have been through a sandbox start test, and{' '}
                {numbers.sandbox.started.toLocaleString('en-US')} started.
              </>
            ) : null}{' '}
            The most adopted servers that passed are listed with configs on{' '}
            <Link href="/tested-mcp-servers/windsurf">
              sandbox-tested servers
            </Link>
            . A passed test shows a server installs and answers the protocol,
            not that every tool works.
          </li>
          <li>
            <strong>Remote servers at the vendor&rsquo;s URL.</strong> When a
            listing has a hosted endpoint, the config points straight at it,
            with nothing in between.
          </li>
        </ul>
        <p>
          Start from <Link href="/browse">browse</Link>, or read{' '}
          <Link href="/find-mcp-servers">how to find MCP servers</Link> for the
          wider picture.
        </p>

        <FaqSection
          renderJsonLd={false}
          headingId="faq"
          title="Frequently Asked Questions"
          items={faqs.map((f) => ({ question: f.q, answer: f.a }))}
        />
      </ArticleLayout>
    </>
  );
}
