-- W2 · Logística (D39-E1): the role, in its own migration because a value
-- added to an enum cannot be used in the same transaction (G.0.1). Nobody
-- signs up with it: admin_set_logistics gives it to an existing account.
alter type public.user_role add value if not exists 'logistics';
