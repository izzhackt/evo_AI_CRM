-- 484 Чат ИИ-агента не зависает после «Стоп» или ошибки: остановленный (`interrupted`) и упавший (`failed`) запуск снова
-- можно перевести в «идёт» (жалоба владельца 27.12.2026: ответ в чате «Куратор Малайзия» иногда не появляется).
--
-- Почему зависало. Сотрудник пишет в тот же разговор, сообщение уходит в сессию Claude, а строка запуска в базе остаётся
-- законченной: 317 разрешала вернуться в `running` только из `needs_attention` и `completed` (иначе 55000), и приложение
-- этот отказ пропускало молча. Опрос чата видел законченный запуск и переставал спрашивать, как только новых событий не
-- было пару секунд, а агент ещё думал. Ответ появлялся только после следующего сообщения.
--
-- Что меняется в `platform.ai_agent_runtime_run_update_v1` (больше ничего):
--  1) `interrupted` и `failed` → `running` разрешены (продолжение разговора). `budget_reached` по-прежнему окончателен:
--     в такой запуск приложение не пишет;
--  2) при возврате в `running` стираются код и текст прошлой ошибки: иначе законченный потом запуск показывал бы ошибку,
--     которой уже нет.
--
-- Тело заменяется целиком (CREATE OR REPLACE), но только если действующее тело ровно то, на которое написана миграция
-- (md5 исходника из 317): иначе миграция падает, а не затирает чужую правку. Повторное применение тоже падает.
-- Сигнатура, владелец, SECURITY DEFINER, search_path и права не меняются.

BEGIN;

DO $a484_anchor$
BEGIN
  IF to_regprocedure('platform.ai_agent_runtime_run_update_v1(uuid,uuid,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'a484_missing' USING ERRCODE = '55000';
  END IF;
  IF (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc AS p
      WHERE p.oid = 'platform.ai_agent_runtime_run_update_v1(uuid,uuid,jsonb)'::regprocedure)
      IS DISTINCT FROM '845c0a4c936ae9e7ff3c25f263955349' THEN
    RAISE EXCEPTION 'a484_run_update_anchor_drift: the function is not the definition 484 was written against'
      USING ERRCODE = '55000';
  END IF;
END
$a484_anchor$;

CREATE OR REPLACE FUNCTION platform.ai_agent_runtime_run_update_v1(p_organization_id UUID, p_run_id UUID, p_patch JSONB)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  r platform_private.ai_agent_runs; k TEXT; v JSONB; v_new TEXT; v_terminal CONSTANT TEXT[] :=
    ARRAY['completed', 'failed', 'budget_reached', 'interrupted', 'needs_attention'];
  v_ended TIMESTAMPTZ; v_set_ended BOOLEAN := FALSE;
BEGIN
  PERFORM platform_private.require_p2g_service();
  IF p_organization_id IS NULL OR p_run_id IS NULL OR p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' THEN
    RAISE EXCEPTION 'ai_agent_invalid_run' USING ERRCODE = '22023';
  END IF;
  FOR k, v IN SELECT e.key, e.value FROM jsonb_each(p_patch) e LOOP
    IF k NOT IN ('sessionId', 'status', 'endedAt', 'inputTokens', 'outputTokens', 'cacheReadTokens', 'costCents',
        'activeSeconds', 'summary', 'errorCode', 'errorMessage', 'eventCount', 'lastReconciledAt') THEN
      RAISE EXCEPTION 'ai_agent_invalid_run' USING ERRCODE = '22023';
    END IF;
    IF k IN ('inputTokens', 'outputTokens', 'cacheReadTokens', 'costCents', 'eventCount', 'activeSeconds') THEN
      IF jsonb_typeof(v) <> 'number' OR (v #>> '{}')::NUMERIC < 0 OR (v #>> '{}')::NUMERIC > 9000000000000 THEN
        RAISE EXCEPTION 'ai_agent_invalid_run' USING ERRCODE = '22023';
      END IF;
    ELSIF k IN ('sessionId', 'status', 'summary', 'errorCode', 'errorMessage', 'endedAt', 'lastReconciledAt') THEN
      IF jsonb_typeof(v) NOT IN ('string', 'null') THEN
        RAISE EXCEPTION 'ai_agent_invalid_run' USING ERRCODE = '22023';
      END IF;
    END IF;
  END LOOP;
  SELECT * INTO r FROM platform_private.ai_agent_runs x WHERE x.organization_id = p_organization_id AND x.id = p_run_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ai_agent_run_not_found' USING ERRCODE = 'P0002';
  END IF;
  v_new := COALESCE(p_patch ->> 'status', r.status);
  IF v_new NOT IN ('starting', 'running', 'completed', 'failed', 'budget_reached', 'interrupted', 'needs_attention') THEN
    RAISE EXCEPTION 'ai_agent_invalid_run' USING ERRCODE = '22023';
  END IF;
  -- 484: продолжить можно и остановленный, и упавший разговор; `budget_reached` остаётся окончательным.
  IF v_new <> r.status AND NOT (
    (r.status = 'starting' AND v_new <> 'starting')
    OR (r.status = 'running' AND v_new = ANY (v_terminal))
    OR (r.status IN ('needs_attention', 'completed', 'interrupted', 'failed') AND v_new = 'running')) THEN
    RAISE EXCEPTION 'ai_agent_run_transition' USING ERRCODE = '55000';
  END IF;
  IF p_patch ? 'endedAt' THEN
    v_ended := (p_patch ->> 'endedAt')::TIMESTAMPTZ;
    v_set_ended := TRUE;
  ELSIF v_new = ANY (v_terminal) AND r.ended_at IS NULL THEN
    v_ended := clock_timestamp();
    v_set_ended := TRUE;
  ELSIF v_new IN ('starting', 'running') AND r.ended_at IS NOT NULL THEN
    v_ended := NULL;
    v_set_ended := TRUE;
  END IF;
  UPDATE platform_private.ai_agent_runs x SET
    claude_session_id = CASE WHEN p_patch ? 'sessionId' THEN left(p_patch ->> 'sessionId', 200) ELSE x.claude_session_id END,
    status = v_new,
    ended_at = CASE WHEN v_set_ended THEN v_ended ELSE x.ended_at END,
    input_tokens = CASE WHEN p_patch ? 'inputTokens' THEN (p_patch ->> 'inputTokens')::BIGINT ELSE x.input_tokens END,
    output_tokens = CASE WHEN p_patch ? 'outputTokens' THEN (p_patch ->> 'outputTokens')::BIGINT ELSE x.output_tokens END,
    cache_read_tokens = CASE WHEN p_patch ? 'cacheReadTokens' THEN (p_patch ->> 'cacheReadTokens')::BIGINT ELSE x.cache_read_tokens END,
    cost_cents = CASE WHEN p_patch ? 'costCents' THEN least((p_patch ->> 'costCents')::NUMERIC, 2147483647)::INTEGER ELSE x.cost_cents END,
    active_seconds = CASE WHEN p_patch ? 'activeSeconds' THEN (p_patch ->> 'activeSeconds')::NUMERIC ELSE x.active_seconds END,
    summary = CASE WHEN p_patch ? 'summary' THEN left(p_patch ->> 'summary', 4000) ELSE x.summary END,
    error_code = CASE WHEN p_patch ? 'errorCode' THEN left(p_patch ->> 'errorCode', 64)
      WHEN v_new = 'running' AND x.status = ANY (v_terminal) THEN NULL ELSE x.error_code END,
    error_message = CASE WHEN p_patch ? 'errorMessage' THEN left(p_patch ->> 'errorMessage', 500)
      WHEN v_new = 'running' AND x.status = ANY (v_terminal) THEN NULL ELSE x.error_message END,
    event_count = CASE WHEN p_patch ? 'eventCount' THEN least((p_patch ->> 'eventCount')::NUMERIC, 2147483647)::INTEGER ELSE x.event_count END,
    last_reconciled_at = CASE WHEN p_patch ? 'lastReconciledAt' THEN (p_patch ->> 'lastReconciledAt')::TIMESTAMPTZ ELSE x.last_reconciled_at END
  WHERE x.id = r.id RETURNING * INTO r;
  IF r.status = ANY (v_terminal) AND NOT EXISTS (SELECT 1 FROM platform.audit_events e
      WHERE e.organization_id = r.organization_id AND e.resource_id = r.id AND e.action = 'ai.agent.run.finish') THEN
    PERFORM platform_private.ai_agent_audit(r.organization_id, NULL, r.agent_key, 'ai.agent.run.finish', 'ai_agent_run', r.id,
      NULL, jsonb_build_object('agentKey', r.agent_key, 'status', r.status, 'costCents', r.cost_cents,
        'actions', (SELECT count(*) FROM platform_private.ai_agent_actions a WHERE a.run_id = r.id)),
      'ИИ-агент: запуск закончен');
  END IF;
  RETURN jsonb_build_object('ok', TRUE);
END
$$;

COMMIT;
