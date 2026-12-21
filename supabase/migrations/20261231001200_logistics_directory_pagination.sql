-- M2 · The Directorio and the verification queue without caps (L-D1, L-D4, L-D5,
-- docs/plan-logistica.md, docs/plan-cierre-logistica.md).
--
-- Two RPCs cut their answer silently: the file of a company
-- (logistics_directory_company) returned at most 200 vehicles and 300 documents,
-- and the verification queue returned at most 300 documents and 300 companies.
-- The screens said how many were missing but gave no way to see them. These
-- read-only RPCs page through the rest. They return exactly the columns the
-- existing functions return (confidentiality matrix §1.2): nothing new is
-- exposed, no table is opened and no policy changes.
--
--   * logistics_directory_company_summary(company): the file without the two
--     long lists (company, numbers, usual routes, totals, what is missing).
--   * logistics_directory_company_vehicles(company, limit, offset): the fleet,
--     ordered by plate and id.
--   * logistics_directory_company_documents(company, limit, offset): the
--     documents without their files, in the order the file shows them.
--   * logistics_verification_queue_documents(limit, offset) and
--     logistics_verification_queue_companies(limit, offset): the queue, in the
--     order of the cap of the old function (what fails a shape or SAT check
--     first, then what could not be validated, then the rest, oldest first,
--     id as tiebreaker). The app ranks each page with every signal.
--   * Same callers as the functions they page: the principal or an employee
--     with `directory.view` (the file) or `directory.verify` (the queue), with
--     the second factor. Not the admin, a client, a carrier or anon.
--   * Bounds: p_limit from 1 to 100 and p_offset from 0, else 22023. Nothing is
--     clamped silently, so a page number never lies.
--   * Audit (L-D4): a view is one row of `directory_views`, not one per page.
--     Every function above goes through logistics_directory_record_view, which
--     writes the row unless the same person already has one for the same company
--     (or for the queue) in the last 10 minutes. A page opened straight from a
--     link is still recorded.
-- logistics_directory_company and logistics_verification_queue stay as they
-- are (the first now builds its header with the same function as the summary).
-- To revert: drop the six functions and the two internal helpers below, and
-- restore logistics_directory_company from 20261230000200_logistics_directory.sql.

-- ---------------------------------------------------------------------------
-- Internal: record a view of the Directorio once per person, company (or queue)
-- and 10 minutes. Granted to nobody; the RPCs below call it with the rights of
-- their owner. The advisory lock makes two parallel calls of the same page
-- load write one row.
-- ---------------------------------------------------------------------------
create function public.logistics_directory_record_view(
  p_actor uuid,
  p_view text,
  p_company_id uuid,
  p_data jsonb default '{}'::jsonb
)
returns void
language plpgsql
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(
    hashtextextended(p_actor::text || ':' || p_view || ':' || coalesce(p_company_id::text, ''), 0));
  if exists (
    select 1 from public.audit_log a
    where a.actor_id = p_actor
      and a.table_name = 'directory_views'
      and a.company_id is not distinct from p_company_id
      and a.new_data ->> 'view' = p_view
      and a.occurred_at > now() - interval '10 minutes'
  ) then
    return;
  end if;
  insert into public.audit_log (actor_id, action, table_name, record_id, company_id, new_data)
  values (p_actor, 'insert', 'directory_views', p_company_id, p_company_id,
          jsonb_build_object('view', p_view) || coalesce(p_data, '{}'::jsonb));
end;
$$;

comment on function public.logistics_directory_record_view(uuid, text, uuid, jsonb) is
  'Internal (M2): writes one directory_views row per person, company and 10 minutes. Granted to nobody.';

revoke all on function public.logistics_directory_record_view(uuid, text, uuid, jsonb)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Internal: the file of a company without the two long lists. The same keys
-- logistics_directory_company returns. Null when the company does not exist.
-- ---------------------------------------------------------------------------
create function public.logistics_directory_company_summary_json(p_company_id uuid, p_money boolean)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_company public.companies%rowtype;
begin
  select * into v_company from public.companies c where c.id = p_company_id;
  if not found then
    return null;
  end if;

  return jsonb_build_object(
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
    'stats', (select to_jsonb(s) from public.logistics_directory_stats(v_company.id, p_money) s),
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
    'fleet_total', (select count(*) from public.vehicles v where v.company_id = v_company.id and v.archived_at is null),
    'documents_total', (select count(*) from public.documents d where d.company_id = v_company.id and d.archived_at is null),
    'missing_documents', coalesce((
      select jsonb_agg(m.name order by m.sort_order, m.code)
      from public.company_missing_requirements(v_company.id) m
    ), '[]'::jsonb)
  );
end;
$$;

comment on function public.logistics_directory_company_summary_json(uuid, boolean) is
  'Internal (M2): the file of a company without the fleet and the documents. Granted to nobody.';

revoke all on function public.logistics_directory_company_summary_json(uuid, boolean)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- The old file keeps its answer (first 200 vehicles, first 300 documents) and
-- its audit row on every call; its header now comes from the shared function.
-- ---------------------------------------------------------------------------
create or replace function public.logistics_directory_company(p_company_id uuid)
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

  select public.logistics_directory_company_summary_json(v_company.id, v_money) || jsonb_build_object(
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
    ), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: the file without the long lists. Audited once per 10 minutes.
-- ---------------------------------------------------------------------------
create function public.logistics_directory_company_summary(p_company_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_money boolean;
  v_type public.company_type;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  v_money := public.is_logistics();
  if not (v_money or public.has_logistics_permission('directory.view')) then
    raise exception 'only Logística reads the Directorio' using errcode = '42501';
  end if;

  select c.type into v_type from public.companies c where c.id = p_company_id;
  if not found then
    raise exception 'company not found' using errcode = 'P0002';
  end if;

  perform public.logistics_directory_record_view(v_uid, 'profile', p_company_id,
                                                 jsonb_build_object('kind', v_type));
  return public.logistics_directory_company_summary_json(p_company_id, v_money);
end;
$$;

comment on function public.logistics_directory_company_summary(uuid) is
  'The file of a company without its fleet and documents (M2). Principal or directory.view; audited once per 10 minutes; money only for the principal.';

revoke all on function public.logistics_directory_company_summary(uuid) from public, anon;
grant execute on function public.logistics_directory_company_summary(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- RPC: one page of the fleet of a company, as { items, total, limit, offset }.
-- Items have the keys of `fleet` in logistics_directory_company.
-- ---------------------------------------------------------------------------
create function public.logistics_directory_company_vehicles(
  p_company_id uuid,
  p_limit integer default 25,
  p_offset integer default 0
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_type public.company_type;
  v_items jsonb;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not (public.is_logistics() or public.has_logistics_permission('directory.view')) then
    raise exception 'only Logística reads the Directorio' using errcode = '42501';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception 'p_limit must be between 1 and 100' using errcode = '22023';
  end if;
  if p_offset is null or p_offset < 0 then
    raise exception 'p_offset must be 0 or more' using errcode = '22023';
  end if;

  select c.type into v_type from public.companies c where c.id = p_company_id;
  if not found then
    raise exception 'company not found' using errcode = 'P0002';
  end if;

  perform public.logistics_directory_record_view(v_uid, 'profile', p_company_id,
                                                 jsonb_build_object('kind', v_type));

  select coalesce(jsonb_agg(jsonb_build_object(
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
  ) order by v.plate, v.id), '[]'::jsonb)
  into v_items
  from (
    select * from public.vehicles v0
    where v0.company_id = p_company_id and v0.archived_at is null
    order by v0.plate, v0.id
    limit p_limit offset p_offset
  ) v
  left join lateral (
    select av.city, av.state, av.available_from
    from public.vehicle_availability av
    where av.vehicle_id = v.id and av.archived_at is null and av.available_from <= now()
    order by av.available_from desc limit 1
  ) a on true;

  return jsonb_build_object(
    'items', v_items,
    'total', (select count(*) from public.vehicles v where v.company_id = p_company_id and v.archived_at is null),
    'limit', p_limit,
    'offset', p_offset
  );
end;
$$;

comment on function public.logistics_directory_company_vehicles(uuid, integer, integer) is
  'One page of the fleet of a company in the Directorio (M2): ordered by plate and id. Principal or directory.view; audited once per 10 minutes.';

revoke all on function public.logistics_directory_company_vehicles(uuid, integer, integer) from public, anon;
grant execute on function public.logistics_directory_company_vehicles(uuid, integer, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- RPC: one page of the documents of a company (without their files), as
-- { items, total, limit, offset }, in the order the file shows them: owner,
-- requirement, newest first, id as tiebreaker.
-- ---------------------------------------------------------------------------
create function public.logistics_directory_company_documents(
  p_company_id uuid,
  p_limit integer default 25,
  p_offset integer default 0
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_type public.company_type;
  v_items jsonb;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not (public.is_logistics() or public.has_logistics_permission('directory.view')) then
    raise exception 'only Logística reads the Directorio' using errcode = '42501';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception 'p_limit must be between 1 and 100' using errcode = '22023';
  end if;
  if p_offset is null or p_offset < 0 then
    raise exception 'p_offset must be 0 or more' using errcode = '22023';
  end if;

  select c.type into v_type from public.companies c where c.id = p_company_id;
  if not found then
    raise exception 'company not found' using errcode = 'P0002';
  end if;

  perform public.logistics_directory_record_view(v_uid, 'profile', p_company_id,
                                                 jsonb_build_object('kind', v_type));

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', q.id,
    'requirement', q.requirement,
    'owner_type', q.owner_type,
    'owner_label', case q.owner_type
      when 'vehicle' then (select v.plate from public.vehicles v where v.id = q.owner_id)
      when 'operator' then (select op.full_name from public.operators op where op.id = q.owner_id)
    end,
    'status', q.status,
    'expires_at', q.expires_at,
    'expired', public.logistics_directory_doc_expired(q.id),
    'submitted_at', q.created_at
  ) order by q.owner_type, q.sort_order, q.created_at desc, q.id), '[]'::jsonb)
  into v_items
  from (
    select dc.id, r.name as requirement, dc.owner_type, dc.owner_id, dc.status, dc.expires_at,
           dc.created_at, r.sort_order
    from public.documents dc
    join public.document_requirements r on r.id = dc.requirement_id
    where dc.company_id = p_company_id and dc.archived_at is null
    order by dc.owner_type, r.sort_order, dc.created_at desc, dc.id
    limit p_limit offset p_offset
  ) q;

  return jsonb_build_object(
    'items', v_items,
    'total', (select count(*) from public.documents d where d.company_id = p_company_id and d.archived_at is null),
    'limit', p_limit,
    'offset', p_offset
  );
end;
$$;

comment on function public.logistics_directory_company_documents(uuid, integer, integer) is
  'One page of the documents of a company in the Directorio (M2), without their files. Principal or directory.view; audited once per 10 minutes.';

revoke all on function public.logistics_directory_company_documents(uuid, integer, integer) from public, anon;
grant execute on function public.logistics_directory_company_documents(uuid, integer, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- RPC: one page of the pending documents of the verification queue, as
-- { items, total, limit, offset }. Items have the keys of `documents` in
-- logistics_verification_queue. Order: the group (what fails the shape of the
-- RFC or is on a SAT list, then what could not be validated, then the rest),
-- oldest first, id as tiebreaker.
-- ---------------------------------------------------------------------------
create function public.logistics_verification_queue_documents(
  p_limit integer default 50,
  p_offset integer default 0
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_items jsonb;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not public.logistics_can_verify() then
    raise exception 'only Logística reviews documents' using errcode = '42501';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception 'p_limit must be between 1 and 100' using errcode = '22023';
  end if;
  if p_offset is null or p_offset < 0 then
    raise exception 'p_offset must be 0 or more' using errcode = '22023';
  end if;

  perform public.logistics_directory_record_view(v_uid, 'verification_queue', null);

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', q.id,
    'company_id', q.company_id,
    'company_name', q.legal_name,
    'company_type', q.type,
    'company_rfc', q.rfc,
    'taxpayer_type', q.taxpayer_type,
    'requirement_code', q.code,
    'requirement_name', q.name,
    'owner_type', q.owner_type,
    'owner_label', q.owner_label,
    'submitted_at', q.created_at,
    'expires_at', q.expires_at,
    'ine_qr_url', q.ine_qr_url,
    'csf_qr_url', q.csf_qr_url,
    'sat_state', q.sat_state
  ) order by q.grp, q.created_at, q.id), '[]'::jsonb)
  into v_items
  from (
    select d.id, d.company_id, c.legal_name, c.type, c.rfc, c.taxpayer_type, r.code, r.name,
           d.owner_type, d.created_at, d.expires_at, d.ine_qr_url, d.csf_qr_url,
           case d.owner_type
             when 'vehicle' then (select v.plate from public.vehicles v where v.id = d.owner_id)
             when 'operator' then (select op.full_name from public.operators op where op.id = d.owner_id)
           end as owner_label,
           s.sat_state,
           case
             when coalesce(c.rfc, '') !~ '^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{2}[A0-9]$' or s.sat_state = 'listed' then 0
             when s.sat_state = 'unknown' then 1
             else 2
           end as grp
    from public.documents d
    join public.companies c on c.id = d.company_id and c.archived_at is null
    join public.document_requirements r on r.id = d.requirement_id
    cross join lateral (select public.logistics_sat_state(c.rfc) as sat_state) s
    where d.status = 'pending_review' and d.archived_at is null
    order by grp, d.created_at, d.id
    limit p_limit offset p_offset
  ) q;

  return jsonb_build_object(
    'items', v_items,
    'total', (
      select count(*) from public.documents d
      join public.companies c on c.id = d.company_id and c.archived_at is null
      where d.status = 'pending_review' and d.archived_at is null
    ),
    'limit', p_limit,
    'offset', p_offset
  );
end;
$$;

comment on function public.logistics_verification_queue_documents(integer, integer) is
  'One page of the pending documents of the verification queue (M2). Principal or directory.verify; audited once per 10 minutes.';

revoke all on function public.logistics_verification_queue_documents(integer, integer) from public, anon;
grant execute on function public.logistics_verification_queue_documents(integer, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- RPC: one page of the companies in review, same shape and order.
-- Items have the keys of `companies` in logistics_verification_queue.
-- ---------------------------------------------------------------------------
create function public.logistics_verification_queue_companies(
  p_limit integer default 50,
  p_offset integer default 0
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_items jsonb;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not public.logistics_can_verify() then
    raise exception 'only Logística reviews documents' using errcode = '42501';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception 'p_limit must be between 1 and 100' using errcode = '22023';
  end if;
  if p_offset is null or p_offset < 0 then
    raise exception 'p_offset must be 0 or more' using errcode = '22023';
  end if;

  perform public.logistics_directory_record_view(v_uid, 'verification_queue', null);

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', q.id,
    'legal_name', q.legal_name,
    'type', q.type,
    'rfc', q.rfc,
    'taxpayer_type', q.taxpayer_type,
    'submitted_at', q.created_at,
    'pending_documents', q.pending_documents,
    'correction_documents', q.correction_documents,
    'missing_documents', q.missing_documents,
    'sat_state', q.sat_state
  ) order by q.grp, q.created_at, q.id), '[]'::jsonb)
  into v_items
  from (
    select c.id, c.legal_name, c.type, c.rfc, c.taxpayer_type, c.created_at,
           (select count(*) from public.documents d
            where d.company_id = c.id and d.status = 'pending_review' and d.archived_at is null) as pending_documents,
           (select count(*) from public.documents d
            where d.company_id = c.id and d.status = 'correction_requested' and d.archived_at is null) as correction_documents,
           (select count(*) from public.company_missing_requirements(c.id)) as missing_documents,
           s.sat_state,
           case
             when coalesce(c.rfc, '') !~ '^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{2}[A0-9]$' or s.sat_state = 'listed' then 0
             when s.sat_state = 'unknown' then 1
             else 2
           end as grp
    from public.companies c
    cross join lateral (select public.logistics_sat_state(c.rfc) as sat_state) s
    where c.status = 'pending_review' and c.archived_at is null
    order by grp, c.created_at, c.id
    limit p_limit offset p_offset
  ) q;

  return jsonb_build_object(
    'items', v_items,
    'total', (select count(*) from public.companies c where c.status = 'pending_review' and c.archived_at is null),
    'limit', p_limit,
    'offset', p_offset
  );
end;
$$;

comment on function public.logistics_verification_queue_companies(integer, integer) is
  'One page of the companies in review of the verification queue (M2). Principal or directory.verify; audited once per 10 minutes.';

revoke all on function public.logistics_verification_queue_companies(integer, integer) from public, anon;
grant execute on function public.logistics_verification_queue_companies(integer, integer) to authenticated;
