import {
  brokeredCopy,
  logisticsLoadsCopy,
  logisticsOwnerCopy,
  waveWWebCopy,
} from '@transport/shared';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { BrokeredLoadDetail } from '@/components/brokered/brokered-load-detail';
import { LogisticsCancelLoadForm } from '@/components/logistics/cancel-load-form';
import { LogisticsQuoteSection } from '@/components/logistics/quote-forms';
import { ResponsibleControl } from '@/components/logistics/responsible-control';
import { Notice } from '@/components/ui/notice';
import { PageSection } from '@/components/page-section';
import { canReadLoads } from '@/lib/logistics/access';
import { logisticsContext } from '@/lib/logistics/context';
import { getLoadMarginApprovals } from '@/lib/logistics/margin';
import {
  getLogisticsLoad,
  getLogisticsLoadDetails,
  isCancellableLoad,
} from '@/lib/logistics/loads';
import {
  canAssignResponsible,
  listAssignees,
  responsibleByLoad,
} from '@/lib/logistics/responsible';
import { logisticsLoadPath, paths } from '@/lib/routing';

const c = brokeredCopy.logistics;
const l = logisticsLoadsCopy;
const owner = logisticsOwnerCopy.responsible;

export const metadata: Metadata = { title: c.title };

/**
 * Logística (W3, D39-E1, L4): one load of a client. The principal quotes it,
 * changes the carriers' rate and answers their offers; an employee reads it
 * with `loads.view` (the prices and offers come from RPCs of Logística, never
 * from the tables). Whoever holds `loads.cancel` can cancel it, with a reason,
 * before it is contracted.
 */
export default async function LogisticsLoadPage({ params }: PageProps<'/logistica/cargas/[id]'>) {
  const { id } = await params;
  const { supabase, access } = await logisticsContext(logisticsLoadPath(id), ['home', 'loads']);
  if (!canReadLoads(access)) notFound();
  const row = await getLogisticsLoad(supabase, id);
  if (!row) notFound();
  const [details, assignees, assigned, canAssign, approvals] = await Promise.all([
    getLogisticsLoadDetails(supabase, id),
    listAssignees(supabase),
    responsibleByLoad(supabase, [id]),
    canAssignResponsible(supabase),
    getLoadMarginApprovals(supabase, id),
  ]);
  if (!details) notFound();
  const currentId = assigned.get(id);
  const current = currentId ? (assignees?.find((a) => a.userId === currentId) ?? null) : null;
  const currentOption = current ? { userId: current.userId, name: current.name } : null;
  const canCancel =
    (access.principal || access.permissions.includes('loads.cancel')) &&
    isCancellableLoad(row.load_status);
  // The principal answers the offers, and so does an employee with offers.respond (L5).
  const canRespond = access.principal || access.permissions.includes('offers.respond');
  const rejected = row.quote_status === 'rejected' && row.load_status === 'draft';
  // Quoting the client and publishing the load (only after the client accepts the quote)
  // are done by the principal and by employees allowed to answer offers; the RPCs enforce it.
  const canManageQuotes = canRespond;
  return (
    <>
      <BrokeredLoadDetail
        row={row}
        details={details}
        back={{ href: paths.logisticsLoads, label: waveWWebCopy.logistics.back }}
        eyebrow={c.area}
        readOnly={!access.principal}
        canRespond={canRespond}
        approvals={approvals}
        showMargin={access.principal || access.permissions.includes('margin.view')}
        notice={
          <>
            {rejected && (
              <div data-testid="quote-rejected">
                <Notice tone="attention">
                  <strong className="block font-semibold">{l.rejected.title}</strong>
                  <span className="block">
                    {row.rejection_reason
                      ? l.rejected.reason(row.rejection_reason)
                      : l.rejected.noReason}
                  </span>
                  {access.principal && <span className="block">{l.rejected.body}</span>}
                </Notice>
              </div>
            )}
            {!access.principal && (
              <Notice tone="info">{canRespond ? l.readOnlyRespond : l.readOnly}</Notice>
            )}
            {row.load_status === 'cancelled' && details.load.cancellation_reason && (
              <div data-testid="cancellation-reason">
                <Notice tone="info">
                  {l.cancel.cancelledReason(details.load.cancellation_reason)}
                </Notice>
              </div>
            )}
          </>
        }
        railActions={canCancel ? <LogisticsCancelLoadForm loadId={id} /> : undefined}
      />
      <PageSection title={l.quotes.title} description={l.quotes.description} className="mt-8">
        <LogisticsQuoteSection
          loadId={id}
          load={details.load}
          loadStatus={row.load_status}
          canManage={canManageQuotes}
        />
      </PageSection>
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
