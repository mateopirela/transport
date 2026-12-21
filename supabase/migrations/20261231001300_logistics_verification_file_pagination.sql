-- M2b · The file of the reviewer without a cap (L-D1, L-D4, L-D5,
-- docs/plan-cierre-logistica.md).
--
-- logistics_verification_company (the file of one company for the reviewer)
-- returns at most 300 documents. The queue lists every pending document since
-- M2, so for a company with more than 300 pending documents a queue item linked
-- to a file that did not contain it. This read-only RPC pages through all the
-- documents of the company with exactly the columns the old function returns
-- (no new data, no table opened, no policy changed).
--
--   * logistics_verification_company_documents(company, limit, offset, document):
--     the documents of one company, as { items, total, limit, offset, target_found }.
--     Order: pending review first, then the order the file shows (owner, requirement,
--     newest first), id as tiebreaker, so a page never repeats or skips a row.
--   * To land on the page that holds a document the optional p_document_id
--     replaces p_offset with the start of the page that contains it (one call, no
--     second lookup). The answer carries the offset it used. A document that is not
--     of this company (or does not exist) is never revealed: target_found is false
--     and p_offset is used as given.
--   * Same caller as the function it pages: the principal or an employee with
--     `directory.verify`, with the second factor (logistics_can_verify). Not the
--     admin, a client, a carrier or anon.
--   * Bounds: p_limit from 1 to 100 and p_offset from 0, else 22023. Nothing is
--     clamped silently.
--   * Audit (L-D4): the same view the old function records (`verification_company`),
--     once per person, company and 10 minutes, through
--     logistics_directory_record_view (M2), not one row per page.
-- logistics_verification_company stays as it is (the web keeps reading the
-- company, the SAT lists and the history from it).
-- To revert: drop function public.logistics_verification_company_documents(uuid, integer, integer, uuid).

create function public.logistics_verification_company_documents(
  p_company_id uuid,
  p_limit integer default 25,
  p_offset integer default 0,
  p_document_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_type public.company_type;
  v_offset integer;
  v_found boolean;
  v_total bigint;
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

  select c.type into v_type from public.companies c where c.id = p_company_id;
  if not found then
    raise exception 'company not found' using errcode = 'P0002';
  end if;

  perform public.logistics_directory_record_view(v_uid, 'verification_company', p_company_id,
                                                 jsonb_build_object('kind', v_type));

  -- One statement, so one snapshot: the rank of every document of this company, the
  -- 0-based position of the target among them (this company only), the start of the page
  -- that holds it (else p_offset) and the rows of that page all come from the same rows,
  -- even if another reviewer decides a document meanwhile.
  with ranked as (
    select dc.id, r.code, r.name, r.requires_expiry, dc.owner_type, dc.owner_id, dc.status,
           dc.review_notes, dc.review_source, dc.expires_at, dc.created_at, dc.file_name,
           dc.ine_qr_url, dc.csf_qr_url,
           row_number() over (
             order by (dc.status = 'pending_review') desc, dc.owner_type, r.sort_order,
                      dc.created_at desc, dc.id
           ) - 1 as pos
    from public.documents dc
    join public.document_requirements r on r.id = dc.requirement_id
    where dc.company_id = p_company_id and dc.archived_at is null
  ),
  target as (
    select t.pos from ranked t where t.id = p_document_id
  ),
  win as (
    select coalesce((select (t.pos / p_limit) * p_limit from target t), p_offset)::integer as off
  )
  select coalesce((
           select jsonb_agg(jsonb_build_object(
             'id', q.id,
             'requirement_code', q.code,
             'requirement_name', q.name,
             'requires_expiry', q.requires_expiry,
             'owner_type', q.owner_type,
             'owner_label', case q.owner_type
               when 'vehicle' then (select v.plate from public.vehicles v where v.id = q.owner_id)
               when 'operator' then (select op.full_name from public.operators op where op.id = q.owner_id)
             end,
             'status', q.status,
             'review_notes', q.review_notes,
             'review_source', q.review_source,
             'expires_at', q.expires_at,
             'submitted_at', q.created_at,
             'file_name', q.file_name,
             'ine_qr_url', q.ine_qr_url,
             'csf_qr_url', q.csf_qr_url
           ) order by q.pos)
           from ranked q where q.pos >= w.off and q.pos < w.off + p_limit
         ), '[]'::jsonb),
         w.off,
         exists (select 1 from target),
         (select count(*) from ranked)
  into v_items, v_offset, v_found, v_total
  from win w;

  return jsonb_build_object(
    'items', v_items,
    'total', v_total,
    'limit', p_limit,
    'offset', v_offset,
    'target_found', v_found
  );
end;
$$;

comment on function public.logistics_verification_company_documents(uuid, integer, integer, uuid) is
  'One page of the documents of a company for the reviewer (M2b), with the columns of logistics_verification_company; p_document_id lands on its page. Principal or directory.verify; audited once per 10 minutes.';

revoke all on function public.logistics_verification_company_documents(uuid, integer, integer, uuid) from public, anon;
grant execute on function public.logistics_verification_company_documents(uuid, integer, integer, uuid) to authenticated;
