import { afterEach, describe, expect, it, vi } from 'vitest';
import { setClientCookie } from './clientCookie';

const WEEK = 7 * 24 * 60 * 60;

/** A stand-in browser: records legacy `document.cookie` writes. */
function fakeBrowser(cookieStore?: { set: (c: unknown) => Promise<void> }) {
  const legacyWrites: string[] = [];
  vi.stubGlobal('document', {
    set cookie(value: string) {
      legacyWrites.push(value);
    },
  });
  vi.stubGlobal('window', cookieStore ? { cookieStore } : {});
  return legacyWrites;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('setClientCookie', () => {
  it('writes through the Cookie Store API with path /, Lax and the lifetime', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-30T00:00:00Z'));
    const set = vi.fn(async (_c: unknown) => {});
    const legacyWrites = fakeBrowser({ set });

    await setClientCookie({
      name: 'dismiss_setup_brain',
      value: '1',
      maxAgeSeconds: WEEK,
    });

    expect(set).toHaveBeenCalledWith({
      name: 'dismiss_setup_brain',
      value: '1',
      expires: Date.parse('2026-12-07T00:00:00Z'),
      path: '/',
      sameSite: 'lax',
    });
    expect(legacyWrites).toEqual([]);
  });

  it('falls back to the same cookie string where the API is missing', async () => {
    const legacyWrites = fakeBrowser();
    await setClientCookie({
      name: 'dismiss_setup_brain',
      value: '1',
      maxAgeSeconds: WEEK,
    });
    expect(legacyWrites).toEqual([
      'dismiss_setup_brain=1; max-age=604800; path=/; SameSite=Lax',
    ]);
  });

  it('falls back when the API rejects the write', async () => {
    const legacyWrites = fakeBrowser({
      set: async () => {
        throw new Error('not a secure context');
      },
    });
    await setClientCookie({ name: 'a', value: '1', maxAgeSeconds: 60 });
    expect(legacyWrites).toEqual(['a=1; max-age=60; path=/; SameSite=Lax']);
  });

  it('refuses a name or value that could add attributes', async () => {
    const set = vi.fn(async (_c: unknown) => {});
    const legacyWrites = fakeBrowser({ set });
    await setClientCookie({
      name: 'a; domain=x',
      value: '1',
      maxAgeSeconds: 60,
    });
    await setClientCookie({
      name: 'a',
      value: '1; path=/x',
      maxAgeSeconds: 60,
    });
    expect(set).not.toHaveBeenCalled();
    expect(legacyWrites).toEqual([]);
  });

  it('does nothing on the server', async () => {
    await expect(
      setClientCookie({ name: 'a', value: '1', maxAgeSeconds: 60 }),
    ).resolves.toBeUndefined();
  });
});
