"use server";

import { revalidatePath } from "next/cache";

import { createClient } from "@/lib/supabase/server";

export type BudgetActionState = {
  ok: boolean;
  error?: string;
  message?: string;
};

const FINANCE_REGISTER_PERMISSION = "finance_register";
const MAX_CATEGORY_LENGTH = 60;
const MAX_AMOUNT = 1_000_000_000;

const BUDGET_ERRORS = {
  unauthenticated: "Inicia sesión para guardar presupuestos.",
  forbidden: "No tienes permiso para crear o editar presupuestos.",
  invalidPeriod: "Selecciona un periodo válido (mes y año).",
  invalidCategory: "Escribe una categoría de hasta 60 caracteres.",
  invalidAmount: "Ingresa un monto válido mayor o igual a cero.",
  invalidId: "El presupuesto indicado no es válido.",
  generic: "No se pudo guardar el presupuesto. Inténtalo de nuevo.",
} as const;

const BUDGET_SUCCESS = "Presupuesto guardado.";

const PERIOD_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readString(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

function parseAmount(raw: string): number | null {
  if (raw === "") return null;
  const normalized = raw.replace(/[\s,]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null;
  const value = Number(normalized);
  if (!Number.isFinite(value) || value < 0 || value > MAX_AMOUNT) return null;
  return Math.round(value * 100) / 100;
}

function isPermissionError(error: { code?: string; message?: string }): boolean {
  if (error.code === "42501") return true;
  const message = (error.message ?? "").toLowerCase();
  return message.includes("forbidden") || message.includes("permission");
}

export async function setFinanceBudgetAction(
  _prevState: BudgetActionState,
  formData: FormData,
): Promise<BudgetActionState> {
  const period = readString(formData, "period");
  const category = readString(formData, "category");
  const amount = parseAmount(readString(formData, "amount"));
  const id = readString(formData, "id");

  if (!PERIOD_PATTERN.test(period)) {
    return { ok: false, error: BUDGET_ERRORS.invalidPeriod };
  }
  if (category.length === 0 || category.length > MAX_CATEGORY_LENGTH) {
    return { ok: false, error: BUDGET_ERRORS.invalidCategory };
  }
  if (amount === null) {
    return { ok: false, error: BUDGET_ERRORS.invalidAmount };
  }
  if (id !== "" && !UUID_PATTERN.test(id)) {
    return { ok: false, error: BUDGET_ERRORS.invalidId };
  }

  const supabase = await createClient();

  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) {
    return { ok: false, error: BUDGET_ERRORS.unauthenticated };
  }

  // The database is the source of truth; this check only gives a clear early error.
  const { data: allowed, error: permissionError } = await supabase.rpc(
    "has_logistics_permission",
    { p_key: FINANCE_REGISTER_PERMISSION },
  );
  if (permissionError || allowed !== true) {
    return { ok: false, error: BUDGET_ERRORS.forbidden };
  }

  const { error } = await supabase.rpc("set_finance_budget", {
    p_id: id === "" ? null : id,
    p_period: `${period}-01`,
    p_category: category,
    p_amount: amount,
  });

  if (error) {
    if (isPermissionError(error)) {
      return { ok: false, error: BUDGET_ERRORS.forbidden };
    }
    return { ok: false, error: BUDGET_ERRORS.generic };
  }

  revalidatePath("/logistica/finanzas");
  return { ok: true, message: BUDGET_SUCCESS };
}