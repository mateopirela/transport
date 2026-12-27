-- P3 · Novedades: a public feed of the changes integrated from change
-- requests, for every signed-in account. It shows only what the pipeline
-- wrote for clients (client_summary) and when the change was integrated,
-- never the original description nor who asked for it.

alter table public.pipeline_requests add column merged_at timestamptz;

-- Same as 20261201000000_pipeline.sql, plus merged_at on the way to merged.
create or replace function public.pipeline_transition(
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
    set status = p_new_status,
        merged_at = case when p_new_status = 'merged' then now() else merged_at end
    where id = p_request_id
    returning * into v_row;

  insert into public.pipeline_steps (request_id, agent, action, detail)
    values (p_request_id, p_agent, p_action, p_detail);

  return to_jsonb(v_row);
end;
$$;

create index pipeline_requests_merged_at_idx
  on public.pipeline_requests (merged_at desc, id desc)
  where status = 'merged';

-- The feed, newest first. Security definer so every account reads the
-- summaries of others' integrated requests, and only those two columns.
create function public.pipeline_changelog(p_limit integer default 20, p_offset integer default 0)
returns table (summary text, merged_at timestamptz, total bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select r.client_summary, r.merged_at, count(*) over ()
  from public.pipeline_requests r
  where (select auth.uid()) is not null
    and r.status = 'merged'
    and r.merged_at is not null
    and nullif(btrim(r.client_summary), '') is not null
  order by r.merged_at desc, r.id desc
  limit least(greatest(coalesce(p_limit, 20), 1), 50)
  offset greatest(coalesce(p_offset, 0), 0);
$$;

revoke all on function public.pipeline_changelog(integer, integer) from public, anon;
grant execute on function public.pipeline_changelog(integer, integer) to authenticated;
