\set ON_ERROR_STOP on
-- Boundary suite for «Отчёт продаж»: родители, дата оплаты, чеки, доплаты, рубли (migration 498). Runs on the real chain
-- right after it, inside one transaction that is rolled back. Synthetic data only; no provider, no real person.
--
-- Members as in production (339's suite): invited staff have coarse role NULL, permissions come from scoped role
-- assignments, the Sales Manager is the 208 workflow role. Proves:
--  1. the Sales Manager adds a sale with «Добавить продажу»: the parents' names come from the lead card, payment date and receipt note are
--     saved; the replay changes nothing, the same request with other details is refused; the old v5 read is unchanged;
--  2. a sale in roubles goes through the lead card, the report row and the totals; the RUB, KZT and CNY rates are accepted;
--  3. only the Sales Manager adds, edits and records extra payments; money cannot be dated in the future; the list is replaced
--     atomically and removed payments stay as soft-deleted rows;
--  4. extra payments count in the report totals, «Долги студентов», «Получено за месяц» (by their own date, the first
--     payment by its payment date) and the AI agent's report;
--  5. receipts: only the Sales Manager attaches and removes, the row's seller opens;
--  6. posture: new tables closed to client roles, new functions definer with empty search_path and exact grants.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

ALTER TABLE auth.users
  ADD COLUMN IF NOT EXISTS email_confirmed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS banned_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS is_anonymous BOOLEAN NOT NULL DEFAULT FALSE;
DO $srpf_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$srpf_auth_role$;

\echo SRPF_SUITE_START

CREATE FUNCTION pg_temp.srpf_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('5a1e0000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.srpf_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'SRPF: %', message; END IF;
END
$$;
-- The command as that account: {"ok": result} or {"error": SQLSTATE, "message": text}.
CREATE FUNCTION pg_temp.srpf_call(p_who INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; v_state TEXT; v_message TEXT;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claims', (platform_private.custom_access_token_hook(jsonb_build_object(
      'user_id', pg_temp.srpf_id(p_who), 'claims', jsonb_build_object('sub', pg_temp.srpf_id(p_who), 'role', 'authenticated'))) -> 'claims')::TEXT, TRUE);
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
CREATE FUNCTION pg_temp.srpf_service(p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; v_state TEXT; v_message TEXT;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', TRUE);
    SET LOCAL ROLE service_role;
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
CREATE FUNCTION pg_temp.srpf_submit(p_user INTEGER, p_request INTEGER, p_last_name TEXT) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE r JSONB;
BEGIN
  r := pg_temp.srpf_call(p_user, format('platform.submit_student_application_v1(%L::UUID, %L::JSONB, 0)',
    pg_temp.srpf_id(p_request), jsonb_build_object('schemaVersion', 1, 'requestId', pg_temp.srpf_id(p_request)::TEXT,
      'firstName', 'SRPF', 'lastName', p_last_name, 'phone', '+99655549600' || (p_user - 110)::TEXT,
      'destinationCountries', '["CN"]'::JSONB, 'intakeSeason', 'autumn', 'intakeYear', 2027, 'educationLevel', 'high_school',
      'averageGrade', 4.5, 'gradeScale', '5', 'studyFields', '["Инженерия"]'::JSONB, 'studyLevels', '["bachelor"]'::JSONB,
      'nationality', 'KG', 'english', jsonb_build_object('mode', 'self', 'level', 'beginner'),
      'tuitionBudget', 'under_5000', 'fundingSource', 'family', 'consent', TRUE, 'consentVersion', '2026-09-18')));
  PERFORM pg_temp.srpf_assert(r ? 'ok', 'anketa submit failed: ' || r::TEXT);
  RETURN (r #>> '{ok,id}')::UUID;
END
$$;
CREATE FUNCTION pg_temp.srpf_approve(p_application UUID, p_request INTEGER) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE r JSONB;
BEGIN
  r := pg_temp.srpf_call(101, format(
    'platform.decide_student_application_v1(%L::UUID, 1, ''approve'', ''SRPF synthetic decision'', %L::UUID)',
    p_application, pg_temp.srpf_id(p_request)));
  PERFORM pg_temp.srpf_assert(r #>> '{ok,status}' = 'approved', 'approval failed: ' || r::TEXT);
  RETURN (r #>> '{ok,student_case_id}')::UUID;
END
$$;
CREATE FUNCTION pg_temp.srpf_sale(p_who INTEGER, p_request INTEGER, p_lead UUID, p_details JSONB) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.srpf_call(p_who, format('platform.create_sales_report_handoff_v2(%L::UUID, %L::UUID, %L::UUID, %L::UUID, NULL::DATE, %L::JSONB)',
    pg_temp.srpf_id(1), pg_temp.srpf_id(p_request), p_lead, pg_temp.srpf_id(304), p_details))
$$;
GRANT EXECUTE ON FUNCTION pg_temp.srpf_id(INTEGER) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Fixture. 101 system Admin; invited staff with coarse role NULL: 102 Sales Manager (organization), 103 seller (own),
-- 104 Admissions (the curator, own scope); applicants 111, 112 with confirmed email.
-- ---------------------------------------------------------------------------
INSERT INTO platform.organizations(id, name) VALUES (pg_temp.srpf_id(1), 'SRPF Fictional organization');
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.srpf_id(2), pg_temp.srpf_id(1), 'organization', pg_temp.srpf_id(1), 1);
INSERT INTO auth.users(id, email, raw_user_meta_data, email_confirmed_at)
  SELECT pg_temp.srpf_id(100 + n), 'srpf-' || n || '@example.invalid', '{}'::JSONB, statement_timestamp()
  FROM unnest(ARRAY[1, 2, 3, 4, 11, 12]) AS n;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.srpf_id(200 + n), pg_temp.srpf_id(100 + n), 'SRPF Staff ' || n, 'active', 1 FROM unnest(ARRAY[1, 2, 3, 4]) AS n;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  VALUES (pg_temp.srpf_id(301), pg_temp.srpf_id(1), pg_temp.srpf_id(201), 'active', 'admin',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1), TRUE);
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  SELECT pg_temp.srpf_id(300 + n), pg_temp.srpf_id(1), pg_temp.srpf_id(200 + n), 'active', NULL, NULL FROM unnest(ARRAY[2, 3, 4]) AS n;
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  VALUES (pg_temp.srpf_id(1), pg_temp.srpf_id(301), pg_temp.srpf_id(2), 1, 1, TRUE, 'system', 'SRPF synthetic organization scope',
    pg_temp.srpf_id(601));
INSERT INTO platform.staff_departments(id, organization_id, name) VALUES
  (pg_temp.srpf_id(930), pg_temp.srpf_id(1), 'Отдел сопровождения'), (pg_temp.srpf_id(931), pg_temp.srpf_id(1), 'Отдел продаж');
INSERT INTO platform.staff_organizational_details(organization_id, membership_id, department_id) VALUES
  (pg_temp.srpf_id(1), pg_temp.srpf_id(302), pg_temp.srpf_id(931)), (pg_temp.srpf_id(1), pg_temp.srpf_id(303), pg_temp.srpf_id(931)),
  (pg_temp.srpf_id(1), pg_temp.srpf_id(304), pg_temp.srpf_id(930));
DELETE FROM platform_private.student_application_configuration;
INSERT INTO platform_private.student_application_configuration (singleton, organization_id, review_department_id, enabled,
  intake_owner_membership_id)
  VALUES (TRUE, pg_temp.srpf_id(1), pg_temp.srpf_id(930), TRUE, NULL);

CREATE TEMP TABLE srpf_roles(role_id UUID, label TEXT, keys JSONB, request_base INTEGER);
INSERT INTO srpf_roles VALUES
 (pg_temp.srpf_id(1101), 'Admissions', '["ai.draft.request","ai.draft.review","application.manage","case.lifecycle.change","case.read.full","case.read.summary","case.route.manage","case.update.append","case.workflow.read","client.read","communication.manual.send","communication.read.full","decision.manage","decision.read","document.download","document.extract","document.manage","document.read.full","document.review","document.upload","finance.read.summary","finance.stop.create","lead.read","notification.create","post.contract.manage","profile.manage","profile.read.full","staff.task.complete","staff.task.edit","staff.task.read","task.assign","task.create","task.manage","task.visibility.manage","visa.manage"]', 1110),
 (pg_temp.srpf_id(1103), 'Sales Manager', '["ai.draft.request","ai.draft.review","case.read.summary","case.workflow.read","client.read","communication.manual.send","communication.read.full","communication.read.summary","contract.draft.manage","contract.evidence.confirm","document.read.sales","finance.event.confirm","finance.first.payment.confirm","finance.read.summary","lead.read","lead.sales.workflow.manage","sales.register.manage","sales.register.read","staff.task.complete","staff.task.edit","staff.task.read","task.create"]', 1130),
 (pg_temp.srpf_id(1104), 'Sales common', '["catalog.read","contract.template.read","knowledge.read.approved","organization.read","reply.snippet.all","reply.snippet.manage","reply.snippet.sales","staff.assistant.use","staff.task.create","team.chat.general","team.chat.sales","workflow.contract.read"]', 1140),
 (pg_temp.srpf_id(1105), 'Admissions common', '["catalog.read","company.file.download","company.file.manage","company.file.read","company.file.upload","contract.template.read","knowledge.read.approved","organization.read","reply.snippet.admissions","reply.snippet.all","reply.snippet.manage","staff.assistant.use","staff.task.create","team.chat.admissions","team.chat.general","workflow.contract.read"]', 1150),
 (pg_temp.srpf_id(1106), 'Lead owner assignment', '["lead.sales.owner.assign"]', 1160),
 (pg_temp.srpf_id(1107), 'Seller', '["client.read","lead.read","lead.sales.workflow.manage","sales.register.manage","sales.register.read"]', 1170);
CREATE TEMP TABLE srpf_grants(membership INTEGER, role_id UUID, scope JSONB);
INSERT INTO srpf_grants VALUES
 (302, pg_temp.srpf_id(1103), jsonb_build_object('kind', 'organization', 'key', pg_temp.srpf_id(1), 'resourceKind', NULL)),
 (302, pg_temp.srpf_id(1104), jsonb_build_object('kind', 'organization', 'key', pg_temp.srpf_id(1), 'resourceKind', NULL)),
 (302, pg_temp.srpf_id(1106), jsonb_build_object('kind', 'organization', 'key', pg_temp.srpf_id(1), 'resourceKind', NULL)),
 (303, pg_temp.srpf_id(1107), jsonb_build_object('kind', 'own', 'key', NULL, 'resourceKind', NULL)),
 (304, pg_temp.srpf_id(1101), jsonb_build_object('kind', 'own', 'key', NULL, 'resourceKind', NULL)),
 (304, pg_temp.srpf_id(1105), jsonb_build_object('kind', 'organization', 'key', pg_temp.srpf_id(1), 'resourceKind', NULL));
CREATE TEMP TABLE srpf_versions AS SELECT m.id AS membership_id, p.access_version
  FROM platform.organization_memberships m JOIN platform.profiles p ON p.id = m.profile_id
  WHERE m.organization_id = pg_temp.srpf_id(1);
GRANT SELECT ON srpf_roles, srpf_grants, srpf_versions TO authenticated;

SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.srpf_id(101),
  'claims', jsonb_build_object('sub', pg_temp.srpf_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS srpf_admin_setup \gset
SET LOCAL request.jwt.claims TO :'srpf_admin_setup';
SET LOCAL ROLE authenticated;
DO $srpf_roles$
DECLARE r RECORD; published JSONB; m INTEGER; items JSONB; bindings JSONB; bundles JSONB := '{}'::JSONB;
BEGIN
  FOR r IN SELECT * FROM srpf_roles ORDER BY request_base LOOP
    PERFORM platform.staff_role_command(pg_temp.srpf_id(1), r.role_id, 0, 'create',
      jsonb_build_object('label', 'SRPF ' || r.label, 'description', 'Synthetic role',
        'permissionKeys', r.keys), 'SRPF create role', pg_temp.srpf_id(r.request_base + 1));
    published := platform.staff_role_publish(pg_temp.srpf_id(1), r.role_id, 1,
      platform.staff_role_impact(pg_temp.srpf_id(1), r.role_id, 1) ->> 'impactFingerprint',
      'SRPF publish role', pg_temp.srpf_id(r.request_base + 2));
    bundles := bundles || jsonb_build_object(r.role_id::TEXT, published ->> 'bundleId');
  END LOOP;
  FOR m IN SELECT DISTINCT membership FROM srpf_grants ORDER BY 1 LOOP
    SELECT jsonb_agg(jsonb_build_object('roleId', g.role_id, 'scope', g.scope) ORDER BY g.role_id),
      jsonb_agg(jsonb_build_object('roleId', g.role_id, 'roleVersion', 2,
        'bundleId', (bundles ->> g.role_id::TEXT)::UUID, 'bundleVersion', 1) ORDER BY g.role_id)
      INTO items, bindings FROM srpf_grants g WHERE g.membership = m;
    PERFORM platform.staff_role_assignments_save(pg_temp.srpf_id(1), pg_temp.srpf_id(m),
      (SELECT access_version FROM srpf_versions WHERE membership_id = pg_temp.srpf_id(m)), items, bindings,
      'SRPF grant roles', pg_temp.srpf_id(2000 + m));
  END LOOP;
END
$srpf_roles$;
RESET ROLE;
SET LOCAL request.jwt.claims TO '';
UPDATE platform.staff_role_definitions SET workflow_key = 'sales_manager' WHERE id = pg_temp.srpf_id(1103);

SELECT pg_temp.srpf_approve(pg_temp.srpf_submit(111, 711, 'Первый'), 721) AS srpf_case_1,
  pg_temp.srpf_approve(pg_temp.srpf_submit(112, 712, 'Второй'), 722) AS srpf_case_2 \gset
SELECT canonical_lead_id AS srpf_lead_1 FROM platform.student_cases WHERE id = :'srpf_case_1' \gset
SELECT canonical_lead_id AS srpf_lead_2 FROM platform.student_cases WHERE id = :'srpf_case_2' \gset
-- Lead 1 belongs to the seller already; the lead card holds parents and the sale conditions.
UPDATE platform.leads SET current_owner_membership_id = pg_temp.srpf_id(303) WHERE id = :'srpf_lead_1';
INSERT INTO platform_private.lead_sale_conditions(organization_id, lead_id, fields, revision, updated_by_membership_id)
VALUES (pg_temp.srpf_id(1), :'srpf_lead_1', platform_private.lead_sale_condition_fields(jsonb_build_object(
    'signing_date', '2026-11-07', 'service_cost_minor', 100000, 'service_cost_currency', 'USD', 'service_cost_raw', '1000 USD',
    -- The lead card allows line breaks and tabs in «Родители»; the report field does not.
    'paid_minor', 20000, 'paid_currency', 'USD', 'paid_raw', '200 USD', 'student_parents', E'SRPF Мама\r\n\tПервого',
    'student_phones', '+996 000 000 111')), 1, pg_temp.srpf_id(301)),
  (pg_temp.srpf_id(1), :'srpf_lead_2', platform_private.lead_sale_condition_fields(jsonb_build_object(
    'signing_date', '2026-11-09', 'service_cost_minor', 10000000, 'service_cost_currency', 'RUB', 'service_cost_raw', '100000 RUB',
    'paid_minor', 1000000, 'paid_currency', 'RUB', 'paid_raw', '10000 RUB', 'student_parents', 'SRPF Мама Второго')), 1,
    pg_temp.srpf_id(301));

-- ---------------------------------------------------------------------------
-- 1. «Добавить продажу» with payment fields.
-- ---------------------------------------------------------------------------
SELECT pg_temp.srpf_assert(pg_temp.srpf_sale(103, 800, :'srpf_lead_1', '{"receipt_note":"нал"}') ->> 'error' = '42501',
  'a seller does not add sales to the report');
SELECT pg_temp.srpf_assert((pg_temp.srpf_sale(102, 803, :'srpf_lead_1', '{"extra_payments":[]}')) ->> 'message' = 'sales_register_invalid_details'
  AND NOT EXISTS (SELECT 1 FROM platform_private.sales_register WHERE lead_id = :'srpf_lead_1'),
  'extra payments are not part of «Добавить продажу», and a refusal adds nothing');
CREATE TEMP TABLE srpf_sales AS
  SELECT 1 AS n, pg_temp.srpf_sale(102, 801, :'srpf_lead_1', '{"paid_date":"2026-11-10","receipt_note":"нал"}') AS answer
  UNION ALL
  SELECT 2, pg_temp.srpf_sale(102, 802, :'srpf_lead_2', '{"parent_name":"SRPF Другой родитель"}');
SELECT pg_temp.srpf_assert((SELECT bool_and(answer ? 'ok') FROM srpf_sales), 'both sales go through: ' || (SELECT jsonb_agg(answer)::TEXT FROM srpf_sales));
SELECT (answer #>> '{ok,record_id}') AS srpf_record_1 FROM srpf_sales WHERE n = 1 \gset
SELECT (answer #>> '{ok,record_id}') AS srpf_record_2 FROM srpf_sales WHERE n = 2 \gset
SELECT pg_temp.srpf_assert((SELECT parent_name = 'SRPF Мама Первого' AND parent_phone = ''
    AND paid_date = DATE '2026-11-10' AND receipt_note = 'нал' FROM platform_private.sales_register WHERE id = :'srpf_record_1'),
  'the parents'' names come from the lead card, extra phones are not taken for theirs; date and note are saved');
SELECT pg_temp.srpf_assert((SELECT parent_name = 'SRPF Другой родитель' AND fields ->> 'service_cost_currency' = 'RUB'
    AND paid_date IS NULL FROM platform_private.sales_register WHERE id = :'srpf_record_2'),
  'typed parents win over the lead card; a sale in roubles is a report row');
SELECT pg_temp.srpf_assert(
  pg_temp.srpf_sale(102, 801, :'srpf_lead_1', '{"paid_date":"2026-11-10","receipt_note":"нал"}') #>> '{ok,record_id}' = :'srpf_record_1',
  'the replay answers the same record');
SELECT pg_temp.srpf_assert((pg_temp.srpf_sale(102, 801, :'srpf_lead_1', '{"paid_date":"2026-11-11"}')) ->> 'message' = 'sales_register_request_id_conflict'
    AND (SELECT paid_date = DATE '2026-11-10' FROM platform_private.sales_register WHERE id = :'srpf_record_1'),
  'the same request with other details is refused and changes nothing');
SELECT pg_temp.srpf_assert(NOT (pg_temp.srpf_call(101, format('platform.read_sales_register_v5(%L::UUID, 2026, 11, 0, %L::UUID)',
    pg_temp.srpf_id(1), :'srpf_record_1')) #> '{ok,selected}') ?| ARRAY['parent_name', 'paid_date', 'extra_payments', 'receipts'],
  'the previous read answers the previous row');

-- ---------------------------------------------------------------------------
-- 2. Rates for the whole line of the sales table.
-- ---------------------------------------------------------------------------
SELECT pg_temp.srpf_assert(pg_temp.srpf_call(101, format('platform.staff_set_sales_fx_rate_v1(%L::UUID, %L, %s)', pg_temp.srpf_id(1), c, r)) ? 'ok',
  'rate accepted: ' || c) FROM (VALUES ('USD', '87.5'), ('RUB', '1.05'), ('KZT', '0.18'), ('CNY', '13')) AS t(c, r);
SELECT pg_temp.srpf_assert(pg_temp.srpf_call(101, format('platform.staff_set_sales_fx_rate_v1(%L::UUID, %L, 1)', pg_temp.srpf_id(1), 'KGS'))
  ->> 'message' = 'sales_fx_rate_invalid', 'KGS still has no rate');

-- ---------------------------------------------------------------------------
-- 3. Edits and extra payments.
-- ---------------------------------------------------------------------------
CREATE FUNCTION pg_temp.srpf_edit(p_who INTEGER, p_request INTEGER, p_record UUID, p_details JSONB) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE v_row platform_private.sales_register%ROWTYPE; v_fields JSONB;
BEGIN
  SELECT * INTO v_row FROM platform_private.sales_register WHERE id = p_record;
  v_fields := (v_row.fields - 'needs_review') || jsonb_build_object('report_month', v_row.report_month,
    'owner_membership_id', v_row.owner_membership_id, 'needs_review', FALSE);
  RETURN pg_temp.srpf_call(p_who, format('platform.manage_sales_register_v3(%L::UUID, ''update'', %L::UUID, %s, %L::JSONB, NULL, NULL, ''SRPF edit'', %L::UUID, %L::JSONB)',
    pg_temp.srpf_id(1), p_record, v_row.version, v_fields, pg_temp.srpf_id(p_request), p_details));
END
$$;
CREATE FUNCTION pg_temp.srpf_payment(p_n INTEGER, p_on TEXT, p_amount TEXT, p_currency TEXT, p_note TEXT DEFAULT '') RETURNS JSONB LANGUAGE SQL IMMUTABLE AS $$
  SELECT jsonb_build_object('id', pg_temp.srpf_id(p_n), 'paid_on', p_on, 'amount_minor', p_amount, 'currency', p_currency, 'note', p_note)
$$;
SELECT pg_temp.srpf_assert(pg_temp.srpf_edit(103, 901, :'srpf_record_1', '{}') ->> 'error' = '42501', 'a seller does not edit');
SELECT pg_temp.srpf_assert(pg_temp.srpf_edit(102, 902, :'srpf_record_1', d) ->> 'message' = 'sales_register_invalid_details', 'refused: ' || d::TEXT)
FROM (VALUES
  (jsonb_build_object('extra_payments', jsonb_build_array(pg_temp.srpf_payment(3001, '2030-01-01', '100', 'USD')))),
  (jsonb_build_object('extra_payments', jsonb_build_array(pg_temp.srpf_payment(3001, '2026-12-01', '100', 'CNY')))),
  (jsonb_build_object('extra_payments', jsonb_build_array(pg_temp.srpf_payment(3001, '2026-12-01', '100', NULL)))),
  (jsonb_build_object('extra_payments', jsonb_build_array(pg_temp.srpf_payment(3001, NULL, '100', 'USD', 'нал')))),
  (jsonb_build_object('extra_payments', jsonb_build_array(pg_temp.srpf_payment(3001, '2026-12-01', '0', 'USD')))),
  (jsonb_build_object('extra_payments', jsonb_build_array(pg_temp.srpf_payment(3001, NULL, NULL, NULL)))),
  (jsonb_build_object('extra_payments', jsonb_build_array(pg_temp.srpf_payment(3001, '2026-02-30', NULL, NULL)))),
  (jsonb_build_object('extra_payments', jsonb_build_array(pg_temp.srpf_payment(3001, '2026-12-01', NULL, NULL), pg_temp.srpf_payment(3001, '2026-12-02', NULL, NULL)))),
  (jsonb_build_object('extra_payments', jsonb_build_array(pg_temp.srpf_payment(3001, '2026-12-01', NULL, NULL) || '{"extra":1}'))),
  ('{"parent_name": 7}'::JSONB), ('{"paid_date": "2030-01-01"}'::JSONB), ('{"manager_label": "x"}'::JSONB)
) AS t(d);
SELECT pg_temp.srpf_assert((SELECT version = 1 FROM platform_private.sales_register WHERE id = :'srpf_record_1'),
  'a refused edit leaves the whole record as it was');
SELECT pg_temp.srpf_assert(pg_temp.srpf_edit(102, 903, :'srpf_record_1', jsonb_build_object('parent_phone', '+996 000 000 222',
  'extra_payments', jsonb_build_array(
    pg_temp.srpf_payment(3001, '2026-12-05', '10000', 'USD'),
    pg_temp.srpf_payment(3002, '2026-12-20', '875000', 'KGS', 'нал'),
    pg_temp.srpf_payment(3003, '2027-01-15', NULL, NULL, 'в январе')))) ? 'ok', 'the Sales Manager saves three extra payments');
SELECT pg_temp.srpf_assert((SELECT version = 2 AND parent_phone = '+996 000 000 222' AND parent_name = 'SRPF Мама Первого'
    AND paid_date = DATE '2026-11-10' FROM platform_private.sales_register WHERE id = :'srpf_record_1'),
  'absent keys keep their values');
SELECT pg_temp.srpf_assert((SELECT count(*) = 3 FROM platform_private.sales_register_extra_payments WHERE record_id = :'srpf_record_1' AND removed_at IS NULL),
  'three extra payments');
SELECT pg_temp.srpf_assert(pg_temp.srpf_edit(102, 906, :'srpf_record_1', (SELECT jsonb_build_object('parent_name', parent_name)
    FROM platform_private.sales_register WHERE id = :'srpf_record_1')) ? 'ok',
  'a name taken from a card with line breaks can be saved again');

-- ---------------------------------------------------------------------------
-- 4. Money everywhere.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE srpf_read AS SELECT pg_temp.srpf_call(101, format('platform.read_sales_register_v6(%L::UUID, 2026, 11, 0, %L::UUID)',
  pg_temp.srpf_id(1), :'srpf_record_1')) -> 'ok' AS body;
SELECT pg_temp.srpf_assert((SELECT body #>> '{selected,parent_phone}' = '+996 000 000 222' AND body #>> '{selected,paid_date}' = '2026-11-10'
    AND jsonb_array_length(body #> '{selected,extra_payments}') = 3 AND body #>> '{selected,extra_payments,0,amount_minor}' = '10000'
    AND body #> '{selected,receipts}' = '[]'::JSONB FROM srpf_read), 'the new read answers the new fields: ' || (SELECT body -> 'selected' FROM srpf_read)::TEXT);
-- USD: 20000 first + 10000 extra; KGS: 875000 extra; RUB: 1000000 first (second sale). The message without amount adds nothing.
SELECT pg_temp.srpf_assert((SELECT jsonb_object_agg(t ->> 'currency', t ->> 'paid_minor') FROM srpf_read, jsonb_array_elements(body -> 'totals') AS t)
  = '{"KGS": "875000", "RUB": "1000000", "USD": "30000"}'::JSONB, 'totals count the extra payments: ' || (SELECT body -> 'totals' FROM srpf_read)::TEXT);

-- Debts: 1000 USD − (200 + 100 + 8750 KGS at 87.5 = 100) = 600 USD; 100000 RUB − 10000 RUB = 90000 RUB.
CREATE TEMP TABLE srpf_debts AS SELECT pg_temp.srpf_call(101, format('platform.student_debts_v2(%L::UUID)', pg_temp.srpf_id(1))) -> 'ok' AS body;
SELECT pg_temp.srpf_assert((SELECT jsonb_object_agg(t ->> 'currency', t ->> 'debt_minor') FROM srpf_debts, jsonb_array_elements(body -> 'totals') AS t)
  = '{"RUB": 9000000, "USD": 60000}'::JSONB
  OR (SELECT jsonb_object_agg(t ->> 'currency', (t ->> 'debt_minor')) FROM srpf_debts, jsonb_array_elements(body -> 'totals') AS t)
  = '{"RUB": "9000000", "USD": "60000"}'::JSONB, 'debts subtract the extra payments: ' || (SELECT body -> 'totals' FROM srpf_debts)::TEXT);

-- Received: November by the first payment's date, December by the extra payments' dates.
CREATE FUNCTION pg_temp.srpf_received(p_month INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT coalesce((SELECT jsonb_object_agg(t ->> 'currency', t ->> 'received_minor')
    FROM jsonb_array_elements(pg_temp.srpf_call(101, format('platform.reports_month_received_v1(%L::UUID, 2026, %s)', pg_temp.srpf_id(1), p_month))
      #> '{ok,totals}') AS t), '{}'::JSONB)
$$;
SELECT pg_temp.srpf_assert(pg_temp.srpf_received(11) = '{"RUB": "1000000", "USD": "20000"}'::JSONB, 'November: ' || pg_temp.srpf_received(11)::TEXT);
SELECT pg_temp.srpf_assert(pg_temp.srpf_received(12) = '{"KGS": "875000", "USD": "10000"}'::JSONB, 'December: ' || pg_temp.srpf_received(12)::TEXT);

-- The AI agent's report counts the same money.
DO $srpf_ai$
DECLARE agent TEXT; answer JSONB;
BEGIN
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', TRUE);
  PERFORM platform_private.ai_agents_ensure_rows(pg_temp.srpf_id(1));
  SELECT x.key INTO agent FROM platform_private.ai_agents x WHERE x.organization_id = pg_temp.srpf_id(1) ORDER BY x.key LIMIT 1;
  UPDATE platform_private.ai_agents SET enabled = TRUE WHERE organization_id = pg_temp.srpf_id(1) AND key = agent;
  answer := pg_temp.srpf_service(format('platform.ai_agent_tool_sales_report_v1(%L::UUID, %L, %L::JSONB)',
    pg_temp.srpf_id(1), agent, '{"from_month":"2026-11"}'));
  PERFORM pg_temp.srpf_assert(answer #>> '{ok,totals,paid_by_currency,USD}' = '300.00'
    AND answer #>> '{ok,totals,paid_by_currency,KGS}' = '8750.00' AND answer #>> '{ok,totals,paid_by_currency,RUB}' = '10000.00',
    'the AI report counts the extra payments: ' || answer::TEXT);
  PERFORM set_config('request.jwt.claims', '', TRUE);
END
$srpf_ai$;

-- Removing: sending the list without one payment keeps its row, marked removed.
SELECT pg_temp.srpf_assert(pg_temp.srpf_edit(102, 904, :'srpf_record_1', jsonb_build_object('extra_payments', jsonb_build_array(
    pg_temp.srpf_payment(3001, '2026-12-05', '10000', 'USD'), pg_temp.srpf_payment(3003, '2027-01-15', NULL, NULL, 'в январе')))) ? 'ok',
  'the Sales Manager removes one extra payment');
SELECT pg_temp.srpf_assert((SELECT count(*) FILTER (WHERE removed_at IS NULL) = 2 AND count(*) FILTER (WHERE removed_at IS NOT NULL) = 1
  FROM platform_private.sales_register_extra_payments WHERE record_id = :'srpf_record_1'), 'two live, one removed');
SELECT pg_temp.srpf_assert(pg_temp.srpf_edit(102, 905, :'srpf_record_2', jsonb_build_object('extra_payments', jsonb_build_array(
    pg_temp.srpf_payment(3001, '2026-12-05', '100', 'USD')))) ->> 'message' = 'sales_register_invalid_details',
  'another record''s payment id is not taken over');

-- ---------------------------------------------------------------------------
-- 4a. Debts of a lead with two cases, and of sales without a case. Undone afterwards.
-- ---------------------------------------------------------------------------
CREATE FUNCTION pg_temp.srpf_debt_rows(p_sale UUID) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT coalesce((SELECT jsonb_agg(jsonb_build_object('paid', r -> 'paid_minor', 'debt', r -> 'debt_minor'))
    FROM jsonb_array_elements(pg_temp.srpf_call(101, format('platform.student_debts_v2(%L::UUID)', pg_temp.srpf_id(1))) #> '{ok,rows}') AS r
    WHERE r ->> 'sale_id' = p_sale::TEXT), '[]'::JSONB)
$$;
SAVEPOINT srpf_debt_cases;
-- A closed earlier case of the same lead (one open and one closed case is allowed).
SET LOCAL session_replication_role = replica;
INSERT INTO platform.student_cases
  SELECT (jsonb_populate_record(NULL::platform.student_cases, to_jsonb(c) || jsonb_build_object('id', pg_temp.srpf_id(7001),
    'source_key', 'srpf-earlier-case', 'public_application_id', NULL, 'pilot_change_request_id', NULL,
    'state', 'closed', 'closed_at', clock_timestamp()))).*
  FROM platform.student_cases c WHERE c.id = :'srpf_case_1';
SET LOCAL session_replication_role = origin;
-- 1000 USD − (200 first + 100 extra) on each case, the extra payment counted once.
SELECT pg_temp.srpf_assert(pg_temp.srpf_debt_rows(:'srpf_record_1')
  = '[{"paid": 30000, "debt": 70000}, {"paid": 30000, "debt": 70000}]'::JSONB,
  'two cases do not double the extra payments: ' || pg_temp.srpf_debt_rows(:'srpf_record_1')::TEXT);
-- Two report rows without a case: a first payment that was not read, and none at all.
INSERT INTO platform_private.sales_register(id, organization_id, report_month, fields) VALUES
  (pg_temp.srpf_id(6101), pg_temp.srpf_id(1), DATE '2026-11-01', '{"applicant_name":"SRPF Без Дела Один",
    "service_cost_minor":50000,"service_cost_currency":"USD","paid_raw":"двести нал"}'),
  (pg_temp.srpf_id(6102), pg_temp.srpf_id(1), DATE '2026-11-01', '{"applicant_name":"SRPF Без Дела Два",
    "service_cost_minor":50000,"service_cost_currency":"USD"}');
INSERT INTO platform_private.sales_register_extra_payments(id, organization_id, record_id, paid_on, amount_minor, currency,
  created_by_membership_id)
SELECT pg_temp.srpf_id(6200 + n), pg_temp.srpf_id(1), pg_temp.srpf_id(6100 + n), DATE '2026-12-01', 10000, 'USD', pg_temp.srpf_id(302)
FROM unnest(ARRAY[1, 2]) AS n;
SELECT pg_temp.srpf_assert(pg_temp.srpf_debt_rows(pg_temp.srpf_id(6101)) = '[]'::JSONB,
  'an unread first payment stays unread, the extra payment does not replace it: ' || pg_temp.srpf_debt_rows(pg_temp.srpf_id(6101))::TEXT);
SELECT pg_temp.srpf_assert(pg_temp.srpf_debt_rows(pg_temp.srpf_id(6102)) = '[{"paid": 10000, "debt": 40000}]'::JSONB,
  'with no first payment the extra payment is what was paid: ' || pg_temp.srpf_debt_rows(pg_temp.srpf_id(6102))::TEXT);
ROLLBACK TO SAVEPOINT srpf_debt_cases;

-- ---------------------------------------------------------------------------
-- 5. Receipts.
-- ---------------------------------------------------------------------------
CREATE FUNCTION pg_temp.srpf_target(p_who INTEGER, p_record UUID, p_payment UUID) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.srpf_call(p_who, format('platform.staff_sales_receipt_upload_target_v1(%L::UUID, %L::UUID, %L::UUID)',
    pg_temp.srpf_id(1), p_record, p_payment))
$$;
CREATE FUNCTION pg_temp.srpf_record_file(p_record UUID, p_payment UUID, p_member INTEGER, p_n INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.srpf_service(format('platform.record_sales_receipt_file_v1(%L::UUID, %L::UUID, %L::UUID, %L::UUID, ''chek.pdf'', ''application/pdf'', 120, %L, %L, %L::UUID)',
    pg_temp.srpf_id(1), p_record, p_payment, pg_temp.srpf_id(p_member), repeat('a', 64),
    'sales-receipts/' || pg_temp.srpf_id(1)::TEXT || '/' || p_record::TEXT || '/' || pg_temp.srpf_id(p_n)::TEXT, pg_temp.srpf_id(p_n)))
$$;
SELECT pg_temp.srpf_assert(pg_temp.srpf_target(102, :'srpf_record_1', NULL) ? 'ok', 'the Sales Manager attaches');
SELECT pg_temp.srpf_assert(pg_temp.srpf_target(103, :'srpf_record_1', NULL) ->> 'error' = '42501', 'the row''s seller does not');
SELECT pg_temp.srpf_assert(pg_temp.srpf_target(104, :'srpf_record_1', NULL) ->> 'error' = '42501', 'the curator has no sales register');
SELECT pg_temp.srpf_assert(pg_temp.srpf_target(102, :'srpf_record_1', pg_temp.srpf_id(3001)) ? 'ok', 'the manager attaches to an extra payment');
SELECT pg_temp.srpf_assert(pg_temp.srpf_target(102, :'srpf_record_1', pg_temp.srpf_id(3002)) ->> 'error' = '42501', 'not to a removed one');
SELECT pg_temp.srpf_assert(pg_temp.srpf_record_file(:'srpf_record_1', NULL, 302, 4001) ? 'ok', 'the first payment''s receipt is stored');
SELECT pg_temp.srpf_assert(pg_temp.srpf_record_file(:'srpf_record_1', pg_temp.srpf_id(3001), 302, 4002) ? 'ok', 'the extra payment''s receipt is stored');
SELECT pg_temp.srpf_assert(pg_temp.srpf_record_file(:'srpf_record_2', NULL, 303, 4003) ->> 'error' = '42501', 'the service path checks the uploader too');
SELECT pg_temp.srpf_assert(pg_temp.srpf_call(103, format('platform.staff_sales_receipt_download_target_v1(%L::UUID, %L::UUID, %L::UUID)',
  pg_temp.srpf_id(1), :'srpf_record_2', pg_temp.srpf_id(4999))) ->> 'error' = '42501', 'no other seller''s row is opened');
SELECT pg_temp.srpf_assert(pg_temp.srpf_call(102, format('platform.record_sales_receipt_file_v1(%L::UUID, %L::UUID, NULL, %L::UUID, ''x'', ''application/pdf'', 1, %L, ''x'', %L::UUID)',
    pg_temp.srpf_id(1), :'srpf_record_1', pg_temp.srpf_id(302), repeat('a', 64), pg_temp.srpf_id(4004))) ->> 'error' = '42501',
  'staff cannot write file rows themselves');
SELECT (SELECT id::TEXT FROM platform_private.sales_register_receipts WHERE record_id = :'srpf_record_1' AND extra_payment_id IS NULL) AS srpf_receipt \gset
SELECT pg_temp.srpf_assert(pg_temp.srpf_call(103, format('platform.staff_sales_receipt_download_target_v1(%L::UUID, %L::UUID, %L::UUID)',
  pg_temp.srpf_id(1), :'srpf_record_1', :'srpf_receipt')) #>> '{ok,original_filename}' = 'chek.pdf', 'a reader of the row opens it');
SELECT pg_temp.srpf_assert(pg_temp.srpf_call(103, format('platform.remove_sales_receipt_v1(%L::UUID, %L::UUID, %L::UUID, %L::UUID)',
  pg_temp.srpf_id(1), :'srpf_record_1', :'srpf_receipt', pg_temp.srpf_id(4101))) ->> 'error' = '42501', 'a seller does not remove');
SELECT pg_temp.srpf_assert(pg_temp.srpf_call(102, format('platform.remove_sales_receipt_v1(%L::UUID, %L::UUID, %L::UUID, %L::UUID)',
  pg_temp.srpf_id(1), :'srpf_record_1', :'srpf_receipt', pg_temp.srpf_id(4102))) ? 'ok', 'the manager removes');
SELECT pg_temp.srpf_assert(pg_temp.srpf_call(103, format('platform.staff_sales_receipt_download_target_v1(%L::UUID, %L::UUID, %L::UUID)',
  pg_temp.srpf_id(1), :'srpf_record_1', :'srpf_receipt')) ->> 'error' = '42501', 'a removed receipt is not opened');

-- ---------------------------------------------------------------------------
-- 6. Posture.
-- ---------------------------------------------------------------------------
SELECT pg_temp.srpf_assert((SELECT c.relrowsecurity AND c.relforcerowsecurity FROM pg_class c WHERE c.oid = t.oid)
  AND NOT EXISTS (SELECT 1 FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) AS r(role_name)
      CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) AS p(privilege)
      WHERE has_table_privilege(r.role_name, t.oid, p.privilege)), t.oid::TEXT || ': forced RLS, no client privilege')
FROM (VALUES ('platform_private.sales_register_extra_payments'::REGCLASS), ('platform_private.sales_register_receipts'::REGCLASS)) AS t(oid);
SELECT pg_temp.srpf_assert(p.proconfig = ARRAY['search_path=""'] AND p.prosecdef
    AND coalesce((SELECT array_agg(DISTINCT CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE a.grantee::REGROLE::TEXT END)
      FROM aclexplode(p.proacl) a WHERE a.privilege_type = 'EXECUTE' AND a.grantee <> p.proowner), ARRAY[]::TEXT[]) = x.grantees,
  x.fn::TEXT || ': definer, empty search_path, exact grantees')
FROM (VALUES
  ('platform.create_sales_report_handoff_v2(uuid,uuid,uuid,uuid,date,jsonb)'::REGPROCEDURE, ARRAY['authenticated']),
  ('platform.manage_sales_register_v3(uuid,text,uuid,bigint,jsonb,bigint,text,text,uuid,jsonb)'::REGPROCEDURE, ARRAY['authenticated']),
  ('platform.read_sales_register_v6(uuid,integer,integer,integer,uuid,boolean,text,text,boolean,text,text)'::REGPROCEDURE, ARRAY['authenticated']),
  ('platform.staff_sales_receipt_upload_target_v1(uuid,uuid,uuid)'::REGPROCEDURE, ARRAY['authenticated']),
  ('platform.staff_sales_receipt_download_target_v1(uuid,uuid,uuid)'::REGPROCEDURE, ARRAY['authenticated']),
  ('platform.remove_sales_receipt_v1(uuid,uuid,uuid,uuid)'::REGPROCEDURE, ARRAY['authenticated']),
  ('platform.record_sales_receipt_file_v1(uuid,uuid,uuid,uuid,text,text,bigint,text,text,uuid)'::REGPROCEDURE, ARRAY['service_role']),
  ('platform_private.sales_register_details_command(uuid,uuid,uuid,jsonb,boolean)'::REGPROCEDURE, ARRAY[]::TEXT[]),
  ('platform_private.sales_register_apply_details(uuid,uuid,uuid,jsonb,boolean)'::REGPROCEDURE, ARRAY[]::TEXT[])
) AS x(fn, grantees) JOIN pg_proc p ON p.oid = x.fn;

\echo SRPF_SUITE_PASSED
ROLLBACK;
