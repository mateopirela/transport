import { canUse, notificationsInboxCopy } from '@transport/shared';
import type { Metadata } from 'next';

import { NotificationsInbox } from '@/components/notifications/inbox';
import { getLogisticsContext } from '@/lib/logistics/context';
import { paths } from '@/lib/routing';
import { requireAccess } from '@/lib/session';

export const metadata: Metadata = { title: notificationsInboxCopy.title };

/**
 * Logística's inbox (W3): new requests, accepted prices and the carriers' offers,
 * plus payment/margin authorizations, incidents and trip closures. The extra
 * kinds are filtered by the viewer's effective permissions (the lead sees all).
 */
export default async function LogisticsNotificationsPage({
  searchParams,
}: PageProps<'/logistica/notificaciones'>) {
  const viewer = await requireAccess(paths.logisticsNotifications);
  const { error } = await searchParams;
  const logistics = await getLogisticsContext();
  const allowed = (feature: Parameters<typeof canUse>[1]) =>
    logistics.isLead || canUse(logistics.permissions, feature);

  const extraKinds = [
    ...(logistics.isLead ? (['authorization'] as const) : []),
    ...(allowed('incidents') ? (['incident'] as const) : []),
    ...(allowed('trip_closure') ? (['closure'] as const) : []),
  ];

  return (
    <NotificationsInbox viewer={viewer} area="logistica" error={error} extraKinds={extraKinds} />
  );
}
