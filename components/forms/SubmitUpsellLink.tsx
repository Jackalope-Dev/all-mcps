'use client';

import Link from 'next/link';
import { type ReactNode, useEffect } from 'react';
import {
  type SubmitUpsellPlacement,
  trackSubmitUpsellClick,
  trackSubmitUpsellView,
} from '../../lib/gtag';
import type { PaidSku } from '../../lib/pricing';

/**
 * A link to a paid option shown to a submitter outside the submit form (a
 * server-rendered page), with the same view and click events as the
 * success screen so each placement can be compared.
 */
export function SubmitUpsellLink({
  href,
  sku,
  serverId,
  placement,
  className,
  children,
}: {
  href: string;
  sku: PaidSku;
  serverId: string;
  placement: SubmitUpsellPlacement;
  className?: string;
  children: ReactNode;
}) {
  useEffect(() => {
    trackSubmitUpsellView({ serverId, placement });
  }, [serverId, placement]);

  return (
    <Link
      href={href}
      className={className}
      onClick={() => trackSubmitUpsellClick({ sku, serverId, placement })}
    >
      {children}
    </Link>
  );
}
