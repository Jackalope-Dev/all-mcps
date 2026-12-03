import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  firstUrlToken,
  isSafeSubmissionUrl,
  normalizeUrl,
  safeFetch,
  stripTrackingParams,
} from './urlSafety';

describe('pasted URL cleanup', () => {
  it('drops page text copied along with the URL', () => {
    expect(normalizeUrl('https://mcp.brainscanner.dev/  Copy endpoint')).toBe(
      'https://mcp.brainscanner.dev/',
    );
  });

  it('splits a stored value on %20 only when asked', () => {
    const stored = 'https://mcp.brainscanner.dev/%20%20Copy%20endpoint';
    expect(firstUrlToken(stored, true)).toBe('https://mcp.brainscanner.dev/');
    expect(firstUrlToken(stored)).toBe(stored);
  });
});

describe('stripTrackingParams', () => {
  it("drops a submitter's campaign tags and keeps the rest", () => {
    expect(
      stripTrackingParams(
        'https://brainscanner.dev/mcp?utm_source=allmcps&utm_campaign=100sales',
      ),
    ).toBe('https://brainscanner.dev/mcp');
    expect(
      stripTrackingParams(
        'https://mcp.brainscanner.dev/?tools=scan&UTM_Medium=x#setup',
      ),
    ).toBe('https://mcp.brainscanner.dev/?tools=scan#setup');
  });

  it('leaves an untagged or unparseable value alone', () => {
    expect(stripTrackingParams('https://brainscanner.dev/?ref=1')).toBe(
      'https://brainscanner.dev/?ref=1',
    );
    expect(stripTrackingParams('not a url utm_source')).toBe(
      'not a url utm_source',
    );
    expect(stripTrackingParams('')).toBe('');
  });
});

describe('isSafeSubmissionUrl', () => {
  it.each([
    'http://localhost/',
    'http://localhost./',
    'http://127.0.0.1/',
    'http://0x7f.1/',
    'http://10.1.2.3/',
    'http://169.254.169.254/latest/meta-data/',
    'http://100.64.0.1/',
    'http://224.0.0.1/',
    'http://[::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://[::ffff:a9fe:a9fe]/',
    'http://[fd00::1]/',
    'http://[::127.0.0.1]/',
    'http://[64:ff9b::10.0.0.1]/',
    'file:///etc/passwd',
    // Public names that resolve to private addresses (Nov 2026 probes).
    'http://169.254.169.254.nip.io/latest/meta-data/',
    'http://10.255.255.1.nip.io/',
    'http://app.127-0-0-1.sslip.io/',
    'http://7f000001.nip.io/',
    'http://localtest.me/',
    'http://api.lvh.me/',
    'http://metadata.google.internal/',
    'http://host.docker.internal:13378/',
  ])('blocks %s', (url) => {
    expect(isSafeSubmissionUrl(url)).toBe(false);
  });

  it.each([
    'https://example.com/mcp',
    'http://8.8.8.8/',
    'http://[::ffff:808:808]/',
    // Real servers hosted on a public-IP wildcard name stay allowed.
    'https://agent-exec.45.67.221.128.sslip.io/',
    'https://37-27-249-33.sslip.io/',
  ])('allows %s', (url) => {
    expect(isSafeSubmissionUrl(url)).toBe(true);
  });
});

function redirect(status: number, location: string): Response {
  return new Response(null, { status, headers: { location } });
}

describe('safeFetch', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('refuses a redirect to a private host', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(redirect(302, 'http://169.254.169.254/'));
    vi.stubGlobal('fetch', fetchMock);

    await expect(safeFetch('https://example.com/mcp')).rejects.toThrow(
      /not a permitted endpoint/,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('follows a public redirect, keeping POST on 307', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(redirect(307, '/mcp/'))
      .mockResolvedValueOnce(new Response('ok'));
    vi.stubGlobal('fetch', fetchMock);

    const res = await safeFetch('https://example.com/mcp', {
      method: 'POST',
      body: '{}',
    });
    expect(await res.text()).toBe('ok');
    expect(fetchMock.mock.calls[1][0]).toBe('https://example.com/mcp/');
    expect(fetchMock.mock.calls[1][1]).toMatchObject({
      method: 'POST',
      body: '{}',
      redirect: 'manual',
    });
  });

  it('drops Authorization when the redirect changes origin', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(redirect(308, 'https://other.example/mcp'))
      .mockResolvedValueOnce(new Response('ok'));
    vi.stubGlobal('fetch', fetchMock);

    await safeFetch('https://example.com/mcp', {
      method: 'POST',
      headers: { Authorization: 'Bearer secret', 'X-Api-Key': 'k' },
    });
    const headers = new Headers(fetchMock.mock.calls[1][1].headers);
    expect(headers.get('authorization')).toBeNull();
    expect(headers.get('x-api-key')).toBe('k');
  });

  it('gives up after too many redirects', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => redirect(302, 'https://example.com/loop')),
    );
    await expect(safeFetch('https://example.com/loop')).rejects.toThrow(
      /Too many redirects/,
    );
  });
});
