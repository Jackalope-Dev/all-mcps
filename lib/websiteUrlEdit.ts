import { normalizeUrlKey } from './urlDedup';

/** True when `next` points at a different website than `stored` (www, case and trailing-slash differences are the same site). */
export function websiteUrlChanged(
  stored: string | null | undefined,
  next: string | null | undefined,
): boolean {
  const a = (stored ?? '').trim();
  const b = (next ?? '').trim();
  if (!a || !b) return a !== b;
  return normalizeUrlKey(a) !== normalizeUrlKey(b);
}

/**
 * The servers-column patch for an admin saving a listing's website URL. The
 * website backlink proof belongs to the domain it was found on, so it is
 * cleared only when the site actually changes; resending the stored URL keeps
 * it. The repo README badge is independent, so the verified aggregate falls
 * back to it.
 */
export function websiteUrlEditPatch(
  stored: { websiteUrl: string | null; readmeBadgeOk: boolean | null },
  next: string,
): {
  websiteUrl: string | null;
  websiteBacklinkOk?: false;
  reciprocalBadgeOk?: boolean;
} {
  const websiteUrl = next.trim() || null;
  if (!websiteUrlChanged(stored.websiteUrl, websiteUrl)) return { websiteUrl };
  return {
    websiteUrl,
    websiteBacklinkOk: false,
    reciprocalBadgeOk: stored.readmeBadgeOk ?? false,
  };
}
