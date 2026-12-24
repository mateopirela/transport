-- Trip expenses, digital settlements and company rating summary.
--
-- Assumed existing schema (adjust names if they differ):
--   public.trips(id, carrier_company_id, operator_id, agreed_price_cents)
--   public.profiles(id, role, company_id)  -- roles: carrier_manager, carrier_coordinator
--   public.ratings(carrier_company_id, source, stars, comment, created_at)
--     where source = 'client' marks ratings received from clients (internal ones use another value)
--
-- Writes to the new tables happen only through the SECURITY DEFINER RPCs below.

-- ---------------------------------------------------------------------------
-- Helper: company of the current carrier manager/coordinator (null otherwise)
-- ---------------------------------------------------------------------------
create or replace function public.settlement_manager_company_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select p.company_id
  from public.profiles p
  where p.id = auth.uid()
    and p.role in ('carrier_manager', 'carrier_coordinator')
  limit 1
$$;

revoke all on function public.settlement_manager_company_id() from public, anon;
grant execute on function public.settlement_manager_company_id() to authenticated;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table public.trip_expenses (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips (id) on delete cascade,
  carrier_company_id uuid not null,
  category text not null
    check (category in ('fuel', 'tolls', 'per_diem', 'maintenance', 'other')),
  amount_cents bigint not null check (amount_cents > 0),
  note text check (note is null or char_length(note) <= 500),
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index trip_expenses_trip_idx on public.trip_expenses (trip_id);
create index trip_expenses_company_idx on public.trip_expenses (carrier_company_id);

create table public.trip_settlements (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null unique references public.trips (id) on delete cascade,
  carrier_company_id uuid not null,
  operator_id uuid,
  status text not null default 'draft'
    check (status in ('draft', 'issued', 'paid')),
  income_cents bigint not null default 0 check (income_cents >= 0),
  expenses_cents bigint not null default 0 check (expenses_cents >= 0),
  operator_pay_cents bigint not null default 0 check (operator_pay_cents >= 0),
  issued_at timestamptz,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint trip_settlements_status_dates check (
    (status = 'draft' and issued_at is null and paid_at is null)
    or (status = 'issued' and issued_at is not null and paid_at is null)
    or (status = 'paid' and issued_at is not null and paid_at is not null)
  )
);

create index trip_settlements_company_idx on public.trip_settlements (carrier_company_id);
create index trip_settlements_operator_idx on public.trip_settlements (operator_id);

create table public.trip_settlement_lines (
  id uuid primary key default gen_random_uuid(),
  settlement_id uuid not null references public.trip_settlements (id) on delete cascade,
  kind text not null
    check (kind in ('trip_pay', 'per_diem', 'bonus', 'deduction')),
  label text not null check (char_length(label) between 1 and 120),
  amount_cents bigint not null check (amount_cents > 0),
  position integer not null default 0,
  created_at timestamptz not null default now()
);

create index trip_settlement_lines_settlement_idx
  on public.trip_settlement_lines (settlement_id);

-- ---------------------------------------------------------------------------
-- RLS: only the owning carrier manager/coordinator can read; no direct writes
-- ---------------------------------------------------------------------------
alter table public.trip_expenses enable row level security;
alter table public.trip_settlements enable row level security;
alter table public.trip_settlement_lines enable row level security;

revoke all on public.trip_expenses from public, anon, authenticated;
revoke all on public.trip_settlements from public, anon, authenticated;
revoke all on public.trip_settlement_lines from public, anon, authenticated;

grant select on public.trip_expenses to authenticated;
grant select on public.trip_settlements to authenticated;
grant select on public.trip_settlement_lines to authenticated;

create policy trip_expenses_manager_select on public.trip_expenses
  for select to authenticated
  using (carrier_company_id = (select public.settlement_manager_company_id()));

create policy trip_settlements_manager_select on public.trip_settlements
  for select to authenticated
  using (carrier_company_id = (select public.settlement_manager_company_id()));

create policy trip_settlement_lines_manager_select on public.trip_settlement_lines
  for select to authenticated
  using (
    exists (
      select 1
      from public.trip_settlements s
      where s.id = trip_settlement_lines.settlement_id
        and s.carrier_company_id = (select public.settlement_manager_company_id())
    )
  );

-- ---------------------------------------------------------------------------
-- RPC: upsert_trip_expense
-- ---------------------------------------------------------------------------
create or replace function public.upsert_trip_expense(
  p_trip_id uuid,
  p_category text,
  p_amount_cents bigint,
  p_note text default null,
  p_expense_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_company uuid := public.settlement_manager_company_id();
  v_status text;
  v_id uuid;
begin
  if v_company is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  perform 1
  from public.trips t
  where t.id = p_trip_id and t.carrier_company_id = v_company;
  if not found then
    raise exception 'trip_not_found' using errcode = 'P0002';
  end if;

  select s.status into v_status
  from public.trip_settlements s
  where s.trip_id = p_trip_id;
  if v_status is not null and v_status <> 'draft' then
    raise exception 'settlement_not_draft' using errcode = 'P0001';
  end if;

  if p_expense_id is null then
    insert into public.trip_expenses (
      trip_id, carrier_company_id, category, amount_cents, note, created_by
    )
    values (p_trip_id, v_company, p_category, p_amount_cents, nullif(btrim(p_note), ''), auth.uid())
    returning id into v_id;
  else
    update public.trip_expenses e
    set category = p_category,
        amount_cents = p_amount_cents,
        note = nullif(btrim(p_note), ''),
        updated_at = now()
    where e.id = p_expense_id
      and e.trip_id = p_trip_id
      and e.carrier_company_id = v_company
    returning e.id into v_id;
    if v_id is null then
      raise exception 'expense_not_found' using errcode = 'P0002';
    end if;
  end if;

  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: delete_trip_expense
-- ---------------------------------------------------------------------------
create or replace function public.delete_trip_expense(p_expense_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_company uuid := public.settlement_manager_company_id();
  v_trip uuid;
  v_status text;
begin
  if v_company is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select e.trip_id into v_trip
  from public.trip_expenses e
  where e.id = p_expense_id and e.carrier_company_id = v_company;
  if v_trip is null then
    raise exception 'expense_not_found' using errcode = 'P0002';
  end if;

  select s.status into v_status
  from public.trip_settlements s
  where s.trip_id = v_trip;
  if v_status is not null and v_status <> 'draft' then
    raise exception 'settlement_not_draft' using errcode = 'P0001';
  end if;

  delete from public.trip_expenses where id = p_expense_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: save_trip_settlement_draft
-- p_lines: [{ "kind": "trip_pay|per_diem|bonus|deduction", "label": "...", "amount_cents": 123 }]
-- p_income_cents null => keep existing income, else the trip's agreed freight price
-- ---------------------------------------------------------------------------
create or replace function public.save_trip_settlement_draft(
  p_trip_id uuid,
  p_income_cents bigint default null,
  p_lines jsonb default '[]'::jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_company uuid := public.settlement_manager_company_id();
  v_operator uuid;
  v_price bigint;
  v_existing_status text;
  v_existing_income bigint;
  v_income bigint;
  v_expenses bigint;
  v_pay bigint;
  v_id uuid;
  v_line jsonb;
  v_pos integer := 0;
begin
  if v_company is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select t.operator_id, t.agreed_price_cents
  into v_operator, v_price
  from public.trips t
  where t.id = p_trip_id and t.carrier_company_id = v_company;
  if not found then
    raise exception 'trip_not_found' using errcode = 'P0002';
  end if;

  if p_lines is null or jsonb_typeof(p_lines) <> 'array' then
    raise exception 'invalid_lines' using errcode = '22023';
  end if;

  select s.status, s.income_cents
  into v_existing_status, v_existing_income
  from public.trip_settlements s
  where s.trip_id = p_trip_id
  for update;

  if v_existing_status is not null and v_existing_status <> 'draft' then
    raise exception 'settlement_not_draft' using errcode = 'P0001';
  end if;

  v_income := coalesce(p_income_cents, v_existing_income, v_price, 0);
  if v_income < 0 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;

  select coalesce(sum(e.amount_cents), 0) into v_expenses
  from public.trip_expenses e
  where e.trip_id = p_trip_id;

  insert into public.trip_settlements (
    trip_id, carrier_company_id, operator_id, status, income_cents, expenses_cents
  )
  values (p_trip_id, v_company, v_operator, 'draft', v_income, v_expenses)
  on conflict (trip_id) do update
    set income_cents = excluded.income_cents,
        expenses_cents = excluded.expenses_cents,
        operator_id = excluded.operator_id,
        updated_at = now()
  returning id into v_id;

  delete from public.trip_settlement_lines where settlement_id = v_id;

  for v_line in select * from jsonb_array_elements(p_lines)
  loop
    insert into public.trip_settlement_lines (settlement_id, kind, label, amount_cents, position)
    values (
      v_id,
      v_line ->> 'kind',
      btrim(v_line ->> 'label'),
      (v_line ->> 'amount_cents')::bigint,
      v_pos
    );
    v_pos := v_pos + 1;
  end loop;

  select coalesce(sum(case when l.kind = 'deduction' then -l.amount_cents else l.amount_cents end), 0)
  into v_pay
  from public.trip_settlement_lines l
  where l.settlement_id = v_id;

  if v_pay < 0 then
    raise exception 'negative_operator_pay' using errcode = '22023';
  end if;

  update public.trip_settlements
  set operator_pay_cents = v_pay, updated_at = now()
  where id = v_id;

  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: issue_trip_settlement (draft -> issued)
-- ---------------------------------------------------------------------------
create or replace function public.issue_trip_settlement(p_trip_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_company uuid := public.settlement_manager_company_id();
  v_id uuid;
  v_status text;
  v_expenses bigint;
  v_pay bigint;
begin
  if v_company is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select s.id, s.status into v_id, v_status
  from public.trip_settlements s
  where s.trip_id = p_trip_id and s.carrier_company_id = v_company
  for update;
  if v_id is null then
    raise exception 'settlement_not_found' using errcode = 'P0002';
  end if;
  if v_status <> 'draft' then
    raise exception 'invalid_transition' using errcode = 'P0001';
  end if;

  select coalesce(sum(e.amount_cents), 0) into v_expenses
  from public.trip_expenses e
  where e.trip_id = p_trip_id;

  select coalesce(sum(case when l.kind = 'deduction' then -l.amount_cents else l.amount_cents end), 0)
  into v_pay
  from public.trip_settlement_lines l
  where l.settlement_id = v_id;

  if v_pay < 0 then
    raise exception 'negative_operator_pay' using errcode = '22023';
  end if;

  update public.trip_settlements
  set status = 'issued',
      expenses_cents = v_expenses,
      operator_pay_cents = v_pay,
      issued_at = now(),
      updated_at = now()
  where id = v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: mark_trip_settlement_paid (issued -> paid)
-- ---------------------------------------------------------------------------
create or replace function public.mark_trip_settlement_paid(p_trip_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_company uuid := public.settlement_manager_company_id();
  v_id uuid;
  v_status text;
begin
  if v_company is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select s.id, s.status into v_id, v_status
  from public.trip_settlements s
  where s.trip_id = p_trip_id and s.carrier_company_id = v_company
  for update;
  if v_id is null then
    raise exception 'settlement_not_found' using errcode = 'P0002';
  end if;
  if v_status <> 'issued' then
    raise exception 'invalid_transition' using errcode = 'P0001';
  end if;

  update public.trip_settlements
  set status = 'paid', paid_at = now(), updated_at = now()
  where id = v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: operator_trip_settlement (operator's own payout only; never income/margin)
-- Returns null while the settlement does not exist or is still a draft.
-- ---------------------------------------------------------------------------
create or replace function public.operator_trip_settlement(p_trip_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_s public.trip_settlements;
begin
  if auth.uid() is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select * into v_s
  from public.trip_settlements s
  where s.trip_id = p_trip_id
    and s.operator_id = auth.uid()
    and s.status in ('issued', 'paid');
  if not found then
    return null;
  end if;

  return jsonb_build_object(
    'trip_id', v_s.trip_id,
    'status', v_s.status,
    'operator_pay_cents', v_s.operator_pay_cents,
    'issued_at', v_s.issued_at,
    'paid_at', v_s.paid_at,
    'lines', coalesce((
      select jsonb_agg(
        jsonb_build_object('kind', l.kind, 'label', l.label, 'amount_cents', l.amount_cents)
        order by l.position, l.created_at
      )
      from public.trip_settlement_lines l
      where l.settlement_id = v_s.id
    ), '[]'::jsonb)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: carrier_trip_profit_summary (income - expenses per trip)
-- ---------------------------------------------------------------------------
create or replace function public.carrier_trip_profit_summary(p_from date, p_to date)
returns table (
  trip_id uuid,
  trip_date timestamptz,
  income_cents bigint,
  expenses_cents bigint,
  profit_cents bigint,
  settlement_status text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_company uuid := public.settlement_manager_company_id();
begin
  if v_company is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return query
  select
    t.id,
    t.created_at,
    i.income,
    x.expenses,
    i.income - x.expenses,
    s.status
  from public.trips t
  left join public.trip_settlements s on s.trip_id = t.id
  cross join lateral (
    select coalesce(s.income_cents, t.agreed_price_cents, 0)::bigint as income
  ) i
  cross join lateral (
    select case
      when s.status in ('issued', 'paid') then s.expenses_cents
      else coalesce((
        select sum(e.amount_cents) from public.trip_expenses e where e.trip_id = t.id
      ), 0)
    end::bigint as expenses
  ) x
  where t.carrier_company_id = v_company
    and (p_from is null or t.created_at >= p_from::timestamptz)
    and (p_to is null or t.created_at < (p_to + 1)::timestamptz)
  order by t.created_at desc;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: carrier_company_rating_summary (client ratings of own company only)
-- ---------------------------------------------------------------------------
create or replace function public.carrier_company_rating_summary()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_company uuid := public.settlement_manager_company_id();
  v_count bigint;
  v_avg numeric;
begin
  if v_company is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select count(*), round(avg(r.stars)::numeric, 2)
  into v_count, v_avg
  from public.ratings r
  where r.carrier_company_id = v_company
    and r.source = 'client';

  return jsonb_build_object(
    'average', v_avg,
    'count', v_count,
    'distribution', (
      select jsonb_object_agg(g.star::text, coalesce(c.n, 0))
      from generate_series(1, 5) as g(star)
      left join (
        select r.stars as star, count(*) as n
        from public.ratings r
        where r.carrier_company_id = v_company
          and r.source = 'client'
        group by r.stars
      ) c on c.star = g.star
    ),
    'recent_comments', coalesce((
      select jsonb_agg(
        jsonb_build_object('stars', q.stars, 'comment', q.comment, 'created_at', q.created_at)
        order by q.created_at desc
      )
      from (
        select r.stars, r.comment, r.created_at
        from public.ratings r
        where r.carrier_company_id = v_company
          and r.source = 'client'
          and r.comment is not null
          and btrim(r.comment) <> ''
        order by r.created_at desc
        limit 20
      ) q
    ), '[]'::jsonb)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Function privileges
-- ---------------------------------------------------------------------------
revoke all on function public.upsert_trip_expense(uuid, text, bigint, text, uuid) from public, anon;
revoke all on function public.delete_trip_expense(uuid) from public, anon;
revoke all on function public.save_trip_settlement_draft(uuid, bigint, jsonb) from public, anon;
revoke all on function public.issue_trip_settlement(uuid) from public, anon;
revoke all on function public.mark_trip_settlement_paid(uuid) from public, anon;
revoke all on function public.operator_trip_settlement(uuid) from public, anon;
revoke all on function public.carrier_trip_profit_summary(date, date) from public, anon;
revoke all on function public.carrier_company_rating_summary() from public, anon;

grant execute on function public.upsert_trip_expense(uuid, text, bigint, text, uuid) to authenticated;
grant execute on function public.delete_trip_expense(uuid) to authenticated;
grant execute on function public.save_trip_settlement_draft(uuid, bigint, jsonb) to authenticated;
grant execute on function public.issue_trip_settlement(uuid) to authenticated;
grant execute on function public.mark_trip_settlement_paid(uuid) to authenticated;
grant execute on function public.operator_trip_settlement(uuid) to authenticated;
grant execute on function public.carrier_trip_profit_summary(date, date) to authenticated;
grant execute on function public.carrier_company_rating_summary() to authenticated;