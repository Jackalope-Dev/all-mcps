import { sql } from 'drizzle-orm';
import {
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

// D1 caps a table at 100 columns and servers is at the limit (an ALTER that
// adds one fails with "too many columns"). Per-listing state that does not
// need to live on the row goes in listing_signals (db/schemaLimits.test.ts).
export const servers = sqliteTable(
  'servers',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    url: text('url').notNull(),
    description: text('description').notNull(),
    category: text('category').notNull(),
    /** Optional product/marketing website (separate from the repo `url`). */
    websiteUrl: text('website_url'),
    /** Email the submitter gave at submit time. Used for status notices and the submission upsell sequence. */
    submitterEmail: text('submitter_email'),
    // No more columns fit here: D1 caps a table at 100 and servers is at 100
    // (Nov 2026). Per-listing extras go in a side table (submission_ips,
    // listing_signals) keyed on servers.id.
    /**
     * Paid Premium subscription (Stripe). A clearly labelled paid tier: it buys
     * Featured placement in labelled slots and dashboard extras, never the
     * Verified/Official badges, quality-score points, organic ranking, or a
     * dofollow link (Premium-only website links are rel="sponsored"; see
     * lib/linkRel.ts and lib/featuredStatus.ts).
     */
    isPremium: integer('is_premium', { mode: 'boolean' })
      .notNull()
      .default(false),
    /**
     * Legacy — no longer written by the claim flow (kept for backward-compat reads
     * of old rows only). Ownership is `ownerVerified`; vendor-published is
     * `isOfficial`. Do not use this column for new logic.
     */
    websiteVerified: integer('website_verified', { mode: 'boolean' })
      .notNull()
      .default(false),
    /**
     * "Official": published by the company behind the product (or, with
     * `officialSource = 'reference'`, a modelcontextprotocol reference server).
     * Set only by an admin with evidence (`officialSource`,
     * `officialEvidenceUrl`, `officialReviewedAt`; see `set_official` in
     * app/api/admin/action/route.ts), never by an ownership claim and never by
     * payment. A claim sets `ownerVerified` instead (migration 0072).
     */
    isOfficial: integer('is_official', { mode: 'boolean' })
      .notNull()
      .default(false),
    /**
     * "Verified owner": an approved ownership claim (GitHub README, site badge
     * or DNS proof, approved automatically or in the admin claim queue). Grants
     * edit rights. Says who controls the listing, not who publishes the code.
     */
    ownerVerified: integer('owner_verified', { mode: 'boolean' })
      .notNull()
      .default(false),
    /** Why `isOfficial` is set: OFFICIAL_SOURCES in lib/featuredStatus.ts ('github-org' | 'vendor-endpoint' | 'registry-namespace' | 'vendor-docs' | 'reference'). */
    officialSource: text('official_source'),
    /** The page an admin checked to grant `isOfficial` (vendor GitHub org, docs page, registry namespace...). */
    officialEvidenceUrl: text('official_evidence_url'),
    /** When an admin last reviewed the `isOfficial` evidence. */
    officialReviewedAt: integer('official_reviewed_at', { mode: 'timestamp' }),
    claimedAt: integer('claimed_at', { mode: 'timestamp' }),
    /** Auth.js user id after claim (optional until owners sign in). */
    ownerUserId: text('owner_user_id'),
    /** Set when a claim proof (GitHub README, site badge, or DNS) succeeds but can't be auto-approved; the claim waits in the admin queue before ownerUserId/ownerVerified/websiteUrl take effect (see approve_claim/reject_claim). */
    pendingClaimUserId: text('pending_claim_user_id'),
    /** The site the pending claimant proved control of. Null for a GitHub-proven claim (no website was part of that proof). */
    pendingClaimWebsiteUrl: text('pending_claim_website_url'),
    /** Timed featured placement (e.g. 7-day boost). */
    featuredUntil: integer('featured_until', { mode: 'timestamp' }),
    /** Timed #1-in-category pin from a category_sponsor_7d purchase. Distinct from featuredUntil so a category sponsorship doesn't get confused with a plain featured boost — category ranking checks this field specifically. Scoped to `category` as of purchase time. */
    categorySponsorUntil: integer('category_sponsor_until', {
      mode: 'timestamp',
    }),
    /** Paid priority in the admin review queue. */
    reviewPriority: integer('review_priority', { mode: 'boolean' })
      .notNull()
      .default(false),
    /** Intake auto-review flagged as likely non-MCP / low quality — needs an admin look. */
    reviewFlagged: integer('review_flagged', { mode: 'boolean' })
      .notNull()
      .default(false),
    stripeCustomerId: text('stripe_customer_id'),
    stripeSubscriptionId: text('stripe_subscription_id'),
    /** free | active | past_due | canceled */
    premiumStatus: text('premium_status').notNull().default('free'),
    /** JSON blob of pending owner edits awaiting admin approval. */
    pendingRevision: text('pending_revision'),
    /** Live, admin-approved logo URL (e.g. `/logos/<id>`). Null = use the generated gradient avatar. */
    logoUrl: text('logo_url'),
    /** Source of logo: 'readme' | 'website_favicon' | 'github_org' | 'github_user' | 'manual' */
    logoSource: text('logo_source'),
    /** R2 key of an uploaded logo awaiting admin approval (e.g. `pending/<id>.png`). Null = nothing pending. */
    pendingLogoKey: text('pending_logo_key'),
    /** Last time the enrich cron attempted logo discovery for this listing. Drives the logo-only queue. */
    logoCheckedAt: integer('logo_checked_at', { mode: 'timestamp' }),
    status: text('status').notNull().default('pending'),
    lastCheckedAt: integer('last_checked_at', { mode: 'timestamp' }),
    isVerifiedActive: integer('is_verified_active', { mode: 'boolean' })
      .notNull()
      .default(false),
    healthStatus: text('health_status').notNull().default('unknown'),
    /**
     * "Badge live": the free AllMCPs badge program. Derived aggregate: true when
     * either the repo README badge (`readmeBadgeOk`) OR the custom-website
     * backlink (`websiteBacklinkOk`) is currently live. Fully automatic and
     * independent of claim/Official status; it is not the public "Verified"
     * badge (that is `ownerVerified || isOfficial`, lib/featuredStatus.ts).
     * NOTE: this aggregate
     * does NOT by itself grant website dofollow — that is gated specifically on
     * `websiteBacklinkOk`, since a repo README badge can't earn ranking credit for
     * an unrelated marketing site (see lib/linkRel.ts).
     */
    reciprocalBadgeOk: integer('reciprocal_badge_ok', { mode: 'boolean' })
      .notNull()
      .default(false),
    /**
     * The source repo's README currently carries our AllMCPs badge/link (a
     * reciprocal backlink from the repo). Tracked separately from the website
     * backlink so the two verifications never clobber each other on listings that
     * have both a repo and a custom site. Set by the health cron and on GitHub
     * claim. Feeds the `reciprocalBadgeOk` aggregate.
     */
    readmeBadgeOk: integer('readme_badge_ok', { mode: 'boolean' })
      .notNull()
      .default(false),
    /**
     * The custom website (`websiteUrl`) currently carries a genuine dofollow
     * backlink to us. This — not the repo README badge — is what earns the
     * listing's website/support links dofollow (see lib/linkRel.ts). Reset to
     * false whenever the website is retargeted (old domain's proof doesn't carry
     * over). Set by the health cron and on website/DNS claim. Feeds the
     * `reciprocalBadgeOk` aggregate.
     */
    websiteBacklinkOk: integer('website_backlink_ok', { mode: 'boolean' })
      .notNull()
      .default(false),
    /** Last time the reciprocal-badge recheck ran for this listing (set alongside lastCheckedAt by the health cron). */
    badgeLastCheckedAt: integer('badge_last_checked_at', { mode: 'timestamp' }),
    /** GitHub stargazers, refreshed by the health cron. Null = not measured yet. */
    githubStars: integer('github_stars'),
    /** Repo's `pushed_at` from the GitHub API (last commit/push), refreshed by the health cron. Null = not a GitHub-linked listing or not measured yet. Surfaced so visitors can judge staleness without cloning the repo. */
    lastCommitAt: integer('last_commit_at', { mode: 'timestamp' }),
    /** npm last-month downloads for the package, refreshed by the health cron. Null = not an npm package or not measured. */
    npmDownloads: integer('npm_downloads'),
    /** Ecosystem the vuln-scan cron resolved installPackage to for OSV.dev querying —
     * 'npm' | 'PyPI'. Null = not (yet) mappable to a scannable ecosystem (docker/go/
     * remote-only listings, or no installPackage yet) — never scanned, never penalized. */
    vulnEcosystem: text('vuln_ecosystem'),
    /**
     * OSV.dev advisory counts by severity for installPackage, queried without a pinned
     * version (see lib/vulnScan.ts, /api/cron/vuln-scan) — i.e. "advisories ever filed
     * against any version of this package," not "vulnerable right now." All null until
     * first scanned; the quality score treats that as neutral, never as a negative
     * signal (see lib/qualityScore.ts).
     */
    vulnCriticalCount: integer('vuln_critical_count'),
    vulnHighCount: integer('vuln_high_count'),
    vulnMediumCount: integer('vuln_medium_count'),
    vulnLowCount: integer('vuln_low_count'),
    /** Last time the vuln-scan cron resolved this listing's full advisory id set. Null = never scanned. */
    vulnScannedAt: integer('vuln_scanned_at', { mode: 'timestamp' }),
    /** JSON array of {name, description} captured when a listing exposes a callable MCP endpoint. Null = tools not introspected. */
    tools: text('tools'),
    /** Last time we attempted MCP tool introspection for this listing. */
    toolsCheckedAt: integer('tools_checked_at', { mode: 'timestamp' }),
    /** Error from the last tools/list attempt (e.g. "Connection timed out."). Null on success or before first attempt — lets us see *why* introspection is failing instead of just that `tools` is empty. */
    toolsError: text('tools_error'),
    /** How `tools` was obtained: 'introspected' (live MCP tools/list handshake) or 'readme' (best-effort static parse of the repo README, for the vast majority of listings that are npx/uvx/pip stdio packages, not a live HTTP endpoint). Null = not yet attempted. */
    toolsSource: text('tools_source'),
    /**
     * LLM-generated, human-readable content that turns a scraped README-mirror page into a
     * unique, useful listing (see /api/cron/ai-content). All nullable — absence means the
     * page falls back to the raw description/README. This is the content layer that makes
     * each /mcp/[id] page distinct from the upstream repo for both readers and search.
     */
    /** One clean sentence — replaces scraped chrome in cards, meta descriptions, and the digest. */
    aiSummary: text('ai_summary'),
    /** 2-4 sentence plain-language overview: what it does and when you'd reach for it. */
    aiOverview: text('ai_overview'),
    /** JSON string array of concrete use cases ("Let an agent query your Postgres database"). */
    aiUseCases: text('ai_use_cases'),
    /** JSON string array of key capabilities/features surfaced from the README. */
    aiFeatures: text('ai_features'),
    /** When the AI content was last generated. Null = never enriched. */
    aiEnrichedAt: integer('ai_enriched_at', { mode: 'timestamp' }),
    /** JSON array of {q, a} grounded Q&A pairs for the /mcp/[id] FAQ section and its
     * FAQPage schema (see /api/cron/ai-faq, /api/cron/ai-content). Null = not
     * generated yet — the page falls back to generic boilerplate questions. */
    aiFaq: text('ai_faq'),
    /** When the FAQ was last generated. Deliberately separate from aiEnrichedAt so
     * the already-enriched backlog can be backfilled without re-running the rest
     * of the content pipeline. */
    aiFaqAt: integer('ai_faq_at', { mode: 'timestamp' }),
    /** Long-form, restructured markdown writeup of the listing — original,
     * paraphrased prose under our own `##` headings, grounded strictly in the
     * README/description. This is the body content that replaced mirroring the
     * raw upstream README on /mcp/[id] (the README moved to /mcp/[id]/readme,
     * noindex). Null = not generated yet — the page falls back to the short
     * ai_overview + a link to the README route. See lib/aiContent.ts. */
    aiDoc: text('ai_doc'),
    /** When ai_doc was last generated. Separate backfill clock, same rationale
     * as aiFaqAt / installExtractedAt — lets the already-enriched catalog be
     * backfilled with the writeup without re-running the whole pipeline, and
     * feeds the listing's honest content-freshness lastmod (see
     * lib/sitemapHelpers.ts listingLastMod). */
    aiDocAt: integer('ai_doc_at', { mode: 'timestamp' }),
    /**
     * When the LLM last extracted/validated install_kind/install_command/
     * install_args/install_package for this listing (see lib/aiContent.ts,
     * /api/cron/ai-content). Deliberately separate from aiEnrichedAt so the
     * already-enriched backlog can be backfilled for install-field re-checks
     * without re-running the rest of the content pipeline — same pattern as
     * aiFaqAt. The regex/heuristic README parser this replaces as the primary
     * source routinely mistook mentioned third-party tools (installer CLIs,
     * debugging utilities, generic framework/library dependencies) for the
     * listing's own install command; an LLM reading the README with context
     * can tell those apart. Null = not yet LLM-validated, still on the
     * heuristic-parsed value.
     */
    installExtractedAt: integer('install_extracted_at', { mode: 'timestamp' }),
    /**
     * Set when the E2B stdio verifier installed this server successfully but the
     * MCP handshake never completed — i.e. the install command is *right* and
     * the server needs configuration (API keys, a path argument) that a bare
     * sandbox can't supply.
     *
     * This exists to stop a handshake failure being read as a bad install. It
     * is a positive signal about the install command, not a defect: clearing
     * install hints on these would delete correct data from exactly the servers
     * that work once configured. See app/api/cron/stdio-verify/result.
     */
    installNeedsConfig: integer('install_needs_config', { mode: 'timestamp' }),
    /** JSON array of UPPER_SNAKE_CASE env var names (API keys, tokens) the README/setup
     * instructions say are required to run this server. Generated alongside the rest of
     * the AI content layer (see lib/aiContent.ts) — used to add env placeholders to
     * generated mcpServers configs instead of silently omitting required secrets. */
    aiEnvVars: text('ai_env_vars'),
    /** When this listing's semantic embedding was last pushed to Cloudflare Vectorize
     * (see /api/cron/vector-index, lib/vectorSearch.ts). Null = never indexed. Lets
     * the cron atomically claim a bounded batch per tick instead of walking the
     * full catalog every run — same shape as aiFaqAt above. */
    vectorSyncedAt: integer('vector_synced_at', { mode: 'timestamp' }),
    /**
     * Optional secondary connection method: a live hosted MCP endpoint offered
     * *in addition to* the primary stdio/remote install already described by
     * installKind/installCommand/etc. Common when a server ships both a hosted
     * endpoint and a stdio wrapper/bridge package for clients without native
     * remote-MCP support. When set, the health cron prefers a live tools/list
     * handshake against this URL over README-parsing.
     */
    remoteEndpointUrl: text('remote_endpoint_url'),
    /**
     * Live health of remoteEndpointUrl specifically, from the same handshake the
     * health cron already runs to verify its tools (see the cron's remoteEndpointUrl
     * block). Deliberately separate from healthStatus/isVerifiedActive, which track
     * the *primary* url (for allmcps-server that's the GitHub repo, not this
     * endpoint) — conflating the two would mean a transient remote-endpoint outage
     * could trip the primary-url unpublish logic, which only makes sense for a
     * genuinely archived/dead repo. Null = never checked (no remoteEndpointUrl, or
     * not yet reached by the cron).
     */
    remoteEndpointHealthy: integer('remote_endpoint_healthy', {
      mode: 'boolean',
    }),
    remoteEndpointCheckedAt: integer('remote_endpoint_checked_at', {
      mode: 'timestamp',
    }),
    /**
     * Last successful handshake with the remote endpoint (declared or cached).
     * remoteEndpointHealthy flips false on one bad answer, so listing
     * indexability reads this instead: a server seen working in the last
     * REMOTE_HEALTHY_WINDOW_MS still counts as proof it runs (see
     * lib/listingIndexability.ts). Null = never seen healthy.
     */
    remoteEndpointHealthyAt: integer('remote_endpoint_healthy_at', {
      mode: 'timestamp',
    }),
    /** stdio | remote — cached install transport from README/description parse. */
    installKind: text('install_kind'),
    /** Runner binary for stdio installs (npx, uvx, bunx). */
    installCommand: text('install_command'),
    /** JSON string array of CLI args for stdio installs. */
    installArgs: text('install_args'),
    /** Package name or remote URL used in install configs. */
    installPackage: text('install_package'),
    /** high | medium | low — how trustworthy the cached install hint is. */
    installConfidence: text('install_confidence'),
    /** Ranking signal: one view per hashed IP per listing per VIEW_RECOUNT_WINDOW (app/api/mcp/[id]/metric). Internal only — ranking, sorts and indexes read this. */
    views: integer('views').notNull().default(0),
    /** Public view count: every non-bot listing page load. Shown on listings, cards, badges and the owner dashboard; never used for ranking (easy to inflate). */
    totalViews: integer('total_views').notNull().default(0),
    copies: integer('copies').notNull().default(0),
    upvotes: integer('upvotes').notNull().default(0),
    /** Last time this listing was *queued* for X/Twitter (highlight cron, new-listing announce, or admin manual queue) — stamped at enqueue, before Buffer/X ever confirms the post. Drives least-recently-queued rotation so the same listing isn't re-queued before we even know the prior post went out. Not proof a tweet was actually published — see lastFeaturedAt for that. */
    lastTweetedAt: integer('last_tweeted_at', { mode: 'timestamp' }),
    /** Last time a queued tweet for this listing was *confirmed* sent (social_posts.status flipped to 'sent' via the mark-sent callback). This is the honest "actually posted on X" signal — use it for owner-facing copy ("✓ Highlighted on @AllMCPs") instead of lastTweetedAt. Null if never confirmed, even if lastTweetedAt is set. */
    lastFeaturedAt: integer('last_featured_at', { mode: 'timestamp' }),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .$defaultFn(() => new Date()),
    /** JSON string array of freeform submitter-chosen keywords (max 5, ≤30 chars each). Distinct from the single curated `category`. */
    tags: text('tags'),
    /** free | freemium | paid | byok — self-declared cost model of *using* this MCP server (not directory pricing). */
    pricingModel: text('pricing_model'),
    /** Optional free-text elaboration on pricing, e.g. "Free tier: 100 req/day". */
    pricingNotes: text('pricing_notes'),
    /** none | api_key | oauth | other — self-declared auth requirement. */
    authType: text('auth_type'),
    /** Free-text license identifier, e.g. "MIT", "Apache-2.0". */
    license: text('license'),
    /** JSON string array of MCP_CLIENTS slugs this server is confirmed compatible with. */
    compatibleClients: text('compatible_clients'),
    /** active | stable | experimental | archived — self-declared maintenance status, distinct from the auto `healthStatus`. */
    maintenanceStatus: text('maintenance_status'),
    /** Support/community link (Discord, docs site), distinct from `url` (repo) and `websiteUrl`. */
    supportUrl: text('support_url'),
    /** Live, admin-approved screenshot URL (e.g. `/screenshots/<id>`). Null = no screenshot shown. */
    screenshotUrl: text('screenshot_url'),
    /** R2 key of an uploaded screenshot awaiting admin approval (e.g. `screenshots/pending/<id>.png`). Null = nothing pending. */
    pendingScreenshotKey: text('pending_screenshot_key'),
    /** Submitter-suggested install command (e.g. "npx"), used as a hint only when the auto-detected `installConfidence` is low or absent. */
    suggestedInstallCommand: text('suggested_install_command'),
    /** JSON string array of args paired with `suggestedInstallCommand`. */
    suggestedInstallArgs: text('suggested_install_args'),
    /**
     * The project's own setup commands, shown verbatim when there is no
     * confirmed runner + package to generate a client config from (vendor
     * installer scripts, brew + binary, "install our CLI, then `claude mcp
     * add`"). JSON array of {label, command}; see lib/setupSteps.ts. Never
     * converted into an mcpServers config.
     */
    setupSteps: text('setup_steps'),
    /** Short prerequisite/platform note shown with the steps (e.g. "Windows via WSL2"). */
    setupNote: text('setup_note'),
    /** The README or docs page the steps were copied from. */
    setupSourceUrl: text('setup_source_url'),
    /** extracted | owner | admin. Extraction never overwrites owner/admin steps. */
    setupSource: text('setup_source'),
    /**
     * When the setup-steps pass last looked at this listing (found steps or
     * not). Null = never checked; the partial index idx_servers_setup_due
     * holds exactly the active, install-less, unchecked rows it claims from.
     */
    setupExtractedAt: integer('setup_extracted_at', { mode: 'timestamp' }),
    /** Canonical server id to 308-redirect to when this listing is retired or merged as a duplicate. */
    redirectTo: text('redirect_to'),
    /**
     * Set while the stale sweep has this listing flagged (lib/staleness.ts):
     * noindexed, and removed after the grace period if every reason is a hard
     * signal. The one stale field kept on `servers`, because the sitemap and
     * every /mcp/[id] render read it; the rest live in listing_signals.
     */
    staleFlaggedAt: integer('stale_flagged_at', { mode: 'timestamp' }),
  },
  (table) => ({
    // `status = 'active'` is the base filter on nearly every catalog read (browse,
    // category pages, related/featured lookups, sitemap) — at 10k+ rows this was an
    // unindexed full table scan on every request. The composite indexes below cover
    // the (status + category) and (status + createdAt) shapes used by
    // getCategoryServers/getNewestActiveServers so D1 can seek+range-scan instead of
    // scanning the whole table and sorting in memory; the popularity one similarly
    // covers getPopularServers' `ORDER BY views DESC, copies DESC, upvotes DESC`.
    statusIdx: index('idx_servers_status').on(table.status),
    statusCategoryIdx: index('idx_servers_status_category').on(
      table.status,
      table.category,
    ),
    // `id` included so getDirectoryFeedPage's (created_at DESC, id DESC) paging
    // skips its OFFSET on this index alone — see that function.
    statusCreatedIdx: index('idx_servers_status_created_id').on(
      table.status,
      table.createdAt,
      table.id,
    ),
    statusPopularityIdx: index('idx_servers_status_popularity').on(
      table.status,
      table.views,
      table.copies,
      table.upvotes,
    ),
    // The setup-steps pass claims from exactly these rows, most viewed first.
    // Partial, so the claim reads only the remaining backlog (it shrinks as
    // the pass drains it) instead of walking the active catalog.
    setupDueIdx: index('idx_servers_setup_due')
      .on(table.views)
      .where(
        sql`status = 'active' AND install_kind IS NULL AND setup_extracted_at IS NULL`,
      ),
    // The admin page's moderation queues (owner edits, claims, logos,
    // screenshots). Each holds a handful of rows, but without these every
    // admin load walked all ~45k listings four times (Dec 2026).
    pendingRevisionIdx: index('idx_servers_pending_revision')
      .on(table.createdAt)
      .where(sql`pending_revision IS NOT NULL`),
    pendingClaimIdx: index('idx_servers_pending_claim')
      .on(table.createdAt)
      .where(sql`pending_claim_user_id IS NOT NULL`),
    pendingLogoIdx: index('idx_servers_pending_logo')
      .on(table.createdAt)
      .where(sql`pending_logo_key IS NOT NULL`),
    pendingScreenshotIdx: index('idx_servers_pending_screenshot')
      .on(table.createdAt)
      .where(sql`pending_screenshot_key IS NOT NULL`),
    // Covering index for catalog-wide reads over the servable set
    // (servableSql in lib/servability.ts): the State of MCP breakdowns
    // (lib/ecosystemStats.ts), browse's trending sort (lib/browse.ts) and the
    // category and plain counts. servers rows are wide (tools JSON, write-ups),
    // so each of those used to visit every live row: one count took 0.7-7.7 s,
    // and the State of MCP batch alone used up D1's 10-second limit window
    // ("D1 DB is overloaded"), failing page loads and cron jobs around it
    // (Dec 2026). Led by status + stale_flagged_at so the planner picks it over
    // the one-column status indexes (a partial index lost to them), and holds
    // every column those queries read, id included, so they never touch rows.
    // Covering index for the per-candidate identity checks: ingest's existing
    // keys (lib/ingest/run.ts), near-duplicate matching (lib/urlDedup.ts, LIKE
    // over name/url/website, which no index can seek) and endpoint ownership
    // (lib/endpointOwnership.ts). Each used to walk the wide servers rows, up
    // to 1.9 s a call, and ingest now runs every 15 minutes (Dec 2026); a scan
    // of this narrow copy is a fraction of that.
    identityCoverIdx: index('idx_servers_identity_cover').on(
      table.url,
      table.remoteEndpointUrl,
      table.installPackage,
      table.installKind,
      table.installCommand,
      table.status,
      table.websiteUrl,
      table.name,
      table.description,
      table.id,
    ),
    servableCoverIdx: index('idx_servers_servable_cover').on(
      table.status,
      table.staleFlaggedAt,
      table.category,
      table.installKind,
      table.healthStatus,
      table.createdAt,
      table.isOfficial,
      table.ownerVerified,
      table.githubStars,
      table.npmDownloads,
      table.upvotes,
      table.copies,
      table.views,
      table.toolsSource,
      table.remoteEndpointHealthy,
      table.installNeedsConfig,
      table.vulnScannedAt,
      table.vulnCriticalCount,
      table.vulnHighCount,
      table.installCommand,
      table.authType,
      table.pricingModel,
      table.license,
      table.id,
    ),
    // The homepage showcase pool (queryShowcasePool in lib/servers.ts) orders
    // the servable set by stars, downloads, upvotes, copies, views. Without
    // this the planner sorted all ~40k servable rows in a temp b-tree to keep
    // 300: 2.5 s a run, ~180 runs a day (D1 insights, Dec 2026). In this order
    // it walks from the top and stops once the pool is full.
    servableStarsIdx: index('idx_servers_servable_stars').on(
      table.status,
      table.staleFlaggedAt,
      table.githubStars,
      table.npmDownloads,
      table.upvotes,
      table.copies,
      table.views,
    ),
    // Paying subscriptions (lib/lopebase.ts stats): premium_status is 'free'
    // on all but a handful of rows, and the count walked the whole table.
    premiumStatusIdx: index('idx_servers_premium_status').on(
      table.premiumStatus,
      table.stripeSubscriptionId,
    ),
    statusLastCheckedIdx: index('idx_servers_status_last_checked').on(
      table.status,
      table.lastCheckedAt,
    ),
    statusLogoCheckedIdx: index('idx_servers_status_logo_checked').on(
      table.status,
      table.logoCheckedAt,
    ),
    statusAiEnrichedIdx: index('idx_servers_status_ai_enriched').on(
      table.status,
      table.aiEnrichedAt,
    ),
    // getRelatedServers' same-category pool (every /mcp/[id] render) orders by
    // engagement inside one category. With only (status, category) D1 read and
    // sorted the whole category (~14k rows) per page view — the top query by D1
    // time, enough to queue the database into "overloaded" errors.
    statusCategoryPopularityIdx: index(
      'idx_servers_status_category_popularity',
    ).on(
      table.status,
      table.category,
      table.views,
      table.copies,
      table.upvotes,
    ),
    // getFeaturedServers matches a handful of rows by is_premium OR
    // featured_until and used to scan every active listing per render. SQLite
    // won't split that OR across indexes here, so it runs one seek per index.
    // Also covers getActiveServersLight's homepage pool, ordered
    // is_premium DESC then by engagement.
    statusPremiumPopularityIdx: index(
      'idx_servers_status_premium_popularity',
    ).on(
      table.status,
      table.isPremium,
      table.views,
      table.copies,
      table.upvotes,
    ),
    statusFeaturedUntilIdx: index('idx_servers_status_featured_until').on(
      table.status,
      table.featuredUntil,
    ),
  }),
);

export const upvoteRecords = sqliteTable(
  'upvote_records',
  {
    serverId: text('server_id').notNull(),
    ipHash: text('ip_hash').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.serverId, table.ipHash] }),
  }),
);

/** Last time each (server, hashed IP) bumped servers.views; gates the windowed ranking count. */
export const viewRecords = sqliteTable(
  'view_records',
  {
    serverId: text('server_id').notNull(),
    ipHash: text('ip_hash').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .$defaultFn(() => new Date()),
    /** Null only on rows from before the window existed (backfilled from created_at). */
    lastCountedAt: integer('last_counted_at', { mode: 'timestamp' }),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.serverId, table.ipHash] }),
  }),
);

// Auth.js (NextAuth) Drizzle adapter tables — see lib/auth.ts.
// Column/table shape follows @auth/drizzle-adapter's SQLite defaults
// (https://authjs.dev/getting-started/adapters/drizzle), renamed to
// snake_case columns to match this project's convention.
export const users = sqliteTable('users', {
  id: text('id')
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  name: text('name'),
  email: text('email').unique(),
  emailVerified: integer('email_verified', { mode: 'timestamp_ms' }),
  image: text('image'),
  /** 'user' | 'admin' — gates /admin and /api/admin/* (see lib/adminAuth.ts). Granted manually in the DB; there is no self-serve upgrade path. */
  role: text('role').notNull().default('user'),
  /**
   * When the row was created: first magic-link sign-in, agent registration
   * or a confirmed submitter address. Auth.js has no such column, so it is
   * set here on every insert. Null on rows from before 0076; never backfill
   * invented dates (lib/lopebase.ts counts signups from it).
   */
  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(
    () => new Date(),
  ),
});

export const accounts = sqliteTable(
  'accounts',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    type: text('type').notNull(),
    provider: text('provider').notNull(),
    providerAccountId: text('provider_account_id').notNull(),
    refresh_token: text('refresh_token'),
    access_token: text('access_token'),
    expires_at: integer('expires_at'),
    token_type: text('token_type'),
    scope: text('scope'),
    id_token: text('id_token'),
    session_state: text('session_state'),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.provider, table.providerAccountId] }),
  }),
);

export const sessions = sqliteTable('sessions', {
  sessionToken: text('session_token').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  expires: integer('expires', { mode: 'timestamp_ms' }).notNull(),
});

export const verificationTokens = sqliteTable(
  'verification_tokens',
  {
    identifier: text('identifier').notNull(),
    token: text('token').notNull(),
    expires: integer('expires', { mode: 'timestamp_ms' }).notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.identifier, table.token] }),
  }),
);

/**
 * Short-lived email confirmation codes for POST /api/v1/agent/register —
 * proves the registering agent controls `email`'s inbox before a bearer
 * token is issued for it. One pending code per email; a fresh /register
 * call overwrites any unused one. Deliberately separate from Auth.js's own
 * `verificationTokens` table (a different flow with its own lifecycle
 * managed by the DrizzleAdapter) so agent auth can't interfere with the
 * human magic-link login path.
 */
export const agentRegistrationCodes = sqliteTable('agent_registration_codes', {
  email: text('email').primaryKey(),
  codeHash: text('code_hash').notNull(),
  agentName: text('agent_name'),
  attempts: integer('attempts').notNull().default(0),
  createdAt: integer('created_at', { mode: 'timestamp' })
    .notNull()
    .$defaultFn(() => new Date()),
  expiresAt: integer('expires_at', { mode: 'timestamp' }).notNull(),
  /** JSON string array of scopes requested at registration (see lib/agentAuth.ts AGENT_SCOPES) — carried onto the minted agent_tokens row at confirm. Null = pre-scopes registration, defaults to the legacy scope set. */
  scopes: text('scopes'),
});

/**
 * Bearer tokens minted by POST /api/v1/agent/register/confirm — let an
 * unattended AI agent call POST /api/v1/agent/claim (DNS-TXT ownership
 * proof) without a human OAuth session. Each token is tied to a `users`
 * row (found-or-created by email at confirm time) so a claimed listing's
 * `ownerUserId` and notification email are the same regardless of whether
 * the owner signed in as a human or registered as an agent.
 */
export const agentTokens = sqliteTable(
  'agent_tokens',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    tokenHash: text('token_hash').notNull().unique(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    agentName: text('agent_name'),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .$defaultFn(() => new Date()),
    expiresAt: integer('expires_at', { mode: 'timestamp' }).notNull(),
    revokedAt: integer('revoked_at', { mode: 'timestamp' }),
    lastUsedAt: integer('last_used_at', { mode: 'timestamp' }),
    /** JSON string array of granted OAuth-style scopes (see lib/agentAuth.ts AGENT_SCOPES). Null = minted before scopes existed — resolveAgentAuth treats that the same as the legacy default scope set so old tokens keep working. */
    scopes: text('scopes'),
  },
  (table) => ({
    userIdx: index('idx_agent_tokens_user').on(table.userId),
  }),
);

/** API access logs — tracks which LLMs/agents call our programmatic endpoints. */
export const apiAccessLogs = sqliteTable(
  'api_access_logs',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    serverId: text('server_id'),
    endpoint: text('endpoint').notNull(),
    methodOrTool: text('method_or_tool'),
    userAgent: text('user_agent'),
    callerClass: text('caller_class').notNull().default('unknown'),
    ipCountry: text('ip_country'),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => ({
    serverIdx: index('idx_access_server').on(table.serverId),
    createdIdx: index('idx_access_created').on(table.createdAt),
    callerIdx: index('idx_access_caller').on(table.callerClass),
    serverCreatedIdx: index('idx_access_server_created').on(
      table.serverId,
      table.createdAt,
    ),
    createdCallerIdx: index('idx_access_created_caller').on(
      table.createdAt,
      table.callerClass,
    ),
  }),
);

/** Impression logs — tracks where listings appear on the site (homepage, search, sidebar, etc.). */
export const impressionLogs = sqliteTable(
  'impression_logs',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    serverId: text('server_id').notNull(),
    surface: text('surface').notNull(),
    sessionHash: text('session_hash'),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => ({
    serverIdx: index('idx_impression_server').on(table.serverId),
    createdIdx: index('idx_impression_created').on(table.createdAt),
    surfaceIdx: index('idx_impression_surface').on(table.surface),
    serverCreatedIdx: index('idx_impression_server_created').on(
      table.serverId,
      table.createdAt,
    ),
  }),
);

/**
 * E2B sandbox verification results for stdio listings — kept separate
 * from `servers.tools`/`tools_source` until the approach is validated (success
 * rate, timing, cost) rather than feeding unproven data into the live catalog.
 * Populated by the `e2b-stdio-verify` GitHub Actions workflow via
 * /api/cron/stdio-verify/result; batches are claimed via /api/cron/stdio-verify/batch.
 */
export const stdioVerifications = sqliteTable(
  'stdio_verifications',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    /**
     * Unique — one row per listing, mutated pending -> final in place. This is
     * what makes /batch's claim-by-insert atomic: a SELECT-then-INSERT gap
     * between two overlapping requests otherwise lets both claim the same
     * listing (confirmed in practice, not just theoretical) — only a DB-level
     * constraint closes that window.
     */
    serverId: text('server_id').notNull().unique(),
    /** ok | needs_credentials | install_failed | handshake_failed | timeout | error */
    status: text('status').notNull(),
    toolCount: integer('tool_count'),
    /** JSON array of {name, description, parameters} on success. */
    tools: text('tools'),
    error: text('error'),
    durationMs: integer('duration_ms'),
    /**
     * Consecutive `install_failed` results for this listing, reset to 0 by any
     * other outcome.
     *
     * A single failure is not evidence a guessed install command is wrong — a
     * registry outage, a rate limit, or a private package all produce it. Two
     * failures on separate runs (the guess retest window is days apart) is.
     * Only used for heuristic guesses; LLM-validated rows are never cleared.
     */
    installFailures: integer('install_failures').notNull().default(0),
    /**
     * The install package as handed to the sandbox for this attempt.
     *
     * The AI install validator runs on its own schedule and rewrites or nulls
     * these guesses independently. Recording what was actually tested lets the
     * result endpoint notice the listing changed underneath a slow sandbox run
     * and discard the now-meaningless verdict instead of acting on it.
     */
    testedPackage: text('tested_package'),
    /** Tail of the server's stderr from this attempt — kept for every failure so a timeout is diagnosable instead of opaque. */
    stderr: text('stderr'),
    /** How long the separate install step took, ms. Null when the runner has no pre-install step. */
    installMs: integer('install_ms'),
    checkedAt: integer('checked_at', { mode: 'timestamp' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => ({
    serverIdx: index('idx_stdio_verify_server').on(table.serverId),
    checkedIdx: index('idx_stdio_verify_checked').on(table.checkedAt),
  }),
);

/**
 * Per-listing curation and trust signals, one row per server.
 *
 * Its own table because `servers` sits near D1's 100-column ceiling (88 when
 * this was added) — the migration that tried to add these there failed with
 * "too many columns". Nothing here is read on hot public paths except the
 * detail page's security card, which fetches its row by primary key.
 * A missing row means "never reviewed / never swept / never profiled".
 */
export const listingSignals = sqliteTable(
  'listing_signals',
  {
    serverId: text('server_id').primaryKey(),
    /** Jev is-an-MCP-server probability (lib/listingReview.ts). */
    mcpProbability: real('mcp_probability'),
    /** Position across LISTING_QUALITY_LEVELS (0 useless … 4 excellent). */
    listingQuality: real('listing_quality'),
    /** approve | needs_review | reject — Jev's triage recommendation for an admin. */
    triageVerdict: text('triage_verdict'),
    /** One-line evidence summary for triageVerdict, shown on the admin card. */
    triageReason: text('triage_reason'),
    /** Jev's own confidence in triageVerdict, 0..1. The automation gates require a floor on it. */
    triageConfidence: real('triage_confidence'),
    reviewedAt: integer('reviewed_at', { mode: 'timestamp' }),
    /** Last time the sweep asked Jev for a triage verdict, answered or not — backs off retries when Jev is down or unsure. */
    triageAttemptedAt: integer('triage_attempted_at', { mode: 'timestamp' }),
    /** An admin chose to keep this listing in the triage queue. The stale sweep never flags it again. */
    curatorKeptAt: integer('curator_kept_at', { mode: 'timestamp' }),
    /** Comma-separated StaleReason codes from the most recent sweep. */
    staleReasons: text('stale_reasons'),
    /** Last time the stale sweep assessed this listing — the sweep's round-robin cursor. */
    staleCheckedAt: integer('stale_checked_at', { mode: 'timestamp' }),
    /** npm `deprecated` message / PyPI yanked reason for installPackage. */
    packageDeprecated: text('package_deprecated'),
    /** When the registry first answered that installPackage does not exist. Cleared when it reappears. */
    packageMissingAt: integer('package_missing_at', { mode: 'timestamp' }),
    registryCheckedAt: integer('registry_checked_at', { mode: 'timestamp' }),
    /** ok | archived | gone | unknown — our own check of the listing's source URL (lib/repoCheck.ts). */
    repoStatus: text('repo_status'),
    repoCheckedAt: integer('repo_checked_at', { mode: 'timestamp' }),
    /** Consecutive checks that found the source gone (404/410/451). Reset by any other answer except unknown. */
    repoGoneCount: integer('repo_gone_count').notNull().default(0),
    /** GitHub stargazers from the repo check — pending listings get no health-cron stars, so this is their traction signal. */
    repoStars: integer('repo_stars'),
    /** First check of the current gone streak — confirmation needs a day between sightings. */
    repoFirstGoneAt: integer('repo_first_gone_at', { mode: 'timestamp' }),
    /** `owner/repo` this GitHub repo was forked from. Null = not a fork or not measured. */
    repoForkOf: text('repo_fork_of'),
    /** When the GitHub repo was created; with stars it spots bought stars (lib/repoStars.ts). */
    repoCreatedAt: integer('repo_created_at', { mode: 'timestamp' }),
    /** JSON SecurityProfile (lib/securityProfile.ts). */
    securityProfile: text('security_profile'),
    /** Last time the tool definitions' hash changed after a previous profile existed. */
    toolsChangedAt: integer('tools_changed_at', { mode: 'timestamp' }),
    /** SHA-256 of the README the health cron last read. A change sets contentChangedAt. */
    readmeHash: text('readme_hash'),
    /** Newest GitHub release tag seen by the health cron. A new tag sets contentChangedAt. */
    latestReleaseTag: text('latest_release_tag'),
    /**
     * When the listing's source material (README, release, tools) last changed.
     * The ai-content cron re-enriches rows where this is newer than
     * servers.ai_enriched_at, ahead of the fixed 90-day refresh.
     */
    contentChangedAt: integer('content_changed_at', { mode: 'timestamp' }),
    /** GitHub `owner/repo` the install package's registry metadata points at (lib/packageRegistry.ts). Null = none named or not checked. */
    packageRepo: text('package_repo'),
    /** Last time the enrich cron asked Jev about a listing stuck in the default category. Its own cursor, so the logo queue's logoCheckedAt is left alone. */
    categoryCheckedAt: integer('category_checked_at', { mode: 'timestamp' }),
    /** Last failed ai-content refresh of a changed listing (content_changed_at). Backs the retry off. */
    contentRefreshFailedAt: integer('content_refresh_failed_at', {
      mode: 'timestamp',
    }),
    /** Consecutive failed refreshes of the current change. At 3 the change is dropped and the row waits for the normal cycle. */
    contentRefreshFailures: integer('content_refresh_failures')
      .notNull()
      .default(0),
    /** Where ingest first found this listing: official-registry | awesome-list | npm | pypi | github-topic | submission. */
    discoveredVia: text('discovered_via'),
    /**
     * Remote-endpoint handshake backoff (lib/endpointBackoff.ts). Consecutive
     * failed handshakes of endpoint_backoff_url; 0 = normal cadence.
     */
    endpointFailures: integer('endpoint_failures').notNull().default(0),
    /** The health cron leaves the endpoint alone until this time. */
    endpointRetryAt: integer('endpoint_retry_at', { mode: 'timestamp' }),
    /** Set when the endpoint signalled it blocked or rate-limited us: an excerpt of what it said. */
    endpointBlockedReason: text('endpoint_blocked_reason'),
    /** The endpoint URL this state was earned by. A different URL starts fresh. */
    endpointBackoffUrl: text('endpoint_backoff_url'),
    /**
     * Who wrote servers.install_*: registry | owner | admin | readme | llm |
     * heuristic; null (or no row) = written before this was tracked. Decides
     * which writer may replace them (lib/installSource.ts): an automated README
     * or LLM pick never replaces the publisher's registry declaration, an
     * owner's approved command or an admin's. Lives here because servers is
     * at D1's 100-column limit.
     */
    installSource: text('install_source'),
  },
  (table) => ({
    staleCheckedIdx: index('idx_listing_signals_stale_checked').on(
      table.staleCheckedAt,
    ),
    registryCheckedIdx: index('idx_listing_signals_registry_checked').on(
      table.registryCheckedAt,
    ),
    triageIdx: index('idx_listing_signals_triage').on(table.triageVerdict),
  }),
);

/**
 * Searches that found nothing, aggregated per normalized query. Feeds the admin
 * "demand gaps" list (what to source next) and nothing public. Queries are
 * stored lowercased and trimmed, capped in length, with no visitor identifiers.
 */
export const searchMisses = sqliteTable(
  'search_misses',
  {
    query: text('query').primaryKey(),
    /** Where the last miss came from: browse | api | mcp | palette. */
    surface: text('surface').notNull(),
    count: integer('count').notNull().default(1),
    firstSeenAt: integer('first_seen_at', { mode: 'timestamp' }).notNull(),
    lastSeenAt: integer('last_seen_at', { mode: 'timestamp' }).notNull(),
  },
  (table) => ({
    countIdx: index('idx_search_misses_count').on(table.count),
    lastSeenIdx: index('idx_search_misses_last_seen').on(table.lastSeenAt),
  }),
);

/**
 * Resume points for incremental cron jobs, one row per job (e.g. the registry
 * ingest's updated_since). A job advances its cursor only past work it
 * finished, so a run cut short never skips anything.
 */
export const jobCursors = sqliteTable('job_cursors', {
  name: text('name').primaryKey(),
  value: text('value').notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
});

/**
 * IndexNow state, one row per URL we track: the content fingerprint (listing
 * writeup time, post `updated` date, STATIC_PAGE_LASTMOD date) at its last
 * successful (200/202) submission. A URL is submitted again only when its
 * fingerprint changes, so each change goes out once (lib/indexnow.ts).
 */
export const indexnowUrls = sqliteTable('indexnow_urls', {
  url: text('url').primaryKey(),
  fingerprint: text('fingerprint').notNull(),
  submittedAt: integer('submitted_at', { mode: 'timestamp' }).notNull(),
});

/**
 * Mode per automation gate (lib/autoDecision.ts): 'off', 'shadow' (record
 * what it would do, act on nothing) or 'live' (act). A gate with no row is in
 * shadow — nothing acts until an admin turns it on.
 */
export const automationGates = sqliteTable('automation_gates', {
  gate: text('gate').primaryKey(),
  mode: text('mode').notNull().default('shadow'),
  updatedAt: integer('updated_at', { mode: 'timestamp' }),
  updatedBy: text('updated_by'),
});

/**
 * One row per (gate, listing): what the gate decided, why, and — once an
 * admin acts on the same listing — what the human decided. The agreement rate
 * between the two is how a gate earns 'live'.
 */
export const autoDecisions = sqliteTable(
  'auto_decisions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    gate: text('gate').notNull(),
    serverId: text('server_id').notNull(),
    /** approve | reject | hold */
    decision: text('decision').notNull(),
    /** One line: the reasons, built from evidence. */
    reason: text('reason').notNull(),
    /** JSON snapshot of the evidence the decision used. */
    evidence: text('evidence'),
    /** Mode the gate was in when it decided: shadow | live. */
    mode: text('mode').notNull(),
    /** Set when a live decision was carried out. */
    actedAt: integer('acted_at', { mode: 'timestamp' }),
    /** approve | reject — the admin's own later decision on this listing. */
    humanDecision: text('human_decision'),
    humanAt: integer('human_at', { mode: 'timestamp' }),
    /** A live decision an admin reversed from the automation panel. */
    undoneAt: integer('undone_at', { mode: 'timestamp' }),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => ({
    gateServerIdx: uniqueIndex('idx_auto_decisions_gate_server').on(
      table.gate,
      table.serverId,
    ),
    gateCreatedIdx: index('idx_auto_decisions_gate_created').on(
      table.gate,
      table.createdAt,
    ),
    serverIdx: index('idx_auto_decisions_server').on(table.serverId),
  }),
);

/**
 * Every admin reject (pending submission) and unpublish (live listing), with
 * the reason codes from lib/moderationReasons.ts and a snapshot of the
 * listing. A rejected row is deleted from `servers`, so this is the only
 * record of what it was — the labels the automation gates are tuned against.
 */
export const moderationDecisions = sqliteTable(
  'moderation_decisions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    serverId: text('server_id').notNull(),
    /** reject | unpublish */
    action: text('action').notNull(),
    /** JSON array of ModerationReason codes; empty when none was given (bulk triage). */
    reasons: text('reasons').notNull(),
    /** Free text for 'other', or any extra context. */
    note: text('note'),
    /** Reject only: the text the submitter was emailed (and sees on their dashboard). */
    feedback: text('feedback'),
    /** Where the decision was made: modal | triage | listings | gate | audit. */
    source: text('source').notNull(),
    /** JSON: name, description, urls, category, submitter, tool names. */
    snapshot: text('snapshot').notNull(),
    /** What the automation gate had decided, if it had: approve | reject | hold. */
    gateDecision: text('gate_decision'),
    decidedBy: text('decided_by'),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => ({
    createdIdx: index('idx_moderation_decisions_created').on(table.createdAt),
    serverIdx: index('idx_moderation_decisions_server').on(table.serverId),
  }),
);

/**
 * Bounded per-listing health-check history — the health cron's existing
 * healthy/unhealthy verdict (primary URL reachability), persisted per pass
 * instead of only overwriting servers.healthStatus/isVerifiedActive. Lets the
 * detail page show a trend ("29/30 checks healthy this week") instead of a
 * single point-in-time badge, which reads as a false alarm on one transient
 * blip (confirmed in practice: our own listing showed "Unreachable" from a
 * one-off Worker memory spike, not a real outage).
 *
 * Deliberately NOT unbounded: /api/cron/health trims each server_id to the
 * most recent HEALTH_HISTORY_LIMIT rows right after inserting, so this stays
 * flat-sized forever rather than growing with total checks performed.
 */
export const serverHealthChecks = sqliteTable(
  'server_health_checks',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    serverId: text('server_id').notNull(),
    checkedAt: integer('checked_at', { mode: 'timestamp' }).notNull(),
    healthy: integer('healthy', { mode: 'boolean' }).notNull(),
    /** Short reason on failure (e.g. "HTTP 522"). Null on success. */
    detail: text('detail'),
    /**
     * The remote-endpoint reading from this same check pass, alongside the
     * primary `healthy` signal above — lets the quality score's "Server
     * availability" component use a rolling window instead of a single live
     * snapshot (see lib/qualityScore.ts). Null when this listing has no
     * remoteEndpointUrl, or on rows predating this column.
     */
    remoteHealthy: integer('remote_healthy', { mode: 'boolean' }),
  },
  (table) => ({
    serverIdx: index('idx_health_checks_server').on(table.serverId),
    checkedIdx: index('idx_health_checks_checked').on(table.checkedAt),
  }),
);

/**
 * Outbound social queue items (RSS-backed tweet pipeline).
 *
 * Retained but no longer written or read: the X/Twitter posting automation was
 * removed after the account was suspended. The table and its rows are kept in
 * D1 so the queue history survives and the integration can be restored, so
 * nothing here should be treated as live.
 */
export const socialPosts = sqliteTable(
  'social_posts',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    /** Stable per-item id exposed in RSS <guid>. */
    guid: text('guid').notNull().unique(),
    /** Target channel (currently: twitter). */
    channel: text('channel').notNull().default('twitter'),
    /** queued | sent | failed */
    status: text('status').notNull().default('queued'),
    /** Related listing (when applicable). */
    serverId: text('server_id'),
    /** Full tweet body that downstream automation should post. */
    tweetText: text('tweet_text').notNull(),
    /** producer source: highlight_cron | approval | ... */
    source: text('source'),
    /** Optional idempotency key (e.g. one item per cron slot). */
    dedupeKey: text('dedupe_key').unique(),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .$defaultFn(() => new Date()),
    sentAt: integer('sent_at', { mode: 'timestamp' }),
  },
  (table) => ({
    createdIdx: index('idx_social_posts_created').on(table.createdAt),
    statusCreatedIdx: index('idx_social_posts_status_created').on(
      table.status,
      table.createdAt,
    ),
    serverIdx: index('idx_social_posts_server').on(table.serverId),
  }),
);

/**
 * User-submitted star rating + optional written comment for a listing. The
 * rating publishes immediately (no approval — it feeds the quality score's
 * community-engagement component right away, see lib/qualityScore.ts) while
 * a written comment is held behind `commentStatus` until an admin approves
 * it (spam/abuse gate) — see the approve_review_comment/reject_review_comment
 * actions in app/api/admin/action/route.ts. `comment` staying non-null after
 * rejection (rather than being cleared) is deliberate: it lets an admin who
 * revisits the queue see what was rejected, and lets a user's own composer
 * show them their last submission even if it never went public.
 *
 * One row per (server, user) — a resubmission upserts in place via
 * onConflictDoUpdate on idx_reviews_server_user rather than appending a new
 * row, so a user can revise their own review instead of stacking duplicates.
 * Autoincrement `id` (rather than a bare composite PK like upvote_records)
 * exists so a single row can be addressed by the plain `id: string` shape
 * POST /api/admin/action already uses for every other moderation action.
 */
export const reviews = sqliteTable(
  'reviews',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    serverId: text('server_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** 1-5. */
    rating: integer('rating').notNull(),
    /** Optional written review. Null = rating-only submission. */
    comment: text('comment'),
    /** none (no comment given) | pending | approved | rejected. Only gates the
     * comment *text* — the rating above always counts regardless of this value. */
    commentStatus: text('comment_status').notNull().default('none'),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer('updated_at', { mode: 'timestamp' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => ({
    serverUserUnique: uniqueIndex('idx_reviews_server_user').on(
      table.serverId,
      table.userId,
    ),
    serverIdx: index('idx_reviews_server').on(table.serverId),
    commentStatusIdx: index('idx_reviews_comment_status').on(
      table.commentStatus,
    ),
  }),
);

/**
 * Anonymous "something's wrong with this listing" flags — admin triage only,
 * deliberately never a direct input to the public quality score (see
 * lib/qualityScore.ts) to avoid a mass-report abuse vector; an admin who
 * confirms a report acts on the listing itself (edit/unpublish) through the
 * existing tools, and *that* is what actually moves the score. No login
 * required (lower friction than reviews — the visitor most motivated to
 * report is mid-frustration with something broken), so abuse resistance is
 * Turnstile plus a soft rate limit here rather than a DB-level uniqueness
 * constraint — multiple genuine reports on one listing are a real signal,
 * not spam, and must not be deduped away.
 */
export const reports = sqliteTable(
  'reports',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    serverId: text('server_id').notNull(),
    /** broken_install | misleading | malicious | dead_link | other */
    reason: text('reason').notNull(),
    /** Optional free-text elaboration, length-capped by the route. */
    details: text('details'),
    /** Salted hash of the reporter's IP (see lib/upvoteHash.ts), scoped to a
     * fixed 'report' bucket rather than per-listing — used only for the soft
     * rate limit below, never displayed. Null if the hashing pepper isn't
     * configured (fails open, same convention as upvote/view dedup). */
    reporterIpHash: text('reporter_ip_hash'),
    /** open | reviewed | dismissed — admin triage state. */
    status: text('status').notNull().default('open'),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .$defaultFn(() => new Date()),
    reviewedAt: integer('reviewed_at', { mode: 'timestamp' }),
  },
  (table) => ({
    serverIdx: index('idx_reports_server').on(table.serverId),
    statusIdx: index('idx_reports_status').on(table.status),
    createdIdx: index('idx_reports_created').on(table.createdAt),
    /** Powers the soft rate-limit lookup: "how many reports has this hashed IP
     * filed recently" without a full table scan. */
    ipCreatedIdx: index('idx_reports_ip_created').on(
      table.reporterIpHash,
      table.createdAt,
    ),
  }),
);

/**
 * Who may not submit: an admin's "Block submitter" in /admin writes one row per
 * email, email domain and IP hash. Every public intake (listing submit, agent
 * API/MCP tool, ad checkout, newsletter, magic-link sign-in) refuses a match.
 * Added after the Nov 2026 SSRF/XSS probe run, when the only lever was
 * rejecting each listing by hand.
 */
export const submitterBlocks = sqliteTable(
  'submitter_blocks',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    /** 'email' | 'domain' | 'ip' */
    kind: text('kind').notNull(),
    /** Lowercased email or domain, or the salted IP hash. */
    value: text('value').notNull(),
    reason: text('reason'),
    /** The listing or ad the block was made from, for context in /admin. */
    sourceId: text('source_id'),
    createdBy: text('created_by'),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => ({
    kindValueIdx: uniqueIndex('idx_submitter_blocks_kind_value').on(
      table.kind,
      table.value,
    ),
  }),
);

/**
 * Salted hash of the IP each human/agent submission came from
 * (lib/submitterBlocks.ts), so /admin can block that connection along with
 * the email. Never the raw IP. Its own table because servers is at D1's
 * 100-column cap. No row for ingested listings or anything submitted before
 * Nov 2026.
 */
export const submissionIps = sqliteTable(
  'submission_ips',
  {
    serverId: text('server_id').primaryKey(),
    ipHash: text('ip_hash').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => ({
    ipHashIdx: index('idx_submission_ips_ip_hash').on(table.ipHash),
  }),
);

/**
 * Universal sponsor advertisements (logo + copy + CTA link across directory, sidebar, articles).
 * Sold in 1,000 impression credit blocks with weighted CPM bidding.
 */
export const sponsorAds = sqliteTable(
  'sponsor_ads',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    advertiserEmail: text('advertiser_email').notNull(),
    /** Salted hash of the creator's IP, same as submission_ips.ip_hash. */
    advertiserIpHash: text('advertiser_ip_hash'),
    /** Set when the creator was signed in — links the campaign into their /dashboard alongside MCP listings. Nullable: ad creation never requires login. */
    advertiserUserId: text('advertiser_user_id'),
    title: text('title').notNull(),
    description: text('description').notNull(),
    ctaText: text('cta_text').notNull().default('Learn More'),
    targetUrl: text('target_url').notNull(),
    logoUrl: text('logo_url').notNull(),
    /** 'all' | 'directory_inline' | 'detail_sidebar' | 'blog_guide' | 'header_banner' */
    placement: text('placement').notNull().default('all'),
    /** CPM in cents (e.g. 500 = $5.00 / 1k impressions). Multiplies display weight. */
    bidCpm: integer('bid_cpm').notNull().default(500),
    /** Total impressions purchased (e.g. 5000) */
    totalImpressionsPurchased: integer('total_impressions_purchased')
      .notNull()
      .default(1000),
    /** Total impressions served so far */
    impressionsServed: integer('impressions_served').notNull().default(0),
    /** Total clicks recorded */
    clicksCount: integer('clicks_count').notNull().default(0),
    /** 'pending_approval' | 'active' | 'paused' | 'completed' | 'rejected' */
    status: text('status').notNull().default('pending_approval'),
    rejectionReason: text('rejection_reason'),
    stripeSessionId: text('stripe_session_id'),
    stripePaymentIntentId: text('stripe_payment_intent_id'),
    /** Stripe's hosted invoice page (view + download PDF) — set by the webhook once payment completes. */
    stripeInvoiceUrl: text('stripe_invoice_url'),
    amountPaidCents: integer('amount_paid_cents').notNull().default(0),
    /** Set once an abandoned-checkout reminder email has gone out, so it's only ever sent once. */
    abandonedReminderSentAt: integer('abandoned_reminder_sent_at', {
      mode: 'timestamp',
    }),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .$defaultFn(() => new Date()),
    approvedAt: integer('approved_at', { mode: 'timestamp' }),
    completedAt: integer('completed_at', { mode: 'timestamp' }),
    /** Advertiser-proposed copy/link edit awaiting admin approval — JSON AdRevision (lib/adRevision.ts). The live fields keep serving until it's approved. */
    pendingRevision: text('pending_revision'),
  },
  (table) => ({
    statusIdx: index('idx_sponsor_ads_status').on(table.status),
    placementStatusIdx: index('idx_sponsor_ads_placement_status').on(
      table.placement,
      table.status,
    ),
    advertiserEmailIdx: index('idx_sponsor_ads_email').on(
      table.advertiserEmail,
    ),
    advertiserUserIdx: index('idx_sponsor_ads_user').on(table.advertiserUserId),
    createdIdx: index('idx_sponsor_ads_created').on(table.createdAt),
  }),
);

/**
 * Event-level ad analytics for impressions and clicks.
 */
export const sponsorAdLogs = sqliteTable(
  'sponsor_ad_logs',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    adId: text('ad_id')
      .notNull()
      .references(() => sponsorAds.id, { onDelete: 'cascade' }),
    /** 'impression' | 'click' | 'ai_injection' */
    eventType: text('event_type').notNull(),
    placement: text('placement').notNull(),
    sessionHash: text('session_hash'),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => ({
    adIdx: index('idx_ad_logs_ad').on(table.adId),
    eventIdx: index('idx_ad_logs_event').on(table.eventType),
    createdIdx: index('idx_ad_logs_created').on(table.createdAt),
  }),
);

/**
 * Back-office admin audit trail (ADR 0006, jackalope-digital-hub).
 * One row per mutation made through the /api/backoffice/* adapter. Additive and
 * self-contained — nothing in the app writes here except lib/backoffice.
 */
export const adminAudit = sqliteTable(
  'admin_audit',
  {
    id: text('id').primaryKey(),
    connectorId: text('connector_id').notNull(),
    actorId: text('actor_id').notNull(),
    requestId: text('request_id').notNull(),
    action: text('action').notNull(),
    targetType: text('target_type').notNull(),
    targetId: text('target_id').notNull(),
    /** JSON string, or null. */
    before: text('before'),
    /** JSON string, or null. */
    after: text('after'),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => ({
    createdIdx: index('idx_admin_audit_created').on(table.createdAt),
    targetIdx: index('idx_admin_audit_target').on(
      table.targetType,
      table.targetId,
    ),
  }),
);

/**
 * RETIRED (Nov 2026): the in-repo blog pipeline was removed when LopeBase took
 * over writing and publishing posts (see lib/blog.ts). Nothing reads or writes
 * these three tables any more; they are kept only until a migration drops them.
 * What they held:
 *
 * - `content_index`: every indexable page the pipeline must not cannibalize or
 *   duplicate — published posts, guides, /best and /clients hubs, and in-flight
 *   drafts — with a Workers AI embedding for semantic comparison. Fed by the
 *   pipeline's own sync (blog manifest + static hub registry) and by
 *   POST /api/cron/blog-corpus for anything else.
 * - `blog_topics`: the keyword queue (seeded from lib/blogPipeline/seeds.ts and
 *   topped up by LLM ideation), each checked against content_index before use.
 * - `blog_drafts`: generated posts moving through write → review → revise until
 *   `ready` (pulled into content/blog by scripts/pull-blog-drafts.mjs),
 *   `needs_human`, or `rejected`.
 */
export const contentIndex = sqliteTable(
  'content_index',
  {
    /** Site-relative URL path, e.g. /blog/foo or /best/postgres. */
    url: text('url').primaryKey(),
    /** 'blog' | 'guide' | 'best' | 'client' | 'draft' | 'external' */
    kind: text('kind').notNull(),
    title: text('title').notNull(),
    primaryKeyword: text('primary_keyword'),
    excerpt: text('excerpt'),
    /** JSON number[] (bge-small, 384 dims). Null until embedded. */
    embedding: text('embedding'),
    /** Hash of the embedded text so unchanged rows are not re-embedded. */
    contentHash: text('content_hash').notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => ({
    kindIdx: index('idx_content_index_kind').on(table.kind),
  }),
);

export const blogTopics = sqliteTable(
  'blog_topics',
  {
    id: text('id').primaryKey(),
    /** Normalized primary keyword — unique so seeds and ideas never double-queue. */
    keyword: text('keyword').notNull(),
    /** JSON string[] of secondary keywords. */
    secondaryKeywords: text('secondary_keywords'),
    /** 'informational' | 'comparison' | 'how-to' | 'troubleshooting' | 'news' */
    intent: text('intent').notNull(),
    angle: text('angle').notNull(),
    cluster: text('cluster').notNull(),
    /** 'seed' | 'ideation' | 'manual' */
    source: text('source').notNull(),
    priority: integer('priority').notNull().default(50),
    /** 'queued' | 'claimed' | 'drafted' | 'blocked' */
    status: text('status').notNull().default('queued'),
    /** Why a topic was blocked (e.g. cannibalizes /best/postgres). */
    blockedReason: text('blocked_reason'),
    attempts: integer('attempts').notNull().default(0),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .$defaultFn(() => new Date()),
    claimedAt: integer('claimed_at', { mode: 'timestamp' }),
  },
  (table) => ({
    keywordIdx: uniqueIndex('idx_blog_topics_keyword').on(table.keyword),
    statusIdx: index('idx_blog_topics_status').on(table.status, table.priority),
  }),
);

export const blogDrafts = sqliteTable(
  'blog_drafts',
  {
    id: text('id').primaryKey(),
    topicId: text('topic_id').notNull(),
    slug: text('slug').notNull(),
    title: text('title').notNull(),
    excerpt: text('excerpt').notNull(),
    primaryKeyword: text('primary_keyword').notNull(),
    /** JSON string[] */
    tags: text('tags').notNull(),
    /** JSON {q,a}[] */
    faq: text('faq').notNull(),
    /** Markdown body (no frontmatter, no H1). */
    content: text('content').notNull(),
    /**
     * 'review' (awaiting self-review) | 'revise' (has issues to fix) |
     * 'ready' | 'needs_human' | 'rejected' | 'exported'
     */
    status: text('status').notNull(),
    /** Write + revise passes so far. */
    iterations: integer('iterations').notNull().default(1),
    /** JSON: latest review scores, issues, and similarity report. */
    review: text('review'),
    /** JSON {url,title,anchor}[] — older pages that should link to this post once live. */
    backlinkSuggestions: text('backlink_suggestions'),
    model: text('model'),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer('updated_at', { mode: 'timestamp' })
      .notNull()
      .$defaultFn(() => new Date()),
    exportedAt: integer('exported_at', { mode: 'timestamp' }),
  },
  (table) => ({
    slugIdx: uniqueIndex('idx_blog_drafts_slug').on(table.slug),
    statusIdx: index('idx_blog_drafts_status').on(table.status),
  }),
);

/**
 * One row per conversion (listing submission, paid listing upgrade, paid ad
 * campaign) with where that visitor came from — the admin Acquisition view and
 * the LopeBase adapter aggregate this. Attribution comes from the first-party
 * `allmcps_src` cookie (lib/attribution.ts), written only after analytics
 * consent; `heardFrom` is the optional self-reported answer on the submit form.
 * No email or IP is stored here.
 */
export const conversions = sqliteTable(
  'conversions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    /** 'submission' | 'purchase' | 'ad_purchase' */
    kind: text('kind').notNull(),
    serverId: text('server_id'),
    adId: text('ad_id'),
    /** PaidSku for purchases; 'sponsor_ad' for ad campaigns. */
    sku: text('sku'),
    amountCents: integer('amount_cents').notNull().default(0),
    /** paid | search | ai | social | email | referral | directory | direct | unknown (lib/attribution.ts classifyChannel). */
    channel: text('channel').notNull().default('unknown'),
    refHost: text('ref_host'),
    utmSource: text('utm_source'),
    utmMedium: text('utm_medium'),
    utmCampaign: text('utm_campaign'),
    landingPath: text('landing_path'),
    /** When the attributed visit happened (cookie timestamp). */
    firstSeenAt: integer('first_seen_at', { mode: 'timestamp' }),
    /** Self-reported "How did you hear about us?" key (HEARD_FROM_OPTIONS). */
    heardFrom: text('heard_from'),
    /** Stripe Checkout session id; unique so webhook retries don't double count. */
    stripeSessionId: text('stripe_session_id'),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => ({
    createdIdx: index('idx_conversions_created').on(table.createdAt),
    kindCreatedIdx: index('idx_conversions_kind_created').on(
      table.kind,
      table.createdAt,
    ),
    serverIdx: index('idx_conversions_server').on(table.serverId),
    stripeSessionIdx: uniqueIndex('idx_conversions_stripe_session').on(
      table.stripeSessionId,
    ),
  }),
);

/**
 * Agentic Commerce Protocol checkout sessions (lib/acp.ts). Line items are
 * stored as the agent asked for them; prices are recomputed on every read so
 * a stale session can never charge an old price.
 */
export const acpCheckoutSessions = sqliteTable(
  'acp_checkout_sessions',
  {
    id: text('id').primaryKey(),
    /** sha256 of the agent token that created it; only that agent can see or change it. */
    agentTokenHash: text('agent_token_hash').notNull(),
    /** not_ready_for_payment | ready_for_payment | complete_in_progress | completed | canceled */
    status: text('status').notNull(),
    /** JSON [{ id, quantity }] as requested. */
    items: text('items').notNull(),
    /** JSON ACP Buyer, if given. */
    buyer: text('buyer'),
    stripePaymentIntentId: text('stripe_payment_intent_id'),
    /** Cents charged, set on completion. */
    amountPaidCents: integer('amount_paid_cents'),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
    expiresAt: integer('expires_at', { mode: 'timestamp' }).notNull(),
  },
  (table) => ({
    agentIdx: index('idx_acp_sessions_agent').on(table.agentTokenHash),
  }),
);

/** ACP Idempotency-Key replay store: one row per (agent, key), kept 24h. */
export const acpIdempotencyKeys = sqliteTable(
  'acp_idempotency_keys',
  {
    agentTokenHash: text('agent_token_hash').notNull(),
    key: text('key').notNull(),
    /** sha256 of method + path + body, to spot a key reused for a different request. */
    requestHash: text('request_hash').notNull(),
    /** Null while the first request is still running. */
    responseStatus: integer('response_status'),
    responseBody: text('response_body'),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.agentTokenHash, table.key] }),
    createdIdx: index('idx_acp_idempotency_created').on(table.createdAt),
  }),
);

/**
 * Listings each weekly digest featured, one row per (campaign, listing). The digest
 * skips anything featured in recent sends so "trending" doesn't rerun last week.
 */
export const newsletterFeatures = sqliteTable(
  'newsletter_features',
  {
    /** utm_campaign of the send, e.g. `digest-2026-w48`. */
    campaign: text('campaign').notNull(),
    serverId: text('server_id').notNull(),
    /** pick | new | trending */
    slot: text('slot').notNull(),
    featuredAt: integer('featured_at', { mode: 'timestamp' }).notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.campaign, table.serverId] }),
    featuredIdx: index('idx_newsletter_features_featured').on(table.featuredAt),
  }),
);
