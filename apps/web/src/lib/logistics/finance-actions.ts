'use server';

import {
  authErrors,
  FINANCE_BUDGET_KINDS,
  FINANCE_EXPENSE_KINDS,
  financeMonthStart,
  logisticsFinanceCopy,
  logisticsFinanceErrorText,
  parsePesosToCents,
  uuidField,
  type FinanceBudgetKind,
} from '@transport/shared';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

import { formEntries, type FormState } from '../forms';
import { paths } from '../routing';
import { createClient } from '../supabase/server';
import { budgetFieldName, financeHref } from './finance-url';

// Server actions of Finanzas (L11). Each write is an RPC of L10 that checks in
// Postgres that the caller may write costs (M1b); nothing here decides who may do
// what. It reads the form, words the answer in Spanish and keeps the view the
// person was on (the filters travel in hidden fields).

const c = logisticsFinanceCopy;
const v = c.validation;
const notConfigured: FormState = { error: authErrors.notConfigured };

/** The most a figure can be: the database allows 100,000,000,000 cents. */
const MAX_CENTS = 100_000_000_000;

function revalidateFinance(): void {
  revalidatePath(paths.logisticsFinance, 'layout');
}

/** The view to come back to after saving: the one the form was opened from. */
function backTo(entries: Record<string, string>, view: 'expenses' | 'budget') {
  return financeHref({
    view,
    year: entries.anio,
    month: entries.mes,
    client: entries.cliente,
    kind: entries.tipo,
  });
}

/** An amount in pesos as cents, within what the database accepts, or null. */
function amountCents(text: string | undefined, allowZero: boolean): number | null {
  const cents = parsePesosToCents(text ?? '');
  if (cents === null || cents > MAX_CENTS) return null;
  return allowZero || cents > 0 ? cents : null;
}

/** A date typed in a date field ("YYYY-MM-DD"), if it is a real day. */
function realDate(text: string | undefined): string | null {
  return text && financeMonthStart(text) !== null ? text : null;
}

const EXPENSE_KINDS: readonly string[] = [...FINANCE_EXPENSE_KINDS, 'fixed_payment'];

/** logistics_add_expense / logistics_update_expense, by whether the form carries an id. */
export async function saveExpenseAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const entries = formEntries(formData);
  const fieldErrors: Record<string, string> = {};
  const spentOn = realDate(entries.spentOn);
  if (!spentOn) fieldErrors.spentOn = v.date;
  const cents = amountCents(entries.amount, false);
  if (cents === null) fieldErrors.amount = v.amount;
  const kind = entries.kind;
  if (!kind || !EXPENSE_KINDS.includes(kind)) fieldErrors.kind = v.kind;
  const description = entries.description?.trim() ?? '';
  if (description.length < 1 || description.length > 200) fieldErrors.description = v.description;
  const tripId = entries.tripId ? uuidField.safeParse(entries.tripId) : null;
  const paidOn = entries.paidOn ? realDate(entries.paidOn) : null;
  if (entries.paidOn && !paidOn) fieldErrors.paidOn = v.date;
  const id = entries.id ? uuidField.safeParse(entries.id) : null;
  if (id && !id.success) return { error: c.errors.notFound, values: entries };
  if (tripId && !tripId.success) return { error: c.errors.invalid, values: entries };
  if (Object.keys(fieldErrors).length > 0 || !spentOn || cents === null || !kind) {
    return { fieldErrors, values: entries };
  }
  const supabase = await createClient();
  if (!supabase) return notConfigured;
  const args = {
    p_spent_on: spentOn,
    p_amount_cents: cents,
    p_kind: kind,
    p_description: description,
    p_trip_id: tripId?.data,
    p_paid_on: paidOn ?? undefined,
  };
  const { error } = id?.success
    ? await supabase.rpc('logistics_update_expense', { p_id: id.data, ...args })
    : await supabase.rpc('logistics_add_expense', args);
  if (error)
    return { error: logisticsFinanceErrorText(error.code, error.message), values: entries };
  revalidateFinance();
  if (id?.success) redirect(backTo(entries, 'expenses'));
  return { message: c.expenses.saved };
}

export async function deleteExpenseAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const id = uuidField.safeParse(formData.get('id'));
  if (!id.success) return { error: c.errors.notFound };
  const supabase = await createClient();
  if (!supabase) return notConfigured;
  const { error } = await supabase.rpc('logistics_delete_expense', { p_id: id.data });
  if (error) return { error: logisticsFinanceErrorText(error.code, error.message) };
  revalidateFinance();
  return { message: c.expenses.deleted };
}

/** logistics_add_fixed_cost / logistics_update_fixed_cost: months are the first days of the months typed. */
export async function saveFixedCostAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const entries = formEntries(formData);
  const fieldErrors: Record<string, string> = {};
  const name = entries.name?.trim() ?? '';
  if (name.length < 1 || name.length > 120) fieldErrors.name = v.name;
  const cents = amountCents(entries.amount, false);
  if (cents === null) fieldErrors.amount = v.amount;
  const kind = entries.kind;
  if (!kind || !(FINANCE_EXPENSE_KINDS as readonly string[]).includes(kind))
    fieldErrors.kind = v.kind;
  const startsOn = entries.startsOn ? financeMonthStart(entries.startsOn) : null;
  if (!startsOn) fieldErrors.startsOn = v.date;
  const endsOn = entries.endsOn ? financeMonthStart(entries.endsOn) : null;
  if (entries.endsOn && !endsOn) fieldErrors.endsOn = v.date;
  if (startsOn && endsOn && endsOn < startsOn) fieldErrors.endsOn = v.endsBeforeStart;
  const id = entries.id ? uuidField.safeParse(entries.id) : null;
  if (id && !id.success) return { error: c.errors.notFound, values: entries };
  if (Object.keys(fieldErrors).length > 0 || cents === null || !kind || !startsOn) {
    return { fieldErrors, values: entries };
  }
  const supabase = await createClient();
  if (!supabase) return notConfigured;
  const args = {
    p_name: name,
    p_kind: kind,
    p_amount_cents: cents,
    p_starts_on: startsOn,
    p_ends_on: endsOn ?? undefined,
  };
  const { error } = id?.success
    ? await supabase.rpc('logistics_update_fixed_cost', { p_id: id.data, ...args })
    : await supabase.rpc('logistics_add_fixed_cost', args);
  if (error)
    return { error: logisticsFinanceErrorText(error.code, error.message), values: entries };
  revalidateFinance();
  if (id?.success) redirect(backTo(entries, 'expenses'));
  return { message: c.expenses.fixed.saved };
}

/**
 * The budget of one month: every amount the form holds is set, and a box
 * emptied that had a budget removes it (the form lists those in `had`).
 */
export async function saveBudgetAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const entries = formEntries(formData);
  const month = entries.month ? financeMonthStart(entries.month) : null;
  if (!month || month !== entries.month) return { error: v.month, values: entries };
  const had = new Set((entries.had ?? '').split(',').filter(Boolean));
  const fieldErrors: Record<string, string> = {};
  const sets: { kind: FinanceBudgetKind; cents: number }[] = [];
  const clears: FinanceBudgetKind[] = [];
  for (const kind of FINANCE_BUDGET_KINDS) {
    const text = entries[budgetFieldName(kind)];
    if (text === undefined) {
      if (had.has(kind)) clears.push(kind);
      continue;
    }
    const cents = amountCents(text, true);
    if (cents === null) fieldErrors[budgetFieldName(kind)] = v.budgetAmount;
    else sets.push({ kind, cents });
  }
  if (Object.keys(fieldErrors).length > 0) return { fieldErrors, values: entries };
  const supabase = await createClient();
  if (!supabase) return notConfigured;
  for (const { kind, cents } of sets) {
    const { error } = await supabase.rpc('logistics_set_budget', {
      p_month: month,
      p_kind: kind,
      p_amount_cents: cents,
    });
    if (error)
      return { error: logisticsFinanceErrorText(error.code, error.message), values: entries };
  }
  for (const kind of clears) {
    const { error } = await supabase.rpc('logistics_delete_budget', {
      p_month: month,
      p_kind: kind,
    });
    // Already gone (somebody cleared it in another tab): nothing to remove.
    if (error && error.code !== 'P0002') {
      return { error: logisticsFinanceErrorText(error.code, error.message), values: entries };
    }
  }
  revalidateFinance();
  return { message: c.budget.saved };
}
