import { Activity, Laptop, Server, TrendingUp } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { ArticleLayout } from '@/components/content/ArticleLayout';
import { CopyBlock } from '@/components/ui/CopyBlock';
import { FaqSection } from '@/components/ui/FaqSection';
import { getCatalogCount } from '@/lib/catalogCount';
import { categoryHueClass } from '@/lib/categories';
import { getEcosystemStats } from '@/lib/ecosystemStats';
import { serializeJsonLd } from '@/lib/jsonLd';
import type { Hue } from '@/lib/palette';
import { TESTED_CLIENTS, testedClientPath } from '@/lib/testedClients';
import {
  BarList,
  ColumnChart,
  fmt,
  pct,
  SplitBar,
  StatTile,
  sum,
} from './charts';
import { ShareBar, ShareStat } from './ShareControls';

// Live D1 aggregates — same reason as /trust: D1 is unreachable at build, so
// an ISR prerender would bake in an empty snapshot. lib/ecosystemStats caches
// the result per colo and in R2, so dynamic rendering doesn't mean a scan per hit.
export const dynamic = 'force-dynamic';

const PAGE_URL = 'https://allmcps.com/state-of-mcp';
const TITLE = 'State of MCP: Live Model Context Protocol Ecosystem Statistics';
const DESCRIPTION =
  'Live MCP ecosystem statistics from the AllMCPs index: server count, local vs remote transports, npx vs uvx, auth, licenses, health, and security advisories.';

// The share card itself comes from ./opengraph-image.tsx (live numbers), so
// no `images` here. `twitter` is set explicitly because the root layout's
// twitter title/description would otherwise win on X.
export const metadata: Metadata = {
  title: 'State of MCP: Ecosystem Statistics',
  description: DESCRIPTION,
  alternates: { canonical: PAGE_URL },
  openGraph: {
    title: `${TITLE} | AllMCPs`,
    description: DESCRIPTION,
    url: PAGE_URL,
    type: 'article',
  },
  twitter: {
    card: 'summary_large_image',
    title: `${TITLE} | AllMCPs`,
    description: DESCRIPTION,
  },
};

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

function monthLabel(ym: string): string {
  const [y, m] = ym.split('-');
  const name = MONTHS[Number(m) - 1];
  return name ? `${name} ${y}` : ym;
}

/** One hue per section: its heading dot, chart series and stat tiles. */
const SECTION_HUE = {
  size: 'blue',
  transport: 'teal',
  runners: 'orange',
  auth: 'indigo',
  licenses: 'violet',
  categories: 'pink',
  popularity: 'amber',
  health: 'green',
} as const satisfies Record<string, Hue>;

function Section({
  id,
  title,
  takeaway,
  shareText,
  children,
}: {
  id: keyof typeof SECTION_HUE;
  title: string;
  takeaway: ReactNode;
  shareText: string;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      className={`som-section hue-${SECTION_HUE[id]}`}
      aria-labelledby={`${id}-h`}
    >
      <h2 id={`${id}-h`} className="som-h2">
        {title}
      </h2>
      <p className="som-takeaway">{takeaway}</p>
      <div className="som-card">{children}</div>
      <ShareStat anchor={id} text={shareText} />
    </section>
  );
}

export default async function StateOfMcpPage() {
  const [stats, catalog] = await Promise.all([
    getEcosystemStats(),
    getCatalogCount(),
  ]);

  if (!stats || stats.total === 0) {
    return (
      <main className="page-shell page-shell--default">
        <div className="page-shell-inner">
          <div className="surface page-panel">
            <h1 className="text-page-title">State of MCP</h1>
            <p className="text-lead">
              Statistics are temporarily unavailable. Browse the{' '}
              <Link href="/browse">MCP server directory</Link> in the meantime.
            </p>
          </div>
        </div>
      </main>
    );
  }

  const updated = stats.generatedAt.slice(0, 10);
  // The headline count is the site-wide one (lib/catalogCount.ts), so this
  // page, its share card, the homepage and /trust all print the same number.
  // Shares below stay on stats.total, the set the breakdowns were counted on.
  const listed = catalog?.count ?? stats.total;
  const listedAsOf = (catalog?.asOf ?? stats.generatedAt).slice(0, 10);
  const stdio =
    stats.transport.find((t) => t.label === 'Local (stdio)')?.count ?? 0;
  const remote =
    stats.transport.find((t) => t.label === 'Remote (HTTP)')?.count ?? 0;
  const undetermined = Math.max(0, stats.total - stdio - remote);
  const determined = stdio + remote;
  const healthy = stats.health.find((h) => h.label === 'healthy')?.count ?? 0;
  const runnersTotal = sum(stats.runners);
  const npx = stats.runners.find((r) => r.label === 'npx')?.count ?? 0;
  const uvx = stats.runners.find((r) => r.label === 'uvx')?.count ?? 0;
  const authTotal = sum(stats.auth);
  const needsCreds = stats.auth
    .filter((a) => a.label !== 'none')
    .reduce((a, b) => a + b.count, 0);
  const pricingTotal = sum(stats.pricing);
  const free = stats.pricing.find((p) => p.label === 'free')?.count ?? 0;
  const licenseTotal = sum(stats.licenses);
  const topLicense = stats.licenses[0];
  const topCategory = stats.categories[0];
  const underTen = stats.stars.find((s) => s.label === '0–9')?.count ?? 0;
  const thousandPlus =
    stats.stars.find((s) => s.label === '1,000+')?.count ?? 0;
  const currentMonth = stats.generatedAt.slice(0, 7);
  const lastMonth = stats.monthly[stats.monthly.length - 1];
  const monthIsPartial = lastMonth?.label === currentMonth;

  const localShare = pct(stdio, determined);
  const npxShare = pct(npx, runnersTotal);
  const healthyShare = pct(healthy, stats.total);

  const citation = `AllMCPs. "State of MCP: Model Context Protocol Ecosystem Statistics." Updated ${updated}. ${PAGE_URL} (CC BY 4.0)`;
  const markdownCitation = `[State of MCP: Live Ecosystem Statistics (${fmt(listed)} servers)](${PAGE_URL}) — AllMCPs (updated ${updated})`;
  const htmlCitation = `<a href="${PAGE_URL}">State of MCP: Live Model Context Protocol Ecosystem Statistics</a> (AllMCPs, updated ${updated})`;

  // Every figure in these answers is computed, so they stay true as the index changes.
  const faqs = [
    {
      q: 'How many MCP servers are there?',
      a: `AllMCPs lists ${fmt(listed)} MCP servers as of ${listedAsOf}, with ${fmt(stats.added30d)} added in the last 30 days. The count covers public servers from the official MCP Registry, community server lists and direct submissions, after merging duplicates. Projects already archived when we find them are not imported. A listed repository that is archived later stays listed, because archived repos often still ship a working package, but it ranks lower. Listings our checks flag as dead, broken, not an MCP server or unsafe are left out of the count until the flag clears.`,
    },
    {
      q: 'Are most MCP servers local or remote?',
      a: `Of the ${fmt(determined)} servers whose transport could be determined, ${localShare} run locally over stdio and ${pct(remote, determined)} are remote HTTP endpoints. Local servers are started by the client as a subprocess; remote servers are hosted and reached over Streamable HTTP.`,
    },
    {
      q: 'Are MCP servers mostly JavaScript or Python?',
      a: `Among stdio servers with a known runner, ${npxShare} launch with npx (Node.js packages) and ${pct(uvx, runnersTotal)} with uvx (Python packages). The runner reflects how the server is distributed, which is a close proxy for its implementation language.`,
    },
    {
      q: 'Do MCP servers need API keys?',
      a: `Where authentication could be determined (${fmt(authTotal)} servers), ${pct(needsCreds, authTotal)} require credentials such as an API key or OAuth, and the rest need none. Servers that wrap third-party SaaS APIs almost always need a key; local utilities usually do not.`,
    },
    {
      q: 'How healthy is the MCP ecosystem?',
      a: `${healthyShare} of indexed servers passed their most recent automated health check (repository and endpoint reachability, rechecked continuously). ${fmt(stats.vulnCriticalOrHigh)} of ${fmt(stats.vulnScanned)} scanned install packages have at least one critical or high advisory recorded against some version.`,
    },
  ];

  const datasetJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Dataset',
    name: 'State of MCP — Model Context Protocol ecosystem statistics',
    description: DESCRIPTION,
    url: PAGE_URL,
    dateModified: stats.generatedAt,
    creator: {
      '@type': 'Organization',
      name: 'AllMCPs',
      url: 'https://allmcps.com',
    },
    license: 'https://creativecommons.org/licenses/by/4.0/',
    isAccessibleForFree: true,
    variableMeasured: [
      'Active MCP servers',
      'Transport (stdio vs remote)',
      'Package runner',
      'Authentication type',
      'License',
      'Health status',
      'Security advisories',
    ],
  };
  const breadcrumbJsonLd = {
    '@context': 'https://schema.org',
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
        name: 'State of MCP',
        item: PAGE_URL,
      },
    ],
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(datasetJsonLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: serializeJsonLd(breadcrumbJsonLd),
        }}
      />

      <ArticleLayout
        path="/state-of-mcp"
        crumbs={[
          { label: 'Guides', href: '/guides' },
          { label: 'State of MCP' },
        ]}
        title="State of MCP"
        lede={
          <p>
            {localShare} of those with a known transport run locally over stdio,
            npx is the most common launcher, and {healthyShare} passed their
            latest health check. Every number on this page is computed live from
            the AllMCPs directory.
          </p>
        }
        updated={updated}
        updatedLabel="Data updated"
        meta={<span>Refreshes every few hours</span>}
        toc={[
          { id: 'size', text: 'Growth' },
          { id: 'transport', text: 'Local vs remote' },
          { id: 'runners', text: 'Launchers' },
          { id: 'auth', text: 'Auth & pricing' },
          { id: 'licenses', text: 'Licenses' },
          { id: 'categories', text: 'Categories' },
          { id: 'popularity', text: 'Popularity' },
          { id: 'health', text: 'Health & security' },
          { id: 'method-h', text: 'Cite this data' },
          { id: 'faq', text: 'FAQ' },
        ]}
        prose={false}
      >
        <div className="som-stats">
          <StatTile
            value={fmt(listed)}
            label={`Model Context Protocol servers listed, as of ${listedAsOf}`}
            href="#size"
            icon={Server}
            hue={SECTION_HUE.size}
          />
          <StatTile
            value={`+${fmt(stats.added30d)}`}
            label="servers added to the index in the last 30 days"
            href="#size"
            icon={TrendingUp}
            hue={SECTION_HUE.size}
          />
          <StatTile
            value={localShare}
            label="run locally over stdio (of known transport)"
            href="#transport"
            icon={Laptop}
            hue={SECTION_HUE.transport}
          />
          <StatTile
            value={healthyShare}
            label="passed their latest health check"
            href="#health"
            icon={Activity}
            hue={SECTION_HUE.health}
          />
        </div>
        <ShareBar
          text={`State of MCP: ${fmt(listed)} MCP servers listed, ${localShare} run locally, ${npxShare} of local servers launch with npx. Live data:`}
        />

        <Section
          id="size"
          title="How big is the MCP ecosystem?"
          takeaway={
            <>
              <strong>{fmt(listed)}</strong> servers listed,{' '}
              <strong>{fmt(stats.added30d)}</strong> added in the last 30 days.{' '}
              {fmt(stats.official)} carry the Official badge, meaning the
              company behind the product publishes them (or they are reference
              servers from the MCP project).
            </>
          }
          shareText={`${fmt(listed)} MCP servers listed, ${fmt(stats.added30d)} added in the last 30 days — State of MCP`}
        >
          <ColumnChart
            rows={stats.monthly}
            formatLabel={monthLabel}
            partialLast={monthIsPartial}
            caption="Servers added to the AllMCPs index per month. This measures when we indexed a server, not when it was created — the index began in mid-2026, so early months include the backlog of existing servers."
          />
        </Section>

        <Section
          id="transport"
          title="Local vs remote servers"
          takeaway={
            <>
              <strong>{localShare}</strong> of servers with a known transport
              run locally; <strong>{pct(remote, determined)}</strong> are hosted
              remote endpoints.
            </>
          }
          shareText={`${localShare} of MCP servers run locally over stdio; ${pct(remote, determined)} are remote HTTP endpoints — State of MCP`}
        >
          <SplitBar
            segments={[
              { label: 'Local (stdio)', count: stdio, tone: 'primary' },
              { label: 'Remote (HTTP)', count: remote, tone: 'secondary' },
              {
                label: 'Not determined',
                count: undetermined,
                tone: 'neutral',
              },
            ]}
            caption="Install transport across all active servers, as extracted from each server's documentation. Local servers run as a client subprocess; remote servers are reached over HTTP."
          />
          <p className="som-note">
            See <Link href="/mcp-transports">MCP transports explained</Link> for
            the trade-offs.
          </p>
        </Section>

        <Section
          id="runners"
          title="How local servers are launched"
          takeaway={
            <>
              <strong>{npxShare}</strong> launch with npx (Node.js) and{' '}
              <strong>{pct(uvx, runnersTotal)}</strong> with uvx (Python).
            </>
          }
          shareText={`${npxShare} of local MCP servers launch with npx, ${pct(uvx, runnersTotal)} with uvx — State of MCP`}
        >
          <BarList
            rows={stats.runners}
            total={runnersTotal}
            labelHeader="Launcher"
            caption="Launcher for stdio servers with a verified install command."
          />
        </Section>

        <Section
          id="auth"
          title="Authentication and pricing"
          takeaway={
            <>
              <strong>{pct(needsCreds, authTotal)}</strong> need credentials;{' '}
              <strong>{pct(free, pricingTotal)}</strong> are free to use.
            </>
          }
          shareText={`${pct(needsCreds, authTotal)} of MCP servers need an API key or OAuth; ${pct(free, pricingTotal)} are free — State of MCP`}
        >
          <div className="som-pair">
            <BarList
              rows={stats.auth}
              total={authTotal}
              labelHeader="Auth"
              caption={`Authentication required, of ${fmt(authTotal)} servers where it could be determined.`}
            />
            <BarList
              rows={stats.pricing}
              total={pricingTotal}
              labelHeader="Pricing"
              caption={`Pricing model, of ${fmt(pricingTotal)} servers where it could be determined.`}
            />
          </div>
          <p className="som-note">
            Outside data: a static source scan of 1,193 npm MCP packages by{' '}
            <a href="https://entropy.correctover.com" rel="noopener">
              Correctover
            </a>{' '}
            (December 4, 2026) found payment or fund-moving tool code in 791 of
            them, and no auth reference near that code in 62 of those (7.8%). An
            auth reference in the source doesn&apos;t mean auth is enforced on
            that path. See the{' '}
            <a
              href="https://github.com/DSHCorrectover/mcp-atlas-census"
              rel="noopener"
            >
              method and per-package results
            </a>
            .
          </p>
        </Section>

        <Section
          id="licenses"
          title="Licenses"
          takeaway={
            topLicense ? (
              <>
                <strong>{topLicense.label}</strong> covers{' '}
                <strong>{pct(topLicense.count, licenseTotal)}</strong> of
                servers with a detected license.
              </>
            ) : (
              'License breakdown of servers with a detected license.'
            )
          }
          shareText={
            topLicense
              ? `${pct(topLicense.count, licenseTotal)} of open MCP servers use the ${topLicense.label} license — State of MCP`
              : 'MCP server licenses — State of MCP'
          }
        >
          <BarList
            rows={stats.licenses}
            total={licenseTotal}
            labelHeader="License"
            caption="Top licenses among servers with a detected license."
          />
        </Section>

        <Section
          id="categories"
          title="What MCP servers do"
          takeaway={
            topCategory ? (
              <>
                <strong>{topCategory.label}</strong> make up{' '}
                <strong>{pct(topCategory.count, stats.total)}</strong> of the
                index.
              </>
            ) : (
              'Largest categories in the directory.'
            )
          }
          shareText={
            topCategory
              ? `${pct(topCategory.count, stats.total)} of MCP servers are ${topCategory.label.replace(/^\P{L}+/u, '')} — State of MCP`
              : 'What MCP servers do — State of MCP'
          }
        >
          <BarList
            rows={stats.categories}
            total={stats.total}
            labelHeader="Category"
            rowHueClass={categoryHueClass}
            caption="Largest categories, share of all active servers."
          />
          <p className="som-note">
            Each has a full list in the{' '}
            <Link href="/categories">category index</Link>, and the{' '}
            <Link href="/best">best-of rankings</Link> cover the most-used
            servers per topic.
          </p>
        </Section>

        <Section
          id="popularity"
          title="Popularity"
          takeaway={
            <>
              <strong>{pct(underTen, stats.total)}</strong> have fewer than 10
              GitHub stars; only <strong>{fmt(thousandPlus)}</strong> have
              1,000+.
            </>
          }
          shareText={`${pct(underTen, stats.total)} of MCP servers have fewer than 10 GitHub stars; only ${fmt(thousandPlus)} have 1,000+ — State of MCP`}
        >
          <BarList
            rows={stats.stars}
            total={stats.total}
            labelHeader="GitHub stars"
            caption="GitHub stars per server. Most servers are small, single-maintainer projects."
          />
        </Section>

        <Section
          id="health"
          title="Health and security"
          takeaway={
            <>
              <strong>{healthyShare}</strong> passed their latest health check;{' '}
              <strong>{fmt(stats.vulnCriticalOrHigh)}</strong> of{' '}
              {fmt(stats.vulnScanned)} scanned packages (
              {pct(stats.vulnCriticalOrHigh, stats.vulnScanned)}) have a
              critical or high advisory on record.
            </>
          }
          shareText={`${healthyShare} of MCP servers passed their latest health check; ${pct(stats.vulnCriticalOrHigh, stats.vulnScanned)} of scanned packages have a critical/high advisory on record — State of MCP`}
        >
          <BarList
            rows={stats.health}
            total={stats.total}
            labelHeader="Status"
            caption="Latest health check result, rechecked continuously by the directory's health monitor."
          />
          <p className="som-note">
            Advisories come from{' '}
            <a href="https://osv.dev" rel="noopener">
              OSV.dev
            </a>{' '}
            for each server&apos;s install package and count any version, not
            necessarily the current one. See{' '}
            <Link href="/mcp-security">MCP security best practices</Link>, the{' '}
            <Link href="/trust">live trust &amp; sandbox dashboard</Link>, or
            sandbox-tested server lists for{' '}
            {TESTED_CLIENTS.map((tc, i) => (
              <span key={tc.slug}>
                {i > 0
                  ? i === TESTED_CLIENTS.length - 1
                    ? ', and '
                    : ', '
                  : ''}
                <Link href={testedClientPath(tc.slug)}>{tc.name}</Link>
              </span>
            ))}
            .
          </p>
          <p className="som-note">
            Audit your own MCP setup with our free tools:{' '}
            <Link href="/tools/config-auditor">MCP Config Auditor</Link>,{' '}
            <Link href="/tools/token-calculator">Token Cost Calculator</Link>,{' '}
            <Link href="/tools/protocol-inspector">Protocol Inspector</Link>,
            and <Link href="/tools/openapi-to-mcp">OpenAPI to MCP</Link>.
          </p>
        </Section>

        <section
          id="method"
          className="som-section markdown-body"
          aria-labelledby="method-h"
        >
          <h2 id="method-h" className="som-h2">
            Methodology and citing this data
          </h2>
          <p>
            Figures cover the listings AllMCPs serves in browse and search:
            active, and not flagged by our checks as dead, broken, not an MCP
            server or unsafe. AllMCPs ingests public MCP servers from the
            official MCP Registry, community server lists and direct
            submissions, merges duplicates, and skips repositories that are
            already archived or deleted. A listed repository archived later
            stays listed but ranks lower. Transport, runner, auth, pricing and
            license are extracted from each server&apos;s documentation and
            verified where possible; values that could not be determined are
            excluded from the shares that depend on them. Numbers refresh every
            few hours; last computed{' '}
            {stats.generatedAt.replace('T', ' ').slice(0, 16)} UTC.
          </p>
          <p>
            You are welcome to cite these figures with a link to this page (CC
            BY 4.0). Programmatic access is available through the{' '}
            <Link href="/docs/api">AllMCPs API</Link>.
          </p>
          <CopyBlock
            code={citation}
            title="Plain text citation"
            language="text"
            snippetType="state_of_mcp_citation"
            toastMessage="Citation copied"
          />
          <CopyBlock
            code={markdownCitation}
            title="Markdown link (blog / README / newsletter)"
            language="markdown"
            snippetType="state_of_mcp_citation_md"
            toastMessage="Markdown citation copied"
          />
          <CopyBlock
            code={htmlCitation}
            title="HTML link"
            language="html"
            snippetType="state_of_mcp_citation_html"
            toastMessage="HTML citation copied"
          />
          <p>
            Research built on this data:{' '}
            <a
              href="https://www.alekseialeinikov.com/en/blog/topics/security/mcp-server-security-best-practices-oauth-2026"
              rel="noopener"
            >
              MCP Server Security Best Practices &amp; OAuth Guide
            </a>{' '}
            by Aleksei Aleinikov (December 2026).
          </p>
        </section>

        <FaqSection
          items={faqs}
          title="Frequently asked questions"
          headingId="faq"
          className="som-section"
        />
      </ArticleLayout>
    </>
  );
}
