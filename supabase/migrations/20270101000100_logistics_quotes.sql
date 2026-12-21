-- Logística quotes for client loads.
--
-- Assumptions about existing schema (adjust names if they differ):
--   * public.loads(id, shipper_id -> profiles.id, status)
--   * public.profiles(id, role)
--   * loads.status accepts: 'pending_logistics', 'quoted', 'quote_accepted', 'published'
--
-- Carrier rate and margin never live in load_quotes (the only table the client
-- can read). They are kept in load_quote_internals, readable by Logística only.
-- Carrier offers (accept/reject/counteroffer) are handled in
-- 20270101000200_logistics_only_publishing.sql.
-- The minimum margin remains disabled but configurable through the existing
-- margin settings; this migration does not change it.

-- ---------------------------------------------------------------------------
-- Helper: is the current user Logística (owner profile JP or authorised employee)?
-- ---------------------------------------------------------------------------
create or replace function public.load_quotes_is_logistics()
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_ok boolean;
begin
  if v_uid is null then
    return false;
  end if;

  select exists (
    select 1
    from public.profiles p
    where p.id = v_uid
      and p.role::text in ('logistics_owner', 'logistics_employee')
  )
  into v_ok;

  return coalesce(v_ok, false);
end;
$$;

revoke all on function public.load_quotes_is_logistics() from public;
grant execute on function public.load_quotes_is_logistics() to authenticated;

-- ---------------------------------------------------------------------------
-- load_quotes: what the client sees (amounts excluding VAT, VAT and tolls apart)
-- ---------------------------------------------------------------------------
create table public.load_quotes (
  id uuid primary key default gen_random_uuid(),
  load_id uuid not null references public.loads (id) on delete cascade,
  version integer not null check (version > 0),
  amount_cents bigint not null check (amount_cents >= 0),
  vat_rate numeric(5, 4) not null default 0.16 check (vat_rate >= 0 and vat_rate <= 1),
  vat_cents bigint not null check (vat_cents >= 0),
  tolls_cents bigint not null default 0 check (tolls_cents >= 0),
  total_cents bigint generated always as (amount_cents + vat_cents + tolls_cents) stored,
  currency text not null default 'MXN',
  status text not null default 'sent'
    check (status in ('sent', 'accepted', 'rejected', 'superseded')),
  valid_until timestamptz,
  notes text,
  rejection_reason text,
  created_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  unique (load_id, version)
);

-- At most one open quote and one accepted quote per load.
create unique index load_quotes_one_sent_per_load
  on public.load_quotes (load_id) where status = 'sent';
create unique index load_quotes_one_accepted_per_load
  on public.load_quotes (load_id) where status = 'accepted';
create index load_quotes_load_id_idx on public.load_quotes (load_id);

-- ---------------------------------------------------------------------------
-- load_quote_internals: Logística only (carrier rate and margin)
-- ---------------------------------------------------------------------------
create table public.load_quote_internals (
  quote_id uuid primary key references public.load_quotes (id) on delete cascade,
  carrier_rate_cents bigint check (carrier_rate_cents is null or carrier_rate_cents >= 0),
  margin_cents bigint,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- RLS: SELECT only; every write goes through the RPCs below.
-- ---------------------------------------------------------------------------
alter table public.load_quotes enable row level security;
alter table public.load_quote_internals enable row level security;

revoke all on public.load_quotes from anon, authenticated;
revoke all on public.load_quote_internals from anon, authenticated;
grant select on public.load_quotes to authenticated;
grant select on public.load_quote_internals to authenticated;

create policy load_quotes_select_client
  on public.load_quotes
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.loads l
      where l.id = load_quotes.load_id
        and l.shipper_id = auth.uid()
    )
  );

create policy load_quotes_select_logistics
  on public.load_quotes
  for select
  to authenticated
  using (public.load_quotes_is_logistics());

create policy load_quote_internals_select_logistics
  on public.load_quote_internals
  for select
  to authenticated
  using (public.load_quotes_is_logistics());

-- ---------------------------------------------------------------------------
-- RPC: logistics_send_quote (send a new quote or modify the open one)
-- ---------------------------------------------------------------------------
create or replace function public.logistics_send_quote(
  p_load_id uuid,
  p_amount_cents bigint,
  p_tolls_cents bigint default 0,
  p_vat_rate numeric default 0.16,
  p_valid_until timestamptz default null,
  p_notes text default null,
  p_carrier_rate_cents bigint default null,
  p_margin_cents bigint default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
  v_version integer;
  v_quote_id uuid;
  v_vat_cents bigint;
begin
  if not public.load_quotes_is_logistics() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  if p_amount_cents is null or p_amount_cents < 0 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  if coalesce(p_tolls_cents, 0) < 0 then
    raise exception 'invalid_tolls' using errcode = '22023';
  end if;
  if p_vat_rate is null or p_vat_rate < 0 or p_vat_rate > 1 then
    raise exception 'invalid_vat_rate' using errcode = '22023';
  end if;
  if p_valid_until is not null and p_valid_until <= now() then
    raise exception 'invalid_valid_until' using errcode = '22023';
  end if;

  select l.status::text
    into v_status
  from public.loads l
  where l.id = p_load_id
  for update;

  if not found then
    raise exception 'load_not_found' using errcode = 'P0002';
  end if;

  if v_status not in ('pending_logistics', 'quoted') then
    raise exception 'invalid_load_status' using errcode = '55000';
  end if;

  update public.load_quotes
     set status = 'superseded',
         responded_at = now()
   where load_id = p_load_id
     and status = 'sent';

  select coalesce(max(version), 0) + 1
    into v_version
  from public.load_quotes
  where load_id = p_load_id;

  -- VAT applies to the freight amount only; tolls are itemised and not double counted.
  v_vat_cents := round(p_amount_cents * p_vat_rate)::bigint;

  insert into public.load_quotes (
    load_id, version, amount_cents, vat_rate, vat_cents, tolls_cents,
    valid_until, notes, created_by
  )
  values (
    p_load_id, v_version, p_amount_cents, p_vat_rate, v_vat_cents,
    coalesce(p_tolls_cents, 0), p_valid_until, p_notes, auth.uid()
  )
  returning id into v_quote_id;

  if p_carrier_rate_cents is not null or p_margin_cents is not null then
    insert into public.load_quote_internals (quote_id, carrier_rate_cents, margin_cents)
    values (v_quote_id, p_carrier_rate_cents, p_margin_cents);
  end if;

  update public.loads
     set status = 'quoted'
   where id = p_load_id;

  return v_quote_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: client_accept_quote
-- ---------------------------------------------------------------------------
create or replace function public.client_accept_quote(p_quote_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_load_id uuid;
  v_status text;
  v_valid_until timestamptz;
  v_shipper uuid;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  select q.load_id, q.status, q.valid_until
    into v_load_id, v_status, v_valid_until
  from public.load_quotes q
  where q.id = p_quote_id;

  if not found then
    raise exception 'quote_not_found' using errcode = 'P0002';
  end if;

  select l.shipper_id
    into v_shipper
  from public.loads l
  where l.id = v_load_id
  for update;

  if v_shipper is distinct from auth.uid() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  -- Re-read the quote status now that the load row is locked.
  select q.status, q.valid_until
    into v_status, v_valid_until
  from public.load_quotes q
  where q.id = p_quote_id
  for update;

  if v_status <> 'sent' then
    raise exception 'invalid_quote_status' using errcode = '55000';
  end if;

  if v_valid_until is not null and v_valid_until <= now() then
    raise exception 'quote_expired' using errcode = '55000';
  end if;

  update public.load_quotes
     set status = 'accepted',
         responded_at = now()
   where id = p_quote_id;

  update public.loads
     set status = 'quote_accepted'
   where id = v_load_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: client_reject_quote
-- ---------------------------------------------------------------------------
create or replace function public.client_reject_quote(
  p_quote_id uuid,
  p_reason text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_load_id uuid;
  v_status text;
  v_shipper uuid;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  select q.load_id
    into v_load_id
  from public.load_quotes q
  where q.id = p_quote_id;

  if not found then
    raise exception 'quote_not_found' using errcode = 'P0002';
  end if;

  select l.shipper_id
    into v_shipper
  from public.loads l
  where l.id = v_load_id
  for update;

  if v_shipper is distinct from auth.uid() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  select q.status
    into v_status
  from public.load_quotes q
  where q.id = p_quote_id
  for update;

  if v_status <> 'sent' then
    raise exception 'invalid_quote_status' using errcode = '55000';
  end if;

  update public.load_quotes
     set status = 'rejected',
         rejection_reason = p_reason,
         responded_at = now()
   where id = p_quote_id;

  -- Back to Logística so it can send a new quote.
  update public.loads
     set status = 'pending_logistics'
   where id = v_load_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: logistics_publish_load (only after the client accepted a quote)
-- ---------------------------------------------------------------------------
create or replace function public.logistics_publish_load(p_load_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
begin
  if not public.load_quotes_is_logistics() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  select l.status::text
    into v_status
  from public.loads l
  where l.id = p_load_id
  for update;

  if not found then
    raise exception 'load_not_found' using errcode = 'P0002';
  end if;

  if v_status <> 'quote_accepted' then
    raise exception 'quote_not_accepted' using errcode = '55000';
  end if;

  if not exists (
    select 1
    from public.load_quotes q
    where q.load_id = p_load_id
      and q.status = 'accepted'
  ) then
    raise exception 'quote_not_accepted' using errcode = '55000';
  end if;

  update public.loads
     set status = 'published'
   where id = p_load_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Function privileges
-- ---------------------------------------------------------------------------
revoke all on function public.logistics_send_quote(uuid, bigint, bigint, numeric, timestamptz, text, bigint, bigint) from public;
revoke all on function public.client_accept_quote(uuid) from public;
revoke all on function public.client_reject_quote(uuid, text) from public;
revoke all on function public.logistics_publish_load(uuid) from public;

grant execute on function public.logistics_send_quote(uuid, bigint, bigint, numeric, timestamptz, text, bigint, bigint) to authenticated;
grant execute on function public.client_accept_quote(uuid) to authenticated;
grant execute on function public.client_reject_quote(uuid, text) to authenticated;
grant execute on function public.logistics_publish_load(uuid) to authenticated;