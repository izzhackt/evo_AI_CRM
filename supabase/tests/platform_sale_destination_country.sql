\set ON_ERROR_STOP on
-- Boundary suite for «Страна» при оформлении продажи (the platform_sale_destination_country migration). Runs on the real chain right after it, inside one
-- transaction that is rolled back. Synthetic data only; no provider, no real person.
--
-- Members as in production (339's suite): invited staff have coarse role NULL, permissions come from scoped role
-- assignments, the Sales Manager is the 208 workflow role. Proves:
--  1. the country is required and must be one of the nine study countries; a refusal saves nothing, a seller is refused by
--     the permission check;
--  2. «Добавить продажу» opens the case in the chosen country and direction: it stands on that country's «Воронка
--     поступления» board and not on another's, the report row names the country, the journal keeps the change;
--  3. a replay changes nothing, the same request with another country is refused;
--  4. a case the student already had in the Portal takes the country of the contract;
--  5. every study country has a direction and a Russian name; the command is definer with exact grants.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

ALTER TABLE auth.users
  ADD COLUMN IF NOT EXISTS email_confirmed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS banned_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS is_anonymous BOOLEAN NOT NULL DEFAULT FALSE;
DO $sdc_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$sdc_auth_role$;

\echo SDC_SUITE_START

CREATE FUNCTION pg_temp.sdc_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('5a1edc00-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.sdc_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'SDC: %', message; END IF;
END
$$;
-- The command as that account: {"ok": result} or {"error": SQLSTATE, "message": text}.
CREATE FUNCTION pg_temp.sdc_call(p_who INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; v_state TEXT; v_message TEXT;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claims', (platform_private.custom_access_token_hook(jsonb_build_object(
      'user_id', pg_temp.sdc_id(p_who), 'claims', jsonb_build_object('sub', pg_temp.sdc_id(p_who), 'role', 'authenticated'))) -> 'claims')::TEXT, TRUE);
    SET LOCAL ROLE authenticated;
    EXECUTE 'SELECT to_jsonb((' || p_sql || '))' INTO result;
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', TRUE);
    RETURN jsonb_build_object('ok', result);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
    RETURN jsonb_build_object('error', v_state, 'message', v_message);
  END;
END
$$;
CREATE FUNCTION pg_temp.sdc_sale(p_who INTEGER, p_request INTEGER, p_lead UUID, p_country TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.sdc_call(p_who, format(
    'platform.create_sales_report_handoff_v3(%L::UUID, %L::UUID, %L::UUID, %L::UUID, NULL::DATE, ''{}''::JSONB, %L)',
    pg_temp.sdc_id(1), pg_temp.sdc_id(p_request), p_lead, pg_temp.sdc_id(304), p_country))
$$;
-- Ids of the cases on one country's board, as the admin sees it.
CREATE FUNCTION pg_temp.sdc_board_has(p_country TEXT, p_case UUID) RETURNS BOOLEAN LANGUAGE plpgsql AS $$
DECLARE answer JSONB;
BEGIN
  answer := pg_temp.sdc_call(101, format('platform.staff_admissions_pipeline_board_v1(NULL::UUID, NULL, %L, NULL)', p_country));
  PERFORM pg_temp.sdc_assert(answer ? 'ok', 'the board is read: ' || answer::TEXT);
  RETURN strpos((answer -> 'ok')::TEXT, p_case::TEXT) > 0;
END
$$;
GRANT EXECUTE ON FUNCTION pg_temp.sdc_id(INTEGER) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Fixture. 101 system Admin; invited staff with coarse role NULL: 102 Sales Manager (organization), 103 seller (own),
-- 104 Admissions (the curator, own scope); applicant 111 with confirmed email.
-- ---------------------------------------------------------------------------
INSERT INTO platform.organizations(id, name) VALUES (pg_temp.sdc_id(1), 'SDC Fictional organization');
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.sdc_id(2), pg_temp.sdc_id(1), 'organization', pg_temp.sdc_id(1), 1);
INSERT INTO auth.users(id, email, raw_user_meta_data, email_confirmed_at)
  SELECT pg_temp.sdc_id(100 + n), 'sdc-' || n || '@example.invalid', '{}'::JSONB, statement_timestamp()
  FROM unnest(ARRAY[1, 2, 3, 4, 11]) AS n;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.sdc_id(200 + n), pg_temp.sdc_id(100 + n), 'SDC Staff ' || n, 'active', 1 FROM unnest(ARRAY[1, 2, 3, 4]) AS n;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  VALUES (pg_temp.sdc_id(301), pg_temp.sdc_id(1), pg_temp.sdc_id(201), 'active', 'admin',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1), TRUE);
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  SELECT pg_temp.sdc_id(300 + n), pg_temp.sdc_id(1), pg_temp.sdc_id(200 + n), 'active', NULL, NULL FROM unnest(ARRAY[2, 3, 4]) AS n;
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  VALUES (pg_temp.sdc_id(1), pg_temp.sdc_id(301), pg_temp.sdc_id(2), 1, 1, TRUE, 'system', 'SDC synthetic organization scope',
    pg_temp.sdc_id(601));
INSERT INTO platform.staff_departments(id, organization_id, name) VALUES
  (pg_temp.sdc_id(930), pg_temp.sdc_id(1), 'Отдел сопровождения'), (pg_temp.sdc_id(931), pg_temp.sdc_id(1), 'Отдел продаж');
INSERT INTO platform.staff_organizational_details(organization_id, membership_id, department_id) VALUES
  (pg_temp.sdc_id(1), pg_temp.sdc_id(302), pg_temp.sdc_id(931)), (pg_temp.sdc_id(1), pg_temp.sdc_id(303), pg_temp.sdc_id(931)),
  (pg_temp.sdc_id(1), pg_temp.sdc_id(304), pg_temp.sdc_id(930));
DELETE FROM platform_private.student_application_configuration;
INSERT INTO platform_private.student_application_configuration (singleton, organization_id, review_department_id, enabled,
  intake_owner_membership_id)
  VALUES (TRUE, pg_temp.sdc_id(1), pg_temp.sdc_id(930), TRUE, NULL);

CREATE TEMP TABLE sdc_roles(role_id UUID, label TEXT, keys JSONB, request_base INTEGER);
INSERT INTO sdc_roles VALUES
 (pg_temp.sdc_id(1101), 'Admissions', '["ai.draft.request","ai.draft.review","application.manage","case.lifecycle.change","case.read.full","case.read.summary","case.route.manage","case.update.append","case.workflow.read","client.read","communication.manual.send","communication.read.full","decision.manage","decision.read","document.download","document.extract","document.manage","document.read.full","document.review","document.upload","finance.read.summary","finance.stop.create","lead.read","notification.create","post.contract.manage","profile.manage","profile.read.full","staff.task.complete","staff.task.edit","staff.task.read","task.assign","task.create","task.manage","task.visibility.manage","visa.manage"]', 1110),
 (pg_temp.sdc_id(1103), 'Sales Manager', '["ai.draft.request","ai.draft.review","case.read.summary","case.workflow.read","client.read","communication.manual.send","communication.read.full","communication.read.summary","contract.draft.manage","contract.evidence.confirm","document.read.sales","finance.event.confirm","finance.first.payment.confirm","finance.read.summary","lead.read","lead.sales.workflow.manage","sales.register.manage","sales.register.read","staff.task.complete","staff.task.edit","staff.task.read","task.create"]', 1130),
 (pg_temp.sdc_id(1107), 'Seller', '["client.read","lead.read","lead.sales.workflow.manage","sales.register.manage","sales.register.read"]', 1170);
CREATE TEMP TABLE sdc_grants(membership INTEGER, role_id UUID, scope JSONB);
INSERT INTO sdc_grants VALUES
 (302, pg_temp.sdc_id(1103), jsonb_build_object('kind', 'organization', 'key', pg_temp.sdc_id(1), 'resourceKind', NULL)),
 (303, pg_temp.sdc_id(1107), jsonb_build_object('kind', 'own', 'key', NULL, 'resourceKind', NULL)),
 (304, pg_temp.sdc_id(1101), jsonb_build_object('kind', 'own', 'key', NULL, 'resourceKind', NULL));
CREATE TEMP TABLE sdc_versions AS SELECT m.id AS membership_id, p.access_version
  FROM platform.organization_memberships m JOIN platform.profiles p ON p.id = m.profile_id
  WHERE m.organization_id = pg_temp.sdc_id(1);
GRANT SELECT ON sdc_roles, sdc_grants, sdc_versions TO authenticated;

SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.sdc_id(101),
  'claims', jsonb_build_object('sub', pg_temp.sdc_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS sdc_admin_setup \gset
SET LOCAL request.jwt.claims TO :'sdc_admin_setup';
SET LOCAL ROLE authenticated;
DO $sdc_roles$
DECLARE r RECORD; published JSONB; m INTEGER; items JSONB; bindings JSONB; bundles JSONB := '{}'::JSONB;
BEGIN
  FOR r IN SELECT * FROM sdc_roles ORDER BY request_base LOOP
    PERFORM platform.staff_role_command(pg_temp.sdc_id(1), r.role_id, 0, 'create',
      jsonb_build_object('label', 'SDC ' || r.label, 'description', 'Synthetic role',
        'permissionKeys', r.keys), 'SDC create role', pg_temp.sdc_id(r.request_base + 1));
    published := platform.staff_role_publish(pg_temp.sdc_id(1), r.role_id, 1,
      platform.staff_role_impact(pg_temp.sdc_id(1), r.role_id, 1) ->> 'impactFingerprint',
      'SDC publish role', pg_temp.sdc_id(r.request_base + 2));
    bundles := bundles || jsonb_build_object(r.role_id::TEXT, published ->> 'bundleId');
  END LOOP;
  FOR m IN SELECT DISTINCT membership FROM sdc_grants ORDER BY 1 LOOP
    SELECT jsonb_agg(jsonb_build_object('roleId', g.role_id, 'scope', g.scope) ORDER BY g.role_id),
      jsonb_agg(jsonb_build_object('roleId', g.role_id, 'roleVersion', 2,
        'bundleId', (bundles ->> g.role_id::TEXT)::UUID, 'bundleVersion', 1) ORDER BY g.role_id)
      INTO items, bindings FROM sdc_grants g WHERE g.membership = m;
    PERFORM platform.staff_role_assignments_save(pg_temp.sdc_id(1), pg_temp.sdc_id(m),
      (SELECT access_version FROM sdc_versions WHERE membership_id = pg_temp.sdc_id(m)), items, bindings,
      'SDC grant roles', pg_temp.sdc_id(2000 + m));
  END LOOP;
END
$sdc_roles$;
RESET ROLE;
SET LOCAL request.jwt.claims TO '';
UPDATE platform.staff_role_definitions SET workflow_key = 'sales_manager' WHERE id = pg_temp.sdc_id(1103);

-- Plain leads of the sales funnel (no Portal case yet), and one applicant who filled the Portal form (China).
INSERT INTO platform.clients(id, organization_id, display_name, normalized_name, lifecycle_state)
  SELECT pg_temp.sdc_id(700 + n), pg_temp.sdc_id(1), 'SDC Лид ' || n,
    platform_private.normalize_person_name('SDC Лид ' || n), 'active' FROM unnest(ARRAY[1, 2]) AS n;
INSERT INTO platform.leads(id, organization_id, client_id, current_owner_membership_id, stage_key, source_key, lifecycle_state)
  SELECT pg_temp.sdc_id(800 + n), pg_temp.sdc_id(1), pg_temp.sdc_id(700 + n), pg_temp.sdc_id(303), 'potential', 'other', 'open'
  FROM unnest(ARRAY[1, 2]) AS n;
SELECT pg_temp.sdc_call(111, format('platform.submit_student_application_v1(%L::UUID, %L::JSONB, 0)',
  pg_temp.sdc_id(711), jsonb_build_object('schemaVersion', 1, 'requestId', pg_temp.sdc_id(711)::TEXT,
    'firstName', 'SDC', 'lastName', 'Анкета', 'phone', '+996000001111',
    'destinationCountries', '["CN"]'::JSONB, 'intakeSeason', 'autumn', 'intakeYear', 2027, 'educationLevel', 'high_school',
    'averageGrade', 4.5, 'gradeScale', '5', 'studyFields', '["Инженерия"]'::JSONB, 'studyLevels', '["bachelor"]'::JSONB,
    'nationality', 'KG', 'english', jsonb_build_object('mode', 'self', 'level', 'beginner'),
    'tuitionBudget', 'under_5000', 'fundingSource', 'family', 'consent', TRUE, 'consentVersion', '2026-09-18'))) AS sdc_form \gset
SELECT pg_temp.sdc_assert(:'sdc_form'::JSONB ? 'ok', 'form submitted: ' || :'sdc_form');
SELECT pg_temp.sdc_call(101, format('platform.decide_student_application_v1(%L::UUID, 1, ''approve'', ''SDC synthetic decision'', %L::UUID)',
  :'sdc_form'::JSONB #>> '{ok,id}', pg_temp.sdc_id(721))) AS sdc_approval \gset
SELECT pg_temp.sdc_assert(:'sdc_approval'::JSONB #>> '{ok,status}' = 'approved', 'form approved: ' || :'sdc_approval');
SELECT :'sdc_approval'::JSONB #>> '{ok,student_case_id}' AS sdc_portal_case \gset
SELECT canonical_lead_id AS sdc_portal_lead FROM platform.student_cases WHERE id = :'sdc_portal_case' \gset
UPDATE platform.leads SET current_owner_membership_id = pg_temp.sdc_id(303) WHERE id = :'sdc_portal_lead';

INSERT INTO platform_private.lead_sale_conditions(organization_id, lead_id, fields, revision, updated_by_membership_id)
SELECT pg_temp.sdc_id(1), lead_id, platform_private.lead_sale_condition_fields(jsonb_build_object(
    'signing_date', '2026-11-07', 'service_cost_minor', 100000, 'service_cost_currency', 'USD', 'service_cost_raw', '1000 USD',
    'paid_minor', 20000, 'paid_currency', 'USD', 'paid_raw', '200 USD')), 1, pg_temp.sdc_id(301)
FROM (VALUES (pg_temp.sdc_id(801)), (pg_temp.sdc_id(802)), (:'sdc_portal_lead'::UUID)) AS t(lead_id);

-- ---------------------------------------------------------------------------
-- 1. Required, one of the nine, and nothing is saved on a refusal.
-- ---------------------------------------------------------------------------
SELECT pg_temp.sdc_assert(pg_temp.sdc_sale(103, 900, pg_temp.sdc_id(801), 'CZ') ->> 'error' = '42501',
  'a seller does not add sales to the report');
SELECT pg_temp.sdc_assert(pg_temp.sdc_sale(102, 901, pg_temp.sdc_id(801), code) ->> 'message' = 'sales_register_country_required',
  'refused without a study country: ' || coalesce(code, 'NULL'))
FROM (VALUES (NULL::TEXT), (''), ('XX'), ('cz'), ('Чехия')) AS t(code);
SELECT pg_temp.sdc_assert(NOT EXISTS (SELECT 1 FROM platform_private.sales_register WHERE lead_id = pg_temp.sdc_id(801))
  AND NOT EXISTS (SELECT 1 FROM platform.student_cases WHERE canonical_lead_id = pg_temp.sdc_id(801)),
  'a refused sale saves nothing');

-- ---------------------------------------------------------------------------
-- 2. The case opens in the chosen country: Czechia (the Europe direction) and China.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE sdc_sales AS
  SELECT 1 AS n, pg_temp.sdc_sale(102, 911, pg_temp.sdc_id(801), 'CZ') AS answer
  UNION ALL SELECT 2, pg_temp.sdc_sale(102, 912, pg_temp.sdc_id(802), 'CN');
SELECT pg_temp.sdc_assert((SELECT bool_and(answer ? 'ok') FROM sdc_sales),
  'both sales go through: ' || (SELECT jsonb_agg(answer)::TEXT FROM sdc_sales));
SELECT answer #>> '{ok,student_case_id}' AS sdc_case_cz, answer #>> '{ok,record_id}' AS sdc_record_cz FROM sdc_sales WHERE n = 1 \gset
SELECT answer #>> '{ok,student_case_id}' AS sdc_case_cn, answer #>> '{ok,record_id}' AS sdc_record_cn FROM sdc_sales WHERE n = 2 \gset
SELECT pg_temp.sdc_assert((SELECT target_country = 'CZ' AND admissions_direction = 'EUROPE' AND state = 'active'
    AND current_curator_membership_id = pg_temp.sdc_id(304) FROM platform.student_cases WHERE id = :'sdc_case_cz'),
  'Czechia: country, the Europe direction and the chosen curator');
SELECT pg_temp.sdc_assert((SELECT target_country = 'CN' AND admissions_direction = 'CN' FROM platform.student_cases
    WHERE id = :'sdc_case_cn'), 'China: country and direction');
SELECT pg_temp.sdc_assert(pg_temp.sdc_board_has('CZ', :'sdc_case_cz') AND NOT pg_temp.sdc_board_has('CN', :'sdc_case_cz'),
  'the case stands on the Czech board and not on the China one');
SELECT pg_temp.sdc_assert(pg_temp.sdc_board_has('CN', :'sdc_case_cn') AND NOT pg_temp.sdc_board_has('CZ', :'sdc_case_cn'),
  'the case stands on the China board and not on the Czech one');
SELECT pg_temp.sdc_assert((SELECT fields ->> 'country' = 'Чехия' AND version = 1 FROM platform_private.sales_register
    WHERE id = :'sdc_record_cz') AND (SELECT fields ->> 'country' = 'Китай' FROM platform_private.sales_register
    WHERE id = :'sdc_record_cn'), 'the report row names the country');
SELECT pg_temp.sdc_assert((SELECT count(*) = 1 AND bool_and(before_state ->> 'target_country' IS NULL
    AND after_state ->> 'target_country' = 'CZ' AND after_state ->> 'admissions_direction' = 'EUROPE')
  FROM platform.audit_events WHERE action = 'case.route.change' AND resource_id = :'sdc_case_cz'),
  'the journal keeps the change once');

-- ---------------------------------------------------------------------------
-- 3. Replay.
-- ---------------------------------------------------------------------------
SELECT admissions_version AS sdc_version_cz FROM platform.student_cases WHERE id = :'sdc_case_cz' \gset
SELECT pg_temp.sdc_assert(pg_temp.sdc_sale(102, 911, pg_temp.sdc_id(801), 'CZ') #>> '{ok,record_id}' = :'sdc_record_cz',
  'the replay answers the same record');
SELECT pg_temp.sdc_assert(pg_temp.sdc_sale(102, 911, pg_temp.sdc_id(801), 'CN') ->> 'message' = 'sales_register_request_id_conflict',
  'the same request with another country is refused');
SELECT pg_temp.sdc_assert((SELECT target_country = 'CZ' AND admissions_version = :'sdc_version_cz'::BIGINT
    FROM platform.student_cases WHERE id = :'sdc_case_cz')
  AND (SELECT count(*) = 1 FROM platform.audit_events WHERE action = 'case.route.change' AND resource_id = :'sdc_case_cz'),
  'neither the replay nor the refusal changed the case');

-- ---------------------------------------------------------------------------
-- 4. A case the student already had in the Portal takes the country of the contract, over one chosen before.
-- ---------------------------------------------------------------------------
-- Approval leaves the case without a country (180): China is then chosen as in the student card.
SELECT pg_temp.sdc_assert((SELECT state = 'pending' AND target_country IS NULL FROM platform.student_cases
    WHERE id = :'sdc_portal_case'), 'the Portal case waits without a country');
SET LOCAL session_replication_role = replica;
UPDATE platform.student_cases SET target_country = 'CN', admissions_direction = 'CN' WHERE id = :'sdc_portal_case';
SET LOCAL session_replication_role = origin;
SELECT pg_temp.sdc_sale(102, 913, :'sdc_portal_lead', 'MY') AS sdc_portal_sale \gset
SELECT pg_temp.sdc_assert(:'sdc_portal_sale'::JSONB #>> '{ok,student_case_id}' = :'sdc_portal_case',
  'the sale opens the same case: ' || :'sdc_portal_sale');
SELECT pg_temp.sdc_assert((SELECT state = 'active' AND target_country = 'MY' AND admissions_direction = 'MY'
    FROM platform.student_cases WHERE id = :'sdc_portal_case'), 'the case moves to Malaysia');
SELECT pg_temp.sdc_assert(pg_temp.sdc_board_has('MY', :'sdc_portal_case') AND NOT pg_temp.sdc_board_has('CN', :'sdc_portal_case'),
  'the case stands on the Malaysia board');
SELECT pg_temp.sdc_assert((SELECT before_state ->> 'target_country' = 'CN' AND after_state ->> 'target_country' = 'MY'
    FROM platform.audit_events WHERE action = 'case.route.change' AND resource_id = :'sdc_portal_case'),
  'the journal keeps what it was');

-- ---------------------------------------------------------------------------
-- 5. One dictionary and posture.
-- ---------------------------------------------------------------------------
SELECT pg_temp.sdc_assert(NOT EXISTS (SELECT 1 FROM unnest(platform_private.study_country_codes()) AS c(code)
    WHERE platform_private.student_application_direction(c.code) IS NULL
      OR NOT EXISTS (SELECT 1 FROM platform.study_countries s WHERE s.country_code = c.code AND btrim(s.name_ru) <> '')),
  'every study country has a direction and a Russian name');
SELECT pg_temp.sdc_assert((SELECT p.prosecdef AND p.proconfig @> ARRAY['search_path=""'] FROM pg_catalog.pg_proc p
    WHERE p.oid = 'platform.create_sales_report_handoff_v3(uuid,uuid,uuid,uuid,date,jsonb,text)'::REGPROCEDURE),
  'the command is definer with an empty search_path');
SELECT pg_temp.sdc_assert(has_function_privilege('authenticated',
    'platform.create_sales_report_handoff_v3(uuid,uuid,uuid,uuid,date,jsonb,text)', 'EXECUTE')
  AND NOT EXISTS (SELECT 1 FROM unnest(ARRAY['anon', 'service_role', 'supabase_auth_admin']) AS r(name)
    WHERE has_function_privilege(r.name, 'platform.create_sales_report_handoff_v3(uuid,uuid,uuid,uuid,date,jsonb,text)', 'EXECUTE')),
  'only signed-in staff can call it');

\echo SDC_SUITE_PASSED
ROLLBACK;
