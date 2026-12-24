'use client';

import { useMemo, useState, useTransition } from 'react';

import { offerLoadToCarriersAction } from '@/lib/logistics/carrier-selection-actions';

export type CarrierSelectionCopy = {
  title: string;
  recommendedTab: string;
  allTab: string;
  emptyRecommended: string;
  emptyAll: string;
  truckTypesLabel: string;
  noTruckTypes: string;
  compatibleBadge: string;
  partialBadge: string;
  incompatibleBadge: string;
  distanceLabel: (km: number) => string;
  scoreLabel: (score: number) => string;
  selectedCount: (count: number) => string;
  offerButton: string;
  offering: string;
  offerSuccess: (count: number) => string;
  offerError: string;
  noSelectionError: string;
  sentOffersTitle: string;
  alreadyOffered: string;
  offerStatus: Record<string, string>;
};

export type RecommendedCarrier = {
  companyId: string;
  name: string;
  score: number;
  compatible: boolean;
  truckTypes: string[];
  distanceKm: number | null;
  reasons: string[];
};

export type RegisteredCarrier = {
  companyId: string;
  name: string;
  truckTypes: string[];
};

export type SentOffer = {
  companyId: string;
  name: string;
  status: string;
  offeredAt: string;
};

type Props = {
  loadId: string;
  copy: CarrierSelectionCopy;
  recommended: RecommendedCarrier[];
  registered: RegisteredCarrier[];
  sentOffers: SentOffer[];
  /** Whether the load is still in a state that allows offering it. */
  canOffer?: boolean;
};

type Tab = 'recommended' | 'all';
type Feedback = { kind: 'success' | 'error'; message: string } | null;

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' });
}

export function CarrierSelection({
  loadId,
  copy,
  recommended,
  registered,
  sentOffers,
  canOffer = true,
}: Props) {
  const [tab, setTab] = useState<Tab>('recommended');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [pending, startTransition] = useTransition();

  const offeredIds = useMemo(() => new Set(sentOffers.map((offer) => offer.companyId)), [sentOffers]);

  function toggle(companyId: string) {
    if (offeredIds.has(companyId)) return;
    setFeedback(null);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(companyId)) {
        next.delete(companyId);
      } else {
        next.add(companyId);
      }
      return next;
    });
  }

  function submit() {
    const companyIds = Array.from(selected);
    if (companyIds.length === 0) {
      setFeedback({ kind: 'error', message: copy.noSelectionError });
      return;
    }
    setFeedback(null);
    startTransition(async () => {
      try {
        const result = await offerLoadToCarriersAction({ loadId, companyIds });
        if (result.ok) {
          setSelected(new Set());
          setFeedback({ kind: 'success', message: copy.offerSuccess(result.offered) });
        } else {
          setFeedback({ kind: 'error', message: result.error || copy.offerError });
        }
      } catch {
        setFeedback({ kind: 'error', message: copy.offerError });
      }
    });
  }

  function renderTruckTypes(truckTypes: string[]) {
    return (
      <p className="text-sm text-gray-600">
        <span className="font-medium">{copy.truckTypesLabel}: </span>
        {truckTypes.length > 0 ? truckTypes.join(', ') : copy.noTruckTypes}
      </p>
    );
  }

  function renderCheckbox(companyId: string, name: string) {
    const alreadyOffered = offeredIds.has(companyId);
    return (
      <input
        type="checkbox"
        className="mt-1 h-4 w-4"
        aria-label={name}
        checked={selected.has(companyId)}
        disabled={!canOffer || alreadyOffered || pending}
        onChange={() => toggle(companyId)}
      />
    );
  }

  function compatibilityBadge(carrier: RecommendedCarrier) {
    if (carrier.compatible) {
      return (
        <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-800">
          {copy.compatibleBadge}
        </span>
      );
    }
    if (carrier.score > 0) {
      return (
        <span className="rounded-full bg-yellow-100 px-2 py-0.5 text-xs font-medium text-yellow-800">
          {copy.partialBadge}
        </span>
      );
    }
    return (
      <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-700">
        {copy.incompatibleBadge}
      </span>
    );
  }

  return (
    <section aria-labelledby="carrier-selection-title" className="space-y-4">
      <h2 id="carrier-selection-title" className="text-lg font-semibold">
        {copy.title}
      </h2>

      <div role="tablist" className="flex gap-2 border-b">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'recommended'}
          className={`px-3 py-2 text-sm ${
            tab === 'recommended' ? 'border-b-2 border-black font-semibold' : 'text-gray-600'
          }`}
          onClick={() => setTab('recommended')}
        >
          {copy.recommendedTab} ({recommended.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'all'}
          className={`px-3 py-2 text-sm ${
            tab === 'all' ? 'border-b-2 border-black font-semibold' : 'text-gray-600'
          }`}
          onClick={() => setTab('all')}
        >
          {copy.allTab} ({registered.length})
        </button>
      </div>

      {tab === 'recommended' ? (
        recommended.length === 0 ? (
          <p className="text-sm text-gray-600">{copy.emptyRecommended}</p>
        ) : (
          <ul className="space-y-2" data-testid="recommended-carriers">
            {recommended.map((carrier) => (
              <li key={carrier.companyId} className="flex gap-3 rounded border p-3">
                {renderCheckbox(carrier.companyId, carrier.name)}
                <div className="flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{carrier.name}</span>
                    {compatibilityBadge(carrier)}
                    {offeredIds.has(carrier.companyId) ? (
                      <span className="rounded-full bg-blue-100 px-2 py-0.5 text-xs font-medium text-blue-800">
                        {copy.alreadyOffered}
                      </span>
                    ) : null}
                  </div>
                  {renderTruckTypes(carrier.truckTypes)}
                  <p className="text-xs text-gray-500">
                    {copy.scoreLabel(carrier.score)}
                    {carrier.distanceKm !== null
                      ? ` · ${copy.distanceLabel(Math.round(carrier.distanceKm))}`
                      : ''}
                  </p>
                  {carrier.reasons.length > 0 ? (
                    <ul className="list-disc pl-5 text-xs text-gray-500">
                      {carrier.reasons.map((reason) => (
                        <li key={reason}>{reason}</li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )
      ) : registered.length === 0 ? (
        <p className="text-sm text-gray-600">{copy.emptyAll}</p>
      ) : (
        <ul className="space-y-2" data-testid="registered-carriers">
          {registered.map((carrier) => (
            <li key={carrier.companyId} className="flex gap-3 rounded border p-3">
              {renderCheckbox(carrier.companyId, carrier.name)}
              <div className="flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{carrier.name}</span>
                  {offeredIds.has(carrier.companyId) ? (
                    <span className="rounded-full bg-blue-100 px-2 py-0.5 text-xs font-medium text-blue-800">
                      {copy.alreadyOffered}
                    </span>
                  ) : null}
                </div>
                {renderTruckTypes(carrier.truckTypes)}
              </div>
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          className="rounded bg-black px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
          disabled={!canOffer || pending || selected.size === 0}
          onClick={submit}
        >
          {pending ? copy.offering : copy.offerButton}
        </button>
        <span className="text-sm text-gray-600">{copy.selectedCount(selected.size)}</span>
      </div>

      {feedback ? (
        <p
          role={feedback.kind === 'error' ? 'alert' : 'status'}
          className={`text-sm ${feedback.kind === 'error' ? 'text-red-700' : 'text-green-700'}`}
        >
          {feedback.message}
        </p>
      ) : null}

      {sentOffers.length > 0 ? (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">{copy.sentOffersTitle}</h3>
          <ul className="space-y-1" data-testid="sent-offers">
            {sentOffers.map((offer) => (
              <li
                key={offer.companyId}
                className="flex items-center justify-between rounded border px-3 py-2 text-sm"
              >
                <span>{offer.name}</span>
                <span className="text-gray-600">
                  {copy.offerStatus[offer.status] ?? offer.status} · {formatDate(offer.offeredAt)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}