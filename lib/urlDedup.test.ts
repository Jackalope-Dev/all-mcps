import { describe, expect, it } from 'vitest';
import {
  findNearDuplicateCandidates,
  normalizeNameSiteKey,
  normalizePackageKey,
  normalizeUrlKey,
} from './urlDedup';

describe('normalizeUrlKey', () => {
  it('treats www and non-www as the same listing', () => {
    // Four of the five duplicate groups in production differed only by `www.`
    // — this key lowercased the host but never stripped it.
    expect(normalizeUrlKey('https://postey.ai')).toBe(
      normalizeUrlKey('https://www.postey.ai'),
    );
    expect(normalizeUrlKey('https://glushkov-modelling.com')).toBe(
      normalizeUrlKey('https://www.glushkov-modelling.com'),
    );
  });

  it('agrees with normalizeNameSiteKey about www, which already stripped it', () => {
    const a = normalizeNameSiteKey('Postey', 'https://postey.ai');
    const b = normalizeNameSiteKey('Postey', 'https://www.postey.ai');
    expect(a).toBe(b);
    expect(normalizeUrlKey('https://postey.ai')).toBe(
      normalizeUrlKey('https://www.postey.ai'),
    );
  });

  it('normalizes protocol, trailing slash, case and .git', () => {
    expect(normalizeUrlKey('https://GitHub.com/Owner/Repo.git')).toBe(
      normalizeUrlKey('http://github.com/owner/repo/'),
    );
  });

  it('keeps genuinely different hosts and paths apart', () => {
    expect(normalizeUrlKey('https://github.com/a/b')).not.toBe(
      normalizeUrlKey('https://github.com/a/c'),
    );
    expect(normalizeUrlKey('https://example.com')).not.toBe(
      normalizeUrlKey('https://example.dev'),
    );
    // Only a leading www. is a prefix — don't collapse an unrelated subdomain.
    expect(normalizeUrlKey('https://api.example.com')).not.toBe(
      normalizeUrlKey('https://example.com'),
    );
  });

  it('falls back to a trimmed lowercase string for unparseable input', () => {
    expect(normalizeUrlKey('  NotAUrl  ')).toBe('notaurl');
  });
});

describe('normalizePackageKey', () => {
  it('builds an ecosystem-scoped key', () => {
    expect(normalizePackageKey('npm', '@Foo/Bar')).toBe('npm:@foo/bar');
  });

  it('rejects empty, missing, and URL-shaped package names', () => {
    expect(normalizePackageKey(null, 'x')).toBeNull();
    expect(normalizePackageKey('npm', '')).toBeNull();
    expect(normalizePackageKey('npm', 'https://example.com')).toBeNull();
  });
});

describe('normalizeNameSiteKey', () => {
  it('ignores a shared platform console given as the website', () => {
    // Two unrelated community Gmail servers both list the Google Cloud Console.
    expect(
      normalizeNameSiteKey('Gmail', 'https://console.cloud.google.com/'),
    ).toBe('');
  });

  it('ignores a placeholder website copied from a sample config', () => {
    expect(
      normalizeNameSiteKey('Brain Scanner', 'https://mcp.example.com:8443/mcp'),
    ).toBe('');
  });

  it("still keys on a project's own site", () => {
    expect(
      normalizeNameSiteKey('Brain Scanner', 'https://www.brainscanner.dev/'),
    ).toBe('brain scanner|brainscanner.dev');
  });
});

describe('findNearDuplicateCandidates', () => {
  /** A db whose one select returns `rows` (the exact keys are compared in JS). */
  const dbWith = (rows: object[]) =>
    ({
      select: () => ({ from: () => ({ where: async () => rows }) }),
    }) as never;
  const row = (id: string, name: string, url: string, websiteUrl = null) => ({
    id,
    name,
    url,
    description: null,
    websiteUrl,
    status: 'active',
  });

  it('does not match unrelated Apify actors on the shared apify.com host', async () => {
    // Each of these was reported as a duplicate of the transcript actor.
    const transcript = row(
      'youtube-transcript-apify-actor-0-004-per-transcript',
      'YouTube Transcript (Apify actor, $0.004 per transcript)',
      'https://apify.com/changefeeds/youtube-transcript-scraper?utm_source=mcp-registry',
    );
    for (const url of [
      'https://apify.com/xdavidt/ats-jobs-monitor',
      'https://apify.com/xdavidt/academic-paper-search',
      'https://apify.com/narrative_tahini_zao/ad-creative-safezone-auditor',
    ]) {
      await expect(
        findNearDuplicateCandidates(dbWith([transcript]), {
          url,
          name: 'ATS Jobs Monitor',
        }),
      ).resolves.toEqual([]);
    }
  });

  it('still matches two listings on the same project site', async () => {
    const existing = row(
      'launchfilter',
      'LaunchFilter',
      'https://launchfilter.com/',
    );
    await expect(
      findNearDuplicateCandidates(dbWith([existing]), {
        url: 'https://github.com/launchfilter/launchfilter-mcp',
        name: 'LaunchFilter MCP',
        websiteUrl: 'https://launchfilter.com/',
      }),
    ).resolves.toMatchObject([{ id: 'launchfilter' }]);
  });
});
