import { FunctionsHttpError } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  signedIn: true,
  invoke: vi.fn<(name: string, options: unknown) => Promise<{ data: unknown; error: unknown }>>(),
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: () =>
    Promise.resolve({
      auth: {
        getSession: () => Promise.resolve({ data: { session: mocks.signedIn ? {} : null } }),
      },
      functions: { invoke: mocks.invoke },
    }),
}));

import { POST } from './route';

const TRIP = '00000000-0000-4000-8000-000000000001';
const FILE = '00000000-0000-4000-8000-000000000002';
const route = { name: 'trip-route-path', body: { tripId: TRIP } };

const post = (body: unknown, site = 'same-origin') =>
  POST(
    new Request('https://w.test/api/funciones', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'sec-fetch-site': site },
      body: JSON.stringify(body),
    }),
  );

describe('POST /api/funciones', () => {
  beforeEach(() => {
    mocks.signedIn = true;
    mocks.invoke.mockReset().mockResolvedValue({ data: { source: 'road' }, error: null });
    vi.stubEnv('AUTH_BACKEND', 'cognito');
    vi.stubEnv('DATA_BACKEND', 'aws');
    vi.stubEnv('DATA_URL', 'https://d1.cloudfront.net');
  });
  afterEach(() => vi.unstubAllEnvs());

  it('calls the listed functions with the bodies of their screens', async () => {
    const xmlPath = `${TRIP}/carrier_to_fulmis/${FILE}.xml`;
    for (const call of [
      route,
      { name: 'validate-carrier-cfdi', body: { step: 'sign', tripId: TRIP, xmlSize: 0 } },
      { name: 'issue-client-cfdi', body: { step: 'submit', tripId: TRIP, xmlPath } },
    ]) {
      const response = await post(call);
      expect([response.status, await response.json()]).toEqual([200, { source: 'road' }]);
      expect(mocks.invoke).toHaveBeenLastCalledWith(call.name, { body: call.body });
    }
  });

  it('answers with the status and the body of a refusal', async () => {
    const body = { error: 'invalid_cfdi', failures: ['too_large'] };
    mocks.invoke.mockResolvedValue({
      data: null,
      error: new FunctionsHttpError(Response.json(body, { status: 422 })),
    });
    const response = await post(route);
    expect([response.status, await response.json()]).toEqual([422, body]);
    mocks.invoke.mockResolvedValue({ data: null, error: new Error('network') });
    expect((await post(route)).status).toBe(502);
  });

  it('calls nothing for another site, another function, another body or no session', async () => {
    expect((await post(route, 'cross-site')).status).toBe(403);
    for (const body of [
      null,
      { name: 'redeem-invitation', body: { token: 'x' } },
      { name: 'storage-signer', body: { action: 'download' } },
      { name: '../../rest/v1/profiles', body: { tripId: TRIP } },
      { name: 'trip-route-path', body: { tripId: 'x' } },
      { name: 'trip-route-path', body: { loadId: 'x' } },
      { name: 'trip-route-path', body: { tripId: TRIP, loadId: TRIP } },
      { name: 'trip-route-path', body: {} },
      { name: 'trip-route-path', body: { tripId: TRIP, userId: FILE } },
      {
        name: 'validate-carrier-cfdi',
        body: { step: 'submit', tripId: TRIP, xmlPath: '../x.xml' },
      },
    ]) {
      expect((await post(body)).status, JSON.stringify(body)).toBe(400);
    }
    mocks.signedIn = false;
    expect((await post(route)).status).toBe(401);
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it('is closed while data is on Supabase', async () => {
    vi.stubEnv('DATA_BACKEND', '');
    expect((await post(route)).status).toBe(404);
    expect(mocks.invoke).not.toHaveBeenCalled();
  });
});
