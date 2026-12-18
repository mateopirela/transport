"use client";

import { useActionState } from "react";

/**
 * Finance forms for the Logistics "Finanzas" tab.
 *
 * Server actions and UI copy are injected by the page (copy lives in
 * `packages/shared/src/copy/logistics.ts`), so these components stay free of
 * data access and hard-coded strings.
 */

export type FinanceActionState = {
  ok: boolean;
  error?: string;
  message?: string;
} | null;

export type FinanceFormAction = (
  prev: FinanceActionState,
  formData: FormData,
) => Promise<FinanceActionState>;

export interface ExpenseTypeOption {
  value: string;
  label: string;
}

export interface FinanceFormsCopy {
  typeLabel: string;
  typePlaceholder: string;
  amountLabel: string;
  monthLabel: string;
  descriptionLabel: string;
  basisLabel: string;
  basisAccrued: string;
  basisPaid: string;
  startMonthLabel: string;
  endMonthLabel: string;
  endMonthHint?: string;
  submit: string;
  submitting: string;
  budgetLinesTitle: string;
  confidentialityNotice?: string;
}

export interface FinanceFiltersCopy {
  monthLabel: string;
  yearLabel: string;
  clientLabel: string;
  clientAll: string;
  expenseTypeLabel: string;
  expenseTypeAll: string;
  apply: string;
  reset: string;
}

const inputClass =
  "w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm shadow-sm focus:border-gray-500 focus:outline-none focus:ring-1 focus:ring-gray-500 disabled:opacity-60";
const labelClass = "mb-1 block text-sm font-medium text-gray-700";
const buttonClass =
  "inline-flex items-center justify-center rounded-md bg-gray-900 px-4 py-2 text-sm font-medium text-white hover:bg-gray-800 disabled:opacity-60";

function Field({
  id,
  label,
  hint,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label htmlFor={id} className={labelClass}>
        {label}
      </label>
      {children}
      {hint ? <p className="mt-1 text-xs text-gray-500">{hint}</p> : null}
    </div>
  );
}

function FormStatus({ state }: { state: FinanceActionState }) {
  if (!state) return null;
  if (state.ok) {
    return state.message ? (
      <p role="status" className="text-sm text-green-700">
        {state.message}
      </p>
    ) : null;
  }
  return state.error ? (
    <p role="alert" className="text-sm text-red-700">
      {state.error}
    </p>
  ) : null;
}

function TypeSelect({
  id,
  name,
  options,
  placeholder,
  required,
}: {
  id: string;
  name: string;
  options: ExpenseTypeOption[];
  placeholder: string;
  required?: boolean;
}) {
  return (
    <select id={id} name={name} required={required} defaultValue="" className={inputClass}>
      <option value="" disabled>
        {placeholder}
      </option>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

/* ------------------------------------------------------------------ */
/* Expense                                                             */
/* ------------------------------------------------------------------ */

export function ExpenseForm({
  action,
  expenseTypes,
  copy,
  defaultMonth,
}: {
  action: FinanceFormAction;
  expenseTypes: ExpenseTypeOption[];
  copy: FinanceFormsCopy;
  /** `YYYY-MM` */
  defaultMonth?: string;
}) {
  const [state, formAction, pending] = useActionState(action, null);

  return (
    <form action={formAction} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="expense-type" label={copy.typeLabel}>
          <TypeSelect
            id="expense-type"
            name="type"
            options={expenseTypes}
            placeholder={copy.typePlaceholder}
            required
          />
        </Field>
        <Field id="expense-amount" label={copy.amountLabel}>
          <input
            id="expense-amount"
            name="amount"
            type="number"
            inputMode="decimal"
            min="0"
            step="0.01"
            required
            className={inputClass}
          />
        </Field>
        <Field id="expense-month" label={copy.monthLabel}>
          <input
            id="expense-month"
            name="month"
            type="month"
            required
            defaultValue={defaultMonth}
            className={inputClass}
          />
        </Field>
        <Field id="expense-basis" label={copy.basisLabel}>
          <select
            id="expense-basis"
            name="status"
            defaultValue="accrued"
            className={inputClass}
          >
            <option value="accrued">{copy.basisAccrued}</option>
            <option value="paid">{copy.basisPaid}</option>
          </select>
        </Field>
      </div>
      <Field id="expense-description" label={copy.descriptionLabel}>
        <input
          id="expense-description"
          name="description"
          type="text"
          maxLength={200}
          className={inputClass}
        />
      </Field>
      <div className="flex items-center gap-4">
        <button type="submit" disabled={pending} className={buttonClass}>
          {pending ? copy.submitting : copy.submit}
        </button>
        <FormStatus state={state} />
      </div>
    </form>
  );
}

/* ------------------------------------------------------------------ */
/* Recurring (fixed) cost                                              */
/* ------------------------------------------------------------------ */

export function RecurringCostForm({
  action,
  expenseTypes,
  copy,
  defaultMonth,
}: {
  action: FinanceFormAction;
  expenseTypes: ExpenseTypeOption[];
  copy: FinanceFormsCopy;
  /** `YYYY-MM` */
  defaultMonth?: string;
}) {
  const [state, formAction, pending] = useActionState(action, null);

  return (
    <form action={formAction} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="recurring-type" label={copy.typeLabel}>
          <TypeSelect
            id="recurring-type"
            name="type"
            options={expenseTypes}
            placeholder={copy.typePlaceholder}
            required
          />
        </Field>
        <Field id="recurring-amount" label={copy.amountLabel}>
          <input
            id="recurring-amount"
            name="amount"
            type="number"
            inputMode="decimal"
            min="0"
            step="0.01"
            required
            className={inputClass}
          />
        </Field>
        <Field id="recurring-start" label={copy.startMonthLabel}>
          <input
            id="recurring-start"
            name="start_month"
            type="month"
            required
            defaultValue={defaultMonth}
            className={inputClass}
          />
        </Field>
        <Field id="recurring-end" label={copy.endMonthLabel} hint={copy.endMonthHint}>
          <input id="recurring-end" name="end_month" type="month" className={inputClass} />
        </Field>
      </div>
      <Field id="recurring-description" label={copy.descriptionLabel}>
        <input
          id="recurring-description"
          name="description"
          type="text"
          maxLength={200}
          className={inputClass}
        />
      </Field>
      <div className="flex items-center gap-4">
        <button type="submit" disabled={pending} className={buttonClass}>
          {pending ? copy.submitting : copy.submit}
        </button>
        <FormStatus state={state} />
      </div>
    </form>
  );
}

/* ------------------------------------------------------------------ */
/* Budget                                                              */
/* ------------------------------------------------------------------ */

export function BudgetForm({
  action,
  expenseTypes,
  copy,
  defaultMonth,
  /** Existing amounts keyed by expense type, as decimal strings. */
  initialLines,
}: {
  action: FinanceFormAction;
  expenseTypes: ExpenseTypeOption[];
  copy: FinanceFormsCopy;
  /** `YYYY-MM` */
  defaultMonth?: string;
  initialLines?: Record<string, string>;
}) {
  const [state, formAction, pending] = useActionState(action, null);

  return (
    <form action={formAction} className="space-y-4">
      <div className="max-w-xs">
        <Field id="budget-month" label={copy.monthLabel}>
          <input
            id="budget-month"
            name="month"
            type="month"
            required
            defaultValue={defaultMonth}
            className={inputClass}
          />
        </Field>
      </div>
      <fieldset className="space-y-3">
        <legend className="text-sm font-semibold text-gray-900">{copy.budgetLinesTitle}</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          {expenseTypes.map((t) => {
            const id = `budget-line-${t.value}`;
            return (
              <Field key={t.value} id={id} label={t.label}>
                <input
                  id={id}
                  name={`line:${t.value}`}
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="0.01"
                  defaultValue={initialLines?.[t.value] ?? ""}
                  className={inputClass}
                />
              </Field>
            );
          })}
        </div>
      </fieldset>
      {copy.confidentialityNotice ? (
        <p className="text-xs text-gray-500">{copy.confidentialityNotice}</p>
      ) : null}
      <div className="flex items-center gap-4">
        <button type="submit" disabled={pending} className={buttonClass}>
          {pending ? copy.submitting : copy.submit}
        </button>
        <FormStatus state={state} />
      </div>
    </form>
  );
}

/* ------------------------------------------------------------------ */
/* Filters (plain GET form: state lives in the URL)                    */
/* ------------------------------------------------------------------ */

export function FinanceFilters({
  copy,
  expenseTypes,
  clients,
  years,
  values,
  resetHref = "?",
}: {
  copy: FinanceFiltersCopy;
  expenseTypes: ExpenseTypeOption[];
  clients: { id: string; name: string }[];
  years: number[];
  values: {
    month?: string;
    year?: string;
    client?: string;
    expenseType?: string;
  };
  resetHref?: string;
}) {
  return (
    <form method="get" className="flex flex-wrap items-end gap-4">
      <div>
        <label htmlFor="filter-month" className={labelClass}>
          {copy.monthLabel}
        </label>
        <input
          id="filter-month"
          name="month"
          type="month"
          defaultValue={values.month ?? ""}
          className={inputClass}
        />
      </div>
      <div>
        <label htmlFor="filter-year" className={labelClass}>
          {copy.yearLabel}
        </label>
        <select
          id="filter-year"
          name="year"
          defaultValue={values.year ?? ""}
          className={inputClass}
        >
          <option value="" />
          {years.map((y) => (
            <option key={y} value={String(y)}>
              {y}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor="filter-client" className={labelClass}>
          {copy.clientLabel}
        </label>
        <select
          id="filter-client"
          name="client"
          defaultValue={values.client ?? ""}
          className={inputClass}
        >
          <option value="">{copy.clientAll}</option>
          {clients.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor="filter-expense-type" className={labelClass}>
          {copy.expenseTypeLabel}
        </label>
        <select
          id="filter-expense-type"
          name="expense_type"
          defaultValue={values.expenseType ?? ""}
          className={inputClass}
        >
          <option value="">{copy.expenseTypeAll}</option>
          {expenseTypes.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </select>
      </div>
      <div className="flex items-center gap-3">
        <button type="submit" className={buttonClass}>
          {copy.apply}
        </button>
        <a href={resetHref} className="text-sm text-gray-600 underline">
          {copy.reset}
        </a>
      </div>
    </form>
  );
}