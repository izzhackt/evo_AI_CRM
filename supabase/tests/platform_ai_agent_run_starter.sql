\set ON_ERROR_STOP on
-- Boundary suite for migration 391 «кто дал поручение — постоянным id». Runs on the real chain right after 391 inside one
-- transaction that is rolled back. Synthetic data only.
--
-- Proves:
--  1. the run row carries `startedByMembershipId` equal to the starter's membership, and null (key present) for runs
--     nobody started (schedule, website lead, WhatsApp);
--  2. every key the row had before 391 is still there with the same value, and exactly one key is new;
--  3. the function keeps SECURITY DEFINER, the empty search_path and its signature.
BEGIN;
SET LOCAL TIME ZONE 'UTC';

\echo A391_RUN_STARTER_SUITE_START

CREATE FUNCTION pg_temp.a391_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A391: %', message; END IF;
END
$$;

CREATE FUNCTION pg_temp.a391_row(p_starter UUID, p_trigger TEXT) RETURNS platform_private.ai_agent_runs LANGUAGE sql AS $$
  SELECT jsonb_populate_record(NULL::platform_private.ai_agent_runs, jsonb_build_object(
    'id', '39100000-0000-4000-8000-000000000001',
    'organization_id', '39100000-0000-4000-8000-000000000002',
    'agent_key', 'sales',
    'status', 'completed',
    'trigger_kind', p_trigger,
    'started_at', '2026-12-04T08:00:00Z',
    'ended_at', '2026-12-04T08:01:30Z',
    'prompt_preview', 'A391 synthetic prompt',
    'model', 'claude-sonnet-5-5',
    'input_tokens', 10, 'output_tokens', 20, 'cache_read_tokens', 0, 'cost_cents', 3,
    'send_authority', FALSE,
    'started_by_membership_id', p_starter))
$$;

-- 1. The starter's membership id, or null for runs nobody started.
SELECT pg_temp.a391_assert(
  platform_private.ai_agent_run_json(pg_temp.a391_row('39100000-0000-4000-8000-000000000003', 'command'))
    ->> 'startedByMembershipId' = '39100000-0000-4000-8000-000000000003',
  'a command run names its starter by membership id');
SELECT pg_temp.a391_assert(
  platform_private.ai_agent_run_json(pg_temp.a391_row(NULL, 'schedule')) ? 'startedByMembershipId'
    AND platform_private.ai_agent_run_json(pg_temp.a391_row(NULL, 'schedule')) -> 'startedByMembershipId' = 'null'::JSONB,
  'a scheduled run has the key with null');

-- 2. The keys of 317 are unchanged, one key is new.
SELECT pg_temp.a391_assert(
  (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(
    platform_private.ai_agent_run_json(pg_temp.a391_row('39100000-0000-4000-8000-000000000003', 'command'))) AS k)
  = ARRAY['actionsCount', 'agentKey', 'agentVersion', 'cacheReadTokens', 'costCents', 'draftsCount', 'durationSeconds',
      'endedAt', 'errorCode', 'errorMessage', 'id', 'inputTokens', 'model', 'outputTokens', 'promptPreview', 'sendAuthority',
      'sessionId', 'startedAt', 'startedByMembershipId', 'startedByName', 'status', 'summary', 'triggerKind']::TEXT[],
  'the run row keys are those of 317 plus startedByMembershipId');
SELECT pg_temp.a391_assert(
  platform_private.ai_agent_run_json(pg_temp.a391_row('39100000-0000-4000-8000-000000000003', 'command'))
    - 'startedByMembershipId'
  = jsonb_build_object('id', '39100000-0000-4000-8000-000000000001', 'agentKey', 'sales', 'status', 'completed',
      'triggerKind', 'command', 'startedAt', '2026-12-04T08:00:00+00:00'::TIMESTAMPTZ,
      'endedAt', '2026-12-04T08:01:30+00:00'::TIMESTAMPTZ, 'durationSeconds', 90, 'promptPreview', 'A391 synthetic prompt',
      'summary', NULL, 'errorCode', NULL, 'errorMessage', NULL, 'model', 'claude-sonnet-5-5', 'agentVersion', NULL,
      'sessionId', NULL, 'inputTokens', 10, 'outputTokens', 20, 'cacheReadTokens', 0, 'costCents', 3,
      'sendAuthority', FALSE, 'startedByName', NULL, 'actionsCount', 0, 'draftsCount', 0),
  'the other values are the same as before 391');

-- 3. Posture.
SELECT pg_temp.a391_assert(
  (SELECT p.prosecdef AND p.proconfig = ARRAY['search_path=""']::TEXT[]
   FROM pg_catalog.pg_proc AS p
   WHERE p.oid = 'platform_private.ai_agent_run_json(platform_private.ai_agent_runs)'::regprocedure),
  'SECURITY DEFINER with the empty search_path');

\echo A391_RUN_STARTER_SUITE_PASSED
ROLLBACK;
