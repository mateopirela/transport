-- L8 · Directorio de clientes y transportistas de Logística (L-D1, L-D4, docs/plan-logistica.md).
--
-- The "Directorio" tab: the list of clients and carriers with the state of their
-- verification and numbers, and a file per company. Logística never reads
-- `companies`, `documents`, `trips`, `vehicles` or the ledger: everything goes
-- through two RPCs that return only the columns of the confidentiality matrix
-- (§1.2) and aggregate the rest.
--
--   * logistics_directory_list: the companies with their numbers, one page at
--     a time, with filters (kind, state of verification, search, expired
--     documents).
--   * logistics_directory_company: the file of one company (data, numbers,
--     usual routes, fleet and availability, documents without their files).
--   * Both: the principal (is_logistics) or an active employee with
--     `directory.view` and the second factor. Not the admin (he has his own
--     panel), not a client, not a carrier, not anon. Every call is one row of
--     audit_log (table `directory_views`, L-D4).
--   * Money (billed and pending) is Finanzas' (§1.2: "Ingresos, costos... No"
--     for an employee), so it is null unless the caller is the principal. The
--     commission, the margin and the payment terms are never returned. The
--     files of the documents (path, name) belong to `directory.verify` (L9).
--   * logistics_directory_stats is the shared part: internal (security invoker, so it runs with the rights of the RPC that calls it), granted to
--     nobody.
-- To revert: drop the three functions and the `directory_views` category.

-- ---------------------------------------------------------------------------
-- Whether a document counts as expired: it is past its date (or marked expired)
-- and nothing current replaces it. A renewal leaves the old row behind (the
-- expiry job marks it `expired`; approving the new one does not archive it), so
-- a newer approved, in-date document of the same requirement and owner clears it.
-- Internal: runs with the rights of the RPC that calls it, granted to nobody.
-- ---------------------------------------------------------------------------
create function public.logistics_directory_doc_expired(p_document_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1 from public.documents d
    where d.id = p_document_id and d.archived_at is null
      and (d.status = 'expired' or (d.status = 'approved' and d.expires_at is not null and d.expires_at <= now()))
      and not exists (
        select 1 from public.documents n
        where n.id <> d.id and n.archived_at is null
          and n.requirement_id = d.requirement_id and n.owner_type = d.owner_type and n.owner_id = d.owner_id
          and n.status = 'approved' and (n.expires_at is null or n.expires_at > now())
      )
  );
$$;

revoke all on function public.logistics_directory_doc_expired(uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- The numbers of one company (internal). Same definitions in the list and in
-- the file, so the two never disagree. p_money false returns null amounts.
-- ---------------------------------------------------------------------------
create function public.logistics_directory_stats(p_company_id uuid, p_money boolean)
returns table (
  trips_total integer,
  trips_active integer,
  trips_completed integer,
  trips_cancelled integer,
  routes_count integer,
  last_trip_at timestamptz,
  incidents_total integer,
  incidents_open integer,
  fleet_count integer,
  available_count integer,
  operators_count integer,
  documents_required integer,
  documents_missing integer,
  documents_expired integer,
  billed_cents bigint,
  pending_cents bigint
)
language plpgsql
stable
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_company public.companies%rowtype;
begin
  select * into v_company from public.companies c where c.id = p_company_id;
  if not found then
    return;
  end if;

  return query
  select
    t.total, t.active, t.completed, t.cancelled, t.routes, t.last_at,
    i.total, i.open_count,
    f.fleet, f.available, o.operators,
    d.required, d.missing, d.expired,
    case when p_money then m.billed end,
    case when p_money then m.pending end
  from (
    select count(*)::integer as total,
           (count(*) filter (where tr.status not in ('delivered', 'closed', 'cancelled')))::integer as active,
           (count(*) filter (where tr.status in ('delivered', 'closed')))::integer as completed,
           (count(*) filter (where tr.status = 'cancelled'))::integer as cancelled,
           (count(distinct (l.origin_city, l.destination_city)))::integer as routes,
           max(tr.created_at) as last_at
    from public.trips tr
    join public.loads l on l.id = tr.load_id
    where (v_company.type = 'shipper' and tr.shipper_company_id = v_company.id)
       or (v_company.type = 'carrier' and tr.carrier_company_id = v_company.id)
  ) t
  cross join (
    select count(*)::integer as total,
           (count(*) filter (where inc.status = 'open'))::integer as open_count
    from public.incidents inc
    join public.trips tr on tr.id = inc.trip_id
    where (v_company.type = 'shipper' and tr.shipper_company_id = v_company.id)
       or (v_company.type = 'carrier' and tr.carrier_company_id = v_company.id)
  ) i
  cross join (
    select (select count(*) from public.vehicles v
            where v.company_id = v_company.id and v.archived_at is null)::integer as fleet,
           (select count(distinct a.vehicle_id) from public.vehicle_availability a
            join public.vehicles v on v.id = a.vehicle_id and v.archived_at is null
            where a.company_id = v_company.id and a.archived_at is null
              and a.available_from <= now())::integer as available
  ) f
  cross join (
    select count(*)::integer as operators
    from public.operators op
    where op.company_id = v_company.id and op.archived_at is null
  ) o
  cross join (
    -- The company's own required documents (as company_missing_requirements),
    -- how many it still lacks, and the documents of the company, its units and
    -- its operators that are past their date or marked expired.
    select (select count(*) from public.document_requirements r
            where r.owner_type = 'company' and r.is_required and r.archived_at is null
              and (r.company_type is null or r.company_type = v_company.type)
              and not (v_company.type = any (r.optional_for))
              and (r.taxpayer_type is null or r.taxpayer_type = v_company.taxpayer_type))::integer as required,
           (select count(*) from public.company_missing_requirements(v_company.id))::integer as missing,
           (select count(*) from public.documents dc
            where dc.company_id = v_company.id and dc.archived_at is null
              and public.logistics_directory_doc_expired(dc.id))::integer as expired
  ) d
  cross join (
    select coalesce(sum(case
             when v_company.type = 'shipper' and fl.client_status <> 'cancelled' then fl.client_amount_cents
             when v_company.type = 'carrier' and fl.carrier_status <> 'cancelled'
               then fl.carrier_net_cents - case when fl.quick_pay_approved_at is not null then coalesce(fl.quick_pay_fee_cents, 0) else 0 end
             else 0 end), 0)::bigint as billed,
           coalesce(sum(case
             when v_company.type = 'shipper' and fl.client_status in ('pending', 'invoiced', 'overdue')
               then fl.client_amount_cents - fl.client_paid_cents
             when v_company.type = 'carrier'
                  and fl.carrier_status in ('pending', 'on_hold', 'quick_pay_requested', 'scheduled')
               then fl.carrier_net_cents - fl.carrier_paid_cents
                    - case when fl.quick_pay_approved_at is not null then coalesce(fl.quick_pay_fee_cents, 0) else 0 end
             else 0 end), 0)::bigint as pending
    from public.freight_ledgers fl
    join public.trips tr on tr.id = fl.trip_id
    where (v_company.type = 'shipper' and tr.shipper_company_id = v_company.id)
       or (v_company.type = 'carrier' and tr.carrier_company_id = v_company.id)
  ) m;
end;
$$;

comment on function public.logistics_directory_stats(uuid, boolean) is
  'The numbers of a company in the Directorio (L8). Internal: called by the two RPCs of the Directorio, granted to nobody.';

revoke all on function public.logistics_directory_stats(uuid, boolean) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- RPC: the list. One page, filtered, with the numbers of each company.
-- ---------------------------------------------------------------------------
create function public.logistics_directory_list(
  p_kind public.company_type default null,
  p_status public.verification_status default null,
  p_search text default null,
  p_expired_only boolean default false,
  p_limit integer default 25,
  p_offset integer default 0
)
returns table (
  id uuid,
  legal_name text,
  rfc text,
  type public.company_type,
  status public.verification_status,
  created_at timestamptz,
  trips_total integer,
  trips_active integer,
  trips_completed integer,
  trips_cancelled integer,
  routes_count integer,
  last_trip_at timestamptz,
  incidents_total integer,
  incidents_open integer,
  fleet_count integer,
  available_count integer,
  operators_count integer,
  documents_required integer,
  documents_missing integer,
  documents_expired integer,
  billed_cents bigint,
  pending_cents bigint,
  total_count bigint
)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid uuid := (select auth.uid());
  v_money boolean;
  v_search text := nullif(btrim(p_search), '');
  v_limit integer := least(greatest(coalesce(p_limit, 25), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  v_money := public.is_logistics();
  if not (v_money or public.has_logistics_permission('directory.view')) then
    raise exception 'only Logística reads the Directorio' using errcode = '42501';
  end if;
  if v_search is not null and char_length(v_search) > 100 then
    raise exception 'p_search is too long' using errcode = '22023';
  end if;

  insert into public.audit_log (actor_id, action, table_name, new_data)
  values (v_uid, 'insert', 'directory_views',
          jsonb_build_object('view', 'list', 'kind', p_kind, 'verification', p_status, 'search', v_search,
                             'expired_only', coalesce(p_expired_only, false)));

  -- Count and page the companies first; the numbers are computed only for the
  -- page that is shown. The expired-documents filter is a cheap existence check.
  return query
  with matched as (
    select c.id, c.legal_name, c.rfc, c.type, c.status, c.created_at
    from public.companies c
    where c.archived_at is null
      and (p_kind is null or c.type = p_kind)
      and (p_status is null or c.status = p_status)
      and (v_search is null
           or c.legal_name ilike '%' || replace(replace(replace(v_search, '\', '\\'), '%', '\%'), '_', '\_') || '%'
           or c.rfc ilike '%' || replace(replace(replace(v_search, '\', '\\'), '%', '\%'), '_', '\_') || '%')
      and (not coalesce(p_expired_only, false) or exists (
            select 1 from public.documents dc
            where dc.company_id = c.id and dc.archived_at is null
              and public.logistics_directory_doc_expired(dc.id)))
  ),
  paged as (
    select m.*, count(*) over () as total_count
    from matched m
    order by m.legal_name, m.id
    limit v_limit offset v_offset
  )
  select g.id, g.legal_name, g.rfc, g.type, g.status, g.created_at,
         s.trips_total, s.trips_active, s.trips_completed, s.trips_cancelled, s.routes_count, s.last_trip_at,
         s.incidents_total, s.incidents_open, s.fleet_count, s.available_count, s.operators_count,
         s.documents_required, s.documents_missing, s.documents_expired,
         s.billed_cents, s.pending_cents,
         g.total_count
  from paged g
  cross join lateral public.logistics_directory_stats(g.id, v_money) s
  order by g.legal_name, g.id;
end;
$$;

comment on function public.logistics_directory_list(public.company_type, public.verification_status, text, boolean, integer, integer) is
  'The Directorio of Logística (L8): companies with their numbers, never a table. Principal or directory.view; audited; money only for the principal.';

revoke all on function public.logistics_directory_list(public.company_type, public.verification_status, text, boolean, integer, integer)
  from public, anon;
grant execute on function public.logistics_directory_list(public.company_type, public.verification_status, text, boolean, integer, integer)
  to authenticated;

-- ---------------------------------------------------------------------------
-- RPC: the file of one company, as one json document:
--   { company, stats, routes[], fleet[], documents[], missing_documents[] }
-- ---------------------------------------------------------------------------
create function public.logistics_directory_company(p_company_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_money boolean;
  v_company public.companies%rowtype;
  v_result jsonb;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  v_money := public.is_logistics();
  if not (v_money or public.has_logistics_permission('directory.view')) then
    raise exception 'only Logística reads the Directorio' using errcode = '42501';
  end if;

  select * into v_company from public.companies c where c.id = p_company_id;
  if not found then
    raise exception 'company not found' using errcode = 'P0002';
  end if;

  insert into public.audit_log (actor_id, action, table_name, record_id, company_id, new_data)
  values (v_uid, 'insert', 'directory_views', v_company.id, v_company.id,
          jsonb_build_object('view', 'profile', 'kind', v_company.type));

  select jsonb_build_object(
    'company', jsonb_build_object(
      'id', v_company.id,
      'legal_name', v_company.legal_name,
      'rfc', v_company.rfc,
      'type', v_company.type,
      'status', v_company.status,
      'taxpayer_type', v_company.taxpayer_type,
      'is_owner_operator', v_company.is_owner_operator,
      'contact_name', v_company.contact_name,
      'contact_email', v_company.contact_email,
      'contact_phone', v_company.contact_phone,
      'legal_representative_name', v_company.legal_representative_name,
      'address', nullif(btrim(concat_ws(', ',
        nullif(btrim(concat_ws(' ', v_company.fiscal_street, v_company.fiscal_exterior_number,
                               case when v_company.fiscal_interior_number is not null
                                    then 'int. ' || v_company.fiscal_interior_number end)), ''),
        v_company.fiscal_neighborhood,
        case when v_company.fiscal_postal_code is not null then 'C.P. ' || v_company.fiscal_postal_code end,
        v_company.fiscal_municipality,
        v_company.fiscal_state)), ''),
      'created_at', v_company.created_at
    ),
    'stats', (select to_jsonb(s) from public.logistics_directory_stats(v_company.id, v_money) s),
    'routes', coalesce((
      select jsonb_agg(jsonb_build_object('origin_city', r.origin_city, 'destination_city', r.destination_city,
                                          'trips', r.trips) order by r.trips desc, r.origin_city, r.destination_city)
      from (
        select l.origin_city, l.destination_city, count(*)::integer as trips
        from public.trips tr
        join public.loads l on l.id = tr.load_id
        where (v_company.type = 'shipper' and tr.shipper_company_id = v_company.id)
           or (v_company.type = 'carrier' and tr.carrier_company_id = v_company.id)
        group by l.origin_city, l.destination_city
        order by count(*) desc, l.origin_city, l.destination_city
        limit 10
      ) r
    ), '[]'::jsonb),
    'fleet', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', v.id,
        'plate', v.plate,
        'fleet_number', v.fleet_number,
        'kind', v.kind,
        'unit_type', v.unit_type,
        'capacity_kg', v.capacity_kg,
        'missing_documents', (select count(*) from public.vehicle_missing_requirements(v.id)),
        'available_city', a.city,
        'available_state', a.state,
        'available_from', a.available_from
      ) order by v.plate)
      from (
        select * from public.vehicles v0
        where v0.company_id = v_company.id and v0.archived_at is null
        order by v0.plate limit 200
      ) v
      left join lateral (
        select av.city, av.state, av.available_from
        from public.vehicle_availability av
        where av.vehicle_id = v.id and av.archived_at is null and av.available_from <= now()
        order by av.available_from desc limit 1
      ) a on true
    ), '[]'::jsonb),
    -- Documents without their files: requirement, owner, state and date.
    'documents', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', dc.id,
        'requirement', r.name,
        'owner_type', dc.owner_type,
        'owner_label', case dc.owner_type
          when 'vehicle' then (select v.plate from public.vehicles v where v.id = dc.owner_id)
          when 'operator' then (select op.full_name from public.operators op where op.id = dc.owner_id)
        end,
        'status', dc.status,
        'expires_at', dc.expires_at,
        'expired', public.logistics_directory_doc_expired(dc.id),
        'submitted_at', dc.created_at
      ) order by dc.owner_type, r.sort_order, dc.created_at desc)
      from (
        select * from public.documents d0
        where d0.company_id = v_company.id and d0.archived_at is null
        order by d0.created_at desc limit 300
      ) dc
      join public.document_requirements r on r.id = dc.requirement_id
    ), '[]'::jsonb),
    'fleet_total', (select count(*) from public.vehicles v where v.company_id = v_company.id and v.archived_at is null),
    'documents_total', (select count(*) from public.documents d where d.company_id = v_company.id and d.archived_at is null),
    'missing_documents', coalesce((
      select jsonb_agg(m.name order by m.sort_order, m.code)
      from public.company_missing_requirements(v_company.id) m
    ), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$$;

comment on function public.logistics_directory_company(uuid) is
  'The file of a company in the Directorio (L8), without files, commission, margin or payment terms. Principal or directory.view; audited; money only for the principal.';

revoke all on function public.logistics_directory_company(uuid) from public, anon;
grant execute on function public.logistics_directory_company(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- The history of an employee (L3) knows the new rows: Same as
-- 20261227000300_logistics_owner_audit.sql, except `directory_views` is of the
-- 'directory' category, and the detail keeps the `view` of that row.
-- ---------------------------------------------------------------------------
create or replace function public.logistics_activity_category(p_table text, p_old jsonb, p_new jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_table in ('loads', 'trips')
         and p_new ->> 'status' = 'cancelled'
         and (p_old ->> 'status') is distinct from 'cancelled' then 'cancellation'
    when p_table = 'load_client_prices' then 'price'
    when p_table = 'loads' and (p_old ->> 'proposed_price_cents') is distinct from (p_new ->> 'proposed_price_cents')
         and p_old is not null then 'price'
    when p_table in ('offers', 'negotiations') then 'offer'
    when p_table = 'documents' then 'document'
    when p_table = 'load_responsibles' then 'assignment'
    when p_table in ('logistics_staff', 'logistics_permissions') then 'team'
    when p_table in ('companies', 'directory_views') then 'directory'
    when p_table in ('loads', 'trips', 'incidents') then 'operation'
    else 'other'
  end;
$$;

revoke all on function public.logistics_activity_category(text, jsonb, jsonb) from public, anon, authenticated;

create or replace function public.logistics_activity_detail(p_data jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case when p_data is null then null else coalesce((
    select jsonb_object_agg(e.key, e.value)
    from jsonb_each(p_data) e
    where e.key in (
      'status', 'status_reason', 'cancellation_reason', 'client_price_cents', 'target_price_cents',
      'proposed_price_cents', 'agreed_price_cents', 'amount_cents', 'responsible_id', 'load_id', 'trip_id',
      'active', 'permissions', 'owner_type', 'rejection_reason', 'view'
    )
  ), '{}'::jsonb) end;
$$;

revoke all on function public.logistics_activity_detail(jsonb) from public, anon, authenticated;
