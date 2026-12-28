-- T4 · The invitation preview never names the internal business unit
-- (D19-E1, docs/plan-ajustes.md).
--
-- T1 made the unit of a company that registered none INTERNAL
-- (business_units.is_default): no screen shows it by name. invitation_preview
-- still returned its name ("Principal") to whoever opened the link of an
-- operator invited to it. Now the preview lists only the units the company
-- registered; for the internal one the list is empty and the screens leave
-- the row out.
--
-- Security: nothing opens. The function keeps its signature, its row type,
-- its grants (anon by design: the token is the credential, G1b) and the same
-- 22023 for an unknown, used, revoked or expired link, or one whose units
-- are all archived. It returns less than before, never more.

-- Same as 20261119000100_access_base.sql, except the names leave out the
-- internal unit (an empty list when the invitation is to it).
create or replace function public.invitation_preview(p_token text)
returns table (
  kind public.invitation_kind,
  company_legal_name text,
  business_unit_names text[],
  inviter_name text,
  invitee_name text,
  expires_at timestamptz,
  invitee_phone text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_hash bytea := public.invitation_token_hash(p_token);
  v_invitation public.invitations%rowtype;
  v_company public.companies%rowtype;
  v_names text[];
begin
  if v_hash is not null then
    select * into v_invitation from public.invitations i where i.token_hash = v_hash;
  end if;
  if v_invitation.id is null
     or v_invitation.accepted_at is not null
     or v_invitation.revoked_at is not null
     or v_invitation.expires_at <= now() then
    raise exception 'invalid or expired invitation' using errcode = '22023';
  end if;

  select * into v_company from public.companies c where c.id = v_invitation.company_id;
  if v_company.archived_at is not null then
    raise exception 'invalid or expired invitation' using errcode = '22023';
  end if;

  -- The link is dead when none of its units is active, internal or not; the
  -- names are only those of the units the company registered.
  if not exists (
    select 1 from public.business_units b
    where b.id = any (v_invitation.business_unit_ids) and b.archived_at is null
  ) then
    raise exception 'invalid or expired invitation' using errcode = '22023';
  end if;
  select coalesce(array_agg(b.name order by b.name), '{}'::text[]) into v_names
  from public.business_units b
  where b.id = any (v_invitation.business_unit_ids) and b.archived_at is null and not b.is_default;

  if v_invitation.kind = 'operator_access_reset' and not exists (
    select 1 from public.operators o
    join public.profiles p on p.id = o.profile_id and p.role = 'operator' and p.company_id = o.company_id
    where o.id = v_invitation.operator_id and o.archived_at is null
  ) then
    raise exception 'invalid or expired invitation' using errcode = '22023';
  end if;
  if v_invitation.kind = 'operator' and v_invitation.operator_id is not null and not exists (
    select 1 from public.operators o
    where o.id = v_invitation.operator_id and o.profile_id is null and o.archived_at is null
      and o.business_unit_id = v_invitation.business_unit_ids[1]
  ) then
    raise exception 'invalid or expired invitation' using errcode = '22023';
  end if;

  return query
  select v_invitation.kind,
         v_company.legal_name,
         v_names,
         (select p.full_name from public.profiles p where p.id = v_invitation.created_by),
         v_invitation.invitee_name,
         v_invitation.expires_at,
         case when v_invitation.kind = 'operator' then v_invitation.invitee_phone end;
end;
$$;

comment on function public.invitation_preview(text) is
  'What an invitation link offers (G1b), for whoever holds the token: kind, company, the business units the company '
  'registered (never the internal one: an empty list, D19-E1), inviter, and the invitee''s name and phone when the '
  'inviter typed them (D50-2). Same error for unknown, used, revoked or expired.';

revoke all on function public.invitation_preview(text) from public;
grant execute on function public.invitation_preview(text) to anon, authenticated, service_role;
