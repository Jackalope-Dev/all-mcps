import type { Metadata } from 'next';
import Link from 'next/link';
import type React from 'react';
import { ArticleLayout } from '@/components/content/ArticleLayout';
import { DirectoryComparisonTable } from '@/components/content/DirectoryComparisonTable';
import { FaqSection } from '@/components/ui/FaqSection';
import type { TocItem } from '@/components/ui/TableOfContents';
import {
  catalogSentence,
  FACTS_CHECKED_LABEL,
  getDirectoryNumbers,
} from '@/lib/directoryAlternatives';
import { serializeJsonLd } from '@/lib/jsonLd';
import { STATIC_PAGE_LASTMOD } from '@/lib/sitemapHelpers';

// Live AllMCPs numbers (lib/siteStats.ts). D1 is not reachable at build, so a
// prerender would bake in the snapshot fallback; same reason as /trust.
export const dynamic = 'force-dynamic';

const PATH = '/pulsemcp-alternatives';
const URL = `https://allmcps.com${PATH}`;
const TITLE = 'PulseMCP Alternatives With Copy-Paste Install Configs';
const DESCRIPTION =
  'PulseMCP alternatives compared: where to find MCP servers with configs you can paste into Claude, Cursor or Windsurf, and what PulseMCP still does best.';
const PULSEMCP_SERVERS = 'https://www.pulsemcp.com/servers';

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
    q: 'Is there a site like PulseMCP with install configs I can copy?',
    a: 'Yes. AllMCPs shows a config for 13 clients (Claude Desktop, Claude Code, Cursor, VS Code, Windsurf and others) on every listing with a confirmed install command, and says so when it has none. Glama shows setup from each project’s README on its listing pages. On the PulseMCP listings we checked, setup was a link to the server’s server.json file.',
  },
  {
    q: 'Can I still submit a server to PulseMCP?',
    a: 'Not at the moment. On December 1, 2026 PulseMCP’s server directory said new server submissions and listing changes are paused while it reworks how it ingests and manages listings. AllMCPs and Glama accept submissions, and the official MCP Registry accepts publishes from the server’s own namespace.',
  },
  {
    q: 'Is PulseMCP free?',
    a: 'Yes. Browsing PulseMCP needs no account, and its site shows no paid plans. AllMCPs is also free to browse and to list a server on, with optional paid placements that are labelled and kept out of organic ranking.',
  },
  {
    q: 'What does PulseMCP do better than other directories?',
    a: 'It sorts servers by estimated weekly visitors, labels official, reference and community servers, and publishes a newsletter, The Agentic Loop. Its co-founder Tadas Antanavicius is on the MCP Steering Committee and helps maintain the official MCP Registry.',
  },
];

const tocItems: TocItem[] = [
  { id: 'short-answer', text: 'The short answer' },
  { id: 'compared', text: 'PulseMCP and alternatives compared' },
  { id: 'pulsemcp-better', text: 'Where PulseMCP is the better choice' },
  { id: 'configs', text: 'What a copy-paste config looks like' },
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

export default async function PulseMcpAlternativesPage() {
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
            name: 'PulseMCP alternatives',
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
          { label: 'PulseMCP alternatives' },
        ]}
        title="PulseMCP alternatives"
        lede={
          <>
            Where to find MCP servers with a config you can paste into your
            client, and what PulseMCP still does best.
          </>
        }
        toc={tocItems}
      >
        <h2 id="short-answer">The short answer</h2>
        <p>
          PulseMCP lists 21,490 servers, labels official, reference and
          community ones, and sorts them by estimated weekly visitors. As of{' '}
          {FACTS_CHECKED_LABEL}, its{' '}
          <Ext href={PULSEMCP_SERVERS}>server directory</Ext> says new
          submissions and listing changes are paused, and the listings we
          checked link to each server&rsquo;s <code>server.json</code> file
          rather than showing a config per client. If you want a config to
          paste, AllMCPs shows one for 13 clients on every listing with a
          confirmed install command, free and with no account. Glama is the
          largest index and shows setup from each project&rsquo;s README. For
          what is popular this week, PulseMCP is still a good place to look.
        </p>

        <h2 id="compared">PulseMCP and alternatives compared</h2>
        <DirectoryComparisonTable
          competitors={['pulsemcp', 'glama', 'smithery']}
          numbers={numbers}
        />

        <h2 id="pulsemcp-better">Where PulseMCP is the better choice</h2>
        <ul>
          <li>
            <strong>Popularity.</strong> Each listing shows estimated weekly
            visitors, and you can sort by what is most popular this week or this
            month.
          </li>
          <li>
            <strong>Official vs community.</strong> Its reference, official
            provider and community labels make it quick to find the
            vendor&rsquo;s own server.
          </li>
          <li>
            <strong>Close to the protocol.</strong> PulseMCP&rsquo;s co-founder
            Tadas Antanavicius is on the MCP Steering Committee and helps
            maintain the official MCP Registry (
            <Ext href="https://www.pulsemcp.com/about">PulseMCP about page</Ext>
            ). Its newsletter, The Agentic Loop, covers the ecosystem.
          </li>
        </ul>

        <h2 id="configs">What a copy-paste config looks like</h2>
        <p>
          A local server is a command and its arguments. This is the Claude
          Desktop config for the AllMCPs MCP server itself:
        </p>
        <pre>
          <code>{`{
  "mcpServers": {
    "allmcps": {
      "command": "npx",
      "args": ["-y", "allmcps-server"]
    }
  }
}`}</code>
        </pre>
        <p>
          Claude Code takes the same server as one command:{' '}
          <code>
            claude mcp add --transport stdio allmcps -- npx -y allmcps-server
          </code>
          . Each client wants its own shape (Cursor and Windsurf use{' '}
          <code>mcpServers</code>, VS Code uses <code>servers</code> with a{' '}
          <code>type</code>), which is why a per-client config saves time. The{' '}
          <Link href="/clients">client setup guides</Link> cover where each file
          lives.
        </p>

        <h2 id="allmcps-fit">Where AllMCPs fits</h2>
        <p>
          This page is published by AllMCPs, so weigh this part accordingly.
        </p>
        <ul>
          <li>
            <strong>Free, no account.</strong> Browsing, install configs, the{' '}
            <Link href="/docs/api">API</Link> and the MCP server need no
            sign-in.
          </li>
          <li>
            <strong>Open submissions.</strong> Listing a server is free: submit
            it with an email address, no account, and it goes live after review.
            See <Link href="/submit">submit</Link>.
          </li>
          <li>
            <strong>Checks with published numbers.</strong>
            {numbers.sandbox.tried > 0 ? (
              <>
                {' '}
                {numbers.sandbox.tried.toLocaleString('en-US')} stdio packages
                have been through a sandbox start test and{' '}
                {numbers.sandbox.started.toLocaleString('en-US')} started.
              </>
            ) : null}{' '}
            The most adopted servers that passed are listed with configs on{' '}
            <Link href="/tested-mcp-servers/windsurf">
              sandbox-tested servers for Windsurf
            </Link>{' '}
            and other clients. A passed test shows a server installs and answers
            the protocol, not that every tool works.
          </li>
          <li>
            <strong>Where we are weaker.</strong> AllMCPs has no popularity
            estimate like PulseMCP&rsquo;s visitor counts; its ranking uses
            install copies, views, upvotes, GitHub stars and npm downloads.
          </li>
        </ul>
        <p>
          {catalogSentence(numbers)} See also{' '}
          <Link href="/glama-alternatives">Glama alternatives</Link>,{' '}
          <Link href="/smithery-alternatives">Smithery alternatives</Link> and{' '}
          <Link href="/find-mcp-servers">how to find MCP servers</Link>.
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
