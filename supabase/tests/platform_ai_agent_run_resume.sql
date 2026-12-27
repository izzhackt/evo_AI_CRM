\set ON_ERROR_STOP on
-- Boundary suite for migration 483 «остановленный или упавший запуск ИИ-агента снова идёт». Runs on the real chain right
-- after 483 inside one transaction that is rolled back. Synthetic data only.
--
-- Proves:
--  1. interrupted -> running (a follow-up after «Стоп») and failed -> running are allowed: the end time and the old error
--     are cleared, the run finishes again and keeps one finish row in the journal;
--  2. budget_reached stays final (55000), and a finished run still cannot turn into a failed one (55000);
--  3. the function keeps SECURITY DEFINER, the empty search_path and service_role as the only caller.
BEGIN;
SET LOCAL TIME ZONE 'UTC';

\echo A483_AI_AGENT_RUN_RESUME_SUITE_START

CREATE FUNCTION pg_temp.a483_id(n INTEGER) RETURNS UUID LANGUAGE sql IMMUTABLE AS $$
  SELECT ('48300000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a483_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A483: %', message; END IF;
END
$$;
-- One update as the service: 'ok' or the SQLSTATE it was refused with.
CREATE FUNCTION pg_temp.a483_update(p_run INTEGER, p_patch TEXT) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE v_state TEXT := 'ok';
BEGIN
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', TRUE);
  SET LOCAL ROLE service_role;
  BEGIN
    PERFORM platform.ai_agent_runtime_run_update_v1(pg_temp.a483_id(1), pg_temp.a483_id(p_run), p_patch::JSONB);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', TRUE);
  RETURN v_state;
END
$$;
GRANT EXECUTE ON FUNCTION pg_temp.a483_id(INTEGER) TO service_role;

INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.a483_id(1), 'A483 Fictional organization', 'active');
SELECT platform_private.ai_agents_ensure_rows(pg_temp.a483_id(1));
INSERT INTO platform_private.ai_agent_runs(organization_id, id, agent_key, claude_session_id, trigger_kind, status, ended_at,
  error_code, error_message)
VALUES
  (pg_temp.a483_id(1), pg_temp.a483_id(11), 'curator-my', 'sess_483_stopped', 'command', 'interrupted', clock_timestamp(),
    NULL, NULL),
  (pg_temp.a483_id(1), pg_temp.a483_id(12), 'curator-my', 'sess_483_failed', 'command', 'failed', clock_timestamp(),
    'terminated', 'A483 synthetic error'),
  (pg_temp.a483_id(1), pg_temp.a483_id(13), 'curator-my', 'sess_483_budget', 'command', 'budget_reached', clock_timestamp(),
    NULL, NULL);

-- 1. The conversation continues after «Стоп» and after an error. Each update is its own statement: an assertion in the
-- same statement would read the rows as they were before it.
SELECT pg_temp.a483_update(11, '{"status":"running"}') AS a483_u1 \gset
SELECT pg_temp.a483_assert(:'a483_u1' = 'ok'
  AND (SELECT status = 'running' AND ended_at IS NULL FROM platform_private.ai_agent_runs WHERE id = pg_temp.a483_id(11)),
  'a stopped run runs again');
SELECT pg_temp.a483_update(11, '{"status":"completed","costCents":5}') AS a483_u2 \gset
SELECT pg_temp.a483_update(11, '{"status":"running"}') AS a483_u3 \gset
SELECT pg_temp.a483_update(11, '{"status":"completed","costCents":8}') AS a483_u4 \gset
SELECT pg_temp.a483_assert(:'a483_u2' = 'ok' AND :'a483_u3' = 'ok' AND :'a483_u4' = 'ok'
  AND (SELECT status = 'completed' AND ended_at IS NOT NULL AND cost_cents = 8
       FROM platform_private.ai_agent_runs WHERE id = pg_temp.a483_id(11))
  AND (SELECT count(*) = 1 FROM platform.audit_events e
       WHERE e.action = 'ai.agent.run.finish' AND e.resource_id = pg_temp.a483_id(11)),
  'and finishes again with one finish row');
SELECT pg_temp.a483_update(12, '{"status":"running"}') AS a483_u5 \gset
SELECT pg_temp.a483_assert(:'a483_u5' = 'ok'
  AND (SELECT status = 'running' AND ended_at IS NULL AND error_code IS NULL AND error_message IS NULL
       FROM platform_private.ai_agent_runs WHERE id = pg_temp.a483_id(12)),
  'a failed run runs again without the old error');

-- 2. What stays final.
SELECT pg_temp.a483_update(13, '{"status":"running"}') AS a483_u6 \gset
SELECT pg_temp.a483_assert(:'a483_u6' = '55000'
  AND (SELECT status = 'budget_reached' FROM platform_private.ai_agent_runs WHERE id = pg_temp.a483_id(13)),
  'a run stopped by its budget stays final');
SELECT pg_temp.a483_assert(pg_temp.a483_update(11, '{"status":"failed"}') = '55000', 'completed -> failed is still refused');

-- 3. Posture.
SELECT pg_temp.a483_assert(
  (SELECT p.prosecdef AND p.proconfig = ARRAY['search_path=""']::TEXT[] FROM pg_catalog.pg_proc AS p
   WHERE p.oid = 'platform.ai_agent_runtime_run_update_v1(uuid,uuid,jsonb)'::regprocedure)
  AND has_function_privilege('service_role', 'platform.ai_agent_runtime_run_update_v1(uuid,uuid,jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'platform.ai_agent_runtime_run_update_v1(uuid,uuid,jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'platform.ai_agent_runtime_run_update_v1(uuid,uuid,jsonb)', 'EXECUTE'),
  'SECURITY DEFINER, empty search_path, service_role only');

\echo A483_AI_AGENT_RUN_RESUME_SUITE_PASSED
ROLLBACK;
