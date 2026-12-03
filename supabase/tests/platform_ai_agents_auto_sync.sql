\set ON_ERROR_STOP on
-- Boundary suite for the auto-sync migration (`*_platform_ai_agents_auto_sync.sql`, 03.12.2026, docs/PLAN_CHANGES.md
-- «ИИ-агенты: автосинхронизация с Claude»). Runs on the real chain right after it, inside one transaction that is rolled
-- back, with synthetic organizations only. No Claude / Anthropic call, no real person, no production action.
--
-- Proves:
--  1. posture: the three functions are definer with an empty search_path, executable by service_role only (staff and
--     anon get 42501); the five columns exist; the CHECKs keep the lock pair together and the attempt hash well-formed;
--  2. states: one call returns the seven agents with what the config hash is computed from and the auto-sync state;
--  3. manual lock: claimed → busy for anybody else → released by its token only (a wrong token changes nothing) →
--     free again; an expired lock is taken over and the late owner's release changes nothing;
--  4. auto lock: a disabled agent, an already sent config hash and an attempt in backoff are skipped under the row lock;
--     a failure of the same attempt counts up and sets the pause, a new attempt starts at one, success resets it;
--     the manual lock ignores the auto pause;
--  5. bad input (TTL out of range, half of the hashes, malformed hashes or outcome, unknown agent) is refused.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo A387_AI_AGENTS_AUTO_SYNC_SUITE_START

CREATE FUNCTION pg_temp.a387_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('38700000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a387_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A387: %', message; END IF;
END
$$;
-- The JSONB result of a statement run as a role with the given JWT claims, or {"error": SQLSTATE, "message": ...}.
CREATE FUNCTION pg_temp.a387_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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
CREATE FUNCTION pg_temp.a387_svc(p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a387_call('service_role', '{"role":"service_role"}', p_sql)
$$;
-- An auto claim (both hashes given) passes the pause of this failure: 1800 s unless said otherwise.
CREATE FUNCTION pg_temp.a387_claim(p_key TEXT, p_ttl INTEGER DEFAULT 600, p_config TEXT DEFAULT NULL, p_attempt TEXT DEFAULT NULL,
  p_org INTEGER DEFAULT 1, p_pause INTEGER DEFAULT NULL) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a387_svc(format('SELECT platform.ai_agent_runtime_sync_claim_v1(%L, %L, %s, %L, %L, %s)',
    pg_temp.a387_id(p_org), p_key, COALESCE(p_ttl::TEXT, 'NULL'), p_config, p_attempt,
    COALESCE(COALESCE(p_pause, CASE WHEN p_config IS NOT NULL OR p_attempt IS NOT NULL THEN 1800 END)::TEXT, 'NULL')))
$$;
CREATE FUNCTION pg_temp.a387_release(p_key TEXT, p_token TEXT, p_outcome JSONB DEFAULT NULL, p_org INTEGER DEFAULT 1)
RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a387_svc(format('SELECT platform.ai_agent_runtime_sync_release_v1(%L, %L, %L, %L)',
    pg_temp.a387_id(p_org), p_key, p_token, p_outcome))
$$;
CREATE FUNCTION pg_temp.a387_row(p_key TEXT, p_org INTEGER DEFAULT 1) RETURNS platform_private.ai_agents LANGUAGE SQL AS $$
  SELECT * FROM platform_private.ai_agents WHERE organization_id = pg_temp.a387_id(p_org) AND key = p_key
$$;
GRANT EXECUTE ON FUNCTION pg_temp.a387_id(INTEGER) TO service_role, authenticated, anon;

INSERT INTO platform.organizations(id, name, status) VALUES
  (pg_temp.a387_id(1), 'A387 Fictional organization', 'active'),
  (pg_temp.a387_id(2), 'A387 Other fictional organization', 'active');

-- ---------------------------------------------------------------------------
-- 1. Posture.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a387_assert(
  (SELECT count(*) = 3 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'platform' AND p.proname IN ('ai_agent_runtime_sync_states_v1', 'ai_agent_runtime_sync_claim_v1', 'ai_agent_runtime_sync_release_v1')
      AND p.prosecdef AND p.proconfig = ARRAY['search_path=""']::TEXT[] AND has_function_privilege('service_role', p.oid, 'EXECUTE')
      AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE') AND NOT has_function_privilege('anon', p.oid, 'EXECUTE'))
  AND (SELECT count(*) = 5 FROM information_schema.columns c WHERE c.table_schema = 'platform_private' AND c.table_name = 'ai_agents'
      AND c.column_name IN ('sync_lock_token', 'sync_lock_until', 'auto_sync_attempt_hash', 'auto_sync_failures', 'auto_sync_next_at')),
  'posture: three service-only definer functions with an empty search_path, five new columns');
SELECT pg_temp.a387_assert(
  pg_temp.a387_call('authenticated', '{"role":"authenticated"}',
    format('SELECT platform.ai_agent_runtime_sync_states_v1(%L)', pg_temp.a387_id(1))) ->> 'error' = '42501'
  AND pg_temp.a387_call('anon', '{"role":"anon"}',
    format('SELECT platform.ai_agent_runtime_sync_claim_v1(%L, ''sales'', 600)', pg_temp.a387_id(1))) ->> 'error' = '42501'
  AND pg_temp.a387_call('authenticated', '{"role":"authenticated"}',
    format('SELECT platform.ai_agent_runtime_sync_release_v1(%L, ''sales'', %L)', pg_temp.a387_id(1), pg_temp.a387_id(9))) ->> 'error' = '42501',
  'staff and anon cannot read the states, take or release a lock');

-- ---------------------------------------------------------------------------
-- 2. States.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a387_svc(format('SELECT platform.ai_agent_runtime_sync_states_v1(%L)', pg_temp.a387_id(1))) AS a387_states \gset
SELECT pg_temp.a387_assert(jsonb_array_length((:'a387_states'::JSONB) -> 'agents') = 7
  AND (SELECT bool_and(a ? 'instructionsOverride' AND a ? 'schedulePromptOverride' AND a ? 'configHash' AND a ? 'syncError'
      AND (a ->> 'locked')::BOOLEAN = FALSE AND (a -> 'autoSync' ->> 'failures')::INTEGER = 0)
    FROM jsonb_array_elements((:'a387_states'::JSONB) -> 'agents') a),
  'states: seven agents with the hash inputs, no lock and no failures yet');

-- ---------------------------------------------------------------------------
-- 3. Manual lock.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a387_claim('sales') AS a387_m1 \gset
SELECT pg_temp.a387_assert((:'a387_m1'::JSONB) ->> 'status' = 'claimed' AND ((:'a387_m1'::JSONB) ->> 'failures')::INTEGER = 0
  AND (pg_temp.a387_row('sales')).sync_lock_token = ((:'a387_m1'::JSONB) ->> 'claimToken')::UUID
  AND (pg_temp.a387_row('sales')).sync_lock_until BETWEEN clock_timestamp() + INTERVAL '9 minutes 50 seconds' AND clock_timestamp() + INTERVAL '10 minutes 5 seconds',
  'manual claim: token and a ten-minute lock');
SELECT pg_temp.a387_assert(pg_temp.a387_claim('sales') ->> 'status' = 'busy'
  AND (pg_temp.a387_claim('sales') ->> 'retryAfterSeconds')::INTEGER BETWEEN 590 AND 600
  AND pg_temp.a387_claim('sales', 600, repeat('a', 64), repeat('b', 64)) ->> 'status' = 'busy'
  AND pg_temp.a387_claim('director') ->> 'status' = 'claimed'
  AND pg_temp.a387_claim('sales', 600, NULL, NULL, 2) ->> 'status' = 'claimed',
  'a held lock is busy for a manual and an auto claim; another agent and another organization are independent');
SELECT pg_temp.a387_assert(pg_temp.a387_release('sales', pg_temp.a387_id(77)::TEXT) = '{"released":false}'::JSONB
  AND (pg_temp.a387_row('sales')).sync_lock_token IS NOT NULL
  AND pg_temp.a387_release('sales', (:'a387_m1'::JSONB) ->> 'claimToken') = '{"released":true}'::JSONB
  AND (pg_temp.a387_row('sales')).sync_lock_token IS NULL AND (pg_temp.a387_row('sales')).sync_lock_until IS NULL
  AND (pg_temp.a387_row('sales')).auto_sync_failures = 0,
  'release by the token only; a manual release leaves the auto pause alone');
-- Expired lock: taken over; the late owner's release changes nothing.
SELECT pg_temp.a387_claim('curator-cn') AS a387_old \gset
UPDATE platform_private.ai_agents SET sync_lock_until = clock_timestamp() - INTERVAL '1 second'
  WHERE organization_id = pg_temp.a387_id(1) AND key = 'curator-cn';
SELECT pg_temp.a387_claim('curator-cn') AS a387_new \gset
SELECT pg_temp.a387_assert((:'a387_new'::JSONB) ->> 'status' = 'claimed'
  AND pg_temp.a387_release('curator-cn', (:'a387_old'::JSONB) ->> 'claimToken') = '{"released":false}'::JSONB
  AND (pg_temp.a387_row('curator-cn')).sync_lock_token = ((:'a387_new'::JSONB) ->> 'claimToken')::UUID,
  'an expired lock is taken over and the late owner cannot release the new one');

-- ---------------------------------------------------------------------------
-- 4. Auto lock: skips, pause, reset.
-- ---------------------------------------------------------------------------
UPDATE platform_private.ai_agents SET enabled = FALSE WHERE organization_id = pg_temp.a387_id(1) AND key = 'curator-my';
UPDATE platform_private.ai_agents SET enabled = TRUE, sync_status = 'ok', synced_config_hash = repeat('c', 64)
  WHERE organization_id = pg_temp.a387_id(1) AND key IN ('curator-ae', 'curator-tr');
SELECT pg_temp.a387_assert(
  pg_temp.a387_claim('curator-my', 600, repeat('a', 64), repeat('b', 64)) = '{"status":"skipped","reason":"disabled"}'::JSONB
  AND (pg_temp.a387_row('curator-my')).sync_lock_token IS NULL
  AND pg_temp.a387_claim('curator-ae', 600, repeat('c', 64), repeat('b', 64)) = '{"status":"skipped","reason":"in_sync"}'::JSONB
  AND pg_temp.a387_claim('curator-my', 600) ->> 'status' = 'claimed',
  'auto: a disabled agent and an already sent hash are skipped without a lock; the manual claim still takes a disabled agent');
SELECT pg_temp.a387_claim('curator-tr', 600, repeat('d', 64), repeat('e', 64)) AS a387_a1 \gset
-- Taking the auto lock already records the failure of this attempt with the pause (a killed process leaves it in place).
SELECT pg_temp.a387_assert((:'a387_a1'::JSONB) ->> 'status' = 'claimed' AND ((:'a387_a1'::JSONB) ->> 'failures')::INTEGER = 0
  AND (pg_temp.a387_row('curator-tr')).auto_sync_failures = 1
  AND (pg_temp.a387_row('curator-tr')).auto_sync_attempt_hash = repeat('e', 64)
  AND (pg_temp.a387_row('curator-tr')).auto_sync_next_at BETWEEN clock_timestamp() + INTERVAL '29 minutes 50 seconds' AND clock_timestamp() + INTERVAL '30 minutes 5 seconds',
  'the auto claim records the failure in advance, the pause not shorter than the given one');
SELECT pg_temp.a387_assert((:'a387_a1'::JSONB) ->> 'status' = 'claimed'
  AND pg_temp.a387_release('curator-tr', (:'a387_a1'::JSONB) ->> 'claimToken',
    jsonb_build_object('attemptHash', repeat('e', 64), 'ok', FALSE, 'retryAfterSeconds', 600)) = '{"released":true}'::JSONB
  AND (pg_temp.a387_row('curator-tr')).auto_sync_failures = 1
  AND (pg_temp.a387_row('curator-tr')).auto_sync_attempt_hash = repeat('e', 64)
  AND (pg_temp.a387_row('curator-tr')).auto_sync_next_at BETWEEN clock_timestamp() + INTERVAL '9 minutes 50 seconds' AND clock_timestamp() + INTERVAL '10 minutes 5 seconds'
  AND (pg_temp.a387_row('curator-tr')).sync_lock_token IS NULL,
  'a failed auto attempt: still one failure, the pause now ten minutes from the release, the lock released');
SELECT pg_temp.a387_assert(
  pg_temp.a387_claim('curator-tr', 600, repeat('d', 64), repeat('e', 64)) ->> 'reason' = 'backoff'
  AND (pg_temp.a387_claim('curator-tr', 600, repeat('d', 64), repeat('e', 64)) ->> 'retryAfterSeconds')::INTEGER BETWEEN 590 AND 600,
  'the same attempt waits for the pause');
-- The pause is over: the same attempt fails again and counts up; the claim reports the previous failures.
UPDATE platform_private.ai_agents SET auto_sync_next_at = clock_timestamp() - INTERVAL '1 second'
  WHERE organization_id = pg_temp.a387_id(1) AND key = 'curator-tr';
SELECT pg_temp.a387_claim('curator-tr', 600, repeat('d', 64), repeat('e', 64)) AS a387_a2 \gset
SELECT pg_temp.a387_assert(((:'a387_a2'::JSONB) ->> 'failures')::INTEGER = 1
  AND pg_temp.a387_release('curator-tr', (:'a387_a2'::JSONB) ->> 'claimToken',
    jsonb_build_object('attemptHash', repeat('e', 64), 'ok', FALSE, 'retryAfterSeconds', 1800)) ->> 'released' = 'true'
  AND (pg_temp.a387_row('curator-tr')).auto_sync_failures = 2,
  'the same attempt fails again: the claim counted the second failure, the release keeps it');
-- A new attempt (new config or new key) is not paused, starts at failure one; the manual claim ignores the pause.
SELECT pg_temp.a387_claim('curator-tr', 600, repeat('d', 64), repeat('f', 64)) AS a387_a3 \gset
SELECT pg_temp.a387_assert(((:'a387_a3'::JSONB) ->> 'failures')::INTEGER = 0
  AND pg_temp.a387_release('curator-tr', (:'a387_a3'::JSONB) ->> 'claimToken',
    jsonb_build_object('attemptHash', repeat('f', 64), 'ok', FALSE, 'retryAfterSeconds', 600)) ->> 'released' = 'true'
  AND (pg_temp.a387_row('curator-tr')).auto_sync_failures = 1,
  'a new attempt is not paused and starts again at one failure');
SELECT pg_temp.a387_claim('curator-tr') AS a387_m2 \gset
SELECT pg_temp.a387_assert((:'a387_m2'::JSONB) ->> 'status' = 'claimed'
  AND pg_temp.a387_release('curator-tr', (:'a387_m2'::JSONB) ->> 'claimToken') ->> 'released' = 'true',
  'the manual claim is not stopped by the auto pause');
SELECT pg_temp.a387_claim('curator-tr', 600, repeat('d', 64), repeat('9', 64)) AS a387_a4 \gset
SELECT pg_temp.a387_assert(pg_temp.a387_release('curator-tr', (:'a387_a4'::JSONB) ->> 'claimToken',
    jsonb_build_object('attemptHash', repeat('9', 64), 'ok', TRUE, 'retryAfterSeconds', 0)) ->> 'released' = 'true'
  AND (pg_temp.a387_row('curator-tr')).auto_sync_failures = 0 AND (pg_temp.a387_row('curator-tr')).auto_sync_next_at IS NULL,
  'success resets the pause');
SELECT pg_temp.a387_svc(format('SELECT platform.ai_agent_runtime_sync_states_v1(%L)', pg_temp.a387_id(1))) AS a387_states2 \gset
SELECT pg_temp.a387_assert((SELECT (a ->> 'locked')::BOOLEAN FROM jsonb_array_elements((:'a387_states2'::JSONB) -> 'agents') a WHERE a ->> 'key' = 'director')
  AND (SELECT a -> 'autoSync' ->> 'attemptHash' = repeat('9', 64) FROM jsonb_array_elements((:'a387_states2'::JSONB) -> 'agents') a WHERE a ->> 'key' = 'curator-tr'),
  'states show a held lock and the last attempt');

-- ---------------------------------------------------------------------------
-- 5. Bad input.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a387_assert(
  pg_temp.a387_claim('sales', 10) ->> 'error' = '22023'
  AND pg_temp.a387_claim('sales', 7200) ->> 'error' = '22023'
  AND pg_temp.a387_claim('sales', NULL) ->> 'error' = '22023'
  AND pg_temp.a387_claim('sales', 600, repeat('a', 64), NULL) ->> 'error' = '22023'
  AND pg_temp.a387_claim('sales', 600, 'nothex', repeat('b', 64)) ->> 'error' = '22023'
  AND pg_temp.a387_claim('nobody') ->> 'error' = 'P0002'
  AND pg_temp.a387_claim('sales', 600, repeat('a', 64), repeat('b', 64), 1, 999999) ->> 'error' = '22023'
  AND pg_temp.a387_svc(format('SELECT platform.ai_agent_runtime_sync_claim_v1(%L, ''sales'', 600, NULL, NULL, 60)', pg_temp.a387_id(1))) ->> 'error' = '22023'
  AND pg_temp.a387_release('sales', pg_temp.a387_id(5)::TEXT, '{"attemptHash":"x","ok":true,"retryAfterSeconds":0}'::JSONB) ->> 'error' = '22023'
  AND pg_temp.a387_release('sales', pg_temp.a387_id(5)::TEXT, jsonb_build_object('attemptHash', repeat('a', 64), 'ok', TRUE, 'retryAfterSeconds', 0, 'extra', 1)) ->> 'error' = '22023'
  AND pg_temp.a387_release('sales', pg_temp.a387_id(5)::TEXT, jsonb_build_object('attemptHash', repeat('a', 64), 'ok', FALSE, 'retryAfterSeconds', 99999)) ->> 'error' = '22023',
  'bad TTL, half or malformed hashes, an unknown agent and a malformed outcome are refused');
DO $a387_check$
DECLARE v_state TEXT;
BEGIN
  BEGIN
    UPDATE platform_private.ai_agents SET sync_lock_token = gen_random_uuid(), sync_lock_until = NULL
      WHERE organization_id = pg_temp.a387_id(1) AND key = 'sales';
    v_state := 'accepted';
  EXCEPTION WHEN check_violation THEN
    v_state := 'check';
  END;
  PERFORM pg_temp.a387_assert(v_state = 'check', 'the CHECK keeps the lock token and deadline together: ' || v_state);
END
$a387_check$;

\echo A387_AI_AGENTS_AUTO_SYNC_SUITE_PASSED
ROLLBACK;
