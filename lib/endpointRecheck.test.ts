import { describe, expect, it } from 'vitest';
import { liveToolsJson, manualPartialScan } from './endpointRecheck';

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

describe('manualPartialScan', () => {
  it('reports the pages read when paging stopped with tools left unread', () => {
    expect(
      manualPartialScan({ ok: true, toolPagesRead: 20, toolsPartial: true }),
    ).toEqual({ pagesRead: 20 });
  });

  it('stores no note when the whole list was read', () => {
    expect(
      manualPartialScan({ ok: true, toolPagesRead: 3, toolsPartial: false }),
    ).toBeUndefined();
    expect(manualPartialScan({ ok: true })).toBeUndefined();
  });
});
