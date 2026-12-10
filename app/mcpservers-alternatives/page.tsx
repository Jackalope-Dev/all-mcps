import type { Metadata } from 'next';
import Link from 'next/link';
import type React from 'react';
import { ArticleLayout } from '@/components/content/ArticleLayout';
import { DirectoryComparisonTable } from '@/components/content/DirectoryComparisonTable';
import { FaqSection } from '@/components/ui/FaqSection';
import type { TocItem } from '@/components/ui/TableOfContents';
import {
  catalogSentence,
  getDirectoryNumbers,
  MCPSERVERS_CHECKED_LABEL,
} from '@/lib/directoryAlternatives';
import { serializeJsonLd } from '@/lib/jsonLd';
import { STATIC_PAGE_LASTMOD } from '@/lib/sitemapHelpers';

// Live AllMCPs numbers (lib/siteStats.ts). D1 is not reachable at build, so a
// prerender would bake in the snapshot fallback; same reason as /trust.
export const dynamic = 'force-dynamic';

const PATH = '/mcpservers-alternatives';
const URL = `https://allmcps.com${PATH}`;
const TITLE = 'mcpservers.org Alternatives: Awesome MCP Servers Compared';
const DESCRIPTION =
  'Alternatives to mcpservers.org (Awesome MCP Servers) compared on listings, install configs, testing and price, and what mcpservers.org itself does best.';
const MCPSERVERS = 'https://mcpservers.org';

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
    q: 'What is mcpservers.org?',
    a: `mcpservers.org, also called Awesome MCP Servers, is a directory of Model Context Protocol servers. On ${MCPSERVERS_CHECKED_LABEL} its homepage description said it lists 26,000+ official and community MCP servers. It also has sections for remote servers, topic guides, Agent Skills and WebMCP.`,
  },
  {
    q: 'What are the main alternatives to mcpservers.org?',
    a: 'Glama is the largest index and tests whether servers start. PulseMCP sorts servers by estimated weekly visitors and labels official, reference and community ones. The official MCP Registry holds canonical package and publisher data. AllMCPs is free with no account and shows install configs for 13 clients on listings with a confirmed install command.',
  },
  {
    q: 'Does it cost money to list a server on mcpservers.org?',
    a: `No. On ${MCPSERVERS_CHECKED_LABEL} its submit page offered a free submission reviewed within 2 weeks, and a $39 Premium Submit reviewed within 24 hours. Listing a server on AllMCPs is free: you submit it with an email address and it goes live after review. An optional $5 Priority Review moves it to the front of the queue.`,
  },
  {
    q: 'Does AllMCPs have official and remote server lists like mcpservers.org?',
    a: 'Yes. AllMCPs has a page of Official servers, published by the company behind the product, and a page of remote servers you connect to by URL. Both list only servers that have a full writeup on AllMCPs.',
  },
];

const tocItems: TocItem[] = [
  { id: 'short-answer', text: 'The short answer' },
  { id: 'compared', text: 'mcpservers.org and alternatives compared' },
  {
    id: 'mcpservers-better',
    text: 'Where mcpservers.org is the better choice',
  },
  { id: 'submitting', text: 'Submitting a server' },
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

export default async function McpServersAlternativesPage() {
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
            name: 'mcpservers.org alternatives',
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
          { label: 'mcpservers.org alternatives' },
        ]}
        title="mcpservers.org alternatives"
        lede={
          <>
            Other places to find MCP servers next to mcpservers.org (Awesome MCP
            Servers), what each one does better, and what mcpservers.org itself
            does best.
          </>
        }
        toc={tocItems}
      >
        <h2 id="short-answer">The short answer</h2>
        <p>
          <Ext href={MCPSERVERS}>mcpservers.org</Ext>, also known as Awesome MCP
          Servers, is a large directory: on {MCPSERVERS_CHECKED_LABEL} its
          homepage description said it lists 26,000+ official and community MCP
          servers. Each server page shows the README, a one-line install command
          and related servers. The main alternatives are Glama, the largest
          index, which also tests whether servers start; PulseMCP, for
          popularity estimates; the official MCP Registry, for canonical package
          and publisher data; and AllMCPs, for a free directory with no account
          and install configs for 13 clients. If you want curated topic guides
          or pages in your own language, mcpservers.org is the better fit.
        </p>

        <h2 id="compared">mcpservers.org and alternatives compared</h2>
        <DirectoryComparisonTable
          competitors={['mcpservers', 'glama', 'pulsemcp']}
          numbers={numbers}
        />

        <h2 id="mcpservers-better">
          Where mcpservers.org is the better choice
        </h2>
        <ul>
          <li>
            <strong>Topic guides.</strong> Its Topics section has 24 curated
            guides, for jobs such as SEO, RAG, databases and browser automation.
            They are a quick way into an area you do not know yet.
          </li>
          <li>
            <strong>More than MCP servers.</strong> It also has sections for
            Agent Skills and WebMCP. AllMCPs lists MCP servers only.
          </li>
          <li>
            <strong>Languages.</strong> Its pages are translated into about 15
            languages. AllMCPs is in English only.
          </li>
        </ul>

        <h2 id="submitting">Submitting a server</h2>
        <p>
          On {MCPSERVERS_CHECKED_LABEL} the mcpservers.org{' '}
          <Ext href="https://mcpservers.org/submit">submit page</Ext> offered
          two routes: a free submission reviewed within 2 weeks, and a $39
          Premium Submit reviewed within 24 hours. It also sells sponsor
          placements, at $399 a month for the sidebar and $2,500 a month for a
          featured spot.
        </p>
        <p>
          On AllMCPs, listing a server is free:{' '}
          <Link href="/submit">submit</Link> it with an email address, no
          account, and it goes live after review. An optional $5 Priority Review
          moves a submission to the front of the queue, and we aim to review
          those within 24 hours. Paid placements are labelled and kept out of
          organic ranking (<Link href="/pricing">pricing</Link>). The official
          MCP Registry is worth publishing to as well, since directories such as
          AllMCPs read from it.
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
            <strong>Configs for 13 clients.</strong> Listings with a confirmed
            install command show a config for each client, including the{' '}
            <code>claude mcp add</code> command. Listings without one say so
            instead of guessing a package name.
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
            The method and current coverage are on{' '}
            <Link href="/trust">/trust</Link>. A passed test shows a server
            installs and answers the protocol, not that every tool works.
          </li>
          <li>
            <strong>Official and remote lists.</strong> See{' '}
            <Link href="/official">official servers</Link> and{' '}
            <Link href="/remote-mcp-servers">remote servers</Link>.
          </li>
          <li>
            <strong>Where we are weaker.</strong> AllMCPs is in English only and
            has no Agent Skills or WebMCP sections.
          </li>
        </ul>
        <p>
          {catalogSentence(numbers)} See also{' '}
          <Link href="/glama-alternatives">Glama alternatives</Link>,{' '}
          <Link href="/pulsemcp-alternatives">PulseMCP alternatives</Link>,{' '}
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
