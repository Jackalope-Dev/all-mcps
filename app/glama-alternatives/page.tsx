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

const PATH = '/glama-alternatives';
const URL = `https://allmcps.com${PATH}`;
const TITLE = 'Glama Alternatives for Finding MCP Servers';
const DESCRIPTION =
  'Glama is the largest MCP server index. When another directory fits better, and where Glama is still the right choice, with a fact-by-fact comparison.';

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
    q: 'What are the alternatives to Glama for MCP servers?',
    a: 'For finding servers: PulseMCP (popularity estimates and official, reference and community labels), the official MCP Registry (canonical package and publisher data), mcp.so (community submissions), and AllMCPs (free, no account, install configs for 13 clients and a sandbox start test). For hosting or a gateway, Glama itself is one of the few directories that offers them.',
  },
  {
    q: 'Is Glama free?',
    a: 'Browsing Glama’s MCP server directory is free and needs no account. Glama also offers MCP hosting, an MCP gateway and a chat workspace as separate products; check its site for their current terms.',
  },
  {
    q: 'Why use a smaller directory than Glama?',
    a: 'A larger index has more long-tail servers, and also more duplicates, forks and abandoned projects. A smaller directory can be quicker when you want a working config for a common job. Use the largest index when you need coverage, and a smaller one when you want to copy a config and move on.',
  },
  {
    q: 'Does AllMCPs test servers like Glama does?',
    a: 'Both run checks. Glama says it checks licenses, tests whether servers start, and grades repository maintenance. AllMCPs runs a sandbox start test on stdio packages, reads tool lists over live tools/list handshakes, and runs scheduled health checks; current coverage is on allmcps.com/trust. Neither check proves every tool works.',
  },
];

const tocItems: TocItem[] = [
  { id: 'short-answer', text: 'The short answer' },
  { id: 'compared', text: 'Glama and alternatives compared' },
  { id: 'glama-better', text: 'Where Glama is the better choice' },
  { id: 'which-to-use', text: 'Which alternative for which job' },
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

export default async function GlamaAlternativesPage() {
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
            name: 'Glama alternatives',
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
          { label: 'Glama alternatives' },
        ]}
        title="Glama alternatives"
        lede={
          <>
            Other places to find MCP servers, what each one does better, and
            when Glama is still the one to use.
          </>
        }
        toc={tocItems}
      >
        <h2 id="short-answer">The short answer</h2>
        <p>
          Glama is the largest MCP server index (134,406 servers on{' '}
          {FACTS_CHECKED_LABEL}, by{' '}
          <Ext href="https://glama.ai/mcp/servers">its own count</Ext>), and it
          tests whether servers start and grades their maintenance. The main
          alternatives are PulseMCP, for popularity estimates and
          official/community labels; the official MCP Registry, for canonical
          package and publisher data; and AllMCPs, for a free directory with no
          account and copy-paste install configs for 13 clients. If you need
          hosting or a gateway, Glama is the better fit: AllMCPs and PulseMCP
          offer neither.
        </p>

        <h2 id="compared">Glama and alternatives compared</h2>
        <DirectoryComparisonTable
          competitors={['glama', 'pulsemcp', 'smithery']}
          numbers={numbers}
        />

        <h2 id="glama-better">Where Glama is the better choice</h2>
        <ul>
          <li>
            <strong>Coverage.</strong> Glama lists about four times as many
            servers as AllMCPs. For an obscure integration, it is the most
            likely place to have it.
          </li>
          <li>
            <strong>Grades.</strong> Glama shows letter grades for license,
            quality and maintenance on its listings, which makes a long result
            list quicker to scan.
          </li>
          <li>
            <strong>Hosting and a gateway.</strong> If you want a server run for
            you, or one endpoint in front of several servers, Glama offers both.
            Since Smithery&rsquo;s proxy shut down on October 31, 2026 (
            <Link href="/smithery-alternatives">details</Link>), fewer
            directories do.
          </li>
        </ul>

        <h2 id="which-to-use">Which alternative for which job</h2>
        <ul>
          <li>
            <strong>
              &ldquo;Which servers are people using right now?&rdquo;
            </strong>{' '}
            <Ext href="https://www.pulsemcp.com/servers">PulseMCP</Ext> sorts by
            estimated weekly visitors and labels official, reference and
            community servers. New submissions are paused there for now (
            <Link href="/pulsemcp-alternatives">more on PulseMCP</Link>).
          </li>
          <li>
            <strong>&ldquo;Is this the real package?&rdquo;</strong> The{' '}
            <Ext href="https://registry.modelcontextprotocol.io/">
              official MCP Registry
            </Ext>{' '}
            records each server&rsquo;s canonical name, publisher and package.
            It does not rank or test servers.
          </li>
          <li>
            <strong>&ldquo;Give me a config I can paste.&rdquo;</strong> AllMCPs
            shows a config per client on listings with a confirmed install
            command.
          </li>
          <li>
            <strong>
              &ldquo;I want a one-click install of a well-known
              integration.&rdquo;
            </strong>{' '}
            Your client&rsquo;s own catalog (Claude, Cursor, VS Code) is the
            shortest path when the server is in it.
          </li>
        </ul>

        <h2 id="allmcps-fit">Where AllMCPs fits</h2>
        <p>
          This page is published by AllMCPs, so weigh this part accordingly.
        </p>
        <ul>
          <li>
            <strong>Free, no account.</strong> Browsing, install configs, the{' '}
            <Link href="/docs/api">API</Link> and the MCP server need no
            sign-in. Listing a server is free too.
          </li>
          <li>
            <strong>Configs for 13 clients.</strong> Claude Desktop, Claude Code
            (as a <code>claude mcp add</code> command), Cursor, VS Code,
            Windsurf, Cline, Zed, Codex, Gemini CLI, JetBrains, Roo Code,
            Continue and LM Studio. Listings without a confirmed install command
            say so instead of guessing a package name.
          </li>
          <li>
            <strong>Checks with published numbers.</strong>
            {numbers.sandbox.tried > 0 ? (
              <>
                {' '}
                {numbers.sandbox.tried.toLocaleString('en-US')} stdio packages
                have been through a sandbox start test and{' '}
                {numbers.sandbox.started.toLocaleString('en-US')} started;
              </>
            ) : null}{' '}
            {numbers.liveTools != null ? (
              <>
                {numbers.liveTools.toLocaleString('en-US')} listings have a tool
                list read from a live <code>tools/list</code> handshake.{' '}
              </>
            ) : null}
            The method is on <Link href="/trust">/trust</Link>.
          </li>
          <li>
            <strong>Comparisons.</strong> Every listing has an alternatives page
            and a <Link href="/compare">side-by-side compare</Link> view.
          </li>
        </ul>
        <p>
          {catalogSentence(numbers)} Start from{' '}
          <Link href="/browse">browse</Link>, or see{' '}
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
