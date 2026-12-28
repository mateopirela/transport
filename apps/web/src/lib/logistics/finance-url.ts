import {
  FINANCE_FIRST_YEAR,
  isFinanceExpenseKind,
  type FinanceBudgetKind,
  type FinanceExpenseKind,
} from '@transport/shared';

import { paths } from '../routing';

/** The views of Finanzas, in the order of its bar. They live in the URL (`vista`). */
export const FINANCE_VIEWS = [
  'panel',
  'movements',
  'payments',
  'expenses',
  'budget',
  'profitability',
  'reports',
] as const;
export type FinanceView = (typeof FINANCE_VIEWS)[number];

/** The `vista` values in the address, in Spanish. */
const VIEW_PARAMS: Record<FinanceView, string> = {
  panel: 'panel',
  movements: 'cobros',
  payments: 'pagos',
  expenses: 'gastos',
  budget: 'presupuesto',
  profitability: 'rentabilidad',
  reports: 'reportes',
};

/** The `vista` value of a view, as it goes in the address. */
export function financeViewParam(view: FinanceView): string {
  return VIEW_PARAMS[view];
}

export function financeViewFromParam(value: string | undefined): FinanceView {
  return FINANCE_VIEWS.find((view) => VIEW_PARAMS[view] === value) ?? 'panel';
}

/** The tables offered as a CSV (Y1), in the order they are listed: names of sheets of the Excel. */
export const FINANCE_CSV_TABLES = [
  'balances',
  'open',
  'trips',
  'expenses',
  'accrual',
  'cash',
] as const;
export type FinanceCsvTable = (typeof FINANCE_CSV_TABLES)[number];

/** The `tabla` values of the download address, in Spanish. */
const CSV_PARAMS: Record<FinanceCsvTable, string> = {
  balances: 'saldos',
  open: 'pendientes',
  trips: 'viajes',
  expenses: 'gastos',
  accrual: 'utilidad',
  cash: 'flujo',
};

/** The table a `tabla` asks for; null when it is none of them. */
export function financeCsvTable(value: string): FinanceCsvTable | null {
  return FINANCE_CSV_TABLES.find((table) => CSV_PARAMS[table] === value) ?? null;
}

/** Whether a table is what is open today, whatever the period (the balances and their items). */
export function isTodayTable(table: FinanceCsvTable): boolean {
  return table === 'balances' || table === 'open';
}

/** The address of a file of Finanzas: the Excel, or the CSV of a table, with the same filters. */
export function financeFileHref(filters: URLSearchParams, table?: FinanceCsvTable): string {
  const query = new URLSearchParams(filters);
  if (table) query.set('tabla', CSV_PARAMS[table]);
  return `${paths.logisticsFinance}/exportar?${query.toString()}`;
}

/** What the filters and the screen carry in the address. Undefined or empty stays out of it. */
export interface FinanceLink {
  view?: FinanceView;
  year?: string | undefined;
  month?: string | undefined;
  client?: string | undefined;
  kind?: string | undefined;
  /** The expense being edited. */
  expense?: string | undefined;
  /** The fixed cost being edited. */
  fixedCost?: string | undefined;
  /** Cobros y pagos (M1b): the search, the page of each list, and "just recorded". */
  search?: string | undefined;
  page?: number | undefined;
  recordedPage?: number | undefined;
  saved?: boolean | undefined;
}

/** The address of a view of Finanzas with its filters. */
export function financeHref(link: FinanceLink = {}): string {
  const query = new URLSearchParams();
  if (link.view && link.view !== 'panel') query.set('vista', VIEW_PARAMS[link.view]);
  if (link.year) query.set('anio', link.year);
  if (link.month) query.set('mes', link.month);
  if (link.client) query.set('cliente', link.client);
  if (link.kind) query.set('tipo', link.kind);
  if (link.expense) query.set('gasto', link.expense);
  if (link.fixedCost) query.set('costo', link.fixedCost);
  if (link.search) query.set('buscar', link.search);
  if (link.page && link.page > 1) query.set('pagina', String(link.page));
  if (link.recordedPage && link.recordedPage > 1) query.set('hoja', String(link.recordedPage));
  if (link.saved) query.set('registrado', '1');
  const text = query.toString();
  return text ? `${paths.logisticsFinance}?${text}` : paths.logisticsFinance;
}

/** A filter of the address as the first value it holds, or undefined. */
export function firstParam(value: string | string[] | undefined): string | undefined {
  const first = Array.isArray(value) ? value[0] : value;
  return first === undefined || first === '' ? undefined : first;
}

/** The expense type of the filter, or null when it is not one (or all of them). */
export function financeKindFilter(
  value: string | undefined,
): FinanceExpenseKind | 'fixed_payment' | null {
  if (value === 'fixed_payment') return value;
  return isFinanceExpenseKind(value) ? value : null;
}

/** A year typed in the address, kept only if it is one the filters offer. */
export function validYearParam(value: string | undefined, currentYear: number): string | undefined {
  if (!value || !/^\d{4}$/u.test(value)) return undefined;
  const year = Number(value);
  return year >= FINANCE_FIRST_YEAR && year <= currentYear + 1 ? value : undefined;
}

/** The name of the field of a budget amount in the budget form. */
export function budgetFieldName(kind: FinanceBudgetKind): string {
  return `budget-${kind}`;
}
