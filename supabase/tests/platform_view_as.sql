\set ON_ERROR_STOP on
-- Boundary suite for migration 490 «Смотреть как» (владелец 28.12). Runs right after 490, matched by name, in one
-- transaction that is rolled back; synthetic organizations, members and addresses. A "request" is what PostgREST does:
-- request.headers and request.jwt.claims set, the request role, public.evo_pre_request(), then the statement.
BEGIN;
\echo A490_VIEW_AS_SUITE_START

CREATE FUNCTION pg_temp.a490_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('49000000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a490_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A490: %', message; END IF;
END
$$;

-- Actors: 1 and 3 system admins, 2 a salesperson, 4 a blocked colleague (all organization 1); 5 works in organization 2.
CREATE TEMP TABLE a490_actors(n INTEGER PRIMARY KEY, org INTEGER, coarse platform.business_role, sysadmin BOOLEAN, status TEXT);
INSERT INTO a490_actors VALUES (1, 1, 'admin', TRUE, 'active'), (2, 1, 'sales', FALSE, 'active'), (3, 1, 'admin', TRUE, 'active'),
  (4, 1, 'sales', FALSE, 'blocked'), (5, 2, 'sales', FALSE, 'active');
INSERT INTO platform.organizations(id, name, status) VALUES
  (pg_temp.a490_id(1), 'A490 Fictional organization', 'active'), (pg_temp.a490_id(2), 'A490 Other fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a490_id(100 + n), 'a490-' || n || '@example.invalid', '{}'::JSONB FROM a490_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a490_id(200 + n), pg_temp.a490_id(100 + n), 'A490 Actor ' || n, 'active', 1 FROM a490_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  SELECT pg_temp.a490_id(300 + a.n), pg_temp.a490_id(a.org), pg_temp.a490_id(200 + a.n), a.status::platform.membership_status, a.coarse,
    (SELECT b.id FROM platform.role_bundle_versions b WHERE b.role = a.coarse AND b.status = 'published' ORDER BY b.version DESC LIMIT 1)
  FROM a490_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE
  WHERE id IN (SELECT pg_temp.a490_id(300 + n) FROM a490_actors WHERE sysadmin);
CREATE TEMP TABLE a490_claims AS SELECT n, (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a490_id(100 + n),
  'claims', jsonb_build_object('sub', pg_temp.a490_id(100 + n), 'role', 'authenticated'))) -> 'claims')::TEXT AS claims FROM a490_actors;
CREATE FUNCTION pg_temp.a490_claims_of(p_actor INTEGER) RETURNS TEXT LANGUAGE SQL STABLE AS $$
  SELECT claims FROM a490_claims WHERE n = p_actor
$$;

-- One request. The subtransaction is always rolled back after reading the answer (so a read-only request cannot leak
-- into the next one) unless p_keep, for the writes the suite needs to keep.
CREATE FUNCTION pg_temp.a490_request(p_claims TEXT, p_view TEXT, p_sql TEXT, p_keep BOOLEAN DEFAULT FALSE) RETURNS JSONB
LANGUAGE plpgsql AS $$
DECLARE result JSONB; v_state TEXT; v_message TEXT; v_detail TEXT;
BEGIN
  BEGIN
    PERFORM set_config('request.headers', CASE WHEN p_view IS NULL THEN '{}' ELSE jsonb_build_object('x-evo-view-as', p_view)::TEXT END, TRUE);
    PERFORM set_config('request.jwt.claims', p_claims, TRUE);
    EXECUTE format('SET LOCAL ROLE %I', p_claims::JSONB ->> 'role');
    PERFORM public.evo_pre_request();
    EXECUTE p_sql INTO result;
    IF p_keep THEN
      RESET ROLE;
      RETURN result;
    END IF;
    RAISE EXCEPTION 'a490_done' USING DETAIL = COALESCE(result, 'null'::JSONB)::TEXT;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT, v_detail = PG_EXCEPTION_DETAIL;
    IF v_message = 'a490_done' THEN RETURN v_detail::JSONB; END IF;
    RETURN jsonb_build_object('error', v_state, 'message', v_message);
  END;
END
$$;

CREATE FUNCTION pg_temp.a490_who(p_actor INTEGER, p_view TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a490_request(pg_temp.a490_claims_of(p_actor), p_view,
    'SELECT jsonb_build_object(''snapshot'', platform.staff_access_snapshot(), ''state'', platform.view_as_state_v1(), '
    || '''readOnly'', current_setting(''transaction_read_only''), ''claims'', auth.jwt())')
$$;
CREATE FUNCTION pg_temp.a490_write(p_actor INTEGER, p_view TEXT) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT COALESCE(pg_temp.a490_request(pg_temp.a490_claims_of(p_actor), p_view, format(
    'SELECT to_jsonb(platform.mark_all_staff_notifications_read(%L))', pg_temp.a490_id(1))) ->> 'error', 'written')
$$;
CREATE FUNCTION pg_temp.a490_start(p_actor INTEGER, p_target INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a490_request(pg_temp.a490_claims_of(p_actor), NULL,
    format('SELECT platform.start_view_as_v1(%L)', pg_temp.a490_id(300 + p_target)), TRUE)
$$;
GRANT EXECUTE ON FUNCTION pg_temp.a490_id(INTEGER) TO authenticated, service_role, anon;

SELECT pg_temp.a490_assert((SELECT bool_or(option = 'pgrst.db_pre_request=public.evo_pre_request')
  FROM pg_db_role_setting s JOIN pg_roles r ON r.oid = s.setrole, LATERAL unnest(s.setconfig) AS option
  WHERE r.rolname = 'authenticator'), 'PostgREST runs the hook before every request');

-- Without the header nothing changes.
SELECT pg_temp.a490_assert(x.v #>> '{snapshot,membershipId}' = pg_temp.a490_id(301)::TEXT AND x.v ->> 'readOnly' = 'off'
  AND x.v #> '{state,viewing}' = 'null'::JSONB
  AND (SELECT string_agg(person ->> 'name', ', ') FROM jsonb_array_elements(x.v #> '{state,people}') AS person)
    = 'A490 Actor 2, A490 Actor 3',
  'a normal admin request is untouched and lists who can be viewed (not self, not blocked, not another organization): ' || x.v::TEXT)
  FROM (SELECT pg_temp.a490_who(1, NULL) AS v) x;
SELECT pg_temp.a490_assert(pg_temp.a490_write(1, NULL) = 'written' AND pg_temp.a490_write(2, NULL) = 'written', 'normal writes work');

-- Who may start, and whom.
SELECT pg_temp.a490_assert(pg_temp.a490_start(2, 1) ->> 'message' = 'view_as_denied', 'a salesperson cannot view anyone');
SELECT pg_temp.a490_assert(pg_temp.a490_start(1, 1) ->> 'message' = 'view_as_target_unavailable', 'not yourself');
SELECT pg_temp.a490_assert(pg_temp.a490_start(1, 4) ->> 'message' = 'view_as_target_unavailable', 'not a blocked colleague');
SELECT pg_temp.a490_assert(pg_temp.a490_start(1, 5) ->> 'message' = 'view_as_target_unavailable', 'not another organization');
SELECT pg_temp.a490_assert(x.v ->> 'displayName' = 'A490 Actor 2', 'the admin starts viewing the salesperson: ' || x.v::TEXT)
  FROM (SELECT pg_temp.a490_start(1, 2) AS v) x;
SELECT pg_temp.a490_assert(count(*) = 1 AND bool_and(actor_profile_id = pg_temp.a490_id(201) AND actor_kind = 'user'
  AND resource_id = pg_temp.a490_id(302)), 'one journal row: who viewed whom')
  FROM platform.audit_events WHERE organization_id = pg_temp.a490_id(1) AND action = 'staff.viewas.start';

-- Viewing: the salesperson's identity and claims, read-only.
SELECT pg_temp.a490_assert(x.v #>> '{snapshot,membershipId}' = pg_temp.a490_id(302)::TEXT
  AND x.v #>> '{snapshot,systemRole}' = 'staff' AND x.v ->> 'readOnly' = 'on'
  AND x.v #>> '{state,viewing,authUserId}' = pg_temp.a490_id(102)::TEXT AND x.v #>> '{state,viewing,email}' = 'a490-2@example.invalid'
  AND jsonb_array_length(x.v #> '{state,people}') = 2
  AND (x.v -> 'claims') @> (pg_temp.a490_claims_of(2)::JSONB - 'sub') AND x.v #>> '{claims,sub}' = pg_temp.a490_id(102)::TEXT,
  'viewing gives exactly the salesperson''s own sign-in claims: ' || x.v::TEXT)
  FROM (SELECT pg_temp.a490_who(1, pg_temp.a490_id(302)::TEXT) AS v) x;
SELECT pg_temp.a490_assert(pg_temp.a490_write(1, pg_temp.a490_id(302)::TEXT) = '25006', 'nothing can be written while viewing');
SELECT pg_temp.a490_assert(pg_temp.a490_request(pg_temp.a490_claims_of(1), pg_temp.a490_id(302)::TEXT,
  format('SELECT platform.start_view_as_v1(%L)', pg_temp.a490_id(303))) ->> 'message' = 'view_as_denied', 'no nested view');
SELECT pg_temp.a490_assert(x.v #>> '{snapshot,membershipId}' = pg_temp.a490_id(302)::TEXT, 'running the hook twice is harmless')
  FROM (SELECT pg_temp.a490_request(pg_temp.a490_claims_of(1), pg_temp.a490_id(302)::TEXT,
    'SELECT jsonb_build_object(''again'', public.evo_pre_request(), ''snapshot'', platform.staff_access_snapshot())') AS v) x;

-- A header without a matching live view: no identity swap, and still nothing can be written.
SELECT pg_temp.a490_assert(x.v #>> '{snapshot,membershipId}' = pg_temp.a490_id(301)::TEXT AND x.v ->> 'readOnly' = 'on'
  AND x.v #> '{state,viewing}' = 'null'::JSONB, 'another person than granted: own identity, read-only: ' || x.v::TEXT)
  FROM (SELECT pg_temp.a490_who(1, pg_temp.a490_id(303)::TEXT) AS v) x;
SELECT pg_temp.a490_assert(x.v ->> 'readOnly' = 'on' AND x.v #> '{state,viewing}' = 'null'::JSONB, 'another admin has no grant of their own')
  FROM (SELECT pg_temp.a490_who(3, pg_temp.a490_id(302)::TEXT) AS v) x;
UPDATE platform_private.view_as_grants SET expires_at = clock_timestamp() - INTERVAL '1 second';
SELECT pg_temp.a490_assert(x.v #>> '{snapshot,membershipId}' = pg_temp.a490_id(301)::TEXT AND x.v ->> 'readOnly' = 'on',
  'an expired view shows nothing of the other person and writes nothing: ' || x.v::TEXT)
  FROM (SELECT pg_temp.a490_who(1, pg_temp.a490_id(302)::TEXT) AS v) x;

-- Reads that also write (reminders, first-open settings rows) still answer while viewing, without writing.
SELECT pg_temp.a490_assert(pg_temp.a490_start(1, 2) ->> 'displayName' = 'A490 Actor 2', 'view again after it expired');
SELECT pg_temp.a490_assert(x.v ->> 'access' = 'true', 'the bell reads while viewing: ' || x.v::TEXT)
  FROM (SELECT pg_temp.a490_request(pg_temp.a490_claims_of(1), pg_temp.a490_id(302)::TEXT,
    'SELECT platform.staff_notifications_state_v1()') AS v) x;
SELECT pg_temp.a490_assert(pg_temp.a490_start(1, 3) ->> 'displayName' = 'A490 Actor 3', 'another admin can be viewed');
SELECT pg_temp.a490_assert(x.v ->> 'error' IS NULL, 'the agent list reads while viewing: ' || x.v::TEXT)
  FROM (SELECT pg_temp.a490_request(pg_temp.a490_claims_of(1), pg_temp.a490_id(303)::TEXT,
    format('SELECT to_jsonb(platform.ai_agents_list_v1(%L))', pg_temp.a490_id(1))) AS v) x;
SELECT pg_temp.a490_assert(x.v ->> 'error' IS NULL, 'telephony settings read while viewing: ' || x.v::TEXT)
  FROM (SELECT pg_temp.a490_request(pg_temp.a490_claims_of(1), pg_temp.a490_id(303)::TEXT,
    format('SELECT to_jsonb(platform.telephony_manage_overview_v1(%L))', pg_temp.a490_id(1))) AS v) x;
SELECT pg_temp.a490_assert((SELECT count(*) FROM platform_private.view_as_grants) = 2, 'one view per pair, both live');

-- The shared permission check locks rows for writers; under the view (read-only) it must answer, not fail on the lock.
DO $$
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claims', pg_temp.a490_claims_of(3), TRUE);
    SET LOCAL transaction_read_only = on;
    PERFORM platform_private.require_domain_actor(pg_temp.a490_id(1), 'catalog.read');
    RAISE EXCEPTION 'a490_done';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'a490_done' THEN RAISE; END IF;
  END;
END $$;

-- Everyone else: the header gives nothing.
SELECT pg_temp.a490_assert(x.v #>> '{snapshot,membershipId}' = pg_temp.a490_id(302)::TEXT AND x.v ->> 'readOnly' = 'off'
  AND x.v -> 'state' = 'null'::JSONB,
  'a salesperson sending the header keeps their own identity: ' || x.v::TEXT)
  FROM (SELECT pg_temp.a490_who(2, pg_temp.a490_id(301)::TEXT) AS v) x;
SELECT pg_temp.a490_assert(pg_temp.a490_request('{"role":"anon"}', pg_temp.a490_id(301)::TEXT,
  'SELECT to_jsonb(current_setting(''transaction_read_only''))') = '"off"'::JSONB, 'anonymous requests ignore it');
SELECT pg_temp.a490_assert(pg_temp.a490_request('{"role":"service_role"}', 'anything',
  'SELECT to_jsonb(current_setting(''transaction_read_only''))') = '"on"'::JSONB, 'service writes from a view are refused');

SELECT pg_temp.a490_assert(
  has_function_privilege('anon', 'public.evo_pre_request()', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.evo_pre_request()', 'EXECUTE')
  AND has_function_privilege('service_role', 'public.evo_pre_request()', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'platform.start_view_as_v1(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'platform.start_view_as_v1(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'platform.view_as_state_v1()', 'EXECUTE')
  AND NOT has_table_privilege('authenticated', 'platform_private.view_as_grants', 'SELECT')
  AND NOT has_function_privilege('authenticated', 'platform_private.view_as_admin(jsonb)', 'EXECUTE'), 'rights');

SELECT 'A490_VIEW_AS_SUITE_PASSED' AS a490_suite_marker;
ROLLBACK;
