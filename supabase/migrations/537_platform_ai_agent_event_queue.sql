-- «ИИ-агенты»: запуск по событию работает только со своим чатом, а пропущенные события не теряются.
--
-- Зачем (проверено по main 423026727).
--   1) Инструменты MCP знают только агента, а не запуск (токен в хранилище Claude один на агента), поэтому 420 разрешала
--      запуску по событию всё, что принадлежит ЛЮБОМУ открытому запуску по событию этого агента, а открытых могло быть до пяти:
--      запуск чата А мог читать чат Б.
--   2) Списки и поиск (лиды, клиенты, задачи, звонки) не называют id и не проверялись: запуск по сообщению незнакомца читал
--      всю организацию.
--   3) Сообщение, попавшее в пятиминутное окно уже идущего запуска, шестое подряд событие и запуск сверх дневного лимита
--      пропадали молча.
--
-- Что меняется.
--   * Резерв: пока у агента открыт запуск по событию (заявка сайта или WhatsApp, до часа: то же окно, что у проверки
--     границы), следующий не стартует (`run_in_progress`). Так «граница события» равна границе одного запуска. Открытым
--     считается и запуск, упавший так, что сессия Claude могла начаться без записи (`ai_agent_event_run_open`).
--   * `ai_agent_event_queue`: одно ожидающее событие на агента и чат (или заявку). `…_event_defer_v1` кладёт,
--     `…_event_claim_v1` отдаёт по одному на свободного агента, `…_event_sweep_v1` (догрузка без id чата) кладёт
--     неотвеченные чаты за два часа вместо одного запуска «обойди всё».
--   * Событие не теряется, если запуск не начался (`rate_limited`, `anthropic_error`, `start_lost` без сессии): строка
--     ждёт пять минут и пробует снова, всего три раза. Пока сессия запуска только создаётся, строка не удаляется, а заявку
--     сайта, чей запуск не успел записать цель (приложение перезапустили), очередь узнаёт по ключу резерва.
--   * Продолжение разговора идёт мимо резерва, поэтому `…_run_follow_up_v1` под тем же замком агента отказывает, пока
--     открыт другой запуск по событию, а продолженный запуск по событию снова считает открытым (`reopened_at`).
--   * `ai_agent_mcp_scope_check_v1`: пока открыт запуск по событию, разрешены справочники без данных клиентов и инструменты
--     с его чатом, лидом и делом. Всё остальное, включая списки и поиск, закрыто. Запуск без записанной цели не читает о
--     клиентах ничего.
--
-- Резерв и проверка границы правятся самопроверяемыми заменами куска (как 420), а не целиком: соседние ветки добавляют в
-- проверку границы свои запреты. Права новых функций — только service_role.

BEGIN;

DO $event_queue_guard$
BEGIN
  IF to_regclass('platform_private.ai_agent_event_queue') IS NOT NULL THEN
    RAISE EXCEPTION 'event_queue_already_applied';
  END IF;
  IF to_regprocedure('platform.ai_agent_mcp_scope_check_v1(uuid,text,text,jsonb)') IS NULL
    OR to_regprocedure('platform.ai_agent_runtime_run_reserve_v1(uuid,text,text,text,uuid,text,text,text,integer,uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.ai_agent_conv_last(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.ai_agent_conversation_ai_allowed(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.ai_agents_off(uuid)') IS NULL
    OR to_regprocedure('platform_private.ai_agents_ensure_rows(uuid)') IS NULL THEN
    RAISE EXCEPTION 'event_queue_prerequisite_missing';
  END IF;
END
$event_queue_guard$;

-- ---------------------------------------------------------------------------
-- 0. Запуск, чья сессия ещё может звать инструменты: одно определение для резерва, очереди и проверки границы.
-- ---------------------------------------------------------------------------
-- Открытый, или упавший так, что сессия Claude могла начаться без записи (ответа на её создание не было либо она не записалась
-- в строку запуска: коды те же, что 515 считает возможным расходом). Час давности проверяют сами запросы.
CREATE FUNCTION platform_private.ai_agent_event_run_open(p_status TEXT, p_error_code TEXT)
RETURNS BOOLEAN LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT COALESCE(p_status IN ('starting', 'running')
    OR (p_status = 'failed' AND p_error_code IN ('create_unconfirmed', 'session_unlinked', 'start_lost')), FALSE)
$$;
REVOKE ALL ON FUNCTION platform_private.ai_agent_event_run_open(TEXT, TEXT)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;

-- Запуск, который не начался: сессии нет и быть не могла (отказ Claude или потерянный старт). Такой событие не покрыл.
CREATE FUNCTION platform_private.ai_agent_run_unstarted(p_status TEXT, p_error_code TEXT, p_session_id TEXT)
RETURNS BOOLEAN LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT COALESCE(p_status = 'failed' AND p_session_id IS NULL
    AND p_error_code IN ('rate_limited', 'anthropic_error', 'start_lost'), FALSE)
$$;
REVOKE ALL ON FUNCTION platform_private.ai_agent_run_unstarted(TEXT, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;

-- Запуск этого события: по записанной цели. Заявка сайта, чей запуск цель записать не успел (приложение перезапустили между
-- резервом и привязкой), узнаётся по ключу резерва `wl:<ref>` или `wl:<ref>:rN`: иначе повтор брал бы тот же ключ, получал
-- «дубль», и заявка пропадала бы через сутки.
CREATE FUNCTION platform_private.ai_agent_run_for_event(p_trigger_ref UUID, p_dedupe_key TEXT, p_trigger_kind TEXT, p_ref UUID)
RETURNS BOOLEAN LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT COALESCE(p_trigger_ref = p_ref OR (p_trigger_ref IS NULL AND p_trigger_kind = 'website_lead'
    AND (p_dedupe_key = 'wl:' || p_ref::TEXT OR p_dedupe_key LIKE 'wl:' || p_ref::TEXT || ':r%')), FALSE)
$$;
REVOKE ALL ON FUNCTION platform_private.ai_agent_run_for_event(UUID, TEXT, TEXT, UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;

-- Когда продолжили разговор запуска по событию: час «открытости» считается отсюда, а не только от старта.
ALTER TABLE platform_private.ai_agent_runs ADD COLUMN reopened_at TIMESTAMPTZ;

-- ---------------------------------------------------------------------------
-- 1. Резерв: по событию у агента открыт только один запуск.
-- ---------------------------------------------------------------------------
DO $event_queue_reserve$
DECLARE
  sig CONSTANT TEXT := 'platform.ai_agent_runtime_run_reserve_v1(uuid,text,text,text,uuid,text,text,text,integer,uuid,uuid)';
  anchor CONSTANT TEXT := $o1$  -- a420: событие с id (`wl:<uuid>`, `wa:<uuid>:<окно>`) не ждёт чужого запуска: каждый запуск видит только своё событие.
  -- Пять открытых запусков одного вида — предел расхода; событие без id (обход по таймеру) и шестое ждут, как раньше.
  IF p_trigger_kind IN ('website_lead', 'whatsapp_inbound')
    AND NOT (COALESCE(p_dedupe_key, '') ~ '^(wl:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|wa:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9]+)$'
      AND (SELECT count(*) FROM platform_private.ai_agent_runs q
        WHERE q.organization_id = p_organization_id AND q.agent_key = p_key AND q.trigger_kind = p_trigger_kind
          AND q.status IN ('starting', 'running') AND q.started_at > clock_timestamp() - INTERVAL '15 minutes') < 5) THEN
    -- Открытый запуск старше 15 минут не блокирует: закрывает его сверка, а если она не дошла, события не должны вставать.
    SELECT r.id INTO v_existing FROM platform_private.ai_agent_runs r
    WHERE r.organization_id = p_organization_id AND r.agent_key = p_key AND r.trigger_kind = p_trigger_kind
      AND r.status IN ('starting', 'running') AND r.started_at > clock_timestamp() - INTERVAL '15 minutes'
    ORDER BY r.started_at DESC LIMIT 1;$o1$;
  replacement CONSTANT TEXT := $n1$  -- Очередь событий (ai_agent_event_queue): по событию у агента открыт только один запуск. Инструменты MCP не различают запуски одного агента, поэтому
  -- «только свой чат» держится тем, что запуск один; остальные события ждут в очереди. Окно тот же
  -- час, что у проверки границы: пока запуск считается открытым там, новый не начинается здесь.
  IF p_trigger_kind IN ('website_lead', 'whatsapp_inbound') THEN
    SELECT r.id INTO v_existing FROM platform_private.ai_agent_runs r
    WHERE r.organization_id = p_organization_id AND r.agent_key = p_key AND r.trigger_kind IN ('website_lead', 'whatsapp_inbound')
      AND platform_private.ai_agent_event_run_open(r.status, r.error_code)
      AND COALESCE(r.reopened_at, r.started_at) > clock_timestamp() - INTERVAL '1 hour'
    ORDER BY r.started_at DESC LIMIT 1;$n1$;
  body TEXT;
BEGIN
  body := pg_get_functiondef(to_regprocedure(sig));
  IF position('ai_agent_event_queue' IN body) > 0 THEN
    RAISE EXCEPTION 'event_queue_already_applied';
  END IF;
  IF (length(body) - length(replace(body, anchor, ''))) / length(anchor) <> 1 THEN
    RAISE EXCEPTION 'event_queue_reserve_anchor_drift';
  END IF;
  EXECUTE replace(body, anchor, replacement);
END
$event_queue_reserve$;

-- ---------------------------------------------------------------------------
-- 2. Очередь отложенных событий.
-- ---------------------------------------------------------------------------
CREATE TABLE platform_private.ai_agent_event_queue (
  organization_id UUID NOT NULL,
  agent_key TEXT NOT NULL,
  trigger_kind TEXT NOT NULL CHECK (trigger_kind IN ('website_lead', 'whatsapp_inbound')),
  -- Беседа WhatsApp или заявка сайта, как у `ai_agent_runs.trigger_ref`.
  ref UUID NOT NULL,
  -- Первое ожидание (порядок очереди) и последнее событие: запуск, начатый после него, всё уже увидит.
  queued_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  requested_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  attempted_at TIMESTAMPTZ,
  PRIMARY KEY (organization_id, agent_key, trigger_kind, ref),
  CONSTRAINT ai_agent_event_queue_agent_fkey FOREIGN KEY (organization_id, agent_key)
    REFERENCES platform_private.ai_agents(organization_id, key) ON DELETE RESTRICT
);
ALTER TABLE platform_private.ai_agent_event_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.ai_agent_event_queue FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE platform_private.ai_agent_event_queue
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;

CREATE INDEX ai_agent_runs_trigger_ref_idx ON platform_private.ai_agent_runs (organization_id, agent_key, trigger_ref)
  WHERE trigger_ref IS NOT NULL;

-- Чат, на который стоит будить агента: открыт, последнее слово за клиентом, ИИ может его читать, лид не тестовый и нет
-- ждущего черновика этого агента от запуска, начатого после сообщения. Черновик запуска, начатого раньше, сообщение не
-- закрывает: тот запуск мог его не видеть.
CREATE FUNCTION platform_private.ai_agent_event_chat_waiting(p_organization_id UUID, p_conversation_id UUID, p_agent_key TEXT)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM platform.communication_conversations AS cv
    CROSS JOIN LATERAL platform_private.ai_agent_conv_last(cv.organization_id, cv.id) AS lm
    WHERE cv.organization_id = p_organization_id AND cv.id = p_conversation_id AND cv.status = 'open'
      AND lm.direction = 'inbound'
      AND platform_private.ai_agent_conversation_ai_allowed(cv.organization_id, cv.id)
      AND NOT EXISTS (SELECT 1 FROM platform.leads AS l WHERE l.organization_id = cv.organization_id
        AND l.id = cv.canonical_lead_id AND l.is_test)
      AND NOT EXISTS (SELECT 1 FROM platform_private.ai_agent_drafts AS d
        JOIN platform_private.ai_agent_runs AS r ON r.organization_id = d.organization_id AND r.id = d.run_id
        WHERE d.organization_id = cv.organization_id AND d.agent_key = p_agent_key AND d.conversation_id = cv.id
          AND d.status = 'pending' AND r.started_at >= lm.at))
$$;
REVOKE ALL ON FUNCTION platform_private.ai_agent_event_chat_waiting(UUID, UUID, TEXT)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;

-- Событие не стартовало (идёт другой запуск, то же пятиминутное окно, дневной лимит): запомнить на потом. Повтор того же
-- чата не плодит строк, только помечает, что появилось новое.
CREATE FUNCTION platform.ai_agent_runtime_event_defer_v1(p_organization_id UUID, p_key TEXT, p_trigger_kind TEXT, p_ref UUID)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM platform_private.require_p2g_service();
  IF p_organization_id IS NULL OR NOT platform_private.ai_agent_key_known(p_key) OR p_ref IS NULL
    OR p_trigger_kind IS NULL OR p_trigger_kind NOT IN ('website_lead', 'whatsapp_inbound') THEN
    RAISE EXCEPTION 'ai_agent_invalid_run' USING ERRCODE = '22023';
  END IF;
  PERFORM platform_private.ai_agents_ensure_rows(p_organization_id);
  INSERT INTO platform_private.ai_agent_event_queue (organization_id, agent_key, trigger_kind, ref)
  VALUES (p_organization_id, p_key, p_trigger_kind, p_ref)
  ON CONFLICT (organization_id, agent_key, trigger_kind, ref) DO UPDATE SET requested_at = clock_timestamp();
  RETURN jsonb_build_object('queued', TRUE);
END
$$;

-- Что запускать сейчас: не больше одного события на агента без открытого запуска по событию. Попутно убирает то, что
-- запускать незачем. `busy` — агенты, у которых очередь есть, но мешает открытый запуск: приложение закроет законченные.
CREATE FUNCTION platform.ai_agent_runtime_event_claim_v1(p_organization_id UUID)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_items JSONB; v_busy JSONB;
BEGIN
  PERFORM platform_private.require_p2g_service();
  IF p_organization_id IS NULL THEN
    RAISE EXCEPTION 'ai_agent_invalid_run' USING ERRCODE = '22023';
  END IF;
  IF platform_private.ai_agents_off(p_organization_id) THEN
    RETURN jsonb_build_object('items', '[]'::JSONB, 'busy', '[]'::JSONB);
  END IF;
  -- Старше суток; запуск после события уже был (не начавшийся и ещё создающий сессию не считаются: старт может не
  -- состояться); три попытки не начались (они видны в «Запусках»); агент выключен или это событие не слушает; в чате
  -- отвечать нечего.
  DELETE FROM platform_private.ai_agent_event_queue AS q
  WHERE q.organization_id = p_organization_id AND (
    q.requested_at < clock_timestamp() - INTERVAL '24 hours'
    OR EXISTS (SELECT 1 FROM platform_private.ai_agent_runs AS r WHERE r.organization_id = q.organization_id
      AND r.agent_key = q.agent_key
      AND platform_private.ai_agent_run_for_event(r.trigger_ref, r.dedupe_key, q.trigger_kind, q.ref)
      AND r.started_at >= q.requested_at
      AND NOT (r.status = 'starting' AND r.claude_session_id IS NULL)
      AND NOT platform_private.ai_agent_run_unstarted(r.status, r.error_code, r.claude_session_id))
    OR (SELECT count(*) FROM platform_private.ai_agent_runs AS r WHERE r.organization_id = q.organization_id
      AND r.agent_key = q.agent_key
      AND platform_private.ai_agent_run_for_event(r.trigger_ref, r.dedupe_key, q.trigger_kind, q.ref)
      AND r.started_at >= q.requested_at
      AND platform_private.ai_agent_run_unstarted(r.status, r.error_code, r.claude_session_id)) >= 3
    OR NOT EXISTS (SELECT 1 FROM platform_private.ai_agents AS a WHERE a.organization_id = q.organization_id
      AND a.key = q.agent_key AND a.enabled
      AND ((q.trigger_kind = 'website_lead' AND a.trigger_website_lead)
        OR (q.trigger_kind = 'whatsapp_inbound' AND a.trigger_whatsapp_inbound)))
    OR (q.trigger_kind = 'whatsapp_inbound'
      AND NOT platform_private.ai_agent_event_chat_waiting(q.organization_id, q.ref, q.agent_key)));
  WITH waiting AS (
    SELECT q.*, EXISTS (SELECT 1 FROM platform_private.ai_agent_runs AS r WHERE r.organization_id = q.organization_id
      AND r.agent_key = q.agent_key AND r.trigger_kind IN ('website_lead', 'whatsapp_inbound')
      AND platform_private.ai_agent_event_run_open(r.status, r.error_code)
      AND COALESCE(r.reopened_at, r.started_at) > clock_timestamp() - INTERVAL '1 hour') AS busy,
      -- Запуск только что не начался: повтор не раньше чем через пять минут (одно пятиминутное окно ключа).
      EXISTS (SELECT 1 FROM platform_private.ai_agent_runs AS r WHERE r.organization_id = q.organization_id
        AND r.agent_key = q.agent_key
        AND platform_private.ai_agent_run_for_event(r.trigger_ref, r.dedupe_key, q.trigger_kind, q.ref)
        AND r.started_at >= q.requested_at
        AND r.started_at > clock_timestamp() - INTERVAL '5 minutes'
        AND platform_private.ai_agent_run_unstarted(r.status, r.error_code, r.claude_session_id)) AS cooling,
      -- Сколько раз это событие уже не началось: ключ дедупликации повтора должен отличаться (у заявки сайта он один).
      (SELECT count(*)::INTEGER FROM platform_private.ai_agent_runs AS r WHERE r.organization_id = q.organization_id
        AND r.agent_key = q.agent_key
        AND platform_private.ai_agent_run_for_event(r.trigger_ref, r.dedupe_key, q.trigger_kind, q.ref)
        AND platform_private.ai_agent_run_unstarted(r.status, r.error_code, r.claude_session_id)) AS retry
    FROM platform_private.ai_agent_event_queue AS q WHERE q.organization_id = p_organization_id
  ), picked AS (
    SELECT DISTINCT ON (w.agent_key) w.agent_key, w.trigger_kind, w.ref, w.retry
    FROM waiting AS w WHERE NOT w.busy AND NOT w.cooling
    -- Раньше идёт то, что дольше ждёт с последней попытки (или с постановки): пробованная строка не уступает новым.
    ORDER BY w.agent_key, COALESCE(w.attempted_at, w.queued_at), w.ref
  ), touched AS (
    UPDATE platform_private.ai_agent_event_queue AS q SET attempted_at = clock_timestamp()
    FROM picked AS p WHERE q.organization_id = p_organization_id AND q.agent_key = p.agent_key
      AND q.trigger_kind = p.trigger_kind AND q.ref = p.ref
    RETURNING q.agent_key, q.trigger_kind, q.ref, p.retry
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object('agentKey', t.agent_key, 'kind', t.trigger_kind, 'ref', t.ref, 'retry', t.retry)
      ORDER BY t.agent_key), '[]'::JSONB),
    COALESCE((SELECT jsonb_agg(DISTINCT w.agent_key) FROM waiting AS w WHERE w.busy), '[]'::JSONB)
  INTO v_items, v_busy FROM touched AS t;
  RETURN jsonb_build_object('items', v_items, 'busy', v_busy);
END
$$;

-- Догрузка без id чата (пропущенный вебхук, пачка): вместо одного запуска «обойди все чаты» — в очередь неотвеченные чаты за
-- два часа, не больше двадцати на агента. Новое сообщение обновляет уже стоящую строку, чтобы прошлый запуск не считался
-- её покрывшим.
CREATE FUNCTION platform.ai_agent_runtime_event_sweep_v1(p_organization_id UUID)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_queued INTEGER;
BEGIN
  PERFORM platform_private.require_p2g_service();
  IF p_organization_id IS NULL THEN
    RAISE EXCEPTION 'ai_agent_invalid_run' USING ERRCODE = '22023';
  END IF;
  INSERT INTO platform_private.ai_agent_event_queue AS q (organization_id, agent_key, trigger_kind, ref, requested_at)
  SELECT p_organization_id, a.key, 'whatsapp_inbound', c.conversation_id, c.at
  FROM platform_private.ai_agents AS a
  CROSS JOIN LATERAL (
    SELECT i.conversation_id, i.at
    FROM (SELECT m.conversation_id, max(m.created_at) AS at FROM platform.communication_messages AS m
      WHERE m.organization_id = p_organization_id AND m.direction = 'inbound'
        AND m.created_at > clock_timestamp() - INTERVAL '2 hours'
      GROUP BY m.conversation_id) AS i
    WHERE platform_private.ai_agent_event_chat_waiting(p_organization_id, i.conversation_id, a.key)
      AND NOT EXISTS (SELECT 1 FROM platform_private.ai_agent_runs AS r WHERE r.organization_id = p_organization_id
        AND r.agent_key = a.key AND r.trigger_ref = i.conversation_id AND r.started_at >= i.at
        AND NOT platform_private.ai_agent_run_unstarted(r.status, r.error_code, r.claude_session_id))
    ORDER BY i.at DESC LIMIT 20) AS c
  WHERE a.organization_id = p_organization_id AND a.enabled AND a.trigger_whatsapp_inbound
  ON CONFLICT (organization_id, agent_key, trigger_kind, ref) DO UPDATE SET requested_at = EXCLUDED.requested_at
    WHERE q.requested_at < EXCLUDED.requested_at;
  GET DIAGNOSTICS v_queued = ROW_COUNT;
  RETURN jsonb_build_object('queued', v_queued);
END
$$;

-- Продолжение разговора идёт мимо резерва. Под тем же замком агента: пока открыт другой запуск по событию, нельзя
-- (открыты были бы оба, и каждый видел бы чат другого); продолженный запуск по событию сразу снова открыт.
CREATE FUNCTION platform.ai_agent_runtime_run_follow_up_v1(p_organization_id UUID, p_run_id UUID)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE r platform_private.ai_agent_runs;
BEGIN
  PERFORM platform_private.require_p2g_service();
  SELECT * INTO r FROM platform_private.ai_agent_runs AS x WHERE x.organization_id = p_organization_id AND x.id = p_run_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ai_agent_run_not_found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM 1 FROM platform_private.ai_agents AS x WHERE x.organization_id = r.organization_id AND x.key = r.agent_key
    FOR UPDATE;
  SELECT * INTO r FROM platform_private.ai_agent_runs AS x WHERE x.id = r.id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM platform_private.ai_agent_runs AS o WHERE o.organization_id = r.organization_id
      AND o.agent_key = r.agent_key AND o.id <> r.id AND o.trigger_kind IN ('website_lead', 'whatsapp_inbound')
      AND platform_private.ai_agent_event_run_open(o.status, o.error_code)
      AND COALESCE(o.reopened_at, o.started_at) > clock_timestamp() - INTERVAL '1 hour') THEN
    RETURN jsonb_build_object('allowed', FALSE, 'reason', 'run_in_progress');
  END IF;
  IF r.trigger_kind IN ('website_lead', 'whatsapp_inbound') THEN
    UPDATE platform_private.ai_agent_runs AS x SET reopened_at = clock_timestamp() WHERE x.id = r.id;
    IF r.status <> 'running' THEN
      PERFORM platform.ai_agent_runtime_run_update_v1(p_organization_id, p_run_id,
        jsonb_build_object('status', 'running', 'lastReconciledAt', clock_timestamp()));
    END IF;
  END IF;
  RETURN jsonb_build_object('allowed', TRUE, 'previousStatus', r.status);
END
$$;

REVOKE ALL ON FUNCTION platform.ai_agent_runtime_run_follow_up_v1(UUID, UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT EXECUTE ON FUNCTION platform.ai_agent_runtime_run_follow_up_v1(UUID, UUID) TO service_role;
REVOKE ALL ON FUNCTION platform.ai_agent_runtime_event_defer_v1(UUID, TEXT, TEXT, UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT EXECUTE ON FUNCTION platform.ai_agent_runtime_event_defer_v1(UUID, TEXT, TEXT, UUID) TO service_role;
REVOKE ALL ON FUNCTION platform.ai_agent_runtime_event_claim_v1(UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT EXECUTE ON FUNCTION platform.ai_agent_runtime_event_claim_v1(UUID) TO service_role;
REVOKE ALL ON FUNCTION platform.ai_agent_runtime_event_sweep_v1(UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT EXECUTE ON FUNCTION platform.ai_agent_runtime_event_sweep_v1(UUID) TO service_role;

-- ---------------------------------------------------------------------------
-- 3. Граница события: что можно открытому запуску по событию. Замены кусков, а не вся функция: перед разделом «тот же
-- человек» соседние ветки вставляют свои запреты, они остаются и действуют раньше.
-- ---------------------------------------------------------------------------
DO $event_queue_scope$
DECLARE
  sig CONSTANT TEXT := 'platform.ai_agent_mcp_scope_check_v1(uuid,text,text,jsonb)';
  person CONSTANT TEXT := $o1$  -- Тот же человек: беседы и дела его лидов, клиент его лидов, бесед и дел.
$o1$;
  rules CONSTANT TEXT := $n1$  -- Очередь событий (ai_agent_event_queue): запуск по событию один (резерв), поэтому всё ниже сверяется с его чатом,
  -- лидом и делом. Справочники без данных клиентов и сигнал сотрудникам открыты всегда.
  IF p_tool IN ('get_my_settings', 'search_knowledge', 'search_catalog', 'get_company_facts', 'list_staff', 'notify_staff') THEN
    RETURN jsonb_build_object('scoped', TRUE, 'allowed', TRUE, 'reason', NULL);
  END IF;
  -- Всё прочее, кроме инструментов с названным чатом, лидом, делом, клиентом или документом, читает всю организацию:
  -- списки, поиск, отчёты, партнёры.
  IF p_tool NOT IN ('get_lead_dossier', 'get_case_dossier', 'get_lead', 'get_case', 'get_client_card', 'get_conversation',
    'get_case_chat', 'get_document_file', 'add_note', 'send_message', 'propose_next_step', 'create_task', 'recent_calls',
    'list_tasks', 'get_case_anketa', 'payments_summary', 'propose_document_review', 'propose_document_deadlines',
    'propose_university', 'propose_stage') THEN
    RETURN jsonb_build_object('scoped', TRUE, 'allowed', FALSE, 'reason', 'listing');
  END IF;
  -- Цель не записана: своего чата у запуска нет. Задачу без лида и дела поставить можно, прочитать нельзя ничего.
  IF v_scoped = 0 THEN
    IF p_tool = 'create_task' AND NOT (v_args ?| ARRAY['lead_id', 'case_id']) THEN
      RETURN jsonb_build_object('scoped', TRUE, 'allowed', TRUE, 'reason', NULL);
    END IF;
    RETURN jsonb_build_object('scoped', TRUE, 'allowed', FALSE, 'reason', 'sweep');
  END IF;
  -- Без id эти три читают всю организацию: задачи, звонки (фильтруются только по лиду) и платежи.
  IF (p_tool = 'recent_calls' AND NOT v_args ? 'lead_id')
    OR (p_tool = 'list_tasks' AND NOT (v_args ?| ARRAY['lead_id', 'case_id']))
    OR (p_tool = 'payments_summary' AND NOT v_args ? 'case_id') THEN
    RETURN jsonb_build_object('scoped', TRUE, 'allowed', FALSE, 'reason', 'listing');
  END IF;

  -- Тот же человек: беседы и дела его лидов, клиент его лидов, бесед и дел.
$n1$;
  -- Прежние правила «обхода» и списка чатов: их целиком заменяют правила выше.
  sweep_head CONSTANT TEXT := $o2$  -- Запуск «обход» (событие без id) и больше ничего: цели нет, закрыты только три инструмента, которыми данные уходят
  -- или раскрываются целиком. Если рядом есть запуск с известной целью, действуют общие правила.
  IF v_scoped = 0 AND p_tool NOT IN ('send_message', 'get_document_file', 'get_case_chat') THEN
    RETURN jsonb_build_object('scoped', TRUE, 'allowed', TRUE, 'reason', NULL);
  END IF;

  IF p_tool = 'list_conversations' THEN
    RETURN jsonb_build_object('scoped', TRUE, 'allowed', FALSE, 'reason', 'listing');
  END IF;

$o2$;
  live_old CONSTANT TEXT := $o4$      AND x.status IN ('starting', 'running') AND x.started_at > clock_timestamp() - INTERVAL '1 hour'
$o4$;
  live_new CONSTANT TEXT := $n4$      AND platform_private.ai_agent_event_run_open(x.status, x.error_code)
      AND COALESCE(x.reopened_at, x.started_at) > clock_timestamp() - INTERVAL '1 hour'
$n4$;
  sweep_tail CONSTANT TEXT := $o3$  -- Три инструмента запуска «обход» без цели в аргументах (нечего сверять) тоже закрыты.
  IF v_scoped = 0 THEN
    RETURN jsonb_build_object('scoped', TRUE, 'allowed', FALSE, 'reason', 'sweep');
  END IF;
$o3$;
  body TEXT;
  piece TEXT;
BEGIN
  body := pg_get_functiondef(to_regprocedure(sig));
  IF position('ai_agent_event_queue' IN body) > 0 THEN
    RAISE EXCEPTION 'event_queue_already_applied';
  END IF;
  FOREACH piece IN ARRAY ARRAY[person, live_old, sweep_head, sweep_tail] LOOP
    IF (length(body) - length(replace(body, piece, ''))) / length(piece) <> 1 THEN
      RAISE EXCEPTION 'event_queue_scope_check_drift';
    END IF;
  END LOOP;
  EXECUTE replace(replace(replace(replace(body, person, rules), live_old, live_new), sweep_head, ''), sweep_tail, '');
END
$event_queue_scope$;

NOTIFY pgrst, 'reload schema';

COMMIT;
