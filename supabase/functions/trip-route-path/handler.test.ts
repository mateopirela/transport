// deno test supabase/functions/trip-route-path — Edge Function
// `trip-route-path` (T5, W5) with simulated Auth, PostgREST, HERE and Google
// Routes (no network, no keys).
import assert from 'node:assert/strict';

import { createLogger } from '../../../packages/shared/src/observability/logger.ts';
import { decodePolyline, encodePolyline } from '../../../packages/shared/src/roads/route-path.ts';
import { truckProfile, truckProfileKey } from '../../../packages/shared/src/roads/truck.ts';
import {
  GOOGLE_ROUTES_URL,
  handleTripRoutePath,
  intermediates,
  routePathKey,
  MAX_INTERMEDIATES,
  type Dependencies,
} from './handler.ts';
import { HERE_ROUTES_URL, parseHereRoute } from './here.ts';
import { amazonRoutesUrl } from '../../../packages/shared/src/maps/provider.ts';
import { AMAZON_MAX_WAYPOINTS, amazonRoutesRequest, parseAmazonRoute } from './amazon.ts';

const USER = 'a3400000-0000-4000-8000-000000000001';
const TRIP = 'b3400000-0000-4000-8000-000000000001';
const ASSIGNED_AT = '2026-12-04T10:00:00+00:00';
const POINTS = [
  { lat: 25.6866, lng: -100.3161 },
  { lat: 23.0, lng: -102.0 },
  { lat: 20.6597, lng: -103.3496 },
];
const ROAD = encodePolyline([
  { lat: 25.6866, lng: -100.3161 },
  { lat: 24.5, lng: -101.2 },
  { lat: 23.0, lng: -102.0 },
  { lat: 20.6597, lng: -103.3496 },
]);

const HERE_POINTS = [
  { lat: 25.6866, lng: -100.3161 },
  { lat: 24.1, lng: -100.9 },
  { lat: 23.0, lng: -102.0 },
  { lat: 20.6597, lng: -103.3496 },
];
const HERE_ROAD = encodePolyline(HERE_POINTS);
// A loaded 5-axle dry van: 16 t of tare and 20 t of cargo.
const TRUCK = { kind: 'trailer', unitType: 'dry_van', axles: 5, cargoKg: 20_000, hazmat: false };
const PROFILE_KEY = `here:${truckProfileKey(truckProfile(TRUCK))}`;

/** HERE's flexible polyline of some points (version 1, precision 5). */
function flexible(points: readonly { lat: number; lng: number }[]): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let out = 'BF';
  const last = [0, 0];
  for (const p of points) {
    [p.lat, p.lng].forEach((degrees, i) => {
      const scaled = Math.round(degrees * 1e5);
      const delta = scaled - (last[i] ?? 0);
      last[i] = scaled;
      let value = delta < 0 ? -2 * delta - 1 : 2 * delta;
      while (value >= 32) {
        out += alphabet.charAt((value % 32) + 32);
        value = Math.floor(value / 32);
      }
      out += alphabet.charAt(value);
    });
  }
  return out;
}

const hereBody = (section: Record<string, unknown> = {}) => ({
  routes: [
    {
      sections: [
        {
          polyline: flexible(HERE_POINTS),
          summary: {
            length: 805_500,
            tolls: { total: { type: 'value', currency: 'MXN', value: 1234.5 } },
          },
          tolls: [{ fares: [] }],
          ...section,
        },
      ],
    },
  ],
});

const AMAZON_URL = amazonRoutesUrl('us-east-1');
const AMAZON_POINTS = [
  { lat: 25.6866, lng: -100.3161 },
  { lat: 24.3, lng: -101.0 },
  { lat: 23.0, lng: -102.0 },
  { lat: 20.6597, lng: -103.3496 },
];
const AMAZON_ROAD = encodePolyline(AMAZON_POINTS);
const AMAZON_PROFILE_KEY = `aws:${truckProfileKey(truckProfile(TRUCK))}`;

const amazonBody = (
  over: { route?: Record<string, unknown>; leg?: Record<string, unknown> } = {},
) => ({
  LegGeometryFormat: 'FlexiblePolyline',
  Notices: [],
  Routes: [
    {
      Legs: [
        {
          Geometry: { Polyline: flexible(AMAZON_POINTS) },
          TravelMode: 'Truck',
          Type: 'Vehicle',
          VehicleLegDetails: { Notices: [], Tolls: [{ Country: 'MEX' }], ...over.leg },
        },
      ],
      Summary: {
        Distance: 800_000,
        Tolls: { Total: { Currency: 'MXN', Estimate: false, Range: false, Value: 2345.6 } },
      },
      ...over.route,
    },
  ],
});

interface Call {
  url: string;
  init: RequestInit;
}

type Answer = () => Response | Promise<Response>;

const ok = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function setup(options: {
  env?: Record<string, string | undefined>;
  user?: Answer;
  rateLimit?: Answer;
  request?: Answer;
  routes?: Answer;
  here?: Answer;
  amazon?: Answer;
  store?: Answer;
  cacheGet?: Answer;
  cachePut?: Answer;
  loadRequest?: Answer;
  loadPoints?: Answer;
}) {
  const calls: Call[] = [];
  const lines: string[] = [];
  const env: Record<string, string | undefined> = {
    SUPABASE_URL: 'http://supabase.test',
    SUPABASE_ANON_KEY: 'anon-key',
    SUPABASE_SERVICE_ROLE_KEY: 'service-key',
    GOOGLE_ROUTES_API_KEY: 'routes-key',
    ...options.env,
  };
  const deps: Dependencies = {
    env: (name) => env[name],
    log: createLogger({ service: 'test', sink: (_level, line) => lines.push(line) }),
    fetch: async (url, init) => {
      calls.push({ url, init });
      if (url.endsWith('/auth/v1/user')) return (options.user ?? (() => ok({ id: USER })))();
      if (url.endsWith('/rpc/consume_rate_limit')) return (options.rateLimit ?? (() => ok(0)))();
      if (url.endsWith('/rpc/request_trip_route_path')) {
        return (
          options.request ??
          (() => ok([{ assigned_at: ASSIGNED_AT, points: POINTS, truck: TRUCK, provider: null }]))
        )();
      }
      if (url.endsWith('/rpc/request_load_route_path'))
        return (options.loadRequest ?? (() => ok(null)))();
      if (url.endsWith('/rpc/load_route_points_service'))
        return (options.loadPoints ?? (() => ok([{ points: POINTS, truck: TRUCK }])))();
      if (url.startsWith(HERE_ROUTES_URL)) return (options.here ?? (() => ok(hereBody())))();
      if (url.startsWith(AMAZON_URL)) return (options.amazon ?? (() => ok(amazonBody())))();
      if (url === GOOGLE_ROUTES_URL) {
        return (
          options.routes ??
          (() => ok({ routes: [{ polyline: { encodedPolyline: ROAD }, distanceMeters: 812_000 }] }))
        )();
      }
      if (url.endsWith('/rpc/get_route_path_service'))
        return (options.cacheGet ?? (() => ok(null)))();
      if (url.endsWith('/rpc/put_route_path_service'))
        return (options.cachePut ?? (() => ok(null)))();
      if (url.endsWith('/rpc/store_trip_route_path_service'))
        return (options.store ?? (() => ok(true)))();
      throw new Error(`unexpected ${url}`);
    },
  };
  return { deps, calls, lines };
}

const CACHED = {
  polyline: ROAD,
  provider: 'google',
  tollsCents: null,
  fetchedAt: '2026-12-01T00:00:00+00:00',
};

const post = (
  body: unknown,
  headers: Record<string, string> = { Authorization: 'Bearer user-jwt' },
) =>
  new Request('http://fn.test/trip-route-path', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

const bodyOf = (call: Call | undefined) =>
  JSON.parse(String(call?.init.body)) as Record<string, unknown>;
const headersOf = (call: Call | undefined) => call?.init.headers as Record<string, string>;

Deno.test('draws the road with Routes and stores it with the service role', async () => {
  const { deps, calls, lines } = setup({});
  const response = await handleTripRoutePath(post({ tripId: TRIP.toUpperCase() }), deps);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { source: 'road' });

  const request = calls.find((c) => c.url.endsWith('/rpc/request_trip_route_path'));
  assert.deepEqual(bodyOf(request), { p_trip_id: TRIP });
  assert.equal(
    headersOf(request).Authorization,
    'Bearer user-jwt',
    'the authorization runs as the user',
  );

  const routes = calls.find((c) => c.url === GOOGLE_ROUTES_URL);
  assert.equal(headersOf(routes)['X-Goog-Api-Key'], 'routes-key');
  assert.equal(
    headersOf(routes)['X-Goog-FieldMask'],
    'routes.polyline.encodedPolyline,routes.distanceMeters',
  );
  const sent = bodyOf(routes) as {
    origin: unknown;
    destination: unknown;
    intermediates: { via?: boolean; location: { latLng: { latitude: number } } }[];
  };
  assert.deepEqual(sent.origin, {
    location: { latLng: { latitude: 25.6866, longitude: -100.3161 } },
  });
  assert.equal(sent.intermediates.length, 1);
  assert.equal(
    sent.intermediates[0]?.via,
    true,
    'the corridor points are passed through, not stops',
  );

  const store = calls.find((c) => c.url.endsWith('/rpc/store_trip_route_path_service'));
  assert.deepEqual(bodyOf(store), {
    p_trip_id: TRIP,
    p_assigned_at: ASSIGNED_AT,
    p_polyline: ROAD,
    p_provider: 'google',
    p_truck: null,
    p_tolls_cents: null,
    p_tolls_at: null,
    p_distance_m: 812_000,
  });
  assert.equal(headersOf(store).Authorization, 'Bearer service-key');
  assert.ok(!lines.join('\n').includes('routes-key'), 'the key never reaches the logs');
  assert.ok(!lines.join('\n').includes(ROAD), 'nor the trace');
});

Deno.test(
  'without the key the trip keeps its approximate trace and Routes is never called',
  async () => {
    const { deps, calls } = setup({ env: { GOOGLE_ROUTES_API_KEY: undefined } });
    const response = await handleTripRoutePath(post({ tripId: TRIP }), deps);
    assert.deepEqual(await response.json(), { source: 'approximate' });
    assert.ok(!calls.some((c) => c.url === GOOGLE_ROUTES_URL));
    assert.ok(!calls.some((c) => c.url.endsWith('/rpc/store_trip_route_path_service')));
  },
);

Deno.test(
  'when Routes fails, answers nothing usable or throws, the approximate trace stays',
  async () => {
    for (const routes of [
      () => ok({ error: { message: 'API not enabled' } }, 403),
      () => ok({ routes: [] }),
      () => ok({ routes: [{ polyline: { encodedPolyline: '~' } }] }),
      () => Promise.reject(new Error('timeout')),
    ]) {
      const { deps, calls } = setup({ routes });
      const response = await handleTripRoutePath(post({ tripId: TRIP }), deps);
      assert.deepEqual(await response.json(), { source: 'approximate' });
      assert.ok(!calls.some((c) => c.url.endsWith('/rpc/store_trip_route_path_service')));
    }
  },
);

Deno.test(
  'a trace Postgres refuses (it does not join the ends) leaves the approximate one',
  async () => {
    const { deps } = setup({
      store: () => ok({ code: '22023', message: 'invalid polyline' }, 400),
    });
    const response = await handleTripRoutePath(post({ tripId: TRIP }), deps);
    assert.deepEqual(await response.json(), { source: 'approximate' });
  },
);

Deno.test('a trip assigned again meanwhile is not overwritten', async () => {
  const { deps } = setup({ store: () => ok(false) });
  const response = await handleTripRoutePath(post({ tripId: TRIP }), deps);
  assert.deepEqual(await response.json(), { source: 'unchanged' });
});

Deno.test('nothing to do (already by road, no route, asked just now): no Routes call', async () => {
  const { deps, calls } = setup({ request: () => ok([]) });
  const response = await handleTripRoutePath(post({ tripId: TRIP }), deps);
  assert.deepEqual(await response.json(), { source: 'unchanged' });
  assert.ok(!calls.some((c) => c.url === GOOGLE_ROUTES_URL));
});

Deno.test('a trip the user cannot read is a 404, the same as an unknown one', async () => {
  const { deps, calls } = setup({
    request: () => ok({ code: '42501', message: 'trip not found' }, 403),
  });
  const response = await handleTripRoutePath(post({ tripId: TRIP }), deps);
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: 'not_found' });
  assert.ok(!calls.some((c) => c.url === GOOGLE_ROUTES_URL));
});

Deno.test('no session, a token Auth refuses, or a bad body: nothing is asked', async () => {
  let { deps, calls } = setup({});
  let response = await handleTripRoutePath(post({ tripId: TRIP }, {}), deps);
  assert.equal(response.status, 401);
  assert.equal(calls.length, 0);

  ({ deps, calls } = setup({ user: () => ok({ msg: 'invalid JWT' }, 401) }));
  response = await handleTripRoutePath(post({ tripId: TRIP }), deps);
  assert.equal(response.status, 401);
  assert.equal(calls.length, 1);

  for (const body of ['{', { tripId: 'not-a-uuid' }, [TRIP], { trip: TRIP }]) {
    ({ deps, calls } = setup({}));
    response = await handleTripRoutePath(post(body), deps);
    assert.equal(response.status, 400);
    assert.equal(calls.length, 0);
  }
});

Deno.test('the rate limit refuses with Retry-After', async () => {
  const { deps, calls } = setup({ rateLimit: () => ok(17) });
  const response = await handleTripRoutePath(post({ tripId: TRIP }), deps);
  assert.equal(response.status, 429);
  assert.equal(response.headers.get('Retry-After'), '17');
  assert.ok(!calls.some((c) => c.url.endsWith('/rpc/request_trip_route_path')));
});

Deno.test('only POST (and the CORS preflight)', async () => {
  const { deps } = setup({});
  const preflight = await handleTripRoutePath(
    new Request('http://fn.test', { method: 'OPTIONS' }),
    deps,
  );
  assert.equal(preflight.status, 204);
  const get = await handleTripRoutePath(new Request('http://fn.test', { method: 'GET' }), deps);
  assert.equal(get.status, 405);
});

Deno.test('without the Supabase environment it fails closed', async () => {
  const { deps, calls } = setup({ env: { SUPABASE_SERVICE_ROLE_KEY: undefined } });
  const response = await handleTripRoutePath(post({ tripId: TRIP }), deps);
  assert.equal(response.status, 500);
  assert.equal(calls.length, 0);
});

Deno.test(
  'more points than Routes takes are thinned evenly, keeping the first and the last',
  () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ lat: 20 + i / 10, lng: -100 }));
    const inner = intermediates(many);
    assert.equal(inner.length, MAX_INTERMEDIATES);
    assert.deepEqual(inner[0], many[1]);
    assert.deepEqual(inner.at(-1), many.at(-2));
    assert.deepEqual(intermediates(POINTS), [POINTS[1]]);
  },
);

Deno.test('a cached trace is reused: no Routes call, and it works without the key', async () => {
  const { deps, calls } = setup({
    cacheGet: () => ok(null),
    env: { GOOGLE_ROUTES_API_KEY: undefined },
  });
  const googleKey = await routePathKey('google', POINTS);
  const answer = deps.fetch;
  deps.fetch = (url, init) =>
    url.endsWith('/rpc/get_route_path_service') && bodyOf({ url, init }).p_key === googleKey
      ? (calls.push({ url, init }), Promise.resolve(ok(CACHED)))
      : answer(url, init);
  const response = await handleTripRoutePath(post({ tripId: TRIP }), deps);
  assert.deepEqual(await response.json(), { source: 'road' });
  assert.ok(!calls.some((c) => c.url === GOOGLE_ROUTES_URL), 'Routes is not paid again');
  assert.ok(!calls.some((c) => c.url.endsWith('/rpc/put_route_path_service')));
  const [first, get] = calls.filter((c) => c.url.endsWith('/rpc/get_route_path_service'));
  assert.equal(bodyOf(first).p_key, await routePathKey(PROFILE_KEY, POINTS), 'HERE goes first');
  assert.equal(bodyOf(get).p_key, googleKey);
  assert.equal(
    headersOf(get).Authorization,
    'Bearer service-key',
    "the cache is the service role's",
  );
});

Deno.test('a fresh Routes answer is cached by its points', async () => {
  const { deps, calls } = setup({});
  await handleTripRoutePath(post({ tripId: TRIP }), deps);
  const put = calls.find((c) => c.url.endsWith('/rpc/put_route_path_service'));
  assert.deepEqual(bodyOf(put), {
    p_key: await routePathKey('google', POINTS),
    p_polyline: ROAD,
    p_provider: 'google',
    p_tolls_cents: null,
    p_distance_m: 812_000,
  });
});

Deno.test('a failing cache only costs a Routes call', async () => {
  const { deps, calls } = setup({ cacheGet: () => ok({}, 500), cachePut: () => ok({}, 500) });
  const response = await handleTripRoutePath(post({ tripId: TRIP }), deps);
  assert.deepEqual(await response.json(), { source: 'road' });
  assert.ok(calls.some((c) => c.url === GOOGLE_ROUTES_URL));
});

Deno.test('the cache key rounds to about 100 m and is a SHA-256', async () => {
  const key = await routePathKey('google', POINTS);
  assert.match(key, /^[0-9a-f]{64}$/u);
  assert.equal(
    await routePathKey(
      'google',
      POINTS.map((p) => ({ lat: p.lat + 0.0001, lng: p.lng })),
    ),
    key,
  );
  assert.notEqual(
    await routePathKey(
      'google',
      POINTS.map((p) => ({ lat: p.lat + 0.01, lng: p.lng })),
    ),
    key,
  );
});

Deno.test('a cache without connection neither blocks Routes nor the stored trace', async () => {
  const down = () => {
    throw new TypeError('connection refused');
  };
  const { deps, calls } = setup({ cacheGet: down, cachePut: down });
  const response = await handleTripRoutePath(post({ tripId: TRIP }), deps);
  assert.deepEqual(await response.json(), { source: 'road' });
  assert.ok(calls.some((c) => c.url.endsWith('/rpc/store_trip_route_path_service')));
});

// ---------------------------------------------------------------------------
// HERE as a truck (W5, D31-E3)
// ---------------------------------------------------------------------------
const WITH_HERE = { HERE_API_KEY: 'here-secret' };
const hereCall = (calls: readonly Call[]) => calls.find((c) => c.url.startsWith(HERE_ROUTES_URL));
const storeCall = (calls: readonly Call[]) =>
  calls.find((c) => c.url.endsWith('/rpc/store_trip_route_path_service'));

Deno.test('with its key HERE draws the road for the truck and Google is not asked', async () => {
  const { deps, calls, lines } = setup({ env: WITH_HERE });
  const response = await handleTripRoutePath(post({ tripId: TRIP }), deps);
  assert.deepEqual(await response.json(), { source: 'road' });
  assert.ok(!calls.some((c) => c.url === GOOGLE_ROUTES_URL));

  const sent = new URL(hereCall(calls)?.url ?? '').searchParams;
  assert.equal(sent.get('transportMode'), 'truck');
  assert.equal(sent.get('origin'), '25.68660,-100.31610');
  assert.equal(sent.get('destination'), '20.65970,-103.34960');
  assert.deepEqual(sent.getAll('via'), ['23.00000,-102.00000;snapRadius=2000!passThrough=true']);
  assert.equal(sent.get('return'), 'polyline,summary,tolls');
  assert.equal(sent.get('currency'), 'MXN');
  assert.equal(sent.get('vehicle[height]'), '415');
  assert.equal(sent.get('vehicle[width]'), '260');
  assert.equal(sent.get('vehicle[length]'), '2300');
  assert.equal(sent.get('vehicle[grossWeight]'), '36000', 'tare plus the load');
  assert.equal(sent.get('vehicle[currentWeight]'), '36000');
  assert.equal(sent.get('vehicle[weightPerAxle]'), '7375');
  assert.equal(sent.get('vehicle[axleCount]'), '5');
  assert.equal(sent.get('vehicle[trailerCount]'), '1');
  assert.equal(sent.get('vehicle[type]'), 'tractor');
  assert.equal(sent.get('vehicle[shippedHazardousGoods]'), null);

  const stored = bodyOf(storeCall(calls));
  assert.equal(stored.p_provider, 'here');
  assert.deepEqual(stored.p_truck, TRUCK);
  assert.equal(stored.p_tolls_cents, 123_450);
  assert.match(String(stored.p_tolls_at), /^\d{4}-\d{2}-\d{2}T/u);
  assert.equal(stored.p_polyline, HERE_ROAD, "HERE's format becomes Google's, precision 5");

  const put = calls.find((c) => c.url.endsWith('/rpc/put_route_path_service'));
  assert.deepEqual(bodyOf(put), {
    p_key: await routePathKey(PROFILE_KEY, POINTS),
    p_polyline: HERE_ROAD,
    p_provider: 'here',
    p_tolls_cents: 123_450,
    p_distance_m: 805_500,
  });
  assert.ok(!lines.join('\n').includes('here-secret'), 'the key never reaches the logs');
});

Deno.test(
  'when HERE fails or refuses the truck, Google draws it and it is stored as such',
  async () => {
    const leak = `error sending request for url (${HERE_ROUTES_URL}?apiKey=here-secret)`;
    for (const here of [
      () => ok({ title: 'Forbidden' }, 403),
      () => ok({ title: 'Too many requests' }, 429),
      () => Promise.reject(new TypeError(leak)),
      () => ok({ routes: [], notices: [{ code: 'noRouteFound', severity: 'critical' }] }),
      () =>
        ok(hereBody({ notices: [{ code: 'violatedVehicleRestriction', severity: 'critical' }] })),
      () => ok(hereBody({ polyline: 'BF~' })),
      () => new Response('not json'),
    ]) {
      const { deps, calls, lines } = setup({ env: WITH_HERE, here });
      const response = await handleTripRoutePath(post({ tripId: TRIP }), deps);
      assert.deepEqual(await response.json(), { source: 'road' });
      const stored = bodyOf(storeCall(calls));
      assert.equal(stored.p_provider, 'google');
      assert.equal(stored.p_truck, null);
      assert.equal(stored.p_tolls_cents, null);
      assert.ok(!lines.join('\n').includes('here-secret'), 'the key never reaches the logs');
      assert.ok(!lines.join('\n').includes('25.68'), 'nor the points');
      assert.ok(
        lines.some((line) => line.includes('here')),
        'the log says HERE had none',
      );
    }
  },
);

Deno.test('HERE fails and there is no Google key: the approximate trace stays', async () => {
  const { deps, calls } = setup({
    env: { ...WITH_HERE, GOOGLE_ROUTES_API_KEY: undefined },
    here: () => ok({}, 500),
  });
  const response = await handleTripRoutePath(post({ tripId: TRIP }), deps);
  assert.deepEqual(await response.json(), { source: 'approximate' });
  assert.equal(storeCall(calls), undefined);
});

Deno.test("a trace of Google is replaced by HERE's, and never asked of Google again", async () => {
  const request = () =>
    ok([{ assigned_at: ASSIGNED_AT, points: POINTS, truck: TRUCK, provider: 'google' }]);
  let { deps, calls } = setup({ env: WITH_HERE, request });
  let response = await handleTripRoutePath(post({ tripId: TRIP }), deps);
  assert.deepEqual(await response.json(), { source: 'road' });
  assert.equal(bodyOf(storeCall(calls)).p_provider, 'here');

  for (const options of [{ request }, { env: WITH_HERE, request, here: () => ok({}, 500) }]) {
    ({ deps, calls } = setup(options));
    response = await handleTripRoutePath(post({ tripId: TRIP }), deps);
    assert.deepEqual(await response.json(), { source: 'unchanged' });
    assert.equal(storeCall(calls), undefined);
    assert.ok(!calls.some((c) => c.url === GOOGLE_ROUTES_URL));
  }
});

Deno.test("a trace of HERE that Postgres refuses gives way to Google's", async () => {
  const { deps, calls } = setup({ env: WITH_HERE });
  const answer = deps.fetch;
  deps.fetch = (url, init) =>
    url.endsWith('/rpc/store_trip_route_path_service') &&
    bodyOf({ url, init }).p_provider === 'here'
      ? Promise.resolve(ok({ code: '22023', message: 'invalid polyline' }, 400))
      : answer(url, init);
  const response = await handleTripRoutePath(post({ tripId: TRIP }), deps);
  assert.deepEqual(await response.json(), { source: 'road' });
  assert.equal(bodyOf(storeCall(calls)).p_provider, 'google');
});

Deno.test('a cached trace is served only as what it is', async () => {
  const here = {
    polyline: HERE_ROAD,
    provider: 'here',
    tollsCents: 99_000,
    fetchedAt: ASSIGNED_AT,
  };
  let { deps, calls } = setup({ cacheGet: () => ok(here) });
  await handleTripRoutePath(post({ tripId: TRIP }), deps);
  const stored = bodyOf(storeCall(calls));
  assert.equal(stored.p_provider, 'here', 'a truck route still in the cache works without the key');
  assert.equal(stored.p_tolls_cents, 99_000);
  assert.equal(stored.p_tolls_at, ASSIGNED_AT, 'the tolls keep the date HERE gave them');

  // A row of Google's under a truck's key (it cannot happen) is not a truck's.
  ({ deps, calls } = setup({ env: WITH_HERE, cacheGet: () => ok(CACHED) }));
  await handleTripRoutePath(post({ tripId: TRIP }), deps);
  assert.ok(hereCall(calls), 'HERE is asked');
  assert.equal(bodyOf(storeCall(calls)).p_polyline, HERE_ROAD);
});

Deno.test('the cache key changes with the provider and every part of the truck', async () => {
  const trucks = [
    TRUCK,
    { ...TRUCK, axles: 6 },
    { ...TRUCK, unitType: 'tanker' },
    { ...TRUCK, cargoKg: 25_000 },
    { ...TRUCK, cargoKg: null },
    { ...TRUCK, hazmat: true },
    { ...TRUCK, kind: 'rigid', unitType: 'torton', axles: 3 },
  ];
  const keys = await Promise.all([
    routePathKey('google', POINTS),
    ...trucks.map((t) => routePathKey(`here:${truckProfileKey(truckProfile(t))}`, POINTS)),
  ]);
  assert.equal(new Set(keys).size, trucks.length + 1);
});

Deno.test('a hazardous load declares every class; a straight truck has no tractor', async () => {
  const truck = { kind: 'rigid', unitType: 'rabon', axles: 2, cargoKg: 6_000, hazmat: true };
  const { deps, calls } = setup({
    env: WITH_HERE,
    request: () => ok([{ assigned_at: ASSIGNED_AT, points: POINTS, truck, provider: null }]),
  });
  await handleTripRoutePath(post({ tripId: TRIP }), deps);
  const sent = new URL(hereCall(calls)?.url ?? '').searchParams;
  assert.match(sent.get('vehicle[shippedHazardousGoods]') ?? '', /explosive.*flammable/u);
  assert.equal(sent.get('vehicle[tunnelCategory]'), 'B');
  assert.equal(sent.get('vehicle[type]'), null);
  assert.equal(sent.get('vehicle[trailerCount]'), '0');
  assert.equal(sent.get('vehicle[grossWeight]'), '14000');
});

Deno.test('without a truck to describe HERE is not asked', async () => {
  for (const truck of [null, undefined, {}, { axles: 'c5' }]) {
    const { deps, calls } = setup({
      env: WITH_HERE,
      request: () => ok([{ assigned_at: ASSIGNED_AT, points: POINTS, truck, provider: null }]),
    });
    await handleTripRoutePath(post({ tripId: TRIP }), deps);
    assert.equal(hereCall(calls), undefined);
    assert.equal(bodyOf(storeCall(calls)).p_provider, 'google');
  }
});

Deno.test('the tolls of HERE: sections add up, and no figure is never a zero', () => {
  const tolls = (...sections: Record<string, unknown>[]) => {
    const route = parseHereRoute({
      routes: [{ sections: sections.map((s) => ({ ...hereBody().routes[0]?.sections[0], ...s })) }],
    });
    return 'refused' in route ? route.refused : route.tollsCents;
  };
  const price = (total: unknown) => ({ summary: { tolls: { total } } });
  assert.equal(tolls({}, {}), 246_900);
  assert.equal(tolls(price({ type: 'range', currency: 'MXN', minimum: 10, maximum: 20 })), 2_000);
  assert.equal(tolls({ summary: {}, tolls: [] }), 0, 'a free road costs nothing');
  assert.equal(tolls({ summary: {} }), null, 'tolls without a total');
  assert.equal(tolls(price({ type: 'value', currency: 'USD', value: 60 })), null);
  for (const code of [
    'tollsDataUnavailable',
    'tollsDataTemporarilyUnavailable',
    'currencyUnsupported',
  ]) {
    assert.equal(
      tolls({}, { summary: {}, tolls: [], notices: [{ code, severity: 'critical' }] }),
      null,
      `${code}: unknown, not free, and the road is still good`,
    );
  }
  assert.equal(
    tolls({ notices: [{ code: 'violatedVehicleRestriction', severity: 'critical' }] }),
    'violatedVehicleRestriction',
  );
  assert.equal(
    tolls({ notices: [{ code: 'violatedAdminWideVehicleRestriction', severity: 'info' }] }),
    123_450,
    'an informative notice does not refuse the route',
  );
});

Deno.test('a route of several sections is one line without repeated points', () => {
  const [a, b, c, d] = HERE_POINTS;
  assert.ok(a && b && c && d);
  const route = parseHereRoute({
    routes: [{ sections: [{ polyline: flexible([a, b, c]) }, { polyline: flexible([c, d]) }] }],
  });
  assert.ok(!('refused' in route));
  assert.deepEqual(decodePolyline(route.polyline), HERE_POINTS);
});

// ---------------------------------------------------------------------------
// Amazon Location (AWS2)
// ---------------------------------------------------------------------------
const AWS_ENV = { MAPS_PROVIDER: 'aws', AWS_LOCATION_API_KEY: 'aws-key', HERE_API_KEY: 'here-key' };

Deno.test(
  'with MAPS_PROVIDER=aws, Amazon Location draws the truck first, with its tolls',
  async () => {
    const { deps, calls, lines } = setup({ env: AWS_ENV });
    const response = await handleTripRoutePath(post({ tripId: TRIP }), deps);
    assert.deepEqual(await response.json(), { source: 'road' });

    const amazon = calls.find((c) => c.url.startsWith(AMAZON_URL));
    assert.ok(amazon, 'Amazon Location is asked');
    assert.equal(new URL(amazon.url).searchParams.get('key'), 'aws-key');
    assert.equal(amazon.init.method, 'POST');
    const sent = bodyOf(amazon) as {
      Origin: number[];
      TravelMode: string;
      Waypoints: { PassThrough: boolean; Position: number[] }[];
      TravelModeOptions: { Truck: Record<string, unknown> };
      LegAdditionalFeatures: string[];
      Tolls: { Currency: string };
    };
    assert.deepEqual(sent.Origin, [-100.3161, 25.6866], 'positions go as [lng, lat]');
    assert.equal(sent.TravelMode, 'Truck');
    assert.deepEqual(sent.Waypoints, [
      {
        Position: [-102, 23],
        PassThrough: true,
        Matching: { Radius: 2000, Strategy: 'MatchMostSignificantRoad' },
      },
    ]);
    const profile = truckProfile(TRUCK);
    assert.equal(sent.TravelModeOptions.Truck.AxleCount, 5);
    assert.equal(sent.TravelModeOptions.Truck.GrossWeight, profile.grossWeightKg);
    assert.equal(sent.TravelModeOptions.Truck.TruckType, 'Tractor');
    assert.deepEqual(sent.LegAdditionalFeatures, ['Summary', 'Tolls']);
    assert.equal(sent.Tolls.Currency, 'MXN');
    assert.ok(!calls.some((c) => c.url.startsWith(HERE_ROUTES_URL)), 'HERE is not asked');

    const store = bodyOf(calls.find((c) => c.url.endsWith('/rpc/store_trip_route_path_service')));
    assert.equal(store.p_provider, 'aws');
    assert.deepEqual(store.p_truck, TRUCK, 'the truck it was drawn for');
    assert.equal(store.p_tolls_cents, 234_560);
    assert.equal(typeof store.p_tolls_at, 'string');
    assert.deepEqual(decodePolyline(String(store.p_polyline)), decodePolyline(AMAZON_ROAD));

    const put = bodyOf(calls.find((c) => c.url.endsWith('/rpc/put_route_path_service')));
    assert.equal(put.p_provider, 'aws');
    assert.equal(
      put.p_key,
      await routePathKey(AMAZON_PROFILE_KEY, POINTS),
      'cached by provider and truck',
    );
    assert.ok(!lines.join('\n').includes('aws-key'), 'the key never reaches the logs');
  },
);

Deno.test('both providers are asked with the real dimensions of the unit (X6)', async () => {
  const measured = { ...TRUCK, heightCm: 398, widthCm: 250, lengthCm: 2050, tareKg: 17_200 };
  const request = () =>
    ok([{ assigned_at: ASSIGNED_AT, points: POINTS, truck: measured, provider: null }]);

  const here = setup({ env: WITH_HERE, request });
  await handleTripRoutePath(post({ tripId: TRIP }), here.deps);
  const sent = new URL(hereCall(here.calls)?.url ?? '').searchParams;
  assert.equal(sent.get('vehicle[height]'), '398');
  assert.equal(sent.get('vehicle[width]'), '250');
  assert.equal(sent.get('vehicle[length]'), '2050');
  assert.equal(sent.get('vehicle[grossWeight]'), '37500', 'its own tare plus the load');
  assert.deepEqual(bodyOf(storeCall(here.calls)).p_truck, measured);
  const put = here.calls.find((c) => c.url.endsWith('/rpc/put_route_path_service'));
  assert.notEqual(
    bodyOf(put).p_key,
    await routePathKey(PROFILE_KEY, POINTS),
    'not cached as the route of a typical truck',
  );

  const aws = setup({ env: AWS_ENV, request });
  await handleTripRoutePath(post({ tripId: TRIP }), aws.deps);
  const { TravelModeOptions } = bodyOf(aws.calls.find((c) => c.url.startsWith(AMAZON_URL))) as {
    TravelModeOptions: { Truck: Record<string, unknown> };
  };
  const { Height, Width, Length, GrossWeight } = TravelModeOptions.Truck;
  assert.deepEqual([Height, Width, Length, GrossWeight], [398, 250, 2050, 37_500]);
});

Deno.test('without MAPS_PROVIDER=aws, Amazon Location is never asked (production)', async () => {
  for (const env of [
    { AWS_LOCATION_API_KEY: 'aws-key', HERE_API_KEY: 'here-key' },
    { MAPS_PROVIDER: 'google', AWS_LOCATION_API_KEY: 'aws-key', HERE_API_KEY: 'here-key' },
  ]) {
    const { deps, calls } = setup({ env });
    await handleTripRoutePath(post({ tripId: TRIP }), deps);
    assert.ok(!calls.some((c) => c.url.startsWith(AMAZON_URL)));
    assert.equal(
      bodyOf(calls.find((c) => c.url.endsWith('/rpc/store_trip_route_path_service'))).p_provider,
      'here',
    );
  }
});

Deno.test(
  'when Amazon Location has no key, fails or refuses the truck, HERE draws it',
  async () => {
    for (const [env, amazon] of [
      [{ ...AWS_ENV, AWS_LOCATION_API_KEY: undefined }, undefined],
      [AWS_ENV, () => ok({ message: 'denied' }, 403)],
      [AWS_ENV, () => Promise.reject(new Error('https://routes.geo...?key=aws-key'))],
      [
        AWS_ENV,
        () =>
          ok(
            amazonBody({
              leg: { Notices: [{ Code: 'ViolatedVehicleRestriction', Impact: 'High' }] },
            }),
          ),
      ],
      [AWS_ENV, () => ok({ Routes: [] })],
    ] as const) {
      const { deps, calls, lines } = setup({ env, amazon });
      const response = await handleTripRoutePath(post({ tripId: TRIP }), deps);
      assert.deepEqual(await response.json(), { source: 'road' });
      assert.equal(
        bodyOf(calls.find((c) => c.url.endsWith('/rpc/store_trip_route_path_service'))).p_provider,
        'here',
      );
      assert.ok(!lines.join('\n').includes('aws-key'), 'not even an error quoting the URL');
      if (!env.AWS_LOCATION_API_KEY) assert.ok(!calls.some((c) => c.url.startsWith(AMAZON_URL)));
    }
  },
);

Deno.test('and without HERE either, Google and then the approximate trace', async () => {
  const env = { ...AWS_ENV, HERE_API_KEY: undefined };
  const failing = { amazon: () => ok({}, 500) };
  const google = setup({ env, ...failing });
  await handleTripRoutePath(post({ tripId: TRIP }), google.deps);
  assert.equal(
    bodyOf(google.calls.find((c) => c.url.endsWith('/rpc/store_trip_route_path_service')))
      .p_provider,
    'google',
  );
  const none = setup({ env: { ...env, GOOGLE_ROUTES_API_KEY: undefined }, ...failing });
  const response = await handleTripRoutePath(post({ tripId: TRIP }), none.deps);
  assert.deepEqual(await response.json(), { source: 'approximate' });
});

Deno.test(
  "a cached trace of Amazon Location is used without calling it, and HERE's never is",
  async () => {
    const cached = {
      polyline: AMAZON_ROAD,
      provider: 'aws',
      tollsCents: 500,
      fetchedAt: '2026-12-01T00:00:00Z',
    };
    const { deps, calls } = setup({ env: AWS_ENV, cacheGet: () => ok(cached) });
    await handleTripRoutePath(post({ tripId: TRIP }), deps);
    assert.ok(!calls.some((c) => c.url.startsWith(AMAZON_URL)));
    const store = bodyOf(calls.find((c) => c.url.endsWith('/rpc/store_trip_route_path_service')));
    assert.equal(store.p_provider, 'aws');
    assert.equal(store.p_tolls_cents, 500);
    assert.equal(store.p_tolls_at, cached.fetchedAt);

    const other = setup({
      env: AWS_ENV,
      cacheGet: () => ok({ ...cached, provider: 'here' }),
    });
    await handleTripRoutePath(post({ tripId: TRIP }), other.deps);
    assert.ok(
      other.calls.some((c) => c.url.startsWith(AMAZON_URL)),
      "another provider's entry is a miss",
    );
  },
);

Deno.test('Amazon Location takes at most 23 waypoints', () => {
  const many = Array.from({ length: 40 }, (_, i) => ({ lat: 20 + i * 0.1, lng: -100 - i * 0.1 }));
  const body = amazonRoutesRequest(
    many[0]!,
    many.at(-1)!,
    intermediates(many, AMAZON_MAX_WAYPOINTS),
    truckProfile(TRUCK),
  );
  assert.equal((body.Waypoints as unknown[]).length, AMAZON_MAX_WAYPOINTS);
});

Deno.test('parseAmazonRoute: tolls, ranges, missing figures and refusals', () => {
  const route = (over: Parameters<typeof amazonBody>[0]) => parseAmazonRoute(amazonBody(over));
  assert.deepEqual(route({}), {
    polyline: encodePolyline(AMAZON_POINTS),
    tollsCents: 234_560,
    distanceM: 800_000,
  });
  const range = route({
    route: {
      Summary: {
        Tolls: {
          Total: { Currency: 'MXN', Range: true, Value: 0, RangeValue: { Min: 100, Max: 150.5 } },
        },
      },
    },
  });
  assert.equal('tollsCents' in range && range.tollsCents, 15_050, 'a range counts its maximum');
  const usd = route({ route: { Summary: { Tolls: { Total: { Currency: 'USD', Value: 10 } } } } });
  assert.equal(
    'tollsCents' in usd ? usd.tollsCents : 'refused',
    null,
    'another currency is no figure',
  );
  const free = route({ route: { Summary: {} }, leg: { Tolls: [] } });
  assert.equal(
    'tollsCents' in free ? free.tollsCents : 'refused',
    0,
    'a road without tolls costs nothing',
  );
  const unknown = route({ route: { Summary: {} } });
  assert.equal(
    'tollsCents' in unknown ? unknown.tollsCents : 'refused',
    null,
    'tolls without a total have no figure',
  );
  const noData = route({ leg: { Notices: [{ Code: 'TollsDataUnavailable', Impact: 'High' }] } });
  assert.equal(
    'tollsCents' in noData ? noData.tollsCents : 'refused',
    null,
    'nor without toll data',
  );
  const low = route({
    leg: { Notices: [{ Code: 'PotentialViolatedVehicleRestrictionUsage', Impact: 'Low' }] },
  });
  assert.ok('polyline' in low, 'a low-impact notice is not a refusal');
  assert.deepEqual(parseAmazonRoute({ Routes: [{ Legs: [{ Geometry: { Polyline: '~~' } }] }] }), {
    refused: 'malformed_polyline',
  });
  assert.deepEqual(parseAmazonRoute(null), { refused: 'no_route' });
});

// ---------------------------------------------------------------------------
// A route without a corridor (X8, D31-E4)
// ---------------------------------------------------------------------------
const ENDS = [POINTS[0], POINTS[2]];
const direct =
  (provider: string | null = null) =>
  () =>
    ok([{ assigned_at: ASSIGNED_AT, points: ENDS, truck: TRUCK, provider }]);

Deno.test('with only the two ends every provider draws the road, with its kilometres', async () => {
  const google = { MAPS_PROVIDER: undefined, HERE_API_KEY: undefined };
  for (const [env, metres] of [
    [AWS_ENV, 800_000],
    [WITH_HERE, 805_500],
    [google, 812_000],
  ] as const) {
    const { deps, calls } = setup({ env, request: direct() });
    const response = await handleTripRoutePath(post({ tripId: TRIP }), deps);
    assert.deepEqual(await response.json(), { source: 'road' });
    assert.equal(bodyOf(storeCall(calls)).p_distance_m, metres);
    const amazon = calls.find((c) => c.url.startsWith(AMAZON_URL));
    if (amazon) assert.deepEqual(bodyOf(amazon).Waypoints, []);
    const here = hereCall(calls);
    if (here) assert.deepEqual(new URL(here.url).searchParams.getAll('via'), []);
    const routes = calls.find((c) => c.url === GOOGLE_ROUTES_URL);
    if (routes) assert.deepEqual(bodyOf(routes).intermediates, []);
  }
});

Deno.test('a distance that is no figure is stored as none, also from the cache', async () => {
  for (const distanceMeters of [undefined, 0, -5, 'far', null]) {
    const { deps, calls } = setup({
      request: direct(),
      routes: () => ok({ routes: [{ polyline: { encodedPolyline: ROAD }, distanceMeters }] }),
    });
    await handleTripRoutePath(post({ tripId: TRIP }), deps);
    assert.equal(bodyOf(storeCall(calls)).p_distance_m, null);
  }
  for (const [cached, metres] of [
    [{}, null],
    [{ distanceM: 700_000 }, 700_000],
  ] as const) {
    const { deps, calls } = setup({
      request: direct(),
      cacheGet: () => ok({ ...CACHED, provider: 'here', tollsCents: 100, ...cached }),
    });
    await handleTripRoutePath(post({ tripId: TRIP }), deps);
    assert.equal(bodyOf(storeCall(calls)).p_distance_m, metres);
  }
});

Deno.test('the metres of HERE: sections add up, and one without them leaves none', () => {
  const metres = (...lengths: (number | undefined)[]) => {
    const section = hereBody().routes[0]?.sections[0];
    const route = parseHereRoute({
      routes: [{ sections: lengths.map((length) => ({ ...section, summary: { length } })) }],
    });
    return 'refused' in route ? route.refused : route.distanceM;
  };
  assert.equal(metres(1_000, 2_500), 3_500);
  assert.equal(metres(1_000, undefined), null);
});

// ---------------------------------------------------------------------------
// The road of a load without a trip (X13, D31-E5)
// ---------------------------------------------------------------------------
const LOAD = 'c3400000-0000-4000-8000-000000000001';
const COMPANY = 'd3400000-0000-4000-8000-000000000001';
const called = (calls: readonly Call[], rpc: string) => calls.find((c) => c.url.endsWith(rpc));

Deno.test('a load gets its road answered, and nothing is stored', async () => {
  const { deps, calls, lines } = setup({ env: AWS_ENV, loadRequest: () => ok(COMPANY) });
  const response = await handleTripRoutePath(post({ loadId: LOAD.toUpperCase() }), deps);
  assert.equal(response.status, 200);
  const { at, ...road } = (await response.json()) as Record<string, unknown>;
  assert.deepEqual(road, {
    source: 'road',
    provider: 'aws',
    polyline: AMAZON_ROAD,
    distanceM: 800_000,
    tollsCents: 234_560,
  });
  assert.match(String(at), /^\d{4}-\d{2}-\d{2}T/u);
  const asked = called(calls, '/rpc/request_load_route_path');
  assert.deepEqual(bodyOf(asked), { p_load_id: LOAD });
  assert.equal(headersOf(asked).Authorization, 'Bearer user-jwt', 'the user is who may or may not');
  const points = called(calls, '/rpc/load_route_points_service');
  assert.deepEqual(bodyOf(points), { p_load_id: LOAD, p_carrier_company_id: COMPANY });
  assert.equal(headersOf(points).Authorization, 'Bearer service-key');
  assert.equal(storeCall(calls), undefined);
  assert.equal(called(calls, '/rpc/request_trip_route_path'), undefined);
  assert.equal(calls.filter((c) => c.url.startsWith(AMAZON_URL)).length, 1, 'one paid request');
  assert.ok(called(calls, '/rpc/put_route_path_service'), 'kept for the next time');
  assert.ok(!lines.join('\n').includes('aws-key'));
});

Deno.test('opened again it comes from the cache: no provider is asked', async () => {
  const cached = {
    polyline: AMAZON_ROAD,
    provider: 'aws',
    tollsCents: 100,
    distanceM: 700_000,
    fetchedAt: ASSIGNED_AT,
  };
  const { deps, calls } = setup({ env: AWS_ENV, cacheGet: () => ok(cached) });
  const response = await handleTripRoutePath(post({ loadId: LOAD }), deps);
  assert.deepEqual(await response.json(), {
    source: 'road',
    provider: 'aws',
    polyline: AMAZON_ROAD,
    distanceM: 700_000,
    tollsCents: 100,
    at: ASSIGNED_AT,
  });
  assert.ok(!calls.some((c) => /amazonaws|hereapi|googleapis/u.test(c.url)));
});

Deno.test('a load the user cannot read is a 404, and its points are never asked', async () => {
  const { deps, calls } = setup({
    env: AWS_ENV,
    loadRequest: () => ok({ code: '42501', message: 'load not found' }, 403),
  });
  const response = await handleTripRoutePath(post({ loadId: LOAD }), deps);
  assert.equal(response.status, 404);
  assert.equal(called(calls, '/rpc/load_route_points_service'), undefined);
});

Deno.test('a load counts for the same rate limit', async () => {
  const { deps, calls } = setup({ rateLimit: () => ok(9) });
  const response = await handleTripRoutePath(post({ loadId: LOAD }), deps);
  assert.equal(response.status, 429);
  assert.equal(called(calls, '/rpc/request_load_route_path'), undefined);
});

Deno.test('without a road for the load it says so, never a straight line', async () => {
  const far = encodePolyline([
    { lat: 19.4, lng: -99.1 },
    { lat: 20.6597, lng: -103.3496 },
  ]);
  for (const options of [
    { env: { GOOGLE_ROUTES_API_KEY: undefined } },
    { loadPoints: () => ok([]) },
    { loadPoints: () => ok([{ points: [POINTS[0]], truck: TRUCK }]) },
    // A road that starts somewhere else.
    { routes: () => ok({ routes: [{ polyline: { encodedPolyline: far } }] }) },
  ]) {
    const { deps } = setup(options);
    const response = await handleTripRoutePath(post({ loadId: LOAD }), deps);
    assert.deepEqual(await response.json(), { source: 'unavailable' });
  }
  const { deps } = setup({ loadPoints: () => ok({}, 500) });
  assert.equal((await handleTripRoutePath(post({ loadId: LOAD }), deps)).status, 502);
});

Deno.test('a trip or a load, one at a time', async () => {
  for (const body of [{}, { tripId: TRIP, loadId: LOAD }, { loadId: 'x' }, { loadId: 7 }]) {
    const { deps, calls } = setup({});
    assert.equal((await handleTripRoutePath(post(body), deps)).status, 400);
    assert.equal(calls.length, 0);
  }
});
