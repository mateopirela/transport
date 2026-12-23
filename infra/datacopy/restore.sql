-- The load of restore-task.sh (AWS11), run with psql from the folder of the
-- downloaded dump. One transaction: an error anywhere leaves the database as
-- it was. See restore-task.sh for what it replaces and why.
\set ON_ERROR_STOP on
begin;
set local lock_timeout = '2min';

-- The tables this copy owns: public (minus extension tables), auth, and
-- storage.objects.
create temporary table copy_tables on commit drop as
select c.oid::regclass as rel, n.nspname || '.' || c.relname as name
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where c.relkind in ('r', 'p')
  and not c.relispartition
  and (n.nspname in ('public', 'auth') or (n.nspname = 'storage' and c.relname = 'objects'))
  and not exists (
    select 1 from pg_depend d
    where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e'
  );

create temporary table copy_foreign_keys (rel regclass, name name, definition text) on commit drop;

-- pg_cron jobs that are on get paused for the load. Which ones the copy
-- paused is kept in datacopy.paused_cron_jobs (not exposed to the API), so
-- resuming later (here with resume_cron, or RESUME_CRON=1 of
-- restore-task.sh) turns on exactly those and never a job someone had
-- stopped on purpose.
create schema if not exists datacopy;
revoke all on schema datacopy from public;
create table if not exists datacopy.paused_cron_jobs (
  jobid bigint primary key,
  paused_at timestamptz not null default now()
);
insert into datacopy.paused_cron_jobs (jobid)
select jobid from cron.job where active
on conflict (jobid) do nothing;
-- An update of cron.job and not cron.alter_job: on Aurora the master user
-- (rds_superuser) may update the table but has no execute on alter_job
-- (the first staging rehearsal failed with "permission denied for function
-- alter_job"). pg_cron reloads its jobs when cron.job changes.
update cron.job set active = false where active;

-- Rows per table in the dump (counts.tsv of dump-source.sh).
create temporary table expected_counts (name text primary key, rows bigint not null) on commit drop;
\copy expected_counts from 'counts.tsv'

do $$
declare
  missing text;
  t record;
begin
  -- A table of the dump that this database lacks means the schemas differ.
  select string_agg(e.name, ', ') into missing
  from expected_counts e
  where not exists (select 1 from copy_tables c where c.name = e.name);
  if missing is not null then
    raise exception 'the dump has tables this database does not: %', missing;
  end if;
  for t in select rel from copy_tables loop
    execute format('alter table %s disable trigger user', t.rel);
  end loop;
  -- The foreign keys among these tables go away during the load and come
  -- back (validated) at the end: loads, offers and negotiations point to
  -- each other, so no order of a data-only dump satisfies them row by row.
  -- This is what pg_restore does in a full restore, with the owner's rights
  -- only (no superuser, no session_replication_role).
  insert into copy_foreign_keys (rel, name, definition)
  select k.conrelid::regclass, k.conname, pg_get_constraintdef(k.oid)
  from pg_constraint k
  where k.contype = 'f'
    and k.conrelid in (select rel from copy_tables)
    and k.confrelid in (select rel from copy_tables);
  for t in select rel, name from copy_foreign_keys loop
    execute format('alter table %s drop constraint %I', t.rel, t.name);
  end loop;
  execute (select 'truncate ' || string_agg(rel::text, ', ') from copy_tables);
end;
$$;

\i load-auth.sql
\i load-data.sql
-- data.sql empties search_path; put it back for the rest.
set search_path = public, extensions;
\i load-storage.sql

do $$
declare
  t record;
  actual bigint;
  wanted bigint;
  bad text := '';
begin
  -- Back with their own definitions; adding one checks every row.
  for t in select rel, name, definition from copy_foreign_keys loop
    execute format('alter table %s add constraint %I %s', t.rel, t.name, t.definition);
  end loop;
  for t in select rel, name from copy_tables loop
    execute format('alter table %s enable trigger user', t.rel);
    execute format('select count(*) from %s', t.rel) into actual;
    select e.rows into wanted from expected_counts e where e.name = t.name;
    if actual <> coalesce(wanted, 0) then
      bad := bad || format(' %s (%s, expected %s)', t.name, actual, coalesce(wanted, 0));
    end if;
  end loop;
  if bad <> '' then
    raise exception 'row counts differ from the dump:%', bad;
  end if;
end;
$$;

-- Everywhere but production: no push token survives the copy. The tokens of
-- the source belong to the phones of real users, and dispatch-notifications
-- sends to every token it finds (Expo asks for no key), so a rehearsal with
-- real data would notify them. Same transaction as the load and as turning
-- pg_cron back on: no job ever sees them.
\if :keep_push_tokens
\else
delete from public.push_tokens;
-- M4: the same for the browsers of Logística.
delete from public.web_push_subscriptions;
\endif

-- Staging only (SMOKE_FIXTURES=1): the two accounts of the PostgREST smoke
-- test of deploy-aws.yml (infra/postgres/smoke/fixtures.sql), added back
-- in this same transaction, with the triggers on (they create the
-- profiles). The truncation above removes them, and a deploy that runs
-- while a copy is loading would otherwise test an API without them.
\if :smoke_fixtures
\i /app/smoke-fixtures.sql
\endif

\if :resume_cron
update cron.job set active = true
where jobid in (select jobid from datacopy.paused_cron_jobs);
delete from datacopy.paused_cron_jobs;
\endif

commit;
