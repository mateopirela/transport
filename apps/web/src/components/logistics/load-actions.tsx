'use client';

import { useId, useRef, useState, useTransition } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { useRouter } from 'next/navigation';

/**
 * Botones y diálogos del flujo de cargas de Logística.
 *
 * Las server actions y los textos de UI se reciben por props: las acciones
 * viven en `lib/logistics/loads.ts` y los textos en
 * `packages/shared/src/copy/logistics.ts`. Así el componente no depende de
 * módulos del servidor y es fácil de probar.
 */

export type LoadActionResult = { ok: true } | { ok: false; error: string };

export interface LoadActionsCopy {
  cancel: string;
  close: string;
  saving: string;
  quote: {
    button: string;
    title: string;
    description: string;
    amountLabel: string;
    notesLabel: string;
    submit: string;
    invalidAmount: string;
  };
  counter: {
    button: string;
    title: string;
    description: string;
    amountLabel: string;
    notesLabel: string;
    submit: string;
    invalidAmount: string;
  };
  assign: {
    button: string;
    title: string;
    description: string;
    selectLabel: string;
    unassigned: string;
    submit: string;
    missingResponsible: string;
  };
  cancelLoad: {
    button: string;
    title: string;
    description: string;
    reasonLabel: string;
    reasonPlaceholder: string;
    submit: string;
    reasonRequired: string;
  };
  genericError: string;
}

export interface ResponsibleOption {
  id: string;
  name: string;
}

export interface LoadActionHandlers {
  quote?: (input: {
    loadId: string;
    amountCents: number;
    notes: string | null;
  }) => Promise<LoadActionResult>;
  counterOffer?: (input: {
    loadId: string;
    offerId: string;
    amountCents: number;
    notes: string | null;
  }) => Promise<LoadActionResult>;
  assignResponsible?: (input: {
    loadId: string;
    responsibleId: string | null;
  }) => Promise<LoadActionResult>;
  cancelLoad?: (input: { loadId: string; reason: string }) => Promise<LoadActionResult>;
}

export interface LoadActionsProps {
  loadId: string;
  copy: LoadActionsCopy;
  actions: LoadActionHandlers;
  /** Oferta sobre la que se contraoferta; sin ella no se muestra el botón. */
  counterOfferId?: string | null;
  canQuote?: boolean;
  canCounterOffer?: boolean;
  canAssign?: boolean;
  canCancel?: boolean;
  responsibleOptions?: ResponsibleOption[];
  currentResponsibleId?: string | null;
}

const MIN_REASON_LENGTH = 5;

const buttonBase =
  'inline-flex items-center justify-center rounded-md px-3 py-2 text-sm font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60';
const primaryButton = `${buttonBase} bg-blue-600 text-white hover:bg-blue-700 focus-visible:ring-blue-600`;
const secondaryButton = `${buttonBase} border border-gray-300 bg-white text-gray-800 hover:bg-gray-50 focus-visible:ring-gray-400`;
const dangerButton = `${buttonBase} bg-red-600 text-white hover:bg-red-700 focus-visible:ring-red-600`;
const fieldClass =
  'mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-sm shadow-sm focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600';

/** Convierte un texto en pesos (p. ej. "12,500.50") a centavos enteros. */
function parseAmountToCents(raw: string): number | null {
  const normalized = raw.replace(/[\s$,]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null;
  const cents = Math.round(Number(normalized) * 100);
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}

function readString(data: FormData, key: string): string {
  const value = data.get(key);
  return typeof value === 'string' ? value : '';
}

interface ActionDialogProps {
  triggerLabel: string;
  title: string;
  description: string;
  submitLabel: string;
  cancelLabel: string;
  savingLabel: string;
  genericError: string;
  variant?: 'primary' | 'secondary' | 'danger';
  onSubmit: (data: FormData) => Promise<LoadActionResult>;
  children: ReactNode;
}

function ActionDialog({
  triggerLabel,
  title,
  description,
  submitLabel,
  cancelLabel,
  savingLabel,
  genericError,
  variant = 'primary',
  onSubmit,
  children,
}: ActionDialogProps) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const errorId = useId();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const triggerClass =
    variant === 'danger' ? dangerButton : variant === 'secondary' ? secondaryButton : primaryButton;

  function open() {
    setError(null);
    dialogRef.current?.showModal();
  }

  function close() {
    dialogRef.current?.close();
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setError(null);
    startTransition(async () => {
      try {
        const result = await onSubmit(data);
        if (result.ok) {
          close();
          router.refresh();
        } else {
          setError(result.error);
        }
      } catch {
        setError(genericError);
      }
    });
  }

  return (
    <>
      <button type="button" className={triggerClass} onClick={open}>
        {triggerLabel}
      </button>
      <dialog
        ref={dialogRef}
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        className="w-full max-w-md rounded-lg p-0 shadow-xl backdrop:bg-black/40"
      >
        <form onSubmit={handleSubmit} className="space-y-4 p-6">
          <div>
            <h2 id={titleId} className="text-lg font-semibold text-gray-900">
              {title}
            </h2>
            <p id={descriptionId} className="mt-1 text-sm text-gray-600">
              {description}
            </p>
          </div>
          {children}
          {error ? (
            <p id={errorId} role="alert" className="text-sm text-red-600">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <button type="button" className={secondaryButton} onClick={close} disabled={pending}>
              {cancelLabel}
            </button>
            <button
              type="submit"
              className={variant === 'danger' ? dangerButton : primaryButton}
              disabled={pending}
            >
              {pending ? savingLabel : submitLabel}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}

export function QuoteLoadButton({
  loadId,
  copy,
  onQuote,
}: {
  loadId: string;
  copy: LoadActionsCopy;
  onQuote: NonNullable<LoadActionHandlers['quote']>;
}) {
  return (
    <ActionDialog
      triggerLabel={copy.quote.button}
      title={copy.quote.title}
      description={copy.quote.description}
      submitLabel={copy.quote.submit}
      cancelLabel={copy.cancel}
      savingLabel={copy.saving}
      genericError={copy.genericError}
      onSubmit={async (data) => {
        const amountCents = parseAmountToCents(readString(data, 'amount'));
        if (amountCents === null) return { ok: false, error: copy.quote.invalidAmount };
        const notes = readString(data, 'notes').trim();
        return onQuote({ loadId, amountCents, notes: notes === '' ? null : notes });
      }}
    >
      <label className="block text-sm font-medium text-gray-800">
        {copy.quote.amountLabel}
        <input
          name="amount"
          type="text"
          inputMode="decimal"
          required
          autoComplete="off"
          className={fieldClass}
        />
      </label>
      <label className="block text-sm font-medium text-gray-800">
        {copy.quote.notesLabel}
        <textarea name="notes" rows={3} maxLength={500} className={fieldClass} />
      </label>
    </ActionDialog>
  );
}

export function CounterOfferButton({
  loadId,
  offerId,
  copy,
  onCounterOffer,
}: {
  loadId: string;
  offerId: string;
  copy: LoadActionsCopy;
  onCounterOffer: NonNullable<LoadActionHandlers['counterOffer']>;
}) {
  return (
    <ActionDialog
      triggerLabel={copy.counter.button}
      title={copy.counter.title}
      description={copy.counter.description}
      submitLabel={copy.counter.submit}
      cancelLabel={copy.cancel}
      savingLabel={copy.saving}
      genericError={copy.genericError}
      variant="secondary"
      onSubmit={async (data) => {
        const amountCents = parseAmountToCents(readString(data, 'amount'));
        if (amountCents === null) return { ok: false, error: copy.counter.invalidAmount };
        const notes = readString(data, 'notes').trim();
        return onCounterOffer({
          loadId,
          offerId,
          amountCents,
          notes: notes === '' ? null : notes,
        });
      }}
    >
      <label className="block text-sm font-medium text-gray-800">
        {copy.counter.amountLabel}
        <input
          name="amount"
          type="text"
          inputMode="decimal"
          required
          autoComplete="off"
          className={fieldClass}
        />
      </label>
      <label className="block text-sm font-medium text-gray-800">
        {copy.counter.notesLabel}
        <textarea name="notes" rows={3} maxLength={500} className={fieldClass} />
      </label>
    </ActionDialog>
  );
}

export function AssignResponsibleButton({
  loadId,
  copy,
  options,
  currentResponsibleId,
  onAssign,
}: {
  loadId: string;
  copy: LoadActionsCopy;
  options: ResponsibleOption[];
  currentResponsibleId: string | null;
  onAssign: NonNullable<LoadActionHandlers['assignResponsible']>;
}) {
  return (
    <ActionDialog
      triggerLabel={copy.assign.button}
      title={copy.assign.title}
      description={copy.assign.description}
      submitLabel={copy.assign.submit}
      cancelLabel={copy.cancel}
      savingLabel={copy.saving}
      genericError={copy.genericError}
      variant="secondary"
      onSubmit={async (data) => {
        const value = readString(data, 'responsible');
        if (value !== '' && !options.some((option) => option.id === value)) {
          return { ok: false, error: copy.assign.missingResponsible };
        }
        return onAssign({ loadId, responsibleId: value === '' ? null : value });
      }}
    >
      <label className="block text-sm font-medium text-gray-800">
        {copy.assign.selectLabel}
        <select
          name="responsible"
          defaultValue={currentResponsibleId ?? ''}
          className={fieldClass}
        >
          <option value="">{copy.assign.unassigned}</option>
          {options.map((option) => (
            <option key={option.id} value={option.id}>
              {option.name}
            </option>
          ))}
        </select>
      </label>
    </ActionDialog>
  );
}

export function CancelLoadButton({
  loadId,
  copy,
  onCancel,
}: {
  loadId: string;
  copy: LoadActionsCopy;
  onCancel: NonNullable<LoadActionHandlers['cancelLoad']>;
}) {
  return (
    <ActionDialog
      triggerLabel={copy.cancelLoad.button}
      title={copy.cancelLoad.title}
      description={copy.cancelLoad.description}
      submitLabel={copy.cancelLoad.submit}
      cancelLabel={copy.close}
      savingLabel={copy.saving}
      genericError={copy.genericError}
      variant="danger"
      onSubmit={async (data) => {
        const reason = readString(data, 'reason').trim();
        if (reason.length < MIN_REASON_LENGTH) {
          return { ok: false, error: copy.cancelLoad.reasonRequired };
        }
        return onCancel({ loadId, reason });
      }}
    >
      <label className="block text-sm font-medium text-gray-800">
        {copy.cancelLoad.reasonLabel}
        <textarea
          name="reason"
          rows={4}
          required
          minLength={MIN_REASON_LENGTH}
          maxLength={500}
          placeholder={copy.cancelLoad.reasonPlaceholder}
          className={fieldClass}
        />
      </label>
    </ActionDialog>
  );
}

export function LoadActions({
  loadId,
  copy,
  actions,
  counterOfferId = null,
  canQuote = false,
  canCounterOffer = false,
  canAssign = false,
  canCancel = false,
  responsibleOptions = [],
  currentResponsibleId = null,
}: LoadActionsProps) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {canQuote && actions.quote ? (
        <QuoteLoadButton loadId={loadId} copy={copy} onQuote={actions.quote} />
      ) : null}
      {canCounterOffer && counterOfferId && actions.counterOffer ? (
        <CounterOfferButton
          loadId={loadId}
          offerId={counterOfferId}
          copy={copy}
          onCounterOffer={actions.counterOffer}
        />
      ) : null}
      {canAssign && actions.assignResponsible ? (
        <AssignResponsibleButton
          loadId={loadId}
          copy={copy}
          options={responsibleOptions}
          currentResponsibleId={currentResponsibleId}
          onAssign={actions.assignResponsible}
        />
      ) : null}
      {canCancel && actions.cancelLoad ? (
        <CancelLoadButton loadId={loadId} copy={copy} onCancel={actions.cancelLoad} />
      ) : null}
    </div>
  );
}