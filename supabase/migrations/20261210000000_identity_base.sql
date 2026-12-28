-- W1 · Identity (docs/plan-ola-w.md §W1): phone by SMS (D15-E4), RFC check
-- digit and the SAT lists (D58), the QR of the INE (D16-E4) and the address
-- of the company (D57).
--
--   * auth.phone_verification (platform setting, off by default): while it is
--     off nothing changes. On, the entry of the web and the app asks for the
--     phone to be confirmed (account_phone_status) and
--     accept_coordinator_invitation requires it.
--   * profiles.phone_verified_at: derived, never written by anyone. Two
--     triggers keep it equal to auth.users.phone_confirmed_at while the
--     confirmed phone is the one on the profile.
--   * rfc_check_digit_ok: required when an RFC is registered (register_company
--     and create_company), never by a check on the table, so the companies
--     that already exist are not touched.
--   * companies.address: where the company operates; not a fiscal datum, so an
--     approved company may change it (companies_guard_verified_fields stays
--     the same).
--   * documents.ine_qr_url: only a page of ine.mx, set by attach_ine_qr.
--   * sat_listed_taxpayers / sat_list_imports: the public lists of the SAT,
--     loaded by the Edge Function import-sat-lists (service role) and read by
--     the admin, per company, through admin_company_sat_listings.

-- ---------------------------------------------------------------------------
-- D15-E4 · The confirmed phone of an account
-- ---------------------------------------------------------------------------
alter table public.profiles add column phone_verified_at timestamptz;

comment on column public.profiles.phone_verified_at is
  'When the account confirmed profiles.phone by SMS (D15-E4); null if it has not. Derived from auth.users by triggers: whatever is written here is replaced.';

-- When the account confirmed this phone with Supabase Auth, or null. The only
-- place that reads the phone columns of auth.users: it reads the row as JSON
-- and answers null on any error, so a change in the schema of Auth leaves
-- phones unconfirmed instead of breaking the sign-up. Auth stores the phone
-- without the plus sign.
create function public.confirmed_phone_at(p_user_id uuid, p_phone text)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user jsonb;
begin
  if p_user_id is null or p_phone is null then
    return null;
  end if;
  select jsonb_build_object('phone', to_jsonb(u) -> 'phone', 'at', to_jsonb(u) -> 'phone_confirmed_at')
  into v_user
  from auth.users u
  where u.id = p_user_id;
  if public.normalize_mx_phone('+' || ltrim(v_user ->> 'phone', '+')) is distinct from p_phone then
    return null;
  end if;
  return (v_user ->> 'at')::timestamptz;
exception
  when others then
    raise warning 'confirmed_phone_at failed (%)', sqlstate;
    return null;
end;
$$;

revoke all on function public.confirmed_phone_at(uuid, text) from public, anon, authenticated, service_role;

-- Recomputed whenever the phone (or the column itself) is written: changing
-- the phone clears the confirmation, and going back to the one Auth still has
-- as confirmed restores it (Auth sends no code for a phone it already has, so
-- the account would be stuck otherwise). Runs after profiles_normalize_phone
-- (triggers fire in name order).
create function public.profiles_phone_verified()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.phone_verified_at := public.confirmed_phone_at(new.id, new.phone);
  return new;
end;
$$;

revoke all on function public.profiles_phone_verified() from public, anon, authenticated, service_role;

create trigger profiles_phone_verified
before insert or update of phone, phone_verified_at on public.profiles
for each row execute function public.profiles_phone_verified();

-- Auth confirmed, changed or removed a phone. Never fails the update of Auth
-- (sign-ins and invitations write this table too): an error is a warning, and
-- account_phone_status asks Auth again, so the account is not left out. No
-- column list, so the trigger does not depend on the columns of Auth. The
-- insert needs nothing: handle_new_user creates the profile, and the trigger
-- above computes the column.
create function public.sync_profile_phone_verified()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old jsonb;
  v_new jsonb;
begin
  v_old := to_jsonb(old);
  v_new := to_jsonb(new);
  if v_old -> 'phone' is distinct from v_new -> 'phone'
     or v_old -> 'phone_confirmed_at' is distinct from v_new -> 'phone_confirmed_at' then
    -- Writing the column is what recomputes it (profiles_phone_verified).
    update public.profiles set phone_verified_at = null where id = new.id;
  end if;
  return null;
exception
  when others then
    raise warning 'sync_profile_phone_verified failed (%)', sqlstate;
    return null;
end;
$$;

revoke all on function public.sync_profile_phone_verified() from public, anon, authenticated, service_role;

create trigger on_auth_user_phone_confirmed
after update on auth.users
for each row execute function public.sync_profile_phone_verified();

-- The phones confirmed before this migration, if any (recomputed by the trigger).
update public.profiles set phone_verified_at = null where phone is not null;

insert into public.platform_settings (key, value, description) values
  ('auth.phone_verification', 'false',
   'Confirmar el teléfono por SMS antes de entrar al panel. Préndelo solo cuando el proveedor de SMS esté configurado en Supabase.')
on conflict (key) do nothing;

create function public.phone_verification_required()
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(
    (select s.value = 'true'::jsonb from public.platform_settings s where s.key = 'auth.phone_verification'),
    false
  );
$$;

revoke all on function public.phone_verification_required() from public, anon, authenticated, service_role;

-- What the entry of the web and the app asks, for the caller only: whether
-- the platform confirms phones, whether this account confirmed its own, and
-- the phone (E.164) the code goes to; a null phone has to be captured first.
create function public.account_phone_status()
returns table (required boolean, verified boolean, phone text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_profile public.profiles%rowtype;
begin
  select * into v_profile from public.profiles p where p.id = (select auth.uid());
  if not found then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  return query select public.phone_verification_required(),
                      public.confirmed_phone_at(v_profile.id, v_profile.phone) is not null,
                      v_profile.phone;
end;
$$;

comment on function public.account_phone_status() is
  'D15-E4, the caller''s own: whether phones are confirmed by SMS, whether theirs is, and the phone the code goes to (null: capture it).';

revoke all on function public.account_phone_status() from public, anon;
grant execute on function public.account_phone_status() to authenticated;

-- Same as T5 (20261207000100_route_deviation.sql), except it takes
-- auth.phone_verification (D15-E4), a boolean.
create or replace function public.admin_set_platform_setting(p_key text, p_value jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'only admins can change platform settings' using errcode = '42501';
  end if;
  -- PostgREST sends a JSON null argument as SQL NULL: both mean JSON null.
  p_value := coalesce(p_value, 'null'::jsonb);
  case p_key
    when 'billing.pilot_mode', 'auth.phone_verification' then
      if jsonb_typeof(p_value) is distinct from 'boolean' then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    when 'billing.pilot_ends_at' then
      if jsonb_typeof(p_value) is distinct from 'null' and jsonb_typeof(p_value) is distinct from 'string' then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
      if jsonb_typeof(p_value) = 'string' then
        begin
          perform (p_value #>> '{}')::timestamptz;
        exception when others then
          raise exception 'invalid value for %', p_key using errcode = '22023';
        end;
      end if;
    when 'billing.enforcement' then
      if jsonb_typeof(p_value) is distinct from 'string' or (p_value #>> '{}') not in ('off', 'notice', 'block') then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    when 'support.whatsapp' then
      -- E.164 as packages/shared/src/phone.ts (E164_PATTERN); the apps build
      -- https://wa.me/<digits> from it.
      if jsonb_typeof(p_value) is distinct from 'null'
         and (jsonb_typeof(p_value) is distinct from 'string'
              or (p_value #>> '{}') !~ '^\+[1-9][0-9]{7,14}$') then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    when 'support.hours' then
      if jsonb_typeof(p_value) = 'string' then
        -- Trimmed of any whitespace, as String.prototype.trim in the apps.
        p_value := to_jsonb(regexp_replace(p_value #>> '{}', '^\s+|\s+$', '', 'g'));
        -- And at least one character shows, not only invisible ones.
        if char_length(p_value #>> '{}') not between 1 and 200
           or (p_value #>> '{}') !~ (
                '[^'
                '\u0001-\u0020\u007F-\u00A0\u00AD\u034F\u061C\u115F\u1160\u1680\u17B4\u17B5'
                '\u180B-\u180F\u2000-\u200F\u2028-\u202F\u205F-\u206F\u2800\u3000\u3164'
                '\uFE00-\uFE0F\uFEFF\uFFA0\uFFF9-\uFFFB\U0001BCA0-\U0001BCA3\U0001D173-\U0001D17A'
                '\U000E0000-\U000E007F\U000E0100-\U000E01EF'
                ']') then
          raise exception 'invalid value for %', p_key using errcode = '22023';
        end if;
      elsif jsonb_typeof(p_value) is distinct from 'null' then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    when 'freight.commission_bps' then
      if not public.freight_is_valid_commission(p_value) then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    when 'freight.quick_pay_fee_bps' then
      if not public.freight_is_valid_quick_pay_fee(p_value) then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    when 'freight.quick_pay_exposure_limit_cents' then
      if not public.freight_is_valid_exposure_limit(p_value) then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    when 'fulmis.rfc', 'fulmis.legal_name', 'fulmis.tax_regime', 'fulmis.zip' then
      if jsonb_typeof(p_value) = 'string' then
        p_value := to_jsonb(regexp_replace(p_value #>> '{}', '^\s+|\s+$', '', 'g'));
        if p_key = 'fulmis.rfc' then
          p_value := to_jsonb(upper(p_value #>> '{}'));
        end if;
        if (p_key = 'fulmis.rfc' and (p_value #>> '{}') !~ '^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$')
           or (p_key = 'fulmis.legal_name' and char_length(p_value #>> '{}') not between 1 and 300)
           or (p_key = 'fulmis.tax_regime' and (p_value #>> '{}') !~ '^[0-9]{3}$')
           or (p_key = 'fulmis.zip' and (p_value #>> '{}') !~ '^[0-9]{5}$') then
          raise exception 'invalid value for %', p_key using errcode = '22023';
        end if;
      elsif jsonb_typeof(p_value) is distinct from 'null' then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    when 'route_deviation.road_km', 'route_deviation.approximate_km' then
      -- T5: km from the trace beyond which a position is off the route.
      if jsonb_typeof(p_value) is distinct from 'number' then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
      if (p_value #>> '{}')::numeric not between 1 and 100
         or (p_value #>> '{}')::numeric <> round((p_value #>> '{}')::numeric, 1) then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    else
      raise exception 'unknown setting' using errcode = '22023';
  end case;

  update public.platform_settings
  set value = p_value, updated_by = (select auth.uid()), updated_at = now()
  where key = p_key;
  if not found then
    insert into public.platform_settings (key, value, updated_by) values (p_key, p_value, (select auth.uid()));
  end if;
end;
$$;
revoke all on function public.admin_set_platform_setting(text, jsonb) from public, anon;
grant execute on function public.admin_set_platform_setting(text, jsonb) to authenticated;

-- Same as G1b (20261027000100_invitations.sql), except the caller also needs
-- their phone confirmed while auth.phone_verification is on (D15-E4).
create or replace function public.accept_coordinator_invitation(p_token text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_profile public.profiles%rowtype;
  v_email_confirmed_at timestamptz;
  v_hash bytea := public.invitation_token_hash(p_token);
  v_invitation public.invitations%rowtype;
  v_units uuid[];
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  -- The caller is checked before the token is looked up: a wrong account
  -- learns nothing about the link.
  select * into v_profile from public.profiles where id = v_uid;
  if not found or v_profile.role <> 'coordinator' then
    raise exception 'only coordinator accounts can accept this invitation' using errcode = '42501';
  end if;
  if v_profile.company_id is not null then
    raise exception 'user already belongs to a company' using errcode = '42501';
  end if;
  select u.email_confirmed_at into v_email_confirmed_at from auth.users u where u.id = v_uid;
  if v_email_confirmed_at is null then
    raise exception 'email not confirmed' using errcode = '42501';
  end if;
  -- D15-E4: once the platform confirms phones by SMS, Auth may mark the email
  -- as confirmed on its own, so the phone is what vouches for the account.
  if public.phone_verification_required()
     and public.confirmed_phone_at(v_uid, v_profile.phone) is null then
    raise exception 'phone not confirmed' using errcode = '42501';
  end if;

  if v_hash is not null then
    select * into v_invitation from public.invitations where token_hash = v_hash for update;
  end if;
  -- Same error for unknown, malformed, used, revoked and expired tokens.
  if v_invitation.id is null
     or v_invitation.kind <> 'coordinator'
     or v_invitation.accepted_at is not null
     or v_invitation.revoked_at is not null
     or v_invitation.expires_at <= now()
     or exists (select 1 from public.companies c where c.id = v_invitation.company_id and c.archived_at is not null) then
    raise exception 'invalid or expired invitation' using errcode = '22023';
  end if;

  -- Business units archived since the link was created are skipped; a link
  -- with none left is no longer valid.
  select array_agg(b.id order by b.id) into v_units
  from public.business_units b
  where b.id = any (v_invitation.business_unit_ids) and b.archived_at is null;
  if v_units is null then
    raise exception 'invalid or expired invitation' using errcode = '22023';
  end if;

  select * into v_profile from public.profiles where id = v_uid for update;
  if v_profile.company_id is not null then
    raise exception 'user already belongs to a company' using errcode = '42501';
  end if;

  update public.profiles set company_id = v_invitation.company_id where id = v_uid;

  insert into public.business_unit_coordinators (business_unit_id, company_id, profile_id, created_by)
  select u, v_invitation.company_id, v_uid, v_invitation.created_by
  from unnest(v_units) u;

  update public.invitations
  set accepted_at = now(), accepted_by = v_uid
  where id = v_invitation.id;

  return v_invitation.company_id;
end;
$$;
revoke all on function public.accept_coordinator_invitation(text) from public, anon;
grant execute on function public.accept_coordinator_invitation(text) to authenticated;

-- ---------------------------------------------------------------------------
-- D58 · The RFC: date and check digit
-- ---------------------------------------------------------------------------

-- Mirror of isValidRfcDate in packages/shared/src/rfc.ts: the YYMMDD of the
-- RFC is a date of the calendar (YY divisible by 4 may be a leap year).
create function public.rfc_date_ok(p_rfc text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    case when v.d ~ '^[0-9]{2}(0[1-9]|1[0-2])(0[1-9]|[12][0-9]|3[01])$' then
      v.d !~ '(0230|0231|0431|0631|0931|1131)$'
      and (v.d !~ '0229$' or left(v.d, 2)::integer % 4 = 0)
    end,
    false
  )
  from (select left(right(p_rfc, 9), 6) as d) v;
$$;

revoke all on function public.rfc_date_ok(text) from public, anon, authenticated;

-- Mirror of hasValidRfcCheckDigit in packages/shared/src/rfc.ts: the SAT's
-- modulo 11 over the first 12 characters (a persona moral is padded with a
-- leading space), with weights 13 to 2. False for anything that is not an RFC.
create function public.rfc_check_digit_ok(p_rfc text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_rfc ~ '^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{2}[0-9A]$', false)
     and right(p_rfc, 1) = case s.remainder when 0 then '0' when 1 then 'A' else (11 - s.remainder)::text end
  from (
    select sum(
      (strpos('0123456789ABCDEFGHIJKLMN&OPQRSTUVWXYZ Ñ', substr(lpad(p_rfc, 13, ' '), i, 1)) - 1) * (14 - i)
    ) % 11 as remainder
    from generate_series(1, 12) i
  ) s;
$$;

comment on function public.rfc_check_digit_ok(text) is
  'Whether an RFC (upper case, no separators) carries the check digit of the SAT (D58). Asked when an RFC is registered, never of the companies that exist.';

revoke all on function public.rfc_check_digit_ok(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- D57 · The address of the company
-- ---------------------------------------------------------------------------
alter table public.companies
  add column address text
    constraint companies_address_length
      check (char_length(address) <= 300 and char_length(btrim(address)) >= 10);

comment on column public.companies.address is
  'Where the company operates (D57), free text. Not its fiscal address: it may change after the approval. Null: not captured yet.';

-- Read by the members of the company (companies_select_own_or_admin) and
-- changed by its client or Gerente (companies_update_own_or_admin). Clients
-- read companies by column since I3.
grant select (address), update (address) on table public.companies to authenticated;

-- Same as T1 (20261206000100_own_business_units.sql), except the RFC also
-- needs a real date and its check digit (D58), and the payload may carry the
-- address of the company (`address`, D57).
create or replace function public.register_company(p_payload jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_profile public.profiles%rowtype;
  v_kind text := p_payload ->> 'kind';
  v_legal_name text := nullif(btrim(p_payload ->> 'legalName'), '');
  v_rfc text := upper(regexp_replace(coalesce(p_payload ->> 'rfc', ''), '[\s-]', '', 'g'));
  v_street text := nullif(btrim(p_payload ->> 'fiscalStreet'), '');
  v_exterior text := nullif(btrim(p_payload ->> 'fiscalExteriorNumber'), '');
  v_interior text := nullif(btrim(p_payload ->> 'fiscalInteriorNumber'), '');
  v_neighborhood text := nullif(btrim(p_payload ->> 'fiscalNeighborhood'), '');
  v_postal_code text := nullif(btrim(p_payload ->> 'fiscalPostalCode'), '');
  v_municipality text := nullif(btrim(p_payload ->> 'fiscalMunicipality'), '');
  v_state text := nullif(btrim(p_payload ->> 'fiscalState'), '');
  v_representative text := nullif(btrim(p_payload ->> 'legalRepresentativeName'), '');
  v_contact_name text;
  v_contact_email text := nullif(lower(btrim(p_payload ->> 'contactEmail')), '');
  v_contact_phone text;
  v_address text := nullif(btrim(p_payload ->> 'address'), '');
  v_unit_names text[];
  v_company_id uuid;
  v_unit_id uuid;
  v_constraint text;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'p_payload must be an object' using errcode = '22023';
  end if;

  -- Lock the caller's profile so two concurrent calls cannot create two companies.
  select * into v_profile from public.profiles where id = v_uid for update;
  if not found then
    raise exception 'profile not found' using errcode = '42501';
  end if;
  if v_profile.role not in ('shipper', 'manager') then
    raise exception 'role % cannot register a company', v_profile.role using errcode = '42501';
  end if;
  if v_profile.company_id is not null then
    raise exception 'user already belongs to a company' using errcode = '42501';
  end if;

  if v_kind is null or v_kind not in ('shipper', 'carrier', 'owner_operator') then
    raise exception 'kind must be shipper, carrier or owner_operator' using errcode = '22023';
  end if;
  if (v_profile.role = 'shipper') <> (v_kind = 'shipper') then
    raise exception 'role % cannot register a % company', v_profile.role, v_kind using errcode = '42501';
  end if;

  if v_legal_name is null or char_length(v_legal_name) > 300 then
    raise exception 'legalName is required' using errcode = '22023';
  end if;
  if v_rfc !~ '^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$'
     or v_rfc in ('XAXX010101000', 'XEXX010101000')
     or not public.rfc_date_ok(v_rfc) then
    raise exception 'invalid rfc' using errcode = '22023';
  end if;
  if not public.rfc_check_digit_ok(v_rfc) then
    raise exception 'invalid rfc check digit' using errcode = '22023', detail = 'rfc_check_digit';
  end if;
  if v_street is null or v_exterior is null or v_neighborhood is null
     or v_postal_code is null or v_municipality is null or v_state is null then
    raise exception 'the fiscal address is incomplete' using errcode = '22023';
  end if;
  if v_postal_code !~ '^[0-9]{5}$' then
    raise exception 'invalid fiscalPostalCode' using errcode = '22023';
  end if;
  if char_length(v_rfc) = 12 and v_representative is null then
    raise exception 'legalRepresentativeName is required for a persona moral' using errcode = '22023';
  end if;
  if v_contact_email is not null
     and (char_length(v_contact_email) > 320 or v_contact_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
    raise exception 'invalid contactEmail' using errcode = '22023';
  end if;
  -- D57: optional here (the builds from before W3 and W4 do not send it); the
  -- registration forms ask for it.
  if v_address is not null and char_length(v_address) not between 10 and 300 then
    raise exception 'invalid address' using errcode = '22023';
  end if;
  -- D19-E1: validated before anything is written.
  v_unit_names := public.registration_business_unit_names(p_payload -> 'businessUnits');
  if v_kind = 'shipper' and cardinality(v_unit_names) > 0 then
    raise exception 'only carrier companies have business units' using errcode = '22023';
  end if;

  -- The contact defaults to the person who registers.
  v_contact_name := coalesce(nullif(btrim(p_payload ->> 'contactName'), ''), v_profile.full_name);
  v_contact_phone := coalesce(
    public.normalize_mx_phone(p_payload ->> 'contactPhone'), v_profile.phone
  );
  if p_payload ->> 'contactPhone' is not null and public.normalize_mx_phone(p_payload ->> 'contactPhone') is null then
    raise exception 'invalid contactPhone' using errcode = '22023';
  end if;

  begin
    insert into public.companies (
      type, legal_name, rfc, contact_name, contact_email, contact_phone,
      fiscal_street, fiscal_exterior_number, fiscal_interior_number, fiscal_neighborhood,
      fiscal_postal_code, fiscal_municipality, fiscal_state, legal_representative_name,
      address, is_owner_operator, created_by
    )
    values (
      case v_kind when 'shipper' then 'shipper' else 'carrier' end::public.company_type,
      v_legal_name, v_rfc, left(v_contact_name, 200), v_contact_email, v_contact_phone,
      v_street, v_exterior, v_interior, v_neighborhood,
      v_postal_code, v_municipality, v_state, v_representative,
      v_address, v_kind = 'owner_operator', v_uid
    )
    returning id into v_company_id;
  exception
    when unique_violation then
      get stacked diagnostics v_constraint = constraint_name;
      if v_constraint = 'companies_rfc_key' then
        -- D50-5: a stable error for a repeated RFC. The code stays 23505 and
        -- the message keeps the constraint name (the builds from before S1
        -- read them); the detail `rfc_taken` is what the apps map to the
        -- field "RFC" from now on.
        raise exception 'rfc already registered (companies_rfc_key)'
          using errcode = '23505', detail = 'rfc_taken';
      end if;
      raise;
  end;

  update public.profiles set company_id = v_company_id where id = v_uid;

  if v_kind <> 'shipper' then
    -- The internal business unit the companies trigger just created.
    select b.id into v_unit_id
    from public.business_units b
    where b.company_id = v_company_id and b.archived_at is null;
    if cardinality(v_unit_names) > 0 then
      -- The first registered unit absorbs it; the rest are new rows.
      update public.business_units
      set name = v_unit_names[1], is_default = false
      where id = v_unit_id;
      insert into public.business_units (company_id, name, created_by)
      select v_company_id, u.name, v_uid
      from unnest(v_unit_names[2:]) with ordinality u (name, n)
      order by u.n;
    end if;
  end if;

  if v_kind = 'owner_operator' then
    insert into public.operators (company_id, business_unit_id, profile_id, full_name, email, phone)
    values (
      v_company_id, v_unit_id, v_uid,
      left(coalesce(v_profile.full_name, v_contact_name, v_legal_name), 200),
      (select lower(u.email) from auth.users u where u.id = v_uid and u.email !~ '@tel\.transport\.invalid$'),
      v_profile.phone
    );
  end if;

  return v_company_id;
end;
$$;
revoke all on function public.register_company(jsonb) from public, anon;
grant execute on function public.register_company(jsonb) to authenticated;

-- Same as G1a (20261026000100_manager_role_functions.sql), except the RFC
-- follows the rules of register_company (D58).
create or replace function public.create_company(p_legal_name text, p_rfc text, p_contact_name text default null, p_contact_email text default null, p_contact_phone text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_profile public.profiles%rowtype;
  v_rfc text := upper(btrim(p_rfc));
  v_company_id uuid;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  -- Lock the caller's profile so two concurrent calls cannot create two companies.
  select * into v_profile from public.profiles where id = v_uid for update;
  if not found then
    raise exception 'profile not found' using errcode = '42501';
  end if;

  if v_profile.role not in ('shipper', 'manager') then
    raise exception 'role % cannot create a company', v_profile.role using errcode = '42501';
  end if;

  if v_profile.company_id is not null then
    raise exception 'user already belongs to a company' using errcode = '42501';
  end if;

  -- The shape is checked by the table (companies_rfc_format), as before.
  if v_rfc ~ '^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$' then
    if v_rfc in ('XAXX010101000', 'XEXX010101000') or not public.rfc_date_ok(v_rfc) then
      raise exception 'invalid rfc' using errcode = '22023';
    end if;
    if not public.rfc_check_digit_ok(v_rfc) then
      raise exception 'invalid rfc check digit' using errcode = '22023', detail = 'rfc_check_digit';
    end if;
  end if;

  insert into public.companies (type, legal_name, rfc, contact_name, contact_email, contact_phone, created_by)
  values (
    case v_profile.role when 'shipper' then 'shipper' else 'carrier' end::public.company_type,
    btrim(p_legal_name),
    v_rfc,
    nullif(btrim(p_contact_name), ''),
    nullif(btrim(p_contact_email), ''),
    nullif(btrim(p_contact_phone), ''),
    v_uid
  )
  returning id into v_company_id;

  update public.profiles set company_id = v_company_id where id = v_uid;

  return v_company_id;
end;
$$;
revoke all on function public.create_company(text, text, text, text, text) from public, anon;
grant execute on function public.create_company(text, text, text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- D16-E4 · The QR of the INE
-- ---------------------------------------------------------------------------

-- Whether a URL is a page of the INE: https, the host ine.mx or a subdomain,
-- no user and no port. Postgres has no URL parser, so this accepts one shape
-- only, anchored at both ends: the authority is made of host characters and
-- ends at the first slash, so `@`, `:`, `\`, a look-alike host or a line break
-- cannot hide in it. The apps parse with `new URL` (normalizeIneQrUrl in
-- packages/shared/src/ine-qr.ts) and send the canonical form; the tests of
-- both share the same cases.
create function public.is_ine_url(p_url text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    char_length(p_url) <= 2000
    and p_url ~ '^https://([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)*ine\.mx/[A-Za-z0-9._~:/?#@!$&''()*+,;=%\[\]-]*$',
    false
  );
$$;

revoke all on function public.is_ine_url(text) from public, anon, authenticated;

alter table public.documents
  add column ine_qr_url text
    constraint documents_ine_qr_url_is_ine check (ine_qr_url is null or public.is_ine_url(ine_qr_url));

comment on column public.documents.ine_qr_url is
  'Page of the INE the small QR on the back of the credential opens (D16-E4). Only on official ids; set by attach_ine_qr. The admin opens it when reviewing; it approves nothing.';

-- The QR of an official id waiting for review: from whoever uploaded it (while
-- they can still submit that document) or the Gerente of the company. The
-- same error for a document that does not exist and one that is not theirs.
create function public.attach_ine_qr(p_document_id uuid, p_url text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_role public.user_role := public.auth_role();
  v_document public.documents%rowtype;
  v_code text;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  select * into v_document from public.documents
  where id = p_document_id and company_id = public.auth_company_id()
  for update;
  if not found or not coalesce(
    case v_role
      when 'manager' then true
      when 'shipper' then v_document.submitted_by = v_uid
      when 'coordinator' then v_document.submitted_by = v_uid
        and public.coordinator_runs_document_owner(v_document.owner_type, v_document.owner_id)
      when 'operator' then v_document.submitted_by = v_uid
        and v_document.owner_type = 'operator' and v_document.owner_id = public.auth_operator_id()
      else false
    end, false) then
    raise exception 'document not found' using errcode = '42501';
  end if;

  select r.code into v_code from public.document_requirements r where r.id = v_document.requirement_id;
  if v_code not in ('legal_representative_id', 'operator_official_id') then
    raise exception 'only an official id has the QR of the INE' using errcode = '22023';
  end if;
  -- A reviewed document keeps what the admin saw.
  if v_document.status <> 'pending_review' or v_document.archived_at is not null then
    raise exception 'document is not pending review' using errcode = '55000';
  end if;
  if not public.is_ine_url(p_url) then
    raise exception 'not a page of the INE' using errcode = '22023', detail = 'ine_url';
  end if;

  update public.documents set ine_qr_url = p_url where id = v_document.id;
end;
$$;

comment on function public.attach_ine_qr(uuid, text) is
  'Saves the page the QR of an INE opens (D16-E4) on an official id waiting for review: its uploader or the Gerente of the company, only https://ine.mx/ or a subdomain.';

revoke all on function public.attach_ine_qr(uuid, text) from public, anon;
grant execute on function public.attach_ine_qr(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- D58 · The public lists of the SAT (69-B and "no localizados")
--
-- import-sat-lists loads each file under an import: nobody reads the rows of
-- a running import until finish_sat_list_import_service marks it completed
-- and deletes the previous ones. A download that fails or a file whose format
-- changed leaves the list as it was and its import as failed, with the
-- reason. Service role only; the admin reads per company.
-- ---------------------------------------------------------------------------
create table public.sat_list_imports (
  id uuid primary key default gen_random_uuid(),
  list text not null constraint sat_list_imports_list_check check (list in ('69b', 'not_located')),
  status text not null default 'running'
    constraint sat_list_imports_status_check check (status in ('running', 'completed', 'failed')),
  -- The date the SAT puts on the list (its header, or when the file changed).
  list_date date,
  row_count integer not null default 0 constraint sat_list_imports_row_count_range check (row_count >= 0),
  -- Rows of the file without a readable RFC.
  skipped_count integer not null default 0 constraint sat_list_imports_skipped_range check (skipped_count >= 0),
  -- Why it failed: a code of import-sat-lists, never the content of the file.
  error text constraint sat_list_imports_error_length check (char_length(error) <= 200),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  constraint sat_list_imports_finished check ((status = 'running') = (finished_at is null))
);

comment on table public.sat_list_imports is
  'Each load of a public list of the SAT (W1, D58) and how it ended. Service role only, through the *_sat_list_import_service RPCs.';

create index sat_list_imports_completed_idx on public.sat_list_imports (list, finished_at desc)
  where status = 'completed';

create table public.sat_listed_taxpayers (
  import_id uuid not null references public.sat_list_imports (id) on delete cascade,
  rfc text not null
    constraint sat_listed_taxpayers_rfc_format check (rfc ~ '^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$'),
  list text not null constraint sat_listed_taxpayers_list_check check (list in ('69b', 'not_located')),
  -- 69-B: the situation of the taxpayer. `other`: one this version does not know.
  status text not null constraint sat_listed_taxpayers_status_check
    check (status in ('presumed', 'definitive', 'cleared', 'favorable_ruling', 'not_located', 'other')),
  published_on date,
  primary key (import_id, rfc)
);

comment on table public.sat_listed_taxpayers is
  'Taxpayers on the public lists of the SAT (W1, D58): RFC, list, situation and date only, no names. Service role writes; the admin reads through admin_company_sat_listings.';

alter table public.sat_list_imports enable row level security;
alter table public.sat_listed_taxpayers enable row level security;
revoke all on table public.sat_list_imports from public, anon, authenticated, service_role;
revoke all on table public.sat_listed_taxpayers from public, anon, authenticated, service_role;

-- Starts an import. One at a time per list: one left running (its function
-- died) is closed as abandoned.
create function public.begin_sat_list_import_service(p_list text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_list is null or p_list not in ('69b', 'not_located') then
    raise exception 'unknown list' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('sat_list_import:' || p_list, 0));
  -- First the import (it waits for a batch in progress), then its rows.
  with abandoned as (
    update public.sat_list_imports
    set status = 'failed', error = 'abandoned', finished_at = now()
    where list = p_list and status = 'running'
    returning id
  )
  select a.id into v_id from abandoned a;
  if v_id is not null then
    delete from public.sat_listed_taxpayers where import_id = v_id;
  end if;
  insert into public.sat_list_imports (list) values (p_list) returning id into v_id;
  return v_id;
end;
$$;

-- Adds a batch: [{"rfc", "status", "publishedOn"}]. The last row of an RFC wins.
create function public.add_sat_list_rows_service(p_import_id uuid, p_rows jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_import public.sat_list_imports%rowtype;
  v_count integer;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 5000 then
    raise exception 'p_rows must be an array of at most 5000 rows' using errcode = '22023';
  end if;
  select * into v_import from public.sat_list_imports where id = p_import_id for share;
  if not found or v_import.status <> 'running' then
    raise exception 'the import is not running' using errcode = '55000';
  end if;
  insert into public.sat_listed_taxpayers (import_id, rfc, list, status, published_on)
  select distinct on (r.value ->> 'rfc')
         v_import.id, r.value ->> 'rfc', v_import.list, r.value ->> 'status', (r.value ->> 'publishedOn')::date
  from jsonb_array_elements(p_rows) with ordinality r (value, n)
  order by r.value ->> 'rfc', r.n desc
  on conflict (import_id, rfc) do update
    set status = excluded.status, published_on = excluded.published_on;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Ends an import. With p_error it failed: its rows go and the list stays as
-- it was. Otherwise it becomes the list, unless it is empty or lost more than
-- half of the previous one (a cut or changed file). Returns how it ended.
create function public.finish_sat_list_import_service(
  p_import_id uuid,
  p_list_date date default null,
  p_skipped_count integer default 0,
  p_error text default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_import public.sat_list_imports%rowtype;
  v_error text := left(nullif(btrim(p_error), ''), 200);
  v_count integer;
  v_previous integer;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  select * into v_import from public.sat_list_imports where id = p_import_id for update;
  if not found or v_import.status <> 'running' then
    raise exception 'the import is not running' using errcode = '55000';
  end if;
  select count(*) into v_count from public.sat_listed_taxpayers where import_id = v_import.id;
  if v_error is null then
    select i.row_count into v_previous
    from public.sat_list_imports i
    where i.list = v_import.list and i.status = 'completed'
    order by i.finished_at desc
    limit 1;
    if v_count = 0 or v_count * 2 < coalesce(v_previous, 0) then
      v_error := 'too_few_rows';
    end if;
  end if;

  if v_error is not null then
    delete from public.sat_listed_taxpayers where import_id = v_import.id;
  else
    delete from public.sat_listed_taxpayers where list = v_import.list and import_id <> v_import.id;
  end if;
  update public.sat_list_imports
  set status = case when v_error is null then 'completed' else 'failed' end,
      error = v_error,
      list_date = p_list_date,
      row_count = v_count,
      skipped_count = greatest(coalesce(p_skipped_count, 0), 0),
      finished_at = clock_timestamp()
  where id = v_import.id;
  return case when v_error is null then 'completed' else 'failed' end;
end;
$$;

revoke all on function public.begin_sat_list_import_service(text) from public, anon, authenticated;
revoke all on function public.add_sat_list_rows_service(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.finish_sat_list_import_service(uuid, date, integer, text) from public, anon, authenticated;
grant execute on function public.begin_sat_list_import_service(text) to service_role;
grant execute on function public.add_sat_list_rows_service(uuid, jsonb) to service_role;
grant execute on function public.finish_sat_list_import_service(uuid, date, integer, text) to service_role;

-- What the detail of a company shows to the admin: one row per list, whether
-- its RFC is on it and the date of the list (null: never loaded). It blocks
-- nothing: the admin decides.
create function public.admin_company_sat_listings(p_company_id uuid)
returns table (
  list text,
  listed boolean,
  status text,
  published_on date,
  list_date date,
  imported_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_rfc text;
begin
  if not public.is_admin() then
    raise exception 'only admins can read the SAT lists' using errcode = '42501';
  end if;
  select c.rfc into v_rfc from public.companies c where c.id = p_company_id;
  if not found then
    raise exception 'company not found' using errcode = '22023';
  end if;
  return query
  select l.list, t.rfc is not null, t.status, t.published_on, i.list_date, i.finished_at
  from (values ('69b', 1), ('not_located', 2)) l (list, n)
  left join lateral (
    select s.id, s.list_date, s.finished_at
    from public.sat_list_imports s
    where s.list = l.list and s.status = 'completed'
    order by s.finished_at desc
    limit 1
  ) i on true
  left join public.sat_listed_taxpayers t on t.import_id = i.id and t.rfc = v_rfc
  order by l.n;
end;
$$;

comment on function public.admin_company_sat_listings(uuid) is
  'Admin: whether the RFC of a company is on each public list of the SAT (69-B, no localizados) and the date of the list (D58).';

revoke all on function public.admin_company_sat_listings(uuid) from public, anon;
grant execute on function public.admin_company_sat_listings(uuid) to authenticated;

-- Same as T5 (20261207000100_route_deviation.sql), plus import-sat-lists.
create or replace function public.rate_limit_policy(
  p_bucket text,
  out scope text,
  out max_hits integer,
  out window_seconds integer
)
language sql
immutable
set search_path = ''
as $$
  select v.scope, v.max_hits, v.window_seconds
  from (values
    -- B08: each call can spend up to 2 x top N Google Routes requests.
    ('recommendations', 'user', 30, 60),
    -- B09: pg_cron calls it once a minute; the margin covers manual runs.
    ('dispatch-notifications', 'service', 10, 60),
    -- F12: client RPCs, per user and minute.
    ('send_message', 'rpc', 60, 60),
    ('report_incident', 'rpc', 20, 60),
    ('add_trip_evidence', 'rpc', 120, 60),
    ('create_load', 'rpc', 30, 60),
    ('offers', 'rpc', 60, 60),
    ('record_trip_locations', 'rpc', 120, 60),
    -- G1b: invitation links. Inviting is manual; this stops a script from
    -- minting links in bulk.
    ('create_invitation', 'rpc', 20, 60),
    -- G7: a person shares a handful of links; this only stops scripts.
    ('create_share_link', 'rpc', 30, 60),
    -- G2: redeeming a link (Edge Function), per IP and per token, 10 minutes.
    ('redeem-invitation-ip', 'service', 20, 600),
    ('redeem-invitation-token', 'service', 5, 600),
    -- G6: Edge Function shared-document-url, per user and minute.
    ('shared_document_url', 'user', 30, 60),
    -- H2: opening a trip link; a person opens it a few times a day.
    ('open_trip_operator_link', 'rpc', 30, 60),
    -- I5: Edge Functions validate-carrier-cfdi and issue-client-cfdi.
    ('freight_invoice_upload', 'user', 20, 60),
    -- P5: each change request starts the pipeline agents (model and sandbox
    -- time); a person files a few a day.
    ('create_pipeline_request', 'rpc', 10, 3600),
    -- T5: Edge Function trip-route-path, per user and minute. Each call asks
    -- Google Routes at most once, and only every 10 minutes per trip.
    ('trip_route_path', 'user', 20, 60),
    -- W1: pg_cron calls import-sat-lists once a day per list; the margin
    -- covers manual runs.
    ('import-sat-lists', 'service', 10, 3600)
  ) as v(bucket, scope, max_hits, window_seconds)
  where v.bucket = p_bucket;
$$;
revoke all on function public.rate_limit_policy(text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Cron: asks import-sat-lists for each list, once a day. It uses the Vault
-- secrets of the notification dispatcher (docs/release.md): the address of the
-- functions, with the name of this one, and the same shared secret. Without
-- them it does nothing. One call per list, so each has its own CPU budget.
-- ---------------------------------------------------------------------------
create function public.invoke_sat_list_imports()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
  v_list text;
  v_calls integer := 0;
begin
  select s.decrypted_secret into v_url from vault.decrypted_secrets s where s.name = 'notifications_dispatch_url';
  select s.decrypted_secret into v_secret from vault.decrypted_secrets s where s.name = 'notifications_dispatch_secret';
  if coalesce(v_secret, '') = '' or coalesce(v_url, '') !~ '/dispatch-notifications/?$' then
    return 0;
  end if;
  v_url := regexp_replace(v_url, '/dispatch-notifications/?$', '/import-sat-lists');
  foreach v_list in array array['69b', 'not_located'] loop
    perform net.http_post(
      url := v_url,
      body := jsonb_build_object('list', v_list),
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-dispatch-secret', v_secret),
      timeout_milliseconds := 120000
    );
    v_calls := v_calls + 1;
  end loop;
  return v_calls;
end;
$$;

revoke all on function public.invoke_sat_list_imports() from public, anon, authenticated, service_role;

-- 03:20 in Mexico City.
select cron.schedule('import-sat-lists', '20 9 * * *', 'select public.invoke_sat_list_imports()');
