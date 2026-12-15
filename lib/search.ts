/**
 * Shared relevance ranking for directory search — used by the browse grid
 * (client), the command palette, and the /api/v1/search + /api/mcp endpoints so
 * ordering is consistent everywhere.
 *
 * Pure and dependency-free (no catalog import), so it is safe to bundle into
 * 'use client' components.
 *
 * Model: the query is tokenized into alphanumeric terms and ALL terms must match
 * somewhere (name, category, description, or tool names) for a server to be a hit.
 * Optional synonym expansion helps "postgres" find PostgreSQL listings without
 * full embedding search.
 */

export type Searchable = {
  name: string;
  description: string;
  category: string;
  /** Optional space-joined tool names / install package for extra recall. */
  toolText?: string | null;
  /**
   * Optional AI-authored search text (summary + overview + use cases + FAQ + features).
   * Lets intent queries — "read my pdfs", "query a database" — match the use cases
   * and grounded FAQ answers even when the raw name/description don't contain those words.
   */
  extraText?: string | null;
};

/**
 * Build the AI search-text blob for a listing from its enriched fields. Pure and
 * loose-typed so it's safe to call server-side and to bundle. Bounded length keeps
 * the client feed small.
 *
 * Includes grounded FAQ Q&A so intent queries can match listing-specific answers
 * (e.g. "how do I authenticate") even when name/description lack those words.
 */
export function buildAiSearchText(
  parts: {
    aiSummary?: string | null;
    aiOverview?: string | null;
    aiUseCases?: string[] | null;
    aiFeatures?: string[] | null;
    /** Parsed `{q,a}` pairs from `ai_faq`; both sides feed search. */
    aiFaq?: Array<{ q?: string; a?: string }> | null;
    tags?: string[] | null;
    license?: string | null;
    pricingModel?: string | null;
    authType?: string | null;
    compatibleClients?: string[] | null;
  },
  maxLen = 600,
): string | null {
  const faqBits = (parts.aiFaq || []).flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const out: string[] = [];
    if (typeof item.q === 'string' && item.q.trim()) out.push(item.q.trim());
    if (typeof item.a === 'string' && item.a.trim()) out.push(item.a.trim());
    return out;
  });
  const text = [
    parts.aiSummary || '',
    parts.aiOverview || '',
    ...(parts.aiUseCases || []),
    // FAQ questions often mirror user search intent; place before features so they
    // survive the length cap when the blob is tight.
    ...faqBits,
    ...(parts.aiFeatures || []),
    ...(parts.tags || []),
    parts.license || '',
    parts.pricingModel || '',
    parts.authType || '',
    ...(parts.compatibleClients || []),
  ]
    .filter(Boolean)
    .join(' ')
    .trim();
  if (!text) return null;
  return text.length > maxLen ? text.slice(0, maxLen) : text;
}

export type Engagement = {
  upvotes?: number | null;
  copies?: number | null;
  views?: number | null;
  githubStars?: number | null;
  npmDownloads?: number | null;
} & QualitySignals;

/** Optional evidence about whether a listing works, used to weight relevance. */
type QualitySignals = {
  healthStatus?: string | null;
  toolsSource?: string | null;
  installNeedsConfig?: unknown;
  remoteEndpointHealthy?: boolean | number | null;
  /** Published by the product's own company (admin-set with evidence). */
  isOfficial?: boolean | number | null;
  /** Claimed through the ownership flow. */
  ownerVerified?: boolean | number | null;
};

/**
 * Trust multipliers. Official (the vendor publishes it) beats owner-verified
 * (someone proved they control the repo); the two don't stack. Kept small on
 * purpose: they settle near-ties between similar matches (two listings whose
 * names both start with "notion"), but can't lift a weaker text match over a
 * clearly better one (an exact name scores over twice a prefix match). Paid
 * status is not an input, here or anywhere in organic order.
 */
export const OFFICIAL_BOOST = 1.1;
export const OWNER_VERIFIED_BOOST = 1.05;

function trustMultiplier(s: QualitySignals): number {
  if (s.isOfficial) return OFFICIAL_BOOST;
  if (s.ownerVerified) return OWNER_VERIFIED_BOOST;
  return 1;
}

/**
 * Relevance multiplier from what we know about a listing: one we saw run
 * (live tools, a sandbox start that asked for keys, a healthy endpoint) ranks
 * a little higher; an archived or unreachable one ranks lower; an Official or
 * owner-verified one gets the small trust lift above. Applied to the match
 * score, so a strong match on a dead listing still beats a weak match on a
 * working one, but two similar matches resolve toward the one that works and
 * the one its vendor publishes.
 */
export function qualityMultiplier(s: QualitySignals): number {
  let m = trustMultiplier(s);
  if (s.healthStatus === 'archived') m *= 0.6;
  else if (s.healthStatus === 'offline') m *= 0.5;
  if (
    s.toolsSource === 'introspected' ||
    s.installNeedsConfig != null ||
    s.remoteEndpointHealthy
  ) {
    m *= 1.15;
  }
  return m;
}

export type QueryTerm = { term: string; boundary: RegExp };

/**
 * Lightweight synonym map — expands queries without LLM cost.
 * Keys and values are lowercase alphanumeric tokens after tokenizeQuery.
 */
const SYNONYMS: Record<string, string[]> = {
  postgres: ['postgresql', 'pg', 'psql'],
  postgresql: ['postgres', 'pg'],
  gh: ['github'],
  github: ['gh'],
  js: ['javascript', 'typescript', 'node', 'nodejs'],
  ts: ['typescript', 'javascript'],
  typescript: ['ts', 'javascript'],
  javascript: ['js', 'node', 'nodejs'],
  py: ['python'],
  python: ['py'],
  k8s: ['kubernetes'],
  kubernetes: ['k8s'],
  s3: ['aws', 'storage', 'bucket'],
  slack: ['chat', 'messaging'],
  llm: ['ai', 'openai', 'claude', 'gpt'],
  ai: ['llm', 'openai', 'claude'],
  db: ['database', 'sql'],
  database: ['db', 'sql'],
  sql: ['database', 'db', 'postgres', 'mysql', 'sqlite'],
  auth: ['oauth', 'authentication', 'login', 'sso'],
  oauth: ['auth', 'authentication'],
  fs: ['filesystem', 'files', 'file'],
  filesystem: ['fs', 'files'],
  browser: ['playwright', 'puppeteer', 'chrome', 'selenium'],
  playwright: ['browser', 'puppeteer'],
  puppeteer: ['browser', 'playwright', 'chrome'],
  scrape: ['scraping', 'crawler', 'browser'],
  crawl: ['scrape', 'scraping', 'spider'],
  search: ['web', 'google', 'brave'],
  // Databases & data
  mysql: ['mariadb', 'database', 'sql'],
  mariadb: ['mysql'],
  mongo: ['mongodb', 'nosql'],
  mongodb: ['mongo', 'nosql'],
  redis: ['cache', 'keyvalue'],
  sqlite: ['database', 'sql'],
  vector: ['embedding', 'embeddings', 'rag'],
  rag: ['retrieval', 'embeddings', 'vector'],
  embedding: ['embeddings', 'vector', 'rag'],
  // Documents & files
  pdf: ['document', 'documents'],
  doc: ['document', 'documents', 'word'],
  excel: ['spreadsheet', 'xlsx', 'sheets'],
  spreadsheet: ['excel', 'sheets', 'xlsx'],
  csv: ['spreadsheet', 'data'],
  // Integrations & platforms
  docker: ['container', 'containers'],
  container: ['docker'],
  gitlab: ['git'],
  youtube: ['video', 'transcript', 'captions'],
  transcript: ['captions', 'subtitles', 'youtube'],
  notion: ['docs', 'wiki', 'notes'],
  obsidian: ['notes', 'markdown', 'knowledge'],
  jira: ['issues', 'tickets', 'atlassian'],
  linear: ['issues', 'tickets'],
  stripe: ['payments', 'payment', 'billing'],
  shopify: ['ecommerce', 'store', 'commerce'],
  gmail: ['email', 'mail', 'google'],
  email: ['gmail', 'smtp', 'imap', 'mail'],
  calendar: ['events', 'scheduling', 'gcal'],
  sheets: ['spreadsheet', 'excel', 'google'],
  maps: ['location', 'geocode', 'geocoding'],
  weather: ['forecast', 'climate'],
  // Comms & social
  discord: ['chat', 'messaging'],
  telegram: ['chat', 'messaging', 'bot'],
  reddit: ['social'],
  // Media
  image: ['images', 'vision', 'photo', 'picture'],
  voice: ['speech', 'audio', 'tts', 'stt'],
  audio: ['voice', 'speech', 'sound'],
  // Infra & ops
  terminal: ['shell', 'command', 'cli', 'bash'],
  shell: ['terminal', 'bash', 'command', 'cli'],
  monitor: ['observability', 'metrics', 'logs'],
  logs: ['logging', 'observability'],
  // Finance / crypto
  finance: ['stock', 'crypto', 'trading', 'market'],
  crypto: [
    'blockchain',
    'web3',
    'ethereum',
    'bitcoin',
    'solana',
    'btc',
    'coingecko',
    'coinbase',
  ],
  btc: [
    'bitcoin',
    'crypto',
    'coingecko',
    'coinbase',
    'ticker',
    'price',
    'rates',
  ],
  prices: ['rates', 'quotes', 'ticker', 'market', 'price', 'cost'],
  payments: ['stripe', 'payment', 'billing'],
  // Transit & travel
  transit: [
    'bus',
    'train',
    'subway',
    'gtfs',
    'commute',
    'transportation',
    'schedule',
    'transit',
  ],
  bus: ['transit', 'transportation', 'schedule', 'gtfs'],
  train: ['transit', 'subway', 'rail', 'gtfs'],
  times: ['schedules', 'arrivals', 'timetable', 'realtime', 'status'],
};

const STOPWORDS = new Set([
  'find',
  'latest',
  'check',
  'show',
  'me',
  'how',
  'to',
  'where',
  'can',
  'i',
  'get',
  'for',
  'the',
  'a',
  'an',
  'is',
  'are',
  'with',
  'want',
  'need',
  'search',
  'look',
  'up',
]);

/** Lowercase alphanumeric terms; separators (-, /, @, ., spaces) split words. Filter common intent stopwords when multiple words exist. */
function tokenizeQuery(query: string): string[] {
  const tokens = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

  if (tokens.length > 1) {
    const filtered = tokens.filter((t) => !STOPWORDS.has(t));
    if (filtered.length > 0) return filtered;
  }
  return tokens;
}

/**
 * LIKE-pattern plan for narrowing the catalog in SQL before scoreServerMatch runs
 * in JS. The catalog is too big to pull into a Worker whole, so the database has
 * to discard non-matches first. `terms` mirrors the scorer's strict AND pass: one
 * group per query term, holding the term plus the synonyms that can satisfy it.
 * `fuzzy` feeds the typo fallback: a Levenshtein match within 2 edits almost
 * always keeps the first or last three letters of the term intact.
 *
 * Every pattern is `[a-z0-9]+`, so it's safe inside `%…%` with no escaping.
 */
export type SearchPrefilter = {
  terms: string[][];
  fuzzy: string[];
  /** The query run together ("AI/ML API" -> "aimlapi"), for the joined-name
   * match (see joinedNameBonus); null when too short to be specific. */
  compact: string | null;
};

/** Shortest run-together query the joined-name match considers. */
const MIN_COMPACT_QUERY = 5;

/** Lowercase letters and digits only: "AI/ML API" and "AIML API" -> "aimlapi". */
function compactText(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function compactQueryKey(tokens: string[]): string | null {
  const compact = tokens.join('');
  return compact.length >= MIN_COMPACT_QUERY ? compact : null;
}

/**
 * A query that is the listing's name with the spacing or punctuation changed:
 * "AI/ML API" or "aimlapi" for "AIML API". Neither tokenizes to the name's
 * words ("ai" + "ml", or one "aimlapi"), so the term match ranked the listing
 * below anything with "AI", "ML" and "API" as words, or missed it. A run-together
 * prefix counts too ("aimlapi" for "AIML API MCP").
 */
function joinedNameBonus(name: string, fullQuery: string): number {
  const query = compactText(fullQuery);
  if (query.length < MIN_COMPACT_QUERY) return 0;
  const joined = compactText(name);
  if (joined === query) return 1000;
  if (joined.startsWith(query)) return 400;
  return 0;
}

/** Cap on term groups sent to SQL. Very long queries rarely AND-match anyway. */
const PREFILTER_MAX_TERMS = 6;

export function buildSearchPrefilter(query: string): SearchPrefilter {
  const tokens = tokenizeQuery(query).slice(0, PREFILTER_MAX_TERMS);
  const terms = tokens.map((term) =>
    Array.from(new Set([term, ...(SYNONYMS[term] || [])])),
  );
  const fuzzy = new Set<string>();
  for (const term of tokens) {
    if (term.length < 3) continue;
    fuzzy.add(term.slice(0, 3));
    fuzzy.add(term.slice(-3));
  }
  return {
    terms,
    fuzzy: Array.from(fuzzy),
    compact: tokens.length ? compactQueryKey(tokenizeQuery(query)) : null,
  };
}

/** Precompile a query once (word-boundary regexes) so scoring stays cheap per row. */
export function compileQuery(query: string): QueryTerm[] {
  return tokenizeQuery(query).map((term) => {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return {
      term,
      boundary: new RegExp(`\\b${escaped}\\b`),
    };
  });
}

/** Engagement tie-breaker, combining directory interactions (upvotes, installs, views) with external adoption signals (GitHub stars, npm downloads). */
export function engagementScore(s: Engagement): number {
  return (
    (s.upvotes || 0) * 5 +
    (s.copies || 0) +
    (s.views || 0) * 0.05 +
    Math.min(Math.log10(1 + (s.githubStars || 0)) * 3, 15) +
    Math.min(Math.log10(1 + (s.npmDownloads || 0)) * 2, 12)
  );
}

function fieldHitScore(
  field: string,
  term: string,
  boundary: RegExp,
  weights: { exact: number; word: number; substr: number },
): number {
  if (!field) return 0;
  if (field === term) return weights.exact;
  if (boundary.test(field)) return weights.word;
  if (field.includes(term)) return weights.substr;
  return 0;
}

/**
 * Relevance score for a server against a precompiled query.
 * Returns 0 when any term fails to match (AND semantics) — not a hit.
 * Synonyms can satisfy a term if the primary form is absent.
 */
export function scoreServerMatch(
  server: Searchable,
  terms: QueryTerm[],
  fullQuery: string,
  requireAll = true,
): number {
  if (terms.length === 0) return 0;

  const name = server.name.toLowerCase();
  const category = server.category.toLowerCase();
  const description = server.description.toLowerCase();
  const tools = (server.toolText || '').toLowerCase();
  const extra = (server.extraText || '').toLowerCase();
  const blob = `${name} ${category} ${description} ${tools} ${extra}`;

  let score = 0;
  let matched = 0;

  // Whole-query phrase bonus on the name.
  let joinedName = false;
  if (name === fullQuery) score += 1000;
  else if (name.startsWith(fullQuery)) score += 400;
  else if (fullQuery.includes(' ') && name.includes(fullQuery)) score += 200;
  else {
    const bonus = joinedNameBonus(name, fullQuery);
    score += bonus;
    joinedName = bonus > 0;
  }

  for (const { term, boundary } of terms) {
    let best = 0;

    best = Math.max(
      best,
      fieldHitScore(name, term, boundary, { exact: 130, word: 90, substr: 60 }),
    );
    best = Math.max(
      best,
      fieldHitScore(category, term, boundary, {
        exact: 50,
        word: 40,
        substr: 28,
      }),
    );
    best = Math.max(
      best,
      fieldHitScore(description, term, boundary, {
        exact: 30,
        word: 22,
        substr: 10,
      }),
    );
    best = Math.max(
      best,
      fieldHitScore(tools, term, boundary, { exact: 45, word: 32, substr: 16 }),
    );
    // AI-authored search text — between description and tools in weight.
    best = Math.max(
      best,
      fieldHitScore(extra, term, boundary, { exact: 34, word: 24, substr: 12 }),
    );

    // Synonym expansion — slightly weaker than direct hits
    if (best === 0) {
      const alts = SYNONYMS[term] || [];
      for (const alt of alts) {
        if (blob.includes(alt)) {
          best = Math.max(best, 14);
          break;
        }
      }
    }

    if (best === 0) {
      // Strict AND: any unmatched term disqualifies the row. Relaxed (OR) fallback:
      // skip the missing term and let partial matches through, ranked below.
      // The name run together is the whole query, so it needs no single term.
      if (requireAll && !joinedName) return 0;
      continue;
    }
    matched += 1;
    score += best;
  }

  if (matched === 0 && !joinedName) return 0;
  // In relaxed mode, reward rows that matched more of the query so the closest
  // partial matches still rank first.
  if (!requireAll) score += matched * 8;
  return score;
}

export type RankOptions = {
  /** Cap the number of results returned. */
  limit?: number;
};

/**
 * Filter `servers` to those matching `query` and return them ranked by relevance,
 * tie-broken by engagement. An empty query returns the input unchanged (callers
 * decide the default order in that case). A non-empty query that tokenizes to nothing
 * (e.g. "!!!" — all punctuation, no alphanumeric terms) is a real search with no possible
 * matches, not "no filter" — it returns no results rather than the whole catalog.
 */
export function rankServers<T extends Searchable & Engagement>(
  servers: T[],
  query: string,
  opts: RankOptions = {},
): T[] {
  const terms = compileQuery(query);
  if (terms.length === 0) {
    if (!query.trim()) {
      return typeof opts.limit === 'number'
        ? servers.slice(0, opts.limit)
        : servers;
    }
    return [];
  }
  const fullQuery = terms.map((t) => t.term).join(' ');

  const rank = (requireAll: boolean): Array<{ server: T; score: number }> => {
    const out: Array<{ server: T; score: number }> = [];
    for (const server of servers) {
      const score = scoreServerMatch(server, terms, fullQuery, requireAll);
      if (score > 0)
        out.push({ server, score: score * qualityMultiplier(server) });
    }
    return out;
  };

  // Strict AND first (highest precision). If that dead-ends on a multi-word query,
  // fall back to a relaxed OR pass so the user gets close matches instead of nothing.
  let scored = rank(true);
  if (scored.length === 0 && terms.length >= 2) {
    scored = rank(false);
  }

  // If still no hits, attempt fuzzy edit-distance match for typos (e.g., 'postgre' -> 'postgresql')
  if (scored.length === 0) {
    const fuzzyOut: Array<{ server: T; score: number }> = [];
    for (const server of servers) {
      const name = server.name.toLowerCase();
      const desc = server.description.toLowerCase();
      const cat = server.category.toLowerCase();
      let totalFuzzy = 0;

      for (const { term } of terms) {
        if (term.length < 3) continue;
        const words = `${name} ${cat} ${desc}`.split(/[^a-z0-9]+/);
        for (const w of words) {
          if (w.length < 3) continue;
          if (Math.abs(w.length - term.length) <= 2) {
            const dist = levenshteinDistance(term, w);
            if (dist <= 2) {
              totalFuzzy += (3 - dist) * 15;
              break;
            }
          }
        }
      }

      if (totalFuzzy > 0) {
        fuzzyOut.push({
          server,
          score: totalFuzzy * qualityMultiplier(server),
        });
      }
    }
    scored = fuzzyOut;
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return engagementScore(b.server) - engagementScore(a.server);
  });

  const ranked = scored.map((s) => s.server);
  return typeof opts.limit === 'number' ? ranked.slice(0, opts.limit) : ranked;
}

/** Compute Levenshtein distance between two strings for fuzzy search fallback. */
function levenshteinDistance(a: string, b: string): number {
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  const matrix: number[][] = [];
  for (let i = 0; i <= b.length; i++) matrix[i] = [i];
  for (let j = 0; j <= a.length; j++) matrix[0][j] = j;
  for (let i = 1; i <= b.length; i++) {
    for (let j = 1; j <= a.length; j++) {
      if (b.charAt(i - 1) === a.charAt(j - 1)) {
        matrix[i][j] = matrix[i - 1][j - 1];
      } else {
        matrix[i][j] = Math.min(
          matrix[i - 1][j - 1] + 1,
          matrix[i][j - 1] + 1,
          matrix[i - 1][j] + 1,
        );
      }
    }
  }
  return matrix[b.length][a.length];
}

/**
 * Hybrid ranker combining keyword relevance matching with Cloudflare Vectorize similarity scores.
 */
export function hybridRankServers<
  T extends Searchable & Engagement & { id: string },
>(
  servers: T[],
  query: string,
  vectorMatches: Array<{ id: string; score: number }> = [],
  opts: RankOptions = {},
): T[] {
  const terms = compileQuery(query);
  if (terms.length === 0) {
    if (!query.trim()) {
      return typeof opts.limit === 'number'
        ? servers.slice(0, opts.limit)
        : servers;
    }
    return [];
  }
  const fullQuery = terms.map((t) => t.term).join(' ');

  const vectorScoreMap = new Map<string, number>();
  for (const vm of vectorMatches) {
    vectorScoreMap.set(vm.id, vm.score);
  }

  const scoredMap = new Map<string, { server: T; score: number }>();

  // 1. Keyword search pass with vector score boosting
  for (const server of servers) {
    const kwScore = scoreServerMatch(server, terms, fullQuery, false);
    const vecScore = vectorScoreMap.get(server.id) || 0;

    let totalScore = kwScore;
    if (vecScore > 0) {
      totalScore += vecScore * 120;
    }

    if (totalScore > 0) {
      scoredMap.set(server.id, {
        server,
        score: totalScore * qualityMultiplier(server),
      });
    }
  }

  // 2. Vector-only recall pass for natural language intent matches (> 0.5 similarity)
  for (const vm of vectorMatches) {
    if (vm.score >= 0.5 && !scoredMap.has(vm.id)) {
      const server = servers.find((s) => s.id === vm.id);
      if (server) {
        scoredMap.set(server.id, {
          server,
          score: vm.score * 100 * qualityMultiplier(server),
        });
      }
    }
  }

  const scored = Array.from(scoredMap.values());
  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return engagementScore(b.server) - engagementScore(a.server);
  });

  const ranked = scored.map((s) => s.server);
  return typeof opts.limit === 'number' ? ranked.slice(0, opts.limit) : ranked;
}
