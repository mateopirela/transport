-- Y2 · A teammate's phone is only for whoever has it on a screen
-- (docs/decisiones.md, Y2-D5 to Y2-D7).
--
-- Until now profiles_select_own_company_or_admin let any account read the whole
-- row of everybody in its company through the API, phone included. RLS shows
-- rows, not columns, and a column grant would also take the phone out of one's
-- own row, which the installed app (Android 0.3.0) asks for by name when it
-- opens. So the row is what narrows:
--   * one's own row, as before;
--   * the Gerente, everybody in their company (Mi empresa and Flota →
--     Coordinadores list the coordinators with their phone, in the web and in
--     the app; the app also counts the accounts of a hombre-camión);
--   * an admin, everybody.
-- A coordinator, an operator and an account of a client no longer read the row
-- of anybody else. What their screens need of a teammate (who is on their side
-- of a chat, how many they are) and the name come from company_teammates().
--
-- The phone of the operator of a trip is not here: it is operators.phone, whose
-- policy does not change.
--
-- Revert: alter policy with `company_id = (select public.auth_company_id())`
-- in place of the Gerente's line.

create function public.company_teammates()
returns table (user_id uuid, full_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, p.full_name
  from public.profiles p
  where p.company_id = (select public.auth_company_id())
  order by p.id;
$$;

comment on function public.company_teammates() is
  'The accounts of the caller''s company, the caller included: id and name, never the phone (Y2). Nothing for '
  'an account without a company or deactivated by its client.';

revoke all on function public.company_teammates() from public, anon;
grant execute on function public.company_teammates() to authenticated;

alter policy profiles_select_own_company_or_admin on public.profiles
using (
  id = (select auth.uid())
  or company_id = (select public.auth_fleet_company_id())
  or (select public.is_admin())
);
alter policy profiles_select_own_company_or_admin on public.profiles
  rename to profiles_select_own_or_fleet_or_admin;
