/**
 * Pure parsing and quality rules for catalog ingest: turning a source's raw
 * payload (official registry JSON, an awesome-list README, npm search, GitHub
 * topic search) into candidate listings. No network or database here, so the
 * rules that decide what may enter the catalog are unit-tested.
 *
 * Ported from scripts/ingest-sources.mjs, which stays as a manual backup run.
 * Network fetchers live in ./fetchSources.ts; dedupe and insert in ./run.ts.
 */

import { isAdultContent } from '../contentPolicy';
import { isGenericWebsite } from '../genericWebsite';
import { isGithubUrl } from '../listingEnrich';
import { isPlaceholderUrl } from '../placeholderUrl';
import { isSafeSubmissionUrl } from '../urlSafety';

/** listing_signals.discovered_via values. */
type DiscoveredVia =
  | 'official-registry'
  | 'awesome-list'
  | 'npm'
  | 'pypi'
  | 'github-topic'
  | 'submission';

export type IngestCandidate = {
  name: string;
  url: string;
  description: string;
  /** Raw category hint from the source (awesome-list heading), if any. */
  category?: string;
  websiteUrl?: string;
  source: DiscoveredVia;
  githubStars?: number;
  /** stdio package the publisher declared (registry packages, npm). */
  installCommand?: 'npx' | 'uvx';
  installPackage?: string;
  /** The runner's full args when the registry declared more than the package (see registryPackageInstall). */
  installArgs?: string[];
  /** The declared args hold values only the user has (a path, a key), shown as `<placeholders>`. */
  installNeedsInput?: boolean;
  /** The command built is not exactly the declared one (runtime args dropped: another runtime's, or misplaced). */
  installInexact?: boolean;
  /** The package runs a local HTTP server, not stdio (registry `transport`). */
  localHttp?: LocalHttpTransport;
  remoteEndpointUrl?: string;
  /** Known from the source (GitHub search) or filled in by the GitHub lookup in run.ts. */
  archived?: boolean;
  fork?: boolean;
};

function stripHtml(input: string): string {
  let s = input || '';
  let prev = '';
  while (s !== prev) {
    prev = s;
    s = s.replace(/<[^>]*>/g, '');
  }
  return s;
}

// --- awesome-list READMEs ---------------------------------------------------

export type ReadmeSource = {
  name: string;
  readmeUrl: string;
  /** Only the ## section whose heading matches lists servers. */
  sectionHeadingMatch: (heading: string) => boolean;
  /** Resolves repo-relative item links (reference servers). */
  baseTreeUrl?: string;
  skipCategory?: (category: string) => boolean;
};

export const README_SOURCES: ReadmeSource[] = [
  {
    name: 'awesome-mcp-servers',
    readmeUrl:
      'https://raw.githubusercontent.com/punkpeye/awesome-mcp-servers/HEAD/README.md',
    // The README also has Clients, Tutorials, Community… sections in the same
    // bullet-link format; only this one lists servers.
    sectionHeadingMatch: (text) => /server implementations/i.test(text),
  },
  {
    name: 'modelcontextprotocol/servers',
    readmeUrl:
      'https://raw.githubusercontent.com/modelcontextprotocol/servers/HEAD/README.md',
    baseTreeUrl: 'https://github.com/modelcontextprotocol/servers/tree/main/',
    sectionHeadingMatch: (text) => /reference servers/i.test(text),
    // Deprecated/unmaintained reference servers.
    skipCategory: (category) => /archived/i.test(category),
  },
];

const HEADING_RE = /^(#{2,4})\s+(.*)$/;
const ITEM_RE =
  /^[-*]\s*(?:\*\*)?\[([^\]]+)\]\(([^)]+)\)(?:\*\*)?\s*(?:[-–—:])?\s*(.*)$/;

export function parseServerList(
  markdown: string,
  source: ReadmeSource,
): IngestCandidate[] {
  const entries: IngestCandidate[] = [];
  let currentCategory = 'Other';
  let inSection = false;
  let skipCurrentCategory = false;

  for (const line of markdown.split('\n')) {
    const heading = line.match(HEADING_RE);
    if (heading) {
      const level = heading[1].length;
      const cleaned = stripHtml(heading[2]).replace(/[*_`]/g, '').trim();
      if (level === 2) {
        inSection = source.sectionHeadingMatch(cleaned);
        continue;
      }
      if (inSection && cleaned) {
        currentCategory = cleaned;
        skipCurrentCategory = source.skipCategory?.(cleaned) ?? false;
      }
      continue;
    }
    if (!inSection || skipCurrentCategory) continue;

    const match = line.match(ITEM_RE);
    if (!match) continue;
    const name = match[1].trim();
    let url = match[2].trim();
    if (!url || url.startsWith('#')) continue; // TOC anchor
    if (name.toLowerCase().includes('awesome')) continue; // self-referential
    if (!/^https?:\/\//i.test(url)) {
      if (!source.baseTreeUrl) continue;
      url = source.baseTreeUrl + url.replace(/^\.?\//, '');
    }
    const description = stripHtml(
      (match[3] || '')
        .replace(/!\[.*?\]\(.*?\)/g, '')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1'),
    )
      .replace(/[*_~`]/g, '')
      .trim();
    entries.push({
      name,
      url,
      description,
      category: currentCategory,
      source: 'awesome-list',
    });
  }
  return entries;
}

// --- official MCP Registry ----------------------------------------------------

/**
 * Publishers often pick a generic leaf ("mcp", "mcp-server") inside their own
 * namespace; 149 pending rows from one run were named just that. Fall back to
 * the GitHub owner/repo.
 */
const GENERIC_REGISTRY_LEAF_NAMES = new Set(['mcp', 'mcp-server', 'server']);

/** server.schema.json `Input` / `InputWithVariables`: the fields that build a value. */
type RegistryInput = {
  value?: string;
  default?: string;
  isRequired?: boolean;
  format?: string;
  description?: string;
  placeholder?: string;
  choices?: string[];
  variables?: Record<string, { value?: string; default?: string } | undefined>;
};

/** server.schema.json `PositionalArgument` | `NamedArgument`. */
type RegistryArgument = RegistryInput & {
  type?: string;
  /** Named only: the flag, including its dashes. */
  name?: string;
  /** Positional only: a label for a value the user supplies. */
  valueHint?: string;
};

type RegistryPackage = {
  registryType?: string;
  identifier?: string;
  runtimeHint?: string;
  /** Passed to the runtime (npx, uvx), before the package. */
  runtimeArguments?: RegistryArgument[];
  /** Passed to the package's own binary, after it. */
  packageArguments?: RegistryArgument[];
  transport?: {
    type?: string;
    url?: string;
    headers?: Array<{ name?: string }>;
  };
};

type RegistryServer = {
  name?: string;
  title?: string;
  description?: string;
  websiteUrl?: string;
  repository?: { url?: string };
  packages?: RegistryPackage[];
  remotes?: Array<{ type?: string; url?: string }>;
};

type LocalHttpTransport = {
  type: 'streamable-http' | 'sse';
  /** The URL the started server listens on, as declared (often localhost). */
  url: string | null;
  /** Headers the client must send (names only: values are the user's secrets). */
  headerNames: string[];
  /** The registry entry the launch command was read from. */
  sourceUrl: string | null;
};

export type RegistryEntry = {
  server?: RegistryServer;
  _meta?: Record<string, { status?: string; isLatest?: boolean } | undefined>;
};

function deriveRegistryName(server: RegistryServer, primaryUrl: string) {
  if (server.title) return server.title;
  const leaf = server.name?.split('/').pop();
  if (leaf && GENERIC_REGISTRY_LEAF_NAMES.has(leaf.toLowerCase())) {
    const m = primaryUrl.match(/github\.com\/([^/]+)\/([^/#?]+)/i);
    if (m) return `${m[1]}/${m[2].replace(/\.git$/i, '')}`;
  }
  return leaf || server.name || '';
}

/** Hosted proxies of someone else's server, not the publisher's own endpoint. */
const PROXY_ENDPOINT_HOSTS = /(^|\.)smithery\.ai$/i;

export const REGISTRY_BASE = 'https://registry.modelcontextprotocol.io';

type ArgTokens = { tokens: string[]; needsInput: boolean };

/** A registry field as text: publishers' JSON is not validated, and one bad entry must not stop a run. */
function text(v: unknown): string {
  return typeof v === 'string' ||
    typeof v === 'number' ||
    typeof v === 'boolean'
    ? String(v).trim()
    : '';
}

/**
 * `{name}` in a value → that variable's value or default, or `<name>` when
 * only the user has it. Braces naming no variable stay as written (schema).
 */
function resolveVariables(raw: string, input: RegistryInput): ArgTokens {
  let needsInput = false;
  const resolved = raw.replace(
    /\{([A-Za-z0-9_.-]+)\}/g,
    (whole, name: string) => {
      if (!input.variables || !(name in input.variables)) return whole;
      const v = input.variables[name];
      const known = text(v?.value) || text(v?.default);
      if (known) return known;
      needsInput = true;
      return `<${name}>`;
    },
  );
  return { tokens: [resolved], needsInput };
}

/** A named argument that says nothing about a value is a bare flag (`--mcp`). */
function isBareFlag(arg: RegistryArgument): boolean {
  return (
    arg.default === undefined &&
    !text(arg.description) &&
    !text(arg.format) &&
    !arg.placeholder &&
    !arg.choices?.length &&
    !arg.valueHint
  );
}

/**
 * One registry argument → command-line tokens. A named argument becomes
 * `--name value` (two tokens: what MCP clients build, and what every flag
 * parser accepts). A value the user must supply becomes `<hint>`; an optional
 * one with no fixed value is left out, so the server's own default applies.
 */
function argumentTokens(arg: RegistryArgument): ArgTokens {
  const named = arg.type === 'named';
  const name = text(arg.name);
  if (named && !name) return { tokens: [], needsInput: false };
  // A positional argument always takes its place; a named one only when required.
  const raw =
    text(arg.value) || (arg.isRequired || !named ? text(arg.default) : '');
  if (raw) {
    const value = resolveVariables(raw, arg);
    return {
      tokens: named ? [name, ...value.tokens] : value.tokens,
      needsInput: value.needsInput,
    };
  }
  if (named && (name.includes('=') || isBareFlag(arg))) {
    return { tokens: [name], needsInput: false };
  }
  if (!arg.isRequired) return { tokens: [], needsInput: false };
  const hint = `<${(text(arg.valueHint) || name || 'value').replace(/^-+/, '')}>`;
  return { tokens: named ? [name, hint] : [hint], needsInput: true };
}

function argumentsTokens(args: RegistryArgument[] | undefined): ArgTokens {
  const out: ArgTokens = { tokens: [], needsInput: false };
  for (const arg of Array.isArray(args) ? args : []) {
    if (!arg || typeof arg !== 'object') continue;
    const t = argumentTokens(arg);
    out.tokens.push(...t.tokens);
    out.needsInput ||= t.needsInput;
  }
  return out;
}

/** Runtime flags that name the package themselves (`uvx --from pkg cmd`). */
const PACKAGE_NAMING_FLAGS: Record<'npx' | 'uvx', string[]> = {
  npx: ['--package', '-p'],
  uvx: ['--from'],
};

/**
 * The command a registry package declares, the way MCP clients assemble it:
 * runner, `runtimeArguments`, the package, then `packageArguments`
 * (`uvx aifordable-runner-mcp serve`). Runtime arguments only apply to the
 * runtime they were written for; when `runtimeHint` names another one
 * (`python -m …`), or they are not options at all, they are dropped and the
 * result is marked inexact.
 */
function registryPackageInstall(pkg: RegistryPackage): {
  command: 'npx' | 'uvx';
  args: string[];
  needsInput: boolean;
  inexact: boolean;
} | null {
  const identifier = text(pkg.identifier);
  if (!identifier) return null;
  if (pkg.registryType !== 'npm' && pkg.registryType !== 'pypi') return null;
  const command = pkg.registryType === 'npm' ? 'npx' : 'uvx';
  const hint = text(pkg.runtimeHint);
  const declared = argumentsTokens(pkg.runtimeArguments);
  // npx/uvx read a leading bare word as the package to run, so runtime
  // arguments that open with one (`mcp`, meant for the package) would run a
  // different package: they are not runtime options, and are dropped.
  const runtimeApplies =
    (!hint || hint === command) &&
    (declared.tokens.length === 0 || declared.tokens[0].startsWith('-'));
  const runtime = runtimeApplies ? declared : { tokens: [], needsInput: false };
  const own = argumentsTokens(pkg.packageArguments);
  const namesPackage = runtime.tokens.some((t) =>
    PACKAGE_NAMING_FLAGS[command].some((f) => t === f || t.startsWith(`${f}=`)),
  );
  const autoYes =
    command === 'npx' &&
    !runtime.tokens.some((t) => t === '-y' || t === '--yes')
      ? ['-y']
      : [];
  return {
    command,
    args: [
      ...autoYes,
      ...runtime.tokens,
      ...(namesPackage ? [] : [identifier]),
      ...own.tokens,
    ],
    needsInput: runtime.needsInput || own.needsInput,
    inexact: !runtimeApplies && declared.tokens.length > 0,
  };
}

function transportType(pkg: RegistryPackage): string {
  return text(pkg.transport?.type) || 'stdio';
}

/**
 * One registry entry → candidate, or null when the registry itself does not
 * consider it active (deprecated/deleted typically means spam, malware or a
 * policy violation) or it has no usable URL.
 */
export function registryEntryToCandidate(
  entry: RegistryEntry,
): IngestCandidate | null {
  const server = entry.server;
  if (!server) return null;
  const official = entry._meta?.['io.modelcontextprotocol.registry/official'];
  if (official?.isLatest === false) return null;
  if (official?.status && official.status !== 'active') return null;

  // Publishers paste their sample config into the registry: a websiteUrl of
  // `https://mcp.example.com:8443/mcp` is nobody's site.
  // So do docs/runtime links (lib/genericWebsite.ts).
  const websiteUrl =
    isPlaceholderUrl(server.websiteUrl) ||
    isGenericWebsite(server.websiteUrl, server.repository?.url)
      ? undefined
      : server.websiteUrl;
  const primaryUrl = server.repository?.url || websiteUrl;
  if (!primaryUrl) return null;
  const name = deriveRegistryName(server, primaryUrl);
  if (!name) return null;

  const candidate: IngestCandidate = {
    name,
    url: primaryUrl,
    description: server.description || '',
    source: 'official-registry',
  };
  if (websiteUrl && websiteUrl !== primaryUrl) {
    candidate.websiteUrl = websiteUrl;
  }

  // The publisher's own package declaration is better evidence than any
  // README parse, and it feeds package-identity dedupe. A stdio package is
  // what a generated client config can run; failing that, a package that
  // starts a local HTTP server still names the package and how to start it.
  const runnable = (server.packages ?? []).filter(
    (p) =>
      p?.identifier && (p.registryType === 'npm' || p.registryType === 'pypi'),
  );
  const pkg =
    runnable.find((p) => transportType(p) === 'stdio') ??
    runnable.find(
      (p) =>
        transportType(p) === 'streamable-http' || transportType(p) === 'sse',
    );
  const install = pkg ? registryPackageInstall(pkg) : null;
  if (pkg?.identifier && install) {
    candidate.installCommand = install.command;
    candidate.installPackage = text(pkg.identifier);
    candidate.installArgs = install.args;
    if (install.needsInput) candidate.installNeedsInput = true;
    if (install.inexact) candidate.installInexact = true;
    const type = transportType(pkg);
    if (type === 'streamable-http' || type === 'sse') {
      candidate.localHttp = {
        type,
        url: text(pkg.transport?.url) || null,
        headerNames: (Array.isArray(pkg.transport?.headers)
          ? pkg.transport.headers
          : []
        )
          .map((h) => text(h?.name))
          .filter(Boolean),
        sourceUrl: server.name
          ? `${REGISTRY_BASE}/v0.1/servers/${encodeURIComponent(server.name)}/versions/latest`
          : null,
      };
    }
  }

  const remote = server.remotes?.find(
    (r) => r.url && (r.type === 'streamable-http' || r.type === 'sse'),
  );
  if (remote?.url) {
    try {
      if (
        !PROXY_ENDPOINT_HOSTS.test(new URL(remote.url).hostname) &&
        !isPlaceholderUrl(remote.url) &&
        isSafeSubmissionUrl(remote.url)
      ) {
        candidate.remoteEndpointUrl = remote.url;
      }
    } catch {
      /* unparseable endpoint: ignore */
    }
  }
  return candidate;
}

// --- npm search ---------------------------------------------------------------

export type NpmSearchObject = {
  downloads?: { monthly?: number };
  package?: {
    name?: string;
    description?: string;
    links?: { repository?: string; homepage?: string };
  };
};

/** Monthly downloads an npm-only find needs before it is worth a review. */
const NPM_MIN_MONTHLY_DOWNLOADS = 50;

/** "git+https://github.com/a/b.git" → "https://github.com/a/b". Only GitHub repos count. */
export function githubRepoUrlFrom(raw: string | undefined): string | null {
  if (!raw) return null;
  const m = raw.match(/github\.com[/:]([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)/i);
  if (!m) return null;
  const repo = m[2].replace(/\.git$/i, '');
  if (!repo) return null;
  return `https://github.com/${m[1]}/${repo}`;
}

/**
 * npm search hit → candidate. Requires a GitHub repo (the listing's primary
 * URL, and where every later check looks) and a little real use, since the
 * `mcp` keywords are on thousands of SDK helpers and abandoned experiments.
 */
export function npmObjectToCandidate(
  obj: NpmSearchObject,
): IngestCandidate | null {
  const pkg = obj.package;
  if (!pkg?.name) return null;
  if ((obj.downloads?.monthly ?? 0) < NPM_MIN_MONTHLY_DOWNLOADS) return null;
  const url = githubRepoUrlFrom(pkg.links?.repository);
  if (!url) return null;
  const homepage = pkg.links?.homepage;
  return {
    name: pkg.name,
    url,
    description: pkg.description || '',
    websiteUrl:
      homepage &&
      !isGithubUrl(homepage) &&
      !isPlaceholderUrl(homepage) &&
      !isGenericWebsite(homepage, url)
        ? homepage
        : undefined,
    source: 'npm',
    installCommand: 'npx',
    installPackage: pkg.name,
  };
}

// --- GitHub topic search ------------------------------------------------------

export type GithubSearchRepo = {
  name?: string;
  html_url?: string;
  description?: string | null;
  homepage?: string | null;
  stargazers_count?: number;
  archived?: boolean;
  disabled?: boolean;
  fork?: boolean;
};

/** Stars a topic-search find needs; a topic is self-applied and free. */
const GITHUB_TOPIC_MIN_STARS = 5;

export function githubRepoToCandidate(
  repo: GithubSearchRepo,
): IngestCandidate | null {
  if (!repo.html_url || !repo.name) return null;
  if ((repo.stargazers_count ?? 0) < GITHUB_TOPIC_MIN_STARS) return null;
  const homepage = repo.homepage?.trim();
  return {
    name: repo.name,
    url: repo.html_url,
    description: repo.description || '',
    websiteUrl:
      homepage &&
      /^https?:\/\//i.test(homepage) &&
      !isGithubUrl(homepage) &&
      !isPlaceholderUrl(homepage) &&
      !isGenericWebsite(homepage, repo.html_url)
        ? homepage
        : undefined,
    source: 'github-topic',
    githubStars: repo.stargazers_count,
    archived: Boolean(repo.archived || repo.disabled),
    fork: Boolean(repo.fork),
  };
}

// --- quality floor --------------------------------------------------------------

/**
 * Names that mark a scaffold or experiment rather than a server, matched as a
 * whole word of the name or repo so "testrail-mcp" and "demographics" pass.
 */
const JUNK_NAME_RE =
  /(^|[^a-z0-9])(test|tests|testing|demo|example|examples|sample|template|boilerplate|starter|hello-?world|playground|tutorial|my-?first)([^a-z0-9]|$)/i;

/**
 * The boilerplate of one operator's templated lead-gen network: hundreds of
 * calculator and quote microsites, each published to the official registry as
 * `<reversed-domain>/site` with this phrase in its description. Removed as
 * spam on 2026-10-28; new domains keep appearing, so the URL dedupe alone
 * cannot keep them out.
 */
const SITE_NETWORK_RE = /\bthe site's own MCP server\b/i;

/**
 * Why a candidate is not worth ingesting, or null when it clears the floor.
 * Applies to every source; the per-source traction floors (npm downloads,
 * topic stars) sit in the converters above.
 */
export function ingestRejectReason(c: IngestCandidate): string | null {
  if (!c.url) return 'no url';
  if (!c.description.trim()) return 'no description';
  if (c.archived) return 'archived repo';
  if (c.fork && (c.githubStars ?? 0) === 0) return 'fork with no stars';
  if (SITE_NETWORK_RE.test(c.description)) return 'templated site network';
  if (isAdultContent(c.name, c.description, c.url, c.websiteUrl))
    return 'adult content';
  const repoName = c.url.match(/github\.com\/[^/]+\/([^/#?]+)/i)?.[1] ?? '';
  if (JUNK_NAME_RE.test(c.name) || JUNK_NAME_RE.test(repoName))
    return 'scaffold or demo name';
  return null;
}
