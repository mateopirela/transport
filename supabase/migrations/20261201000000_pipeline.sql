-- P1 · Solicitudes de cambio: change requests that feed the development
-- pipeline (agents plan, code and review them outside this app).
--
-- Who can use it: only accounts listed (and active) in pipeline_clients. The
-- service role manages that list; nobody can add themselves. A client
-- submits requests and reads their own requests and steps; every status
-- change goes through pipeline_transition, which only the service role
-- (the pipeline agents) may call.

create type public.pipeline_status as enum (
  'pending',
  'planning',
  'planned',
  'coding',
  'coded',
  'reviewing',
  'fixing',
  'approved',
  'notified',
  'merged',
  'rejected',
  'cancelled'
);

-- ---------------------------------------------------------------------------
-- pipeline_clients
-- ---------------------------------------------------------------------------
create table public.pipeline_clients (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null unique references auth.users (id) on delete cascade,
  name        text not null,
  email       text not null,
  company     text,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now()
);

alter table public.pipeline_clients enable row level security;

create policy pipeline_clients_select_own
  on public.pipeline_clients for select to authenticated
  using (user_id = (select auth.uid()));

-- Whether the current user is an active pipeline client. Security definer so
-- the policies below do not depend on the RLS of pipeline_clients.
create function public.is_pipeline_client()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.pipeline_clients
    where user_id = (select auth.uid()) and is_active
  );
$$;

revoke all on function public.is_pipeline_client() from public, anon;
grant execute on function public.is_pipeline_client() to authenticated;

-- ---------------------------------------------------------------------------
-- pipeline_requests
-- ---------------------------------------------------------------------------
create table public.pipeline_requests (
  id               uuid primary key default gen_random_uuid(),
  submitted_by     uuid not null references auth.users (id) on delete cascade,
  description      text not null
                   constraint pipeline_requests_description_length
                   check (char_length(btrim(description)) between 10 and 5000),
  priority         text not null default 'medium'
                   constraint pipeline_requests_priority_check
                   check (priority in ('low', 'medium', 'high', 'critical')),
  status           public.pipeline_status not null default 'pending',
  plan             jsonb,
  branch_name      text,
  pr_number        integer,
  pr_url           text,
  review_score     numeric,
  fix_iterations   integer not null default 0,
  max_iterations   integer not null default 3,
  preview_url      text,
  client_summary   text,
  error_message    text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create index pipeline_requests_submitted_by_created_at_idx
  on public.pipeline_requests (submitted_by, created_at desc);
create index pipeline_requests_status_idx
  on public.pipeline_requests (status);

alter table public.pipeline_requests enable row level security;

create policy pipeline_requests_select_own
  on public.pipeline_requests for select to authenticated
  using (submitted_by = (select auth.uid()) and (select public.is_pipeline_client()));

-- A client inserts only description and priority (column grant below); the
-- pipeline fills in the rest.
create policy pipeline_requests_insert_own
  on public.pipeline_requests for insert to authenticated
  with check (submitted_by = (select auth.uid()) and (select public.is_pipeline_client()));

create trigger pipeline_requests_set_updated_at
  before update on public.pipeline_requests
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- pipeline_steps (audit log, written by pipeline_transition)
-- ---------------------------------------------------------------------------
create table public.pipeline_steps (
  id           uuid primary key default gen_random_uuid(),
  request_id   uuid not null references public.pipeline_requests (id) on delete cascade,
  agent        text not null,
  action       text not null,
  detail       text,
  created_at   timestamptz not null default now()
);

create index pipeline_steps_request_id_created_at_idx
  on public.pipeline_steps (request_id, created_at);

alter table public.pipeline_steps enable row level security;

create policy pipeline_steps_select_own
  on public.pipeline_steps for select to authenticated
  using (
    exists (
      select 1 from public.pipeline_requests r
      where r.id = request_id and r.submitted_by = (select auth.uid())
    )
    and (select public.is_pipeline_client())
  );

-- ---------------------------------------------------------------------------
-- pipeline_transition: the only way to change a request's status
-- ---------------------------------------------------------------------------
-- Same state machine as packages/pipeline/src/steps.ts; keep them in sync.
create function public.pipeline_transition(
  p_request_id  uuid,
  p_new_status  public.pipeline_status,
  p_agent       text,
  p_action      text,
  p_detail      text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_current public.pipeline_status;
  v_row     public.pipeline_requests%rowtype;
begin
  -- Explicit caller check on top of the grants: only the service role key
  -- (its JWT role claim) moves a request.
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;

  select status into v_current
    from public.pipeline_requests
    where id = p_request_id
    for update;
  if not found then
    raise exception 'pipeline request % not found', p_request_id using errcode = 'P0002';
  end if;

  if not (
    (v_current = 'pending'   and p_new_status in ('planning', 'cancelled'))
    or (v_current = 'planning'  and p_new_status in ('planned', 'rejected', 'cancelled'))
    or (v_current = 'planned'   and p_new_status in ('coding', 'rejected', 'cancelled'))
    or (v_current = 'coding'    and p_new_status in ('coded', 'rejected', 'cancelled'))
    or (v_current = 'coded'     and p_new_status in ('reviewing', 'cancelled'))
    or (v_current = 'reviewing' and p_new_status in ('approved', 'fixing', 'rejected', 'cancelled'))
    or (v_current = 'fixing'    and p_new_status in ('coded', 'rejected', 'cancelled'))
    or (v_current = 'approved'  and p_new_status in ('notified', 'cancelled'))
    or (v_current = 'notified'  and p_new_status in ('merged', 'cancelled'))
  ) then
    raise exception 'invalid pipeline transition: % -> %', v_current, p_new_status
      using errcode = 'P0001';
  end if;

  update public.pipeline_requests
    set status = p_new_status
    where id = p_request_id
    returning * into v_row;

  insert into public.pipeline_steps (request_id, agent, action, detail)
    values (p_request_id, p_agent, p_action, p_detail);

  return to_jsonb(v_row);
end;
$$;

revoke all on function public.pipeline_transition(uuid, public.pipeline_status, text, text, text)
  from public, anon, authenticated;
grant execute on function public.pipeline_transition(uuid, public.pipeline_status, text, text, text)
  to service_role;

-- Tables in public get no default grants (20261019000000_security_hardening).
grant select on table public.pipeline_clients to authenticated;
grant select on table public.pipeline_requests to authenticated;
grant insert (submitted_by, description, priority) on table public.pipeline_requests to authenticated;
grant select on table public.pipeline_steps to authenticated;
grant all on table public.pipeline_clients, public.pipeline_requests, public.pipeline_steps
  to service_role;

-- The web follows a request live (Supabase Realtime, filtered by RLS).
alter publication supabase_realtime add table public.pipeline_requests, public.pipeline_steps;
