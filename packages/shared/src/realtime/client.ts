// A small AppSync Events client (AWS10): one WebSocket per app, any number of
// channel subscriptions, the protocol of
// https://docs.aws.amazon.com/appsync/latest/eventapi/event-api-websocket-protocol.html
//
// Authorization: the user's Cognito access token goes to the Lambda
// authorizer of the API, which asks Postgres (realtime_channel_allowed) before
// the connection and before every subscription. A denied subscription is not
// retried until the next connection.
//
// The socket closes when nothing is subscribed, reconnects with jittered
// exponential backoff when it drops, and reconnects on its own before an hour
// passes, so every connection (and its subscriptions) is authorized again
// with a fresh token.

import type { RealtimeSignal } from './channels';

/** The parts of the WebSocket API the client uses (browsers and React Native). */
export interface RealtimeSocket {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: unknown) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

export type RealtimeSocketFactory = (url: string, protocols: string[]) => RealtimeSocket;

export interface RealtimeHandlers {
  /** A signal arrived on the channel. */
  onSignal: (signal: RealtimeSignal) => void;
  /** The subscription is active; `first` is false after a reconnection (reload then). */
  onJoin?: (first: boolean) => void;
}

export interface RealtimeClient {
  /** Subscribes to a channel; returns the unsubscribe function. */
  subscribe(channel: string, handlers: RealtimeHandlers): () => void;
  /** Closes everything (tests, sign-out). */
  close(): void;
}

export interface RealtimeClientOptions {
  httpHost: string;
  realtimeHost: string;
  /** The signed-in user's access token, refreshed if needed; null when signed out. */
  accessToken: () => Promise<string | null>;
  socket?: RealtimeSocketFactory;
  /** Reconnect before this age (ms), so the token is checked again. */
  maxConnectionMs?: number;
  /** Wait before delivering a signal (and fold the ones in between into one call). */
  signalDelayMs?: number;
  random?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

const OPEN = 1;
const DEFAULT_MAX_CONNECTION_MS = 50 * 60 * 1000;
const DEFAULT_KEEPALIVE_MS = 5 * 60 * 1000;
const MAX_BACKOFF_MS = 30_000;
/**
 * Postgres signals from a row trigger, before its transaction commits; the
 * trip through Lambda and AppSync almost always takes longer than the commit,
 * and this wait covers the rest, so the reload finds the new rows. Signals
 * of a burst (an acceptance closes several offers) give one reload.
 */
export const SIGNAL_DELAY_MS = 300;

interface Subscription {
  readonly channel: string;
  readonly handlers: RealtimeHandlers;
  state: 'pending' | 'sent' | 'active' | 'denied';
  joined: boolean;
  signalTimer: unknown;
}

function base64Url(text: string): string {
  // The token and the host are ASCII, so btoa (browsers, Hermes, Node) is enough.
  return globalThis.btoa(text).replace(/\+/gu, '-').replace(/\//gu, '_').replace(/=+$/u, '');
}

let sequence = 0;
function subscriptionId(): string {
  sequence += 1;
  return `s${sequence}-${Math.random().toString(36).slice(2, 12)}`;
}

/** The signals inside a `data` message (each event is a JSON string). */
export function parseSignals(event: unknown): RealtimeSignal[] {
  const items = Array.isArray(event) ? event : [event];
  const signals: RealtimeSignal[] = [];
  for (const item of items) {
    try {
      const value: unknown = typeof item === 'string' ? JSON.parse(item) : item;
      if (
        value &&
        typeof value === 'object' &&
        typeof (value as RealtimeSignal).table === 'string'
      ) {
        signals.push({ table: (value as RealtimeSignal).table });
      }
    } catch {
      // Not a signal: ignored.
    }
  }
  return signals;
}

export function createRealtimeClient(options: RealtimeClientOptions): RealtimeClient {
  const factory: RealtimeSocketFactory =
    options.socket ??
    ((url, protocols) =>
      new (
        globalThis as unknown as { WebSocket: new (u: string, p: string[]) => RealtimeSocket }
      ).WebSocket(url, protocols));
  const setTimer = options.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer =
    options.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>));
  const random = options.random ?? Math.random;
  const maxConnectionMs = options.maxConnectionMs ?? DEFAULT_MAX_CONNECTION_MS;
  const signalDelayMs = options.signalDelayMs ?? SIGNAL_DELAY_MS;

  const subscriptions = new Map<string, Subscription>();
  let socket: RealtimeSocket | null = null;
  let ready = false;
  let connecting = false;
  let attempts = 0;
  let retryTimer: unknown = null;
  let keepaliveTimer: unknown = null;
  let ageTimer: unknown = null;
  let closed = false;

  const send = (message: unknown) => {
    if (socket && socket.readyState === OPEN) socket.send(JSON.stringify(message));
  };

  const clearTimers = () => {
    for (const timer of [keepaliveTimer, ageTimer]) if (timer !== null) clearTimer(timer);
    keepaliveTimer = null;
    ageTimer = null;
  };

  const drop = () => {
    const current = socket;
    socket = null;
    ready = false;
    clearTimers();
    if (current) {
      current.onopen = null;
      current.onmessage = null;
      current.onclose = null;
      current.onerror = null;
      try {
        current.close();
      } catch {
        // Already closed.
      }
    }
    for (const sub of subscriptions.values()) sub.state = 'pending';
  };

  const scheduleReconnect = () => {
    if (closed || subscriptions.size === 0 || retryTimer !== null) return;
    const delay = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** attempts) * (0.5 + random() / 2);
    attempts += 1;
    retryTimer = setTimer(() => {
      retryTimer = null;
      void connect();
    }, delay);
  };

  const armKeepalive = (ms: number) => {
    if (keepaliveTimer !== null) clearTimer(keepaliveTimer);
    keepaliveTimer = setTimer(() => {
      // No keep-alive in time: the connection is dead.
      drop();
      scheduleReconnect();
    }, ms);
  };

  const sendSubscribe = async (id: string, sub: Subscription) => {
    sub.state = 'sent';
    const token = await options.accessToken().catch(() => null);
    if (!token || subscriptions.get(id) !== sub || !ready) {
      if (subscriptions.get(id) !== sub || sub.state !== 'sent') return;
      sub.state = 'pending';
      // No token on a ready connection (a refresh that failed for now): pending
      // subscriptions are only sent after a connection_ack, so reconnect with
      // backoff; the new connection asks for a token again and resubscribes.
      if (!token && ready) {
        drop();
        scheduleReconnect();
      }
      return;
    }
    send({
      type: 'subscribe',
      id,
      channel: sub.channel,
      authorization: { host: options.httpHost, Authorization: token },
    });
  };

  const onMessage = (raw: unknown) => {
    let message: { type?: string; id?: string; event?: unknown; connectionTimeoutMs?: number };
    try {
      message = JSON.parse(typeof raw === 'string' ? raw : String(raw)) as typeof message;
    } catch {
      return;
    }
    const sub = message.id ? subscriptions.get(message.id) : undefined;
    switch (message.type) {
      case 'connection_ack': {
        ready = true;
        attempts = 0;
        armKeepalive(message.connectionTimeoutMs ?? DEFAULT_KEEPALIVE_MS);
        ageTimer = setTimer(() => {
          drop();
          void connect();
        }, maxConnectionMs);
        for (const [id, s] of subscriptions) if (s.state === 'pending') void sendSubscribe(id, s);
        break;
      }
      case 'ka':
        armKeepalive(DEFAULT_KEEPALIVE_MS);
        break;
      case 'subscribe_success':
        if (sub) {
          sub.state = 'active';
          const first = !sub.joined;
          sub.joined = true;
          sub.handlers.onJoin?.(first);
        }
        break;
      case 'subscribe_error':
        // Denied by Postgres (or malformed): not retried on this connection.
        if (sub) sub.state = 'denied';
        break;
      case 'data':
        if (sub && sub.state === 'active') {
          const [signal] = parseSignals(message.event);
          if (signal && sub.signalTimer === null) {
            sub.signalTimer = setTimer(() => {
              sub.signalTimer = null;
              if ([...subscriptions.values()].includes(sub)) sub.handlers.onSignal(signal);
            }, signalDelayMs);
          }
        }
        break;
      case 'connection_error':
      case 'error':
        drop();
        scheduleReconnect();
        break;
      default:
        break;
    }
  };

  const connect = async () => {
    if (closed || connecting || socket || subscriptions.size === 0) return;
    connecting = true;
    const token = await options.accessToken().catch(() => null);
    connecting = false;
    if (closed || socket || subscriptions.size === 0) return;
    if (!token) {
      // Signed out (or offline refresh): try again later.
      scheduleReconnect();
      return;
    }
    const header = base64Url(JSON.stringify({ host: options.httpHost, Authorization: token }));
    let created: RealtimeSocket;
    try {
      created = factory(`wss://${options.realtimeHost}/event/realtime`, [
        'aws-appsync-event-ws',
        `header-${header}`,
      ]);
    } catch {
      scheduleReconnect();
      return;
    }
    socket = created;
    created.onopen = () => {
      if (socket === created) send({ type: 'connection_init' });
    };
    created.onmessage = (event) => {
      if (socket === created) onMessage(event.data);
    };
    created.onerror = () => {
      // onclose follows.
    };
    created.onclose = () => {
      if (socket !== created) return;
      drop();
      scheduleReconnect();
    };
  };

  return {
    subscribe(channel, handlers) {
      const id = subscriptionId();
      const sub: Subscription = {
        channel,
        handlers,
        state: 'pending',
        joined: false,
        signalTimer: null,
      };
      subscriptions.set(id, sub);
      if (ready) void sendSubscribe(id, sub);
      else void connect();
      return () => {
        if (!subscriptions.delete(id)) return;
        if (sub.signalTimer !== null) clearTimer(sub.signalTimer);
        if (ready && (sub.state === 'active' || sub.state === 'sent')) {
          send({ type: 'unsubscribe', id });
        }
        if (subscriptions.size === 0) {
          if (retryTimer !== null) clearTimer(retryTimer);
          retryTimer = null;
          drop();
        }
      };
    },
    close() {
      closed = true;
      subscriptions.clear();
      if (retryTimer !== null) clearTimer(retryTimer);
      retryTimer = null;
      drop();
    },
  };
}
