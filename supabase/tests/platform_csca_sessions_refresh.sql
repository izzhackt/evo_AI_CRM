\set ON_ERROR_STOP on

-- Acceptance for the CSCA session calendar after its newest refresh
-- (*_platform_csca_sessions_refresh.sql: 313, then 513). Runs after the whole
-- chain on the database of scripts/test-runners/test-csca-learning-postgres.sh.
-- Every row the suite writes rolls back. A new refresh updates this file.
--
-- Claims proven here:
--   (i)   the newest row of each coming session (23 and 24.01, 13 and 14.03, 24 and
--         25.04, 26 and 27.06.2027) was checked on 31.12.2026 on https://csca.cn/home;
--         the older rows are still there (append-only) and carry the same exam dates;
--   (ii)  the only new registration window is the published one of 2027-01, 30.12.2026
--         15:00 to 06.01.2027 23:59 Beijing time; the other three stay NULL (never
--         guessed) and a window with one end is refused;
--   (iii) the real RPC learning_track_home_v1 serves those rows to a Student, only the
--         sessions not yet ended by the Bishkek date, in exam order, newest row first;
--   (iv)  the rows stay immutable (UPDATE and DELETE refused).
BEGIN;

SET LOCAL TIME ZONE 'UTC';

CREATE FUNCTION pg_temp.c3_id(n INTEGER) RETURNS UUID
LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('c5ca0313-0000-4000-9000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;

CREATE FUNCTION pg_temp.c3_assert(p_condition BOOLEAN, p_message TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF p_condition IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'CSCA sessions refresh assertion failed: %', p_message;
  END IF;
END
$$;

CREATE FUNCTION pg_temp.c3_error(p_sql TEXT) RETURNS TEXT
LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RETURN 'ok';
EXCEPTION WHEN OTHERS THEN
  RETURN SQLSTATE;
END
$$;

CREATE FUNCTION pg_temp.c3_message(p_sql TEXT) RETURNS TEXT
LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RETURN 'ok';
EXCEPTION WHEN OTHERS THEN
  RETURN SQLERRM;
END
$$;

-- (i) and (ii): the newest row of each session, straight from the table.
CREATE TEMP TABLE c3_latest ON COMMIT DROP AS
SELECT DISTINCT ON (session.session_key) session.*
FROM platform_private.csca_exam_sessions session
ORDER BY session.session_key, session.published_at DESC, session.id DESC;

SELECT pg_temp.c3_assert(
  (SELECT array_agg(ARRAY[session_key, exam_from::TEXT, exam_to::TEXT, source_url] ORDER BY exam_from)
    FROM c3_latest WHERE verified_on = DATE '2026-12-31')
    = ARRAY[
      ARRAY['2027-01', '2027-01-23', '2027-01-24', 'https://csca.cn/home'],
      ARRAY['2027-03', '2027-03-13', '2027-03-14', 'https://csca.cn/home'],
      ARRAY['2027-04', '2027-04-24', '2027-04-25', 'https://csca.cn/home'],
      ARRAY['2027-06', '2027-06-26', '2027-06-27', 'https://csca.cn/home']],
  'the four coming sessions were checked on 31.12.2026 with the dates csca.cn publishes');

SELECT pg_temp.c3_assert(
  (SELECT registration_opens_at = '2026-12-30T07:00:00+00:00'::TIMESTAMPTZ
      AND registration_closes_at = '2027-01-06T15:59:00+00:00'::TIMESTAMPTZ
    FROM c3_latest WHERE session_key = '2027-01')
    AND (SELECT count(*) FROM c3_latest WHERE session_key IN ('2027-03', '2027-04', '2027-06')
      AND registration_opens_at IS NULL AND registration_closes_at IS NULL) = 3,
  '2027-01 has the published window (23:59 Beijing = 15:59 UTC = 21:59 Bishkek); the later three stay unknown');

SELECT pg_temp.c3_assert(
  (SELECT count(*) FROM platform_private.csca_exam_sessions WHERE verified_on = DATE '2026-10-16') = 6
    AND (SELECT count(*) FROM platform_private.csca_exam_sessions WHERE verified_on = DATE '2026-10-21') = 6
    AND (SELECT count(*) FROM platform_private.csca_exam_sessions WHERE verified_on = DATE '2026-12-31') = 4
    AND NOT EXISTS (SELECT 1 FROM platform_private.csca_exam_sessions older
      JOIN c3_latest ON c3_latest.session_key = older.session_key
      WHERE older.exam_from IS DISTINCT FROM c3_latest.exam_from OR older.exam_to IS DISTINCT FROM c3_latest.exam_to),
  'every earlier row stays beside the new ones with the same exam dates');

SELECT pg_temp.c3_assert(
  pg_temp.c3_error($sql$
    INSERT INTO platform_private.csca_exam_sessions (session_key, exam_from, exam_to, registration_opens_at, source_url, verified_on)
    VALUES ('2027-02', '2027-02-06', '2027-02-07', '2027-01-01T00:00:00+08:00', 'https://csca.cn/home', '2026-10-21')
  $sql$) = '23514',
  'a window with only one end is refused by the table');

-- (iii) the real RPC for a Student.
INSERT INTO platform.organizations (id, name) VALUES (pg_temp.c3_id(1), 'CSCA sessions refresh fixture organization');
INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES (pg_temp.c3_id(104), 'csca-sessions-refresh-student@example.invalid', '{}'::JSONB);
INSERT INTO platform.profiles (id, auth_user_id, display_name, status, access_version)
VALUES (pg_temp.c3_id(204), pg_temp.c3_id(104), 'CSCA sessions refresh student', 'active', 1);
INSERT INTO platform.organization_memberships (
  id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin
)
VALUES (pg_temp.c3_id(304), pg_temp.c3_id(1), pg_temp.c3_id(204), 'active', 'student'::platform.business_role,
  (SELECT id FROM platform.role_bundle_versions
    WHERE role = 'student'::platform.business_role AND status = 'published'
    ORDER BY version DESC LIMIT 1), FALSE);
INSERT INTO platform.record_scopes (id, organization_id, scope_kind, scope_key, scope_version)
VALUES (pg_temp.c3_id(11), pg_temp.c3_id(1), 'organization', pg_temp.c3_id(1), 1);
INSERT INTO platform.membership_scope_assignments (
  organization_id, membership_id, scope_id, scope_version, assignment_version, granted, actor_kind, reason, request_id
)
VALUES (pg_temp.c3_id(1), pg_temp.c3_id(304), pg_temp.c3_id(11), 1, 1, TRUE, 'system',
  'CSCA sessions refresh fixture organization scope', pg_temp.c3_id(604));

SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.c3_id(104),
  'claims', jsonb_build_object('sub', pg_temp.c3_id(104), 'role', 'authenticated'))) -> 'claims')::TEXT AS c3_student
\gset
SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Bishkek')::DATE AS c3_today \gset

SET request.jwt.claims TO :'c3_student';
SET ROLE authenticated;
SELECT platform.learning_track_home_v1('csca-math') -> 'sessions' AS c3_sessions \gset
RESET ROLE;

-- The home lists the sessions that have not ended by the Bishkek date, in exam order,
-- each exactly as its newest row says.
SELECT pg_temp.c3_assert(
  jsonb_array_length(:'c3_sessions'::JSONB)
      = (SELECT count(*) FROM c3_latest WHERE exam_to >= :'c3_today'::DATE)
    AND COALESCE((SELECT jsonb_agg(entry ->> 'sessionKey' ORDER BY ordinality)
      FROM jsonb_array_elements(:'c3_sessions'::JSONB) WITH ORDINALITY AS item(entry, ordinality)), '[]'::JSONB)
      = COALESCE((SELECT jsonb_agg(session_key ORDER BY exam_from) FROM c3_latest WHERE exam_to >= :'c3_today'::DATE), '[]'::JSONB)
    AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(:'c3_sessions'::JSONB) entry
      JOIN c3_latest ON c3_latest.session_key = entry ->> 'sessionKey'
      WHERE entry ->> 'verifiedOn' <> c3_latest.verified_on::TEXT OR entry ->> 'sourceUrl' <> c3_latest.source_url
        OR (entry ->> 'registrationOpensAt')::TIMESTAMPTZ IS DISTINCT FROM c3_latest.registration_opens_at
        OR (entry ->> 'registrationClosesAt')::TIMESTAMPTZ IS DISTINCT FROM c3_latest.registration_closes_at),
  'the Student home serves the newest row of every session that has not ended, with its window');
SELECT pg_temp.c3_assert(
  :'c3_today'::DATE > DATE '2027-01-24'
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(:'c3_sessions'::JSONB) entry
      WHERE entry ->> 'sessionKey' = '2027-01'
        AND (entry ->> 'registrationClosesAt')::TIMESTAMPTZ = '2027-01-06T23:59:00+08:00'::TIMESTAMPTZ),
  'the Student home shows the closing time of the January registration');
-- The last session of the calendar (27.06.2027) is listed until the Bishkek date passes it.
SELECT pg_temp.c3_assert(
  :'c3_today'::DATE > DATE '2027-06-27'
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(:'c3_sessions'::JSONB) entry
      WHERE entry ->> 'sessionKey' = '2027-06' AND entry ->> 'examFrom' = '2027-06-26' AND entry ->> 'examTo' = '2027-06-27'
        AND entry ->> 'verifiedOn' = '2026-12-31'),
  'the home lists 2027-06 with the refreshed check date');

-- The newest row of a session wins: a later correction replaces the refreshed row on the home.
INSERT INTO platform_private.csca_exam_sessions (session_key, exam_from, exam_to, source_url, verified_on)
VALUES ('2027-06', '2027-06-26', '2027-06-27', 'https://csca.cn/home', '2099-01-01');
SET request.jwt.claims TO :'c3_student';
SET ROLE authenticated;
SELECT platform.learning_track_home_v1('csca-math') -> 'sessions' AS c3_corrected \gset
RESET ROLE;
SELECT pg_temp.c3_assert(
  :'c3_today'::DATE > DATE '2027-06-27'
    OR (SELECT count(*) FROM jsonb_array_elements(:'c3_corrected'::JSONB) entry WHERE entry ->> 'sessionKey' = '2027-06') = 1
      AND EXISTS (SELECT 1 FROM jsonb_array_elements(:'c3_corrected'::JSONB) entry
        WHERE entry ->> 'sessionKey' = '2027-06' AND entry ->> 'verifiedOn' = '2099-01-01'),
  'the newest row of a session wins and the session is listed once');

-- (iv) immutability.
SELECT pg_temp.c3_assert(
  pg_temp.c3_error('UPDATE platform_private.csca_exam_sessions SET verified_on = verified_on') = '55000'
    AND pg_temp.c3_error('DELETE FROM platform_private.csca_exam_sessions') = '55000',
  'the refreshed rows are as immutable as the published ones');

SELECT 'CSCA_SESSIONS_REFRESH_SUITE_PASSED' AS c3_suite_marker;
ROLLBACK;
