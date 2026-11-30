import { describe, expect, it } from 'vitest';
import { truncateDescription, truncateTitle } from './ogHelpers';

describe('truncateTitle', () => {
  // Satori fetches any emoji from a CDN at render time, so card text must not
  // carry one, nor the variation selector or joiner an emoji leaves behind.
  it('strips emoji and their selectors', () => {
    expect(truncateTitle('🗄️ Databases 🧑‍💻 🪄 tools', 75)).toBe(
      'Databases tools',
    );
  });
});

describe('truncateDescription', () => {
  it('ends a long description on a sentence, never mid-word', () => {
    const desc =
      'The HTTP+SSE transport is deprecated and the dual-endpoint session model is the reason. Here is what Streamable HTTP actually changes, how to run both transports from one handler during the window.';
    const out = truncateDescription(desc, 155);
    expect(out).toBe(
      'The HTTP+SSE transport is deprecated and the dual-endpoint session model is the reason. Here is what Streamable HTTP actually changes.',
    );
    expect(out).not.toContain('…');
  });
});
