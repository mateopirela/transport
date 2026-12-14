-- X4 · The admin corrects a company's person type (D58-E1, docs/plan-ola-w.md §3).
--
-- W7 (20261218000000_rfc_any_format.sql) stores the person type chosen at
-- registration in companies.taxpayer_type and left no way to fix a wrong
-- choice. admin_set_company_taxpayer_type is that way: an admin with the
-- second factor (is_admin() asks aal2) sets moral or física.
--
-- What follows from the type is not stored anywhere, so nothing is
-- recomputed by hand: company_missing_fields, company_missing_requirements,
-- submit_document and the web read the column each time. After the change:
--
--   * the company documents asked are those of the new type (a moral-only
--     document stops being asked of a física and the other way round);
--   * a persona moral needs its legal representative, as register_company
--     refuses one without it. The RPC refuses too, unless the company already
--     has one or the admin types it (p_legal_representative_name; it only
--     fills a missing one, never replaces the company's);
--   * the documents already submitted are kept: one whose requirement no
--     longer applies shows under "Documentos que ya no aplican" while pending,
--     and comes back if the type is set back;
--   * the company's status does not change, as when the catalog asks a new
--     document: an approved company stays approved and the admin decides.
--
-- Unchanged type: nothing is written (no audit row). Every change is in
-- audit_log through companies_audit_admin, with the old and new rows.
-- The company row is locked first, as submit_document and review_company do.

create function public.admin_set_company_taxpayer_type(
  p_company_id uuid,
  p_taxpayer_type public.taxpayer_type,
  p_legal_representative_name text default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_company public.companies%rowtype;
  v_representative text := nullif(btrim(p_legal_representative_name), '');
begin
  if not public.is_admin() then
    raise exception 'only admins change the person type of a company' using errcode = '42501';
  end if;
  if p_taxpayer_type is null then
    raise exception 'the person type must be moral or fisica' using errcode = '22023';
  end if;
  if char_length(v_representative) > 200 then
    raise exception 'invalid legalRepresentativeName' using errcode = '22023';
  end if;

  select * into v_company from public.companies where id = p_company_id for update;
  if not found then
    raise exception 'company not found' using errcode = 'P0002';
  end if;
  if v_company.archived_at is not null then
    raise exception 'company is archived' using errcode = '55000';
  end if;

  if v_company.taxpayer_type = p_taxpayer_type then
    return false;
  end if;

  v_representative := coalesce(nullif(btrim(v_company.legal_representative_name), ''), v_representative);
  if p_taxpayer_type = 'moral' and v_representative is null then
    raise exception 'legalRepresentativeName is required for a persona moral' using errcode = '22023';
  end if;

  update public.companies
  set taxpayer_type = p_taxpayer_type,
      legal_representative_name = case
        when p_taxpayer_type = 'moral' then v_representative
        else legal_representative_name
      end
  where id = p_company_id;

  return true;
end;
$$;

comment on function public.admin_set_company_taxpayer_type(uuid, public.taxpayer_type, text) is
  'X4: an admin (aal2) corrects a company''s person type. A moral needs a legal representative (the company''s, or the one given when it has none). Returns false when the type was already that one (nothing written). Audited by companies_audit_admin.';

revoke all on function public.admin_set_company_taxpayer_type(uuid, public.taxpayer_type, text) from public, anon;
grant execute on function public.admin_set_company_taxpayer_type(uuid, public.taxpayer_type, text) to authenticated;
