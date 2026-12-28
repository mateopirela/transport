-- Novedades: entries made outside the request pipeline (waves T, W, X, M and N). Signed-in
-- accounts read them through pipeline_changelog only; nobody reads the table.
begin;
create extension if not exists pgtap with schema extensions;

select plan(22);

insert into auth.users (id, aud, role, email, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
values ('00000000-0000-0000-0000-0000000000e1', 'authenticated', 'authenticated', 'e1@changelog-entries.test', now(),
        jsonb_build_object('role', 'shipper', 'phone', '+525500000000', 'full_name', 'Prueba'), now(), now());

select is((select count(*)::int from public.changelog_entries), 33, 'the six entries of wave T, the seven of wave W, the four of 2026-12-14, the ones of X8, X9, X13 and X11 and the twelve of waves M and N are seeded');
select ok(
  (select bool_and(char_length(summary) <= 60) from public.changelog_entries),
  'every entry is short'
);

insert into public.pipeline_requests (id, submitted_by, description, status, client_summary, merged_at) values
  ('00000000-0000-0000-0000-00000000e001', '00000000-0000-0000-0000-0000000000e1', 'Petición de prueba integrada', 'merged', 'Cambio de una solicitud.', '2026-12-31 12:00:00-06');

set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub', '00000000-0000-0000-0000-0000000000e1', 'role', 'authenticated')::text, true);

select is((select total from public.pipeline_changelog() limit 1), 34::bigint, 'the feed joins requests and manual entries');
select is((select summary from public.pipeline_changelog(1)), 'Cambio de una solicitud.', 'newest first across both sources');
select is(
  (select summary from public.pipeline_changelog(1, 1)),
  'Solo se oferta con una unidad que cumple con la carga.',
  'then the last one of wave N'
);
select is(
  (select count(*)::int from public.pipeline_changelog(13) where summary ~* 'navegador|constancia|SAT|pausa'),
  0, 'nothing that ships turned off, nor the pause of a carrier, is announced'
);
select is(
  (select summary from public.pipeline_changelog(1, 13)), 'En Android, los mapas ya muestran calles.', 'then X11'
);
select is(
  (select summary from public.pipeline_changelog(1, 14)), 'La carga muestra su ruta por carretera antes de asignar.', 'then X13'
);
select is(
  (select summary from public.pipeline_changelog(1, 15)),
  'En Android, el viaje ya muestra el trazo de la ruta.',
  'then X9'
);
select is(
  (select summary from public.pipeline_changelog(1, 16)), 'Todos los viajes tienen ruta obligatoria.', 'then X8'
);
select is(
  (select summary from public.pipeline_changelog(1, 17)),
  'Admin puede activar la publicación directa en Ajustes.',
  'the entries of 2026-12-14 follow, newest first'
);
select is(
  (select summary from public.pipeline_changelog(1, 21)),
  'Logística recibe y cotiza las cargas de los clientes.',
  'then wave W, in its order'
);
select is(
  (select summary from public.pipeline_changelog(1, 28)),
  'Sin suscripción: gratis para todos.',
  'and then wave T'
);
select throws_ok($$ select * from public.changelog_entries $$, '42501', null, 'authenticated cannot read the table directly');
select throws_ok($$ insert into public.changelog_entries (summary, merged_at) values ('Prueba', now()) $$, '42501', null, 'authenticated cannot insert');
select throws_ok($$ update public.changelog_entries set summary = 'Prueba' $$, '42501', null, 'authenticated cannot update');
select throws_ok($$ delete from public.changelog_entries $$, '42501', null, 'authenticated cannot delete');

reset role;
set local role anon;
select throws_ok($$ select * from public.pipeline_changelog() $$, '42501', null, 'anon cannot read the feed');
select throws_ok($$ select * from public.changelog_entries $$, '42501', null, 'anon cannot read the table');
select throws_ok($$ insert into public.changelog_entries (summary, merged_at) values ('Prueba', now()) $$, '42501', null, 'anon cannot insert');
select throws_ok($$ delete from public.changelog_entries $$, '42501', null, 'anon cannot delete');

reset role;
set local role service_role;
select lives_ok(
  $$ insert into public.changelog_entries (summary, merged_at) values ('Entrada del backend.', now()) $$,
  'the backend (service role) writes entries'
);

select * from finish();
rollback;
