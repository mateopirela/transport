-- N6 · The client's notices at the minimum (N-D6, JP 2026-12-21).
--
-- What a client is told of, in the inbox and by email (a chat message, in the
-- inbox only, as for everyone):
--   1. a quote received or modified;
--   2. the carrier assigned;
--   3. the relevant changes of the trip: the unit assigned, the departure and
--      the cancellation (what moves the state the client sees, N-D5);
--   4. delays and incidents, and what Logística writes about one;
--   5. the delivery completed;
--   6. the documents to correct or renew, and the insurance a trip lacks.
-- Plus the decision on its account, which is access and not a product notice.
--
-- The rule is one function and one trigger on public.notifications, so no
-- function that writes a notice, of today or of later, can go around it. Only
-- the clients' notices pass through it: every other role is told the same as
-- before. What a client already has in its inbox stays there.

-- ---------------------------------------------------------------------------
-- The rule. Mirrored for the reader in docs/decisiones.md (N-D6).
-- ---------------------------------------------------------------------------
create function public.client_notice_allowed(p_type public.notification_type, p_data jsonb)
returns boolean
language sql
stable
set search_path = ''
as $$
  select case
    when p_type::text in (
      -- 1. The quote of Logística; the offers of a direct load from before N4.
      'brokered_load_quoted', 'offer_received', 'counter_offer_received',
      -- 2. The carrier; the accepted counteroffer of a direct load from before N4.
      'brokered_load_contracted', 'offer_accepted',
      -- 4. Delays and incidents.
      'incident_reported',
      -- 6. Documents to correct or renew; a trip without insurance does not leave.
      'document_rejected', 'correction_requested', 'document_expiring', 'cargo_insurance_missing',
      -- Access to the account (D51).
      'company_approved', 'company_rejected'
    ) then true
    -- 3 and 5. The steps of the trip that change what the client sees.
    when p_type::text = 'trip_status_changed' then
      coalesce(p_data ->> 'eventType' in ('assigned', 'departed', 'unloading_finished', 'cancelled'), false)
    -- 4. What Logística writes in the chat of a trip with an open incident.
    when p_type::text = 'chat_message' then coalesce(p_data ->> 'fromLogistics' = 'true', false)
    else false
  end;
$$;

comment on function public.client_notice_allowed(public.notification_type, jsonb) is
  'Whether a client is told of a notice (N-D6): only the six kinds JP listed, plus the decision on its account.';

revoke all on function public.client_notice_allowed(public.notification_type, jsonb)
  from public, anon, authenticated;

create function public.notifications_keep_client_minimum()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op is distinct from 'INSERT' or tg_when is distinct from 'BEFORE'
     or tg_table_name is distinct from 'notifications' then
    raise exception 'notifications_keep_client_minimum runs only before inserting a notification'
      using errcode = '42501';
  end if;
  if not public.client_notice_allowed(new.type, new.data)
     and exists (select 1 from public.profiles p where p.id = new.user_id and p.role = 'shipper') then
    return null;
  end if;
  return new;
end;
$$;

revoke all on function public.notifications_keep_client_minimum() from public, anon, authenticated;

create trigger notifications_client_minimum
before insert on public.notifications
for each row execute function public.notifications_keep_client_minimum();

-- ---------------------------------------------------------------------------
-- Same as 20261026020200_business_unit_rpcs.sql, except the shipper's notice
-- is marked, so its text speaks to the client.
-- ---------------------------------------------------------------------------
create or replace function public.notify_trip_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_trip public.trips;
  v_data jsonb;
begin
  if new.to_status is null or new.event_type = 'created' then
    return null;
  end if;
  select * into v_trip from public.trips where id = new.trip_id;
  v_data := jsonb_build_object('tripId', v_trip.id, 'eventType', new.event_type, 'status', new.to_status)
    || public.load_route_data(v_trip.load_id);

  perform public.notify_company(v_trip.shipper_company_id, 'shipper', 'trip_status_changed',
                                v_data || jsonb_build_object('audience', 'shipper'));
  perform public.notify_carrier_staff(v_trip.carrier_company_id, v_trip.business_unit_id, 'trip_status_changed', v_data);

  if new.event_type in ('assigned', 'cancelled') then
    insert into public.notifications (user_id, type, data)
    select o.profile_id,
           case new.event_type when 'assigned' then 'trip_assigned' else 'trip_status_changed' end::public.notification_type,
           v_data
    from public.operators o
    where o.id = v_trip.operator_id
      and o.profile_id is not null
      and o.profile_id is distinct from (select auth.uid())
      -- An owner-operator (D13) already got it as the manager. Operators are
      -- never coordinators (one role per profile), so nobody gets it twice.
      and not exists (
        select 1 from public.profiles p
        where p.id = o.profile_id and p.role = 'manager' and p.company_id = v_trip.carrier_company_id
      );
  end if;
  return null;
end;
$$;

-- ---------------------------------------------------------------------------
-- An incident reaches the client: until now only Logística heard of it (L7).
-- The kind and the trip, never the description, which the client reads on the
-- trip. Not to the user who reported it (notify_company).
-- ---------------------------------------------------------------------------
create function public.notify_client_incident()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_trip public.trips;
begin
  if tg_op is distinct from 'INSERT' or tg_when is distinct from 'AFTER'
     or tg_table_name is distinct from 'incidents' then
    raise exception 'notify_client_incident runs only after inserting an incident'
      using errcode = '42501';
  end if;
  select * into v_trip from public.trips where id = new.trip_id;
  perform public.notify_company(
    v_trip.shipper_company_id, 'shipper', 'incident_reported',
    jsonb_build_object('tripId', v_trip.id, 'incidentId', new.id, 'kind', new.kind, 'audience', 'shipper')
      || public.load_route_data(v_trip.load_id)
  );
  return null;
end;
$$;

revoke all on function public.notify_client_incident() from public, anon, authenticated;

create trigger incidents_notify_client
after insert on public.incidents
for each row execute function public.notify_client_incident();

-- ---------------------------------------------------------------------------
-- Same as 20261104060100_chat_message_notifications.sql, except the client's
-- copy of a message of Logística says so (it only writes about an incident).
-- ---------------------------------------------------------------------------
create or replace function public.notify_chat_message()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_conversation public.conversations;
  v_business_unit_id uuid;
  v_sender_company_id uuid;
  v_sender_name text;
  v_sender_company_name text;
  v_body text := nullif(btrim(regexp_replace(coalesce(new.body, ''), '\s+', ' ', 'g')), '');
  v_data jsonb;
begin
  -- Caller check: only as the after insert trigger of messages, and a message
  -- of a signed-in user is always their own (send_message sets the sender);
  -- the migrations, the seed and the service role run without a user.
  if tg_op is distinct from 'INSERT' or tg_when is distinct from 'AFTER'
     or tg_table_name is distinct from 'messages' then
    raise exception 'notify_chat_message runs only after inserting a message'
      using errcode = '42501';
  end if;
  if auth.uid() is not null and new.sender_id is distinct from auth.uid() then
    raise exception 'a message is sent by its sender' using errcode = '42501';
  end if;

  -- Locks the conversation (send_message already holds it): two messages at
  -- the same time notify one after the other, so the grouping sees the first.
  select * into v_conversation from public.conversations c
  where c.id = new.conversation_id and c.kind in ('trip', 'negotiation')
  for update;
  if not found then
    return null;
  end if;
  -- The business unit of the negotiation or of the trip (it moves with the
  -- assigned unit), as conversation_business_unit_id reads it.
  select coalesce(n.business_unit_id, t.business_unit_id) into v_business_unit_id
  from public.conversations c
  left join public.negotiations n on n.id = c.negotiation_id
  left join public.trips t on t.id = c.trip_id
  where c.id = v_conversation.id;

  select p.company_id, nullif(btrim(p.full_name), ''), nullif(btrim(co.legal_name), '')
  into v_sender_company_id, v_sender_name, v_sender_company_name
  from public.profiles p
  left join public.companies co on co.id = p.company_id
  where p.id = new.sender_id;

  v_data := jsonb_build_object(
    'conversationId', v_conversation.id,
    'kind', v_conversation.kind,
    'preview', case when char_length(v_body) > 80 then left(v_body, 79) || '…' else v_body end
  )
  || case
       when v_conversation.kind = 'trip' then jsonb_build_object('tripId', v_conversation.trip_id)
       else jsonb_build_object('negotiationId', v_conversation.negotiation_id)
     end
  || public.load_route_data(v_conversation.load_id);

  insert into public.notifications (user_id, type, data)
  select r.user_id, 'chat_message',
         v_data || jsonb_build_object(
           'senderName',
           case when r.company_id = v_sender_company_id then v_sender_name else v_sender_company_name end
         )
         -- N6: the only chat message a client is still told of.
         || case
              when r.company_id = v_conversation.shipper_company_id
                   and new.sender_role in ('logistics', 'logistics_employee')
              then jsonb_build_object('fromLogistics', true)
              else '{}'::jsonb
            end
  from (
    -- The users of the shipper company.
    select p.id as user_id, p.company_id
    from public.profiles p
    join public.companies co on co.id = p.company_id and co.type = 'shipper' and co.archived_at is null
    where p.company_id = v_conversation.shipper_company_id and p.role = 'shipper'
    union
    -- The managers of the carrier.
    select p.id, p.company_id
    from public.profiles p
    join public.companies co on co.id = p.company_id and co.type = 'carrier' and co.archived_at is null
    where p.company_id = v_conversation.carrier_company_id and p.role = 'manager'
    union
    -- The coordinators of the business unit of the negotiation or the trip.
    select p.id, p.company_id
    from public.business_unit_coordinators bc
    join public.business_units b on b.id = bc.business_unit_id and b.archived_at is null
    join public.profiles p on p.id = bc.profile_id and p.role = 'coordinator' and p.company_id = b.company_id
    join public.companies co on co.id = p.company_id and co.type = 'carrier' and co.archived_at is null
    where bc.business_unit_id = v_business_unit_id
      and b.company_id = v_conversation.carrier_company_id
  ) r
  where r.user_id is distinct from new.sender_id
    and not exists (
      select 1 from public.notifications n
      where n.user_id = r.user_id
        and n.type = 'chat_message'
        and n.read_at is null
        and n.data ->> 'conversationId' = v_conversation.id::text
        and n.created_at > now() - interval '10 minutes'
    );
  return null;
end;
$$;
