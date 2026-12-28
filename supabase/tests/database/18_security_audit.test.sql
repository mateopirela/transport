-- Security audit (B24): schema-wide invariants on privileges, policies,
-- Storage and security definer functions, plus the rate-limit RPCs. They read
-- the catalog, so they also cover the objects that later blocks add. The
-- row-level matrix (role x table x operation x other company) runs on the
-- demo seed: supabase/seed-tests/security_matrix.test.sql.
begin;
create extension if not exists pgtap with schema extensions;

select plan(41);

-- ---------------------------------------------------------------------------
-- Table privileges
-- ---------------------------------------------------------------------------
select is_empty(
  $$ select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm', 'f') and c.relname <> 'spatial_ref_sys'
       and has_table_privilege('anon', c.oid, 'select, insert, update, delete, truncate, references, trigger') $$,
  'anon has no table privilege on any relation in public'
);
select is_empty(
  $$ select distinct table_name from information_schema.column_privileges
     where table_schema = 'public' and grantee = 'anon' and table_name <> 'spatial_ref_sys' $$,
  'anon has no column privilege in public'
);
select is_empty(
  $$ select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm', 'f') and c.relname <> 'spatial_ref_sys'
       and has_table_privilege('authenticated', c.oid, 'insert, update, delete, truncate, references, trigger') $$,
  'authenticated has no table-wide write, delete or truncate privilege (writes are column grants or RPCs)'
);

-- Direct client writes are reviewed column grants on these tables only.
select set_eq(
  $$ select distinct table_name::text || ':' || privilege_type from information_schema.column_privileges
     where table_schema = 'public' and grantee = 'authenticated' and privilege_type in ('INSERT', 'UPDATE') $$,
  array[
    'carrier_road_preferences:INSERT', 'carrier_road_preferences:UPDATE',
    'carrier_routes:INSERT', 'carrier_routes:UPDATE', 'companies:UPDATE',
    'document_requirements:INSERT', 'document_requirements:UPDATE',
    -- G3 catalogs (D16, D22): admins only, by RLS.
    'license_unit_compatibility:INSERT', 'license_unit_compatibility:UPDATE',
    'trip_document_requirements:UPDATE',
    'operators:INSERT', 'operators:UPDATE', 'profiles:UPDATE', 'trip_evidence_requirements:UPDATE',
    -- P1/P2: a signed-in account submits description and priority (72_pipeline).
    'pipeline_requests:INSERT',
    'vehicles:INSERT', 'vehicles:UPDATE'
  ],
  'only the reviewed tables accept direct inserts or updates from clients'
);
select is_empty(
  $$ select g.table_name::text || ':' || g.privilege_type
     from (select distinct table_name, privilege_type from information_schema.column_privileges
           where table_schema = 'public' and grantee = 'authenticated' and privilege_type in ('INSERT', 'UPDATE')) g
     where not exists (
       select 1 from pg_policy p
       where p.polrelid = ('public.' || g.table_name)::regclass
         and p.polcmd = case g.privilege_type when 'INSERT' then 'a' else 'w' end
         and 'authenticated'::regrole = any (p.polroles)
         and coalesce(pg_get_expr(p.polwithcheck, p.polrelid), pg_get_expr(p.polqual, p.polrelid)) is not null
     ) $$,
  'every client-writable table has a policy with a check for that command'
);

-- Deny by default: a new table or sequence in public starts closed.
create table public.b24_probe (id bigint generated always as identity primary key);
select ok(
  not has_table_privilege('anon', 'public.b24_probe', 'select, insert, update, delete, truncate')
  and not has_table_privilege('authenticated', 'public.b24_probe', 'select, insert, update, delete, truncate'),
  'a new table in public grants nothing to anon or authenticated'
);
select ok(
  not has_sequence_privilege('authenticated', pg_get_serial_sequence('public.b24_probe', 'id'), 'usage, select, update')
  and not has_sequence_privilege('anon', pg_get_serial_sequence('public.b24_probe', 'id'), 'usage, select, update'),
  'a new sequence in public grants nothing to anon or authenticated'
);
drop table public.b24_probe;

-- ---------------------------------------------------------------------------
-- Policies
-- ---------------------------------------------------------------------------
select is_empty(
  $$ select p.polrelid::regclass::text || '.' || p.polname from pg_policy p
     join pg_class c on c.oid = p.polrelid join pg_namespace n on n.oid = c.relnamespace
     where (n.nspname = 'public' or p.polrelid = 'storage.objects'::regclass)
       and (0::oid = any (p.polroles) or 'anon'::regrole = any (p.polroles)) $$,
  'no policy in public or on storage.objects applies to anon or PUBLIC'
);
select is_empty(
  $$ select p.polrelid::regclass::text || '.' || p.polname from pg_policy p
     join pg_class c on c.oid = p.polrelid join pg_namespace n on n.oid = c.relnamespace
     where (n.nspname = 'public' or p.polrelid = 'storage.objects'::regclass)
       and (pg_get_expr(p.polqual, p.polrelid) = 'true' or pg_get_expr(p.polwithcheck, p.polrelid) = 'true') $$,
  'no policy uses a bare `true` condition'
);
select is_empty(
  $$ select p.polrelid::regclass::text || '.' || p.polname from pg_policy p
     join pg_class c on c.oid = p.polrelid join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and p.polcmd in ('d', '*') $$,
  'no client policy deletes rows (business entities are archived, logs are immutable)'
);
select is_empty(
  $$ select c.relname from pg_class c
     where c.oid in ('public.messages'::regclass, 'public.trip_events'::regclass, 'public.audit_log'::regclass,
                     'public.trip_locations'::regclass, 'public.trip_evidence'::regclass)
       and (exists (select 1 from pg_policy p where p.polrelid = c.oid and p.polcmd <> 'r')
            or has_any_column_privilege('authenticated', c.oid, 'insert, update')) $$,
  'messages, trip events, locations, evidence and the audit log are read-only for clients'
);
select is_empty(
  $$ select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'v'
       and not coalesce('security_invoker=true' = any (c.reloptions), false) $$,
  'every view in public runs with the caller''s privileges (security_invoker)'
);
select is_empty(
  $$ select p.tablename::text from pg_publication_tables p
     join pg_class c on c.relname = p.tablename join pg_namespace n on n.oid = c.relnamespace and n.nspname = p.schemaname
     where p.pubname = 'supabase_realtime' and not c.relrowsecurity $$,
  'every table published to Realtime has RLS'
);
select set_eq(
  $$ select schemaname || '.' || tablename from pg_publication_tables where pubname = 'supabase_realtime' $$,
  array['public.offers', 'public.messages', 'public.message_reads', 'public.notifications',
        -- P1: a client follows their own change requests (72_pipeline).
        'public.pipeline_requests', 'public.pipeline_steps'],
  'only the reviewed tables are published to Realtime'
);

-- ---------------------------------------------------------------------------
-- Storage
-- ---------------------------------------------------------------------------
select is_empty(
  $$ select id from storage.buckets where public or file_size_limit is null or allowed_mime_types is null $$,
  'every bucket is private and limits file size and type'
);
select is_empty(
  $$ select p.polname from pg_policy p where p.polrelid = 'storage.objects'::regclass and p.polcmd not in ('r', 'a') $$,
  'no client can update or delete Storage objects (uploads are immutable)'
);
-- The `invoices` bucket (I5) has no upload policy on purpose: only the CFDI
-- Edge Functions write it, with the service role, after validating the XML.
select is_empty(
  $$ select b.id || ':' || cmd from storage.buckets b cross join (values ('r'), ('a')) as x(cmd)
     where not (b.id = 'invoices' and x.cmd = 'a')
       and not exists (
       select 1 from pg_policy p
       where p.polrelid = 'storage.objects'::regclass and p.polcmd = x.cmd
         and coalesce(pg_get_expr(p.polqual, p.polrelid), pg_get_expr(p.polwithcheck, p.polrelid))
             like '%bucket_id = ''' || b.id || '''::text%'
     ) $$,
  'every bucket has its own read and upload policies'
);
select is_empty(
  $$ select p.polname from pg_policy p
     where p.polrelid = 'storage.objects'::regclass
       and coalesce(pg_get_expr(p.polqual, p.polrelid), pg_get_expr(p.polwithcheck, p.polrelid)) not like '%bucket_id = %' $$,
  'every Storage policy is scoped to one bucket'
);

-- ---------------------------------------------------------------------------
-- Security definer functions
-- ---------------------------------------------------------------------------
select is_empty(
  $$ select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prosecdef and has_function_privilege('public', p.oid, 'execute') $$,
  'no security definer function is executable by PUBLIC'
);
select is_empty(
  $$ select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     join pg_language l on l.oid = p.prolang
     where n.nspname = 'public' and p.prosecdef and l.lanname not in ('sql', 'plpgsql') $$,
  'security definer functions are written in SQL or PL/pgSQL'
);
select is_empty(
  $$ select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prosecdef and p.proowner <> 'postgres'::regrole $$,
  'security definer functions are owned by postgres'
);

-- The reviewed lists below compare names, so an overload under an already
-- reviewed name would slip through them: there must be none. A new signature
-- needs its own name (or to replace the old one) and its own review.
select is_empty(
  $$ select p.proname::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prosecdef
       and (has_function_privilege('authenticated', p.oid, 'execute')
            or has_function_privilege('service_role', p.oid, 'execute'))
     group by p.proname having count(*) > 1 $$,
  'security definer RPCs have one signature per name, so the name lists cover every signature'
);

-- Every RPC that runs with elevated rights and that clients can call was
-- reviewed in B24 (docs/seguridad.md). A new one fails here until it is
-- reviewed and added: its explicit caller checks and its pgTAP matrix.
select set_eq(
  $$ select p.proname::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prosecdef and has_function_privilege('authenticated', p.oid, 'execute') $$,
  $$ select unnest(array[
    -- Context helpers (read only the caller's own row).
    'auth_role', 'auth_company_id', 'auth_shipper_company_id', 'auth_fleet_company_id', 'auth_operator_id',
    'is_admin', 'is_company_approved', 'has_location_consent', 'is_conversation_participant',
    -- Business units (G1a.2): the caller's scope, or whether they run a row.
    'auth_carrier_company_id', 'auth_is_manager', 'auth_business_unit_ids', 'can_operate_unit',
    'conversation_business_unit_id', 'coordinator_runs_document_owner',
    -- Identity and verification (B01, B03, B12, G2).
    'create_company', 'register_company', 'request_company_review', 'submit_document', 'review_document',
    'review_company', 'admin_list_users',
    -- Identity (W1, 82_identity_base): the caller's own phone; the QR of an INE
    -- by its uploader or the Gerente; the SAT lists, admins only.
    'account_phone_status', 'attach_ine_qr', 'admin_company_sat_listings',
    -- Y2 (163_teammate_phones): the id and the name of the caller's own company, never the phone.
    'company_teammates',
    -- X7: whether another account signs in with the phone the caller is
    -- confirming (96_operator_phone_login).
    'phone_login_taken',
    -- The QR of a constancia (X1, 86_csf_qr): its uploader or the Gerente.
    'attach_csf_qr',
    -- Fleet (B04). The operator invitation codes were retired by G2.
    'set_vehicle_availability', 'clear_vehicle_availability',
    -- Invitations by link (G1b). invitation_preview is also granted to anon:
    -- it answers only to a valid token and returns no id.
    'create_invitation', 'revoke_invitation', 'invitation_preview', 'accept_coordinator_invitation',
    -- The manager's company (G4): only the Gerente, on their own company.
    'create_business_unit', 'rename_business_unit', 'archive_business_unit', 'set_coordinator_units',
    'remove_company_member', 'move_vehicle_to_unit', 'move_operator_to_unit',
    -- Loads and negotiation (B05, B14, B16, B19).
    'create_load', 'update_load', 'publish_load', 'cancel_load', 'make_offer', 'counter_offer',
    'reject_offer', 'withdraw_offer', 'accept_offer', 'admin_create_offer', 'admin_accept_offer',
    'load_negotiation_carriers', 'load_offer_vehicles', 'match_candidates',
    -- N11 (142_offer_unit_rule): the caller's own units that it may offer on a load.
    'carrier_offer_units',
    -- Y4 (164_unit_on_assign): which of the caller's units a trip does not take.
    'carrier_trip_refused_units',
    -- Trips (B06, B15, B21-B23).
    'assign_trip', 'record_trip_event', 'set_estimated_unload_end', 'record_trip_locations',
    'add_trip_evidence', 'confirm_delivery', 'cancel_trip', 'report_incident', 'resolve_incident',
    'trip_point_locations', 'add_trip_document', 'shipper_trip_parties', 'client_assigned_truck',
    'record_location_consent', 'revoke_location_consent',
    -- Unit release after a cancelled trip that set off (G5).
    'vehicle_release_context', 'release_vehicle',
    -- Chat and notifications (B07).
    'send_message', 'mark_conversation_read', 'register_push_token', 'unregister_push_token',
    'mark_notifications_read',
    -- Documents shared with the shipper and provider approval (G6).
    'trip_shared_documents', 'revoke_document_share', 'set_provider_status',
    -- Product analytics (B25): records the caller's own event.
    'track_product_event',
    -- Share links (G7, D23). The two public_* views are also granted to anon
    -- (checked below); the rest need a session.
    'create_share_link', 'revoke_share_link', 'open_internal_share', 'public_shared_load', 'public_shared_trip',
    -- Trip link for the operator (H2, D29): signed in only, the same error for
    -- everyone it is not meant for (47_trip_operator_links).
    'create_trip_operator_link', 'open_trip_operator_link',
    -- Road catalog (H4, D31): admins only, validated and audited (45_road_intelligence).
    'admin_upsert_road_segment', 'admin_set_segment_toll', 'admin_upsert_segment_risk', 'admin_upsert_corridor',
    -- Waiting times (H5, D32): the caller's own trips, others' only from 2 carriers up (46_site_dwell).
    'site_dwell_estimate', 'trip_estimated_end',
    -- Carga de regreso (I7, D40): the staff of the trip's unit and admins, no money (55_backhaul_suggestions).
    'trip_backhaul',
    -- Assigned route (T1, D31-E1): only the operator assigned to the trip confirms it,
    -- through lock_trip_as_operator, before leaving (75_trip_routes).
    'acknowledge_trip_route',
    -- T5: lazy road trace of a trip (D31-E2), callable by who can see the trip.
    'request_trip_route_path',
    -- Minimum version of the app (AWS17, 95_mobile_min_version): also granted to
    -- anon (checked below); two public settings of one platform, no rows.
    'mobile_app_requirements',
    -- Rate limits (B24).
    'consume_rate_limit',
    -- Subscription (H3): the caller's company (any one for admins) and the
    -- admin settings and plans.
    'company_billing_state', 'admin_set_platform_setting', 'admin_update_subscription_plan',
    -- Cargo insurance and terms (I1, 51_cargo_insurance): the state of the
    -- insurance and the checklist behind can_see_trip; the read checks of
    -- trip documents used by RLS; the caller's own acceptance of the terms.
    'trip_cargo_insurance', 'trip_checklist', 'trip_document_readable', 'trip_document_object_readable',
    'accept_terms',
    -- Freight ledger (I3): each side reads its own columns; the admin reads
    -- both and records payments, terms and commissions, audited (53_freight_ledger);
    -- only the admin reads a carrier's commission override (62_freight_payment_gate).
    'shipper_freight_ledger', 'carrier_freight_ledger', 'admin_freight_ledger', 'admin_record_freight_payment',
    'admin_set_company_payment_terms', 'admin_set_company_commission', 'admin_resolve_freight_review',
    'admin_company_commission_bps',
    -- Brokered loads (I6): the client requests and approves, the admin quotes
    -- and lists; the client reads its loads with its own prices only, and the
    -- policies ask whether a load is brokered (57_brokered_loads).
    'request_brokered_load', 'approve_brokered_quote', 'admin_quote_brokered_load', 'admin_brokered_loads',
    'client_loads', 'load_is_brokered',
    -- N10 (141_correct_load): the client (loads.send) corrects a load it sent,
    -- until it is contracted; only Logística and the admins read the history.
    'correct_load', 'logistics_load_changes',
    -- Q5 (161_urgent_quote): the client (loads.send) asks for a pending quote as urgent.
    'request_urgent_quote',
    -- Logística (W2, 83_logistics): whether the caller is logistics (aal2); an
    -- admin gives the role to an account without a company, audited; the client
    -- sends its own draft to the platform.
    'is_logistics', 'admin_set_logistics', 'request_brokered_draft',
    -- Equipo de Logística (L1, 99_logistics_team): the permission helper the
    -- policies ask (false for anyone who is not an active employee with aal2),
    -- and the RPCs of the principal (is_logistics()) that invite, set
    -- permissions and limits, deactivate and read the team; the employee only
    -- redeems their own link.
    'has_logistics_permission', 'create_logistics_employee_invitation', 'revoke_logistics_employee_invitation',
    'accept_logistics_employee_invitation', 'set_logistics_employee_permissions', 'set_logistics_employee_limits',
    'deactivate_logistics_employee', 'reactivate_logistics_employee', 'logistics_team',
    -- Responsable e historial (L3, 100_logistics_owner_audit): the principal or an
    -- employee with loads.assign names who is in charge of a brokered load; the
    -- principal reads what an employee did (audit_log stays closed).
    'assign_load_responsible', 'logistics_assignees', 'logistics_employee_activity',
    -- Viajes de Logística (L7, 102_logistics_trips): the helpers the policies ask
    -- (false for everyone who is not Logística with the key), the lists, the map,
    -- the detail and the incidents of the brokered trips, cancelling before
    -- "en tránsito", the notice of the chat and writing in it on an incident.
    'logistics_reads_trips', 'logistics_reads_trip', 'logistics_reads_trip_chat', 'logistics_trips',
    'logistics_trip_map', 'logistics_trip_detail', 'logistics_incidents', 'logistics_cancel_trip',
    'trip_chat_supervised', 'logistics_post_trip_message',
    -- N2 (133_client_load): the coverage of a trip and what the client wrote for its carrier.
    'logistics_trip_coverage', 'confirm_trip_coverage', 'trip_load_details',
    -- N3 (135_load_matching): the open loads that reach the caller's company, what its units
    -- lack for them, and how many companies a load reaches (counts only, principal, admin or loads.view).
    'auth_reached_load_ids', 'carrier_load_missing_data', 'logistics_load_reach',
    -- Cargas (L4, 103_logistics_loads): the client rejects its own quote; the principal or an
    -- employee with loads.cancel cancels with a reason; the principal or an employee with
    -- loads.view reads the list, the facts and the offers.
    'reject_brokered_quote', 'logistics_cancel_load', 'logistics_loads', 'logistics_load_facts',
    'logistics_load_offers',
    -- Directorio (L8, 104_logistics_directory): the principal or an employee with
    -- directory.view reads the companies with their numbers and a file, audited;
    -- the numbers of a company are internal (granted to nobody).
    'logistics_directory_list', 'logistics_directory_company',
    -- M2 (111_logistics_directory_pagination): the same file and queue, one page at a time; the
    -- two helpers (the audit once per 10 minutes, the file's header) are granted to nobody.
    'logistics_directory_company_summary', 'logistics_directory_company_vehicles',
    'logistics_directory_company_documents', 'logistics_verification_queue_documents',
    'logistics_verification_queue_companies',
    -- M2b (112_logistics_verification_file_pagination): the documents of the reviewer's file, paged.
    'logistics_verification_company_documents',
    -- M3 (139_csf_check): what was approved on its own, and sending it back to the queue.
    'logistics_automatic_approvals', 'logistics_revert_automatic_approval',
    -- Camiones disponibles (L6, 105_logistics_available_trucks): the principal or an employee with
    -- loads.view reads the units the carriers marked as free, without private fleet data.
    'logistics_available_trucks',
    -- Inicio (L12, 106_logistics_home): the board's counts and urgent loads, each by key.
    'logistics_home_allowed', 'logistics_home', 'logistics_home_urgent_loads',
    -- Margen mínimo y aprobaciones (L5, 107_logistics_margin): an employee with offers.respond
    -- accepts under their minimum margin; the principal sets the minimum and answers the requests.
    'logistics_accept_offer', 'logistics_decide_margin_approval', 'logistics_margin_approvals_inbox',
    'logistics_load_margin_approvals', 'logistics_min_margin', 'set_logistics_min_margin',
    -- Verificación e invitaciones del Directorio (L9, 106_logistics_verification): the
    -- principal or an employee with directory.verify reviews (documents, companies, the
    -- file of a document, the queue); directory.invite sends, lists and revokes the links
    -- of clients and carriers; a registered company takes its link.
    'logistics_verification_queue', 'logistics_verification_company', 'logistics_review_document',
    'logistics_review_company', 'logistics_document_file', 'create_logistics_company_invitation',
    'revoke_logistics_company_invitation', 'logistics_company_invitations',
    'accept_company_invitation',
    -- The bucket policy of the reviewers: a file opens only after its audited consult.
    'logistics_document_object_audited',
    -- Notices of Logística (L13, 109_logistics_notifications): the policy over notifications asks it
    -- as the caller, about their own permissions only (it takes no user).
    'logistics_notice_visible',
    -- Browser notifications (M4, 140_web_push): Logística registers its own browser; any account
    -- removes its own, or the one left in the browser it holds the secret of.
    'register_web_push_subscription', 'unregister_web_push_subscription',
    -- Equipo del cliente (N8, 132_client_team): what the caller may do in their own client company
    -- (no user argument), and the RPCs of whoever administers the team.
    'auth_client_company_id', 'client_allows', 'auth_managed_company_id', 'client_pays_trip',
    'client_notice_visible', 'create_client_employee_invitation', 'revoke_client_employee_invitation',
    'accept_client_employee_invitation', 'set_client_employee_permissions', 'deactivate_client_employee',
    'reactivate_client_employee', 'client_team', 'client_team_history',
    -- N9 (136_transfer_admin): the main administrator, password typed again; the principal of
    -- Logística or the admin, second factor, with a reason.
    'transfer_client_administration', 'client_administration', 'create_client_recovery_invitation',
    'recover_client_administration',
    -- Evaluaciones (N7, 137_ratings): what the caller may rate in a finished trip and rating it once;
    -- the stars of a carrier for clients and Logística; the internal averages of the caller's scope;
    -- the two helpers of the policies answer about the caller only.
    'trip_rating_options', 'rate_trip', 'carrier_rating_summaries', 'staff_rating_summaries',
    'coordinates_operator',
    -- Calificación de la empresa (Q3, 160_company_ratings): the Gerente alone, about their own carrier;
    -- stars, comment and month, never the author or the trip.
    'company_rating_summary', 'company_ratings',
    -- N7: the principal or an employee with directory.verify pauses and resumes publishing to a
    -- carrier, audited; Logística reads the pauses.
    'logistics_hold_carrier', 'logistics_release_carrier', 'logistics_carrier_holds', 'logistics_held_carriers',
    -- Z1 (166_rating_hold): when a badly rated carrier stops by itself. Logística reads it, the
    -- principal alone changes it, audited.
    'logistics_hold_policy', 'set_logistics_hold_policy',
    -- Person type of a company (X4, 93_admin_taxpayer_type): admins only, audited.
    'admin_set_company_taxpayer_type',
    -- Quick pay (I4): the carrier staff read the fee and request it; the
    -- admin reads the exposure and approves or rejects, audited (59_quick_pay).
    'carrier_quick_pay_fee_bps', 'request_quick_pay', 'admin_quick_pay_exposure', 'admin_approve_quick_pay',
    'admin_reject_quick_pay',
    -- Finanzas de Logística (L10, 101_logistics_finance; M1b, 138_logistics_finance_access): the
    -- principal, an employee with the key of each action (finance.view, .record, .expenses,
    -- .authorize) and the admin, who does not come through the doors of Logística.
    'logistics_record_freight_payment', 'logistics_finance_recordable', 'logistics_finance_payments',
    'logistics_finance_trip_options', 'logistics_finance_outcomes',
    'logistics_add_expense', 'logistics_update_expense', 'logistics_delete_expense', 'logistics_add_fixed_cost',
    'logistics_update_fixed_cost', 'logistics_set_budget', 'logistics_delete_budget', 'logistics_finance_accrual',
    'logistics_finance_cashflow', 'logistics_finance_open_items', 'logistics_finance_trip_margins',
    'logistics_finance_budget_vs_actual', 'logistics_approve_quick_pay', 'logistics_reject_quick_pay',
    'logistics_payment_inbox', 'logistics_quick_pay_exposure',
    -- Taking out a payment recorded by mistake (O1, 143_reverse_freight_payment): the principal
    -- of Logística and the admin, never an employee; audited.
    'reverse_freight_payment',
    -- Trip document gate (R4): the carrier staff read what blocks the
    -- hombre-camión's units, codes and names only (68_trip_document_gate).
    'carrier_owner_operator_gate',
    -- Novedades (P3): the summaries and dates of integrated change requests,
    -- nothing else of them (73_pipeline_changelog).
    'pipeline_changelog'
  ])
  -- AWS12: on AWS only (infra/postgres/compat/09_cognito_accounts.sql), the
  -- caller's own auth.users row from the verified claims of its Cognito
  -- token; infra/postgres/tests/cognito-accounts.test.sql checks it. It does
  -- not exist on Supabase, where Auth writes auth.users itself.
  union all
  select 'cognito_sync_account' where to_regprocedure('public.cognito_sync_account(jsonb)') is not null $$,
  'every client-callable security definer function is on the reviewed list'
);
-- anon reaches exactly the two sanitized share-link views (G7) and the
-- invitation preview (G1b): a token of 256 bits is the only credential of
-- each, 37_share_links checks what the views return and 29_invitations what
-- the preview returns.
select set_eq(
  $$ select p.proname::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prosecdef and has_function_privilege('anon', p.oid, 'execute') $$,
  -- AWS17: the minimum version of the app, read before signing in.
  array['invitation_preview', 'public_shared_load', 'public_shared_trip', 'mobile_app_requirements'],
  'anon executes only the invitation preview, the two public share-link views and the minimum app version'
);
select set_eq(
  $$ select p.proname::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prosecdef and has_function_privilege('service_role', p.oid, 'execute')
       and not has_function_privilege('authenticated', p.oid, 'execute') $$,
  $$ select unnest(array[
    -- Triggers (service-role writes fire them).
    'handle_new_user', 'audit_admin_action',
    'fleet_block_archive_with_trips', 'open_conversation', 'notify_offer', 'notify_trip_event',
    'notify_document_review', 'notify_load_match', 'vehicles_end_availability',
    -- L9: the history of every review, and the notice that something waits for it.
    'record_verification_review', 'notify_verification_pending',
    'companies_create_default_business_unit', 'default_business_unit', 'require_active_business_unit',
    -- T1 (D19-E1): keep the internal business unit alone and without coordinators
    -- (76_own_business_units); they write only is_default of the row's own company.
    'business_units_keep_internal_alone', 'business_unit_coordinators_register_unit',
    'operators_revoke_invitations_on_unit_change',
    'trips_sync_document_shares', 'trips_lock_document_shares', 'documents_sync_shares',
    'notify_trip_document_added',
    -- Waiting times (H5): fills trip_stop_dwells from trip_events.
    'trip_events_record_dwell',
    -- H1: a message of the internal trip chat.
    'notify_internal_message',
    -- L7: the notices to Logística of a trip confirmed and of an incident reported.
    'notify_logistics_trip_confirmed', 'notify_logistics_incident',
    -- A message of the chat with the shipper (trip or negotiation).
    'notify_chat_message',
    -- N6: the only notices a client gets, and the one of an incident of its trip.
    'notifications_keep_client_minimum', 'notify_client_incident',
    -- I1: the cargo insurance notice of a new trip and the terms accepted at sign-up.
    'notify_cargo_insurance_on_trip_created', 'record_sign_up_terms_acceptance',
    -- I7 (D40): the return-load check on arrival and near the destination.
    'trip_events_suggest_backhaul', 'trip_locations_suggest_backhaul',
    -- Edge Functions.
    'claim_notifications', 'record_notification_dispatch', 'delete_push_tokens',
    'delete_web_push_subscriptions', 'consume_service_rate_limit',
    -- The redeem-invitation Edge Function (G1b, G2): they all check the JWT role claim.
    'redeem_operator_invitation_service', 'revoke_user_sessions_service',
    'issue_operator_provisioning_ticket_service', 'discard_unredeemed_operator_service',
    'discard_orphan_operator_service',
    -- T5: the trip-route-path function stores the road trace.
    'store_trip_route_path_service',
    'get_route_path_service', 'put_route_path_service',
    -- X13: the points of a load's road, after request_load_route_path said yes (98_load_road_preview).
    'load_route_points_service',
    -- W1 (D58): the import-sat-lists Edge Function loads the lists of the SAT.
    'begin_sat_list_import_service', 'add_sat_list_rows_service', 'finish_sat_list_import_service',
    -- M3: the check-csf Edge Function takes a constancia and says what it found.
    'claim_csf_check_service', 'finish_csf_check_service',
    -- G6's shared-document-url Edge Function.
    'authorize_shared_document_view_service',
    -- H3: a subscription row per carrier company (trigger) and the billing
    -- Edge Functions (billing-checkout, billing-portal, stripe-webhook).
    'companies_create_subscription', 'billing_session_context_service', 'billing_link_customer_service',
    'billing_begin_checkout_service', 'billing_save_checkout_service', 'billing_apply_event_service',
    -- I3: the ledger of each trip follows it (trigger).
    'freight_ledger_sync_trip',
    -- I5: the validate-carrier-cfdi and issue-client-cfdi Edge Functions check
    -- the uploader by the JWT's user and every rule (56_freight_invoices).
    'check_freight_invoice_service', 'record_freight_invoice_service',
    -- P1: the pipeline agents move a change request through its state machine (72_pipeline).
    'pipeline_transition',
    -- P5: recovery closes a stuck request only if it did not move (74_pipeline_jobs).
    'pipeline_recovery_close',
    -- AWS6: the storage-signer Lambda registers a file it found in S3 (88_s3_storage_access).
    'storage_register_object_service',
    -- L5: an offer that leaves closes the request of margin approval waiting on it (trigger).
    'void_margin_approvals_of_offer'
  ])
  -- AWS22: on AWS only (infra/postgres/compat/10_cognito_invitations.sql), what
  -- redeem-invitation does with the accounts in Cognito. They check the JWT
  -- role claim; infra/postgres/tests/cognito-invitations.test.sql.
  union all
  select f from unnest(array[
    'operator_phone_taken_service', 'redeem_operator_invitation_cognito_service',
    'cancel_cognito_operator_service', 'operator_login_email_service', 'reopen_access_reset_service'
  ]) f
  where to_regprocedure('public.cognito_sync_account(jsonb)') is not null $$,
  'service-role-only security definer functions are the reviewed triggers and Edge Function RPCs'
);
-- AWS6: the S3 signer asks Postgres with the user's token; the answer must
-- come from the RLS policies of storage.objects, so it never runs elevated.
select ok(
  not (select p.prosecdef from pg_proc p where p.oid = 'public.storage_object_access(text, text, text)'::regprocedure)
  and not has_function_privilege('anon', 'public.storage_object_access(text, text, text)', 'execute'),
  'storage_object_access runs as the caller (RLS decides) and anon cannot call it'
);
-- AWS10: the AppSync authorizer asks with the user's token whether they may
-- subscribe to a channel; the answer must come from the RLS policies of the
-- rows behind it, so it never runs elevated.
select ok(
  not (select p.prosecdef from pg_proc p where p.oid = 'public.realtime_channel_allowed(text)'::regprocedure)
  and not has_function_privilege('anon', 'public.realtime_channel_allowed(text)', 'execute'),
  'realtime_channel_allowed runs as the caller (RLS decides) and anon cannot call it'
);
-- R5 (D46): Supabase Auth runs exactly the two lock hooks (66_auth_hardening);
-- no API role does (they are not in the lists above).
select set_eq(
  $$ select p.proname::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prosecdef and has_function_privilege('supabase_auth_admin', p.oid, 'execute') $$,
  array['hook_password_verification_attempt', 'hook_mfa_verification_attempt'],
  'Supabase Auth executes only the reviewed hooks (the account lock, R5)'
);

-- ---------------------------------------------------------------------------
-- Rate limits: rate_limit_counters (no client access) and the RPCs
-- ---------------------------------------------------------------------------
select ok(
  not has_table_privilege('authenticated', 'public.rate_limit_counters', 'select, insert, update, delete')
  and not has_table_privilege('service_role', 'public.rate_limit_counters', 'select, insert, update, delete')
  and not exists (select 1 from pg_policy where polrelid = 'public.rate_limit_counters'::regclass),
  'rate_limit_counters is reachable only through the rate-limit RPCs'
);
select ok(
  not has_function_privilege('anon', 'public.consume_rate_limit(text)', 'execute')
  and not has_function_privilege('authenticated', 'public.consume_service_rate_limit(text, text)', 'execute')
  and not has_function_privilege('authenticated', 'public.rate_limit_hit(text, text, integer, integer, timestamptz)', 'execute'),
  'users consume only their own limits; service limits are for the service role'
);

insert into auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values ('a2400000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'ana@a.test', now(),
        null, '{"role":"manager","phone":"+525500000000"}', now(), now()),
       ('a2400000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'beto@b.test', now(),
        null, '{"role":"manager","phone":"+525500000000"}', now(), now());

-- The window logic, with a controlled clock (as the owner).
select is(
  array[
    public.rate_limit_hit('b24-test', 's', 2, 60, '2026-01-01 00:00:10+00'),
    public.rate_limit_hit('b24-test', 's', 2, 60, '2026-01-01 00:00:20+00'),
    public.rate_limit_hit('b24-test', 's', 2, 60, '2026-01-01 00:00:30+00')
  ],
  array[0, 0, 30],
  'a window allows max_hits and then answers the seconds until it resets'
);
select is(
  public.rate_limit_hit('b24-test', 's', 2, 60, '2026-01-01 00:01:05+00'),
  0,
  'a new window starts a new count'
);
-- A late call computed in the previous minute counts in the stored (newer)
-- window instead of resetting it.
select is(
  array[
    public.rate_limit_hit('b24-test', 's', 2, 60, '2026-01-01 00:00:59+00'),
    public.rate_limit_hit('b24-test', 's', 2, 60, '2026-01-01 00:01:06+00')
  ],
  array[0, 54],
  'an older window never resets a newer one'
);
select is(
  (select window_start from public.rate_limit_counters where bucket = 'b24-test' and subject = 's'),
  '2026-01-01 00:01:00+00'::timestamptz,
  'the stored window never moves backward'
);

-- The RPCs below use the real clock: start their checks far from a minute
-- boundary so every call lands in the same window.
do $$
begin
  if extract(second from clock_timestamp()) >= 45 then
    perform pg_sleep(61 - extract(second from clock_timestamp())::float8);
  end if;
end;
$$;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "a2400000-0000-4000-8000-000000000001", "role": "authenticated", "aal": "aal2"}', true);

select is(
  (select count(*) filter (where r = 0) from (select public.consume_rate_limit('recommendations') r
                                             from generate_series(1, 30)) s),
  30::bigint,
  'the first 30 calls in a minute are allowed'
);
select ok(
  public.consume_rate_limit('recommendations') between 1 and 60,
  'the 31st call is refused with the seconds until the window resets'
);

select set_config('request.jwt.claims', '{"sub": "a2400000-0000-4000-8000-000000000002", "role": "authenticated", "aal": "aal2"}', true);
select is(public.consume_rate_limit('recommendations'), 0, 'each user has their own counter');
select throws_ok(
  $$ select public.consume_rate_limit('dispatch-notifications') $$,
  '22023', null, 'a user cannot consume a service bucket or an unknown one'
);

reset role;
set local role service_role;
-- The function also checks the JWT role claim, not only the grant: here the
-- claims are still the user's.
select throws_ok(
  $$ select public.consume_service_rate_limit('dispatch-notifications', 'global') $$,
  '42501', null, 'a service bucket requires the service role claim'
);
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
select results_eq(
  $$ select public.consume_service_rate_limit('dispatch-notifications', 'global') > 0
     from generate_series(1, 11) g order by g $$,
  $$ select g > 10 from generate_series(1, 11) g order by g $$,
  'dispatch runs are limited to 10 per minute'
);
select throws_ok(
  $$ select public.consume_service_rate_limit('recommendations', 'global') $$,
  '22023', null, 'the service role cannot consume a user bucket'
);

select * from finish();
rollback;
