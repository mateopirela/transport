import {
  formatCalendarDate,
  formatDate,
  formatMoney,
  logisticsFinanceCopy,
  movementsPageCount,
} from '@transport/shared';
import Link from 'next/link';

import { RecordPaymentForm } from '@/components/freight/admin-freight-forms';
import { PaymentReversalPart } from '@/components/freight/payment-reversal';
import { Button, buttonVariants } from '@/components/ui/button';
import { Empty } from '@/components/ui/empty';
import { Label } from '@/components/ui/label';
import { Money } from '@/components/ui/money';
import { Notice } from '@/components/ui/notice';
import { Panel } from '@/components/ui/panel';
import { Pill } from '@/components/ui/pill';
import { Search } from '@/components/ui/search';
import { Table, TableCell, TableRow } from '@/components/ui/table';
import { financeHref, financeViewParam } from '@/lib/logistics/finance-url';
import { fetchRecordable, fetchRecordedPayments, pageOrFirst } from '@/lib/logistics/movements';
import { recordMovementAction } from '@/lib/logistics/movements-actions';
import { paths } from '@/lib/routing';
import type { Supabase } from '@/lib/viewer';

const c = logisticsFinanceCopy.movements;

/** "Anteriores" and "Siguientes" of a list; nothing when it fits in one page. */
function Pages({
  page,
  total,
  href,
}: {
  page: number;
  total: number;
  href: (page: number) => string;
}) {
  const pages = movementsPageCount(total);
  if (pages === 1) return null;
  return (
    <nav className="flex flex-wrap items-center gap-3 px-5 py-4" aria-label={c.page(page, pages)}>
      {page > 1 && (
        <Link
          href={href(page - 1)}
          className={buttonVariants({ variant: 'secondary', size: 'sm' })}
          scroll={false}
        >
          {c.previous}
        </Link>
      )}
      {page < pages && (
        <Link
          href={href(page + 1)}
          className={buttonVariants({ variant: 'secondary', size: 'sm' })}
          scroll={false}
        >
          {c.next}
        </Link>
      )}
      <span className="text-footnote text-text-dim">{c.page(page, pages)}</span>
    </nav>
  );
}

/**
 * Cobros y pagos (M1b, M-D1): what is still to collect from clients and to pay
 * to carriers, with the form to record each SPEI, and under it what was already
 * recorded and by whom. The first part is only for who may record; Postgres
 * lists only what its rule accepts today, and checks it again on saving.
 */
export async function MovementsView({
  supabase,
  canRecord,
  canReverse,
  search,
  page,
  recordedPage,
  saved,
}: {
  supabase: Supabase;
  canRecord: boolean;
  /** The principal of Logística only (O1). */
  canReverse: boolean;
  search: string | undefined;
  page: number;
  recordedPage: number;
  /** A payment was just recorded. */
  saved: boolean;
}) {
  const [pending, recorded] = await Promise.all([
    canRecord ? pageOrFirst(page, (n) => fetchRecordable(supabase, search, n)) : null,
    pageOrFirst(recordedPage, (n) => fetchRecordedPayments(supabase, n)),
  ]);
  const link = {
    view: 'movements' as const,
    search,
    page: pending?.page ?? 1,
    recordedPage: recorded.page,
  };
  return (
    <div className="space-y-6">
      {saved && <Notice tone="success">{c.saved}</Notice>}
      {pending === null ? (
        <Notice tone="info">{c.readOnly}</Notice>
      ) : (
        <Panel
          title={c.recordTitle}
          count={pending.total > 0 && <Pill>{c.recordCount(pending.total)}</Pill>}
        >
          <div className="space-y-4 px-5 pt-3 pb-4">
            <p className="text-subhead text-text-dim">{c.recordDescription}</p>
            <form
              action={paths.logisticsFinance}
              role="search"
              className="flex flex-wrap items-end gap-3"
            >
              <input type="hidden" name="vista" value={financeViewParam('movements')} />
              <div className="grid min-w-56 flex-1 gap-2 sm:max-w-sm">
                <Label htmlFor="movements-search">{c.search}</Label>
                <Search
                  id="movements-search"
                  name="buscar"
                  defaultValue={search ?? ''}
                  maxLength={100}
                />
              </div>
              <Button type="submit" variant="secondary">
                {c.searchSubmit}
              </Button>
              {search && (
                <Link
                  href={financeHref({ view: 'movements' })}
                  className={buttonVariants({ variant: 'plain' })}
                >
                  {c.searchClear}
                </Link>
              )}
            </form>
          </div>
          {pending.rows.length === 0 ? (
            <p className="border-t px-5 py-6 text-subhead text-text-dim">
              {search ? c.searchEmpty : c.recordEmpty}
            </p>
          ) : (
            <ul className="divide-y divide-separator border-t" data-testid="movements-pending">
              {pending.rows.map((row) => (
                <li
                  key={`${row.direction}-${row.tripId}`}
                  className="space-y-3 px-5 py-4"
                  data-testid={`movement-${row.direction}-${row.tripId}`}
                >
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <Pill>{c.kinds[row.direction]}</Pill>
                    <span className="text-subhead font-semibold text-text">
                      {row.counterpartyName}
                    </span>
                  </div>
                  <dl className="grid gap-x-6 gap-y-2 text-subhead sm:grid-cols-2 lg:grid-cols-4">
                    <div>
                      <dt className="text-footnote text-text-dim">{c.owed[row.direction]}</dt>
                      <dd data-testid="movement-owed">
                        <Money cents={row.owedCents} />
                      </dd>
                    </div>
                    <div>
                      <dt className="text-footnote text-text-dim">{c.fields.dueOn}</dt>
                      <dd>{row.dueOn ? formatCalendarDate(row.dueOn) : c.fields.noDate}</dd>
                    </div>
                    <div>
                      <dt className="text-footnote text-text-dim">{c.fields.route}</dt>
                      <dd>{row.route}</dd>
                    </div>
                    <div>
                      <dt className="text-footnote text-text-dim">{c.fields.delivered}</dt>
                      <dd>
                        {row.deliveredAt ? formatDate(row.deliveredAt) : c.fields.notDelivered}
                      </dd>
                    </div>
                  </dl>
                  <RecordPaymentForm
                    tripId={row.tripId}
                    directions={[row.direction]}
                    record={recordMovementAction}
                    label={c.openForm[row.direction]}
                    amountHint={c.amountHint(formatMoney(row.owedCents))}
                    minDate={row.tripCreatedOn}
                  />
                </li>
              ))}
            </ul>
          )}
          <Pages
            page={pending.page}
            total={pending.total}
            href={(next) => financeHref({ ...link, page: next })}
          />
        </Panel>
      )}

      <section aria-labelledby="movements-recorded" className="space-y-3">
        <h2 id="movements-recorded" className="text-headline font-extrabold text-text">
          {c.listTitle}
        </h2>
        {recorded.rows.length === 0 ? (
          <Empty title={c.listEmpty} />
        ) : (
          <Table
            cards
            headers={[
              c.columns.counterparty,
              c.columns.kind,
              c.columns.date,
              c.columns.route,
              c.columns.reference,
              c.columns.recordedBy,
              { label: c.columns.amount, align: 'right' as const },
            ]}
          >
            {recorded.rows.map((row) => (
              <TableRow key={row.id} data-testid={`recorded-${row.reference}`}>
                <TableCell primary>
                  <div className="w-full">
                    {row.counterpartyName}
                    {row.note && (
                      <span className="block text-footnote font-normal text-text-dim">
                        {row.note}
                      </span>
                    )}
                    <PaymentReversalPart
                      paymentId={row.id}
                      direction={row.direction}
                      amount={formatMoney(row.amountCents)}
                      reference={row.reference}
                      reversal={row.reversal}
                      canReverse={canReverse}
                    />
                  </div>
                </TableCell>
                <TableCell label={c.columns.kind}>{c.kinds[row.direction]}</TableCell>
                <TableCell label={c.columns.date} className="whitespace-nowrap">
                  {formatCalendarDate(row.paidOn)}
                </TableCell>
                <TableCell label={c.columns.route}>{row.route}</TableCell>
                <TableCell label={c.columns.reference}>{row.reference}</TableCell>
                <TableCell label={c.columns.recordedBy}>
                  {row.recordedBy ?? c.unknownPerson}
                </TableCell>
                <TableCell numeric label={c.columns.amount}>
                  <Money
                    cents={row.amountCents}
                    className={row.reversal ? 'text-text-dim line-through' : undefined}
                  />
                </TableCell>
              </TableRow>
            ))}
          </Table>
        )}
        <Pages
          page={recorded.page}
          total={recorded.total}
          href={(next) => financeHref({ ...link, recordedPage: next })}
        />
      </section>
    </div>
  );
}
