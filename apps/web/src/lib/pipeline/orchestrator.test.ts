import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const { startPipeline } = await import('./orchestrator');

describe('startPipeline', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('does nothing without Blaxel credentials', async () => {
    vi.stubEnv('BLAXEL_CLIENT_ID', '');
    vi.stubEnv('BLAXEL_CLIENT_SECRET', '');
    await expect(startPipeline('req-1')).resolves.toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('starts one orchestrator execution for the request', async () => {
    vi.stubEnv('BLAXEL_CLIENT_ID', 'id');
    vi.stubEnv('BLAXEL_CLIENT_SECRET', 'secret');
    fetchMock
      .mockResolvedValueOnce(Response.json({ access_token: 'token', expires_in: 3600 }))
      .mockResolvedValueOnce(Response.json({ id: 'exec-1' }));

    await expect(startPipeline('req-1')).resolves.toBe(true);

    const [url, init] = fetchMock.mock.calls[1] ?? [];
    expect(url).toBe('https://api.blaxel.ai/v0/jobs/transport-orchestrator/executions');
    expect(init?.headers).toMatchObject({
      'x-blaxel-authorization': 'Bearer token',
      'x-blaxel-workspace': 'mateo',
    });
    expect(JSON.parse(String(init?.body))).toEqual({ tasks: [{ requestId: 'req-1' }] });
  });

  it('throws when Blaxel refuses the execution', async () => {
    vi.stubEnv('BLAXEL_CLIENT_ID', 'id');
    vi.stubEnv('BLAXEL_CLIENT_SECRET', 'secret');
    fetchMock.mockResolvedValueOnce(new Response('nope', { status: 403 }));
    await expect(startPipeline('req-2')).rejects.toThrow('403');
  });
});
