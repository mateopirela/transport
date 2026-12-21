"use client";

import { useMemo, useState, useTransition } from "react";
import type { FormEvent } from "react";

/**
 * Forms for Logística to quote the client and publish a load.
 *
 * The server actions are injected through props (the page imports them from
 * `lib/logistics/quote-actions.ts`), so this component stays presentational.
 * Carrier rate and margin are intentionally not part of any prop here.
 */

export type QuoteActionResult = { ok: true } | { ok: false; error: string };

export type QuoteAction = (formData: FormData) => Promise<QuoteActionResult>;

export type QuoteStatus = "sent" | "accepted" | "rejected" | "superseded";

export interface LoadRequirementsView {
  loadId: string;
  equipmentLabel: string;
  trailerLengthFt: number | null;
  trailerAxles: number | null;
  tractorAxles: number | null;
  /** Full configuration label, e.g. "T3-S3". */
  fullConfigLabel: string | null;
  /** Weight limit (kg) for the full configuration. */
  configMaxWeightKg: number | null;
  weightKg: number | null;
  extraRequirements: string | null;
  managerNotes: string | null;
  loadingMinutes: number | null;
  unloadingMinutes: number | null;
  includeTolls: boolean;
  tollEstimateCents: number | null;
  declaredValueCents: number | null;
  insuranceRequirements: string | null;
  proposedPriceCents: number | null;
  priceExcludesVat: boolean;
}

export interface CompatibilityView {
  compatibleCompanies: number;
  compatibleUnits: number;
  issues: string[];
}

export interface QuoteView {
  version: number;
  amountCents: number;
  tollCents: number;
  status: QuoteStatus;
}

const DEFAULT_VAT_RATE = 0.16;

const TEXT = {
  requirementsTitle: "Requisitos de la carga",
  equipment: "Tipo de unidad",
  trailerSize: "Tamaño de remolque",
  trailerAxles: "Ejes del remolque",
  tractorAxles: "Ejes del tractocamión",
  fullConfig: "Configuración completa",
  maxWeight: "Peso máximo de la configuración",
  weight: "Peso de la carga",
  extraRequirements: "Requisitos adicionales",
  managerNotes: "Notas para el gerente del transportista",
  loadingTime: "Tiempo de carga",
  unloadingTime: "Tiempo de descarga",
  tolls: "Casetas",
  tollsIncluded: "Incluidas (estimado)",
  tollsNotIncluded: "No incluidas",
  declaredValue: "Valor declarado",
  insurance: "Requisitos de seguro",
  proposedPrice: "Precio propuesto por el cliente",
  excludesVat: "sin IVA",
  includesVat: "con IVA",
  none: "Sin especificar",
  minutes: "min",
  axles: "ejes",
  compatibilityTitle: "Compatibilidad con flotas",
  compatibleCompanies: "Empresas con unidad compatible",
  compatibleUnits: "Unidades compatibles",
  noCompatible:
    "Ninguna empresa tiene una unidad compatible; la carga no sería visible para transportistas.",
  quoteTitle: "Cotización al cliente",
  quoteLatest: "Última cotización",
  version: "Versión",
  status: "Estado",
  amountLabel: "Monto sin IVA (MXN)",
  tollLabel: "Casetas (MXN, opcional)",
  noteLabel: "Mensaje para el cliente (opcional)",
  breakdownTitle: "Desglose para el cliente",
  base: "Tarifa base (sin IVA)",
  vat: "IVA",
  tollsLine: "Casetas",
  total: "Total",
  sendQuote: "Enviar cotización",
  modifyQuote: "Modificar cotización",
  sending: "Enviando…",
  sent: "Cotización enviada al cliente.",
  invalidAmount: "Ingresa un monto válido mayor a cero.",
  invalidToll: "Las casetas deben ser un monto válido.",
  quoteLockedAccepted: "El cliente ya aceptó la cotización.",
  publishTitle: "Publicar carga",
  publishHelp:
    "La carga se publica solo después de que el cliente acepta la cotización. Los transportistas con unidad compatible podrán ofertar a Logística.",
  publish: "Publicar carga",
  publishing: "Publicando…",
  published: "Carga publicada.",
  needsAcceptance: "Falta que el cliente acepte la cotización para publicar.",
  genericError: "No se pudo completar la acción. Intenta de nuevo.",
} as const;

const STATUS_LABELS: Record<QuoteStatus, string> = {
  sent: "Enviada",
  accepted: "Aceptada",
  rejected: "Rechazada",
  superseded: "Reemplazada",
};

const currency = new Intl.NumberFormat("es-MX", {
  style: "currency",
  currency: "MXN",
});

function formatCents(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return TEXT.none;
  return currency.format(cents / 100);
}

function formatNumber(value: number | null | undefined, unit: string): string {
  if (value === null || value === undefined) return TEXT.none;
  return `${value.toLocaleString("es-MX")} ${unit}`;
}

function textOrNone(value: string | null | undefined): string {
  const trimmed = value?.trim();
  return trimmed ? trimmed : TEXT.none;
}

/** Parses a pesos string to integer cents; returns null when invalid. */
function pesosToCents(value: string): number | null {
  const normalized = value.replace(/,/g, "").trim();
  if (normalized === "") return null;
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null;
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed)) return null;
  return Math.round(parsed * 100);
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5 sm:flex-row sm:justify-between sm:gap-4">
      <dt className="text-sm text-gray-600">{label}</dt>
      <dd className="text-sm font-medium text-gray-900 sm:text-right">
        {value}
      </dd>
    </div>
  );
}

export function LoadRequirementsPanel({
  requirements,
}: {
  requirements: LoadRequirementsView;
}) {
  const r = requirements;
  const proposed =
    r.proposedPriceCents === null
      ? TEXT.none
      : `${formatCents(r.proposedPriceCents)} ${
          r.priceExcludesVat ? TEXT.excludesVat : TEXT.includesVat
        }`;
  const tolls = r.includeTolls
    ? `${TEXT.tollsIncluded}: ${formatCents(r.tollEstimateCents)}`
    : TEXT.tollsNotIncluded;

  return (
    <section
      aria-labelledby="load-requirements-title"
      className="rounded-lg border border-gray-200 p-4"
    >
      <h2
        id="load-requirements-title"
        className="mb-3 text-base font-semibold text-gray-900"
      >
        {TEXT.requirementsTitle}
      </h2>
      <dl className="space-y-2">
        <Row label={TEXT.equipment} value={r.equipmentLabel} />
        <Row
          label={TEXT.trailerSize}
          value={formatNumber(r.trailerLengthFt, "ft")}
        />
        <Row
          label={TEXT.trailerAxles}
          value={formatNumber(r.trailerAxles, TEXT.axles)}
        />
        <Row
          label={TEXT.tractorAxles}
          value={formatNumber(r.tractorAxles, TEXT.axles)}
        />
        <Row label={TEXT.fullConfig} value={textOrNone(r.fullConfigLabel)} />
        <Row
          label={TEXT.maxWeight}
          value={formatNumber(r.configMaxWeightKg, "kg")}
        />
        <Row label={TEXT.weight} value={formatNumber(r.weightKg, "kg")} />
        <Row
          label={TEXT.loadingTime}
          value={formatNumber(r.loadingMinutes, TEXT.minutes)}
        />
        <Row
          label={TEXT.unloadingTime}
          value={formatNumber(r.unloadingMinutes, TEXT.minutes)}
        />
        <Row label={TEXT.tolls} value={tolls} />
        <Row label={TEXT.declaredValue} value={formatCents(r.declaredValueCents)} />
        <Row label={TEXT.insurance} value={textOrNone(r.insuranceRequirements)} />
        <Row label={TEXT.proposedPrice} value={proposed} />
        <Row
          label={TEXT.extraRequirements}
          value={textOrNone(r.extraRequirements)}
        />
        <Row label={TEXT.managerNotes} value={textOrNone(r.managerNotes)} />
      </dl>
    </section>
  );
}

export function CompatibilitySummary({
  compatibility,
}: {
  compatibility: CompatibilityView;
}) {
  const hasMatches =
    compatibility.compatibleCompanies > 0 && compatibility.compatibleUnits > 0;

  return (
    <section
      aria-labelledby="compatibility-title"
      className="rounded-lg border border-gray-200 p-4"
    >
      <h2
        id="compatibility-title"
        className="mb-3 text-base font-semibold text-gray-900"
      >
        {TEXT.compatibilityTitle}
      </h2>
      <dl className="space-y-2">
        <Row
          label={TEXT.compatibleCompanies}
          value={String(compatibility.compatibleCompanies)}
        />
        <Row
          label={TEXT.compatibleUnits}
          value={String(compatibility.compatibleUnits)}
        />
      </dl>
      {!hasMatches ? (
        <p role="alert" className="mt-3 text-sm text-amber-700">
          {TEXT.noCompatible}
        </p>
      ) : null}
      {compatibility.issues.length > 0 ? (
        <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-amber-700">
          {compatibility.issues.map((issue) => (
            <li key={issue}>{issue}</li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function ResultMessage({
  result,
  successText,
}: {
  result: QuoteActionResult | null;
  successText: string;
}) {
  if (!result) return null;
  if (result.ok) {
    return (
      <p role="status" className="text-sm text-green-700">
        {successText}
      </p>
    );
  }
  return (
    <p role="alert" className="text-sm text-red-700">
      {result.error || TEXT.genericError}
    </p>
  );
}

export function SendQuoteForm({
  loadId,
  latestQuote,
  sendQuoteAction,
  vatRate = DEFAULT_VAT_RATE,
  defaultAmountCents,
}: {
  loadId: string;
  latestQuote: QuoteView | null;
  sendQuoteAction: QuoteAction;
  vatRate?: number;
  defaultAmountCents?: number | null;
}) {
  const [amount, setAmount] = useState(
    latestQuote
      ? (latestQuote.amountCents / 100).toFixed(2)
      : defaultAmountCents
        ? (defaultAmountCents / 100).toFixed(2)
        : "",
  );
  const [tolls, setTolls] = useState(
    latestQuote && latestQuote.tollCents > 0
      ? (latestQuote.tollCents / 100).toFixed(2)
      : "",
  );
  const [message, setMessage] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);
  const [result, setResult] = useState<QuoteActionResult | null>(null);
  const [isPending, startTransition] = useTransition();

  const accepted = latestQuote?.status === "accepted";

  const breakdown = useMemo(() => {
    const baseCents = pesosToCents(amount);
    const tollCents = tolls.trim() === "" ? 0 : pesosToCents(tolls);
    if (baseCents === null || baseCents <= 0 || tollCents === null) return null;
    // VAT applies to the base rate only; tolls are shown separately so they
    // are never counted twice.
    const vatCents = Math.round(baseCents * vatRate);
    return {
      baseCents,
      vatCents,
      tollCents,
      totalCents: baseCents + vatCents + tollCents,
    };
  }, [amount, tolls, vatRate]);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setResult(null);

    const baseCents = pesosToCents(amount);
    if (baseCents === null || baseCents <= 0) {
      setValidationError(TEXT.invalidAmount);
      return;
    }
    const tollCents = tolls.trim() === "" ? 0 : pesosToCents(tolls);
    if (tollCents === null) {
      setValidationError(TEXT.invalidToll);
      return;
    }
    setValidationError(null);

    const formData = new FormData();
    formData.set("load_id", loadId);
    formData.set("amount_cents", String(baseCents));
    formData.set("toll_cents", String(tollCents));
    formData.set("message", message.trim());

    startTransition(async () => {
      try {
        setResult(await sendQuoteAction(formData));
      } catch {
        setResult({ ok: false, error: TEXT.genericError });
      }
    });
  }

  return (
    <section
      aria-labelledby="send-quote-title"
      className="rounded-lg border border-gray-200 p-4"
    >
      <h2
        id="send-quote-title"
        className="mb-3 text-base font-semibold text-gray-900"
      >
        {TEXT.quoteTitle}
      </h2>

      {latestQuote ? (
        <dl className="mb-4 space-y-2">
          <Row label={TEXT.quoteLatest} value={formatCents(latestQuote.amountCents)} />
          <Row label={TEXT.version} value={String(latestQuote.version)} />
          <Row label={TEXT.status} value={STATUS_LABELS[latestQuote.status]} />
        </dl>
      ) : null}

      {accepted ? (
        <p className="text-sm text-gray-700">{TEXT.quoteLockedAccepted}</p>
      ) : (
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <div className="flex flex-col gap-1">
            <label htmlFor={`quote-amount-${loadId}`} className="text-sm font-medium">
              {TEXT.amountLabel}
            </label>
            <input
              id={`quote-amount-${loadId}`}
              name="amount"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="rounded border border-gray-300 px-3 py-2 text-sm"
              required
            />
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor={`quote-tolls-${loadId}`} className="text-sm font-medium">
              {TEXT.tollLabel}
            </label>
            <input
              id={`quote-tolls-${loadId}`}
              name="tolls"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              value={tolls}
              onChange={(e) => setTolls(e.target.value)}
              className="rounded border border-gray-300 px-3 py-2 text-sm"
            />
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor={`quote-message-${loadId}`} className="text-sm font-medium">
              {TEXT.noteLabel}
            </label>
            <textarea
              id={`quote-message-${loadId}`}
              name="message"
              rows={3}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              className="rounded border border-gray-300 px-3 py-2 text-sm"
            />
          </div>

          {breakdown ? (
            <div className="rounded bg-gray-50 p-3">
              <h3 className="mb-2 text-sm font-semibold text-gray-900">
                {TEXT.breakdownTitle}
              </h3>
              <dl className="space-y-1">
                <Row label={TEXT.base} value={formatCents(breakdown.baseCents)} />
                <Row
                  label={`${TEXT.vat} (${Math.round(vatRate * 100)}%)`}
                  value={formatCents(breakdown.vatCents)}
                />
                <Row label={TEXT.tollsLine} value={formatCents(breakdown.tollCents)} />
                <Row label={TEXT.total} value={formatCents(breakdown.totalCents)} />
              </dl>
            </div>
          ) : null}

          {validationError ? (
            <p role="alert" className="text-sm text-red-700">
              {validationError}
            </p>
          ) : null}

          <button
            type="submit"
            disabled={isPending}
            className="rounded bg-blue-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
          >
            {isPending
              ? TEXT.sending
              : latestQuote
                ? TEXT.modifyQuote
                : TEXT.sendQuote}
          </button>

          <ResultMessage result={result} successText={TEXT.sent} />
        </form>
      )}
    </section>
  );
}

export function PublishLoadForm({
  loadId,
  latestQuote,
  compatibility,
  alreadyPublished = false,
  publishLoadAction,
}: {
  loadId: string;
  latestQuote: QuoteView | null;
  compatibility: CompatibilityView;
  alreadyPublished?: boolean;
  publishLoadAction: QuoteAction;
}) {
  const [result, setResult] = useState<QuoteActionResult | null>(null);
  const [isPending, startTransition] = useTransition();

  const quoteAccepted = latestQuote?.status === "accepted";
  const canPublish = quoteAccepted && !alreadyPublished;

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canPublish) return;
    setResult(null);

    const formData = new FormData();
    formData.set("load_id", loadId);

    startTransition(async () => {
      try {
        setResult(await publishLoadAction(formData));
      } catch {
        setResult({ ok: false, error: TEXT.genericError });
      }
    });
  }

  return (
    <section
      aria-labelledby="publish-load-title"
      className="rounded-lg border border-gray-200 p-4"
    >
      <h2
        id="publish-load-title"
        className="mb-2 text-base font-semibold text-gray-900"
      >
        {TEXT.publishTitle}
      </h2>
      <p className="mb-3 text-sm text-gray-600">{TEXT.publishHelp}</p>

      {!quoteAccepted ? (
        <p className="mb-3 text-sm text-amber-700">{TEXT.needsAcceptance}</p>
      ) : null}

      {quoteAccepted && compatibility.compatibleUnits === 0 ? (
        <p role="alert" className="mb-3 text-sm text-amber-700">
          {TEXT.noCompatible}
        </p>
      ) : null}

      <form onSubmit={onSubmit} className="space-y-3">
        <button
          type="submit"
          disabled={!canPublish || isPending}
          className="rounded bg-green-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          {isPending ? TEXT.publishing : TEXT.publish}
        </button>
        <ResultMessage result={result} successText={TEXT.published} />
      </form>
    </section>
  );
}

export function QuoteForms({
  requirements,
  compatibility,
  latestQuote,
  alreadyPublished = false,
  sendQuoteAction,
  publishLoadAction,
  vatRate,
}: {
  requirements: LoadRequirementsView;
  compatibility: CompatibilityView;
  latestQuote: QuoteView | null;
  alreadyPublished?: boolean;
  sendQuoteAction: QuoteAction;
  publishLoadAction: QuoteAction;
  vatRate?: number;
}) {
  return (
    <div className="space-y-6">
      <LoadRequirementsPanel requirements={requirements} />
      <CompatibilitySummary compatibility={compatibility} />
      <SendQuoteForm
        loadId={requirements.loadId}
        latestQuote={latestQuote}
        sendQuoteAction={sendQuoteAction}
        vatRate={vatRate}
        defaultAmountCents={requirements.proposedPriceCents}
      />
      <PublishLoadForm
        loadId={requirements.loadId}
        latestQuote={latestQuote}
        compatibility={compatibility}
        alreadyPublished={alreadyPublished}
        publishLoadAction={publishLoadAction}
      />
    </div>
  );
}