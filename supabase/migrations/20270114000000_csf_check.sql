-- M3 · The Constancia de Situación Fiscal checked against the SAT, and approved
-- on its own when everything agrees (M-D3, docs/plan-cierre-logistica.md).
--
--   * verification.csf_check (platform setting): `off`, `check` or `approve`.
--     It ships `off`: nothing is read and the SAT is not asked. With `check`
--     the result is only one more signal of the queue. Only `approve` approves.
--   * document_source_checks: the last check of each constancia: how it came
--     out, why (codes, never what the SAT answered) and whether it was approved
--     or reverted.
--   * claim_csf_check_service / finish_csf_check_service: the Edge Function
--     check-csf takes one constancia, reads the stored file and the SAT, and
--     gives back what it found. It does not approve: finish does, and only if the
--     conditions that live here also hold, on the locked rows: the document is
--     still pending, the RFC and the name of the company are the ones checked,
--     the requirement allows it (auto_review_eligible), the check digit of the
--     RFC is right, the RFC is on no list of the SAT, no person has turned down
--     a constancia of the company since the last one a person approved, and the
--     switch says so.
--   * companies_undo_automatic_approval: a company that is not approved yet and
--     changes its RFC or name loses its automatic approval: it is checked again.
--   * logistics_revert_automatic_approval: whoever verifies sends it back to
--     the manual queue, with a reason. It is never checked again.
--   * logistics_automatic_approvals: what was approved on its own.
--   * The two lists of the reviewer carry the check of each document.
--
-- Only the constancia, only of the company, never the company itself.
-- To stop it: turn the switch off. To revert the block: drop these functions
-- and the table, and run the two lists of 20261231001200 and 20261231001300
-- again.

insert into public.platform_settings (key, value, description) values
  ('verification.csf_check', '"off"',
   'Constancia de Situación Fiscal contra el SAT (M-D3): off (apagado), check (solo la señal en la cola) o approve (además se aprueba sola si todo coincide).')
on conflict (key) do nothing;

-- The requirement an automatic review may approve (D10-E1). The admin can turn
-- it off in the catalog; no other one has a check.
update public.document_requirements
set auto_review_eligible = true
where code = 'tax_status_certificate';

-- ---------------------------------------------------------------------------
-- The checks
-- ---------------------------------------------------------------------------
create table public.document_source_checks (
  document_id uuid primary key references public.documents (id) on delete cascade,
  -- The states and reasons of packages/shared/src/csf-check.ts.
  state text not null
    constraint document_source_checks_state_check
      check (state in ('checking', 'passed', 'partial', 'mismatch', 'unreadable', 'unreachable')),
  reasons text[] not null default '{}'
    constraint document_source_checks_reasons_check check (reasons <@ array[
      'file_unsupported', 'file_too_large', 'file_unreadable', 'qr_not_found', 'qr_not_validator',
      'qr_ambiguous', 'printed_unreadable', 'printed_doubtful', 'issue_date_unread', 'issued_long_ago',
      'regime_unread', 'needs_person', 'qr_rfc_mismatch', 'sat_not_found', 'sat_rfc_mismatch',
      'sat_name_mismatch', 'sat_not_active', 'printed_rfc_mismatch', 'printed_name_mismatch',
      'printed_idcif_mismatch', 'sat_unreachable', 'sat_unexpected', 'rfc_check_digit', 'sat_listed',
      'sat_lists_unknown', 'not_eligible', 'approval_off', 'expired']),
  -- What the constancia was compared with: another RFC or name is another check.
  rfc text not null,
  legal_name text not null,
  -- The page of the SAT its QR opens, read by the server from the stored file.
  qr_url text
    constraint document_source_checks_qr_url_check check (qr_url is null or public.is_sat_url(qr_url)),
  attempts integer not null default 1 constraint document_source_checks_attempts_check check (attempts > 0),
  -- One use: whoever holds it may finish this check.
  token uuid,
  claimed_at timestamptz not null default now(),
  checked_at timestamptz,
  next_attempt_at timestamptz,
  approved_at timestamptz,
  -- The approval it replaced, so that a revert can give it back.
  replaced_document_id uuid references public.documents (id) on delete set null,
  reverted_at timestamptz,
  reverted_by uuid,
  constraint document_source_checks_token_check check ((state = 'checking') = (token is not null)),
  constraint document_source_checks_revert_check check (reverted_at is null or approved_at is not null)
);

comment on table public.document_source_checks is
  'Last check of each Constancia de Situación Fiscal against the SAT (M3). Written only by claim_csf_check_service, '
  'finish_csf_check_service and logistics_revert_automatic_approval. Codes only: what the SAT answered is not kept.';

create index document_source_checks_approved_idx on public.document_source_checks (approved_at desc, document_id)
  where approved_at is not null;
create index document_source_checks_replaced_idx on public.document_source_checks (replaced_document_id)
  where replaced_document_id is not null;

revoke all on table public.document_source_checks from public, anon, authenticated;
-- Not the token: with the service key it would let a session finish a check.
grant select (document_id, state, reasons, rfc, legal_name, qr_url, attempts, claimed_at, checked_at,
              next_attempt_at, approved_at, replaced_document_id, reverted_at, reverted_by)
  on table public.document_source_checks to authenticated;
alter table public.document_source_checks enable row level security;

create policy document_source_checks_select_admin
on public.document_source_checks
for select
to authenticated
using ((select public.is_admin()));

-- ---------------------------------------------------------------------------
-- Internal helpers
-- ---------------------------------------------------------------------------
create function public.csf_check_mode()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select s.value #>> '{}' from public.platform_settings s
     where s.key = 'verification.csf_check' and s.value in ('"check"'::jsonb, '"approve"'::jsonb)),
    'off');
$$;

revoke all on function public.csf_check_mode() from public, anon, authenticated, service_role;

-- The SAT's modulo 11, as hasValidRfcCheckDigit in packages/shared/src/rfc.ts.
-- An RFC that does not carry it can still be registered (D58-E1); it is only
-- never approved on its own. The generic RFCs are of nobody.
create function public.rfc_is_own_with_check_digit(p_rfc text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_rfc ~ '^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{2}[0-9A]$', false)
     and p_rfc not in ('XAXX010101000', 'XEXX010101000')
     and right(p_rfc, 1) = case s.remainder when 0 then '0' when 1 then 'A' else (11 - s.remainder)::text end
  from (
    select sum(
      (strpos('0123456789ABCDEFGHIJKLMN&OPQRSTUVWXYZ Ñ', substr(lpad(p_rfc, 13, ' '), i, 1)) - 1) * (14 - i)
    ) % 11 as remainder
    from generate_series(1, 12) i
  ) s;
$$;

revoke all on function public.rfc_is_own_with_check_digit(text) from public, anon, authenticated, service_role;

-- The constancias that wait for a check, the ones never checked first:
--   * without a check, or with one of another RFC or name of the company;
--   * the SAT did not answer: up to 4 times, further apart each time;
--   * the check never came back (the worker died, 5 minutes): up to 3 times;
--   * it passed while the switch was not on `approve`, and now it is.
-- Never one that was reverted.
create function public.csf_checks_waiting(p_mode text)
returns table (document_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select d.id
  from public.documents d
  join public.document_requirements r on r.id = d.requirement_id and r.code = 'tax_status_certificate'
  join public.companies c on c.id = d.company_id and c.archived_at is null
  left join public.document_source_checks k on k.document_id = d.id
  where p_mode in ('check', 'approve')
    and d.status = 'pending_review' and d.archived_at is null and d.owner_type = 'company'
    and coalesce(c.rfc, '') <> '' and coalesce(c.legal_name, '') <> ''
    and k.reverted_at is null
    and (
      k.document_id is null
      or (k.state = 'checking' and k.claimed_at < now() - interval '5 minutes' and k.attempts < 3)
      or (k.state <> 'checking' and (k.rfc, k.legal_name) is distinct from (c.rfc, c.legal_name))
      or (k.state = 'unreachable' and k.attempts < 4 and k.next_attempt_at <= now())
      or (k.state = 'passed' and p_mode = 'approve' and 'approval_off' = any (k.reasons))
    )
  order by (k.document_id is not null), d.created_at, d.id;
$$;

revoke all on function public.csf_checks_waiting(text) from public, anon, authenticated, service_role;

-- What the reviewer sees of a check: null without one, or when a pending
-- document was compared with an RFC or a name the company no longer has.
create function public.document_source_check_json(p_document_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'state', k.state,
    'reasons', to_jsonb(k.reasons),
    'qr_url', k.qr_url,
    'checked_at', k.checked_at,
    'approved_at', k.approved_at,
    'reverted_at', k.reverted_at
  )
  from public.document_source_checks k
  join public.documents d on d.id = k.document_id
  join public.companies c on c.id = d.company_id
  where k.document_id = p_document_id
    and (d.status <> 'pending_review' or (k.rfc, k.legal_name) is not distinct from (c.rfc, c.legal_name));
$$;

revoke all on function public.document_source_check_json(uuid) from public, anon, authenticated, service_role;

-- Whether a person rejected, reverted or asked to correct a constancia of this
-- company and nobody has approved one since. Sending the same file again must
-- not undo that decision, so the next ones wait for a person. By company and
-- not by document: the history outlives the documents.
create function public.csf_needs_person(p_document_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  with reviews as (
    select v.previous_status, v.status, v.created_at
    from public.documents d
    join public.document_requirements r on r.id = d.requirement_id
    join public.verification_reviews v on v.company_id = d.company_id
      and v.subject = 'document' and v.source = 'manual'
      and (v.requirement_name = r.name
           or v.document_id in (select o.id from public.documents o
                                where o.company_id = d.company_id and o.requirement_id = d.requirement_id))
    where d.id = p_document_id
  )
  select exists (
    select 1 from reviews n
    where (n.status in ('rejected', 'correction_requested')
           or (n.previous_status = 'approved' and n.status = 'pending_review'))
      and not exists (select 1 from reviews a where a.status = 'approved' and a.created_at > n.created_at)
  );
$$;

revoke all on function public.csf_needs_person(uuid) from public, anon, authenticated, service_role;

-- An automatic approval is of the RFC and the name that were compared. While
-- the company is not approved its people may still change them, so the approval
-- does not outlive the change; the next check compares the new ones. In an
-- approved company only the staff changes them.
create function public.companies_undo_automatic_approval()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_document public.documents%rowtype;
begin
  for v_document in
    select d.*
    from public.documents d
    join public.document_source_checks k on k.document_id = d.id
    where d.company_id = new.id
      and d.status = 'approved' and d.archived_at is null and d.review_source = 'automatic'
      and k.approved_at is not null and k.reverted_at is null
    for update of d
  loop
    update public.documents d
    set status = 'pending_review', reviewed_by = null, reviewed_at = null, review_source = 'manual'
    where d.id = v_document.id;

    -- `automatic`: nobody decided it, so it does not count for csf_needs_person.
    insert into public.verification_reviews (
      subject, company_id, document_id, requirement_name, previous_status, status, notes, source
    )
    values (
      'document', v_document.company_id, v_document.id,
      (select r.name from public.document_requirements r where r.id = v_document.requirement_id),
      'approved', 'pending_review', 'La empresa cambió su RFC o su razón social después de la aprobación automática.',
      'automatic'
    );
    insert into public.audit_log (actor_id, action, table_name, record_id, company_id, old_data, new_data)
    values ((select auth.uid()), 'update', 'documents', v_document.id, v_document.company_id,
            jsonb_build_object('status', 'approved', 'review_source', 'automatic'),
            jsonb_build_object('status', 'pending_review', 'source_check', 'sat_csf', 'cause', 'company_changed'));
  end loop;
  return null;
end;
$$;

revoke all on function public.companies_undo_automatic_approval() from public, anon, authenticated, service_role;

create trigger companies_undo_automatic_approval
after update of rfc, legal_name on public.companies
for each row
when (new.status <> 'approved' and (old.rfc, old.legal_name) is distinct from (new.rfc, new.legal_name))
execute function public.companies_undo_automatic_approval();

-- ---------------------------------------------------------------------------
-- RPC (service_role): the next constancia to check, or null. The answer has
-- the only token that finish_csf_check_service takes for it.
-- ---------------------------------------------------------------------------
create function public.claim_csf_check_service()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mode text := public.csf_check_mode();
  v_id uuid;
  v_token uuid := gen_random_uuid();
  v_result jsonb;
begin
  if v_mode = 'off' then
    return null;
  end if;
  -- One claim at a time, so two calls never take the same document.
  perform pg_advisory_xact_lock(hashtextextended('claim_csf_check_service', 0));

  -- A file that three workers did not survive is left to the reviewers.
  update public.document_source_checks k
  set state = 'unreadable', reasons = array['file_unreadable'], token = null, checked_at = now()
  where k.state = 'checking' and k.claimed_at < now() - interval '5 minutes' and k.attempts >= 3;

  select w.document_id into v_id from public.csf_checks_waiting(v_mode) w limit 1;
  if v_id is null then
    return null;
  end if;

  insert into public.document_source_checks as k (document_id, state, rfc, legal_name, token)
  select d.id, 'checking', c.rfc, c.legal_name, v_token
  from public.documents d
  join public.companies c on c.id = d.company_id
  where d.id = v_id
  on conflict (document_id) do update
  set state = 'checking',
      reasons = '{}',
      -- Another RFC or name, or a check that had passed, starts to count again.
      attempts = case
        when k.state in ('checking', 'unreachable') and (k.rfc, k.legal_name) = (excluded.rfc, excluded.legal_name)
          then k.attempts + 1
        else 1
      end,
      rfc = excluded.rfc,
      legal_name = excluded.legal_name,
      qr_url = null,
      token = excluded.token,
      claimed_at = now(),
      checked_at = null,
      next_attempt_at = null;

  select jsonb_build_object(
    'document_id', d.id,
    'token', v_token,
    'storage_path', d.storage_path,
    'rfc', k.rfc,
    'legal_name', k.legal_name
  ) into v_result
  from public.documents d
  join public.document_source_checks k on k.document_id = d.id
  where d.id = v_id;
  return v_result;
end;
$$;

comment on function public.claim_csf_check_service() is
  'Takes the next constancia to check against the SAT (M3). Null while verification.csf_check is off or nothing waits. Service role only.';

revoke all on function public.claim_csf_check_service() from public, anon, authenticated;
grant execute on function public.claim_csf_check_service() to service_role;

-- ---------------------------------------------------------------------------
-- RPC (service_role): what the check found. Returns `approved`, `recorded`
-- (it waits for a person), `changed` (the company changed meanwhile: it is
-- checked again) or `stale` (another check took it, or it was already finished).
-- ---------------------------------------------------------------------------
create function public.finish_csf_check_service(
  p_document_id uuid,
  p_token uuid,
  p_state text,
  p_reasons text[],
  p_qr_url text default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_company public.companies%rowtype;
  v_document public.documents%rowtype;
  v_requirement public.document_requirements%rowtype;
  v_check public.document_source_checks%rowtype;
  v_reasons text[] := coalesce(p_reasons, '{}');
  v_sat text;
  v_approve boolean := false;
  v_replaced uuid;
begin
  if p_state is null or p_state not in ('passed', 'partial', 'mismatch', 'unreadable', 'unreachable') then
    raise exception 'invalid state' using errcode = '22023';
  end if;
  if (p_state = 'passed') <> (cardinality(v_reasons) = 0) then
    raise exception 'a check that did not pass needs its reasons, and only that one' using errcode = '22023';
  end if;

  -- The company before the document, as submit_document.
  select c.* into v_company
  from public.companies c
  where c.id = (select d.company_id from public.documents d where d.id = p_document_id)
  for update;
  select * into v_document from public.documents d where d.id = p_document_id for update;
  select * into v_check from public.document_source_checks k where k.document_id = p_document_id for update;
  if v_check.document_id is null or v_check.state <> 'checking' or v_check.token is distinct from p_token then
    return 'stale';
  end if;
  if (v_check.rfc, v_check.legal_name) is distinct from (v_company.rfc, v_company.legal_name) then
    delete from public.document_source_checks k where k.document_id = p_document_id;
    return 'changed';
  end if;

  if p_state = 'passed' then
    -- What passed is a page of the validator about this RFC, and no other.
    if p_qr_url is null or p_qr_url !~ (
      '^https://siat\.sat\.gob\.mx/app/qr/faces/pages/mobile/validadorqr\.jsf\?D1=10&D2=1&D3=[0-9]{11}_'
      || replace(replace(v_company.rfc, '&', '%26'), 'Ñ', '%C3%91') || '$'
    ) then
      raise exception 'the address is not the validator of this RFC' using errcode = '22023';
    end if;

    select * into v_requirement from public.document_requirements r where r.id = v_document.requirement_id;
    v_sat := public.logistics_sat_state(v_company.rfc);
    v_reasons := array_remove(array[
      case when public.csf_check_mode() <> 'approve' then 'approval_off' end,
      case when not v_requirement.auto_review_eligible or v_requirement.code <> 'tax_status_certificate'
           then 'not_eligible' end,
      case when not public.rfc_is_own_with_check_digit(v_company.rfc) then 'rfc_check_digit' end,
      case when v_sat = 'listed' then 'sat_listed' when v_sat <> 'clear' then 'sat_lists_unknown' end,
      case when v_document.expires_at <= now() or (v_requirement.requires_expiry and v_document.expires_at is null)
           then 'expired' end,
      case when public.csf_needs_person(v_document.id) then 'needs_person' end
    ], null);
    v_approve := cardinality(v_reasons) = 0
      and v_document.status = 'pending_review'
      and v_document.archived_at is null
      and v_company.archived_at is null
      and v_check.reverted_at is null;
  end if;

  if v_approve then
    -- Same as logistics_review_document: the approved one replaces the previous.
    with replaced as (
      update public.documents d
      set archived_at = now()
      where d.requirement_id = v_document.requirement_id
        and d.owner_type = v_document.owner_type
        and d.owner_id = v_document.owner_id
        and d.id <> v_document.id
        and d.status = 'approved'
        and d.archived_at is null
      returning d.id, d.created_at
    )
    select r.id into v_replaced from replaced r order by r.created_at desc limit 1;

    -- The trigger documents_record_review writes verification_reviews.
    update public.documents d
    set status = 'approved',
        review_notes = null,
        reviewed_by = null,
        reviewed_at = now(),
        review_source = 'automatic'
    where d.id = v_document.id;

    insert into public.audit_log (actor_id, action, table_name, record_id, company_id, old_data, new_data)
    values (null, 'update', 'documents', v_document.id, v_document.company_id,
            jsonb_build_object('status', v_document.status),
            jsonb_build_object('status', 'approved', 'review_source', 'automatic', 'source_check', 'sat_csf',
                               'replaced_document_id', v_replaced));
  end if;

  update public.document_source_checks k
  set state = p_state,
      reasons = v_reasons,
      qr_url = p_qr_url,
      token = null,
      checked_at = now(),
      -- 15 minutes, 1 hour and 4 hours.
      next_attempt_at = case when p_state = 'unreachable'
        then now() + interval '15 minutes' * power(4, least(v_check.attempts, 3) - 1) end,
      approved_at = case when v_approve then now() end,
      replaced_document_id = v_replaced
  where k.document_id = v_document.id;

  return case when v_approve then 'approved' else 'recorded' end;
end;
$$;

comment on function public.finish_csf_check_service(uuid, uuid, text, text[], text) is
  'Keeps what the check of a constancia found and approves the document only if every condition of M-D3 holds. Service role only.';

revoke all on function public.finish_csf_check_service(uuid, uuid, text, text[], text) from public, anon, authenticated;
grant execute on function public.finish_csf_check_service(uuid, uuid, text, text[], text) to service_role;

-- ---------------------------------------------------------------------------
-- RPC: send an automatic approval back to the manual queue. The constancia it
-- had replaced is the current one again while it is still good. If the company
-- already sent a newer one, that one is reviewed and this one is archived.
-- ---------------------------------------------------------------------------
create function public.logistics_revert_automatic_approval(p_document_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_reason text := nullif(btrim(p_reason), '');
  v_company_id uuid;
  v_document public.documents%rowtype;
  v_check public.document_source_checks%rowtype;
  v_newer boolean;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not public.logistics_can_verify() then
    raise exception 'only Logística reviews documents' using errcode = '42501';
  end if;
  if v_reason is null then
    raise exception 'a revert needs a reason' using errcode = '22023';
  end if;
  if char_length(v_reason) > 2000 then
    raise exception 'notes are too long' using errcode = '22023';
  end if;

  select c.id into v_company_id
  from public.companies c
  where c.id = (select d.company_id from public.documents d where d.id = p_document_id)
    and c.archived_at is null
  for update;
  if not found then
    raise exception 'document not found' using errcode = '22023';
  end if;
  select * into v_document from public.documents d where d.id = p_document_id for update;
  select * into v_check from public.document_source_checks k where k.document_id = p_document_id for update;
  if v_document.status <> 'approved' or v_document.archived_at is not null
     or v_document.review_source <> 'automatic' or v_check.approved_at is null
     or v_check.reverted_at is not null then
    raise exception 'document is not an automatic approval in force' using errcode = '55000';
  end if;

  v_newer := exists (
    select 1 from public.documents d
    where d.requirement_id = v_document.requirement_id
      and d.owner_type = v_document.owner_type
      and d.owner_id = v_document.owner_id
      and d.id <> v_document.id
      and d.status in ('pending_review', 'correction_requested')
      and d.archived_at is null
  );

  update public.documents d
  set status = 'pending_review',
      review_notes = null,
      reviewed_by = null,
      reviewed_at = null,
      review_source = 'manual',
      archived_at = case when v_newer then now() end
  where d.id = v_document.id;

  update public.documents d
  set archived_at = null
  where d.id = v_check.replaced_document_id
    and d.status = 'approved'
    and (d.expires_at is null or d.expires_at > now());

  update public.document_source_checks k
  set reverted_at = now(), reverted_by = v_uid
  where k.document_id = v_document.id;

  -- The trigger only writes decisions; going back to the queue is one here.
  -- audit_log gets the change of each document from documents_audit_admin.
  insert into public.verification_reviews (
    subject, company_id, document_id, requirement_name, previous_status, status,
    notes, reviewer_id, reviewer_role, source
  )
  values (
    'document', v_document.company_id, v_document.id,
    (select r.name from public.document_requirements r where r.id = v_document.requirement_id),
    'approved', 'pending_review', v_reason, v_uid, public.auth_role(), 'manual'
  );
end;
$$;

comment on function public.logistics_revert_automatic_approval(uuid, text) is
  'Sends a document approved on its own back to the manual queue, with a reason (M3). Principal or directory.verify.';

revoke all on function public.logistics_revert_automatic_approval(uuid, text) from public, anon;
grant execute on function public.logistics_revert_automatic_approval(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- RPC: what was approved on its own, newest first, and how the switch stands.
-- ---------------------------------------------------------------------------
create function public.logistics_automatic_approvals(
  p_limit integer default 10,
  p_offset integer default 0
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_items jsonb;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not public.logistics_can_verify() then
    raise exception 'only Logística reviews documents' using errcode = '42501';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception 'p_limit must be between 1 and 100' using errcode = '22023';
  end if;
  if p_offset is null or p_offset < 0 then
    raise exception 'p_offset must be 0 or more' using errcode = '22023';
  end if;

  perform public.logistics_directory_record_view(v_uid, 'verification_queue', null);

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', q.document_id,
    'company_id', q.company_id,
    'company_name', q.legal_name,
    'requirement_name', q.name,
    'approved_at', q.approved_at,
    'reverted_at', q.reverted_at,
    'in_force', q.in_force,
    -- The file of the company does not list archived documents.
    'listed', q.listed
  ) order by q.approved_at desc, q.document_id), '[]'::jsonb)
  into v_items
  from (
    select k.document_id, d.company_id, c.legal_name, r.name, k.approved_at, k.reverted_at,
           (k.reverted_at is null and d.status = 'approved' and d.archived_at is null
            and d.review_source = 'automatic' and c.archived_at is null) as in_force,
           (d.archived_at is null and c.archived_at is null) as listed
    from public.document_source_checks k
    join public.documents d on d.id = k.document_id
    join public.companies c on c.id = d.company_id
    join public.document_requirements r on r.id = d.requirement_id
    where k.approved_at is not null
    order by k.approved_at desc, k.document_id
    limit p_limit offset p_offset
  ) q;

  return jsonb_build_object(
    'mode', public.csf_check_mode(),
    'items', v_items,
    'total', (select count(*) from public.document_source_checks k where k.approved_at is not null),
    'limit', p_limit,
    'offset', p_offset
  );
end;
$$;

comment on function public.logistics_automatic_approvals(integer, integer) is
  'One page of the documents approved on their own (M3) and the state of the switch. Principal or directory.verify; audited once per 10 minutes.';

revoke all on function public.logistics_automatic_approvals(integer, integer) from public, anon;
grant execute on function public.logistics_automatic_approvals(integer, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- What changes in functions that exist: one text each. It stops the migration
-- if the text is not there, so a later change of theirs is never lost.
-- ---------------------------------------------------------------------------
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

-- The reviewer's lists carry the check of each document.
select pg_temp.patch_function(
  'public.logistics_verification_queue_documents(integer, integer)',
  $p$'csf_qr_url', q.csf_qr_url$p$,
  $p$'csf_qr_url', q.csf_qr_url, 'source_check', public.document_source_check_json(q.id)$p$, 1);
select pg_temp.patch_function(
  'public.logistics_verification_company_documents(uuid, integer, integer, uuid)',
  $p$'csf_qr_url', q.csf_qr_url$p$,
  $p$'csf_qr_url', q.csf_qr_url, 'source_check', public.document_source_check_json(q.id)$p$, 1);

-- The admin changes the switch as any other setting.
select pg_temp.patch_function(
  'public.admin_set_platform_setting(text, jsonb)',
  $p$    when 'support.whatsapp' then$p$,
  $p$    when 'verification.csf_check' then
      -- M3: packages/shared/src/csf-check.ts (CSF_CHECK_MODES).
      if jsonb_typeof(p_value) is distinct from 'string' or (p_value #>> '{}') not in ('off', 'check', 'approve') then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    when 'support.whatsapp' then$p$, 1);

-- pg_cron calls it every 2 minutes at most: 30 an hour, and some manual ones.
select pg_temp.patch_function(
  'public.rate_limit_policy(text)',
  $p$('import-sat-lists', 'service', 10, 3600)$p$,
  $p$('import-sat-lists', 'service', 10, 3600),
    -- M3: one constancia per call; it is also the limit of what the SAT is asked.
    ('check-csf', 'service', 40, 3600)$p$, 1);

-- ---------------------------------------------------------------------------
-- Cron: asks check-csf for one constancia, only when the switch is on and one
-- waits. The secrets are the ones of invoke_sat_list_imports. The function is
-- not on AWS (infra/functions/edge/catalog.ts).
-- ---------------------------------------------------------------------------
create function public.invoke_csf_checks()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mode text := public.csf_check_mode();
  v_url text;
  v_secret text;
begin
  if v_mode = 'off' or not exists (select 1 from public.csf_checks_waiting(v_mode)) then
    return null;
  end if;
  select s.decrypted_secret into v_url from vault.decrypted_secrets s where s.name = 'notifications_dispatch_url';
  select s.decrypted_secret into v_secret from vault.decrypted_secrets s where s.name = 'notifications_dispatch_secret';
  if coalesce(v_secret, '') = '' or coalesce(v_url, '') !~ '/dispatch-notifications/?$' then
    return null;
  end if;
  return net.http_post(
    url := regexp_replace(v_url, '/dispatch-notifications/?$', '/check-csf'),
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-dispatch-secret', v_secret),
    timeout_milliseconds := 90000
  );
end;
$$;

revoke all on function public.invoke_csf_checks() from public, anon, authenticated, service_role;

select cron.schedule('check-csf', '*/2 * * * *', 'select public.invoke_csf_checks()');
