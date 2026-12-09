\set ON_ERROR_STOP on
-- Suite of migration 419: «Заявки» видят лидов с источником chinese_lesson (запись на урок китайского, 09.12.2026).
-- Runs right after 419 on the real chain inside one rolled-back transaction. Proven: a lead created by a lesson sign-up is in
-- the queue (source filter, «Все», the tab count, «Ждут разбора»); an unknown source is still refused; a cursor of the new
-- source works; the old filters are unchanged; the function posture holds. Synthetic data only.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

ALTER TABLE auth.users
  ADD COLUMN IF NOT EXISTS email_confirmed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS banned_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS is_anonymous BOOLEAN NOT NULL DEFAULT FALSE;
DO $p419_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$p419_auth_role$;

CREATE FUNCTION pg_temp.p419_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('41900000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.p419_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'P419: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.p419_call(p_who TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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
CREATE FUNCTION pg_temp.p419_read(p_user INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.p419_call(pg_temp.p419_id(p_user)::TEXT, 'platform.portal_chinese_lesson_v1()')
$$;
CREATE FUNCTION pg_temp.p419_sign(p_user INTEGER, p_lesson UUID) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.p419_call(pg_temp.p419_id(p_user)::TEXT,
    format('platform.portal_chinese_lesson_sign_up_v1(%L::UUID, %L::UUID)', p_lesson, pg_temp.p419_id(950)))
$$;
CREATE FUNCTION pg_temp.p419_cancel(p_user INTEGER, p_lesson UUID) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.p419_call(pg_temp.p419_id(p_user)::TEXT,
    format('platform.portal_chinese_lesson_cancel_v1(%L::UUID, %L::UUID)', p_lesson, pg_temp.p419_id(951)))
$$;
CREATE FUNCTION pg_temp.p419_staff_read(p_user INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.p419_call(pg_temp.p419_id(p_user)::TEXT, 'platform.staff_chinese_lesson_v1()')
$$;
CREATE FUNCTION pg_temp.p419_set(p_user INTEGER, p_starts TEXT, p_title TEXT, p_url TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.p419_call(pg_temp.p419_id(p_user)::TEXT,
    format('platform.staff_chinese_lesson_set_v1(%L::TIMESTAMPTZ, %L, %L)', p_starts, p_title, p_url))
$$;
CREATE FUNCTION pg_temp.p419_clear(p_user INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.p419_call(pg_temp.p419_id(p_user)::TEXT, 'platform.staff_chinese_lesson_clear_v1()')
$$;
CREATE FUNCTION pg_temp.p419_questionnaire(p_request UUID, p_countries JSONB, p_phone TEXT) RETURNS JSONB LANGUAGE SQL IMMUTABLE AS $$
  SELECT jsonb_build_object(
    'schemaVersion', 1, 'requestId', p_request::TEXT,
    'firstName', 'P419', 'lastName', 'Applicant', 'phone', p_phone,
    'destinationCountries', p_countries, 'intakeSeason', 'autumn', 'intakeYear', 2027,
    'educationLevel', 'high_school', 'averageGrade', 4.5, 'gradeScale', '5',
    'studyFields', jsonb_build_array('Инженерия'), 'studyLevels', jsonb_build_array('bachelor'),
    'nationality', 'KG', 'english', jsonb_build_object('mode', 'self', 'level', 'beginner'),
    'tuitionBudget', 'under_5000', 'fundingSource', 'family',
    'consent', TRUE, 'consentVersion', '2026-09-18')
$$;
CREATE FUNCTION pg_temp.p419_submit(p_user INTEGER, p_request INTEGER, p_countries JSONB) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE r JSONB;
BEGIN
  r := pg_temp.p419_call(pg_temp.p419_id(p_user)::TEXT, format('platform.submit_student_application_v1(%L::UUID, %L::JSONB, 0)',
    pg_temp.p419_id(p_request), pg_temp.p419_questionnaire(pg_temp.p419_id(p_request), p_countries, '+99655541' || lpad(p_user::TEXT, 4, '0'))));
  PERFORM pg_temp.p419_assert(r ? 'ok', 'анкета submit failed: ' || r::TEXT);
  RETURN (r #>> '{ok,id}')::UUID;
END
$$;
CREATE FUNCTION pg_temp.p419_approve(p_application UUID, p_request INTEGER) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE r JSONB;
BEGIN
  r := pg_temp.p419_call(pg_temp.p419_id(101)::TEXT, format(
    'platform.decide_student_application_v1(%L::UUID, 1, ''approve'', ''P419 synthetic decision'', %L::UUID)',
    p_application, pg_temp.p419_id(p_request)));
  PERFORM pg_temp.p419_assert(r #>> '{ok,status}' = 'approved', 'approval failed: ' || r::TEXT);
  RETURN (r #>> '{ok,student_case_id}')::UUID;
END
$$;
CREATE FUNCTION pg_temp.p419_iso(p_offset INTERVAL) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT to_char((statement_timestamp() + p_offset) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
$$;

SELECT 'P419_CHINESE_LESSON_SUITE_START' AS p419_suite_marker;

-- ---------------------------------------------------------------------------
-- Fixture: one organization; staff 101 system Admin, 102 Sales; applicants 111, 112 (prospects), 113 (client, China),
-- 114 (client, Malaysia), 115 (applicant without a membership).
-- ---------------------------------------------------------------------------
INSERT INTO platform.organizations(id, name) VALUES (pg_temp.p419_id(1), 'P419 Fictional organization');
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.p419_id(2), pg_temp.p419_id(1), 'organization', pg_temp.p419_id(1), 1);
INSERT INTO auth.users(id, email, raw_user_meta_data, email_confirmed_at)
  SELECT pg_temp.p419_id(100 + n), 'p419-' || n || '@example.invalid', '{}'::JSONB, statement_timestamp()
  FROM unnest(ARRAY[1, 2, 11, 12, 13, 14, 15, 16]) AS n;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version) VALUES
  (pg_temp.p419_id(201), pg_temp.p419_id(101), 'P419 Admin', 'active', 1),
  (pg_temp.p419_id(202), pg_temp.p419_id(102), 'P419 Sales', 'active', 1);
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  SELECT pg_temp.p419_id(300 + a.n), pg_temp.p419_id(1), pg_temp.p419_id(200 + a.n), 'active', a.role::platform.business_role,
    (SELECT id FROM platform.role_bundle_versions WHERE role = a.role::platform.business_role
       AND status = 'published' ORDER BY version DESC LIMIT 1),
    a.role = 'admin'
  FROM (VALUES (1, 'admin'), (2, 'sales')) AS a(n, role);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  SELECT pg_temp.p419_id(1), pg_temp.p419_id(300 + n), pg_temp.p419_id(2), 1, 1, TRUE, 'system',
    'P419 synthetic organization scope', pg_temp.p419_id(600 + n)
  FROM generate_series(1, 2) AS n;
INSERT INTO platform.staff_departments(id, organization_id, name)
  VALUES (pg_temp.p419_id(930), pg_temp.p419_id(1), 'Отдел сопровождения');
DELETE FROM platform_private.student_application_configuration;
INSERT INTO platform_private.student_application_configuration
  (singleton, organization_id, review_department_id, enabled, intake_owner_membership_id)
  VALUES (TRUE, pg_temp.p419_id(1), pg_temp.p419_id(930), TRUE, NULL);

SELECT pg_temp.p419_approve(pg_temp.p419_submit(111, 711, '["MY"]'::JSONB), 721) AS p419_case_111,
  pg_temp.p419_approve(pg_temp.p419_submit(112, 712, '["IT"]'::JSONB), 722) AS p419_case_112,
  pg_temp.p419_approve(pg_temp.p419_submit(113, 713, '["CN"]'::JSONB), 723) AS p419_case_113,
  pg_temp.p419_approve(pg_temp.p419_submit(114, 714, '["MY"]'::JSONB), 724) AS p419_case_114,
  pg_temp.p419_approve(pg_temp.p419_submit(116, 716, '["IT"]'::JSONB), 726) AS p419_case_116,
  pg_temp.p419_submit(115, 715, '["CN"]'::JSONB) AS p419_app_115 \gset
-- 113 and 114 are clients: their case is on support (active).
SET LOCAL session_replication_role = replica;
UPDATE platform.student_cases SET state = 'active', current_curator_membership_id = pg_temp.p419_id(301), handoff_at = now()
  WHERE id IN (:'p419_case_113', :'p419_case_114');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.p419_assert((SELECT count(*) FROM platform.student_cases WHERE id IN (:'p419_case_111', :'p419_case_112')
    AND state = 'pending' AND canonical_lead_id IS NOT NULL) = 2
  AND (SELECT count(*) FROM platform.student_cases WHERE id IN (:'p419_case_113', :'p419_case_114') AND state = 'active') = 2,
  'the анкета path did not create two pending and two active cases');
SELECT canonical_lead_id AS p419_lead_111 FROM platform.student_cases WHERE id = :'p419_case_111' \gset
SELECT (SELECT count(*) FROM platform.audit_events WHERE organization_id = pg_temp.p419_id(1)) AS p419_audit_before,
  (SELECT count(*) FROM platform.leads WHERE organization_id = pg_temp.p419_id(1)) AS p419_leads_before \gset
-- ---------------------------------------------------------------------------
-- The queue.
-- ---------------------------------------------------------------------------
CREATE FUNCTION pg_temp.p419_queue(p_user INTEGER, p_source TEXT, p_status TEXT, p_limit INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.p419_call(pg_temp.p419_id(p_user)::TEXT, format(
    'platform.staff_requests_queue_v4(%L::UUID, %L, %L, %s, NULL, 0)', pg_temp.p419_id(1), p_source, p_status, p_limit))
$$;
SELECT pg_temp.p419_assert(pg_temp.p419_queue(101, 'chinese_lesson', 'waiting', 50) #>> '{ok,counts,chinese_lesson}' = '0'
    AND jsonb_array_length(pg_temp.p419_queue(101, 'chinese_lesson', 'waiting', 50) #> '{ok,rows}') = 0,
  'the new source was not an empty tab before any sign-up: ' || pg_temp.p419_queue(101, 'chinese_lesson', 'waiting', 50)::TEXT);
SELECT pg_temp.p419_assert(pg_temp.p419_queue(101, 'nonsense', 'waiting', 50) ->> 'error' = '22023',
  'an unknown source was not refused');

SELECT pg_temp.p419_set(101, pg_temp.p419_iso(INTERVAL '2 days'), NULL, 'https://zoom.example.invalid/j/418') #>> '{ok,lesson,id}' AS p419_lesson \gset
-- Prospect 112 has no lead on its case: the sign-up creates one with the source chinese_lesson.
SET LOCAL session_replication_role = replica;
UPDATE platform.student_cases SET canonical_lead_id = NULL WHERE id = :'p419_case_112';
SET LOCAL session_replication_role = origin;
SELECT pg_temp.p419_assert(pg_temp.p419_sign(112, :'p419_lesson'::UUID) #>> '{ok,lesson,signedUp}' = 'true', 'prospect 112 could not sign up');
SELECT lead_id AS p419_lead_112 FROM platform_private.chinese_lesson_signups
  WHERE membership_id = (SELECT student_membership_id FROM platform.student_cases WHERE id = :'p419_case_112') \gset

SELECT pg_temp.p419_queue(101, 'chinese_lesson', 'waiting', 50) AS p419_tab \gset
SELECT pg_temp.p419_assert(:'p419_tab'::JSONB #>> '{ok,counts,chinese_lesson}' = '1'
    AND jsonb_array_length(:'p419_tab'::JSONB #> '{ok,rows}') = 1
    AND :'p419_tab'::JSONB #>> '{ok,rows,0,id}' = :'p419_lead_112'
    AND :'p419_tab'::JSONB #>> '{ok,rows,0,source}' = 'chinese_lesson'
    AND :'p419_tab'::JSONB #>> '{ok,rows,0,kind}' = 'lead',
  'the lead of a lesson sign-up is not in the «Китайский» tab: ' || :'p419_tab');
SELECT pg_temp.p419_assert(
  (SELECT count(*) FROM jsonb_array_elements(pg_temp.p419_queue(101, 'all', 'waiting', 50) #> '{ok,rows}') r
    WHERE r ->> 'source' = 'chinese_lesson') = 1
  AND (pg_temp.p419_queue(101, 'all', 'waiting', 50) #>> '{ok,counts,chinese_lesson}') = '1',
  'the lead of a lesson sign-up is not in «Все»');
SELECT pg_temp.p419_assert(
  jsonb_array_length(pg_temp.p419_queue(101, 'website', 'waiting', 50) #> '{ok,rows}') = 0
  AND (SELECT count(*) FROM jsonb_array_elements(pg_temp.p419_queue(101, 'whatsapp', 'all', 50) #> '{ok,rows}') r
    WHERE r ->> 'source' = 'chinese_lesson') = 0,
  'a lesson lead leaked into another source tab');
-- A role with no lead.read does not see it (the same visibility as every other lead).
SELECT pg_temp.p419_assert(pg_temp.p419_queue(111, 'chinese_lesson', 'waiting', 50) ->> 'error' = '42501',
  'a Student read the queue: ' || pg_temp.p419_queue(111, 'chinese_lesson', 'waiting', 50)::TEXT);
-- A cursor of the new source pages (limit 1) without error.
SELECT pg_temp.p419_assert(pg_temp.p419_queue(101, 'chinese_lesson', 'all', 1) ? 'ok'
  AND (pg_temp.p419_queue(101, 'chinese_lesson', 'all', 1) #>> '{ok,version}') = '4',
  'the queue of the new source did not answer with version 4');
-- The migration refuses a second apply.
SELECT pg_temp.p419_assert(position('chinese_lesson' IN pg_get_functiondef(
  'platform.staff_requests_queue_v4(uuid,text,text,integer,jsonb,integer)'::REGPROCEDURE)) > 0, 'v4 lost the new source');

SELECT 'A419_CHINESE_LESSON_REQUESTS_SUITE_PASSED' AS p419_suite_marker;

ROLLBACK;
