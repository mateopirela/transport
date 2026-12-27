import {
  formatCalendarDate,
  formatDate,
  financeMonthLabel,
  financePeriodLabel,
  groupOpenItems,
  groupProfit,
  logisticsFinanceCopy,
  marginBps,
  summarizeDeliveries,
  summarizeOpenItems,
  toMexicoCityDate,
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
import { sheetCsv } from './csv';
import type { FinanceCsvTable } from './finance-url';
import { bold, day, money, percent, type XlsxCell, type XlsxSheet } from './xlsx';

const c = logisticsFinanceCopy;
const x = c.export;

/** Everything the files of a period hold (the Excel, and each CSV). The screen shows the same numbers from the same functions. */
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
const date = (iso: string): XlsxCell => day(iso, formatCalendarDate(iso));
const month = (iso: string): XlsxCell => day(iso, financeMonthLabel(iso));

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

/** What each client owes and what each carrier is owed, clients first (Y1). */
function balancesSheet(items: FinanceReportData['openItems']): XlsxSheet {
  const b = c.panel.balances.columns;
  return {
    name: x.sheets.balances,
    rows: [
      head(b.kind, b.company, b.trips, b.overdue, b.held, b.balance),
      ...(['receivable', 'payable'] as const).flatMap((kind) =>
        groupOpenItems(items, kind).map((row) => [
          c.panel.kindNames[kind],
          row.counterpartyName,
          row.trips,
          money(row.overdueCents),
          kind === 'payable' ? money(row.heldCents) : null,
          money(row.balanceCents),
        ]),
      ),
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
          month(row.month),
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
          month(row.month),
          money(row.collectedCents),
          money(row.carrierPaidCents),
          money(row.expensesPaidCents),
          money(row.fixedPaidCents),
          money(row.netCents),
          money(row.netCumulativeCents),
        ]),
      ],
    },
    balancesSheet(data.openItems),
    {
      name: x.sheets.open,
      rows: [
        head(o.kind, o.counterparty, o.dueOn, o.daysOverdue, o.aging, o.amount),
        ...data.openItems.map((item) => [
          c.panel.kindNames[item.kind],
          item.counterpartyName,
          item.dueOn ? date(item.dueOn) : null,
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
          date(row.spentOn),
          c.kindLabel(row.kind),
          row.description,
          row.tripId ? row.tripId : c.expenses.noTrip,
          row.paidOn ? date(row.paidOn) : c.expenses.unpaid,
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
          day(toMexicoCityDate(trip.deliveredAt), formatDate(trip.deliveredAt)),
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

/**
 * One table of the report as a CSV for Google Sheets (Y1): the sheet of the
 * Excel itself, so the two files cannot say different figures. Only the sheets
 * that are a single table under one heading are offered (FINANCE_CSV_TABLES).
 */
export function financeCsv(data: FinanceReportData, table: FinanceCsvTable): string {
  const sheet = financeSheets(data).find((item) => item.name === x.sheets[table]);
  if (!sheet) throw new RangeError(`No sheet for ${table}`);
  return sheetCsv(sheet);
}

/** The words for a cancellation reason ("" is a trip cancelled without one). */
export function reasonLabel(reason: string): string {
  return (
    (tripCancellationReasonLabels as Record<string, string>)[reason] ??
    (reason === '' ? c.reports.deliveries.noReason : reason)
  );
}
