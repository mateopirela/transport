-- L9 · Verificación manual en Directorio (L-D1, L-D5, docs/plan-logistica.md).
-- The enum values, in their own migration (G.0.1: a new value cannot be used
-- in the transaction that adds it).
--   * verification_status 'correction_requested': a reviewer asked the company
--     to correct a document (with the reason). Only documents take it; a
--     company never does (companies_status_not_correction in the next
--     migration). The company uploads a new file, which supersedes it.
--   * notification_type 'verification_pending': told to Logística (the
--     principal and the employees with directory.verify) when a company or a
--     document waits for review.
--   * notification_type 'correction_requested': told to the staff of the
--     company that must correct a document.
--   * invitation_kind 'client_company' and 'carrier_company': the link
--     Logística sends to a client or a carrier to register its company (D43).
-- Copy and routes: packages/shared/src/copy/notifications.ts.
alter type public.verification_status add value if not exists 'correction_requested';
alter type public.notification_type add value if not exists 'verification_pending';
alter type public.notification_type add value if not exists 'correction_requested';
alter type public.invitation_kind add value if not exists 'client_company';
alter type public.invitation_kind add value if not exists 'carrier_company';
