import { ArrowRight } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { HUB_PAGE_SIZE, hubPagePath } from '@/lib/categoryPagination';
import {
  CURATED_HUB_KEYS,
  CURATED_HUB_PATHS,
  type CuratedHubKey,
  curatedHubPageCount,
  getCuratedHubLists,
  isCuratedHubIndexable,
} from '@/lib/curatedHubs';
import { serializeJsonLd } from '@/lib/jsonLd';
import { hydrateServersByIds } from '@/lib/servers';
import { STATIC_PAGE_LASTMOD } from '@/lib/sitemapHelpers';
import { ImpressionBeacon } from '../ImpressionTracker';
import { DeferredLink } from '../ui/DeferredLink';
import { FaqSection } from '../ui/FaqSection';
import { HubPagination } from './HubPagination';
import { ServerRow } from './ServerRow';

const SITE = 'https://allmcps.com';

type Faq = { q: string; a: string };

type HubCopy = {
  /** <title> and JSON-LD name. */
  title: string;
  h1: string;
  /** Short name for breadcrumbs and cross-links. */
  crumb: string;
  emoji: string;
  hue: string;
  description: string;
  /** Lead paragraph; `total` is the live count of listings in the hub. */
  lead: (total: number) => string;
  /** The filtered /browse view a person can keep exploring in. */
  browse: { to: string; label: string };
  faq: Faq[];
};

const COPY: Record<CuratedHubKey, HubCopy> = {
  official: {
    title: 'Official MCP Servers',
    h1: 'Official MCP servers',
    crumb: 'Official servers',
    emoji: '🏢',
    hue: 'blue',
    description:
      'MCP servers published by the company behind the product, with the evidence checked by hand. Compare them and copy install configs for Claude, Cursor and more.',
    lead: (total) =>
      `${total.toLocaleString('en-US')} MCP servers published by the company behind the product they connect to. A listing gets the Official label only after we check the evidence, such as the vendor's own GitHub organization or documentation. The label cannot be bought. Ranked by real usage.`,
    browse: {
      to: '/browse?verified=1',
      label: 'Search Verified and Official servers',
    },
    faq: [
      {
        q: 'What makes an MCP server official?',
        a: "On AllMCPs, Official means the company behind the product publishes the server itself. Before a listing gets the label, we check evidence such as the vendor's GitHub organization, its documentation, its registry namespace, or an endpoint on the vendor's own domain. Reference servers from the Model Context Protocol project carry a separate Reference label and are not on this page.",
      },
      {
        q: 'Are official MCP servers safer than community servers?',
        a: 'An official server comes from the vendor that runs the product, so you know who is responsible for it. That is not a security review: AllMCPs does not audit server code. Read the tool list before you enable any server and give it scoped, least-privilege credentials.',
      },
      {
        q: 'Can a listing pay for the Official label?',
        a: 'No. Paid listings are labelled Featured and appear in marked slots. Payment never makes a listing Official or Verified, and it never changes the order on this page.',
      },
      {
        q: 'Why is a vendor missing from this page?',
        a: 'This page lists Official servers that have a full writeup on AllMCPs. Other vendor servers may still be in the directory, so search for the product on the browse page. If you publish an official server that is not labelled yet, contact us with a link to the evidence.',
      },
    ],
  },
  remote: {
    title: 'Remote MCP Servers',
    h1: 'Remote MCP servers',
    crumb: 'Remote servers',
    emoji: '🌐',
    hue: 'teal',
    description:
      'Remote MCP servers you connect to by URL over HTTP, with nothing to install or run locally. Compare hosted servers and copy the config for your client.',
    lead: (total) =>
      `${total.toLocaleString('en-US')} MCP servers with a hosted endpoint, so you connect by URL over HTTP and install nothing on your machine. Each listing has the connection details and a config for your client. Ranked by real usage.`,
    browse: {
      to: '/browse?transport=remote',
      label: 'Search and filter remote servers',
    },
    faq: [
      {
        q: 'What is a remote MCP server?',
        a: 'A remote MCP server runs on infrastructure someone else hosts, and your AI client connects to it by URL using the Streamable HTTP transport or the older SSE transport. A local server runs as a process on your own machine and talks to the client over stdio.',
      },
      {
        q: 'How do I connect to a remote MCP server?',
        a: "Open the server's listing, pick your client and copy the config. For a remote server the config is a URL instead of a command to run. Clients that do not support remote servers directly can usually reach one through a local bridge such as mcp-remote.",
      },
      {
        q: 'Do remote MCP servers need an account or API key?',
        a: "Many do. A remote server usually acts on your account with a service, so it asks you to sign in with OAuth or pass an API key. Check the listing and the vendor's documentation before you connect.",
      },
      {
        q: 'Does AllMCPs check that these endpoints work?',
        a: 'We send an MCP handshake to hosted endpoints on a schedule and record whether they answered. Each listing page shows its latest health status. A passing check shows the endpoint speaks MCP, not that every tool works.',
      },
    ],
  },
  new: {
    title: 'New MCP Servers',
    h1: 'New MCP servers',
    crumb: 'New servers',
    emoji: '🆕',
    hue: 'green',
    description:
      'The newest MCP servers added to AllMCPs that passed our quality bar, newest first, with install configs for Claude, Cursor and other clients.',
    lead: (total) =>
      `The ${total.toLocaleString('en-US')} most recently added MCP servers that have a full writeup and signs of real use, newest first. Each one shows the date it was added to AllMCPs.`,
    browse: { to: '/browse?sort=newest', label: 'See every new listing' },
    faq: [
      {
        q: 'How often is this page updated?',
        a: 'The list refreshes about once an hour. New listings come from public sources such as the official MCP Registry, GitHub repositories and submissions.',
      },
      {
        q: 'Why is a server I just submitted not here?',
        a: 'This page only shows listings that pass the same bar we use for search engines: a full writeup plus signs of real use, such as adoption or a verified run. Newer and smaller listings are still live in the directory and appear when you sort the browse page by newest.',
      },
      {
        q: 'How do I get my MCP server listed?',
        a: 'Submit it on the submit page. Listing is free: you give an email address and we review the submission.',
      },
    ],
  },
};

function pageTitle(copy: HubCopy, page: number): string {
  return page > 1 ? `${copy.title} - Page ${page}` : copy.title;
}

export async function curatedHubMetadata(
  hub: CuratedHubKey,
  page: number,
): Promise<Metadata> {
  const copy = COPY[hub];
  const lists = await getCuratedHubLists();
  const title = pageTitle(copy, page);
  const url = `${SITE}${hubPagePath(CURATED_HUB_PATHS[hub], page)}`;
  return {
    title,
    description: copy.description,
    alternates: { canonical: url },
    // Thin or unavailable hubs, and paginated /page/2+ archives, stay out of
    // the index while letting crawlers follow links to listings.
    ...(page === 1 && isCuratedHubIndexable(hub, lists)
      ? {}
      : { robots: { index: false, follow: true } }),
    openGraph: {
      images: [
        {
          url: 'https://allmcps.com/og/default.png',
          width: 1200,
          height: 630,
          alt: 'AllMCPs',
        },
      ],
      title: `${title} | AllMCPs`,
      description: copy.description,
      url,
    },
    twitter: {
      card: 'summary_large_image',
      title: `${title} | AllMCPs`,
      description: copy.description,
    },
  };
}

function formatAdded(value: unknown): { iso: string; label: string } | null {
  const date = value instanceof Date ? value : new Date(String(value ?? ''));
  if (Number.isNaN(date.getTime())) return null;
  return {
    iso: date.toISOString().slice(0, 10),
    label: date.toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    }),
  };
}

function Crumbs({ items }: { items: { label: string; href?: string }[] }) {
  return (
    <nav aria-label="Breadcrumb">
      <ol className="crumbs">
        <li>
          <Link href="/">Home</Link>
        </li>
        {items.map((item) =>
          item.href ? (
            <li key={item.label}>
              <Link href={item.href}>{item.label}</Link>
            </li>
          ) : (
            <li key={item.label} aria-current="page">
              {item.label}
            </li>
          ),
        )}
      </ol>
    </nav>
  );
}

/**
 * One page of a curated hub. Lists only listings search engines get, in the
 * hub's order; page 2 and later 404 past the last page.
 */
export async function CuratedHubPage({
  hub,
  page,
}: {
  hub: CuratedHubKey;
  page: number;
}) {
  const copy = COPY[hub];
  const base = CURATED_HUB_PATHS[hub];
  const lists = await getCuratedHubLists();
  const pageCount = lists ? curatedHubPageCount(hub, lists) : 1;
  if (page > pageCount) notFound();

  const start = (page - 1) * HUB_PAGE_SIZE;
  const ids = lists?.ids[hub].slice(start, start + HUB_PAGE_SIZE) ?? [];
  const servers = await hydrateServersByIds(ids);
  if (page > 1 && servers.length === 0) notFound();

  const total = lists?.totals[hub] ?? 0;
  const url = `${SITE}${hubPagePath(base, page)}`;
  const title = pageTitle(copy, page);
  const others = CURATED_HUB_KEYS.filter((k) => k !== hub);

  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        name: title,
        description: copy.description,
        url,
        dateModified: STATIC_PAGE_LASTMOD[base],
        isPartOf: { '@type': 'WebSite', name: 'AllMCPs', url: SITE },
        ...(servers.length > 0
          ? {
              mainEntity: {
                '@type': 'ItemList',
                numberOfItems: total,
                itemListElement: servers.map((s, i) => ({
                  '@type': 'ListItem',
                  position: start + i + 1,
                  url: `${SITE}/mcp/${s.id}`,
                  name: s.name,
                })),
              },
            }
          : {}),
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: SITE },
          {
            '@type': 'ListItem',
            position: 2,
            name: copy.title,
            item: `${SITE}${base}`,
          },
          ...(page > 1
            ? [
                {
                  '@type': 'ListItem',
                  position: 3,
                  name: `Page ${page}`,
                  item: url,
                },
              ]
            : []),
        ],
      },
      // The FAQ is on page 1 only, so later pages don't repeat it.
      ...(page === 1
        ? [
            {
              '@type': 'FAQPage',
              mainEntity: copy.faq.map((f) => ({
                '@type': 'Question',
                name: f.q,
                acceptedAnswer: { '@type': 'Answer', text: f.a },
              })),
            },
          ]
        : []),
    ],
  };

  let lead: ReactNode;
  if (servers.length === 0) {
    lead =
      'This list is not available right now. Try again in a few minutes, or search the full directory.';
  } else if (page > 1) {
    lead = (
      <>
        Continued from <Link href={base}>the first page</Link>. Page {page} of{' '}
        {pageCount}.
      </>
    );
  } else {
    lead = copy.lead(total);
  }

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
      />
      <main className="container dir-catpage">
        <Crumbs
          items={
            page > 1
              ? [{ label: copy.crumb, href: base }, { label: `Page ${page}` }]
              : [{ label: copy.crumb }]
          }
        />

        <header className={`dir-hero animate-in hue-${copy.hue}`}>
          <span className="dir-hero-icon" aria-hidden="true">
            {copy.emoji}
          </span>
          <div className="dir-hero-body">
            <h1 className="text-page-title">
              {page > 1 ? `${copy.h1}, page ${page}` : copy.h1}
            </h1>
            <p className="dir-hero-lead">{lead}</p>
            <div className="dir-hero-actions">
              <DeferredLink
                href="/browse"
                to={copy.browse.to}
                className="btn btn-primary btn-md"
              >
                {copy.browse.label}
                <ArrowRight size={15} aria-hidden="true" />
              </DeferredLink>
              {others.map((k) => (
                <Link
                  key={k}
                  href={CURATED_HUB_PATHS[k]}
                  className="btn btn-secondary btn-md"
                >
                  {COPY[k].crumb}
                </Link>
              ))}
            </div>
          </div>
        </header>

        {servers.length > 0 ? (
          <section className="dir-section" aria-labelledby="hub-servers">
            <h2 id="hub-servers" className="sr-only">
              {title}
            </h2>
            <ol className="dir-list dir-list--plain">
              {servers.map((server) => {
                const added =
                  hub === 'new' ? formatAdded(server.createdAt) : null;
                return (
                  <li key={server.id}>
                    {added ? (
                      <p className="dir-added">
                        Added <time dateTime={added.iso}>{added.label}</time>
                      </p>
                    ) : null}
                    <ImpressionBeacon
                      serverId={server.id}
                      surface="category_page"
                    >
                      <ServerRow server={server} />
                    </ImpressionBeacon>
                  </li>
                );
              })}
            </ol>
            <div className="dir-more">
              {total > servers.length ? (
                <span className="dir-more-meta tabular">
                  Showing {start + 1} to {start + servers.length} of{' '}
                  {total.toLocaleString('en-US')}
                </span>
              ) : null}
              <HubPagination
                base={base}
                page={page}
                pageCount={pageCount}
                label={copy.crumb}
              />
            </div>
          </section>
        ) : (
          <div className="dir-empty">
            <div className="dir-empty-actions">
              <Link href="/browse" className="btn btn-secondary btn-sm">
                Browse all servers
              </Link>
            </div>
          </div>
        )}

        {page === 1 ? (
          <section className="dir-section dir-faq">
            <FaqSection
              title={`${copy.h1}: common questions`}
              renderJsonLd={false}
              items={copy.faq.map((f) => ({
                question: f.q,
                answer: <p style={{ margin: 0 }}>{f.a}</p>,
              }))}
            />
          </section>
        ) : null}
      </main>
    </>
  );
}
