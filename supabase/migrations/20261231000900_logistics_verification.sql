-- L9 · Verificación manual en Directorio (L-D1, L-D4, L-D5, docs/plan-logistica.md).
--
-- Logística (the principal, or an employee with `directory.verify`) reviews the
-- documents and the companies by hand, and invites clients and carriers. It
-- reads no table: everything goes through RPCs that check the caller in
-- Postgres, return only what the review needs and write the consult to
-- audit_log (L-D4). Nothing is approved on its own (D10-E1, L-D5): the
-- automatic signals only order the queue.
--
--   * verification_status 'correction_requested' (20261231000800): a document
--     the reviewer sent back with a reason. A company never takes it.
--   * verification_reviews: the immutable history of every review (document or
--     company), whoever made it: a trigger on documents and companies writes it,
--     so the admin's review_document and review_company leave their trace too.
--   * logistics_verification_queue: the documents and companies waiting for
--     review, with the raw facts the signals need (RFC, SAT lists, QR). The
--     order is computed by the app (packages/shared/src/logistics-verification.ts).
--   * logistics_verification_company: the file of one company for the reviewer:
--     documents with their state and QR, SAT lists, what is missing, the history.
--   * logistics_review_document: approve, reject or ask for a correction.
--     Same as review_document (20261112210100), plus the third decision.
--   * logistics_review_company: approve or reject (never suspend, which stays
--     the admin's). Same as review_company (20261119000100).
--   * logistics_document_file: the path of a file, audited; the bucket policy
--     lets the same callers read it.
--   * notices: verification_pending (to who reviews) and correction_requested
--     (to the company).
--   * invitations of a client or a carrier on D43: same table, token (SHA-256
--     only), single use and expiry. They belong to no company; the invitee
--     registers a company as usual and then ties it to the link.
-- Everything that was already there keeps its behaviour for the other profiles.
-- To revert: drop the RPCs, the triggers and the policy added here; the history
-- table and the enum values can stay unused.

-- ---------------------------------------------------------------------------
-- A document sent back needs its reason; a company never takes the state.
-- ---------------------------------------------------------------------------
alter table public.documents drop constraint documents_rejection_has_notes;
alter table public.documents add constraint documents_rejection_has_notes
  check (
    status not in ('rejected', 'correction_requested')
    or coalesce(char_length(btrim(review_notes)), 0) > 0
  );

alter table public.companies add constraint companies_status_not_correction
  check (status <> 'correction_requested');

-- ---------------------------------------------------------------------------
-- The history of reviews. Immutable; written only by the trigger below.
-- ---------------------------------------------------------------------------
create table public.verification_reviews (
  id uuid primary key default gen_random_uuid(),
  subject text not null constraint verification_reviews_subject_check check (subject in ('document', 'company')),
  -- No foreign keys: the history must survive what it describes, like audit_log.
  company_id uuid not null,
  document_id uuid,
  -- What the document was (a snapshot: the requirement may be renamed later).
  requirement_name text,
  previous_status public.verification_status not null,
  status public.verification_status not null,
  notes text constraint verification_reviews_notes_length check (char_length(notes) <= 2000),
  reviewer_id uuid,
  reviewer_role public.user_role,
  source public.document_review_source not null default 'manual',
  created_at timestamptz not null default now(),
  constraint verification_reviews_subject_shape check ((subject = 'document') = (document_id is not null))
);

comment on table public.verification_reviews is
  'History of the reviews of documents and companies (L9). Immutable; written by the trigger of documents and companies, '
  'whoever reviews (admin or Logística). Read by the admin and by Logística with directory.verify.';

create index verification_reviews_company_idx on public.verification_reviews (company_id, created_at desc);
create index verification_reviews_document_idx on public.verification_reviews (document_id, created_at desc)
  where document_id is not null;

create function public.verification_reviews_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'verification_reviews is immutable' using errcode = '42501';
end;
$$;

revoke all on function public.verification_reviews_immutable() from public, anon, authenticated;

create trigger verification_reviews_immutable
before update or delete on public.verification_reviews
for each row execute function public.verification_reviews_immutable();

create trigger verification_reviews_no_truncate
before truncate on public.verification_reviews
for each statement execute function public.verification_reviews_immutable();

revoke all on table public.verification_reviews from public, anon, authenticated;
grant select on table public.verification_reviews to authenticated;
alter table public.verification_reviews enable row level security;

create policy verification_reviews_select
on public.verification_reviews
for select
to authenticated
using (
  (select public.is_admin())
  or (select public.is_logistics())
  or (select public.has_logistics_permission('directory.verify'))
);

-- One row per decision: a document or a company that takes a reviewed state
-- (the pending, expired and renewed ones are not reviews).
create function public.record_verification_review()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reviewer uuid;
begin
  if tg_table_name = 'documents' then
    v_reviewer := coalesce(new.reviewed_by, (select auth.uid()));
    insert into public.verification_reviews (
      subject, company_id, document_id, requirement_name, previous_status, status,
      notes, reviewer_id, reviewer_role, source
    )
    values (
      'document', new.company_id, new.id,
      (select r.name from public.document_requirements r where r.id = new.requirement_id),
      old.status, new.status, new.review_notes, v_reviewer,
      (select p.role from public.profiles p where p.id = v_reviewer), new.review_source
    );
  else
    v_reviewer := (select auth.uid());
    insert into public.verification_reviews (
      subject, company_id, previous_status, status, notes, reviewer_id, reviewer_role, source
    )
    values (
      'company', new.id, old.status, new.status, new.status_reason, v_reviewer,
      (select p.role from public.profiles p where p.id = v_reviewer), 'manual'
    );
  end if;
  return null;
end;
$$;

revoke all on function public.record_verification_review() from public, anon, authenticated;

create trigger documents_record_review
after update of status on public.documents
for each row
when (old.status is distinct from new.status
      and new.status in ('approved', 'rejected', 'correction_requested'))
execute function public.record_verification_review();

create trigger companies_record_review
after update of status on public.companies
for each row
when (old.status is distinct from new.status
      and new.status in ('approved', 'rejected', 'suspended'))
execute function public.record_verification_review();

-- ---------------------------------------------------------------------------
-- Notices. A correction goes to the company like a rejection does (Same as
-- 20261026000100_manager_role_functions.sql, plus the third state).
-- ---------------------------------------------------------------------------
create or replace function public.notify_document_review()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_company_type public.company_type;
begin
  if old.status <> 'pending_review' or new.status not in ('approved', 'rejected', 'correction_requested') then
    return null;
  end if;
  select c.type into v_company_type from public.companies c where c.id = new.company_id;
  perform public.notify_company(
    new.company_id,
    public.staff_role_for_company_type(v_company_type),
    case new.status
      when 'approved' then 'document_approved'
      when 'rejected' then 'document_rejected'
      else 'correction_requested'
    end::public.notification_type,
    jsonb_build_object(
      'documentId', new.id,
      'ownerType', new.owner_type,
      'ownerId', new.owner_id,
      'requirementName', (select r.name from public.document_requirements r where r.id = new.requirement_id),
      'reviewNotes', new.review_notes
    )
  );
  return null;
end;
$$;

-- Logística hears that something waits for review: a company that registers or
-- goes back to review, and a document that is submitted (a new company, a
-- renewal, a unit or an operator). One unread notice per company and person, so
-- a registration with five documents is one notice, not six.
create function public.notify_verification_pending()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_company public.companies%rowtype;
  v_company_id uuid;
  v_subject text;
begin
  if tg_table_name = 'documents' then
    v_company_id := new.company_id;
    v_subject := 'document';
  else
    v_company_id := new.id;
    v_subject := 'company';
  end if;
  select * into v_company from public.companies c where c.id = v_company_id;
  if not found or v_company.archived_at is not null then
    return null;
  end if;

  insert into public.notifications (user_id, type, data)
  select r.u, 'verification_pending',
         jsonb_build_object('companyId', v_company.id, 'companyName', v_company.legal_name,
                            'kind', v_company.type, 'subject', v_subject)
  from public.logistics_recipients('directory.verify') r(u)
  where not exists (
    select 1 from public.notifications n
    where n.user_id = r.u and n.type = 'verification_pending' and n.read_at is null
      and n.data ->> 'companyId' = v_company.id::text
  );
  return null;
end;
$$;

revoke all on function public.notify_verification_pending() from public, anon, authenticated;

create trigger documents_notify_verification_pending
after insert on public.documents
for each row
when (new.status = 'pending_review')
execute function public.notify_verification_pending();

create trigger companies_notify_verification_pending_insert
after insert on public.companies
for each row
when (new.status = 'pending_review')
execute function public.notify_verification_pending();

create trigger companies_notify_verification_pending_update
after update of status on public.companies
for each row
when (new.status = 'pending_review' and old.status is distinct from new.status)
execute function public.notify_verification_pending();

-- ---------------------------------------------------------------------------
-- submit_document: Same as 20261218000000_rfc_any_format.sql, except a new
-- submission also supersedes a document sent back for correction (it is the
-- answer to it), not only the ones still pending.
-- ---------------------------------------------------------------------------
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

  -- A newer submission supersedes pending ones, and the ones sent back for
  -- correction (L9), for the same requirement and owner.
  update public.documents
  set archived_at = now()
  where requirement_id = v_requirement.id
    and owner_type = p_owner_type
    and owner_id = p_owner_id
    and status in ('pending_review', 'correction_requested')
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

-- ---------------------------------------------------------------------------
-- Who may review: the principal, or an employee with directory.verify (second
-- factor included). Not the admin (he has his own panel), not a client, not a
-- carrier, not anon. Internal.
-- ---------------------------------------------------------------------------
create function public.logistics_can_verify()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_logistics() or public.has_logistics_permission('directory.verify');
$$;

revoke all on function public.logistics_can_verify() from public, anon, authenticated, service_role;

-- Whether the RFC is on a public list of the SAT, as the admin's panel reads
-- it: 'unknown' while a list was never loaded, 'listed' on an alert, else
-- 'clear'. It only orders the queue (L-D5).
create function public.logistics_sat_state(p_rfc text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  with latest as (
    select distinct on (i.list) i.id, i.list
    from public.sat_list_imports i
    where i.status = 'completed'
    order by i.list, i.finished_at desc
  )
  select case
    -- A known match counts even when the other list was never loaded.
    when exists (
      select 1 from public.sat_listed_taxpayers t
      join latest l on l.id = t.import_id
      where t.rfc = p_rfc and t.status not in ('cleared', 'favorable_ruling')
    ) then 'listed'
    when (select count(*) from latest) < 2 then 'unknown'
    else 'clear'
  end;
$$;

revoke all on function public.logistics_sat_state(text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- RPC: the queue. The pending documents (oldest first) and the companies in
-- review, with the facts the signals use. At most 300 of each; the totals say
-- when there are more.
-- ---------------------------------------------------------------------------
create function public.logistics_verification_queue()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not public.logistics_can_verify() then
    raise exception 'only Logística reviews documents' using errcode = '42501';
  end if;

  insert into public.audit_log (actor_id, action, table_name, new_data)
  values (v_uid, 'insert', 'directory_views', jsonb_build_object('view', 'verification_queue'));

  return jsonb_build_object(
    'documents', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', q.id,
        'company_id', q.company_id,
        'company_name', q.legal_name,
        'company_type', q.type,
        'company_rfc', q.rfc,
        'taxpayer_type', q.taxpayer_type,
        'requirement_code', q.code,
        'requirement_name', q.name,
        'owner_type', q.owner_type,
        'owner_label', q.owner_label,
        'submitted_at', q.created_at,
        'expires_at', q.expires_at,
        'ine_qr_url', q.ine_qr_url,
        'csf_qr_url', q.csf_qr_url,
        'sat_state', q.sat_state
      ) order by q.created_at, q.id)
      from (
        select d.id, d.company_id, c.legal_name, c.type, c.rfc, c.taxpayer_type, r.code, r.name,
               d.owner_type, d.created_at, d.expires_at, d.ine_qr_url, d.csf_qr_url,
               case d.owner_type
                 when 'vehicle' then (select v.plate from public.vehicles v where v.id = d.owner_id)
                 when 'operator' then (select op.full_name from public.operators op where op.id = d.owner_id)
               end as owner_label,
               public.logistics_sat_state(c.rfc) as sat_state
        from public.documents d
        join public.companies c on c.id = d.company_id and c.archived_at is null
        join public.document_requirements r on r.id = d.requirement_id
        where d.status = 'pending_review' and d.archived_at is null
        -- The cap keeps what fails first (a malformed RFC or a company on a list of the SAT),
        -- then what could not be validated, then the rest, oldest first inside each group:
        -- the app ranks the slice with every signal.
        order by case
                   when coalesce(c.rfc, '') !~ '^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{2}[A0-9]$' or public.logistics_sat_state(c.rfc) = 'listed' then 0
                   when public.logistics_sat_state(c.rfc) = 'unknown' then 1
                   else 2
                 end,
                 d.created_at, d.id
        limit 300
      ) q
    ), '[]'::jsonb),
    'documents_total', (
      select count(*) from public.documents d
      join public.companies c on c.id = d.company_id and c.archived_at is null
      where d.status = 'pending_review' and d.archived_at is null
    ),
    'companies', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', q.id,
        'legal_name', q.legal_name,
        'type', q.type,
        'rfc', q.rfc,
        'taxpayer_type', q.taxpayer_type,
        'submitted_at', q.created_at,
        'pending_documents', q.pending_documents,
        'correction_documents', q.correction_documents,
        'missing_documents', q.missing_documents,
        'sat_state', q.sat_state
      ) order by q.created_at, q.id)
      from (
        select c.id, c.legal_name, c.type, c.rfc, c.taxpayer_type, c.created_at,
               (select count(*) from public.documents d
                where d.company_id = c.id and d.status = 'pending_review' and d.archived_at is null) as pending_documents,
               (select count(*) from public.documents d
                where d.company_id = c.id and d.status = 'correction_requested' and d.archived_at is null) as correction_documents,
               (select count(*) from public.company_missing_requirements(c.id)) as missing_documents,
               public.logistics_sat_state(c.rfc) as sat_state
        from public.companies c
        where c.status = 'pending_review' and c.archived_at is null
        -- Same cap as the documents: what fails first survives it.
        order by case
                   when coalesce(c.rfc, '') !~ '^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{2}[A0-9]$' or public.logistics_sat_state(c.rfc) = 'listed' then 0
                   when public.logistics_sat_state(c.rfc) = 'unknown' then 1
                   else 2
                 end,
                 c.created_at, c.id
        limit 300
      ) q
    ), '[]'::jsonb),
    'companies_total', (
      select count(*) from public.companies c where c.status = 'pending_review' and c.archived_at is null
    )
  );
end;
$$;

comment on function public.logistics_verification_queue() is
  'The queue of manual review of Logística (L9): pending documents and companies in review. Principal or directory.verify; audited.';

revoke all on function public.logistics_verification_queue() from public, anon;
grant execute on function public.logistics_verification_queue() to authenticated;

-- ---------------------------------------------------------------------------
-- RPC: the file of a company for the reviewer, as one json document:
--   { company, documents[], documents_total, missing_documents[], sat_listings[], history[] }
-- ---------------------------------------------------------------------------
create function public.logistics_verification_company(p_company_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_company public.companies%rowtype;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not public.logistics_can_verify() then
    raise exception 'only Logística reviews documents' using errcode = '42501';
  end if;

  select * into v_company from public.companies c where c.id = p_company_id;
  if not found then
    raise exception 'company not found' using errcode = 'P0002';
  end if;

  insert into public.audit_log (actor_id, action, table_name, record_id, company_id, new_data)
  values (v_uid, 'insert', 'directory_views', v_company.id, v_company.id,
          jsonb_build_object('view', 'verification_company', 'kind', v_company.type));

  return jsonb_build_object(
    'company', jsonb_build_object(
      'id', v_company.id,
      'legal_name', v_company.legal_name,
      'rfc', v_company.rfc,
      'type', v_company.type,
      'status', v_company.status,
      'status_reason', v_company.status_reason,
      'taxpayer_type', v_company.taxpayer_type,
      -- What the company entered, to compare with its documents (the file of the Directorio needs directory.view).
      'legal_representative_name', v_company.legal_representative_name,
      'address', nullif(btrim(concat_ws(', ',
        nullif(btrim(concat_ws(' ', v_company.fiscal_street, v_company.fiscal_exterior_number,
                               case when v_company.fiscal_interior_number is not null
                                    then 'int. ' || v_company.fiscal_interior_number end)), ''),
        v_company.fiscal_neighborhood,
        case when v_company.fiscal_postal_code is not null then 'C.P. ' || v_company.fiscal_postal_code end,
        v_company.fiscal_municipality,
        v_company.fiscal_state)), ''),
      'missing_fields', to_jsonb(public.company_missing_fields(v_company.id))
    ),
    'documents', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', dc.id,
        'requirement_code', r.code,
        'requirement_name', r.name,
        'requires_expiry', r.requires_expiry,
        'owner_type', dc.owner_type,
        'owner_label', case dc.owner_type
          when 'vehicle' then (select v.plate from public.vehicles v where v.id = dc.owner_id)
          when 'operator' then (select op.full_name from public.operators op where op.id = dc.owner_id)
        end,
        'status', dc.status,
        'review_notes', dc.review_notes,
        'review_source', dc.review_source,
        'expires_at', dc.expires_at,
        'submitted_at', dc.created_at,
        'file_name', dc.file_name,
        'ine_qr_url', dc.ine_qr_url,
        'csf_qr_url', dc.csf_qr_url
      ) order by (dc.status = 'pending_review') desc, dc.owner_type, r.sort_order, dc.created_at desc)
      from (
        select * from public.documents d0
        where d0.company_id = v_company.id and d0.archived_at is null
        order by (d0.status = 'pending_review') desc, d0.created_at desc limit 300
      ) dc
      join public.document_requirements r on r.id = dc.requirement_id
    ), '[]'::jsonb),
    'documents_total', (
      select count(*) from public.documents d where d.company_id = v_company.id and d.archived_at is null
    ),
    'missing_documents', coalesce((
      select jsonb_agg(m.name order by m.sort_order, m.code)
      from public.company_missing_requirements(v_company.id) m
    ), '[]'::jsonb),
    -- The same rows as admin_company_sat_listings (D58), for the reviewer.
    'sat_listings', coalesce((
      select jsonb_agg(jsonb_build_object(
        'list', l.list, 'listed', t.rfc is not null, 'status', t.status,
        'published_on', t.published_on, 'list_date', i.list_date, 'imported_at', i.finished_at
      ) order by l.n)
      from (values ('69b', 1), ('not_located', 2)) l (list, n)
      left join lateral (
        select s.id, s.list_date, s.finished_at
        from public.sat_list_imports s
        where s.list = l.list and s.status = 'completed'
        order by s.finished_at desc
        limit 1
      ) i on true
      left join public.sat_listed_taxpayers t on t.import_id = i.id and t.rfc = v_company.rfc
    ), '[]'::jsonb),
    'history', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', h.id,
        'subject', h.subject,
        'document_id', h.document_id,
        'requirement_name', h.requirement_name,
        'previous_status', h.previous_status,
        'status', h.status,
        'notes', h.notes,
        'reviewer_name', (select p.full_name from public.profiles p where p.id = h.reviewer_id),
        'reviewer_role', h.reviewer_role,
        'source', h.source,
        'created_at', h.created_at
      ) order by h.created_at desc, h.id)
      from (
        select * from public.verification_reviews v
        where v.company_id = v_company.id
        order by v.created_at desc, v.id limit 100
      ) h
    ), '[]'::jsonb)
  );
end;
$$;

comment on function public.logistics_verification_company(uuid) is
  'The file of a company for the reviewer of Logística (L9): documents with state and QR, SAT lists, history. Principal or directory.verify; audited.';

revoke all on function public.logistics_verification_company(uuid) from public, anon;
grant execute on function public.logistics_verification_company(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- RPC: decide on a document. approve | reject | request_correction.
-- Same as review_document (20261112210100_trip_document_gate.sql), except the
-- caller is Logística (the principal or directory.verify) and the third
-- decision exists. A rejection and a correction need a reason.
-- ---------------------------------------------------------------------------
create function public.logistics_review_document(
  p_document_id uuid,
  p_decision text,
  p_notes text default null,
  p_expires_at timestamptz default null
)
returns public.verification_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_document public.documents%rowtype;
  v_requires_expiry boolean;
  v_notes text := nullif(btrim(p_notes), '');
  v_expires_at timestamptz;
  v_status public.verification_status;
begin
  if (select auth.uid()) is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not public.logistics_can_verify() then
    raise exception 'only Logística reviews documents' using errcode = '42501';
  end if;
  if p_decision is null or p_decision not in ('approve', 'reject', 'request_correction') then
    raise exception 'decision must be approve, reject or request_correction' using errcode = '22023';
  end if;
  if v_notes is not null and char_length(v_notes) > 2000 then
    raise exception 'notes are too long' using errcode = '22023';
  end if;

  select * into v_document from public.documents where id = p_document_id for update;
  if not found then
    raise exception 'document not found' using errcode = '22023';
  end if;
  if v_document.status <> 'pending_review' or v_document.archived_at is not null then
    raise exception 'document is not pending review (status %)', v_document.status
      using errcode = '55000';
  end if;
  if not exists (
    select 1 from public.companies c where c.id = v_document.company_id and c.archived_at is null
  ) then
    raise exception 'document not found' using errcode = '22023';
  end if;

  if p_decision in ('reject', 'request_correction') then
    if v_notes is null then
      raise exception 'a rejection or a correction needs a reason' using errcode = '22023';
    end if;
    v_status := case p_decision when 'reject' then 'rejected' else 'correction_requested' end;
    v_expires_at := v_document.expires_at;
  else
    select r.requires_expiry into v_requires_expiry
    from public.document_requirements r where r.id = v_document.requirement_id;
    -- The reviewer may set or correct the expiry date read from the document.
    v_expires_at := coalesce(p_expires_at, v_document.expires_at);
    if v_requires_expiry and v_expires_at is null then
      raise exception 'this document needs an expiry date' using errcode = '22023';
    end if;
    if v_expires_at is not null and v_expires_at <= now() then
      raise exception 'document is already expired' using errcode = '22023';
    end if;
    v_status := 'approved';

    -- The approved document replaces the previously approved one.
    update public.documents
    set archived_at = now()
    where requirement_id = v_document.requirement_id
      and owner_type = v_document.owner_type
      and owner_id = v_document.owner_id
      and id <> v_document.id
      and status = 'approved'
      and archived_at is null;
  end if;

  update public.documents
  set status = v_status,
      review_notes = v_notes,
      reviewed_by = (select auth.uid()),
      reviewed_at = now(),
      review_source = 'manual',
      expires_at = v_expires_at
  where id = v_document.id;

  return v_status;
end;
$$;

comment on function public.logistics_review_document(uuid, text, text, timestamptz) is
  'Logística approves, rejects or asks a correction of a pending document (L9). Nothing is decided on its own (D10-E1). Principal or directory.verify.';

revoke all on function public.logistics_review_document(uuid, text, text, timestamptz) from public, anon;
grant execute on function public.logistics_review_document(uuid, text, text, timestamptz) to authenticated;

-- ---------------------------------------------------------------------------
-- RPC: decide on a company. approve | reject. Same as review_company
-- (20261119000100_access_base.sql), except the caller is Logística and a
-- suspension or a reactivation stays the admin's.
-- ---------------------------------------------------------------------------
create function public.logistics_review_company(
  p_company_id uuid,
  p_decision text,
  p_notes text default null
)
returns public.verification_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_company public.companies%rowtype;
  v_notes text := nullif(btrim(p_notes), '');
  v_missing text;
  v_missing_fields text[];
  v_status public.verification_status;
begin
  if (select auth.uid()) is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not public.logistics_can_verify() then
    raise exception 'only Logística reviews companies' using errcode = '42501';
  end if;
  if p_decision is null or p_decision not in ('approve', 'reject') then
    raise exception 'decision must be approve or reject' using errcode = '22023';
  end if;
  if v_notes is not null and char_length(v_notes) > 2000 then
    raise exception 'notes are too long' using errcode = '22023';
  end if;

  select * into v_company from public.companies
  where id = p_company_id and archived_at is null
  for update;
  if not found then
    raise exception 'company not found' using errcode = '22023';
  end if;

  if p_decision = 'approve' then
    -- A suspended company is reactivated by the admin only.
    if v_company.status not in ('pending_review', 'rejected') then
      raise exception 'cannot approve a company in status %', v_company.status using errcode = '55000';
    end if;
    v_missing_fields := public.company_missing_fields(v_company.id);
    if cardinality(v_missing_fields) > 0 then
      raise exception 'company is missing fiscal data: %', array_to_string(v_missing_fields, ', ')
        using errcode = '55000';
    end if;
    select string_agg(m.code, ', ' order by m.sort_order, m.code) into v_missing
    from public.company_missing_requirements(v_company.id) m;
    if v_missing is not null then
      raise exception 'company is missing required documents: %', v_missing using errcode = '55000';
    end if;
    v_status := 'approved';
  else
    if v_company.status <> 'pending_review' then
      raise exception 'cannot reject a company in status %', v_company.status using errcode = '55000';
    end if;
    if v_notes is null then
      raise exception 'a rejection needs a reason' using errcode = '22023';
    end if;
    v_status := 'rejected';
  end if;

  update public.companies
  set status = v_status,
      status_reason = v_notes
  where id = v_company.id;

  -- D51: the people who run the company learn of the decision.
  insert into public.notifications (user_id, type, data)
  select p.id,
         case v_status when 'approved' then 'company_approved' else 'company_rejected' end::public.notification_type,
         jsonb_strip_nulls(jsonb_build_object(
           'companyId', v_company.id,
           'companyName', v_company.legal_name,
           'reason', case when v_status = 'rejected' then v_notes end
         ))
  from public.profiles p
  where p.company_id = v_company.id
    and p.role in ('shipper', 'manager', 'coordinator')
    and p.id is distinct from (select auth.uid());

  return v_status;
end;
$$;

comment on function public.logistics_review_company(uuid, text, text) is
  'Logística approves or rejects a company in review (L9). Suspending stays the admin''s. Principal or directory.verify.';

revoke all on function public.logistics_review_company(uuid, text, text) from public, anon;
grant execute on function public.logistics_review_company(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- RPC: the storage path of a document, for the viewer. Every consult is one
-- row of audit_log (L-D4); the bucket policy below lets the same callers read
-- the object with their own session.
-- ---------------------------------------------------------------------------
create function public.logistics_document_file(p_document_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_document public.documents%rowtype;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not public.logistics_can_verify() then
    raise exception 'only Logística reviews documents' using errcode = '42501';
  end if;

  select * into v_document from public.documents d where d.id = p_document_id;
  if not found then
    raise exception 'document not found' using errcode = 'P0002';
  end if;

  insert into public.audit_log (actor_id, action, table_name, record_id, company_id, new_data)
  values (v_uid, 'insert', 'directory_views', v_document.id, v_document.company_id,
          jsonb_build_object('view', 'document_file', 'owner_type', v_document.owner_type));

  return v_document.storage_path;
end;
$$;

revoke all on function public.logistics_document_file(uuid) from public, anon;
grant execute on function public.logistics_document_file(uuid) to authenticated;

-- Additive: the files of the `documents` bucket are readable by the reviewers of
-- Logística too, next to the company and the admin (the other policies stay), but
-- only for a file whose consult the caller recorded in audit_log a moment ago
-- (logistics_document_file, L-D4). The Storage API and the signer of AWS both
-- read through this policy, so no file opens without its row in the log.
create function public.logistics_document_object_audited(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.documents d
    join public.audit_log a
      on a.record_id = d.id
     and a.actor_id = (select auth.uid())
     and a.table_name = 'directory_views'
     and a.new_data ->> 'view' = 'document_file'
     and a.occurred_at > now() - interval '5 minutes'
    where d.storage_path = p_name
  );
$$;

revoke all on function public.logistics_document_object_audited(text) from public, anon;
grant execute on function public.logistics_document_object_audited(text) to authenticated;

create policy documents_bucket_select_logistics
on storage.objects
for select
to authenticated
using (
  bucket_id = 'documents'
  and ((select public.is_logistics()) or (select public.has_logistics_permission('directory.verify')))
  and (select public.logistics_document_object_audited(name))
);

-- ---------------------------------------------------------------------------
-- Invitations of a client or a carrier (D43). No company, no business units:
-- the invitee registers a company as anyone does and then ties it to the link.
-- ---------------------------------------------------------------------------

-- Same as 20261227000200_logistics_team.sql, plus the two new kinds.
alter table public.invitations drop constraint invitations_shape;
alter table public.invitations add constraint invitations_shape check (
  case kind
    when 'coordinator' then company_id is not null and cardinality(business_unit_ids) >= 1 and operator_id is null
    when 'operator' then company_id is not null and cardinality(business_unit_ids) = 1
      and (accepted_at is null or operator_id is not null)
    when 'operator_access_reset' then company_id is not null and cardinality(business_unit_ids) = 1
      and operator_id is not null
    when 'logistics_employee' then company_id is null and cardinality(business_unit_ids) = 0
      and operator_id is null
    when 'client_company' then company_id is null and cardinality(business_unit_ids) = 0
      and operator_id is null
    when 'carrier_company' then company_id is null and cardinality(business_unit_ids) = 0
      and operator_id is null
  end
);

-- Whether the account may still send these links: the principal, or an active
-- employee who holds directory.invite. Internal (it is not the caller's rights:
-- it asks about the account that created a link, and of the second factor of
-- nobody, which only the caller's session has).
create function public.logistics_may_invite(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.profiles p where p.id = p_user_id and p.role = 'logistics')
      or exists (
        select 1
        from public.logistics_staff s
        join public.profiles p on p.id = s.user_id and p.role = 'logistics_employee'
        join public.logistics_permissions lp on lp.user_id = s.user_id and lp.perm = 'directory.invite'
        where s.user_id = p_user_id and s.active
      );
$$;

revoke all on function public.logistics_may_invite(uuid) from public, anon, authenticated, service_role;

-- Same as 20261227000200_logistics_team.sql, except the links of a client or a
-- carrier are created by Logística (the principal or an employee that may
-- invite), not by the staff of a company.
create or replace function public.invitations_require_member_creator()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.created_by is null then
    return new;
  end if;
  if new.kind = 'logistics_employee' then
    perform 1 from public.profiles p
    where p.id = new.created_by and p.role = 'logistics'
    for share;
    if not found then
      raise exception 'only the principal of Logística can invite employees' using errcode = '42501';
    end if;
    return new;
  end if;
  if new.kind in ('client_company', 'carrier_company') then
    if not public.logistics_may_invite(new.created_by) then
      raise exception 'only Logística can invite clients and carriers' using errcode = '42501';
    end if;
    return new;
  end if;
  perform 1 from public.profiles p
  where p.id = new.created_by and p.company_id = new.company_id
  for share;
  if not found then
    raise exception 'only the staff of a carrier company can invite' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- Same as 20261227000200_logistics_team.sql, except it leaves out the links of
-- a client or a carrier too: their `business_unit_ids` is empty, and an empty
-- array is contained in the units of any account, so without this every
-- signed-in user would read them. Logística lists them through an RPC.
drop policy invitations_select on public.invitations;
create policy invitations_select
on public.invitations
for select
to authenticated
using (
  company_id = (select public.auth_fleet_company_id())
  or (kind not in ('coordinator', 'logistics_employee', 'client_company', 'carrier_company')
      and business_unit_ids <@ (select public.auth_business_unit_ids())::uuid[])
  or (select public.is_admin())
);

-- RPC: invite a client or a carrier. The principal or an employee with
-- directory.invite, with the second factor. Returns the plain token once.
create function public.create_logistics_company_invitation(
  p_kind public.invitation_kind,
  p_invitee_name text default null,
  p_valid_for_hours integer default 168
)
returns table (invitation_id uuid, token text, expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid uuid := (select auth.uid());
  v_name text := nullif(btrim(p_invitee_name), '');
  v_token text;
  v_expires_at timestamptz;
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not (public.is_logistics() or public.has_logistics_permission('directory.invite')) then
    raise exception 'only Logística invites clients and carriers' using errcode = '42501';
  end if;
  if p_kind is null or p_kind not in ('client_company', 'carrier_company') then
    raise exception 'p_kind must be client_company or carrier_company' using errcode = '22023';
  end if;
  if p_valid_for_hours is null or p_valid_for_hours not between 1 and 720 then
    raise exception 'p_valid_for_hours must be between 1 and 720' using errcode = '22023';
  end if;
  if v_name is not null and char_length(v_name) > 200 then
    raise exception 'p_invitee_name is too long' using errcode = '22023';
  end if;

  -- 32 random bytes (256 bits) in base64url: 43 characters, no padding.
  v_token := translate(rtrim(encode(extensions.gen_random_bytes(32), 'base64'), '='), '+/', '-_');
  v_expires_at := now() + make_interval(hours => p_valid_for_hours);

  insert into public.invitations (
    company_id, kind, business_unit_ids, invitee_name, token_hash, expires_at, created_by
  )
  values (
    null, p_kind, '{}', v_name, public.invitation_token_hash(v_token), v_expires_at, v_uid
  )
  returning id into v_id;

  insert into public.audit_log (actor_id, action, table_name, record_id, new_data)
  values (v_uid, 'insert', 'invitations', v_id,
          jsonb_build_object('id', v_id, 'kind', p_kind, 'invitee_name', v_name, 'expires_at', v_expires_at));

  return query select v_id, v_token, v_expires_at;
end;
$$;

revoke all on function public.create_logistics_company_invitation(public.invitation_kind, text, integer) from public, anon;
grant execute on function public.create_logistics_company_invitation(public.invitation_kind, text, integer) to authenticated;

-- RPC: revoke a pending link of a client or a carrier.
create function public.revoke_logistics_company_invitation(p_invitation_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_invitation public.invitations%rowtype;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not (public.is_logistics() or public.has_logistics_permission('directory.invite')) then
    raise exception 'only Logística revokes these invitations' using errcode = '42501';
  end if;

  select * into v_invitation from public.invitations where id = p_invitation_id for update;
  if not found or v_invitation.kind not in ('client_company', 'carrier_company') then
    raise exception 'invitation not found' using errcode = '42501';
  end if;
  if v_invitation.accepted_at is not null or v_invitation.revoked_at is not null then
    raise exception 'invitation is no longer pending' using errcode = '22023';
  end if;

  update public.invitations set revoked_at = now() where id = p_invitation_id;

  insert into public.audit_log (actor_id, action, table_name, record_id, old_data, new_data)
  values (v_uid, 'update', 'invitations', p_invitation_id,
          jsonb_build_object('id', p_invitation_id, 'revoked_at', null),
          jsonb_build_object('id', p_invitation_id, 'revoked_at', now()));
end;
$$;

revoke all on function public.revoke_logistics_company_invitation(uuid) from public, anon;
grant execute on function public.revoke_logistics_company_invitation(uuid) to authenticated;

-- RPC: the links sent to clients and carriers, the latest 100: who, until
-- when, and the company that took it. Never the token or its hash.
create function public.logistics_company_invitations()
returns table (
  id uuid,
  kind public.invitation_kind,
  invitee_name text,
  created_at timestamptz,
  expires_at timestamptz,
  accepted_at timestamptz,
  revoked_at timestamptz,
  created_by_name text,
  accepted_company_id uuid,
  accepted_company_name text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if (select auth.uid()) is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not (public.is_logistics() or public.has_logistics_permission('directory.invite')) then
    raise exception 'only Logística reads these invitations' using errcode = '42501';
  end if;
  return query
  select i.id, i.kind, i.invitee_name, i.created_at, i.expires_at, i.accepted_at, i.revoked_at,
         (select p.full_name from public.profiles p where p.id = i.created_by),
         c.id, c.legal_name
  from public.invitations i
  left join public.profiles ap on ap.id = i.accepted_by
  left join public.companies c on c.id = ap.company_id
  where i.kind in ('client_company', 'carrier_company')
  order by i.created_at desc, i.id
  limit 100;
end;
$$;

revoke all on function public.logistics_company_invitations() from public, anon;
grant execute on function public.logistics_company_invitations() to authenticated;

-- RPC: the account of an invited company takes the link. The caller registered
-- the company (a client for `client_company`, a Gerente for `carrier_company`);
-- the link is spent and says which company took it. The same error for an
-- unknown, used, revoked or expired link and for one whose sender may no longer
-- invite.
create function public.accept_company_invitation(p_token text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_profile public.profiles%rowtype;
  v_company public.companies%rowtype;
  v_hash bytea := public.invitation_token_hash(p_token);
  v_invitation public.invitations%rowtype;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  select * into v_profile from public.profiles where id = v_uid;
  if not found or v_profile.company_id is null or v_profile.role not in ('shipper', 'manager') then
    raise exception 'only the account of a registered company can take this invitation' using errcode = '42501';
  end if;
  select * into v_company from public.companies where id = v_profile.company_id and archived_at is null;
  if not found then
    raise exception 'only the account of a registered company can take this invitation' using errcode = '42501';
  end if;

  if v_hash is not null then
    select * into v_invitation from public.invitations where token_hash = v_hash for update;
  end if;
  if v_invitation.id is null
     or v_invitation.kind not in ('client_company', 'carrier_company')
     or v_invitation.accepted_at is not null
     or v_invitation.revoked_at is not null
     or v_invitation.expires_at <= now()
     or not public.logistics_may_invite(v_invitation.created_by) then
    raise exception 'invalid or expired invitation' using errcode = '22023';
  end if;
  if (v_invitation.kind = 'client_company' and v_company.type <> 'shipper')
     or (v_invitation.kind = 'carrier_company' and v_company.type <> 'carrier') then
    raise exception 'this invitation is for another kind of company' using errcode = '42501';
  end if;

  update public.invitations
  set accepted_at = now(), accepted_by = v_uid
  where id = v_invitation.id;

  insert into public.audit_log (actor_id, action, table_name, record_id, company_id, new_data)
  values (v_uid, 'update', 'invitations', v_invitation.id, v_company.id,
          jsonb_build_object('id', v_invitation.id, 'kind', v_invitation.kind, 'accepted_by', v_uid));

  return v_company.id;
end;
$$;

revoke all on function public.accept_company_invitation(text) from public, anon;
grant execute on function public.accept_company_invitation(text) to authenticated;

-- invitation_preview: Same as 20261227000200_logistics_team.sql, except a link of
-- a client or a carrier (no company, no units) answers with the inviter and
-- invitee names and the expiry, and is dead when its sender may no longer
-- invite. Same signature, row type and grants.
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

  if v_invitation.kind = 'logistics_employee' then
    if not exists (
      select 1 from public.profiles p where p.id = v_invitation.created_by and p.role = 'logistics'
    ) then
      raise exception 'invalid or expired invitation' using errcode = '22023';
    end if;
    return query
    select v_invitation.kind,
           null::text,
           '{}'::text[],
           (select p.full_name from public.profiles p where p.id = v_invitation.created_by),
           v_invitation.invitee_name,
           v_invitation.expires_at,
           null::text;
    return;
  end if;

  if v_invitation.kind in ('client_company', 'carrier_company') then
    if not public.logistics_may_invite(v_invitation.created_by) then
      raise exception 'invalid or expired invitation' using errcode = '22023';
    end if;
    return query
    select v_invitation.kind,
           null::text,
           '{}'::text[],
           (select p.full_name from public.profiles p where p.id = v_invitation.created_by),
           v_invitation.invitee_name,
           v_invitation.expires_at,
           null::text;
    return;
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

revoke all on function public.invitation_preview(text) from public;
grant execute on function public.invitation_preview(text) to anon, authenticated, service_role;
