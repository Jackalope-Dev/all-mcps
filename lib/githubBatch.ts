import { githubRepoSlug } from './repoUrl';

/**
 * Many GitHub repos in one GraphQL request, for the health cron.
 *
 * The REST path cost one API call per listing plus a raw README download every
 * pass, which held the cron to 50 listings per 15 minutes (a full catalog
 * pass took more than a week). One GraphQL query answers many repos for about
 * one rate-limit point, and returns the README's git blob id: a content hash,
 * so the README itself is only downloaded when it actually changed.
 */

export type RepoSnapshot =
  | {
      kind: 'ok';
      stars: number;
      pushedAt: Date | null;
      /** When the repo was created; null when GitHub did not say. */
      createdAt: Date | null;
      archived: boolean;
      /** owner/repo of the parent when this repo is a fork, 'unknown' when GitHub hides it, null when not a fork. */
      forkOf: string | null;
      latestReleaseTag: string | null;
      /** Git blob id of the README at HEAD, null when there is none. */
      readmeOid: string | null;
      /** Path of the README the oid belongs to, for fetching its text. */
      readmePath: string | null;
    }
  /** GitHub answered: no such repo (deleted, private, or never existed). */
  | { kind: 'missing' }
  /** No answer worth acting on (rate limit, outage, auth). Keep the last verdict. */
  | { kind: 'error' };

/**
 * Repos per GraphQL request. Each repo resolves README_PATHS.length git
 * objects, and GitHub kills a query that runs past ~10s with a bare 502: at
 * 50 repos every query did (measured ~11s), so every repo came back 'error',
 * the health cron recorded nothing, and listings sat at 'unknown'. 20 runs in
 * ~5s; a chunk that still fails is split (MIN_SPLIT_SIZE) rather than lost.
 */
const GITHUB_BATCH_SIZE = 20;
/** Smallest chunk worth splitting again after a 5xx or timeout. */
const MIN_SPLIT_SIZE = 5;

const README_PATHS = [
  'README.md',
  'readme.md',
  'Readme.md',
  'README.MD',
  'README.markdown',
  'README.rst',
  'README',
];
const SAFE_SEGMENT = /^[A-Za-z0-9_.-]+$/;

const REPO_FIELDS = `stargazerCount pushedAt createdAt isArchived isDisabled isFork
  parent { nameWithOwner }
  latestRelease { tagName }
  ${README_PATHS.map(
    (p, i) => `rm${i}: object(expression: "HEAD:${p}") { ... on Blob { oid } }`,
  ).join('\n  ')}`;

function parseDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** The GraphQL document for `slugs` (owner/repo), aliased r0…rN in order. */
export function buildRepoBatchQuery(slugs: string[]): string {
  const parts = slugs.map((slug, i) => {
    const [owner, name] = slug.split('/');
    return `r${i}: repository(owner: "${owner}", name: "${name}") { ${REPO_FIELDS} }`;
  });
  return `query {\n${parts.join('\n')}\n}`;
}

type RepoNode = {
  stargazerCount?: number;
  pushedAt?: string | null;
  createdAt?: string | null;
  isArchived?: boolean;
  isDisabled?: boolean;
  isFork?: boolean;
  parent?: { nameWithOwner?: string } | null;
  latestRelease?: { tagName?: string } | null;
} & Record<string, unknown>;

/** Map a GraphQL response back onto `slugs` in order. Pure, for tests. */
export function parseRepoBatchResponse(
  slugs: string[],
  body: unknown,
): RepoSnapshot[] {
  const b = body as {
    data?: Record<string, RepoNode | null> | null;
    errors?: { type?: string; path?: (string | number)[] }[];
  };
  const errorType = new Map<string, string>();
  for (const e of b?.errors ?? []) {
    const alias = e.path?.[0];
    if (typeof alias === 'string') errorType.set(alias, e.type ?? 'UNKNOWN');
  }
  return slugs.map((_, i): RepoSnapshot => {
    const alias = `r${i}`;
    const node = b?.data?.[alias];
    if (!node) {
      return errorType.get(alias) === 'NOT_FOUND'
        ? { kind: 'missing' }
        : { kind: 'error' };
    }
    let readmeOid: string | null = null;
    let readmePath: string | null = null;
    for (let j = 0; j < README_PATHS.length; j++) {
      const blob = node[`rm${j}`] as { oid?: string } | null | undefined;
      if (blob?.oid) {
        readmeOid = blob.oid;
        readmePath = README_PATHS[j];
        break;
      }
    }
    const pushed = node.pushedAt ? new Date(node.pushedAt) : null;
    return {
      kind: 'ok',
      stars: node.stargazerCount ?? 0,
      pushedAt: pushed && !Number.isNaN(pushed.getTime()) ? pushed : null,
      createdAt: parseDate(node.createdAt),
      archived: Boolean(node.isArchived || node.isDisabled),
      forkOf: node.isFork ? (node.parent?.nameWithOwner ?? 'unknown') : null,
      latestReleaseTag: node.latestRelease?.tagName ?? null,
      readmeOid,
      readmePath,
    };
  });
}

/**
 * owner/repo for a listing URL when it is safe to put in a GraphQL string,
 * else null (the caller falls back to the REST path or skips GitHub).
 */
export function batchableRepoSlug(
  url: string | null | undefined,
): string | null {
  const slug = githubRepoSlug(url);
  if (!slug) return null;
  const [owner, name] = slug.split('/');
  return SAFE_SEGMENT.test(owner) && SAFE_SEGMENT.test(name) ? slug : null;
}

/** Fetch snapshots for `slugs`, GITHUB_BATCH_SIZE per request. Never throws. */
export async function fetchRepoSnapshots(
  slugs: string[],
  token: string,
): Promise<Map<string, RepoSnapshot>> {
  const out = new Map<string, RepoSnapshot>();
  for (let i = 0; i < slugs.length; i += GITHUB_BATCH_SIZE) {
    const chunk = slugs.slice(i, i + GITHUB_BATCH_SIZE);
    const snapshots = await fetchChunk(chunk, token);
    chunk.forEach((slug, j) => {
      out.set(slug, snapshots[j]);
    });
  }
  return out;
}

/**
 * One GraphQL request for `chunk`. A 5xx or timeout means the query ran too
 * long (one slow repo is enough), so the halves are retried on their own
 * instead of writing the whole chunk off. Auth and rate-limit failures are
 * not retried: they would fail the same way.
 */
async function fetchChunk(
  chunk: string[],
  token: string,
): Promise<RepoSnapshot[]> {
  let retryable: boolean;
  try {
    const res = await fetch('https://api.github.com/graphql', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'User-Agent': 'AllMCPs-Health-Checker',
      },
      body: JSON.stringify({ query: buildRepoBatchQuery(chunk) }),
      signal: AbortSignal.timeout(20000),
    });
    if (res.ok) return parseRepoBatchResponse(chunk, await res.json());
    retryable = res.status >= 500;
  } catch {
    retryable = true;
  }
  if (retryable && chunk.length > MIN_SPLIT_SIZE) {
    const mid = Math.ceil(chunk.length / 2);
    return [
      ...(await fetchChunk(chunk.slice(0, mid), token)),
      ...(await fetchChunk(chunk.slice(mid), token)),
    ];
  }
  return chunk.map(() => ({ kind: 'error' }) as const);
}

/** Repos per canonical-name query; one field each, so far cheaper than REPO_FIELDS. */
const CANONICAL_BATCH_SIZE = 50;

/**
 * Current `owner/repo` for each of `slugs` (lowercase `owner/repo` in, as
 * GitHub spells it now out). GraphQL follows renames and transfers, so an old
 * name resolves to the repo it moved to. Repos GitHub did not answer for are
 * left out. Never throws.
 */
export async function fetchCanonicalRepoSlugs(
  slugs: string[],
  token: string,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const safe = [
    ...new Set(slugs.map((s) => batchableRepoSlug(`github:${s}`))),
  ].filter((s): s is string => s !== null);
  for (let i = 0; i < safe.length; i += CANONICAL_BATCH_SIZE) {
    const chunk = safe.slice(i, i + CANONICAL_BATCH_SIZE);
    const query = `query {\n${chunk
      .map((slug, j) => {
        const [owner, name] = slug.split('/');
        return `r${j}: repository(owner: "${owner}", name: "${name}") { nameWithOwner }`;
      })
      .join('\n')}\n}`;
    try {
      const res = await fetch('https://api.github.com/graphql', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'User-Agent': 'AllMCPs-Dedupe',
        },
        body: JSON.stringify({ query }),
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok) continue;
      const body = (await res.json()) as {
        data?: Record<string, { nameWithOwner?: string } | null> | null;
      };
      chunk.forEach((slug, j) => {
        const current = body.data?.[`r${j}`]?.nameWithOwner;
        if (current) out.set(slug, current);
      });
    } catch {
      // Unresolved repos keep their stored URL: same result as before.
    }
  }
  return out;
}

/**
 * One repo over REST, for when no token is configured (GraphQL needs one).
 * Two calls instead of a fiftieth of one, so only a fallback. The README's
 * `sha` is the same git blob id GraphQL returns, so hashes stay comparable.
 */
export async function fetchRepoSnapshotRest(
  slug: string,
  headers: Record<string, string>,
): Promise<RepoSnapshot> {
  try {
    const res = await fetch(`https://api.github.com/repos/${slug}`, {
      headers,
      signal: AbortSignal.timeout(10000),
    });
    if (res.status === 404) return { kind: 'missing' };
    if (!res.ok) return { kind: 'error' };
    const repo = (await res.json()) as {
      stargazers_count?: number;
      pushed_at?: string;
      created_at?: string;
      archived?: boolean;
      disabled?: boolean;
      fork?: boolean;
      parent?: { full_name?: string };
    };
    let readmeOid: string | null = null;
    let readmePath: string | null = null;
    const rm = await fetch(`https://api.github.com/repos/${slug}/readme`, {
      headers,
      signal: AbortSignal.timeout(10000),
    }).catch(() => null);
    if (rm?.ok) {
      const meta = (await rm.json()) as { sha?: string; path?: string };
      readmeOid = meta.sha ?? null;
      readmePath = meta.path ?? null;
    }
    const pushed = repo.pushed_at ? new Date(repo.pushed_at) : null;
    return {
      kind: 'ok',
      stars: repo.stargazers_count ?? 0,
      pushedAt: pushed && !Number.isNaN(pushed.getTime()) ? pushed : null,
      createdAt: parseDate(repo.created_at),
      archived: Boolean(repo.archived || repo.disabled),
      forkOf: repo.fork ? (repo.parent?.full_name ?? 'unknown') : null,
      latestReleaseTag: null,
      readmeOid,
      readmePath,
    };
  } catch {
    return { kind: 'error' };
  }
}
