import { and, ne, or, type SQL, sql } from 'drizzle-orm';
import type { drizzle } from 'drizzle-orm/d1';
import { servers } from '../db/schema';
import { isSharedGatewayEndpoint } from './autoDecision';
import type { ExistingListingMatch } from './urlDedup';

/** `https://x.dev/mcp` and `https://x.dev/mcp/` are one endpoint. */
function endpointVariants(url: string): string[] {
  const bare = url.trim().replace(/\/+$/, '');
  return [bare, `${bare}/`];
}

/**
 * A gateway's own address (`https://mcp.apify.com/`), naming no server behind
 * it. Every listing on that gateway links it, so it belongs to none of them:
 * it is no listing's endpoint to take and no sign of a duplicate. One that
 * names a server (`?tools=<actor>`, `/<user>/<server>/mcp`) is still compared.
 */
export function isGenericGatewayEndpoint(url: string): boolean {
  if (!isSharedGatewayEndpoint(url)) return false;
  const { pathname, search } = new URL(url);
  return !search && /^\/(mcp|sse)?\/?$/i.test(pathname);
}

/**
 * For discoverRemoteEndpoint's `isClaimedElsewhere`: does a listing other than
 * `selfId` (still listed, not retired) already use this URL as its primary URL,
 * its remote endpoint, or its cached remote install? Then a sibling listing on
 * the same domain that merely guessed or found it linked must not take it.
 *
 * Neither column is indexed, so this is a scan; discovery asks only for an
 * answering linked/guessed candidate, which is rare.
 *
 * A generic gateway address always counts as claimed, so discovery skips it.
 */
export function endpointClaimedElsewhere(
  db: ReturnType<typeof drizzle>,
  selfId?: string,
): (url: string) => Promise<boolean> {
  const owner = endpointOwner(db, selfId);
  return async (url) =>
    isGenericGatewayEndpoint(url) || (await owner(url)) !== null;
}

/**
 * The listing that already owns this endpoint, or null. Intake reads it as a
 * duplicate signal: Giggal (Dec 2026) was submitted again under its SEO title,
 * discovery rightly skipped the endpoint the live `giggal-ai` listing owns,
 * and the copy was approved with nothing saying why.
 */
export function endpointOwner(
  db: ReturnType<typeof drizzle>,
  selfId?: string,
): (url: string) => Promise<ExistingListingMatch | null> {
  return async (url) => {
    if (isGenericGatewayEndpoint(url)) return null;
    const variants = endpointVariants(url);
    const inList = sql.join(
      variants.map((v) => sql`${v}`),
      sql`, `,
    );
    const conditions: SQL[] = [
      ne(servers.status, 'removed'),
      or(
        sql`${servers.url} IN (${inList})`,
        sql`${servers.remoteEndpointUrl} IN (${inList})`,
        sql`(${servers.installKind} = 'remote' AND ${servers.installPackage} IN (${inList}))`,
      ) as SQL,
    ];
    if (selfId) conditions.push(ne(servers.id, selfId));
    const [row] = await db
      .select({
        id: servers.id,
        name: servers.name,
        status: servers.status,
        url: servers.url,
      })
      .from(servers)
      .where(and(...conditions))
      .limit(1);
    return row ?? null;
  };
}
