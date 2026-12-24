import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { badgeGeneratorHref } from '../../lib/badgeLink';
import { BadgeEmbedBuilder } from './BadgeEmbedBuilder';

vi.mock('../../lib/clientSession', () => ({ useViewerId: () => null }));

describe('BadgeEmbedBuilder', () => {
  // Regression: the builder used to fall back to our own allmcps-server
  // listing, so owners embedded a badge for the wrong page and their website
  // link stayed nofollow.
  it('offers no snippet until a listing is chosen', () => {
    const html = renderToStaticMarkup(<BadgeEmbedBuilder />);
    expect(html).not.toContain('allmcps-server');
    expect(html).not.toContain('/api/badge/');
    expect(html).toContain('Choose your server');
  });

  it('builds the snippet for the given listing', () => {
    const html = renderToStaticMarkup(
      <BadgeEmbedBuilder serverId="onlydns-mcp" serverName="OnlyDNS" />,
    );
    expect(html).toContain('https://allmcps.com/mcp/onlydns-mcp');
    expect(html).toContain('/api/badge/onlydns-mcp');
  });
});

describe('badgeGeneratorHref', () => {
  it('preselects the listing', () => {
    expect(badgeGeneratorHref('onlydns-mcp')).toBe(
      '/badge-generator?server=onlydns-mcp',
    );
  });
});
