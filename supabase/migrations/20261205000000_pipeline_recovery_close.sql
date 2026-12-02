-- P5: recovery closes a stuck change request only if nothing touched it since
-- recovery selected it. The check and the close run under one row lock, so a
-- request an orchestrator picked up in the meantime (pending -> planning) is
-- left alone instead of being cancelled mid-run.

create function public.pipeline_recovery_close(
  p_request_id         uuid,
  p_expected_status    public.pipeline_status,
  p_expected_updated_at timestamptz,
  p_new_status         public.pipeline_status,
  p_message            text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status     public.pipeline_status;
  v_updated_at timestamptz;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;

  select status, updated_at into v_status, v_updated_at
    from public.pipeline_requests
    where id = p_request_id
    for update;
  if not found
     or v_status is distinct from p_expected_status
     or v_updated_at is distinct from p_expected_updated_at then
    return false;
  end if;

  update public.pipeline_requests
    set error_message = p_message
    where id = p_request_id;
  perform public.pipeline_transition(p_request_id, p_new_status, 'orchestrator', 'recovery_closed', p_message);
  return true;
end;
$$;

revoke all on function public.pipeline_recovery_close(uuid, public.pipeline_status, timestamptz, public.pipeline_status, text)
  from public, anon, authenticated;
grant execute on function public.pipeline_recovery_close(uuid, public.pipeline_status, timestamptz, public.pipeline_status, text)
  to service_role;
