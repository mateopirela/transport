-- Checks smoke/fixtures.sql in CI (infra/postgres/test.sh), so a broken
-- fixture fails there and not in the migration task of staging. Applies it
-- twice (it must be idempotent) and asks what the storage smoke test asks
-- (AWS14): smoke-c may upload to its own company, smoke-a may not. Nothing
-- stays: the transaction is rolled back.
begin;
\ir fixtures.sql
\ir fixtures.sql

create function pg_temp.upload_access(p_user uuid) returns text
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object(
    'role', 'authenticated', 'token_use', 'access', 'app_user_id', p_user)::text, true);
  return public.storage_object_access(
    'documents',
    'a8000000-0000-4000-8000-0000000000c1/company/a8000000-0000-4000-8000-0000000000c1/'
      || 'a8000000-0000-4000-8000-0000000000f1.pdf',
    'upload') ->> 'result';
end;
$$;
grant execute on function pg_temp.upload_access(uuid) to authenticated;

set local role authenticated;
do $$
begin
  if pg_temp.upload_access('a8000000-0000-4000-8000-00000000000c') is distinct from 'allowed' then
    raise exception 'smoke-c cannot upload a document of its company';
  end if;
  if pg_temp.upload_access('a8000000-0000-4000-8000-00000000000a') is distinct from 'denied' then
    raise exception 'smoke-a can upload a document of another company';
  end if;
end;
$$;
rollback;
