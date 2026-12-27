'use client';

import {
  budgetKindLabel,
  centsToPesosInput,
  FINANCE_BUDGET_KINDS,
  FINANCE_EXPENSE_KINDS,
  logisticsFinanceCopy,
} from '@transport/shared';
import Link from 'next/link';
import { useActionState, useId } from 'react';

import { Button, buttonVariants } from '@/components/ui/button';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { Field, fieldHelpId } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Notice } from '@/components/ui/notice';
import { Select } from '@/components/ui/select';
import type { FormState } from '@/lib/forms';
import {
  deleteExpenseAction,
  saveBudgetAction,
  saveExpenseAction,
  saveFixedCostAction,
} from '@/lib/logistics/finance-actions';
import { budgetFieldName } from '@/lib/logistics/finance-url';
import type { ExpenseRow, FixedCostRow, TripOption } from '@/lib/logistics/finance';

const c = logisticsFinanceCopy;

/** The filters of the screen travel with a form, so saving keeps the view. */
export interface FinanceFormContext {
  anio?: string | undefined;
  mes?: string | undefined;
  cliente?: string | undefined;
  tipo?: string | undefined;
}

function ContextFields({ context }: { context: FinanceFormContext }) {
  return (
    <>
      {Object.entries(context).map(([name, value]) =>
        value ? <input key={name} type="hidden" name={name} value={value} /> : null,
      )}
    </>
  );
}

/** Add an expense, or edit the one given (its button is the primary of Gastos). */
export function ExpenseForm({
  expense,
  trips,
  context,
  today,
  cancelHref,
}: {
  expense?: ExpenseRow;
  trips: readonly TripOption[];
  context: FinanceFormContext;
  /** "YYYY-MM-DD" of today in Mexico City: the latest date an expense may have. */
  today: string;
  cancelHref?: string;
}) {
  const id = useId();
  const [state, action, pending] = useActionState<FormState, FormData>(saveExpenseAction, {});
  const t = c.expenses;
  const f = t.fields;
  const values = state.values;
  const errors = state.fieldErrors ?? {};
  return (
    <form action={action} className="space-y-4" noValidate>
      {expense && <input type="hidden" name="id" value={expense.id} />}
      <ContextFields context={context} />
      {state.error && <Notice tone="error">{state.error}</Notice>}
      {state.message && <Notice tone="success">{state.message}</Notice>}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Field label={f.spentOn} htmlFor={`${id}-spent`} error={errors.spentOn}>
          <Input
            id={`${id}-spent`}
            name="spentOn"
            type="date"
            max={today}
            defaultValue={values?.spentOn ?? expense?.spentOn ?? today}
            aria-invalid={errors.spentOn ? true : undefined}
            aria-describedby={fieldHelpId(`${id}-spent`)}
          />
        </Field>
        <Field label={f.amount} htmlFor={`${id}-amount`} error={errors.amount} hint={f.amountHint}>
          <Input
            id={`${id}-amount`}
            name="amount"
            inputMode="decimal"
            autoComplete="off"
            defaultValue={values?.amount ?? (expense ? centsToPesosInput(expense.amountCents) : '')}
            aria-invalid={errors.amount ? true : undefined}
            aria-describedby={fieldHelpId(`${id}-amount`)}
          />
        </Field>
        <Field label={f.kind} htmlFor={`${id}-kind`} error={errors.kind}>
          <Select
            id={`${id}-kind`}
            name="kind"
            defaultValue={values?.kind ?? expense?.kind ?? 'other'}
            aria-invalid={errors.kind ? true : undefined}
            aria-describedby={fieldHelpId(`${id}-kind`)}
          >
            {[...FINANCE_EXPENSE_KINDS, 'fixed_payment' as const].map((kind) => (
              <option key={kind} value={kind}>
                {c.kinds[kind]}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label={f.description}
          htmlFor={`${id}-description`}
          error={errors.description}
          className="sm:col-span-2 lg:col-span-3"
        >
          <Input
            id={`${id}-description`}
            name="description"
            maxLength={200}
            autoComplete="off"
            defaultValue={values?.description ?? expense?.description ?? ''}
            aria-invalid={errors.description ? true : undefined}
            aria-describedby={fieldHelpId(`${id}-description`)}
          />
        </Field>
        <Field label={f.trip} htmlFor={`${id}-trip`} hint={f.tripHint} className="sm:col-span-2">
          <Select
            id={`${id}-trip`}
            name="tripId"
            defaultValue={values?.tripId ?? expense?.tripId ?? ''}
            aria-describedby={fieldHelpId(`${id}-trip`)}
          >
            <option value="">{f.noTrip}</option>
            {trips.map((trip) => (
              <option key={trip.id} value={trip.id}>
                {trip.label}
              </option>
            ))}
            {expense?.tripId && !trips.some((trip) => trip.id === expense.tripId) && (
              <option value={expense.tripId}>{expense.tripId.slice(0, 8)}</option>
            )}
          </Select>
        </Field>
        <Field label={f.paidOn} htmlFor={`${id}-paid`} error={errors.paidOn} hint={f.paidOnHint}>
          <Input
            id={`${id}-paid`}
            name="paidOn"
            type="date"
            max={today}
            defaultValue={values?.paidOn ?? expense?.paidOn ?? ''}
            aria-invalid={errors.paidOn ? true : undefined}
            aria-describedby={fieldHelpId(`${id}-paid`)}
          />
        </Field>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" variant="primary" loading={pending}>
          {pending ? t.pending : expense ? t.submitEdit : t.submit}
        </Button>
        {cancelHref && (
          <Link href={cancelHref} className={buttonVariants({ variant: 'secondary' })}>
            {t.cancelEdit}
          </Link>
        )}
      </div>
    </form>
  );
}

/** "Eliminar" on a row of expenses; it asks first. */
export function DeleteExpenseForm({ id, what }: { id: string; what: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(deleteExpenseAction, {});
  const t = c.expenses;
  return (
    <form action={action} className="inline-flex flex-wrap items-center gap-2">
      <input type="hidden" name="id" value={id} />
      {state.error && <span className="text-footnote text-red-text">{state.error}</span>}
      <ConfirmSubmit
        variant="secondary"
        size="sm"
        destructive
        loading={pending}
        title={t.deleteTitle}
        description={t.deleteDescription(what)}
        confirmLabel={t.deleteConfirm}
      >
        {pending ? t.deletePending : t.delete}
      </ConfirmSubmit>
    </form>
  );
}

/** Add a recurring monthly cost, or edit the one given. */
export function FixedCostForm({
  cost,
  context,
  today,
  cancelHref,
}: {
  cost?: FixedCostRow;
  context: FinanceFormContext;
  today: string;
  cancelHref?: string;
}) {
  const id = useId();
  const [state, action, pending] = useActionState<FormState, FormData>(saveFixedCostAction, {});
  const t = c.expenses.fixed;
  const f = t.fields;
  const values = state.values;
  const errors = state.fieldErrors ?? {};
  return (
    <form action={action} className="space-y-4" noValidate>
      {cost && <input type="hidden" name="id" value={cost.id} />}
      <ContextFields context={context} />
      {state.error && <Notice tone="error">{state.error}</Notice>}
      {state.message && <Notice tone="success">{state.message}</Notice>}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Field label={f.name} htmlFor={`${id}-name`} error={errors.name}>
          <Input
            id={`${id}-name`}
            name="name"
            maxLength={120}
            autoComplete="off"
            defaultValue={values?.name ?? cost?.name ?? ''}
            aria-invalid={errors.name ? true : undefined}
            aria-describedby={fieldHelpId(`${id}-name`)}
          />
        </Field>
        <Field label={f.amount} htmlFor={`${id}-amount`} error={errors.amount}>
          <Input
            id={`${id}-amount`}
            name="amount"
            inputMode="decimal"
            autoComplete="off"
            defaultValue={values?.amount ?? (cost ? centsToPesosInput(cost.amountCents) : '')}
            aria-invalid={errors.amount ? true : undefined}
            aria-describedby={fieldHelpId(`${id}-amount`)}
          />
        </Field>
        <Field label={f.kind} htmlFor={`${id}-kind`} error={errors.kind}>
          <Select
            id={`${id}-kind`}
            name="kind"
            defaultValue={values?.kind ?? cost?.kind ?? 'other'}
            aria-invalid={errors.kind ? true : undefined}
            aria-describedby={fieldHelpId(`${id}-kind`)}
          >
            {FINANCE_EXPENSE_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {c.kinds[kind]}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label={f.startsOn}
          htmlFor={`${id}-starts`}
          error={errors.startsOn}
          hint={f.startsOnHint}
        >
          <Input
            id={`${id}-starts`}
            name="startsOn"
            type="date"
            defaultValue={values?.startsOn ?? cost?.startsOn ?? `${today.slice(0, 7)}-01`}
            aria-invalid={errors.startsOn ? true : undefined}
            aria-describedby={fieldHelpId(`${id}-starts`)}
          />
        </Field>
        <Field label={f.endsOn} htmlFor={`${id}-ends`} error={errors.endsOn} hint={f.endsOnHint}>
          <Input
            id={`${id}-ends`}
            name="endsOn"
            type="date"
            defaultValue={values?.endsOn ?? cost?.endsOn ?? ''}
            aria-invalid={errors.endsOn ? true : undefined}
            aria-describedby={fieldHelpId(`${id}-ends`)}
          />
        </Field>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" variant="secondary" loading={pending}>
          {pending ? c.expenses.pending : t.submit}
        </Button>
        {cancelHref && (
          <Link href={cancelHref} className={buttonVariants({ variant: 'secondary' })}>
            {c.expenses.cancelEdit}
          </Link>
        )}
      </div>
    </form>
  );
}

/** The budget of one month: an amount per type and the revenue target. */
export function BudgetForm({
  month,
  budgets,
}: {
  /** First day of the month, "YYYY-MM-01". */
  month: string;
  /** The amount set for each type, in cents. */
  budgets: Readonly<Record<string, number>>;
}) {
  const id = useId();
  const [state, action, pending] = useActionState<FormState, FormData>(saveBudgetAction, {});
  const t = c.budget;
  const errors = state.fieldErrors ?? {};
  const had = Object.keys(budgets).join(',');
  return (
    <form action={action} className="space-y-4" noValidate>
      <input type="hidden" name="month" value={month} />
      <input type="hidden" name="had" value={had} />
      {state.error && <Notice tone="error">{state.error}</Notice>}
      {state.message && <Notice tone="success">{state.message}</Notice>}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {[...FINANCE_BUDGET_KINDS]
          .sort((a, b) => Number(b === 'revenue') - Number(a === 'revenue'))
          .map((kind) => {
            const name = budgetFieldName(kind);
            const budget = budgets[kind];
            return (
              <Field
                key={kind}
                label={budgetKindLabel(kind)}
                htmlFor={`${id}-${kind}`}
                error={errors[name]}
              >
                <Input
                  id={`${id}-${kind}`}
                  name={name}
                  inputMode="decimal"
                  autoComplete="off"
                  defaultValue={
                    state.values?.[name] ?? (budget === undefined ? '' : centsToPesosInput(budget))
                  }
                  aria-invalid={errors[name] ? true : undefined}
                  aria-describedby={fieldHelpId(`${id}-${kind}`)}
                />
              </Field>
            );
          })}
      </div>
      <p className="text-footnote text-text-dim">{t.deleteHint}</p>
      <Button type="submit" variant="primary" loading={pending}>
        {pending ? t.pending : t.submit}
      </Button>
    </form>
  );
}
