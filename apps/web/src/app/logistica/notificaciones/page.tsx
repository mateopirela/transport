import { notificationsInboxCopy } from '@transport/shared';
import type { Metadata } from 'next';

import { NotificationsInbox } from '@/components/notifications/inbox';
import { requireLogisticsTab } from '@/lib/logistics/access';
import { paths } from '@/lib/routing';

export const metadata: Metadata = { title: notificationsInboxCopy.title };

/** Logística's inbox (W3): new requests, accepted prices and the carriers' offers. */
export default async function LogisticsNotificationsPage({
  searchParams,
}: PageProps<'/logistica/notificaciones'>) {
  const { viewer } = await requireLogisticsTab(paths.logisticsNotifications, ['notifications']);
  const { error } = await searchParams;
  return <NotificationsInbox viewer={viewer} area="logistica" error={error} />;
}
