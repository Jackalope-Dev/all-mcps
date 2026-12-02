import { describe, expect, it } from 'vitest';
import { websiteUrlChanged, websiteUrlEditPatch } from './websiteUrlEdit';

// Fictional vendor: Brainscanner (brainscanner.dev). Never a real project.
describe('websiteUrlChanged', () => {
  it('treats www, case and a trailing slash as the same site', () => {
    expect(
      websiteUrlChanged(
        'https://brainscanner.dev/',
        'https://www.Brainscanner.dev',
      ),
    ).toBe(false);
  });

  it('sees a new domain, a new path, a cleared URL and a first URL', () => {
    expect(
      websiteUrlChanged('https://brainscanner.dev', 'https://brainscan.io'),
    ).toBe(true);
    expect(
      websiteUrlChanged(
        'https://brainscanner.dev',
        'https://brainscanner.dev/pro',
      ),
    ).toBe(true);
    expect(websiteUrlChanged('https://brainscanner.dev', '')).toBe(true);
    expect(websiteUrlChanged(null, 'https://brainscanner.dev')).toBe(true);
    expect(websiteUrlChanged(null, '  ')).toBe(false);
  });
});

describe('websiteUrlEditPatch', () => {
  const stored = {
    websiteUrl: 'https://brainscanner.dev/',
    readmeBadgeOk: false,
  };

  it('keeps the backlink proof when the same URL is resent', () => {
    expect(websiteUrlEditPatch(stored, 'https://brainscanner.dev/')).toEqual({
      websiteUrl: 'https://brainscanner.dev/',
    });
    expect(
      websiteUrlEditPatch(stored, ' https://www.brainscanner.dev '),
    ).toEqual({ websiteUrl: 'https://www.brainscanner.dev' });
  });

  it('resets the backlink proof when the URL changes', () => {
    expect(websiteUrlEditPatch(stored, 'https://brainscan.io')).toEqual({
      websiteUrl: 'https://brainscan.io',
      websiteBacklinkOk: false,
      reciprocalBadgeOk: false,
    });
  });

  it('keeps verification from the README badge when the site changes', () => {
    expect(websiteUrlEditPatch({ ...stored, readmeBadgeOk: true }, '')).toEqual(
      {
        websiteUrl: null,
        websiteBacklinkOk: false,
        reciprocalBadgeOk: true,
      },
    );
  });
});
