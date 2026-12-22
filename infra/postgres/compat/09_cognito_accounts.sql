-- Compatibility layer (AWS12): accounts created or changed in Cognito reach
-- auth.users.
--
-- On Supabase, Auth writes auth.users itself: a sign-up inserts the row (and
-- the triggers of the migrations create the profile from its metadata), a
-- confirmed phone updates it (and profiles.phone_verified_at follows). On
-- AWS, Cognito keeps the accounts and Postgres only learns of them through
-- this function, which the web and the app call with the user's own access
-- token right after a sign-in and after confirming a phone:
--
--   - The id, the email and the phone come from the claims of the token that
--     PostgREST verified (the pre token trigger of AWS7/AWS12 puts them
--     there from Cognito's own attributes, and only when Cognito verified
--     them). Nothing the client sends decides who the account is.
--   - p_metadata is what the sign-up form chose (role, name, phone, terms,
--     the pending company), the same user-controlled metadata Supabase keeps
--     in raw_user_meta_data. It is used only when the row is created, only
--     with the keys a public sign-up may send, and handle_new_user validates
--     it as on Supabase (no admin or operator, a phone, no synthetic email).
--     `provisioning_nonce` is never passed on: operators are created by the
--     invitation function only.
--   - Later calls only bring a phone Cognito verified into auth.users
--     (phone and phone_confirmed_at), which is what Supabase Auth does after
--     verifyOtp. A phone Cognito has not verified changes nothing, so a
--     migrated account never loses the confirmation it had.
--
-- Idempotent and append-only (migrate.sh records its checksum).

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
begin
  -- Only an access token of the pool (auth.check_request already refused
  -- anything else) with a platform user.
  if v_user_id is null or v_claims ->> 'token_use' is distinct from 'access' then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  if exists (select 1 from auth.users u where u.id = v_user_id) then
    if v_phone is not null then
      update auth.users u
      set phone = v_phone,
          phone_confirmed_at = v_now,
          updated_at = v_now
      where u.id = v_user_id
        and (u.phone is distinct from v_phone or u.phone_confirmed_at is null);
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
    'role', 'full_name', 'phone', 'terms_version', 'pending_company_kind', 'pending_company',
    'client_invitation'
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

comment on function public.cognito_sync_account(jsonb) is
  'AWS12: creates the caller''s auth.users row from the verified claims of its Cognito access token (with the sign-up metadata), or brings a phone Cognito verified into it.';

revoke all on function public.cognito_sync_account(jsonb) from public, anon, service_role;
grant execute on function public.cognito_sync_account(jsonb) to authenticated;
