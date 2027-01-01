\set ON_ERROR_STOP on
-- Boundary suite for the «История» дела and search fixes of the 30.12.2026 check. Runs on the real chain right after the
-- migration inside one transaction that is rolled back. Synthetic data only: no provider, no message, no real person or number.
--
-- Proves:
--  1. the history shows a board move with its step codes, a contact edit without the values, the opened Portal (also when a
--     self-registration approval opened it) and the closing with its outcome (no note), and a file check names the uploader;
--     the case reader without documents sees the new rows too and still no author on document rows; another organisation's
--     admin is refused;
--  2. one number typed as 0…, 996… or +996 … finds the lead on the board, the chat in Inbox, the unassigned lead of the
--     «Неразобранное» column, the sale in the sales report and the lead in «Добавить продажу»; the board finds by source and column names and no longer by codes or record numbers; the
--     unassigned phone search answers ids only, and nothing to a member who does not see that column.
BEGIN;
SET LOCAL TIME ZONE 'UTC';

\echo QA_HISTORY_SEARCH_SUITE_START

DO $r$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END $r$;

CREATE FUNCTION pg_temp.id(n BIGINT) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('5140a000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID $$;
GRANT EXECUTE ON FUNCTION pg_temp.id(BIGINT) TO authenticated;

CREATE FUNCTION pg_temp.ok(p_label TEXT, p_ok BOOLEAN, p_detail TEXT DEFAULT '') RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF p_ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'QA_HISTORY_SEARCH CHECK FAILED: % (%)', p_label, p_detail; END IF;
END $$;

-- run a statement as another identity, answer its single text value ('ERR sqlstate:message' on failure)
CREATE FUNCTION pg_temp.run_as(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE answer TEXT; saved TEXT := current_setting('request.jwt.claims', TRUE);
BEGIN
  PERFORM set_config('request.jwt.claims', p_claims, TRUE);
  EXECUTE format('SET LOCAL ROLE %I', p_role);
  BEGIN EXECUTE p_sql INTO answer; EXCEPTION WHEN OTHERS THEN answer := 'ERR ' || SQLSTATE || ':' || SQLERRM; END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', COALESCE(saved, ''), TRUE);
  RETURN answer;
END $$;

-- ---------------------------------------------------------------- actors
-- 101 system admin; 102 curator with the documents right; 103 case reader without it; 104 a student; 105 a salesperson;
-- 120 the system admin of another organisation.
INSERT INTO platform.organizations(id, name) VALUES (pg_temp.id(1), 'QA517 Fictional organization'), (pg_temp.id(2), 'QA517 Second organization');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.id(n), 'qa517-' || n || '@example.invalid', '{}'::JSONB FROM unnest(ARRAY[101, 102, 103, 104, 105, 120]) AS n;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version) VALUES
  (pg_temp.id(201), pg_temp.id(101), 'QA517 Admin', 'active', 1), (pg_temp.id(202), pg_temp.id(102), 'QA517 Curator', 'active', 1),
  (pg_temp.id(203), pg_temp.id(103), 'QA517 Case reader', 'active', 1), (pg_temp.id(204), pg_temp.id(104), 'QA517 Student', 'active', 1),
  (pg_temp.id(205), pg_temp.id(105), 'QA517 Seller', 'active', 1), (pg_temp.id(220), pg_temp.id(120), 'QA517 Other admin', 'active', 1);
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id) VALUES
  (pg_temp.id(301), pg_temp.id(1), pg_temp.id(201), 'active', 'admin',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1)),
  (pg_temp.id(302), pg_temp.id(1), pg_temp.id(202), 'active', NULL, NULL),
  (pg_temp.id(303), pg_temp.id(1), pg_temp.id(203), 'active', NULL, NULL),
  (pg_temp.id(305), pg_temp.id(1), pg_temp.id(205), 'active', NULL, NULL),
  (pg_temp.id(320), pg_temp.id(2), pg_temp.id(220), 'active', 'admin',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1));
UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE id IN (pg_temp.id(301), pg_temp.id(320));
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.id(401), pg_temp.id(1), 'organization', pg_temp.id(1), 1), (pg_temp.id(402), pg_temp.id(2), 'organization', pg_temp.id(2), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version, assignment_version, granted, actor_kind, reason, request_id) VALUES
  (pg_temp.id(1), pg_temp.id(301), pg_temp.id(401), 1, 1, TRUE, 'system', 'QA517 scope', pg_temp.id(601)),
  (pg_temp.id(2), pg_temp.id(320), pg_temp.id(402), 1, 1, TRUE, 'system', 'QA517 scope', pg_temp.id(602));

SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.id(101),
  'claims', jsonb_build_object('sub', pg_temp.id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS admin_claims \gset
SET LOCAL request.jwt.claims TO :'admin_claims';
SET LOCAL ROLE authenticated;
CREATE TEMP TABLE bundles(role_id UUID, bundle_id UUID);
GRANT SELECT, INSERT ON bundles TO authenticated;
DO $roles$
DECLARE r RECORD; published JSONB;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    (pg_temp.id(1101), 'QA517 Curator', '["case.read.full","case.read.summary","case.workflow.read","client.read","document.read.full"]'::JSONB, 1100),
    (pg_temp.id(1102), 'QA517 Case reader', '["case.read.full","case.read.summary","case.workflow.read","client.read"]'::JSONB, 1110),
    (pg_temp.id(1103), 'QA517 Sales', '["client.read","communication.read.full","communication.read.summary","lead.read","lead.sales.workflow.manage","staff.task.read"]'::JSONB, 1120)
  ) AS t(role_id, label, keys, base)
  LOOP
    PERFORM platform.staff_role_command(pg_temp.id(1), r.role_id, 0, 'create',
      jsonb_build_object('label', r.label, 'description', 'QA517 synthetic role', 'permissionKeys', r.keys), 'QA517 create role', pg_temp.id(r.base + 1));
    published := platform.staff_role_publish(pg_temp.id(1), r.role_id, 1,
      platform.staff_role_impact(pg_temp.id(1), r.role_id, 1) ->> 'impactFingerprint', 'QA517 publish role', pg_temp.id(r.base + 2));
    INSERT INTO bundles VALUES (r.role_id, (published ->> 'bundleId')::UUID);
  END LOOP;
END $roles$;
DO $assign$
DECLARE m BIGINT; r UUID;
BEGIN
  FOR m, r IN SELECT * FROM (VALUES (302::BIGINT, pg_temp.id(1101)), (303::BIGINT, pg_temp.id(1102)), (305::BIGINT, pg_temp.id(1103))) AS t(m, r) LOOP
    PERFORM platform.staff_role_assignments_save(pg_temp.id(1), pg_temp.id(m),
      (SELECT p.access_version FROM platform.profiles p JOIN platform.organization_memberships mm ON mm.profile_id = p.id WHERE mm.id = pg_temp.id(m)),
      jsonb_build_array(jsonb_build_object('roleId', r, 'scope', jsonb_build_object('kind', 'organization', 'key', pg_temp.id(1), 'resourceKind', NULL))),
      jsonb_build_array(jsonb_build_object('roleId', r, 'roleVersion', 2, 'bundleId', (SELECT b.bundle_id FROM bundles b WHERE b.role_id = r), 'bundleVersion', 1)),
      'QA517 grant', pg_temp.id(2000 + m));
  END LOOP;
END $assign$;
RESET ROLE;

CREATE TEMP TABLE claims AS
SELECT n, (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.id(n),
  'claims', jsonb_build_object('sub', pg_temp.id(n), 'role', 'authenticated'))) -> 'claims')::TEXT AS c
FROM unnest(ARRAY[101, 102, 103, 105, 120]) AS n;
GRANT SELECT ON claims TO authenticated;

-- ---------------------------------------------------------------- data (replica: skips triggers and FKs, keeps CHECKs)
SET LOCAL session_replication_role = replica;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id) VALUES
  (pg_temp.id(304), pg_temp.id(1), pg_temp.id(204), 'active', 'student',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'student' AND status = 'published' ORDER BY version DESC LIMIT 1));
INSERT INTO platform.student_cases(id, organization_id, responsible_sales_membership_id, current_curator_membership_id, source_key, student_display_name, target_country, target_degree, state,
  handoff_at, current_scope_id, current_scope_version, created_at, updated_at)
  SELECT pg_temp.id(n), pg_temp.id(1), pg_temp.id(305), pg_temp.id(302), 'qa517:case:' || n, 'QA517 Student', 'China', 'Bachelor', 'active',
    TIMESTAMPTZ '2026-09-15 00:00:00+00', pg_temp.id(401), 1, TIMESTAMPTZ '2026-09-02 00:00:00+00', TIMESTAMPTZ '2026-10-02 00:00:00+00'
  FROM unnest(ARRAY[4001, 4002, 4003]) AS n;
INSERT INTO platform.document_slots(id, organization_id, student_case_id, requirement_id, intent_kind, display_label, group_label, created_by_membership_id) VALUES
  (pg_temp.id(821), pg_temp.id(1), pg_temp.id(4001), NULL, 'custom', 'Загранпаспорт', 'QA517', pg_temp.id(301)),
  (pg_temp.id(822), pg_temp.id(1), pg_temp.id(4001), NULL, 'custom', 'Фото', 'QA517', pg_temp.id(301));
INSERT INTO platform.document_versions(id, organization_id, student_case_id, document_slot_id, version_no, original_filename, declared_mime_type,
  byte_size, sha256_hex, ingest_evidence_ref, submitted_by_membership_id) VALUES
  (pg_temp.id(921), pg_temp.id(1), pg_temp.id(4001), pg_temp.id(821), 1, 'a.pdf', 'application/pdf', 128, repeat('a', 64), 'qa517-synthetic', pg_temp.id(302)),
  (pg_temp.id(922), pg_temp.id(1), pg_temp.id(4001), pg_temp.id(822), 1, 'b.pdf', 'application/pdf', 128, repeat('b', 64), 'qa517-synthetic', pg_temp.id(304));
INSERT INTO platform.audit_events(id, organization_id, actor_kind, actor_profile_id, actor_principal, action, resource_type, resource_id,
  before_state, after_state, reason, request_id, created_at)
SELECT pg_temp.id(9800 + a.n), pg_temp.id(1), a.kind::platform.audit_actor_kind, a.profile, 'qa517:fixture', a.action, a.rtype, a.rid,
  a.before_state::JSONB, a.after_state::JSONB, 'QA517 fixture', pg_temp.id(9900 + a.n), a.at
FROM (VALUES
  (1, 'user', pg_temp.id(201), 'case.pipeline.move', 'student_case', pg_temp.id(4001),
    '{"pipeline_stage":"documents","pipeline_hidden":false}', '{"pipeline_stage":"ready_to_submit","pipeline_hidden":false,"pipeline_version":2}',
    TIMESTAMPTZ '2026-10-01 10:00:00+00'),
  (2, 'user', pg_temp.id(201), 'student.contact.update', 'student_case', pg_temp.id(4001),
    '{"fields":["phone"],"phone_last4":"7311"}', '{"fields":["phone"],"phone_last4":"7422"}', TIMESTAMPTZ '2026-10-02 10:00:00+00'),
  (3, 'user', pg_temp.id(201), 'student.portal.authority.activate', 'student_case', pg_temp.id(4001),
    '{}', '{"authority_activated":true}', TIMESTAMPTZ '2026-10-03 10:00:00+00'),
  (4, 'user', pg_temp.id(201), 'case.lifecycle.change', 'student_case', pg_temp.id(4001),
    '{"case_state":"active"}', '{"case_state":"closed","outcome":"enrolled","note":"QA517 closing note"}', TIMESTAMPTZ '2026-10-04 10:00:00+00'),
  (5, 'service', NULL::UUID, 'document.validation.attest', 'document_version', pg_temp.id(921), '{}', '{}', TIMESTAMPTZ '2026-10-05 10:00:00+00'),
  (6, 'service', NULL::UUID, 'document.validation.attest', 'document_version', pg_temp.id(922), '{}', '{}', TIMESTAMPTZ '2026-10-06 10:00:00+00'),
  (7, 'user', pg_temp.id(201), 'case.pipeline.move', 'student_case', pg_temp.id(4001),
    '{"pipeline_stage":"ready_to_submit","pipeline_hidden":false}', '{"pipeline_stage":"ready_to_submit","pipeline_hidden":true}',
    TIMESTAMPTZ '2026-10-07 10:00:00+00')
) AS a(n, kind, profile, action, rtype, rid, before_state, after_state, at);

-- Самостоятельные регистрации: одобрение дела 4002 само открыло Портал (события открытия нет), Портал 4003 открыт раньше.
UPDATE platform.student_cases SET student_membership_id = pg_temp.id(304), portal_activated_at =
  CASE WHEN id = pg_temp.id(4002) THEN TIMESTAMPTZ '2026-10-08 10:00:00+00' ELSE TIMESTAMPTZ '2026-10-01 10:00:00+00' END
  WHERE id IN (pg_temp.id(4002), pg_temp.id(4003));
INSERT INTO platform_private.student_applications(id, organization_id, auth_user_id, normalized_email, questionnaire, status, revision,
  submitted_at, decided_at, decided_by_membership_id, decision_reason, student_case_id)
SELECT pg_temp.id(8000 + n), pg_temp.id(1), pg_temp.id(8100 + n), 'qa517-app-' || n || '@example.invalid',
  jsonb_build_object('schemaVersion', 1, 'requestId', pg_temp.id(8200 + n), 'firstName', 'Тест', 'lastName', 'Тестова', 'nationality', 'KG',
    'studyLevels', jsonb_build_array('bachelor'), 'phone', '+996700000000', 'destinationCountries', jsonb_build_array('MY'),
    'intakeSeason', 'autumn', 'intakeYear', 2027, 'educationLevel', 'high_school', 'averageGrade', 4.5, 'gradeScale', '5',
    'studyFields', jsonb_build_array('Информационные технологии'), 'english', jsonb_build_object('mode', 'self', 'level', 'intermediate'),
    'tuitionBudget', '5000_10000', 'fundingSource', 'family', 'consent', TRUE, 'consentVersion', '2026-09-18'),
  'approved', 2, TIMESTAMPTZ '2026-10-07 10:00:00+00', TIMESTAMPTZ '2026-10-08 10:00:00+00', pg_temp.id(301), 'QA517 approval',
  pg_temp.id(4000 + n)
FROM unnest(ARRAY[2, 3]) AS n;
INSERT INTO platform.audit_events(id, organization_id, actor_kind, actor_profile_id, actor_principal, action, resource_type, resource_id,
  after_state, reason, request_id, created_at)
SELECT pg_temp.id(9700 + n), pg_temp.id(1), 'user', pg_temp.id(201), 'qa517:fixture', 'student.application.approve', 'student_application',
  pg_temp.id(8000 + n), jsonb_build_object('status', 'approved', 'student_case_id', pg_temp.id(4000 + n)), 'QA517 fixture',
  pg_temp.id(9750 + n), TIMESTAMPTZ '2026-10-08 10:00:00+00'
FROM unnest(ARRAY[2, 3]) AS n;

-- clients: 1 and 2 hold Kyrgyz numbers stored with «+996» and with «0»; 3 a foreign one; 4 and 5 are at «Лид квалифицирован»;
-- 6 is handed over to admissions.
INSERT INTO platform.clients(id, organization_id, display_name, normalized_name, phone, normalized_phone)
  SELECT pg_temp.id(6000 + c.n), pg_temp.id(1), c.name, platform_private.normalize_person_name(c.name), c.phone,
    platform_private.normalize_person_phone(c.phone)
  FROM (VALUES (1, 'QA517 Alpha', '+996701000111'), (2, 'QA517 Beta', '0555000222'), (3, 'QA517 Gamma', '+8613800000333'),
    (4, 'QA517 Алия', NULL), (5, 'QA517 Борис', NULL), (6, 'QA517 Delta', '+996700000666')) AS c(n, name, phone);
INSERT INTO platform.leads(id, organization_id, client_id, current_owner_membership_id, stage_key, source_key, lifecycle_state)
  SELECT pg_temp.id(7000 + l.n), pg_temp.id(1), pg_temp.id(6000 + l.n), CASE WHEN l.owned THEN pg_temp.id(305) END, l.stage, l.source, 'open'
  FROM (VALUES (1, FALSE, 'new', 'website'), (2, TRUE, 'new', 'other'), (3, TRUE, 'meeting_no_show', 'instagram'),
    (4, TRUE, 'qualified', 'whatsapp'), (5, TRUE, 'qualified', 'referral'), (6, TRUE, 'qualified', 'office')) AS l(n, owned, stage, source);
INSERT INTO platform.sales_admissions_handoffs(organization_id, lead_id, client_id, student_case_id, source_key, handoff_mode, reason,
  actor_membership_id, actor_profile_id, admissions_owner_membership_id, gate_version, gate_state, workflow_version,
  sales_context, client_context, provenance, conversation_links)
VALUES (pg_temp.id(1), pg_temp.id(7006), pg_temp.id(6006), pg_temp.id(4002), 'canonical-lead:' || pg_temp.id(7006), 'normal', 'QA517 handoff',
  pg_temp.id(305), pg_temp.id(205), pg_temp.id(302), 1, 'satisfied', 1, '{}', '{}', '[]', '[]');
INSERT INTO platform.communication_conversations(id, organization_id, responsible_sales_membership_id, queue, subject, current_scope_id,
  current_scope_version, created_from_webhook_event_id, canonical_client_id, canonical_lead_id, sales_authority_source, waha_session_name)
  SELECT pg_temp.id(5000 + n), pg_temp.id(1), pg_temp.id(305), 'sales', 'QA517 chat ' || n, pg_temp.id(401), 1,
    pg_temp.id(9000 + n), pg_temp.id(6000 + n), pg_temp.id(7000 + n), 'platform_intake', 'crm_primary'
  FROM generate_series(1, 2) AS n;
-- Chat 1 is a WhatsApp chat: its lead, unassigned and «new», is what the «Неразобранное» column shows.
INSERT INTO platform_private.wazzup_chat_bindings(organization_id, channel_id, chat_digits, conversation_id, source_webhook_event_id,
  identity_state)
VALUES (pg_temp.id(1), pg_temp.id(8500), '996701000111', pg_temp.id(5001), pg_temp.id(9001), 'new_client');
SET LOCAL session_replication_role = origin;

-- ---------------------------------------------------------------- 1. «История»
CREATE TEMP TABLE answers AS
SELECT n, pg_temp.run_as('authenticated', c, format('SELECT platform.staff_student_case_activity(%L::uuid, 100)::text', pg_temp.id(4001))) AS r
FROM claims WHERE n IN (101, 103);
CREATE TEMP TABLE ev AS
SELECT a.n, (e ->> 'id')::UUID AS audit_id, e FROM answers a, jsonb_array_elements(a.r::JSONB -> 'events') e;

SELECT pg_temp.ok('the admin and the case reader see all seven rows',
  (SELECT count(*) FROM ev WHERE n = 101) = 7 AND (SELECT count(*) FROM ev WHERE n = 103) = 7,
  (SELECT string_agg(DISTINCT left(r, 200), ' | ') FROM answers));
SELECT pg_temp.ok('a board move carries the step codes',
  (SELECT e -> 'stage_change' FROM ev WHERE n = 101 AND audit_id = pg_temp.id(9801))
    = '{"from":"documents","to":"ready_to_submit","hidden_before":false,"hidden_after":false}'::JSONB
  AND (SELECT e -> 'stage_change' -> 'hidden_after' FROM ev WHERE n = 101 AND audit_id = pg_temp.id(9807)) = 'true'::JSONB
  AND (SELECT e ->> 'target_kind' FROM ev WHERE n = 101 AND audit_id = pg_temp.id(9801)) = 'overview');
SELECT pg_temp.ok('a contact edit is a row with its author and no value at all',
  (SELECT (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(e) k)
     = ARRAY['action','author','changed_fields','id','occurred_at','target_id','target_kind']
   FROM ev WHERE n = 101 AND audit_id = pg_temp.id(9802))
  AND (SELECT e -> 'author' ->> 'name' FROM ev WHERE n = 101 AND audit_id = pg_temp.id(9802)) = 'QA517 Admin'
  AND (SELECT bool_and(position('7311' IN r) = 0 AND position('7422' IN r) = 0 AND position('phone' IN r) = 0) FROM answers));
SELECT pg_temp.ok('the opened Portal is a row with who did it',
  (SELECT e ->> 'action' FROM ev WHERE n = 101 AND audit_id = pg_temp.id(9803)) = 'student.portal.authority.activate'
  AND (SELECT e -> 'author' ->> 'name' FROM ev WHERE n = 101 AND audit_id = pg_temp.id(9803)) = 'QA517 Admin');
SELECT pg_temp.ok('the closing carries its outcome and never the note',
  (SELECT e -> 'closure_detail' FROM ev WHERE n = 101 AND audit_id = pg_temp.id(9804))
    = '{"from":"active","state":"closed","outcome":"enrolled"}'::JSONB
  AND (SELECT bool_and(position('closing note' IN r) = 0) FROM answers));
SELECT pg_temp.ok('a file check names who uploaded the file: the curator by name, a student as a student',
  (SELECT e -> 'author' FROM ev WHERE n = 101 AND audit_id = pg_temp.id(9805)) = '{"kind":"staff","name":"QA517 Curator"}'::JSONB
  AND (SELECT e -> 'author' FROM ev WHERE n = 101 AND audit_id = pg_temp.id(9806)) = '{"kind":"student","name":null}'::JSONB);
SELECT pg_temp.ok('without the documents right a document row still has no author and no title',
  (SELECT bool_and(NOT (e ? 'author') AND NOT (e ? 'document_detail')) FROM ev WHERE n = 103 AND e ->> 'target_kind' = 'documents')
  AND (SELECT e -> 'stage_change' ->> 'to' FROM ev WHERE n = 103 AND audit_id = pg_temp.id(9801)) = 'ready_to_submit');
SELECT pg_temp.ok('the admin of another organisation is refused',
  pg_temp.run_as('authenticated', (SELECT c FROM claims WHERE n = 120),
    format('SELECT platform.staff_student_case_activity(%L::uuid, 100)::text', pg_temp.id(4001))) LIKE 'ERR 42501:%');
CREATE FUNCTION pg_temp.history_rows(p_case BIGINT) RETURNS TEXT LANGUAGE plpgsql AS $$
BEGIN
  RETURN (SELECT COALESCE(jsonb_agg(jsonb_build_array(e ->> 'action', e -> 'author' ->> 'name', e ->> 'target_kind')), '[]'::JSONB)::TEXT
    FROM jsonb_array_elements(pg_temp.run_as('authenticated', (SELECT c FROM claims WHERE n = 101),
      format('SELECT platform.staff_student_case_activity(%L::uuid, 100)::text', pg_temp.id(p_case)))::JSONB -> 'events') AS e);
END $$;
SELECT pg_temp.ok('an approved self-registration shows the Portal it opened and who approved it',
  pg_temp.history_rows(4002)::JSONB = '[["student.portal.authority.activate","QA517 Admin","overview"]]'::JSONB, pg_temp.history_rows(4002));
SELECT pg_temp.ok('an approval that did not open the Portal adds no second «Открыт Портал»',
  pg_temp.history_rows(4003)::JSONB = '[]'::JSONB, pg_temp.history_rows(4003));

-- ---------------------------------------------------------------- 2. search
CREATE FUNCTION pg_temp.leads_found(p_query TEXT) RETURNS TEXT LANGUAGE plpgsql AS $$
BEGIN
  RETURN pg_temp.run_as('authenticated', (SELECT c FROM claims WHERE n = 101), format(
    'SELECT COALESCE(string_agg(right(p.lead_id::TEXT, 1), '','' ORDER BY p.lead_id), '''') FROM platform.staff_sales_lead_page(100, p_query => %L) AS p',
    p_query));
END $$;
SELECT pg_temp.ok('the board finds «' || t.query || '»', pg_temp.leads_found(t.query) = t.expected,
  'got ' || pg_temp.leads_found(t.query))
FROM (VALUES
  ('0701000111', '1'), ('996701000111', '1'), ('+996701000111', '1'), ('+996 701 000-111', '1'), ('(0701) 000 111', '1'),
  ('0555000222', '2'), ('+996555000222', '2'), ('+86 138 0000 0333', '3'), ('0701000999', ''),
  -- «+996 0…» с лишним нулём — тот же номер; кусок «9960» (или последние цифры) не должен находить все номера.
  ('+9960701000111', '1'), ('9960', ''), ('+996 0', ''),
  ('сайт', '1'), ('Instagram', '3'), ('не пришел', '3'), ('Неразобранное', '1'), ('переданы', '6'),
  ('квалиф', '4,5'), ('али', '4'), ('рекоменд', '5'),
  ('website', ''), ('meeting_no_show', ''), ('_', ''), ('5140a000', '')
) AS t(query, expected);

CREATE FUNCTION pg_temp.chats_found(p_query TEXT) RETURNS TEXT LANGUAGE plpgsql AS $$
BEGIN
  RETURN pg_temp.run_as('authenticated', (SELECT c FROM claims WHERE n = 101), format(
    'SELECT COALESCE(string_agg(right(p.conversation_id::TEXT, 1), '','' ORDER BY p.conversation_id), '''') FROM platform.staff_communication_page(%L, 100, p_query => %L) AS p',
    pg_temp.id(1), p_query));
END $$;
SELECT pg_temp.ok('Inbox finds «' || t.query || '»', pg_temp.chats_found(t.query) = t.expected, 'got ' || pg_temp.chats_found(t.query))
FROM (VALUES ('0701000111', '1'), ('+996 701 000 111', '1'), ('996555000222', '2'), ('0700999999', '')) AS t(query, expected);

CREATE FUNCTION pg_temp.unsorted_found(p_role TEXT, p_actor INTEGER, p_query TEXT) RETURNS TEXT LANGUAGE plpgsql AS $$
BEGIN
  RETURN pg_temp.run_as(p_role, COALESCE((SELECT c FROM claims WHERE n = p_actor), '{"role":"anon"}'),
    format('SELECT array_to_string(platform.staff_sales_unsorted_phone_v1(%L), '','')', p_query));
END $$;
SELECT pg_temp.ok('the «Неразобранное» column: the seller finds the unassigned lead by the number',
  pg_temp.unsorted_found('authenticated', 105, '0701000111') = pg_temp.id(7001)::TEXT);
SELECT pg_temp.ok('an owned lead and a name are not a match of the unassigned phone search',
  pg_temp.unsorted_found('authenticated', 105, '0555000222') = '' AND pg_temp.unsorted_found('authenticated', 105, 'QA517 Alpha') = '');
SELECT pg_temp.ok('a member who does not see the column gets nothing, and anon is refused',
  pg_temp.unsorted_found('authenticated', 103, '0701000111') = ''
  AND pg_temp.unsorted_found('authenticated', 120, '0701000111') = ''
  AND pg_temp.unsorted_found('anon', 0, '0701000111') LIKE 'ERR 42501:%');
-- An unassigned «new» lead without a chat: the column does not show it. The admin's board search finds it by the number,
-- so the empty answer of the column's phone search is about the chat and not about the number.
SET LOCAL session_replication_role = replica;
INSERT INTO platform.clients(id, organization_id, display_name, normalized_name, phone, normalized_phone)
  VALUES (pg_temp.id(6007), pg_temp.id(1), 'QA517 Epsilon', platform_private.normalize_person_name('QA517 Epsilon'), '+996701000777',
    platform_private.normalize_person_phone('+996701000777'));
INSERT INTO platform.leads(id, organization_id, client_id, current_owner_membership_id, stage_key, source_key, lifecycle_state)
  VALUES (pg_temp.id(7007), pg_temp.id(1), pg_temp.id(6007), NULL, 'new', 'website', 'open');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.ok('an unassigned lead without a chat is in neither the column nor its phone search',
  pg_temp.leads_found('0701000777') = '7'
  AND pg_temp.unsorted_found('authenticated', 105, '0701000777') = ''
  AND (SELECT position(pg_temp.id(7001)::TEXT IN c.pool) > 0 AND position(pg_temp.id(7007)::TEXT IN c.pool) = 0
    FROM (SELECT pg_temp.run_as('authenticated', (SELECT c FROM claims WHERE n = 105),
      'SELECT platform.staff_sales_unsorted_v1()::text') AS pool) AS c),
  pg_temp.unsorted_found('authenticated', 105, '0701000777'));

-- «Отчёт продаж» и «Добавить продажу»: запись с номером «0…», ищут «+996…».
SET LOCAL session_replication_role = replica;
INSERT INTO platform_private.sales_register(id, organization_id, report_month, fields)
VALUES (pg_temp.id(8600), pg_temp.id(1), DATE '2026-10-01',
  '{"applicant_name":"QA517 Sale","phone":"0555000333","country":"China","direction":"CN","manager_label":"QA517","signing_date":"2026-10-05"}');
SET LOCAL session_replication_role = origin;
CREATE FUNCTION pg_temp.sales_found(p_query TEXT) RETURNS TEXT LANGUAGE plpgsql AS $$
BEGIN
  RETURN pg_temp.run_as('authenticated', (SELECT c FROM claims WHERE n = 101), format(
    'SELECT jsonb_array_length(platform.read_sales_register_v6(%L, 2026, NULL, 0, NULL, FALSE, NULL, NULL, NULL, %L) -> ''rows'')::TEXT',
    pg_temp.id(1), p_query));
END $$;
SELECT pg_temp.ok('the sales report finds «' || t.query || '»', pg_temp.sales_found(t.query) = t.expected, pg_temp.sales_found(t.query))
FROM (VALUES ('+996555000333', '1'), ('996 555 000 333', '1'), ('0555000333', '1'), ('0555000999', '0')) AS t(query, expected);
CREATE FUNCTION pg_temp.intake_found(p_query TEXT) RETURNS TEXT LANGUAGE plpgsql AS $$
BEGIN
  RETURN pg_temp.run_as('authenticated', (SELECT c FROM claims WHERE n = 101), format(
    'SELECT COALESCE(string_agg(right(e ->> ''id'', 1), '','' ORDER BY e ->> ''id''), '''') FROM jsonb_array_elements(platform.sales_register_intake_options(%L, %L) -> ''leads'') AS e',
    pg_temp.id(1), p_query));
END $$;
SELECT pg_temp.ok('«Добавить продажу» finds «' || t.query || '»', pg_temp.intake_found(t.query) = t.expected, pg_temp.intake_found(t.query))
-- Имя, номер лида без ответственного (339) и слишком короткий запрос отбираются так же, как до правки номера.
FROM (VALUES ('+996555000222', '2'), ('0555000222', '2'), ('+996555000999', ''), ('qa517 beta', '2'), ('0701000111', '1'),
  ('Q', '')) AS t(query, expected);

-- ---------------------------------------------------------------- 3. posture
SELECT pg_temp.ok('the changed functions keep their posture; the helpers are closed to every API role',
  (SELECT bool_and(p.prosecdef AND p.proconfig = ARRAY['search_path=""']) FROM pg_proc p WHERE p.oid IN (
     'private.staff_student_case_activity(uuid,integer,timestamp with time zone,uuid)'::regprocedure,
     'private.staff_sales_lead_page(integer,timestamp with time zone,uuid,text,text,text,uuid,text,text)'::regprocedure,
     'platform.staff_sales_unsorted_phone_v1(text)'::regprocedure))
  AND (SELECT bool_and(NOT has_function_privilege(r, p.oid, 'EXECUTE'))
       FROM pg_proc p CROSS JOIN unnest(ARRAY['anon', 'authenticated', 'service_role']) AS r
       WHERE p.oid IN ('platform_private.phone_search_matches(text,text)'::regprocedure,
         'platform_private.phone_search_form(text)'::regprocedure,
         'platform_private.sales_search_label_matches(text,text,text,boolean,boolean)'::regprocedure))
  AND NOT has_function_privilege('service_role', 'platform.staff_sales_unsorted_phone_v1(text)', 'EXECUTE'));

\echo QA_HISTORY_SEARCH_SUITE_PASSED
ROLLBACK;
