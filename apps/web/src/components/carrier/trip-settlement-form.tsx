'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  EXPENSE_CATEGORIES,
  computeMarginPercent,
  computeSettlementTotals,
  computeTripProfit,
  type ExpenseCategory,
} from '@transport/shared';
import { settlements as copy } from '@transport/shared/copy';
import {
  addTripExpenseAction,
  deleteTripExpenseAction,
  issueSettlementAction,
  markSettlementPaidAction,
  saveSettlementDraftAction,
} from '@/lib/carrier/settlement-actions';

type SettlementStatus = 'draft' | 'issued' | 'paid';
type LineKind = 'pay_per_trip' | 'per_diem' | 'deduction';

const LINE_KINDS: LineKind[] = ['pay_per_trip', 'per_diem', 'deduction'];

export interface TripExpenseItem {
  id: string;
  category: ExpenseCategory;
  amountCents: number;
  note: string | null;
}

export interface SettlementLineItem {
  kind: LineKind;
  label: string;
  amountCents: number;
}

export interface TripSettlementItem {
  status: SettlementStatus;
  incomeCents: number;
  lines: SettlementLineItem[];
}

export interface TripSettlementFormProps {
  tripId: string;
  /** Agreed freight price of the trip, used when no settlement exists yet. */
  defaultIncomeCents: number;
  expenses: TripExpenseItem[];
  settlement: TripSettlementItem | null;
}

interface LineDraft {
  kind: LineKind;
  label: string;
  amount: string;
}

type PendingConfirm = 'issue' | 'paid' | null;

const currency = new Intl.NumberFormat('es-MX', {
  style: 'currency',
  currency: 'MXN',
});

function formatCents(cents: number): string {
  return currency.format(cents / 100);
}

function centsToInput(cents: number): string {
  return (cents / 100).toFixed(2);
}

/** Parses a pesos string ("1,234.50") into integer cents; null when invalid. */
function parsePesosToCents(value: string): number | null {
  const normalized = value.replace(/[\s,$]/g, '');
  if (!/^-?\d+(\.\d{1,2})?$/.test(normalized)) return null;
  const cents = Math.round(Number(normalized) * 100);
  return Number.isSafeInteger(cents) ? cents : null;
}

function signedLineCents(kind: LineKind, cents: number): number {
  const abs = Math.abs(cents);
  return kind === 'deduction' ? -abs : abs;
}

export function TripSettlementForm({
  tripId,
  defaultIncomeCents,
  expenses,
  settlement,
}: TripSettlementFormProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<PendingConfirm>(null);

  const status: SettlementStatus | null = settlement?.status ?? null;
  const editable = status === null || status === 'draft';

  const [income, setIncome] = useState(
    centsToInput(settlement?.incomeCents ?? defaultIncomeCents),
  );
  const [lines, setLines] = useState<LineDraft[]>(
    (settlement?.lines ?? []).map((line) => ({
      kind: line.kind,
      label: line.label,
      amount: centsToInput(Math.abs(line.amountCents)),
    })),
  );

  const [expenseCategory, setExpenseCategory] =
    useState<ExpenseCategory>('fuel');
  const [expenseAmount, setExpenseAmount] = useState('');
  const [expenseNote, setExpenseNote] = useState('');

  const incomeCents = parsePesosToCents(income);
  const parsedLines = lines.map((line) => {
    const cents = parsePesosToCents(line.amount);
    return {
      kind: line.kind,
      label: line.label.trim(),
      amountCents: cents === null ? null : signedLineCents(line.kind, cents),
    };
  });
  const linesValid = parsedLines.every(
    (line) => line.amountCents !== null && line.label.length > 0,
  );
  const validLines = parsedLines.filter(
    (line): line is SettlementLineItem =>
      line.amountCents !== null && line.label.length > 0,
  );

  const profit = computeTripProfit(
    incomeCents ?? 0,
    expenses.map((expense) => ({ amountCents: expense.amountCents })),
  );
  const margin = computeMarginPercent(profit.profitCents, incomeCents ?? 0);
  const totals = computeSettlementTotals(
    validLines.map((line) => ({
      kind: line.kind,
      amountCents: line.amountCents,
    })),
  );

  function run(action: () => Promise<{ ok: boolean; error?: string }>) {
    setError(null);
    startTransition(async () => {
      try {
        const result = await action();
        if (!result.ok) {
          setError(result.error ?? copy.genericError);
          return;
        }
        setConfirm(null);
        router.refresh();
      } catch {
        setError(copy.genericError);
      }
    });
  }

  function handleAddExpense(event: React.FormEvent) {
    event.preventDefault();
    const amountCents = parsePesosToCents(expenseAmount);
    if (amountCents === null || amountCents <= 0) {
      setError(copy.invalidAmount);
      return;
    }
    run(async () => {
      const result = await addTripExpenseAction({
        tripId,
        category: expenseCategory,
        amountCents,
        note: expenseNote.trim() || null,
      });
      if (result.ok) {
        setExpenseAmount('');
        setExpenseNote('');
      }
      return result;
    });
  }

  function handleDeleteExpense(expenseId: string) {
    run(() => deleteTripExpenseAction({ tripId, expenseId }));
  }

  function validateDraft(): boolean {
    if (incomeCents === null || incomeCents < 0 || !linesValid) {
      setError(copy.invalidAmount);
      return false;
    }
    return true;
  }

  function saveDraft() {
    return saveSettlementDraftAction({
      tripId,
      incomeCents: incomeCents ?? 0,
      lines: validLines,
    });
  }

  function handleSaveDraft() {
    if (!validateDraft()) return;
    run(saveDraft);
  }

  function handleIssue() {
    if (!validateDraft()) {
      setConfirm(null);
      return;
    }
    run(async () => {
      const saved = await saveDraft();
      if (!saved.ok) return saved;
      return issueSettlementAction({ tripId });
    });
  }

  function handleMarkPaid() {
    run(() => markSettlementPaidAction({ tripId }));
  }

  function updateLine(index: number, patch: Partial<LineDraft>) {
    setLines((current) =>
      current.map((line, i) => (i === index ? { ...line, ...patch } : line)),
    );
  }

  const inputClass =
    'rounded-md border border-gray-300 px-3 py-2 text-sm disabled:bg-gray-100';
  const buttonClass =
    'rounded-md border border-gray-300 px-3 py-2 text-sm font-medium disabled:opacity-50';
  const primaryButtonClass =
    'rounded-md bg-blue-600 px-3 py-2 text-sm font-medium text-white disabled:opacity-50';

  return (
    <section aria-labelledby="trip-settlement-title" className="space-y-6">
      <header className="flex items-center justify-between">
        <h2 id="trip-settlement-title" className="text-lg font-semibold">
          {copy.sectionTitle}
        </h2>
        {status && (
          <span className="rounded-full bg-gray-100 px-3 py-1 text-xs font-medium">
            {copy.status[status]}
          </span>
        )}
      </header>

      {error && (
        <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-700">
          {error}
        </p>
      )}

      <div className="space-y-2">
        <label htmlFor="settlement-income" className="block text-sm font-medium">
          {copy.income}
        </label>
        <input
          id="settlement-income"
          inputMode="decimal"
          className={inputClass}
          value={income}
          disabled={!editable || isPending}
          onChange={(event) => setIncome(event.target.value)}
        />
      </div>

      <div className="space-y-3">
        <h3 className="text-sm font-semibold">{copy.expenses}</h3>
        {expenses.length === 0 ? (
          <p className="text-sm text-gray-500">{copy.emptyExpenses}</p>
        ) : (
          <ul className="divide-y divide-gray-200 rounded-md border border-gray-200">
            {expenses.map((expense) => (
              <li
                key={expense.id}
                className="flex items-center justify-between gap-3 p-3 text-sm"
              >
                <div>
                  <p className="font-medium">
                    {copy.categories[expense.category]}
                  </p>
                  {expense.note && (
                    <p className="text-gray-500">{expense.note}</p>
                  )}
                </div>
                <div className="flex items-center gap-3">
                  <span>{formatCents(expense.amountCents)}</span>
                  {editable && (
                    <button
                      type="button"
                      className="text-red-600 disabled:opacity-50"
                      disabled={isPending}
                      onClick={() => handleDeleteExpense(expense.id)}
                    >
                      {copy.delete}
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}

        {editable && (
          <form
            onSubmit={handleAddExpense}
            className="flex flex-wrap items-end gap-2"
          >
            <label className="text-sm">
              <span className="mb-1 block">{copy.categoryLabel}</span>
              <select
                className={inputClass}
                value={expenseCategory}
                disabled={isPending}
                onChange={(event) =>
                  setExpenseCategory(event.target.value as ExpenseCategory)
                }
              >
                {EXPENSE_CATEGORIES.map((category) => (
                  <option key={category} value={category}>
                    {copy.categories[category]}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              <span className="mb-1 block">{copy.amountLabel}</span>
              <input
                inputMode="decimal"
                className={inputClass}
                value={expenseAmount}
                disabled={isPending}
                onChange={(event) => setExpenseAmount(event.target.value)}
              />
            </label>
            <label className="text-sm">
              <span className="mb-1 block">{copy.noteLabel}</span>
              <input
                className={inputClass}
                value={expenseNote}
                maxLength={200}
                disabled={isPending}
                onChange={(event) => setExpenseNote(event.target.value)}
              />
            </label>
            <button type="submit" className={buttonClass} disabled={isPending}>
              {copy.addExpense}
            </button>
          </form>
        )}
      </div>

      <div className="space-y-3">
        <h3 className="text-sm font-semibold">{copy.operatorPay}</h3>
        {lines.length === 0 && (
          <p className="text-sm text-gray-500">{copy.emptyLines}</p>
        )}
        {lines.map((line, index) => (
          <div key={index} className="flex flex-wrap items-end gap-2">
            <select
              aria-label={copy.lineKindLabel}
              className={inputClass}
              value={line.kind}
              disabled={!editable || isPending}
              onChange={(event) =>
                updateLine(index, { kind: event.target.value as LineKind })
              }
            >
              {LINE_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {copy.lineKinds[kind]}
                </option>
              ))}
            </select>
            <input
              aria-label={copy.lineLabel}
              className={inputClass}
              value={line.label}
              maxLength={120}
              disabled={!editable || isPending}
              onChange={(event) =>
                updateLine(index, { label: event.target.value })
              }
            />
            <input
              aria-label={copy.amountLabel}
              inputMode="decimal"
              className={inputClass}
              value={line.amount}
              disabled={!editable || isPending}
              onChange={(event) =>
                updateLine(index, { amount: event.target.value })
              }
            />
            {editable && (
              <button
                type="button"
                className="text-sm text-red-600 disabled:opacity-50"
                disabled={isPending}
                onClick={() =>
                  setLines((current) => current.filter((_, i) => i !== index))
                }
              >
                {copy.delete}
              </button>
            )}
          </div>
        ))}
        {editable && (
          <button
            type="button"
            className={buttonClass}
            disabled={isPending}
            onClick={() =>
              setLines((current) => [
                ...current,
                { kind: 'pay_per_trip', label: '', amount: '' },
              ])
            }
          >
            {copy.addLine}
          </button>
        )}
      </div>

      <dl className="grid grid-cols-2 gap-2 rounded-md bg-gray-50 p-4 text-sm">
        <dt>{copy.income}</dt>
        <dd className="text-right">{formatCents(incomeCents ?? 0)}</dd>
        <dt>{copy.expenses}</dt>
        <dd className="text-right">{formatCents(profit.expensesCents)}</dd>
        <dt className="font-semibold">{copy.tripProfit}</dt>
        <dd
          className={`text-right font-semibold ${
            profit.profitCents < 0 ? 'text-red-600' : 'text-green-700'
          }`}
        >
          {formatCents(profit.profitCents)}
        </dd>
        <dt>{copy.margin}</dt>
        <dd className="text-right">
          {margin === null ? '—' : `${margin.toFixed(1)}%`}
        </dd>
        <dt>{copy.operatorPayTotal}</dt>
        <dd className="text-right">{formatCents(totals.operatorPayCents)}</dd>
      </dl>

      <div className="flex flex-wrap gap-2">
        {editable && (
          <button
            type="button"
            className={buttonClass}
            disabled={isPending}
            onClick={handleSaveDraft}
          >
            {copy.saveDraft}
          </button>
        )}
        {editable && (
          <button
            type="button"
            className={primaryButtonClass}
            disabled={isPending}
            onClick={() => setConfirm('issue')}
          >
            {copy.issue}
          </button>
        )}
        {status === 'issued' && (
          <button
            type="button"
            className={primaryButtonClass}
            disabled={isPending}
            onClick={() => setConfirm('paid')}
          >
            {copy.markPaid}
          </button>
        )}
      </div>

      {confirm && (
        <div
          role="alertdialog"
          aria-live="polite"
          className="space-y-3 rounded-md border border-amber-300 bg-amber-50 p-4 text-sm"
        >
          <p>{confirm === 'issue' ? copy.confirmIssue : copy.confirmPaid}</p>
          <div className="flex gap-2">
            <button
              type="button"
              className={primaryButtonClass}
              disabled={isPending}
              onClick={confirm === 'issue' ? handleIssue : handleMarkPaid}
            >
              {copy.confirm}
            </button>
            <button
              type="button"
              className={buttonClass}
              disabled={isPending}
              onClick={() => setConfirm(null)}
            >
              {copy.cancel}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}