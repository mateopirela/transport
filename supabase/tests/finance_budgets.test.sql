-- pgTAP: finance_budgets (RLS, writes only through RPC, permission checks,
-- UAFIR and outstanding balances).
--
-- Fixture assumptions (keep in sync with the migration
-- 20270201000000_finance_budgets.sql):
--   * public.finance_budgets(period date, category text, amount numeric,
--     created_by uuid) with a unique (period, category).
--   * public.set_finance_budget(p_period date, p_category text,
--     p_amount numeric) is the only write path (SECURITY DEFINER, audited).
--   * public.finance_summary(p_from date, p_to date) returns one row with
--     income, expenses, margin, uafir, receivable_balance, payable_balance.
--   * Permission keys: finance.view, finance.register, finance.export.
--   * Owner (JP) is role 'logistics_owner'; employees are 'logistics_employee'.

begin;

select plan(21);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create function pg_temp.act_as(p_uid uuid) returns void
language plpgsql as $$
begin
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text,
    true
  );
  perform set_config('role', 'authenticated', true);
end;
$$;

-- ---------------------------------------------------------------------------
-- Structure
-- ---------------------------------------------------------------------------
select has_table('public', 'finance_budgets', 'finance_budgets exists');

select ok(
  (select relrowsecurity from pg_class
    where oid = 'public.finance_budgets'::regclass),
  'finance_budgets has RLS enabled'
);

select ok(
  not has_table_privilege('authenticated', 'public.finance_budgets', 'INSERT'),
  'authenticated cannot INSERT directly into finance_budgets'
);

select ok(
  not has_table_privilege('authenticated', 'public.finance_budgets', 'UPDATE'),
  'authenticated cannot UPDATE directly finance_budgets'
);

select ok(
  not has_table_privilege('authenticated', 'public.finance_budgets', 'DELETE'),
  'authenticated cannot DELETE directly from finance_budgets'
);

select has_function(
  'public', 'set_finance_budget', array['date', 'text', 'numeric'],
  'set_finance_budget RPC exists'
);

-- ---------------------------------------------------------------------------
-- Fixtures (as superuser)
-- ---------------------------------------------------------------------------
insert into auth.users (id, email, instance_id, aud, role)
values
  ('f1000000-0000-0000-0000-000000000001', 'jp@example.test',
   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('f1000000-0000-0000-0000-000000000002', 'nope@example.test',
   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('f1000000-0000-0000-0000-000000000003', 'viewer@example.test',
   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('f1000000-0000-0000-0000-000000000004', 'writer@example.test',
   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated')
on conflict (id) do nothing;

insert into public.profiles (id, role, full_name)
values
  ('f1000000-0000-0000-0000-000000000001', 'logistics_owner', 'JP Owner'),
  ('f1000000-0000-0000-0000-000000000002', 'logistics_employee', 'Sin permisos'),
  ('f1000000-0000-0000-0000-000000000003', 'logistics_employee', 'Solo ver'),
  ('f1000000-0000-0000-0000-000000000004', 'logistics_employee', 'Registra')
on conflict (id) do update set role = excluded.role;

insert into public.logistics_employee_permissions (employee_id, permission_key)
values
  ('f1000000-0000-0000-0000-000000000003', 'finance.view'),
  ('f1000000-0000-0000-0000-000000000004', 'finance.view'),
  ('f1000000-0000-0000-0000-000000000004', 'finance.register');

insert into public.finance_budgets (period, category, amount, created_by)
values ('2027-02-01', 'fuel', 1000, 'f1000000-0000-0000-0000-000000000001');

-- Movements: client charged 12000 and paid 10000; carrier charged 5000 and
-- paid 4000. Income = collected, expenses = paid out.
insert into public.finance_movements (kind, amount, occurred_on, category)
values
  ('client_charge',   12000, '2027-02-05', 'freight'),
  ('client_payment',  10000, '2027-02-10', 'freight'),
  ('carrier_charge',   5000, '2027-02-06', 'freight'),
  ('carrier_payment',  4000, '2027-02-12', 'freight');

-- ---------------------------------------------------------------------------
-- Employee without any permission
-- ---------------------------------------------------------------------------
select pg_temp.act_as('f1000000-0000-0000-0000-000000000002');

select is(
  (select count(*)::int from public.finance_budgets),
  0,
  'employee without finance permission reads no budgets'
);

select throws_ok(
  $$select public.set_finance_budget('2027-02-01'::date, 'tolls', 500)$$,
  '42501',
  null,
  'employee without finance permission cannot set a budget'
);

-- ---------------------------------------------------------------------------
-- Employee with view only
-- ---------------------------------------------------------------------------
reset role;
select pg_temp.act_as('f1000000-0000-0000-0000-000000000003');

select is(
  (select count(*)::int from public.finance_budgets),
  1,
  'employee with finance.view reads budgets'
);

select throws_ok(
  $$select public.set_finance_budget('2027-02-01'::date, 'tolls', 500)$$,
  '42501',
  null,
  'finance.view alone cannot write budgets'
);

-- ---------------------------------------------------------------------------
-- Employee with register
-- ---------------------------------------------------------------------------
reset role;
select pg_temp.act_as('f1000000-0000-0000-0000-000000000004');

select lives_ok(
  $$select public.set_finance_budget('2027-02-01'::date, 'tolls', 500)$$,
  'employee with finance.register can set a budget through the RPC'
);

-- ---------------------------------------------------------------------------
-- Owner (JP)
-- ---------------------------------------------------------------------------
reset role;
select pg_temp.act_as('f1000000-0000-0000-0000-000000000001');

select lives_ok(
  $$select public.set_finance_budget('2027-02-01'::date, 'fuel', 1500)$$,
  'owner can update an existing budget (upsert)'
);

select is(
  (select amount from public.finance_budgets
    where period = '2027-02-01' and category = 'fuel'),
  1500::numeric,
  'upsert replaced the amount for the same period and category'
);

select throws_ok(
  $$insert into public.finance_budgets (period, category, amount, created_by)
    values ('2027-03-01', 'fuel', 1, 'f1000000-0000-0000-0000-000000000001')$$,
  '42501',
  null,
  'even the owner cannot INSERT directly; only the RPC writes'
);

reset role;
select ok(
  (select count(*) from public.audit_log
    where action like 'finance_budget%') >= 1,
  'budget changes are recorded in the audit log'
);

-- ---------------------------------------------------------------------------
-- Summary: UAFIR and outstanding balances
-- ---------------------------------------------------------------------------
select pg_temp.act_as('f1000000-0000-0000-0000-000000000001');

select is(
  (select income from public.finance_summary('2027-02-01', '2027-02-28')),
  10000::numeric,
  'summary income equals collected amount'
);

select is(
  (select expenses from public.finance_summary('2027-02-01', '2027-02-28')),
  4000::numeric,
  'summary expenses equal amount paid to carriers'
);

select is(
  (select uafir from public.finance_summary('2027-02-01', '2027-02-28')),
  6000::numeric,
  'UAFIR = income - operating expenses (before financing and taxes)'
);

select is(
  (select receivable_balance from public.finance_summary('2027-02-01', '2027-02-28')),
  2000::numeric,
  'receivable balance = charged to clients - collected'
);

select is(
  (select payable_balance from public.finance_summary('2027-02-01', '2027-02-28')),
  1000::numeric,
  'payable balance = owed to carriers - paid'
);

select * from finish();

rollback;