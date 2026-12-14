-- Compatibility layer (AWS5, docs/plan-aws.md §3.1): the `auth` schema.
--
-- What the migrations, the pgTAP suites and the demo seed read from Supabase
-- Auth, without Supabase Auth:
--
--   auth.uid(), auth.role(), auth.jwt(), auth.email()
--       read the claims of the request the way PostgREST passes them
--       (`request.jwt.claims`, a JSON string set per transaction), exactly as
--       Supabase's own functions do. On AWS the platform user id travels in
--       the claim `app_user_id` (Cognito's `sub` is another uuid, AWS7).
--   auth.users, auth.identities, auth.sessions, auth.refresh_tokens,
--   auth.mfa_factors
--       the columns Supabase Auth has today (GoTrue v2), so the foreign keys,
--       triggers and RPCs of the migrations and the seed work unchanged. On
--       AWS the Cognito triggers of AWS7 fill auth.users with the same uuids.
--
-- Nothing here is readable through the API: the schema is usable by the API
-- roles only to call the functions, as on Supabase. Idempotent.

create schema if not exists auth;
grant usage on schema auth to anon, authenticated, service_role;
grant all on schema auth to supabase_auth_admin;

-- ---------------------------------------------------------------------------
-- Request claims
-- ---------------------------------------------------------------------------

-- The claims of the current request (the verified JWT payload), or null.
create or replace function auth.jwt()
returns jsonb
language sql
stable
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')
  )::jsonb
$$;

-- The platform user id of the request, or null without a session.
--
-- Supabase tokens carry it in `sub`. Cognito tokens (AWS7) always have the
-- claim `token_use` and carry it in `app_user_id`, because their `sub` is
-- Cognito's own id: for them `sub` is never used, so a token without
-- `app_user_id` has no user instead of the wrong one.
create or replace function auth.uid()
returns uuid
language sql
stable
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    case
      when auth.jwt() ? 'token_use' then auth.jwt() ->> 'app_user_id'
      else coalesce(auth.jwt() ->> 'app_user_id', auth.jwt() ->> 'sub')
    end
  )::uuid
$$;

-- The database role of the request (anon, authenticated or service_role).
create or replace function auth.role()
returns text
language sql
stable
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    auth.jwt() ->> 'role'
  )::text
$$;

create or replace function auth.email()
returns text
language sql
stable
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.email', true), ''),
    auth.jwt() ->> 'email'
  )::text
$$;

grant execute on function auth.jwt(), auth.uid(), auth.role(), auth.email()
  to anon, authenticated, service_role, supabase_auth_admin;

-- ---------------------------------------------------------------------------
-- Users and what hangs from them
-- ---------------------------------------------------------------------------

do $$
begin
  if not exists (select 1 from pg_type where typname = 'aal_level' and typnamespace = 'auth'::regnamespace) then
    create type auth.aal_level as enum ('aal1', 'aal2', 'aal3');
  end if;
  if not exists (select 1 from pg_type where typname = 'factor_type' and typnamespace = 'auth'::regnamespace) then
    create type auth.factor_type as enum ('totp', 'webauthn', 'phone');
  end if;
  if not exists (select 1 from pg_type where typname = 'factor_status' and typnamespace = 'auth'::regnamespace) then
    create type auth.factor_status as enum ('unverified', 'verified');
  end if;
end;
$$;

create table if not exists auth.users (
  instance_id uuid,
  id uuid primary key,
  aud varchar(255),
  role varchar(255),
  email varchar(255),
  encrypted_password varchar(255),
  email_confirmed_at timestamptz,
  invited_at timestamptz,
  confirmation_token varchar(255),
  confirmation_sent_at timestamptz,
  recovery_token varchar(255),
  recovery_sent_at timestamptz,
  email_change_token_new varchar(255),
  email_change varchar(255),
  email_change_sent_at timestamptz,
  last_sign_in_at timestamptz,
  raw_app_meta_data jsonb,
  raw_user_meta_data jsonb,
  is_super_admin boolean,
  created_at timestamptz,
  updated_at timestamptz,
  phone text unique default null,
  phone_confirmed_at timestamptz,
  phone_change text default '',
  phone_change_token varchar(255) default '',
  phone_change_sent_at timestamptz,
  confirmed_at timestamptz generated always as (least(email_confirmed_at, phone_confirmed_at)) stored,
  email_change_token_current varchar(255) default '',
  email_change_confirm_status smallint default 0 check (email_change_confirm_status between 0 and 2),
  banned_until timestamptz,
  reauthentication_token varchar(255) default '',
  reauthentication_sent_at timestamptz,
  is_sso_user boolean not null default false,
  deleted_at timestamptz,
  is_anonymous boolean not null default false
);
comment on table auth.users is
  'Platform accounts (compatibility with Supabase Auth, AWS5). On AWS, filled by the Cognito triggers (AWS7) with the same ids.';
create unique index if not exists users_email_partial_key on auth.users (email) where is_sso_user = false;
create index if not exists users_instance_id_idx on auth.users (instance_id);
create index if not exists users_is_anonymous_idx on auth.users (is_anonymous);

create table if not exists auth.identities (
  provider_id text not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  identity_data jsonb not null,
  provider text not null,
  last_sign_in_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz,
  email text generated always as (lower(identity_data ->> 'email')) stored,
  id uuid primary key default gen_random_uuid(),
  unique (provider_id, provider)
);
create index if not exists identities_user_id_idx on auth.identities (user_id);

create table if not exists auth.mfa_factors (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  friendly_name text,
  factor_type auth.factor_type not null,
  status auth.factor_status not null,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  secret text,
  phone text,
  last_challenged_at timestamptz unique
);
create index if not exists factor_id_created_at_idx on auth.mfa_factors (user_id, created_at);

create table if not exists auth.sessions (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz,
  updated_at timestamptz,
  factor_id uuid,
  aal auth.aal_level,
  not_after timestamptz,
  refreshed_at timestamp,
  user_agent text,
  ip inet,
  tag text
);
create index if not exists sessions_user_id_idx on auth.sessions (user_id);

create table if not exists auth.refresh_tokens (
  instance_id uuid,
  id bigserial primary key,
  token varchar(255) unique,
  user_id varchar(255),
  revoked boolean,
  created_at timestamptz,
  updated_at timestamptz,
  parent varchar(255),
  session_id uuid references auth.sessions (id) on delete cascade
);
create index if not exists refresh_tokens_session_id_revoked_idx on auth.refresh_tokens (session_id, revoked);

-- Only the owner (the user that runs the migrations) and the security definer
-- functions it owns read these tables, as on Supabase: RLS is on with no
-- policy, and the API roles have no grant.
do $$
declare
  v_table text;
begin
  foreach v_table in array array['users', 'identities', 'mfa_factors', 'sessions', 'refresh_tokens'] loop
    execute format('alter table auth.%I enable row level security', v_table);
    execute format('revoke all on auth.%I from public, anon, authenticated, service_role', v_table);
    execute format('grant all on auth.%I to supabase_auth_admin', v_table);
  end loop;
end;
$$;
