'use client';

import {
  ArrowRight,
  BadgeCheck,
  Check,
  Copy,
  Crown,
  Info,
  Mail,
  Rocket,
  SearchCheck,
  Zap,
} from 'lucide-react';
import Link from 'next/link';
import type React from 'react';
import { useEffect, useState } from 'react';
import { badgeTargetUrl } from '../../lib/badgeLink';
import { useViewerId } from '../../lib/clientSession';
import { trackSubmitUpsellClick, trackSubmitUpsellView } from '../../lib/gtag';
import { formatUsd, PAID_PRODUCTS, type PaidSku } from '../../lib/pricing';
import { toast } from '../ui/Toast';

const STEPS = [
  {
    icon: SearchCheck,
    title: 'We review it',
    body: 'Free submissions are reviewed in the queue. Priority Review jumps ahead.',
  },
  {
    icon: Mail,
    title: 'You get an approval email',
    body: 'It includes a direct claim link once the listing is live.',
  },
  {
    icon: BadgeCheck,
    title: 'Claim & verify',
    body: 'Verify ownership and keep the badge live for a free dofollow backlink.',
  },
] as const;

/** The "you're in the queue" screen shown after a successful submission. */
export function SubmitSuccess({
  name,
  submittedId,
  similar,
  emailConfirmation,
  isGithub,
  onSubmitAnother,
}: {
  name: string;
  submittedId: string | null;
  /** A live listing the submission may duplicate (submitted anyway). */
  similar: { id: string; name: string } | null;
  /** The address is new to us: review emails wait for the confirmation link. */
  emailConfirmation: boolean;
  isGithub: boolean;
  onSubmitAnother: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const viewerId = useViewerId();
  const baseUrl =
    typeof window !== 'undefined'
      ? window.location.origin
      : 'https://allmcps.com';
  const sampleId = submittedId || 'your-server';
  const badgeSrc = `${baseUrl}/api/badge/${sampleId}?style=shield`;
  const badgeMarkdown = `[![AllMCPs](${badgeSrc})](${badgeTargetUrl(baseUrl, sampleId, viewerId)})`;
  // With a SKU the link lands on the pricing page's checkout block, listing
  // and plan already picked. Prices come from lib/pricing.ts, never typed here.
  const pricingHref = (sku?: PaidSku) => {
    const query = [
      sku ? `sku=${sku}` : '',
      submittedId ? `serverId=${encodeURIComponent(submittedId)}` : '',
    ]
      .filter(Boolean)
      .join('&');
    return `/pricing${query ? `?${query}` : ''}${sku ? '#checkout' : ''}`;
  };
  const priority = PAID_PRODUCTS.priority_review;
  const featured = PAID_PRODUCTS.featured_7d;
  const premium = PAID_PRODUCTS.premium_monthly;
  const upsellClick = (sku: PaidSku | 'compare') => () =>
    trackSubmitUpsellClick({ sku, serverId: submittedId });

  // Once per success screen: the denominator for the upsell click rate.
  useEffect(() => {
    trackSubmitUpsellView({ serverId: submittedId });
  }, [submittedId]);

  const copyBadge = async () => {
    try {
      await navigator.clipboard.writeText(badgeMarkdown);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
      toast.success('Badge markdown copied');
    } catch {
      toast.error('Could not copy automatically.');
    }
  };

  return (
    <div className="acct-success">
      <header className="acct-success-hero">
        <div className="acct-success-check" aria-hidden="true">
          <svg viewBox="0 0 52 52" width="52" height="52" aria-hidden="true">
            <circle cx="26" cy="26" r="24" />
            <path d="M15 27l7 7 15-16" />
          </svg>
        </div>
        <h2
          className="acct-success-title animate-in"
          style={{ '--i': 2 } as React.CSSProperties}
        >
          {name.trim() ? (
            <>
              <span className="acct-success-name">{name.trim()}</span> is in the
              review queue
            </>
          ) : (
            <>You&apos;re in the review queue</>
          )}
        </h2>
        <p
          className="acct-success-lead animate-in"
          style={{ '--i': 3 } as React.CSSProperties}
        >
          {emailConfirmation
            ? 'We sent you a link to confirm your email. Click it and we will email you as soon as the listing is approved.'
            : 'We will email you as soon as it is approved.'}{' '}
          Here&apos;s what happens next, and a few ways to get more out of your
          listing.
        </p>
        <div
          className="acct-success-actions animate-in"
          style={{ '--i': 4 } as React.CSSProperties}
        >
          {submittedId ? (
            <>
              <Link
                href={`/mcp/${submittedId}/claim`}
                className="btn btn-primary btn-md"
              >
                Open claim page
                <ArrowRight size={15} aria-hidden="true" />
              </Link>
              <Link
                href={`/mcp/${submittedId}`}
                className="btn btn-secondary btn-md"
              >
                Preview listing
              </Link>
            </>
          ) : (
            <Link href="/dashboard" className="btn btn-primary btn-md">
              Go to dashboard
              <ArrowRight size={15} aria-hidden="true" />
            </Link>
          )}
        </div>
      </header>

      {similar && (
        <div
          role="note"
          className="acct-callout acct-callout--info acct-success-similar"
        >
          <Info size={18} aria-hidden="true" />
          <div>
            <p className="acct-callout-title">This looks similar</p>
            <p className="acct-callout-body">
              &ldquo;{similar.name}&rdquo; is already in the directory. If
              it&rsquo;s the same project and it&rsquo;s yours, claim it
              instead. Otherwise you&rsquo;re all set: we&rsquo;ll check both
              during review.
            </p>
            <div className="acct-callout-actions">
              <Link
                href={`/mcp/${similar.id}/claim`}
                className="btn btn-primary btn-sm"
              >
                Claim this listing
              </Link>
              <Link
                href={`/mcp/${similar.id}`}
                className="btn btn-secondary btn-sm"
              >
                View listing
              </Link>
            </div>
          </div>
        </div>
      )}

      <section
        className="acct-card acct-success-offer"
        aria-labelledby="submit-offer-title"
      >
        <span className="acct-boost-icon hue-amber" aria-hidden="true">
          <Zap size={18} />
        </span>
        <div className="acct-success-offer-body">
          <h3 id="submit-offer-title" className="acct-card-title">
            Want it live sooner?
          </h3>
          <p className="acct-card-sub">
            {priority.name} moves {name.trim() || 'your listing'} to the front
            of the queue, and we aim to review it within 24 hours. One payment
            of {formatUsd(priority.unitAmount)}. It gets the same checks as
            every free listing, so it does not guarantee approval.
          </p>
        </div>
        <Link
          href={pricingHref('priority_review')}
          className="btn btn-primary btn-md"
          onClick={upsellClick('priority_review')}
        >
          Get priority review · {formatUsd(priority.unitAmount)}
          <ArrowRight size={15} aria-hidden="true" />
        </Link>
      </section>

      <ol className="acct-success-steps reveal-stagger">
        {STEPS.map(({ icon: Icon, title, body }, i) => (
          <li key={title} style={{ '--i': i } as React.CSSProperties}>
            <span className="acct-success-step-icon" aria-hidden="true">
              <Icon size={17} />
            </span>
            <span className="acct-success-step-n tabular">0{i + 1}</span>
            <h3>{title}</h3>
            <p>{body}</p>
          </li>
        ))}
      </ol>

      <div className="acct-success-grid">
        {submittedId ? (
          <section className="acct-card acct-success-badge">
            <h3 className="acct-card-title">Prepare your badge</h3>
            <p className="acct-card-sub">
              {isGithub
                ? 'Add this to your GitHub README after approval to speed up verification.'
                : 'Add this badge to your site after approval to claim ownership.'}
            </p>
            <div className="acct-badge-preview">
              {/* biome-ignore lint/performance/noImgElement: dynamic SVG badge from our own API */}
              <img src={badgeSrc} alt="AllMCPs badge preview" height={20} />
            </div>
            <div className="acct-code-row">
              <code>{badgeMarkdown}</code>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={copyBadge}
                aria-label="Copy badge markdown"
              >
                {copied ? (
                  <Check size={14} aria-hidden="true" />
                ) : (
                  <Copy size={14} aria-hidden="true" />
                )}
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
          </section>
        ) : null}

        <section className="acct-card acct-success-boost">
          <h3 className="acct-card-title">Optional: after it is approved</h3>
          <p className="acct-card-sub">
            Your listing stays free forever. Paid placement opens once it is
            live.
          </p>
          <div className="acct-boost-list">
            <Link
              href={pricingHref('featured_7d')}
              className="acct-boost"
              onClick={upsellClick('featured_7d')}
            >
              <span className="acct-boost-icon" aria-hidden="true">
                <Rocket size={16} />
              </span>
              <span className="acct-boost-body">
                <strong>{featured.name}</strong>
                <span>
                  A labelled Featured slot in browse and search, plus the
                  homepage shelf.
                </span>
              </span>
              <span className="acct-boost-price tabular">
                {formatUsd(featured.unitAmount)}
                <small className="acct-boost-per">/wk</small>
              </span>
            </Link>
            <Link
              href={pricingHref('premium_monthly')}
              className="acct-boost"
              onClick={upsellClick('premium_monthly')}
            >
              <span className="acct-boost-icon" aria-hidden="true">
                <Crown size={16} />
              </span>
              <span className="acct-boost-body">
                <strong>{premium.name}</strong>
                <span>
                  Ongoing featured rotation and listing analytics. Cancel
                  anytime.
                </span>
              </span>
              <span className="acct-boost-price tabular">
                {formatUsd(premium.unitAmount)}
                <small className="acct-boost-per">/mo</small>
              </span>
            </Link>
          </div>
          <Link
            href={pricingHref()}
            className="link-arrow"
            onClick={upsellClick('compare')}
          >
            Compare all plans
            <ArrowRight size={14} aria-hidden="true" />
          </Link>
        </section>
      </div>

      <div className="acct-success-foot">
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={onSubmitAnother}
        >
          Submit another server
        </button>
        <Link href="/dashboard" className="btn btn-ghost btn-sm">
          Go to dashboard
        </Link>
      </div>
    </div>
  );
}
