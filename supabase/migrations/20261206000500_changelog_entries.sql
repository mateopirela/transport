-- Novedades also lists changes made outside the request pipeline (for
-- example, wave T from the 2026-12-03 meeting with JP). Same feed, same
-- columns; only the backend writes these rows (migrations or service role).

create table public.changelog_entries (
  id         uuid primary key default gen_random_uuid(),
  summary    text not null
             constraint changelog_entries_summary_length
             check (char_length(btrim(summary)) between 3 and 280),
  merged_at  timestamptz not null,
  created_at timestamptz not null default now()
);

create index changelog_entries_merged_at_idx on public.changelog_entries (merged_at desc);

alter table public.changelog_entries enable row level security;
-- No policies: read only through pipeline_changelog.
revoke all on table public.changelog_entries from anon, authenticated;

-- Same as 20261203000000_pipeline_changelog.sql, except it also returns
-- changelog_entries.
create or replace function public.pipeline_changelog(p_limit integer default 20, p_offset integer default 0)
returns table (summary text, merged_at timestamptz, total bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select f.summary, f.merged_at, count(*) over ()
  from (
    select r.client_summary as summary, r.merged_at, r.id
    from public.pipeline_requests r
    where r.status = 'merged'
      and r.merged_at is not null
      and nullif(btrim(r.client_summary), '') is not null
    union all
    select e.summary, e.merged_at, e.id
    from public.changelog_entries e
  ) f
  where (select auth.uid()) is not null
  order by f.merged_at desc, f.id desc
  limit least(greatest(coalesce(p_limit, 20), 1), 50)
  offset greatest(coalesce(p_offset, 0), 0);
$$;

revoke all on function public.pipeline_changelog(integer, integer) from public, anon;
grant execute on function public.pipeline_changelog(integer, integer) to authenticated;

-- Wave T (T1–T4, merged 2026-12-04). Newest first on screen.
insert into public.changelog_entries (summary, merged_at) values
  ('Negociaciones ahora se llama Historial.', '2026-12-04 18:00:00-06'),
  ('Ruta obligatoria, con mapa real.', '2026-12-04 18:00:01-06'),
  ('Cobranza, solo para el Gerente.', '2026-12-04 18:00:02-06'),
  ('Flota incluye operadores y coordinadores.', '2026-12-04 18:00:03-06'),
  ('Cada empresa registra sus unidades de negocio.', '2026-12-04 18:00:04-06'),
  ('Sin suscripción: gratis para todos.', '2026-12-04 18:00:05-06');
