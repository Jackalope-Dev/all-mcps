/**
 * Legacy and consolidated URLs that 301 to their canonical destination.
 */
export const LEGACY_REDIRECTS: Record<string, string> = {
  // Docker searchers; /best/docker is the Docker MCP servers hub.
  '/docker': '/best/docker',
  // The post's slug without its /blog/ prefix.
  '/securing-remote-mcp-servers-authentication-guide':
    '/blog/securing-remote-mcp-servers-authentication-guide',
  // A relative `qgis_mcp_plugin/` link in the qgis-mcp README, once resolved
  // against the listing URL. The trailing-slash form 308s here first.
  '/mcp/qgis_mcp_plugin': '/mcp/qgis-mcp',
  // Consolidated client landing duplicates into the full /clients/<slug> guides
  // (Dec 2026) so internal link equity and ranking signals aren't split.
  '/mcp-for-cursor': '/clients/cursor',
  '/mcp-for-claude-desktop': '/clients/claude-desktop',
  '/mcp-for-windsurf': '/clients/windsurf',
  '/mcp-for-cline': '/clients/cline',
};
