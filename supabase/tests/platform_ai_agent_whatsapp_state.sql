\set ON_ERROR_STOP on
-- Boundary suite for migration 477 «ИИ-агенты видят настоящее состояние WhatsApp». Runs right after 477, matched by
-- name, in one transaction that is rolled back; synthetic organization and admin, nothing is sent. Proves: under the
-- Wazzup path an agent reads `receive_only` whatever the old WAHA session says; on the WAHA path and with no path set
-- the state still follows the WAHA session health (connected / disconnected / unknown).
BEGIN;
SET LOCAL TIME ZONE 'UTC';
\echo A477_AI_AGENT_WHATSAPP_STATE_SUITE_START

CREATE FUNCTION pg_temp.a477_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('47800000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a477_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A477: %', message; END IF;
END
$$;
-- The tool runs as service_role, which needs the temp helper it is called with.
GRANT EXECUTE ON FUNCTION pg_temp.a477_id(INTEGER) TO service_role;
CREATE FUNCTION pg_temp.a477_settings() RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE r JSONB;
BEGIN
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', TRUE);
  SET LOCAL ROLE service_role;
  r := platform.ai_agent_tool_get_my_settings_v1(pg_temp.a477_id(1), 'sales', '{}'::JSONB);
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', TRUE);
  RETURN r ->> 'whatsapp_state';
END
$$;
CREATE FUNCTION pg_temp.a477_health(p_status TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM platform.waha_session_health WHERE organization_id = pg_temp.a477_id(1);
  IF p_status IS NOT NULL THEN
    INSERT INTO platform.waha_session_health(organization_id, waha_session_name, status, observed_at)
    VALUES (pg_temp.a477_id(1), 'crm_primary', p_status, clock_timestamp());
  END IF;
END
$$;
CREATE FUNCTION pg_temp.a477_transport(p_transport TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM platform_private.whatsapp_transport_state WHERE organization_id = pg_temp.a477_id(1);
  IF p_transport IS NOT NULL THEN
    INSERT INTO platform_private.whatsapp_transport_state(organization_id, active_transport)
    VALUES (pg_temp.a477_id(1), p_transport);
  END IF;
END
$$;

-- Fixture: an organization with one system admin, so the seven agents are seeded on the first tool call.
INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.a477_id(1), 'A477 Fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES (pg_temp.a477_id(101), 'a477@example.invalid', '{}'::JSONB);
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  VALUES (pg_temp.a477_id(201), pg_temp.a477_id(101), 'A477 Admin', 'active', 1);
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  VALUES (pg_temp.a477_id(301), pg_temp.a477_id(1), pg_temp.a477_id(201), 'active', 'admin',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1));
UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE id = pg_temp.a477_id(301);

-- 1. No path set: the WAHA session health as before.
SELECT pg_temp.a477_assert(pg_temp.a477_settings() = 'unknown', 'no path, no health');
SELECT pg_temp.a477_health('WORKING');
SELECT pg_temp.a477_assert(pg_temp.a477_settings() = 'connected', 'no path, working session');
SELECT pg_temp.a477_health('STOPPED');
SELECT pg_temp.a477_assert(pg_temp.a477_settings() = 'disconnected', 'no path, stopped session');

-- 2. Wazzup: reading only, whatever the old session says.
SELECT pg_temp.a477_transport('wazzup');
SELECT pg_temp.a477_assert(pg_temp.a477_settings() = 'receive_only', 'wazzup with a stopped session');
SELECT pg_temp.a477_health('WORKING');
SELECT pg_temp.a477_assert(pg_temp.a477_settings() = 'receive_only', 'wazzup with a working session');
SELECT pg_temp.a477_health(NULL);
SELECT pg_temp.a477_assert(pg_temp.a477_settings() = 'receive_only', 'wazzup without a session');

-- 3. Back on WAHA: the session health again.
SELECT pg_temp.a477_transport('waha');
SELECT pg_temp.a477_health('WORKING');
SELECT pg_temp.a477_assert(pg_temp.a477_settings() = 'connected', 'waha with a working session');

\echo A477_AI_AGENT_WHATSAPP_STATE_SUITE_PASSED
ROLLBACK;
