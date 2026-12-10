/**
 * Cron job tables and the site/jobs Worker split, kept free of the OpenNext
 * build import so it can be unit-tested. custom-worker.ts dispatches these.
 */

export type CronJob = {
  /** Route to invoke (POST). */
  path: string;
  /**
   * Name of the Worker secret whose value authorizes this route as
   * `Authorization: Bearer <secret>`. This is a runtime secret, not part of
   * the generated `CloudflareEnv` type, so we read it dynamically.
   *
   * Every route checks this via `isCronAuthorized` (lib/cronAuth.ts), which
   * accepts `CRON_SECRET` and `ADMIN_SECRET` side by side while the rename is
   * in flight. It grants cron access only — admin routes are gated on the
   * `role` column, not on any secret.
   */
  secretVar: 'CRON_SECRET';
  /**
   * Optional gate. Jobs without a gate run on every tick of whichever
   * schedule they belong to (FAST_JOBS or SLOW_JOBS below). Jobs with a gate
   * only run on ticks where it also returns true.
   */
  shouldRun?: (now: Date) => boolean;
  /**
   * One of several identical backlog runs in a tick. When a run's response
   * says `drained: true`, the tick skips its remaining runs of the same path
   * instead of re-scanning for work that isn't there.
   */
  drainable?: boolean;
};

/** True on the fast tick at hh:30 for any of `hours` (UTC). */
function atHalfPast(hours: number[]) {
  return (now: Date) =>
    now.getUTCMinutes() === 30 && hours.includes(now.getUTCHours());
}

const CATALOG_SOURCING_JOBS: CronJob[] = [
  // The official registry on every fast tick. It took ~2k new entries a day
  // in Dec 2026, past what six 4-hourly runs of at most 40 could insert, so
  // its cursor never caught up. Each run reads from the cursor (the last run
  // that left nothing behind), so a quiet tick costs a page or two.
  {
    path: '/api/cron/ingest?source=registry&hours=1',
    secretVar: 'CRON_SECRET',
  },
  {
    path: '/api/cron/ingest?source=awesome',
    secretVar: 'CRON_SECRET',
    shouldRun: atHalfPast([2]),
  },
  {
    path: '/api/cron/ingest?source=npm',
    secretVar: 'CRON_SECRET',
    shouldRun: atHalfPast([3]),
  },
  {
    path: '/api/cron/ingest?source=github',
    secretVar: 'CRON_SECRET',
    shouldRun: atHalfPast([4]),
  },
  // Weekly near-duplicate sweep (app/api/cron/dedupe): retires same-repo
  // duplicates, files a report for the rest. Sundays 06:30 UTC.
  {
    path: '/api/cron/dedupe',
    secretVar: 'CRON_SECRET',
    shouldRun: (now) => now.getUTCDay() === 0 && atHalfPast([6])(now),
  },
];

// Runs every 15 min (wrangler.jsonc "*/15 * * * *") — these two used to be
// driven by a GitHub Actions workflow on the same cadence (health-check.yml,
// removed) until GH Actions usage limits forced everything cron-shaped onto
// this Worker instead.
export const FAST_JOBS: CronJob[] = [
  // Rechecks listing health, badges, stars and npm downloads.
  { path: '/api/cron/health', secretVar: 'CRON_SECRET' },
  // Catalog quality: website/homepage, logos, install hints, clean scrape chrome,
  // unpublish archived/404 GitHub repos. Every tick until the catalog is enriched.
  { path: '/api/cron/enrich', secretVar: 'CRON_SECRET' },
  // Staged dead/stale/fake cleanup: registry deprecation checks, stale-rule
  // assessment (flag → noindex → remove after a 30-day grace period), and Jev
  // triage for the admin queue. On the fast schedule because it uses no OpenAI
  // — only npm/PyPI lookups, local rules and Jev — so it is cheap to run often.
  // Bounded per tick (see the route): ~27k listings reassessed about every 17h.
  { path: '/api/cron/stale-sweep', secretVar: 'CRON_SECRET' },
  // Re-tags the existing catalog from the fixed tag vocabulary with Jev
  // (lib/tagClassifier.ts), indexable listings first. Jev only, no OpenAI,
  // so it rides the fast tick; no-ops once the catalog is tagged.
  { path: '/api/cron/tag-classify', secretVar: 'CRON_SECRET' },
  { path: '/api/cron/endpoint-discovery', secretVar: 'CRON_SECRET' },
  // Catalog ingest (app/api/cron/ingest): new servers from public sources,
  // staged as pending. On the fast ticks rather than the 4h list so its
  // bounded few minutes never queue behind the slow 4h list. The registry
  // runs every tick; the other sources daily on the :30 tick, an hour apart.
  ...CATALOG_SOURCING_JOBS,
  // Rebuilds the stored /llms-full.txt, /data.json and /llms.txt in R2
  // (app/api/cron/exports); the routes only serve those copies. Hourly on
  // the :45 tick, which no */20 batch shares; the route skips copies under
  // ~2h old, so a good export is rebuilt every 2h and a failed one next hour.
  {
    path: '/api/cron/exports',
    secretVar: 'CRON_SECRET',
    shouldRun: (now) => now.getUTCMinutes() === 45,
  },
];

// Runs every 20 min ("*/20 * * * *") when a single Worker does everything —
// own schedule so GPT writeups don't sit behind the 4h slow list or block
// 15-min health/enrich. Default batch (6) because it shares the isolate with
// live page traffic.
export const AI_CONTENT_JOBS: CronJob[] = [
  { path: '/api/cron/ai-content', secretVar: 'CRON_SECRET' },
];

// What the site's 20-min ai-content tick sends to the dedicated jobs Worker.
// Nothing else shares that isolate, so it takes the route's max batch (same
// 6-wide concurrency per wave, just more waves). Claims are atomic, so extra
// runs back to back would each take the next 24 — throughput scales with
// AI_CONTENT_DEDICATED_RUNS, and so does OpenAI spend. 6 runs (144 listings
// per tick, ~10k/day) blew past the OpenAI free daily token allowance; 1 run
// (24 per tick, ~1.7k/day) keeps us near it. Tune the run count, not the
// cadence: Cloudflare kept firing the old "*/20" for over an hour after the
// site's schedule was changed to "*/10", and never fired the jobs Worker's own.
const AI_CONTENT_DEDICATED_RUNS = 1;
// Install-only runs (?pass=install) make no OpenAI calls, so they don't count
// against that allowance. Without them installs only got the slots left after
// write-ups: ~36/h against a backlog of ~11.7k. Measured 7-16s per run vs ~90s
// for the write-up run, so 16 fit well inside the tick (~6 min of 15).
const AI_CONTENT_INSTALL_RUNS = 16;
// Setup-steps runs (/api/cron/setup-steps): README/docs fetch + one Jev call
// per listing, no OpenAI. Backlog at launch (2026-11-07): ~13.7k active
// listings with no install config. Ran at 1 run (24/tick) while the first
// batches were reviewed; 6 runs is ~430/h, so the backlog drains in ~1.5 days.
const SETUP_STEPS_RUNS = 6;
export const AI_CONTENT_JOBS_DEDICATED: CronJob[] = [
  ...Array.from({ length: AI_CONTENT_DEDICATED_RUNS }, () => ({
    path: '/api/cron/ai-content?batchSize=24',
    secretVar: 'CRON_SECRET' as const,
  })),
  ...Array.from({ length: AI_CONTENT_INSTALL_RUNS }, () => ({
    path: '/api/cron/ai-content?pass=install&batchSize=24',
    secretVar: 'CRON_SECRET' as const,
    drainable: true,
  })),
  ...Array.from({ length: SETUP_STEPS_RUNS }, () => ({
    path: '/api/cron/setup-steps?batchSize=24',
    secretVar: 'CRON_SECRET' as const,
    drainable: true,
  })),
];

// Must run on the Worker that serves pages. It deletes every ISR-cache prefix
// except the *running* build's (process.env.OPEN_NEXT_BUILD_ID), so on any
// other Worker a build-ID mismatch would wipe the site's live page cache.
// Purges R2 ISR-cache entries left behind by previous deploys' build IDs —
// see the route comment for why this exists alongside the bucket's 7-day
// lifecycle rule.
export const SITE_JOBS: CronJob[] = [
  { path: '/api/cron/isr-cache-cleanup', secretVar: 'CRON_SECRET' },
];

// Runs every 4h at :04 (wrangler.jsonc "4 */4 * * *"), clear of the :00 ticks.
export const SLOW_JOBS: CronJob[] = [
  // FAQ backfill for listings enriched before ai-content started generating FAQ
  // pairs. Every tick until the backlog is drained, then permanently no-ops. For
  // the initial backlog, drive scripts/backfill-ai-faq.mjs to drain it faster.
  { path: '/api/cron/ai-faq', secretVar: 'CRON_SECRET' },
  // Syncs semantic vector embeddings into Cloudflare Vectorize for natural language
  // search. Bounded batch per tick (see BATCH_SIZE in the route) — an earlier
  // unbounded version processed the whole catalog per tick and blew the scheduled
  // handler's time/subrequest budget, taking down every job queued after it. Every
  // tick until the catalog is indexed, then no-ops. For the initial backlog, drive
  // scripts/sync-vector-index.mjs against this endpoint to drain it faster.
  { path: '/api/cron/vector-index', secretVar: 'CRON_SECRET' },
  // Supply-chain vulnerability signal: OSV.dev existence-check + severity
  // detail fetch for each listing's install package. Bounded per tick (see
  // BATCH_SIZE/MAX_DETAIL_FETCHES in the route) so unresolved listings simply
  // roll to the next tick instead of blowing the scheduled handler's budget.
  { path: '/api/cron/vuln-scan', secretVar: 'CRON_SECRET' },
  // IndexNow catch-up — daily at 00:00 UTC tick. Sends only URLs whose
  // current version IndexNow never accepted (state in indexnow_urls), so a
  // quiet day sends nothing and the key stays out of Bing's "batch mode".
  // Catches what the per-approve ping missed or had rejected.
  {
    path: '/api/cron/indexnow',
    secretVar: 'CRON_SECRET',
    shouldRun: (now) => now.getUTCHours() === 0,
  },
  // "This week on AllMCPs" digest — weekly, not every 4h, or it would send a
  // campaign on every tick. Runs on the Monday 12:00 UTC tick only.
  {
    path: '/api/cron/newsletter-digest',
    secretVar: 'CRON_SECRET',
    shouldRun: (now) => now.getUTCDay() === 1 && now.getUTCHours() === 12,
  },
  // One-time "complete your purchase" email for sponsor-ad checkouts abandoned
  // 2+ days ago. Daily (not every 4h) so a given ad's reminder window doesn't
  // get scanned repeatedly the same day — the route is idempotent regardless
  // (abandonedReminderSentAt gates re-sends), this just avoids the extra work.
  {
    path: '/api/cron/ad-checkout-reminder',
    secretVar: 'CRON_SECRET',
    shouldRun: (now) => now.getUTCHours() === 8,
  },
  // Promotes ingested (never human-submitted) pending listings to active once
  // they've sat untouched for a week and a fresh liveness check still finds
  // them alive — see the route for the full policy. Every tick now that
  // ingest runs several times a day: a bounded batch per run (with its own
  // time budget), rotating through the queue oldest-checked first.
  { path: '/api/cron/auto-promote', secretVar: 'CRON_SECRET' },
  // 45-day retention cleanup for impression_logs and api_access_logs to prevent
  // unbounded table/index growth and D1 Time-Travel WAL storage bloat. Daily at 03:00 UTC.
  {
    path: '/api/cron/log-cleanup',
    secretVar: 'CRON_SECRET',
    shouldRun: (now) => now.getUTCHours() === 3,
  },
  // Backstop for lib/listingPageRefresh: fetches the served /mcp/[id] page of
  // every listing that should have a dofollow website link (~30) and
  // regenerates any whose cached render still says nofollow. Every tick; a
  // few dozen page loads.
  { path: '/api/cron/listing-rel-audit', secretVar: 'CRON_SECRET' },
];

/**
 * Which half of the split this deployment is (WORKER_ROLE var, wrangler.jsonc):
 * - `site`: serves allmcps.com and owns every cron schedule, but only runs
 *   SITE_JOBS itself. Every other job, scheduled or requested over HTTP, is
 *   sent to the jobs Worker over the JOBS service binding.
 * - `jobs`: the `all-mcps-jobs` Worker (`env.jobs`). No cron triggers of its
 *   own (they never fired for it, and one scheduler can't double-run); it
 *   executes whatever the site sends and serves nothing but /api/cron/*, so
 *   LLM batches and backfills never share an isolate with page traffic.
 * - unset: a single Worker doing both, as before the split.
 */
export type WorkerRole = 'site' | 'jobs' | 'all';

/**
 * Secrets the jobs Worker's cron routes read. The site Worker hands these to it
 * over the SITE_SECRETS RPC binding (SecretRelay in custom-worker.ts), so they
 * live in one place and never need re-entering per Worker. Allowlist only:
 * nothing else the site holds (Stripe, auth, Turnstile, ...) crosses over.
 */
export const JOB_SECRET_NAMES = [
  'CRON_SECRET',
  'ADMIN_SECRET',
  'OPEN_AI_API_KEY',
  'GITHUB_TOKEN',
  'RESEND_API_KEY',
  'SEQUENZY_API_KEY',
  'SEQUENZY_CAMPAIGNS_API_KEY',
  'LOPEBASE_SIGNING_SECRET',
  // Jev (lib/typesafe.ts): stale-sweep triage, auto-promote, ai-content. A
  // missing key makes every Jev call a silent no-op, so the automation gates
  // never get the evidence they need to act.
  'TYPESAFE_API_KEY',
] as const;

type SecretRelayStub = {
  jobSecrets(): Promise<Record<string, string>>;
};

export type RoleEnv = {
  WORKER_ROLE?: string;
  JOBS?: Fetcher;
  SITE_SECRETS?: SecretRelayStub;
  /** jobs Worker only: plain service binding to the site, for ISR page refreshes. */
  SITE?: Fetcher;
};

/** Picks the allowlisted job secrets that are set (non-empty strings) on `env`. */
export function pickJobSecrets(env: unknown): Record<string, string> {
  const source = (env ?? {}) as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const name of JOB_SECRET_NAMES) {
    const value = source[name];
    if (typeof value === 'string' && value !== '') out[name] = value;
  }
  return out;
}

/**
 * `env` plus any relayed secret it doesn't already have. A secret set directly
 * on the jobs Worker wins over the relayed copy; non-allowlisted keys in
 * `relayed` are ignored.
 */
export function mergeRelayedSecrets<E extends object>(
  env: E,
  relayed: Record<string, string>,
): E {
  const own = env as Record<string, unknown>;
  const missing = Object.fromEntries(
    Object.entries(pickJobSecrets(relayed)).filter(
      ([name]) => typeof own[name] !== 'string' || own[name] === '',
    ),
  );
  return Object.keys(missing).length > 0 ? { ...env, ...missing } : env;
}

export function workerRole(env: unknown): WorkerRole {
  const role = (env as RoleEnv | undefined)?.WORKER_ROLE;
  return role === 'site' || role === 'jobs' ? role : 'all';
}

export function jobsForTick(cron: string, role: WorkerRole): CronJob[] {
  // The jobs Worker has no schedules; this only matters if one is ever added.
  if (role === 'jobs') return [];
  switch (cron) {
    case '*/15 * * * *':
      return FAST_JOBS;
    // The big batches only make sense when they execute on the jobs Worker,
    // i.e. the site config that schedules them (WORKER_ROLE=site) also binds
    // JOBS. A single Worker keeps the default batch it shares with pages.
    case '*/20 * * * *':
      return role === 'site' ? AI_CONTENT_JOBS_DEDICATED : AI_CONTENT_JOBS;
    case '4 */4 * * *':
      return [...SITE_JOBS, ...SLOW_JOBS];
    default:
      // A pattern no longer (or not yet) in wrangler.jsonc, e.g. Cloudflare
      // firing a stale schedule after a change. Run nothing rather than
      // guess: falling through to the slow list would run 4-hourly jobs on
      // whatever cadence the stray pattern has.
      console.warn(`[cron] no jobs for unrecognized schedule "${cron}"`);
      return [];
  }
}

/** /api/cron/* routes the site Worker hands to the jobs Worker. */
export function isOffloadedCronPath(pathname: string): boolean {
  const path = pathname.split('?')[0];
  return (
    path.startsWith('/api/cron/') && !SITE_JOBS.some((job) => job.path === path)
  );
}
