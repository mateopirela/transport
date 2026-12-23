-- N9 · A new kind of notice, alone in its migration: Postgres does not let a
-- value of an enum be used in the transaction that adds it.
--   * client_admin_transferred: the administration of a client company changed
--     hands (20270110000200_transfer_admin.sql).
alter type public.notification_type add value if not exists 'client_admin_transferred';
