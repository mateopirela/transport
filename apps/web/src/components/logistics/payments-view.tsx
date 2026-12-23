import {
  canApproveRequest,
  exposureUsage,
  formatCalendarDate,
  formatDateTime,
  formatMoney,
  groupPaymentInbox,
  logisticsPaymentsCopy,
  paymentBlockerText,
} from '@transport/shared';

import { Empty } from '@/components/ui/empty';
import { KpiGrid, KpiTile } from '@/components/ui/kpi-tile';
import { Money } from '@/components/ui/money';
import { Notice } from '@/components/ui/notice';
import { Panel } from '@/components/ui/panel';
import { Pill } from '@/components/ui/pill';
import { Table, TableCell, TableRow } from '@/components/ui/table';
import { fetchPaymentInbox, fetchQuickPayExposure } from '@/lib/logistics/payments';
import type { Supabase } from '@/lib/viewer';

import { ApprovePaymentForm, RejectPaymentForm } from './payments-forms';

const c = logisticsPaymentsCopy;

const right = (label: string) => ({ label, align: 'right' as const });

/**
 * Pagos por autorizar (M1, L-D2): the quick pay requests of the carriers that
 * wait for a decision, and the payments already authorized that are still to be
 * sent, with the exposure against its limit. Who sees Finanzas reads it; only
 * the principal or an employee with `finance.authorize` gets the buttons, and
 * the RPCs refuse anyone else (M1b).
 */
export async function PaymentsView({
  supabase,
  canAuthorize,
}: {
  supabase: Supabase;
  canAuthorize: boolean;
}) {
  const [inbox, exposure] = await Promise.all([
    fetchPaymentInbox(supabase),
    fetchQuickPayExposure(supabase),
  ]);
  const { requests, scheduled } = groupPaymentInbox(inbox);
  const usage = exposureUsage(exposure.exposureCents, exposure.limitCents);
  const limit = exposure.limitCents === null ? null : formatMoney(exposure.limitCents);
  const hint = [
    c.exposure.line(formatMoney(exposure.exposureCents), limit),
    usage.percent === null ? null : c.exposure.used(usage.percent),
    c.exposure.hint,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="space-y-6">
      {!canAuthorize && requests.length > 0 && <Notice tone="info">{c.readOnly}</Notice>}
      <KpiGrid aria-label={c.exposure.title}>
        <KpiTile
          label={c.exposure.title}
          cents={exposure.exposureCents}
          hint={hint}
          attention={usage.over}
        />
      </KpiGrid>

      {inbox.length === 0 ? (
        <Empty title={c.empty.title} description={c.empty.description} />
      ) : (
        <>
          <Panel
            title={c.requests.title}
            count={
              requests.length > 0 && (
                <Pill tone="attention">{c.requests.count(requests.length)}</Pill>
              )
            }
          >
            {requests.length === 0 ? (
              <p className="px-5 py-6 text-subhead text-text-dim">{c.requests.empty}</p>
            ) : (
              <ul className="divide-y divide-separator" data-testid="payment-requests">
                {requests.map((row) => {
                  const blocker = paymentBlockerText(row);
                  return (
                    <li
                      key={row.ledgerId}
                      className="space-y-3 px-5 py-4"
                      data-testid={`payment-request-${row.tripId}`}
                    >
                      <dl className="grid gap-x-6 gap-y-2 text-subhead sm:grid-cols-2 lg:grid-cols-5">
                        <div>
                          <dt className="text-footnote text-text-dim">{c.fields.carrier}</dt>
                          <dd className="font-semibold text-text">{row.carrierName}</dd>
                        </div>
                        <div>
                          <dt className="text-footnote text-text-dim">{c.fields.amount}</dt>
                          <dd data-testid="payment-amount">
                            <Money cents={row.amountCents} />
                          </dd>
                        </div>
                        <div>
                          <dt className="text-footnote text-text-dim">{c.fields.fee}</dt>
                          <dd data-testid="payment-fee">
                            {row.feeCents === null ? '—' : <Money cents={row.feeCents} />}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-footnote text-text-dim">{c.fields.dueOn}</dt>
                          <dd>{row.dueOn ? formatCalendarDate(row.dueOn) : c.fields.noDate}</dd>
                        </div>
                        <div>
                          <dt className="text-footnote text-text-dim">{c.fields.requestedAt}</dt>
                          <dd>{row.requestedAt ? formatDateTime(row.requestedAt) : '—'}</dd>
                        </div>
                      </dl>
                      {blocker && (
                        <Notice tone="pending">
                          <span data-testid="payment-blocker">
                            <strong className="font-semibold">{c.blockedTitle}.</strong> {blocker}{' '}
                            {canAuthorize && c.blockedHint}
                          </span>
                        </Notice>
                      )}
                      {canAuthorize && (
                        <div className="flex flex-wrap items-start gap-x-6 gap-y-3">
                          {canApproveRequest(row) && (
                            <ApprovePaymentForm
                              tripId={row.tripId}
                              amount={formatMoney(row.amountCents)}
                              carrier={row.carrierName}
                            />
                          )}
                          <RejectPaymentForm tripId={row.tripId} />
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>

          <Panel
            title={c.scheduled.title}
            count={scheduled.length > 0 && <Pill>{c.scheduled.count(scheduled.length)}</Pill>}
          >
            {scheduled.length === 0 ? (
              <p className="px-5 py-6 text-subhead text-text-dim">{c.scheduled.empty}</p>
            ) : (
              <>
                <p className="px-5 pt-3 text-footnote text-text-dim">{c.scheduled.hint}</p>
                <Table
                  cards
                  headers={[
                    c.fields.carrier,
                    right(c.fields.amount),
                    c.fields.dueOn,
                    c.fields.approvedAt,
                  ]}
                  className="border-0"
                >
                  {scheduled.map((row) => (
                    <TableRow key={row.ledgerId} data-testid={`payment-scheduled-${row.tripId}`}>
                      <TableCell primary>{row.carrierName}</TableCell>
                      <TableCell numeric label={c.fields.amount}>
                        <Money cents={row.amountCents} />
                      </TableCell>
                      <TableCell label={c.fields.dueOn} className="whitespace-nowrap">
                        {row.dueOn ? formatCalendarDate(row.dueOn) : c.fields.noDate}
                      </TableCell>
                      <TableCell label={c.fields.approvedAt} className="whitespace-nowrap">
                        {row.approvedAt ? formatDateTime(row.approvedAt) : '—'}
                      </TableCell>
                    </TableRow>
                  ))}
                </Table>
              </>
            )}
          </Panel>
        </>
      )}
    </div>
  );
}
