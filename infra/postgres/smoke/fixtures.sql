-- Two accounts for the PostgREST smoke test of deploy-aws.yml (AWS8), in the
-- STAGING database only: run-migration-task.sh passes SMOKE_FIXTURES=1 to the
-- migration task only when the stage is staging, and migrate-task.sh refuses
-- it otherwise. Nothing of them reaches production.
--
-- Each one is a client account with no company, so RLS lets each see only its
-- own profile (profiles_select_own_or_fleet_or_admin). Their Cognito users
-- carry the same uuids in custom:app_user_id (infra/postgrest/smoke.sh).
-- They have no password here: they only sign in through Cognito.
--
-- AWS14 adds a third client account, smoke-c, with its own company, for the
-- end-to-end test of files in S3 (infra/functions/storage-signer/smoke.sh):
-- the `documents` bucket only takes files of the caller's company.
--
-- Idempotent: an existing account is left as it is.
insert into auth.users (
  instance_id, id, aud, role, email, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
select
  '00000000-0000-0000-0000-000000000000', v.id, 'authenticated', 'authenticated', v.email, now(),
  '{"provider": "cognito", "providers": ["cognito"]}'::jsonb,
  jsonb_build_object('role', 'shipper', 'full_name', v.full_name, 'phone', v.phone),
  now(), now()
from (values
  ('a8000000-0000-4000-8000-00000000000a'::uuid, 'smoke-a@smoke.transport.invalid', 'Prueba de humo A', '8100000801'),
  ('a8000000-0000-4000-8000-00000000000b'::uuid, 'smoke-b@smoke.transport.invalid', 'Prueba de humo B', '8100000802'),
  ('a8000000-0000-4000-8000-00000000000c'::uuid, 'smoke-c@smoke.transport.invalid', 'Prueba de humo C', '8100000803')
) as v (id, email, full_name, phone)
on conflict (id) do nothing;

-- The company of smoke-c (AWS14). Only its own files are in it.
insert into public.companies (
  id, type, legal_name, rfc, status, contact_name, contact_email, contact_phone,
  fiscal_street, fiscal_exterior_number, fiscal_interior_number, fiscal_neighborhood,
  fiscal_postal_code, fiscal_municipality, fiscal_state, legal_representative_name,
  created_by, created_at
)
values (
  'a8000000-0000-4000-8000-0000000000c1', 'shipper', 'Prueba de humo C, S.A. de C.V.', 'PHC260101AB1',
  'approved', 'Prueba de humo C', 'smoke-c@smoke.transport.invalid', '+528100000803',
  'Calle de prueba', '1', null, 'Centro', '64000', 'Monterrey', 'Nuevo León', 'Prueba de humo C',
  'a8000000-0000-4000-8000-00000000000c', now()
)
on conflict (id) do nothing;

update public.profiles
set company_id = 'a8000000-0000-4000-8000-0000000000c1'
where id = 'a8000000-0000-4000-8000-00000000000c' and company_id is null;
