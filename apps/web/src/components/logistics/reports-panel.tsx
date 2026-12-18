import type { ReactElement } from "react";

export type ReportGroupBy = "client" | "carrier" | "route" | "trip";

export interface ReportRow {
  key: string;
  label: string;
  trips: number;
  delivered: number;
  cancelled: number;
  revenueCents: number;
  costCents: number;
  profitCents: number;
}

export interface ReportsPanelLabels {
  title: string;
  from: string;
  to: string;
  groupBy: string;
  groupOptions: Record<ReportGroupBy, string>;
  apply: string;
  statsTrips: string;
  statsDelivered: string;
  statsCancelled: string;
  statsProfit: string;
  columnGroup: string;
  columnTrips: string;
  columnDelivered: string;
  columnCancelled: string;
  columnRevenue: string;
  columnCost: string;
  columnProfit: string;
  columnMargin: string;
  totals: string;
  empty: string;
}

export interface ReportsPanelProps {
  rows: ReportRow[];
  groupBy: ReportGroupBy;
  /** ISO date (YYYY-MM-DD) or empty string. */
  from: string;
  /** ISO date (YYYY-MM-DD) or empty string. */
  to: string;
  labels: ReportsPanelLabels;
  /** Extra query params preserved when the filter form is submitted. */
  hiddenParams?: Record<string, string>;
}

const GROUP_ORDER: ReportGroupBy[] = ["client", "carrier", "route", "trip"];

const currencyFormatter = new Intl.NumberFormat("es-MX", {
  style: "currency",
  currency: "MXN",
});

const percentFormatter = new Intl.NumberFormat("es-MX", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

function formatCents(cents: number): string {
  return currencyFormatter.format(cents / 100);
}

function marginPercent(profitCents: number, revenueCents: number): string {
  if (revenueCents <= 0) {
    return "—";
  }
  return `${percentFormatter.format((profitCents / revenueCents) * 100)}%`;
}

export function ReportsPanel({
  rows,
  groupBy,
  from,
  to,
  labels,
  hiddenParams,
}: ReportsPanelProps): ReactElement {
  const totals = rows.reduce(
    (acc, row) => ({
      trips: acc.trips + row.trips,
      delivered: acc.delivered + row.delivered,
      cancelled: acc.cancelled + row.cancelled,
      revenueCents: acc.revenueCents + row.revenueCents,
      costCents: acc.costCents + row.costCents,
      profitCents: acc.profitCents + row.profitCents,
    }),
    {
      trips: 0,
      delivered: 0,
      cancelled: 0,
      revenueCents: 0,
      costCents: 0,
      profitCents: 0,
    },
  );

  const stats: { label: string; value: string }[] = [
    { label: labels.statsTrips, value: String(totals.trips) },
    { label: labels.statsDelivered, value: String(totals.delivered) },
    { label: labels.statsCancelled, value: String(totals.cancelled) },
    { label: labels.statsProfit, value: formatCents(totals.profitCents) },
  ];

  return (
    <section aria-labelledby="reports-panel-title" className="space-y-4">
      <h2 id="reports-panel-title" className="text-lg font-semibold">
        {labels.title}
      </h2>

      <form method="get" className="flex flex-wrap items-end gap-3">
        {Object.entries(hiddenParams ?? {}).map(([name, value]) => (
          <input key={name} type="hidden" name={name} value={value} />
        ))}
        <label className="flex flex-col gap-1 text-sm">
          <span>{labels.from}</span>
          <input
            type="date"
            name="from"
            defaultValue={from}
            className="rounded border px-2 py-1"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span>{labels.to}</span>
          <input
            type="date"
            name="to"
            defaultValue={to}
            className="rounded border px-2 py-1"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span>{labels.groupBy}</span>
          <select
            name="groupBy"
            defaultValue={groupBy}
            className="rounded border px-2 py-1"
          >
            {GROUP_ORDER.map((option) => (
              <option key={option} value={option}>
                {labels.groupOptions[option]}
              </option>
            ))}
          </select>
        </label>
        <button
          type="submit"
          className="rounded bg-black px-3 py-1.5 text-sm text-white"
        >
          {labels.apply}
        </button>
      </form>

      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {stats.map((stat) => (
          <div key={stat.label} className="rounded border p-3">
            <dt className="text-xs text-gray-500">{stat.label}</dt>
            <dd className="text-xl font-semibold">{stat.value}</dd>
          </div>
        ))}
      </dl>

      {rows.length === 0 ? (
        <p className="text-sm text-gray-500">{labels.empty}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b">
                <th scope="col" className="py-2 pr-3">
                  {labels.columnGroup}
                </th>
                <th scope="col" className="py-2 pr-3 text-right">
                  {labels.columnTrips}
                </th>
                <th scope="col" className="py-2 pr-3 text-right">
                  {labels.columnDelivered}
                </th>
                <th scope="col" className="py-2 pr-3 text-right">
                  {labels.columnCancelled}
                </th>
                <th scope="col" className="py-2 pr-3 text-right">
                  {labels.columnRevenue}
                </th>
                <th scope="col" className="py-2 pr-3 text-right">
                  {labels.columnCost}
                </th>
                <th scope="col" className="py-2 pr-3 text-right">
                  {labels.columnProfit}
                </th>
                <th scope="col" className="py-2 text-right">
                  {labels.columnMargin}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key} className="border-b">
                  <td className="py-2 pr-3">{row.label}</td>
                  <td className="py-2 pr-3 text-right">{row.trips}</td>
                  <td className="py-2 pr-3 text-right">{row.delivered}</td>
                  <td className="py-2 pr-3 text-right">{row.cancelled}</td>
                  <td className="py-2 pr-3 text-right">
                    {formatCents(row.revenueCents)}
                  </td>
                  <td className="py-2 pr-3 text-right">
                    {formatCents(row.costCents)}
                  </td>
                  <td className="py-2 pr-3 text-right">
                    {formatCents(row.profitCents)}
                  </td>
                  <td className="py-2 text-right">
                    {marginPercent(row.profitCents, row.revenueCents)}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="font-semibold">
                <th scope="row" className="py-2 pr-3">
                  {labels.totals}
                </th>
                <td className="py-2 pr-3 text-right">{totals.trips}</td>
                <td className="py-2 pr-3 text-right">{totals.delivered}</td>
                <td className="py-2 pr-3 text-right">{totals.cancelled}</td>
                <td className="py-2 pr-3 text-right">
                  {formatCents(totals.revenueCents)}
                </td>
                <td className="py-2 pr-3 text-right">
                  {formatCents(totals.costCents)}
                </td>
                <td className="py-2 pr-3 text-right">
                  {formatCents(totals.profitCents)}
                </td>
                <td className="py-2 text-right">
                  {marginPercent(totals.profitCents, totals.revenueCents)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </section>
  );
}