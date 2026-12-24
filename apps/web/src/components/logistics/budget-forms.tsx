"use client";

import { useActionState } from "react";

import { saveBudgetAction } from "@/lib/logistics/budget-actions";
import { logisticsFinanceCopy } from "@transport/shared";

const copy = logisticsFinanceCopy.budgets;

export interface BudgetRowView {
  id: string;
  /** Period in YYYY-MM format. */
  period: string;
  category: string;
  categoryLabel?: string;
  budgeted: number;
  actual: number;
  /** actual - budgeted. Positive means over budget. */
  deviation: number;
  /** actual / budgeted as a percentage, null when budgeted is 0. */
  executionPct: number | null;
}

export interface BudgetUafirView {
  income: number;
  expenses: number;
  margin: number;
  uafir: number;
}

export interface BudgetCategoryOption {
  value: string;
  label: string;
}

interface BudgetFormState {
  ok?: boolean;
  error?: string;
  message?: string;
}

const money = new Intl.NumberFormat("es-MX", {
  style: "currency",
  currency: "MXN",
});

function formatMoney(value: number): string {
  return money.format(value);
}

function formatPct(value: number | null): string {
  if (value === null) return "—";
  return `${value.toFixed(1)}%`;
}

function deviationClass(deviation: number): string {
  if (deviation > 0) return "text-red-700";
  if (deviation < 0) return "text-green-700";
  return "text-gray-700";
}

export function BudgetForm({
  categories,
  defaultPeriod,
}: {
  categories: BudgetCategoryOption[];
  defaultPeriod?: string;
}) {
  const [state, formAction, pending] = useActionState<
    BudgetFormState | null,
    FormData
  >(
    async (prev, formData) =>
      (await saveBudgetAction(prev, formData)) as BudgetFormState,
    null,
  );

  return (
    <form
      action={formAction}
      className="grid gap-4 rounded-lg border border-gray-200 bg-white p-4 sm:grid-cols-4"
    >
      <div className="flex flex-col gap-1">
        <label htmlFor="budget-period" className="text-sm font-medium">
          {copy.periodLabel}
        </label>
        <input
          id="budget-period"
          name="period"
          type="month"
          required
          defaultValue={defaultPeriod}
          className="rounded border border-gray-300 px-3 py-2 text-sm"
        />
      </div>

      <div className="flex flex-col gap-1">
        <label htmlFor="budget-category" className="text-sm font-medium">
          {copy.categoryLabel}
        </label>
        <select
          id="budget-category"
          name="category"
          required
          defaultValue=""
          className="rounded border border-gray-300 px-3 py-2 text-sm"
        >
          <option value="" disabled>
            {copy.categoryPlaceholder}
          </option>
          {categories.map((category) => (
            <option key={category.value} value={category.value}>
              {category.label}
            </option>
          ))}
        </select>
      </div>

      <div className="flex flex-col gap-1">
        <label htmlFor="budget-amount" className="text-sm font-medium">
          {copy.amountLabel}
        </label>
        <input
          id="budget-amount"
          name="amount"
          type="number"
          inputMode="decimal"
          min="0"
          step="0.01"
          required
          className="rounded border border-gray-300 px-3 py-2 text-sm"
        />
      </div>

      <div className="flex items-end">
        <button
          type="submit"
          disabled={pending}
          className="w-full rounded bg-black px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          {pending ? copy.saving : copy.save}
        </button>
      </div>

      {state?.error ? (
        <p role="alert" className="text-sm text-red-700 sm:col-span-4">
          {state.error}
        </p>
      ) : null}
      {state?.ok && state.message ? (
        <p role="status" className="text-sm text-green-700 sm:col-span-4">
          {state.message}
        </p>
      ) : null}
    </form>
  );
}

export function UafirSummary({ summary }: { summary: BudgetUafirView }) {
  const items: Array<{ label: string; value: number }> = [
    { label: copy.incomeLabel, value: summary.income },
    { label: copy.expensesLabel, value: summary.expenses },
    { label: copy.marginLabel, value: summary.margin },
    { label: copy.uafirLabel, value: summary.uafir },
  ];

  return (
    <dl className="grid gap-4 sm:grid-cols-4">
      {items.map((item) => (
        <div
          key={item.label}
          className="rounded-lg border border-gray-200 bg-white p-4"
        >
          <dt className="text-sm text-gray-600">{item.label}</dt>
          <dd
            className={`text-xl font-semibold ${
              item.value < 0 ? "text-red-700" : "text-gray-900"
            }`}
          >
            {formatMoney(item.value)}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function BudgetTable({ rows }: { rows: BudgetRowView[] }) {
  if (rows.length === 0) {
    return <p className="text-sm text-gray-600">{copy.empty}</p>;
  }

  return (
    <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white">
      <table className="min-w-full text-left text-sm">
        <thead className="bg-gray-50 text-xs uppercase text-gray-600">
          <tr>
            <th scope="col" className="px-3 py-2">
              {copy.periodLabel}
            </th>
            <th scope="col" className="px-3 py-2">
              {copy.categoryLabel}
            </th>
            <th scope="col" className="px-3 py-2 text-right">
              {copy.budgetedLabel}
            </th>
            <th scope="col" className="px-3 py-2 text-right">
              {copy.actualLabel}
            </th>
            <th scope="col" className="px-3 py-2 text-right">
              {copy.deviationLabel}
            </th>
            <th scope="col" className="px-3 py-2 text-right">
              {copy.executionLabel}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-t border-gray-100">
              <td className="px-3 py-2">{row.period}</td>
              <td className="px-3 py-2">{row.categoryLabel ?? row.category}</td>
              <td className="px-3 py-2 text-right">
                {formatMoney(row.budgeted)}
              </td>
              <td className="px-3 py-2 text-right">
                {formatMoney(row.actual)}
              </td>
              <td
                className={`px-3 py-2 text-right ${deviationClass(row.deviation)}`}
              >
                {formatMoney(row.deviation)}
              </td>
              <td className="px-3 py-2 text-right">
                {formatPct(row.executionPct)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function BudgetSection({
  rows,
  summary,
  categories,
  canEdit,
  defaultPeriod,
}: {
  rows: BudgetRowView[];
  summary: BudgetUafirView;
  categories: BudgetCategoryOption[];
  canEdit: boolean;
  defaultPeriod?: string;
}) {
  return (
    <section className="flex flex-col gap-4" aria-labelledby="budgets-title">
      <h2 id="budgets-title" className="text-lg font-semibold">
        {copy.title}
      </h2>
      <UafirSummary summary={summary} />
      {canEdit ? (
        <BudgetForm categories={categories} defaultPeriod={defaultPeriod} />
      ) : null}
      <BudgetTable rows={rows} />
    </section>
  );
}