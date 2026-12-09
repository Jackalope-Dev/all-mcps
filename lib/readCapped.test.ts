import { describe, expect, it } from 'vitest';
import { readBytesCapped, readTextCapped } from './readCapped';

function streamed(parts: string[], headers: Record<string, string> = {}) {
  let pulled = 0;
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (pulled < parts.length)
        controller.enqueue(enc.encode(parts[pulled++]));
      else controller.close();
    },
  });
  return { res: new Response(body, { headers }), pulled: () => pulled };
}

describe('readBytesCapped', () => {
  it('returns the body under the cap and null past it', async () => {
    const small = await readBytesCapped(streamed(['ab', 'cd']).res, 10);
    expect(new TextDecoder().decode(small ?? new Uint8Array())).toBe('abcd');
    const big = streamed(['abcdef', 'ghijkl', 'mnop']);
    expect(await readBytesCapped(big.res, 8)).toBeNull();
    expect(big.pulled()).toBeLessThan(3);
  });

  it('trusts a declared length over the cap without downloading', async () => {
    const r = streamed(['x'], { 'content-length': '999999' });
    expect(await readBytesCapped(r.res, 10)).toBeNull();
  });
});

describe('readTextCapped', () => {
  it('keeps the first maxBytes of a text body and stops reading', async () => {
    const r = streamed(['<html>', '<body>', 'tail', 'more'], {
      'content-type': 'text/html',
    });
    expect(await readTextCapped(r.res, 9)).toBe('<html><bo');
    expect(r.pulled()).toBeLessThan(4);
  });

  it('skips a body that is not text', async () => {
    const r = streamed(['MZ\u0090binary'], {
      'content-type': 'application/octet-stream',
    });
    expect(await readTextCapped(r.res, 1000)).toBe('');
  });
});
