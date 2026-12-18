import { requireLogisticsOwner } from '@/lib/logistics/context';
import {
  getFinanceSummary,
  getCashFlow,
  getTripMargins,
  getPendingPayments,
  listExpenses,
  listBudgets,
} from '@/lib/logistics/finance';
import {
  BudgetsPanel,
  CashFlowPanel,
  ExpensesPanel,
  FinanceKpiTiles,
  PendingPaymentsPanel,
  TripMarginsTable,
  UafirPanel,
} from '@/components/logistics/finance-panels';
import { BudgetForm, ExpenseForm } from '@/components/logistics/finance-forms';
import { logisticsFinanceCopy as copy } from '@transport/shared';

export const dynamic = 'force-dynamic';

type SearchParams = Promise<{ month?: string | string[] }>;

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

function currentMonth(): string {
  const now = new Date();
  const month = String(now.getUTCMonth() + 1).padStart(2, '0');
  return `${now.getUTCFullYear()}-${month}`;
}

function parseMonth(value: string | string[] | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw && MONTH_PATTERN.test(raw) ? raw : currentMonth();
}

/** First day of the month and first day of the next month, as YYYY-MM-DD. */
function monthRange(month: string): { from: string; to: string } {
  const [yearStr, monthStr] = month.split('-');
  const year = Number(yearStr);
  const monthIndex = Number(monthStr) - 1;
  const from = new Date(Date.UTC(year, monthIndex, 1));
  const to = new Date(Date.UTC(year, monthIndex + 1, 1));
  return {
    from: from.toISOString().slice(0, 10),
    to: to.toISOString().slice(0, 10),
  };
}

export default async function FinanzasPage({ searchParams }: { searchParams: SearchParams }) {
  // Owner-only: redirects or returns 404 for anyone else before any data is loaded.
  await requireLogisticsOwner();

  const params = await searchParams;
  const month = parseMonth(params.month);
  const { from, to } = monthRange(month);

  const [summary, cashFlow, margins, pending, expenses, budgets] = await Promise.all([
    getFinanceSummary(month),
    getCashFlow(from, to),
    getTripMargins(from, to),
    getPendingPayments(),
    listExpenses(from, to),
    listBudgets(month),
  ]);

  return (
    <div className="space-y-8">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold">{copy.finance.title}</h1>
          <p className="text-sm text-muted-foreground">{copy.finance.subtitle}</p>
        </div>
        <form method="get" className="flex items-end gap-2">
          <label className="flex flex-col gap-1 text-sm">
            <span>{copy.finance.monthLabel}</span>
            <input
              type="month"
              name="month"
              defaultValue={month}
              className="rounded-md border px-3 py-2"
            />
          </label>
          <button type="submit" className="rounded-md border px-4 py-2 text-sm font-medium">
            {copy.finance.applyMonth}
          </button>
        </form>
      </header>

      <section aria-label={copy.finance.kpis.title}>
        <FinanceKpiTiles summary={summary} />
      </section>

      <section aria-label={copy.finance.uafir.title}>
        <UafirPanel summary={summary} month={month} />
      </section>

      <section aria-label={copy.finance.pending.title}>
        <PendingPaymentsPanel pending={pending} />
      </section>

      <section aria-label={copy.finance.cashFlow.title}>
        <CashFlowPanel rows={cashFlow} />
      </section>

      <section aria-label={copy.finance.margins.title}>
        <TripMarginsTable rows={margins} />
      </section>

      <section aria-label={copy.finance.expenses.title} className="space-y-4">
        <ExpensesPanel expenses={expenses} />
        <ExpenseForm />
      </section>

      <section aria-label={copy.finance.budgets.title} className="space-y-4">
        <BudgetsPanel budgets={budgets} summary={summary} month={month} />
        <BudgetForm month={month} />
      </section>
    </div>
  );
}