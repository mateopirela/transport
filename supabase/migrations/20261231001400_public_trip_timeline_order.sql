-- X15 · The timeline of the public tracking page in a fixed order.
--
-- public_shared_trip (G7, last defined in 20261104050000_public_trip_estimated_end.sql)
-- ordered the timeline by (occurred_at, recorded_at). Both are now() for the
-- events the trip RPCs write, and now() is the start of the transaction: two
-- events written in one transaction (accept_offer and assign_trip in a pgTAP
-- file, or any caller that chains two RPCs) tie on both, and PostgreSQL then
-- returns them in the physical order of the rows. That is the insertion order
-- only while the table has no reusable free space: after a vacuum the second
-- row can land on an earlier page and "assigned" came out before "created"
-- (37_share_links.test.sql, test 71, on CI).
--
-- Same function, with one more sort key, event_type: the enum is declared in
-- the order of the lifecycle (created, assigned, departed, ...
-- delivery_confirmed), the order the state machine forces on the status
-- events of one instant. That makes the answer deterministic: the timeline
-- only carries the type and occurred_at, so two events that still tie (same
-- type, same instant) are the same JSON in either order.
-- Nothing else changes: same JSON, same keys, same grants.
create or replace function public.public_shared_trip(p_token text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_link public.share_links;
  v_trip public.trips;
  v_load public.loads;
  v_timeline jsonb;
  v_position jsonb;
  v_carrier_name text;
  v_unit_type public.unit_type;
  v_plate text;
  v_unload_end timestamptz;
begin
  v_link := public.share_link_by_token(p_token, 'trip_tracking_public');
  if v_link.id is null then
    raise exception 'share link not found' using errcode = '42501';
  end if;
  select * into v_trip from public.trips t where t.id = v_link.trip_id;
  if not found then
    raise exception 'share link not found' using errcode = '42501';
  end if;
  select * into v_load from public.loads l where l.id = v_trip.load_id;

  -- X15: events written in one transaction share occurred_at and recorded_at
  -- (both now()); the type, declared in the order of the trip's lifecycle,
  -- decides between them.
  select coalesce(jsonb_agg(jsonb_build_object('type', e.event_type, 'occurredAt', e.occurred_at)
                            order by e.occurred_at, e.recorded_at, e.event_type), '[]'::jsonb)
  into v_timeline
  from public.trip_events e
  where e.trip_id = v_trip.id;

  -- Only while the unit is on the road (same rule as the shipper's map, B15).
  if public.trip_is_active(v_trip.status) then
    select jsonb_build_object('lat', p.latitude, 'lng', p.longitude, 'recordedAt', p.recorded_at)
    into v_position
    from public.trip_locations p
    where p.trip_id = v_trip.id
    order by p.recorded_at desc
    limit 1;
  end if;

  -- H5: what the shipper sees on its trip page (trip_estimated_end), only the time.
  select e.ends_at into v_unload_end
  from public.trip_end_estimate(v_trip.id, true) e
  where e.source <> 'finished';

  select c.legal_name into v_carrier_name from public.companies c where c.id = v_trip.carrier_company_id;
  select v.unit_type, v.plate into v_unit_type, v_plate from public.vehicles v where v.id = v_trip.vehicle_id;

  perform public.share_link_record_view(v_link.id);

  return jsonb_build_object(
    'kind', 'trip',
    'status', v_trip.status,
    'origin', jsonb_build_object('city', v_load.origin_city, 'state', v_load.origin_state),
    'destination', jsonb_build_object('city', v_load.destination_city, 'state', v_load.destination_state),
    'pickupWindow', jsonb_build_object('start', v_load.pickup_window_start, 'end', v_load.pickup_window_end),
    'deliveryWindow', jsonb_build_object('start', v_load.delivery_window_start, 'end', v_load.delivery_window_end),
    'estimatedUnloadEndAt', v_unload_end,
    'carrierName', v_carrier_name,
    'unitType', v_unit_type,
    'plateMasked', case when v_plate is null then null else '***' || right(v_plate, 3) end,
    'timeline', v_timeline,
    'lastPosition', v_position,
    'expiresAt', v_link.expires_at
  );
end;
$$;

revoke all on function public.public_shared_trip(text) from public;
grant execute on function public.public_shared_trip(text) to anon, authenticated;
