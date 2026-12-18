import { notificationsInboxCopy } from '@transport/shared';
import type { Metadata } from 'next';

import { NotificationsInbox } from '@/components/notifications/inbox';
import { paths } from '@/lib/routing';
import { requireAccess } from '@/lib/session';

export const metadata: Metadata = { title: notificationsInboxCopy.title };

/**
 * Logística's inbox (W3): new requests, accepted prices, the carriers' offers and the
 * logistics events (trip confirmed, incidents, expiring documents, overdue payments).
 *
 * The list, the deep links and the empty state are rendered by `NotificationsInbox`, which
 * only loads the viewer's own notifications (RLS), so an authorized employee never sees
 * the owner's or another employee's notifications.
 */
export default async function LogisticsNotificationsPage({
  searchParams,
}: PageProps<'/logistica/notificaciones'>) {
  const viewer = await requireAccess(paths.logisticsNotifications);
  const { error } = await searchParams;
  return <NotificationsInbox viewer={viewer} area="logistica" error={error} />;
}
