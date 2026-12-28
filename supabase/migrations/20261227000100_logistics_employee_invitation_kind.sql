-- L1 · Equipo de Logística: the invitation kind of an employee (D43), in its
-- own migration because a value added to an enum cannot be used in the same
-- transaction (G.0.1). Only the principal creates it
-- (create_logistics_employee_invitation).
alter type public.invitation_kind add value if not exists 'logistics_employee';
