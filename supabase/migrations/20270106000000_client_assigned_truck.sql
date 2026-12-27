-- N5 · The truck assigned to a trip, for the client that owns the load (N-D2).
--   JP asked that once a trip has its truck the client sees its type, size,
--   plates, carrier company, operator, camera and GPS.
--
--   * An RPC, not a policy: a client reads no row of vehicles, and keeps
--     reading none. It returns those facts and nothing else (no capacity,
--     year, fleet number, documents or ids).
--   * double_trailer is part of the size: with two trailers, body_length_ft is
--     the length of each one.
--   * Null means the carrier did not record it, as in a unit from before N1.
--     has_camera and has_gps are what the carrier declares; nobody checks them.
--   * Who: an account of the load's company with `trips.view` (N8). Anyone
--     else, and a trip without a truck, gets no row: the same answer, so it
--     does not say whether the trip exists.
create function public.client_assigned_truck(p_trip_id uuid)
returns table (
  truck_type public.truck_type,
  body_type public.unit_type,
  body_length_ft smallint,
  double_trailer boolean,
  plate text,
  carrier_name text,
  operator_name text,
  has_camera boolean,
  has_gps boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select v.truck_type, v.body_type, v.body_length_ft, v.double_trailer, v.plate, c.legal_name, o.full_name,
         v.has_camera, v.has_gps
  from public.trips t
  join public.vehicles v on v.id = t.vehicle_id
  join public.companies c on c.id = t.carrier_company_id
  left join public.operators o on o.id = t.operator_id
  where t.id = p_trip_id
    and t.shipper_company_id = public.auth_client_company_id('trips.view');
$$;

comment on function public.client_assigned_truck(uuid) is
  'The truck assigned to a trip, for the client company of the load with trips.view (N5). No row for anyone else or without a truck.';

revoke all on function public.client_assigned_truck(uuid) from public, anon;
grant execute on function public.client_assigned_truck(uuid) to authenticated;
