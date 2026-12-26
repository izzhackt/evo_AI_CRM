\set ON_ERROR_STOP on
-- Boundary suite for migration 466 «Воронка продаж одним чтением» (владелец 26.12.2026). Runs right after 466, matched by
-- name, in one transaction that is rolled back; synthetic organizations, members and 230 leads. Proves: for the admin, the
-- student and the other organization the one read equals the page-by-page walk of migration 372 (rows, order, truncation,
-- refusals), across more than one page of 100; only page sizes within the old bounds are accepted.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo A466_SALES_FUNNEL_ONE_READ_SUITE_START

CREATE FUNCTION pg_temp.a466_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('46600000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a466_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A466: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.a466_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; saved TEXT := current_setting('request.jwt.claims', TRUE); v_state TEXT; v_message TEXT;
BEGIN
  PERFORM set_config('request.jwt.claims', COALESCE(p_claims, ''), TRUE);
  EXECUTE format('SET LOCAL ROLE %I', p_role);
  BEGIN
    EXECUTE p_sql INTO result;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
    result := jsonb_build_object('error', v_state, 'message', v_message);
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', COALESCE(saved, ''), TRUE);
  RETURN COALESCE(result, 'null'::JSONB);
END
$$;
CREATE FUNCTION pg_temp.a466_svc(p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a466_call('service_role', '{"role":"service_role"}', p_sql)
$$;
CREATE FUNCTION pg_temp.a466_anon(p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a466_call('anon', '{"role":"anon"}', p_sql)
$$;
CREATE TEMP TABLE a466_claims(actor INTEGER PRIMARY KEY, claims TEXT);
GRANT SELECT ON a466_claims TO authenticated;
CREATE FUNCTION pg_temp.a466_as(p_actor INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a466_call('authenticated', (SELECT claims FROM a466_claims WHERE actor = p_actor), p_sql)
$$;
CREATE FUNCTION pg_temp.a466_err(p_result JSONB) RETURNS TEXT LANGUAGE SQL IMMUTABLE AS $$ SELECT p_result ->> 'error' $$;
CREATE FUNCTION pg_temp.a466_msg(p_result JSONB) RETURNS TEXT LANGUAGE SQL IMMUTABLE AS $$ SELECT p_result ->> 'message' $$;
GRANT EXECUTE ON FUNCTION pg_temp.a466_id(INTEGER) TO authenticated, service_role, anon;

-- Fixture: org 1 (actor 1 system admin and intake owner, actor 2 a student-role member), org 2 (actor 3 system admin).
CREATE TEMP TABLE a466_actors(n INTEGER PRIMARY KEY, org INTEGER, coarse platform.business_role, sysadmin BOOLEAN);
INSERT INTO a466_actors VALUES (1, 1, 'admin', TRUE), (2, 1, 'student', FALSE), (3, 2, 'admin', TRUE);
INSERT INTO platform.organizations(id, name, status) VALUES
  (pg_temp.a466_id(1), 'A466 Fictional organization', 'active'),
  (pg_temp.a466_id(2), 'A466 Other fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a466_id(100 + n), 'a466-' || n || '@example.invalid', '{}'::JSONB FROM a466_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a466_id(200 + n), pg_temp.a466_id(100 + n), 'A466 Actor ' || n, 'active', 1 FROM a466_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, created_at)
  SELECT pg_temp.a466_id(300 + a.n), pg_temp.a466_id(a.org), pg_temp.a466_id(200 + a.n), 'active', a.coarse,
    (SELECT id FROM platform.role_bundle_versions WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1),
    TIMESTAMPTZ '2026-01-01 00:00:00+00' + a.n * INTERVAL '1 day'
  FROM a466_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE
  WHERE id IN (SELECT pg_temp.a466_id(300 + n) FROM a466_actors WHERE sysadmin);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.a466_id(401), pg_temp.a466_id(1), 'organization', pg_temp.a466_id(1), 1),
  (pg_temp.a466_id(402), pg_temp.a466_id(2), 'organization', pg_temp.a466_id(2), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id) VALUES
  (pg_temp.a466_id(1), pg_temp.a466_id(301), pg_temp.a466_id(401), 1, 1, TRUE, 'system', 'A466 synthetic scope', pg_temp.a466_id(601)),
  (pg_temp.a466_id(2), pg_temp.a466_id(303), pg_temp.a466_id(402), 1, 1, TRUE, 'system', 'A466 synthetic scope', pg_temp.a466_id(602));
INSERT INTO a466_claims(actor, claims)
  SELECT a.n, (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a466_id(100 + a.n),
    'claims', jsonb_build_object('sub', pg_temp.a466_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT
  FROM a466_actors a;
INSERT INTO platform.clients(id, organization_id, display_name, normalized_name)
  SELECT pg_temp.a466_id(3000 + k), pg_temp.a466_id(1), 'A466 Client ' || k, platform_private.normalize_person_name('A466 Client ' || k)
  FROM generate_series(1, 230) AS k;
INSERT INTO platform.leads(id, organization_id, client_id, current_owner_membership_id, stage_key, source_key,
  lifecycle_state, created_at, updated_at)
SELECT pg_temp.a466_id(4000 + k), pg_temp.a466_id(1), pg_temp.a466_id(3000 + k),
  CASE WHEN k % 3 = 0 THEN pg_temp.a466_id(301) END, 'new', 'website', 'open',
  TIMESTAMPTZ '2026-09-01 10:00+06' + (k / 3) * INTERVAL '1 hour',
  TIMESTAMPTZ '2026-09-01 10:00+06' + (k / 3) * INTERVAL '1 hour'
FROM generate_series(1, 230) AS k;

-- The walk of migration 372, page by page, as the board was read before.
CREATE FUNCTION pg_temp.a466_walk(p_size INTEGER, p_max INTEGER, p_assignment TEXT, p_query TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE page JSONB; collected JSONB := '[]'::JSONB; cursor_at TIMESTAMPTZ; cursor_id UUID; n INTEGER := 0;
BEGIN
  LOOP
    n := n + 1;
    SELECT COALESCE(jsonb_agg(to_jsonb(r) - 'ordinality' ORDER BY r.ordinality), '[]'::JSONB) INTO page
      FROM platform.staff_sales_lead_page(p_size + 1, cursor_at, cursor_id, 'all', NULL, p_assignment, NULL, 'all', p_query)
        WITH ORDINALITY AS r;
    IF jsonb_array_length(page) <= p_size THEN RETURN jsonb_build_object('rows', collected || page, 'truncated', FALSE); END IF;
    collected := collected || (page - p_size);
    IF n >= p_max THEN RETURN jsonb_build_object('rows', collected, 'truncated', TRUE); END IF;
    cursor_at := (page -> (p_size - 1) ->> 'sort_at')::TIMESTAMPTZ;
    cursor_id := (page -> (p_size - 1) ->> 'lead_id')::UUID;
  END LOOP;
END
$$;
GRANT EXECUTE ON FUNCTION pg_temp.a466_walk(INTEGER, INTEGER, TEXT, TEXT) TO authenticated;

DO $a466_same$
DECLARE w INTEGER; s RECORD; f RECORD; fresh JSONB; walked JSONB; biggest INTEGER := 0; cut INTEGER := 0;
BEGIN
  FOR w IN 1..3 LOOP
    FOR f IN SELECT * FROM (VALUES ('all', NULL), ('mine', NULL), ('unassigned', NULL), ('all', 'A466 Client 1')) AS v(assignment, query) LOOP
      FOR s IN SELECT * FROM (VALUES (1, 1), (2, 3), (100, 1), (100, 2), (100, 3), (100, 40), (46, 5)) AS v(size, maxp) LOOP
        fresh := pg_temp.a466_as(w, format('SELECT platform.staff_sales_lead_pages_v1(%s, %s, ''all'', NULL, %L, NULL, ''all'', %L)',
          s.size, s.maxp, f.assignment, f.query));
        walked := pg_temp.a466_as(w, format('SELECT pg_temp.a466_walk(%s, %s, %L, %L)', s.size, s.maxp, f.assignment, f.query));
        IF fresh IS DISTINCT FROM walked THEN
          RAISE EXCEPTION 'A466: actor % % % differ: % / %', w, f, s, left(fresh::TEXT, 300), left(walked::TEXT, 300);
        END IF;
        IF w = 1 THEN
          biggest := greatest(biggest, jsonb_array_length(fresh -> 'rows'));
          IF (fresh ->> 'truncated')::BOOLEAN THEN cut := cut + 1; END IF;
        ELSE
          PERFORM pg_temp.a466_assert(fresh ? 'error' OR jsonb_array_length(fresh -> 'rows') = 0,
            format('actor %s reads nothing of the organization', w));
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;
  PERFORM pg_temp.a466_assert(biggest = 230 AND cut >= 8, format('not vacuous: biggest %s, cut %s', biggest, cut));
END
$a466_same$;

SELECT pg_temp.a466_assert(pg_temp.a466_msg(pg_temp.a466_as(1, format(
    'SELECT platform.staff_sales_lead_pages_v1(%s, %s)', x.size, x.maxp))) = 'sales_workflow_invalid_limit',
  format('refuses page_size %s / max_pages %s', x.size, x.maxp))
FROM (VALUES ('0', '1'), ('101', '1'), ('1', '41'), ('NULL', '1')) AS x(size, maxp);
SELECT pg_temp.a466_assert(pg_temp.a466_msg(pg_temp.a466_as(1,
  'SELECT to_jsonb(count(*)) FROM platform.staff_sales_lead_page(4002)')) = 'sales_workflow_invalid_limit', 'the page itself stops at 4001');
SELECT pg_temp.a466_assert(pg_temp.a466_err(pg_temp.a466_anon('SELECT platform.staff_sales_lead_pages_v1(1, 1)')) = '42501', 'anon refused');

SELECT 'A466_SALES_FUNNEL_ONE_READ_SUITE_PASSED' AS a466_suite_marker;
ROLLBACK;
