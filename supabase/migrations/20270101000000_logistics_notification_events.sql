-- Logistics notification events.
-- Adds only the events missing from the audit (docs/plan-notificaciones-logistica.md):
-- load submitted, quote accepted/rejected, carrier offer, trip confirmed,
-- incident reported, document expiring and payment overdue.
-- Reuses public.enqueue_notification; dispatch-notifications handles push and email.
-- Recipients are resolved from the logistics owner and the employee permission.
-- Payloads carry ids only, never prices, so no rate leaks across profiles.

-- 1. New notification types
alter type public.notification_type add value if not exists 'logistics_load_submitted';
alter type public.notification_type add value if not exists 'logistics_quote_accepted';
alter type public.notification_type add value if not exists 'logistics_quote_rejected';
alter type public.notification_type add value if not exists 'logistics_offer_received';
alter type public.notification_type add value if not exists 'logistics_trip_confirmed';
alter type public.notification_type add value if not exists 'logistics_incident_reported';
alter type public.notification_type add value if not exists 'logistics_document_expiring';
alter type public.notification_type add value if not exists 'logistics_payment_overdue';

-- 2. Dedup keys so scheduled jobs and repeated transitions never re-send
create table if not exists public.notification_dedup (
  dedup_key text primary key,
  created_at timestamptz not null default now()
);

alter table public.notification_dedup enable row level security;
-- No policies: only security definer functions and the service role touch this table.
revoke all on public.notification_dedup from anon, authenticated;

create or replace function public.claim_notification_dedup(p_key text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inserted integer;
begin
  insert into public.notification_dedup (dedup_key)
  values (p_key)
  on conflict (dedup_key) do nothing;
  get diagnostics v_inserted = row_count;
  return v_inserted > 0;
end;
$$;

revoke all on function public.claim_notification_dedup(text) from public, anon, authenticated;

-- 3. Recipient resolution: owner plus active employees holding the notifications permission
create or replace function public.logistics_notification_recipients(p_company_id uuid)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select c.owner_id
  from public.logistics_companies c
  where c.id = p_company_id
  union
  select e.user_id
  from public.logistics_employees e
  where e.company_id = p_company_id
    and e.is_active
    and 'notifications' = any (e.permissions);
$$;

revoke all on function public.logistics_notification_recipients(uuid) from public, anon, authenticated;

-- 4. Fan-out helper: enqueue one notification per recipient (ids only in payload)
create or replace function public.notify_logistics_company(
  p_company_id uuid,
  p_type text,
  p_entity_id uuid,
  p_dedup_key text,
  p_extra jsonb default '{}'::jsonb
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_recipient uuid;
  v_count integer := 0;
begin
  if p_company_id is null or p_entity_id is null then
    return 0;
  end if;

  if not public.claim_notification_dedup(p_dedup_key) then
    return 0;
  end if;

  for v_recipient in
    select * from public.logistics_notification_recipients(p_company_id)
  loop
    perform public.enqueue_notification(
      v_recipient,
      p_type::public.notification_type,
      jsonb_build_object('entity_id', p_entity_id, 'logistics_company_id', p_company_id) || p_extra
    );
    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

revoke all on function public.notify_logistics_company(uuid, text, uuid, text, jsonb)
  from public, anon, authenticated;

-- 5. Generic AFTER trigger: TG_ARGV[0] is the notification type.
-- The company id is read from the row's logistics_company_id column.
-- Transition filtering is done with WHEN clauses on each trigger.
create or replace function public.trg_notify_logistics_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb := to_jsonb(new);
  v_company uuid := nullif(v_row ->> 'logistics_company_id', '')::uuid;
  v_entity uuid := nullif(v_row ->> 'id', '')::uuid;
  v_type text := tg_argv[0];
begin
  perform public.notify_logistics_company(
    v_company,
    v_type,
    v_entity,
    v_type || ':' || tg_table_name || ':' || coalesce(v_entity::text, '') || ':' || coalesce(v_row ->> 'status', 'new')
  );
  return new;
end;
$$;

revoke all on function public.trg_notify_logistics_event() from public, anon, authenticated;

-- 6. Install the triggers only on tables that exist, so the migration is re-runnable.
do $$
begin
  if to_regclass('public.loads') is not null then
    drop trigger if exists notify_logistics_load_submitted on public.loads;
    create trigger notify_logistics_load_submitted
      after update of status on public.loads
      for each row
      when (new.status::text = 'submitted' and old.status is distinct from new.status)
      execute function public.trg_notify_logistics_event('logistics_load_submitted');
  end if;

  if to_regclass('public.quotes') is not null then
    drop trigger if exists notify_logistics_quote_accepted on public.quotes;
    create trigger notify_logistics_quote_accepted
      after update of status on public.quotes
      for each row
      when (new.status::text = 'accepted' and old.status is distinct from new.status)
      execute function public.trg_notify_logistics_event('logistics_quote_accepted');

    drop trigger if exists notify_logistics_quote_rejected on public.quotes;
    create trigger notify_logistics_quote_rejected
      after update of status on public.quotes
      for each row
      when (new.status::text = 'rejected' and old.status is distinct from new.status)
      execute function public.trg_notify_logistics_event('logistics_quote_rejected');
  end if;

  if to_regclass('public.carrier_offers') is not null then
    drop trigger if exists notify_logistics_offer_received on public.carrier_offers;
    create trigger notify_logistics_offer_received
      after insert on public.carrier_offers
      for each row
      execute function public.trg_notify_logistics_event('logistics_offer_received');
  end if;

  if to_regclass('public.trips') is not null then
    drop trigger if exists notify_logistics_trip_confirmed on public.trips;
    create trigger notify_logistics_trip_confirmed
      after update of status on public.trips
      for each row
      when (new.status::text = 'confirmed' and old.status is distinct from new.status)
      execute function public.trg_notify_logistics_event('logistics_trip_confirmed');
  end if;

  if to_regclass('public.incidents') is not null then
    drop trigger if exists notify_logistics_incident_reported on public.incidents;
    create trigger notify_logistics_incident_reported
      after insert on public.incidents
      for each row
      execute function public.trg_notify_logistics_event('logistics_incident_reported');
  end if;
end;
$$;

-- 7. Scheduled jobs: documents about to expire and overdue payments.
-- The dedup key includes the due date, so each item notifies once per due date.
create or replace function public.enqueue_logistics_expiring_documents(p_days integer default 15)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc record;
  v_total integer := 0;
begin
  if to_regclass('public.documents') is null then
    return 0;
  end if;

  for v_doc in
    execute format(
      'select id, logistics_company_id, expires_at from public.documents
       where logistics_company_id is not null
         and expires_at is not null
         and expires_at::date between current_date and current_date + %s',
      p_days
    )
  loop
    v_total := v_total + public.notify_logistics_company(
      v_doc.logistics_company_id,
      'logistics_document_expiring',
      v_doc.id,
      'logistics_document_expiring:' || v_doc.id::text || ':' || v_doc.expires_at::date::text
    );
  end loop;

  return v_total;
end;
$$;

create or replace function public.enqueue_logistics_overdue_payments()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pay record;
  v_total integer := 0;
begin
  if to_regclass('public.payments') is null then
    return 0;
  end if;

  for v_pay in
    execute
      'select id, logistics_company_id, due_date from public.payments
       where logistics_company_id is not null
         and due_date is not null
         and due_date::date < current_date
         and status::text in (''pending'', ''overdue'')'
  loop
    v_total := v_total + public.notify_logistics_company(
      v_pay.logistics_company_id,
      'logistics_payment_overdue',
      v_pay.id,
      'logistics_payment_overdue:' || v_pay.id::text || ':' || v_pay.due_date::date::text
    );
  end loop;

  return v_total;
end;
$$;

revoke all on function public.enqueue_logistics_expiring_documents(integer) from public, anon, authenticated;
revoke all on function public.enqueue_logistics_overdue_payments() from public, anon, authenticated;

do $$
begin
  if to_regnamespace('cron') is not null then
    perform cron.schedule(
      'logistics-expiring-documents',
      '0 14 * * *',
      'select public.enqueue_logistics_expiring_documents()'
    );
    perform cron.schedule(
      'logistics-overdue-payments',
      '15 14 * * *',
      'select public.enqueue_logistics_overdue_payments()'
    );
  end if;
end;
$$;