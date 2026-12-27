-- P2 · Solicitudes de cambio para todos: every signed-in account (any role)
-- submits change requests and follows its own, without being listed in
-- pipeline_clients. Each one still reads only its own requests and steps,
-- writes only description and priority, and statuses still move only through
-- pipeline_transition (service role). pipeline_clients stays as the agents'
-- contact list; it no longer gates access.

drop policy pipeline_requests_select_own on public.pipeline_requests;
create policy pipeline_requests_select_own
  on public.pipeline_requests for select to authenticated
  using (submitted_by = (select auth.uid()));

drop policy pipeline_requests_insert_own on public.pipeline_requests;
create policy pipeline_requests_insert_own
  on public.pipeline_requests for insert to authenticated
  with check (submitted_by = (select auth.uid()));

drop policy pipeline_steps_select_own on public.pipeline_steps;
create policy pipeline_steps_select_own
  on public.pipeline_steps for select to authenticated
  using (
    exists (
      select 1 from public.pipeline_requests r
      where r.id = request_id and r.submitted_by = (select auth.uid())
    )
  );

drop function public.is_pipeline_client();
