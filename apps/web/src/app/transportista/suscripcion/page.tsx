import { redirect } from 'next/navigation';

import { paths } from '@/lib/routing';

/**
 * The subscription is gone for every profile (T2, D24-E2). The old address
 * (bookmarks, old notices) goes to the carrier's home; the layout already
 * checked the session.
 */
export default function CarrierSubscriptionPage() {
  redirect(paths.carrier);
}
