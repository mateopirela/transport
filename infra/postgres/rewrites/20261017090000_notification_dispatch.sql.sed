# AWS5: there is no pg_net outside Supabase. compat/05_net.sql provides
# net.http_post instead, so the migration skips creating the extension.
s|^create extension if not exists pg_net with schema extensions;$|-- (AWS5) pg_net: provided by infra/postgres/compat/05_net.sql|
