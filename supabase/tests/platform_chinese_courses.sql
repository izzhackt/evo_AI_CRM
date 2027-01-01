\set ON_ERROR_STOP on
-- Boundary suite for «platform_chinese_courses» (курсы китайского с записью, 31.12.2026). The runner invokes it right after
-- the migration, matched by name so a renumbering keeps the hook. Accounts come through the real анкета path (submit and
-- decide student_application_v1); a «client» is an approved case moved to `active` (fixture only, replica mode). Proven:
--   (a) who reads: a prospect (case pending) always, a client only with China; other clients, staff, anon and
--       service_role get 42501 on the student RPCs;
--   (b) the staff RPCs are for the real Admin only;
--   (c) strict writes (title, level, seats, program, unknown course);
--   (d) sign-up and cancel replay without duplicates; a closed course is visible only to the signed-up and takes nobody;
--   (e) one person, one lead: the case lead is reused; without one, the client's open lead; without any, exactly one lead
--       with the source chinese_course is created and the lesson sign-up reuses it (and the other way round); a client gets
--       no lead; one note per course;
--   (f) after the sign-ups the sales board and «Заявки» still read, and the course lead sits in the «Китайский» tab;
--   (g) no client grants, forced RLS, account deletion treats sign-ups as own rows.
-- Isolated synthetic fixtures only, rolled back.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

ALTER TABLE auth.users
  ADD COLUMN IF NOT EXISTS email_confirmed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS banned_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS is_anonymous BOOLEAN NOT NULL DEFAULT FALSE;
DO $pcc_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$pcc_auth_role$;

CREATE FUNCTION pg_temp.pcc_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('c0c00000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.pcc_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'PCC: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.pcc_call(p_who TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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
CREATE FUNCTION pg_temp.pcc_as(p_user INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.pcc_call(pg_temp.pcc_id(p_user)::TEXT, p_sql)
$$;
CREATE FUNCTION pg_temp.pcc_read(p_user INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.pcc_as(p_user, 'platform.portal_chinese_courses_v1()')
$$;
CREATE FUNCTION pg_temp.pcc_sign(p_user INTEGER, p_course UUID) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.pcc_as(p_user,
    format('platform.portal_chinese_course_sign_up_v1(%L::UUID, %L::UUID)', p_course, pg_temp.pcc_id(950)))
$$;
CREATE FUNCTION pg_temp.pcc_cancel(p_user INTEGER, p_course UUID) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.pcc_as(p_user,
    format('platform.portal_chinese_course_cancel_v1(%L::UUID, %L::UUID)', p_course, pg_temp.pcc_id(951)))
$$;
CREATE FUNCTION pg_temp.pcc_save(p_user INTEGER, p_course UUID, p_title TEXT, p_level TEXT, p_seats INTEGER, p_program TEXT[])
RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.pcc_as(p_user, format('platform.staff_chinese_course_save_v1(%L::UUID, %L, %L, %L, %L, %L::INTEGER, %L::TEXT[])',
    p_course, p_title, p_level, 'Старшеклассникам', 'Суббота, 11:00', p_seats, p_program))
$$;
CREATE FUNCTION pg_temp.pcc_open(p_user INTEGER, p_course UUID, p_open BOOLEAN) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.pcc_as(p_user, format('platform.staff_chinese_course_set_open_v1(%L::UUID, %L::BOOLEAN)', p_course, p_open))
$$;
CREATE FUNCTION pg_temp.pcc_staff(p_user INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.pcc_as(p_user, 'platform.staff_chinese_courses_v1()')
$$;
CREATE FUNCTION pg_temp.pcc_questionnaire(p_request UUID, p_countries JSONB, p_phone TEXT) RETURNS JSONB LANGUAGE SQL IMMUTABLE AS $$
  SELECT jsonb_build_object(
    'schemaVersion', 1, 'requestId', p_request::TEXT,
    'firstName', 'PCC', 'lastName', 'Applicant', 'phone', p_phone,
    'destinationCountries', p_countries, 'intakeSeason', 'autumn', 'intakeYear', 2027,
    'educationLevel', 'high_school', 'averageGrade', 4.5, 'gradeScale', '5',
    'studyFields', jsonb_build_array('Инженерия'), 'studyLevels', jsonb_build_array('bachelor'),
    'nationality', 'KG', 'english', jsonb_build_object('mode', 'self', 'level', 'beginner'),
    'tuitionBudget', 'under_5000', 'fundingSource', 'family',
    'consent', TRUE, 'consentVersion', '2026-09-18')
$$;
CREATE FUNCTION pg_temp.pcc_submit(p_user INTEGER, p_request INTEGER, p_countries JSONB) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE r JSONB;
BEGIN
  r := pg_temp.pcc_as(p_user, format('platform.submit_student_application_v1(%L::UUID, %L::JSONB, 0)',
    pg_temp.pcc_id(p_request), pg_temp.pcc_questionnaire(pg_temp.pcc_id(p_request), p_countries, '+99655542' || lpad(p_user::TEXT, 4, '0'))));
  PERFORM pg_temp.pcc_assert(r ? 'ok', 'анкета submit failed: ' || r::TEXT);
  RETURN (r #>> '{ok,id}')::UUID;
END
$$;
CREATE FUNCTION pg_temp.pcc_approve(p_application UUID, p_request INTEGER) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE r JSONB;
BEGIN
  r := pg_temp.pcc_as(101, format(
    'platform.decide_student_application_v1(%L::UUID, 1, ''approve'', ''PCC synthetic decision'', %L::UUID)',
    p_application, pg_temp.pcc_id(p_request)));
  PERFORM pg_temp.pcc_assert(r #>> '{ok,status}' = 'approved', 'approval failed: ' || r::TEXT);
  RETURN (r #>> '{ok,student_case_id}')::UUID;
END
$$;

SELECT 'PCC_CHINESE_COURSES_SUITE_START' AS pcc_suite_marker;

-- ---------------------------------------------------------------------------
-- Fixture: one organization; staff 101 system Admin, 102 Sales; prospects 111 (lead from the анкета) and 112 (no lead
-- at all), client 113 (China), client 114 (Malaysia), prospect 116 (no lead, signs up for a lesson first), prospect 117
-- (the case has no lead, the client still has an open one).
-- ---------------------------------------------------------------------------
INSERT INTO platform.organizations(id, name) VALUES (pg_temp.pcc_id(1), 'PCC Fictional organization');
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.pcc_id(2), pg_temp.pcc_id(1), 'organization', pg_temp.pcc_id(1), 1);
INSERT INTO auth.users(id, email, raw_user_meta_data, email_confirmed_at)
  SELECT pg_temp.pcc_id(100 + n), 'pcc-' || n || '@example.invalid', '{}'::JSONB, statement_timestamp()
  FROM unnest(ARRAY[1, 2, 11, 12, 13, 14, 16, 17]) AS n;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version) VALUES
  (pg_temp.pcc_id(201), pg_temp.pcc_id(101), 'PCC Admin', 'active', 1),
  (pg_temp.pcc_id(202), pg_temp.pcc_id(102), 'PCC Sales', 'active', 1);
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  SELECT pg_temp.pcc_id(300 + a.n), pg_temp.pcc_id(1), pg_temp.pcc_id(200 + a.n), 'active', a.role::platform.business_role,
    (SELECT id FROM platform.role_bundle_versions WHERE role = a.role::platform.business_role
       AND status = 'published' ORDER BY version DESC LIMIT 1),
    a.role = 'admin'
  FROM (VALUES (1, 'admin'), (2, 'sales')) AS a(n, role);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  SELECT pg_temp.pcc_id(1), pg_temp.pcc_id(300 + n), pg_temp.pcc_id(2), 1, 1, TRUE, 'system',
    'PCC synthetic organization scope', pg_temp.pcc_id(600 + n)
  FROM generate_series(1, 2) AS n;
INSERT INTO platform.staff_departments(id, organization_id, name)
  VALUES (pg_temp.pcc_id(930), pg_temp.pcc_id(1), 'Отдел сопровождения');
DELETE FROM platform_private.student_application_configuration;
INSERT INTO platform_private.student_application_configuration
  (singleton, organization_id, review_department_id, enabled, intake_owner_membership_id)
  VALUES (TRUE, pg_temp.pcc_id(1), pg_temp.pcc_id(930), TRUE, NULL);

SELECT pg_temp.pcc_approve(pg_temp.pcc_submit(111, 711, '["MY"]'::JSONB), 721) AS pcc_case_111,
  pg_temp.pcc_approve(pg_temp.pcc_submit(112, 712, '["IT"]'::JSONB), 722) AS pcc_case_112,
  pg_temp.pcc_approve(pg_temp.pcc_submit(113, 713, '["CN"]'::JSONB), 723) AS pcc_case_113,
  pg_temp.pcc_approve(pg_temp.pcc_submit(114, 714, '["MY"]'::JSONB), 724) AS pcc_case_114,
  pg_temp.pcc_approve(pg_temp.pcc_submit(116, 716, '["IT"]'::JSONB), 726) AS pcc_case_116,
  pg_temp.pcc_approve(pg_temp.pcc_submit(117, 717, '["IT"]'::JSONB), 727) AS pcc_case_117 \gset
SELECT canonical_lead_id AS pcc_lead_111 FROM platform.student_cases WHERE id = :'pcc_case_111' \gset
SELECT canonical_lead_id AS pcc_lead_117 FROM platform.student_cases WHERE id = :'pcc_case_117' \gset
-- 113 and 114 are clients; 112 and 116 have no lead at all (as a directly added student), 117 keeps its client's lead.
SET LOCAL session_replication_role = replica;
UPDATE platform.leads SET client_id = NULL WHERE id IN (SELECT canonical_lead_id FROM platform.student_cases
  WHERE id IN (:'pcc_case_112', :'pcc_case_116'));
UPDATE platform.student_cases SET state = 'active', current_curator_membership_id = pg_temp.pcc_id(301), handoff_at = now()
  WHERE id IN (:'pcc_case_113', :'pcc_case_114');
UPDATE platform.student_cases SET canonical_lead_id = NULL WHERE id IN (:'pcc_case_112', :'pcc_case_116', :'pcc_case_117');
SET LOCAL session_replication_role = origin;
SELECT (SELECT count(*) FROM platform.leads WHERE organization_id = pg_temp.pcc_id(1)) AS pcc_leads_before \gset

-- ---------------------------------------------------------------------------
-- (a), (b): who reads and who manages.
-- ---------------------------------------------------------------------------
SELECT pg_temp.pcc_assert(pg_temp.pcc_read(111) = '{"ok": {"audience": "prospect", "courses": []}}'::JSONB
    AND pg_temp.pcc_read(113) = '{"ok": {"audience": "client", "courses": []}}'::JSONB,
  'a prospect or a client with China did not see the empty list: ' || pg_temp.pcc_read(111)::TEXT || pg_temp.pcc_read(113)::TEXT);
-- IS NOT DISTINCT FROM: a successful call has no 'error' key, and bool_and would skip that NULL.
SELECT pg_temp.pcc_assert(bool_and(r.result ->> 'error' IS NOT DISTINCT FROM '42501'),
  'a non-student or an ineligible client reached the student RPCs: ' || string_agg(r.who || ' ' || r.result::TEXT, '; ')
    FILTER (WHERE r.result ->> 'error' IS DISTINCT FROM '42501'))
FROM (
  SELECT w.who, pg_temp.pcc_call(w.who, x.rpc) AS result
  FROM (VALUES (pg_temp.pcc_id(101)::TEXT), (pg_temp.pcc_id(102)::TEXT), (pg_temp.pcc_id(114)::TEXT),
      ('service_role'), ('anon')) AS w(who)
  CROSS JOIN (VALUES ('platform.portal_chinese_courses_v1()'),
      (format('platform.portal_chinese_course_sign_up_v1(%L::UUID, %L::UUID)', pg_temp.pcc_id(900), pg_temp.pcc_id(950))),
      (format('platform.portal_chinese_course_cancel_v1(%L::UUID, %L::UUID)', pg_temp.pcc_id(900), pg_temp.pcc_id(951)))) AS x(rpc)
) r;
SELECT pg_temp.pcc_assert(pg_temp.pcc_staff(101) = '{"ok": {"courses": []}}'::JSONB,
  'the Admin did not read the empty list: ' || pg_temp.pcc_staff(101)::TEXT);
SELECT pg_temp.pcc_assert(bool_and(r.result ->> 'error' IS NOT DISTINCT FROM '42501'),
  'a non-Admin reached the staff RPCs: ' || string_agg(r.who || ' ' || r.result::TEXT, '; ')
    FILTER (WHERE r.result ->> 'error' IS DISTINCT FROM '42501'))
FROM (
  SELECT w.who, pg_temp.pcc_call(w.who, x.rpc) AS result
  FROM (VALUES (pg_temp.pcc_id(102)::TEXT), (pg_temp.pcc_id(111)::TEXT), ('service_role'), ('anon')) AS w(who)
  CROSS JOIN (VALUES ('platform.staff_chinese_courses_v1()'),
      (format('platform.staff_chinese_course_save_v1(NULL, ''x'', ''hsk1'', NULL, NULL, NULL, ARRAY[]::TEXT[])')),
      (format('platform.staff_chinese_course_set_open_v1(%L::UUID, FALSE)', pg_temp.pcc_id(900)))) AS x(rpc)
) r;

-- ---------------------------------------------------------------------------
-- (c) Strict writes.
-- ---------------------------------------------------------------------------
SELECT pg_temp.pcc_assert(bool_and(v.result ->> 'error' IS NOT DISTINCT FROM v.expected), 'a bad write passed: ' || string_agg(v.label || ' ' || v.result::TEXT, '; ')
  FILTER (WHERE v.result ->> 'error' IS DISTINCT FROM v.expected))
FROM (VALUES
  ('empty title', '22023', pg_temp.pcc_save(101, NULL, '   ', 'hsk1', NULL, '{}')),
  ('long title', '22023', pg_temp.pcc_save(101, NULL, repeat('a', 81), 'hsk1', NULL, '{}')),
  ('level', '22023', pg_temp.pcc_save(101, NULL, 'Курс', 'hsk7', NULL, '{}')),
  ('no seats', '22023', pg_temp.pcc_save(101, NULL, 'Курс', 'hsk1', 0, '{}')),
  ('many seats', '22023', pg_temp.pcc_save(101, NULL, 'Курс', 'hsk1', 501, '{}')),
  ('long step', '22023', pg_temp.pcc_save(101, NULL, 'Курс', 'hsk1', NULL, ARRAY[repeat('a', 121)])),
  ('control step', '22023', pg_temp.pcc_save(101, NULL, 'Курс', 'hsk1', NULL, ARRAY[E'a\tb'])),
  ('21 steps', '22023', pg_temp.pcc_save(101, NULL, 'Курс', 'hsk1', NULL, ARRAY(SELECT 'шаг ' || g FROM generate_series(1, 21) AS g))),
  ('unknown course', 'PT409', pg_temp.pcc_save(101, pg_temp.pcc_id(900), 'Курс', 'hsk1', NULL, '{}')),
  ('unknown open', 'PT409', pg_temp.pcc_open(101, pg_temp.pcc_id(900), FALSE))
) AS v(label, expected, result);

SELECT pg_temp.pcc_save(101, NULL, 'Китайский с нуля', 'hsk1', 12, ARRAY['Пиньинь и тоны', '  ', 'Приветствия']) AS pcc_saved \gset
SELECT (:'pcc_saved'::JSONB #>> '{ok,courses,0,id}') AS pcc_course \gset
SELECT pg_temp.pcc_assert(:'pcc_saved'::JSONB #> '{ok,courses,0,program}' = '["Пиньинь и тоны", "Приветствия"]'::JSONB
    AND :'pcc_saved'::JSONB #>> '{ok,courses,0,seats}' = '12',
  'the Admin did not get the saved course back: ' || :'pcc_saved');

-- A course of another organization (fixture only, replica mode): no read, no sign-up, no staff write.
INSERT INTO platform.organizations(id, name) VALUES (pg_temp.pcc_id(3), 'PCC Fictional second organization');
SET LOCAL session_replication_role = replica;
INSERT INTO platform_private.chinese_courses(id, organization_id, title, level, created_by_membership_id)
  VALUES (pg_temp.pcc_id(901), pg_temp.pcc_id(3), 'Чужой курс', 'hsk2', pg_temp.pcc_id(999));
SET LOCAL session_replication_role = origin;
SELECT pg_temp.pcc_read(111) AS pcc_foreign_read, pg_temp.pcc_staff(101) AS pcc_foreign_list \gset
SELECT pg_temp.pcc_sign(111, pg_temp.pcc_id(901)) AS pcc_foreign_sign \gset
SELECT pg_temp.pcc_open(101, pg_temp.pcc_id(901), FALSE) AS pcc_foreign_open \gset
SELECT pg_temp.pcc_save(101, pg_temp.pcc_id(901), 'Курс', 'hsk1', NULL, '{}') AS pcc_foreign_save \gset
SELECT pg_temp.pcc_assert(
    position('Чужой курс' IN :'pcc_foreign_read') = 0 AND position('Чужой курс' IN :'pcc_foreign_list') = 0
    AND :'pcc_foreign_sign'::JSONB ->> 'error' = 'PT409'
    AND :'pcc_foreign_open'::JSONB ->> 'error' = 'PT409'
    AND :'pcc_foreign_save'::JSONB ->> 'error' = 'PT409'
    AND (SELECT closed_at IS NULL AND title = 'Чужой курс' FROM platform_private.chinese_courses WHERE id = pg_temp.pcc_id(901)),
  'another organization''s course leaked: ' || :'pcc_foreign_read' || :'pcc_foreign_sign' || :'pcc_foreign_open' || :'pcc_foreign_save');

-- ---------------------------------------------------------------------------
-- (d), (e): sign-ups and leads.
-- ---------------------------------------------------------------------------
SELECT pg_temp.pcc_assert(pg_temp.pcc_read(111) #>> '{ok,courses,0,signedUp}' = 'false'
    AND pg_temp.pcc_read(111) #>> '{ok,courses,0,forWhom}' = 'Старшеклассникам',
  'the prospect does not see the open course: ' || pg_temp.pcc_read(111)::TEXT);
SELECT pg_temp.pcc_sign(111, :'pcc_course') AS pcc_sign_111 \gset
SELECT pg_temp.pcc_assert(:'pcc_sign_111'::JSONB #>> '{ok,courses,0,signedUp}' = 'true', 'sign-up failed: ' || :'pcc_sign_111');
-- Each write in its own statement: PostgreSQL does not promise the order of operands in one AND.
SELECT pg_temp.pcc_sign(111, :'pcc_course') AS pcc_replay \gset
SELECT pg_temp.pcc_cancel(111, :'pcc_course') AS pcc_cancel_1 \gset
SELECT pg_temp.pcc_cancel(111, :'pcc_course') AS pcc_cancel_2 \gset
SELECT pg_temp.pcc_sign(111, :'pcc_course') AS pcc_again \gset
SELECT pg_temp.pcc_assert(:'pcc_replay'::JSONB #>> '{ok,courses,0,signedUp}' = 'true'
    AND :'pcc_cancel_1'::JSONB #>> '{ok,courses,0,signedUp}' = 'false'
    AND :'pcc_cancel_2'::JSONB #>> '{ok,courses,0,signedUp}' = 'false'
    AND :'pcc_again'::JSONB #>> '{ok,courses,0,signedUp}' = 'true',
  'replay, cancel and sign-up again failed');
SELECT pg_temp.pcc_assert(
    (SELECT count(*) FROM platform_private.chinese_course_signups WHERE organization_id = pg_temp.pcc_id(1)) = 1
    AND (SELECT count(*) FROM platform.leads WHERE organization_id = pg_temp.pcc_id(1)) = :pcc_leads_before
    AND (SELECT lead_id FROM platform_private.chinese_course_signups WHERE organization_id = pg_temp.pcc_id(1)) = :'pcc_lead_111'
    AND (SELECT source_key FROM platform.leads WHERE id = :'pcc_lead_111') <> 'chinese_course'
    AND (SELECT count(*) FROM platform.case_notes WHERE lead_id = :'pcc_lead_111'
      AND body = 'Запись на курс китайского «Китайский с нуля» через Портал.'
      AND created_by_membership_id = (SELECT student_membership_id FROM platform.student_cases WHERE id = :'pcc_case_111')) = 1,
  'the case lead must be reused, keep its source, and get one note from the student');

SELECT pg_temp.pcc_assert(pg_temp.pcc_sign(112, :'pcc_course') ? 'ok', 'the second prospect did not sign up');
SELECT lead_id AS pcc_lead_112 FROM platform_private.chinese_course_signups
  WHERE organization_id = pg_temp.pcc_id(1) AND membership_id <> (SELECT student_membership_id FROM platform.student_cases WHERE id = :'pcc_case_111') \gset
SELECT pg_temp.pcc_assert((SELECT count(*) FROM platform.leads WHERE organization_id = pg_temp.pcc_id(1)) = :pcc_leads_before + 1
    AND (SELECT source_key FROM platform.leads WHERE id = :'pcc_lead_112') = 'chinese_course',
  'a prospect without a lead must get exactly one lead with the source chinese_course');

-- 112 then signs up for a lesson: the same lead. 116 signs up for a lesson first, then for the course: also one lead.
SELECT pg_temp.pcc_as(101, format('platform.staff_chinese_lesson_set_v1(%L::TIMESTAMPTZ, ''Урок'', ''https://example.invalid/lesson'')',
  to_char((statement_timestamp() + INTERVAL '2 days') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))) AS pcc_lesson_set \gset
SELECT (:'pcc_lesson_set'::JSONB #>> '{ok,lesson,id}') AS pcc_lesson \gset
SELECT pg_temp.pcc_as(112, format('platform.portal_chinese_lesson_sign_up_v1(%L::UUID, %L::UUID)', :'pcc_lesson', pg_temp.pcc_id(960))) AS pcc_l112 \gset
SELECT pg_temp.pcc_as(116, format('platform.portal_chinese_lesson_sign_up_v1(%L::UUID, %L::UUID)', :'pcc_lesson', pg_temp.pcc_id(961))) AS pcc_l116 \gset
SELECT pg_temp.pcc_sign(116, :'pcc_course') AS pcc_c116 \gset
SELECT pg_temp.pcc_assert(:'pcc_l112'::JSONB ? 'ok' AND :'pcc_l116'::JSONB ? 'ok' AND :'pcc_c116'::JSONB ? 'ok',
  'lesson sign-ups failed: ' || :'pcc_l112' || :'pcc_l116' || :'pcc_c116');
SELECT pg_temp.pcc_assert((SELECT count(*) FROM platform.leads WHERE organization_id = pg_temp.pcc_id(1)) = :pcc_leads_before + 2
    AND (SELECT count(DISTINCT lead_id) FROM (
          SELECT lead_id, membership_id FROM platform_private.chinese_lesson_signups WHERE organization_id = pg_temp.pcc_id(1)
          UNION SELECT lead_id, membership_id FROM platform_private.chinese_course_signups WHERE organization_id = pg_temp.pcc_id(1)
        ) x WHERE x.membership_id IN (SELECT student_membership_id FROM platform.student_cases
          WHERE id IN (:'pcc_case_112', :'pcc_case_116'))) = 2,
  'one person must have one lead across the lesson and the course');

-- A client signs up without a lead; the note goes to the case.
SELECT pg_temp.pcc_assert(pg_temp.pcc_sign(113, :'pcc_course') #>> '{ok,audience}' = 'client', 'the client did not sign up');
SELECT pg_temp.pcc_assert((SELECT count(*) FROM platform.leads WHERE organization_id = pg_temp.pcc_id(1)) = :pcc_leads_before + 2
    AND (SELECT count(*) FROM platform_private.chinese_course_signups WHERE as_client AND lead_id IS NULL
      AND organization_id = pg_temp.pcc_id(1)) = 1
    AND (SELECT count(*) FROM platform.case_notes WHERE student_case_id = :'pcc_case_113' AND body LIKE 'Запись на курс%') = 1,
  'a client sign-up must not create a lead');

-- The staff list: counts, names, ids; cancelled sign-ups are not counted.
SELECT pg_temp.pcc_assert(pg_temp.pcc_cancel(116, :'pcc_course') ? 'ok', 'cancel 116 failed');
SELECT pg_temp.pcc_staff(101) AS pcc_list \gset
SELECT pg_temp.pcc_assert(:'pcc_list'::JSONB #>> '{ok,courses,0,signups,count}' = '3'
    AND jsonb_array_length(:'pcc_list'::JSONB #> '{ok,courses,0,signups,items}') = 3
    AND (SELECT count(*) FROM jsonb_array_elements(:'pcc_list'::JSONB #> '{ok,courses,0,signups,items}') AS i
      WHERE i ->> 'isClient' = 'true' AND i ->> 'leadId' IS NULL AND i ->> 'caseId' = :'pcc_case_113') = 1,
  'the staff list is wrong: ' || :'pcc_list');

-- A lead that is no longer open stays closed; the staff list says so (fixture only, replica mode).
SET LOCAL session_replication_role = replica;
UPDATE platform.leads SET lifecycle_state = 'converted' WHERE id = :'pcc_lead_111';
SET LOCAL session_replication_role = origin;
SELECT pg_temp.pcc_staff(101) AS pcc_closed_list \gset
SELECT pg_temp.pcc_assert((SELECT count(*) FROM jsonb_array_elements(:'pcc_closed_list'::JSONB #> '{ok,courses,0,signups,items}') AS i
      WHERE i ->> 'leadId' = :'pcc_lead_111' AND i ->> 'leadClosed' = 'true') = 1
    AND (SELECT count(*) FROM jsonb_array_elements(:'pcc_closed_list'::JSONB #> '{ok,courses,0,signups,items}') AS i
      WHERE i ->> 'leadClosed' = 'false') = 2,
  'a closed lead is not marked: ' || :'pcc_closed_list');
SET LOCAL session_replication_role = replica;
UPDATE platform.leads SET lifecycle_state = 'open' WHERE id = :'pcc_lead_111';
SET LOCAL session_replication_role = origin;

-- The client's own open lead is reused: no second lead, the source stays.
SELECT source_key AS pcc_source_117 FROM platform.leads WHERE id = :'pcc_lead_117' \gset
SELECT pg_temp.pcc_sign(117, :'pcc_course') AS pcc_c117 \gset
SELECT pg_temp.pcc_assert(:'pcc_c117'::JSONB ? 'ok'
    AND (SELECT count(*) FROM platform.leads WHERE organization_id = pg_temp.pcc_id(1)) = :pcc_leads_before + 2
    AND (SELECT s.lead_id FROM platform_private.chinese_course_signups s
      JOIN platform.student_cases c ON c.student_membership_id = s.membership_id
      WHERE c.id = :'pcc_case_117') = :'pcc_lead_117'
    AND (SELECT source_key FROM platform.leads WHERE id = :'pcc_lead_117') = :'pcc_source_117',
  'the client''s open lead was not reused: ' || :'pcc_c117');

-- A closed course: only the signed-up see it, nobody can sign up.
SELECT pg_temp.pcc_assert(pg_temp.pcc_open(101, :'pcc_course', FALSE) #>> '{ok,courses,0,open}' = 'false', 'close failed');
SELECT pg_temp.pcc_read(111) AS pcc_r111, pg_temp.pcc_read(116) AS pcc_r116 \gset
SELECT pg_temp.pcc_sign(116, :'pcc_course') AS pcc_s116 \gset
SELECT pg_temp.pcc_sign(111, :'pcc_course') AS pcc_s111 \gset
SELECT pg_temp.pcc_cancel(111, :'pcc_course') AS pcc_x111 \gset
SELECT pg_temp.pcc_sign(111, :'pcc_course') AS pcc_n111 \gset
SELECT pg_temp.pcc_assert(:'pcc_r111'::JSONB #>> '{ok,courses,0,open}' = 'false'
    AND :'pcc_r116'::JSONB #> '{ok,courses}' = '[]'::JSONB
    AND :'pcc_s116'::JSONB ->> 'error' = 'PT409'
    AND :'pcc_s111'::JSONB ? 'ok'
    AND :'pcc_x111'::JSONB ? 'ok'
    AND :'pcc_n111'::JSONB ->> 'error' = 'PT409',
  'a closed course is wrong: ' || :'pcc_r111' || :'pcc_r116' || :'pcc_s116' || :'pcc_n111');

-- ---------------------------------------------------------------------------
-- (f) The sales board and «Заявки» still read after the sign-ups.
-- ---------------------------------------------------------------------------
SELECT pg_temp.pcc_as(101, 'platform.staff_sales_lead_pages_v1(50, 4)') AS pcc_board \gset
SELECT pg_temp.pcc_assert(:'pcc_board'::JSONB ? 'ok', 'the sales board does not read after sign-ups: ' || left(:'pcc_board', 300));
SELECT pg_temp.pcc_as(101, format('platform.staff_requests_queue_v5(%L::UUID, ''chinese_lesson'', ''all'', 50, NULL, 0)', pg_temp.pcc_id(1))) AS pcc_queue \gset
SELECT pg_temp.pcc_assert((SELECT count(*) FROM jsonb_array_elements(:'pcc_queue'::JSONB #> '{ok,rows}') AS r
      WHERE r ->> 'source' = 'chinese_course' AND r ->> 'leadId' = :'pcc_lead_112') = 1
    AND (:'pcc_queue'::JSONB #>> '{ok,counts,chinese_lesson}')::INTEGER >= 2,
  'the course lead is missing from the «Китайский» tab: ' || left(:'pcc_queue', 400));

-- The board search finds the course lead by the source word the card shows.
SELECT pg_temp.pcc_as(101, 'platform.staff_sales_lead_pages_v1(50, 4, p_query => ''Китайский: курс'')') AS pcc_found \gset
SELECT pg_temp.pcc_assert((SELECT count(*) FROM jsonb_array_elements(:'pcc_found'::JSONB #> '{ok,rows}') AS r
      WHERE r ->> 'lead_id' = :'pcc_lead_112') = 1,
  'the board search by the source word does not find the course lead: ' || left(:'pcc_found', 400));

-- ---------------------------------------------------------------------------
-- (g) Privacy posture and account deletion.
-- ---------------------------------------------------------------------------
SELECT pg_temp.pcc_assert(
    NOT EXISTS (SELECT 1 FROM information_schema.role_table_grants WHERE table_schema = 'platform_private'
      AND table_name IN ('chinese_courses', 'chinese_course_signups') AND grantee IN ('anon', 'authenticated', 'service_role', 'PUBLIC'))
    AND (SELECT bool_and(c.relrowsecurity AND c.relforcerowsecurity) FROM pg_class c WHERE c.oid IN
      ('platform_private.chinese_courses'::regclass, 'platform_private.chinese_course_signups'::regclass))
    AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'platform_private'
      AND tablename IN ('chinese_courses', 'chinese_course_signups')),
  'the course tables are open');
SELECT platform_private.account_deletion_closure(pg_temp.pcc_id(1), pg_temp.pcc_id(111)) AS pcc_closure \gset
SELECT pg_temp.pcc_assert(
    jsonb_array_length(:'pcc_closure'::JSONB #> '{rows,platform_private.chinese_course_signups}') = 1
    AND NOT (:'pcc_closure'::JSONB -> 'other') ? 'platform_private.chinese_course_signups',
  'account deletion must treat course sign-ups as the account''s own rows: ' || :'pcc_closure');
SELECT pg_temp.pcc_assert(NOT has_function_privilege('authenticated',
    'platform_private.chinese_signup_lead(uuid,uuid,uuid,text,uuid,uuid,uuid,text)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'platform.portal_chinese_course_sign_up_v1(uuid,uuid)', 'EXECUTE'),
  'the new functions are open too wide');

-- ---------------------------------------------------------------------------
-- (h) At most 20 open courses. Last: it adds courses.
-- ---------------------------------------------------------------------------
SELECT count(*) AS pcc_filler FROM generate_series(1, 20) AS g,
  LATERAL pg_temp.pcc_save(101, NULL, 'Курс ' || g, 'hsk1', NULL, '{}') AS r WHERE r ? 'ok' \gset
SELECT pg_temp.pcc_save(101, NULL, 'Лишний курс', 'hsk1', NULL, '{}') AS pcc_over \gset
SELECT pg_temp.pcc_open(101, :'pcc_course', TRUE) AS pcc_reopen \gset
SELECT pg_temp.pcc_assert(:pcc_filler = 20
    AND :'pcc_over'::JSONB ->> 'error' = '22023' AND :'pcc_over'::JSONB ->> 'message' = 'chinese_course_limit'
    AND :'pcc_reopen'::JSONB ->> 'message' = 'chinese_course_limit',
  'the limit of open courses is wrong: ' || :pcc_filler || :'pcc_over' || :'pcc_reopen');

SELECT 'PCC_CHINESE_COURSES_SUITE_PASSED' AS pcc_suite_marker;
ROLLBACK;
