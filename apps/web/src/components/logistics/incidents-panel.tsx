'use client';

import { useMemo, useState, useTransition } from 'react';

export const INCIDENT_TYPES = ['theft', 'accident', 'delay', 'damage', 'claim'] as const;
export type IncidentType = (typeof INCIDENT_TYPES)[number];

export const INCIDENT_STATUSES = ['open', 'in_progress', 'resolved'] as const;
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number];

export interface IncidentFollowUp {
  id: string;
  at: string;
  author: string;
  note: string;
}

export interface IncidentItem {
  id: string;
  tripId: string;
  tripRef: string;
  type: IncidentType;
  status: IncidentStatus;
  description: string;
  reportedAt: string;
  resolvedAt?: string | null;
  followUps: IncidentFollowUp[];
}

/** Spanish UI texts come from packages/shared/src/copy/logistics.ts and are passed in by the page. */
export interface IncidentsPanelLabels {
  title: string;
  filterType: string;
  filterStatus: string;
  filterSearch: string;
  searchPlaceholder: string;
  all: string;
  types: Record<IncidentType, string>;
  statuses: Record<IncidentStatus, string>;
  empty: string;
  emptyFiltered: string;
  clearFilters: string;
  reportedAt: string;
  resolvedAt: string;
  followUps: string;
  noFollowUps: string;
  viewTrip: string;
  markInProgress: string;
  markResolved: string;
  reopen: string;
  updateError: string;
  count: (shown: number, total: number) => string;
}

export interface IncidentStatusResult {
  ok: boolean;
  error?: string;
}

export interface IncidentsPanelProps {
  incidents: IncidentItem[];
  labels: IncidentsPanelLabels;
  /** Base path for trip links. Defaults to /logistica/viajes. */
  tripBasePath?: string;
  /** Optional server action to change the follow-up status. When absent the panel is read-only. */
  onChangeStatus?: (incidentId: string, status: IncidentStatus) => Promise<IncidentStatusResult>;
}

const STATUS_STYLES: Record<IncidentStatus, string> = {
  open: 'bg-red-100 text-red-800',
  in_progress: 'bg-amber-100 text-amber-800',
  resolved: 'bg-green-100 text-green-800',
};

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' });
}

export function IncidentsPanel({
  incidents,
  labels,
  tripBasePath = '/logistica/viajes',
  onChangeStatus,
}: IncidentsPanelProps) {
  const [typeFilter, setTypeFilter] = useState<IncidentType | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<IncidentStatus | 'all'>('all');
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return incidents.filter((incident) => {
      if (typeFilter !== 'all' && incident.type !== typeFilter) return false;
      if (statusFilter !== 'all' && incident.status !== statusFilter) return false;
      if (term && !incident.tripRef.toLowerCase().includes(term)) return false;
      return true;
    });
  }, [incidents, typeFilter, statusFilter, search]);

  const hasFilters = typeFilter !== 'all' || statusFilter !== 'all' || search.trim() !== '';

  function clearFilters() {
    setTypeFilter('all');
    setStatusFilter('all');
    setSearch('');
  }

  function changeStatus(incidentId: string, status: IncidentStatus) {
    if (!onChangeStatus) return;
    setError(null);
    setPendingId(incidentId);
    startTransition(async () => {
      try {
        const result = await onChangeStatus(incidentId, status);
        if (!result.ok) setError(result.error ?? labels.updateError);
      } catch {
        setError(labels.updateError);
      } finally {
        setPendingId(null);
      }
    });
  }

  return (
    <section aria-labelledby="incidents-panel-title" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 id="incidents-panel-title" className="text-lg font-semibold">
          {labels.title}
        </h2>
        <p className="text-sm text-gray-600" aria-live="polite">
          {labels.count(filtered.length, incidents.length)}
        </p>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{labels.filterType}</span>
          <select
            className="rounded border border-gray-300 px-2 py-1"
            value={typeFilter}
            onChange={(event) => setTypeFilter(event.target.value as IncidentType | 'all')}
          >
            <option value="all">{labels.all}</option>
            {INCIDENT_TYPES.map((type) => (
              <option key={type} value={type}>
                {labels.types[type]}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{labels.filterStatus}</span>
          <select
            className="rounded border border-gray-300 px-2 py-1"
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value as IncidentStatus | 'all')}
          >
            <option value="all">{labels.all}</option>
            {INCIDENT_STATUSES.map((status) => (
              <option key={status} value={status}>
                {labels.statuses[status]}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{labels.filterSearch}</span>
          <input
            type="search"
            className="rounded border border-gray-300 px-2 py-1"
            value={search}
            placeholder={labels.searchPlaceholder}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>

        {hasFilters ? (
          <button
            type="button"
            className="rounded border border-gray-300 px-3 py-1 text-sm hover:bg-gray-50"
            onClick={clearFilters}
          >
            {labels.clearFilters}
          </button>
        ) : null}
      </div>

      {error ? (
        <p role="alert" className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          {error}
        </p>
      ) : null}

      {filtered.length === 0 ? (
        <p className="rounded border border-dashed border-gray-300 px-4 py-6 text-center text-sm text-gray-600">
          {incidents.length === 0 ? labels.empty : labels.emptyFiltered}
        </p>
      ) : (
        <ul className="space-y-3">
          {filtered.map((incident) => {
            const isOpen = expanded === incident.id;
            const busy = isPending && pendingId === incident.id;
            return (
              <li key={incident.id} className="rounded border border-gray-200 p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{labels.types[incident.type]}</span>
                      <span
                        className={`rounded px-2 py-0.5 text-xs font-medium ${STATUS_STYLES[incident.status]}`}
                      >
                        {labels.statuses[incident.status]}
                      </span>
                    </div>
                    <p className="text-sm text-gray-700">{incident.description}</p>
                    <p className="text-xs text-gray-500">
                      <a
                        className="underline"
                        href={`${tripBasePath}/${encodeURIComponent(incident.tripId)}`}
                      >
                        {labels.viewTrip}: {incident.tripRef}
                      </a>
                      {' · '}
                      {labels.reportedAt}: {formatDate(incident.reportedAt)}
                      {incident.resolvedAt
                        ? ` · ${labels.resolvedAt}: ${formatDate(incident.resolvedAt)}`
                        : ''}
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {onChangeStatus && incident.status === 'open' ? (
                      <button
                        type="button"
                        disabled={busy}
                        className="rounded border border-gray-300 px-3 py-1 text-sm hover:bg-gray-50 disabled:opacity-50"
                        onClick={() => changeStatus(incident.id, 'in_progress')}
                      >
                        {labels.markInProgress}
                      </button>
                    ) : null}
                    {onChangeStatus && incident.status !== 'resolved' ? (
                      <button
                        type="button"
                        disabled={busy}
                        className="rounded border border-gray-300 px-3 py-1 text-sm hover:bg-gray-50 disabled:opacity-50"
                        onClick={() => changeStatus(incident.id, 'resolved')}
                      >
                        {labels.markResolved}
                      </button>
                    ) : null}
                    {onChangeStatus && incident.status === 'resolved' ? (
                      <button
                        type="button"
                        disabled={busy}
                        className="rounded border border-gray-300 px-3 py-1 text-sm hover:bg-gray-50 disabled:opacity-50"
                        onClick={() => changeStatus(incident.id, 'open')}
                      >
                        {labels.reopen}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      className="rounded border border-gray-300 px-3 py-1 text-sm hover:bg-gray-50"
                      onClick={() => setExpanded(isOpen ? null : incident.id)}
                    >
                      {labels.followUps} ({incident.followUps.length})
                    </button>
                  </div>
                </div>

                {isOpen ? (
                  <div className="mt-3 border-t border-gray-100 pt-3">
                    {incident.followUps.length === 0 ? (
                      <p className="text-sm text-gray-600">{labels.noFollowUps}</p>
                    ) : (
                      <ol className="space-y-2">
                        {incident.followUps.map((followUp) => (
                          <li key={followUp.id} className="text-sm">
                            <p className="text-xs text-gray-500">
                              {formatDate(followUp.at)} · {followUp.author}
                            </p>
                            <p className="text-gray-800">{followUp.note}</p>
                          </li>
                        ))}
                      </ol>
                    )}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}