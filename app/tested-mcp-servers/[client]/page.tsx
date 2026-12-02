import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArticleLayout } from '@/components/content/ArticleLayout';
import type { TocItem } from '@/components/ui/TableOfContents';
import { serverConfigKey } from '@/lib/clientConfigs';
import { getDirectoryNumbers } from '@/lib/directoryAlternatives';
import { serializeJsonLd } from '@/lib/jsonLd';
import {
  getSandboxTestedServers,
  testedServerConfig,
} from '@/lib/sandboxTested';
import { STATIC_PAGE_LASTMOD } from '@/lib/sitemapHelpers';
import {
  TESTED_CLIENTS,
  type TestedClient,
  testedClientPath,
} from '@/lib/testedClients';

// Live sandbox results (lib/sandboxTested.ts, edge-cached). D1 is not
// reachable at build, so a prerender would bake in an empty list.
export const dynamic = 'force-dynamic';

const SITE = 'https://allmcps.com';

function clientFor(slug: string): TestedClient | undefined {
  return TESTED_CLIENTS.find((c) => c.slug === slug);
}

const titleFor = (c: TestedClient) =>
  `Sandbox-Tested MCP Servers for ${c.name}`;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ client: string }>;
}): Promise<Metadata> {
  const c = clientFor((await params).client);
  if (!c) return { title: 'Not Found' };
  const title = titleFor(c);
  const description = `MCP servers that installed, started and answered tools/list in our sandbox, each with the ${c.snippetLabel} for the exact command we tested.`;
  const url = `${SITE}${testedClientPath(c.slug)}`;
  return {
    title,
    description,
    alternates: { canonical: url },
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
      description,
      url,
    },
    twitter: {
      card: 'summary_large_image',
      title: `${title} | AllMCPs`,
      description,
    },
  };
}

function formatDay(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

export default async function TestedServersPage({
  params,
}: {
  params: Promise<{ client: string }>;
}) {
  const c = clientFor((await params).client);
  if (!c) notFound();

  const [servers, numbers] = await Promise.all([
    getSandboxTestedServers(),
    getDirectoryNumbers(),
  ]);
  const path = testedClientPath(c.slug);
  const url = `${SITE}${path}`;
  const title = titleFor(c);
  const first = servers[0]
    ? testedServerConfig(servers[0], c.slug, serverConfigKey(servers[0].id))
    : undefined;
  const others = TESTED_CLIENTS.filter((o) => o.slug !== c.slug);

  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        name: title,
        url,
        dateModified: STATIC_PAGE_LASTMOD[path],
        isPartOf: { '@type': 'WebSite', name: 'AllMCPs', url: SITE },
        ...(servers.length > 0
          ? {
              mainEntity: {
                '@type': 'ItemList',
                numberOfItems: servers.length,
                itemListElement: servers.map((s, i) => ({
                  '@type': 'ListItem',
                  position: i + 1,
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
            name: 'Clients',
            item: `${SITE}/clients`,
          },
          { '@type': 'ListItem', position: 3, name: title, item: url },
        ],
      },
    ],
  };

  const toc: TocItem[] = [
    { id: 'short-answer', text: 'The short answer' },
    { id: 'how-tested', text: 'How the test works' },
    { id: 'servers', text: 'Servers that passed' },
    { id: 'other-clients', text: 'Other clients' },
  ];

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
      />
      <ArticleLayout
        path={path}
        crumbs={[
          { label: 'Clients', href: '/clients' },
          { label: `Tested servers for ${c.name}` },
        ]}
        title={`MCP servers for ${c.name} that passed a sandbox test`}
        lede={
          <>
            Each server below installed, started and answered the MCP{' '}
            <code>tools/list</code> request in our sandbox. Under each one is
            the {c.snippetLabel} for the exact command we tested.
          </>
        }
        toc={toc}
      >
        <h2 id="short-answer">The short answer</h2>
        {servers.length > 0 ? (
          <p>
            These {servers.length} MCP servers passed our sandbox start test: we
            installed the package in an isolated sandbox, started it, and it
            answered <code>tools/list</code> with its tools. They are the most
            adopted (by GitHub stars, then npm downloads) of the
            {numbers.sandbox.started > 0
              ? ` ${numbers.sandbox.started.toLocaleString('en-US')}`
              : ''}{' '}
            packages that have started in the sandbox, limited to listings that
            install exactly the package we tested. The test does not run inside{' '}
            {c.name}: it shows a server installs and speaks MCP, not that every
            tool works.
          </p>
        ) : (
          <p>
            The list of servers that passed our sandbox start test is not
            available right now. Try again in a few minutes, or use the{' '}
            <Link href="/browse">Tested working filter on browse</Link>.
          </p>
        )}

        <h2 id="how-tested">How the test works</h2>
        <ul>
          <li>
            We run a listing&rsquo;s install command (for example{' '}
            <code>npx -y &lt;package&gt;</code> or{' '}
            <code>uvx &lt;package&gt;</code>) in a fresh E2B sandbox, send the
            MCP <code>initialize</code> and <code>tools/list</code> requests
            over stdio, and record the result.
          </li>
          <li>
            Environment variables the README asks for get placeholder values. A
            server that passed can still need a real API key from you.
          </li>
          <li>
            {c.name} starts a local server by running the same command and
            arguments, so each {c.snippetLabel} below is the tested command in{' '}
            {c.name}&rsquo;s format. The date is when the test last ran.
          </li>
          <li>
            Coverage and results across the whole catalog
            {numbers.sandbox.tried > 0
              ? ` (${numbers.sandbox.tried.toLocaleString('en-US')} stdio packages tried so far)`
              : ''}{' '}
            are on <Link href="/trust">/trust</Link>.
          </li>
        </ul>
        {first?.locations.length ? (
          <p>
            Where the config goes:{' '}
            {first.locations.map((l, i) => (
              <span key={l.os}>
                {i > 0 ? '; ' : ''}
                {l.os}: <code>{l.path}</code>
              </span>
            ))}
            . {first.note}
          </p>
        ) : first ? (
          <p>{first.note}</p>
        ) : null}

        <h2 id="servers">Servers that passed</h2>
        <ol>
          {servers.map((s) => {
            const config = testedServerConfig(s, c.slug, serverConfigKey(s.id));
            return (
              <li key={s.id}>
                <p>
                  <strong>
                    <Link href={`/mcp/${s.id}`}>{s.name}</Link>
                  </strong>
                  {s.description ? <> &mdash; {s.description}</> : null}
                </p>
                <p>
                  <small>
                    Passed on {formatDay(s.checkedAt)}
                    {s.toolCount
                      ? `, ${s.toolCount} ${s.toolCount === 1 ? 'tool' : 'tools'} listed`
                      : ''}
                    .
                  </small>
                </p>
                {config ? (
                  <details>
                    <summary>{c.snippetLabel}</summary>
                    <pre>
                      <code>{config.snippet}</code>
                    </pre>
                  </details>
                ) : null}
              </li>
            );
          })}
        </ol>

        <h2 id="other-clients">Other clients</h2>
        <p>
          The same servers, with the config for:{' '}
          {others.map((o, i) => (
            <span key={o.slug}>
              {i > 0 ? ', ' : ''}
              <Link href={testedClientPath(o.slug)}>{o.name}</Link>
            </span>
          ))}
          . Every listing also has configs for 13 clients, and the{' '}
          <Link href={`/clients/${c.slug}`}>{c.name} setup guide</Link> covers
          installing servers step by step.
        </p>
      </ArticleLayout>
    </>
  );
}
