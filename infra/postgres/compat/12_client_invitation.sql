-- Compatibility layer (N8): the sign-up of an employee of a client, with the
-- accounts in Cognito.
--
-- Their account has no phone, and handle_new_user takes it only with the hash
-- of a live invitation in the metadata (20270104000100_client_team.sql). Same
-- function as 11_phone_login.sql, plus that key: `client_invitation`.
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
