import { UNIT_TYPES, type UnitType } from '@transport/shared';

// The available trucks of Cargas (L6), read from the URL. Pure: the query string
// is untrusted, so each value is checked here before it reaches the RPC (which
// checks again).

/** Rows per page of the available trucks. */
export const TRUCKS_PAGE_SIZE = 25;

/** The `vista` value of Cargas that shows the trucks instead of the loads. */
export const TRUCKS_VIEW = 'camiones';

/** Longest text the location filter takes (the RPC refuses more). */
export const TRUCK_LOCATION_MAX = 100;

export interface TruckFilters {
  unitType: UnitType | null;
  location: string | null;
}

type Params = Record<string, string | string[] | undefined>;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** Whether the URL asks for the trucks view. */
export function isTrucksView(params: Params): boolean {
  return first(params.vista) === TRUCKS_VIEW;
}

/** The filters of the URL; anything malformed is ignored, as if it were not there. */
export function parseTruckFilters(params: Params): TruckFilters {
  const type = first(params.tipo)?.trim();
  const location = first(params.ubicacion)?.trim() ?? '';
  return {
    unitType: UNIT_TYPES.find((unit) => unit === type) ?? null,
    location: location === '' ? null : location.slice(0, TRUCK_LOCATION_MAX),
  };
}

/** The filters as URL parameters (what is not set is left out). */
export function truckFilterParams(filters: TruckFilters): Record<string, string> {
  return {
    ...(filters.unitType ? { tipo: filters.unitType } : {}),
    ...(filters.location ? { ubicacion: filters.location } : {}),
  };
}

/** Whether any filter is set. */
export function hasTruckFilters(filters: TruckFilters): boolean {
  return Object.keys(truckFilterParams(filters)).length > 0;
}
