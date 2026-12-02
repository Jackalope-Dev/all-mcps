import { NextResponse } from 'next/server';

export async function GET() {
  // Only real sitemaps go in Sitemap: lines. llms.txt is agent discovery content,
  // not a sitemap — listing it here confuses GSC and wastes crawl attention.
  // Child shards are listed explicitly so you can submit core/listings first in GSC.
  const content = `User-agent: *
Allow: /
Disallow: /admin
Disallow: /dashboard
Disallow: /login
Disallow: /verify-request
Disallow: /browse?
# Non-page resources — crawling these only burned budget and filled the
# "Crawled - currently not indexed" report (logo/badge images, JSON/markdown
# API responses). None are meant to rank; keep Googlebot off them so budget
# goes to real listings. (AI crawlers keep their /api allowances below.)
Disallow: /logos/
Disallow: /api/

User-agent: ClaudeBot
User-agent: PerplexityBot
User-agent: Amazonbot
User-agent: GPTBot
User-agent: Google-Extended
Allow: /
Allow: /llms.txt
Allow: /llms-full.txt
Allow: /data.json
Allow: /api/v1/
Allow: /api/mcp
Disallow: /admin
Disallow: /dashboard
Disallow: /login
Disallow: /verify-request
# Search results aren't content: every indexable listing is in the sitemap
# (thin, duplicate and stale listings are noindex and left out of it, but stay
# live). This group overrides the * group, so it has to repeat these.
# ClaudeBot enumerated 131 distinct /browse?q= searches in 15 min, each a full
# catalog search on D1.
Disallow: /browse?
Disallow: /api/browse

# GPTBot and Google-Extended are allowed in the group above: assistants named
# other directories in every answer we checked, and Google-Extended also governs
# Gemini grounding. Bytespider stays blocked.
User-agent: Bytespider
Disallow: /

# Content Signals (https://contentsignals.org/ / draft-romm-aipref-contentsignals)
# ai-input=yes: answer engines may ground/cite AllMCPs in generated responses.
# ai-train=no: our stated preference is still that the catalog is not training
# data. It is a preference signal, not a crawl block.
Content-Signal: ai-train=no, search=yes, ai-input=yes

# Sitemap index (auto-generated) + named shards for prioritised submission.
# Prefer submitting /sitemap/core.xml and /sitemap/listings.xml first in GSC.
Sitemap: https://allmcps.com/sitemap.xml
Sitemap: https://allmcps.com/sitemap/core.xml
Sitemap: https://allmcps.com/sitemap/listings.xml
`;

  return new NextResponse(content, {
    status: 200,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=86400, s-maxage=86400',
    },
  });
}
