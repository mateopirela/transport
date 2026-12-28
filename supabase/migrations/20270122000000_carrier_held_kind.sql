-- Z1 · A new kind of notice, alone in its migration: Postgres does not let a
-- value of an enum be used in the transaction that adds it.
--   * carrier_held_by_rating: a carrier stopped getting new loads because of the
--     stars of its clients (Logística: whoever can resume it).
-- Used in 20270122000100_rating_hold.sql.
alter type public.notification_type add value if not exists 'carrier_held_by_rating';
