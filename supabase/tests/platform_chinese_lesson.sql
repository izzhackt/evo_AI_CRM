\set ON_ERROR_STOP on
-- Boundary suite for migration 417 «Китайский» (бесплатные уроки китайского, решения владельца 09.12.2026). The runner invokes
-- it right after 417, matched by name so a renumbering keeps the hook. Accounts come through the real анкета path (submit and
-- decide student_application_v1); a «client» is an approved case moved to `active` (fixture only, replica mode). Proven here:
--   (a) who sees the section: a prospect (case pending) always; a client (case active) only with the country China; every
--       other client, staff, an applicant without a membership, service_role and anon get 42501 on the student RPCs;
--   (b) the staff RPCs are for the real Admin only (Sales, Students, service_role, anon: 42501);
--   (c) strict writes: past time, more than a year ahead, http and other schemes, a link with spaces, an over-long or
--       control-character title, NULLs are 22023; a title is optional;
--   (d) the join link reaches only a signed-up student; sign-up and cancel replay without duplicates; a wrong or cleared
--       lesson is PT409 (sign-up) and the card is read fresh;
--   (e) leads: a prospect with a lead reuses it (source and channel untouched, the lead is only touched); a prospect without
--       one gets exactly one lead with the source chinese_lesson, reused on every later sign-up; a client sign-up records
--       the sign-up and creates no lead;
--   (f) one active lesson: editing an upcoming lesson keeps it and its sign-ups; clearing hides it; a finished lesson drops
--       out of the students' window and a new lesson replaces it;
--   (g) the CRM list: count and names with lead / case ids, cancelled sign-ups are not counted;
--   (h) privacy: no client grants, forced RLS, no policies, nothing in audit_events; account deletion treats sign-ups as
--       own rows; the posture of the new functions.
-- Isolated synthetic fixtures only, rolled back.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

ALTER TABLE auth.users
  ADD COLUMN IF NOT EXISTS email_confirmed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS banned_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS is_anonymous BOOLEAN NOT NULL DEFAULT FALSE;
DO $p417_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$p417_auth_role$;

CREATE FUNCTION pg_temp.p417_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('41700000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.p417_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'P417: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.p417_call(p_who TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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
CREATE FUNCTION pg_temp.p417_read(p_user INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.p417_call(pg_temp.p417_id(p_user)::TEXT, 'platform.portal_chinese_lesson_v1()')
$$;
CREATE FUNCTION pg_temp.p417_sign(p_user INTEGER, p_lesson UUID) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.p417_call(pg_temp.p417_id(p_user)::TEXT,
    format('platform.portal_chinese_lesson_sign_up_v1(%L::UUID, %L::UUID)', p_lesson, pg_temp.p417_id(950)))
$$;
CREATE FUNCTION pg_temp.p417_cancel(p_user INTEGER, p_lesson UUID) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.p417_call(pg_temp.p417_id(p_user)::TEXT,
    format('platform.portal_chinese_lesson_cancel_v1(%L::UUID, %L::UUID)', p_lesson, pg_temp.p417_id(951)))
$$;
CREATE FUNCTION pg_temp.p417_staff_read(p_user INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.p417_call(pg_temp.p417_id(p_user)::TEXT, 'platform.staff_chinese_lesson_v1()')
$$;
CREATE FUNCTION pg_temp.p417_set(p_user INTEGER, p_starts TEXT, p_title TEXT, p_url TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.p417_call(pg_temp.p417_id(p_user)::TEXT,
    format('platform.staff_chinese_lesson_set_v1(%L::TIMESTAMPTZ, %L, %L)', p_starts, p_title, p_url))
$$;
CREATE FUNCTION pg_temp.p417_clear(p_user INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.p417_call(pg_temp.p417_id(p_user)::TEXT, 'platform.staff_chinese_lesson_clear_v1()')
$$;
CREATE FUNCTION pg_temp.p417_questionnaire(p_request UUID, p_countries JSONB, p_phone TEXT) RETURNS JSONB LANGUAGE SQL IMMUTABLE AS $$
  SELECT jsonb_build_object(
    'schemaVersion', 1, 'requestId', p_request::TEXT,
    'firstName', 'P417', 'lastName', 'Applicant', 'phone', p_phone,
    'destinationCountries', p_countries, 'intakeSeason', 'autumn', 'intakeYear', 2027,
    'educationLevel', 'high_school', 'averageGrade', 4.5, 'gradeScale', '5',
    'studyFields', jsonb_build_array('Инженерия'), 'studyLevels', jsonb_build_array('bachelor'),
    'nationality', 'KG', 'english', jsonb_build_object('mode', 'self', 'level', 'beginner'),
    'tuitionBudget', 'under_5000', 'fundingSource', 'family',
    'consent', TRUE, 'consentVersion', '2026-09-18')
$$;
CREATE FUNCTION pg_temp.p417_submit(p_user INTEGER, p_request INTEGER, p_countries JSONB) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE r JSONB;
BEGIN
  r := pg_temp.p417_call(pg_temp.p417_id(p_user)::TEXT, format('platform.submit_student_application_v1(%L::UUID, %L::JSONB, 0)',
    pg_temp.p417_id(p_request), pg_temp.p417_questionnaire(pg_temp.p417_id(p_request), p_countries, '+99655541' || lpad(p_user::TEXT, 4, '0'))));
  PERFORM pg_temp.p417_assert(r ? 'ok', 'анкета submit failed: ' || r::TEXT);
  RETURN (r #>> '{ok,id}')::UUID;
END
$$;
CREATE FUNCTION pg_temp.p417_approve(p_application UUID, p_request INTEGER) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE r JSONB;
BEGIN
  r := pg_temp.p417_call(pg_temp.p417_id(101)::TEXT, format(
    'platform.decide_student_application_v1(%L::UUID, 1, ''approve'', ''P417 synthetic decision'', %L::UUID)',
    p_application, pg_temp.p417_id(p_request)));
  PERFORM pg_temp.p417_assert(r #>> '{ok,status}' = 'approved', 'approval failed: ' || r::TEXT);
  RETURN (r #>> '{ok,student_case_id}')::UUID;
END
$$;
CREATE FUNCTION pg_temp.p417_iso(p_offset INTERVAL) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT to_char((statement_timestamp() + p_offset) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
$$;

SELECT 'P417_CHINESE_LESSON_SUITE_START' AS p417_suite_marker;

-- ---------------------------------------------------------------------------
-- Fixture: one organization; staff 101 system Admin, 102 Sales; applicants 111, 112 (prospects), 113 (client, China),
-- 114 (client, Malaysia), 115 (applicant without a membership).
-- ---------------------------------------------------------------------------
INSERT INTO platform.organizations(id, name) VALUES (pg_temp.p417_id(1), 'P417 Fictional organization');
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.p417_id(2), pg_temp.p417_id(1), 'organization', pg_temp.p417_id(1), 1);
INSERT INTO auth.users(id, email, raw_user_meta_data, email_confirmed_at)
  SELECT pg_temp.p417_id(100 + n), 'p417-' || n || '@example.invalid', '{}'::JSONB, statement_timestamp()
  FROM unnest(ARRAY[1, 2, 11, 12, 13, 14, 15, 16]) AS n;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version) VALUES
  (pg_temp.p417_id(201), pg_temp.p417_id(101), 'P417 Admin', 'active', 1),
  (pg_temp.p417_id(202), pg_temp.p417_id(102), 'P417 Sales', 'active', 1);
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  SELECT pg_temp.p417_id(300 + a.n), pg_temp.p417_id(1), pg_temp.p417_id(200 + a.n), 'active', a.role::platform.business_role,
    (SELECT id FROM platform.role_bundle_versions WHERE role = a.role::platform.business_role
       AND status = 'published' ORDER BY version DESC LIMIT 1),
    a.role = 'admin'
  FROM (VALUES (1, 'admin'), (2, 'sales')) AS a(n, role);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  SELECT pg_temp.p417_id(1), pg_temp.p417_id(300 + n), pg_temp.p417_id(2), 1, 1, TRUE, 'system',
    'P417 synthetic organization scope', pg_temp.p417_id(600 + n)
  FROM generate_series(1, 2) AS n;
INSERT INTO platform.staff_departments(id, organization_id, name)
  VALUES (pg_temp.p417_id(930), pg_temp.p417_id(1), 'Отдел сопровождения');
DELETE FROM platform_private.student_application_configuration;
INSERT INTO platform_private.student_application_configuration
  (singleton, organization_id, review_department_id, enabled, intake_owner_membership_id)
  VALUES (TRUE, pg_temp.p417_id(1), pg_temp.p417_id(930), TRUE, NULL);

SELECT pg_temp.p417_approve(pg_temp.p417_submit(111, 711, '["MY"]'::JSONB), 721) AS p417_case_111,
  pg_temp.p417_approve(pg_temp.p417_submit(112, 712, '["IT"]'::JSONB), 722) AS p417_case_112,
  pg_temp.p417_approve(pg_temp.p417_submit(113, 713, '["CN"]'::JSONB), 723) AS p417_case_113,
  pg_temp.p417_approve(pg_temp.p417_submit(114, 714, '["MY"]'::JSONB), 724) AS p417_case_114,
  pg_temp.p417_approve(pg_temp.p417_submit(116, 716, '["IT"]'::JSONB), 726) AS p417_case_116,
  pg_temp.p417_submit(115, 715, '["CN"]'::JSONB) AS p417_app_115 \gset
-- 113 and 114 are clients: their case is on support (active).
SET LOCAL session_replication_role = replica;
UPDATE platform.student_cases SET state = 'active', current_curator_membership_id = pg_temp.p417_id(301), handoff_at = now()
  WHERE id IN (:'p417_case_113', :'p417_case_114');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.p417_assert((SELECT count(*) FROM platform.student_cases WHERE id IN (:'p417_case_111', :'p417_case_112')
    AND state = 'pending' AND canonical_lead_id IS NOT NULL) = 2
  AND (SELECT count(*) FROM platform.student_cases WHERE id IN (:'p417_case_113', :'p417_case_114') AND state = 'active') = 2,
  'the анкета path did not create two pending and two active cases');
SELECT canonical_lead_id AS p417_lead_111 FROM platform.student_cases WHERE id = :'p417_case_111' \gset
SELECT (SELECT count(*) FROM platform.audit_events WHERE organization_id = pg_temp.p417_id(1)) AS p417_audit_before,
  (SELECT count(*) FROM platform.leads WHERE organization_id = pg_temp.p417_id(1)) AS p417_leads_before \gset

-- ---------------------------------------------------------------------------
-- (a) Who sees the section.
-- ---------------------------------------------------------------------------
SELECT pg_temp.p417_assert(pg_temp.p417_read(111) = '{"ok": {"audience": "prospect", "lesson": null}}'::JSONB
    AND pg_temp.p417_read(112) = '{"ok": {"audience": "prospect", "lesson": null}}'::JSONB
    AND pg_temp.p417_read(113) = '{"ok": {"audience": "client", "lesson": null}}'::JSONB,
  'a prospect, or a client with China, did not see the empty section: ' || pg_temp.p417_read(111)::TEXT || pg_temp.p417_read(113)::TEXT);
SELECT pg_temp.p417_assert(pg_temp.p417_read(114) ->> 'error' = '42501',
  'a client with Malaysia saw the section: ' || pg_temp.p417_read(114)::TEXT);
-- The client changes the country to China (saved choice) and the section opens for them.
SELECT pg_temp.p417_call(pg_temp.p417_id(114)::TEXT, format('platform.set_student_country_choice_v1(%L, %L::UUID)', 'CN', pg_temp.p417_id(801))) AS p417_choice \gset
SELECT pg_temp.p417_assert(pg_temp.p417_read(114) #>> '{ok,audience}' = 'client', 'a client who chose China did not see the section');
SELECT pg_temp.p417_call(pg_temp.p417_id(114)::TEXT, format('platform.set_student_country_choice_v1(%L, %L::UUID)', 'MY', pg_temp.p417_id(802))) AS p417_choice \gset
SELECT pg_temp.p417_assert(pg_temp.p417_read(114) ->> 'error' = '42501', 'a client who went back to Malaysia still saw the section');
SELECT pg_temp.p417_assert(bool_and(r.result ->> 'error' = '42501'),
  'a non-Student or an ineligible client reached the student RPCs: ' || string_agg(r.who || ' ' || r.rpc || ' ' || r.result::TEXT, '; ')
    FILTER (WHERE r.result ->> 'error' IS DISTINCT FROM '42501'))
FROM (
  SELECT w.who, x.rpc, pg_temp.p417_call(w.who, x.rpc) AS result
  FROM (VALUES (pg_temp.p417_id(101)::TEXT), (pg_temp.p417_id(102)::TEXT), (pg_temp.p417_id(115)::TEXT),
      (pg_temp.p417_id(114)::TEXT), ('service_role'), ('anon')) AS w(who)
  CROSS JOIN (VALUES ('platform.portal_chinese_lesson_v1()'),
      (format('platform.portal_chinese_lesson_sign_up_v1(%L::UUID, %L::UUID)', pg_temp.p417_id(900), pg_temp.p417_id(950))),
      (format('platform.portal_chinese_lesson_cancel_v1(%L::UUID, %L::UUID)', pg_temp.p417_id(900), pg_temp.p417_id(951)))) AS x(rpc)
) r;

-- ---------------------------------------------------------------------------
-- (b) The staff RPCs are for the real Admin only.
-- ---------------------------------------------------------------------------
SELECT pg_temp.p417_assert(pg_temp.p417_staff_read(101) = '{"ok": {"lesson": null, "signups": {"count": 0, "items": []}}}'::JSONB,
  'the Admin did not read the empty state: ' || pg_temp.p417_staff_read(101)::TEXT);
SELECT pg_temp.p417_assert(bool_and(r.result ->> 'error' = '42501'),
  'a non-Admin reached the staff RPCs: ' || string_agg(r.who || ' ' || r.rpc || ' ' || r.result::TEXT, '; ')
    FILTER (WHERE r.result ->> 'error' IS DISTINCT FROM '42501'))
FROM (
  SELECT w.who, x.rpc, pg_temp.p417_call(w.who, x.rpc) AS result
  FROM (VALUES (pg_temp.p417_id(102)::TEXT), (pg_temp.p417_id(111)::TEXT), (pg_temp.p417_id(113)::TEXT),
      (pg_temp.p417_id(115)::TEXT), ('service_role'), ('anon')) AS w(who)
  CROSS JOIN (VALUES ('platform.staff_chinese_lesson_v1()'),
      (format('platform.staff_chinese_lesson_set_v1(%L::TIMESTAMPTZ, NULL, %L)', pg_temp.p417_iso(INTERVAL '2 days'), 'https://zoom.example.invalid/j/417')),
      ('platform.staff_chinese_lesson_clear_v1()')) AS x(rpc)
) r;
SELECT pg_temp.p417_assert((SELECT count(*) FROM platform_private.chinese_lessons) = 0, 'a refused call wrote a lesson');

-- ---------------------------------------------------------------------------
-- (c) Strict writes.
-- ---------------------------------------------------------------------------
SELECT pg_temp.p417_assert(bool_and(r.result ->> 'error' = '22023'),
  'invalid input was not refused with 22023: ' || string_agg(r.label || ' ' || r.result::TEXT, '; ')
    FILTER (WHERE r.result ->> 'error' IS DISTINCT FROM '22023'))
FROM (VALUES
  ('past time', pg_temp.p417_set(101, pg_temp.p417_iso(INTERVAL '-1 hour'), 'Тема', 'https://zoom.example.invalid/j/417')),
  ('more than a year ahead', pg_temp.p417_set(101, pg_temp.p417_iso(INTERVAL '400 days'), 'Тема', 'https://zoom.example.invalid/j/417')),
  ('http link', pg_temp.p417_set(101, pg_temp.p417_iso(INTERVAL '2 days'), 'Тема', 'http://zoom.example.invalid/j/417')),
  ('javascript link', pg_temp.p417_set(101, pg_temp.p417_iso(INTERVAL '2 days'), 'Тема', 'javascript:alert(1)')),
  ('link with a space', pg_temp.p417_set(101, pg_temp.p417_iso(INTERVAL '2 days'), 'Тема', 'https://zoom.example.invalid/a b')),
  ('empty link', pg_temp.p417_set(101, pg_temp.p417_iso(INTERVAL '2 days'), 'Тема', '   ')),
  ('NULL link', pg_temp.p417_set(101, pg_temp.p417_iso(INTERVAL '2 days'), 'Тема', NULL)),
  ('title of 81 characters', pg_temp.p417_set(101, pg_temp.p417_iso(INTERVAL '2 days'), repeat('я', 81), 'https://zoom.example.invalid/j/417')),
  ('control character in the title', pg_temp.p417_set(101, pg_temp.p417_iso(INTERVAL '2 days'), E'Тема\u0007', 'https://zoom.example.invalid/j/417')),
  ('NULL time', pg_temp.p417_call(pg_temp.p417_id(101)::TEXT,
    format('platform.staff_chinese_lesson_set_v1(NULL::TIMESTAMPTZ, NULL, %L)', 'https://zoom.example.invalid/j/417')))
) AS r(label, result);
SELECT pg_temp.p417_assert((SELECT count(*) FROM platform_private.chinese_lessons) = 0, 'a refused write left a lesson');

-- ---------------------------------------------------------------------------
-- (d) The Admin sets the lesson; the link reaches only a signed-up student.
-- ---------------------------------------------------------------------------
SELECT pg_temp.p417_set(101, pg_temp.p417_iso(INTERVAL '2 days'), NULL, 'https://zoom.example.invalid/j/417') AS p417_set_one \gset
SELECT pg_temp.p417_assert(:'p417_set_one'::JSONB #>> '{ok,lesson,title}' IS NULL
    AND :'p417_set_one'::JSONB #>> '{ok,lesson,joinUrl}' = 'https://zoom.example.invalid/j/417'
    AND :'p417_set_one'::JSONB #>> '{ok,lesson,past}' = 'false'
    AND (:'p417_set_one'::JSONB #>> '{ok,signups,count}')::INTEGER = 0,
  'the first lesson (no title) was not stored: ' || :'p417_set_one');
SELECT :'p417_set_one'::JSONB #>> '{ok,lesson,id}' AS p417_lesson_one \gset
SELECT pg_temp.p417_assert(
  pg_temp.p417_read(111) #>> '{ok,lesson,id}' = :'p417_lesson_one'
  AND pg_temp.p417_read(111) #>> '{ok,lesson,signedUp}' = 'false'
  AND pg_temp.p417_read(111) #> '{ok,lesson,joinUrl}' = 'null'::JSONB
  AND pg_temp.p417_read(111) #> '{ok,lesson,signedUpAt}' = 'null'::JSONB
  AND pg_temp.p417_read(111)::TEXT NOT LIKE '%zoom.example.invalid%',
  'the join link reached a student who is not signed up: ' || pg_temp.p417_read(111)::TEXT);
-- A wrong lesson and NULL.
SELECT pg_temp.p417_assert(pg_temp.p417_sign(111, pg_temp.p417_id(901)) ->> 'error' = 'PT409'
    AND pg_temp.p417_sign(111, NULL) ->> 'error' = '22023'
    AND pg_temp.p417_cancel(111, NULL) ->> 'error' = '22023'
    AND pg_temp.p417_call(pg_temp.p417_id(111)::TEXT,
      format('platform.portal_chinese_lesson_sign_up_v1(%L::UUID, NULL)', :'p417_lesson_one')) ->> 'error' = '22023'
    AND pg_temp.p417_call(pg_temp.p417_id(111)::TEXT,
      format('platform.portal_chinese_lesson_cancel_v1(%L::UUID, NULL)', :'p417_lesson_one')) ->> 'error' = '22023',
  'a wrong or NULL lesson id or request id was not refused');
SELECT pg_temp.p417_assert((SELECT count(*) FROM platform_private.chinese_lesson_signups) = 0, 'a refused sign-up left a row');

-- ---------------------------------------------------------------------------
-- (e) Sign-ups and leads.
-- ---------------------------------------------------------------------------
-- Prospect 111 has the lead of its анкета: reused, source untouched, the lead is touched.
SELECT l.updated_at AS p417_lead_updated_before, l.source_key AS p417_lead_source_before FROM platform.leads l WHERE l.id = :'p417_lead_111' \gset
SELECT pg_temp.p417_sign(111, :'p417_lesson_one'::UUID) AS p417_signed_111 \gset
SELECT pg_temp.p417_assert(:'p417_signed_111'::JSONB #>> '{ok,lesson,signedUp}' = 'true'
    AND :'p417_signed_111'::JSONB #>> '{ok,lesson,joinUrl}' = 'https://zoom.example.invalid/j/417'
    AND :'p417_signed_111'::JSONB #>> '{ok,audience}' = 'prospect'
    AND pg_temp.p417_read(111) = :'p417_signed_111'::JSONB,
  'the sign-up did not show the link to the signed-up student: ' || :'p417_signed_111');
SELECT pg_temp.p417_assert(
  (SELECT lead_id FROM platform_private.chinese_lesson_signups WHERE membership_id = (SELECT student_membership_id FROM platform.student_cases WHERE id = :'p417_case_111')) = :'p417_lead_111'::UUID
  AND (SELECT count(*) FROM platform.leads WHERE organization_id = pg_temp.p417_id(1)) = :p417_leads_before
  AND (SELECT source_key FROM platform.leads WHERE id = :'p417_lead_111') = :'p417_lead_source_before'
  AND (SELECT updated_at FROM platform.leads WHERE id = :'p417_lead_111') > :'p417_lead_updated_before'::TIMESTAMPTZ,
  'a prospect with a lead did not reuse it, created a second lead, or the lead was not touched');
-- Replay: no duplicate, same card.
SELECT pg_temp.p417_assert(pg_temp.p417_sign(111, :'p417_lesson_one'::UUID) = :'p417_signed_111'::JSONB
    AND (SELECT count(*) FROM platform_private.chinese_lesson_signups) = 1,
  'a repeated sign-up is not idempotent');
-- Prospect 112 has no lead on the case: exactly one lead with the source chinese_lesson is created.
SET LOCAL session_replication_role = replica;
UPDATE platform.student_cases SET canonical_lead_id = NULL WHERE id = :'p417_case_112';
SET LOCAL session_replication_role = origin;
SELECT pg_temp.p417_assert(pg_temp.p417_sign(112, :'p417_lesson_one'::UUID) #>> '{ok,lesson,signedUp}' = 'true',
  'a prospect without a lead could not sign up');
SELECT lead_id AS p417_lead_112 FROM platform_private.chinese_lesson_signups
  WHERE membership_id = (SELECT student_membership_id FROM platform.student_cases WHERE id = :'p417_case_112') \gset
SELECT pg_temp.p417_assert(:'p417_lead_112' <> ''
    AND (SELECT count(*) FROM platform.leads WHERE organization_id = pg_temp.p417_id(1)) = :p417_leads_before + 1
    AND (SELECT source_key FROM platform.leads WHERE id = :'p417_lead_112') = 'chinese_lesson'
    AND (SELECT stage_key FROM platform.leads WHERE id = :'p417_lead_112') = 'new'
    AND (SELECT current_owner_membership_id FROM platform.leads WHERE id = :'p417_lead_112') IS NULL,
  'a prospect without a lead did not get exactly one lead with the source chinese_lesson');
-- Cancel and sign up again: the same lead, no new one.
SELECT pg_temp.p417_assert(pg_temp.p417_cancel(112, :'p417_lesson_one'::UUID) #>> '{ok,lesson,signedUp}' = 'false'
    AND pg_temp.p417_cancel(112, :'p417_lesson_one'::UUID) #>> '{ok,lesson,signedUp}' = 'false'
    AND pg_temp.p417_read(112) #> '{ok,lesson,joinUrl}' = 'null'::JSONB
    AND pg_temp.p417_sign(112, :'p417_lesson_one'::UUID) #>> '{ok,lesson,signedUp}' = 'true'
    AND (SELECT count(*) FROM platform.leads WHERE organization_id = pg_temp.p417_id(1)) = :p417_leads_before + 1
    AND (SELECT count(*) FROM platform_private.chinese_lesson_signups) = 2
    AND (SELECT lead_id FROM platform_private.chinese_lesson_signups
      WHERE membership_id = (SELECT student_membership_id FROM platform.student_cases WHERE id = :'p417_case_112')) = :'p417_lead_112'::UUID,
  'cancel / sign up again was not idempotent or created another lead');
-- Client 113 (China): recorded, no lead.
SELECT pg_temp.p417_sign(113, :'p417_lesson_one'::UUID) #>> '{ok,lesson,signedUp}' AS p417_sign_113 \gset
-- (a separate statement: the check below must see the row the sign-up wrote)
SELECT pg_temp.p417_assert(:'p417_sign_113' = 'true'
    AND pg_temp.p417_read(113) #>> '{ok,audience}' = 'client'
    AND (SELECT count(*) FROM platform.leads WHERE organization_id = pg_temp.p417_id(1)) = :p417_leads_before + 1
    AND (SELECT as_client AND lead_id IS NULL FROM platform_private.chinese_lesson_signups
      WHERE membership_id = (SELECT student_membership_id FROM platform.student_cases WHERE id = :'p417_case_113')),
  'a client sign-up was not recorded without a lead: ' || pg_temp.p417_read(113)::TEXT || ' / ' ||
    COALESCE((SELECT jsonb_agg(to_jsonb(x))::TEXT FROM platform_private.chinese_lesson_signups x), 'none'));

-- ---------------------------------------------------------------------------
-- (g) The CRM list.
-- ---------------------------------------------------------------------------
SELECT pg_temp.p417_staff_read(101) AS p417_staff \gset
SELECT pg_temp.p417_assert((:'p417_staff'::JSONB #>> '{ok,signups,count}')::INTEGER = 3
    AND jsonb_array_length(:'p417_staff'::JSONB #> '{ok,signups,items}') = 3
    AND (SELECT bool_and(i ->> 'name' = 'P417 Applicant') FROM jsonb_array_elements(:'p417_staff'::JSONB #> '{ok,signups,items}') i)
    AND (SELECT count(*) FROM jsonb_array_elements(:'p417_staff'::JSONB #> '{ok,signups,items}') i WHERE (i ->> 'isClient')::BOOLEAN) = 1
    AND (SELECT count(*) FROM jsonb_array_elements(:'p417_staff'::JSONB #> '{ok,signups,items}') i
      WHERE i ->> 'leadId' IN (:'p417_lead_111', :'p417_lead_112')) = 2
    AND (SELECT count(*) FROM jsonb_array_elements(:'p417_staff'::JSONB #> '{ok,signups,items}') i
      WHERE i ->> 'caseId' IN (:'p417_case_111', :'p417_case_112', :'p417_case_113')) = 3
    AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(:'p417_staff'::JSONB #> '{ok,signups,items,0}') k)
      = ARRAY['caseId', 'isClient', 'leadId', 'name', 'signedUpAt'],
  'the CRM list is not count + names with lead and case ids: ' || :'p417_staff');
SELECT pg_temp.p417_cancel(111, :'p417_lesson_one'::UUID) AS p417_cancelled \gset
SELECT pg_temp.p417_assert((pg_temp.p417_staff_read(101) #>> '{ok,signups,count}')::INTEGER = 2,
  'a cancelled sign-up is still counted');
SELECT pg_temp.p417_sign(111, :'p417_lesson_one'::UUID) AS p417_resigned \gset

-- ---------------------------------------------------------------------------
-- (f) One active lesson: edit in place, clear, a finished lesson, replacement.
-- ---------------------------------------------------------------------------
SELECT pg_temp.p417_set(101, pg_temp.p417_iso(INTERVAL '3 days'), 'Урок 4 · Время и даты', 'https://meet.example.invalid/417-new') AS p417_edit \gset
SELECT pg_temp.p417_assert(:'p417_edit'::JSONB #>> '{ok,lesson,id}' = :'p417_lesson_one'
    AND :'p417_edit'::JSONB #>> '{ok,lesson,title}' = 'Урок 4 · Время и даты'
    AND (:'p417_edit'::JSONB #>> '{ok,signups,count}')::INTEGER = 3
    AND pg_temp.p417_read(111) #>> '{ok,lesson,joinUrl}' = 'https://meet.example.invalid/417-new'
    AND pg_temp.p417_read(111) #>> '{ok,lesson,title}' = 'Урок 4 · Время и даты'
    AND (SELECT count(*) FROM platform_private.chinese_lessons) = 1,
  'editing an upcoming lesson did not keep it and its sign-ups: ' || :'p417_edit');
-- A start time in the past is refused while the lesson is upcoming.
SELECT pg_temp.p417_assert(pg_temp.p417_set(101, pg_temp.p417_iso(INTERVAL '-1 hour'), NULL, 'https://meet.example.invalid/417-new') ->> 'error' = '22023',
  'an upcoming lesson was moved into the past');
-- Clear: hidden for students, empty for staff, a sign-up on it is PT409, rows are kept.
SELECT pg_temp.p417_clear(101) AS p417_cleared \gset
SELECT pg_temp.p417_assert(:'p417_cleared'::JSONB = '{"ok": {"lesson": null, "signups": {"count": 0, "items": []}}}'::JSONB
    AND pg_temp.p417_read(111) = '{"ok": {"audience": "prospect", "lesson": null}}'::JSONB
    AND pg_temp.p417_sign(111, :'p417_lesson_one'::UUID) ->> 'error' = 'PT409'
    AND (SELECT count(*) FROM platform_private.chinese_lesson_signups) = 3
    AND (SELECT count(*) FROM platform_private.chinese_lessons WHERE retired_at IS NOT NULL) = 1,
  'clearing the lesson did not hide it, or deleted rows: ' || :'p417_cleared');
SELECT pg_temp.p417_clear(101) AS p417_cleared_again \gset
SELECT pg_temp.p417_assert(:'p417_cleared_again'::JSONB = :'p417_cleared'::JSONB, 'clearing twice is not idempotent');
-- A new lesson is a new row; nobody is signed up on it.
SELECT pg_temp.p417_set(101, pg_temp.p417_iso(INTERVAL '5 days'), 'Урок 5', 'https://zoom.example.invalid/j/418') AS p417_set_two \gset
SELECT :'p417_set_two'::JSONB #>> '{ok,lesson,id}' AS p417_lesson_two \gset
SELECT pg_temp.p417_assert(:'p417_lesson_two' <> :'p417_lesson_one'
    AND (:'p417_set_two'::JSONB #>> '{ok,signups,count}')::INTEGER = 0
    AND pg_temp.p417_read(111) #>> '{ok,lesson,signedUp}' = 'false',
  'a new lesson reused the old sign-ups');
-- The lesson ends: three hours after the start it leaves the students' card, but the Admin still sees it as past.
SELECT pg_temp.p417_sign(111, :'p417_lesson_two'::UUID) AS p417_signed_two \gset
UPDATE platform_private.chinese_lessons SET starts_at = statement_timestamp() - INTERVAL '2 hours' WHERE id = :'p417_lesson_two';
SELECT pg_temp.p417_assert(pg_temp.p417_read(111) #>> '{ok,lesson,signedUp}' = 'true',
  'a lesson that started two hours ago left the students'' card too early');
UPDATE platform_private.chinese_lessons SET starts_at = statement_timestamp() - INTERVAL '4 hours' WHERE id = :'p417_lesson_two';
SELECT pg_temp.p417_assert(pg_temp.p417_read(111) = '{"ok": {"audience": "prospect", "lesson": null}}'::JSONB
    AND pg_temp.p417_sign(112, :'p417_lesson_two'::UUID) ->> 'error' = 'PT409'
    AND pg_temp.p417_staff_read(101) #>> '{ok,lesson,past}' = 'true',
  'a finished lesson stayed on the students'' card or was not marked past for staff');
-- Setting a new lesson replaces the finished one: exactly one active lesson.
SELECT pg_temp.p417_set(101, pg_temp.p417_iso(INTERVAL '7 days'), NULL, 'https://zoom.example.invalid/j/419') AS p417_set_three \gset
SELECT pg_temp.p417_assert(:'p417_set_three'::JSONB #>> '{ok,lesson,id}' NOT IN (:'p417_lesson_one', :'p417_lesson_two')
    AND (SELECT count(*) FROM platform_private.chinese_lessons WHERE retired_at IS NULL) = 1
    AND (SELECT count(*) FROM platform_private.chinese_lessons) = 3,
  'a new lesson did not replace the finished one');

-- A configured intake owner (an eligible owner, here the Admin) owns a newly created lead (prospect 116, no lead on the case).
SET LOCAL session_replication_role = replica;
UPDATE platform.student_cases SET canonical_lead_id = NULL WHERE id = :'p417_case_116';
SET LOCAL session_replication_role = origin;
UPDATE platform_private.student_application_configuration SET intake_owner_membership_id = pg_temp.p417_id(301) WHERE singleton;
SELECT pg_temp.p417_assert(pg_temp.p417_sign(116, (:'p417_set_three'::JSONB #>> '{ok,lesson,id}')::UUID) #>> '{ok,lesson,signedUp}' = 'true',
  'prospect 116 could not sign up: ' || pg_temp.p417_sign(116, (:'p417_set_three'::JSONB #>> '{ok,lesson,id}')::UUID)::TEXT);
SELECT pg_temp.p417_assert((SELECT l.current_owner_membership_id FROM platform_private.chinese_lesson_signups x
    JOIN platform.leads l ON l.id = x.lead_id
    WHERE x.membership_id = (SELECT student_membership_id FROM platform.student_cases WHERE id = :'p417_case_116')) = pg_temp.p417_id(301)
  AND (SELECT l.source_key FROM platform_private.chinese_lesson_signups x JOIN platform.leads l ON l.id = x.lead_id
    WHERE x.membership_id = (SELECT student_membership_id FROM platform.student_cases WHERE id = :'p417_case_116')) = 'chinese_lesson',
  'the configured intake owner did not own the new lead');

-- ---------------------------------------------------------------------------
-- (h) Privacy, account deletion, posture.
-- ---------------------------------------------------------------------------
SELECT pg_temp.p417_assert(bool_and(NOT has_table_privilege(r.role, t.tbl, p.priv)),
  'a client role holds a table privilege on the Chinese lesson tables')
FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) AS r(role)
CROSS JOIN unnest(ARRAY['platform_private.chinese_lessons', 'platform_private.chinese_lesson_signups']) AS t(tbl)
CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) AS p(priv);
SELECT pg_temp.p417_assert(c.relrowsecurity AND c.relforcerowsecurity
    AND NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'platform_private' AND p.tablename = c.relname),
  c.relname || ' lost forced RLS or gained a policy')
FROM pg_class c
WHERE c.oid IN ('platform_private.chinese_lessons'::REGCLASS, 'platform_private.chinese_lesson_signups'::REGCLASS);
SELECT pg_temp.p417_assert(
  pg_temp.p417_call(pg_temp.p417_id(111)::TEXT, '(SELECT count(*) FROM platform_private.chinese_lessons)') ->> 'error' = '42501'
  AND pg_temp.p417_call(pg_temp.p417_id(101)::TEXT, '(SELECT count(*) FROM platform_private.chinese_lesson_signups)') ->> 'error' = '42501',
  'a direct table read was not refused');
SELECT pg_temp.p417_assert(
  (SELECT count(*) FROM platform.audit_events WHERE organization_id = pg_temp.p417_id(1)) = :p417_audit_before,
  'a Chinese lesson call wrote audit_events');
-- Account deletion: the sign-ups are own rows of the closure.
SELECT platform_private.account_deletion_closure(pg_temp.p417_id(1), pg_temp.p417_id(111))::TEXT AS p417_closure \gset
SELECT pg_temp.p417_assert(
  jsonb_array_length(:'p417_closure'::JSONB #> '{rows,platform_private.chinese_lesson_signups}') >= 1
  AND NOT (:'p417_closure'::JSONB -> 'other' ? 'platform_private.chinese_lesson_signups'),
  'the sign-ups are not own rows of account deletion: ' || :'p417_closure');
-- Posture.
SELECT pg_temp.p417_assert(bool_and(p.proconfig = ARRAY['search_path=""']
    AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
    AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE')
    AND has_function_privilege('authenticated', p.oid, 'EXECUTE') = (p.pronamespace = 'platform'::REGNAMESPACE)
    AND p.prosecdef AND pg_get_userbyid(p.proowner) = 'postgres') AND count(*) = 9,
  'a 417 function lost its search_path, definer or grants')
FROM pg_proc p
WHERE p.oid IN ('platform_private.chinese_lesson_student()'::regprocedure,
  'platform_private.chinese_lesson_payload(uuid,uuid,boolean)'::regprocedure,
  'platform_private.chinese_lesson_staff_payload(uuid)'::regprocedure,
  'platform.portal_chinese_lesson_v1()'::regprocedure,
  'platform.portal_chinese_lesson_sign_up_v1(uuid,uuid)'::regprocedure,
  'platform.portal_chinese_lesson_cancel_v1(uuid,uuid)'::regprocedure,
  'platform.staff_chinese_lesson_v1()'::regprocedure,
  'platform.staff_chinese_lesson_set_v1(timestamptz,text,text)'::regprocedure,
  'platform.staff_chinese_lesson_clear_v1()'::regprocedure);

SELECT 'A417_CHINESE_LESSON_SUITE_PASSED' AS p417_suite_marker;

ROLLBACK;
