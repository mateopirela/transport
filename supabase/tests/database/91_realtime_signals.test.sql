-- AWS10 · Realtime with AppSync Events: the channels of each changed row, the
-- triggers that publish them (a no-op without aws_lambda and a publisher,
-- and never deferred, so TRUNCATE and ALTER TABLE keep working), and who may reach the internals. Who may
-- subscribe to each channel runs on the demo seed:
-- supabase/seed-tests/realtime_channels.test.sql.
begin;
create extension if not exists pgtap with schema extensions;

select plan(17);

-- ---------------------------------------------------------------------------
-- Channels of a row
-- ---------------------------------------------------------------------------
select is(
  app_realtime.channels('messages', '{"conversation_id": "11111111-1111-4111-8111-111111111111", "body": "hola"}'),
  array['/chat/11111111-1111-4111-8111-111111111111'],
  'a message signals its conversation, and nothing of its content'
);
select is(
  app_realtime.channels('message_reads', '{"conversation_id": "11111111-1111-4111-8111-111111111111", "user_id": "22222222-2222-4222-8222-222222222222"}'),
  array['/chat/11111111-1111-4111-8111-111111111111'],
  'a read marker signals its conversation'
);
select is(
  app_realtime.channels('notifications', '{"user_id": "22222222-2222-4222-8222-222222222222", "title": "x"}'),
  array['/user/22222222-2222-4222-8222-222222222222'],
  'a notification signals only its own user'
);
select is(
  app_realtime.channels('offers', '{"load_id": "33333333-3333-4333-8333-333333333333", "carrier_company_id": "44444444-4444-4444-8444-444444444444", "negotiation_id": "55555555-5555-4555-8555-555555555555"}'),
  array[
    '/refresh/offers-load/33333333-3333-4333-8333-333333333333',
    '/refresh/offers-carrier/33333333-3333-4333-8333-333333333333/44444444-4444-4444-8444-444444444444',
    '/refresh/offers-negotiation/55555555-5555-4555-8555-555555555555'
  ],
  'an offer signals its load (shipper side), its carrier on that load and its negotiation'
);
select is(
  app_realtime.channels('pipeline_requests', '{"id": "66666666-6666-4666-8666-666666666666", "submitted_by": "22222222-2222-4222-8222-222222222222"}'),
  array[
    '/refresh/pipeline-request/66666666-6666-4666-8666-666666666666',
    '/refresh/pipeline-requests-of/22222222-2222-4222-8222-222222222222'
  ],
  'a change request signals itself and the list of whoever submitted it'
);
select is(
  app_realtime.channels('pipeline_steps', '{"request_id": "66666666-6666-4666-8666-666666666666"}'),
  array['/refresh/pipeline-steps/66666666-6666-4666-8666-666666666666'],
  'a step signals the steps of its request'
);
select is(
  app_realtime.channels('offers', '{"load_id": "33333333-3333-4333-8333-333333333333", "negotiation_id": "55555555-5555-4555-8555-555555555555"}'),
  array[
    '/refresh/offers-load/33333333-3333-4333-8333-333333333333',
    '/refresh/offers-negotiation/55555555-5555-4555-8555-555555555555'
  ],
  'a missing id gives no channel instead of a broken path'
);
select is(app_realtime.channels('profiles', '{"id": "22222222-2222-4222-8222-222222222222"}'), '{}'::text[],
  'a table without realtime gives no channel');

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------
select set_eq(
  $$ select c.relname::text from pg_trigger t join pg_class c on c.oid = t.tgrelid
     where t.tgname = 'realtime_signal' and not t.tgdeferrable
       and t.tgfoid = 'app_realtime.signal()'::regprocedure $$,
  array['messages', 'message_reads', 'notifications', 'offers', 'pipeline_requests', 'pipeline_steps'],
  'the six tables of the supabase_realtime publication signal after each row (not deferred)'
);
select set_eq(
  $$ select c.relname::text from pg_publication_tables p join pg_class c on c.relname = p.tablename
     where p.pubname = 'supabase_realtime' and p.schemaname = 'public' $$,
  $$ select c.relname::text from pg_trigger t join pg_class c on c.oid = t.tgrelid
     where t.tgname = 'realtime_signal' $$,
  'every table that Supabase Realtime follows also signals on AWS, and no other'
);

-- Without aws_lambda (Supabase, CI) publishing does nothing, even with a
-- publisher row, and never fails the change.
insert into app_realtime.publisher (function_arn, region)
values ('arn:aws:lambda:us-east-1:123456789012:function:transport-test-db-realtime-publisher', 'us-east-1');
select lives_ok(
  $$ select app_realtime.publish(array['/chat/11111111-1111-4111-8111-111111111111'], 'messages') $$,
  'publishing without aws_lambda is a no-op'
);
select lives_ok(
  $$ delete from public.pipeline_steps where false $$,
  'a write to a signalled table runs without aws_lambda'
);
select throws_ok(
  $$ insert into app_realtime.publisher (id, function_arn, region)
     values (true, 'arn:aws:lambda:us-east-1:123456789012:function:other', 'us-east-1') $$,
  '23505', null, 'there is only one publisher'
);
select throws_ok(
  $$ update app_realtime.publisher set function_arn = 'https://example.com/hook' $$,
  '23514', null, 'the publisher must be a Lambda function ARN'
);

-- ---------------------------------------------------------------------------
-- Who reaches what
-- ---------------------------------------------------------------------------
select ok(
  not has_schema_privilege('anon', 'app_realtime', 'usage')
  and not has_schema_privilege('authenticated', 'app_realtime', 'usage')
  and not has_schema_privilege('service_role', 'app_realtime', 'usage')
  and not has_table_privilege('authenticated', 'app_realtime.publisher', 'select, insert, update, delete')
  and not has_table_privilege('service_role', 'app_realtime.publisher', 'select, insert, update, delete'),
  'no API role reaches the publisher settings'
);
select ok(
  not has_function_privilege('authenticated', 'app_realtime.publish(text[], text)', 'execute')
  and not has_function_privilege('service_role', 'app_realtime.publish(text[], text)', 'execute')
  and not has_function_privilege('anon', 'app_realtime.publish(text[], text)', 'execute'),
  'nobody but the triggers publishes a signal'
);
select ok(
  has_function_privilege('authenticated', 'public.realtime_channel_allowed(text)', 'execute')
  and not has_function_privilege('anon', 'public.realtime_channel_allowed(text)', 'execute')
  and not (select prosecdef from pg_proc where oid = 'public.realtime_channel_allowed(text)'::regprocedure),
  'realtime_channel_allowed runs as the caller (RLS decides) and anon cannot call it'
);

select * from finish();
rollback;
