import type { ReactElement } from "react";

/**
 * Presupuesto vs Real: tabla y gráfica comparativa.
 *
 * Componente de presentación puro. Los importes llegan en centavos (enteros,
 * MXN) ya calculados por las reglas de `packages/shared` (`budgetVsActual`),
 * y los textos llegan por `labels` desde `packages/shared/src/copy/logistics.ts`.
 */

export type BudgetVsActualRow = {
  key: string;
  label: string;
  budgetCents: number;
  actualCents: number;
};

export type BudgetVsActualLabels = {
  title: string;
  emptyState: string;
  columnCategory: string;
  columnBudget: string;
  columnActual: string;
  columnVariance: string;
  columnVariancePct: string;
  total: string;
  overBudget: string;
  underBudget: string;
  onBudget: string;
  legendBudget: string;
  legendActual: string;
  chartAriaLabel: string;
};

export type BudgetVsActualProps = {
  rows: BudgetVsActualRow[];
  labels: BudgetVsActualLabels;
  currency?: string;
  className?: string;
};

type Status = "over" | "under" | "on";

function statusOf(varianceCents: number): Status {
  if (varianceCents > 0) return "over";
  if (varianceCents < 0) return "under";
  return "on";
}

function variancePct(budgetCents: number, varianceCents: number): number | null {
  if (budgetCents === 0) return null;
  return (varianceCents / budgetCents) * 100;
}

function makeMoneyFormatter(currency: string): (cents: number) => string {
  const formatter = new Intl.NumberFormat("es-MX", {
    style: "currency",
    currency,
  });
  return (cents) => formatter.format(cents / 100);
}

function formatPct(value: number | null): string {
  if (value === null) return "—";
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(1)}%`;
}

const STATUS_TEXT_CLASS: Record<Status, string> = {
  over: "text-red-600",
  under: "text-green-600",
  on: "text-gray-600",
};

export function BudgetVsActual({
  rows,
  labels,
  currency = "MXN",
  className,
}: BudgetVsActualProps): ReactElement {
  const formatMoney = makeMoneyFormatter(currency);

  const statusLabel: Record<Status, string> = {
    over: labels.overBudget,
    under: labels.underBudget,
    on: labels.onBudget,
  };

  if (rows.length === 0) {
    return (
      <section className={className} aria-labelledby="budget-vs-actual-title">
        <h2 id="budget-vs-actual-title" className="text-lg font-semibold">
          {labels.title}
        </h2>
        <p className="mt-2 text-sm text-gray-500">{labels.emptyState}</p>
      </section>
    );
  }

  const totalBudget = rows.reduce((sum, row) => sum + row.budgetCents, 0);
  const totalActual = rows.reduce((sum, row) => sum + row.actualCents, 0);
  const totalVariance = totalActual - totalBudget;

  const maxValue = Math.max(
    1,
    ...rows.map((row) => Math.max(row.budgetCents, row.actualCents)),
  );
  const widthPct = (cents: number): number =>
    Math.min(100, Math.max(0, (cents / maxValue) * 100));

  return (
    <section className={className} aria-labelledby="budget-vs-actual-title">
      <h2 id="budget-vs-actual-title" className="text-lg font-semibold">
        {labels.title}
      </h2>

      <div className="mt-4 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-gray-500">
              <th scope="col" className="py-2 pr-4 font-medium">
                {labels.columnCategory}
              </th>
              <th scope="col" className="py-2 pr-4 text-right font-medium">
                {labels.columnBudget}
              </th>
              <th scope="col" className="py-2 pr-4 text-right font-medium">
                {labels.columnActual}
              </th>
              <th scope="col" className="py-2 pr-4 text-right font-medium">
                {labels.columnVariance}
              </th>
              <th scope="col" className="py-2 text-right font-medium">
                {labels.columnVariancePct}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const variance = row.actualCents - row.budgetCents;
              const status = statusOf(variance);
              return (
                <tr key={row.key} className="border-b last:border-0">
                  <th scope="row" className="py-2 pr-4 text-left font-normal">
                    {row.label}
                  </th>
                  <td className="py-2 pr-4 text-right tabular-nums">
                    {formatMoney(row.budgetCents)}
                  </td>
                  <td className="py-2 pr-4 text-right tabular-nums">
                    {formatMoney(row.actualCents)}
                  </td>
                  <td
                    className={`py-2 pr-4 text-right tabular-nums ${STATUS_TEXT_CLASS[status]}`}
                    title={statusLabel[status]}
                  >
                    {formatMoney(variance)}
                  </td>
                  <td
                    className={`py-2 text-right tabular-nums ${STATUS_TEXT_CLASS[status]}`}
                    title={statusLabel[status]}
                  >
                    {formatPct(variancePct(row.budgetCents, variance))}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="border-t font-semibold">
              <th scope="row" className="py-2 pr-4 text-left">
                {labels.total}
              </th>
              <td className="py-2 pr-4 text-right tabular-nums">
                {formatMoney(totalBudget)}
              </td>
              <td className="py-2 pr-4 text-right tabular-nums">
                {formatMoney(totalActual)}
              </td>
              <td
                className={`py-2 pr-4 text-right tabular-nums ${STATUS_TEXT_CLASS[statusOf(totalVariance)]}`}
              >
                {formatMoney(totalVariance)}
              </td>
              <td
                className={`py-2 text-right tabular-nums ${STATUS_TEXT_CLASS[statusOf(totalVariance)]}`}
              >
                {formatPct(variancePct(totalBudget, totalVariance))}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      <div className="mt-6" role="img" aria-label={labels.chartAriaLabel}>
        <ul className="space-y-3">
          {rows.map((row) => {
            const variance = row.actualCents - row.budgetCents;
            const actualColor = variance > 0 ? "bg-red-500" : "bg-green-500";
            return (
              <li key={row.key}>
                <div className="mb-1 text-xs text-gray-600">{row.label}</div>
                <div className="h-2 w-full rounded bg-gray-100">
                  <div
                    className="h-2 rounded bg-gray-400"
                    style={{ width: `${widthPct(row.budgetCents)}%` }}
                  />
                </div>
                <div className="mt-1 h-2 w-full rounded bg-gray-100">
                  <div
                    className={`h-2 rounded ${actualColor}`}
                    style={{ width: `${widthPct(row.actualCents)}%` }}
                  />
                </div>
              </li>
            );
          })}
        </ul>
        <div className="mt-3 flex gap-4 text-xs text-gray-600">
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-2 w-3 rounded bg-gray-400" />
            {labels.legendBudget}
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-2 w-3 rounded bg-green-500" />
            {labels.legendActual}
          </span>
        </div>
      </div>
    </section>
  );
}