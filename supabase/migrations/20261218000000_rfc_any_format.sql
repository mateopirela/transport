-- W7 · The RFC in any format (D58-E1, docs/plan-ola-w.md §3).
--
-- Mateo (2026-12-14): there is no paid validation of the RFC. A company
-- registers with the RFC it types, in any format, and the Fulmis team reviews
-- it by hand; the admin's detail of the company warns when it does not have
-- the shape of the SAT (packages/shared/src/rfc.ts, rfcReviewIssue).
--
--   * register_company and create_company only normalize the RFC (trim,
--     upper case, no spaces or hyphens), require it and cap it at 30
--     characters. Shape, date, generic RFCs and check digit are no longer
--     refused. The RFC stays unique (companies_rfc_key, detail `rfc_taken`).
--   * companies_rfc_format goes; companies_rfc_normalized keeps the column
--     normalized and short.
--   * companies.taxpayer_type: persona moral or física. Until now it was read
--     from the length of the RFC (12 moral, 13 física), which says nothing of
--     an RFC in another format. The person type chosen in the form wins
--     (payload `personType`); without it (a build from before W7, create_company,
--     an insert of the seed) it is read from the length as before. The
--     companies that exist get it from their RFC, so nothing changes for them.
--     company_missing_fields, company_missing_requirements and submit_document
--     read the column.
--   * Strict as before: the RFCs of the CFDI (freight_invoices), the setting
--     fulmis.rfc and the SAT lists. They come from real tax documents.
--
-- rfc_date_ok and rfc_check_digit_ok stay: no function calls them any more,
-- but dropping them gains nothing and the pgTAP of their cases still runs.

-- ---------------------------------------------------------------------------
-- The person type of the company
-- ---------------------------------------------------------------------------
alter table public.companies add column taxpayer_type public.taxpayer_type;

update public.companies set taxpayer_type = public.taxpayer_type_for_rfc(rfc);

alter table public.companies alter column taxpayer_type set not null;

comment on column public.companies.taxpayer_type is
  'Persona moral or física (W7, D58-E1): what the registration form chose, or what the length of the RFC tells (12 moral, else física) when nothing was chosen. Decides the legal representative and the company documents that apply.';

-- An insert that does not say it (create_company, the seed, the tests) gets
-- it from the RFC, as taxpayer_type_for_rfc always did.
create function public.companies_default_taxpayer_type()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.taxpayer_type := coalesce(new.taxpayer_type, public.taxpayer_type_for_rfc(new.rfc));
  return new;
end;
$$;

revoke all on function public.companies_default_taxpayer_type() from public, anon, authenticated;

create trigger companies_default_taxpayer_type
  before insert on public.companies
  for each row execute function public.companies_default_taxpayer_type();

-- Members read it with the rest of their company (companies_select_own_or_admin).
-- Nobody but the registration writes it.
grant select (taxpayer_type) on table public.companies to authenticated;

-- ---------------------------------------------------------------------------
-- The RFC: any format, normalized
-- ---------------------------------------------------------------------------
alter table public.companies drop constraint companies_rfc_format;

-- What register_company leaves: upper case, without spaces or hyphens, 1 to
-- 30 characters. Every RFC that exists has the shape of the SAT, so it holds.
alter table public.companies
  add constraint companies_rfc_normalized
    check (char_length(rfc) between 1 and 30 and rfc = upper(rfc) and rfc !~ '[[:space:]-]');

comment on column public.companies.rfc is
  'RFC as the company typed it, normalized (upper case, no spaces or hyphens), any format (D58-E1): the Fulmis team reviews it. Unique.';

-- Same as W1 (20261210000000_identity_base.sql), except the RFC is accepted
-- in any format (only normalized, required and at most 30 characters) and the
-- payload may say the person type (`personType`, W7): it decides the legal
-- representative and is stored in companies.taxpayer_type.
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
  v_rfc text := upper(regexp_replace(coalesce(p_payload ->> 'rfc', ''), '[[:space:]-]', '', 'g'));
  v_person_type text := p_payload ->> 'personType';
  v_taxpayer_type public.taxpayer_type;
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
  -- D58-E1: any format; the Fulmis team reviews it.
  if char_length(v_rfc) not between 1 and 30 then
    raise exception 'invalid rfc' using errcode = '22023';
  end if;
  if v_person_type is not null and v_person_type not in ('moral', 'fisica') then
    raise exception 'personType must be moral or fisica' using errcode = '22023';
  end if;
  -- The builds from before W7 do not send it: their RFC has the shape of the
  -- SAT, so its length tells.
  v_taxpayer_type := coalesce(v_person_type::public.taxpayer_type, public.taxpayer_type_for_rfc(v_rfc));
  if v_street is null or v_exterior is null or v_neighborhood is null
     or v_postal_code is null or v_municipality is null or v_state is null then
    raise exception 'the fiscal address is incomplete' using errcode = '22023';
  end if;
  if v_postal_code !~ '^[0-9]{5}$' then
    raise exception 'invalid fiscalPostalCode' using errcode = '22023';
  end if;
  if v_taxpayer_type = 'moral' and v_representative is null then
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
      type, legal_name, rfc, taxpayer_type, contact_name, contact_email, contact_phone,
      fiscal_street, fiscal_exterior_number, fiscal_interior_number, fiscal_neighborhood,
      fiscal_postal_code, fiscal_municipality, fiscal_state, legal_representative_name,
      address, is_owner_operator, created_by
    )
    values (
      case v_kind when 'shipper' then 'shipper' else 'carrier' end::public.company_type,
      v_legal_name, v_rfc, v_taxpayer_type, left(v_contact_name, 200), v_contact_email, v_contact_phone,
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

-- Same as W1 (20261210000000_identity_base.sql), except the RFC is accepted
-- in any format, normalized as register_company does. The person type comes
-- from its length (companies_default_taxpayer_type).
create or replace function public.create_company(p_legal_name text, p_rfc text, p_contact_name text default null, p_contact_email text default null, p_contact_phone text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_profile public.profiles%rowtype;
  v_rfc text := upper(regexp_replace(coalesce(p_rfc, ''), '[[:space:]-]', '', 'g'));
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

  -- D58-E1: any format; the Fulmis team reviews it.
  if char_length(v_rfc) not between 1 and 30 then
    raise exception 'invalid rfc' using errcode = '22023';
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
-- The person type decides, not the length of the RFC
-- ---------------------------------------------------------------------------

-- Same as 20261028000000_registration.sql, except a persona moral is read
-- from companies.taxpayer_type.
create or replace function public.company_missing_fields(p_company_id uuid)
returns text[]
language sql
stable
set search_path = ''
as $$
  select array_remove(array[
    case when nullif(btrim(c.fiscal_street), '') is null then 'fiscal_street' end,
    case when nullif(btrim(c.fiscal_exterior_number), '') is null then 'fiscal_exterior_number' end,
    case when nullif(btrim(c.fiscal_neighborhood), '') is null then 'fiscal_neighborhood' end,
    case when c.fiscal_postal_code is null then 'fiscal_postal_code' end,
    case when nullif(btrim(c.fiscal_municipality), '') is null then 'fiscal_municipality' end,
    case when c.fiscal_state is null then 'fiscal_state' end,
    case when c.taxpayer_type = 'moral' and nullif(btrim(c.legal_representative_name), '') is null
         then 'legal_representative_name' end
  ], null)
  from public.companies c
  where c.id = p_company_id;
$$;

-- Same as 20261027010100_d16_document_requirements.sql, except the taxpayer
-- type is read from companies.taxpayer_type.
create or replace function public.company_missing_requirements(p_company_id uuid)
returns setof public.document_requirements
language sql
stable
set search_path = ''
as $$
  select r.*
  from public.document_requirements r
  join public.companies c on c.id = p_company_id
  where r.owner_type = 'company'
    and r.is_required
    and r.archived_at is null
    and (r.company_type is null or r.company_type = c.type)
    and not (c.type = any (r.optional_for))
    and (r.taxpayer_type is null or r.taxpayer_type = c.taxpayer_type)
    and not exists (
      select 1
      from public.documents d
      where d.requirement_id = r.id
        and d.owner_type = 'company'
        and d.owner_id = c.id
        and d.status = 'approved'
        and d.archived_at is null
        and (not r.requires_expiry or d.expires_at is not null)
        and (d.expires_at is null or d.expires_at > now())
    )
  order by r.sort_order, r.code;
$$;

-- Same as 20261112230000_onboarding_documents.sql, except the taxpayer type
-- is read from companies.taxpayer_type.
create or replace function public.submit_document(p_requirement_id uuid, p_owner_type public.document_owner_type, p_owner_id uuid, p_storage_path text, p_file_name text default null, p_expires_at timestamptz default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_role public.user_role := public.auth_role();
  v_company public.companies%rowtype;
  v_requirement public.document_requirements%rowtype;
  v_object storage.objects%rowtype;
  v_document_id uuid;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if v_role is null or v_role not in ('shipper', 'manager', 'coordinator', 'operator') then
    raise exception 'only shipper or carrier members can submit documents' using errcode = '42501';
  end if;

  -- Lock the company so a concurrent review_company sees a consistent state.
  select * into v_company from public.companies
  where id = public.auth_company_id() and archived_at is null
  for update;
  if not found then
    raise exception 'caller has no active company' using errcode = '42501';
  end if;

  if public.document_owner_company_id(p_owner_type, p_owner_id) is distinct from v_company.id then
    raise exception 'owner does not belong to the caller company' using errcode = '42501';
  end if;
  -- A coordinator submits the documents of the units and operators they run,
  -- never the company's.
  if v_role = 'coordinator' and not public.coordinator_runs_document_owner(p_owner_type, p_owner_id) then
    raise exception 'owner does not belong to the caller company' using errcode = '42501';
  end if;
  -- An operator submits only the documents of their own active operator row
  -- (R3): never the company's, a unit's or another operator's. Same message,
  -- so the check reveals nothing about the owner.
  if v_role = 'operator'
     and (p_owner_type <> 'operator' or p_owner_id is distinct from public.auth_operator_id()) then
    raise exception 'owner does not belong to the caller company' using errcode = '42501';
  end if;

  select * into v_requirement from public.document_requirements
  where id = p_requirement_id and archived_at is null;
  if not found then
    raise exception 'unknown document requirement' using errcode = '22023';
  end if;
  if v_requirement.owner_type <> p_owner_type
     or (v_requirement.company_type is not null and v_requirement.company_type <> v_company.type) then
    raise exception 'requirement % does not apply to this owner', v_requirement.code using errcode = '22023';
  end if;
  if v_requirement.taxpayer_type is not null
     and v_requirement.taxpayer_type <> v_company.taxpayer_type then
    raise exception 'requirement % does not apply to this taxpayer type', v_requirement.code using errcode = '22023';
  end if;
  if v_requirement.requires_expiry and p_expires_at is null then
    raise exception 'requirement % needs an expiry date', v_requirement.code using errcode = '22023';
  end if;
  if p_expires_at is not null and p_expires_at <= now() then
    raise exception 'document is already expired' using errcode = '22023';
  end if;

  -- {company_id}/{owner_type}/{owner_id}/{uuid}[.ext]
  if p_storage_path is null or p_storage_path !~ (
    '^' || v_company.id::text || '/' || p_owner_type::text || '/' || p_owner_id::text
    || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(\.[a-z0-9]{1,8})?$'
  ) then
    raise exception 'invalid storage path' using errcode = '22023';
  end if;

  select * into v_object from storage.objects
  where bucket_id = 'documents' and name = p_storage_path;
  if not found then
    raise exception 'file was not uploaded' using errcode = '22023';
  end if;

  -- A newer submission supersedes pending ones for the same requirement and owner.
  update public.documents
  set archived_at = now()
  where requirement_id = v_requirement.id
    and owner_type = p_owner_type
    and owner_id = p_owner_id
    and status = 'pending_review'
    and archived_at is null;

  insert into public.documents (
    company_id, requirement_id, owner_type, owner_id, storage_path, file_name,
    mime_type, size_bytes, expires_at, submitted_by
  )
  values (
    v_company.id, v_requirement.id, p_owner_type, p_owner_id, p_storage_path,
    nullif(left(btrim(p_file_name), 255), ''),
    v_object.metadata ->> 'mimetype',
    (v_object.metadata ->> 'size')::bigint,
    p_expires_at,
    v_uid
  )
  returning id into v_document_id;

  -- A rejected company goes back to the review queue when its staff sends new
  -- documents; an operator's own documents do not decide that.
  if v_company.status = 'rejected' and v_role <> 'operator' then
    update public.companies set status = 'pending_review' where id = v_company.id;
  end if;

  return v_document_id;
end;
$$;
