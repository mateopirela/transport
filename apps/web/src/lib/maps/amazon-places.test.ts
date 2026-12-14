import { afterEach, describe, expect, it, vi } from 'vitest';

import { placeFromAmazon } from '@/lib/loads/places';

import {
  PlacesRequestError,
  autocompletePlaces,
  getPlace,
  isPermanentPlacesError,
} from './amazon-places';

const options = { key: 'web-key', region: 'us-east-1' };
const ok = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });

function stubFetch(answer: () => Response) {
  const calls: { url: string; init: RequestInit }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init: RequestInit) => {
      calls.push({ url, init });
      return Promise.resolve(answer());
    }),
  );
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('autocompletePlaces (AWS2)', () => {
  it('asks Places v2 for addresses in Mexico, in Spanish, with the key', async () => {
    const calls = stubFetch(() =>
      ok({
        ResultItems: [
          {
            PlaceId: 'p1',
            Title: 'Av. Constitución 100',
            Address: { Label: 'Av. Constitución 100, Monterrey, N.L., México' },
          },
          { PlaceId: 'p2', Title: 'Monterrey, N.L., México' },
          { Title: 'sin id' },
        ],
      }),
    );
    const found = await autocompletePlaces('  Av. Constitución  ', options);
    expect(found).toEqual([
      { id: 'p1', title: 'Av. Constitución 100, Monterrey, N.L., México' },
      { id: 'p2', title: 'Monterrey, N.L., México' },
    ]);
    const [call] = calls;
    const url = new URL(call?.url ?? '');
    expect(url.origin + url.pathname).toBe(
      'https://places.geo.us-east-1.amazonaws.com/v2/autocomplete',
    );
    expect(url.searchParams.get('key')).toBe('web-key');
    expect(call?.init.referrerPolicy).toBe('strict-origin');
    expect(JSON.parse(String(call?.init.body))).toEqual({
      QueryText: 'Av. Constitución',
      MaxResults: 5,
      Language: 'es',
      Filter: { IncludeCountries: ['MEX'] },
    });
  });

  it('asks nothing for fewer than 3 characters', async () => {
    const calls = stubFetch(() => ok({}));
    expect(await autocompletePlaces('Av', options)).toEqual([]);
    expect(calls).toHaveLength(0);
  });

  it('fails with the status, so the form can fall back', async () => {
    stubFetch(() => new Response('{}', { status: 403 }));
    await expect(autocompletePlaces('Monterrey', options)).rejects.toThrow('(403)');
  });
});

describe('getPlace', () => {
  it('asks for a place to store and reads its address and point', async () => {
    const calls = stubFetch(() =>
      ok({
        PlaceId: 'p1',
        Title: 'Av. Constitución 100',
        Position: [-100.3161, 25.6866],
        Address: {
          Label: 'Av. Constitución 100, Centro, 64000 Monterrey, N.L., México',
          Locality: 'Monterrey',
          SubRegion: { Name: 'Monterrey' },
          Region: { Code: 'NL', Name: 'Nuevo León' },
        },
      }),
    );
    const place = await getPlace('id/with spaces', options);
    const url = new URL(calls[0]?.url ?? '');
    expect(url.pathname).toBe('/v2/place/id%2Fwith%20spaces');
    expect(url.searchParams.get('intended-use')).toBe('Storage');
    expect(url.searchParams.get('language')).toBe('es');
    expect(place).toEqual({
      id: 'p1',
      label: 'Av. Constitución 100, Centro, 64000 Monterrey, N.L., México',
      locality: 'Monterrey',
      subRegion: 'Monterrey',
      region: 'Nuevo León',
      lat: 25.6866,
      lng: -100.3161,
    });
  });

  it('fails with a permanent error when the key refuses details', async () => {
    stubFetch(() => new Response('{}', { status: 403 }));
    const error: unknown = await getPlace('p1', options).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PlacesRequestError);
    expect(isPermanentPlacesError(error)).toBe(true);
  });

  it('fails with a transient error on a 5xx, so the person can pick again', async () => {
    stubFetch(() => new Response('{}', { status: 503 }));
    const error: unknown = await getPlace('p1', options).catch((e: unknown) => e);
    expect(isPermanentPlacesError(error)).toBe(false);
  });
});

describe('isPermanentPlacesError', () => {
  it('is true only for a refused request, not for throttling, 5xx or the network', () => {
    expect(isPermanentPlacesError(new PlacesRequestError('GetPlace', 403))).toBe(true);
    expect(isPermanentPlacesError(new PlacesRequestError('GetPlace', 400))).toBe(true);
    expect(isPermanentPlacesError(new PlacesRequestError('GetPlace', 429))).toBe(false);
    expect(isPermanentPlacesError(new PlacesRequestError('Autocomplete', 500))).toBe(false);
    expect(isPermanentPlacesError(new TypeError('Failed to fetch'))).toBe(false);
  });
});

describe('placeFromAmazon', () => {
  const base = {
    id: 'p1',
    label: 'Av. Vallarta 500, Guadalajara, Jal., México',
    locality: 'Guadalajara',
    region: 'Jalisco',
    lat: 20.67,
    lng: -103.36,
  };

  it('keeps address, point, city and state, with the id marked as Amazon’s', () => {
    expect(placeFromAmazon(base)).toEqual({
      address: base.label,
      city: 'Guadalajara',
      state: 'Jalisco',
      lat: '20.67',
      lng: '-103.36',
      placeId: 'aws:p1',
    });
  });

  it('falls back to the municipality, and to the state for Mexico City', () => {
    expect(placeFromAmazon({ ...base, locality: null, subRegion: 'Zapopan' })?.city).toBe(
      'Zapopan',
    );
    expect(
      placeFromAmazon({ ...base, locality: null, subRegion: null, region: 'Ciudad de México' })
        ?.city,
    ).toBe('Ciudad de México');
  });

  it('refuses a place without point, city or state', () => {
    expect(placeFromAmazon({ ...base, lat: null })).toBeNull();
    expect(placeFromAmazon({ ...base, locality: null, subRegion: null })).toBeNull();
    expect(placeFromAmazon({ ...base, region: null })).toBeNull();
    expect(placeFromAmazon({ ...base, label: ' ' })).toBeNull();
  });

  it('drops an id longer than the load keeps', () => {
    expect(placeFromAmazon({ ...base, id: 'x'.repeat(400) })?.placeId).toBe('');
  });
});
