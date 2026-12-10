interface DirectoryBadge {
  id: string;
  name: string;
  href: string;
  imageUrl?: string;
  /** Alt text for the logo when `name` does not read well as one. */
  alt?: string;
  rel?: string;
}

/** Short alt text for a badge logo, e.g. "Featured on Fazier badge". */
function badgeAlt(badge: DirectoryBadge): string {
  if (badge.alt) return badge.alt;
  return /badge$/i.test(badge.name) ? badge.name : `${badge.name} badge`;
}

/**
 * Verified reciprocal badges and dofollow directory links.
 * Standardized pill card design across all badges.
 */
const BADGES: DirectoryBadge[] = [
  {
    id: 'allmcps-self',
    name: 'AllMCPs Verified',
    href: 'https://allmcps.com/mcp/allmcps-server',
    imageUrl: 'https://allmcps.com/api/badge/allmcps-server?style=directory',
    rel: 'noopener noreferrer',
  },
  {
    id: 'nicklaunches',
    name: 'Featured on Nick Launches',
    href: 'https://nicklaunches.com/products/allmcps/?utm_source=allmcps.com&utm_medium=badge&utm_campaign=featured',
    imageUrl: 'https://nicklaunches.com/badges/featured-dark.png',
    rel: 'noopener',
  },
  {
    id: 'launchllama',
    name: 'Launch Llama Newsletter',
    href: 'https://tools.launchllama.co?utm_source=badge&utm_medium=referral',
    imageUrl: 'https://tools.launchllama.co/featured-badge-white.png?v=2',
    rel: 'noopener noreferrer',
  },
  {
    id: 'verifieddr',
    name: 'Verified DR - allmcps.com',
    href: 'https://verifieddr.com/website/allmcps-com',
    imageUrl: 'https://verifieddr.com/badge/allmcps-com-dark.svg',
    rel: 'noopener',
  },
  {
    id: 'saasgrow',
    name: 'Featured on SaaSGrow',
    href: 'https://saasgrow.app?ref=allmcps.com',
    imageUrl: 'https://saasgrow.app/api/badge?type=featured&style=dark',
    rel: 'noopener',
  },
  {
    id: 'twelvetools',
    name: 'Featured on Twelve Tools',
    href: 'https://twelve.tools',
    imageUrl: 'https://twelve.tools/badge3-dark.svg',
    rel: 'noopener',
  },
  {
    id: 'saaspage',
    name: 'Featured on Saaspa.ge',
    href: 'https://saaspa.ge/product/cms5fgv4u004sl804ite33b01',
    imageUrl:
      'https://saaspa.ge/api/embed/product/cms5fgv4u004sl804ite33b01/badge.png?theme=orange',
    rel: 'nofollow',
  },
  {
    id: 'findlytools',
    name: 'Featured on Findly.tools',
    href: 'https://findly.tools/all-mcps?utm_source=all-mcps',
    imageUrl: 'https://findly.tools/badges/findly-tools-badge-light.svg',
    rel: 'noopener noreferrer',
  },
  {
    id: 'startupfame',
    name: 'Featured on Startup Fame',
    href: 'https://startupfa.me/s/allmcps?utm_source=allmcps.com',
    imageUrl: 'https://startupfa.me/badges/featured-badge.webp',
    rel: 'noopener',
  },
  {
    id: 'launchkiwi',
    name: 'Featured on LaunchKiwi',
    href: 'https://launchkiwi.com/p/all-mcps',
    imageUrl: 'https://launchkiwi.com/badge-dark.svg',
    rel: 'noopener',
  },
  {
    id: 'scrolllaunch',
    name: 'Featured on ScrollLaunch',
    href: 'https://www.scrolllaunch.com/products/allmcps?utm_source=badge&utm_medium=embed&utm_campaign=allmcps&ref=scrolllaunch',
    imageUrl: 'https://www.scrolllaunch.com/api/badge/allmcps',
    rel: 'noopener noreferrer',
  },
  {
    id: 'fazier',
    name: 'Fazier badge',
    href: 'https://fazier.com/launches/allmcps.com',
    imageUrl:
      'https://fazier.com/api/v1//public/badges/launch_badges.svg?badge_type=featured&theme=neutral',
    rel: 'noopener noreferrer',
  },
  {
    id: 'newtool',
    name: 'Featured on NewTool.site',
    href: 'https://newtool.site/item/allmcps',
    imageUrl: 'https://newtool.site/badges/newtool-light.svg',
    rel: 'noopener noreferrer',
  },
  {
    id: 'saasfame',
    name: 'Featured on saasfame.com',
    href: 'https://saasfame.com/item/allmcps',
    imageUrl: 'https://saasfame.com/badge-light.svg',
    rel: 'noopener noreferrer',
  },
  {
    id: 'drchecker',
    name: 'DR Checker - Domain Rating',
    href: 'https://drchecker.net/item/allmcps.com',
    imageUrl: 'https://drchecker.net/api/badge?domain=allmcps.com',
    rel: 'noopener noreferrer',
  },
  {
    id: 'turbo0',
    name: 'Listed on Turbo0',
    href: 'https://turbo0.com/item/allmcps',
    imageUrl: 'https://img.turbo0.com/badge-listed-light.svg',
    rel: 'noopener noreferrer',
  },
  {
    id: 'launchboard',
    name: 'Launched on LaunchBoard - Product Launch Platform',
    href: 'https://launchboard.dev',
    imageUrl: 'https://launchboard.dev/launchboard-badge.png',
    rel: 'noopener',
  },
  {
    id: 'similarlabs',
    name: 'List on Similarlabs',
    href: 'https://similarlabs.com',
    imageUrl: 'https://similarlabs.com/similarlabs-embed-badge-light.svg',
    rel: 'noopener noreferrer',
  },
  {
    id: 'codetrendy',
    name: 'https://codetrendy.com',
    alt: 'CodeTrendy badge',
    href: 'https://codetrendy.com/?utm_source=allmcps.com&utm_medium=badge',
    imageUrl: 'https://codetrendy.com/api/badge?style=classic',
    rel: 'nofollow noopener noreferrer',
  },
  {
    id: 'devtool',
    name: 'Listed on DevTool.io',
    href: 'https://devtool.io',
    rel: 'noopener',
  },
  {
    id: 'buildlist',
    name: 'Featured on Buildlist',
    href: 'https://buildlist.io',
    imageUrl: 'https://buildlist.io/badge.svg',
    rel: 'noopener',
  },
  {
    id: 'tinystartups',
    name: 'Launched on Tiny Startups',
    href: 'https://www.tinystartups.com/startup/all-mcps',
    rel: 'noopener noreferrer',
  },
  {
    id: 'showmebest',
    name: 'Featured on ShowMeBestAI',
    href: 'https://showmebest.ai',
    imageUrl: 'https://showmebest.ai/badge/feature-badge-white.webp',
    rel: 'noopener noreferrer',
  },
  {
    id: 'launchzone',
    name: 'Find us on LaunchZone',
    href: 'https://launchzone.co/p/allmcps',
    imageUrl: 'https://launchzone.co/badge.svg',
    rel: 'noopener',
  },
  {
    id: 'fwfw',
    name: 'Featured on FWFW',
    href: 'https://fwfw.app/item/allmcps',
    imageUrl: 'https://fwfw.app/badge-white.svg',
    rel: 'noopener',
  },
];

export function BadgeMarquee() {
  if (!BADGES || BADGES.length === 0) {
    return null;
  }

  // Repeat array for smooth infinite marquee scrolling animation. Each copy's
  // badges are keyed by badge id + copy number.
  const copies = BADGES.length < 5 ? 6 : 2;
  const displayBadges = Array.from({ length: copies }, (_, copy) =>
    BADGES.map((badge) => ({ badge, key: `${badge.id}-${copy}` })),
  ).flat();

  return (
    <fieldset
      className="badge-marquee-container fieldset-plain"
      aria-label="Featured Directory Listings"
    >
      <div className="badge-marquee-track">
        {displayBadges.map(({ badge, key }) => (
          <a
            key={key}
            href={badge.href}
            target="_blank"
            rel={badge.rel || 'noopener noreferrer'}
            className="badge-marquee-item"
            title={badge.name}
          >
            <span className="badge-marquee-pill">
              {badge.imageUrl ? (
                <img
                  src={badge.imageUrl}
                  alt={badgeAlt(badge)}
                  width={18}
                  height={18}
                  className="badge-marquee-icon-thumb"
                  loading="lazy"
                  decoding="async"
                />
              ) : (
                <span className="badge-marquee-dot" />
              )}
              <span className="badge-marquee-label">{badge.name}</span>
            </span>
          </a>
        ))}
      </div>
    </fieldset>
  );
}
