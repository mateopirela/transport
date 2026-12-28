import {
  budgetKindLabel,
  FINANCE_BUDGET_KINDS,
  financeBudgetMonth,
  financeMonthLabel,
  financePeriodMonths,
  formatBps,
  formatCalendarDate,
  formatDate,
  groupOpenItems,
  groupProfit,
  logisticsFinanceCopy,
  marginBps,
  summarizeOpenItems,
  type FinancePeriod,
  type FinanceProfitGroupBy,
} from '@transport/shared';
import Link from 'next/link';

import { Empty } from '@/components/ui/empty';
import { KpiGrid, KpiTile } from '@/components/ui/kpi-tile';
import { Money } from '@/components/ui/money';
import { Panel, rowLink } from '@/components/ui/panel';
import { Pill } from '@/components/ui/pill';
import { Table, TableCell, TableRow } from '@/components/ui/table';
import {
  fetchAccrual,
  fetchBudgetVsActual,
  fetchCashflow,
  fetchExpenses,
  fetchFixedCosts,
  fetchOpenItems,
  fetchOutcomes,
  fetchTripMargins,
  fetchTripOptions,
  type ExpenseRow,
  type FixedCostRow,
  type OpenItem,
  type TripMarginRow,
} from '@/lib/logistics/finance';
import { deliveriesOf, reasonLabel } from '@/lib/logistics/finance-export';
import { financeHref, financeKindFilter } from '@/lib/logistics/finance-url';
import type { Supabase } from '@/lib/viewer';

import {
  BudgetForm,
  DeleteExpenseForm,
  ExpenseForm,
  FixedCostForm,
  type FinanceFormContext,
} from './finance-forms';

const c = logisticsFinanceCopy;

const right = (label: string) => ({ label, align: 'right' as const });

/** A signed amount: a negative figure carries its minus sign, never only a colour. */
function Amount({ cents }: { cents: number }) {
  return <Money cents={cents} />;
}

/** What each client owes, or what each carrier is owed, with the part past its date (Y1). */
function Balances({ items, kind }: { items: readonly OpenItem[]; kind: OpenItem['kind'] }) {
  const b = c.panel.balances;
  const rows = groupOpenItems(items, kind);
  const payable = kind === 'payable';
  return (
    <Panel title={b[kind]}>
      {rows.length === 0 ? (
        <Empty variant="plain" title={payable ? b.payableEmpty : b.receivableEmpty} />
      ) : (
        <Table
          cards
          className="border-0"
          headers={[
            payable ? b.columns.carrier : b.columns.client,
            right(b.columns.trips),
            right(b.columns.overdue),
            ...(payable ? [right(b.columns.held)] : []),
            right(b.columns.balance),
          ]}
        >
          {rows.map((row) => (
            <TableRow key={row.counterpartyId} data-testid={`balance-${kind}`}>
              <TableCell primary>{row.counterpartyName}</TableCell>
              <TableCell numeric label={b.columns.trips}>
                {row.trips}
              </TableCell>
              <TableCell numeric label={b.columns.overdue}>
                <Amount cents={row.overdueCents} />
              </TableCell>
              {payable && (
                <TableCell numeric label={b.columns.held}>
                  <Amount cents={row.heldCents} />
                </TableCell>
              )}
              <TableCell numeric label={b.columns.balance} className="font-semibold">
                <Amount cents={row.balanceCents} />
              </TableCell>
            </TableRow>
          ))}
        </Table>
      )}
      {payable && rows.some((row) => row.heldCents > 0) && (
        <p className="border-t px-5 py-3 text-footnote text-text-dim">{b.heldNote}</p>
      )}
    </Panel>
  );
}

/** The panel: the period in four figures, the month by month, the cash and what is owed. */
export async function PanelView({
  supabase,
  period,
}: {
  supabase: Supabase;
  period: FinancePeriod;
}) {
  const [accrual, cash, open, trips] = await Promise.all([
    fetchAccrual(supabase, period),
    fetchCashflow(supabase, period),
    fetchOpenItems(supabase),
    fetchTripMargins(supabase, period),
  ]);
  const sum = (pick: (row: (typeof accrual)[number]) => number) =>
    accrual.reduce((total, row) => total + pick(row), 0);
  const revenue = sum((row) => row.revenueCents);
  const margin = sum((row) => row.marginCents);
  const summary = summarizeOpenItems(open);
  const k = c.panel.kpis;
  const p = c.panel;
  const empty =
    revenue === 0 &&
    accrual.every((row) => row.operatingCents + row.fixedCents + row.tripExpensesCents === 0);
  return (
    <div className="space-y-6">
      <KpiGrid>
        <KpiTile label={k.revenue} cents={revenue} hint={k.revenueHint(trips.length)} />
        <KpiTile
          label={k.margin}
          cents={margin}
          hint={k.marginHint(formatBps(marginBps(revenue, margin)))}
        />
        <KpiTile label={k.uafir} cents={sum((row) => row.uafirCents)} hint={k.uafirHint} />
        <KpiTile label={k.net} cents={sum((row) => row.netResultCents)} hint={k.netHint} />
      </KpiGrid>
      <p className="text-footnote text-text-dim">{c.accrualNote}</p>
      {empty && <Empty title={p.emptyMonth} />}
      <Panel title={p.accrualTitle}>
        <Table
          cards
          headers={[
            p.accrualColumns.month,
            right(p.accrualColumns.revenue),
            right(p.accrualColumns.carrierCost),
            right(p.accrualColumns.tripExpenses),
            right(p.accrualColumns.margin),
            right(p.accrualColumns.marginPercent),
            right(p.accrualColumns.operating),
            right(p.accrualColumns.fixed),
            right(p.accrualColumns.uafir),
            right(p.accrualColumns.uafirCumulative),
            right(p.accrualColumns.net),
          ]}
          className="border-0"
        >
          {accrual.map((row) => (
            <TableRow key={row.month}>
              <TableCell primary>{financeMonthLabel(row.month)}</TableCell>
              <TableCell numeric label={p.accrualColumns.revenue}>
                <Amount cents={row.revenueCents} />
              </TableCell>
              <TableCell numeric label={p.accrualColumns.carrierCost}>
                <Amount cents={row.carrierCostCents} />
              </TableCell>
              <TableCell numeric label={p.accrualColumns.tripExpenses}>
                <Amount cents={row.tripExpensesCents} />
              </TableCell>
              <TableCell numeric label={p.accrualColumns.margin}>
                <Amount cents={row.marginCents} />
              </TableCell>
              <TableCell numeric label={p.accrualColumns.marginPercent}>
                {formatBps(row.marginBps)}
              </TableCell>
              <TableCell numeric label={p.accrualColumns.operating}>
                <Amount cents={row.operatingCents} />
              </TableCell>
              <TableCell numeric label={p.accrualColumns.fixed}>
                <Amount cents={row.fixedCents} />
              </TableCell>
              <TableCell numeric label={p.accrualColumns.uafir}>
                <Amount cents={row.uafirCents} />
              </TableCell>
              <TableCell numeric label={p.accrualColumns.uafirCumulative}>
                <Amount cents={row.uafirCumulativeCents} />
              </TableCell>
              <TableCell numeric label={p.accrualColumns.net}>
                <Amount cents={row.netResultCents} />
              </TableCell>
            </TableRow>
          ))}
        </Table>
      </Panel>

      <Panel title={p.cashTitle}>
        <Table
          cards
          headers={[
            p.cashColumns.month,
            right(p.cashColumns.collected),
            right(p.cashColumns.carriers),
            right(p.cashColumns.expenses),
            right(p.cashColumns.fixed),
            right(p.cashColumns.net),
            right(p.cashColumns.cumulative),
          ]}
          className="border-0"
        >
          {cash.map((row) => (
            <TableRow key={row.month}>
              <TableCell primary>{financeMonthLabel(row.month)}</TableCell>
              <TableCell numeric label={p.cashColumns.collected}>
                <Amount cents={row.collectedCents} />
              </TableCell>
              <TableCell numeric label={p.cashColumns.carriers}>
                <Amount cents={row.carrierPaidCents} />
              </TableCell>
              <TableCell numeric label={p.cashColumns.expenses}>
                <Amount cents={row.expensesPaidCents} />
              </TableCell>
              <TableCell numeric label={p.cashColumns.fixed}>
                <Amount cents={row.fixedPaidCents} />
              </TableCell>
              <TableCell numeric label={p.cashColumns.net}>
                <Amount cents={row.netCents} />
              </TableCell>
              <TableCell numeric label={p.cashColumns.cumulative}>
                <Amount cents={row.netCumulativeCents} />
              </TableCell>
            </TableRow>
          ))}
        </Table>
      </Panel>

      <section aria-labelledby="finance-open" className="space-y-3">
        <h2 id="finance-open" className="text-headline font-extrabold text-text">
          {p.openTitle}
        </h2>
        <KpiGrid>
          <KpiTile label={p.receivable} cents={summary.receivableCents} hint={p.receivableHint} />
          <KpiTile label={p.payable} cents={summary.payableCents} hint={p.payableHint} />
          <KpiTile
            label={p.overdue}
            cents={summary.overdueReceivableCents}
            hint={p.overdueHint(summary.overdueReceivableCount)}
            attention={summary.overdueReceivableCents > 0}
          />
        </KpiGrid>
        {open.length > 0 && (
          <>
            <Balances items={open} kind="receivable" />
            <Balances items={open} kind="payable" />
          </>
        )}
        {open.length === 0 ? (
          <Empty title={p.openEmpty} />
        ) : (
          <Table
            cards
            headers={[
              p.agingColumns.bucket,
              right(p.agingColumns.receivable),
              right(p.agingColumns.payable),
            ]}
          >
            {summary.buckets.map((row) => (
              <TableRow key={row.bucket}>
                <TableCell primary>{c.aging[row.bucket]}</TableCell>
                <TableCell numeric label={p.agingColumns.receivable}>
                  <Amount cents={row.receivableCents} />
                </TableCell>
                <TableCell numeric label={p.agingColumns.payable}>
                  <Amount cents={row.payableCents} />
                </TableCell>
              </TableRow>
            ))}
          </Table>
        )}
        {open.length > 0 && (
          <Table
            cards
            headers={[
              p.openColumns.kind,
              p.openColumns.counterparty,
              p.openColumns.dueOn,
              right(p.openColumns.daysOverdue),
              p.openColumns.aging,
              right(p.openColumns.amount),
            ]}
          >
            {open.slice(0, 100).map((item, index) => (
              <TableRow key={`${item.kind}-${index}`}>
                <TableCell primary>{p.kindNames[item.kind]}</TableCell>
                <TableCell label={p.openColumns.counterparty}>{item.counterpartyName}</TableCell>
                <TableCell label={p.openColumns.dueOn} className="whitespace-nowrap">
                  {item.dueOn ? formatCalendarDate(item.dueOn) : '—'}
                </TableCell>
                <TableCell numeric label={p.openColumns.daysOverdue}>
                  {item.daysOverdue}
                </TableCell>
                <TableCell label={p.openColumns.aging}>{c.aging[item.agingBucket]}</TableCell>
                <TableCell numeric label={p.openColumns.amount}>
                  <Amount cents={item.openCents} />
                </TableCell>
              </TableRow>
            ))}
          </Table>
        )}
      </section>
    </div>
  );
}

/** Expenses and fixed costs of the period, the forms to add them and, with `gasto` or `costo`, to edit one. */
export async function ExpensesView({
  supabase,
  period,
  today,
  kind,
  context,
  editExpense,
  editFixedCost,
  canEdit,
}: {
  supabase: Supabase;
  period: FinancePeriod;
  today: string;
  kind: string | undefined;
  context: FinanceFormContext;
  editExpense: string | undefined;
  editFixedCost: string | undefined;
  /** Whether the account writes the costs (M1b); without it the lists have no form or action. */
  canEdit: boolean;
}) {
  const kindFilter = financeKindFilter(kind);
  const [expenses, fixed, trips] = await Promise.all([
    fetchExpenses(supabase, period, kindFilter),
    fetchFixedCosts(supabase, kindFilter === 'fixed_payment' ? null : kindFilter),
    fetchTripOptions(supabase),
  ]);
  const tripLabel = new Map(trips.map((trip) => [trip.id, trip.label]));
  const editing: ExpenseRow | undefined = expenses.find((row) => row.id === editExpense);
  const editingFixed: FixedCostRow | undefined = fixed.find((row) => row.id === editFixedCost);
  const back = financeHref({
    view: 'expenses',
    year: context.anio,
    month: context.mes,
    kind: context.tipo,
  });
  const t = c.expenses;
  return (
    <div className="space-y-8">
      {canEdit && (
        <Panel title={editing ? t.editTitle : t.addTitle}>
          <div className="p-5">
            <ExpenseForm
              key={editing?.id ?? 'new'}
              expense={editing}
              trips={trips}
              context={context}
              today={today}
              cancelHref={editing ? back : undefined}
            />
          </div>
        </Panel>
      )}

      <section aria-labelledby="finance-expenses" className="space-y-3">
        <h2 id="finance-expenses" className="text-headline font-extrabold text-text">
          {t.listTitle}
        </h2>
        {expenses.length === 0 ? (
          <Empty title={t.listEmpty} />
        ) : (
          <Table
            cards
            headers={[
              t.columns.date,
              t.columns.kind,
              t.columns.description,
              t.columns.trip,
              t.columns.paid,
              right(t.columns.amount),
              ...(canEdit ? [{ label: t.columns.actions, srOnly: true }] : []),
            ]}
          >
            {expenses.map((row) => (
              <TableRow key={row.id}>
                <TableCell primary className="whitespace-nowrap">
                  {formatCalendarDate(row.spentOn)}
                </TableCell>
                <TableCell label={t.columns.kind}>{c.kindLabel(row.kind)}</TableCell>
                <TableCell label={t.columns.description}>{row.description}</TableCell>
                <TableCell label={t.columns.trip}>
                  {row.tripId ? (tripLabel.get(row.tripId) ?? row.tripId.slice(0, 8)) : t.noTrip}
                </TableCell>
                <TableCell label={t.columns.paid} className="whitespace-nowrap">
                  {row.paidOn ? (
                    formatCalendarDate(row.paidOn)
                  ) : (
                    <Pill tone="pending">{t.unpaid}</Pill>
                  )}
                </TableCell>
                <TableCell numeric label={t.columns.amount}>
                  <Amount cents={row.amountCents} />
                </TableCell>
                {canEdit && (
                  <TableCell action>
                    <span className="inline-flex items-center gap-3">
                      <Link
                        href={financeHref({
                          view: 'expenses',
                          year: context.anio,
                          month: context.mes,
                          kind: context.tipo,
                          expense: row.id,
                        })}
                        className={rowLink}
                      >
                        {t.edit}
                      </Link>
                      <DeleteExpenseForm id={row.id} what={row.description} />
                    </span>
                  </TableCell>
                )}
              </TableRow>
            ))}
          </Table>
        )}
      </section>

      <section aria-labelledby="finance-fixed" className="space-y-3">
        <div>
          <h2 id="finance-fixed" className="text-headline font-extrabold text-text">
            {t.fixed.title}
          </h2>
          <p className="text-subhead text-text-dim">{t.fixed.description}</p>
        </div>
        {canEdit && (
          <Panel title={editingFixed ? t.fixed.editTitle : t.fixed.addTitle}>
            <div className="p-5">
              <FixedCostForm
                key={editingFixed?.id ?? 'new'}
                cost={editingFixed}
                context={context}
                today={today}
                cancelHref={editingFixed ? back : undefined}
              />
            </div>
          </Panel>
        )}
        {fixed.length === 0 ? (
          <Empty title={t.fixed.empty} />
        ) : (
          <Table
            cards
            headers={[
              t.fixed.columns.name,
              t.fixed.columns.kind,
              right(t.fixed.columns.amount),
              t.fixed.columns.period,
              ...(canEdit ? [{ label: t.fixed.columns.actions, srOnly: true }] : []),
            ]}
          >
            {fixed.map((row) => (
              <TableRow key={row.id}>
                <TableCell primary>{row.name}</TableCell>
                <TableCell label={t.fixed.columns.kind}>{c.kindLabel(row.kind)}</TableCell>
                <TableCell numeric label={t.fixed.columns.amount}>
                  <Amount cents={row.amountCents} />
                </TableCell>
                <TableCell label={t.fixed.columns.period} className="whitespace-nowrap">
                  {row.endsOn
                    ? t.fixed.range(financeMonthLabel(row.startsOn), financeMonthLabel(row.endsOn))
                    : t.fixed.since(financeMonthLabel(row.startsOn))}
                </TableCell>
                {canEdit && (
                  <TableCell action>
                    <Link
                      href={financeHref({
                        view: 'expenses',
                        year: context.anio,
                        month: context.mes,
                        kind: context.tipo,
                        fixedCost: row.id,
                      })}
                      className={rowLink}
                    >
                      {t.edit}
                    </Link>
                  </TableCell>
                )}
              </TableRow>
            ))}
          </Table>
        )}
      </section>
    </div>
  );
}

/** The budget of a month and, under it, that month against it. */
export async function BudgetView({
  supabase,
  period,
  today,
  canEdit,
}: {
  supabase: Supabase;
  period: FinancePeriod;
  today: string;
  /** Whether the account writes the budget (M1b). */
  canEdit: boolean;
}) {
  const month = financeBudgetMonth(period, today);
  const lines = await fetchBudgetVsActual(supabase, month);
  const budgets: Record<string, number> = {};
  for (const line of lines) if (line.budgetCents !== null) budgets[line.kind] = line.budgetCents;
  const b = c.budget;
  const label = financeMonthLabel(month);
  const known = new Set<string>(FINANCE_BUDGET_KINDS);
  return (
    <div className="space-y-8">
      {period.month === null && <p className="text-subhead text-text-dim">{b.yearHint(label)}</p>}
      {canEdit && (
        <Panel title={b.title(label)}>
          <div className="space-y-4 p-5">
            <p className="text-subhead text-text-dim">{b.description}</p>
            <BudgetForm key={month} month={month} budgets={budgets} />
          </div>
        </Panel>
      )}
      <section aria-labelledby="finance-actual" className="space-y-3">
        <h2 id="finance-actual" className="text-headline font-extrabold text-text">
          {b.actualTitle}
        </h2>
        {lines.length === 0 ? (
          <Empty title={b.empty} />
        ) : (
          <Table
            cards
            headers={[
              b.columns.kind,
              right(b.columns.budget),
              right(b.columns.actual),
              right(b.columns.variance),
              b.columns.status,
            ]}
          >
            {lines.map((line) => {
              const isRevenue = line.kind === 'revenue';
              const status =
                line.varianceCents === null
                  ? b.status.noBudget
                  : isRevenue
                    ? line.varianceCents >= 0
                      ? b.revenueStatus.reached
                      : b.revenueStatus.below
                    : line.varianceCents > 0
                      ? b.status.over
                      : line.varianceCents === 0
                        ? b.status.within
                        : b.status.under;
              const bad =
                line.varianceCents !== null &&
                (isRevenue ? line.varianceCents < 0 : line.varianceCents > 0);
              return (
                <TableRow key={line.kind}>
                  <TableCell primary>
                    {known.has(line.kind) ? budgetKindLabel(line.kind as never) : line.kind}
                  </TableCell>
                  <TableCell numeric label={b.columns.budget}>
                    {line.budgetCents === null ? '—' : <Amount cents={line.budgetCents} />}
                  </TableCell>
                  <TableCell numeric label={b.columns.actual}>
                    <Amount cents={line.actualCents} />
                  </TableCell>
                  <TableCell numeric label={b.columns.variance}>
                    {line.varianceCents === null ? '—' : <Amount cents={line.varianceCents} />}
                  </TableCell>
                  <TableCell label={b.columns.status}>
                    <Pill
                      tone={bad ? 'problem' : line.varianceCents === null ? 'inactive' : 'done'}
                    >
                      {status}
                    </Pill>
                  </TableCell>
                </TableRow>
              );
            })}
          </Table>
        )}
      </section>
    </div>
  );
}

function TripsTable({ trips }: { trips: readonly TripMarginRow[] }) {
  const p = c.profitability.columns;
  const revenue = trips.reduce((total, trip) => total + trip.revenueCents, 0);
  const carrier = trips.reduce((total, trip) => total + trip.carrierCostCents, 0);
  const expenses = trips.reduce((total, trip) => total + trip.tripExpensesCents, 0);
  const margin = trips.reduce((total, trip) => total + trip.marginCents, 0);
  return (
    <Table
      cards
      headers={[
        p.route,
        p.client,
        p.carrier,
        p.delivered,
        right(p.revenue),
        right(p.carrierCost),
        right(p.expenses),
        right(p.margin),
        right(p.marginPercent),
      ]}
    >
      {trips.map((trip) => (
        <TableRow key={trip.tripId}>
          <TableCell primary>
            {trip.originCity} → {trip.destinationCity}
          </TableCell>
          <TableCell label={p.client}>{trip.shipperName}</TableCell>
          <TableCell label={p.carrier}>{trip.carrierName}</TableCell>
          <TableCell label={p.delivered} className="whitespace-nowrap tabular-nums">
            {formatDate(trip.deliveredAt)}
          </TableCell>
          <TableCell numeric label={p.revenue}>
            <Amount cents={trip.revenueCents} />
          </TableCell>
          <TableCell numeric label={p.carrierCost}>
            <Amount cents={trip.carrierCostCents} />
          </TableCell>
          <TableCell numeric label={p.expenses}>
            <Amount cents={trip.tripExpensesCents} />
          </TableCell>
          <TableCell numeric label={p.margin}>
            <Amount cents={trip.marginCents} />
          </TableCell>
          <TableCell numeric label={p.marginPercent}>
            {formatBps(trip.marginBps)}
          </TableCell>
        </TableRow>
      ))}
      <TableRow>
        <TableCell primary className="font-semibold">
          {c.profitability.totals}
        </TableCell>
        <TableCell className="max-sm:hidden" />
        <TableCell className="max-sm:hidden" />
        <TableCell className="max-sm:hidden" />
        <TableCell numeric label={p.revenue} className="font-semibold">
          <Amount cents={revenue} />
        </TableCell>
        <TableCell numeric label={p.carrierCost} className="font-semibold">
          <Amount cents={carrier} />
        </TableCell>
        <TableCell numeric label={p.expenses} className="font-semibold">
          <Amount cents={expenses} />
        </TableCell>
        <TableCell numeric label={p.margin} className="font-semibold">
          <Amount cents={margin} />
        </TableCell>
        <TableCell numeric label={p.marginPercent} className="font-semibold">
          {formatBps(marginBps(revenue, margin))}
        </TableCell>
      </TableRow>
    </Table>
  );
}

/** The profit of every trip delivered in the period. */
export function ProfitabilityView({ trips }: { trips: readonly TripMarginRow[] }) {
  return (
    <section aria-labelledby="finance-profit" className="space-y-3">
      <div>
        <h2 id="finance-profit" className="text-headline font-extrabold text-text">
          {c.profitability.title}
        </h2>
        <p className="text-subhead text-text-dim">{c.profitability.description}</p>
      </div>
      {trips.length === 0 ? <Empty title={c.profitability.empty} /> : <TripsTable trips={trips} />}
    </section>
  );
}

function ProfitReport({
  by,
  title,
  label,
  trips,
}: {
  by: FinanceProfitGroupBy;
  title: string;
  label: string;
  trips: readonly TripMarginRow[];
}) {
  const p = c.reports.profitColumns;
  const groups = groupProfit(trips, by);
  return (
    <Panel title={title}>
      {groups.length === 0 ? (
        <Empty variant="plain" title={c.reports.profitEmpty} />
      ) : (
        <Table
          cards
          className="border-0"
          headers={[
            label,
            right(p.trips),
            right(p.revenue),
            right(p.cost),
            right(p.margin),
            right(p.marginPercent),
          ]}
        >
          {groups.map((group) => (
            <TableRow key={group.key}>
              <TableCell primary>{group.key}</TableCell>
              <TableCell numeric label={p.trips}>
                {group.trips}
              </TableCell>
              <TableCell numeric label={p.revenue}>
                <Amount cents={group.revenueCents} />
              </TableCell>
              <TableCell numeric label={p.cost}>
                <Amount cents={group.costCents} />
              </TableCell>
              <TableCell numeric label={p.margin}>
                <Amount cents={group.marginCents} />
              </TableCell>
              <TableCell numeric label={p.marginPercent}>
                {formatBps(group.marginBps)}
              </TableCell>
            </TableRow>
          ))}
        </Table>
      )}
    </Panel>
  );
}

/** Profit by client, carrier and route, and deliveries against cancellations. */
export async function ReportsView({
  supabase,
  period,
  trips,
}: {
  supabase: Supabase;
  period: FinancePeriod;
  trips: readonly TripMarginRow[];
}) {
  const outcomes = await fetchOutcomes(supabase, period);
  const deliveries = deliveriesOf({ outcomes, months: financePeriodMonths(period) });
  const d = c.reports.deliveries;
  const p = c.reports.profitColumns;
  return (
    <div className="space-y-6">
      <ProfitReport by="client" title={c.reports.profit.client} label={p.client} trips={trips} />
      <ProfitReport by="carrier" title={c.reports.profit.carrier} label={p.carrier} trips={trips} />
      <ProfitReport by="route" title={c.reports.profit.route} label={p.route} trips={trips} />
      <Panel title={d.title}>
        {deliveries.delivered + deliveries.cancelled + outcomes.loadsCancelled === 0 ? (
          <Empty variant="plain" title={d.empty} />
        ) : (
          <div className="space-y-4">
            <Table
              cards
              className="border-0"
              headers={[
                d.columns.month,
                right(d.columns.delivered),
                right(d.columns.cancelled),
                right(d.columns.rate),
              ]}
            >
              {deliveries.months.map((row) => (
                <TableRow key={row.month}>
                  <TableCell primary>{financeMonthLabel(row.month)}</TableCell>
                  <TableCell numeric label={d.columns.delivered}>
                    {row.delivered}
                  </TableCell>
                  <TableCell numeric label={d.columns.cancelled}>
                    {row.cancelled}
                  </TableCell>
                  <TableCell numeric label={d.columns.rate}>
                    {formatBps(row.cancellationBps)}
                  </TableCell>
                </TableRow>
              ))}
              {deliveries.months.length > 1 && (
                <TableRow>
                  <TableCell primary className="font-semibold">
                    {d.total}
                  </TableCell>
                  <TableCell numeric label={d.columns.delivered} className="font-semibold">
                    {deliveries.delivered}
                  </TableCell>
                  <TableCell numeric label={d.columns.cancelled} className="font-semibold">
                    {deliveries.cancelled}
                  </TableCell>
                  <TableCell numeric label={d.columns.rate} className="font-semibold">
                    {formatBps(deliveries.cancellationBps)}
                  </TableCell>
                </TableRow>
              )}
            </Table>
            {deliveries.reasons.length > 0 && (
              <div className="space-y-2 border-t px-4 pt-4">
                <h3 className="text-subhead font-semibold text-text">{d.reasonsTitle}</h3>
                <ul className="divide-y divide-separator">
                  {deliveries.reasons.map((row) => (
                    <li key={row.reason} className="flex justify-between gap-4 py-2 text-table">
                      <span>{reasonLabel(row.reason)}</span>
                      <span className="tabular-nums">{row.count}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <p className="border-t px-4 py-3 text-subhead text-text-dim">
              {d.loadsCancelled}:{' '}
              <span className="tabular-nums text-text">{outcomes.loadsCancelled}</span>
            </p>
          </div>
        )}
      </Panel>
    </div>
  );
}
