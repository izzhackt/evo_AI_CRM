\set ON_ERROR_STOP on
-- Boundary suite for migration 410 («Добавить студента» → «Из лидов», решения владельца 08.12.2026).
-- Members are modelled like production (as 281's suite): invited staff with coarse role NULL and the production
-- keys of Admissions (own scope), Admissions Manager (department scope), Sales Manager (department scope); the
-- 281 publication function adds case.create.direct to the two Admissions roles.
-- Proves:
--  * the search (admissions_lead_pick_v1): only holders of case.create.direct (curator, manager, Admin), not
--    Sales, the Student, no membership or anon; by name and by any spelling of the phone (last 9 digits);
--    only open leads; «sale recorded» from the lead's gate; the case in work, once there is one;
--  * the command (create_admissions_case_from_lead_v1): the case sits on the picked lead and its client (no new
--    client or lead), name and phone come from the client (phone in the one stored form), the seller is the
--    lead's owner, the curator rule of 281 (self / named / none → «Ждут куратора»), the lead stays OPEN and is
--    «handed off» (sales_lead_handoffs evidence `admissions`, staff_sales_handoff_facts for Sales), no 088 row and
--    no sales report row are written, the journal row case.create says lead_picked;
--  * a repeat of the same request answers the same receipt (replayed); a second pick of the same lead with
--    another request answers admissions_direct_case_exists with the case in DETAIL, as does a lead whose person
--    already has a case; a lead without a sale is accepted; a closed or unknown lead is
--    admissions_direct_lead_unavailable; the payload is strict; the import refuses leadId; «Новый студент» now
--    names the found case in DETAIL too.
-- The two-session race (two members pick one lead at once: one case) is the runner's separate check.
-- Isolated synthetic SQL fixtures only.
BEGIN;

CREATE FUNCTION pg_temp.n410_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('41000000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.n410_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'N410: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.n410_error(sql TEXT) RETURNS TEXT LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE sql; RETURN 'ok';
EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE || ':' || SQLERRM;
END
$$;
CREATE FUNCTION pg_temp.n410_error_detail(sql TEXT) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE detail TEXT;
BEGIN
  EXECUTE sql; RETURN NULL;
EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS detail = PG_EXCEPTION_DETAIL; RETURN detail;
END
$$;
CREATE FUNCTION pg_temp.n410_pick_sql(p_request INTEGER, p_lead UUID, p_payload JSONB) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT format('SELECT platform.create_admissions_case_from_lead_v1(%L, %L, %L, %L::JSONB)',
    pg_temp.n410_id(1), pg_temp.n410_id(p_request), p_lead, p_payload::TEXT)
$$;
CREATE FUNCTION pg_temp.n410_pick(p_request INTEGER, p_lead UUID, p_payload JSONB) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT pg_temp.n410_error(pg_temp.n410_pick_sql(p_request, p_lead, p_payload))
$$;
CREATE FUNCTION pg_temp.n410_search(p_query TEXT) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT pg_temp.n410_error(format('SELECT platform.admissions_lead_pick_v1(%L, %L)', pg_temp.n410_id(1), p_query))
$$;
GRANT EXECUTE ON FUNCTION pg_temp.n410_id(INTEGER), pg_temp.n410_assert(BOOLEAN, TEXT), pg_temp.n410_error(TEXT),
  pg_temp.n410_error_detail(TEXT), pg_temp.n410_pick_sql(INTEGER, UUID, JSONB), pg_temp.n410_pick(INTEGER, UUID, JSONB),
  pg_temp.n410_search(TEXT)
  TO authenticated, anon, service_role;

SELECT 'A410_ADMISSIONS_CASE_FROM_LEAD_SUITE_START' AS n410_suite_marker;

-- ---------------------------------------------------------------------------
-- Fixture: 1 Admin (system); invited staff with coarse role NULL: 2 Sales Manager (sales department),
-- 3 Admissions Manager, 4 Admissions A and 6 Admissions B (admissions department); 5 Student.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE n410_actors(n INTEGER, coarse platform.business_role, claims TEXT);
INSERT INTO n410_actors(n, coarse) VALUES (1, 'admin'), (2, NULL), (3, NULL), (4, NULL), (5, 'student'), (6, NULL);
GRANT SELECT ON n410_actors TO authenticated, anon, service_role;

INSERT INTO platform.organizations(id, name) VALUES (pg_temp.n410_id(1), 'N410 Fictional organization');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.n410_id(100 + n), 'n410-' || n || '@example.invalid', '{}'::JSONB FROM n410_actors;
INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES (pg_temp.n410_id(199), 'n410-none@example.invalid', '{}'::JSONB);
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.n410_id(200 + n), pg_temp.n410_id(100 + n), 'N410 Actor ' || n, 'active', 1 FROM n410_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  SELECT pg_temp.n410_id(300 + n), pg_temp.n410_id(1), pg_temp.n410_id(200 + n), 'active', a.coarse,
    CASE WHEN a.coarse IS NULL THEN NULL ELSE (SELECT id FROM platform.role_bundle_versions
      WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1) END
  FROM n410_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE id = pg_temp.n410_id(301);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.n410_id(401), pg_temp.n410_id(1), 'organization', pg_temp.n410_id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  VALUES (pg_temp.n410_id(1), pg_temp.n410_id(301), pg_temp.n410_id(401), 1, 1, TRUE, 'system',
    'N410 synthetic organization scope', pg_temp.n410_id(601)),
  (pg_temp.n410_id(1), pg_temp.n410_id(305), pg_temp.n410_id(401), 1, 1, TRUE, 'system',
    'N410 synthetic Student organization scope', pg_temp.n410_id(605));
INSERT INTO platform.staff_departments(id, organization_id, name) VALUES
  (pg_temp.n410_id(901), pg_temp.n410_id(1), 'N410 Sales'),
  (pg_temp.n410_id(902), pg_temp.n410_id(1), 'N410 Admissions');
INSERT INTO platform.staff_organizational_details(organization_id, membership_id, department_id) VALUES
  (pg_temp.n410_id(1), pg_temp.n410_id(302), pg_temp.n410_id(901)),
  (pg_temp.n410_id(1), pg_temp.n410_id(303), pg_temp.n410_id(902)),
  (pg_temp.n410_id(1), pg_temp.n410_id(304), pg_temp.n410_id(902)),
  (pg_temp.n410_id(1), pg_temp.n410_id(306), pg_temp.n410_id(902));

CREATE TEMP TABLE n410_roles(role_id UUID, label TEXT, keys JSONB, request_base INTEGER);
INSERT INTO n410_roles VALUES
 (pg_temp.n410_id(1101), 'Admissions', '["ai.draft.request","ai.draft.review","application.manage","case.lifecycle.change","case.read.full","case.read.summary","case.route.manage","case.update.append","case.workflow.read","client.read","communication.manual.send","communication.read.full","decision.manage","decision.read","document.download","document.extract","document.manage","document.read.full","document.review","document.upload","finance.read.summary","finance.stop.create","lead.read","notification.create","post.contract.manage","profile.manage","profile.read.full","staff.task.complete","staff.task.edit","staff.task.read","task.assign","task.create","task.manage","task.visibility.manage","visa.manage"]', 1110),
 (pg_temp.n410_id(1102), 'Admissions Manager', '["ai.draft.request","ai.draft.review","application.manage","case.curator.assign","case.lifecycle.change","case.read.full","case.read.summary","case.route.manage","case.update.append","case.workflow.read","client.read","communication.manual.send","communication.read.full","decision.manage","decision.read","document.download","document.extract","document.manage","document.read.full","document.review","document.upload","finance.read.summary","finance.stop.create","lead.read","notification.create","post.contract.manage","profile.manage","profile.read.full","staff.task.complete","staff.task.edit","staff.task.read","task.assign","task.create","task.manage","task.visibility.manage","visa.manage"]', 1120),
 (pg_temp.n410_id(1103), 'Sales Manager', '["ai.draft.request","ai.draft.review","case.read.summary","case.workflow.read","client.read","communication.manual.send","communication.read.full","communication.read.summary","contract.draft.manage","contract.evidence.confirm","document.read.sales","finance.event.confirm","finance.first.payment.confirm","finance.read.summary","lead.read","lead.sales.owner.assign","lead.sales.workflow.manage","sales.register.manage","sales.register.read","staff.task.complete","staff.task.edit","staff.task.read","task.create"]', 1130);
CREATE TEMP TABLE n410_grants(membership INTEGER, role_id UUID, scope JSONB);
INSERT INTO n410_grants VALUES
 (302, pg_temp.n410_id(1103), jsonb_build_object('kind', 'department', 'key', pg_temp.n410_id(901), 'resourceKind', NULL)),
 (303, pg_temp.n410_id(1102), jsonb_build_object('kind', 'department', 'key', pg_temp.n410_id(902), 'resourceKind', NULL)),
 (304, pg_temp.n410_id(1101), jsonb_build_object('kind', 'own', 'key', NULL, 'resourceKind', NULL)),
 (306, pg_temp.n410_id(1101), jsonb_build_object('kind', 'own', 'key', NULL, 'resourceKind', NULL));
CREATE TEMP TABLE n410_versions AS SELECT m.id AS membership_id, p.access_version
  FROM platform.organization_memberships m JOIN platform.profiles p ON p.id = m.profile_id
  WHERE m.organization_id = pg_temp.n410_id(1);
GRANT SELECT ON n410_roles, n410_grants, n410_versions TO authenticated;

SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.n410_id(101),
  'claims', jsonb_build_object('sub', pg_temp.n410_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS n410_admin_setup \gset
SET LOCAL request.jwt.claims TO :'n410_admin_setup';
SET LOCAL ROLE authenticated;
DO $n410_roles$
DECLARE r RECORD; published JSONB; m INTEGER; items JSONB; bindings JSONB; bundles JSONB := '{}'::JSONB;
BEGIN
  FOR r IN SELECT * FROM n410_roles ORDER BY request_base LOOP
    PERFORM platform.staff_role_command(pg_temp.n410_id(1), r.role_id, 0, 'create',
      jsonb_build_object('label', 'N410 ' || r.label, 'description', 'Migration 410 synthetic role',
        'permissionKeys', r.keys), 'N410 create role', pg_temp.n410_id(r.request_base + 1));
    published := platform.staff_role_publish(pg_temp.n410_id(1), r.role_id, 1,
      platform.staff_role_impact(pg_temp.n410_id(1), r.role_id, 1) ->> 'impactFingerprint',
      'N410 publish role', pg_temp.n410_id(r.request_base + 2));
    bundles := bundles || jsonb_build_object(r.role_id::TEXT, published ->> 'bundleId');
  END LOOP;
  FOR m IN SELECT DISTINCT membership FROM n410_grants ORDER BY 1 LOOP
    SELECT jsonb_agg(jsonb_build_object('roleId', g.role_id, 'scope', g.scope) ORDER BY g.role_id),
      jsonb_agg(jsonb_build_object('roleId', g.role_id, 'roleVersion', 2,
        'bundleId', (bundles ->> g.role_id::TEXT)::UUID, 'bundleVersion', 1) ORDER BY g.role_id)
      INTO items, bindings FROM n410_grants g WHERE g.membership = m;
    PERFORM platform.staff_role_assignments_save(pg_temp.n410_id(1), pg_temp.n410_id(m),
      (SELECT access_version FROM n410_versions WHERE membership_id = pg_temp.n410_id(m)), items, bindings,
      'N410 grant roles', pg_temp.n410_id(2000 + m));
  END LOOP;
END
$n410_roles$;
RESET ROLE;
SELECT platform_private.admissions_direct_grant_curator_roles('N410 publication') IS NOT NULL AS n410_published;
SELECT pg_temp.n410_assert((SELECT array_agg(n ORDER BY n) FROM unnest(ARRAY[301, 302, 303, 304, 306]) n
    WHERE platform_private.staff_has_permission(pg_temp.n410_id(1), pg_temp.n410_id(n), 'case.create.direct'))
  = ARRAY[301, 303, 304, 306], 'fixture: Admin, the manager and both curators hold case.create.direct; Sales does not');

UPDATE n410_actors a SET claims = (platform_private.custom_access_token_hook(jsonb_build_object(
  'user_id', pg_temp.n410_id(100 + a.n),
  'claims', jsonb_build_object('sub', pg_temp.n410_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT;
SELECT claims AS n410_admin FROM n410_actors WHERE n = 1 \gset
SELECT claims AS n410_sales_manager FROM n410_actors WHERE n = 2 \gset
SELECT claims AS n410_manager FROM n410_actors WHERE n = 3 \gset
SELECT claims AS n410_a FROM n410_actors WHERE n = 4 \gset
SELECT claims AS n410_student FROM n410_actors WHERE n = 5 \gset
SELECT claims AS n410_b FROM n410_actors WHERE n = 6 \gset
SELECT jsonb_build_object('sub', pg_temp.n410_id(199), 'role', 'authenticated')::TEXT AS n410_no_member \gset

-- Leads, through the real commands every intake uses:
--  L1 a manual sales lead owned by the Sales Manager, typed in the national spelling, with a confirmed contract;
--  L2 a website-like lead with no owner and no sale, a bare 9-digit phone and an e-mail;
--  L3 a lead that will be closed; L4 a lead whose person already has a case of its own (another lead).
SET LOCAL request.jwt.claims TO :'n410_sales_manager';
SET LOCAL ROLE authenticated;
SELECT platform.create_manual_sales_lead(pg_temp.n410_id(1), pg_temp.n410_id(5001), 'N410 Lead One', '0555 410 001', NULL,
  'office', pg_temp.n410_id(302)) ->> 'lead_id' AS n410_l1 \gset
RESET ROLE;
SELECT l.client_id AS n410_l1_client FROM platform.leads l WHERE l.id = :'n410_l1'::UUID \gset
INSERT INTO platform.lead_admissions_gates(organization_id, lead_id) VALUES (pg_temp.n410_id(1), :'n410_l1'::UUID)
  ON CONFLICT DO NOTHING;
UPDATE platform.lead_admissions_gates SET contract_confirmed = TRUE, contract_confirmed_by_membership_id = pg_temp.n410_id(302),
  contract_confirmed_by_profile_id = pg_temp.n410_id(202), contract_confirmed_at = statement_timestamp(),
  contract_evidence_reference = 'n410-synthetic-contract', gate_version = gate_version + 1
WHERE organization_id = pg_temp.n410_id(1) AND lead_id = :'n410_l1'::UUID;
SELECT platform_private.create_or_link_client(pg_temp.n410_id(1), 'N410 Lead Two', 'N410-Two@Example.invalid',
  '555410002', 'n410-fixture', 'client', 'two', 'staff_recorded', statement_timestamp()) AS n410_l2_client \gset
SELECT platform_private.create_or_link_lead(pg_temp.n410_id(1), :'n410_l2_client'::UUID, NULL, 'new', 'website',
  'n410-fixture', 'lead', 'two', 'staff_recorded', statement_timestamp()) AS n410_l2 \gset
SELECT platform_private.create_or_link_client(pg_temp.n410_id(1), 'N410 Lead Three', NULL,
  '+996 555 410 003', 'n410-fixture', 'client', 'three', 'staff_recorded', statement_timestamp()) AS n410_l3_client \gset
SELECT platform_private.create_or_link_lead(pg_temp.n410_id(1), :'n410_l3_client'::UUID, NULL, 'new', 'office',
  'n410-fixture', 'lead', 'three', 'staff_recorded', statement_timestamp()) AS n410_l3 \gset
UPDATE platform.leads SET lifecycle_state = 'disqualified' WHERE id = :'n410_l3'::UUID;

CREATE TEMP TABLE n410_before AS SELECT
  (SELECT count(*) FROM platform.clients WHERE organization_id = pg_temp.n410_id(1)) AS clients,
  (SELECT count(*) FROM platform.leads WHERE organization_id = pg_temp.n410_id(1)) AS leads,
  (SELECT count(*) FROM platform_private.sales_register WHERE organization_id = pg_temp.n410_id(1)) AS register_rows,
  (SELECT count(*) FROM platform.sales_admissions_handoffs WHERE organization_id = pg_temp.n410_id(1)) AS handoffs;

-- ---------------------------------------------------------------------------
-- 1. The search: who may, what it finds.
-- ---------------------------------------------------------------------------
SET LOCAL request.jwt.claims TO :'n410_sales_manager';
SET LOCAL ROLE authenticated;
SELECT pg_temp.n410_assert(pg_temp.n410_search('N410') LIKE '42501:admissions_direct_forbidden%', 'Sales may not search');
SET LOCAL request.jwt.claims TO :'n410_student';
SELECT pg_temp.n410_assert(pg_temp.n410_search('N410') LIKE '42501:admissions_direct_forbidden%', 'the Student may not search');
SET LOCAL request.jwt.claims TO :'n410_no_member';
SELECT pg_temp.n410_assert(pg_temp.n410_search('N410') LIKE '42501:admissions_direct_forbidden%', 'no membership may not search');
RESET ROLE;
SET LOCAL ROLE anon;
SELECT pg_temp.n410_assert(pg_temp.n410_search('N410') LIKE '42501:%', 'anon may not search');
RESET ROLE;

SET LOCAL request.jwt.claims TO :'n410_a';
SET LOCAL ROLE authenticated;
SELECT platform.admissions_lead_pick_v1(pg_temp.n410_id(1), 'n410 lead') AS n410_by_name \gset
SELECT pg_temp.n410_assert((SELECT array_agg(x ->> 'display_name' ORDER BY x ->> 'display_name')
    FROM jsonb_array_elements(:'n410_by_name'::JSONB -> 'leads') x) = ARRAY['N410 Lead One', 'N410 Lead Two'],
  'a curator finds the open leads by name, case-insensitive; the closed lead is not listed');
SELECT pg_temp.n410_assert((SELECT (x ->> 'sale_recorded')::BOOLEAN AND x ->> 'student_case_id' IS NULL
      AND x ->> 'sales_owner_name' = 'N410 Actor 2' AND x ->> 'phone' = '0555410001'
    FROM jsonb_array_elements(:'n410_by_name'::JSONB -> 'leads') x WHERE x ->> 'lead_id' = :'n410_l1'),
  'L1: sale recorded (confirmed contract), seller named, phone as sales stored it, no case yet');
SELECT pg_temp.n410_assert((SELECT NOT (x ->> 'sale_recorded')::BOOLEAN AND x -> 'sales_owner_name' = 'null'::JSONB
    FROM jsonb_array_elements(:'n410_by_name'::JSONB -> 'leads') x WHERE x ->> 'lead_id' = :'n410_l2'),
  'L2: no sale recorded, no seller');
SELECT pg_temp.n410_assert((SELECT array_agg(x ->> 'lead_id') FROM jsonb_array_elements(
    platform.admissions_lead_pick_v1(pg_temp.n410_id(1), '+996 555 410 001') -> 'leads') x) = ARRAY[:'n410_l1'],
  'the E.164 spelling finds a lead stored in the national spelling');
SELECT pg_temp.n410_assert((SELECT array_agg(x ->> 'lead_id') FROM jsonb_array_elements(
    platform.admissions_lead_pick_v1(pg_temp.n410_id(1), '0555410002') -> 'leads') x) = ARRAY[:'n410_l2'],
  'the national spelling finds a lead stored as 9 digits');
SELECT pg_temp.n410_assert(jsonb_array_length(platform.admissions_lead_pick_v1(pg_temp.n410_id(1), 'N') -> 'leads') = 0,
  'a query shorter than 2 characters lists nothing');
SELECT pg_temp.n410_assert(pg_temp.n410_search(repeat('x', 101)) LIKE '22023:admissions_direct_invalid:query%',
  'a query longer than 100 characters is refused');
RESET ROLE;

-- ---------------------------------------------------------------------------
-- 2. A curator creates the case from L1 for itself.
-- ---------------------------------------------------------------------------
SET LOCAL request.jwt.claims TO :'n410_a';
SET LOCAL ROLE authenticated;
SELECT platform.create_admissions_case_from_lead_v1(pg_temp.n410_id(1), pg_temp.n410_id(5101), :'n410_l1'::UUID,
  jsonb_build_object('country', 'CN', 'curatorMembershipId', pg_temp.n410_id(304)::TEXT, 'pipelineStage', 'documents'))
  AS n410_r1 \gset
RESET ROLE;
SELECT :'n410_r1'::JSONB ->> 'student_case_id' AS n410_c1 \gset
SELECT pg_temp.n410_assert(:'n410_r1'::JSONB ->> 'status' = 'created' AND :'n410_r1'::JSONB ->> 'state' = 'active'
    AND (:'n410_r1'::JSONB ->> 'lead_picked')::BOOLEAN AND (:'n410_r1'::JSONB ->> 'lead_taken')::BOOLEAN
    AND :'n410_r1'::JSONB ->> 'lead_id' = :'n410_l1' AND :'n410_r1'::JSONB ->> 'client_id' = :'n410_l1_client'
    AND :'n410_r1'::JSONB ->> 'curator_membership_id' = pg_temp.n410_id(304)::TEXT
    AND NOT (:'n410_r1'::JSONB ->> 'replayed')::BOOLEAN,
  'the receipt: created, active with the curator, on the picked lead and its client, lead_picked');
SELECT pg_temp.n410_assert((SELECT c.canonical_lead_id = :'n410_l1'::UUID AND c.canonical_client_id = :'n410_l1_client'::UUID
    AND c.source_key = 'admissions-direct:' || :'n410_l1' AND c.student_display_name = 'N410 Lead One'
    AND c.target_country = 'CN' AND c.pipeline_stage = 'documents'
    AND c.responsible_sales_membership_id = pg_temp.n410_id(302)
    FROM platform.student_cases c WHERE c.id = :'n410_c1'::UUID),
  'the case: lead, client, name from the client, country and stage of the form, seller = the lead''s owner');
SELECT pg_temp.n410_assert((SELECT f.value FROM platform.student_profile_fields f
    WHERE f.student_case_id = :'n410_c1'::UUID AND f.field_key = 'mobile_phone') = '+996555410001',
  'the анкета phone is the client''s number in the one stored form');
SELECT pg_temp.n410_assert((SELECT l.lifecycle_state = 'open' AND l.interest_direction = 'CN'
    FROM platform.leads l WHERE l.id = :'n410_l1'::UUID), 'the lead stays open; its direction follows the form');
SELECT pg_temp.n410_assert((SELECT h.evidence = 'admissions' AND h.student_case_id = :'n410_c1'::UUID
    FROM platform_private.sales_lead_handoffs(pg_temp.n410_id(1), ARRAY[:'n410_l1'::UUID]) h),
  'the lead is handed off: evidence admissions, this case');
SELECT pg_temp.n410_assert(platform_private.sales_lead_stage('open', 'new', TRUE) = 'handed_off',
  'an open handed-off lead is «Переданы» on the sales board');
SET LOCAL request.jwt.claims TO :'n410_sales_manager';
SET LOCAL ROLE authenticated;
SELECT pg_temp.n410_assert((SELECT (x ->> 'completed')::BOOLEAN FROM jsonb_array_elements(
    platform.staff_sales_handoff_facts(pg_temp.n410_id(1), ARRAY[:'n410_l1'::UUID]) -> 'leads') x),
  'Sales read the lead as handed off (staff_sales_handoff_facts)');
RESET ROLE;
SELECT pg_temp.n410_assert((SELECT clients FROM n410_before) = (SELECT count(*) FROM platform.clients WHERE organization_id = pg_temp.n410_id(1))
    AND (SELECT leads FROM n410_before) = (SELECT count(*) FROM platform.leads WHERE organization_id = pg_temp.n410_id(1))
    AND (SELECT register_rows FROM n410_before) = (SELECT count(*) FROM platform_private.sales_register WHERE organization_id = pg_temp.n410_id(1))
    AND (SELECT handoffs FROM n410_before) = (SELECT count(*) FROM platform.sales_admissions_handoffs WHERE organization_id = pg_temp.n410_id(1)),
  'no new client or lead, no 088 handoff row and no sales report row');
SELECT pg_temp.n410_assert((SELECT (a.after_state ->> 'lead_picked')::BOOLEAN AND a.actor_membership_id = pg_temp.n410_id(304)
    FROM platform.audit_events a WHERE a.organization_id = pg_temp.n410_id(1) AND a.action = 'case.create'
      AND a.resource_id = :'n410_c1'::UUID), 'the journal row case.create says lead_picked, by the curator');

-- 3. Repeat and race-by-retry: the same request is the same receipt; another pick of the lead names the case.
SET LOCAL request.jwt.claims TO :'n410_a';
SET LOCAL ROLE authenticated;
SELECT pg_temp.n410_assert((platform.create_admissions_case_from_lead_v1(pg_temp.n410_id(1), pg_temp.n410_id(5101), :'n410_l1'::UUID,
    jsonb_build_object('country', 'CN', 'curatorMembershipId', pg_temp.n410_id(304)::TEXT, 'pipelineStage', 'documents'))
    ->> 'replayed')::BOOLEAN, 'a repeat of the same request is replayed');
SELECT pg_temp.n410_assert(pg_temp.n410_pick(5101, :'n410_l1'::UUID, jsonb_build_object('country', 'MY',
    'curatorMembershipId', pg_temp.n410_id(304)::TEXT)) LIKE '22023:admissions_direct_request_conflict%',
  'the same request with other data is a conflict');
SET LOCAL request.jwt.claims TO :'n410_b';
SELECT pg_temp.n410_assert(pg_temp.n410_pick(5102, :'n410_l1'::UUID, jsonb_build_object('curatorMembershipId', pg_temp.n410_id(306)::TEXT))
    LIKE 'PT409:admissions_direct_case_exists%', 'a second pick of the lead is refused');
SELECT pg_temp.n410_assert(pg_temp.n410_error_detail(pg_temp.n410_pick_sql(5103, :'n410_l1'::UUID,
    jsonb_build_object('curatorMembershipId', pg_temp.n410_id(306)::TEXT))) = :'n410_c1',
  'the refusal names the case («Открыть дело»)');
SELECT pg_temp.n410_assert((SELECT x ->> 'student_case_id' FROM jsonb_array_elements(
    platform.admissions_lead_pick_v1(pg_temp.n410_id(1), 'N410 Lead One') -> 'leads') x) = :'n410_c1',
  'the search now shows the case of L1');
RESET ROLE;
SELECT pg_temp.n410_assert((SELECT count(*) FROM platform.student_cases WHERE canonical_lead_id = :'n410_l1'::UUID) = 1,
  'one case on the lead');

-- ---------------------------------------------------------------------------
-- 4. A lead without a sale: the manager leaves it without a curator → «Ждут куратора».
-- ---------------------------------------------------------------------------
SET LOCAL request.jwt.claims TO :'n410_a';
SET LOCAL ROLE authenticated;
SELECT pg_temp.n410_assert(pg_temp.n410_pick(5201, :'n410_l2'::UUID, jsonb_build_object('curatorMembershipId', pg_temp.n410_id(306)::TEXT))
    LIKE '42501:admissions_direct_curator_forbidden%', 'a curator may not name another curator (281 rule)');
SET LOCAL request.jwt.claims TO :'n410_manager';
SELECT platform.create_admissions_case_from_lead_v1(pg_temp.n410_id(1), pg_temp.n410_id(5202), :'n410_l2'::UUID, NULL) AS n410_r2 \gset
RESET ROLE;
SELECT :'n410_r2'::JSONB ->> 'student_case_id' AS n410_c2 \gset
SELECT pg_temp.n410_assert(:'n410_r2'::JSONB ->> 'state' = 'pending' AND :'n410_r2'::JSONB -> 'curator_membership_id' = 'null'::JSONB
    AND (:'n410_r2'::JSONB ->> 'lead_picked')::BOOLEAN, 'a lead without a sale is accepted; without a curator the case is pending');
SELECT pg_temp.n410_assert(platform_private.admissions_attention_flags(:'n410_c2'::UUID) = ARRAY['needs_curator'],
  'the curator-less case waits in «Ждут куратора»');
SELECT pg_temp.n410_assert((SELECT c.responsible_sales_membership_id IS NULL AND c.target_country IS NULL
      AND c.student_display_name = 'N410 Lead Two'
    FROM platform.student_cases c WHERE c.id = :'n410_c2'::UUID),
  'no seller when the lead has no owner; no country without one in the form or a single-country direction');
SELECT pg_temp.n410_assert((SELECT array_agg(f.field_key || '=' || f.value ORDER BY f.field_key) FROM platform.student_profile_fields f
    WHERE f.student_case_id = :'n410_c2'::UUID AND f.field_key IN ('mobile_phone', 'student_email'))
  = ARRAY['mobile_phone=+996555410002', 'student_email=n410-two@example.invalid'],
  'a 9-digit phone becomes +996…; the e-mail is taken in the анкета form');

-- ---------------------------------------------------------------------------
-- 5. Refusals.
-- ---------------------------------------------------------------------------
SET LOCAL request.jwt.claims TO :'n410_a';
SET LOCAL ROLE authenticated;
SELECT pg_temp.n410_assert(pg_temp.n410_pick(5301, :'n410_l3'::UUID, jsonb_build_object('curatorMembershipId', pg_temp.n410_id(304)::TEXT)) LIKE 'PT409:admissions_direct_lead_unavailable%',
  'a closed lead is unavailable');
SELECT pg_temp.n410_assert(pg_temp.n410_pick(5302, pg_temp.n410_id(9999), jsonb_build_object('curatorMembershipId', pg_temp.n410_id(304)::TEXT)) LIKE 'PT409:admissions_direct_lead_unavailable%',
  'an unknown lead is unavailable');
SELECT pg_temp.n410_assert(pg_temp.n410_pick(5303, :'n410_l2'::UUID, jsonb_build_object('student', jsonb_build_object('name', 'X')))
    LIKE '22023:admissions_direct_invalid:payload%', 'the payload is strict: the person comes from the lead');
SELECT pg_temp.n410_assert(pg_temp.n410_error(format('SELECT platform.create_admissions_case_from_lead_v1(%L, %L, NULL, NULL)',
    pg_temp.n410_id(1), pg_temp.n410_id(5304))) LIKE '22023:admissions_direct_invalid:leadId%', 'a lead is required');
SET LOCAL request.jwt.claims TO :'n410_sales_manager';
SELECT pg_temp.n410_assert(pg_temp.n410_pick(5305, :'n410_l2'::UUID, NULL) LIKE '42501:admissions_direct_forbidden%',
  'Sales may not create');
SET LOCAL request.jwt.claims TO :'n410_student';
SELECT pg_temp.n410_assert(pg_temp.n410_pick(5306, :'n410_l2'::UUID, NULL) LIKE '42501:admissions_direct_forbidden%',
  'the Student may not create');
SET LOCAL request.jwt.claims TO :'n410_no_member';
SELECT pg_temp.n410_assert(pg_temp.n410_pick(5307, :'n410_l2'::UUID, NULL) LIKE '42501:admissions_direct_forbidden%',
  'no membership may not create');
RESET ROLE;
SET LOCAL ROLE anon;
SELECT pg_temp.n410_assert(pg_temp.n410_pick(5308, :'n410_l2'::UUID, NULL) LIKE '42501:%', 'anon may not create');
RESET ROLE;
SET LOCAL request.jwt.claims TO '';
SET LOCAL ROLE service_role;
SELECT pg_temp.n410_assert(pg_temp.n410_error(format('SELECT platform.import_admissions_student_case_v1(%L, %L, %L, %L, %L::JSONB, %L)',
    pg_temp.n410_id(1), pg_temp.n410_id(301), 'n410-import-test', 'ref-1',
    jsonb_build_object('student', jsonb_build_object('name', 'N410 Import'), 'leadId', :'n410_l2')::TEXT, 'N410 import'))
  LIKE '22023:admissions_direct_invalid:leadId%', 'the import refuses leadId');
RESET ROLE;

-- 6. A lead whose person already has a case: L4's client shares L1's number; «Новый студент» names the case too.
SELECT platform_private.create_or_link_client(pg_temp.n410_id(1), 'N410 Lead Four', NULL,
  '996555410001', 'n410-fixture', 'client', 'four', 'staff_recorded', statement_timestamp()) AS n410_l4_client \gset
SELECT platform_private.create_or_link_lead(pg_temp.n410_id(1), :'n410_l4_client'::UUID, NULL, 'new', 'office',
  'n410-fixture', 'lead', 'four', 'staff_recorded', statement_timestamp()) AS n410_l4 \gset
SET LOCAL request.jwt.claims TO :'n410_a';
SET LOCAL ROLE authenticated;
SELECT pg_temp.n410_assert(pg_temp.n410_error_detail(pg_temp.n410_pick_sql(5401, :'n410_l4'::UUID,
    jsonb_build_object('curatorMembershipId', pg_temp.n410_id(304)::TEXT))) = :'n410_c1',
  'one person, one card: the same number with a case in work names that case');
SELECT pg_temp.n410_assert(pg_temp.n410_error_detail(format('SELECT platform.create_admissions_student_case_v1(%L, %L, %L::JSONB)',
    pg_temp.n410_id(1), pg_temp.n410_id(5402), jsonb_build_object('student', jsonb_build_object('name', 'N410 Again',
      'phone', '+996 555 410 001'), 'curatorMembershipId', pg_temp.n410_id(304)::TEXT)::TEXT)) = :'n410_c1',
  '«Новый студент» for a person with a case names the case in DETAIL');
RESET ROLE;

SELECT 'A410_ADMISSIONS_CASE_FROM_LEAD_SUITE_PASSED' AS n410_suite_marker;
ROLLBACK;
