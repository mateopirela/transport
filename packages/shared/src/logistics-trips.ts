// Trips of Logística (L7, docs/plan-logistica.md §L7): the filters of the
// list, the closing list of a trip and what it may do, as pure rules. Nothing
// here authorizes anything: Postgres decides who reads and cancels
// (logistics_trips, logistics_cancel_trip).
import type { TripStatus } from './enums';
import { tripChecklistPending, type TripChecklistRow } from './trip-checklist';

/** Statuses of a trip that is over: "Historial" of the list. */
export const LOGISTICS_FINISHED_TRIP_STATUSES = [
  'closed',
  'cancelled',
] as const satisfies readonly TripStatus[];

/** The tabs of the list of trips of Logística, by the `vista` query parameter. */
export const LOGISTICS_TRIP_VIEWS = ['active', 'history', 'map', 'incidents'] as const;
export type LogisticsTripView = (typeof LOGISTICS_TRIP_VIEWS)[number];

const VIEW_PARAMS: Record<string, LogisticsTripView> = {
  activos: 'active',
  historial: 'history',
  mapa: 'map',
  incidencias: 'incidents',
};

/** The query value of a view (the default, active, has none). */
export const LOGISTICS_TRIP_VIEW_PARAMS: Record<LogisticsTripView, string | undefined> = {
  active: undefined,
  history: 'historial',
  map: 'mapa',
  incidents: 'incidencias',
};

export const LOGISTICS_TRIPS_PAGE_SIZE = 20;

export interface LogisticsTripFilters {
  view: LogisticsTripView;
  /** One status, inside the statuses of the view (never in the incidents view). */
  status: TripStatus | null;
  /** The incidents view: only the open ones or only the resolved ones. */
  incidentStatus: 'open' | 'resolved' | null;
  withOpenIncidents: boolean;
  delayed: boolean;
  search: string | null;
  page: number;
}

type Params = Record<string, string | string[] | undefined>;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** Statuses of each view (the map shows the trips on the road, whatever the filter). */
export function logisticsTripViewStatuses(
  view: LogisticsTripView,
  allStatuses: readonly TripStatus[],
): TripStatus[] {
  const finished = new Set<TripStatus>(LOGISTICS_FINISHED_TRIP_STATUSES);
  return allStatuses.filter((status) => (view === 'history') === finished.has(status));
}

/**
 * The filters of the list from untrusted query parameters. Anything unknown is
 * ignored; a status outside the view is dropped, so the page never asks for
 * an empty intersection.
 */
export function parseLogisticsTripFilters(
  params: Params,
  allStatuses: readonly TripStatus[],
): LogisticsTripFilters {
  const rawView = first(params.vista) ?? '';
  const view = Object.hasOwn(VIEW_PARAMS, rawView) ? (VIEW_PARAMS[rawView] ?? 'active') : 'active';
  const rawStatus = first(params.estado);
  const inView = logisticsTripViewStatuses(view, allStatuses);
  const status =
    view === 'incidents' ? null : (inView.find((candidate) => candidate === rawStatus) ?? null);
  const incidentStatus =
    view !== 'incidents'
      ? null
      : rawStatus === 'abiertas'
        ? 'open'
        : rawStatus === 'resueltas'
          ? 'resolved'
          : null;
  const search = first(params.q)?.trim().slice(0, 100) || null;
  const page = Number.parseInt(first(params.p) ?? '', 10);
  return {
    view,
    status,
    incidentStatus,
    withOpenIncidents: first(params.incidencias) === '1',
    delayed: first(params.retraso) === '1',
    search,
    page: Number.isInteger(page) && page >= 1 && page <= 10_000 ? page : 1,
  };
}

/** Statuses a trip may be cancelled from by Logística (L-D3): before it is in transit. */
export const LOGISTICS_CANCELLABLE_TRIP_STATUSES = [
  'pending_assignment',
  'assigned',
  'en_route_to_pickup',
  'at_pickup',
  'loading',
] as const satisfies readonly TripStatus[];

/** Whether Logística may cancel a trip in this status. In transit it opens an incident instead. */
export function canLogisticsCancelTrip(status: TripStatus): boolean {
  return (LOGISTICS_CANCELLABLE_TRIP_STATUSES as readonly TripStatus[]).includes(status);
}

/** Whether the trip is on the road (in transit or on its way to a stop) and not yet delivered. */
export function isLogisticsTripInTransit(status: TripStatus): boolean {
  return status === 'in_transit' || status === 'at_delivery' || status === 'unloading';
}

/** The closing list of a trip: its checklist and the final costs. */
export interface TripClosure {
  /** Required items of the checklist still undone (documents, photos, signed delivery). */
  pendingEvidence: number;
  /** The freight of the trip is registered (whether it exists, never its figures). */
  costsRegistered: boolean;
  /** Everything is in: the trip can be closed. */
  ready: boolean;
}

export function tripClosure(
  checklist: readonly TripChecklistRow[],
  costsRegistered: boolean,
): TripClosure {
  const pendingEvidence = tripChecklistPending(checklist);
  return { pendingEvidence, costsRegistered, ready: pendingEvidence === 0 && costsRegistered };
}
