"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireLogisticsOwner } from "@/lib/logistics/context";
import { createClient } from "@/lib/supabase/server";

/**
 * Server actions for the Finanzas tab (expenses and budgets).
 *
 * Every action:
 *  1. re-checks that the caller is the logistics owner (the DB RPCs enforce it too),
 *  2. validates the payload with Zod,
 *  3. writes through the audited RPCs (no direct table writes),
 *  4. revalidates the Finanzas page.
 *
 * Money is always handled as integer cents. Errors are returned as stable codes so
 * the UI can map them to Spanish copy in `packages/shared/src/copy/`.
 */

export type FinanceActionErrorCode = "invalid_input" | "forbidden" | "not_found" | "failed";

export type FinanceActionResult =
  | { ok: true }
  | { ok: false; error: FinanceActionErrorCode; fieldErrors?: Record<string, string[]> };

const FINANCE_PATH = "/logistica/finanzas";

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "invalid_date")
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }, "invalid_date");

const monthString = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "invalid_month");

const uuid = z.string().uuid();

const category = z.string().trim().min(1, "required").max(80, "too_long");

const amountCents = z
  .number()
  .int("invalid_amount")
  .positive("invalid_amount")
  .max(Number.MAX_SAFE_INTEGER, "invalid_amount");

const notes = z
  .string()
  .trim()
  .max(1000, "too_long")
  .optional()
  .transform((value) => (value && value.length > 0 ? value : null));

const optionalTripId = z
  .string()
  .uuid()
  .nullish()
  .transform((value) => value ?? null);

export const expenseInputSchema = z.object({
  category,
  amountCents,
  date: isoDate,
  tripId: optionalTripId,
  notes,
});

export const expenseUpdateSchema = expenseInputSchema.extend({
  id: uuid,
});

export const expenseDeleteSchema = z.object({ id: uuid });

export const budgetInputSchema = z.object({
  month: monthString,
  category,
  amountCents,
});

export type ExpenseInput = z.input<typeof expenseInputSchema>;
export type ExpenseUpdateInput = z.input<typeof expenseUpdateSchema>;
export type BudgetInput = z.input<typeof budgetInputSchema>;

function invalid(error: z.ZodError): FinanceActionResult {
  return {
    ok: false,
    error: "invalid_input",
    fieldErrors: error.flatten().fieldErrors as Record<string, string[]>,
  };
}

function mapRpcError(error: { code?: string; message?: string }): FinanceActionResult {
  // 42501 = insufficient_privilege (raised by the owner check in the RPCs)
  if (error.code === "42501") return { ok: false, error: "forbidden" };
  // P0002 = no_data_found
  if (error.code === "P0002") return { ok: false, error: "not_found" };
  // 22xxx = data exception, 23xxx = integrity constraint violation
  if (error.code?.startsWith("22") || error.code?.startsWith("23")) {
    return { ok: false, error: "invalid_input" };
  }
  return { ok: false, error: "failed" };
}

export async function createExpenseAction(input: unknown): Promise<FinanceActionResult> {
  await requireLogisticsOwner();

  const parsed = expenseInputSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const supabase = await createClient();
  const { error } = await supabase.rpc("create_expense", {
    p_category: parsed.data.category,
    p_amount_cents: parsed.data.amountCents,
    p_date: parsed.data.date,
    p_trip_id: parsed.data.tripId,
    p_notes: parsed.data.notes,
  } as never);

  if (error) return mapRpcError(error);

  revalidatePath(FINANCE_PATH);
  return { ok: true };
}

export async function updateExpenseAction(input: unknown): Promise<FinanceActionResult> {
  await requireLogisticsOwner();

  const parsed = expenseUpdateSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const supabase = await createClient();
  const { error } = await supabase.rpc("update_expense", {
    p_id: parsed.data.id,
    p_category: parsed.data.category,
    p_amount_cents: parsed.data.amountCents,
    p_date: parsed.data.date,
    p_trip_id: parsed.data.tripId,
    p_notes: parsed.data.notes,
  } as never);

  if (error) return mapRpcError(error);

  revalidatePath(FINANCE_PATH);
  return { ok: true };
}

export async function deleteExpenseAction(input: unknown): Promise<FinanceActionResult> {
  await requireLogisticsOwner();

  const parsed = expenseDeleteSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const supabase = await createClient();
  const { error } = await supabase.rpc("delete_expense", {
    p_id: parsed.data.id,
  } as never);

  if (error) return mapRpcError(error);

  revalidatePath(FINANCE_PATH);
  return { ok: true };
}

export async function upsertBudgetAction(input: unknown): Promise<FinanceActionResult> {
  await requireLogisticsOwner();

  const parsed = budgetInputSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const supabase = await createClient();
  const { error } = await supabase.rpc("upsert_budget", {
    // Budgets are keyed by the first day of the month.
    p_month: `${parsed.data.month}-01`,
    p_category: parsed.data.category,
    p_amount_cents: parsed.data.amountCents,
  } as never);

  if (error) return mapRpcError(error);

  revalidatePath(FINANCE_PATH);
  return { ok: true };
}