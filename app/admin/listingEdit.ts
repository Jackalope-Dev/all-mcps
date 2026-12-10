import type { PricingModel } from '../../lib/serverEnums';

/** The fields the admin listing editor can change. */
export type ListingEditFields = {
  name: string;
  description: string;
  category: string;
  url: string;
  websiteUrl: string;
  /** The hosted MCP endpoint; '' clears it. */
  remoteEndpointUrl: string;
  /** '' clears it. */
  pricingModel: PricingModel | '';
  pricingNotes: string;
};

/**
 * Only the fields the admin actually changed, trimmed. Sending untouched
 * fields is not harmless: a resent website URL used to read as a retarget and
 * clear the listing's backlink proof.
 */
export function changedListingEditFields(
  original: ListingEditFields,
  form: ListingEditFields,
): Partial<ListingEditFields> {
  const changed: Partial<ListingEditFields> = {};
  for (const key of Object.keys(form) as (keyof ListingEditFields)[]) {
    const next = form[key].trim();
    if (next !== original[key].trim()) {
      (changed as Record<string, string>)[key] = next;
    }
  }
  return changed;
}
