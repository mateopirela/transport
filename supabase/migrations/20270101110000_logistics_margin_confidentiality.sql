-- Bloque 2 (confidencialidad de márgenes): aísla precio al cliente, tarifa al
-- transportista y margen en `load_pricing_internal`, legible solo por Logística
-- con permiso `finance`. Las escrituras pasan solo por RPC.

-- ---------------------------------------------------------------------------
-- 1. Tabla interna de precios y margen
-- ---------------------------------------------------------------------------
create table if not exists public.load_pricing_internal (
  load_id        uuid primary key references public.loads (id) on delete cascade,
  client_price   numeric(14, 2) not null check (client_price >= 0),
  carrier_rate   numeric(14, 2) not null check (carrier_rate >= 0),
  margin_amount  numeric(14, 2) generated always as (client_price - carrier_rate) stored,
  margin_pct     numeric(7, 2) generated always as (
    case
      when client_price > 0
        then round((client_price - carrier_rate) / client_price * 100, 2)
      else null
    end
  ) stored,
  updated_by     uuid references auth.users (id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

comment on table public.load_pricing_internal is
  'Internal pricing and margin per load. Readable only by Logistics staff with the finance permission. Never expose through client or carrier views/RPCs.';

alter table public.load_pricing_internal enable row level security;
alter table public.load_pricing_internal force row level security;

revoke all on public.load_pricing_internal from public, anon, authenticated;
grant select on public.load_pricing_internal to authenticated;

drop policy if exists load_pricing_internal_select_finance on public.load_pricing_internal;
create policy load_pricing_internal_select_finance
  on public.load_pricing_internal
  for select
  to authenticated
  using (public.has_logistics_permission('finance'));

-- No insert/update/delete policies: all writes go through the RPC below.

-- ---------------------------------------------------------------------------
-- 2. Migrar datos existentes de margen que vivan en `loads` (si los hay)
-- ---------------------------------------------------------------------------
do $$
declare
  has_client_price boolean;
  has_carrier_rate boolean;
  has_margin_cols  text[];
begin
  select exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'loads' and column_name = 'client_price'
  ) into has_client_price;

  select exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'loads' and column_name = 'carrier_rate'
  ) into has_carrier_rate;

  if has_client_price and has_carrier_rate then
    execute $q$
      insert into public.load_pricing_internal (load_id, client_price, carrier_rate)
      select id, client_price, carrier_rate
      from public.loads
      where client_price is not null and carrier_rate is not null
      on conflict (load_id) do nothing
    $q$;
  end if;

  -- Remove margin-bearing columns from the shared `loads` table so no client
  -- or carrier surface can select them. Fails loudly if a dependent view
  -- still exposes them (that view must be fixed, not silenced).
  select coalesce(array_agg(column_name::text), '{}')
  into has_margin_cols
  from information_schema.columns
  where table_schema = 'public'
    and table_name = 'loads'
    and column_name in ('client_price', 'carrier_rate', 'margin', 'margin_amount', 'margin_pct');

  if array_length(has_margin_cols, 1) is not null then
    execute (
      select 'alter table public.loads '
        || string_agg(format('drop column %I', c), ', ')
      from unnest(has_margin_cols) as c
    );
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. RPC de escritura: solo Logística con permiso `finance`
-- ---------------------------------------------------------------------------
create or replace function public.set_load_pricing_internal(
  p_load_id uuid,
  p_client_price numeric,
  p_carrier_rate numeric
)
returns public.load_pricing_internal
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.load_pricing_internal;
begin
  if auth.uid() is null or not public.has_logistics_permission('finance') then
    raise exception 'forbidden: finance permission required' using errcode = '42501';
  end if;

  if p_client_price is null or p_client_price < 0 then
    raise exception 'invalid client price' using errcode = '22023';
  end if;

  if p_carrier_rate is null or p_carrier_rate < 0 then
    raise exception 'invalid carrier rate' using errcode = '22023';
  end if;

  if not exists (select 1 from public.loads where id = p_load_id) then
    raise exception 'load not found' using errcode = 'P0002';
  end if;

  insert into public.load_pricing_internal as lpi (load_id, client_price, carrier_rate, updated_by)
  values (p_load_id, round(p_client_price, 2), round(p_carrier_rate, 2), auth.uid())
  on conflict (load_id) do update
    set client_price = excluded.client_price,
        carrier_rate = excluded.carrier_rate,
        updated_by   = excluded.updated_by,
        updated_at   = now()
  returning lpi.* into v_row;

  return v_row;
end;
$$;

revoke all on function public.set_load_pricing_internal(uuid, numeric, numeric) from public, anon;
grant execute on function public.set_load_pricing_internal(uuid, numeric, numeric) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Revisión: ninguna vista o RPC compartida debe exponer columnas de margen
--    Cada superficie ve solo su precio (cliente: el ofrecido a él;
--    transportista: la tarifa ofrecida a él).
-- ---------------------------------------------------------------------------
do $$
declare
  v_offender text;
  v_fn record;
begin
  -- Views and materialized views in public with margin-like columns.
  select string_agg(distinct c.relname || '.' || a.attname, ', ')
  into v_offender
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  join pg_attribute a on a.attrelid = c.oid
  where n.nspname = 'public'
    and c.relkind in ('v', 'm')
    and a.attnum > 0
    and not a.attisdropped
    and a.attname ilike '%margin%'
    and c.relname not ilike '%logistics%';

  if v_offender is not null then
    raise exception 'margin columns exposed by views: %', v_offender;
  end if;

  -- RPCs returning margin-like columns outside the Logistics surface.
  for v_fn in
    select p.proname
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname not ilike '%logistics%'
      and p.proname <> 'set_load_pricing_internal'
      and p.proargnames is not null
      and exists (
        select 1
        from unnest(p.proargnames) as arg_name
        where arg_name ilike '%margin%'
      )
  loop
    raise warning 'function % exposes a margin-like column or argument; review confidentiality', v_fn.proname;
  end loop;
end;
$$;