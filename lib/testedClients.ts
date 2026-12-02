/**
 * Clients with a /tested-mcp-servers/<slug> page: servers that passed the
 * sandbox start test, with this client's config for the tested command.
 * `slug` matches the lib/clientConfigs.ts builder and /clients/<slug>.
 */
export type TestedClient = {
  slug: string;
  name: string;
  /** What the snippet is: a config to merge, or a command to run. */
  snippetLabel: string;
};

export const TESTED_CLIENTS: TestedClient[] = [
  { slug: 'windsurf', name: 'Windsurf', snippetLabel: 'Windsurf config' },
  { slug: 'cursor', name: 'Cursor', snippetLabel: 'Cursor config' },
  {
    slug: 'claude-desktop',
    name: 'Claude Desktop',
    snippetLabel: 'Claude Desktop config',
  },
  {
    slug: 'claude-code',
    name: 'Claude Code',
    snippetLabel: 'Claude Code command',
  },
  { slug: 'vs-code', name: 'VS Code', snippetLabel: 'VS Code config' },
];

export function testedClientPath(slug: string): string {
  return `/tested-mcp-servers/${slug}`;
}
