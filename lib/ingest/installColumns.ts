import { toCachedInstallFields } from '../installConfig';
import type { InstallSource } from '../installSource';
import { serializeSetupSteps } from '../setupSteps';
import type { IngestCandidate } from './sources';

/** Single-quotes a token for a copyable shell command when it needs it. */
function shellToken(t: string): string {
  return /^[A-Za-z0-9_@%+=:,./-]+$/.test(t)
    ? t
    : `'${t.replace(/'/g, `'\\''`)}'`;
}

const TRANSPORT_NAMES = { 'streamable-http': 'Streamable HTTP', sse: 'SSE' };

/**
 * Install and setup columns for a new listing.
 *
 * A registry package that serves HTTP on the user's machine (`transport`
 * streamable-http or sse) is not something an mcpServers stdio config can
 * run: the client would start it and wait on stdout forever. Its command is
 * kept at low confidence, which keeps it out of every generated config and
 * runtime/transport label (isUnverifiedInstall), and becomes a setup step
 * instead: start it, then connect to the URL it serves. The command is the
 * registry entry's own declaration (runner, package, arguments) and the
 * registry entry is the step's source. The declared URL is local, so it is
 * never a remote endpoint (health checks would probe localhost).
 */
export function newListingInstallColumns(c: IngestCandidate, now: Date) {
  if (!c.installCommand || !c.installPackage) return null;
  const args =
    c.installArgs ??
    (c.installCommand === 'npx'
      ? ['-y', c.installPackage]
      : [c.installPackage]);
  const install = toCachedInstallFields({
    kind: 'stdio',
    command: c.installCommand,
    args,
    packageName: c.installPackage,
    // The registry entry is the publisher's own declaration; an npm hit is
    // the package itself but may need a different bin or flags. One that
    // needs the user's own values, or that we could only approximate, is
    // shown with a "verify" note rather than as ready to run.
    confidence: c.localHttp
      ? 'low'
      : c.source === 'official-registry' &&
          !c.installNeedsInput &&
          !c.installInexact
        ? 'high'
        : 'medium',
    source: 'submitted',
  });
  if (!install) return null;
  const declared = {
    ...install,
    // The registry entry is the publisher's declaration: later README and LLM
    // picks may not replace it (lib/installSource.ts). An npm hit only names
    // the package; the runner and args around it are our guess.
    installSource: (c.source === 'official-registry'
      ? 'registry'
      : 'heuristic') satisfies InstallSource,
  };
  if (!c.localHttp || c.remoteEndpointUrl) return declared;

  const transport = TRANSPORT_NAMES[c.localHttp.type];
  const url = c.localHttp.url;
  const headers = c.localHttp.headerNames;
  const note = [
    `Runs as a local ${transport} server, not over stdio.`,
    url
      ? `Start it, then add ${url} to your MCP client as a ${transport} server.`
      : `Start it, then add the URL it serves to your MCP client as a ${transport} server.`,
    headers.length
      ? `Your client must send the ${headers.join(', ')} header${headers.length === 1 ? '' : 's'}.`
      : '',
  ]
    .filter(Boolean)
    .join(' ')
    .slice(0, 400);
  return {
    ...declared,
    setupSteps: serializeSetupSteps([
      {
        label: 'Start the server',
        command: [c.installCommand, ...args].map(shellToken).join(' '),
      },
    ]),
    setupNote: note,
    setupSourceUrl: c.localHttp.sourceUrl,
    setupSource: 'extracted',
    // Stamped so the setup-steps pass treats it as looked at.
    setupExtractedAt: now,
  };
}
