// AWS10 · Publisher of the realtime signals (docs/plan-aws.md §3).
//
// Postgres invokes it asynchronously with aws_lambda at the commit of a change
// (app_realtime.signal, supabase/migrations/20261216000000_realtime_signals.sql):
//
//   { "channels": ["/chat/<uuid>", ...], "table": "messages" }
//
// It publishes one event per channel to the AppSync Events HTTP endpoint,
// signed with SigV4 by its own role (the only principal allowed to publish).
// The event is a signal: {"table": "<name>"}, never row data. Clients reload
// through PostgREST, where RLS decides what they see.

import { SignatureV4 } from '@smithy/signature-v4';
import { createHash, createHmac, type Hash, type Hmac } from 'node:crypto';

/** The tables whose changes are signalled (the supabase_realtime publication). */
export const SIGNAL_TABLES = [
  'messages',
  'message_reads',
  'notifications',
  'offers',
  'pipeline_requests',
  'pipeline_steps',
] as const;

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const REFRESH_KINDS =
  'offers-load|offers-negotiation|pipeline-request|pipeline-requests-of|pipeline-steps';

/** Exactly the channels that app_realtime.channels() builds. */
export const PUBLISH_CHANNEL = new RegExp(
  `^/(?:(?:chat|user)/${UUID}|refresh/(?:${REFRESH_KINDS})/${UUID}|refresh/offers-carrier/${UUID}/${UUID})$`,
  'u',
);

/** At most this many channels per invocation (an offer change gives three). */
export const MAX_CHANNELS = 20;

export interface PublishRequest {
  channels: string[];
  table: (typeof SIGNAL_TABLES)[number];
}

/** Validates what Postgres sent; null for anything unexpected. */
export function parseRequest(event: unknown): PublishRequest | null {
  if (!event || typeof event !== 'object') return null;
  const { channels, table } = event as { channels?: unknown; table?: unknown };
  if (typeof table !== 'string' || !(SIGNAL_TABLES as readonly string[]).includes(table)) {
    return null;
  }
  if (!Array.isArray(channels) || channels.length === 0 || channels.length > MAX_CHANNELS) {
    return null;
  }
  const valid = channels.filter(
    (c): c is string => typeof c === 'string' && PUBLISH_CHANNEL.test(c),
  );
  if (valid.length !== channels.length) return null;
  return { channels: [...new Set(valid)], table: table as PublishRequest['table'] };
}

export interface Credentials {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
}

export interface PublisherDeps {
  /** The HTTP domain of the Event API (no scheme). */
  httpDomain: string;
  region: string;
  credentials: () => Promise<Credentials>;
  fetch: typeof fetch;
  log: (entry: Record<string, unknown>) => void;
}

/** node:crypto behind the interface that SignatureV4 expects. */
type SourceData = string | ArrayBuffer | ArrayBufferView;
const bytes = (data: SourceData): string | Uint8Array =>
  typeof data === 'string'
    ? data
    : data instanceof ArrayBuffer
      ? new Uint8Array(data)
      : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);

class Sha256 {
  private readonly hash: Hash | Hmac;
  constructor(secret?: SourceData) {
    this.hash = secret === undefined ? createHash('sha256') : createHmac('sha256', bytes(secret));
  }
  update(data: SourceData): void {
    this.hash.update(bytes(data));
  }
  digest(): Promise<Uint8Array> {
    return Promise.resolve(new Uint8Array(this.hash.digest()));
  }
}

/** The signed POST /event that publishes one signal to one channel. */
export async function signedPublish(
  channel: string,
  table: string,
  deps: Pick<PublisherDeps, 'httpDomain' | 'region' | 'credentials'>,
): Promise<{ url: string; init: RequestInit }> {
  const body = JSON.stringify({ channel, events: [JSON.stringify({ table })] });
  const signer = new SignatureV4({
    service: 'appsync',
    region: deps.region,
    credentials: deps.credentials,
    sha256: Sha256,
  });
  const signed = await signer.sign({
    method: 'POST',
    protocol: 'https:',
    hostname: deps.httpDomain,
    path: '/event',
    headers: { host: deps.httpDomain, 'content-type': 'application/json' },
    body,
  });
  return {
    url: `https://${deps.httpDomain}/event`,
    init: { method: 'POST', headers: signed.headers as Record<string, string>, body },
  };
}

export interface PublishResult {
  published: number;
  failed: number;
}

/**
 * Publishes every channel. A failed channel is logged (by count, never by
 * name) and the rest still go out; Postgres does not wait for the answer.
 */
export async function publish(event: unknown, deps: PublisherDeps): Promise<PublishResult> {
  const request = parseRequest(event);
  if (!request) {
    deps.log({ published: 0, failed: 0, reason: 'invalid_request' });
    return { published: 0, failed: 0 };
  }
  const outcomes = await Promise.all(
    request.channels.map(async (channel) => {
      try {
        const { url, init } = await signedPublish(channel, request.table, deps);
        const response = await deps.fetch(url, { ...init, signal: AbortSignal.timeout(5000) });
        if (!response.ok) return `http_${response.status}`;
        const answer = (await response.json().catch(() => null)) as {
          failed?: unknown[];
        } | null;
        return answer && Array.isArray(answer.failed) && answer.failed.length > 0
          ? 'event_failed'
          : 'ok';
      } catch {
        return 'unreachable';
      }
    }),
  );
  const failures = outcomes.filter((o) => o !== 'ok');
  const result = { published: outcomes.length - failures.length, failed: failures.length };
  deps.log({ table: request.table, ...result, errors: [...new Set(failures)] });
  return result;
}
