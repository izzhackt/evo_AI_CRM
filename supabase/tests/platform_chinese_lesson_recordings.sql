\set ON_ERROR_STOP on
-- Boundary suite for migration 422 «Записи уроков» (владелец 10.12.2026: место для ссылки на запись). The runner invokes it
-- right after 422, matched by name so a renumbering keeps the hook. Accounts come through the real анкета path (submit and
-- decide student_application_v1), as in the 417 suite. Proven here:
--   (a) Admin only: add and remove from Sales, Students, an applicant without a membership, service_role and anon are 42501;
--   (b) strict writes: http and other schemes, a link with spaces, an over-long link or title, an empty or control-character
--       title, NULLs are 22023; titles and links are trimmed;
--   (c) students who see the section get the recordings newest first, with id, title, url and addedAt, whether or not they
--       signed up to the lesson; a client with another country still gets 42501; a removed recording disappears; removing an
--       unknown or already removed id changes nothing; the limits are 20 for students and 50 for staff;
--   (d) the 417 payload keys are unchanged (audience, lesson with its fields, signups with its fields), the join link still
--       reaches only a signed-up student;
--   (e) posture: forced RLS, no policies, no client grants, nothing in audit_events, the new and replaced functions keep
--       search_path, definer and grants.
-- Isolated synthetic fixtures only, rolled back.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

ALTER TABLE auth.users
  ADD COLUMN IF NOT EXISTS email_confirmed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS banned_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS is_anonymous BOOLEAN NOT NULL DEFAULT FALSE;
DO $p422_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$p422_auth_role$;

CREATE FUNCTION pg_temp.p422_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('42200000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.p422_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'P422: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.p422_call(p_who TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; v_state TEXT; v_message TEXT;
BEGIN
  BEGIN
    IF p_who IN ('anon', 'service_role') THEN
      PERFORM set_config('request.jwt.claims', jsonb_build_object('role', p_who)::TEXT, TRUE);
      EXECUTE format('SET LOCAL ROLE %I', p_who);
    ELSE
      PERFORM set_config('request.jwt.claims', (platform_private.custom_access_token_hook(jsonb_build_object(
        'user_id', p_who::UUID, 'claims', jsonb_build_object('sub', p_who::UUID, 'role', 'authenticated'))) -> 'claims')::TEXT, TRUE);
      SET LOCAL ROLE authenticated;
    END IF;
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
CREATE FUNCTION pg_temp.p422_read(p_user INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.p422_call(pg_temp.p422_id(p_user)::TEXT, 'platform.portal_chinese_lesson_v1()')
$$;
CREATE FUNCTION pg_temp.p422_sign(p_user INTEGER, p_lesson UUID) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.p422_call(pg_temp.p422_id(p_user)::TEXT,
    format('platform.portal_chinese_lesson_sign_up_v1(%L::UUID, %L::UUID)', p_lesson, pg_temp.p422_id(950)))
$$;
CREATE FUNCTION pg_temp.p422_cancel(p_user INTEGER, p_lesson UUID) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.p422_call(pg_temp.p422_id(p_user)::TEXT,
    format('platform.portal_chinese_lesson_cancel_v1(%L::UUID, %L::UUID)', p_lesson, pg_temp.p422_id(951)))
$$;
CREATE FUNCTION pg_temp.p422_staff_read(p_user INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.p422_call(pg_temp.p422_id(p_user)::TEXT, 'platform.staff_chinese_lesson_v1()')
$$;
CREATE FUNCTION pg_temp.p422_set(p_user INTEGER, p_starts TEXT, p_title TEXT, p_url TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.p422_call(pg_temp.p422_id(p_user)::TEXT,
    format('platform.staff_chinese_lesson_set_v1(%L::TIMESTAMPTZ, %L, %L)', p_starts, p_title, p_url))
$$;
CREATE FUNCTION pg_temp.p422_clear(p_user INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.p422_call(pg_temp.p422_id(p_user)::TEXT, 'platform.staff_chinese_lesson_clear_v1()')
$$;
CREATE FUNCTION pg_temp.p422_questionnaire(p_request UUID, p_countries JSONB, p_phone TEXT) RETURNS JSONB LANGUAGE SQL IMMUTABLE AS $$
  SELECT jsonb_build_object(
    'schemaVersion', 1, 'requestId', p_request::TEXT,
    'firstName', 'P422', 'lastName', 'Applicant', 'phone', p_phone,
    'destinationCountries', p_countries, 'intakeSeason', 'autumn', 'intakeYear', 2027,
    'educationLevel', 'high_school', 'averageGrade', 4.5, 'gradeScale', '5',
    'studyFields', jsonb_build_array('Инженерия'), 'studyLevels', jsonb_build_array('bachelor'),
    'nationality', 'KG', 'english', jsonb_build_object('mode', 'self', 'level', 'beginner'),
    'tuitionBudget', 'under_5000', 'fundingSource', 'family',
    'consent', TRUE, 'consentVersion', '2026-09-18')
$$;
CREATE FUNCTION pg_temp.p422_submit(p_user INTEGER, p_request INTEGER, p_countries JSONB) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE r JSONB;
BEGIN
  r := pg_temp.p422_call(pg_temp.p422_id(p_user)::TEXT, format('platform.submit_student_application_v1(%L::UUID, %L::JSONB, 0)',
    pg_temp.p422_id(p_request), pg_temp.p422_questionnaire(pg_temp.p422_id(p_request), p_countries, '+99655541' || lpad(p_user::TEXT, 4, '0'))));
  PERFORM pg_temp.p422_assert(r ? 'ok', 'анкета submit failed: ' || r::TEXT);
  RETURN (r #>> '{ok,id}')::UUID;
END
$$;
CREATE FUNCTION pg_temp.p422_approve(p_application UUID, p_request INTEGER) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE r JSONB;
BEGIN
  r := pg_temp.p422_call(pg_temp.p422_id(101)::TEXT, format(
    'platform.decide_student_application_v1(%L::UUID, 1, ''approve'', ''P422 synthetic decision'', %L::UUID)',
    p_application, pg_temp.p422_id(p_request)));
  PERFORM pg_temp.p422_assert(r #>> '{ok,status}' = 'approved', 'approval failed: ' || r::TEXT);
  RETURN (r #>> '{ok,student_case_id}')::UUID;
END
$$;
CREATE FUNCTION pg_temp.p422_iso(p_offset INTERVAL) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT to_char((statement_timestamp() + p_offset) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
$$;

CREATE FUNCTION pg_temp.p422_rec_add(p_user INTEGER, p_title TEXT, p_url TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.p422_call(pg_temp.p422_id(p_user)::TEXT,
    format('platform.staff_chinese_lesson_recording_add_v1(%L, %L)', p_title, p_url))
$$;
CREATE FUNCTION pg_temp.p422_rec_remove(p_user INTEGER, p_id UUID) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.p422_call(pg_temp.p422_id(p_user)::TEXT,
    format('platform.staff_chinese_lesson_recording_remove_v1(%L::UUID)', p_id))
$$;

SELECT 'P422_CHINESE_LESSON_RECORDINGS_SUITE_START' AS p422_suite_marker;

-- ---------------------------------------------------------------------------
-- Fixture: one organization; staff 101 system Admin, 102 Sales; applicants 111 and 112 (prospects, case pending), 114 (client
-- with Malaysia), 115 (applicant without a membership).
-- ---------------------------------------------------------------------------
INSERT INTO platform.organizations(id, name) VALUES (pg_temp.p422_id(1), 'P422 Fictional organization');
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.p422_id(2), pg_temp.p422_id(1), 'organization', pg_temp.p422_id(1), 1);
INSERT INTO auth.users(id, email, raw_user_meta_data, email_confirmed_at)
  SELECT pg_temp.p422_id(100 + n), 'p422-' || n || '@example.invalid', '{}'::JSONB, statement_timestamp()
  FROM unnest(ARRAY[1, 2, 11, 12, 14, 15]) AS n;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version) VALUES
  (pg_temp.p422_id(201), pg_temp.p422_id(101), 'P422 Admin', 'active', 1),
  (pg_temp.p422_id(202), pg_temp.p422_id(102), 'P422 Sales', 'active', 1);
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  SELECT pg_temp.p422_id(300 + a.n), pg_temp.p422_id(1), pg_temp.p422_id(200 + a.n), 'active', a.role::platform.business_role,
    (SELECT id FROM platform.role_bundle_versions WHERE role = a.role::platform.business_role
       AND status = 'published' ORDER BY version DESC LIMIT 1),
    a.role = 'admin'
  FROM (VALUES (1, 'admin'), (2, 'sales')) AS a(n, role);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  SELECT pg_temp.p422_id(1), pg_temp.p422_id(300 + n), pg_temp.p422_id(2), 1, 1, TRUE, 'system',
    'P422 synthetic organization scope', pg_temp.p422_id(600 + n)
  FROM generate_series(1, 2) AS n;
INSERT INTO platform.staff_departments(id, organization_id, name)
  VALUES (pg_temp.p422_id(930), pg_temp.p422_id(1), 'Отдел сопровождения');
DELETE FROM platform_private.student_application_configuration;
INSERT INTO platform_private.student_application_configuration
  (singleton, organization_id, review_department_id, enabled, intake_owner_membership_id)
  VALUES (TRUE, pg_temp.p422_id(1), pg_temp.p422_id(930), TRUE, NULL);

SELECT pg_temp.p422_approve(pg_temp.p422_submit(111, 711, '["MY"]'::JSONB), 721) AS p422_case_111,
  pg_temp.p422_approve(pg_temp.p422_submit(112, 712, '["IT"]'::JSONB), 722) AS p422_case_112,
  pg_temp.p422_approve(pg_temp.p422_submit(114, 714, '["MY"]'::JSONB), 724) AS p422_case_114,
  pg_temp.p422_submit(115, 715, '["CN"]'::JSONB) AS p422_app_115 \gset
-- 114 is a client: the case is on support (active), the country is Malaysia, so the section stays closed.
SET LOCAL session_replication_role = replica;
UPDATE platform.student_cases SET state = 'active', current_curator_membership_id = pg_temp.p422_id(301), handoff_at = now()
  WHERE id = :'p422_case_114';
SET LOCAL session_replication_role = origin;
SELECT (SELECT count(*) FROM platform.audit_events WHERE organization_id = pg_temp.p422_id(1)) AS p422_audit_before \gset

-- ---------------------------------------------------------------------------
-- (a) Admin only.
-- ---------------------------------------------------------------------------
SELECT pg_temp.p422_assert(pg_temp.p422_read(111) = '{"ok": {"audience": "prospect", "lesson": null, "recordings": []}}'::JSONB
    AND pg_temp.p422_staff_read(101) = '{"ok": {"lesson": null, "signups": {"count": 0, "items": []}, "recordings": []}}'::JSONB,
  'with no recordings the payloads are not [] : ' || pg_temp.p422_read(111)::TEXT || pg_temp.p422_staff_read(101)::TEXT);
SELECT pg_temp.p422_assert(bool_and(r.result ->> 'error' = '42501'),
  'a non-Admin reached the recording RPCs: ' || string_agg(r.who || ' ' || r.rpc || ' ' || r.result::TEXT, '; ')
    FILTER (WHERE r.result ->> 'error' IS DISTINCT FROM '42501'))
FROM (
  SELECT w.who, x.rpc, pg_temp.p422_call(w.who, x.rpc) AS result
  FROM (VALUES (pg_temp.p422_id(102)::TEXT), (pg_temp.p422_id(111)::TEXT), (pg_temp.p422_id(114)::TEXT),
      (pg_temp.p422_id(115)::TEXT), ('service_role'), ('anon')) AS w(who)
  CROSS JOIN (VALUES
      (format('platform.staff_chinese_lesson_recording_add_v1(%L, %L)', 'Урок 1', 'https://rec.example.invalid/422')),
      (format('platform.staff_chinese_lesson_recording_remove_v1(%L::UUID)', pg_temp.p422_id(900)))) AS x(rpc)
) r;
SELECT pg_temp.p422_assert((SELECT count(*) FROM platform_private.chinese_lesson_recordings) = 0, 'a refused call wrote a recording');

-- ---------------------------------------------------------------------------
-- (b) Strict writes.
-- ---------------------------------------------------------------------------
SELECT pg_temp.p422_assert(bool_and(r.result ->> 'error' = '22023'),
  'invalid input was not refused with 22023: ' || string_agg(r.label || ' ' || r.result::TEXT, '; ')
    FILTER (WHERE r.result ->> 'error' IS DISTINCT FROM '22023'))
FROM (VALUES
  ('http link', pg_temp.p422_rec_add(101, 'Урок 1', 'http://rec.example.invalid/422')),
  ('javascript link', pg_temp.p422_rec_add(101, 'Урок 1', 'javascript:alert(1)')),
  ('link with a space', pg_temp.p422_rec_add(101, 'Урок 1', 'https://rec.example.invalid/a b')),
  ('empty link', pg_temp.p422_rec_add(101, 'Урок 1', '   ')),
  ('NULL link', pg_temp.p422_rec_add(101, 'Урок 1', NULL)),
  ('link of 501 characters', pg_temp.p422_rec_add(101, 'Урок 1', 'https://rec.example.invalid/' || repeat('a', 473))),
  ('empty title', pg_temp.p422_rec_add(101, '   ', 'https://rec.example.invalid/422')),
  ('NULL title', pg_temp.p422_rec_add(101, NULL, 'https://rec.example.invalid/422')),
  ('title of 81 characters', pg_temp.p422_rec_add(101, repeat('я', 81), 'https://rec.example.invalid/422')),
  ('control character in the title', pg_temp.p422_rec_add(101, E'Урок\u0007', 'https://rec.example.invalid/422'))
) AS r(label, result);
SELECT pg_temp.p422_assert((SELECT count(*) FROM platform_private.chinese_lesson_recordings) = 0, 'a refused write left a recording');

-- ---------------------------------------------------------------------------
-- (c) Add, read newest first, remove.
-- ---------------------------------------------------------------------------
SELECT pg_temp.p422_rec_add(101, '  Урок 1 · Приветствие  ', '  https://rec.example.invalid/422-one  ') AS p422_add_one \gset
SELECT pg_temp.p422_assert(jsonb_array_length(:'p422_add_one'::JSONB #> '{ok,recordings}') = 1
    AND :'p422_add_one'::JSONB #>> '{ok,recordings,0,title}' = 'Урок 1 · Приветствие'
    AND :'p422_add_one'::JSONB #>> '{ok,recordings,0,url}' = 'https://rec.example.invalid/422-one'
    AND :'p422_add_one'::JSONB #>> '{ok,recordings,0,addedAt}' ~ '^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$'
    AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(:'p422_add_one'::JSONB #> '{ok,recordings,0}') k)
      = ARRAY['addedAt', 'id', 'title', 'url'],
  'the first recording was not stored trimmed with its four keys: ' || :'p422_add_one');
UPDATE platform_private.chinese_lesson_recordings SET created_at = statement_timestamp() - INTERVAL '1 day';
SELECT pg_temp.p422_rec_add(101, 'Урок 2', 'https://rec.example.invalid/422-two') AS p422_add_two \gset
SELECT :'p422_add_two'::JSONB #>> '{ok,recordings,0,id}' AS p422_rec_two,
  :'p422_add_two'::JSONB #>> '{ok,recordings,1,id}' AS p422_rec_one \gset
SELECT pg_temp.p422_assert(:'p422_add_two'::JSONB #>> '{ok,recordings,0,title}' = 'Урок 2'
    AND :'p422_add_two'::JSONB #>> '{ok,recordings,1,title}' = 'Урок 1 · Приветствие'
    AND pg_temp.p422_staff_read(101) = :'p422_add_two'::JSONB,
  'staff does not get the recordings newest first: ' || :'p422_add_two');
-- A prospect who did not sign up to anything sees both, newest first; the client with Malaysia is refused.
SELECT pg_temp.p422_assert(pg_temp.p422_read(111) #>> '{ok,recordings,0,id}' = :'p422_rec_two'
    AND pg_temp.p422_read(111) #>> '{ok,recordings,1,id}' = :'p422_rec_one'
    AND jsonb_array_length(pg_temp.p422_read(111) #> '{ok,recordings}') = 2
    AND pg_temp.p422_read(112) #> '{ok,recordings}' = pg_temp.p422_read(111) #> '{ok,recordings}'
    AND pg_temp.p422_read(111) #> '{ok,lesson}' = 'null'::JSONB
    AND pg_temp.p422_read(114) ->> 'error' = '42501',
  'students did not get the recordings without a sign-up, or an ineligible client did: ' || pg_temp.p422_read(111)::TEXT);
-- Remove: gone for students and staff; unknown, repeated and NULL ids change nothing.
SELECT pg_temp.p422_rec_remove(101, :'p422_rec_two'::UUID) AS p422_removed \gset
SELECT pg_temp.p422_assert(jsonb_array_length(:'p422_removed'::JSONB #> '{ok,recordings}') = 1
    AND :'p422_removed'::JSONB #>> '{ok,recordings,0,id}' = :'p422_rec_one'
    AND pg_temp.p422_read(111) #> '{ok,recordings}' = :'p422_removed'::JSONB #> '{ok,recordings}'
    AND pg_temp.p422_rec_remove(101, :'p422_rec_two'::UUID) = :'p422_removed'::JSONB
    AND pg_temp.p422_rec_remove(101, pg_temp.p422_id(901)) = :'p422_removed'::JSONB
    AND pg_temp.p422_call(pg_temp.p422_id(101)::TEXT, 'platform.staff_chinese_lesson_recording_remove_v1(NULL::UUID)') = :'p422_removed'::JSONB
    AND (SELECT count(*) FROM platform_private.chinese_lesson_recordings) = 2
    AND (SELECT count(*) FROM platform_private.chinese_lesson_recordings WHERE retired_at IS NOT NULL) = 1,
  'removing did not hide the recording, or the repeat was not a no-op: ' || :'p422_removed');
-- Limits: 20 for students, 50 for staff, newest first.
INSERT INTO platform_private.chinese_lesson_recordings(organization_id, title, url, created_by_membership_id, created_at)
  SELECT pg_temp.p422_id(1), 'Урок ' || n, 'https://rec.example.invalid/bulk-' || n, pg_temp.p422_id(301),
    statement_timestamp() - make_interval(mins => n)
  FROM generate_series(1, 60) AS n;
SELECT pg_temp.p422_assert(jsonb_array_length(pg_temp.p422_read(111) #> '{ok,recordings}') = 20
    AND jsonb_array_length(pg_temp.p422_staff_read(101) #> '{ok,recordings}') = 50
    AND pg_temp.p422_read(111) #>> '{ok,recordings,0,title}' = 'Урок 1'
    AND pg_temp.p422_staff_read(101) #>> '{ok,recordings,49,title}' = 'Урок 50',
  'the limits of 20 and 50 or the order are wrong');
DELETE FROM platform_private.chinese_lesson_recordings WHERE url LIKE '%/bulk-%';

-- ---------------------------------------------------------------------------
-- (d) The 417 payload is unchanged around the new key.
-- ---------------------------------------------------------------------------
SELECT pg_temp.p422_set(101, pg_temp.p422_iso(INTERVAL '2 days'), 'Урок 3', 'https://zoom.example.invalid/j/422') AS p422_lesson \gset
SELECT :'p422_lesson'::JSONB #>> '{ok,lesson,id}' AS p422_lesson_id \gset
SELECT pg_temp.p422_assert(
  (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(:'p422_lesson'::JSONB -> 'ok') k) = ARRAY['lesson', 'recordings', 'signups']
  AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(:'p422_lesson'::JSONB #> '{ok,lesson}') k)
    = ARRAY['id', 'joinUrl', 'past', 'startsAt', 'title']
  AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(:'p422_lesson'::JSONB #> '{ok,signups}') k) = ARRAY['count', 'items']
  AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(pg_temp.p422_read(111) -> 'ok') k) = ARRAY['audience', 'lesson', 'recordings']
  AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(pg_temp.p422_read(111) #> '{ok,lesson}') k)
    = ARRAY['id', 'joinUrl', 'signedUp', 'signedUpAt', 'startsAt', 'title']
  AND pg_temp.p422_read(111) #> '{ok,lesson,joinUrl}' = 'null'::JSONB
  AND pg_temp.p422_read(111)::TEXT NOT LIKE '%zoom.example.invalid%',
  'the 417 payload keys changed or the join link leaked: ' || :'p422_lesson' || pg_temp.p422_read(111)::TEXT);
SELECT pg_temp.p422_sign(111, :'p422_lesson_id'::UUID) AS p422_signed \gset
SELECT pg_temp.p422_assert(:'p422_signed'::JSONB #>> '{ok,lesson,signedUp}' = 'true'
    AND :'p422_signed'::JSONB #>> '{ok,lesson,joinUrl}' = 'https://zoom.example.invalid/j/422'
    AND jsonb_array_length(:'p422_signed'::JSONB #> '{ok,recordings}') = 1
    AND pg_temp.p422_staff_read(101) #>> '{ok,signups,count}' = '1',
  'sign-up lost the link or the recordings: ' || :'p422_signed');

-- ---------------------------------------------------------------------------
-- (e) Privacy and posture.
-- ---------------------------------------------------------------------------
SELECT pg_temp.p422_assert(bool_and(NOT has_table_privilege(r.role, 'platform_private.chinese_lesson_recordings', p.priv)),
  'a client role holds a table privilege on the recordings table')
FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) AS r(role)
CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) AS p(priv);
SELECT pg_temp.p422_assert(c.relrowsecurity AND c.relforcerowsecurity
    AND NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'platform_private' AND p.tablename = c.relname),
  c.relname || ' lost forced RLS or gained a policy')
FROM pg_class c WHERE c.oid = 'platform_private.chinese_lesson_recordings'::REGCLASS;
SELECT pg_temp.p422_assert(
  pg_temp.p422_call(pg_temp.p422_id(111)::TEXT, '(SELECT count(*) FROM platform_private.chinese_lesson_recordings)') ->> 'error' = '42501'
  AND pg_temp.p422_call(pg_temp.p422_id(101)::TEXT, '(SELECT count(*) FROM platform_private.chinese_lesson_recordings)') ->> 'error' = '42501',
  'a direct table read was not refused');
SELECT pg_temp.p422_assert(
  (SELECT count(*) FROM platform.audit_events WHERE organization_id = pg_temp.p422_id(1)) = :p422_audit_before,
  'a recording call wrote audit_events');
SELECT pg_temp.p422_assert(bool_and(p.proconfig = ARRAY['search_path=""']
    AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
    AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE')
    AND has_function_privilege('authenticated', p.oid, 'EXECUTE') = (p.pronamespace = 'platform'::REGNAMESPACE)
    AND p.prosecdef AND pg_get_userbyid(p.proowner) = 'postgres') AND count(*) = 4,
  'a 422 function lost its search_path, definer or grants')
FROM pg_proc p
WHERE p.oid IN ('platform_private.chinese_lesson_payload(uuid,uuid,boolean)'::regprocedure,
  'platform_private.chinese_lesson_staff_payload(uuid)'::regprocedure,
  'platform.staff_chinese_lesson_recording_add_v1(text,text)'::regprocedure,
  'platform.staff_chinese_lesson_recording_remove_v1(uuid)'::regprocedure);

SELECT 'A422_CHINESE_LESSON_RECORDINGS_SUITE_PASSED' AS p422_suite_marker;

ROLLBACK;
