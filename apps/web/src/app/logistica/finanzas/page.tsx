import Link from "next/link";
import { copy } from "@transport/shared";
import type { AgingBucket } from "@transport/shared";

import { BudgetVsActual } from "@/components/logistics/budget-vs-actual";
import {
  BudgetForm,
  ExpenseForm,
  FinanceFilters,
  RecurringCostForm,
} from "@/components/logistics/finance-forms";
import { requireLogisticsPermission } from "@/lib/logistics/context";
import {
  loadFinanceDashboard,
  parseFinanceFilters,
  type FinanceFilterParams,
} from "@/lib/logistics/finance";

export const dynamic = "force-dynamic";

type PageProps = {
  searchParams: Promise<FinanceFilterParams>;
};

// Amounts come from the finance layer as integer centavos (MXN).
const currency = new Intl.NumberFormat("es-MX", {
  style: "currency",
  currency: "MXN",
});

function mxn(cents: number): string {
  return currency.format(cents / 100);
}

function Kpi({
  label,
  value,
  hint,
  tone = "default",
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: "default" | "positive" | "negative";
}) {
  const toneClass =
    tone === "positive"
      ? "text-emerald-700"
      : tone === "negative"
        ? "text-red-700"
        : "text-slate-900";
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
      <p className="text-sm text-slate-600">{label}</p>
      <p className={`mt-1 text-2xl font-semibold ${toneClass}`}>{value}</p>
      {hint ? <p className="mt-1 text-xs text-slate-500">{hint}</p> : null}
    </div>
  );
}

function AgingTable({
  title,
  buckets,
  emptyLabel,
}: {
  title: string;
  buckets: AgingBucket[];
  emptyLabel: string;
}) {
  const total = buckets.reduce((acc, bucket) => acc + bucket.amount, 0);
  return (
    <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
      <h3 className="text-base font-semibold text-slate-900">{title}</h3>
      {total === 0 ? (
        <p className="mt-3 text-sm text-slate-500">{emptyLabel}</p>
      ) : (
        <table className="mt-3 w-full text-sm">
          <tbody>
            {buckets.map((bucket) => (
              <tr key={bucket.label} className="border-t border-slate-100">
                <td className="py-2 text-slate-600">{bucket.label}</td>
                <td className="py-2 text-right tabular-nums">{mxn(bucket.amount)}</td>
              </tr>
            ))}
            <tr className="border-t border-slate-300 font-semibold">
              <td className="py-2">Total</td>
              <td className="py-2 text-right tabular-nums">{mxn(total)}</td>
            </tr>
          </tbody>
        </table>
      )}
    </section>
  );
}

export default async function FinanzasPage({ searchParams }: PageProps) {
  await requireLogisticsPermission("finance");

  const t = copy.logistics.finance;
  const filters = parseFinanceFilters(await searchParams);

  let dashboard: Awaited<ReturnType<typeof loadFinanceDashboard>> | null = null;
  let loadError = false;
  try {
    dashboard = await loadFinanceDashboard(filters);
  } catch {
    loadError = true;
  }

  const exportQuery = new URLSearchParams();
  if (filters.month) exportQuery.set("month", filters.month);
  if (filters.year) exportQuery.set("year", String(filters.year));
  if (filters.clientId) exportQuery.set("clientId", filters.clientId);
  if (filters.expenseType) exportQuery.set("expenseType", filters.expenseType);
  const exportHref = `/logistica/finanzas/reporte${
    exportQuery.size > 0 ? `?${exportQuery.toString()}` : ""
  }`;

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">{t.title}</h1>
          <p className="mt-1 text-sm text-slate-600">{t.confidentialNotice}</p>
        </div>
        <Link
          href={exportHref}
          prefetch={false}
          className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50"
        >
          {t.exportExcel}
        </Link>
      </header>

      <FinanceFilters filters={filters} />

      {loadError || !dashboard ? (
        <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          {t.loadError}
        </p>
      ) : (
        <>
          <section aria-labelledby="finance-kpis" className="space-y-3">
            <h2 id="finance-kpis" className="text-lg font-semibold text-slate-900">
              {t.accrualSectionTitle}
            </h2>
            <p className="text-sm text-slate-600">{t.accrualSectionHint}</p>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Kpi label={t.kpi.invoicedRevenue} value={mxn(dashboard.summary.invoicedRevenue)} />
              <Kpi label={t.kpi.directCosts} value={mxn(dashboard.summary.directCosts)} />
              <Kpi
                label={t.kpi.grossMargin}
                value={mxn(dashboard.summary.grossMargin)}
                tone={dashboard.summary.grossMargin >= 0 ? "positive" : "negative"}
              />
              <Kpi
                label={t.kpi.ebitMonth}
                value={mxn(dashboard.summary.ebitMonth)}
                hint={`${t.kpi.ebitYtd}: ${mxn(dashboard.summary.ebitYtd)}`}
                tone={dashboard.summary.ebitMonth >= 0 ? "positive" : "negative"}
              />
            </div>
          </section>

          <section aria-labelledby="finance-cash" className="space-y-3">
            <h2 id="finance-cash" className="text-lg font-semibold text-slate-900">
              {t.cashSectionTitle}
            </h2>
            <p className="text-sm text-slate-600">{t.cashSectionHint}</p>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Kpi label={t.kpi.cashIn} value={mxn(dashboard.summary.cashIn)} />
              <Kpi label={t.kpi.cashOut} value={mxn(dashboard.summary.cashOut)} />
              <Kpi
                label={t.kpi.netCash}
                value={mxn(dashboard.summary.netCash)}
                tone={dashboard.summary.netCash >= 0 ? "positive" : "negative"}
              />
              <Kpi
                label={t.kpi.overdue}
                value={mxn(dashboard.summary.overdueReceivables + dashboard.summary.overduePayables)}
                hint={`${t.kpi.receivables}: ${mxn(dashboard.summary.overdueReceivables)} · ${t.kpi.payables}: ${mxn(dashboard.summary.overduePayables)}`}
                tone={
                  dashboard.summary.overdueReceivables + dashboard.summary.overduePayables > 0
                    ? "negative"
                    : "default"
                }
              />
            </div>

            <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white shadow-sm">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-left text-slate-600">
                  <tr>
                    <th className="px-4 py-2 font-medium">{t.cashFlowTable.month}</th>
                    <th className="px-4 py-2 text-right font-medium">{t.cashFlowTable.inflow}</th>
                    <th className="px-4 py-2 text-right font-medium">{t.cashFlowTable.outflow}</th>
                    <th className="px-4 py-2 text-right font-medium">{t.cashFlowTable.net}</th>
                    <th className="px-4 py-2 text-right font-medium">{t.cashFlowTable.accrualProfit}</th>
                    <th className="px-4 py-2 text-right font-medium">{t.cashFlowTable.difference}</th>
                  </tr>
                </thead>
                <tbody>
                  {dashboard.cashFlow.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                        {t.empty}
                      </td>
                    </tr>
                  ) : (
                    dashboard.cashFlow.map((row) => (
                      <tr key={row.month} className="border-t border-slate-100">
                        <td className="px-4 py-2">{row.month}</td>
                        <td className="px-4 py-2 text-right tabular-nums">{mxn(row.inflow)}</td>
                        <td className="px-4 py-2 text-right tabular-nums">{mxn(row.outflow)}</td>
                        <td className="px-4 py-2 text-right tabular-nums">{mxn(row.net)}</td>
                        <td className="px-4 py-2 text-right tabular-nums">{mxn(row.accrualProfit)}</td>
                        <td className="px-4 py-2 text-right tabular-nums">
                          {mxn(row.accrualProfit - row.net)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <section aria-labelledby="finance-aging" className="space-y-3">
            <h2 id="finance-aging" className="text-lg font-semibold text-slate-900">
              {t.agingSectionTitle}
            </h2>
            <div className="grid gap-4 md:grid-cols-2">
              <AgingTable
                title={`${t.kpi.receivables} (CxC)`}
                buckets={dashboard.summary.receivablesAging}
                emptyLabel={t.empty}
              />
              <AgingTable
                title={`${t.kpi.payables} (CxP)`}
                buckets={dashboard.summary.payablesAging}
                emptyLabel={t.empty}
              />
            </div>
          </section>

          <section aria-labelledby="finance-budget" className="space-y-3">
            <h2 id="finance-budget" className="text-lg font-semibold text-slate-900">
              {t.budgetVsActualTitle}
            </h2>
            <BudgetVsActual rows={dashboard.budgetRows} month={filters.month} />
          </section>

          <section aria-labelledby="finance-trips" className="space-y-3">
            <h2 id="finance-trips" className="text-lg font-semibold text-slate-900">
              {t.tripProfitabilityTitle}
            </h2>
            <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white shadow-sm">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-left text-slate-600">
                  <tr>
                    <th className="px-4 py-2 font-medium">{t.tripTable.trip}</th>
                    <th className="px-4 py-2 font-medium">{t.tripTable.client}</th>
                    <th className="px-4 py-2 text-right font-medium">{t.tripTable.revenue}</th>
                    <th className="px-4 py-2 text-right font-medium">{t.tripTable.cost}</th>
                    <th className="px-4 py-2 text-right font-medium">{t.tripTable.margin}</th>
                    <th className="px-4 py-2 text-right font-medium">{t.tripTable.marginPct}</th>
                    <th className="px-4 py-2 font-medium">{t.tripTable.collection}</th>
                  </tr>
                </thead>
                <tbody>
                  {dashboard.trips.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-6 text-center text-slate-500">
                        {t.empty}
                      </td>
                    </tr>
                  ) : (
                    dashboard.trips.map((trip) => (
                      <tr key={trip.tripId} className="border-t border-slate-100">
                        <td className="px-4 py-2">
                          <Link
                            href={`/logistica/viajes?trip=${trip.tripId}`}
                            className="text-blue-700 hover:underline"
                          >
                            {trip.reference}
                          </Link>
                        </td>
                        <td className="px-4 py-2">{trip.clientName}</td>
                        <td className="px-4 py-2 text-right tabular-nums">{mxn(trip.revenue)}</td>
                        <td className="px-4 py-2 text-right tabular-nums">{mxn(trip.directCost)}</td>
                        <td
                          className={`px-4 py-2 text-right tabular-nums ${
                            trip.margin < 0 ? "text-red-700" : ""
                          }`}
                        >
                          {mxn(trip.margin)}
                        </td>
                        <td className="px-4 py-2 text-right tabular-nums">
                          {trip.marginPct === null ? "—" : `${trip.marginPct.toFixed(1)}%`}
                        </td>
                        <td className="px-4 py-2">
                          {trip.collected ? t.tripTable.collected : t.tripTable.notCollected}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      <section aria-labelledby="finance-forms" className="space-y-3">
        <h2 id="finance-forms" className="text-lg font-semibold text-slate-900">
          {t.formsTitle}
        </h2>
        <div className="grid gap-4 lg:grid-cols-3">
          <ExpenseForm defaultMonth={filters.month} />
          <RecurringCostForm />
          <BudgetForm defaultMonth={filters.month} />
        </div>
      </section>
    </div>
  );
}