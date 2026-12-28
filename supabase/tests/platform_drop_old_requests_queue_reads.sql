\set ON_ERROR_STOP on
-- Suite of «platform_drop_old_requests_queue_reads»: the earlier versions of the «Заявки» read are gone (28.12.2026).
-- Runs right after its migration on the real chain inside one rolled-back transaction. Proven: nothing from v1 to v4 is left
-- under any signature, and a signed-in Admin who calls one is told the function does not exist; the Admin still reads the
-- queue through v5, and a signed-in person without a membership is still refused. Synthetic data only.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

DO $rqo_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$rqo_auth_role$;

CREATE FUNCTION pg_temp.rqo_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('49000000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.rqo_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'RQO: %', message; END IF;
END
$$;
-- One expression as a signed-in person (100 + n): {ok: value} or {error, message}.
CREATE FUNCTION pg_temp.rqo_call(p_who INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; v_state TEXT; v_message TEXT;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claims', (platform_private.custom_access_token_hook(jsonb_build_object(
      'user_id', pg_temp.rqo_id(100 + p_who),
      'claims', jsonb_build_object('sub', pg_temp.rqo_id(100 + p_who), 'role', 'authenticated'))) -> 'claims')::TEXT, TRUE);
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

SELECT 'REQUESTS_QUEUE_OLD_READS_SUITE_START' AS rqo_suite_marker;

-- ---------------------------------------------------------------------------
-- Fixture: 1 Admin (system), 2 a signed-in user without a membership, 711 a website lead with no owner.
-- ---------------------------------------------------------------------------
INSERT INTO platform.organizations(id, name) VALUES (pg_temp.rqo_id(1), 'RQO Fictional organization');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.rqo_id(100 + n), 'rqo-' || n || '@example.invalid', '{}'::JSONB FROM unnest(ARRAY[1, 2]) AS n;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  VALUES (pg_temp.rqo_id(201), pg_temp.rqo_id(101), 'RQO Admin', 'active', 1);
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  VALUES (pg_temp.rqo_id(301), pg_temp.rqo_id(1), pg_temp.rqo_id(201), 'active', 'admin', (SELECT id FROM platform.role_bundle_versions
    WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1), TRUE);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.rqo_id(401), pg_temp.rqo_id(1), 'organization', pg_temp.rqo_id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  VALUES (pg_temp.rqo_id(1), pg_temp.rqo_id(301), pg_temp.rqo_id(401), 1, 1, TRUE, 'system', 'RQO synthetic scope', pg_temp.rqo_id(601));
SET LOCAL session_replication_role = replica;
INSERT INTO platform.clients(id, organization_id, display_name, normalized_name, email)
  VALUES (pg_temp.rqo_id(1711), pg_temp.rqo_id(1), 'RQO Client', platform_private.normalize_person_name('RQO Client'), 'rqo-client@example.invalid');
INSERT INTO platform.leads(id, organization_id, client_id, stage_key, source_key, lifecycle_state, created_at, updated_at)
  VALUES (pg_temp.rqo_id(711), pg_temp.rqo_id(1), pg_temp.rqo_id(1711), 'new', 'website', 'open', '2026-12-23 09:00+06', '2026-12-23 09:00+06');
SET LOCAL session_replication_role = origin;

-- ---------------------------------------------------------------------------
-- 1. Nothing from v1 to v4 is left, and a call by the Admin says so.
-- ---------------------------------------------------------------------------
SELECT pg_temp.rqo_assert(ARRAY(SELECT p.oid::REGPROCEDURE::TEXT FROM pg_catalog.pg_proc AS p WHERE p.proname LIKE 'staff\_requests\_queue\_v%')
    = ARRAY['platform.staff_requests_queue_v5(uuid,text,text,integer,jsonb,integer)'], 'v5 is not the only read of the queue');
SELECT pg_temp.rqo_assert(bool_and(pg_temp.rqo_call(1, c.call) ->> 'error' = '42883'), 'an earlier read still answers: ' || string_agg(c.call, '; '))
  FROM (SELECT format(f.call, pg_temp.rqo_id(1)) AS call FROM (VALUES
    ('platform.staff_requests_queue_v1(%L::UUID, ''all'', ''all'', ''all'', 50, NULL::JSONB)'),
    ('platform.staff_requests_queue_v2(%L::UUID, ''all'', ''waiting'', 50, NULL::JSONB)'),
    ('platform.staff_requests_queue_v3(%L::UUID, ''all'', ''waiting'', 50, NULL::JSONB)'),
    ('platform.staff_requests_queue_v4(%L::UUID, ''all'', ''waiting'', 50, NULL::JSONB, 0)')) AS f(call)) AS c;

-- ---------------------------------------------------------------------------
-- 2. The read the app uses is untouched.
-- ---------------------------------------------------------------------------
SELECT pg_temp.rqo_call(1, format('platform.staff_requests_queue_v5(%L::UUID, ''website'', ''waiting'', 50, NULL, 0)', pg_temp.rqo_id(1))) AS rqo_queue \gset
SELECT pg_temp.rqo_assert(:'rqo_queue'::JSONB #>> '{ok,version}' = '5' AND :'rqo_queue'::JSONB #>> '{ok,counts,website}' = '1'
    AND :'rqo_queue'::JSONB #>> '{ok,rows,0,id}' = pg_temp.rqo_id(711)::TEXT, 'the Admin does not read the waiting request: ' || :'rqo_queue');
SELECT pg_temp.rqo_assert(pg_temp.rqo_call(2, format('platform.staff_requests_queue_v5(%L::UUID, ''all'', ''waiting'', 50, NULL, 0)',
    pg_temp.rqo_id(1))) ->> 'error' = '42501', 'v5 answered a person without a membership');

SELECT 'REQUESTS_QUEUE_OLD_READS_SUITE_PASSED' AS rqo_suite_marker;

ROLLBACK;
