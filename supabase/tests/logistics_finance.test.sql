-- pgTAP: finance tables (logistics_expenses, logistics_budgets), their owner-only RLS,
-- the expense/budget RPCs and the finance calculations (summary, cash flow, margins).
--
-- Notes:
--  * is_logistics_owner() is stubbed inside the transaction (rolled back at the end)
--    so this file does not depend on how the owner profile is stored. The real
--    derivation of the owner is covered by logistics_permissions.test.sql.
--  * Calculations are verified on seeded expenses in a month without ledger data,
--    so revenue and costs are 0 and UAFIR must equal -expenses.
--  * All amounts are integer cents.

begin;

select plan(44);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (id, email)
values
  ('00000000-0000-0000-0000-00000000f001', 'finance-owner@example.test'),
  ('00000000-0000-0000-0000-00000000f002', 'finance-employee@example.test');

create or replace function public.is_logistics_owner()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select auth.uid() = '00000000-0000-0000-0000-00000000f001'::uuid;
$$;

create function pg_temp.fails(q text) returns boolean
language plpgsql as $$
begin
  execute q;
  return false;
exception when others then
  return true;
end;
$$;

create function pg_temp.denied_or_empty(q text) returns boolean
language plpgsql as $$
declare
  n bigint;
begin
  execute 'select count(*) from (' || q || ') s' into n;
  return n = 0;
exception when insufficient_privilege then
  return true;
end;
$$;

-- ---------------------------------------------------------------------------
-- RLS enabled
-- ---------------------------------------------------------------------------

select ok(
  (select relrowsecurity from pg_class where oid = 'public.logistics_expenses'::regclass),
  'logistics_expenses has RLS enabled'
);

select ok(
  (select relrowsecurity from pg_class where oid = 'public.logistics_budgets'::regclass),
  'logistics_budgets has RLS enabled'
);

-- ---------------------------------------------------------------------------
-- Anonymous
-- ---------------------------------------------------------------------------

set local role anon;

select ok(
  pg_temp.denied_or_empty('select * from public.logistics_expenses'),
  'anon cannot read logistics_expenses'
);

select ok(
  pg_temp.denied_or_empty('select * from public.logistics_budgets'),
  'anon cannot read logistics_budgets'
);

select ok(
  pg_temp.fails($q$select * from public.logistics_finance_summary(date '2027-01-01')$q$),
  'anon cannot call logistics_finance_summary'
);

-- ---------------------------------------------------------------------------
-- Owner: RPCs and CRUD
-- ---------------------------------------------------------------------------

reset role;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000f001';
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000f001","role":"authenticated"}';

select lives_ok(
  $q$select public.create_expense('fuel', 150000, date '2027-01-10', null, 'e1')$q$,
  'owner can create an expense (January, 150000)'
);

select lives_ok(
  $q$select public.create_expense('fuel', 50000, date '2027-01-20', null, 'e2')$q$,
  'owner can create a second January expense (50000)'
);

select lives_ok(
  $q$select public.create_expense('tolls', 70000, date '2027-02-05', null, 'e3')$q$,
  'owner can create a February expense (70000)'
);

select lives_ok(
  $q$select set_config('test.exp1_id', (select id::text from public.logistics_expenses where notes = 'e1'), false)$q$,
  'owner can find expense e1'
);

select lives_ok(
  $q$select set_config('test.exp3_id', (select id::text from public.logistics_expenses where notes = 'e3'), false)$q$,
  'owner can find expense e3'
);

select is(
  (select count(*) from public.logistics_expenses),
  3::bigint,
  'owner reads all three expenses'
);

select lives_ok(
  $q$select public.upsert_budget(date '2027-01-01', 'fuel', 300000)$q$,
  'owner can create a budget'
);

select lives_ok(
  $q$select public.upsert_budget(date '2027-01-01', 'fuel', 400000)$q$,
  'owner can upsert the same budget key again'
);

select is(
  (select count(*) from public.logistics_budgets
    where month = date '2027-01-01' and category = 'fuel'),
  1::bigint,
  'upserting a budget does not duplicate the month/category row'
);

select is(
  (select amount::bigint from public.logistics_budgets
    where month = date '2027-01-01' and category = 'fuel'),
  400000::bigint,
  'upserted budget keeps the latest amount'
);

select lives_ok(
  $q$select public.update_expense(current_setting('test.exp3_id')::uuid, 'tolls', 80000, date '2027-02-05', null, 'e3')$q$,
  'owner can update an expense'
);

select is(
  (select amount::bigint from public.logistics_expenses where notes = 'e3'),
  80000::bigint,
  'updated expense has the new amount'
);

-- ---------------------------------------------------------------------------
-- Calculations on seeded data
-- ---------------------------------------------------------------------------

select is(
  (select (to_jsonb(s)->>'expenses')::bigint
     from public.logistics_finance_summary(date '2027-01-01') s),
  200000::bigint,
  'summary: January expenses add up to 200000'
);

select is(
  (select (to_jsonb(s)->>'uafir')::bigint
     from public.logistics_finance_summary(date '2027-01-01') s),
  -200000::bigint,
  'summary: UAFIR is -expenses when there is no revenue or carrier cost'
);

select is(
  (select (to_jsonb(s)->>'expenses')::bigint
     from public.logistics_finance_summary(date '2027-02-01') s),
  80000::bigint,
  'summary: February expenses only include February rows'
);

select is(
  (select coalesce(sum((to_jsonb(c)->>'outflow')::bigint), 0)
     from public.logistics_cash_flow(date '2027-01-01', date '2027-01-31') c),
  200000::bigint,
  'cash flow: January outflow includes the expenses'
);

select lives_ok(
  $q$select public.delete_expense(current_setting('test.exp3_id')::uuid)$q$,
  'owner can delete an expense'
);

select is(
  (select count(*) from public.logistics_expenses),
  2::bigint,
  'deleted expense is gone'
);

select is(
  (select (to_jsonb(s)->>'expenses')::bigint
     from public.logistics_finance_summary(date '2027-02-01') s),
  0::bigint,
  'summary: a month with no data has zero expenses'
);

select is(
  (select (to_jsonb(s)->>'uafir')::bigint
     from public.logistics_finance_summary(date '2027-02-01') s),
  0::bigint,
  'summary: a month with no data has zero UAFIR'
);

select is(
  (select count(*) from public.logistics_trip_margins(date '2027-02-01', date '2027-02-28')),
  0::bigint,
  'trip margins: empty range returns no rows'
);

-- ---------------------------------------------------------------------------
-- Expense validations
-- ---------------------------------------------------------------------------

select ok(
  pg_temp.fails($q$select public.create_expense('fuel', 0, date '2027-01-10', null, 'bad')$q$),
  'create_expense rejects amount = 0'
);

select ok(
  pg_temp.fails($q$select public.create_expense('fuel', -100, date '2027-01-10', null, 'bad')$q$),
  'create_expense rejects a negative amount'
);

select ok(
  pg_temp.fails($q$select public.create_expense('fuel', 1000, null, null, 'bad')$q$),
  'create_expense rejects a null date'
);

select ok(
  pg_temp.fails($q$select public.update_expense(current_setting('test.exp1_id')::uuid, 'fuel', 0, date '2027-01-10', null, 'e1')$q$),
  'update_expense rejects amount = 0'
);

-- ---------------------------------------------------------------------------
-- Non-owner employee: everything denied
-- ---------------------------------------------------------------------------

reset role;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000f002';
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000f002","role":"authenticated"}';

select ok(
  pg_temp.denied_or_empty('select * from public.logistics_expenses'),
  'employee cannot read logistics_expenses'
);

select ok(
  pg_temp.denied_or_empty('select * from public.logistics_budgets'),
  'employee cannot read logistics_budgets'
);

select ok(
  pg_temp.fails($q$insert into public.logistics_expenses (category, amount, expense_date, notes) values ('fuel', 1000, date '2027-01-10', 'hack')$q$),
  'employee cannot insert into logistics_expenses directly'
);

select ok(
  pg_temp.fails($q$insert into public.logistics_budgets (month, category, amount) values (date '2027-03-01', 'fuel', 1000)$q$),
  'employee cannot insert into logistics_budgets directly'
);

select ok(
  pg_temp.fails($q$select public.create_expense('fuel', 1000, date '2027-01-10', null, 'hack')$q$),
  'employee cannot call create_expense'
);

select ok(
  pg_temp.fails($q$select public.update_expense(current_setting('test.exp1_id')::uuid, 'fuel', 1, date '2027-01-10', null, 'hack')$q$),
  'employee cannot call update_expense'
);

select ok(
  pg_temp.fails($q$select public.delete_expense(current_setting('test.exp1_id')::uuid)$q$),
  'employee cannot call delete_expense'
);

select ok(
  pg_temp.fails($q$select public.upsert_budget(date '2027-01-01', 'fuel', 1)$q$),
  'employee cannot call upsert_budget'
);

select ok(
  pg_temp.fails($q$select * from public.logistics_finance_summary(date '2027-01-01')$q$),
  'employee cannot call logistics_finance_summary'
);

select ok(
  pg_temp.fails($q$select * from public.logistics_cash_flow(date '2027-01-01', date '2027-01-31')$q$),
  'employee cannot call logistics_cash_flow'
);

select ok(
  pg_temp.fails($q$select * from public.logistics_trip_margins(date '2027-01-01', date '2027-01-31')$q$),
  'employee cannot call logistics_trip_margins'
);

-- ---------------------------------------------------------------------------
-- Data untouched by the denied attempts
-- ---------------------------------------------------------------------------

reset role;

select is(
  (select amount::bigint from public.logistics_expenses where notes = 'e1'),
  150000::bigint,
  'expense e1 is unchanged after denied employee attempts'
);

select is(
  (select amount::bigint from public.logistics_budgets
    where month = date '2027-01-01' and category = 'fuel'),
  400000::bigint,
  'budget is unchanged after denied employee attempts'
);

select is(
  (select count(*) from public.logistics_expenses),
  2::bigint,
  'no expenses were added by denied employee attempts'
);

select * from finish();

rollback;