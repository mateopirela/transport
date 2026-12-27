-- P5 · Agentes del pipeline como jobs de Blaxel.
--
-- 1. pipeline_job_results: each agent runs as a Blaxel job, which cannot
--    answer the orchestrator directly. It writes its response here under the
--    key the orchestrator gave it, and the orchestrator reads it back. Only the
--    agents use it, with the service role key: RLS on, no policies, no grants
--    for the API roles.
-- 2. A per-account limit on new change requests (create_pipeline_request: 10
--    per hour), through the same rate-limit trigger as the other client
--    writes. Every request starts paid model and sandbox work, so a script
--    cannot queue them in bulk.

-- ---------------------------------------------------------------------------
-- 1. pipeline_job_results
-- ---------------------------------------------------------------------------
create table public.pipeline_job_results (
  result_key  uuid primary key,
  request_id  uuid not null references public.pipeline_requests (id) on delete cascade,
  agent       text not null,
  response    jsonb not null,
  created_at  timestamptz not null default now()
);

create index pipeline_job_results_request_id_idx
  on public.pipeline_job_results (request_id);

alter table public.pipeline_job_results enable row level security;

revoke all on table public.pipeline_job_results from public, anon, authenticated;
grant all on table public.pipeline_job_results to service_role;

-- ---------------------------------------------------------------------------
-- 2. Rate limit on new change requests
-- ---------------------------------------------------------------------------
-- Same as 20261110080000_freight_invoices.sql, plus create_pipeline_request.
create or replace function public.rate_limit_policy(
  p_bucket text,
  out scope text,
  out max_hits integer,
  out window_seconds integer
)
language sql
immutable
set search_path = ''
as $$
  select v.scope, v.max_hits, v.window_seconds
  from (values
    -- B08: each call can spend up to 2 x top N Google Routes requests.
    ('recommendations', 'user', 30, 60),
    -- B09: pg_cron calls it once a minute; the margin covers manual runs.
    ('dispatch-notifications', 'service', 10, 60),
    -- F12: client RPCs, per user and minute.
    ('send_message', 'rpc', 60, 60),
    ('report_incident', 'rpc', 20, 60),
    ('add_trip_evidence', 'rpc', 120, 60),
    ('create_load', 'rpc', 30, 60),
    ('offers', 'rpc', 60, 60),
    ('record_trip_locations', 'rpc', 120, 60),
    -- G1b: invitation links. Inviting is manual; this stops a script from
    -- minting links in bulk.
    ('create_invitation', 'rpc', 20, 60),
    -- G7: a person shares a handful of links; this only stops scripts.
    ('create_share_link', 'rpc', 30, 60),
    -- G2: redeeming a link (Edge Function), per IP and per token, 10 minutes.
    ('redeem-invitation-ip', 'service', 20, 600),
    ('redeem-invitation-token', 'service', 5, 600),
    -- G6: Edge Function shared-document-url, per user and minute.
    ('shared_document_url', 'user', 30, 60),
    -- H2: opening a trip link; a person opens it a few times a day.
    ('open_trip_operator_link', 'rpc', 30, 60),
    -- I5: Edge Functions validate-carrier-cfdi and issue-client-cfdi.
    ('freight_invoice_upload', 'user', 20, 60),
    -- P5: each change request starts the pipeline agents (model and sandbox
    -- time); a person files a few a day.
    ('create_pipeline_request', 'rpc', 10, 3600)
  ) as v(bucket, scope, max_hits, window_seconds)
  where v.bucket = p_bucket;
$$;
revoke all on function public.rate_limit_policy(text) from public, anon, authenticated, service_role;

-- One hit per request created by an account; inserts without a user (the
-- service role, the seed) are not limited. Same check as enforce_rate_limit(),
-- but security definer: the other limited tables are written inside security
-- definer RPCs, while a change request is a direct insert by the account, which
-- cannot read rate_limit_policy or the counters.
create function public.enforce_pipeline_request_rate_limit()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_policy record;
  v_retry integer;
begin
  if v_uid is not null then
    select * into v_policy from public.rate_limit_policy('create_pipeline_request');
    v_retry := public.rate_limit_hit(
      'create_pipeline_request', v_uid::text, v_policy.max_hits, v_policy.window_seconds
    );
    if v_retry > 0 then
      raise exception 'rate limit exceeded'
        using errcode = 'PT429',
              detail = format('create_pipeline_request: at most %s per %s seconds',
                              v_policy.max_hits, v_policy.window_seconds),
              hint = format('retry after %s seconds', v_retry);
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_pipeline_request_rate_limit()
  from public, anon, authenticated, service_role;

create trigger pipeline_requests_rate_limit before insert on public.pipeline_requests
for each row execute function public.enforce_pipeline_request_rate_limit();
