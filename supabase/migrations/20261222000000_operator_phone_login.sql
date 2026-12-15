-- X7 · The sign-in of an operator without an email follows their phone
-- (docs/plan-ola-w.md §3, D15-E1, D15-E4).
--
-- Their Auth email is synthetic and comes from the phone
-- (`528112345678@tel.transport.invalid`, phoneAuthEmail in
-- packages/shared/src/phone.ts). Until now, confirming another phone by SMS
-- left it as it was, so they kept signing in with the old number.
--
--   * rename_phone_login: a trigger on auth.users. When Supabase Auth takes
--     the code of a phone change, the synthetic email changes in the same
--     UPDATE. All or nothing: either the phone is confirmed and it is how
--     they sign in (and the old number is free), or neither happened and the
--     old one still works. No app has to call anything, so the builds already
--     installed get it too.
--   * phone_login_taken: why a confirmation was refused, for the message.
--
-- The proof is the row Auth itself wrote: the new phone was the pending one
-- (`phone_change`) and a code had been issued for it (`phone_change_token`),
-- both cleared by the UPDATE that confirms it. A phone written without a
-- code (the admin API, or a project with phone confirmations off) changes no
-- sign-in. Nothing a client sends decides it, and the row is the caller's own.
--
-- On AWS nobody writes phone_change: the trigger never acts there, and the
-- Cognito account is renamed by its token trigger
-- (infra/src/lambda/auth/phone-login.ts).

-- The synthetic email of a phone as Auth stores it (with or without the plus
-- sign); null when it is not a phone. Mirrors phoneAuthEmail.
create function public.phone_login_email(p_phone text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when n.phone ~ '^\+[1-9][0-9]{7,14}$'
              then ltrim(n.phone, '+') || '@tel.transport.invalid' end
  from (select public.normalize_mx_phone('+' || ltrim(p_phone, '+')) as phone) n;
$$;

revoke all on function public.phone_login_email(text) from public, anon, authenticated, service_role;

-- The columns are read as JSON, so the trigger does not tie the schema of
-- Auth (as in 20261210000000_identity_base.sql).
create function public.rename_phone_login()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old jsonb := to_jsonb(old);
  v_new jsonb := to_jsonb(new);
  v_email text;
begin
  if split_part(lower(coalesce(v_old ->> 'email', '')), '@', 2) <> 'tel.transport.invalid'
     or coalesce(v_new ->> 'phone', '') = ''
     or v_new ->> 'phone_confirmed_at' is null
     or ltrim(v_old ->> 'phone_change', '+') is distinct from ltrim(v_new ->> 'phone', '+')
     or coalesce(v_old ->> 'phone_change_token', '') = ''
     or coalesce(v_new ->> 'phone_change', '') <> '' then
    return new;
  end if;

  v_email := public.phone_login_email(v_new ->> 'phone');
  if v_email is null or v_email = lower(v_old ->> 'email') then
    return new;
  end if;
  -- Two at once: the unique index on auth.users.email refuses the second.
  if exists (select 1 from auth.users u where lower(u.email) = v_email and u.id <> new.id) then
    raise exception 'phone login taken' using errcode = '23505';
  end if;

  new.email := v_email;
  -- Auth also looks for a used email here: the old number has to be free for
  -- whoever gets it next.
  update auth.identities
  set identity_data = identity_data || jsonb_build_object('email', v_email),
      updated_at = now()
  where user_id = new.id and provider = 'email';
  return new;
end;
$$;

revoke all on function public.rename_phone_login() from public, anon, authenticated, service_role;

create trigger on_auth_user_phone_login
before update on auth.users
for each row execute function public.rename_phone_login();

-- After a refused confirmation (Auth answers a generic error): whether the
-- reason is that another account signs in with that phone. Only about the
-- caller's own pending change, that is, a phone Auth already sent a code to
-- for them, so it is no way to look numbers up.
create function public.phone_login_taken()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from auth.users me
    join auth.users other
      on lower(other.email) = public.phone_login_email(me.phone_change) and other.id <> me.id
    where me.id = (select auth.uid())
      and split_part(lower(me.email), '@', 2) = 'tel.transport.invalid'
      and coalesce(me.phone_change, '') <> ''
      and coalesce(me.phone_change_token, '') <> ''
  );
$$;

comment on function public.phone_login_taken() is
  'X7: whether another account already signs in with the phone the caller is confirming (operators without an email only).';

revoke all on function public.phone_login_taken() from public, anon, service_role;
grant execute on function public.phone_login_taken() to authenticated;
