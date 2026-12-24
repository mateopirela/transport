import Link from 'next/link';
import {
  computeMarginPercent,
  computeTripProfit,
  settlements as copy,
} from '@transport/shared';

export type TripProfitRow = {
  tripId: string;
  label: string;
  incomeCents: number;
  expensesCents: number;
  settlementStatus: 'draft' | 'issued' | 'paid' | null;
};

type TripProfitTableProps = {
  rows: TripProfitRow[];
};

const currencyFormatter = new Intl.NumberFormat('es-MX', {
  style: 'currency',
  currency: 'MXN',
});

function formatCents(cents: number): string {
  return currencyFormatter.format(cents / 100);
}

function formatMargin(margin: number | null): string {
  if (margin === null || Number.isNaN(margin)) return '—';
  return `${margin.toFixed(1)}%`;
}

function profitClass(profitCents: number): string {
  if (profitCents < 0) return 'text-red-600';
  if (profitCents > 0) return 'text-green-700';
  return 'text-gray-700';
}

export function TripProfitTable({ rows }: TripProfitTableProps) {
  if (rows.length === 0) {
    return (
      <p className="text-sm text-gray-600" data-testid="trip-profit-empty">
        {copy.tripProfit.empty}
      </p>
    );
  }

  const computed = rows.map((row) => {
    const profitCents = computeTripProfit(row.incomeCents, row.expensesCents);
    return {
      ...row,
      profitCents,
      margin: computeMarginPercent(profitCents, row.incomeCents),
    };
  });

  const totalIncome = computed.reduce((sum, r) => sum + r.incomeCents, 0);
  const totalExpenses = computed.reduce((sum, r) => sum + r.expensesCents, 0);
  const totalProfit = computeTripProfit(totalIncome, totalExpenses);
  const totalMargin = computeMarginPercent(totalProfit, totalIncome);

  return (
    <div className="overflow-x-auto">
      <table className="min-w-full text-left text-sm" data-testid="trip-profit-table">
        <thead className="border-b text-xs uppercase text-gray-500">
          <tr>
            <th scope="col" className="px-3 py-2">
              {copy.tripProfit.columns.trip}
            </th>
            <th scope="col" className="px-3 py-2 text-right">
              {copy.tripProfit.columns.income}
            </th>
            <th scope="col" className="px-3 py-2 text-right">
              {copy.tripProfit.columns.expenses}
            </th>
            <th scope="col" className="px-3 py-2 text-right">
              {copy.tripProfit.columns.profit}
            </th>
            <th scope="col" className="px-3 py-2 text-right">
              {copy.tripProfit.columns.margin}
            </th>
            <th scope="col" className="px-3 py-2">
              {copy.tripProfit.columns.status}
            </th>
          </tr>
        </thead>
        <tbody>
          {computed.map((row) => (
            <tr key={row.tripId} className="border-b">
              <td className="px-3 py-2">
                <Link
                  href={`/transportista/viajes/${row.tripId}`}
                  className="text-blue-700 hover:underline"
                >
                  {row.label}
                </Link>
              </td>
              <td className="px-3 py-2 text-right tabular-nums">{formatCents(row.incomeCents)}</td>
              <td className="px-3 py-2 text-right tabular-nums">
                {formatCents(row.expensesCents)}
              </td>
              <td
                className={`px-3 py-2 text-right font-medium tabular-nums ${profitClass(row.profitCents)}`}
              >
                {formatCents(row.profitCents)}
              </td>
              <td className="px-3 py-2 text-right tabular-nums">{formatMargin(row.margin)}</td>
              <td className="px-3 py-2">
                {row.settlementStatus
                  ? copy.status[row.settlementStatus]
                  : copy.tripProfit.noSettlement}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="font-semibold">
            <th scope="row" className="px-3 py-2">
              {copy.tripProfit.periodTotal}
            </th>
            <td className="px-3 py-2 text-right tabular-nums">{formatCents(totalIncome)}</td>
            <td className="px-3 py-2 text-right tabular-nums">{formatCents(totalExpenses)}</td>
            <td className={`px-3 py-2 text-right tabular-nums ${profitClass(totalProfit)}`}>
              {formatCents(totalProfit)}
            </td>
            <td className="px-3 py-2 text-right tabular-nums">{formatMargin(totalMargin)}</td>
            <td className="px-3 py-2" />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}