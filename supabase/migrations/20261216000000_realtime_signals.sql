-- AWS10 · Realtime with AppSync Events (docs/plan-aws.md §3 and §8).
--
-- On Supabase the web and the app follow the rows of the supabase_realtime
-- publication with postgres_changes (Realtime applies RLS to every event).
-- On AWS there is no Realtime: AppSync Events channels carry a SIGNAL ("rows
-- of this table changed") and the client reloads through PostgREST, so RLS
-- still decides every row it sees. A signal carries no row data.
--
-- Channels (packages/shared/src/realtime/channels.ts builds the same paths):
--
--   /chat/<conversation_id>                          messages, message_reads
--   /user/<user_id>                                  notifications
--   /refresh/offers-load/<load_id>                   offers (shipper side)
--   /refresh/offers-carrier/<load_id>/<company_id>   offers (one carrier)
--   /refresh/offers-negotiation/<negotiation_id>     offers
--   /refresh/pipeline-request/<request_id>           pipeline_requests
--   /refresh/pipeline-requests-of/<user_id>          pipeline_requests
--   /refresh/pipeline-steps/<request_id>             pipeline_steps
--
-- Two halves, both here so they cannot drift apart:
--
--   realtime_channel_allowed(channel)
--       SECURITY INVOKER, called by the AppSync authorizer (infra/functions/
--       realtime-authorizer) with the user's own token before every connect
--       and subscribe. It answers with the same RLS policies that decide what
--       postgres_changes delivers today: nobody subscribes to a channel whose
--       rows they could not read.
--   app_realtime.signal() (row triggers)
--       after each change, sends the channels of each changed row to the publisher
--       Lambda (infra/functions/realtime-publisher) with aws_lambda, which
--       publishes them to AppSync. Only when the aws_lambda extension exists
--       and app_realtime.publisher has the function (the migration task sets
--       it on AWS). On Supabase and in CI it does nothing.
--
-- Nothing changes while DATA_BACKEND=supabase (the default): the publication,
-- the policies and every RPC stay as they are.

create schema if not exists app_realtime;
revoke all on schema app_realtime from public;

-- ---------------------------------------------------------------------------
-- The publisher (one row, only on AWS)
-- ---------------------------------------------------------------------------
create table app_realtime.publisher (
  id boolean primary key default true check (id),
  function_arn text not null check (
    function_arn ~ '^arn:aws:lambda:[a-z0-9-]+:[0-9]{12}:function:[A-Za-z0-9_-]+$'
  ),
  region text not null check (region ~ '^[a-z]{2}(-[a-z]+)+-[0-9]$')
);
alter table app_realtime.publisher enable row level security;
revoke all on app_realtime.publisher from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Channels of a row
-- ---------------------------------------------------------------------------
-- p_row is the row as jsonb. Ids that are missing give no channel.
create function app_realtime.channels(p_table text, p_row jsonb)
returns text[]
language plpgsql
immutable
set search_path = ''
as $$
declare
  v text[] := '{}';
begin
  if p_row is null then
    return v;
  end if;
  case p_table
    when 'messages', 'message_reads' then
      v := array['/chat/' || (p_row ->> 'conversation_id')];
    when 'notifications' then
      v := array['/user/' || (p_row ->> 'user_id')];
    when 'offers' then
      v := array[
        '/refresh/offers-load/' || (p_row ->> 'load_id'),
        '/refresh/offers-carrier/' || (p_row ->> 'load_id') || '/' || (p_row ->> 'carrier_company_id'),
        '/refresh/offers-negotiation/' || (p_row ->> 'negotiation_id')
      ];
    when 'pipeline_requests' then
      v := array[
        '/refresh/pipeline-request/' || (p_row ->> 'id'),
        '/refresh/pipeline-requests-of/' || (p_row ->> 'submitted_by')
      ];
    when 'pipeline_steps' then
      v := array['/refresh/pipeline-steps/' || (p_row ->> 'request_id')];
    else
      v := '{}';
  end case;
  -- A null id makes its whole path null.
  return array(select c from unnest(v) c where c is not null);
end;
$$;

revoke all on function app_realtime.channels(text, jsonb) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Publishing
-- ---------------------------------------------------------------------------
-- Sends the channels not sent yet in this transaction to the publisher, in
-- one asynchronous invocation ('Event'). Realtime is best effort: a failure
-- here never rolls back the change that caused it (the clients also reload
-- whenever they reconnect).
create function app_realtime.publish(p_channels text[], p_table text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_target app_realtime.publisher;
  v_sent text := coalesce(nullif(current_setting('transport.realtime_sent', true), ''), '|');
  v_new text[] := '{}';
  v_channel text;
begin
  if p_channels is null or cardinality(p_channels) = 0 then
    return;
  end if;
  if not exists (select 1 from pg_catalog.pg_extension where extname = 'aws_lambda') then
    return;
  end if;
  select * into v_target from app_realtime.publisher p where p.id;
  if v_target.function_arn is null then
    return;
  end if;

  foreach v_channel in array p_channels loop
    if position('|' || v_channel || '|' in v_sent) = 0 then
      v_new := v_new || v_channel;
      v_sent := v_sent || v_channel || '|';
    end if;
  end loop;
  if cardinality(v_new) = 0 then
    return;
  end if;
  perform pg_catalog.set_config('transport.realtime_sent', v_sent, true);

  begin
    -- Dynamic so this function also exists where aws_lambda does not (CI).
    execute 'select 1 from aws_lambda.invoke(aws_commons.create_lambda_function_arn($1, $2), $3::json, ''Event'')'
      using v_target.function_arn, v_target.region,
        pg_catalog.jsonb_build_object('channels', to_jsonb(v_new), 'table', p_table)::text;
  exception when others then
    -- The state only: no channel, row or ARN goes to the log.
    raise warning 'realtime signal not sent (%)', sqlstate;
  end;
end;
$$;

revoke all on function app_realtime.publish(text[], text) from public, anon, authenticated, service_role;

-- The trigger: the channels of the new row and, when an update moves it, of
-- the old one too.
create function app_realtime.signal()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_channels text[];
begin
  v_channels := app_realtime.channels(tg_table_name, case when tg_op = 'DELETE' then null else to_jsonb(new) end);
  if tg_op in ('UPDATE', 'DELETE') then
    v_channels := v_channels || app_realtime.channels(tg_table_name, to_jsonb(old));
  end if;
  perform app_realtime.publish(array(select distinct c from unnest(v_channels) c order by c), tg_table_name);
  return null;
end;
$$;

revoke all on function app_realtime.signal() from public, anon, authenticated, service_role;

-- After each row, not deferred to the commit: a deferred trigger leaves
-- pending events that make any later TRUNCATE or ALTER TABLE of the same
-- table fail in that transaction. The invocation is asynchronous and goes
-- through Lambda and AppSync, so the commit almost always lands first; the
-- clients also wait a moment before they reload (and reload again whenever
-- they reconnect). A rolled back change may send a signal: it only makes a
-- client reload the same rows.
do $$
declare
  v_table text;
begin
  foreach v_table in array array[
    'messages', 'message_reads', 'notifications', 'offers', 'pipeline_requests', 'pipeline_steps'
  ] loop
    execute format(
      'create trigger realtime_signal after insert or update or delete on public.%I '
      'for each row execute function app_realtime.signal()',
      v_table
    );
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- realtime_channel_allowed
-- ---------------------------------------------------------------------------
-- Whether the caller may subscribe to a channel; with no channel, whether the
-- caller may connect at all (a signed-in user). Every check reads through the
-- caller's RLS policies, the same ones that filter postgres_changes today.
create function public.realtime_channel_allowed(p_channel text default null)
returns boolean
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_parts text[];
  v_kind text;
  v_id uuid;
  v_id2 uuid;
begin
  if v_uid is null then
    return false;
  end if;
  if p_channel is null then
    return true;
  end if;
  -- Only the paths above, lower-case uuids, no wildcard.
  if p_channel !~ '^/(chat|user)/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     and p_channel !~ '^/refresh/[a-z-]{1,40}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?$' then
    return false;
  end if;

  v_parts := string_to_array(substr(p_channel, 2), '/');
  if v_parts[1] = 'chat' then
    -- messages_select and message_reads_select: whoever sees the conversation.
    return exists (select 1 from public.conversations c where c.id = v_parts[2]::uuid);
  elsif v_parts[1] = 'user' then
    return v_parts[2]::uuid = v_uid;
  end if;

  v_kind := v_parts[2];
  v_id := v_parts[3]::uuid;
  v_id2 := case when cardinality(v_parts) = 4 then v_parts[4]::uuid end;

  if v_kind = 'offers-load' and v_id2 is null then
    -- Every offer of the load: its shipper (not on a brokered load, whose
    -- offers are Transport's), an admin, or logistics on a brokered load.
    -- A carrier sees only its own negotiation and follows offers-carrier.
    return exists (
      select 1 from public.loads l
      where l.id = v_id
        and (
          (not l.brokered and l.shipper_company_id = (select public.auth_shipper_company_id()))
          or (select public.is_admin())
          or (l.brokered and (select public.is_logistics()))
        )
    );
  elsif v_kind = 'offers-carrier' and v_id2 is not null then
    -- The offers of one carrier on the load: its manager, or a coordinator
    -- who sees that negotiation (offers_select, by business unit).
    -- (coalesce: the company functions answer null to everyone else.)
    return coalesce(v_id2 = (select public.auth_fleet_company_id()), false)
      or (
        coalesce(v_id2 = (select public.auth_carrier_company_id()), false)
        and exists (
          select 1 from public.negotiations n
          where n.load_id = v_id and n.carrier_company_id = v_id2
        )
      );
  elsif v_kind = 'offers-negotiation' and v_id2 is null then
    return exists (select 1 from public.negotiations n where n.id = v_id);
  elsif v_kind = 'pipeline-request' and v_id2 is null then
    return exists (select 1 from public.pipeline_requests r where r.id = v_id);
  elsif v_kind = 'pipeline-requests-of' and v_id2 is null then
    return v_id = v_uid;
  elsif v_kind = 'pipeline-steps' and v_id2 is null then
    -- pipeline_steps_select: the steps of a request the caller sees.
    return exists (select 1 from public.pipeline_requests r where r.id = v_id);
  end if;
  return false;
end;
$$;

revoke all on function public.realtime_channel_allowed(text) from public, anon;
grant execute on function public.realtime_channel_allowed(text) to authenticated;
