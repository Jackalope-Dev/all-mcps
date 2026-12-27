import type { Metadata, Viewport } from 'next';
import {
  Atkinson_Hyperlegible_Next,
  Geist_Mono,
  Plus_Jakarta_Sans,
} from 'next/font/google';
import Script from 'next/script';
import { Suspense } from 'react';
import { serializeJsonLd } from '@/lib/jsonLd';
import { CommandPaletteLazy } from '../components/CommandPaletteLazy';
import { CookieBanner } from '../components/CookieBanner';
import { DeferredAnalytics } from '../components/DeferredAnalytics';
import { DeferredChrome } from '../components/DeferredChrome';
import { MotionRuntime } from '../components/MotionRuntime';
import { PostHogIdentify } from '../components/PostHogIdentify';
import { PurchaseTracker } from '../components/PurchaseTracker';
import { SiteFooter } from '../components/SiteFooter';
import { SiteHeader } from '../components/SiteHeader';
import { ThemeSwitcher } from '../components/ThemeSwitcher';
import { ToastProvider } from '../components/ui/Toast';
import './globals.css';
// Refresh layers — cascade order matters: foundation tokens/primitives first,
// then one stylesheet per area of the site (see app/styles/).
import './styles/foundation.css';
import './styles/chrome.css';
// home.css is imported by app/page.tsx: every rule is scoped to the homepage
// (.home-*, .jd-*), so it no longer ships render-blocking on other pages.
import './styles/directory.css';
import './styles/listing.css';
// tools.css and account.css load only on the routes that render them (see
// app/tools/layout.tsx, app/dashboard/layout.tsx, etc.). overlays.css holds the
// toast, cookie banner, newsletter card, theme FAB and form-field states that
// any page can show.
import './styles/content.css';
import './styles/overlays.css';

// Atkinson Hyperlegible Next: purpose-built so l / I / 1 don't collide —
// lowercase "l" has a clear tail (not a plain vertical bar). Critical for "AllMCPs".
//
// adjustFontFallback MUST stay false: next/font has no size-adjust override metrics
// for this family ("Failed to find font override values…"). Enabling it only logs
// that error and still falls back to an unadjusted system font — no CLS win.
// --font-atkinson (not --font-sans): Tailwind v4 defines its own --font-sans
// custom property via `@import "tailwindcss"`. Both stylesheets load at the
// same Next.js Float precedence, so whichever loaded last would win the
// cascade — an incidental, build-order-dependent outcome that caused an
// intermittent flash to Tailwind's system-font fallback on some loads.
const sans = Atkinson_Hyperlegible_Next({
  subsets: ['latin'],
  variable: '--font-atkinson',
  display: 'swap',
  adjustFontFallback: false,
});

// Geist Mono is Firecrawl's code/data face — used here for ASCII motifs,
// section kickers, terminal chrome, and tabular figures. Atkinson stays
// on all UI and prose (see BRAND_GUIDE.md).
//
// Not preloaded: it only styles small kickers and code chrome, never the
// largest paint, and preloading it put another ~24KB font ahead of first
// render on every page.
const mono = Geist_Mono({
  subsets: ['latin'],
  variable: '--font-geist-mono',
  display: 'swap',
  preload: false,
});

// Plus Jakarta Sans: High-impact geometric display face for the AllMCPs logo/wordmark
const wordmark = Plus_Jakarta_Sans({
  subsets: ['latin'],
  variable: '--font-wordmark',
  weight: ['700', '800'],
  display: 'swap',
});

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  // Match light/dark shell chrome so browser UI doesn't flash the wrong color.
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#fafbfc' },
    { media: '(prefers-color-scheme: dark)', color: '#05070c' },
  ],
};

export const metadata: Metadata = {
  title: {
    default: 'AllMCPs | Directory for Model Context Protocol Servers',
    template: '%s | AllMCPs',
  },
  description:
    'Discover and install Model Context Protocol (MCP) servers to give your AI agents superpowers. Browse MCP servers across 50+ categories.',
  metadataBase: new URL('https://allmcps.com'),
  manifest: '/manifest.webmanifest',
  icons: {
    icon: [
      { url: '/favicon-tile.svg', type: 'image/svg+xml' },
      { url: '/favicon.ico', sizes: 'any' },
    ],
    shortcut: '/favicon.ico',
    apple: '/logo-icon.png',
  },
  alternates: {
    types: {
      'application/rss+xml': 'https://allmcps.com/blog/rss.xml',
      'text/plain': 'https://allmcps.com/llms.txt',
      'application/json': 'https://allmcps.com/data.json',
    },
  },
  openGraph: {
    title: 'AllMCPs | Directory for Model Context Protocol Servers',
    description:
      'Discover and install Model Context Protocol (MCP) servers to give your AI agents superpowers. Browse MCP servers across 50+ categories.',
    url: 'https://allmcps.com/',
    siteName: 'AllMCPs',
    locale: 'en_US',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'AllMCPs | Directory for Model Context Protocol Servers',
    description:
      'Discover and install Model Context Protocol (MCP) servers to give your AI agents superpowers.',
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${sans.variable} ${mono.variable} ${wordmark.variable}`}
      data-theme="dark"
      suppressHydrationWarning
    >
      <head>
        {/*
          A plain <script> tag (not next/script) on purpose: this Next.js version's
          own docs (node_modules/next/dist/docs/.../script.md) say beforeInteractive
          scripts are "preloaded and fetched before any first-party code, but their
          execution does not block page hydration" — internally they're inserted via
          appBootstrap's loadScriptsInSequence (client JS creating a <script> element
          and appending it to <head>), not a literal blocking tag in the served HTML.
          That let the browser paint the CSS-default dark theme (see :root in
          globals.css) before this ran and flipped data-theme, causing a flash.
          A raw <script> written directly into the SSR'd HTML has none of that
          indirection — the browser executes it synchronously while parsing <head>,
          before body content paints.
        */}
        <script
          id="theme-init"
          dangerouslySetInnerHTML={{
            __html: `
              (function() {
                try {
                  var mode = localStorage.getItem('allmcps-theme') || 'system';
                  var effectiveTheme = mode;
                  if (mode === 'system') {
                    effectiveTheme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
                  }
                  document.documentElement.setAttribute('data-theme', effectiveTheme);
                  window.__allmcpsTheme = effectiveTheme;
                } catch (e) {}
              })();
            `,
          }}
        />
        {/*
          Consent defaults must run before GTM. A raw <script> in SSR HTML executes
          while parsing <head>; next/script beforeInteractive is injected later via
          client JS and does not actually block hydration in this Next.js version.
        */}
        <script
          id="google-consent-mode"
          dangerouslySetInnerHTML={{
            __html: `
              window.dataLayer = window.dataLayer || [];
              function gtag(){dataLayer.push(arguments);}
              gtag('consent', 'default', {
                'analytics_storage': 'denied',
                'ad_storage': 'denied',
                'ad_user_data': 'denied',
                'ad_personalization': 'denied'
              });
            `,
          }}
        />
        {/*
          Service worker cleanup. This site ships NO service worker.
          Off the critical path — unregistering after first paint is enough and
          avoids competing with hydration.
        */}
        <Script id="sw-killswitch" strategy="lazyOnload">
          {`
            (function() {
              try {
                if (!('serviceWorker' in navigator)) return;
                navigator.serviceWorker.getRegistrations().then(function(regs) {
                  if (!regs || regs.length === 0) return;
                  Promise.all(regs.map(function(r) {
                    return r.unregister().catch(function() {});
                  })).then(function() {
                    if (window.caches && caches.keys) {
                      return caches.keys().then(function(keys) {
                        return Promise.all(keys.map(function(k) {
                          return caches.delete(k).catch(function() {});
                        }));
                      }).catch(function() {});
                    }
                  }).catch(function() {});
                }).catch(function() {});
              } catch (e) {}
            })();
          `}
        </Script>
        {/*
          Google Analytics and PostHog are injected by <DeferredAnalytics />
          (lib/analyticsLoader.ts) on first interaction or a few seconds after
          load, so their ~300KB of script stays off the hydration path. The
          consent defaults above still run first.
        */}
      </head>
      <body className={sans.className}>
        <a href="#main-content" className="skip-link">
          Skip to main content
        </a>
        <Suspense fallback={null}>
          <PurchaseTracker />
        </Suspense>
        <PostHogIdentify />
        <MotionRuntime />
        <CommandPaletteLazy />
        <CookieBanner />
        <DeferredAnalytics />
        <ToastProvider />
        <DeferredChrome />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: serializeJsonLd({
              '@context': 'https://schema.org',
              '@graph': [
                {
                  '@type': 'Organization',
                  name: 'AllMCPs',
                  url: 'https://allmcps.com',
                  logo: 'https://allmcps.com/logo-icon.svg',
                  sameAs: ['https://github.com/Jackalope-Dev'],
                  description:
                    'The definitive directory for discovering and installing Model Context Protocol servers.',
                  contactPoint: {
                    '@type': 'ContactPoint',
                    email: 'contact@allmcps.com',
                    contactType: 'customer support',
                    url: 'https://allmcps.com/contact',
                    availableLanguage: ['English'],
                  },
                  address: {
                    '@type': 'PostalAddress',
                    streetAddress: '1500 N Grant St # 7225',
                    addressLocality: 'Denver',
                    addressRegion: 'CO',
                    postalCode: '80203',
                    addressCountry: 'US',
                  },
                },
                {
                  '@type': 'WebSite',
                  name: 'AllMCPs',
                  url: 'https://allmcps.com',
                  potentialAction: {
                    '@type': 'SearchAction',
                    target: 'https://allmcps.com/browse?q={search_term_string}',
                    'query-input': 'required name=search_term_string',
                  },
                },
              ],
            }),
          }}
        />
        <SiteHeader />
        {/* Skip-link target for every route. Pages may still use their own <main>
            for landmarks; this wrapper is the single guaranteed #main-content. */}
        <div id="main-content" tabIndex={-1} className="main-content-root">
          {children}
        </div>
        <SiteFooter />
        <ThemeSwitcher />
      </body>
    </html>
  );
}
