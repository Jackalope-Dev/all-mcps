import { describe, expect, it } from 'vitest';
import { liveToolsJson } from './endpointRecheck';

// Fictional vendor: Brainscanner (brainscanner.dev). Never a real project.
describe('liveToolsJson', () => {
  it('stores the listed tools the way the health cron does', () => {
    expect(
      JSON.parse(
        liveToolsJson({
          ok: true,
          tools: [
            {
              name: 'read_scan',
              description: 'Reads a scan.',
              inputSchema: { type: 'object' },
            },
          ],
        }) as string,
      ),
    ).toEqual([
      {
        name: 'read_scan',
        description: 'Reads a scan.',
        parameters: { type: 'object' },
      },
    ]);
  });

  it('keeps the stored tools when the handshake failed or listed none', () => {
    expect(liveToolsJson({ ok: false })).toBeNull();
    expect(liveToolsJson({ ok: true, tools: [] })).toBeNull();
  });
});
