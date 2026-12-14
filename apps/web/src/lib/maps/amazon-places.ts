// Amazon Location Places v2 for the load form (AWS2): Autocomplete while the
// person types and GetPlace for the suggestion they pick. Browser-only, with
// the web key (restricted by referrer to these two actions and map tiles).
//
// GetPlace asks for `IntendedUse=Storage`: the load keeps the address and the
// point, and Amazon's terms require it for results that are stored
// (Autocomplete results are never stored: only the id of the one picked is
// used, to ask GetPlace).
import { amazonPlacesBase } from '@transport/shared';

import type { AmazonPlaceFields } from '@/lib/loads/places';

import { AMAZON_REFERRER_POLICY } from './referrer';

export interface PlaceSuggestion {
  id: string;
  /** What the list shows ("Av. Constitución 100, Monterrey, N.L., México"). */
  title: string;
}

interface Options {
  key: string;
  region: string;
  signal?: AbortSignal;
}

/** A request to Places that the service answered with an error status. */
export class PlacesRequestError extends Error {
  constructor(
    readonly operation: 'Autocomplete' | 'GetPlace',
    readonly status: number,
  ) {
    super(`${operation} failed (${status})`);
    this.name = 'PlacesRequestError';
  }
}

/**
 * True when retrying cannot help: the key, its restrictions or the request
 * were refused (a 4xx other than throttling). The field then uses the preset
 * cities, as it does when Google's widget fails.
 */
export function isPermanentPlacesError(error: unknown): boolean {
  return (
    error instanceof PlacesRequestError &&
    error.status >= 400 &&
    error.status < 500 &&
    error.status !== 429
  );
}

/** Fewer characters than this ask for nothing (each request is billed). */
export const MIN_QUERY_LENGTH = 3;
/** Autocomplete takes at most 200 characters. */
const MAX_QUERY_LENGTH = 200;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : null;

/** Suggestions in Mexico for what the person typed; [] for a short query. */
export async function autocompletePlaces(
  query: string,
  { key, region, signal }: Options,
): Promise<PlaceSuggestion[]> {
  const typed = query.trim().slice(0, MAX_QUERY_LENGTH);
  if (typed.length < MIN_QUERY_LENGTH) return [];
  const response = await fetch(
    `${amazonPlacesBase(region)}/autocomplete?${new URLSearchParams({ key })}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      referrerPolicy: AMAZON_REFERRER_POLICY,
      body: JSON.stringify({
        QueryText: typed,
        MaxResults: 5,
        Language: 'es',
        Filter: { IncludeCountries: ['MEX'] },
      }),
      signal,
    },
  );
  if (!response.ok) throw new PlacesRequestError('Autocomplete', response.status);
  const body = (await response.json()) as unknown;
  const items = isObject(body) && Array.isArray(body.ResultItems) ? body.ResultItems : [];
  return items.filter(isObject).flatMap((item) => {
    const id = text(item.PlaceId);
    const address = isObject(item.Address) ? text(item.Address.Label) : null;
    const title = address ?? text(item.Title);
    return id && title ? [{ id, title }] : [];
  });
}

/** The address and point of a picked suggestion (GetPlace, to be stored). */
export async function getPlace(
  id: string,
  { key, region, signal }: Options,
): Promise<AmazonPlaceFields> {
  const params = new URLSearchParams({ 'intended-use': 'Storage', language: 'es', key });
  const response = await fetch(
    `${amazonPlacesBase(region)}/place/${encodeURIComponent(id)}?${params}`,
    { method: 'GET', referrerPolicy: AMAZON_REFERRER_POLICY, signal },
  );
  if (!response.ok) throw new PlacesRequestError('GetPlace', response.status);
  const body = (await response.json()) as unknown;
  if (!isObject(body)) return { id };
  const address = isObject(body.Address) ? body.Address : {};
  const name = (value: unknown) => (isObject(value) ? text(value.Name) : null);
  const position = Array.isArray(body.Position) ? body.Position : [];
  return {
    id: text(body.PlaceId) ?? id,
    label: text(address.Label) ?? text(body.Title),
    locality: text(address.Locality),
    subRegion: name(address.SubRegion),
    region: name(address.Region),
    lng: typeof position[0] === 'number' ? position[0] : null,
    lat: typeof position[1] === 'number' ? position[1] : null,
  };
}
