-- pgTAP: trip expenses, settlements and the company rating summary (RLS, RPC-only transitions, operator privacy).
-- Fixtures assume the base schema columns named below; adjust them if the base tables differ.

begin;

select plan(43);

-- ---------------------------------------------------------------------------
-- Helpers (rolled back with the transaction). SECURITY INVOKER, so RLS and
-- grants apply to the calling role.
-- ---------------------------------------------------------------------------
create function public.tmp_visible_rows(p_table text)
returns bigint
language plpgsql
as $$
declare
  v_count bigint;
begin
  execute format('select count(*) from %s', p_table) into v_count;
  return v_count;
exception
  when insufficient_privilege then
    return 0;
end;
$$;

create function public.tmp_rows_affected(p_sql text)
returns bigint
language plpgsql
as $$
declare
  v_count bigint;
begin
  execute p_sql;
  get diagnostics v_count = row_count;
  return v_count;
exception
  when insufficient_privilege then
    return 0;
end;
$$;

grant execute on function public.tmp_visible_rows(text) to authenticated;
grant execute on function public.tmp_rows_affected(text) to authenticated;

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------
insert into auth.users (id, email)
values
  ('00000000-0000-0000-0000-0000000000a1', 'manager-a@example.test'),
  ('00000000-0000-0000-0000-0000000000b1', 'manager-b@example.test'),
  ('00000000-0000-0000-0000-0000000000e1', 'operator-a1@example.test'),
  ('00000000-0000-0000-0000-0000000000e2', 'operator-a2@example.test'),
  ('00000000-0000-0000-0000-0000000000e3', 'operator-b1@example.test'),
  ('00000000-0000-0000-0000-0000000000c1', 'client@example.test');

insert into public.companies (id, name)
values
  ('00000000-0000-0000-0000-00000000ca00', 'Carrier A'),
  ('00000000-0000-0000-0000-00000000cb00', 'Carrier B'),
  ('00000000-0000-0000-0000-00000000cc00', 'Client Co');

insert into public.profiles (id, role, company_id, full_name)
values
  ('00000000-0000-0000-0000-0000000000a1', 'carrier_manager', '00000000-0000-0000-0000-00000000ca00', 'Manager A'),
  ('00000000-0000-0000-0000-0000000000b1', 'carrier_manager', '00000000-0000-0000-0000-00000000cb00', 'Manager B'),
  ('00000000-0000-0000-0000-0000000000e1', 'operator', '00000000-0000-0000-0000-00000000ca00', 'Operator A1'),
  ('00000000-0000-0000-0000-0000000000e2', 'operator', '00000000-0000-0000-0000-00000000ca00', 'Operator A2'),
  ('00000000-0000-0000-0000-0000000000e3', 'operator', '00000000-0000-0000-0000-00000000cb00', 'Operator B1'),
  ('00000000-0000-0000-0000-0000000000c1', 'client', '00000000-0000-0000-0000-00000000cc00', 'Client')
on conflict (id) do update
  set role = excluded.role,
      company_id = excluded.company_id,
      full_name = excluded.full_name;

insert into public.trips (id, client_company_id, carrier_company_id, operator_id, status, agreed_price_cents)
values
  ('00000000-0000-0000-0000-0000000a0001', '00000000-0000-0000-0000-00000000cc00', '00000000-0000-0000-0000-00000000ca00', '00000000-0000-0000-0000-0000000000e1', 'delivered', 1000000),
  ('00000000-0000-0000-0000-0000000a0002', '00000000-0000-0000-0000-00000000cc00', '00000000-0000-0000-0000-00000000ca00', '00000000-0000-0000-0000-0000000000e2', 'delivered', 500000),
  ('00000000-0000-0000-0000-0000000b0001', '00000000-0000-0000-0000-00000000cc00', '00000000-0000-0000-0000-00000000cb00', '00000000-0000-0000-0000-0000000000e3', 'delivered', 700000);

insert into public.ratings (trip_id, rater_id, rated_company_id, source, score, comment)
values
  ('00000000-0000-0000-0000-0000000a0001', '00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-00000000ca00', 'client', 5, 'Great service'),
  ('00000000-0000-0000-0000-0000000a0002', '00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-00000000ca00', 'client', 3, 'Late but ok'),
  ('00000000-0000-0000-0000-0000000a0001', '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000ca00', 'internal', 1, 'Internal note'),
  ('00000000-0000-0000-0000-0000000b0001', '00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-00000000cb00', 'client', 2, 'Other company comment');

-- ---------------------------------------------------------------------------
-- Structure and RLS enabled (6)
-- ---------------------------------------------------------------------------
select has_table('public', 'trip_expenses', 'trip_expenses exists');
select has_table('public', 'trip_settlements', 'trip_settlements exists');
select has_table('public', 'trip_settlement_lines', 'trip_settlement_lines exists');

select ok(
  (select relrowsecurity from pg_class where oid = 'public.trip_expenses'::regclass),
  'RLS enabled on trip_expenses'
);
select ok(
  (select relrowsecurity from pg_class where oid = 'public.trip_settlements'::regclass),
  'RLS enabled on trip_settlements'
);
select ok(
  (select relrowsecurity from pg_class where oid = 'public.trip_settlement_lines'::regclass),
  'RLS enabled on trip_settlement_lines'
);

-- ---------------------------------------------------------------------------
-- Manager A: expenses and draft (7)
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';

select lives_ok(
  $$select public.upsert_trip_expense(p_trip_id => '00000000-0000-0000-0000-0000000a0001', p_category => 'fuel', p_amount_cents => 150000, p_note => 'Diesel')$$,
  'manager A records a fuel expense'
);
select lives_ok(
  $$select public.upsert_trip_expense(p_trip_id => '00000000-0000-0000-0000-0000000a0001', p_category => 'tolls', p_amount_cents => 50000, p_note => 'Casetas')$$,
  'manager A records a tolls expense'
);
select throws_ok(
  $$select public.upsert_trip_expense(p_trip_id => '00000000-0000-0000-0000-0000000a0001', p_category => 'bribes', p_amount_cents => 1000, p_note => null)$$,
  'invalid expense category is rejected'
);
select throws_ok(
  $$select public.upsert_trip_expense(p_trip_id => '00000000-0000-0000-0000-0000000a0001', p_category => 'fuel', p_amount_cents => -500, p_note => null)$$,
  'negative expense amount is rejected'
);
select is(
  (select count(*) from public.trip_expenses where trip_id = '00000000-0000-0000-0000-0000000a0001'),
  2::bigint,
  'manager A sees the two expenses of the own trip'
);

select lives_ok(
  $$select public.save_trip_settlement_draft(
      p_trip_id => '00000000-0000-0000-0000-0000000a0001',
      p_income_cents => null,
      p_lines => '[{"kind":"trip_pay","label":"Pago por viaje","amount_cents":300000},{"kind":"per_diem","label":"Viaticos","amount_cents":50000}]'::jsonb
    )$$,
  'manager A saves a settlement draft with default income'
);
select results_eq(
  $$select income_cents::bigint, expenses_cents::bigint, operator_pay_cents::bigint, status::text
      from public.trip_settlements
     where trip_id = '00000000-0000-0000-0000-0000000a0001'$$,
  $$values (1000000::bigint, 200000::bigint, 350000::bigint, 'draft'::text)$$,
  'draft income defaults to freight price, expenses and operator pay are totalled'
);

-- profit = income - expenses (1)
select is(
  (select profit_cents::bigint
     from public.carrier_trip_profit_summary(current_date - 30, current_date + 30)
    where trip_id = '00000000-0000-0000-0000-0000000a0001'),
  800000::bigint,
  'profit equals income minus expenses'
);

-- ---------------------------------------------------------------------------
-- Operator A1 while draft (1)
-- ---------------------------------------------------------------------------
reset role;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000e1';
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated"}';

select is(
  (select count(*) from public.operator_trip_settlement('00000000-0000-0000-0000-0000000a0001')),
  0::bigint,
  'operator gets nothing while the settlement is a draft'
);

-- ---------------------------------------------------------------------------
-- Manager A: issue and invalid transitions (5)
-- ---------------------------------------------------------------------------
reset role;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';

select lives_ok(
  $$select public.issue_trip_settlement(p_trip_id => '00000000-0000-0000-0000-0000000a0001')$$,
  'manager A issues the settlement'
);
select is(
  (select status::text from public.trip_settlements where trip_id = '00000000-0000-0000-0000-0000000a0001'),
  'issued',
  'settlement is issued'
);
select throws_ok(
  $$select public.save_trip_settlement_draft(p_trip_id => '00000000-0000-0000-0000-0000000a0001', p_income_cents => 1, p_lines => '[]'::jsonb)$$,
  'cannot go back to draft once issued'
);
select throws_ok(
  $$select public.issue_trip_settlement(p_trip_id => '00000000-0000-0000-0000-0000000a0001')$$,
  'cannot issue twice'
);
select is(
  public.tmp_rows_affected($$update public.trip_settlements set status = 'paid' where trip_id = '00000000-0000-0000-0000-0000000a0001'$$),
  0::bigint,
  'direct UPDATE of the status does nothing (transitions only via RPC)'
);

-- ---------------------------------------------------------------------------
-- Direct insert denied (1)
-- ---------------------------------------------------------------------------
select is(
  public.tmp_rows_affected($$insert into public.trip_settlements (trip_id, status, income_cents, expenses_cents, operator_pay_cents) values ('00000000-0000-0000-0000-0000000a0002', 'issued', 500000, 0, 100000)$$),
  0::bigint,
  'direct INSERT into trip_settlements is denied'
);

-- ---------------------------------------------------------------------------
-- Operator A1 after issue (3) and other operator (1) and direct reads (3)
-- ---------------------------------------------------------------------------
reset role;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000e1';
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated"}';

select results_eq(
  $$select operator_pay_cents::bigint, status::text
      from public.operator_trip_settlement('00000000-0000-0000-0000-0000000a0001')$$,
  $$values (350000::bigint, 'issued'::text)$$,
  'operator sees own payout and status once issued'
);
select is(
  (select count(*) from public.operator_trip_settlement('00000000-0000-0000-0000-0000000a0001') s
    where to_jsonb(s)::text ~* '(income|margin|expense|profit)'),
  0::bigint,
  'operator payload never includes income, margin or expenses'
);
select is(
  (select count(*) from public.operator_trip_settlement('00000000-0000-0000-0000-0000000a0002')),
  0::bigint,
  'operator gets nothing for a trip that is not theirs'
);
select is(public.tmp_visible_rows('public.trip_settlements'), 0::bigint, 'operator cannot read trip_settlements directly');
select is(public.tmp_visible_rows('public.trip_settlement_lines'), 0::bigint, 'operator cannot read trip_settlement_lines directly');
select is(public.tmp_visible_rows('public.trip_expenses'), 0::bigint, 'operator cannot read trip_expenses directly');

-- ---------------------------------------------------------------------------
-- Manager B (other company) (7)
-- ---------------------------------------------------------------------------
reset role;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b1';
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';

select is(public.tmp_visible_rows('public.trip_settlements'), 0::bigint, 'manager B cannot read settlements of company A');
select is(public.tmp_visible_rows('public.trip_settlement_lines'), 0::bigint, 'manager B cannot read settlement lines of company A');
select is(public.tmp_visible_rows('public.trip_expenses'), 0::bigint, 'manager B cannot read expenses of company A');
select is(
  public.tmp_rows_affected($$insert into public.trip_expenses (trip_id, carrier_company_id, category, amount_cents, created_by) values ('00000000-0000-0000-0000-0000000a0001', '00000000-0000-0000-0000-00000000ca00', 'fuel', 1000, '00000000-0000-0000-0000-0000000000b1')$$),
  0::bigint,
  'manager B cannot insert expenses into company A'
);
select throws_ok(
  $$select public.upsert_trip_expense(p_trip_id => '00000000-0000-0000-0000-0000000a0001', p_category => 'fuel', p_amount_cents => 1000, p_note => null)$$,
  'manager B cannot record an expense on a trip of company A'
);
select throws_ok(
  $$select public.issue_trip_settlement(p_trip_id => '00000000-0000-0000-0000-0000000a0001')$$,
  'manager B cannot issue a settlement of company A'
);
select is(
  (select count(*) from public.carrier_trip_profit_summary(current_date - 30, current_date + 30)
    where trip_id in ('00000000-0000-0000-0000-0000000a0001', '00000000-0000-0000-0000-0000000a0002')),
  0::bigint,
  'manager B profit summary hides company A trips'
);

-- ---------------------------------------------------------------------------
-- Manager A: mark paid and no going back (5)
-- ---------------------------------------------------------------------------
reset role;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';

select lives_ok(
  $$select public.mark_trip_settlement_paid(p_trip_id => '00000000-0000-0000-0000-0000000a0001')$$,
  'manager A marks the settlement as paid'
);
select is(
  (select status::text from public.trip_settlements where trip_id = '00000000-0000-0000-0000-0000000a0001'),
  'paid',
  'settlement is paid'
);
select throws_ok(
  $$select public.mark_trip_settlement_paid(p_trip_id => '00000000-0000-0000-0000-0000000a0001')$$,
  'cannot mark paid twice'
);
select throws_ok(
  $$select public.issue_trip_settlement(p_trip_id => '00000000-0000-0000-0000-0000000a0001')$$,
  'cannot go from paid back to issued'
);
select throws_ok(
  $$select public.mark_trip_settlement_paid(p_trip_id => '00000000-0000-0000-0000-0000000a0002')$$,
  'cannot mark paid a trip without an issued settlement'
);

-- ---------------------------------------------------------------------------
-- Operator sees paid state (1)
-- ---------------------------------------------------------------------------
reset role;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000e1';
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated"}';

select is(
  (select status::text from public.operator_trip_settlement('00000000-0000-0000-0000-0000000a0001')),
  'paid',
  'operator sees the paid state'
);

-- ---------------------------------------------------------------------------
-- Company rating summary (4 as manager A + 1 as manager B = 5)
-- Only client ratings of the own company are counted.
-- ---------------------------------------------------------------------------
reset role;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';

select is(
  (select (to_jsonb(s)->>'rating_count')::bigint from public.carrier_company_rating_summary() s),
  2::bigint,
  'company A rating count only includes the two client ratings'
);
select is(
  (select round((to_jsonb(s)->>'average')::numeric, 1) from public.carrier_company_rating_summary() s),
  4.0::numeric,
  'company A average is computed from client ratings only'
);
select is(
  (select count(*) from public.carrier_company_rating_summary() s
    where to_jsonb(s)::text like '%Other company comment%' or to_jsonb(s)::text like '%Internal note%'),
  0::bigint,
  'summary hides other companies comments and internal ratings'
);

reset role;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b1';
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';

select is(
  (select (to_jsonb(s)->>'rating_count')::bigint from public.carrier_company_rating_summary() s),
  1::bigint,
  'company B only sees its own single client rating'
);

select * from finish();

rollback;