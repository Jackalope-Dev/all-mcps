import { describe, expect, it } from 'vitest';
import { comparePath, INDEXABLE_COMPARE_PAIRS } from '../../lib/comparePairs';
import { GET } from './route';

describe('robots.txt route', () => {
  it('blocks non-indexable listing sub-routes while allowing curated compare pairs', async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.text();

    for (const rule of [
      'Disallow: /mcp/*/vs/',
      'Disallow: /mcp/*/alternatives',
      'Disallow: /mcp/*/readme',
      'Disallow: /mcp/*/embed',
      'Disallow: /mcp/*/claim',
      'Disallow: /lucky',
    ]) {
      expect(body).toContain(rule);
    }

    for (const pair of INDEXABLE_COMPARE_PAIRS) {
      expect(body).toContain(`Allow: ${comparePath(pair)}$`);
    }
  });
});
