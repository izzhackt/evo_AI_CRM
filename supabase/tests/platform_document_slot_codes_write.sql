\set ON_ERROR_STOP on
-- Boundary suite for migration 407 «Команды пункта пишут коды вида и группы» (задача владельца 07.12.2026). Runs on the real
-- chain right after 407 inside one transaction that is rolled back. Synthetic data only; no provider, no real person.
--
-- Proves:
--  1. creating an item with a kind code and a group code writes both; «Другое…» (no kind code) writes only the group code;
--  2. a kind code outside the catalog and a group code that does not name the given group label are refused (22023);
--  3. a call without codes (the web before 407) gets codes only for exact catalog labels, as the 406 marking does;
--  4. changing an item writes the codes as sent; a change of codes alone is a change; nothing changed is refused;
--  5. a change without codes keeps the kind code while the label stays and recomputes it when the label changes;
--  6. the answers keep their keys, so the web before 407 keeps working;
--  7. posture: the old signatures are gone; the new ones are SECURITY DEFINER with an empty search_path and executable only
--     by authenticated; the slot guard refuses a code change mixed with a status change.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo A407_DOCUMENT_SLOT_CODES_WRITE_SUITE_START

CREATE FUNCTION pg_temp.a407_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('40700000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a407_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A407: %', message; END IF;
END
$$;

-- ---------------------------------------------------------------------------
-- Fixture: actor 1 Admin, actor 3 Student; one active China case 801 without items.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE a407_actors(n INTEGER PRIMARY KEY, coarse platform.business_role, sysadmin BOOLEAN);
INSERT INTO a407_actors VALUES (1, 'admin', TRUE), (2, 'curator', FALSE), (3, 'student', FALSE);
INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.a407_id(1), 'A407 Fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a407_id(100 + n), 'a407-' || n || '@example.invalid', '{}'::JSONB FROM a407_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a407_id(200 + n), pg_temp.a407_id(100 + n), 'A407 Actor ' || n, 'active', 1 FROM a407_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin, created_at)
  SELECT pg_temp.a407_id(300 + a.n), pg_temp.a407_id(1), pg_temp.a407_id(200 + a.n), 'active', a.coarse,
    (SELECT id FROM platform.role_bundle_versions WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1), a.sysadmin,
    TIMESTAMPTZ '2026-01-01 00:00:00+00' + a.n * INTERVAL '1 day'
  FROM a407_actors a;
SET LOCAL session_replication_role = replica;
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.a407_id(401), pg_temp.a407_id(1), 'organization', pg_temp.a407_id(1), 1),
  (pg_temp.a407_id(411), pg_temp.a407_id(1), 'student_case', pg_temp.a407_id(801), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version, assignment_version, granted, actor_kind, reason, request_id)
  SELECT pg_temp.a407_id(1), pg_temp.a407_id(300 + n), pg_temp.a407_id(401), 1, 1, TRUE, 'system', 'A407 synthetic organization scope', pg_temp.a407_id(460 + n)
  FROM a407_actors;
INSERT INTO platform.student_cases (id, organization_id, student_membership_id, responsible_sales_membership_id, current_curator_membership_id,
  source_key, student_display_name, target_country, target_degree, program_direction, operational_stage, state, handoff_at, closed_at,
  current_scope_id, current_scope_version, admissions_direction, pipeline_stage, portal_activated_at, created_at, updated_at)
VALUES (pg_temp.a407_id(801), pg_temp.a407_id(1), pg_temp.a407_id(303), pg_temp.a407_id(301), pg_temp.a407_id(302), 'a407-case-1',
  'A407 Студент 1', 'CN', 'Бакалавриат', 'Информационные технологии', 'documents', 'active'::platform.student_case_state,
  clock_timestamp(), NULL, pg_temp.a407_id(411), 1, 'CN', 'documents', NULL, clock_timestamp(), clock_timestamp());
SET LOCAL session_replication_role = origin;

-- Runs one command as the Admin and returns its answer; the error code instead when it fails.
CREATE FUNCTION pg_temp.a407_run(p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE answer JSONB;
BEGIN
  PERFORM set_config('request.jwt.claims', (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a407_id(101),
    'claims', jsonb_build_object('sub', pg_temp.a407_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT, TRUE);
  BEGIN
    SET LOCAL ROLE authenticated;
    EXECUTE p_sql INTO answer;
    RESET ROLE;
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    answer := jsonb_build_object('error', SQLSTATE);
  END;
  PERFORM set_config('request.jwt.claims', '', TRUE);
  RETURN answer;
END
$$;
CREATE FUNCTION pg_temp.a407_create(p_n INTEGER, p_label TEXT, p_group TEXT, p_kind TEXT, p_group_code TEXT, p_legacy BOOLEAN DEFAULT FALSE)
RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a407_run(CASE WHEN p_legacy
    THEN format('SELECT platform.create_custom_document_slot(%L,%L,%L,%L,%L)',
      pg_temp.a407_id(1), pg_temp.a407_id(801), p_label, p_group, pg_temp.a407_id(500 + p_n))
    ELSE format('SELECT platform.create_custom_document_slot(%L,%L,%L,%L,%L,%L,%L)',
      pg_temp.a407_id(1), pg_temp.a407_id(801), p_label, p_group, pg_temp.a407_id(500 + p_n), p_kind, p_group_code) END)
$$;
CREATE FUNCTION pg_temp.a407_change(p_n INTEGER, p_slot UUID, p_label TEXT, p_group TEXT, p_kind TEXT, p_group_code TEXT,
  p_legacy BOOLEAN DEFAULT FALSE) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a407_run(CASE WHEN p_legacy
    THEN format('SELECT platform.change_document_slot_metadata(%L,%L,%L,%L,%L,%s,%L,%L)',
      pg_temp.a407_id(1), pg_temp.a407_id(801), p_slot, p_label, p_group,
      (SELECT s.version FROM platform.document_slots s WHERE s.id = p_slot), 'A407 synthetic change', pg_temp.a407_id(600 + p_n))
    ELSE format('SELECT platform.change_document_slot_metadata(%L,%L,%L,%L,%L,%s,%L,%L,%L,%L)',
      pg_temp.a407_id(1), pg_temp.a407_id(801), p_slot, p_label, p_group,
      (SELECT s.version FROM platform.document_slots s WHERE s.id = p_slot), 'A407 synthetic change', pg_temp.a407_id(600 + p_n),
      p_kind, p_group_code) END)
$$;
CREATE FUNCTION pg_temp.a407_codes(p_slot UUID) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT COALESCE(s.kind_code, '-') || '/' || COALESCE(s.group_code, '-') || ' ' || s.display_label || ' | ' || s.group_label
  FROM platform.document_slots s WHERE s.id = p_slot
$$;

CREATE TEMP TABLE a407_answers(n INTEGER PRIMARY KEY, answer JSONB);

-- ---------------------------------------------------------------------------
-- 1–3. Creating items.
-- ---------------------------------------------------------------------------
INSERT INTO a407_answers VALUES
  (1, pg_temp.a407_create(1, 'Загранпаспорт', 'Обязательные документы', 'passport', 'required')),
  (2, pg_temp.a407_create(2, 'Своя справка', 'Дополнительные документы', NULL, 'additional')),
  (3, pg_temp.a407_create(3, 'Виза', 'Дополнительные документы', 'visa_photo', 'additional')),
  (4, pg_temp.a407_create(4, 'Справка из банка', 'Дополнительные документы', 'bank_statement', 'required')),
  (5, pg_temp.a407_create(5, 'Справка из банка', 'Документы студента', NULL, NULL, TRUE)),
  (6, pg_temp.a407_create(6, 'Бумага из школы', 'Мои документы', NULL, NULL, TRUE));
SELECT pg_temp.a407_assert((SELECT bool_and(a.answer ? 'document_slot_id' AND NOT a.answer ? 'error') FROM a407_answers a WHERE a.n IN (1, 2, 5, 6)),
  'the four valid creations succeed');
SELECT pg_temp.a407_assert(pg_temp.a407_codes(((SELECT answer FROM a407_answers WHERE n = 1) ->> 'document_slot_id')::UUID)
  = 'passport/required Загранпаспорт | Обязательные документы', 'a kind and a group code are written');
SELECT pg_temp.a407_assert(pg_temp.a407_codes(((SELECT answer FROM a407_answers WHERE n = 2) ->> 'document_slot_id')::UUID)
  = '-/additional Своя справка | Дополнительные документы', '«Другое…» writes only the group code');
SELECT pg_temp.a407_assert((SELECT answer FROM a407_answers WHERE n = 3) = '{"error": "22023"}'::JSONB, 'an unknown kind code is refused');
SELECT pg_temp.a407_assert((SELECT answer FROM a407_answers WHERE n = 4) = '{"error": "22023"}'::JSONB,
  'a group code that does not name the group label is refused');
SELECT pg_temp.a407_assert(pg_temp.a407_codes(((SELECT answer FROM a407_answers WHERE n = 5) ->> 'document_slot_id')::UUID)
  = 'bank_statement/student_documents Справка из банка | Документы студента', 'a call without codes gets codes for exact catalog labels');
SELECT pg_temp.a407_assert(pg_temp.a407_codes(((SELECT answer FROM a407_answers WHERE n = 6) ->> 'document_slot_id')::UUID)
  = '-/- Бумага из школы | Мои документы', 'a call without codes and labels outside the catalog writes no codes');
SELECT pg_temp.a407_assert((SELECT bool_and((SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(a.answer) k) = ARRAY['document_requirement_id',
      'document_slot_id', 'group_label', 'intent_kind', 'organization_id', 'request_id', 'requirement_label', 'slot_status', 'student_case_id',
      'version']) FROM a407_answers a WHERE a.n IN (1, 2, 5, 6)),
  'the creation answer keeps its keys');

-- ---------------------------------------------------------------------------
-- 4–5. Changing items.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE a407_slots AS
  SELECT n, (answer ->> 'document_slot_id')::UUID AS id FROM a407_answers WHERE n IN (1, 2, 5, 6);
INSERT INTO a407_answers VALUES
  (11, pg_temp.a407_change(11, (SELECT id FROM a407_slots WHERE n = 1), 'Справка из банка', 'Дополнительные документы', 'bank_statement', 'additional'));
SELECT pg_temp.a407_assert(pg_temp.a407_codes((SELECT id FROM a407_slots WHERE n = 1))
  = 'bank_statement/additional Справка из банка | Дополнительные документы', 'a change writes the codes as sent');
SELECT pg_temp.a407_assert((SELECT (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(answer) k) FROM a407_answers WHERE n = 11)
  = ARRAY['changed_at', 'document_requirement_id', 'document_slot_id', 'expected_version', 'group_label', 'intent_kind', 'organization_id',
    'request_id', 'requirement_label', 'slot_status', 'student_case_id', 'version'],
  'the change answer keeps its keys');
INSERT INTO a407_answers VALUES
  (12, pg_temp.a407_change(12, (SELECT id FROM a407_slots WHERE n = 1), 'Справка из банка', 'Дополнительные документы', NULL, 'additional'));
SELECT pg_temp.a407_assert((SELECT answer ->> 'version' FROM a407_answers WHERE n = 12) = '3'
    AND pg_temp.a407_codes((SELECT id FROM a407_slots WHERE n = 1)) = '-/additional Справка из банка | Дополнительные документы',
  'a change of the kind code alone is a change («Другое…» clears the kind code)');
INSERT INTO a407_answers VALUES
  (13, pg_temp.a407_change(13, (SELECT id FROM a407_slots WHERE n = 1), 'Справка из банка', 'Дополнительные документы', NULL, 'additional'));
SELECT pg_temp.a407_assert((SELECT answer FROM a407_answers WHERE n = 13) = '{"error": "22023"}'::JSONB, 'nothing changed is refused');
INSERT INTO a407_answers VALUES
  (14, pg_temp.a407_change(14, (SELECT id FROM a407_slots WHERE n = 2), 'Своя справка', 'Обязательные документы', 'passport', 'additional'));
SELECT pg_temp.a407_assert((SELECT answer FROM a407_answers WHERE n = 14) = '{"error": "22023"}'::JSONB,
  'a change with a group code that does not name the group label is refused');
-- The web before 407: the label stays, the group changes — the kind code stays; the group code follows the group label.
INSERT INTO a407_answers VALUES
  (15, pg_temp.a407_change(15, (SELECT id FROM a407_slots WHERE n = 5), 'Справка из банка', 'Дополнительные документы', NULL, NULL, TRUE));
SELECT pg_temp.a407_assert(pg_temp.a407_codes((SELECT id FROM a407_slots WHERE n = 5))
  = 'bank_statement/additional Справка из банка | Дополнительные документы', 'a change without codes keeps the kind code while the label stays');
INSERT INTO a407_answers VALUES
  (16, pg_temp.a407_change(16, (SELECT id FROM a407_slots WHERE n = 5), 'Выписка за 6 месяцев', 'Мои документы', NULL, NULL, TRUE));
SELECT pg_temp.a407_assert(pg_temp.a407_codes((SELECT id FROM a407_slots WHERE n = 5))
  = '-/- Выписка за 6 месяцев | Мои документы', 'a new label outside the catalog clears the codes');
INSERT INTO a407_answers VALUES
  (17, pg_temp.a407_change(17, (SELECT id FROM a407_slots WHERE n = 6), 'Фото', 'Обязательные документы', NULL, NULL, TRUE));
SELECT pg_temp.a407_assert(pg_temp.a407_codes((SELECT id FROM a407_slots WHERE n = 6))
  = 'photo/required Фото | Обязательные документы', 'a new catalog label gets its codes');

-- ---------------------------------------------------------------------------
-- 7. Posture.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a407_assert(to_regprocedure('platform.create_custom_document_slot(uuid,uuid,text,text,uuid)') IS NULL
    AND to_regprocedure('platform.change_document_slot_metadata(uuid,uuid,uuid,text,text,bigint,text,uuid)') IS NULL,
  'the old signatures are gone');
SELECT pg_temp.a407_assert((SELECT count(*) = 2 AND bool_and(p.prosecdef AND p.proconfig = ARRAY['search_path=""']
      AND has_function_privilege('authenticated', p.oid, 'EXECUTE') AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
      AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE'))
    FROM pg_catalog.pg_proc p WHERE p.oid IN (
      to_regprocedure('platform.create_custom_document_slot(uuid,uuid,text,text,uuid,text,text)'),
      to_regprocedure('platform.change_document_slot_metadata(uuid,uuid,uuid,text,text,bigint,text,uuid,text,text)'))),
  'SECURITY DEFINER, empty search_path, executable by authenticated only');
DO $a407_guard$
BEGIN
  UPDATE platform.document_slots SET kind_code = 'photo', status = 'submitted'
  WHERE id = (SELECT id FROM a407_slots WHERE n = 2);
  RAISE EXCEPTION 'A407: the slot guard did not refuse a code change mixed with a status change';
EXCEPTION WHEN SQLSTATE '55000' OR SQLSTATE '23514' THEN NULL;
END
$a407_guard$;

\echo A407_DOCUMENT_SLOT_CODES_WRITE_SUITE_PASSED
ROLLBACK;
