import type { ReactNode } from "react";

/**
 * Presentation components for the Finanzas tab (owner only).
 *
 * All amounts are integer cents (MXN). Components are purely presentational:
 * data comes from the server queries in `lib/logistics/finance.ts` and all
 * user-facing text is passed in via `labels` (sourced from
 * `packages/shared/src/copy/logistics-finance.ts`).
 */

const currencyFormatter = new Intl.NumberFormat("es-MX", {
  style: "currency",
  currency: "MXN",
});

const percentFormatter = new Intl.NumberFormat("es-MX", {
  style: "percent",
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

export function formatCents(cents: number): string {
  return currencyFormatter.format(cents / 100);
}

/** `pct` is expressed in percentage points (12.5 means 12.5%). */
export function formatPercent(pct: number | null): string {
  if (pct === null || !Number.isFinite(pct)) return "—";
  return percentFormatter.format(pct / 100);
}

function amountTone(cents: number): string {
  if (cents < 0) return "text-red-600";
  return "text-foreground";
}

/* ------------------------------------------------------------------ */
/* KPI tiles                                                           */
/* ------------------------------------------------------------------ */

export type FinanceKpi = {
  key: string;
  label: string;
  valueCents: number;
  hint?: string;
};

export function FinanceKpiGrid({ items }: { items: FinanceKpi[] }) {
  return (
    <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {items.map((item) => (
        <FinanceKpiTile key={item.key} item={item} />
      ))}
    </dl>
  );
}

export function FinanceKpiTile({ item }: { item: FinanceKpi }) {
  return (
    <div className="rounded-lg border bg-card p-4 shadow-sm">
      <dt className="text-sm text-muted-foreground">{item.label}</dt>
      <dd
        className={`mt-1 text-2xl font-semibold tabular-nums ${amountTone(item.valueCents)}`}
      >
        {formatCents(item.valueCents)}
      </dd>
      {item.hint ? (
        <p className="mt-1 text-xs text-muted-foreground">{item.hint}</p>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Section wrapper                                                     */
/* ------------------------------------------------------------------ */

export function FinanceSection({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="rounded-lg border bg-card p-4 shadow-sm">
      <header className="mb-3">
        <h2 className="text-lg font-semibold">{title}</h2>
        {description ? (
          <p className="text-sm text-muted-foreground">{description}</p>
        ) : null}
      </header>
      {children}
    </section>
  );
}

function EmptyState({ message }: { message: string }) {
  return (
    <p className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
      {message}
    </p>
  );
}

/* ------------------------------------------------------------------ */
/* Trip margins table                                                  */
/* ------------------------------------------------------------------ */

export type TripMarginRow = {
  tripId: string;
  label: string;
  revenueCents: number;
  costCents: number;
  marginCents: number;
  /** Percentage points; null when revenue is zero. */
  marginPct: number | null;
};

export type TripMarginsLabels = {
  trip: string;
  revenue: string;
  cost: string;
  margin: string;
  marginPct: string;
  empty: string;
};

export function TripMarginsTable({
  rows,
  labels,
}: {
  rows: TripMarginRow[];
  labels: TripMarginsLabels;
}) {
  if (rows.length === 0) return <EmptyState message={labels.empty} />;

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b text-left text-muted-foreground">
            <th scope="col" className="py-2 pr-4 font-medium">
              {labels.trip}
            </th>
            <th scope="col" className="px-4 py-2 text-right font-medium">
              {labels.revenue}
            </th>
            <th scope="col" className="px-4 py-2 text-right font-medium">
              {labels.cost}
            </th>
            <th scope="col" className="px-4 py-2 text-right font-medium">
              {labels.margin}
            </th>
            <th scope="col" className="py-2 pl-4 text-right font-medium">
              {labels.marginPct}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.tripId} className="border-b last:border-0">
              <th scope="row" className="py-2 pr-4 text-left font-normal">
                {row.label}
              </th>
              <td className="px-4 py-2 text-right tabular-nums">
                {formatCents(row.revenueCents)}
              </td>
              <td className="px-4 py-2 text-right tabular-nums">
                {formatCents(row.costCents)}
              </td>
              <td
                className={`px-4 py-2 text-right tabular-nums ${amountTone(row.marginCents)}`}
              >
                {formatCents(row.marginCents)}
              </td>
              <td
                className={`py-2 pl-4 text-right tabular-nums ${amountTone(row.marginCents)}`}
              >
                {formatPercent(row.marginPct)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Cash flow                                                           */
/* ------------------------------------------------------------------ */

export type CashFlowRow = {
  /** Already formatted period label (e.g. "ene 2027"). */
  period: string;
  inflowCents: number;
  outflowCents: number;
  netCents: number;
};

export type CashFlowLabels = {
  period: string;
  inflow: string;
  outflow: string;
  net: string;
  empty: string;
};

export function CashFlowTable({
  rows,
  labels,
}: {
  rows: CashFlowRow[];
  labels: CashFlowLabels;
}) {
  if (rows.length === 0) return <EmptyState message={labels.empty} />;

  const maxCents = rows.reduce(
    (max, row) => Math.max(max, Math.abs(row.inflowCents), Math.abs(row.outflowCents)),
    0,
  );
  const barWidth = (cents: number): string =>
    maxCents === 0 ? "0%" : `${Math.round((Math.abs(cents) / maxCents) * 100)}%`;

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b text-left text-muted-foreground">
            <th scope="col" className="py-2 pr-4 font-medium">
              {labels.period}
            </th>
            <th scope="col" className="px-4 py-2 font-medium">
              {labels.inflow}
            </th>
            <th scope="col" className="px-4 py-2 font-medium">
              {labels.outflow}
            </th>
            <th scope="col" className="py-2 pl-4 text-right font-medium">
              {labels.net}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.period} className="border-b last:border-0">
              <th scope="row" className="py-2 pr-4 text-left font-normal">
                {row.period}
              </th>
              <td className="px-4 py-2">
                <div className="flex items-center gap-2">
                  <div className="h-2 w-24 rounded bg-muted" aria-hidden="true">
                    <div
                      className="h-2 rounded bg-emerald-500"
                      style={{ width: barWidth(row.inflowCents) }}
                    />
                  </div>
                  <span className="tabular-nums">
                    {formatCents(row.inflowCents)}
                  </span>
                </div>
              </td>
              <td className="px-4 py-2">
                <div className="flex items-center gap-2">
                  <div className="h-2 w-24 rounded bg-muted" aria-hidden="true">
                    <div
                      className="h-2 rounded bg-amber-500"
                      style={{ width: barWidth(row.outflowCents) }}
                    />
                  </div>
                  <span className="tabular-nums">
                    {formatCents(row.outflowCents)}
                  </span>
                </div>
              </td>
              <td
                className={`py-2 pl-4 text-right font-medium tabular-nums ${amountTone(row.netCents)}`}
              >
                {formatCents(row.netCents)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* UAFIR panel                                                         */
/* ------------------------------------------------------------------ */

export type UafirData = {
  revenueCents: number;
  carrierCostsCents: number;
  expensesCents: number;
  /** revenue - carrier costs - expenses (operating profit). */
  uafirCents: number;
};

export type UafirLabels = {
  revenue: string;
  carrierCosts: string;
  expenses: string;
  uafir: string;
  definition: string;
};

export function UafirPanel({
  data,
  labels,
}: {
  data: UafirData;
  labels: UafirLabels;
}) {
  const rows: Array<{ key: string; label: string; cents: number; sign: string }> = [
    { key: "revenue", label: labels.revenue, cents: data.revenueCents, sign: "" },
    {
      key: "carrierCosts",
      label: labels.carrierCosts,
      cents: data.carrierCostsCents,
      sign: "−",
    },
    { key: "expenses", label: labels.expenses, cents: data.expensesCents, sign: "−" },
  ];

  return (
    <div>
      <dl className="space-y-2 text-sm">
        {rows.map((row) => (
          <div key={row.key} className="flex items-center justify-between">
            <dt className="text-muted-foreground">{row.label}</dt>
            <dd className="tabular-nums">
              {row.sign ? `${row.sign} ` : ""}
              {formatCents(row.cents)}
            </dd>
          </div>
        ))}
        <div className="flex items-center justify-between border-t pt-2">
          <dt className="font-semibold">{labels.uafir}</dt>
          <dd
            className={`text-lg font-semibold tabular-nums ${amountTone(data.uafirCents)}`}
          >
            {formatCents(data.uafirCents)}
          </dd>
        </div>
      </dl>
      <p className="mt-3 text-xs text-muted-foreground">{labels.definition}</p>
    </div>
  );
}