import { describe, expect, it } from 'vitest';
import {
  changedListingEditFields,
  type ListingEditFields,
} from './listingEdit';

// Fictional vendor: Brainscanner (brainscanner.dev). Never a real project.
const original: ListingEditFields = {
  name: 'Brainscanner',
  description: 'Reads scans.',
  category: 'Healthcare',
  url: 'https://github.com/brainscanner/mcp',
  websiteUrl: 'https://brainscanner.dev/',
  pricingModel: 'free',
  pricingNotes: '',
};

describe('changedListingEditFields', () => {
  it('sends nothing when nothing changed, ignoring surrounding spaces', () => {
    expect(
      changedListingEditFields(original, {
        ...original,
        name: ' Brainscanner ',
      }),
    ).toEqual({});
  });

  it('sends only the changed fields, trimmed', () => {
    expect(
      changedListingEditFields(original, {
        ...original,
        pricingModel: 'freemium',
        pricingNotes: ' Pro $20/month ',
      }),
    ).toEqual({ pricingModel: 'freemium', pricingNotes: 'Pro $20/month' });
  });

  it('sends a cleared field as an empty string', () => {
    expect(
      changedListingEditFields(original, {
        ...original,
        websiteUrl: '',
        pricingModel: '',
      }),
    ).toEqual({ websiteUrl: '', pricingModel: '' });
  });
});
