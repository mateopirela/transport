-- X1 · The QR of the Constancia de Situación Fiscal (docs/fuentes/reconocer-documentos.md).
--
-- The same as the QR of the INE (D16-E4, 20261210000000_identity_base.sql):
--   * documents.csf_qr_url: only a page of sat.gob.mx, set by attach_csf_qr,
--     only on the constancia (tax_status_certificate);
--   * attach_csf_qr: its uploader or the Gerente of the company, while the
--     document waits for review.
-- The admin opens it when reviewing ("Abrir en el SAT"); it approves nothing
-- (D10-E1). The SAT's validator lives at siat.sat.gob.mx (see
-- packages/shared/src/csf-qr.ts); any subdomain of sat.gob.mx is accepted.

-- Whether a URL is a page of the SAT: https, the host sat.gob.mx or a
-- subdomain, no user and no port. One shape only, anchored at both ends, like
-- is_ine_url: the authority is made of host characters and ends at the first
-- slash, so `@`, `:`, `\`, a look-alike host or a line break cannot hide in
-- it. The apps send the canonical form of normalizeCsfQrUrl
-- (packages/shared/src/csf-qr.ts); the tests of both share the same cases.
create function public.is_sat_url(p_url text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    char_length(p_url) <= 2000
    and p_url ~ '^https://([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)*sat\.gob\.mx/[A-Za-z0-9._~:/?#@!$&''()*+,;=%\[\]-]*$',
    false
  );
$$;

revoke all on function public.is_sat_url(text) from public, anon, authenticated;

alter table public.documents
  add column csf_qr_url text
    constraint documents_csf_qr_url_is_sat check (csf_qr_url is null or public.is_sat_url(csf_qr_url));

comment on column public.documents.csf_qr_url is
  'Page of the SAT the QR of a Constancia de Situación Fiscal opens (X1). Only on the constancia; set by attach_csf_qr. The admin opens it when reviewing; it approves nothing.';

-- The QR of a constancia waiting for review: from whoever uploaded it or the
-- Gerente of the company, with the same rules as attach_ine_qr. The same
-- error for a document that does not exist and one that is not theirs.
create function public.attach_csf_qr(p_document_id uuid, p_url text)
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
  if v_code is distinct from 'tax_status_certificate' then
    raise exception 'only a constancia de situación fiscal has the QR of the SAT' using errcode = '22023';
  end if;
  -- A reviewed document keeps what the admin saw.
  if v_document.status <> 'pending_review' or v_document.archived_at is not null then
    raise exception 'document is not pending review' using errcode = '55000';
  end if;
  if not public.is_sat_url(p_url) then
    raise exception 'not a page of the SAT' using errcode = '22023', detail = 'sat_url';
  end if;

  update public.documents set csf_qr_url = p_url where id = v_document.id;
end;
$$;

comment on function public.attach_csf_qr(uuid, text) is
  'Saves the page the QR of a Constancia de Situación Fiscal opens (X1) on a constancia waiting for review: its uploader or the Gerente of the company, only https://sat.gob.mx/ or a subdomain.';

revoke all on function public.attach_csf_qr(uuid, text) from public, anon;
grant execute on function public.attach_csf_qr(uuid, text) to authenticated;
