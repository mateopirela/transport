import {
  formatCalendarDate,
  formatDate,
  financeMonthLabel,
  financePeriodLabel,
  groupProfit,
  logisticsFinanceCopy,
  marginBps,
  summarizeDeliveries,
  summarizeOpenItems,
  tripCancellationReasonLabels,
  type FinanceDeliverySummary,
  type FinancePeriod,
  type FinanceProfitGroupBy,
} from '@transport/shared';

import type {
  AccrualMonth,
  BudgetLine,
  CashMonth,
  ExpenseRow,
  FixedCostRow,
  OpenItem,
  PeriodOutcomes,
  TripMarginRow,
} from './finance';
import { bold, money, percent, type XlsxCell, type XlsxSheet } from './xlsx';

const c = logisticsFinanceCopy;
const x = c.export;

/** Everything the Excel file of a period holds. The screen shows the same numbers from the same functions. */
export interface FinanceReportData {
  period: FinancePeriod;
  /** The months of the period, first days. */
  months: readonly string[];
  /** The month the budget sheet is about. */
  budgetMonth: string;
  /** The client the trip sheets are narrowed to, if any. */
  client: string | null;
  accrual: readonly AccrualMonth[];
  cash: readonly CashMonth[];
  openItems: readonly OpenItem[];
  expenses: readonly ExpenseRow[];
  fixedCosts: readonly FixedCostRow[];
  budget: readonly BudgetLine[];
  /** Already narrowed to `client`. */
  trips: readonly TripMarginRow[];
  outcomes: PeriodOutcomes;
}

const head = (...labels: string[]): XlsxCell[] => labels.map((label) => bold(label));

/** The deliveries report of a period: the shared summary the screen and the file both print. */
export function deliveriesOf(
  data: Pick<FinanceReportData, 'outcomes' | 'months'>,
): FinanceDeliverySummary {
  return summarizeDeliveries(data.outcomes.trips, data.months);
}

function profitSheet(
  name: string,
  by: FinanceProfitGroupBy,
  label: string,
  trips: FinanceReportData['trips'],
): XlsxSheet {
  const p = c.reports.profitColumns;
  const groups = groupProfit(trips, by);
  return {
    name,
    rows: [
      head(label, p.trips, p.revenue, p.cost, p.margin, p.marginPercent),
      ...groups.map((group) => [
        group.key,
        group.trips,
        money(group.revenueCents),
        money(group.costCents),
        money(group.marginCents),
        percent(group.marginBps),
      ]),
    ],
  };
}

/** The sheets of the workbook, in the order they are read. */
export function financeSheets(data: FinanceReportData): XlsxSheet[] {
  const a = c.panel.accrualColumns;
  const k = c.panel.cashColumns;
  const o = c.panel.openColumns;
  const e = c.expenses.columns;
  const fx = c.expenses.fixed.columns;
  const b = c.budget.columns;
  const pf = c.profitability.columns;
  const open = summarizeOpenItems(data.openItems);
  const deliveries = deliveriesOf(data);

  const sum = (pick: (row: AccrualMonth) => number) =>
    data.accrual.reduce((total, row) => total + pick(row), 0);
  const revenue = sum((row) => row.revenueCents);
  const margin = sum((row) => row.marginCents);
  const last = data.accrual.at(-1);

  const summary: XlsxSheet = {
    name: x.sheets.summary,
    rows: [
      [bold(c.title)],
      [x.periodLabel, financePeriodLabel(data.period)],
      ...(data.client ? [[c.filters.client, data.client]] : []),
      [x.amountsNote],
      [c.accrualNote],
      [],
      [c.panel.kpis.revenue, money(revenue)],
      [c.panel.kpis.margin, money(margin)],
      [c.panel.kpis.marginPercent, percent(marginBps(revenue, margin))],
      [c.panel.kpis.uafir, money(sum((row) => row.uafirCents))],
      [a.uafirCumulative, money(last?.uafirCumulativeCents ?? 0)],
      [c.panel.kpis.net, money(sum((row) => row.netResultCents))],
      [],
      [c.panel.receivable, money(open.receivableCents)],
      [c.panel.payable, money(open.payableCents)],
      [c.panel.overdue, money(open.overdueReceivableCents)],
    ],
  };

  return [
    summary,
    {
      name: x.sheets.accrual,
      rows: [
        head(
          a.month,
          a.revenue,
          a.carrierCost,
          a.tripExpenses,
          a.margin,
          a.marginPercent,
          a.operating,
          a.fixed,
          a.uafir,
          a.uafirCumulative,
          a.net,
        ),
        ...data.accrual.map((row) => [
          financeMonthLabel(row.month),
          money(row.revenueCents),
          money(row.carrierCostCents),
          money(row.tripExpensesCents),
          money(row.marginCents),
          percent(row.marginBps),
          money(row.operatingCents),
          money(row.fixedCents),
          money(row.uafirCents),
          money(row.uafirCumulativeCents),
          money(row.netResultCents),
        ]),
      ],
    },
    {
      name: x.sheets.cash,
      rows: [
        head(k.month, k.collected, k.carriers, k.expenses, k.fixed, k.net, k.cumulative),
        ...data.cash.map((row) => [
          financeMonthLabel(row.month),
          money(row.collectedCents),
          money(row.carrierPaidCents),
          money(row.expensesPaidCents),
          money(row.fixedPaidCents),
          money(row.netCents),
          money(row.netCumulativeCents),
        ]),
      ],
    },
    {
      name: x.sheets.open,
      rows: [
        head(o.kind, o.counterparty, o.dueOn, o.daysOverdue, o.aging, o.amount),
        ...data.openItems.map((item) => [
          c.panel.kindNames[item.kind],
          item.counterpartyName,
          item.dueOn ? formatCalendarDate(item.dueOn) : null,
          item.daysOverdue,
          c.aging[item.agingBucket],
          money(item.openCents),
        ]),
      ],
    },
    {
      name: x.sheets.expenses,
      rows: [
        head(e.date, e.kind, e.description, e.trip, e.paid, e.amount),
        ...data.expenses.map((row) => [
          formatCalendarDate(row.spentOn),
          c.kindLabel(row.kind),
          row.description,
          row.tripId ? row.tripId : c.expenses.noTrip,
          row.paidOn ? formatCalendarDate(row.paidOn) : c.expenses.unpaid,
          money(row.amountCents),
        ]),
      ],
    },
    {
      name: x.sheets.fixed,
      rows: [
        head(
          fx.name,
          fx.kind,
          fx.amount,
          c.expenses.fixed.fields.startsOn,
          c.expenses.fixed.fields.endsOn,
        ),
        ...data.fixedCosts.map((row) => [
          row.name,
          c.kindLabel(row.kind),
          money(row.amountCents),
          financeMonthLabel(row.startsOn),
          row.endsOn ? financeMonthLabel(row.endsOn) : null,
        ]),
      ],
    },
    {
      name: x.sheets.budget,
      rows: [
        [bold(c.budget.title(financeMonthLabel(data.budgetMonth)))],
        head(b.kind, b.budget, b.actual, b.variance),
        ...data.budget.map((row) => [
          row.kind === 'revenue' ? c.budget.revenueTarget : c.kindLabel(row.kind),
          row.budgetCents === null ? null : money(row.budgetCents),
          money(row.actualCents),
          row.varianceCents === null ? null : money(row.varianceCents),
        ]),
      ],
    },
    {
      name: x.sheets.trips,
      rows: [
        head(
          pf.route,
          pf.client,
          pf.carrier,
          pf.delivered,
          pf.revenue,
          pf.carrierCost,
          pf.expenses,
          pf.margin,
          pf.marginPercent,
        ),
        ...data.trips.map((trip) => [
          `${trip.originCity} → ${trip.destinationCity}`,
          trip.shipperName,
          trip.carrierName,
          formatDate(trip.deliveredAt),
          money(trip.revenueCents),
          money(trip.carrierCostCents),
          money(trip.tripExpensesCents),
          money(trip.marginCents),
          percent(trip.marginBps),
        ]),
      ],
    },
    profitSheet(x.sheets.client, 'client', c.reports.profitColumns.client, data.trips),
    profitSheet(x.sheets.carrier, 'carrier', c.reports.profitColumns.carrier, data.trips),
    profitSheet(x.sheets.route, 'route', c.reports.profitColumns.route, data.trips),
    {
      name: x.sheets.deliveries,
      rows: [
        head(
          c.reports.deliveries.columns.month,
          c.reports.deliveries.columns.delivered,
          c.reports.deliveries.columns.cancelled,
          c.reports.deliveries.columns.rate,
        ),
        ...deliveries.months.map((row) => [
          financeMonthLabel(row.month),
          row.delivered,
          row.cancelled,
          percent(row.cancellationBps),
        ]),
        [
          bold(c.reports.deliveries.total),
          deliveries.delivered,
          deliveries.cancelled,
          percent(deliveries.cancellationBps),
        ],
        [],
        head(c.reports.deliveries.reasonColumns.reason, c.reports.deliveries.reasonColumns.count),
        ...deliveries.reasons.map((row) => [reasonLabel(row.reason), row.count]),
        [],
        [c.reports.deliveries.loadsCancelled, data.outcomes.loadsCancelled],
      ],
    },
  ];
}

/** The words for a cancellation reason ("" is a trip cancelled without one). */
export function reasonLabel(reason: string): string {
  return (
    (tripCancellationReasonLabels as Record<string, string>)[reason] ??
    (reason === '' ? c.reports.deliveries.noReason : reason)
  );
}
