-- T1 · Each company registers its own business units (D19-E1; plan-ajustes.md §2, T1).
--   The default "Principal" business unit is no longer something the company
--   sees. A carrier company that has not registered a business unit keeps one
--   INTERNAL unit (business_units.is_default), which the screens never show
--   by name: its fleet, negotiations and trips still need a business unit
--   (D19 and its RLS do not change).
--
--   * register_company takes an optional list of names (`businessUnits`) and
--     creates them in the same transaction.
--   * The first business unit the company registers ABSORBS the internal
--     one: the internal row itself takes the new name and stops being
--     internal. Nothing is moved and no id changes, so every unit, operator,
--     negotiation, trip, invitation and link that pointed to it stays valid.
--   * An internal unit is always alone and has no coordinators (it opens
--     nothing to a Coordinador). Two triggers keep that for every path, RPC
--     or not: a second active unit, a new name or a coordinator turn the
--     internal unit into a regular one, visible in "Mi empresa".
--   * Backfill: a "Principal" nobody renamed, alone in its company and with
--     no coordinators, becomes internal. Every other unit stays as it is: no
--     company, unit, operator, negotiation or trip changes its business unit.
--
--   Lock order: unchanged. create_business_unit locks the company's internal
--   unit (one row) before it writes it; nothing else is locked with it.

-- ---------------------------------------------------------------------------
-- business_units.is_default
-- ---------------------------------------------------------------------------
alter table public.business_units add column is_default boolean not null default false;

comment on column public.business_units.is_default is
  'The internal unit of a company that has registered none (D19-E1): never shown by name, always alone and without coordinators. The first registered unit absorbs it.';

-- The backfill, as a function so pgTAP runs the very same statement
-- (76_own_business_units): the "Principal" units nobody renamed that are the
-- only unit their company ever had (archived ones count) and have no
-- coordinators become internal. Units with any other name, companies with
-- more than one unit and units a coordinator runs are left exactly as they
-- are, so no Coordinador gains or loses anything. Only is_default changes:
-- no unit, operator, negotiation or trip moves. Idempotent. Internal: it is
-- called once, below, and nobody can execute it.
create function public.business_units_mark_internal()
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_count integer;
begin
  update public.business_units b
  set is_default = true
  where not b.is_default
    and b.name = 'Principal'
    and b.archived_at is null
    and not exists (
      select 1 from public.business_units o where o.company_id = b.company_id and o.id <> b.id
    )
    and not exists (
      select 1 from public.business_unit_coordinators bc where bc.business_unit_id = b.id
    );
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.business_units_mark_internal() from public, anon, authenticated, service_role;

-- Without firing the row triggers (updated_at): nothing else changes.
alter table public.business_units disable trigger user;
select public.business_units_mark_internal();
alter table public.business_units enable trigger user;

-- At most one internal unit per company.
create unique index business_units_company_default_key
  on public.business_units (company_id)
  where is_default and archived_at is null;

-- ---------------------------------------------------------------------------
-- An internal unit is alone, unnamed and without coordinators
-- ---------------------------------------------------------------------------

-- Security definer: it updates the company's other rows, which the callers
-- (RPCs, the service role, the seed) may not own. It reads and writes only
-- the company of the row being written.
create function public.business_units_keep_internal_alone()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.archived_at is null then
      if new.is_default then
        -- A company that already has a business unit gets no internal one.
        if exists (
          select 1 from public.business_units b
          where b.company_id = new.company_id and b.archived_at is null
        ) then
          new.is_default := false;
        end if;
      else
        -- A second active unit: the internal one becomes a regular unit.
        update public.business_units b
        set is_default = false
        where b.company_id = new.company_id and b.is_default;
      end if;
    end if;
    return new;
  end if;

  -- UPDATE. Only an active unit that is alone in its company and has no
  -- coordinators can be (or become) internal.
  if new.is_default and not old.is_default and (
    new.archived_at is not null
    or exists (
      select 1 from public.business_units b
      where b.company_id = new.company_id and b.id <> new.id and b.archived_at is null
    )
    or exists (
      select 1 from public.business_unit_coordinators bc where bc.business_unit_id = new.id
    )
  ) then
    raise exception 'only a business unit that is alone and has no coordinators can be internal'
      using errcode = '55000';
  end if;
  -- A unit somebody named is theirs.
  if new.name is distinct from old.name then
    new.is_default := false;
  end if;
  return new;
end;
$$;

revoke all on function public.business_units_keep_internal_alone() from public, anon, authenticated;

create trigger business_units_keep_internal_alone
before insert or update on public.business_units
for each row execute function public.business_units_keep_internal_alone();

-- A coordinator runs only registered units: assigning one to the internal
-- unit turns it into a regular unit, listed in "Mi empresa" with its
-- coordinator. So the internal unit never gives a Coordinador anything the
-- Gerente does not see assigned. set_coordinator_units (below) does it itself
-- before it locks the units; this trigger covers every other path (accepting
-- an invitation, which holds no shared lock on the unit; the service role).
create function public.business_unit_coordinators_register_unit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.business_units b
  set is_default = false
  where b.id = new.business_unit_id and b.is_default;
  return null;
end;
$$;

revoke all on function public.business_unit_coordinators_register_unit() from public, anon, authenticated;

create trigger business_unit_coordinators_register_unit
after insert on public.business_unit_coordinators
for each row execute function public.business_unit_coordinators_register_unit();

-- ---------------------------------------------------------------------------
-- RPC: the business units a coordinator runs
-- ---------------------------------------------------------------------------

-- Same as G4 (20261031000000_manager_company.sql), except an internal unit
-- among the chosen ones becomes a regular unit HERE, before the shared locks:
-- the trigger above would otherwise upgrade a shared lock on that row, and
-- two calls giving two coordinators the same internal unit would deadlock.
-- This way the second call waits for the first on the unit's row and then
-- finds it already regular. Lock order: the profile, then the business units
-- (unchanged); a company has at most one internal unit, so this takes one row.
create or replace function public.set_coordinator_units(p_profile_id uuid, p_unit_ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_company_id uuid := public.require_manager_company_id();
  v_units uuid[];
  v_locked integer;
begin
  select coalesce(array_agg(distinct u order by u), '{}') into v_units
  from unnest(p_unit_ids) u where u is not null;
  if cardinality(v_units) = 0 then
    raise exception 'at least one business unit is required' using errcode = '22023';
  end if;

  -- The profile, then the business units (as accept_coordinator_invitation).
  perform 1 from public.profiles p
  where p.id = p_profile_id and p.company_id = v_company_id and p.role = 'coordinator'
  for update;
  if not found then
    raise exception 'coordinator not found' using errcode = '42501';
  end if;
  -- D19-E1: a coordinator runs only registered units.
  update public.business_units b
  set is_default = false
  where b.id = any (v_units) and b.company_id = v_company_id and b.is_default and b.archived_at is null;
  with locked as (
    select b.id from public.business_units b
    where b.id = any (v_units) and b.company_id = v_company_id and b.archived_at is null
    order by b.id
    for share
  )
  select count(*) into v_locked from locked;
  if v_locked <> cardinality(v_units) then
    raise exception 'business unit not found' using errcode = '42501';
  end if;

  delete from public.business_unit_coordinators bc
  where bc.profile_id = p_profile_id and not (bc.business_unit_id = any (v_units));
  insert into public.business_unit_coordinators (business_unit_id, company_id, profile_id, created_by)
  select u, v_company_id, p_profile_id, (select auth.uid())
  from unnest(v_units) u
  on conflict (business_unit_id, profile_id) do nothing;
end;
$$;

revoke all on function public.set_coordinator_units(uuid, uuid[]) from public, anon;
grant execute on function public.set_coordinator_units(uuid, uuid[]) to authenticated;

-- ---------------------------------------------------------------------------
-- New carrier companies start with the internal unit
-- ---------------------------------------------------------------------------

-- Same as G1a.2 (20261026020000_business_units.sql), except the unit it
-- creates is the internal one (is_default). The name is kept for the rows
-- and the builds that still read it; no screen shows it.
create or replace function public.companies_create_default_business_unit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.business_units (company_id, name, created_by, is_default)
  values (new.id, 'Principal', new.created_by, true);
  return null;
end;
$$;

revoke all on function public.companies_create_default_business_unit() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- RPC: create a business unit
-- ---------------------------------------------------------------------------

-- Same as G4 (20261031000000_manager_company.sql), except the first business
-- unit of a company absorbs its internal one: the internal row takes the new
-- name and stops being internal, and its id is returned. Everything that was
-- in the internal unit is therefore in the new one, and the internal unit no
-- longer exists. Two concurrent calls serialize on that row: the second one
-- finds no internal unit left and inserts its own.
create or replace function public.create_business_unit(p_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_company_id uuid := public.require_manager_company_id();
  v_name text := public.business_unit_name(p_name);
  v_id uuid;
begin
  select b.id into v_id
  from public.business_units b
  where b.company_id = v_company_id and b.is_default and b.archived_at is null
  for update;
  if found then
    update public.business_units
    set name = v_name, is_default = false, created_by = (select auth.uid())
    where id = v_id;
    return v_id;
  end if;

  insert into public.business_units (company_id, name, created_by)
  values (v_company_id, v_name, (select auth.uid()))
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.create_business_unit(text) from public, anon;
grant execute on function public.create_business_unit(text) to authenticated;

-- ---------------------------------------------------------------------------
-- RPC: register_company with the company's business units
-- ---------------------------------------------------------------------------

-- The names of `businessUnits`, validated: a list of at most 10 names of 1
-- to 80 characters (business_unit_name), all different without regard to
-- case or surrounding spaces. Null or an empty list: none.
create function public.registration_business_unit_names(p_units jsonb)
returns text[]
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_names text[] := '{}';
  v_item jsonb;
  v_name text;
begin
  if p_units is null or jsonb_typeof(p_units) = 'null' then
    return v_names;
  end if;
  if jsonb_typeof(p_units) <> 'array' then
    raise exception 'businessUnits must be a list of names' using errcode = '22023';
  end if;
  if jsonb_array_length(p_units) > 10 then
    raise exception 'at most 10 business units can be registered at once' using errcode = '22023';
  end if;
  for v_item in select value from jsonb_array_elements(p_units)
  loop
    if jsonb_typeof(v_item) <> 'string' then
      raise exception 'business unit name must be 1 to 80 characters' using errcode = '22023';
    end if;
    v_name := public.business_unit_name(v_item #>> '{}');
    if lower(v_name) = any (select lower(n) from unnest(v_names) n) then
      raise exception 'business unit names must be different' using errcode = '22023';
    end if;
    v_names := v_names || v_name;
  end loop;
  return v_names;
end;
$$;

revoke all on function public.registration_business_unit_names(jsonb) from public, anon, authenticated;

-- Same as S1 (20261119000100_access_base.sql), except a carrier company
-- (empresa or hombre-camión) may come with its business units
-- (`businessUnits`, D19-E1): the first one absorbs the internal unit the
-- companies trigger just created and the rest are inserted, in the same
-- transaction. Without them the company keeps the internal unit. A client
-- company that sends business units is refused. The hombre-camión's operator
-- row goes to the first unit.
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
     or substring(v_rfc from '[0-9]{6}') !~ '^[0-9]{2}(0[1-9]|1[0-2])(0[1-9]|[12][0-9]|3[01])$' then
    raise exception 'invalid rfc' using errcode = '22023';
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
      is_owner_operator, created_by
    )
    values (
      case v_kind when 'shipper' then 'shipper' else 'carrier' end::public.company_type,
      v_legal_name, v_rfc, left(v_contact_name, 200), v_contact_email, v_contact_phone,
      v_street, v_exterior, v_interior, v_neighborhood,
      v_postal_code, v_municipality, v_state, v_representative,
      v_kind = 'owner_operator', v_uid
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
