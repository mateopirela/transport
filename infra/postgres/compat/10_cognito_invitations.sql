-- Compatibility layer (AWS22): operator invitations with accounts in Cognito.
--
-- On Supabase the function `redeem-invitation` creates the operator in Auth
-- (which writes auth.users) and then links it. On AWS the account lives in
-- Cognito, and Postgres keeps its auth.users row (AWS12), so the row, the
-- profile, the operator and the used link are written here in ONE
-- transaction: either all of it or nothing.
--
-- The order across the two systems (supabase/functions/redeem-invitation/
-- cognito-redeem.ts):
--
--   1. Cognito creates the account. Its username (the synthetic email of the
--      phone) is unique, so two redemptions of one phone never both pass.
--   2. redeem_operator_invitation_cognito_service commits. Until then the
--      Cognito account has no row here and reaches nothing.
--   3. If 2 failed or its answer was lost, cancel_cognito_operator_service
--      says whether the account is in Postgres. When it is not, it also makes
--      sure it never will be, and the function deletes it from Cognito.
--
-- What makes 3 safe is the provisioning ticket of G2
-- (operator_provisioning_tickets): handle_new_user consumes it in the
-- transaction of step 2, so deleting it waits for a redemption in flight and
-- stops one that arrives late.
--
-- Every function is for the service role only (the Lambda's token, AWS13)
-- and checks it on top of the grant. They exist on AWS only. Append-only
-- (migrate.sh records the checksum of this file).

-- True when a phone already belongs to an account: an operator who signs in
-- with it, or any account that confirmed it by SMS. Accounts copied from
-- Supabase that never moved to Cognito are here too.
create or replace function public.operator_phone_taken_service(p_phone text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_phone is null or p_phone !~ '^\+[1-9][0-9]{7,14}$' then
    raise exception 'invalid phone' using errcode = '22023';
  end if;
  return exists (
    select 1 from auth.users u
    where lower(u.email) = ltrim(p_phone, '+') || '@tel.transport.invalid'
       or (u.phone = ltrim(p_phone, '+') and u.phone_confirmed_at is not null)
  );
end;
$$;

comment on function public.operator_phone_taken_service(text) is
  'AWS22: whether a phone already has an account (as the sign-in of an operator, or confirmed by SMS). Service role only.';

-- Step 2: the account of Cognito (p_user_id, its custom:app_user_id) becomes
-- an operator of the company that invited it, and the link is used.
create or replace function public.redeem_operator_invitation_cognito_service(
  p_token text,
  p_user_id uuid,
  p_nonce text,
  p_full_name text,
  p_phone text,
  p_email text default null,
  p_terms_version text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := now();
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_user_id is null or p_nonce is null then
    raise exception 'p_user_id and p_nonce are required' using errcode = '22023';
  end if;
  if public.operator_phone_taken_service(p_phone) then
    raise exception 'phone taken' using errcode = '23505';
  end if;

  begin
    -- The same row Supabase Auth writes: the triggers create the profile
    -- (handle_new_user, which consumes the ticket of p_nonce and refuses an
    -- operator without one) and record the accepted terms.
    insert into auth.users (
      id, aud, role, email, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at
    )
    values (
      p_user_id, 'authenticated', 'authenticated',
      ltrim(p_phone, '+') || '@tel.transport.invalid', v_now,
      jsonb_build_object('provider', 'cognito', 'providers', jsonb_build_array('cognito')),
      jsonb_strip_nulls(jsonb_build_object(
        'role', 'operator',
        'full_name', p_full_name,
        'phone', p_phone,
        'provisioning_nonce', p_nonce,
        'contact_email', p_email,
        'terms_version', p_terms_version
      )),
      v_now, v_now
    );
  exception
    when unique_violation then
      raise exception 'phone taken' using errcode = '23505';
  end;
  -- After the insert, as Supabase Auth does: with the marker already there
  -- handle_new_user would not ask for the ticket.
  update auth.users
  set raw_app_meta_data = raw_app_meta_data || '{"provisioned_by": "redeem-invitation"}'::jsonb,
      raw_user_meta_data = raw_user_meta_data - 'provisioning_nonce'
  where id = p_user_id;

  -- Locks the link and checks it (unknown, used, revoked, expired): the
  -- second of two redemptions of one link fails here and undoes everything.
  perform public.redeem_operator_invitation_service(
    p_token, p_user_id, p_full_name, p_phone, p_email
  );
end;
$$;

comment on function public.redeem_operator_invitation_cognito_service(text, uuid, text, text, text, text, text) is
  'AWS22: writes the account Cognito created for an operator invitation (auth.users, profile, operator) and uses the link, all or nothing. Service role only.';

-- Step 3. True: the account is not in Postgres and can no longer get in, so
-- its Cognito user may be deleted. False: it is there (the redemption did
-- commit) and must stay. Only the ticket of that attempt (p_nonce, derived
-- from p_user_id by the function): another attempt with the same phone may be
-- running, and its ticket is not this one's to cancel.
create or replace function public.cancel_cognito_operator_service(
  p_user_id uuid,
  p_email text,
  p_nonce text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_user_id is null or p_email is null or p_nonce is null then
    raise exception 'p_user_id, p_email and p_nonce are required' using errcode = '22023';
  end if;
  -- Waits for a redemption that already consumed the ticket.
  delete from public.operator_provisioning_tickets t
  where t.email = lower(p_email)
    and t.nonce_hash = extensions.digest(p_nonce, 'sha256');
  -- A new statement, so it sees what that redemption committed.
  return not exists (select 1 from auth.users u where u.id = p_user_id);
end;
$$;

comment on function public.cancel_cognito_operator_service(uuid, text, text) is
  'AWS22: true when an account Cognito created for an operator is not in Postgres and no longer can be (its ticket is gone). Service role only.';

-- Access reset: the email an operator signs in with, to find the account in
-- Cognito (or create it, when it was still only in Supabase). Only operators.
create or replace function public.operator_login_email_service(p_user_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  return (
    select lower(u.email)
    from auth.users u
    join public.profiles p on p.id = u.id and p.role = 'operator'
    where u.id = p_user_id
  );
end;
$$;

comment on function public.operator_login_email_service(uuid) is
  'AWS22: the sign-in email of an operator account, for an access reset in Cognito. Null for any other account. Service role only.';

-- Access reset: the link is used before the password changes (single use).
-- When Cognito then refuses or does not answer, the function that used the
-- link gives it back, so the operator can try again with it. Only a link used
-- minutes ago, and never one that a newer link of that operator replaced.
create or replace function public.reopen_access_reset_service(p_token text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hash bytea := public.invitation_token_hash(p_token);
  v_operator_id uuid;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  select i.operator_id into v_operator_id
  from public.invitations i
  where i.token_hash = v_hash and i.kind = 'operator_access_reset';
  if v_operator_id is null then
    return false;
  end if;
  -- Same lock order as create_invitation: the operator, then the link.
  perform 1 from public.operators o where o.id = v_operator_id for update;
  update public.invitations i
  set accepted_at = null, accepted_by = null
  where i.token_hash = v_hash
    and i.accepted_at > now() - interval '5 minutes'
    and i.revoked_at is null
    and not exists (
      select 1 from public.invitations n
      where n.operator_id = i.operator_id
        and n.kind = 'operator_access_reset'
        and n.id <> i.id
        and (n.created_at > i.created_at or (n.accepted_at is null and n.revoked_at is null))
    );
  return found;
end;
$$;

comment on function public.reopen_access_reset_service(text) is
  'AWS22: gives back an access reset link used minutes ago when Cognito did not take the new password. Service role only.';

revoke all on function
  public.operator_phone_taken_service(text),
  public.redeem_operator_invitation_cognito_service(text, uuid, text, text, text, text, text),
  public.cancel_cognito_operator_service(uuid, text, text),
  public.operator_login_email_service(uuid),
  public.reopen_access_reset_service(text)
from public, anon, authenticated;
grant execute on function
  public.operator_phone_taken_service(text),
  public.redeem_operator_invitation_cognito_service(text, uuid, text, text, text, text, text),
  public.cancel_cognito_operator_service(uuid, text, text),
  public.operator_login_email_service(uuid),
  public.reopen_access_reset_service(text)
to service_role;
