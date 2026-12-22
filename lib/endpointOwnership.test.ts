import { describe, expect, it, vi } from 'vitest';
import {
  endpointClaimedElsewhere,
  endpointOwner,
  isGenericGatewayEndpoint,
} from './endpointOwnership';

/** A db whose one select finds `row`, as if a listing had stored the URL. */
const dbWith = (row: object | null) => {
  const select = vi.fn(() => ({
    from: () => ({
      where: () => ({ limit: async () => (row ? [row] : []) }),
    }),
  }));
  return { db: { select } as never, select };
};
const existing = {
  id: 'brainscanner',
  name: 'Brainscanner',
  status: 'active',
  url: 'https://brainscanner.dev/',
};

describe('isGenericGatewayEndpoint', () => {
  it('is true for a gateway address that names no server', () => {
    for (const url of [
      'https://mcp.apify.com',
      'https://mcp.apify.com/',
      'https://mcp.apify.com/sse',
      'https://mcp.zapier.com/mcp/',
    ]) {
      expect(isGenericGatewayEndpoint(url), url).toBe(true);
    }
  });

  it('is false when the address names one server', () => {
    for (const url of [
      'https://mcp.apify.com/?tools=acme/scraper',
      'https://server.smithery.ai/acme/scanner/mcp',
      'https://acme--scraper.apify.actor/mcp',
      'https://brainscanner.dev/mcp',
      'not a url',
    ]) {
      expect(isGenericGatewayEndpoint(url), url).toBe(false);
    }
  });
});

describe('endpoint ownership', () => {
  it('gives a generic gateway no owner, yet keeps discovery off it', async () => {
    const { db, select } = dbWith(existing);
    const url = 'https://mcp.apify.com/';
    await expect(endpointOwner(db)(url)).resolves.toBeNull();
    await expect(endpointClaimedElsewhere(db)(url)).resolves.toBe(true);
    expect(select).not.toHaveBeenCalled();
  });

  it('still finds the owner of a named server', async () => {
    const { db } = dbWith(existing);
    for (const url of [
      'https://mcp.apify.com/?tools=acme/scraper',
      'https://brainscanner.dev/mcp',
    ]) {
      await expect(endpointOwner(db)(url)).resolves.toEqual(existing);
      await expect(endpointClaimedElsewhere(db)(url)).resolves.toBe(true);
    }
  });

  it('leaves an unowned endpoint free to take', async () => {
    const { db } = dbWith(null);
    await expect(
      endpointClaimedElsewhere(db)('https://brainscanner.dev/mcp'),
    ).resolves.toBe(false);
  });
});
