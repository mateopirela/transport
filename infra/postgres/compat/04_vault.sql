-- Compatibility layer (AWS5, docs/plan-aws.md §3.1): `vault`.
--
-- Two cron functions read the URL and the shared secret of the notification
-- dispatcher from vault.decrypted_secrets (20261017090000_notification_
-- dispatch, 20261210000000_identity_base) and do nothing while they are
-- missing. Without Supabase there is no Vault: these objects keep them
-- working and always EMPTY (vault.secrets rejects every row), so they stay
-- idle in CI and on AWS. On AWS the secrets live in Secrets Manager and AWS9
-- rewrites both functions to call Lambda with `aws_lambda`; no secret is ever
-- stored in a table here.

create schema if not exists vault;
revoke all on schema vault from public;

-- The table exists (the pgTAP suites clear it) but can never hold a row.
create table if not exists vault.secrets (
  id uuid primary key default gen_random_uuid(),
  name text unique,
  description text not null default '',
  secret text not null,
  key_id uuid,
  nonce bytea,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint secrets_live_in_secrets_manager check (false) no inherit
);
comment on table vault.secrets is
  'Always empty (AWS5): secrets are in AWS Secrets Manager, never in the database.';

create or replace view vault.decrypted_secrets as
select s.id, s.name, s.description, s.secret, s.secret as decrypted_secret,
       s.key_id, s.nonce, s.created_at, s.updated_at
from vault.secrets s;

revoke all on vault.secrets, vault.decrypted_secrets from public, anon, authenticated, service_role;
