/**
 * Bounded reads of third-party response bodies. The jobs Worker has 128 MB,
 * and any URL a listing points at can serve anything: a multi-MB README GIF,
 * a tens-of-MB npm packument, or a 62 MB binary as a "website" (Dec 2026).
 * `res.text()` / `arrayBuffer()` buffer all of it, and an isolate over its
 * limit takes every job of that cron tick down with it.
 */

/**
 * The body's bytes, or null when it is (or declares itself) larger than
 * `maxBytes`; the download is cancelled there, never buffered whole.
 */
export async function readBytesCapped(
  res: Response,
  maxBytes: number,
): Promise<Uint8Array | null> {
  const declared = Number(res.headers.get('content-length'));
  if (!res.body || (Number.isFinite(declared) && declared > maxBytes)) {
    await res.body?.cancel().catch(() => {});
    return null;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return concat(chunks, size);
}

/**
 * Up to the first `maxBytes` of a text body, decoded; '' for a body that
 * isn't text (an installer or archive linked as a website). Longer bodies are
 * cut, not rejected: callers scan HTML or Markdown for a marker.
 */
export async function readTextCapped(
  res: Response,
  maxBytes: number,
): Promise<string> {
  const type = res.headers.get('content-type') ?? '';
  if (!res.body || (type && !/text|html|xml|json|markdown/i.test(type))) {
    await res.body?.cancel().catch(() => {});
    return '';
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size < maxBytes) {
    const { done, value } = await reader.read();
    if (done) break;
    const take = Math.min(value.byteLength, maxBytes - size);
    chunks.push(take < value.byteLength ? value.subarray(0, take) : value);
    size += take;
  }
  await reader.cancel().catch(() => {});
  return new TextDecoder().decode(concat(chunks, size));
}

function concat(chunks: Uint8Array[], size: number): Uint8Array {
  const out = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}
