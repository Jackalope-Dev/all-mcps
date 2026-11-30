/**
 * Stray URLs crawlers still request that never had a page here, each 301'd to
 * the page that answers it (Bing Webmaster review, Nov 2026).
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
};
