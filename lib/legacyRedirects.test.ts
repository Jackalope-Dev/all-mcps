import { describe, expect, it } from 'vitest';
import { getPostBySlug } from './blog';
import { BLOG_REDIRECTS } from './blogRedirects';
import { LEGACY_REDIRECTS } from './legacyRedirects';

describe('LEGACY_REDIRECTS', () => {
  it('points blog targets at live posts', () => {
    for (const target of Object.values(LEGACY_REDIRECTS)) {
      if (target.startsWith('/blog/')) {
        expect(getPostBySlug(target.replace(/^\/blog\//, ''))).toBeDefined();
      }
    }
  });

  it('never chains into another redirect', () => {
    for (const target of Object.values(LEGACY_REDIRECTS)) {
      expect(LEGACY_REDIRECTS[target]).toBeUndefined();
      expect(BLOG_REDIRECTS[target]).toBeUndefined();
    }
  });

  it('uses paths the trailing-slash redirect has already normalized', () => {
    for (const source of Object.keys(LEGACY_REDIRECTS)) {
      expect(source).toMatch(/^\/[^?#]*[^/]$/);
    }
  });
});
