import { brokeredCopy, logisticsOwnerCopy, waveWWebCopy } from '@transport/shared';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { BrokeredLoadDetail } from '@/components/brokered/brokered-load-detail';
import { ResponsibleControl } from '@/components/logistics/responsible-control';
import { PageSection } from '@/components/page-section';
import { getAdminBrokered, getBrokeredDetails } from '@/lib/brokered/queries';
import { logisticsContext } from '@/lib/logistics/context';
import {
  canAssignResponsible,
  listAssignees,
  responsibleByLoad,
} from '@/lib/logistics/responsible';
import { logisticsLoadPath, paths } from '@/lib/routing';

const c = brokeredCopy.logistics;
const owner = logisticsOwnerCopy.responsible;

export const metadata: Metadata = { title: c.title };

/**
 * Logística (W3, D39-E1): one load of a client. It quotes it, changes the
 * carriers' rate, answers their offers and follows its trip. It links to
 * nothing of the admin's.
 */
export default async function LogisticsLoadPage({ params }: PageProps<'/logistica/cargas/[id]'>) {
  const { id } = await params;
  const { supabase, access } = await logisticsContext(logisticsLoadPath(id), ['home', 'loads']);
  // The prices and offers come from RPCs of the principal; L4 opens them to
  // the employees' permissions (loads.view, ...).
  if (!access.principal) notFound();
  const [row, details, assignees, assigned, canAssign] = await Promise.all([
    getAdminBrokered(supabase, id),
    getBrokeredDetails(supabase, id),
    listAssignees(supabase),
    responsibleByLoad(supabase, [id]),
    canAssignResponsible(supabase),
  ]);
  if (!row || !details) notFound();
  const currentId = assigned.get(id);
  const current = currentId ? (assignees?.find((a) => a.userId === currentId) ?? null) : null;
  const currentOption = current ? { userId: current.userId, name: current.name } : null;
  return (
    <>
      <BrokeredLoadDetail
        row={row}
        details={details}
        back={{ href: paths.logistics, label: waveWWebCopy.logistics.back }}
        eyebrow={c.area}
      />
      {assignees && (canAssign || currentOption) && (
        <PageSection title={owner.title} description={owner.description} className="mt-8">
          {canAssign ? (
            <ResponsibleControl
              loadId={id}
              current={currentOption}
              options={assignees
                .filter((a) => a.active)
                .map((a) => ({ userId: a.userId, name: a.name }))}
            />
          ) : (
            <p className="text-body text-text">{currentOption?.name ?? owner.none}</p>
          )}
        </PageSection>
      )}
    </>
  );
}
