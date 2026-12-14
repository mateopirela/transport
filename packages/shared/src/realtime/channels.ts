// Realtime on AWS (AWS10, docs/plan-aws.md §3 and §8).
//
// With DATA_BACKEND=aws there is no Supabase Realtime: an AppSync Events API
// (infra/src/stacks/realtime-stack.ts) carries signals that Postgres sends at
// the commit of a change (supabase/migrations/20261216000000_realtime_signals.sql).
// A signal says "rows of this table changed" and nothing else: the client
// reloads what it shows through PostgREST, where RLS decides every row.
//
// These are the channel paths; Postgres builds the same ones when it
// publishes and checks them when someone subscribes (realtime_channel_allowed).

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

function id(value: string | null | undefined): string | null {
  const lower = (value ?? '').trim().toLowerCase();
  return UUID.test(lower) ? lower : null;
}

/** Messages and read markers of a conversation. */
export function chatChannel(conversationId: string): string | null {
  const c = id(conversationId);
  return c ? `/chat/${c}` : null;
}

/** Notifications of one user (only that user may subscribe). */
export function userChannel(userId: string): string | null {
  const u = id(userId);
  return u ? `/user/${u}` : null;
}

/** The tables and filters that RealtimeRefresh (web) follows today. */
export type RefreshTable = 'offers' | 'pipeline_requests' | 'pipeline_steps';
export type RefreshColumn = 'load_id' | 'negotiation_id' | 'id' | 'submitted_by' | 'request_id';

/**
 * The channel that signals changes to the rows of `table` where `column` =
 * `value`, as the postgres_changes filter of today. The offers of a load
 * have two: the shipper side follows every offer (`offers-load`), a carrier
 * only its own (`offers-carrier`, with its company), so it never learns when
 * a competitor bids. Null for a combination with no channel.
 */
export function refreshChannel(
  table: RefreshTable,
  column: RefreshColumn,
  value: string,
  carrierCompanyId?: string | null,
): string | null {
  const v = id(value);
  if (!v) return null;
  switch (`${table}.${column}`) {
    case 'offers.load_id': {
      if (carrierCompanyId === undefined || carrierCompanyId === null) {
        return `/refresh/offers-load/${v}`;
      }
      const company = id(carrierCompanyId);
      return company ? `/refresh/offers-carrier/${v}/${company}` : null;
    }
    case 'offers.negotiation_id':
      return `/refresh/offers-negotiation/${v}`;
    case 'pipeline_requests.id':
      return `/refresh/pipeline-request/${v}`;
    case 'pipeline_requests.submitted_by':
      return `/refresh/pipeline-requests-of/${v}`;
    case 'pipeline_steps.request_id':
      return `/refresh/pipeline-steps/${v}`;
    default:
      return null;
  }
}

/** A signal as Postgres publishes it. */
export interface RealtimeSignal {
  readonly table: string;
}

/**
 * REALTIME_HOST of the apps: the HTTP domain of the Event API (the
 * /transport/realtime/http-domain parameter), a bare host name. Its
 * WebSocket domain is the same host with `appsync-realtime-api` (AWS's
 * naming), or the same host for a custom domain. Null when unset or not a
 * plain host, so a typo never breaks the page: it only stops updating itself.
 */
export function resolveRealtimeHost(
  value: string | null | undefined,
): { httpHost: string; realtimeHost: string } | null {
  const host = (value ?? '')
    .trim()
    .toLowerCase()
    .replace(/^https:\/\//u, '')
    .replace(/\/+$/u, '');
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/u.test(host)) return null;
  const realtimeHost = host.includes('.appsync-api.')
    ? host.replace('.appsync-api.', '.appsync-realtime-api.')
    : host;
  return { httpHost: host, realtimeHost };
}
