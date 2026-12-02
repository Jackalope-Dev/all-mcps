import { describe, expect, it } from 'vitest';
import { PRICING_NOTES_MAX_CHARS, pricingEditPatch } from './serverEnums';

describe('pricingEditPatch', () => {
  it('sets the model and trimmed notes', () => {
    expect(
      pricingEditPatch({
        pricingModel: 'freemium',
        pricingNotes: '  Lookup is free; Pro plan $20/month.  ',
      }),
    ).toEqual({
      pricingModel: 'freemium',
      pricingNotes: 'Lookup is free; Pro plan $20/month.',
    });
  });

  it('clears both columns on empty strings', () => {
    expect(pricingEditPatch({ pricingModel: '', pricingNotes: '   ' })).toEqual(
      { pricingModel: null, pricingNotes: null },
    );
  });

  it('leaves fields that were not sent alone', () => {
    expect(pricingEditPatch({})).toEqual({});
    expect(pricingEditPatch({ pricingModel: 'paid' })).toEqual({
      pricingModel: 'paid',
    });
    expect(pricingEditPatch({ pricingNotes: 'BYO key' })).toEqual({
      pricingNotes: 'BYO key',
    });
  });

  it('caps the notes length', () => {
    const patch = pricingEditPatch({ pricingNotes: 'x'.repeat(400) });
    expect(patch.pricingNotes).toHaveLength(PRICING_NOTES_MAX_CHARS);
  });
});
