-- AWS6 · Files in S3 with signed URLs (docs/plan-aws.md §3.1 and §8).
--
-- With STORAGE_BACKEND=aws the files live in a private S3 bucket and a Lambda
-- function (infra/functions/storage-signer) signs short-lived URLs. The
-- authorization stays here, in the same RLS policies of storage.objects that
-- Supabase Storage applies today:
--
--   storage_object_access(bucket, name, operation)
--       SECURITY INVOKER, called with the user's own token. It answers
--       whether the caller may read or upload that object by running the
--       real policies: a read is a select through RLS; an upload is an insert
--       through RLS inside a subtransaction that is always rolled back. A new
--       or changed policy applies to S3 with no change here.
--   storage_register_object_service(...)
--       service role only. Creates the row of an object once the Lambda has
--       seen the file in S3 (HeadObject), never when it signs the upload URL
--       (§3.1): submit_document and the other RPCs that require the row can
--       never accept a file that did not arrive. Applies the size and type
--       limits of the bucket, as Supabase Storage does on upload.
--
-- Nothing changes while STORAGE_BACKEND=supabase (the default): no existing
-- policy, bucket or RPC is touched.

-- ---------------------------------------------------------------------------
-- storage_object_access
-- ---------------------------------------------------------------------------
create function public.storage_object_access(p_bucket text, p_name text, p_operation text)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_result text;
begin
  if p_operation is null or p_operation not in ('read', 'upload') then
    raise exception 'unknown storage operation' using errcode = '22023';
  end if;
  if v_uid is null then
    return jsonb_build_object('result', 'denied', 'user_id', null);
  end if;
  if p_bucket is null or p_name is null or p_name = '' or length(p_name) > 1024 then
    return jsonb_build_object('result', 'denied', 'user_id', v_uid);
  end if;

  if p_operation = 'read' then
    -- The select policies of storage.objects filter this query (invoker).
    v_result := case
      when exists (select 1 from storage.objects o where o.bucket_id = p_bucket and o.name = p_name)
        then 'allowed'
      else 'denied'
    end;
  else
    -- The insert policies (WITH CHECK) run on this insert. PostgreSQL checks
    -- them before the unique index, so 'exists' is only ever told to someone
    -- who may upload to that path. The probe exception rolls the insert back.
    begin
      insert into storage.objects (bucket_id, name, owner, owner_id)
      values (p_bucket, p_name, v_uid, v_uid::text);
      raise exception 'storage access probe' using errcode = 'S6P01';
    exception
      when sqlstate 'S6P01' then
        v_result := 'allowed';
      when unique_violation then
        v_result := 'exists';
      when others then
        -- RLS (42501), an unknown bucket (23503) or anything else: closed.
        v_result := 'denied';
    end;
  end if;

  return jsonb_build_object('result', v_result, 'user_id', v_uid);
end;
$$;

comment on function public.storage_object_access(text, text, text) is
  'AWS6: whether the caller may read or upload a Storage object, by the RLS policies of storage.objects. Security invoker; nothing is written.';

revoke all on function public.storage_object_access(text, text, text) from public, anon;
grant execute on function public.storage_object_access(text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- storage_register_object_service
-- ---------------------------------------------------------------------------
-- Returns 'registered', 'exists' (the same owner registered it before: a
-- retried confirmation), 'unknown_bucket', 'too_large' or 'type_not_allowed'.
-- A row of another owner under the same name is refused (42501).
create function public.storage_register_object_service(
  p_bucket text,
  p_name text,
  p_owner uuid,
  p_size bigint,
  p_mimetype text,
  p_etag text
)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_bucket storage.buckets%rowtype;
  v_mimetype text := lower(btrim(coalesce(p_mimetype, '')));
begin
  if coalesce((select auth.role()), '') <> 'service_role' then
    raise exception 'service role only' using errcode = '42501';
  end if;
  if p_bucket is null or p_name is null or p_name = '' or length(p_name) > 1024
     or p_owner is null or p_size is null or p_size < 0 then
    raise exception 'invalid object' using errcode = '22023';
  end if;

  select * into v_bucket from storage.buckets where id = p_bucket;
  if not found then
    return 'unknown_bucket';
  end if;
  if v_bucket.file_size_limit is not null and p_size > v_bucket.file_size_limit then
    return 'too_large';
  end if;
  if v_bucket.allowed_mime_types is not null and not (v_mimetype = any (v_bucket.allowed_mime_types)) then
    return 'type_not_allowed';
  end if;
  if not exists (select 1 from auth.users u where u.id = p_owner) then
    raise exception 'unknown owner' using errcode = '22023';
  end if;

  -- Same metadata keys as Supabase Storage (submit_document reads mimetype
  -- and size). No ON CONFLICT: the unique indexes of storage.objects differ
  -- between Supabase Storage versions (and the AWS5 layer), so the duplicate
  -- is caught by its error instead of naming an index.
  begin
    insert into storage.objects (bucket_id, name, owner, owner_id, metadata)
    values (
      p_bucket, p_name, p_owner, p_owner::text,
      jsonb_build_object(
        'eTag', p_etag,
        'size', p_size,
        'mimetype', v_mimetype,
        'contentLength', p_size,
        'cacheControl', 'no-cache',
        'lastModified', now(),
        'httpStatusCode', 200
      )
    );
    return 'registered';
  exception
    when unique_violation then
      null;
  end;

  if exists (
    select 1 from storage.objects o
    where o.bucket_id = p_bucket and o.name = p_name and o.owner_id = p_owner::text
  ) then
    return 'exists';
  end if;
  raise exception 'object belongs to another user' using errcode = '42501';
end;
$$;

comment on function public.storage_register_object_service(text, text, uuid, bigint, text, text) is
  'AWS6: the row of a file the storage-signer Lambda found in S3. Service role only; applies the bucket limits.';

revoke all on function public.storage_register_object_service(text, text, uuid, bigint, text, text)
  from public, anon, authenticated;
grant execute on function public.storage_register_object_service(text, text, uuid, bigint, text, text)
  to service_role;
