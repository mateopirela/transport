import { describe, expect, it, vi } from 'vitest';

import { chatChannel, refreshChannel, resolveRealtimeHost, userChannel } from './channels';
import { createRealtimeClient, parseSignals, type RealtimeSocket } from './client';

const A = '11111111-1111-4111-8111-11111111111a';
const B = '22222222-2222-4222-8222-22222222222b';

describe('channels', () => {
  it('builds the paths Postgres publishes and authorizes', () => {
    expect(chatChannel(A)).toBe(`/chat/${A}`);
    expect(userChannel(A.toUpperCase())).toBe(`/user/${A}`);
    expect(refreshChannel('offers', 'load_id', A)).toBe(`/refresh/offers-load/${A}`);
    expect(refreshChannel('offers', 'load_id', A, B)).toBe(`/refresh/offers-carrier/${A}/${B}`);
    expect(refreshChannel('offers', 'negotiation_id', A)).toBe(`/refresh/offers-negotiation/${A}`);
    expect(refreshChannel('pipeline_requests', 'id', A)).toBe(`/refresh/pipeline-request/${A}`);
    expect(refreshChannel('pipeline_requests', 'submitted_by', A)).toBe(
      `/refresh/pipeline-requests-of/${A}`,
    );
    expect(refreshChannel('pipeline_steps', 'request_id', A)).toBe(`/refresh/pipeline-steps/${A}`);
  });

  it('gives no channel for anything else', () => {
    expect(chatChannel('*')).toBeNull();
    expect(userChannel('')).toBeNull();
    expect(refreshChannel('offers', 'id', A)).toBeNull();
    expect(refreshChannel('offers', 'load_id', 'x')).toBeNull();
    expect(refreshChannel('offers', 'load_id', A, 'not-a-company')).toBeNull();
  });

  it('resolves REALTIME_HOST to the HTTP and WebSocket hosts', () => {
    expect(resolveRealtimeHost('abc.appsync-api.us-east-1.amazonaws.com')).toEqual({
      httpHost: 'abc.appsync-api.us-east-1.amazonaws.com',
      realtimeHost: 'abc.appsync-realtime-api.us-east-1.amazonaws.com',
    });
    expect(resolveRealtimeHost('https://realtime.example.mx/')).toEqual({
      httpHost: 'realtime.example.mx',
      realtimeHost: 'realtime.example.mx',
    });
    for (const bad of [undefined, null, '', 'localhost', 'http://x.y', 'a.b/path', 'a b.c']) {
      expect(resolveRealtimeHost(bad)).toBeNull();
    }
  });
});

describe('parseSignals', () => {
  it('reads the JSON events and ignores anything else', () => {
    expect(parseSignals(['{"table":"messages"}', 'nope', '{"x":1}'])).toEqual([
      { table: 'messages' },
    ]);
    expect(parseSignals('{"table":"offers","rows":[1]}')).toEqual([{ table: 'offers' }]);
  });
});

class FakeSocket implements RealtimeSocket {
  readyState = 0;
  sent: Record<string, unknown>[] = [];
  closed = false;
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: unknown) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  constructor(
    readonly url: string,
    readonly protocols: string[],
  ) {}
  send(data: string) {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }
  close() {
    this.closed = true;
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.({});
  }
  receive(message: unknown) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
  ofType(type: string) {
    return this.sent.filter((m) => m.type === type);
  }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(token: string | null = 'header.payload.sig') {
  const sockets: FakeSocket[] = [];
  const timers: { fn: () => void; ms: number; cleared: boolean }[] = [];
  const accessToken = vi.fn(async () => token);
  const client = createRealtimeClient({
    httpHost: 'abc.appsync-api.us-east-1.amazonaws.com',
    realtimeHost: 'abc.appsync-realtime-api.us-east-1.amazonaws.com',
    accessToken,
    socket: (url, protocols) => {
      const s = new FakeSocket(url, protocols);
      sockets.push(s);
      return s;
    },
    random: () => 1,
    setTimer: (fn, ms) => {
      const t = { fn, ms, cleared: false };
      timers.push(t);
      return t;
    },
    clearTimer: (h) => {
      (h as { cleared: boolean }).cleared = true;
    },
  });
  const fire = (ms: number) => {
    for (const t of timers.filter((x) => x.ms === ms && !x.cleared)) {
      t.cleared = true;
      t.fn();
    }
  };
  return { client, sockets, timers, fire, accessToken };
}

async function connected(env: ReturnType<typeof setup>) {
  await tick();
  const socket = env.sockets.at(-1) as FakeSocket;
  socket.open();
  socket.receive({ type: 'connection_ack', connectionTimeoutMs: 300000 });
  await tick();
  return socket;
}

describe('createRealtimeClient', () => {
  it('connects with the token in the subprotocol header, then subscribes with it', async () => {
    const env = setup();
    const onSignal = vi.fn();
    const onJoin = vi.fn();
    env.client.subscribe(`/chat/${A}`, { onSignal, onJoin });
    const socket = await connected(env);

    expect(socket.url).toBe(
      'wss://abc.appsync-realtime-api.us-east-1.amazonaws.com/event/realtime',
    );
    expect(socket.protocols[0]).toBe('aws-appsync-event-ws');
    const header = JSON.parse(
      atob(
        (socket.protocols[1] ?? '')
          .replace(/^header-/u, '')
          .replace(/-/gu, '+')
          .replace(/_/gu, '/'),
      ),
    ) as unknown;
    expect(header).toEqual({
      host: 'abc.appsync-api.us-east-1.amazonaws.com',
      Authorization: 'header.payload.sig',
    });
    expect(socket.ofType('connection_init')).toHaveLength(1);
    const [subscribe] = socket.ofType('subscribe');
    expect(subscribe).toMatchObject({
      channel: `/chat/${A}`,
      authorization: { Authorization: 'header.payload.sig' },
    });

    socket.receive({ type: 'subscribe_success', id: subscribe?.id });
    expect(onJoin).toHaveBeenCalledWith(true);
    socket.receive({ type: 'data', id: subscribe?.id, event: ['{"table":"messages"}'] });
    socket.receive({ type: 'data', id: subscribe?.id, event: ['{"table":"message_reads"}'] });
    // After a short wait (the commit lands first), once for the burst.
    expect(onSignal).not.toHaveBeenCalled();
    env.fire(300);
    expect(onSignal).toHaveBeenCalledTimes(1);
    expect(onSignal).toHaveBeenCalledWith({ table: 'messages' });
  });

  it('shares one socket between subscriptions and closes it when the last one leaves', async () => {
    const env = setup();
    const stopA = env.client.subscribe(`/chat/${A}`, { onSignal: vi.fn() });
    const socket = await connected(env);
    const stopB = env.client.subscribe(`/user/${B}`, { onSignal: vi.fn() });
    await tick();
    expect(env.sockets).toHaveLength(1);
    expect(socket.ofType('subscribe')).toHaveLength(2);
    stopA();
    expect(socket.ofType('unsubscribe')).toHaveLength(1);
    expect(socket.closed).toBe(false);
    stopB();
    expect(socket.closed).toBe(true);
  });

  it('delivers nothing on a denied subscription and does not retry it on the same connection', async () => {
    const env = setup();
    const onSignal = vi.fn();
    env.client.subscribe(`/chat/${A}`, { onSignal });
    const socket = await connected(env);
    const id = socket.ofType('subscribe')[0]?.id;
    socket.receive({
      type: 'subscribe_error',
      id,
      errors: [{ errorType: 'UnauthorizedException' }],
    });
    socket.receive({ type: 'data', id, event: ['{"table":"messages"}'] });
    env.fire(300);
    expect(onSignal).not.toHaveBeenCalled();
    expect(socket.ofType('subscribe')).toHaveLength(1);
  });

  it('reconnects after a drop and tells the subscriber to reload', async () => {
    const env = setup();
    const onJoin = vi.fn();
    env.client.subscribe(`/chat/${A}`, { onSignal: vi.fn(), onJoin });
    const first = await connected(env);
    first.receive({ type: 'subscribe_success', id: first.ofType('subscribe')[0]?.id });
    first.onclose?.({});
    // Backoff: 1 s the first time (random() = 1).
    env.fire(1000);
    const second = await connected(env);
    expect(env.sockets).toHaveLength(2);
    second.receive({ type: 'subscribe_success', id: second.ofType('subscribe')[0]?.id });
    expect(onJoin).toHaveBeenNthCalledWith(1, true);
    expect(onJoin).toHaveBeenNthCalledWith(2, false);
  });

  it('closes a connection that stops sending keep-alives', async () => {
    const env = setup();
    env.client.subscribe(`/chat/${A}`, { onSignal: vi.fn() });
    const socket = await connected(env);
    env.fire(300000);
    expect(socket.closed).toBe(true);
  });

  it('reconnects before an hour so the token is authorized again', async () => {
    const env = setup();
    env.client.subscribe(`/chat/${A}`, { onSignal: vi.fn() });
    const socket = await connected(env);
    env.fire(50 * 60 * 1000);
    await tick();
    expect(socket.closed).toBe(true);
    expect(env.sockets).toHaveLength(2);
    expect(env.accessToken.mock.calls.length).toBeGreaterThanOrEqual(3);
  });

  it('reconnects when a token is missing for a subscription on a ready connection', async () => {
    const env = setup();
    const onJoin = vi.fn();
    env.client.subscribe(`/chat/${A}`, { onSignal: vi.fn() });
    const first = await connected(env);
    // A refresh that fails for now: the second subscription gets no token.
    env.accessToken.mockResolvedValueOnce(null);
    env.client.subscribe(`/user/${B}`, { onSignal: vi.fn(), onJoin });
    await tick();
    expect(first.ofType('subscribe')).toHaveLength(1);
    expect(first.closed).toBe(true);
    // Backoff, then a new connection subscribes both again with a fresh token.
    env.fire(1000);
    const second = await connected(env);
    expect(second.ofType('subscribe').map((m) => m.channel)).toEqual([`/chat/${A}`, `/user/${B}`]);
    second.receive({ type: 'subscribe_success', id: second.ofType('subscribe')[1]?.id });
    expect(onJoin).toHaveBeenCalledWith(true);
  });

  it('does not connect without a signed-in user', async () => {
    const env = setup(null);
    env.client.subscribe(`/chat/${A}`, { onSignal: vi.fn() });
    await tick();
    expect(env.sockets).toHaveLength(0);
  });
});
