-- Logistics directory: manual document review, immutable review history and invitations.
--
-- Assumed existing schema (from the automatic verification block):
--   public.profiles(id, role, full_name, email)              -- role: client|carrier|operator|logistics|admin
--   public.vehicles(id, plate, carrier_id)
--   public.verification_documents(id, entity_kind, entity_id, owner_id, doc_type,
--                                 status, signals jsonb, updated_at)
--       status: pending | validated | manual_review | approved | rejected | correction_requested
--   public.notifications(id, user_id, type, payload jsonb, created_at)
-- Status transitions on documents only happen through the RPCs defined here
-- (or the existing automatic verification flow, which is not modified).

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function public.logistics_is_staff()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and p.role::text in ('logistics', 'admin')
  );
$$;

revoke all on function public.logistics_is_staff() from public;
grant execute on function public.logistics_is_staff() to authenticated;

create or replace function public.logistics_entity_name(p_kind text, p_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
    when p_kind = 'vehicle' then (select v.plate from public.vehicles v where v.id = p_id)
    else (select coalesce(p.full_name, p.email) from public.profiles p where p.id = p_id)
  end;
$$;

revoke all on function public.logistics_entity_name(text, uuid) from public;
grant execute on function public.logistics_entity_name(text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- verification_reviews: immutable review history
-- ---------------------------------------------------------------------------

create table public.verification_reviews (
  id uuid primary key default gen_random_uuid(),
  entity_kind text not null check (entity_kind in ('client', 'carrier', 'vehicle', 'operator')),
  entity_id uuid not null,
  document_id uuid not null references public.verification_documents (id),
  reviewer_id uuid not null references public.profiles (id),
  decision text not null check (decision in ('approve', 'reject', 'request_correction')),
  reason text,
  signals jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint verification_reviews_reason_required check (
    decision = 'approve' or length(btrim(coalesce(reason, ''))) > 0
  )
);

create index verification_reviews_entity_idx
  on public.verification_reviews (entity_kind, entity_id, created_at desc);
create index verification_reviews_document_idx
  on public.verification_reviews (document_id, created_at desc);

alter table public.verification_reviews enable row level security;

create policy verification_reviews_select_staff
  on public.verification_reviews
  for select
  to authenticated
  using (public.logistics_is_staff());

revoke all on public.verification_reviews from anon, authenticated;
grant select on public.verification_reviews to authenticated;

create or replace function public.verification_reviews_immutable()
returns trigger
language plpgsql
as $$
begin
  raise exception 'verification_reviews is immutable' using errcode = '42501';
end;
$$;

create trigger verification_reviews_no_update
  before update or delete on public.verification_reviews
  for each row execute function public.verification_reviews_immutable();

-- ---------------------------------------------------------------------------
-- account_invitations
-- ---------------------------------------------------------------------------

create table public.account_invitations (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('client', 'carrier')),
  email text,
  phone text,
  invited_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now(),
  constraint account_invitations_contact_required check (
    coalesce(btrim(email), '') <> '' or coalesce(btrim(phone), '') <> ''
  )
);

alter table public.account_invitations enable row level security;

create policy account_invitations_select_staff
  on public.account_invitations
  for select
  to authenticated
  using (public.logistics_is_staff());

revoke all on public.account_invitations from anon, authenticated;
grant select on public.account_invitations to authenticated;

-- ---------------------------------------------------------------------------
-- Notification: document enters manual review -> notify logistics
-- ---------------------------------------------------------------------------

create or replace function public.verification_documents_notify_manual_review()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'manual_review'
     and (tg_op = 'INSERT' or old.status is distinct from new.status) then
    insert into public.notifications (user_id, type, payload)
    select p.id,
           'verification_pending_review',
           jsonb_build_object(
             'document_id', new.id,
             'entity_kind', new.entity_kind,
             'entity_id', new.entity_id,
             'doc_type', new.doc_type
           )
    from public.profiles p
    where p.role::text = 'logistics';
  end if;
  return new;
end;
$$;

create trigger verification_documents_notify_manual_review
  after insert or update of status on public.verification_documents
  for each row execute function public.verification_documents_notify_manual_review();

-- ---------------------------------------------------------------------------
-- RPC: logistics_directory_list
-- ---------------------------------------------------------------------------

create or replace function public.logistics_directory_list(
  p_kind text,
  p_search text default null,
  p_status text default null,
  p_limit integer default 25,
  p_offset integer default 0
)
returns table (
  kind text,
  id uuid,
  name text,
  verification_status text,
  pending_count integer,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.logistics_is_staff() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_kind not in ('client', 'carrier', 'vehicle', 'operator') then
    raise exception 'invalid_kind' using errcode = '22023';
  end if;

  return query
  with entities as (
    select p_kind as e_kind, p.id as e_id,
           coalesce(p.full_name, p.email) as e_name, now() as e_created
    from public.profiles p
    where p_kind <> 'vehicle' and p.role::text = p_kind
    union all
    select 'vehicle', v.id, v.plate, now()
    from public.vehicles v
    where p_kind = 'vehicle'
  ),
  agg as (
    select e.e_kind, e.e_id, e.e_name, e.e_created,
           count(d.id) as total,
           count(d.id) filter (where d.status in ('manual_review', 'correction_requested'))::integer as pending,
           count(d.id) filter (where d.status = 'rejected') as rejected,
           count(d.id) filter (where d.status in ('validated', 'approved')) as ok
    from entities e
    left join public.verification_documents d
      on d.entity_kind = e.e_kind and d.entity_id = e.e_id
    group by e.e_kind, e.e_id, e.e_name, e.e_created
  )
  select a.e_kind, a.e_id, a.e_name,
         case
           when a.total = 0 then 'unverified'
           when a.rejected > 0 then 'rejected'
           when a.pending > 0 then 'pending'
           when a.ok = a.total then 'verified'
           else 'pending'
         end as verification_status,
         a.pending,
         a.e_created
  from agg a
  where (p_search is null or btrim(p_search) = '' or a.e_name ilike '%' || btrim(p_search) || '%')
    and (
      p_status is null
      or p_status = (
        case
          when a.total = 0 then 'unverified'
          when a.rejected > 0 then 'rejected'
          when a.pending > 0 then 'pending'
          when a.ok = a.total then 'verified'
          else 'pending'
        end
      )
    )
  order by a.pending desc, a.e_name
  limit greatest(least(coalesce(p_limit, 25), 100), 1)
  offset greatest(coalesce(p_offset, 0), 0);
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: logistics_review_queue
-- ---------------------------------------------------------------------------

create or replace function public.logistics_review_queue(
  p_limit integer default 50,
  p_offset integer default 0
)
returns table (
  document_id uuid,
  entity_kind text,
  entity_id uuid,
  entity_name text,
  doc_type text,
  signals jsonb,
  updated_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.logistics_is_staff() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return query
  select d.id, d.entity_kind, d.entity_id,
         public.logistics_entity_name(d.entity_kind, d.entity_id),
         d.doc_type, d.signals, d.updated_at
  from public.verification_documents d
  where d.status = 'manual_review'
  order by d.updated_at asc
  limit greatest(least(coalesce(p_limit, 50), 200), 1)
  offset greatest(coalesce(p_offset, 0), 0);
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: logistics_review_document
-- ---------------------------------------------------------------------------

create or replace function public.logistics_review_document(
  p_document_id uuid,
  p_decision text,
  p_reason text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_doc public.verification_documents%rowtype;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_new_status text;
  v_review_id uuid;
begin
  if not public.logistics_is_staff() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_decision not in ('approve', 'reject', 'request_correction') then
    raise exception 'invalid_decision' using errcode = '22023';
  end if;
  if p_decision <> 'approve' and v_reason is null then
    raise exception 'reason_required' using errcode = '22023';
  end if;

  select * into v_doc
  from public.verification_documents
  where id = p_document_id
  for update;

  if not found then
    raise exception 'document_not_found' using errcode = 'P0002';
  end if;
  -- Automatically validated (or already decided) documents cannot be reviewed.
  if v_doc.status <> 'manual_review' then
    raise exception 'document_not_reviewable' using errcode = '55000';
  end if;

  v_new_status := case p_decision
    when 'approve' then 'approved'
    when 'reject' then 'rejected'
    else 'correction_requested'
  end;

  update public.verification_documents
  set status = v_new_status, updated_at = now()
  where id = v_doc.id;

  insert into public.verification_reviews
    (entity_kind, entity_id, document_id, reviewer_id, decision, reason, signals)
  values
    (v_doc.entity_kind, v_doc.entity_id, v_doc.id, auth.uid(), p_decision, v_reason,
     coalesce(v_doc.signals, '{}'::jsonb))
  returning id into v_review_id;

  if p_decision in ('reject', 'request_correction') and v_doc.owner_id is not null then
    insert into public.notifications (user_id, type, payload)
    values (
      v_doc.owner_id,
      'verification_correction_requested',
      jsonb_build_object(
        'document_id', v_doc.id,
        'entity_kind', v_doc.entity_kind,
        'entity_id', v_doc.entity_id,
        'doc_type', v_doc.doc_type,
        'decision', p_decision,
        'reason', v_reason
      )
    );
  end if;

  return v_review_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: logistics_review_history
-- ---------------------------------------------------------------------------

create or replace function public.logistics_review_history(
  p_entity_kind text,
  p_entity_id uuid
)
returns table (
  id uuid,
  document_id uuid,
  reviewer_id uuid,
  reviewer_name text,
  decision text,
  reason text,
  signals jsonb,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.logistics_is_staff() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return query
  select r.id, r.document_id, r.reviewer_id,
         coalesce(p.full_name, p.email),
         r.decision, r.reason, r.signals, r.created_at
  from public.verification_reviews r
  left join public.profiles p on p.id = r.reviewer_id
  where r.entity_kind = p_entity_kind
    and r.entity_id = p_entity_id
  order by r.created_at desc;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: logistics_invite_account
-- ---------------------------------------------------------------------------

create or replace function public.logistics_invite_account(
  p_kind text,
  p_email text default null,
  p_phone text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_phone text := nullif(btrim(coalesce(p_phone, '')), '');
  v_id uuid;
begin
  if not public.logistics_is_staff() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_kind not in ('client', 'carrier') then
    raise exception 'invalid_kind' using errcode = '22023';
  end if;
  if v_email is null and v_phone is null then
    raise exception 'contact_required' using errcode = '22023';
  end if;
  if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'invalid_email' using errcode = '22023';
  end if;

  insert into public.account_invitations (kind, email, phone, invited_by)
  values (p_kind, v_email, v_phone, auth.uid())
  returning id into v_id;

  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants: RPCs only for authenticated users (role checked inside)
-- ---------------------------------------------------------------------------

revoke all on function public.logistics_directory_list(text, text, text, integer, integer) from public;
revoke all on function public.logistics_review_queue(integer, integer) from public;
revoke all on function public.logistics_review_document(uuid, text, text) from public;
revoke all on function public.logistics_review_history(text, uuid) from public;
revoke all on function public.logistics_invite_account(text, text, text) from public;

grant execute on function public.logistics_directory_list(text, text, text, integer, integer) to authenticated;
grant execute on function public.logistics_review_queue(integer, integer) to authenticated;
grant execute on function public.logistics_review_document(uuid, text, text) to authenticated;
grant execute on function public.logistics_review_history(text, uuid) to authenticated;
grant execute on function public.logistics_invite_account(text, text, text) to authenticated;