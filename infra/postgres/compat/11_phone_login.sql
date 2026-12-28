-- Compatibility layer (X7): the sign-in of an operator without an email
-- follows their phone, with the accounts in Cognito.
--
-- On Supabase a trigger changes the synthetic email when Auth confirms the
-- phone (20261222000000_operator_phone_login.sql). On AWS the sign-in is the
-- email of the Cognito account: the pre token trigger changes it there
-- (infra/src/lambda/auth/phone-login.ts) and the next token carries it, so
-- cognito_sync_account brings it here. Same function as
-- 09_cognito_accounts.sql, plus that step:
--
--   - Only from one synthetic email to another. A row with a real email is
--     never touched, and no token turns a real one into a synthetic one.
--   - The claim is there only if Cognito has that email as verified, which
--     for a synthetic one only our own functions can do (no mail gets there).
--   - If another row has it, this one stays as it was and the sign-in goes
--     on: Cognito, not this column, decides who signs in.
--   - The same for the phone. 09 refused the session when another row (an
--     account that never moved from Supabase) had confirmed it; now that the
--     phone is also the sign-in, that would lock the operator out. The phone
--     stays unconfirmed here and account_phone_status says so.
--
--   - Only with a token issued after the one that made the last change
--     (`iat`, kept in raw_app_meta_data). Another device of the operator may
--     hold a token from before the change for up to an hour, and it must not
--     bring the old phone and sign-in back.
--
-- Append-only (migrate.sh records the checksum of this file).

create or replace function public.cognito_sync_account(p_metadata jsonb default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_claims jsonb := auth.jwt();
  v_user_id uuid := auth.uid();
  v_email text := lower(nullif(btrim(v_claims ->> 'app_email'), ''));
  v_phone text := nullif(ltrim(btrim(coalesce(v_claims ->> 'app_phone', '')), '+'), '');
  v_metadata jsonb;
  v_now timestamptz := now();
  v_iat bigint := coalesce((v_claims ->> 'iat')::numeric::bigint, 0);
  v_contact_iat bigint;
begin
  -- Only an access token of the pool (auth.check_request already refused
  -- anything else) with a platform user.
  if v_user_id is null or v_claims ->> 'token_use' is distinct from 'access' then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  -- Locked: two syncs of one account go one after the other.
  select coalesce((u.raw_app_meta_data ->> 'contact_iat')::bigint, -1)
  into v_contact_iat
  from auth.users u
  where u.id = v_user_id
  for update;

  if found then
    if v_iat <= v_contact_iat then
      return;
    end if;
    if v_phone is not null then
      begin
        update auth.users u
        set phone = v_phone,
            phone_confirmed_at = v_now,
            raw_app_meta_data = coalesce(u.raw_app_meta_data, '{}') || jsonb_build_object('contact_iat', v_iat),
            updated_at = v_now
        where u.id = v_user_id
          and (u.phone is distinct from v_phone or u.phone_confirmed_at is null);
      exception
        when unique_violation then
          raise warning 'cognito_sync_account: the phone of % belongs to another row', v_user_id;
      end;
    end if;
    if split_part(v_email, '@', 2) = 'tel.transport.invalid' then
      begin
        update auth.users u
        set email = v_email,
            raw_app_meta_data = coalesce(u.raw_app_meta_data, '{}') || jsonb_build_object('contact_iat', v_iat),
            updated_at = v_now
        where u.id = v_user_id
          and split_part(lower(u.email), '@', 2) = 'tel.transport.invalid'
          and lower(u.email) <> v_email;
      exception
        when unique_violation then
          raise warning 'cognito_sync_account: the sign-in email of % belongs to another row', v_user_id;
      end;
    end if;
    return;
  end if;

  -- A new account: it needs the email Cognito confirmed at sign-up.
  if v_email is null then
    raise exception 'the account has no confirmed email' using errcode = '42501';
  end if;
  if p_metadata is not null and jsonb_typeof(p_metadata) is distinct from 'object' then
    raise exception 'invalid metadata' using errcode = '22023';
  end if;

  select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
  into v_metadata
  from jsonb_each(coalesce(p_metadata, '{}'::jsonb)) e
  where e.key in (
    'role', 'full_name', 'phone', 'terms_version', 'pending_company_kind', 'pending_company'
  );

  begin
    insert into auth.users (
      id, aud, role, email, email_confirmed_at, phone, phone_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at, last_sign_in_at
    )
    values (
      v_user_id, 'authenticated', 'authenticated', v_email, v_now,
      v_phone, case when v_phone is null then null else v_now end,
      jsonb_build_object('provider', 'cognito', 'providers', jsonb_build_array('cognito')),
      v_metadata, v_now, v_now, v_now
    );
  exception
    when unique_violation then
      -- Two first sign-ins of the same account at once: the other call
      -- created the row (from the same verified claims) and this one lost
      -- the race on the id. The account exists, as the caller asked.
      if exists (select 1 from auth.users u where u.id = v_user_id) then
        return;
      end if;
      raise;
  end;
exception
  when unique_violation then
    -- The email or the phone belongs to another row (an account copied from
    -- Supabase that has not moved yet): never merge two accounts.
    raise exception 'account conflict' using errcode = '23505';
end;
$$;

revoke all on function public.cognito_sync_account(jsonb) from public, anon, service_role;
grant execute on function public.cognito_sync_account(jsonb) to authenticated;
