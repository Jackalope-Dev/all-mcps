import { apiDocsMarkdown } from '@/lib/apiDocs';

/** Markdown twin of /docs/api, built from the same content (lib/apiDocs.ts). */
export const dynamic = 'force-static';

export function GET() {
  return new Response(apiDocsMarkdown(), {
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'public, max-age=3600, s-maxage=3600',
      Link: '<https://allmcps.com/docs/api>; rel="canonical"',
    },
  });
}
