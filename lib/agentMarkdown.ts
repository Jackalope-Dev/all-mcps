import { BEST_TOPICS, type BestTopic, bestTopicBySlug } from './bestTopics';
import { type BlogPost, getAllPosts, getPostBySlug } from './blog';
import {
  categoryFromSlug,
  categoryIntroCopy,
  categorySlug,
  DIRECTORY_CATEGORIES,
  parseCategoryLabel,
} from './categories';
import { MCP_CLIENTS, type McpClient, mcpClientBySlug } from './clients';
import { formatReviewedAt, hubEditorial, listingVerdict } from './editorial';
import { trustLabel } from './featuredStatus';
import { resolveInstallConfig } from './installConfig';
import {
  getWorkflowBySlug,
  type McpWorkflow,
  WORKFLOW_PROMPTS,
} from './prompts';
import { computeQualityScore } from './qualityScore';
import {
  formatServerSummaryLine,
  getCategoryCounts,
  getCategoryRanking,
  getRelatedServers,
  getServerById,
  getTopicRanking,
  relatedRankingScore,
  type Server,
} from './servers';

const SITE = 'https://allmcps.com';

/** Category pages cap the listed servers to match the HTML page's MAX_CARDS. */
const MAX_LISTED_SERVERS = 60;

export function formatBlogPostMarkdown(post: BlogPost): string {
  let md = `# ${post.title}\n\n`;
  md += `> ${post.excerpt}\n\n`;
  md += `**Published:** ${post.date}  \n`;
  if (post.tags.length > 0) md += `**Tags:** ${post.tags.join(', ')}  \n`;
  md += `**Reading time:** ${post.readingTime} min  \n`;
  md += `**URL:** ${SITE}/blog/${post.slug}\n\n`;
  md += `---\n\n`;
  md += `${post.content}\n`;

  if (post.faq.length > 0) {
    md += `\n## Frequently Asked Questions\n\n`;
    for (const { q, a } of post.faq) {
      md += `**${q}**\n${a}\n\n`;
    }
  }

  return md;
}

export function formatBlogIndexMarkdown(posts: BlogPost[]): string {
  let md = `# AllMCPs Blog\n\n`;
  md += `${posts.length} post${posts.length === 1 ? '' : 's'} on the Model Context Protocol, AI agent tooling, and directory updates.\n\n`;

  for (const post of posts) {
    md += `## [${post.title}](${SITE}/blog/${post.slug})\n`;
    md += `${post.date} · ${post.readingTime} min read\n\n`;
    md += `${post.excerpt}\n\n`;
  }

  return md;
}

/**
 * `servers` may be only the category's leading listings (lib/servers.ts
 * getCategoryRanking); `total` is how many it holds in all.
 */
export function formatCategoryMarkdown(
  category: string,
  servers: Server[],
  total = servers.length,
): string {
  const { label } = parseCategoryLabel(category);
  const slug = categorySlug(category);
  const ranked = [...servers].sort(
    (a, b) => relatedRankingScore(b) - relatedRankingScore(a),
  );
  const topNames = ranked.slice(0, 3).map((s) => s.name);
  const intro = categoryIntroCopy(category, total, topNames);

  let md = `# ${label} MCP Servers\n\n`;
  md += `${intro}\n\n`;
  md += `**Category page:** ${SITE}/categories/${slug}\n`;
  md += `**Listed servers:** ${total}\n\n`;

  if (ranked.length === 0) {
    md += `No servers are currently listed in this category.\n`;
    return md;
  }

  md += `## Servers\n\n`;
  for (const server of ranked.slice(0, MAX_LISTED_SERVERS)) {
    md += `${formatServerSummaryLine(server)}\n`;
  }
  if (total > MAX_LISTED_SERVERS) {
    md += `\n...and ${total - MAX_LISTED_SERVERS} more. Full list: ${SITE}/categories/${slug}\n`;
  }

  return md;
}

export function formatCategoryIndexMarkdown(
  counts: { category: string; count: number }[],
): string {
  let md = `# AllMCPs Categories\n\n`;
  md += `Browse the full MCP server directory by category.\n\n`;

  for (const { category, count } of counts) {
    const { emoji, label } = parseCategoryLabel(category);
    md += `- [${emoji} ${label}](${SITE}/categories/${categorySlug(category)}) — ${count} server${count === 1 ? '' : 's'}\n`;
  }

  return md;
}

/** Returns null when the slug doesn't match a known post, so the route can 404. */
export async function renderBlogPostMarkdown(
  slug: string,
): Promise<string | null> {
  const post = getPostBySlug(slug);
  return post ? formatBlogPostMarkdown(post) : null;
}

export async function renderBlogIndexMarkdown(): Promise<string> {
  return formatBlogIndexMarkdown(getAllPosts());
}

/** Returns null when the slug doesn't match a known category, so the route can 404. */
export async function renderCategoryMarkdown(
  slug: string,
): Promise<string | null> {
  const category = categoryFromSlug(slug);
  if (!category) return null;
  const { top, total } = await getCategoryRanking(category);
  return formatCategoryMarkdown(category, top, total);
}

export async function renderCategoryIndexMarkdown(): Promise<string> {
  const byCategory = await getCategoryCounts();
  const counts = DIRECTORY_CATEGORIES.map((category) => ({
    category,
    count: byCategory[category] ?? 0,
  }));
  return formatCategoryIndexMarkdown(counts);
}

/** The hub's editor's picks (lib/editorial.ts), or '' when it has none. */
function formatEditorsPicksMarkdown(slug: string, servers: Server[]): string {
  const editorial = hubEditorial(slug);
  if (!editorial) return '';
  const names = new Map(servers.map((s) => [s.id, s.name]));
  let md = `## Editor's picks\n\n`;
  md += `Reviewed ${formatReviewedAt(editorial.reviewedAt)} by the AllMCPs editors.\n\n`;
  for (const pick of editorial.picks) {
    const verdict = listingVerdict(pick.serverId);
    if (!verdict) continue;
    const name = names.get(pick.serverId) ?? pick.name;
    md += `- **${pick.label}:** [${name}](${SITE}/mcp/${pick.serverId}). ${verdict.verdict}\n`;
  }
  return `${md}\n`;
}

/**
 * `servers` arrive already ranked (lib/topicRanking.ts), the order the HTML
 * page shows; they may be only the leading ones, with `total` ranked in all.
 */
export function formatBestTopicMarkdown(
  topic: BestTopic,
  servers: Server[],
  total = servers.length,
): string {
  const ranked = servers;

  let md = `# Best ${topic.title} MCP Servers\n\n`;
  md += `${topic.lead}\n\n`;
  md += `**Page:** ${SITE}/best/${topic.slug}\n`;
  md += `**Ranked servers:** ${total}\n\n`;
  md += formatEditorsPicksMarkdown(topic.slug, ranked);

  if (ranked.length === 0) {
    md += `No servers currently match this topic.\n`;
    return md;
  }

  md += `## Servers\n\n`;
  for (const server of ranked.slice(0, MAX_LISTED_SERVERS)) {
    md += `${formatServerSummaryLine(server)}\n`;
  }
  if (total > MAX_LISTED_SERVERS) {
    md += `\n...and ${total - MAX_LISTED_SERVERS} more. Full list: ${SITE}/best/${topic.slug}\n`;
  }

  if (topic.faq.length > 0) {
    md += `\n## Frequently Asked Questions\n\n`;
    for (const { q, a } of topic.faq) {
      md += `**${q}**\n${a}\n\n`;
    }
  }

  return md;
}

export function formatBestIndexMarkdown(topics: BestTopic[]): string {
  let md = `# Best MCP Servers by Use Case\n\n`;
  md += `Curated, ranked lists of MCP servers for common use cases.\n\n`;
  for (const t of topics) {
    md += `- [Best ${t.title} MCP Servers](${SITE}/best/${t.slug}) — ${t.lead}\n`;
  }
  return md;
}

export function formatClientMarkdown(client: McpClient): string {
  let md = `# How to Install MCP Servers in ${client.name}\n\n`;
  md += `${client.lead}\n\n`;
  md += `**Config file:** ${client.configFilename}  \n`;
  md += `**Page:** ${SITE}/clients/${client.slug}\n\n`;

  if (client.configLocations.length > 0) {
    md += `## Config file location\n\n`;
    for (const loc of client.configLocations) {
      md += `- **${loc.os}:** \`${loc.path}\`\n`;
    }
    md += `\n`;
  }

  md += `## Example config\n\n\`\`\`\n${client.configExample}\n\`\`\`\n\n`;

  md += `## Setup steps\n\n`;
  client.steps.forEach((step, i) => {
    md += `${i + 1}. **${step.title}** — ${step.body}\n`;
  });
  md += `\n`;

  if (client.faq.length > 0) {
    md += `## Frequently Asked Questions\n\n`;
    for (const { q, a } of client.faq) {
      md += `**${q}**\n${a}\n\n`;
    }
  }

  return md;
}

export function formatClientIndexMarkdown(clients: McpClient[]): string {
  let md = `# MCP Client Setup Guides\n\n`;
  md += `How to install MCP servers in popular AI clients.\n\n`;
  for (const c of clients) {
    md += `- [How to Install MCP Servers in ${c.name}](${SITE}/clients/${c.slug}) — ${c.lead}\n`;
  }
  return md;
}

export function formatPromptMarkdown(workflow: McpWorkflow): string {
  let md = `# ${workflow.title}\n\n`;
  md += `> ${workflow.subtitle}\n\n`;
  md += `${workflow.description}\n\n`;
  md += `**Category:** ${workflow.category}  \n`;
  md += `**Page:** ${SITE}/prompts/${workflow.slug}\n\n`;

  md += `## Required MCP servers\n\n`;
  for (const mcp of workflow.requiredMcps) {
    md += `- **${mcp.name}** — ${mcp.description}\n  \`${mcp.command} ${mcp.args.join(' ')}\`\n`;
  }
  md += `\n`;

  md += `## System prompt\n\n\`\`\`\n${workflow.systemPrompt}\n\`\`\`\n\n`;

  if (workflow.faq.length > 0) {
    md += `## Frequently Asked Questions\n\n`;
    for (const { q, a } of workflow.faq) {
      md += `**${q}**\n${a}\n\n`;
    }
  }

  return md;
}

export function formatPromptIndexMarkdown(workflows: McpWorkflow[]): string {
  let md = `# MCP Workflow Prompts\n\n`;
  md += `Ready-to-use system prompts pairing specific MCP servers for common agent workflows.\n\n`;
  for (const w of workflows) {
    md += `- [${w.title}](${SITE}/prompts/${w.slug}) — ${w.subtitle}\n`;
  }
  return md;
}

export function formatAlternativesMarkdown(
  server: Server,
  alternatives: Server[],
): string {
  let md = `# Alternatives to ${server.name}\n\n`;
  md += `**Original listing:** ${SITE}/mcp/${server.id}\n`;
  md += `**Category:** ${server.category}\n\n`;

  if (alternatives.length === 0) {
    md += `No close alternatives are catalogued yet. Browse more ${server.category} servers: ${SITE}/categories/${categorySlug(server.category)}\n`;
    return md;
  }

  md += `${alternatives.length} alternative${alternatives.length === 1 ? '' : 's'} with similar capabilities:\n\n`;
  for (const alt of alternatives) {
    md += `${formatServerSummaryLine(alt)}\n`;
  }

  return md;
}

/** Top N tool/feature names for the comparison table. */
function compareToolNames(s: Server, max = 6): string[] {
  if (s.tools?.length)
    return s.tools
      .map((t) => t.name)
      .filter(Boolean)
      .slice(0, max);
  if (s.aiFeatures?.length) return s.aiFeatures.slice(0, max);
  return [];
}

export function formatCompareMarkdown(left: Server, right: Server): string {
  const qLeft = computeQualityScore(left);
  const qRight = computeQualityScore(right);
  const toolsLeft = compareToolNames(left, 12);
  const toolsRight = compareToolNames(right, 12);
  const installLeft = resolveInstallConfig(left);
  const installRight = resolveInstallConfig(right);

  const transportLeft =
    installLeft.kind === 'remote'
      ? 'Remote (HTTP/SSE)'
      : 'Local Subprocess (stdio)';
  const transportRight =
    installRight.kind === 'remote'
      ? 'Remote (HTTP/SSE)'
      : 'Local Subprocess (stdio)';

  const authLeft = left.authType
    ? left.authType.toUpperCase()
    : 'None declared';
  const authRight = right.authType
    ? right.authType.toUpperCase()
    : 'None declared';

  const pricingLeft = left.pricingModel ? left.pricingModel : 'Free / Open';
  const pricingRight = right.pricingModel ? right.pricingModel : 'Free / Open';

  let md = `# ${left.name} vs ${right.name}\n\n`;
  md += `Side-by-side comparison of the ${left.name} and ${right.name} Model Context Protocol (MCP) servers.\n\n`;

  md += `## Executive Summary & Verdict\n\n`;
  md += `- **${left.name}**: Category **${left.category}**, ${transportLeft}, Quality Score **${qLeft.score}/100 (${qLeft.tier})**.\n`;
  md += `- **${right.name}**: Category **${right.category}**, ${transportRight}, Quality Score **${qRight.score}/100 (${qRight.tier})**.\n\n`;
  md += `Choose **${left.name}** if you need ${left.category} capabilities with ${transportLeft.toLowerCase()} execution. Choose **${right.name}** if you require ${right.category} capabilities with ${transportRight.toLowerCase()} execution. Both servers integrate directly into Claude Desktop, Cursor, Windsurf, Cline, and VS Code.\n\n`;

  md += `## Feature & Specification Comparison\n\n`;
  md += `| Feature | ${left.name} | ${right.name} |\n`;
  md += `|---|---|---|\n`;
  md += `| Category | ${left.category} | ${right.category} |\n`;
  md += `| Quality Score | ${qLeft.score}/100 (${qLeft.tier}) | ${qRight.score}/100 (${qRight.tier}) |\n`;
  md += `| Transport Protocol | ${transportLeft} | ${transportRight} |\n`;
  md += `| Auth Requirement | ${authLeft} | ${authRight} |\n`;
  md += `| Pricing Model | ${pricingLeft} | ${pricingRight} |\n`;
  md += `| Official / Verified | ${trustLabel(left)?.label ?? 'Community'} | ${trustLabel(right)?.label ?? 'Community'} |\n`;
  md += `| GitHub Stars | ${left.githubStars ?? '—'} | ${right.githubStars ?? '—'} |\n`;
  md += `| Installs / Copies | ${left.copies ?? 0} | ${right.copies ?? 0} |\n`;
  md += `| Upvotes | ${left.upvotes ?? 0} | ${right.upvotes ?? 0} |\n`;
  md += `| Total Tools Listed | ${left.tools?.length ?? toolsLeft.length} | ${right.tools?.length ?? toolsRight.length} |\n`;
  md += `| Listing URL | ${SITE}/mcp/${left.id} | ${SITE}/mcp/${right.id} |\n\n`;

  md += `## Which Should You Choose?\n\n`;
  md += `### Choose ${left.name} when:\n`;
  md += `- You need focused capabilities in **${left.category}**.\n`;
  md += `- You prefer ${installLeft.kind === 'remote' ? 'cloud HTTP/SSE endpoint execution' : 'local process execution via stdio'}.\n`;
  md += `- Your workspace requires auth profile: ${authLeft}.\n\n`;

  md += `### Choose ${right.name} when:\n`;
  md += `- You need focused capabilities in **${right.category}**.\n`;
  md += `- You prefer ${installRight.kind === 'remote' ? 'cloud HTTP/SSE endpoint execution' : 'local process execution via stdio'}.\n`;
  md += `- Your workspace requires auth profile: ${authRight}.\n\n`;

  md += `## Tools & Capabilities Breakdown\n\n`;
  md += `### ${left.name} Tools\n`;
  if (toolsLeft.length) {
    toolsLeft.forEach((t) => {
      md += `- \`${t}\`\n`;
    });
  } else {
    md += `*No specific tool declarations cataloged yet.*\n`;
  }
  md += `\n`;

  md += `### ${right.name} Tools\n`;
  if (toolsRight.length) {
    toolsRight.forEach((t) => {
      md += `- \`${t}\`\n`;
    });
  } else {
    md += `*No specific tool declarations cataloged yet.*\n`;
  }
  md += `\n`;

  md += `## Descriptions\n\n`;
  md += `### ${left.name}\n${left.description}\n\n`;
  md += `### ${right.name}\n${right.description}\n\n`;

  return md;
}

/** Returns null when the slug doesn't match a known topic, so the route can 404. */
export async function renderBestTopicMarkdown(
  slug: string,
): Promise<string | null> {
  const topic = bestTopicBySlug(slug);
  if (!topic) return null;
  const { top, total } = await getTopicRanking(topic);
  return formatBestTopicMarkdown(topic, top, total);
}

export async function renderBestIndexMarkdown(): Promise<string> {
  return formatBestIndexMarkdown(BEST_TOPICS);
}

/** Returns null when the slug doesn't match a known client, so the route can 404. */
export async function renderClientMarkdown(
  slug: string,
): Promise<string | null> {
  const client = mcpClientBySlug(slug);
  return client ? formatClientMarkdown(client) : null;
}

export async function renderClientIndexMarkdown(): Promise<string> {
  return formatClientIndexMarkdown(MCP_CLIENTS);
}

/** Returns null when the slug doesn't match a known workflow, so the route can 404. */
export async function renderPromptMarkdown(
  slug: string,
): Promise<string | null> {
  const workflow = getWorkflowBySlug(slug);
  return workflow ? formatPromptMarkdown(workflow) : null;
}

export async function renderPromptIndexMarkdown(): Promise<string> {
  return formatPromptIndexMarkdown(WORKFLOW_PROMPTS);
}

/** Returns null when the server id doesn't exist, so the route can 404. */
export async function renderAlternativesMarkdown(
  id: string,
): Promise<string | null> {
  const server = await getServerById(id);
  if (!server) return null;
  const alternatives = await getRelatedServers(server, 12);
  return formatAlternativesMarkdown(server, alternatives);
}

/** Returns null when either server id doesn't exist or the ids are identical, so the route can 404. */
export async function renderCompareMarkdown(
  idA: string,
  idB: string,
): Promise<string | null> {
  if (!idA || !idB || idA === idB) return null;
  const [left, right] = await Promise.all([
    getServerById(idA),
    getServerById(idB),
  ]);
  if (!left || !right) return null;
  return formatCompareMarkdown(left, right);
}
