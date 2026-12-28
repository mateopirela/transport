-- O1 · A corrected payment (docs/decisiones.md, O-D1). In its own migration: a
-- new enum value cannot be used in the transaction that adds it.
--   * freight_payment_reversed: a payment of the freight was recorded by mistake
--     and no longer counts. Goes to who was told of the payment.
alter type public.notification_type add value if not exists 'freight_payment_reversed';
