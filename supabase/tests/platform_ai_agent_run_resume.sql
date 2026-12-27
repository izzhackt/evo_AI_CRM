\set ON_ERROR_STOP on
-- Boundary suite for migration 484 «остановленный или упавший запуск ИИ-агента снова идёт». Runs on the real chain right
-- after 484 inside one transaction that is rolled back. Synthetic data only.
--
-- Proves:
--  1. interrupted -> running (a follow-up after «Стоп») and failed -> running are allowed: the end time and the old error
--     are cleared, the run finishes again and keeps one finish row in the journal;
--  2. budget_reached stays final (55000), and a finished run still cannot turn into a failed one (55000);
--  3. the function keeps SECURITY DEFINER, the empty search_path and service_role as the only caller.
BEGIN;
SET LOCAL TIME ZONE 'UTC';

\echo A484_AI_AGENT_RUN_RESUME_SUITE_START

CREATE FUNCTION pg_temp.a484_id(n INTEGER) RETURNS UUID LANGUAGE sql IMMUTABLE AS $$
  SELECT ('48400000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a484_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A484: %', message; END IF;
END
$$;
-- One update as the service: 'ok' or the SQLSTATE it was refused with.
CREATE FUNCTION pg_temp.a484_update(p_run INTEGER, p_patch TEXT) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE v_state TEXT := 'ok';
BEGIN
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', TRUE);
  SET LOCAL ROLE service_role;
  BEGIN
    PERFORM platform.ai_agent_runtime_run_update_v1(pg_temp.a484_id(1), pg_temp.a484_id(p_run), p_patch::JSONB);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', TRUE);
  RETURN v_state;
END
$$;
GRANT EXECUTE ON FUNCTION pg_temp.a484_id(INTEGER) TO service_role;

INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.a484_id(1), 'A484 Fictional organization', 'active');
SELECT platform_private.ai_agents_ensure_rows(pg_temp.a484_id(1));
INSERT INTO platform_private.ai_agent_runs(organization_id, id, agent_key, claude_session_id, trigger_kind, status, ended_at,
  error_code, error_message)
VALUES
  (pg_temp.a484_id(1), pg_temp.a484_id(11), 'curator-my', 'sess_484_stopped', 'command', 'interrupted', clock_timestamp(),
    NULL, NULL),
  (pg_temp.a484_id(1), pg_temp.a484_id(12), 'curator-my', 'sess_484_failed', 'command', 'failed', clock_timestamp(),
    'terminated', 'A484 synthetic error'),
  (pg_temp.a484_id(1), pg_temp.a484_id(13), 'curator-my', 'sess_484_budget', 'command', 'budget_reached', clock_timestamp(),
    NULL, NULL);

-- 1. The conversation continues after «Стоп» and after an error. Each update is its own statement: an assertion in the
-- same statement would read the rows as they were before it.
-- The follow-up also stamps lastReconciledAt, so the sweep leaves the run alone while the session is still idle.
SELECT pg_temp.a484_update(11, '{"status":"running","lastReconciledAt":"2026-12-27T10:00:00Z"}') AS a484_u1 \gset
SELECT pg_temp.a484_assert(:'a484_u1' = 'ok'
  AND (SELECT status = 'running' AND ended_at IS NULL AND last_reconciled_at = TIMESTAMPTZ '2026-12-27 10:00:00+00'
       FROM platform_private.ai_agent_runs WHERE id = pg_temp.a484_id(11)),
  'a stopped run runs again');
SELECT pg_temp.a484_update(11, '{"status":"completed","costCents":5}') AS a484_u2 \gset
SELECT pg_temp.a484_update(11, '{"status":"running","lastReconciledAt":"2026-12-27T11:00:00Z"}') AS a484_u3 \gset
SELECT pg_temp.a484_update(11, '{"status":"completed","costCents":8}') AS a484_u4 \gset
SELECT pg_temp.a484_assert(:'a484_u2' = 'ok' AND :'a484_u3' = 'ok' AND :'a484_u4' = 'ok'
  AND (SELECT status = 'completed' AND ended_at IS NOT NULL AND cost_cents = 8
         AND last_reconciled_at = TIMESTAMPTZ '2026-12-27 11:00:00+00'
       FROM platform_private.ai_agent_runs WHERE id = pg_temp.a484_id(11))
  AND (SELECT count(*) = 1 FROM platform.audit_events e
       WHERE e.action = 'ai.agent.run.finish' AND e.resource_id = pg_temp.a484_id(11)),
  'and finishes again with one finish row');
SELECT pg_temp.a484_update(12, '{"status":"running","lastReconciledAt":"2026-12-27T12:00:00Z"}') AS a484_u5 \gset
SELECT pg_temp.a484_assert(:'a484_u5' = 'ok'
  AND (SELECT status = 'running' AND ended_at IS NULL AND error_code IS NULL AND error_message IS NULL
         AND last_reconciled_at = TIMESTAMPTZ '2026-12-27 12:00:00+00'
       FROM platform_private.ai_agent_runs WHERE id = pg_temp.a484_id(12)),
  'a failed run runs again without the old error');

-- 2. What stays final.
SELECT pg_temp.a484_update(13, '{"status":"running"}') AS a484_u6 \gset
SELECT pg_temp.a484_assert(:'a484_u6' = '55000'
  AND (SELECT status = 'budget_reached' FROM platform_private.ai_agent_runs WHERE id = pg_temp.a484_id(13)),
  'a run stopped by its budget stays final');
SELECT pg_temp.a484_assert(pg_temp.a484_update(11, '{"status":"failed"}') = '55000', 'completed -> failed is still refused');

-- 3. Posture.
SELECT pg_temp.a484_assert(
  (SELECT p.prosecdef AND p.proconfig = ARRAY['search_path=""']::TEXT[] FROM pg_catalog.pg_proc AS p
   WHERE p.oid = 'platform.ai_agent_runtime_run_update_v1(uuid,uuid,jsonb)'::regprocedure)
  AND has_function_privilege('service_role', 'platform.ai_agent_runtime_run_update_v1(uuid,uuid,jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'platform.ai_agent_runtime_run_update_v1(uuid,uuid,jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'platform.ai_agent_runtime_run_update_v1(uuid,uuid,jsonb)', 'EXECUTE'),
  'SECURITY DEFINER, empty search_path, service_role only');

\echo A484_AI_AGENT_RUN_RESUME_SUITE_PASSED
ROLLBACK;
