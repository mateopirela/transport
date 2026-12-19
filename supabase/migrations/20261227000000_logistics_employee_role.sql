-- L1 · Equipo de Logística (L-D1, docs/plan-logistica.md): the identity of an
-- employee of the principal's team, in its own migration because a value added
-- to an enum cannot be used in the same transaction (G.0.1).
--
-- `logistics` stays the principal (JP) and keeps is_logistics(). An employee
-- carries this role instead, so is_logistics() never covers them (additive
-- model, rule 1 of the plan). It is not a role to sign up with on its own:
-- the account does nothing until accept_logistics_employee_invitation links it
-- to a valid invitation and the principal grants permissions.
alter type public.user_role add value if not exists 'logistics_employee';
