-- T5 · Alert on leaving the assigned route (D31-E2): the notification types,
-- in their own migration because a value added to an enum cannot be used in
-- the same transaction (G.0.1). Copy and routes:
-- packages/shared/src/copy/notifications.ts.
--   * trip_route_deviation: the truck left the assigned route (the Gerente,
--     the coordinators of the trip's unit and, by push, its operator).
--   * trip_route_resumed: it came back to it (the same people).
-- The client never gets either.
alter type public.notification_type add value if not exists 'trip_route_deviation';
alter type public.notification_type add value if not exists 'trip_route_resumed';
