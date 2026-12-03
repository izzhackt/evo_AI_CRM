-- 387: автосинхронизация ИИ-агентов с Claude (03.12.2026, PLAN_CHANGES «ИИ-агенты: автосинхронизация с Claude»).
--
-- Зачем. Инструкции агентов живут в Git (`src/content/ai-agents/<key>/`) и попадали в Claude, только когда человек нажимал
-- «Синхронизировать с Claude». Люди забывали, живые агенты работали на старых инструкциях. Теперь сервисный прогон
-- (`evo-ai-agents-maintenance`, раз в 5 минут) сам синхронизирует включённых агентов, у которых отпечаток настройки
-- (`computeAiAgentConfigHash`) отличается от отправленного в Claude.
--
-- Что делает миграция (только service_role; сотрудникам и anon закрыто):
--   1. Пять столбцов строки агента:
--        * `sync_lock_token`, `sync_lock_until` — замок «одна синхронизация агента за раз». Ручная кнопка (процесс сайта) и
--          сервисный прогон (отдельный процесс `docker exec ... node`) раньше делили только замок в памяти процесса, то есть
--          не делили ничего. Замок живёт до `sync_lock_until`: упавший процесс не держит агента дольше срока;
--        * `auto_sync_attempt_hash`, `auto_sync_failures`, `auto_sync_next_at` — пауза повторов автосинхронизации. Попытка
--          определяется хешем «отпечаток настройки + отпечаток ключа Claude» (сам ключ и его хеш в БД не хранятся: только
--          SHA-256 от их смеси, его считает приложение). Новая настройка или новый ключ — новая попытка без паузы.
--   2. `platform.ai_agent_runtime_sync_states_v1(org)` — одним запросом всё, из чего считается отпечаток, и состояние
--      синхронизации всех агентов (без статистики): прогону — решить, кого синхронизировать, хабу — значок «Не синхронизирован».
--   3. `platform.ai_agent_runtime_sync_claim_v1(org, key, ttl, config_hash, attempt_hash, pause)` — взять замок. Ручной вызов
--      (хеши и пауза NULL) берёт замок у любого свободного агента. Автоматический (всё задано) под тем же FOR UPDATE ещё
--      и пропускает: выключенного агента (`disabled`), уже отправленный отпечаток (`in_sync`), попытку в паузе (`backoff`).
--      Взяв замок, автоматический вызов СРАЗУ записывает неудачу этой попытки (счётчик +1, пауза не короче замка): процесс,
--      убитый посреди синхронизации, не успеет снять замок, но пауза уже стоит и растёт. Удача её сбросит.
--      Ответ: `claimed` + токен и число прежних неудач этой попытки, `busy` + через сколько секунд, или `skipped` + причина.
--   4. `platform.ai_agent_runtime_sync_release_v1(org, key, token, outcome)` — снять замок по токену (чужой токен ничего не
--      меняет). Итог автоматической попытки (`outcome`: attemptHash, ok, retryAfterSeconds): удача — сброс паузы и счётчика,
--      неудача — пауза от момента снятия на `retryAfterSeconds` (график паузы — в коде; счётчик уже увеличен при взятии).
--
-- Порядок выката. Миграция идёт до приложения (ledger-then-robust): прежнее приложение новых функций не вызывает.
-- Приложение без миграции получает PGRST202: ручная кнопка работает как раньше (замок в памяти), автосинхронизации нет.
BEGIN;

DO $a387_guard$
BEGIN
  IF to_regclass('platform_private.ai_agents') IS NULL
    OR to_regprocedure('platform_private.require_p2g_service()') IS NULL
    OR to_regprocedure('platform_private.ai_agent_key_known(text)') IS NULL
    OR to_regprocedure('platform_private.ai_agents_ensure_rows(uuid)') IS NULL
  THEN
    RAISE EXCEPTION 'a387_anchor_drift: the 317 objects this migration builds on are missing' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns c WHERE c.table_schema = 'platform_private'
      AND c.table_name = 'ai_agents' AND c.column_name = 'sync_lock_token')
    OR to_regprocedure('platform.ai_agent_runtime_sync_claim_v1(uuid,text,integer,text,text,integer)') IS NOT NULL
  THEN
    RAISE EXCEPTION 'a387_already_applied' USING ERRCODE = '55000';
  END IF;
END
$a387_guard$;

ALTER TABLE platform_private.ai_agents
  ADD COLUMN sync_lock_token UUID,
  ADD COLUMN sync_lock_until TIMESTAMPTZ,
  ADD COLUMN auto_sync_attempt_hash TEXT,
  ADD COLUMN auto_sync_failures INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN auto_sync_next_at TIMESTAMPTZ,
  ADD CONSTRAINT ai_agents_sync_lock_check CHECK ((sync_lock_token IS NULL) = (sync_lock_until IS NULL)),
  ADD CONSTRAINT ai_agents_auto_sync_check CHECK (
    (auto_sync_attempt_hash IS NULL OR auto_sync_attempt_hash ~ '^[0-9a-f]{64}$')
    AND auto_sync_failures BETWEEN 0 AND 1000000);

-- ---------------------------------------------------------------------------
-- Состояния синхронизации всех агентов организации (service_role).
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.ai_agent_runtime_sync_states_v1(p_organization_id UUID)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_now TIMESTAMPTZ := clock_timestamp(); v_rows JSONB;
BEGIN
  PERFORM platform_private.require_p2g_service();
  IF p_organization_id IS NULL THEN
    RAISE EXCEPTION 'ai_agent_not_found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM platform_private.ai_agents_ensure_rows(p_organization_id);
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'key', a.key, 'title', a.title, 'model', a.model, 'enabled', a.enabled,
      'instructionsOverride', a.instructions_override, 'scheduleCron', a.schedule_cron, 'scheduleTz', a.schedule_tz,
      'schedulePromptOverride', a.schedule_prompt_override,
      'syncStatus', a.sync_status, 'syncError', a.sync_error, 'syncedAt', a.synced_at, 'configHash', a.synced_config_hash,
      'claudeAgentId', a.claude_agent_id,
      'locked', a.sync_lock_until IS NOT NULL AND a.sync_lock_until > v_now,
      'autoSync', jsonb_build_object('attemptHash', a.auto_sync_attempt_hash, 'failures', a.auto_sync_failures,
        'nextAt', a.auto_sync_next_at))
    ORDER BY a.sort_order, a.key), '[]'::JSONB)
  INTO v_rows
  FROM platform_private.ai_agents a WHERE a.organization_id = p_organization_id;
  RETURN jsonb_build_object('agents', v_rows, 'now', v_now);
END
$$;

-- ---------------------------------------------------------------------------
-- Замок синхронизации агента (service_role).
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.ai_agent_runtime_sync_claim_v1(p_organization_id UUID, p_key TEXT, p_ttl_seconds INTEGER,
  p_config_hash TEXT DEFAULT NULL, p_attempt_hash TEXT DEFAULT NULL, p_pause_seconds INTEGER DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE a platform_private.ai_agents; v_now TIMESTAMPTZ := clock_timestamp(); v_token UUID; v_auto BOOLEAN; v_prior INTEGER;
BEGIN
  PERFORM platform_private.require_p2g_service();
  IF p_organization_id IS NULL OR NOT platform_private.ai_agent_key_known(p_key) THEN
    RAISE EXCEPTION 'ai_agent_not_found' USING ERRCODE = 'P0002';
  END IF;
  v_auto := p_config_hash IS NOT NULL OR p_attempt_hash IS NOT NULL OR p_pause_seconds IS NOT NULL;
  IF p_ttl_seconds IS NULL OR p_ttl_seconds NOT BETWEEN 30 AND 3600
    OR (v_auto AND (p_config_hash IS NULL OR p_attempt_hash IS NULL OR p_pause_seconds IS NULL
      OR p_config_hash !~ '^[0-9a-f]{64}$' OR p_attempt_hash !~ '^[0-9a-f]{64}$' OR p_pause_seconds NOT BETWEEN 0 AND 86400)) THEN
    RAISE EXCEPTION 'ai_agent_invalid_sync' USING ERRCODE = '22023';
  END IF;
  PERFORM platform_private.ai_agents_ensure_rows(p_organization_id);
  SELECT * INTO a FROM platform_private.ai_agents x WHERE x.organization_id = p_organization_id AND x.key = p_key FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ai_agent_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF a.sync_lock_until IS NOT NULL AND a.sync_lock_until > v_now THEN
    RETURN jsonb_build_object('status', 'busy',
      'retryAfterSeconds', greatest(1, ceil(extract(epoch FROM a.sync_lock_until - v_now)))::INTEGER);
  END IF;
  IF v_auto THEN
    IF NOT a.enabled THEN
      RETURN jsonb_build_object('status', 'skipped', 'reason', 'disabled');
    END IF;
    IF a.sync_status = 'ok' AND a.synced_config_hash = p_config_hash THEN
      RETURN jsonb_build_object('status', 'skipped', 'reason', 'in_sync');
    END IF;
    IF a.auto_sync_attempt_hash = p_attempt_hash AND a.auto_sync_next_at IS NOT NULL AND a.auto_sync_next_at > v_now THEN
      RETURN jsonb_build_object('status', 'skipped', 'reason', 'backoff',
        'retryAfterSeconds', greatest(1, ceil(extract(epoch FROM a.auto_sync_next_at - v_now)))::INTEGER);
    END IF;
  END IF;
  v_token := gen_random_uuid();
  v_prior := CASE WHEN v_auto AND a.auto_sync_attempt_hash = p_attempt_hash THEN a.auto_sync_failures ELSE 0 END;
  IF v_auto THEN
    UPDATE platform_private.ai_agents x SET sync_lock_token = v_token,
      sync_lock_until = v_now + make_interval(secs => p_ttl_seconds),
      auto_sync_attempt_hash = p_attempt_hash,
      auto_sync_failures = least(v_prior + 1, 1000000),
      auto_sync_next_at = v_now + make_interval(secs => greatest(p_ttl_seconds, p_pause_seconds))
    WHERE x.id = a.id;
  ELSE
    UPDATE platform_private.ai_agents x SET sync_lock_token = v_token,
      sync_lock_until = v_now + make_interval(secs => p_ttl_seconds)
    WHERE x.id = a.id;
  END IF;
  RETURN jsonb_build_object('status', 'claimed', 'claimToken', v_token, 'failures', v_prior);
END
$$;

CREATE FUNCTION platform.ai_agent_runtime_sync_release_v1(p_organization_id UUID, p_key TEXT, p_claim_token UUID,
  p_outcome JSONB DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE a platform_private.ai_agents; v_hash TEXT; v_ok BOOLEAN; v_retry INTEGER;
BEGIN
  PERFORM platform_private.require_p2g_service();
  IF p_organization_id IS NULL OR NOT platform_private.ai_agent_key_known(p_key) THEN
    RAISE EXCEPTION 'ai_agent_not_found' USING ERRCODE = 'P0002';
  END IF;
  -- Проверки по шагам: порядок вычисления OR в Postgres не обещан, приведение типа идёт только после проверки типа.
  IF p_claim_token IS NULL THEN
    RAISE EXCEPTION 'ai_agent_invalid_sync' USING ERRCODE = '22023';
  END IF;
  IF p_outcome IS NOT NULL THEN
    IF jsonb_typeof(p_outcome) <> 'object' THEN
      RAISE EXCEPTION 'ai_agent_invalid_sync' USING ERRCODE = '22023';
    END IF;
    IF jsonb_typeof(p_outcome -> 'attemptHash') IS DISTINCT FROM 'string' OR jsonb_typeof(p_outcome -> 'ok') IS DISTINCT FROM 'boolean'
      OR jsonb_typeof(p_outcome -> 'retryAfterSeconds') IS DISTINCT FROM 'number'
      OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_outcome) k WHERE k NOT IN ('attemptHash', 'ok', 'retryAfterSeconds')) THEN
      RAISE EXCEPTION 'ai_agent_invalid_sync' USING ERRCODE = '22023';
    END IF;
    IF (p_outcome ->> 'attemptHash') !~ '^[0-9a-f]{64}$' OR (p_outcome ->> 'retryAfterSeconds')::NUMERIC NOT BETWEEN 0 AND 86400 THEN
      RAISE EXCEPTION 'ai_agent_invalid_sync' USING ERRCODE = '22023';
    END IF;
  END IF;
  SELECT * INTO a FROM platform_private.ai_agents x WHERE x.organization_id = p_organization_id AND x.key = p_key FOR UPDATE;
  IF NOT FOUND OR a.sync_lock_token IS DISTINCT FROM p_claim_token THEN
    -- Срок замка вышел, и его взял другой: чужой замок и паузу не трогаем.
    RETURN jsonb_build_object('released', FALSE);
  END IF;
  IF p_outcome IS NULL THEN
    UPDATE platform_private.ai_agents x SET sync_lock_token = NULL, sync_lock_until = NULL WHERE x.id = a.id;
  ELSE
    v_hash := p_outcome ->> 'attemptHash';
    v_ok := (p_outcome ->> 'ok')::BOOLEAN;
    v_retry := round((p_outcome ->> 'retryAfterSeconds')::NUMERIC)::INTEGER;
    -- Неудача уже посчитана при взятии замка: здесь только пауза от момента снятия (или сброс при удаче).
    UPDATE platform_private.ai_agents x SET sync_lock_token = NULL, sync_lock_until = NULL,
      auto_sync_attempt_hash = v_hash,
      auto_sync_failures = CASE WHEN v_ok THEN 0
        WHEN x.auto_sync_attempt_hash = v_hash THEN greatest(x.auto_sync_failures, 1) ELSE 1 END,
      auto_sync_next_at = CASE WHEN v_ok THEN NULL ELSE clock_timestamp() + make_interval(secs => v_retry) END
    WHERE x.id = a.id;
  END IF;
  RETURN jsonb_build_object('released', TRUE);
END
$$;

REVOKE ALL ON FUNCTION platform.ai_agent_runtime_sync_states_v1(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION platform.ai_agent_runtime_sync_claim_v1(UUID, TEXT, INTEGER, TEXT, TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION platform.ai_agent_runtime_sync_release_v1(UUID, TEXT, UUID, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION platform.ai_agent_runtime_sync_states_v1(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION platform.ai_agent_runtime_sync_claim_v1(UUID, TEXT, INTEGER, TEXT, TEXT, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION platform.ai_agent_runtime_sync_release_v1(UUID, TEXT, UUID, JSONB) TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
