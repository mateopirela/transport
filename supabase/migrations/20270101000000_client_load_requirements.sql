-- Client load requirements: equipment/size/axle model, extra requirements,
-- price/time/toll/insurance fields, and manager-only notes.
--
-- Notes for later migrations:
--   * 20270101000100 adds load_quotes plus the RPCs. client_accept_quote sets
--     loads.quote_accepted_at, and logistics_update_load_times changes the
--     times after acceptance. Both run as SECURITY DEFINER, so the guard
--     trigger below lets them through.
--   * 20270101000200 exposes manager_notes to the carrier manager through a
--     restricted RPC or view. This migration only revokes direct SELECT on the
--     column.
--   * Any migration that adds a column to public.loads must also grant SELECT
--     on that column to the API roles (see the column grant block below).

-- ---------------------------------------------------------------------------
-- 1. Catalogs
-- ---------------------------------------------------------------------------

-- Valid (equipment type, trailer length, trailer axles) combinations.
create table if not exists public.equipment_catalog (
  equipment_type    text     not null,
  trailer_length_ft integer  not null check (trailer_length_ft > 0),
  trailer_axles     smallint not null check (trailer_axles between 1 and 4),
  primary key (equipment_type, trailer_length_ft, trailer_axles),
  constraint equipment_catalog_type_check
    check (equipment_type in ('platform', 'box', 'refrigerated', 'tanker', 'lowboy'))
);

comment on table public.equipment_catalog is
  'Valid combinations of trailer equipment type, length (ft) and trailer axles.';

-- Weight limits by full configuration (tractor + trailer), e.g. T3-S3.
create table if not exists public.vehicle_axle_configs (
  code                text     primary key,
  tractor_axles       smallint not null check (tractor_axles between 2 and 3),
  trailer_axles       smallint not null check (trailer_axles between 1 and 4),
  total_axles         smallint generated always as (tractor_axles + trailer_axles) stored,
  max_gross_weight_kg integer  not null check (max_gross_weight_kg > 0),
  unique (tractor_axles, trailer_axles)
);

comment on table public.vehicle_axle_configs is
  'Maximum gross vehicle weight by full configuration (tractor + semi-trailer). Reference values (NOM-012-SCT-2-2017, road types ET/A); verify before launch.';

insert into public.equipment_catalog (equipment_type, trailer_length_ft, trailer_axles)
select v.equipment_type, v.trailer_length_ft, unnest(v.axles)::smallint
from (
  values
    ('platform',     28, array[1, 2]),
    ('platform',     40, array[2, 3]),
    ('platform',     45, array[2, 3]),
    ('platform',     48, array[2, 3]),
    ('platform',     53, array[2, 3]),
    ('box',          28, array[1, 2]),
    ('box',          40, array[2, 3]),
    ('box',          48, array[2, 3]),
    ('box',          53, array[2, 3]),
    ('refrigerated', 40, array[2, 3]),
    ('refrigerated', 48, array[2, 3]),
    ('refrigerated', 53, array[2, 3]),
    ('tanker',       40, array[2, 3]),
    ('tanker',       45, array[3]),
    ('lowboy',       40, array[2, 3]),
    ('lowboy',       48, array[3])
) as v(equipment_type, trailer_length_ft, axles)
on conflict do nothing;

insert into public.vehicle_axle_configs (code, tractor_axles, trailer_axles, max_gross_weight_kg)
values
  ('T2-S1', 2, 1, 27500),
  ('T2-S2', 2, 2, 38500),
  ('T2-S3', 2, 3, 41500),
  ('T3-S1', 3, 1, 36500),
  ('T3-S2', 3, 2, 46500),
  ('T3-S3', 3, 3, 48500)
on conflict do nothing;

-- Catalogs are read-only for API roles; only migrations/service role change them.
alter table public.equipment_catalog enable row level security;
alter table public.vehicle_axle_configs enable row level security;

revoke all on public.equipment_catalog from anon, authenticated;
revoke all on public.vehicle_axle_configs from anon, authenticated;
grant select on public.equipment_catalog to authenticated;
grant select on public.vehicle_axle_configs to authenticated;

drop policy if exists equipment_catalog_select on public.equipment_catalog;
create policy equipment_catalog_select on public.equipment_catalog
  for select to authenticated using (true);

drop policy if exists vehicle_axle_configs_select on public.vehicle_axle_configs;
create policy vehicle_axle_configs_select on public.vehicle_axle_configs
  for select to authenticated using (true);

-- ---------------------------------------------------------------------------
-- 2. New load columns
-- ---------------------------------------------------------------------------

-- carrier_notes becomes manager_notes (visible only to Logística and the
-- contracted carrier's manager).
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'loads' and column_name = 'carrier_notes'
  ) and not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'loads' and column_name = 'manager_notes'
  ) then
    alter table public.loads rename column carrier_notes to manager_notes;
  end if;
end $$;

alter table public.loads
  add column if not exists manager_notes          text,
  add column if not exists equipment_type         text,
  add column if not exists trailer_length_ft      integer,
  add column if not exists trailer_axles          smallint,
  add column if not exists tractor_axles          smallint,
  add column if not exists extra_requirements     text,
  add column if not exists price_excludes_vat     boolean not null default true,
  add column if not exists proposed_price_cents   bigint,
  add column if not exists loading_minutes        integer,
  add column if not exists unloading_minutes      integer,
  add column if not exists include_tolls          boolean not null default false,
  add column if not exists toll_estimate_cents    bigint,
  add column if not exists declared_value_cents   bigint,
  add column if not exists insurance_requirements text,
  add column if not exists quote_accepted_at      timestamptz;

alter table public.loads
  add constraint loads_tractor_axles_check
    check (tractor_axles is null or tractor_axles between 2 and 3),
  add constraint loads_proposed_price_check
    check (proposed_price_cents is null or proposed_price_cents > 0),
  add constraint loads_loading_minutes_check
    check (loading_minutes is null or loading_minutes between 0 and 1440),
  add constraint loads_unloading_minutes_check
    check (unloading_minutes is null or unloading_minutes between 0 and 1440),
  add constraint loads_toll_estimate_check
    check (toll_estimate_cents is null or (toll_estimate_cents >= 0 and include_tolls)),
  add constraint loads_declared_value_check
    check (declared_value_cents is null or declared_value_cents >= 0),
  add constraint loads_extra_requirements_length_check
    check (extra_requirements is null or char_length(extra_requirements) <= 2000),
  add constraint loads_manager_notes_length_check
    check (manager_notes is null or char_length(manager_notes) <= 2000),
  add constraint loads_insurance_requirements_length_check
    check (insurance_requirements is null or char_length(insurance_requirements) <= 2000);

comment on column public.loads.manager_notes is
  'Notes for the carrier manager. Visible only to Logística and the contracted carrier manager; direct SELECT is revoked for API roles.';
comment on column public.loads.price_excludes_vat is
  'Prices on the load are expressed excluding VAT (default true).';
comment on column public.loads.quote_accepted_at is
  'Set by client_accept_quote (RPC only). After it is set, the load/unload times only change via Logística RPC.';

-- ---------------------------------------------------------------------------
-- 3. Equipment / size / axle validation against the catalog
-- ---------------------------------------------------------------------------

create or replace function public.validate_load_equipment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Trailer spec: type, length and axles are all-or-nothing.
  if new.equipment_type is not null
     or new.trailer_length_ft is not null
     or new.trailer_axles is not null then
    if new.equipment_type is null
       or new.trailer_length_ft is null
       or new.trailer_axles is null then
      raise exception 'incomplete_equipment_spec'
        using errcode = '23514',
              detail = 'equipment_type, trailer_length_ft and trailer_axles must be set together';
    end if;

    if not exists (
      select 1
      from public.equipment_catalog c
      where c.equipment_type = new.equipment_type
        and c.trailer_length_ft = new.trailer_length_ft
        and c.trailer_axles = new.trailer_axles
    ) then
      raise exception 'invalid_equipment_combination'
        using errcode = '23514',
              detail = format('%s / %s ft / %s trailer axles is not in the catalog',
                              new.equipment_type, new.trailer_length_ft, new.trailer_axles);
    end if;
  end if;

  -- Full configuration (tractor + trailer) must have a known weight limit.
  if new.tractor_axles is not null and new.trailer_axles is not null then
    if not exists (
      select 1
      from public.vehicle_axle_configs v
      where v.tractor_axles = new.tractor_axles
        and v.trailer_axles = new.trailer_axles
    ) then
      raise exception 'invalid_axle_configuration'
        using errcode = '23514',
              detail = format('tractor axles %s with trailer axles %s is not a valid configuration',
                              new.tractor_axles, new.trailer_axles);
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists loads_validate_equipment on public.loads;
create trigger loads_validate_equipment
  before insert or update of equipment_type, trailer_length_ft, trailer_axles, tractor_axles
  on public.loads
  for each row execute function public.validate_load_equipment();

-- ---------------------------------------------------------------------------
-- 4. Edit rules for load/unload times and quote acceptance
-- ---------------------------------------------------------------------------

-- SECURITY INVOKER on purpose: current_user is the API role for direct client
-- writes and the function owner inside SECURITY DEFINER RPCs, so the RPCs
-- (client_accept_quote, logistics_update_load_times) pass and direct API
-- writes are blocked.
create or replace function public.guard_load_times_and_acceptance()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.quote_accepted_at is not null then
      raise exception 'quote_acceptance_via_rpc_only' using errcode = '42501';
    end if;
    return new;
  end if;

  if new.quote_accepted_at is distinct from old.quote_accepted_at then
    raise exception 'quote_acceptance_via_rpc_only' using errcode = '42501';
  end if;

  if old.quote_accepted_at is not null
     and (new.loading_minutes is distinct from old.loading_minutes
          or new.unloading_minutes is distinct from old.unloading_minutes) then
    raise exception 'load_times_locked_after_quote_acceptance'
      using errcode = '42501',
            hint = 'Request the change from Logística.';
  end if;

  return new;
end;
$$;

drop trigger if exists loads_guard_times_and_acceptance on public.loads;
create trigger loads_guard_times_and_acceptance
  before insert or update of loading_minutes, unloading_minutes, quote_accepted_at
  on public.loads
  for each row execute function public.guard_load_times_and_acceptance();

-- ---------------------------------------------------------------------------
-- 5. manager_notes: no direct SELECT for API roles
-- ---------------------------------------------------------------------------

-- Replace table-level SELECT with a column list that excludes manager_notes.
-- Reads of manager_notes go through restricted RPCs/views (SECURITY DEFINER)
-- defined in 20270101000200.
do $$
declare
  cols text;
  r text;
begin
  select string_agg(quote_ident(a.attname), ', ' order by a.attnum)
    into cols
  from pg_attribute a
  where a.attrelid = 'public.loads'::regclass
    and a.attnum > 0
    and not a.attisdropped
    and a.attname <> 'manager_notes';

  foreach r in array array['anon', 'authenticated'] loop
    if has_table_privilege(r, 'public.loads', 'SELECT') then
      execute format('revoke select on public.loads from %I', r);
      execute format('grant select (%s) on public.loads to %I', cols, r);
    end if;
  end loop;
end $$;