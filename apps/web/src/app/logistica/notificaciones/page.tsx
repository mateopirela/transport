import { notificationsInboxCopy } from '@transport/shared';
import type { Metadata } from 'next';

import { NotificationsInbox } from '@/components/notifications/inbox';
import { paths } from '@/lib/routing';
import { requireAccess } from '@/lib/session';

export const metadata: Metadata = { title: notificationsInboxCopy.title };

/** Logística's inbox (W3): new requests, accepted prices and the carriers' offers. */
export default async function LogisticsNotificationsPage({
  searchParams,
}: PageProps<'/logistica/notificaciones'>) {
  const viewer = await requireAccess(paths.logisticsNotifications);
  const { error } = await searchParams;
  return <NotificationsInbox viewer={viewer} area="logistica" error={error} />;
}
