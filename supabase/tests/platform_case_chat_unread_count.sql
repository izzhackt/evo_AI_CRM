\set ON_ERROR_STOP on
-- Boundary suite for migration 460 «число непрочитанных сообщений студентов у значка «Переписка».
-- Runs on the real chain right after 460 inside one transaction that is rolled back. Synthetic people only; no provider,
-- no push, no production action.
--
-- Proves:
--  1. a Student's messages (portal_case_chat_post_v1) count for the curator and the staff with the case's direction, not
--     for the System Admin, staff of another direction or the Student;
--  2. a colleague's reply (case_chat_command) clears the number for everyone — the thread no longer waits for an answer —
--     and staff replies themselves are never counted;
--  3. reading the thread clears only the reader's own number, and a new message counts again;
--  4. staff_notifications_state_v1 carries the number as chat_unread next to the bell's unread;
--  5. a closed case no longer counts;
--  6. the helper stays closed to the API roles.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo A460_CASE_CHAT_UNREAD_COUNT_SUITE_START

CREATE FUNCTION pg_temp.a460_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('46010000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
GRANT EXECUTE ON FUNCTION pg_temp.a460_id(INTEGER) TO authenticated, anon, service_role;
CREATE FUNCTION pg_temp.a460_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A460: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.a460_call(p_who INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; v_state TEXT; v_message TEXT;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claims', (platform_private.custom_access_token_hook(jsonb_build_object(
      'user_id', pg_temp.a460_id(p_who), 'claims', jsonb_build_object('sub', pg_temp.a460_id(p_who), 'role', 'authenticated',
        'email', 'a460-' || p_who || '@example.invalid'))) -> 'claims')::TEXT, TRUE);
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
-- Unread numbers of admin, curator, China staff, Malaysia staff and the Student: 301..305.
CREATE FUNCTION pg_temp.a460_counts() RETURNS TEXT LANGUAGE SQL AS $$
  SELECT string_agg(platform_private.case_chat_unread_count(pg_temp.a460_id(1), pg_temp.a460_id(300 + n))::TEXT, ',' ORDER BY n)
  FROM generate_series(1, 5) AS n
$$;
CREATE FUNCTION pg_temp.a460_say(p_request INTEGER, p_body TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a460_call(105, format('platform.portal_case_chat_post_v1(%L::UUID, %L)', pg_temp.a460_id(p_request), p_body))
$$;
CREATE FUNCTION pg_temp.a460_command(p_who INTEGER, p_request INTEGER, p_input JSONB) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a460_call(p_who, format('platform.case_chat_command(%L::UUID, %L::UUID, %L::UUID, %L::JSONB)',
    pg_temp.a460_id(1), pg_temp.a460_id(401), pg_temp.a460_id(p_request), p_input))
$$;
-- Read up to the newest message of the case, as the open thread does.
CREATE FUNCTION pg_temp.a460_read(p_who INTEGER, p_request INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a460_command(p_who, p_request, jsonb_build_object('mode', 'read', 'sequenceId',
    (SELECT max(m.sequence_id)::TEXT FROM platform.case_chat_messages m WHERE m.student_case_id = pg_temp.a460_id(401))))
$$;

-- ---------------------------------------------------------------------------
-- Fixture. People: 1 System Admin, 2 curator of case 401, 3 staff with all China cases (direction CN),
-- 4 staff with all Malaysia cases (direction MY), 5 the Student of case 401 with an activated portal.
-- ---------------------------------------------------------------------------
INSERT INTO platform.organizations(id, name) VALUES (pg_temp.a460_id(1), 'A460 Fictional organization');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a460_id(100 + n), 'a460-' || (100 + n) || '@example.invalid', '{}'::JSONB FROM generate_series(1, 5) AS n;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a460_id(200 + n), pg_temp.a460_id(100 + n), 'A460 Person ' || n, 'active', 1 FROM generate_series(1, 5) AS n;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  SELECT pg_temp.a460_id(300 + n), pg_temp.a460_id(1), pg_temp.a460_id(200 + n), 'active',
    CASE n WHEN 1 THEN 'admin'::platform.business_role WHEN 5 THEN 'student'::platform.business_role END,
    CASE n WHEN 1 THEN (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1)
      WHEN 5 THEN (SELECT id FROM platform.role_bundle_versions WHERE role = 'student' AND status = 'published' ORDER BY version DESC LIMIT 1) END,
    n = 1
  FROM generate_series(1, 5) AS n;
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.a460_id(501), pg_temp.a460_id(1), 'organization', pg_temp.a460_id(1), 1),
  (pg_temp.a460_id(1401), pg_temp.a460_id(1), 'student_case', pg_temp.a460_id(401), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id) VALUES
  (pg_temp.a460_id(1), pg_temp.a460_id(301), pg_temp.a460_id(501), 1, 1, TRUE, 'system', 'A460 synthetic organization scope', pg_temp.a460_id(601)),
  (pg_temp.a460_id(1), pg_temp.a460_id(305), pg_temp.a460_id(1401), 1, 1, TRUE, 'system', 'A460 synthetic case scope', pg_temp.a460_id(602)),
  (pg_temp.a460_id(1), pg_temp.a460_id(305), pg_temp.a460_id(501), 1, 1, TRUE, 'system', 'A460 Student organization scope', pg_temp.a460_id(603));
SET LOCAL session_replication_role = replica;
INSERT INTO platform.student_cases(id, organization_id, student_membership_id, responsible_sales_membership_id,
  current_curator_membership_id, source_key, student_display_name, target_country, target_degree, program_direction,
  operational_stage, state, handoff_at, current_scope_id, current_scope_version, admissions_direction, pipeline_stage,
  portal_activated_at, created_at, updated_at)
VALUES (pg_temp.a460_id(401), pg_temp.a460_id(1), pg_temp.a460_id(305), pg_temp.a460_id(302), pg_temp.a460_id(302),
  'synthetic:a460:401', 'A460 Студент', 'China', 'bachelor', 'CN', 'documents', 'active', statement_timestamp(),
  pg_temp.a460_id(1401), 1, 'CN', 'documents', statement_timestamp(), statement_timestamp(), statement_timestamp());
INSERT INTO platform.document_slots(id, organization_id, student_case_id, requirement_id, intent_kind, display_label, group_label,
  created_by_membership_id) VALUES
  (pg_temp.a460_id(821), pg_temp.a460_id(1), pg_temp.a460_id(401), NULL, 'custom', 'Паспорт', 'Основные документы', pg_temp.a460_id(302));
SET LOCAL session_replication_role = origin;

-- Roles: the curator reads his own cases; staff 3 and 4 read every case of their direction.
CREATE TEMP TABLE a460_roles(role_id UUID, label TEXT, keys JSONB, request_base INTEGER);
INSERT INTO a460_roles VALUES
 (pg_temp.a460_id(1101), 'Curator', '["case.read.full","case.read.summary","communication.read.full","document.read.full","profile.read.full"]', 1110),
 (pg_temp.a460_id(1106), 'Direction reader', '["case.read.full","case.read.summary","case.update.append","communication.read.full","document.read.full","profile.read.full"]', 1160);
CREATE TEMP TABLE a460_grants(membership INTEGER, role_id UUID, scope JSONB);
INSERT INTO a460_grants VALUES
 (302, pg_temp.a460_id(1101), jsonb_build_object('kind', 'own', 'key', NULL, 'resourceKind', NULL)),
 (303, pg_temp.a460_id(1106), jsonb_build_object('kind', 'direction', 'key', 'CN', 'resourceKind', NULL)),
 (304, pg_temp.a460_id(1106), jsonb_build_object('kind', 'direction', 'key', 'MY', 'resourceKind', NULL));
CREATE TEMP TABLE a460_versions AS SELECT m.id AS membership_id, p.access_version
  FROM platform.organization_memberships m JOIN platform.profiles p ON p.id = m.profile_id
  WHERE m.organization_id = pg_temp.a460_id(1);
GRANT SELECT ON a460_roles, a460_grants, a460_versions TO authenticated;
SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a460_id(101),
  'claims', jsonb_build_object('sub', pg_temp.a460_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS a460_admin_setup \gset
SET LOCAL request.jwt.claims TO :'a460_admin_setup';
SET LOCAL ROLE authenticated;
DO $a460_roles$
DECLARE r RECORD; published JSONB; m INTEGER; items JSONB; bindings JSONB; bundles JSONB := '{}'::JSONB;
BEGIN
  FOR r IN SELECT * FROM a460_roles ORDER BY request_base LOOP
    PERFORM platform.staff_role_command(pg_temp.a460_id(1), r.role_id, 0, 'create',
      jsonb_build_object('label', 'A460 ' || r.label, 'description', 'Student activity notification synthetic role',
        'permissionKeys', r.keys), 'A460 create role', pg_temp.a460_id(r.request_base + 1));
    published := platform.staff_role_publish(pg_temp.a460_id(1), r.role_id, 1,
      platform.staff_role_impact(pg_temp.a460_id(1), r.role_id, 1) ->> 'impactFingerprint',
      'A460 publish role', pg_temp.a460_id(r.request_base + 2));
    bundles := bundles || jsonb_build_object(r.role_id::TEXT, published ->> 'bundleId');
  END LOOP;
  FOR m IN SELECT DISTINCT membership FROM a460_grants ORDER BY 1 LOOP
    SELECT jsonb_agg(jsonb_build_object('roleId', g.role_id, 'scope', g.scope) ORDER BY g.role_id),
      jsonb_agg(jsonb_build_object('roleId', g.role_id, 'roleVersion', 2,
        'bundleId', (bundles ->> g.role_id::TEXT)::UUID, 'bundleVersion', 1) ORDER BY g.role_id)
      INTO items, bindings FROM a460_grants g WHERE g.membership = m;
    PERFORM platform.staff_role_assignments_save(pg_temp.a460_id(1), pg_temp.a460_id(m),
      (SELECT access_version FROM a460_versions WHERE membership_id = pg_temp.a460_id(m)), items, bindings,
      'A460 grant roles', pg_temp.a460_id(2000 + m));
  END LOOP;
END
$a460_roles$;
RESET ROLE;
SET LOCAL request.jwt.claims TO '';

-- ---------------------------------------------------------------------------
-- 1. The Student writes twice.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a460_assert(pg_temp.a460_counts() = '0,0,0,0,0', 'nothing to read yet: ' || pg_temp.a460_counts());
SELECT pg_temp.a460_say(951, 'A460 вопрос') AS a460_first \gset
SELECT pg_temp.a460_assert((:'a460_first'::JSONB) ? 'ok', 'the Student may write: ' || :'a460_first');
SELECT pg_temp.a460_say(952, 'A460 ещё вопрос');
SELECT pg_temp.a460_assert(pg_temp.a460_counts() = '0,2,2,0,0',
  'the curator and the China staff see both messages, nobody else: ' || pg_temp.a460_counts());

-- ---------------------------------------------------------------------------
-- 2. The China staff replies: the thread waits for the Student now, so nobody has a number.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a460_command(103, 953, jsonb_build_object('mode', 'post', 'body', 'A460 ответ')) AS a460_reply \gset
SELECT pg_temp.a460_assert((:'a460_reply'::JSONB) ? 'ok', 'the China staff may reply: ' || :'a460_reply');
SELECT pg_temp.a460_assert(pg_temp.a460_counts() = '0,0,0,0,0', 'an answered thread is not counted: ' || pg_temp.a460_counts());

-- ---------------------------------------------------------------------------
-- 3. The Student writes again (unread messages before the reply count too, the reply itself never). The curator reads;
--    only his number clears. A new message counts again.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a460_say(954, 'A460 новое');
SELECT pg_temp.a460_assert(pg_temp.a460_counts() = '0,3,3,0,0', 'the Student messages count again: ' || pg_temp.a460_counts());
SELECT pg_temp.a460_assert((pg_temp.a460_read(102, 701)) ? 'ok', 'the curator may mark the thread read');
SELECT pg_temp.a460_assert(pg_temp.a460_counts() = '0,0,3,0,0', 'reading clears only the reader: ' || pg_temp.a460_counts());
SELECT pg_temp.a460_say(955, 'A460 и ещё');
SELECT pg_temp.a460_assert(pg_temp.a460_counts() = '0,1,4,0,0', 'a new message counts again: ' || pg_temp.a460_counts());

-- ---------------------------------------------------------------------------
-- 4. The poll the CRM makes once a minute carries the number next to the bell's.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a460_call(103, 'platform.staff_notifications_state_v1()') AS a460_state \gset
SELECT pg_temp.a460_assert((:'a460_state'::JSONB) -> 'ok' ->> 'chat_unread' = '4'
    AND (:'a460_state'::JSONB) -> 'ok' ? 'unread' AND (:'a460_state'::JSONB) -> 'ok' ->> 'access' = 'true',
  'the poll answers chat_unread for the China staff: ' || :'a460_state');
SELECT pg_temp.a460_call(101, 'platform.staff_notifications_state_v1()') AS a460_admin_state \gset
SELECT pg_temp.a460_assert((:'a460_admin_state'::JSONB) -> 'ok' ->> 'chat_unread' = '0', 'the System Admin has none: ' || :'a460_admin_state');

-- ---------------------------------------------------------------------------
-- 5. A closed case stops counting.
-- ---------------------------------------------------------------------------
SET LOCAL session_replication_role = replica;
UPDATE platform.student_cases SET state = 'closed', closed_at = statement_timestamp() WHERE id = pg_temp.a460_id(401);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.a460_assert(pg_temp.a460_counts() = '0,0,0,0,0', 'a closed case is not counted: ' || pg_temp.a460_counts());

-- ---------------------------------------------------------------------------
-- 6. Closed helper.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a460_assert(NOT has_function_privilege('authenticated', 'platform_private.case_chat_unread_count(uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'platform_private.case_chat_unread_count(uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'platform_private.case_chat_unread_count(uuid,uuid)', 'EXECUTE'),
  'the counting helper is closed to the API roles');

\echo A460_CASE_CHAT_UNREAD_COUNT_SUITE_PASSED

ROLLBACK;
