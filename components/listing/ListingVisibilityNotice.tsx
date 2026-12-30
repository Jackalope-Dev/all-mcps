import { AlertTriangle, BadgeCheck } from 'lucide-react';
import { DeferredLink } from '../ui/DeferredLink';

/**
 * Shown on a listing that is reachable by URL but not in search, browse or
 * the API: pending, rejected, or flagged by the stale sweep. Visitors get one
 * neutral message for all three; why it is hidden (moderation verdicts, check
 * results) stays in the admin queue. Removed listings keep their own
 * "appears offline" banner on the detail page.
 */
export function ListingVisibilityNotice({
  serverId,
  status,
  staleFlaggedAt,
  ownerVerified,
}: {
  serverId: string;
  status: string;
  staleFlaggedAt?: string | Date | null;
  /** Claimed listings don't need the claim CTA. */
  ownerVerified?: boolean | null;
}) {
  const hidden =
    status === 'pending' ||
    status === 'rejected' ||
    (status === 'active' && !!staleFlaggedAt);
  if (!hidden) return null;

  return (
    <div role="status" className="listing-visibility-notice surface">
      <AlertTriangle
        size={20}
        className="listing-visibility-notice-icon"
        aria-hidden="true"
      />
      <div style={{ minWidth: 0 }}>
        <p className="listing-visibility-notice-title">Pending approval</p>
        <p className="listing-visibility-notice-body">
          This listing is not fully listed yet. It is under review, so it does
          not appear in search, browse or the API until it is approved.
        </p>
        {!ownerVerified && status !== 'rejected' && (
          <DeferredLink
            href={`/mcp/${serverId}`}
            to={`/mcp/${serverId}/claim`}
            rel="nofollow"
            className="btn btn-secondary listing-visibility-notice-cta"
          >
            <BadgeCheck size={14} aria-hidden="true" /> Own this project? Claim
            it
          </DeferredLink>
        )}
      </div>
    </div>
  );
}
