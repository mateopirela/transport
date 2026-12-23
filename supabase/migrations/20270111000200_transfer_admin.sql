-- N9 · Transferring the administration of a client company (N-D8, JP df1ca502 §7).
--
-- Two ways, and no other:
--   1. transfer_client_administration: the main administrator gives it to an
--      active employee, with their password typed again. The old one stays as
--      an employee, without `team.manage`.
--   2. recover_client_administration: the principal of Logística or the admin
--      (both with the second factor) gives it to an active person of the
--      company, after checking who they are and that they represent it. Written
--      reason, always. The old one is deactivated and loses their sessions:
--      they left, or somebody else may hold their email.
-- When the company has nobody else, the platform first sends a link
-- (create_client_recovery_invitation): it joins with no permission at all, and
-- becomes the administrator only through 2, once the platform sees the account.
--
-- Against a takeover:
--   * the email of the administrator is not enough for 1 (JP): the password
--     must be recent in the session, and not changed in the last 7 days
--     (the mailbox or an open session can set a new one);
--   * no function lets an employee name themselves, and an employee of
--     Logística cannot do 2, whatever permissions they hold;
--   * both people are told, also the one who was deactivated;
--   * one main administrator: client_members_one_principal_idx (never two) and
--     client_members_keep_principal (never none while somebody is active).

create or replace function pg_temp.patch_function(p_function regprocedure, p_from text, p_to text, p_times integer)
returns void
language plpgsql
as $$
declare
  v_def text := pg_get_functiondef(p_function);
  v_times integer := (length(v_def) - length(replace(v_def, p_from, ''))) / length(p_from);
begin
  if v_times <> p_times then
    raise exception '% has % times "%", expected %', p_function, v_times, p_from, p_times;
  end if;
  execute replace(v_def, p_from, p_to);
end;
$$;

-- ---------------------------------------------------------------------------
-- 1. Never without a main administrator. Checked when the transaction ends, so
--    a transfer may move the flag and a deleted company may take its members.
--    Deleting the last active account of a company is allowed (it is the
--    person's right): the company stays, and the platform recovers it.
-- ---------------------------------------------------------------------------
create function public.client_members_keep_principal()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.companies c where c.id = old.company_id)
     and exists (select 1 from public.client_members m where m.company_id = old.company_id and m.active)
     and not exists (select 1 from public.client_members m where m.company_id = old.company_id and m.is_principal)
  then
    raise exception 'the company would be left without a main administrator: transfer it first'
      using errcode = '23514', detail = 'client_company_without_principal';
  end if;
  return null;
end;
$$;

revoke all on function public.client_members_keep_principal() from public, anon, authenticated, service_role;

create constraint trigger client_members_keep_principal
after delete or update of is_principal, company_id on public.client_members
deferrable initially deferred
for each row when (old.is_principal)
execute function public.client_members_keep_principal();

-- ---------------------------------------------------------------------------
-- 2. The link of the platform: no permissions, no sender inside the company.
-- ---------------------------------------------------------------------------
alter table public.invitations add column from_platform boolean not null default false;
alter table public.invitations add constraint invitations_from_platform_shape check (
  not from_platform
  or (kind = 'client_employee' and created_by is null and client_permissions = '{}')
);
comment on column public.invitations.from_platform is
  'client_employee: sent by Logística or the admin to recover the administration of the company (N9). '
  'It gives no permission.';
grant select (from_platform) on table public.invitations to authenticated;

-- Until then, nobody of the company can deactivate the person the platform
-- brought in: the account being recovered may be in the wrong hands.
alter table public.client_members add column protected_until timestamptz;
comment on column public.client_members.protected_until is
  'Joined through a link of the platform (N9): until then only the platform decides on this account. '
  'Cleared by any transfer.';

-- When the password of a member last changed, whatever way: the link by email,
-- an open session (which may set one without knowing the old one) or the admin.
-- Read here and not from auth.users.recovery_sent_at, which anybody who knows
-- the address can move by asking for the email.
alter table public.client_members add column password_changed_at timestamptz;
comment on column public.client_members.password_changed_at is
  'Last change of the password since they joined (N9): the main administrator waits 7 days to transfer.';

create function public.client_password_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.client_members set password_changed_at = now() where user_id = new.id;
  return null;
end;
$$;

revoke all on function public.client_password_changed() from public, anon, authenticated, service_role;

create trigger client_password_changed
after update on auth.users
for each row when (old.encrypted_password is distinct from new.encrypted_password)
execute function public.client_password_changed();

select pg_temp.patch_function(
  'public.client_invitation_alive(public.invitations)',
  'and exists (
       select 1 from public.client_members m
       where m.user_id = p_invitation.created_by and m.company_id = p_invitation.company_id
         and public.client_user_holds(m.user_id, ''team.manage'')
     )',
  'and (
       p_invitation.from_platform
       or exists (
         select 1 from public.client_members m
         where m.user_id = p_invitation.created_by and m.company_id = p_invitation.company_id
           and public.client_user_holds(m.user_id, ''team.manage'')
       )
     )',
  1
);

select pg_temp.patch_function(
  'public.accept_client_employee_invitation(text)',
  'insert into public.client_members (user_id, company_id, is_principal, invited_by, invitation_id)
  values (v_uid, v_invitation.company_id, false, v_invitation.created_by, v_invitation.id);',
  'insert into public.client_members (user_id, company_id, is_principal, invited_by, invitation_id, protected_until)
  values (v_uid, v_invitation.company_id, false, v_invitation.created_by, v_invitation.id,
          case when v_invitation.from_platform then now() + interval ''7 days'' end);',
  1
);

select pg_temp.patch_function(
  'public.revoke_client_employee_invitation(uuid)',
  'if v_invitation.accepted_at is not null',
  'if v_invitation.from_platform then
    raise exception ''the platform sent this invitation'' using errcode = ''42501'', detail = ''client_member_platform'';
  end if;
  if v_invitation.accepted_at is not null',
  1
);

select pg_temp.patch_function(
  'public.lock_client_employee(public.client_members,uuid)',
  'if not p_manager.is_principal and exists (',
  'if v_member.protected_until > now() then
    raise exception ''the platform invited this person'' using errcode = ''42501'', detail = ''client_member_platform'';
  end if;
  if not p_manager.is_principal and exists (',
  1
);

-- ---------------------------------------------------------------------------
-- 3. Who may do it on the side of the platform: the principal of Logística or
--    the admin, both with the second factor. Not an employee of Logística.
-- ---------------------------------------------------------------------------
create function public.require_client_recovery_authority(p_company_id uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (public.is_logistics() or public.is_admin()) then
    raise exception 'not allowed to recover the administration of a client' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.companies c
    where c.id = p_company_id and c.type = 'shipper' and c.archived_at is null
  ) then
    raise exception 'client company not found' using errcode = 'P0002';
  end if;
  return (select auth.uid());
end;
$$;

revoke all on function public.require_client_recovery_authority(uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. The transfer itself, for the two RPCs below. They hold the lock of the
--    company's administration (lock_client_administration) and have locked and
--    checked both rows.
-- ---------------------------------------------------------------------------
create function public.lock_client_administration(p_company_id uuid)
returns void
language sql
set search_path = ''
as $$
  select pg_advisory_xact_lock(hashtextextended('client_administration:' || p_company_id::text, 0));
$$;

revoke all on function public.lock_client_administration(uuid) from public, anon, authenticated, service_role;

-- The person who receives it, locked: an active account of the company with a
-- confirmed email.
create function public.lock_client_successor(p_company_id uuid, p_user_id uuid)
returns public.client_members
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member public.client_members;
begin
  select * into v_member from public.client_members
  where user_id = p_user_id and company_id = p_company_id
  for update;
  if not found then
    raise exception 'employee not found' using errcode = '42501';
  end if;
  if not v_member.active then
    raise exception 'employee is not active' using errcode = '55000', detail = 'client_successor_inactive';
  end if;
  if not exists (
    select 1 from auth.users u
    where u.id = p_user_id and u.email_confirmed_at is not null
      and (u.banned_until is null or u.banned_until <= now())
  ) then
    raise exception 'email not confirmed' using errcode = '55000', detail = 'client_successor_unconfirmed';
  end if;
  return v_member;
end;
$$;

revoke all on function public.lock_client_successor(uuid, uuid) from public, anon, authenticated, service_role;

create function public.move_client_administration(
  p_company_id uuid,
  p_from uuid,
  p_to uuid,
  p_actor uuid,
  p_event text,
  p_details jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_platform boolean := p_event = 'admin_recovered';
  v_company text := (select c.legal_name from public.companies c where c.id = p_company_id);
begin
  if p_from is not null then
    update public.client_members
    set is_principal = false,
        active = not v_platform,
        deactivated_at = case when v_platform then now() end,
        deactivated_by = case when v_platform then p_actor end,
        updated_at = now()
    where user_id = p_from;
    if v_platform then
      delete from auth.refresh_tokens where user_id = p_from::text;
      delete from auth.sessions where user_id = p_from;
    else
      -- What they could do, except administering the team: the new
      -- administrator limits them from Equipo.
      insert into public.client_permissions (user_id, perm, granted_by)
      select p_from, k.perm, p_actor from public.client_permission_keys k where k.perm <> 'team.manage';
    end if;
  end if;

  update public.client_members set is_principal = true, updated_at = now() where user_id = p_to;
  delete from public.client_permissions where user_id = p_to;
  update public.client_members set protected_until = null
  where company_id = p_company_id and protected_until is not null;

  -- The links nobody used: all of them when the platform steps in (nobody
  -- knows who holds them); otherwise the old administrator's and the platform's.
  update public.invitations set revoked_at = now()
  where company_id = p_company_id and kind = 'client_employee'
    and accepted_at is null and revoked_at is null
    and (v_platform or from_platform or created_by = p_from);

  insert into public.audit_log (actor_id, action, table_name, record_id, company_id, old_data, new_data)
  values (p_actor, 'update', 'client_members', p_to, p_company_id,
          jsonb_build_object('principal', p_from),
          jsonb_build_object('client_event', p_event, 'principal', p_to,
                             'previous_access', case when p_from is null then null
                                                     when v_platform then 'deactivated' else 'employee' end)
            || p_details);

  insert into public.notifications (user_id, type, data)
  select x.user_id, 'client_admin_transferred',
         jsonb_build_object('companyName', v_company, 'outcome', x.outcome, 'byPlatform', v_platform,
                            'personName', (select p.full_name from public.profiles p where p.id = x.other))
  from (values
    (p_to, 'received', p_from),
    (p_from, case when v_platform then 'removed' else 'handed_over' end, p_to)
  ) as x (user_id, outcome, other)
  where x.user_id is not null;
end;
$$;

revoke all on function public.move_client_administration(uuid, uuid, uuid, uuid, text, jsonb)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. The main administrator transfers it
-- ---------------------------------------------------------------------------
create function public.transfer_client_administration(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_company uuid := public.auth_client_company_id('team.manage');
  v_amr jsonb := (select auth.jwt()) -> 'amr';
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if v_company is null then
    raise exception 'not allowed to administer the team' using errcode = '42501';
  end if;

  perform public.lock_client_administration(v_company);
  perform 1 from public.client_members
  where user_id = v_uid and company_id = v_company and is_principal and active
  for update;
  if not found then
    raise exception 'only the main administrator transfers the administration' using errcode = '42501',
      detail = 'client_not_principal';
  end if;
  if p_user_id is null or p_user_id = v_uid then
    raise exception 'choose another person' using errcode = '22023', detail = 'client_successor_self';
  end if;

  -- An open computer or a stolen token is not enough: the password, typed in
  -- the last 10 minutes.
  if not exists (
    select 1
    from jsonb_array_elements(case when jsonb_typeof(v_amr) = 'array' then v_amr else '[]'::jsonb end) a
    where a ->> 'method' = 'password'
      and to_timestamp((a ->> 'timestamp')::double precision) > now() - interval '10 minutes'
  ) then
    raise exception 'type the password again' using errcode = '42501', detail = 'client_password_required';
  end if;
  -- Nor is a new password: the mailbox or the open session can set one.
  if exists (
    select 1 from public.client_members m
    where m.user_id = v_uid and m.password_changed_at > now() - interval '7 days'
  ) then
    raise exception 'the password changed recently' using errcode = '42501',
      detail = 'client_password_recently_changed';
  end if;

  perform public.lock_client_successor(v_company, p_user_id);
  perform public.move_client_administration(v_company, v_uid, p_user_id, v_uid, 'admin_transferred', '{}');
end;
$$;

comment on function public.transfer_client_administration(uuid) is
  'The main administrator of a client gives the administration to an active employee and stays as one (N9).';

revoke all on function public.transfer_client_administration(uuid) from public, anon;
grant execute on function public.transfer_client_administration(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. The platform recovers it
-- ---------------------------------------------------------------------------
-- The people of a client company, for whoever decides the recovery.
create function public.client_administration(p_company_id uuid)
returns table (
  user_id uuid,
  full_name text,
  email text,
  email_confirmed boolean,
  is_principal boolean,
  active boolean,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform public.require_client_recovery_authority(p_company_id);
  return query
  select m.user_id, p.full_name, u.email::text, u.email_confirmed_at is not null, m.is_principal, m.active, m.created_at
  from public.client_members m
  join public.profiles p on p.id = m.user_id
  left join auth.users u on u.id = m.user_id
  where m.company_id = p_company_id
  order by m.is_principal desc, m.active desc, p.full_name nulls last, m.created_at;
end;
$$;

revoke all on function public.client_administration(uuid) from public, anon;
grant execute on function public.client_administration(uuid) to authenticated;

-- One live link per company: a new one kills the one before. 72 hours.
create function public.create_client_recovery_invitation(p_company_id uuid, p_invitee_name text)
returns table (invitation_id uuid, token text, expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_actor uuid := public.require_client_recovery_authority(p_company_id);
  v_name text := nullif(btrim(p_invitee_name), '');
  v_token text;
  v_expires_at timestamptz := now() + interval '72 hours';
  v_id uuid;
begin
  if v_name is null or char_length(v_name) > 200 then
    raise exception 'p_invitee_name must have between 1 and 200 characters' using errcode = '22023';
  end if;
  perform public.lock_client_administration(p_company_id);

  update public.invitations set revoked_at = now()
  where company_id = p_company_id and from_platform and accepted_at is null and revoked_at is null;

  v_token := translate(rtrim(encode(extensions.gen_random_bytes(32), 'base64'), '='), '+/', '-_');
  insert into public.invitations (
    company_id, kind, business_unit_ids, invitee_name, client_permissions, token_hash, expires_at, from_platform
  )
  values (
    p_company_id, 'client_employee', '{}', v_name, '{}', public.invitation_token_hash(v_token), v_expires_at, true
  )
  returning id into v_id;

  insert into public.audit_log (actor_id, action, table_name, record_id, company_id, new_data)
  values (v_actor, 'insert', 'invitations', v_id, p_company_id,
          jsonb_build_object('client_event', 'recovery_invited', 'invitee_name', v_name, 'expires_at', v_expires_at));

  return query select v_id, v_token, v_expires_at;
end;
$$;

revoke all on function public.create_client_recovery_invitation(uuid, text) from public, anon;
grant execute on function public.create_client_recovery_invitation(uuid, text) to authenticated;

-- p_expected_principal: the administrator the caller saw (null: none). If it
-- changed meanwhile, nothing happens and they look again.
create function public.recover_client_administration(
  p_company_id uuid,
  p_user_id uuid,
  p_expected_principal uuid,
  p_reason text,
  p_identity_verified boolean,
  p_representation_verified boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := public.require_client_recovery_authority(p_company_id);
  v_reason text := nullif(btrim(p_reason), '');
  v_from uuid;
begin
  if v_reason is null or char_length(v_reason) not between 10 and 1000 then
    raise exception 'the reason must have between 10 and 1000 characters' using errcode = '22023',
      detail = 'client_recovery_reason';
  end if;
  if p_identity_verified is not true or p_representation_verified is not true then
    raise exception 'the identity and the representation must be verified' using errcode = '22023',
      detail = 'client_recovery_unverified';
  end if;

  perform public.lock_client_administration(p_company_id);
  select user_id into v_from from public.client_members
  where company_id = p_company_id and is_principal
  for update;
  if v_from is distinct from p_expected_principal then
    raise exception 'the main administrator changed' using errcode = '55000', detail = 'client_principal_changed';
  end if;
  if p_user_id is null or p_user_id = v_from then
    raise exception 'choose another person' using errcode = '22023', detail = 'client_successor_self';
  end if;

  perform public.lock_client_successor(p_company_id, p_user_id);
  perform public.move_client_administration(
    p_company_id, v_from, p_user_id, v_actor, 'admin_recovered',
    jsonb_build_object('reason', v_reason, 'identity_verified', true, 'representation_verified', true)
  );
end;
$$;

comment on function public.recover_client_administration(uuid, uuid, uuid, text, boolean, boolean) is
  'The principal of Logística or the admin moves the administration of a client to an active account of it, '
  'after checking identity and representation, and deactivates the previous administrator (N9).';

revoke all on function public.recover_client_administration(uuid, uuid, uuid, text, boolean, boolean) from public, anon;
grant execute on function public.recover_client_administration(uuid, uuid, uuid, text, boolean, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. The notice: about the access to the account, as the decision on the
--    company (N-D6), so it reaches both people, also the deactivated one.
-- ---------------------------------------------------------------------------
select pg_temp.patch_function(
  'public.client_notice_allowed(public.notification_type,jsonb)',
  '''company_approved'', ''company_rejected''',
  '''company_approved'', ''company_rejected'', ''client_admin_transferred''',
  1
);

select pg_temp.patch_function(
  'public.client_notice_reaches(uuid,public.notification_type,jsonb)',
  'and not m.is_principal',
  'and not m.is_principal
      and p_type::text <> ''client_admin_transferred''',
  1
);

-- ---------------------------------------------------------------------------
-- 8. The history also says why the platform stepped in.
-- ---------------------------------------------------------------------------
drop function public.client_team_history(integer, timestamptz, uuid);
create function public.client_team_history(
  p_limit integer default 50,
  p_before_at timestamptz default null,
  p_before_id uuid default null
)
returns table (
  id uuid,
  occurred_at timestamptz,
  event text,
  actor_name text,
  subject_name text,
  load_id uuid,
  load_route text,
  permissions_before text[],
  permissions_after text[],
  reason text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_company uuid := public.auth_client_company_id('team.manage');
  v_loads boolean := public.auth_client_company_id('loads.view') is not null;
begin
  if v_company is null then
    raise exception 'not allowed to administer the team' using errcode = '42501';
  end if;
  return query
  select a.id, a.occurred_at, a.new_data ->> 'client_event',
         (select p.full_name from public.profiles p where p.id = a.actor_id),
         case a.table_name
           when 'client_members' then (select p.full_name from public.profiles p where p.id = a.record_id)
           when 'invitations' then a.new_data ->> 'invitee_name'
         end,
         l.id,
         l.origin_city || ' → ' || l.destination_city,
         case when a.old_data ? 'permissions'
           then array(select jsonb_array_elements_text(a.old_data -> 'permissions')) end,
         case when a.new_data ? 'permissions'
           then array(select jsonb_array_elements_text(a.new_data -> 'permissions')) end,
         case when a.new_data ->> 'client_event' = 'admin_recovered' then a.new_data ->> 'reason' end
  from public.audit_log a
  left join public.loads l
    on a.table_name in ('loads', 'load_client_prices') and l.id = a.record_id and l.shipper_company_id = v_company
  where a.company_id = v_company
    and a.new_data ? 'client_event'
    and (v_loads or a.table_name in ('client_members', 'invitations'))
    and (
      p_before_at is null
      or (a.occurred_at, a.id) < (p_before_at, coalesce(p_before_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid))
    )
  order by a.occurred_at desc, a.id desc
  limit least(greatest(coalesce(p_limit, 50), 1), 100);
end;
$$;

revoke all on function public.client_team_history(integer, timestamptz, uuid) from public, anon;
grant execute on function public.client_team_history(integer, timestamptz, uuid) to authenticated;
