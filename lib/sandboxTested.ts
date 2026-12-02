import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import { servers, stdioVerifications } from '../db/schema';
import { buildClientConfigs, type ClientConfig } from './clientConfigs';
import { swrEdgeCache } from './edgeCache';
import { isUnverifiedInstall, resolveInstallConfig } from './installConfig';
import { indexableListingSql } from './listingIndexability';

/**
 * Listings whose current install command passed the sandbox start test
 * (stdio_verifications.status = 'ok': installed, started, answered
 * tools/list), for the /tested-mcp-servers/[client] pages.
 *
 * Strict on purpose, so every row backs the page's claim:
 * - the package the sandbox ran is the one the listing installs today
 *   (tested_package = install_package), so the config shown is the command
 *   that was tested;
 * - its tools were promoted (tools_source = 'introspected'), which the
 *   result handler skips when the tools don't fit the listing;
 * - servable and indexable, the same set search engines get.
 */

const SANDBOX_TESTED_LIMIT = 60;

export type SandboxTestedServer = {
  id: string;
  name: string;
  description: string | null;
  category: string | null;
  toolCount: number | null;
  checkedAt: string;
  /** The tested command as `command args...`, from the resolved install. */
  command: string;
  args: string[];
};

const CACHE = { freshMs: 60 * 60 * 1000, maxAgeSeconds: 7 * 24 * 60 * 60 };

async function querySandboxTested(): Promise<SandboxTestedServer[] | null> {
  try {
    const { getCloudflareContext } = await import('@opennextjs/cloudflare');
    const ctx = await getCloudflareContext();
    const binding = (ctx?.env as { DB?: D1Database } | undefined)?.DB;
    if (!binding) return null;
    const db = drizzle(binding);
    const rows = await db
      .select({
        id: servers.id,
        name: servers.name,
        url: servers.url,
        description: servers.description,
        category: servers.category,
        installKind: servers.installKind,
        installCommand: servers.installCommand,
        installArgs: servers.installArgs,
        installPackage: servers.installPackage,
        installConfidence: servers.installConfidence,
        suggestedInstallCommand: servers.suggestedInstallCommand,
        suggestedInstallArgs: servers.suggestedInstallArgs,
        toolCount: stdioVerifications.toolCount,
        checkedAt: stdioVerifications.checkedAt,
      })
      .from(servers)
      .innerJoin(
        stdioVerifications,
        eq(stdioVerifications.serverId, servers.id),
      )
      .where(
        and(
          eq(servers.status, 'active'),
          isNull(servers.staleFlaggedAt),
          eq(stdioVerifications.status, 'ok'),
          eq(servers.toolsSource, 'introspected'),
          sql`${stdioVerifications.testedPackage} = ${servers.installPackage}`,
          indexableListingSql(),
        ),
      )
      .orderBy(
        desc(servers.githubStars),
        desc(servers.npmDownloads),
        desc(servers.copies),
      )
      // Headroom for rows dropped below (install no longer resolves to stdio).
      .limit(SANDBOX_TESTED_LIMIT * 2);

    const out: SandboxTestedServer[] = [];
    for (const r of rows) {
      // The local install only: a hosted endpoint is not what the sandbox ran.
      const install = resolveInstallConfig({
        id: r.id,
        name: r.name,
        url: r.url,
        description: r.description,
        installKind: r.installKind,
        installCommand: r.installCommand,
        installArgs: r.installArgs,
        installPackage: r.installPackage,
        installConfidence: r.installConfidence,
        suggestedInstallCommand: r.suggestedInstallCommand,
        suggestedInstallArgs: r.suggestedInstallArgs,
      });
      if (install.kind !== 'stdio' || isUnverifiedInstall(install)) continue;
      // A submitter's suggestion can win over a low-confidence cached
      // install; then the command shown is not the one that was tested.
      if (install.packageName !== r.installPackage) continue;
      out.push({
        id: r.id,
        name: r.name,
        description: r.description,
        category: r.category,
        toolCount: r.toolCount,
        checkedAt: new Date(r.checkedAt).toISOString(),
        command: install.command,
        args: install.args,
      });
      if (out.length >= SANDBOX_TESTED_LIMIT) break;
    }
    // Zero means a cold or broken read, never a real result: don't cache it.
    return out.length > 0 ? out : null;
  } catch (err) {
    console.error('[sandboxTested] query failed:', err);
    return null;
  }
}

/** The tested listings, most adopted first; empty when D1 is unavailable. */
export async function getSandboxTestedServers(): Promise<
  SandboxTestedServer[]
> {
  const rows = await swrEdgeCache(
    'catalog/sandbox-tested/v1',
    CACHE,
    querySandboxTested,
  );
  return rows ?? [];
}

/** One client's config for a tested listing, built from the tested command. */
export function testedServerConfig(
  s: SandboxTestedServer,
  client: string,
  serverKey: string,
): ClientConfig | undefined {
  return buildClientConfigs({
    install: {
      kind: 'stdio',
      command: s.command,
      args: s.args,
      packageName: s.args.at(-1) ?? s.command,
      confidence: 'high',
      source: 'cached',
    },
    serverKey,
    serverName: s.name,
  }).find((c) => c.client === client);
}
