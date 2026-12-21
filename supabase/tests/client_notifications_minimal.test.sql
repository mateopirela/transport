-- pgTAP: client notifications minimal catalog + no direct publishing.
-- Covers supabase/migrations/20271101090000_client_notifications_minimal.sql
begin;

select plan(14);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------
insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
values
  ('00000000-0000-0000-0000-00000000c101', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'client-minimal@example.test', '{"role":"shipper"}'::jsonb, now(), now());

update public.profiles
   set role = 'shipper'
 where id = '00000000-0000-0000-0000-00000000c101';

insert into public.loads (id, shipper_id, status)
values
  ('00000000-0000-0000-0000-00000000d101', '00000000-0000-0000-0000-00000000c101', 'draft'),
  ('00000000-0000-0000-0000-00000000d102', '00000000-0000-0000-0000-00000000c101', 'draft');

-- ---------------------------------------------------------------------------
-- Catalog / channels
-- ---------------------------------------------------------------------------
select has_function(
  'public',
  'client_notification_channels',
  array['text'],
  'client_notification_channels(text) exists'
);

select is(
  public.client_notification_channels('quote_received'),
  array['in_app', 'email']::text[],
  'essential client notifications use only in-app and email'
);

select is(
  (select count(*)::int
     from unnest(array[
       'quote_received',
       'carrier_assigned',
       'trip_update',
       'trip_delay',
       'trip_incident',
       'delivery_completed',
       'document_action_required'
     ]) as t(type)
    where 'push' = any(public.client_notification_channels(t.type))),
  0,
  'no essential client notification uses browser push'
);

select is(
  coalesce(public.client_notification_channels('payment_overdue'), array[]::text[]),
  array[]::text[],
  'payment_overdue has no delivery channels for clients'
);

-- ---------------------------------------------------------------------------
-- Generation: essentials are created, suppressed types are not
-- ---------------------------------------------------------------------------
insert into public.notifications (user_id, type, title, body)
values
  ('00000000-0000-0000-0000-00000000c101', 'quote_received', 'Cotización recibida', 'Revisa tu cotización'),
  ('00000000-0000-0000-0000-00000000c101', 'carrier_assigned', 'Transportista asignado', 'Ya tienes transportista'),
  ('00000000-0000-0000-0000-00000000c101', 'trip_incident', 'Incidencia', 'Hubo una incidencia'),
  ('00000000-0000-0000-0000-00000000c101', 'delivery_completed', 'Entrega completada', 'Tu carga fue entregada'),
  ('00000000-0000-0000-0000-00000000c101', 'document_action_required', 'Documento por renovar', 'Sube un documento nuevo');

select is(
  (select count(*)::int from public.notifications
    where user_id = '00000000-0000-0000-0000-00000000c101'),
  5,
  'client receives the essential notifications'
);

insert into public.notifications (user_id, type, title, body)
values
  ('00000000-0000-0000-0000-00000000c101', 'payment_overdue', 'Pago vencido', 'Tienes un pago vencido');

select is(
  (select count(*)::int from public.notifications
    where user_id = '00000000-0000-0000-0000-00000000c101'
      and type = 'payment_overdue'),
  0,
  'client does not receive payment_overdue notifications'
);

insert into public.notifications (user_id, type, title, body)
values
  ('00000000-0000-0000-0000-00000000c101', 'reminder_repeat', 'Recordatorio', 'Aviso repetitivo');

select is(
  (select count(*)::int from public.notifications
    where user_id = '00000000-0000-0000-0000-00000000c101'
      and type = 'reminder_repeat'),
  0,
  'client does not receive repetitive reminder notifications'
);

select is(
  (select count(*)::int from public.notifications
    where user_id = '00000000-0000-0000-0000-00000000c101'
      and 'push' = any(channels)),
  0,
  'client notifications never include the browser push channel'
);

select is(
  (select count(*)::int from public.notifications
    where user_id = '00000000-0000-0000-0000-00000000c101'
      and not (channels <@ array['in_app', 'email']::text[])),
  0,
  'client notifications only use in-app and email channels'
);

-- ---------------------------------------------------------------------------
-- Direct publishing is blocked for the client at the database level
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-00000000c101","role":"authenticated"}',
  true
);

select throws_ok(
  $$ update public.loads set status = 'published'
      where id = '00000000-0000-0000-0000-00000000d101' $$,
  null::char(5),
  null::text,
  'client cannot publish a load directly to carriers via update'
);

select throws_ok(
  $$ select public.publish_load('00000000-0000-0000-0000-00000000d101') $$,
  null::char(5),
  null::text,
  'client cannot call the direct publish RPC'
);

select is(
  (select status::text from public.loads
    where id = '00000000-0000-0000-0000-00000000d101'),
  'draft',
  'load stays in draft after a blocked direct publish'
);

select lives_ok(
  $$ select public.submit_load_to_logistics('00000000-0000-0000-0000-00000000d102') $$,
  'client can send a load to Logistics'
);

reset role;

select * from finish();

rollback;