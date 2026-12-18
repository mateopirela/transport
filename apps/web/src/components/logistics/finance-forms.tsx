'use client';

import { useRef, useState, useTransition } from 'react';
import type { FormEvent } from 'react';

import { logisticsFinanceCopy } from '@transport/shared';

import {
  deleteExpenseAction,
  updateExpenseAction,
  createExpenseAction,
  upsertBudgetAction,
} from '@/lib/logistics/finance-actions';

const copy = logisticsFinanceCopy;

const inputClass =
  'w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 focus:border-neutral-500 focus:outline-none';
const labelClass = 'flex flex-col gap-1 text-sm font-medium text-neutral-700';
const primaryButtonClass =
  'rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50';
const secondaryButtonClass =
  'rounded-md border border-neutral-300 px-4 py-2 text-sm font-medium text-neutral-700 disabled:opacity-50';

export type ExpenseFormValues = {
  id: string;
  category: string;
  /** Amount in pesos as a decimal string (e.g. "1250.50"). */
  amount: string;
  /** ISO date (YYYY-MM-DD). */
  date: string;
  tripId: string | null;
  notes: string | null;
};

export type TripOption = {
  id: string;
  label: string;
};

type ExpenseFormProps = {
  /** When provided the form edits the expense; otherwise it creates one. */
  expense?: ExpenseFormValues;
  trips?: TripOption[];
  onDone?: () => void;
};

export function ExpenseForm({ expense, trips = [], onDone }: ExpenseFormProps) {
  const formRef = useRef<HTMLFormElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const isEdit = Boolean(expense);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);
    if (expense) formData.set('id', expense.id);
    setError(null);

    startTransition(async () => {
      const result = isEdit
        ? await updateExpenseAction(formData)
        : await createExpenseAction(formData);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      if (!isEdit) formRef.current?.reset();
      onDone?.();
    });
  }

  return (
    <form ref={formRef} onSubmit={handleSubmit} className="grid gap-4 sm:grid-cols-2">
      <label className={labelClass}>
        {copy.expenses.form.category}
        <input
          name="category"
          type="text"
          required
          maxLength={80}
          defaultValue={expense?.category ?? ''}
          className={inputClass}
        />
      </label>

      <label className={labelClass}>
        {copy.expenses.form.amount}
        <input
          name="amount"
          type="number"
          inputMode="decimal"
          step="0.01"
          min="0.01"
          required
          defaultValue={expense?.amount ?? ''}
          className={inputClass}
        />
      </label>

      <label className={labelClass}>
        {copy.expenses.form.date}
        <input
          name="date"
          type="date"
          required
          defaultValue={expense?.date ?? ''}
          className={inputClass}
        />
      </label>

      <label className={labelClass}>
        {copy.expenses.form.trip}
        <select name="tripId" defaultValue={expense?.tripId ?? ''} className={inputClass}>
          <option value="">{copy.expenses.form.noTrip}</option>
          {trips.map((trip) => (
            <option key={trip.id} value={trip.id}>
              {trip.label}
            </option>
          ))}
        </select>
      </label>

      <label className={`${labelClass} sm:col-span-2`}>
        {copy.expenses.form.notes}
        <textarea
          name="notes"
          rows={2}
          maxLength={500}
          defaultValue={expense?.notes ?? ''}
          className={inputClass}
        />
      </label>

      {error ? (
        <p role="alert" className="text-sm text-red-600 sm:col-span-2">
          {error}
        </p>
      ) : null}

      <div className="flex gap-2 sm:col-span-2">
        <button type="submit" disabled={pending} className={primaryButtonClass}>
          {pending ? copy.expenses.form.saving : copy.expenses.form.submit}
        </button>
        {onDone ? (
          <button
            type="button"
            disabled={pending}
            onClick={onDone}
            className={secondaryButtonClass}
          >
            {copy.expenses.form.cancel}
          </button>
        ) : null}
      </div>
    </form>
  );
}

export function DeleteExpenseButton({ id }: { id: string }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function handleClick() {
    if (!window.confirm(copy.expenses.deleteConfirm)) return;
    setError(null);
    const formData = new FormData();
    formData.set('id', id);
    startTransition(async () => {
      const result = await deleteExpenseAction(formData);
      if (!result.ok) setError(result.error);
    });
  }

  return (
    <span className="inline-flex flex-col items-start gap-1">
      <button
        type="button"
        onClick={handleClick}
        disabled={pending}
        className="text-sm font-medium text-red-600 hover:underline disabled:opacity-50"
      >
        {copy.expenses.delete}
      </button>
      {error ? (
        <span role="alert" className="text-xs text-red-600">
          {error}
        </span>
      ) : null}
    </span>
  );
}

type BudgetFormProps = {
  /** Month in YYYY-MM format. */
  defaultMonth: string;
  defaultCategory?: string;
  /** Amount in pesos as a decimal string. */
  defaultAmount?: string;
  onDone?: () => void;
};

export function BudgetForm({
  defaultMonth,
  defaultCategory = '',
  defaultAmount = '',
  onDone,
}: BudgetFormProps) {
  const formRef = useRef<HTMLFormElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    setError(null);

    startTransition(async () => {
      const result = await upsertBudgetAction(formData);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      formRef.current?.reset();
      onDone?.();
    });
  }

  return (
    <form ref={formRef} onSubmit={handleSubmit} className="grid gap-4 sm:grid-cols-3">
      <label className={labelClass}>
        {copy.budgets.form.month}
        <input
          name="month"
          type="month"
          required
          defaultValue={defaultMonth}
          className={inputClass}
        />
      </label>

      <label className={labelClass}>
        {copy.budgets.form.category}
        <input
          name="category"
          type="text"
          required
          maxLength={80}
          defaultValue={defaultCategory}
          className={inputClass}
        />
      </label>

      <label className={labelClass}>
        {copy.budgets.form.amount}
        <input
          name="amount"
          type="number"
          inputMode="decimal"
          step="0.01"
          min="0"
          required
          defaultValue={defaultAmount}
          className={inputClass}
        />
      </label>

      {error ? (
        <p role="alert" className="text-sm text-red-600 sm:col-span-3">
          {error}
        </p>
      ) : null}

      <div className="sm:col-span-3">
        <button type="submit" disabled={pending} className={primaryButtonClass}>
          {pending ? copy.budgets.form.saving : copy.budgets.form.submit}
        </button>
      </div>
    </form>
  );
}