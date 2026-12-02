import { Terminal } from 'lucide-react';
import { buildClientConfigs, serverConfigKey } from '../../lib/clientConfigs';
import {
  isUnverifiedInstall,
  pickListingInstall,
} from '../../lib/installConfig';
import type { InstallPanelServer } from './InstallPanelClient';

/**
 * The listing's `claude mcp add` command as plain server-rendered text. The
 * install panel is interactive and opens on the Claude Desktop tab, so the
 * Claude Code command was never in the page HTML, and answer engines (which
 * read raw HTML) told people the site had no Claude Code commands. Same
 * install and same default env placeholders as the panel's Claude Code tab;
 * nothing when the install is only a guess.
 */
export function ClaudeCodeCommand({ server }: { server: InstallPanelServer }) {
  const { install } = pickListingInstall({
    id: server.id,
    name: server.name,
    url: server.url || '',
    description: server.description,
    installKind: server.installKind,
    installCommand: server.installCommand,
    installArgs: server.installArgs,
    installPackage: server.installPackage,
    installConfidence: server.installConfidence,
    suggestedInstallCommand: server.suggestedInstallCommand,
    suggestedInstallArgs: server.suggestedInstallArgs,
    remoteEndpointUrl: server.remoteEndpointUrl,
  });
  if (isUnverifiedInstall(install)) return null;

  const config = buildClientConfigs({
    install,
    serverKey: serverConfigKey(server.id || server.name),
    serverName: server.name,
    env: (server.aiEnvVars ?? []).map((key) => ({
      key,
      value: 'YOUR_VALUE_HERE',
    })),
  }).find((c) => c.client === 'claude-code');
  if (!config) return null;

  return (
    <div className="lst-install-extra">
      <div className="lst-install-extra-head">
        <Terminal size={14} aria-hidden="true" />
        <span>Claude Code command</span>
      </div>
      <code className="lst-install-cli">{config.snippet}</code>
      <p className="lst-install-note">{config.note}</p>
    </div>
  );
}
