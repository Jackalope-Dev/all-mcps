import { describe, expect, it } from 'vitest';
import { API_ENDPOINTS, apiDocsMarkdown } from './apiDocs';

describe('API docs', () => {
  it('documents the "server" envelope on /api/v1/servers/{id}', () => {
    const ep = API_ENDPOINTS.find((e) => e.path === '/api/v1/servers/{id}');
    expect(ep?.sample && Object.keys(JSON.parse(ep.sample))).toEqual([
      'server',
    ]);
    expect(ep?.desc).toContain('response.server');
  });

  it('every sample is valid JSON', () => {
    for (const ep of API_ENDPOINTS) {
      if (ep.sample)
        expect(() => JSON.parse(ep.sample as string)).not.toThrow();
    }
  });

  it('the Markdown twin has the Claude Code and Claude Desktop setup', () => {
    const md = apiDocsMarkdown();
    expect(md).toContain(
      'claude mcp add --transport stdio allmcps -- npx -y allmcps-server',
    );
    expect(md).toContain('"allmcps-server"');
    expect(md).toContain('"server": {');
  });
});
