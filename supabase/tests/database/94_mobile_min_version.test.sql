-- AWS17 · Minimum version of the app (20261221000300_mobile_min_version):
--   * mobile_app_requirements answers anon and any account with two public
--     settings of one platform and nothing else;
--   * anon still reads no setting directly, and nobody writes one directly;
--   * only an admin with the second factor changes them, with a version of
--     three numbers and a link of a store or of EAS; each change is audited.
begin;
create extension if not exists pgtap with schema extensions;

select plan(35);

create schema tests;
grant usage on schema tests to anon, authenticated;

create function tests.new_user(p_id uuid, p_role text)
returns void
language sql
as $$
  insert into auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values (p_id, 'authenticated', 'authenticated', p_id::text || '@aws17.test', now(), null,
          jsonb_build_object('role', p_role, 'phone', '+525500000000'), now(), now());
$$;

create function tests.login(p_id uuid, p_aal text default 'aal2')
returns void
language sql
as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'role', 'authenticated', 'aal', p_aal)::text, true);
$$;

create function tests.save(p_key text, p_value text)
returns text
language sql
as $$
  select format('select public.admin_set_platform_setting(%L, %L)', p_key, to_jsonb(p_value));
$$;

select tests.new_user('a9400000-0000-4000-8000-000000000001', 'shipper');
update public.profiles set role = 'admin' where id = 'a9400000-0000-4000-8000-000000000001';
select tests.new_user('a9400000-0000-4000-8000-000000000002', 'carrier');

-- ---------------------------------------------------------------------------
-- As it ships: nobody is blocked
-- ---------------------------------------------------------------------------
set local role anon;
select set_config('request.jwt.claims', '{"role": "anon"}', true);
select is(public.mobile_app_requirements('ios'), '{"minVersion": null, "updateUrl": null}'::jsonb,
  'ships without a minimum version on iPhone');
select is(public.mobile_app_requirements('android'), '{"minVersion": null, "updateUrl": null}'::jsonb,
  'nor on Android');
select throws_ok($$ select public.mobile_app_requirements('web') $$, '22023', 'invalid platform',
  'another platform is refused');
select throws_ok($$ select public.mobile_app_requirements(null) $$, '22023', 'invalid platform',
  'and no platform too');
select throws_ok($$ select public.mobile_app_requirements('ios'' or true') $$, '22023', 'invalid platform',
  'and anything that is not exactly a platform');
select throws_ok($$ select value from public.platform_settings $$, '42501', null,
  'anon does not read the settings directly');
select throws_ok(tests.save('mobile.min_version_ios', '9.9.9'), '42501', null,
  'anon does not change the minimum version');

-- ---------------------------------------------------------------------------
-- Only the admin with the second factor
-- ---------------------------------------------------------------------------
reset role;
set local role authenticated;
select tests.login('a9400000-0000-4000-8000-000000000002');
select throws_ok(tests.save('mobile.min_version_ios', '9.9.9'), '42501', 'only admins can change platform settings',
  'a carrier does not change the minimum version');
select throws_ok(
  $$ update public.platform_settings set value = '"9.9.9"' where key = 'mobile.min_version_ios' $$, '42501', null,
  'nor writes the table');
select tests.login('a9400000-0000-4000-8000-000000000001', 'aal1');
select throws_ok(tests.save('mobile.min_version_ios', '9.9.9'), '42501', 'only admins can change platform settings',
  'nor an admin without the second factor');

select tests.login('a9400000-0000-4000-8000-000000000001');
select throws_ok(tests.save('mobile.min_version_ios', v), '22023', 'invalid value for mobile.min_version_ios',
  format('%L is not a version', v))
from unnest(array['', '1', '1.2', '1.2.3.4', 'v1.2.3', '1.2.3-beta', ' 1.2.3', '01.2.3', '1.2.10000', E'1.2.3\n']) as v;
select throws_ok($$ select public.admin_set_platform_setting('mobile.min_version_android', '2') $$, '22023',
  'invalid value for mobile.min_version_android', 'a number is not a version');
select throws_ok(tests.save('mobile.update_url_ios', v), '22023', 'invalid value for mobile.update_url_ios',
  format('%L is not a link of a store', v))
from unnest(array['http://apps.apple.com/app/id1', 'https://evil.test/app', 'https://apps.apple.com.evil.test/x',
                  'https://apps.apple.com@evil.test/x', 'javascript:alert(1)', 'https://play.google.com/a b']) as v;

select lives_ok(tests.save('mobile.min_version_android', '0.2.0'), 'the admin sets the minimum version of Android');
select lives_ok(
  tests.save('mobile.update_url_android', 'https://play.google.com/store/apps/details?id=mx.transport.app'),
  'and its link of Google Play');

-- ---------------------------------------------------------------------------
-- What each one reads afterwards
-- ---------------------------------------------------------------------------
reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role": "anon"}', true);
select is(public.mobile_app_requirements('android'),
  '{"minVersion": "0.2.0", "updateUrl": "https://play.google.com/store/apps/details?id=mx.transport.app"}'::jsonb,
  'anon reads the minimum version and the link');
select is(public.mobile_app_requirements('ios'), '{"minVersion": null, "updateUrl": null}'::jsonb,
  'the other platform does not change');

reset role;
set local role authenticated;
select tests.login('a9400000-0000-4000-8000-000000000002');
select is(public.mobile_app_requirements('android') ->> 'minVersion', '0.2.0', 'an account reads the same');

select tests.login('a9400000-0000-4000-8000-000000000001');
select lives_ok($$ select public.admin_set_platform_setting('mobile.min_version_android', null) $$,
  'the admin removes the minimum version');
select is(public.mobile_app_requirements('android') -> 'minVersion', 'null'::jsonb, 'and nobody is blocked again');

reset role;
select is(
  (select count(*) from public.audit_log
   where table_name = 'platform_settings' and actor_id = 'a9400000-0000-4000-8000-000000000001'),
  3::bigint, 'each change is in audit_log with its admin');
select is(
  (select value from public.platform_settings where key = 'loads.direct_publishing'), 'false'::jsonb,
  'the other settings did not change');

select * from finish();
rollback;
