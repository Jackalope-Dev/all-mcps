import type { DrizzleD1Database } from 'drizzle-orm/d1';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const syncSequenzySubscriber = vi.fn(
  async (_p: { email: string; tags: string[] }) => {},
);
vi.mock('@/lib/sequenzy', () => ({ syncSequenzySubscriber }));
vi.mock('@/lib/conversions', () => ({
  recordConversion: vi.fn(async () => {}),
  submissionTouchFor: vi.fn(async () => null),
}));

const { fulfillBoostPurchase } = await import('./boostPurchase');

/** A db whose every select returns `row` and whose updates do nothing. */
function fakeDb(row: { submitterEmail: string | null }) {
  const select = () => ({
    from: () => ({ where: () => ({ limit: async () => [row] }) }),
  });
  const update = () => ({ set: () => ({ where: async () => {} }) });
  return { select, update } as unknown as DrizzleD1Database;
}

const purchase = {
  serverId: 'brain',
  sku: 'priority_review' as const,
  weeks: 1,
  amountCents: 2900,
  attribution: null,
  paymentRef: 'cs_test_1',
};

function tagged() {
  return syncSequenzySubscriber.mock.calls.map(([p]) => p);
}

beforeEach(() => {
  syncSequenzySubscriber.mockClear();
});

describe('fulfillBoostPurchase', () => {
  it('stops the upsell sequences for the checkout and the submitter address', async () => {
    await fulfillBoostPurchase(
      fakeDb({ submitterEmail: 'Author@Example.com ' }),
      { ...purchase, email: 'billing@example.com' },
    );
    expect(tagged()).toEqual([
      {
        email: 'billing@example.com',
        tags: ['paid-priority_review', 'customer'],
      },
      {
        email: 'author@example.com',
        tags: ['paid-priority_review', 'customer'],
      },
    ]);
  });

  it('tags one address once when checkout and submitter match', async () => {
    await fulfillBoostPurchase(
      fakeDb({ submitterEmail: 'author@example.com' }),
      { ...purchase, email: 'AUTHOR@example.com' },
    );
    expect(tagged().map((p) => p.email)).toEqual(['author@example.com']);
  });

  it('tags the submitter when the payment carries no email (x402)', async () => {
    await fulfillBoostPurchase(
      fakeDb({ submitterEmail: 'author@example.com' }),
      { ...purchase, email: null, paymentRef: 'x402:0xabc' },
    );
    expect(tagged()).toEqual([
      {
        email: 'author@example.com',
        tags: ['paid-priority_review', 'customer'],
      },
    ]);
  });
});
