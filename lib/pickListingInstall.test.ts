import { describe, expect, it } from 'vitest';
import { pickListingInstall } from './installConfig';

const base = {
  id: 'acme-search',
  name: 'Acme Search',
  url: 'https://github.com/acme/acme-search-mcp',
};
const stdioRow = {
  ...base,
  installKind: 'stdio',
  installCommand: 'npx',
  installArgs: '["-y","acme-search-mcp"]',
  installPackage: 'acme-search-mcp',
  installConfidence: 'high',
};
const endpoint = 'https://mcp.acme.dev/mcp';

describe('pickListingInstall', () => {
  it('starts on the local install when a listing has both', () => {
    const { install, hasBoth } = pickListingInstall({
      ...stdioRow,
      remoteEndpointUrl: endpoint,
    });
    expect(hasBoth).toBe(true);
    expect(install.kind).toBe('stdio');
  });

  it('switches to the hosted endpoint in hosted mode', () => {
    const { install } = pickListingInstall(
      { ...stdioRow, remoteEndpointUrl: endpoint },
      'hosted',
    );
    expect(install).toMatchObject({ kind: 'remote', url: endpoint });
  });

  it('uses the hosted endpoint when the local install is only a guess', () => {
    const { install, hasBoth } = pickListingInstall({
      ...base,
      remoteEndpointUrl: endpoint,
    });
    expect(hasBoth).toBe(false);
    expect(install).toMatchObject({ kind: 'remote', url: endpoint });
  });

  it('keeps the local install when there is no endpoint', () => {
    const { install, hasBoth } = pickListingInstall(stdioRow);
    expect(hasBoth).toBe(false);
    expect(install).toMatchObject({
      kind: 'stdio',
      packageName: 'acme-search-mcp',
    });
  });
});
