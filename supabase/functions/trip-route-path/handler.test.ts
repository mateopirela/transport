// deno test supabase/functions/trip-route-path — Edge Function
// `trip-route-path` (T5) with simulated Auth, PostgREST and Google Routes (no
// network, no keys).
import assert from 'node:assert/strict';

import { createLogger } from '../../../packages/shared/src/observability/logger.ts';
import { encodePolyline } from '../../../packages/shared/src/roads/route-path.ts';
import {
  GOOGLE_ROUTES_URL,
  handleTripRoutePath,
  intermediates,
  routePathKey,
  MAX_INTERMEDIATES,
  type Dependencies,
} from './handler.ts';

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
  store?: Answer;
  cacheGet?: Answer;
  cachePut?: Answer;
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
        return (options.request ?? (() => ok([{ assigned_at: ASSIGNED_AT, points: POINTS }])))();
      }
      if (url === GOOGLE_ROUTES_URL) {
        return (
          options.routes ?? (() => ok({ routes: [{ polyline: { encodedPolyline: ROAD } }] }))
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
  assert.equal(headersOf(routes)['X-Goog-FieldMask'], 'routes.polyline.encodedPolyline');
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
    cacheGet: () => ok(ROAD),
    env: { GOOGLE_ROUTES_API_KEY: undefined },
  });
  const response = await handleTripRoutePath(post({ tripId: TRIP }), deps);
  assert.deepEqual(await response.json(), { source: 'road' });
  assert.ok(!calls.some((c) => c.url === GOOGLE_ROUTES_URL), 'Routes is not paid again');
  assert.ok(!calls.some((c) => c.url.endsWith('/rpc/put_route_path_service')));
  const get = calls.find((c) => c.url.endsWith('/rpc/get_route_path_service'));
  assert.equal(bodyOf(get).p_key, await routePathKey(POINTS));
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
  assert.deepEqual(bodyOf(put), { p_key: await routePathKey(POINTS), p_polyline: ROAD });
});

Deno.test('a failing cache only costs a Routes call', async () => {
  const { deps, calls } = setup({ cacheGet: () => ok({}, 500), cachePut: () => ok({}, 500) });
  const response = await handleTripRoutePath(post({ tripId: TRIP }), deps);
  assert.deepEqual(await response.json(), { source: 'road' });
  assert.ok(calls.some((c) => c.url === GOOGLE_ROUTES_URL));
});

Deno.test('the cache key rounds to about 100 m and is a SHA-256', async () => {
  const key = await routePathKey(POINTS);
  assert.match(key, /^[0-9a-f]{64}$/u);
  assert.equal(await routePathKey(POINTS.map((p) => ({ lat: p.lat + 0.0001, lng: p.lng }))), key);
  assert.notEqual(await routePathKey(POINTS.map((p) => ({ lat: p.lat + 0.01, lng: p.lng }))), key);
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
