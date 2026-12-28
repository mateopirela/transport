-- N4 · A client deals only with Logística (docs/plan-ola-n.md §2, N-D4, N-D5).
--
--   * publish_load is closed to the clients for good: the platform setting
--     that could open it (loads.direct_publishing, W2) stops being read and
--     cannot be changed any more. It was the only way for a draft that is not
--     brokered to reach the carriers, and make_offer and admin_create_offer
--     take only loads that are already published, so a new load has no
--     negotiation between a client and a carrier. What is left for a draft is
--     request_brokered_draft; a new load goes with request_brokered_load.
--   * Nothing is deleted. A load published directly before this keeps its
--     offers, its negotiations and its trip, and follows its course.
--   * client_loads() also returns the status of the load's trip, so the
--     client's list can tell "Transportista asignado", "En viaje" and
--     "Entregada" apart (a load stays `in_progress` until its delivery is
--     confirmed). The internal statuses do not change.

-- Same as W2 (20261211000200_logistics.sql), except it always refuses. It
-- stays, with the stable detail, for whoever still calls it.
create or replace function public.publish_load(p_load_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_load public.loads;
begin
  select * into v_load from public.loads
  where id = p_load_id and shipper_company_id = public.auth_shipper_company_id();
  if not found then
    raise exception 'load not found' using errcode = '42501';
  end if;
  if v_load.brokered then
    raise exception 'a brokered load is published when its quote is approved' using errcode = '55000';
  end if;
  if not public.lock_company_approved(v_load.shipper_company_id) then
    raise exception 'company is not approved' using errcode = '42501';
  end if;
  raise exception 'direct publishing is closed' using errcode = '55000', detail = 'direct_publishing_closed';
end;
$$;

revoke all on function public.publish_load(uuid) from public, anon;
grant execute on function public.publish_load(uuid) to authenticated;

comment on function public.publish_load(uuid) is
  'Closed (N-D4): a client sends its loads to Logística (request_brokered_load, request_brokered_draft). Always raises.';

drop function public.direct_publishing_open();

-- The row stays, off: a web deployed before this migration still reads it.
update public.platform_settings
set value = 'false', description = 'Retirado (N-D4): toda carga de un cliente pasa por Logística. Ya no se lee ni se cambia.'
where key = 'loads.direct_publishing';

-- Same as AWS17 (20261221000300_mobile_min_version.sql), except it no longer
-- takes loads.direct_publishing: an unknown setting, as any other.
create or replace function public.admin_set_platform_setting(p_key text, p_value jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'only admins can change platform settings' using errcode = '42501';
  end if;
  -- PostgREST sends a JSON null argument as SQL NULL: both mean JSON null.
  p_value := coalesce(p_value, 'null'::jsonb);
  case p_key
    when 'billing.pilot_mode', 'auth.phone_verification' then
      if jsonb_typeof(p_value) is distinct from 'boolean' then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    when 'billing.pilot_ends_at' then
      if jsonb_typeof(p_value) is distinct from 'null' and jsonb_typeof(p_value) is distinct from 'string' then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
      if jsonb_typeof(p_value) = 'string' then
        begin
          perform (p_value #>> '{}')::timestamptz;
        exception when others then
          raise exception 'invalid value for %', p_key using errcode = '22023';
        end;
      end if;
    when 'billing.enforcement' then
      if jsonb_typeof(p_value) is distinct from 'string' or (p_value #>> '{}') not in ('off', 'notice', 'block') then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    when 'support.whatsapp' then
      -- E.164 as packages/shared/src/phone.ts (E164_PATTERN); the apps build
      -- https://wa.me/<digits> from it.
      if jsonb_typeof(p_value) is distinct from 'null'
         and (jsonb_typeof(p_value) is distinct from 'string'
              or (p_value #>> '{}') !~ '^\+[1-9][0-9]{7,14}$') then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    when 'support.hours' then
      if jsonb_typeof(p_value) = 'string' then
        -- Trimmed of any whitespace, as String.prototype.trim in the apps.
        p_value := to_jsonb(regexp_replace(p_value #>> '{}', '^\s+|\s+$', '', 'g'));
        -- And at least one character shows, not only invisible ones.
        if char_length(p_value #>> '{}') not between 1 and 200
           or (p_value #>> '{}') !~ (
                '[^'
                '\u0001-\u0020\u007F-\u00A0\u00AD\u034F\u061C\u115F\u1160\u1680\u17B4\u17B5'
                '\u180B-\u180F\u2000-\u200F\u2028-\u202F\u205F-\u206F\u2800\u3000\u3164'
                '\uFE00-\uFE0F\uFEFF\uFFA0\uFFF9-\uFFFB\U0001BCA0-\U0001BCA3\U0001D173-\U0001D17A'
                '\U000E0000-\U000E007F\U000E0100-\U000E01EF'
                ']') then
          raise exception 'invalid value for %', p_key using errcode = '22023';
        end if;
      elsif jsonb_typeof(p_value) is distinct from 'null' then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    when 'freight.commission_bps' then
      if not public.freight_is_valid_commission(p_value) then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    when 'freight.quick_pay_fee_bps' then
      if not public.freight_is_valid_quick_pay_fee(p_value) then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    when 'freight.quick_pay_exposure_limit_cents' then
      if not public.freight_is_valid_exposure_limit(p_value) then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    when 'fulmis.rfc', 'fulmis.legal_name', 'fulmis.tax_regime', 'fulmis.zip' then
      if jsonb_typeof(p_value) = 'string' then
        p_value := to_jsonb(regexp_replace(p_value #>> '{}', '^\s+|\s+$', '', 'g'));
        if p_key = 'fulmis.rfc' then
          p_value := to_jsonb(upper(p_value #>> '{}'));
        end if;
        if (p_key = 'fulmis.rfc' and (p_value #>> '{}') !~ '^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$')
           or (p_key = 'fulmis.legal_name' and char_length(p_value #>> '{}') not between 1 and 300)
           or (p_key = 'fulmis.tax_regime' and (p_value #>> '{}') !~ '^[0-9]{3}$')
           or (p_key = 'fulmis.zip' and (p_value #>> '{}') !~ '^[0-9]{5}$') then
          raise exception 'invalid value for %', p_key using errcode = '22023';
        end if;
      elsif jsonb_typeof(p_value) is distinct from 'null' then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    when 'route_deviation.road_km', 'route_deviation.approximate_km' then
      -- T5: km from the trace beyond which a position is off the route.
      if jsonb_typeof(p_value) is distinct from 'number' then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
      if (p_value #>> '{}')::numeric not between 1 and 100
         or (p_value #>> '{}')::numeric <> round((p_value #>> '{}')::numeric, 1) then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    when 'mobile.min_version_ios', 'mobile.min_version_android' then
      -- APP_VERSION_PATTERN of packages/shared/src/app-version.ts.
      if jsonb_typeof(p_value) is distinct from 'null'
         and (jsonb_typeof(p_value) is distinct from 'string'
              or (p_value #>> '{}') !~ '^(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,3})$') then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    when 'mobile.update_url_ios', 'mobile.update_url_android' then
      -- APP_UPDATE_URL_PATTERN of the same file: the blocked app opens it, so
      -- only the stores and the builds of EAS.
      if jsonb_typeof(p_value) is distinct from 'null'
         and (jsonb_typeof(p_value) is distinct from 'string'
              or char_length(p_value #>> '{}') > 300
              or (p_value #>> '{}') !~ '^https://(apps\.apple\.com|testflight\.apple\.com|play\.google\.com|expo\.dev)/[A-Za-z0-9/?=&._~%-]+$') then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    else
      raise exception 'unknown setting' using errcode = '22023';
  end case;

  update public.platform_settings
  set value = p_value, updated_by = (select auth.uid()), updated_at = now()
  where key = p_key;
  if not found then
    insert into public.platform_settings (key, value, updated_by) values (p_key, p_value, (select auth.uid()));
  end if;
end;
$$;

revoke all on function public.admin_set_platform_setting(text, jsonb) from public, anon;
grant execute on function public.admin_set_platform_setting(text, jsonb) to authenticated;

-- Same as I6 (20261110090100_brokered_loads.sql), except the status of the
-- load's trip comes last (a load has at most one, trips_load_key; null before
-- the contract). A new return column needs the function created again.
drop function public.client_loads();

create function public.client_loads()
returns table (
  id uuid,
  shipper_company_id uuid,
  status public.load_status,
  origin_address text,
  origin_city text,
  origin_state text,
  origin_place_id text,
  origin_lat double precision,
  origin_lng double precision,
  destination_address text,
  destination_city text,
  destination_state text,
  destination_place_id text,
  destination_lat double precision,
  destination_lng double precision,
  pickup_window_start timestamptz,
  pickup_window_end timestamptz,
  delivery_window_start timestamptz,
  delivery_window_end timestamptz,
  cargo_type public.cargo_type,
  description text,
  weight_kg numeric,
  volume_m3 numeric,
  unit_type public.unit_type,
  special_requirements public.special_requirement[],
  proposed_price_cents bigint,
  notes text,
  accepted_offer_id uuid,
  carrier_company_id uuid,
  agreed_price_cents bigint,
  contracted_at timestamptz,
  published_at timestamptz,
  cancelled_at timestamptz,
  cancellation_reason text,
  created_by uuid,
  created_at timestamptz,
  updated_at timestamptz,
  archived_at timestamptz,
  brokered boolean,
  brokered_status public.brokered_quote_status,
  target_price_cents bigint,
  quoted_at timestamptz,
  trip_status public.trip_status
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    l.id, l.shipper_company_id, l.status,
    l.origin_address, l.origin_city, l.origin_state, l.origin_place_id, l.origin_lat, l.origin_lng,
    l.destination_address, l.destination_city, l.destination_state, l.destination_place_id,
    l.destination_lat, l.destination_lng,
    l.pickup_window_start, l.pickup_window_end, l.delivery_window_start, l.delivery_window_end,
    l.cargo_type, l.description, l.weight_kg, l.volume_m3, l.unit_type, l.special_requirements,
    case when l.brokered then p.client_price_cents else l.proposed_price_cents end,
    l.notes, l.accepted_offer_id, l.carrier_company_id,
    case
      when not l.brokered then l.agreed_price_cents
      when l.agreed_price_cents is not null then p.client_price_cents
    end,
    l.contracted_at, l.published_at, l.cancelled_at, l.cancellation_reason,
    l.created_by, l.created_at, l.updated_at, l.archived_at,
    l.brokered, p.status, p.target_price_cents, p.quoted_at, t.status
  from public.loads l
  left join public.load_client_prices p on p.load_id = l.id
  left join public.trips t on t.load_id = l.id
  where l.shipper_company_id = public.auth_shipper_company_id();
$$;

revoke all on function public.client_loads() from public, anon;
grant execute on function public.client_loads() to authenticated;
