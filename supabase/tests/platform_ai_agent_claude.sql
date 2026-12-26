\set ON_ERROR_STOP on
-- Boundary suite for migration 468 (помощник в чате WhatsApp на Claude Haiku 5.5, владелец 26.12.2026). The runner
-- invokes it right after 468, matched by name so a renumbering keeps the hook. Proven here:
--   (a) claude-haiku-5-5 is priced and is the default answer and fast model of a new organization; consent is not
--       recorded until an admin records it;
--   (b) settings accept a claude answer or fast model, and refuse claude for vision and embeddings, a `latest` alias
--       and a model without a price;
--   (c) the agent's writes accept a claude model ID and still refuse a foreign one: usage (with its cost), budget,
--       memory, autosend commit, answer finish; a confirmed example keeps a claude answer model.
-- Isolated synthetic fixtures only, rolled back.
BEGIN;

ALTER TABLE auth.users
  ADD COLUMN IF NOT EXISTS email_confirmed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS banned_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS is_anonymous BOOLEAN NOT NULL DEFAULT FALSE;
DO $a468c_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$a468c_auth_role$;

CREATE FUNCTION pg_temp.c_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('468c0000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.c_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A468C: %', message; END IF;
END
$$;
-- A call as the organization admin (101). Returns {ok} or {error: SQLSTATE, message}.
CREATE FUNCTION pg_temp.c_admin(p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; v_state TEXT; v_message TEXT;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claims', (platform_private.custom_access_token_hook(jsonb_build_object(
      'user_id', pg_temp.c_id(101), 'claims', jsonb_build_object('sub', pg_temp.c_id(101), 'role', 'authenticated')))
      -> 'claims')::TEXT, TRUE);
    SET LOCAL ROLE authenticated;
    EXECUTE p_sql INTO result;
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', TRUE);
    RETURN jsonb_build_object('ok', result);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
    RETURN jsonb_build_object('error', v_state, 'message', v_message);
  END;
END
$$;
-- A call as the agent role (as the service logs in).
CREATE FUNCTION pg_temp.c_agent(p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; v_state TEXT; v_message TEXT;
BEGIN
  BEGIN
    SET LOCAL ROLE evo_ai_agent;
    EXECUTE p_sql INTO result;
    RESET ROLE;
    RETURN jsonb_build_object('ok', result);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
    RETURN jsonb_build_object('error', v_state, 'message', v_message);
  END;
END
$$;
GRANT EXECUTE ON FUNCTION pg_temp.c_id(INTEGER) TO authenticated, evo_ai_agent;
GRANT evo_ai_agent TO postgres WITH INHERIT FALSE, SET TRUE;

SELECT 'A468C_AI_AGENT_CLAUDE_SUITE_START' AS a468c_suite_marker;

-- ---------------------------------------------------------------------------
-- Fixture: one organization and its system admin.
-- ---------------------------------------------------------------------------
INSERT INTO platform.organizations(id, name) VALUES (pg_temp.c_id(1), 'A468C Fictional organization');
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.c_id(11), pg_temp.c_id(1), 'organization', pg_temp.c_id(1), 1);
INSERT INTO auth.users(id, email, raw_user_meta_data, email_confirmed_at)
  VALUES (pg_temp.c_id(101), 'a468c-admin@example.invalid', '{}'::JSONB, statement_timestamp());
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  VALUES (pg_temp.c_id(201), pg_temp.c_id(101), 'A468C Admin', 'active', 1);
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  VALUES (pg_temp.c_id(301), pg_temp.c_id(1), pg_temp.c_id(201), 'active', 'admin',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1),
    TRUE);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  VALUES (pg_temp.c_id(1), pg_temp.c_id(301), pg_temp.c_id(11), 1, 1, TRUE, 'system',
    'A468C synthetic organization scope', pg_temp.c_id(601));

-- (a) price, defaults, consent
SELECT pg_temp.c_assert(platform_private.ai_price('claude-haiku-5-5', 'input', DATE '2026-12-26') = 0.10
  AND platform_private.ai_price('claude-haiku-5-5', 'output', DATE '2026-12-26') = 0.50
  AND platform_private.ai_price('claude-haiku-5-5', 'cached', DATE '2026-12-26') = 0.01, 'claude haiku prices');

SELECT pg_temp.c_admin(format('SELECT platform.ai_agent_settings_v1(%L::UUID)', pg_temp.c_id(1))) AS c_first \gset
SELECT pg_temp.c_assert((:'c_first'::JSONB #>> '{ok,models,answer}') = 'claude-haiku-5-5'
  AND (:'c_first'::JSONB #>> '{ok,models,fast}') = 'claude-haiku-5-5'
  AND (:'c_first'::JSONB #>> '{ok,models,embedding}') = 'gemini-embedding-2'
  AND (:'c_first'::JSONB #> '{ok,unpricedModels}') = '[]'::JSONB
  AND (:'c_first'::JSONB #>> '{ok,consent,recorded}') = 'false', 'a new organization starts on claude: ' || :'c_first');

SELECT pg_temp.c_assert(pg_temp.c_admin(format(
  'SELECT platform.ai_agent_consent_record_v1(%L::UUID, ''grant'', ''claude-v1-2026-12-26'', %L::UUID)',
  pg_temp.c_id(1), pg_temp.c_id(901))) #>> '{ok,status}' = 'granted', 'the admin records consent');
SELECT pg_temp.c_assert(EXISTS (SELECT 1 FROM platform.audit_events e WHERE e.organization_id = pg_temp.c_id(1)
  AND e.action = 'ai.agent.consent.grant' AND e.reason LIKE '%Claude%'), 'the audit names Claude as a recipient');
-- The autoresponder's words name no provider: a Claude failure is not reported as a Gemini one.
SELECT pg_temp.c_assert(position('Gemini' IN platform_private.ai_autosend_reason_ru(code)) = 0, 'neutral words: ' || code)
  FROM unnest(ARRAY['no_consent', 'gemini_error', 'gemini_billing', 'blocked']) AS code;

-- (b) settings
CREATE FUNCTION pg_temp.c_save(p_patch JSONB, p_request INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.c_admin(format('SELECT platform.ai_agent_settings_save_v1(%L::UUID, %s, %L::JSONB, %L::UUID)',
    pg_temp.c_id(1), (SELECT version FROM platform_private.ai_settings WHERE organization_id = pg_temp.c_id(1)),
    p_patch, pg_temp.c_id(p_request)))
$$;
SELECT pg_temp.c_assert(r.result ? 'ok', 'accepted: ' || r.patch || ' ' || r.result::TEXT) FROM (VALUES
  ('{"answerModel": "gemini-3.8-flash"}', 911), ('{"answerModel": "claude-haiku-5-5"}', 912),
  ('{"fastModel": "claude-haiku-5-5", "answerModel": "claude-haiku-5-5"}', 913)) AS p(patch, request)
  CROSS JOIN LATERAL (SELECT p.patch, pg_temp.c_save(p.patch::JSONB, p.request) AS result) AS r;
SELECT pg_temp.c_assert(r.result ->> 'error' = '22023', 'refused: ' || r.patch || ' ' || r.result::TEXT) FROM (VALUES
  ('{"visionModel": "claude-haiku-5-5"}', 921), ('{"embeddingModel": "claude-haiku-5-5"}', 922),
  ('{"arbiterModel": "claude-haiku-5-5"}', 923), ('{"answerModel": "claude-haiku-latest"}', 924),
  ('{"answerModel": "claude-unpriced-9"}', 925), ('{"answerModel": "gpt-4"}', 926)) AS p(patch, request)
  CROSS JOIN LATERAL (SELECT p.patch, pg_temp.c_save(p.patch::JSONB, p.request) AS result) AS r;

-- (c) the agent's writes
SELECT pg_temp.c_agent(format('SELECT platform_ai_agent.usage_record_v1(%L::UUID, %L::UUID, ''answer'', '
  || '''claude-haiku-5-5'', 1000000, 500000, 200000, 100000, FALSE, TRUE)', pg_temp.c_id(1), pg_temp.c_id(931))) AS c_usage \gset
-- 500 000 uncached * 0.10 + 500 000 cached * 0.01 + 300 000 output and thinking * 0.50, per million.
SELECT pg_temp.c_assert((:'c_usage'::JSONB #>> '{ok,costUsd}')::NUMERIC = 0.205
  AND (:'c_usage'::JSONB #>> '{ok,unpriced}') = 'false', 'claude usage is priced: ' || :'c_usage');
SELECT pg_temp.c_assert(pg_temp.c_agent(format('SELECT platform_ai_agent.usage_record_v1(%L::UUID, %L::UUID, ''answer'', '
  || '''gpt-4'', 1, 0, 1, 0, FALSE, FALSE)', pg_temp.c_id(1), pg_temp.c_id(932))) ->> 'error' = '22023', 'a foreign model is refused');
SELECT pg_temp.c_assert(pg_temp.c_agent(format('SELECT platform_ai_agent.budget_reserve_v1(%L::UUID, ''answer'', 0.001)',
  pg_temp.c_id(1))) #>> '{ok,reservationId}' IS NOT NULL, 'a reservation is not blocked by an unpriced claude model');

-- Memory and autosend: a claude ID passes validation (the call then fails on its own row), a foreign one is invalid.
SELECT pg_temp.c_assert(pg_temp.c_agent(format('SELECT platform_ai_agent.memory_put_v1(%L::UUID, ''a468c'', 1, NULL, '
  || '''Итог'', %L::UUID, 1, NULL, %L)', pg_temp.c_id(941), pg_temp.c_id(942), m.model)) ->> 'error' = m.expected,
  'memory model ' || m.model)
  FROM (VALUES ('claude-haiku-5-5', '42501'), ('gpt-4', '22023')) AS m(model, expected);
SELECT pg_temp.c_assert(pg_temp.c_agent(format('SELECT platform_ai_agent.autosend_commit_v1(%L::UUID, ''a468c'', '
  || '''skip'', NULL, NULL, NULL, ''blocked'', NULL, %L)', pg_temp.c_id(951), m.model)) ->> 'error' = m.expected,
  'autosend model ' || m.model)
  FROM (VALUES ('claude-haiku-5-5', 'P0002'), ('gpt-4', '22023')) AS m(model, expected);

INSERT INTO platform_private.ai_answers(id, organization_id, conversation_id, intent, knowledge_fingerprint, flight_owner)
  SELECT pg_temp.c_id(960 + n), pg_temp.c_id(1), pg_temp.c_id(970 + n), 'reply', repeat('a', 64), 'a468c'
  FROM generate_series(1, 2) AS n;
SELECT pg_temp.c_assert(pg_temp.c_agent(format('SELECT platform_ai_agent.answer_finish_v1(%L::UUID, ''a468c'', '
  || '''failed'', NULL, ''claude-haiku-5-5'', NULL, NULL, ''claude_billing'')', pg_temp.c_id(961))) ? 'ok', 'a claude answer finishes');
SELECT pg_temp.c_assert(pg_temp.c_agent(format('SELECT platform_ai_agent.answer_finish_v1(%L::UUID, ''a468c'', '
  || '''failed'', NULL, ''gpt-4'', NULL, NULL, ''claude_billing'')', pg_temp.c_id(962))) ->> 'error' = '22023', 'a foreign answer model');

INSERT INTO platform_private.ai_golden_examples(organization_id, question_key, question, answer, knowledge_version,
  confirmed_by, answer_model)
  VALUES (pg_temp.c_id(1), 'a468c', 'Вопрос?', 'Ответ.', 1, pg_temp.c_id(301), 'claude-haiku-5-5');

SELECT 'A468C_AI_AGENT_CLAUDE_SUITE_PASSED' AS a468c_suite_marker;
ROLLBACK;
