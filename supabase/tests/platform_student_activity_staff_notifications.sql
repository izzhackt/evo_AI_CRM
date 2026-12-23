\set ON_ERROR_STOP on
-- Boundary suite for migration 456 «студент загрузил документ или написал — это видно в колокольчике всех по делу».
-- Runs on the real chain right after 456 inside one transaction that is rolled back. Synthetic people only; no provider,
-- no push, no production action.
--
-- Proves:
--  1. a file the Student uploads notifies the curator and the staff with the case's direction, once each, and only when the
--     file is accepted (verified and clean): a started or a failed upload is silent; the System Admin, staff of another
--     direction and the Student himself get nothing;
--  2. a version uploaded by staff notifies nobody;
--  3. a chat message of the Student notifies the curator and the direction staff; a message of the direction staff
--     notifies only the curator, as before 456;
--  4. the direction staff sees the document notification in staff_notifications_page_v2 with the item name;
--  5. the helpers stay closed to the API roles.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo A456_STUDENT_ACTIVITY_STAFF_NOTIFICATIONS_SUITE_START

CREATE FUNCTION pg_temp.a456_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('45600000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
GRANT EXECUTE ON FUNCTION pg_temp.a456_id(INTEGER) TO authenticated, anon, service_role;
CREATE FUNCTION pg_temp.a456_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A456: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.a456_call(p_who INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; v_state TEXT; v_message TEXT;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claims', (platform_private.custom_access_token_hook(jsonb_build_object(
      'user_id', pg_temp.a456_id(p_who), 'claims', jsonb_build_object('sub', pg_temp.a456_id(p_who), 'role', 'authenticated',
        'email', 'a456-' || p_who || '@example.invalid'))) -> 'claims')::TEXT, TRUE);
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
-- The scanner accepts a version: the proof row is written without its finalization (replica), the update runs the triggers.
CREATE FUNCTION pg_temp.a456_accept(p_version INTEGER, p_sha TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  SET LOCAL session_replication_role = replica;
  INSERT INTO platform_private.document_malware_scan_attestations(id, request_id, organization_id, student_case_id, document_slot_id,
    document_version_id, upload_finalization_id, scanned_sha256_hex, scanner_engine, scanner_engine_version,
    scanner_signature_version, scanner_protocol, scanned_at)
  VALUES (pg_temp.a456_id(p_version + 5000), pg_temp.a456_id(p_version + 6000), pg_temp.a456_id(1), pg_temp.a456_id(401),
    pg_temp.a456_id(821), pg_temp.a456_id(p_version), pg_temp.a456_id(p_version + 7000), p_sha, 'ClamAV', '1.4.2', '27500',
    'clamd-zinstream-v1', statement_timestamp());
  SET LOCAL session_replication_role = origin;
  UPDATE platform.document_versions SET integrity_status = 'verified', malware_status = 'clean',
    malware_scan_attestation_id = pg_temp.a456_id(p_version + 5000), validation_updated_at = statement_timestamp()
  WHERE organization_id = pg_temp.a456_id(1) AND id = pg_temp.a456_id(p_version);
END
$$;
-- Recipients of a kind in case 401, as sorted membership numbers.
CREATE FUNCTION pg_temp.a456_recipients(p_kind TEXT, p_event TEXT) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT COALESCE(string_agg(right(n.recipient_membership_id::TEXT, 3), ',' ORDER BY n.recipient_membership_id), '')
  FROM platform.staff_notifications n
  WHERE n.organization_id = pg_temp.a456_id(1) AND n.kind = p_kind AND n.event_key = p_event
$$;

-- ---------------------------------------------------------------------------
-- Fixture. People: 1 System Admin, 2 curator of case 401, 3 staff with all China cases (direction CN),
-- 4 staff with all Malaysia cases (direction MY), 5 the Student of case 401 with an activated portal.
-- ---------------------------------------------------------------------------
INSERT INTO platform.organizations(id, name) VALUES (pg_temp.a456_id(1), 'A456 Fictional organization');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a456_id(100 + n), 'a456-' || (100 + n) || '@example.invalid', '{}'::JSONB FROM generate_series(1, 5) AS n;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a456_id(200 + n), pg_temp.a456_id(100 + n), 'A456 Person ' || n, 'active', 1 FROM generate_series(1, 5) AS n;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  SELECT pg_temp.a456_id(300 + n), pg_temp.a456_id(1), pg_temp.a456_id(200 + n), 'active',
    CASE n WHEN 1 THEN 'admin'::platform.business_role WHEN 5 THEN 'student'::platform.business_role END,
    CASE n WHEN 1 THEN (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1)
      WHEN 5 THEN (SELECT id FROM platform.role_bundle_versions WHERE role = 'student' AND status = 'published' ORDER BY version DESC LIMIT 1) END,
    n = 1
  FROM generate_series(1, 5) AS n;
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.a456_id(501), pg_temp.a456_id(1), 'organization', pg_temp.a456_id(1), 1),
  (pg_temp.a456_id(1401), pg_temp.a456_id(1), 'student_case', pg_temp.a456_id(401), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id) VALUES
  (pg_temp.a456_id(1), pg_temp.a456_id(301), pg_temp.a456_id(501), 1, 1, TRUE, 'system', 'A456 synthetic organization scope', pg_temp.a456_id(601)),
  (pg_temp.a456_id(1), pg_temp.a456_id(305), pg_temp.a456_id(1401), 1, 1, TRUE, 'system', 'A456 synthetic case scope', pg_temp.a456_id(602));
SET LOCAL session_replication_role = replica;
INSERT INTO platform.student_cases(id, organization_id, student_membership_id, responsible_sales_membership_id,
  current_curator_membership_id, source_key, student_display_name, target_country, target_degree, program_direction,
  operational_stage, state, handoff_at, current_scope_id, current_scope_version, admissions_direction, pipeline_stage,
  portal_activated_at, created_at, updated_at)
VALUES (pg_temp.a456_id(401), pg_temp.a456_id(1), pg_temp.a456_id(305), pg_temp.a456_id(302), pg_temp.a456_id(302),
  'synthetic:a456:401', 'A456 Студент', 'China', 'bachelor', 'CN', 'documents', 'active', statement_timestamp(),
  pg_temp.a456_id(1401), 1, 'CN', 'documents', statement_timestamp(), statement_timestamp(), statement_timestamp());
INSERT INTO platform.document_slots(id, organization_id, student_case_id, requirement_id, intent_kind, display_label, group_label,
  created_by_membership_id) VALUES
  (pg_temp.a456_id(821), pg_temp.a456_id(1), pg_temp.a456_id(401), NULL, 'custom', 'Паспорт', 'Основные документы', pg_temp.a456_id(302));
SET LOCAL session_replication_role = origin;

-- Roles: the curator reads his own cases; staff 3 and 4 read every case of their direction.
CREATE TEMP TABLE a456_roles(role_id UUID, label TEXT, keys JSONB, request_base INTEGER);
INSERT INTO a456_roles VALUES
 (pg_temp.a456_id(1101), 'Curator', '["case.read.full","case.read.summary","communication.read.full","document.read.full","profile.read.full"]', 1110),
 (pg_temp.a456_id(1106), 'Direction reader', '["case.read.full","case.read.summary","communication.read.full","document.read.full","profile.read.full"]', 1160);
CREATE TEMP TABLE a456_grants(membership INTEGER, role_id UUID, scope JSONB);
INSERT INTO a456_grants VALUES
 (302, pg_temp.a456_id(1101), jsonb_build_object('kind', 'own', 'key', NULL, 'resourceKind', NULL)),
 (303, pg_temp.a456_id(1106), jsonb_build_object('kind', 'direction', 'key', 'CN', 'resourceKind', NULL)),
 (304, pg_temp.a456_id(1106), jsonb_build_object('kind', 'direction', 'key', 'MY', 'resourceKind', NULL));
CREATE TEMP TABLE a456_versions AS SELECT m.id AS membership_id, p.access_version
  FROM platform.organization_memberships m JOIN platform.profiles p ON p.id = m.profile_id
  WHERE m.organization_id = pg_temp.a456_id(1);
GRANT SELECT ON a456_roles, a456_grants, a456_versions TO authenticated;
SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a456_id(101),
  'claims', jsonb_build_object('sub', pg_temp.a456_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS a456_admin_setup \gset
SET LOCAL request.jwt.claims TO :'a456_admin_setup';
SET LOCAL ROLE authenticated;
DO $a456_roles$
DECLARE r RECORD; published JSONB; m INTEGER; items JSONB; bindings JSONB; bundles JSONB := '{}'::JSONB;
BEGIN
  FOR r IN SELECT * FROM a456_roles ORDER BY request_base LOOP
    PERFORM platform.staff_role_command(pg_temp.a456_id(1), r.role_id, 0, 'create',
      jsonb_build_object('label', 'A456 ' || r.label, 'description', 'Student activity notification synthetic role',
        'permissionKeys', r.keys), 'A456 create role', pg_temp.a456_id(r.request_base + 1));
    published := platform.staff_role_publish(pg_temp.a456_id(1), r.role_id, 1,
      platform.staff_role_impact(pg_temp.a456_id(1), r.role_id, 1) ->> 'impactFingerprint',
      'A456 publish role', pg_temp.a456_id(r.request_base + 2));
    bundles := bundles || jsonb_build_object(r.role_id::TEXT, published ->> 'bundleId');
  END LOOP;
  FOR m IN SELECT DISTINCT membership FROM a456_grants ORDER BY 1 LOOP
    SELECT jsonb_agg(jsonb_build_object('roleId', g.role_id, 'scope', g.scope) ORDER BY g.role_id),
      jsonb_agg(jsonb_build_object('roleId', g.role_id, 'roleVersion', 2,
        'bundleId', (bundles ->> g.role_id::TEXT)::UUID, 'bundleVersion', 1) ORDER BY g.role_id)
      INTO items, bindings FROM a456_grants g WHERE g.membership = m;
    PERFORM platform.staff_role_assignments_save(pg_temp.a456_id(1), pg_temp.a456_id(m),
      (SELECT access_version FROM a456_versions WHERE membership_id = pg_temp.a456_id(m)), items, bindings,
      'A456 grant roles', pg_temp.a456_id(2000 + m));
  END LOOP;
END
$a456_roles$;
RESET ROLE;
SET LOCAL request.jwt.claims TO '';

SELECT pg_temp.a456_assert(
  platform_private.staff_can_access(pg_temp.a456_id(1), pg_temp.a456_id(302), 'case.read.full', 'student_case', pg_temp.a456_id(401))
  AND platform_private.staff_can_access(pg_temp.a456_id(1), pg_temp.a456_id(303), 'case.read.full', 'student_case', pg_temp.a456_id(401))
  AND NOT platform_private.staff_can_access(pg_temp.a456_id(1), pg_temp.a456_id(304), 'case.read.full', 'student_case', pg_temp.a456_id(401)),
  'fixture: the curator and the China staff read case 401, the Malaysia staff does not');
SELECT pg_temp.a456_assert(
  (SELECT string_agg(right(r::TEXT, 3), ',' ORDER BY r) FROM platform_private.case_attention_recipients(
    pg_temp.a456_id(1), pg_temp.a456_id(401), pg_temp.a456_id(305)) AS r) = '302,303',
  'recipients of the Student''s activity: the curator and the China staff only');

-- ---------------------------------------------------------------------------
-- 1. The Student uploads a document.
-- ---------------------------------------------------------------------------
INSERT INTO platform.document_versions(id, organization_id, student_case_id, document_slot_id, version_no, original_filename,
  declared_mime_type, byte_size, sha256_hex, ingest_evidence_ref, submitted_by_membership_id) VALUES
  (pg_temp.a456_id(921), pg_temp.a456_id(1), pg_temp.a456_id(401), pg_temp.a456_id(821), 1, 'passport.pdf', 'application/pdf',
    128, repeat('a', 64), 'a456-synthetic', pg_temp.a456_id(305)),
  (pg_temp.a456_id(923), pg_temp.a456_id(1), pg_temp.a456_id(401), pg_temp.a456_id(821), 3, 'broken.pdf', 'application/pdf',
    128, repeat('c', 64), 'a456-synthetic', pg_temp.a456_id(305));
SELECT pg_temp.a456_assert(NOT EXISTS (SELECT 1 FROM platform.staff_notifications WHERE kind = 'student_document'),
  'a started upload notifies nobody yet');
UPDATE platform.document_versions SET integrity_status = 'failed', validation_updated_at = statement_timestamp()
  WHERE id = pg_temp.a456_id(923);
SELECT pg_temp.a456_assert(NOT EXISTS (SELECT 1 FROM platform.staff_notifications WHERE kind = 'student_document'),
  'a failed upload notifies nobody');
SELECT pg_temp.a456_accept(921, repeat('a', 64));
SELECT pg_temp.a456_assert(pg_temp.a456_recipients('student_document', 'student-document:' || pg_temp.a456_id(921)) = '302,303',
  'the Student''s upload notifies the curator and the China staff: '
    || pg_temp.a456_recipients('student_document', 'student-document:' || pg_temp.a456_id(921)));
SELECT pg_temp.a456_assert((SELECT bool_and(n.student_case_id = pg_temp.a456_id(401) AND n.actor_membership_id = pg_temp.a456_id(305)
    AND n.document_slot_id = pg_temp.a456_id(821) AND n.read_at IS NULL)
  FROM platform.staff_notifications n WHERE n.kind = 'student_document'), 'each row points at the case, the Student and the item');

-- ---------------------------------------------------------------------------
-- 2. Staff uploads a document: nobody is notified.
-- ---------------------------------------------------------------------------
INSERT INTO platform.document_versions(id, organization_id, student_case_id, document_slot_id, version_no, original_filename,
  declared_mime_type, byte_size, sha256_hex, ingest_evidence_ref, submitted_by_membership_id) VALUES
  (pg_temp.a456_id(922), pg_temp.a456_id(1), pg_temp.a456_id(401), pg_temp.a456_id(821), 2, 'passport-2.pdf', 'application/pdf',
    128, repeat('b', 64), 'a456-synthetic', pg_temp.a456_id(302));
SELECT pg_temp.a456_accept(922, repeat('b', 64));
SELECT pg_temp.a456_assert(pg_temp.a456_recipients('student_document', 'student-document:' || pg_temp.a456_id(922)) = '',
  'a version uploaded by staff notifies nobody');

-- ---------------------------------------------------------------------------
-- 3. Chat: the Student writes, then the China staff writes.
-- ---------------------------------------------------------------------------
INSERT INTO platform.case_chat_messages (id, organization_id, student_case_id, author_membership_id, body)
VALUES (pg_temp.a456_id(951), pg_temp.a456_id(1), pg_temp.a456_id(401), pg_temp.a456_id(305), 'A456 вопрос студента');
SELECT pg_temp.a456_assert(pg_temp.a456_recipients('case_message', 'case-message:' || pg_temp.a456_id(951)) = '302,303',
  'the Student''s message notifies the curator and the China staff: '
    || pg_temp.a456_recipients('case_message', 'case-message:' || pg_temp.a456_id(951)));
INSERT INTO platform.case_chat_messages (id, organization_id, student_case_id, author_membership_id, body)
VALUES (pg_temp.a456_id(952), pg_temp.a456_id(1), pg_temp.a456_id(401), pg_temp.a456_id(303), 'A456 ответ сотрудника');
SELECT pg_temp.a456_assert(pg_temp.a456_recipients('case_message', 'case-message:' || pg_temp.a456_id(952)) = '302',
  'a message of the China staff notifies only the curator, as before 456');

-- ---------------------------------------------------------------------------
-- 4. The China staff sees the upload in the bell, with the item name; the Malaysia staff sees nothing of it.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a456_call(103, format('platform.staff_notifications_page_v2(%L::UUID)', pg_temp.a456_id(1))) AS a456_page \gset
SELECT pg_temp.a456_assert(EXISTS (SELECT 1 FROM jsonb_array_elements((:'a456_page'::JSONB) -> 'ok' -> 'items') item
    WHERE item ->> 'kind' = 'student_document' AND item ->> 'subject_title' = 'Паспорт'
      AND item ->> 'student_case_id' = pg_temp.a456_id(401)::TEXT),
  'the China staff sees «Паспорт» in the bell: ' || :'a456_page');
SELECT pg_temp.a456_call(104, format('platform.staff_notifications_page_v2(%L::UUID)', pg_temp.a456_id(1))) AS a456_page_my \gset
SELECT pg_temp.a456_assert(NOT EXISTS (SELECT 1 FROM jsonb_array_elements((:'a456_page_my'::JSONB) -> 'ok' -> 'items') item
    WHERE item ->> 'kind' IN ('student_document', 'case_message')),
  'the Malaysia staff gets nothing of case 401: ' || :'a456_page_my');

-- ---------------------------------------------------------------------------
-- 5. Closed helpers.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a456_assert(NOT has_function_privilege('authenticated', 'platform_private.case_attention_recipients(uuid,uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'platform_private.case_attention_recipients(uuid,uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'platform_private.case_attention_recipients(uuid,uuid,uuid)', 'EXECUTE'),
  'the recipients helper is closed to the API roles');

\echo A456_STUDENT_ACTIVITY_STAFF_NOTIFICATIONS_SUITE_PASSED

ROLLBACK;
