import { redirect } from 'next/navigation';

import { shipperContext } from '@/lib/loads/queries';
import { loadPath, negotiationPath } from '@/lib/routing';

/**
 * The client negotiates only with Logística. Direct carrier negotiations
 * (carrier identity, unit, offers, chat) are no longer exposed to the client;
 * the Logística quote thread (amount excluding VAT, VAT and tolls itemised,
 * accept/reject) lives on the load page. Old links land there after the
 * session and company checks of `shipperContext`.
 */
export default async function NegotiationPage({
  params,
}: PageProps<'/cliente/cargas/[id]/negociaciones/[negotiationId]'>) {
  const { id, negotiationId } = await params;
  await shipperContext(negotiationPath(id, negotiationId));
  redirect(loadPath(id));
}
