import { redirect } from 'next/navigation';

import { paths } from '@/lib/routing';
import { requireAccess } from '@/lib/session';

/**
 * The subscriptions of the admin are gone (T2, D24-E2): nobody pays a
 * subscription. The old address goes to the admin's home; the billing tables
 * and the Stripe functions stay in the backend, unused.
 */
export default async function AdminSubscriptionsPage() {
  await requireAccess(paths.admin);
  redirect(paths.admin);
}
