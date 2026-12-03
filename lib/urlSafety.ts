import { signRequestHeaders } from './webBotAuth';

function isPrivateOrReservedIpv4(a: number, b: number): boolean {
  if (a === 127) return true; // loopback
  if (a === 10) return true; // private
  if (a === 172 && b >= 16 && b <= 31) return true; // private
  if (a === 192 && b === 168) return true; // private
  if (a === 169 && b === 254) return true; // link-local
  if (a === 100 && b >= 64 && b <= 127) return true; // carrier-grade NAT
  if (a === 0) return true; // "this" network
  if (a >= 224) return true; // multicast + reserved
  return false;
}

/**
 * Public domains whose every name resolves to 127.0.0.1, published so
 * developers get a "real" hostname for localhost. A hostname check alone lets
 * them straight through to loopback.
 */
const LOOPBACK_DOMAINS = [
  'localtest.me',
  'lvh.me',
  'vcap.me',
  'localhost.direct',
  'local.gd',
  'lacolhost.com',
  'fuf.me',
];

/**
 * Wildcard DNS services that answer with the IP written into the name:
 * `10.0.0.1.nip.io`, `app.127-0-0-1.sslip.io`, `7f000001.nip.io`. Plenty of
 * real servers live on public-IP names there (sslip.io is a common quick
 * HTTPS host), so only an embedded private IP is blocked. Nov 2026 probes
 * submitted `169.254.169.254.nip.io/latest/meta-data/` and `10.255.255.1.nip.io`.
 */
const WILDCARD_IP_DNS = '(?:nip\\.io|sslip\\.io|xip\\.io|traefik\\.me)';
const WILDCARD_DOTTED = new RegExp(
  `(?:^|[.-])(\\d{1,3})[.-](\\d{1,3})[.-](\\d{1,3})[.-](\\d{1,3})\\.${WILDCARD_IP_DNS}$`,
);
const WILDCARD_HEX = new RegExp(
  `(?:^|[.-])([0-9a-f]{8})\\.${WILDCARD_IP_DNS}$`,
);

function embedsPrivateIp(host: string): boolean {
  const dotted = WILDCARD_DOTTED.exec(host);
  if (dotted)
    return isPrivateOrReservedIpv4(Number(dotted[1]), Number(dotted[2]));
  const hex = WILDCARD_HEX.exec(host);
  if (hex) {
    const n = Number.parseInt(hex[1], 16);
    return isPrivateOrReservedIpv4(n >>> 24, (n >>> 16) & 0xff);
  }
  return false;
}

/**
 * Loopback, private-network, link-local and `.local` hosts, plus public names
 * that resolve to them (loopback-alias domains, wildcard DNS with a private IP
 * in the name). Nothing public can reach these, so they are never safe to
 * fetch server-side and never a connectable endpoint for anyone but the person
 * running the server.
 */
export function isPrivateOrReservedHost(hostname: string): boolean {
  // A trailing dot is a valid fully-qualified spelling ("localhost.") that
  // would otherwise slip past the exact-match checks below.
  const host = hostname.toLowerCase().replace(/\.$/, '');

  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    LOOPBACK_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`)) ||
    embedsPrivateIp(host)
  ) {
    return true;
  }

  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    return isPrivateOrReservedIpv4(Number(ipv4[1]), Number(ipv4[2]));
  }

  const v6 = host.replace(/^\[|\]$/g, '');
  if (v6 === '::1' || v6 === '::') return true; // loopback / unspecified
  if (v6.startsWith('fe80:')) return true; // link-local
  if (/^f[cd][0-9a-f]{2}:/i.test(v6)) return true; // unique local fc00::/7

  // IPv4-mapped IPv6 (::ffff:a.b.c.d). The URL parser normalizes the dotted
  // tail to two hex groups, e.g. [::ffff:127.0.0.1] -> [::ffff:7f00:1].
  // The deprecated IPv4-compatible form (::a.b.c.d) and the NAT64 well-known
  // prefix (64:ff9b::a.b.c.d) embed an IPv4 address the same way.
  const mapped = v6.match(
    /^(?:::ffff:|::|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/,
  );
  if (mapped) {
    const hi = Number.parseInt(mapped[1], 16);
    return isPrivateOrReservedIpv4(hi >> 8, hi & 0xff);
  }

  return false;
}

/** Validates a user-submitted URL is safe to store and later fetch server-side. */
export function isSafeSubmissionUrl(urlString: string): boolean {
  let url: URL;
  try {
    url = new URL(urlString);
  } catch {
    return false;
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  if (isPrivateOrReservedHost(url.hostname)) return false;

  return true;
}

/** Normalizes a URL string by lowercasing scheme and host using URL standard formatting. */
/**
 * The URL out of a pasted field. A URL never holds a raw space, so anything
 * after the first one is page text that came along with the copy: a
 * submission stored `https://mcp.onlinealarmkur.com/%20%20Copy%20endpoint`
 * (the site's "Copy endpoint" button label), which 404s. `encoded` also
 * splits on `%20`, for values already stored that way.
 */
export function firstUrlToken(raw: string, encoded = false): string {
  const s = (raw || '').trim();
  const spaced = encoded ? s.replace(/%20/gi, ' ') : s;
  return spaced.split(/\s+/)[0] ?? '';
}

export function normalizeUrl(urlString: string): string {
  const trimmed = firstUrlToken(urlString);
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    return parsed.href;
  } catch {
    return trimmed;
  }
}

/**
 * A listing's link without its `utm_*` tags. Submitters paste their own
 * campaign link (`?utm_source=allmcps&utm_campaign=100sales`), and it would
 * then be the listing's stored address: shown on the page, sent to crawlers,
 * and probed as written. Our own outbound tags are added at render time.
 */
export function stripTrackingParams(urlString: string): string {
  if (!/utm_/i.test(urlString)) return urlString;
  try {
    const parsed = new URL(urlString);
    for (const key of [...parsed.searchParams.keys()]) {
      if (key.toLowerCase().startsWith('utm_')) parsed.searchParams.delete(key);
    }
    return parsed.href;
  } catch {
    return urlString;
  }
}

const MAX_REDIRECTS = 5;

/**
 * fetch() that re-checks every redirect hop with isSafeSubmissionUrl. A default
 * fetch follows redirects on its own, so a public URL that passed the check
 * could still 302 to a blocked host. Mirrors fetch's own method rules: 303,
 * and 301/302 on a POST, continue as a bodiless GET; 307/308 replay as-is.
 */
export async function safeFetch(
  url: string,
  init: RequestInit = {},
): Promise<Response> {
  let current = url;
  let req: RequestInit = { ...init, redirect: 'manual' };
  for (let hop = 0; ; hop++) {
    let parsed: URL;
    try {
      parsed = new URL(current);
    } catch {
      throw new Error('Redirected to a URL that is not a permitted endpoint.');
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('Redirected to a URL that is not a permitted endpoint.');
    }
    if (isPrivateOrReservedHost(parsed.hostname)) {
      throw new Error('Redirected to a URL that is not a permitted endpoint.');
    }
    // Web Bot Auth: the signature covers the host, so sign each hop
    // (set() replaces the previous hop's signature).
    const signed = await signRequestHeaders(parsed.host);
    if (Object.keys(signed).length > 0) {
      const headers = new Headers(req.headers);
      for (const [k, v] of Object.entries(signed)) headers.set(k, v);
      req = { ...req, headers };
    }
    const res = await fetch(parsed.href, req);
    const location = res.headers.get('location');
    if (res.status < 300 || res.status > 399 || !location) return res;
    if (hop >= MAX_REDIRECTS) throw new Error('Too many redirects.');

    const next = new URL(location, parsed.href);
    const method = (req.method || 'GET').toUpperCase();
    if (
      res.status === 303 ||
      ((res.status === 301 || res.status === 302) && method === 'POST')
    ) {
      req = { ...req, method: 'GET', body: undefined };
    }
    // Same as fetch: credentials meant for one origin don't follow a
    // redirect to another.
    if (next.origin !== parsed.origin) {
      const headers = new Headers(req.headers);
      headers.delete('authorization');
      req = { ...req, headers };
    }
    current = next.href;
  }
}
