\set ON_ERROR_STOP on
-- Boundary suite for the sales cohort facts (shared with the Director's report) and the sales dashboard of «Сегодня»
-- (31.12.2026, agents fix plan 01.01.2027). Runs right after the dashboard migration, matched by name, in one
-- transaction that is rolled back; synthetic organization, staff, leads and numbers only. Fixture rows are written with
-- triggers off: only the two reads are under test.
--
-- Proves: periods are Bishkek days and the previous period stops at this hour; sources are split (WhatsApp, Instagram, сайт,
-- другое, amoCRM transfer, auto call leads), the total holds all but the auto call leads, and a deal merely linked to an
-- existing card is not a transfer; no previous period that starts before the transfer day is compared; «квалифицирован»
-- and «передан» are the «Маркетинг» answers; a meeting counts only when marked (stage or a recorded move that changed the
-- stage); a lead closed as a partner («Это партнёр») is counted nowhere; the head (organization-wide «назначать
-- ответственных») and the admin see the department, a salesperson only own leads, a department-scoped head too; a curator
-- and anon get nothing; the private helpers stay closed.
BEGIN;
SET LOCAL TIME ZONE 'UTC';
\echo SALES_CONVERSION_SUITE_START

CREATE FUNCTION pg_temp.a513_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('51300000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a513_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A513: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.a513_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; saved TEXT := current_setting('request.jwt.claims', TRUE); v_state TEXT; v_message TEXT;
BEGIN
  PERFORM set_config('request.jwt.claims', COALESCE(p_claims, ''), TRUE);
  EXECUTE format('SET LOCAL ROLE %I', p_role);
  BEGIN
    EXECUTE p_sql INTO result;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
    result := jsonb_build_object('error', v_state, 'message', v_message);
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', COALESCE(saved, ''), TRUE);
  RETURN COALESCE(result, 'null'::JSONB);
END
$$;
GRANT EXECUTE ON FUNCTION pg_temp.a513_id(INTEGER), pg_temp.a513_assert(BOOLEAN, TEXT) TO authenticated, anon;

-- ---------------------------------------------------------------------------
-- Staff: 1 system admin, 2 head of sales (organization), 3 and 4 salespeople (own), 5 curator, 6 head scoped to a department.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE a513_actors(n INTEGER, coarse platform.business_role, claims TEXT);
INSERT INTO a513_actors(n, coarse) VALUES (1, 'admin'), (2, NULL), (3, NULL), (4, NULL), (5, NULL), (6, NULL);
INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.a513_id(1), 'A513 Fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a513_id(100 + n), 'a513-' || n || '@example.invalid', '{}'::JSONB FROM a513_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a513_id(200 + n), pg_temp.a513_id(100 + n), 'A513 Actor ' || n, 'active', 1 FROM a513_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  SELECT pg_temp.a513_id(300 + a.n), pg_temp.a513_id(1), pg_temp.a513_id(200 + a.n), 'active', a.coarse,
    CASE WHEN a.coarse IS NULL THEN NULL ELSE (SELECT id FROM platform.role_bundle_versions
      WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1) END
  FROM a513_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE id = pg_temp.a513_id(301);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.a513_id(401), pg_temp.a513_id(1), 'organization', pg_temp.a513_id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  VALUES (pg_temp.a513_id(1), pg_temp.a513_id(301), pg_temp.a513_id(401), 1, 1, TRUE, 'system', 'A513 synthetic scope',
    pg_temp.a513_id(601));
INSERT INTO platform.staff_departments(id, organization_id, name) VALUES (pg_temp.a513_id(901), pg_temp.a513_id(1), 'A513 Sales');
INSERT INTO platform.staff_organizational_details(organization_id, membership_id, department_id)
  SELECT pg_temp.a513_id(1), pg_temp.a513_id(300 + n), pg_temp.a513_id(901) FROM a513_actors WHERE n IN (2, 3, 4, 6);

CREATE TEMP TABLE a513_roles(role_id UUID, label TEXT, keys JSONB, request_base INTEGER);
INSERT INTO a513_roles VALUES
 (pg_temp.a513_id(1101), 'Sales Manager', '["client.read","lead.read","lead.sales.owner.assign","lead.sales.workflow.manage","sales.register.read","staff.task.read"]', 1110),
 (pg_temp.a513_id(1102), 'Sales', '["client.read","lead.read","lead.sales.workflow.manage","sales.register.read","staff.task.read"]', 1120),
 (pg_temp.a513_id(1103), 'Admissions', '["client.read","lead.read","case.read.full","staff.task.read"]', 1130);
CREATE TEMP TABLE a513_grants(membership INTEGER, role_id UUID, scope JSONB);
INSERT INTO a513_grants VALUES
 (302, pg_temp.a513_id(1101), jsonb_build_object('kind', 'organization', 'key', pg_temp.a513_id(1), 'resourceKind', NULL)),
 (303, pg_temp.a513_id(1102), jsonb_build_object('kind', 'own', 'key', NULL, 'resourceKind', NULL)),
 (304, pg_temp.a513_id(1102), jsonb_build_object('kind', 'own', 'key', NULL, 'resourceKind', NULL)),
 (305, pg_temp.a513_id(1103), jsonb_build_object('kind', 'own', 'key', NULL, 'resourceKind', NULL)),
 (306, pg_temp.a513_id(1101), jsonb_build_object('kind', 'department', 'key', pg_temp.a513_id(901), 'resourceKind', NULL));
CREATE TEMP TABLE a513_versions AS SELECT m.id AS membership_id, p.access_version
  FROM platform.organization_memberships m JOIN platform.profiles p ON p.id = m.profile_id
  WHERE m.organization_id = pg_temp.a513_id(1);
GRANT SELECT ON a513_roles, a513_grants, a513_versions TO authenticated;

SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a513_id(101),
  'claims', jsonb_build_object('sub', pg_temp.a513_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS a513_setup \gset
SET LOCAL request.jwt.claims TO :'a513_setup';
SET LOCAL ROLE authenticated;
DO $a513_roles_setup$
DECLARE r RECORD; published JSONB; m INTEGER; items JSONB; bindings JSONB; bundles JSONB := '{}'::JSONB;
BEGIN
  FOR r IN SELECT * FROM a513_roles ORDER BY request_base LOOP
    PERFORM platform.staff_role_command(pg_temp.a513_id(1), r.role_id, 0, 'create',
      jsonb_build_object('label', 'A513 ' || r.label, 'description', 'Synthetic role of the dashboard suite',
        'permissionKeys', r.keys), 'A513 create role', pg_temp.a513_id(r.request_base + 1));
    published := platform.staff_role_publish(pg_temp.a513_id(1), r.role_id, 1,
      platform.staff_role_impact(pg_temp.a513_id(1), r.role_id, 1) ->> 'impactFingerprint',
      'A513 publish role', pg_temp.a513_id(r.request_base + 2));
    bundles := bundles || jsonb_build_object(r.role_id::TEXT, published ->> 'bundleId');
  END LOOP;
  FOR m IN SELECT DISTINCT membership FROM a513_grants ORDER BY 1 LOOP
    SELECT jsonb_agg(jsonb_build_object('roleId', g.role_id, 'scope', g.scope) ORDER BY g.role_id),
      jsonb_agg(jsonb_build_object('roleId', g.role_id, 'roleVersion', 2,
        'bundleId', (bundles ->> g.role_id::TEXT)::UUID, 'bundleVersion', 1) ORDER BY g.role_id)
      INTO items, bindings FROM a513_grants g WHERE g.membership = m;
    PERFORM platform.staff_role_assignments_save(pg_temp.a513_id(1), pg_temp.a513_id(m),
      (SELECT access_version FROM a513_versions WHERE membership_id = pg_temp.a513_id(m)), items, bindings,
      'A513 grant roles', pg_temp.a513_id(2000 + m));
  END LOOP;
END
$a513_roles_setup$;
RESET ROLE;
UPDATE a513_actors a SET claims = (platform_private.custom_access_token_hook(jsonb_build_object(
  'user_id', pg_temp.a513_id(100 + a.n),
  'claims', jsonb_build_object('sub', pg_temp.a513_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT;
SELECT claims AS a513_admin FROM a513_actors WHERE n = 1 \gset
SELECT claims AS a513_head FROM a513_actors WHERE n = 2 \gset
SELECT claims AS a513_seller_a FROM a513_actors WHERE n = 3 \gset
SELECT claims AS a513_seller_b FROM a513_actors WHERE n = 4 \gset
SELECT claims AS a513_curator FROM a513_actors WHERE n = 5 \gset
SELECT claims AS a513_dept_head FROM a513_actors WHERE n = 6 \gset

-- ---------------------------------------------------------------------------
-- Leads. «late» is after this hour of that day (the previous period must not count it).
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE a513_clock AS
  SELECT now() AS at, date_trunc('day', now() AT TIME ZONE 'Asia/Bishkek') AT TIME ZONE 'Asia/Bishkek' AS day_start;
CREATE FUNCTION pg_temp.a513_ts(days_ago INTEGER, late BOOLEAN) RETURNS TIMESTAMPTZ LANGUAGE SQL STABLE AS $$
  SELECT c.day_start - days_ago * INTERVAL '1 day' + CASE
      WHEN late THEN (c.at - c.day_start) + (INTERVAL '1 day' - (c.at - c.day_start)) / 2
      ELSE (c.at - c.day_start) / 2 END
  FROM a513_clock c
$$;

-- k, owner (3 = A, 4 = B, NULL = ничей), source, stage, lifecycle, days ago, late, identifier, moved (recorded stage move)
CREATE TEMP TABLE a513_leads(k INTEGER, owner INTEGER, source TEXT, stage TEXT, lifecycle TEXT, age INTEGER, late BOOLEAN,
  ident TEXT, moved TEXT, handed BOOLEAN);
INSERT INTO a513_leads VALUES
  (1,  3,    'whatsapp',        'new',               'open',         0,  FALSE, NULL,      'unchanged_meeting', FALSE),
  (2,  3,    'instagram',       'qualified',         'open',         0,  FALSE, NULL,      NULL,                FALSE),
  (3,  4,    'website',         'meeting_scheduled', 'open',         3,  FALSE, NULL,      NULL,                FALSE),
  (4,  4,    'whatsapp_manual', 'meeting_completed', 'open',         6,  FALSE, NULL,      NULL,                FALSE),
  (5,  3,    'whatsapp',        'qualified',         'open',         3,  FALSE, NULL,      NULL,                TRUE),
  (6,  3,    'phone_call',      'new',               'open',         2,  FALSE, 'call',    NULL,                FALSE),
  (7,  4,    'phone_call',      'no_answer',         'open',         2,  FALSE, NULL,      NULL,                FALSE),
  (8,  3,    'other',           'potential',         'open',         5,  FALSE, 'amo_new', 'left_meeting',      FALSE),
  (9,  4,    'whatsapp',        'potential',         'open',         5,  FALSE, 'amo_old', NULL,                FALSE),
  (10, NULL, 'whatsapp',        'new',               'open',         1,  FALSE, NULL,      NULL,                FALSE),
  (11, 3,    'instagram',       'new',               'open',         1,  TRUE,  NULL,      NULL,                FALSE),
  (12, 4,    'whatsapp',        'no_answer',         'open',         10, FALSE, NULL,      'met_then_back',     FALSE),
  (13, 3,    'website',         'meeting_scheduled', 'disqualified', 20, FALSE, NULL,      NULL,                FALSE),
  (14, 4,    'instagram',       'new',               'open',         40, FALSE, 'amo_new', NULL,                FALSE),
  (15, 3,    'whatsapp',        'new',               'open',         60, FALSE, NULL,      NULL,                FALSE),
  (16, 3,    'sales_report',    'qualified',         'open',         0,  FALSE, NULL,      NULL,                FALSE),
  (17, 3,    'admissions_direct', 'qualified',       'open',         0,  FALSE, NULL,      NULL,                FALSE),
  (18, 4,    'other',           'new',               'open',         80, FALSE, 'amo_new', NULL,                FALSE),
  (19, 3,    'whatsapp',        'partnership',       'disqualified', 0,  FALSE, NULL,      NULL,                FALSE),
  (20, 3,    'whatsapp',        'qualified',         'open',         0,  FALSE, NULL,      NULL,                FALSE);

SET LOCAL session_replication_role = replica;
INSERT INTO platform.clients(id, organization_id, display_name, normalized_name, phone, normalized_phone)
SELECT pg_temp.a513_id(2000 + k), pg_temp.a513_id(1), 'A513 Client ' || k,
  platform_private.normalize_person_name('A513 Client ' || k), '+99655530' || lpad(k::TEXT, 4, '0'),
  platform_private.normalize_person_phone('+99655530' || lpad(k::TEXT, 4, '0'))
FROM a513_leads;
INSERT INTO platform.leads(id, organization_id, client_id, current_owner_membership_id, stage_key, source_key,
  lifecycle_state, created_at, updated_at)
SELECT pg_temp.a513_id(1000 + k), pg_temp.a513_id(1), pg_temp.a513_id(2000 + k), pg_temp.a513_id(300 + owner), stage,
  source, lifecycle::platform.lead_lifecycle_state, pg_temp.a513_ts(age, late), pg_temp.a513_ts(age, late)
FROM a513_leads;
INSERT INTO platform.external_identifiers(organization_id, source_system, external_object_type, external_identifier,
  lead_id, observed_at, imported_at, source_ref)
SELECT pg_temp.a513_id(1),
  CASE WHEN ident = 'call' THEN 'beeline_pbx' ELSE 'amocrm' END,
  CASE WHEN ident = 'call' THEN 'call_lead' ELSE 'lead' END,
  'a513-' || k, pg_temp.a513_id(1000 + k),
  CASE WHEN ident = 'amo_old' THEN now() - INTERVAL '120 days' ELSE pg_temp.a513_ts(age, late) END,
  -- The transfer day is lead 18, 70 days ago (outside every period); leads 8 and 14 came with a later sync. The older link
  -- of a deal to an existing card (lead 9) is not that day.
  CASE k WHEN 18 THEN now() - INTERVAL '70 days' WHEN 9 THEN now() - INTERVAL '100 days' ELSE now() END, 'a513-suite'
FROM a513_leads WHERE ident IS NOT NULL;
-- A recorded move: 1 — «meeting_scheduled» chosen but the stage did not change (must not count);
-- 12 — moved to «qualified», then to «meeting_completed», then back to «no_answer»;
-- 8 — transferred while on «meeting_completed» (no record of that) and moved on to «potential»: the meeting still counts.
CREATE TEMP TABLE a513_moves(n INTEGER, k INTEGER, desired TEXT, before_stage TEXT, after_stage TEXT);
INSERT INTO a513_moves VALUES
  (1, 1,  'meeting_scheduled', 'meeting_scheduled', 'meeting_scheduled'),
  (2, 12, 'qualified',         'new',               'qualified'),
  (3, 12, 'meeting_completed', 'meeting_scheduled', 'meeting_completed'),
  (4, 8,  'potential',         'meeting_completed', 'potential');
INSERT INTO platform_private.sales_lead_workflow_receipts(request_id, organization_id, actor_membership_id,
  actor_profile_id, lead_id, expected_workflow_version, desired_stage_key, clear_next_action,
  resulting_workflow_version, result)
SELECT pg_temp.a513_id(3000 + n), pg_temp.a513_id(1), pg_temp.a513_id(303), pg_temp.a513_id(203),
  pg_temp.a513_id(1000 + k), 1, desired, TRUE, 2, '{}'::JSONB FROM a513_moves;
INSERT INTO platform.audit_events(organization_id, actor_kind, actor_principal, action, resource_type, resource_id,
  before_state, after_state, reason, request_id)
SELECT pg_temp.a513_id(1), 'system', 'a513-suite', 'lead.sales.workflow.changed', 'lead', pg_temp.a513_id(1000 + k),
  jsonb_build_object('stage_key', before_stage), jsonb_build_object('stage_key', after_stage), 'A513 synthetic move',
  pg_temp.a513_id(3000 + n)
FROM a513_moves;
-- Lead 5 was handed to admissions (a completed handoff, as the board shows it).
INSERT INTO platform.student_cases(id, organization_id, responsible_sales_membership_id, current_curator_membership_id,
  source_key, student_display_name, state, handoff_at, current_scope_id, current_scope_version, canonical_lead_id,
  canonical_client_id)
SELECT pg_temp.a513_id(4000 + k), pg_temp.a513_id(1), pg_temp.a513_id(303), pg_temp.a513_id(305),
  'synthetic:a513:' || k, 'A513 Student ' || k, 'active', pg_temp.a513_ts(age, late) + INTERVAL '1 second',
  pg_temp.a513_id(401), 1, pg_temp.a513_id(1000 + k), pg_temp.a513_id(2000 + k)
FROM a513_leads WHERE handed;
INSERT INTO platform.sales_admissions_handoffs(id, organization_id, lead_id, client_id, student_case_id, source_key,
  handoff_mode, reason, actor_membership_id, actor_profile_id, admissions_owner_membership_id, gate_version,
  gate_state, workflow_version, sales_context, client_context, provenance, conversation_links, handed_off_at)
SELECT pg_temp.a513_id(5000 + k), pg_temp.a513_id(1), pg_temp.a513_id(1000 + k), pg_temp.a513_id(2000 + k),
  pg_temp.a513_id(4000 + k), 'canonical-lead:' || pg_temp.a513_id(1000 + k)::TEXT, 'normal', 'A513 synthetic handoff',
  pg_temp.a513_id(303), pg_temp.a513_id(203), pg_temp.a513_id(305), 1, 'satisfied', 1, '{}'::JSONB, '{}'::JSONB,
  '[]'::JSONB, '[]'::JSONB, pg_temp.a513_ts(age, late) + INTERVAL '1 second'
FROM a513_leads WHERE handed;
-- Lead 19 is a partner organization, not a student: closed with «Это партнёр» (514). Lead 3 has a direction of interest.
INSERT INTO platform_private.b2b_partners(id, organization_id, name, name_key, kind, source)
  VALUES (pg_temp.a513_id(8001), pg_temp.a513_id(1), 'A513 Partner school', 'a513 partner school', 'school', 'manual');
INSERT INTO platform_private.b2b_closed_leads(organization_id, lead_id, partner_id)
  VALUES (pg_temp.a513_id(1), pg_temp.a513_id(1019), pg_temp.a513_id(8001));
UPDATE platform.leads SET interest_direction = 'CN' WHERE id = pg_temp.a513_id(1003);
-- Lead 20 is a test lead (385): the shared cohort keeps it, «Сегодня» does not, like the sales board.
UPDATE platform.leads SET is_test = TRUE WHERE id = pg_temp.a513_id(1020);
SET LOCAL session_replication_role = origin;

-- ---------------------------------------------------------------------------
-- 0. The shared cohort (the Director's report reads the same rows): one row per lead with its marks.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE a513_core AS
SELECT right(f.lead_id::TEXT, 12)::INTEGER - 1000 AS k, f.*
FROM platform_private.sales_cohort_facts_v1(pg_temp.a513_id(1), (now() AT TIME ZONE 'Asia/Bishkek')::DATE - 89,
  (now() AT TIME ZONE 'Asia/Bishkek')::DATE) AS f;
SELECT pg_temp.a513_assert((SELECT count(*) = 17 FROM a513_core)
  AND NOT EXISTS (SELECT 1 FROM a513_core WHERE k IN (16, 17, 19)),
  'no technical cards and no partner among the leads: ' || (SELECT string_agg(k::TEXT, ',' ORDER BY k) FROM a513_core));
SELECT pg_temp.a513_assert(
  ARRAY(SELECT k FROM a513_core WHERE imported ORDER BY k) = ARRAY[8, 14, 18]
  AND ARRAY(SELECT k FROM a513_core WHERE from_calls ORDER BY k) = ARRAY[6]
  AND ARRAY(SELECT k FROM a513_core WHERE meeting ORDER BY k) = ARRAY[3, 4, 8, 12, 13]
  AND ARRAY(SELECT k FROM a513_core WHERE met ORDER BY k) = ARRAY[4, 8, 12]
  AND ARRAY(SELECT k FROM a513_core WHERE stage_changed ORDER BY k) = ARRAY[8, 12]
  AND (SELECT interest_direction = 'CN' AND lead_stage_key = 'meeting_scheduled' FROM a513_core WHERE k = 3)
  AND (SELECT lifecycle_state = 'disqualified' AND stage = 'closed' FROM a513_core WHERE k = 13),
  'wrong marks in the shared cohort');

-- ---------------------------------------------------------------------------
-- 1. The head sees the department; numbers per period, source and step.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE a513_answers(who TEXT, body JSONB);
INSERT INTO a513_answers
SELECT who, pg_temp.a513_call('authenticated', claims, format('SELECT platform.staff_sales_conversion_v1(%L)', pg_temp.a513_id(1)))
FROM (VALUES ('admin', :'a513_admin'), ('head', :'a513_head'), ('a', :'a513_seller_a'), ('b', :'a513_seller_b'),
  ('curator', :'a513_curator'), ('dept', :'a513_dept_head')) AS x(who, claims);

CREATE FUNCTION pg_temp.a513_sum(p_who TEXT, p_period TEXT, p_sources TEXT[], p_field TEXT, p_owner INTEGER DEFAULT NULL)
RETURNS BIGINT LANGUAGE SQL STABLE AS $$
  SELECT coalesce(sum((r ->> p_field)::BIGINT), 0) FROM a513_answers a, jsonb_array_elements(a.body -> 'rows') AS r
  WHERE a.who = p_who AND r ->> 'period' = p_period AND r ->> 'source' = ANY (p_sources)
    AND (p_owner IS NULL OR (r ->> 'owner')::UUID = pg_temp.a513_id(300 + p_owner))
$$;
CREATE FUNCTION pg_temp.a513_total() RETURNS TEXT[] LANGUAGE SQL IMMUTABLE AS $$
  SELECT ARRAY['whatsapp', 'instagram', 'website', 'other', 'amocrm']
$$;

SELECT pg_temp.a513_assert(body ->> 'scope' = 'team', who || ' must see the department: ' || body::TEXT)
FROM a513_answers WHERE who IN ('admin', 'head');
SELECT pg_temp.a513_assert(body ->> 'scope' = 'own', who || ' must see only own leads: ' || body::TEXT)
FROM a513_answers WHERE who IN ('a', 'b', 'dept');
SELECT pg_temp.a513_assert((SELECT body FROM a513_answers WHERE who = 'curator') ->> 'error' = '42501',
  'a curator must be refused');

-- leads, qualified, meeting, met, handed, previous of the department total. «Qualified» is the «Маркетинг» answer (485), so
-- a «potential» lead (9) counts too; lead 8 is a transferred deal and lead 14 a transferred one in the previous 30 days.
SELECT pg_temp.a513_assert(
  ARRAY[pg_temp.a513_sum('head', p, pg_temp.a513_total(), 'leads'), pg_temp.a513_sum('head', p, pg_temp.a513_total(), 'qualified'),
    pg_temp.a513_sum('head', p, pg_temp.a513_total(), 'meeting'), pg_temp.a513_sum('head', p, pg_temp.a513_total(), 'met'),
    pg_temp.a513_sum('head', p, pg_temp.a513_total(), 'handed'), pg_temp.a513_sum('head', p, pg_temp.a513_total(), 'previous')]
  = want,
  format('department %s: got %s', p, ARRAY[pg_temp.a513_sum('head', p, pg_temp.a513_total(), 'leads'),
    pg_temp.a513_sum('head', p, pg_temp.a513_total(), 'qualified'), pg_temp.a513_sum('head', p, pg_temp.a513_total(), 'meeting'),
    pg_temp.a513_sum('head', p, pg_temp.a513_total(), 'met'), pg_temp.a513_sum('head', p, pg_temp.a513_total(), 'handed'),
    pg_temp.a513_sum('head', p, pg_temp.a513_total(), 'previous')]::TEXT))
FROM (VALUES
  ('today', ARRAY[2, 1, 0, 0, 0, 1]::BIGINT[]),
  ('week',  ARRAY[10, 6, 3, 2, 1, 1]::BIGINT[]),
  ('month', ARRAY[12, 8, 5, 3, 1, 1]::BIGINT[])
) AS v(p, want);
-- Auto call leads are apart and the transfer has its own row; a deal only linked to a card is not a transfer (lead 9 is
-- WhatsApp).
SELECT pg_temp.a513_assert(pg_temp.a513_sum('head', 'month', ARRAY['calls'], 'leads') = 1
  AND pg_temp.a513_sum('head', 'month', ARRAY['amocrm'], 'leads') = 1
  AND pg_temp.a513_sum('head', 'month', ARRAY['amocrm'], 'met') = 1
  AND pg_temp.a513_sum('head', 'month', ARRAY['whatsapp'], 'leads') = 6
  AND pg_temp.a513_sum('head', 'month', ARRAY['instagram'], 'leads') = 2
  AND pg_temp.a513_sum('head', 'month', ARRAY['website'], 'leads') = 2
  AND pg_temp.a513_sum('head', 'month', ARRAY['other'], 'leads') = 1, 'wrong split by source');
-- Rows carry the owner: the head can look at one person, and the ownerless lead stays ownerless.
SELECT pg_temp.a513_assert(pg_temp.a513_sum('head', 'month', pg_temp.a513_total(), 'leads', 3) = 6
  AND pg_temp.a513_sum('head', 'month', pg_temp.a513_total(), 'leads', 4) = 5
  AND EXISTS (SELECT 1 FROM a513_answers a, jsonb_array_elements(a.body -> 'rows') r
    WHERE a.who = 'head' AND r ->> 'period' = 'month' AND r -> 'owner' = 'null'::JSONB AND r ->> 'leads' = '1'),
  'the head must see each owner and the ownerless lead');
-- A salesperson gets exactly their own numbers — the same ones the head sees for them.
SELECT pg_temp.a513_assert(
  pg_temp.a513_sum('a', 'month', pg_temp.a513_total(), 'leads') = pg_temp.a513_sum('head', 'month', pg_temp.a513_total(), 'leads', 3)
  AND pg_temp.a513_sum('a', 'month', pg_temp.a513_total(), 'qualified') = 4
  AND pg_temp.a513_sum('a', 'month', pg_temp.a513_total(), 'meeting') = 2
  AND pg_temp.a513_sum('a', 'month', pg_temp.a513_total(), 'handed') = 1
  AND pg_temp.a513_sum('b', 'month', pg_temp.a513_total(), 'meeting') = 3
  AND pg_temp.a513_sum('b', 'month', pg_temp.a513_total(), 'met') = 2
  AND NOT EXISTS (SELECT 1 FROM a513_answers a, jsonb_array_elements(a.body -> 'rows') r
    WHERE a.who = 'a' AND (r ->> 'owner')::UUID IS DISTINCT FROM pg_temp.a513_id(303)),
  'a salesperson must see own leads only');
SELECT pg_temp.a513_assert(jsonb_array_length(body -> 'rows') = 0, 'a department-scoped head has no leads of their own')
FROM a513_answers WHERE who = 'dept';
-- «Маркетинг» и «Сегодня» — одна когорта: за те же даты (его «Сегодня», «Неделя», «Месяц») все группы дашборда вместе, и
-- звонки с amoCRM тоже, дают его итог без одного тестового лида (сегодняшний, квалифицирован): его считает только «Маркетинг».
CREATE TEMP TABLE a513_marketing AS
SELECT p.period, pg_temp.a513_call('authenticated', :'a513_admin', format(
    'SELECT platform.marketing_overview_v1(%L::DATE, %L::DATE)', d.today - p.back, d.today)) #> '{cohort,totals}' AS totals
FROM (VALUES ('today', 0), ('week', 6), ('month', 29)) AS p(period, back),
  (SELECT (now() AT TIME ZONE 'Asia/Bishkek')::DATE AS today) AS d;
SELECT pg_temp.a513_assert((m.totals ->> 'leads')::BIGINT = pg_temp.a513_sum('head', m.period, s.every, 'leads') + 1
    AND (m.totals ->> 'qualified')::BIGINT = pg_temp.a513_sum('head', m.period, s.every, 'qualified') + 1
    AND (m.totals ->> 'handed_off')::BIGINT = pg_temp.a513_sum('head', m.period, s.every, 'handed'),
  format('«Маркетинг» and «Сегодня» differ for %s: %s', m.period, m.totals))
FROM a513_marketing AS m,
  (SELECT ARRAY['whatsapp', 'instagram', 'website', 'other', 'calls', 'amocrm'] AS every) AS s;

-- До переноса из amoCRM в CRM есть не всё: прошлый период, начавшийся раньше дня переноса, не сравнивается. Перенос
-- «10 дней назад» оставляет только сравнение со вчера, числа самих периодов не меняются.
SET LOCAL session_replication_role = replica;
UPDATE platform.external_identifiers SET imported_at = now() - INTERVAL '10 days'
WHERE organization_id = pg_temp.a513_id(1) AND lead_id = pg_temp.a513_id(1018);
SET LOCAL session_replication_role = origin;
INSERT INTO a513_answers
SELECT 'recent', pg_temp.a513_call('authenticated', :'a513_head',
  format('SELECT platform.staff_sales_conversion_v1(%L)', pg_temp.a513_id(1)));
SELECT pg_temp.a513_assert(
  ARRAY[pg_temp.a513_sum('recent', 'today', pg_temp.a513_total(), 'previous'),
    pg_temp.a513_sum('recent', 'week', pg_temp.a513_total(), 'previous'),
    pg_temp.a513_sum('recent', 'month', pg_temp.a513_total(), 'previous')] = ARRAY[1, 0, 0]::BIGINT[]
  AND pg_temp.a513_sum('recent', 'month', pg_temp.a513_total(), 'leads') = 12,
  'comparison before the transfer day');

-- ---------------------------------------------------------------------------
-- 2. The leads behind a number.
-- ---------------------------------------------------------------------------
CREATE FUNCTION pg_temp.a513_list(p_claims TEXT, p_args TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a513_call('authenticated', p_claims,
    format('SELECT platform.staff_sales_conversion_leads_v1(%L, %s)', pg_temp.a513_id(1), p_args))
$$;
SELECT pg_temp.a513_assert(r ->> 'total' = '1' AND r #>> '{rows,0,lead_id}' = pg_temp.a513_id(1005)::TEXT
  AND r #>> '{rows,0,stage}' = 'handed_off' AND r #>> '{rows,0,owner}' = 'A513 Actor 3'
  AND r #>> '{rows,0,name}' = 'A513 Client 5' AND r #>> '{rows,0,source}' = 'whatsapp'
  AND r #>> '{rows,0,phone}' LIKE '%0005', 'the handed lead: ' || r::TEXT)
FROM (SELECT pg_temp.a513_list(:'a513_head', '''month'', ''total'', ''handed''') AS r) AS x;
SELECT pg_temp.a513_assert(r ->> 'total' = '1' AND r #>> '{rows,0,lead_id}' = pg_temp.a513_id(1010)::TEXT
  AND r #> '{rows,0,owner}' = 'null'::JSONB, 'the ownerless leads: ' || r::TEXT)
FROM (SELECT pg_temp.a513_list(:'a513_head', '''month'', ''total'', ''leads'', NULL, TRUE') AS r) AS x;
SELECT pg_temp.a513_assert(r ->> 'total' = '3'
  AND (SELECT count(*) FROM jsonb_array_elements(r -> 'rows') e WHERE e ->> 'stage' = 'closed') = 0,
  'WhatsApp leads of one person: ' || r::TEXT)
FROM (SELECT pg_temp.a513_list(:'a513_head', format('''month'', ''whatsapp'', ''leads'', %L', pg_temp.a513_id(304))) AS r) AS x;
-- The list behind «Итого» holds exactly the leads of the number: the transferred deal is in it, the auto call card is not.
SELECT pg_temp.a513_assert(r ->> 'total' = pg_temp.a513_sum('head', 'month', pg_temp.a513_total(), 'leads')::TEXT
  AND jsonb_array_length(r -> 'rows') = 12
  AND EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'rows') e WHERE e ->> 'lead_id' = pg_temp.a513_id(1008)::TEXT)
  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'rows') e
    WHERE e ->> 'lead_id' IN (pg_temp.a513_id(1006)::TEXT, pg_temp.a513_id(1020)::TEXT)),
  'the total list: ' || r::TEXT)
FROM (SELECT pg_temp.a513_list(:'a513_head', '''month'', ''total'', ''leads''') AS r) AS x;
-- A dropped lead keeps the steps it reached and says «closed»; newest first.
SELECT pg_temp.a513_assert(r ->> 'total' = '5' AND r #>> '{rows,4,lead_id}' = pg_temp.a513_id(1013)::TEXT
  AND r #>> '{rows,4,stage}' = 'closed', 'the meeting leads: ' || r::TEXT)
FROM (SELECT pg_temp.a513_list(:'a513_head', '''month'', ''total'', ''meeting''') AS r) AS x;
SELECT pg_temp.a513_assert(r ->> 'total' = '12' AND jsonb_array_length(r -> 'rows') = 2, 'paging: ' || r::TEXT)
FROM (SELECT pg_temp.a513_list(:'a513_head', '''month'', ''total'', ''leads'', NULL, FALSE, 2, 2') AS r) AS x;
SELECT pg_temp.a513_assert(r ->> 'total' = '5' AND (SELECT count(*) FROM jsonb_array_elements(r -> 'rows') e
    WHERE e ->> 'owner' IS DISTINCT FROM 'A513 Actor 3') = 0, 'a salesperson lists own leads: ' || r::TEXT)
FROM (SELECT pg_temp.a513_list(:'a513_seller_a', '''week'', ''total'', ''leads''') AS r) AS x;
SELECT pg_temp.a513_assert(pg_temp.a513_list(claims, args) ->> 'error' = code, label)
FROM (VALUES
  (:'a513_seller_a', format('''month'', ''total'', ''leads'', %L', pg_temp.a513_id(304)), '42501', 'another salesperson'),
  (:'a513_seller_a', '''month'', ''total'', ''leads'', NULL, TRUE', '42501', 'ownerless leads for a salesperson'),
  (:'a513_dept_head', format('''month'', ''total'', ''leads'', %L', pg_temp.a513_id(303)), '42501', 'a department-scoped head'),
  (:'a513_curator', '''month'', ''total'', ''leads''', '42501', 'a curator'),
  (:'a513_head', '''year'', ''total'', ''leads''', '22023', 'unknown period'),
  (:'a513_head', '''month'', ''sales_report'', ''leads''', '22023', 'unknown source'),
  (:'a513_head', '''month'', ''total'', ''won''', '22023', 'unknown step'),
  (:'a513_head', '''month'', ''total'', ''leads'', NULL, FALSE, 101', '22023', 'page too big')
) AS v(claims, args, code, label);

-- ---------------------------------------------------------------------------
-- 3. Nobody else: another organization, anon, and the private helpers.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a513_assert(pg_temp.a513_call('authenticated', :'a513_admin',
  format('SELECT platform.staff_sales_conversion_v1(%L)', pg_temp.a513_id(999))) ->> 'error' = '42501', 'another organization');
SELECT pg_temp.a513_assert(pg_temp.a513_call('anon', '{"role":"anon"}',
  format('SELECT platform.staff_sales_conversion_v1(%L)', pg_temp.a513_id(1))) ->> 'error' = '42501', 'anon');
SELECT pg_temp.a513_assert(pg_temp.a513_call('authenticated', :'a513_head',
  format('SELECT to_jsonb(count(*)) FROM platform_private.sales_conversion_facts(%L, current_date, current_date)',
    pg_temp.a513_id(1))) ->> 'error' = '42501', 'the facts stay private');
SELECT pg_temp.a513_assert(NOT has_function_privilege('authenticated', 'platform_private.sales_transfer_day_v1(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'platform_private.sales_cohort_facts_v1(uuid,date,date)', 'EXECUTE'),
  'the transfer day and the shared cohort stay private');
SELECT pg_temp.a513_assert(bool_and(p.prosecdef AND p.proconfig = ARRAY['search_path=""']
  AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')), 'definer functions with an empty search_path, closed to anon')
FROM pg_catalog.pg_proc p
WHERE p.oid IN ('platform.staff_sales_conversion_v1(uuid)'::regprocedure,
  'platform.staff_sales_conversion_leads_v1(uuid,text,text,text,uuid,boolean,integer,integer)'::regprocedure,
  'platform_private.sales_conversion_actor(uuid)'::regprocedure,
  'platform_private.sales_conversion_facts(uuid,date,date)'::regprocedure,
  'platform_private.sales_cohort_facts_v1(uuid,date,date)'::regprocedure,
  'platform_private.sales_transfer_day_v1(uuid)'::regprocedure);

\echo SALES_CONVERSION_SUITE_PASSED
ROLLBACK;
