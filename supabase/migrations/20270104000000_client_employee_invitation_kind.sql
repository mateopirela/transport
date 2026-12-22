-- N8 · Equipo del cliente (N-D8, docs/plan-ola-n.md). The enum value, in its own
-- migration (G.0.1: a new value cannot be used in the transaction that adds it).
--   * invitation_kind 'client_employee': the link the main administrator of a
--     client company sends to an employee (D43).
alter type public.invitation_kind add value if not exists 'client_employee';
