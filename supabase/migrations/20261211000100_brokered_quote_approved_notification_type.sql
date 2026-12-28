-- W2 · Logística (D39-E1): the client accepted the price of a brokered load,
-- which publishes it. Told to the admins and to logistics. In its own
-- migration (G.0.1). Copy and routes: packages/shared/src/copy/notifications.ts.
alter type public.notification_type add value if not exists 'brokered_quote_approved';
