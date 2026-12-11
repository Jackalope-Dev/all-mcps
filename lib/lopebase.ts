import {
  type AdminAdapter,
  cachedCheck,
  createAdminAdapter,
  memoryAuditStore,
  type Page,
  type ServiceCheck,
  signedAuth,
} from '@lopebase/adapter';
import {
  and,
  asc,
  count,
  countDistinct,
  eq,
  gt,
  gte,
  like,
  or,
} from 'drizzle-orm';
import type { DrizzleD1Database } from 'drizzle-orm/d1';
import { servers, users } from '../db/schema';
import { acquisitionForLopebase, loadConversions } from './conversions';
import { swrEdgeCache } from './edgeCache';
import { PAID_PRODUCTS } from './pricing';

/**
 * Read-only LopeBase admin adapter, mounted at /api/lopebase.
 *
 * LopeBase (our ops console) calls it with HMAC-signed requests keyed on
 * LOPEBASE_SIGNING_SECRET. It exposes counts plus two resources (users,
 * listings) cut down to the fields declared below; there are no updates or
 * actions. Personal fields (emails, names) leave masked — the owner chose
 * "masked" when this was set up.
 *
 * Data access goes through `LopebaseStore` so the conformance suite can run
 * against an in-memory store without D1.
 */

type Row = Record<string, unknown>;

type ListArgs = { limit: number; cursor?: string; search?: string };

export interface LopebaseStore {
  stats(): Promise<Record<string, number>>;
  listUsers(args: ListArgs): Promise<Page<Row>>;
  getUser(id: string): Promise<Row | null>;
  listListings(args: ListArgs): Promise<Page<Row>>;
  getListing(id: string): Promise<Row | null>;
  /** Last-28-day acquisition aggregates (see acquisitionForLopebase). */
  acquisition(): Promise<Acquisition>;
}

type Acquisition = ReturnType<typeof acquisitionForLopebase>;

/** In-memory pagination for small aggregate lists; the cursor is an offset. */
function pageOf(
  rows: Row[],
  { limit, cursor }: { limit?: number; cursor?: string },
): Page<Row> {
  const start = Math.max(0, Number(cursor) || 0);
  const size = clampLimit(limit);
  const kept = rows.slice(start, start + size);
  return start + size < rows.length
    ? { rows: kept, nextCursor: String(start + size) }
    : { rows: kept };
}

const AMOUNT_FIELDS = [
  {
    name: 'conversions',
    label: 'Conversions (28d)',
    type: 'number',
    inList: true,
  },
  {
    name: 'paid_conversions',
    label: 'Paid (28d)',
    type: 'number',
    inList: true,
  },
  {
    name: 'revenue_usd',
    label: 'Revenue USD (28d)',
    type: 'number',
    inList: true,
  },
] as const;

const PREMIUM_MONTHLY_USD = PAID_PRODUCTS.premium_monthly.unitAmount / 100;

export function createLopebaseAdapter(opts: {
  secrets: (string | undefined)[];
  store: LopebaseStore;
  services?: ServiceCheck[];
}): AdminAdapter {
  const { store } = opts;
  return createAdminAdapter({
    connectorId: 'all-mcps',
    personalData: 'masked',
    authenticate: signedAuth({
      secrets: opts.secrets,
      capabilities: ['users.read', 'system.read'],
    }),
    audit: memoryAuditStore(), // read-only: nothing is written
    services: opts.services,
    async overview() {
      return { attentionItems: [], stats: await store.stats() };
    },
    resources: [
      {
        name: 'users',
        label: 'Users',
        readCapability: 'users.read',
        fields: [
          { name: 'id', label: 'ID', type: 'string' },
          { name: 'name', label: 'Name', type: 'string', inList: true },
          { name: 'email', label: 'Email', type: 'string', inList: true },
          {
            name: 'role',
            label: 'Role',
            type: 'enum',
            enumValues: ['user', 'admin'],
            inList: true,
          },
          // Null for accounts created before the column existed (0076).
          { name: 'created_at', label: 'Signed up', type: 'date' },
        ],
        list: ({ limit, cursor, search }) =>
          store.listUsers({ limit: clampLimit(limit), cursor, search }),
        get: (id) => store.getUser(id),
      },
      {
        name: 'listings',
        label: 'MCP listings',
        readCapability: 'users.read',
        fields: [
          { name: 'id', label: 'ID', type: 'string' },
          { name: 'name', label: 'Name', type: 'string', inList: true },
          { name: 'category', label: 'Category', type: 'string', inList: true },
          { name: 'status', label: 'Status', type: 'string', inList: true },
          {
            name: 'premium_status',
            label: 'Premium',
            type: 'enum',
            enumValues: ['free', 'active', 'past_due', 'canceled'],
            inList: true,
          },
          { name: 'is_official', label: 'Official', type: 'boolean' },
          {
            name: 'owner_verified',
            label: 'Verified owner',
            type: 'boolean',
          },
          { name: 'health_status', label: 'Health', type: 'string' },
          { name: 'github_stars', label: 'GitHub stars', type: 'number' },
          {
            name: 'created_at',
            label: 'Submitted',
            type: 'date',
            inList: true,
          },
        ],
        list: ({ limit, cursor, search }) =>
          store.listListings({ limit: clampLimit(limit), cursor, search }),
        get: (id) => store.getListing(id),
      },
      // LopeBase's standard acquisition resources: aggregates of submissions
      // and paid orders by where the visitor came from. No personal data.
      {
        name: 'acquisition_sources',
        label: 'Acquisition sources',
        readCapability: 'system.read',
        fields: [
          { name: 'id', label: 'ID', type: 'string' },
          { name: 'channel', label: 'Channel', type: 'string', inList: true },
          { name: 'source', label: 'Source', type: 'string', inList: true },
          ...AMOUNT_FIELDS,
        ],
        list: async (args) => pageOf((await store.acquisition()).sources, args),
        get: async (id) =>
          (await store.acquisition()).sources.find((r) => r.id === id) ?? null,
      },
      {
        name: 'acquisition_landing_pages',
        label: 'Acquisition landing pages',
        readCapability: 'system.read',
        fields: [
          { name: 'id', label: 'ID', type: 'string' },
          { name: 'path', label: 'Landing page', type: 'string', inList: true },
          ...AMOUNT_FIELDS,
        ],
        list: async (args) =>
          pageOf((await store.acquisition()).landingPages, args),
        get: async (id) =>
          (await store.acquisition()).landingPages.find((r) => r.id === id) ??
          null,
      },
    ],
  });
}

const CHECK_CACHE = { ttlMs: 30_000, failureTtlMs: 10_000 };

/** Bindings and secrets the service checks read, resolved per health poll. */
export type ServiceDeps = {
  db: D1Database;
  isrCache?: R2Bucket;
  logos: R2Bucket;
  vectors: VectorizeIndex;
  jobs?: Fetcher;
  resendApiKey?: string;
};

/**
 * What the app cannot work without, for GET /api/lopebase/health. Each check
 * makes the cheapest call with the app's own bindings/credentials. Build this
 * once at module scope so `cachedCheck` survives across requests.
 */
export function lopebaseServices(
  deps: () => Promise<ServiceDeps>,
): ServiceCheck[] {
  // The health route is public, so every check is cached: a burst of polls
  // costs one D1 read / R2 op / jobs invocation / Resend call per window.
  const checks: ServiceCheck[] = [
    {
      id: 'db',
      label: 'D1 database',
      check: async () => {
        await (await deps()).db.prepare('select 1').first();
      },
    },
    {
      id: 'isr-cache',
      label: 'ISR cache (R2)',
      check: async () => {
        const { isrCache } = await deps();
        if (!isrCache) return false;
        await isrCache.head('lopebase-health');
      },
    },
    {
      id: 'logos',
      label: 'Logos (R2)',
      critical: false,
      check: async () => {
        await (await deps()).logos.head('lopebase-health');
      },
    },
    {
      id: 'vectorize',
      label: 'Search index (Vectorize)',
      critical: false,
      check: async () => {
        await (await deps()).vectors.describe();
      },
    },
    {
      // The jobs Worker has no public routes; a 404 from it proves the
      // isolate is up and the binding is wired.
      id: 'jobs',
      label: 'Jobs worker',
      critical: false,
      check: async () => {
        const { jobs } = await deps();
        if (!jobs) return false;
        const res = await jobs.fetch('https://jobs.internal/lopebase-health');
        await res.body?.cancel();
        return res.status < 500;
      },
    },
    {
      id: 'resend',
      label: 'Email (Resend)',
      critical: false,
      check: async () => {
        const { resendApiKey } = await deps();
        if (!resendApiKey) return false;
        const res = await fetch('https://api.resend.com/domains', {
          headers: { authorization: `Bearer ${resendApiKey}` },
        });
        if (res.ok) {
          await res.body?.cancel();
          return true;
        }
        // A send-only key can't list domains, but Resend only says
        // "restricted" to a key it recognised, so the key itself is valid.
        const body = (await res.json().catch(() => null)) as {
          name?: string;
        } | null;
        return body?.name === 'restricted_api_key';
      },
    },
  ];
  return checks.map((s) => cachedCheck(s, CHECK_CACHE));
}

function clampLimit(limit: number | undefined): number {
  return Math.min(Math.max(limit ?? 25, 1), 100);
}

/** Cursor pagination on the primary key: fetch one extra row to know if there's a next page. */
function page(rows: Row[], limit: number): Page<Row> {
  if (rows.length <= limit) return { rows };
  const kept = rows.slice(0, limit);
  return { rows: kept, nextCursor: String(kept[kept.length - 1].id) };
}

const listingColumns = {
  id: servers.id,
  name: servers.name,
  category: servers.category,
  status: servers.status,
  premium_status: servers.premiumStatus,
  is_official: servers.isOfficial,
  owner_verified: servers.ownerVerified,
  health_status: servers.healthStatus,
  github_stars: servers.githubStars,
  created_at: servers.createdAt,
};

const userColumns = {
  id: users.id,
  name: users.name,
  email: users.email,
  role: users.role,
  created_at: users.createdAt,
};

const STATS_CACHE_KEY = 'lopebase/stats/v1';
const STATS_CACHE = { freshMs: 15 * 60 * 1000, maxAgeSeconds: 6 * 60 * 60 };

export function d1LopebaseStore(db: DrizzleD1Database): LopebaseStore {
  const acquisition = async () =>
    acquisitionForLopebase(await loadConversions(db, 28));
  const loadStats = async (): Promise<Record<string, number>> => {
    const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const [
      [userCount],
      [listingCount],
      [liveCount],
      [newListings],
      [paying],
      signups,
      acquired,
    ] = await Promise.all([
      db.select({ n: count() }).from(users),
      db.select({ n: count() }).from(servers),
      db
        .select({ n: count() })
        .from(servers)
        .where(eq(servers.status, 'active')),
      db
        .select({ n: count() })
        .from(servers)
        .where(gte(servers.createdAt, weekAgo)),
      db
        .select({ n: countDistinct(servers.stripeSubscriptionId) })
        .from(servers)
        .where(eq(servers.premiumStatus, 'active')),
      // users.created_at exists from migration 0076 and is null on older
      // rows, so this counts real signups only from that deploy onward.
      // Left out (not zero) if the column is missing.
      db
        .select({ n: count() })
        .from(users)
        .where(gte(users.createdAt, weekAgo))
        .then(([row]) => row.n)
        .catch((err) => {
          console.error('[lopebase] signup stats failed:', err);
          return null;
        }),
      // Optional extra: if the conversions table is missing (deploy before
      // migration) the core stats must still load.
      acquisition().catch((err) => {
        console.error('[lopebase] acquisition stats failed:', err);
        return null;
      }),
    ]);
    return {
      users: userCount.n,
      // LopeBase's standard name for new accounts in the last 7 days.
      ...(signups === null ? {} : { signups_7d: signups }),
      listings: listingCount.n,
      listings_live: liveCount.n,
      listings_submitted_7d: newListings.n,
      paying_customers: paying.n,
      mrr_usd: paying.n * PREMIUM_MONTHLY_USD,
      ...acquired?.stats,
    };
  };
  return {
    acquisition,

    // LopeBase polls the overview every few minutes, and the paying count is
    // a full scan of servers (premium_status has no index): ~550 scans and
    // ~28M rows read a day, on the same D1 that answers "overloaded" to page
    // renders. Admin counts don't need to be live, so serve them from the
    // shared cache and reload at most every STATS_CACHE.freshMs.
    async stats() {
      return (
        (await swrEdgeCache(STATS_CACHE_KEY, STATS_CACHE, loadStats)) ??
        loadStats()
      );
    },

    async listUsers({ limit, cursor, search }) {
      const q = search ? `%${search}%` : undefined;
      const rows = await db
        .select(userColumns)
        .from(users)
        .where(
          and(
            cursor ? gt(users.id, cursor) : undefined,
            q ? or(like(users.name, q), like(users.email, q)) : undefined,
          ),
        )
        .orderBy(asc(users.id))
        .limit(limit + 1);
      return page(rows, limit);
    },

    async getUser(id) {
      const [row] = await db
        .select(userColumns)
        .from(users)
        .where(eq(users.id, id))
        .limit(1);
      return row ?? null;
    },

    async listListings({ limit, cursor, search }) {
      const rows = await db
        .select(listingColumns)
        .from(servers)
        .where(
          and(
            cursor ? gt(servers.id, cursor) : undefined,
            search ? like(servers.name, `%${search}%`) : undefined,
          ),
        )
        .orderBy(asc(servers.id))
        .limit(limit + 1);
      return page(rows, limit);
    },

    async getListing(id) {
      const [row] = await db
        .select(listingColumns)
        .from(servers)
        .where(eq(servers.id, id))
        .limit(1);
      return row ?? null;
    },
  };
}
