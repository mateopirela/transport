"use client";

import { useMemo, useState, useTransition } from "react";

export type FinanceStatus = "pending" | "overdue" | "paid";

export interface FinanceActionResult {
  ok: boolean;
  error?: string;
}

export interface FinanceRow {
  id: string;
  tripId: string;
  counterpartyName: string;
  /** Amount in cents (MXN). */
  amountCents: number;
  /** Due date as YYYY-MM-DD. */
  dueDate: string;
  status: FinanceStatus;
}

export interface PayableRow extends FinanceRow {
  /** True when the payment was already authorized by the lead. */
  authorized: boolean;
}

export interface MarginOverrideRow {
  id: string;
  tripId: string;
  requestedByName: string;
  offerAmountCents: number;
  marginPercent: number;
  minimumPercent: number;
  createdAt: string;
}

export interface FinancePanelsCopy {
  statusLabels: Record<FinanceStatus, string>;
  filters: {
    status: string;
    allStatuses: string;
    dueFrom: string;
    dueTo: string;
    clear: string;
  };
  columns: {
    trip: string;
    counterparty: string;
    amount: string;
    dueDate: string;
    status: string;
    actions: string;
  };
  receivables: { title: string; empty: string; total: string };
  payables: {
    title: string;
    empty: string;
    total: string;
    authorize: string;
    authorized: string;
    confirm: string;
  };
  margins: {
    title: string;
    minimumLabel: string;
    save: string;
    saved: string;
    invalid: string;
    requestsTitle: string;
    requestsEmpty: string;
    approve: string;
    reject: string;
    requestedBy: string;
    offer: string;
    margin: string;
  };
  genericError: string;
}

export interface FinancePanelsProps {
  copy: FinancePanelsCopy;
  receivables: FinanceRow[];
  payables: PayableRow[];
  minimumMarginPercent: number;
  overrideRequests: MarginOverrideRow[];
  onAuthorizePayment: (payableId: string) => Promise<FinanceActionResult>;
  onSetMinimumMargin: (percent: number) => Promise<FinanceActionResult>;
  onResolveOverride: (
    requestId: string,
    approve: boolean,
  ) => Promise<FinanceActionResult>;
}

interface Filters {
  status: FinanceStatus | "all";
  dueFrom: string;
  dueTo: string;
}

const EMPTY_FILTERS: Filters = { status: "all", dueFrom: "", dueTo: "" };

const currencyFormatter = new Intl.NumberFormat("es-MX", {
  style: "currency",
  currency: "MXN",
});

function formatMoney(cents: number): string {
  return currencyFormatter.format(cents / 100);
}

function applyFilters<T extends FinanceRow>(rows: T[], filters: Filters): T[] {
  return rows.filter((row) => {
    if (filters.status !== "all" && row.status !== filters.status) return false;
    if (filters.dueFrom && row.dueDate < filters.dueFrom) return false;
    if (filters.dueTo && row.dueDate > filters.dueTo) return false;
    return true;
  });
}

function statusClass(status: FinanceStatus): string {
  switch (status) {
    case "paid":
      return "bg-green-100 text-green-800";
    case "overdue":
      return "bg-red-100 text-red-800";
    default:
      return "bg-amber-100 text-amber-800";
  }
}

interface FiltersBarProps {
  copy: FinancePanelsCopy;
  filters: Filters;
  onChange: (filters: Filters) => void;
  idPrefix: string;
}

function FiltersBar({ copy, filters, onChange, idPrefix }: FiltersBarProps) {
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="flex flex-col gap-1">
        <label htmlFor={`${idPrefix}-status`} className="text-sm font-medium">
          {copy.filters.status}
        </label>
        <select
          id={`${idPrefix}-status`}
          className="rounded border border-gray-300 px-2 py-1 text-sm"
          value={filters.status}
          onChange={(event) =>
            onChange({
              ...filters,
              status: event.target.value as Filters["status"],
            })
          }
        >
          <option value="all">{copy.filters.allStatuses}</option>
          <option value="pending">{copy.statusLabels.pending}</option>
          <option value="overdue">{copy.statusLabels.overdue}</option>
          <option value="paid">{copy.statusLabels.paid}</option>
        </select>
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${idPrefix}-from`} className="text-sm font-medium">
          {copy.filters.dueFrom}
        </label>
        <input
          id={`${idPrefix}-from`}
          type="date"
          className="rounded border border-gray-300 px-2 py-1 text-sm"
          value={filters.dueFrom}
          onChange={(event) =>
            onChange({ ...filters, dueFrom: event.target.value })
          }
        />
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${idPrefix}-to`} className="text-sm font-medium">
          {copy.filters.dueTo}
        </label>
        <input
          id={`${idPrefix}-to`}
          type="date"
          className="rounded border border-gray-300 px-2 py-1 text-sm"
          value={filters.dueTo}
          onChange={(event) =>
            onChange({ ...filters, dueTo: event.target.value })
          }
        />
      </div>
      <button
        type="button"
        className="rounded border border-gray-300 px-3 py-1 text-sm"
        onClick={() => onChange(EMPTY_FILTERS)}
      >
        {copy.filters.clear}
      </button>
    </div>
  );
}

export function ReceivablesPanel({
  copy,
  rows,
}: {
  copy: FinancePanelsCopy;
  rows: FinanceRow[];
}) {
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const visible = useMemo(() => applyFilters(rows, filters), [rows, filters]);
  const totalCents = useMemo(
    () => visible.reduce((sum, row) => sum + row.amountCents, 0),
    [visible],
  );

  return (
    <section aria-labelledby="receivables-title" className="space-y-4">
      <h2 id="receivables-title" className="text-lg font-semibold">
        {copy.receivables.title}
      </h2>
      <FiltersBar
        copy={copy}
        filters={filters}
        onChange={setFilters}
        idPrefix="receivables"
      />
      {visible.length === 0 ? (
        <p className="text-sm text-gray-600">{copy.receivables.empty}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b">
                <th className="py-2 pr-3">{copy.columns.trip}</th>
                <th className="py-2 pr-3">{copy.columns.counterparty}</th>
                <th className="py-2 pr-3">{copy.columns.amount}</th>
                <th className="py-2 pr-3">{copy.columns.dueDate}</th>
                <th className="py-2 pr-3">{copy.columns.status}</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => (
                <tr key={row.id} className="border-b">
                  <td className="py-2 pr-3">{row.tripId.slice(0, 8)}</td>
                  <td className="py-2 pr-3">{row.counterpartyName}</td>
                  <td className="py-2 pr-3">{formatMoney(row.amountCents)}</td>
                  <td className="py-2 pr-3">{row.dueDate}</td>
                  <td className="py-2 pr-3">
                    <span
                      className={`rounded px-2 py-0.5 text-xs ${statusClass(row.status)}`}
                    >
                      {copy.statusLabels[row.status]}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-sm font-medium">
        {copy.receivables.total}: {formatMoney(totalCents)}
      </p>
    </section>
  );
}

export function PayablesPanel({
  copy,
  rows,
  onAuthorizePayment,
}: {
  copy: FinancePanelsCopy;
  rows: PayableRow[];
  onAuthorizePayment: (payableId: string) => Promise<FinanceActionResult>;
}) {
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [error, setError] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const visible = useMemo(() => applyFilters(rows, filters), [rows, filters]);
  const totalCents = useMemo(
    () => visible.reduce((sum, row) => sum + row.amountCents, 0),
    [visible],
  );

  function authorize(row: PayableRow) {
    if (!window.confirm(copy.payables.confirm)) return;
    setError(null);
    setPendingId(row.id);
    startTransition(async () => {
      try {
        const result = await onAuthorizePayment(row.id);
        if (!result.ok) setError(result.error ?? copy.genericError);
      } catch {
        setError(copy.genericError);
      } finally {
        setPendingId(null);
      }
    });
  }

  return (
    <section aria-labelledby="payables-title" className="space-y-4">
      <h2 id="payables-title" className="text-lg font-semibold">
        {copy.payables.title}
      </h2>
      <FiltersBar
        copy={copy}
        filters={filters}
        onChange={setFilters}
        idPrefix="payables"
      />
      {error ? (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      ) : null}
      {visible.length === 0 ? (
        <p className="text-sm text-gray-600">{copy.payables.empty}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b">
                <th className="py-2 pr-3">{copy.columns.trip}</th>
                <th className="py-2 pr-3">{copy.columns.counterparty}</th>
                <th className="py-2 pr-3">{copy.columns.amount}</th>
                <th className="py-2 pr-3">{copy.columns.dueDate}</th>
                <th className="py-2 pr-3">{copy.columns.status}</th>
                <th className="py-2 pr-3">{copy.columns.actions}</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => (
                <tr key={row.id} className="border-b">
                  <td className="py-2 pr-3">{row.tripId.slice(0, 8)}</td>
                  <td className="py-2 pr-3">{row.counterpartyName}</td>
                  <td className="py-2 pr-3">{formatMoney(row.amountCents)}</td>
                  <td className="py-2 pr-3">{row.dueDate}</td>
                  <td className="py-2 pr-3">
                    <span
                      className={`rounded px-2 py-0.5 text-xs ${statusClass(row.status)}`}
                    >
                      {copy.statusLabels[row.status]}
                    </span>
                  </td>
                  <td className="py-2 pr-3">
                    {row.authorized || row.status === "paid" ? (
                      <span className="text-xs text-gray-600">
                        {copy.payables.authorized}
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="rounded bg-blue-600 px-3 py-1 text-xs text-white disabled:opacity-50"
                        disabled={isPending}
                        onClick={() => authorize(row)}
                      >
                        {pendingId === row.id
                          ? "…"
                          : copy.payables.authorize}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-sm font-medium">
        {copy.payables.total}: {formatMoney(totalCents)}
      </p>
    </section>
  );
}

export function MarginsPanel({
  copy,
  minimumMarginPercent,
  overrideRequests,
  onSetMinimumMargin,
  onResolveOverride,
}: {
  copy: FinancePanelsCopy;
  minimumMarginPercent: number;
  overrideRequests: MarginOverrideRow[];
  onSetMinimumMargin: (percent: number) => Promise<FinanceActionResult>;
  onResolveOverride: (
    requestId: string,
    approve: boolean,
  ) => Promise<FinanceActionResult>;
}) {
  const [minimumInput, setMinimumInput] = useState(
    String(minimumMarginPercent),
  );
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function saveMinimum(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage(null);
    setError(null);
    const value = Number(minimumInput);
    if (!Number.isFinite(value) || value < 0 || value >= 100) {
      setError(copy.margins.invalid);
      return;
    }
    startTransition(async () => {
      try {
        const result = await onSetMinimumMargin(value);
        if (result.ok) setMessage(copy.margins.saved);
        else setError(result.error ?? copy.genericError);
      } catch {
        setError(copy.genericError);
      }
    });
  }

  function resolve(requestId: string, approve: boolean) {
    setMessage(null);
    setError(null);
    startTransition(async () => {
      try {
        const result = await onResolveOverride(requestId, approve);
        if (!result.ok) setError(result.error ?? copy.genericError);
      } catch {
        setError(copy.genericError);
      }
    });
  }

  return (
    <section aria-labelledby="margins-title" className="space-y-4">
      <h2 id="margins-title" className="text-lg font-semibold">
        {copy.margins.title}
      </h2>
      <form onSubmit={saveMinimum} className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1">
          <label htmlFor="minimum-margin" className="text-sm font-medium">
            {copy.margins.minimumLabel}
          </label>
          <input
            id="minimum-margin"
            type="number"
            min={0}
            max={99.99}
            step="0.01"
            className="w-32 rounded border border-gray-300 px-2 py-1 text-sm"
            value={minimumInput}
            onChange={(event) => setMinimumInput(event.target.value)}
          />
        </div>
        <button
          type="submit"
          className="rounded bg-blue-600 px-3 py-1 text-sm text-white disabled:opacity-50"
          disabled={isPending}
        >
          {copy.margins.save}
        </button>
      </form>
      {message ? (
        <p role="status" className="text-sm text-green-700">
          {message}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      ) : null}

      <h3 className="text-base font-semibold">{copy.margins.requestsTitle}</h3>
      {overrideRequests.length === 0 ? (
        <p className="text-sm text-gray-600">{copy.margins.requestsEmpty}</p>
      ) : (
        <ul className="space-y-2">
          {overrideRequests.map((request) => (
            <li
              key={request.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded border border-gray-200 p-3 text-sm"
            >
              <div className="space-y-0.5">
                <p>
                  {copy.columns.trip}: {request.tripId.slice(0, 8)}
                </p>
                <p>
                  {copy.margins.requestedBy}: {request.requestedByName}
                </p>
                <p>
                  {copy.margins.offer}: {formatMoney(request.offerAmountCents)}
                </p>
                <p>
                  {copy.margins.margin}: {request.marginPercent.toFixed(2)}% /{" "}
                  {request.minimumPercent.toFixed(2)}%
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  className="rounded bg-green-600 px-3 py-1 text-xs text-white disabled:opacity-50"
                  disabled={isPending}
                  onClick={() => resolve(request.id, true)}
                >
                  {copy.margins.approve}
                </button>
                <button
                  type="button"
                  className="rounded bg-red-600 px-3 py-1 text-xs text-white disabled:opacity-50"
                  disabled={isPending}
                  onClick={() => resolve(request.id, false)}
                >
                  {copy.margins.reject}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function FinancePanels({
  copy,
  receivables,
  payables,
  minimumMarginPercent,
  overrideRequests,
  onAuthorizePayment,
  onSetMinimumMargin,
  onResolveOverride,
}: FinancePanelsProps) {
  return (
    <div className="space-y-10">
      <ReceivablesPanel copy={copy} rows={receivables} />
      <PayablesPanel
        copy={copy}
        rows={payables}
        onAuthorizePayment={onAuthorizePayment}
      />
      <MarginsPanel
        copy={copy}
        minimumMarginPercent={minimumMarginPercent}
        overrideRequests={overrideRequests}
        onSetMinimumMargin={onSetMinimumMargin}
        onResolveOverride={onResolveOverride}
      />
    </div>
  );
}