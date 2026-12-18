-- Bloque Directorio de Logística: agregados de solo lectura sobre clientes y transportistas.
--
-- Ambas funciones devuelven jsonb con la forma { total, limit, offset, rows: [...] }.
-- Son SECURITY DEFINER para poder agregar sobre tablas que Logística no lee fila a fila,
-- y exigen el permiso `directory` (ver has_logistics_permission en 20270101090000).
-- No exponen márgenes ni precios internos (load_pricing_internal no se toca aquí).
-- La facturación histórica es la facturada al cliente, nunca la tarifa del transportista.
-- Los cuerpos son plpgsql: las referencias a tablas se resuelven al ejecutar.

-- ---------------------------------------------------------------------------
-- Clientes
-- ---------------------------------------------------------------------------
create or replace function public.logistics_directory_clients(
  p_search text default null,
  p_verification text default null,
  p_limit integer default 25,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 25), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_search text := nullif(btrim(coalesce(p_search, '')), '');
  v_verification text := nullif(btrim(coalesce(p_verification, '')), '');
  v_result jsonb;
begin
  if auth.uid() is null or not public.has_logistics_permission('directory') then
    raise exception 'logistics_permission_denied' using errcode = '42501';
  end if;

  with base as (
    select c.id, c.legal_name, c.verification_status, c.city, c.state
    from public.companies c
    where c.kind = 'shipper'
      and (v_search is null
           or c.legal_name ilike '%' || v_search || '%'
           or coalesce(c.city, '') ilike '%' || v_search || '%'
           or coalesce(c.state, '') ilike '%' || v_search || '%')
      and (v_verification is null or c.verification_status::text = v_verification)
  ),
  total as (select count(*)::integer as n from base),
  page as (
    select * from base order by legal_name, id limit v_limit offset v_offset
  ),
  trip_stats as (
    select
      l.shipper_company_id as company_id,
      count(t.id)::integer as trips_total,
      count(t.id) filter (where t.status::text not in ('completed', 'cancelled'))::integer as trips_active,
      count(t.id) filter (where t.status::text = 'completed')::integer as trips_completed
    from public.trips t
    join public.loads l on l.id = t.load_id
    where l.shipper_company_id in (select id from page)
    group by l.shipper_company_id
  ),
  route_counts as (
    select
      l.shipper_company_id as company_id,
      l.origin_city,
      l.destination_city,
      count(*)::integer as trips,
      row_number() over (
        partition by l.shipper_company_id
        order by count(*) desc, l.origin_city, l.destination_city
      ) as rn
    from public.trips t
    join public.loads l on l.id = t.load_id
    where l.shipper_company_id in (select id from page)
    group by l.shipper_company_id, l.origin_city, l.destination_city
  ),
  routes as (
    select
      company_id,
      jsonb_agg(
        jsonb_build_object('origin', origin_city, 'destination', destination_city, 'trips', trips)
        order by rn
      ) as frequent_routes
    from route_counts
    where rn <= 3
    group by company_id
  ),
  billing as (
    select
      i.shipper_company_id as company_id,
      coalesce(sum(i.total_cents) filter (where i.status::text <> 'void'), 0)::bigint as billed_total_cents,
      coalesce(sum(i.total_cents) filter (where i.status::text in ('issued', 'sent', 'partially_paid')), 0)::bigint as pending_cents,
      coalesce(sum(i.total_cents) filter (
        where i.status::text in ('issued', 'sent', 'partially_paid') and i.due_date < current_date
      ), 0)::bigint as overdue_cents,
      count(*) filter (
        where i.status::text in ('issued', 'sent', 'partially_paid') and i.due_date < current_date
      )::integer as overdue_invoices
    from public.invoices i
    where i.shipper_company_id in (select id from page)
    group by i.shipper_company_id
  ),
  incident_stats as (
    select
      l.shipper_company_id as company_id,
      count(inc.id)::integer as incidents_total,
      count(inc.id) filter (where inc.status::text not in ('resolved', 'closed'))::integer as incidents_open
    from public.trip_incidents inc
    join public.trips t on t.id = inc.trip_id
    join public.loads l on l.id = t.load_id
    where l.shipper_company_id in (select id from page)
    group by l.shipper_company_id
  )
  select jsonb_build_object(
    'total', (select n from total),
    'limit', v_limit,
    'offset', v_offset,
    'rows', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'id', p.id,
            'name', p.legal_name,
            'verification_status', p.verification_status,
            'city', p.city,
            'state', p.state,
            'trips_total', coalesce(ts.trips_total, 0),
            'trips_active', coalesce(ts.trips_active, 0),
            'trips_completed', coalesce(ts.trips_completed, 0),
            'frequent_routes', coalesce(r.frequent_routes, '[]'::jsonb),
            'billed_total_cents', coalesce(b.billed_total_cents, 0),
            'pending_cents', coalesce(b.pending_cents, 0),
            'overdue_cents', coalesce(b.overdue_cents, 0),
            'overdue_invoices', coalesce(b.overdue_invoices, 0),
            'incidents_total', coalesce(ist.incidents_total, 0),
            'incidents_open', coalesce(ist.incidents_open, 0)
          )
          order by p.legal_name, p.id
        )
        from page p
        left join trip_stats ts on ts.company_id = p.id
        left join routes r on r.company_id = p.id
        left join billing b on b.company_id = p.id
        left join incident_stats ist on ist.company_id = p.id
      ),
      '[]'::jsonb
    )
  )
  into v_result;

  return v_result;
end;
$$;

comment on function public.logistics_directory_clients(text, text, integer, integer) is
  'Directorio de clientes para Logística (permiso directory). Agregados de solo lectura, paginados.';

-- ---------------------------------------------------------------------------
-- Transportistas
-- ---------------------------------------------------------------------------
create or replace function public.logistics_directory_carriers(
  p_search text default null,
  p_verification text default null,
  p_vehicle_type text default null,
  p_only_available boolean default false,
  p_limit integer default 25,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 25), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_search text := nullif(btrim(coalesce(p_search, '')), '');
  v_verification text := nullif(btrim(coalesce(p_verification, '')), '');
  v_vehicle_type text := nullif(btrim(coalesce(p_vehicle_type, '')), '');
  v_only_available boolean := coalesce(p_only_available, false);
  v_result jsonb;
begin
  if auth.uid() is null or not public.has_logistics_permission('directory') then
    raise exception 'logistics_permission_denied' using errcode = '42501';
  end if;

  with fleet as (
    select
      v.carrier_company_id as company_id,
      count(*)::integer as units_total,
      count(*) filter (where v.status::text = 'available')::integer as units_available
    from public.vehicles v
    group by v.carrier_company_id
  ),
  base as (
    select c.id, c.legal_name, c.verification_status, c.city, c.state
    from public.companies c
    where c.kind = 'carrier'
      and (v_search is null
           or c.legal_name ilike '%' || v_search || '%'
           or coalesce(c.city, '') ilike '%' || v_search || '%'
           or coalesce(c.state, '') ilike '%' || v_search || '%')
      and (v_verification is null or c.verification_status::text = v_verification)
      and (v_vehicle_type is null or exists (
        select 1 from public.vehicles v
        where v.carrier_company_id = c.id and v.vehicle_type::text = v_vehicle_type
      ))
      and (not v_only_available or exists (
        select 1 from public.vehicles v
        where v.carrier_company_id = c.id and v.status::text = 'available'
      ))
  ),
  total as (select count(*)::integer as n from base),
  page as (
    select * from base order by legal_name, id limit v_limit offset v_offset
  ),
  fleet_by_type as (
    select
      v.carrier_company_id as company_id,
      jsonb_object_agg(v.vehicle_type::text, v.n) as by_type
    from (
      select carrier_company_id, vehicle_type, count(*)::integer as n
      from public.vehicles
      where carrier_company_id in (select id from page)
      group by carrier_company_id, vehicle_type
    ) v
    group by v.carrier_company_id
  ),
  active_units as (
    select
      t.carrier_company_id as company_id,
      count(distinct t.vehicle_id)::integer as units_active
    from public.trips t
    where t.carrier_company_id in (select id from page)
      and t.status::text not in ('completed', 'cancelled', 'pending')
    group by t.carrier_company_id
  ),
  delivery as (
    select
      t.carrier_company_id as company_id,
      count(*)::integer as delivered_total,
      count(*) filter (where t.delivered_at <= t.delivery_deadline)::integer as delivered_on_time
    from public.trips t
    where t.carrier_company_id in (select id from page)
      and t.status::text = 'completed'
      and t.delivered_at is not null
    group by t.carrier_company_id
  ),
  docs as (
    select
      d.company_id,
      count(*) filter (where d.expires_at is not null and d.expires_at < current_date)::integer as documents_expired,
      count(*) filter (where d.status::text = 'pending')::integer as documents_pending
    from public.company_documents d
    where d.company_id in (select id from page)
    group by d.company_id
  ),
  insurance as (
    select
      p.carrier_company_id as company_id,
      count(*) filter (where p.expires_at < current_date)::integer as insurance_expired,
      count(*) filter (where p.status::text = 'pending')::integer as insurance_pending
    from public.insurance_policies p
    where p.carrier_company_id in (select id from page)
    group by p.carrier_company_id
  ),
  -- Ubicación solo de unidades con un viaje autorizado y en curso.
  locations as (
    select
      x.company_id,
      jsonb_agg(
        jsonb_build_object(
          'trip_id', x.trip_id,
          'vehicle_id', x.vehicle_id,
          'lat', x.lat,
          'lng', x.lng,
          'recorded_at', x.recorded_at
        )
        order by x.recorded_at desc
      ) as units
    from (
      select distinct on (t.id)
        t.carrier_company_id as company_id,
        t.id as trip_id,
        t.vehicle_id,
        tl.lat,
        tl.lng,
        tl.recorded_at
      from public.trips t
      join public.trip_locations tl on tl.trip_id = t.id
      where t.carrier_company_id in (select id from page)
        and t.status::text in ('authorized', 'in_transit', 'at_pickup', 'at_delivery')
      order by t.id, tl.recorded_at desc
    ) x
    group by x.company_id
  )
  select jsonb_build_object(
    'total', (select n from total),
    'limit', v_limit,
    'offset', v_offset,
    'rows', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'id', p.id,
            'name', p.legal_name,
            'verification_status', p.verification_status,
            'city', p.city,
            'state', p.state,
            'fleet_by_type', coalesce(fbt.by_type, '{}'::jsonb),
            'units_total', coalesce(f.units_total, 0),
            'units_available', coalesce(f.units_available, 0),
            'units_active', coalesce(au.units_active, 0),
            'delivered_total', coalesce(dl.delivered_total, 0),
            'delivered_on_time', coalesce(dl.delivered_on_time, 0),
            'on_time_rate', case
              when coalesce(dl.delivered_total, 0) = 0 then null
              else round(dl.delivered_on_time::numeric / dl.delivered_total, 4)
            end,
            'documents_expired', coalesce(dc.documents_expired, 0),
            'documents_pending', coalesce(dc.documents_pending, 0),
            'insurance_expired', coalesce(ins.insurance_expired, 0),
            'insurance_pending', coalesce(ins.insurance_pending, 0),
            'authorized_locations', coalesce(loc.units, '[]'::jsonb)
          )
          order by p.legal_name, p.id
        )
        from page p
        left join fleet f on f.company_id = p.id
        left join fleet_by_type fbt on fbt.company_id = p.id
        left join active_units au on au.company_id = p.id
        left join delivery dl on dl.company_id = p.id
        left join docs dc on dc.company_id = p.id
        left join insurance ins on ins.company_id = p.id
        left join locations loc on loc.company_id = p.id
      ),
      '[]'::jsonb
    )
  )
  into v_result;

  return v_result;
end;
$$;

comment on function public.logistics_directory_carriers(text, text, text, boolean, integer, integer) is
  'Directorio de transportistas para Logística (permiso directory). Agregados de solo lectura, paginados; ubicación solo de unidades con viaje autorizado.';

-- ---------------------------------------------------------------------------
-- Privilegios: solo usuarios autenticados; el permiso se valida dentro de la función.
-- ---------------------------------------------------------------------------
revoke all on function public.logistics_directory_clients(text, text, integer, integer) from public, anon;
revoke all on function public.logistics_directory_carriers(text, text, text, boolean, integer, integer) from public, anon;
grant execute on function public.logistics_directory_clients(text, text, integer, integer) to authenticated;
grant execute on function public.logistics_directory_carriers(text, text, text, boolean, integer, integer) to authenticated;