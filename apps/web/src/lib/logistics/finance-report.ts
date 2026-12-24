import 'server-only';

import {
  filterTripsByClient,
  financeBudgetMonth,
  financePeriodMonths,
  type FinanceExpenseKind,
  type FinancePeriod,
} from '@transport/shared';

import type { Supabase } from '../viewer';
import {
  fetchAccrual,
  fetchBalances,
  fetchBudgetVsActual,
  fetchCashflow,
  fetchExpenses,
  fetchFixedCosts,
  fetchOpenItems,
  fetchOutcomes,
  fetchTripMargins,
  fetchUafir,
} from './finance';
import type { FinanceReportData } from './finance-export';

/**
 * Everything of a period in one go, for the Excel file. Each piece is the
 * function the screen reads, so the file and the screen print the same figures.
 */
export async function loadFinanceReport(
  supabase: Supabase,
  period: FinancePeriod,
  today: string,
  client: string | null,
  kind: FinanceExpenseKind | 'fixed_payment' | null = null,
): Promise<FinanceReportData> {
  const budgetMonth = financeBudgetMonth(period, today);
  const [
    accrual,
    cash,
    openItems,
    expenses,
    fixedCosts,
    budget,
    trips,
    outcomes,
    balances,
    uafir,
  ] = await Promise.all([
    fetchAccrual(supabase, period),
    fetchCashflow(supabase, period),
    fetchOpenItems(supabase),
    fetchExpenses(supabase, period, kind),
    fetchFixedCosts(supabase, kind === 'fixed_payment' ? null : kind),
    fetchBudgetVsActual(supabase, budgetMonth),
    fetchTripMargins(supabase, period),
    fetchOutcomes(supabase, period),
    fetchBalances(supabase),
    fetchUafir(supabase, period),
  ]);
  return {
    period,
    months: financePeriodMonths(period),
    budgetMonth,
    client,
    accrual,
    cash,
    openItems,
    expenses,
    fixedCosts,
    budget,
    trips: filterTripsByClient(trips, client),
    outcomes,
    balances,
    uafir,
  };
}
