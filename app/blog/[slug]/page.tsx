import { ArrowRight } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { serializeJsonLd } from '@/lib/jsonLd';
import { SITE_AUTHOR } from '@/lib/siteAuthor';
import { SponsorAdUnit } from '../../../components/ads/SponsorAdUnit';
import { ArticleLayout } from '../../../components/content/ArticleLayout';
import { blogTagClass } from '../../../components/content/blogTags';
import { FaqSection } from '../../../components/ui/FaqSection';
import { SafeMarkdown } from '../../../components/ui/SafeMarkdown';
import type { TocItem } from '../../../components/ui/TableOfContents';
import { getAllPosts, getPostBySlug, getRelatedPosts } from '../../../lib/blog';
import { relatedHubsForPost } from '../../../lib/blogHubLinks';
import { extractToc, withHeadingAnchors } from '../../../lib/blogToc';
import { fullPageTitle, pageTitle } from '../../../lib/metaText';
import { truncateDescription } from '../../../lib/ogHelpers';

export const dynamic = 'force-static';
export const dynamicParams = true;

export async function generateStaticParams() {
  return getAllPosts().map((post) => ({ slug: post.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const post = getPostBySlug(slug);

  if (!post) {
    // Missing post → noindex here and a real 404 from the component (avoids a soft 404).
    return { title: 'Not Found', robots: { index: false, follow: false } };
  }

  const url = `https://allmcps.com/blog/${post.slug}`;
  // Frontmatter titles/excerpts are written for readability on the page and
  // card, not for the <title>/meta-description length budget, so cap them
  // here rather than in lib/blog.ts (which feeds both). An optional `seoTitle`
  // overrides the title; either way the " | AllMCPs" suffix is dropped before
  // the title itself gets cut, and a cut ends on a clause or word boundary.
  const metaTitle = pageTitle(post.seoTitle ?? post.title);
  const fullTitle = fullPageTitle(metaTitle);
  const metaDescription = truncateDescription(post.excerpt, 155);

  return {
    title: metaTitle.withSuffix ? metaTitle.text : { absolute: fullTitle },
    description: metaDescription,
    keywords: [
      ...post.tags,
      ...post.keywords,
      'MCP',
      'Model Context Protocol',
    ].join(', '),
    alternates: {
      canonical: url,
    },
    openGraph: {
      title: fullTitle,
      description: metaDescription,
      url,
      type: 'article',
      publishedTime: `${post.date}T12:00:00.000Z`,
      modifiedTime: `${post.updated}T12:00:00.000Z`,
      authors: [SITE_AUTHOR.name],
      tags: post.tags,
    },
    twitter: {
      card: 'summary_large_image',
      title: fullTitle,
      description: metaDescription,
    },
  };
}

export default async function BlogPostPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const post = getPostBySlug(slug);

  if (!post) {
    // Real HTTP 404 (via app/not-found.tsx) rather than a 200 "not found" body.
    notFound();
  }

  const url = `https://allmcps.com/blog/${post.slug}`;
  const relatedPosts = getRelatedPosts(post);
  const directoryLinks = relatedHubsForPost(post);
  const rawToc = extractToc(post.content);
  const tocItems: TocItem[] = rawToc.map((entry) => ({
    id: entry.slug,
    text: entry.text,
  }));
  const contentWithAnchors = withHeadingAnchors(post.content);
  // Artwork covers lead the post. A title card only repeats the headline, so
  // it stays a social image; and when LopeBase already placed the cover in
  // the body, the body copy is the one that shows.
  const heroImage =
    post.image?.kind === 'artwork' && !post.content.includes(post.image.url)
      ? post.image
      : undefined;
  const wordCount = post.content.trim().split(/\s+/).filter(Boolean).length;

  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'BlogPosting',
        headline: post.title,
        description: post.excerpt,
        url,
        image: [
          ...(post.image ? [post.image.url] : []),
          `${url}/opengraph-image`,
        ],
        datePublished: post.date,
        dateModified: post.updated,
        keywords: post.tags.join(', '),
        articleSection: post.tags,
        inLanguage: 'en-US',
        wordCount,
        timeRequired: `PT${post.readingTime}M`,
        isAccessibleForFree: true,
        author: {
          '@type': 'Person',
          name: SITE_AUTHOR.name,
          jobTitle: SITE_AUTHOR.jobTitle,
          url: SITE_AUTHOR.url,
        },
        publisher: {
          '@type': 'Organization',
          name: 'AllMCPs',
          url: 'https://allmcps.com',
          logo: {
            '@type': 'ImageObject',
            url: 'https://allmcps.com/logo-icon.svg',
          },
        },
        mainEntityOfPage: {
          '@type': 'WebPage',
          '@id': url,
        },
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          {
            '@type': 'ListItem',
            position: 1,
            name: 'Home',
            item: 'https://allmcps.com',
          },
          {
            '@type': 'ListItem',
            position: 2,
            name: 'Blog',
            item: 'https://allmcps.com/blog',
          },
          { '@type': 'ListItem', position: 3, name: post.title, item: url },
        ],
      },
      ...(post.faq.length > 0
        ? [
            {
              '@type': 'FAQPage',
              mainEntity: post.faq.map((item) => ({
                '@type': 'Question',
                name: item.q,
                acceptedAnswer: {
                  '@type': 'Answer',
                  text: item.a,
                },
              })),
            },
          ]
        : []),
    ],
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
      />
      <ArticleLayout
        crumbs={[{ label: 'Blog', href: '/blog' }, { label: post.title }]}
        title={post.title}
        updated={post.updated}
        updatedLabel={post.updated === post.date ? 'Published' : 'Updated'}
        readingMinutes={post.readingTime}
        meta={
          post.tags.length > 0 ? (
            <span className="content-tags">
              {post.tags.map((tag) => (
                <span key={tag} className={blogTagClass(tag)}>
                  {tag}
                </span>
              ))}
            </span>
          ) : null
        }
        toc={tocItems}
        hero={
          heroImage ? (
            // biome-ignore lint/performance/noImgElement: LopeBase-hosted cover, not on an optimized image host.
            <img
              src={heroImage.url}
              alt={heroImage.alt}
              width={1200}
              height={630}
              fetchPriority="high"
              decoding="async"
            />
          ) : null
        }
        footer={
          <>
            <SponsorAdUnit placement="blog_guide" />

            {post.faq.length > 0 ? (
              <FaqSection
                title="Frequently asked questions"
                headingId="faq"
                renderJsonLd={false}
                items={post.faq.map((item) => ({
                  question: item.q,
                  answer: item.a,
                }))}
              />
            ) : null}

            <nav aria-labelledby="related-servers">
              <h2 id="related-servers" className="content-section-title">
                Browse related servers
              </h2>
              <ul className="content-hubs">
                {directoryLinks.map((link) => (
                  <li key={link.href}>
                    <Link href={link.href} className="tint-pill">
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>

            {relatedPosts.length > 0 ? (
              <nav aria-labelledby="related-articles">
                <h2 id="related-articles" className="content-section-title">
                  Related articles
                </h2>
                <ul className="content-related">
                  {relatedPosts.map((rp) => (
                    <li key={rp.slug}>
                      <Link
                        href={`/blog/${rp.slug}`}
                        className="content-related-card"
                      >
                        <strong>{rp.title}</strong>
                        <span>{rp.excerpt}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </nav>
            ) : null}

            <p>
              <Link href="/blog" className="link-arrow">
                All articles <ArrowRight size={14} aria-hidden="true" />
              </Link>
            </p>
          </>
        }
      >
        <SafeMarkdown content={contentWithAnchors} ownContent />
      </ArticleLayout>
    </>
  );
}
