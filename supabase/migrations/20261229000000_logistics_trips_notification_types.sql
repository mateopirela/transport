-- L7 · Viajes de Logística (L-D1, L-D3, L-D8): the two notices Logística gets
-- about a trip. In their own migration (G.0.1). Copy and routes:
-- packages/shared/src/copy/notifications.ts.
--   * trip_confirmed_logistics: a brokered load has its trip (a carrier was
--     contracted).
--   * incident_reported: someone reported an incident (delay, theft, accident,
--     damage...) on the trip of a brokered load.
alter type public.notification_type add value if not exists 'trip_confirmed_logistics';
alter type public.notification_type add value if not exists 'incident_reported';
