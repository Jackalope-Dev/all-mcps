/**
 * The one place browser code writes a cookie. Uses the async Cookie Store
 * API, which takes the name, value and attributes as fields instead of a
 * hand-built string, and falls back to `document.cookie` only where the API
 * does not exist (Firefox before 140, Safari before 18.4) or refuses the
 * write.
 *
 * Client-readable cookies only: anything the server must trust is set by
 * the server (httpOnly). Call it from an event handler or effect, never
 * during render.
 */
export async function setClientCookie(cookie: {
  name: string;
  value: string;
  /** Lifetime in seconds from now. */
  maxAgeSeconds: number;
}): Promise<void> {
  if (typeof document === 'undefined') return;
  const { name, value, maxAgeSeconds } = cookie;
  // Names and values are written as given (no encoding, so existing readers
  // keep matching), which means they must already be plain tokens. Anything
  // that could end the pair or add an attribute is refused.
  if (!name || /[\s;,=]/.test(name) || /[\s;,]/.test(value)) return;

  if (typeof window.cookieStore?.set === 'function') {
    try {
      await window.cookieStore.set({
        name,
        value,
        expires: Date.now() + maxAgeSeconds * 1000,
        path: '/',
        // The API defaults to 'strict'; these cookies have always been Lax.
        sameSite: 'lax',
      });
      return;
    } catch {
      // Not a secure context, or the browser rejected it: use the fallback.
    }
  }

  // biome-ignore lint/suspicious/noDocumentCookie: fallback for browsers without the Cookie Store API; there is no other way to write a cookie there
  document.cookie = `${name}=${value}; max-age=${maxAgeSeconds}; path=/; SameSite=Lax`;
}
