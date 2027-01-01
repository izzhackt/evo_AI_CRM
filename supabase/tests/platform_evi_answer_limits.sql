\set ON_ERROR_STOP on

-- Disposable suite for platform_evi_answer_limits: the student's own reservation, the three limits (40 in 10 minutes,
-- 50 a day, 200 a day for the whole Portal), the Bishkek day, organisation isolation and who may not call or read.
-- Everything happens in one transaction and is rolled back; rows that stand for earlier answers are inserted by the
-- superuser with chosen times.

BEGIN;

CREATE FUNCTION pg_temp.evi_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('e0100000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.evi_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'EVI_LIMITS: %', message; END IF;
END
$$;
CREATE TEMP TABLE evi_actors(n INTEGER PRIMARY KEY, org INTEGER NOT NULL, role platform.business_role NOT NULL, claims TEXT);
-- One call as an actor: the result as text, or the SQLSTATE of a refusal.
CREATE FUNCTION pg_temp.evi_call(p_actor INTEGER) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE result JSONB; v_claims TEXT;
BEGIN
  SELECT claims INTO v_claims FROM evi_actors WHERE n = p_actor;
  PERFORM set_config('request.jwt.claims', v_claims, TRUE);
  SET LOCAL ROLE authenticated;
  BEGIN
    result := platform.reserve_evi_answer_v1();
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    RETURN SQLSTATE;
  END;
  RESET ROLE;
  RETURN CASE WHEN (result ->> 'reserved')::BOOLEAN THEN 'reserved' ELSE result ->> 'limit' END;
END
$$;
-- How many reservations an actor (or the organisation, p_actor NULL) has in the table.
CREATE FUNCTION pg_temp.evi_rows(p_org INTEGER, p_actor INTEGER) RETURNS BIGINT LANGUAGE SQL AS $$
  SELECT count(*) FROM platform_private.evi_answer_reservations r
  WHERE r.organization_id = pg_temp.evi_id(p_org) AND (p_actor IS NULL OR r.membership_id = pg_temp.evi_id(300 + p_actor))
$$;
CREATE FUNCTION pg_temp.evi_seed(p_org INTEGER, p_actor INTEGER, p_count INTEGER, p_at TIMESTAMPTZ) RETURNS VOID LANGUAGE SQL AS $$
  INSERT INTO platform_private.evi_answer_reservations (organization_id, membership_id, reserved_at)
  SELECT pg_temp.evi_id(p_org), CASE WHEN p_actor IS NULL THEN gen_random_uuid() ELSE pg_temp.evi_id(300 + p_actor) END, p_at
  FROM generate_series(1, p_count)
$$;

SELECT 'EVI_ANSWER_LIMITS_SUITE_START' AS evi_suite_marker;

-- Organisation 1: students 1, 2 and 5, Admin 3. Organisation 2: student 4.
INSERT INTO evi_actors(n, org, role) VALUES (1, 1, 'student'), (2, 1, 'student'), (3, 1, 'admin'), (4, 2, 'student'), (5, 1, 'student');
INSERT INTO platform.organizations(id, name) VALUES
  (pg_temp.evi_id(1), 'Evi limits fictional organisation 1'), (pg_temp.evi_id(2), 'Evi limits fictional organisation 2');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.evi_id(100 + n), 'evi-limits-' || n || '@example.invalid', '{}'::JSONB FROM evi_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.evi_id(200 + n), pg_temp.evi_id(100 + n), 'Evi actor ' || n, 'active', 1 FROM evi_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  SELECT pg_temp.evi_id(300 + a.n), pg_temp.evi_id(a.org), pg_temp.evi_id(200 + a.n), 'active', a.role,
    (SELECT id FROM platform.role_bundle_versions WHERE role = a.role AND status = 'published' ORDER BY version DESC LIMIT 1),
    a.role = 'admin'
  FROM evi_actors a;
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.evi_id(401), pg_temp.evi_id(1), 'organization', pg_temp.evi_id(1), 1),
  (pg_temp.evi_id(402), pg_temp.evi_id(2), 'organization', pg_temp.evi_id(2), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  SELECT pg_temp.evi_id(a.org), pg_temp.evi_id(300 + a.n), pg_temp.evi_id(400 + a.org), 1, 1, TRUE, 'system',
    'Evi synthetic scope', pg_temp.evi_id(500 + a.n)
  FROM evi_actors a;
UPDATE evi_actors a SET claims = (platform_private.custom_access_token_hook(jsonb_build_object(
  'user_id', pg_temp.evi_id(100 + a.n),
  'claims', jsonb_build_object('sub', pg_temp.evi_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT;
SELECT pg_temp.evi_assert((SELECT array_agg(claims::JSONB ->> 'platform_role' ORDER BY n) FROM evi_actors)
  = ARRAY['student', 'student', 'admin', 'student', 'student'], 'claims: four students and one admin');

-- Who may call and read: only a signed-in student; the table is closed to every client role.
SELECT pg_temp.evi_assert(NOT has_function_privilege('anon', 'platform.reserve_evi_answer_v1()', 'EXECUTE')
    AND NOT has_function_privilege('service_role', 'platform.reserve_evi_answer_v1()', 'EXECUTE')
    AND has_function_privilege('authenticated', 'platform.reserve_evi_answer_v1()', 'EXECUTE'), 'execute grants');
SELECT pg_temp.evi_assert(NOT has_table_privilege(r, 'platform_private.evi_answer_reservations', p),
    r || ' must not ' || p || ' the reservations')
  FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) r, unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) p;
SELECT pg_temp.evi_assert(pg_temp.evi_call(3) = '42501', 'staff is refused');

-- 40 answers in 10 minutes, then a pause; a different student is not blocked.
SELECT pg_temp.evi_assert((SELECT bool_and(pg_temp.evi_call(1) = 'reserved') FROM generate_series(1, 40)), '40 answers');
SELECT pg_temp.evi_assert(pg_temp.evi_call(1) = 'window', 'the 41st waits');
SELECT pg_temp.evi_assert(pg_temp.evi_rows(1, 1) = 40, 'a refused call writes nothing');
SELECT pg_temp.evi_assert(pg_temp.evi_call(2) = 'reserved', 'another student still answers');

-- The window moves on, but a day holds no more than 50.
UPDATE platform_private.evi_answer_reservations SET reserved_at = reserved_at - INTERVAL '11 minutes'
WHERE membership_id = pg_temp.evi_id(301);
SELECT pg_temp.evi_assert(pg_temp.evi_call(1) = 'reserved', 'ten minutes later it answers again');
DELETE FROM platform_private.evi_answer_reservations WHERE membership_id = pg_temp.evi_id(301);
SELECT pg_temp.evi_seed(1, 1, 50, date_trunc('day', clock_timestamp() AT TIME ZONE 'Asia/Bishkek') AT TIME ZONE 'Asia/Bishkek');
SELECT pg_temp.evi_assert(pg_temp.evi_call(1) = 'day', 'the 51st answer of the day is refused');

-- Yesterday in Bishkek does not count, and the old rows are removed.
SELECT pg_temp.evi_seed(1, 5, 50, (date_trunc('day', clock_timestamp() AT TIME ZONE 'Asia/Bishkek')
  AT TIME ZONE 'Asia/Bishkek') - INTERVAL '11 minutes');
SELECT pg_temp.evi_assert(pg_temp.evi_call(5) = 'reserved', 'yesterday''s answers do not block today');
SELECT pg_temp.evi_assert(pg_temp.evi_rows(1, 5) = 1, 'yesterday''s rows are gone');
SELECT pg_temp.evi_seed(1, 5, 1, clock_timestamp() - INTERVAL '3 days');
SELECT pg_temp.evi_assert(pg_temp.evi_call(2) = 'reserved', 'a call in the organisation');
SELECT pg_temp.evi_assert(pg_temp.evi_rows(1, 5) = 1, 'and it removes the three-day-old row');

-- The whole Portal: 200 answers of one organisation stop its students, not another organisation.
DELETE FROM platform_private.evi_answer_reservations;
SELECT pg_temp.evi_seed(1, NULL, 199, date_trunc('day', clock_timestamp() AT TIME ZONE 'Asia/Bishkek') AT TIME ZONE 'Asia/Bishkek');
SELECT pg_temp.evi_assert(pg_temp.evi_call(2) = 'reserved', 'the 200th answer of the day');
SELECT pg_temp.evi_assert(pg_temp.evi_call(5) = 'day', 'a student with no answers yet waits too');
SELECT pg_temp.evi_assert(pg_temp.evi_call(4) = 'reserved', 'another organisation is not blocked');

ROLLBACK;

SELECT 'EVI_ANSWER_LIMITS_SUITE_PASSED' AS evi_suite_marker;
