-- 483 «Рассылка из воронки продаж» (решение владельца 27.12, ADR 0039; docs/design/v3/product.md «27.12»). Админ выбирает
-- людей на /pipeline и отправляет им один текст с рабочего номера WhatsApp (Wazzup): только тем, кто нам уже писал и сейчас
-- не ждёт нашего ответа, по одному
-- с паузой 60-120 с, не больше 50 в сутки, только 09:00-20:00 по Бишкеку, одна рассылка за раз. Выключатель по умолчанию
-- ВЫКЛЮЧЕН: после миграции ничего не уходит, пока админ не включит его и не заработает фоновый отправщик.
--
-- Своего пути отправки нет. На каждый тик база делает то же, что «Ответить» в чате (авторизация от имени создателя рассылки ->
-- работа в очереди), а отправщик берёт её точным захватом и завершает теми же функциями (424). Неизвестный итог не повторяется
-- никогда; повторно предлагается только работа, которую никто не захватывал (провайдер её не видел), а брошенная такая работа
-- снимается с очереди (приём 276), чтобы никто не отправил её позже; в чате сотрудника такая снятая работа не показывается
-- (раздел 4 правит состояние чата 276 так же, как 276 скрывает снятые автоответы). Таблицы - в platform_private, прямого
-- доступа нет ни у кого. Повторный запуск отказывает `a483_already_applied`.
BEGIN;

DO $a483_anchor$
BEGIN
  IF to_regclass('platform_private.wazzup_chat_bindings') IS NULL
    OR to_regclass('platform_private.wazzup_send_bindings') IS NULL
    OR to_regclass('platform_private.whatsapp_transport_state') IS NULL
    OR to_regprocedure('platform_private.require_admin_actor(uuid,text)') IS NULL
    OR to_regprocedure('platform_private.require_p2g_service()') IS NULL
    OR to_regprocedure('platform_private.staff_membership_identity(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.staff_has_permission(uuid,uuid,text)') IS NULL
    OR to_regprocedure('platform_private.p3c_request_child_id(uuid,text)') IS NULL
    OR to_regprocedure('platform_private.p3c_enqueue_authenticated_work(uuid,platform.durable_work_kind,uuid,uuid,text,integer,uuid,platform.durable_work_operation,uuid,uuid,text)') IS NULL
    OR to_regprocedure('platform_private.p2g_dead_letter_work(uuid,uuid,text,text,uuid)') IS NULL
    OR to_regprocedure('platform_private.p2g_open_unknown_review(uuid,uuid,text,text,uuid)') IS NULL
    OR to_regprocedure('platform_private.whatsapp_manual_send_allowed(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.manual_whatsapp_send_not_found_settled(uuid,uuid)') IS NULL
  THEN
    RAISE EXCEPTION 'a483_anchor_drift: the manual send over Wazzup (migrations 266, 276, 424) is not applied' USING ERRCODE = '55000';
  END IF;
  IF to_regclass('platform_private.funnel_broadcast_settings') IS NOT NULL
    OR to_regprocedure('platform.funnel_broadcast_tick_v1(uuid,uuid)') IS NOT NULL
  THEN
    RAISE EXCEPTION 'a483_already_applied' USING ERRCODE = '55000';
  END IF;
END
$a483_anchor$;

-- ---------------------------------------------------------------------------
-- 1. Таблицы.
-- ---------------------------------------------------------------------------
-- Строка на организацию: выключатель, когда отзывался отправщик и когда можно слать следующее (пауза общая для всех рассылок).
CREATE TABLE platform_private.funnel_broadcast_settings (
  organization_id UUID PRIMARY KEY REFERENCES platform.organizations(id) ON DELETE RESTRICT,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  worker_seen_at TIMESTAMPTZ,
  next_send_at TIMESTAMPTZ
);

CREATE TABLE platform_private.funnel_broadcasts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES platform.organizations(id) ON DELETE RESTRICT,
  created_by_membership_id UUID NOT NULL,
  body_text TEXT NOT NULL CHECK (char_length(body_text) BETWEEN 1 AND 3000),
  status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'paused', 'stopped', 'finished')),
  hold_reason TEXT CHECK (hold_reason IN ('admin', 'switch_off', 'failures', 'creator_not_admin')),
  request_id UUID NOT NULL,
  input_sha256 TEXT NOT NULL CHECK (input_sha256 ~ '^[0-9a-f]{64}$'),
  queued_count INTEGER NOT NULL DEFAULT 0 CHECK (queued_count >= 0),
  skipped_count INTEGER NOT NULL DEFAULT 0 CHECK (skipped_count >= 0),
  resumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
  CONSTRAINT funnel_broadcasts_hold_check CHECK ((status IN ('paused', 'stopped')) = (hold_reason IS NOT NULL)),
  CONSTRAINT funnel_broadcasts_organization_id_id_key UNIQUE (organization_id, id),
  CONSTRAINT funnel_broadcasts_request_key UNIQUE (organization_id, request_id),
  CONSTRAINT funnel_broadcasts_creator_fkey FOREIGN KEY (organization_id, created_by_membership_id)
    REFERENCES platform.organization_memberships(organization_id, id) ON DELETE RESTRICT
);
-- Одна рассылка за раз.
CREATE UNIQUE INDEX funnel_broadcasts_one_active_key ON platform_private.funnel_broadcasts (organization_id)
  WHERE status IN ('running', 'paused');
CREATE INDEX funnel_broadcasts_recent_idx ON platform_private.funnel_broadcasts (organization_id, created_at DESC);

CREATE TABLE platform_private.funnel_broadcast_recipients (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL,
  broadcast_id UUID NOT NULL,
  position INTEGER NOT NULL CHECK (position > 0),
  lead_id UUID NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued', 'sending', 'sent', 'failed', 'unknown', 'skipped')),
  reason_code TEXT CHECK (reason_code ~ '^[a-z][a-z0-9_]{0,63}$'),
  conversation_id UUID,
  manual_send_authorization_id UUID,
  work_item_id UUID,
  authorized_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  settled_at TIMESTAMPTZ,
  CONSTRAINT funnel_broadcast_recipients_position_key UNIQUE (broadcast_id, position),
  CONSTRAINT funnel_broadcast_recipients_lead_key UNIQUE (broadcast_id, lead_id),
  CONSTRAINT funnel_broadcast_recipients_sending_check CHECK (status <> 'sending' OR (conversation_id IS NOT NULL
    AND manual_send_authorization_id IS NOT NULL AND work_item_id IS NOT NULL AND authorized_at IS NOT NULL)),
  CONSTRAINT funnel_broadcast_recipients_broadcast_fkey FOREIGN KEY (organization_id, broadcast_id)
    REFERENCES platform_private.funnel_broadcasts(organization_id, id) ON DELETE RESTRICT,
  CONSTRAINT funnel_broadcast_recipients_authorization_fkey FOREIGN KEY (organization_id, manual_send_authorization_id, conversation_id)
    REFERENCES platform.manual_send_authorizations(organization_id, id, conversation_id) ON DELETE RESTRICT,
  CONSTRAINT funnel_broadcast_recipients_work_fkey FOREIGN KEY (organization_id, work_item_id)
    REFERENCES platform_private.durable_work_items(organization_id, id) ON DELETE RESTRICT
);
-- Не больше одного сообщения в пути на организацию: даже ошибка в коде не отправит два сразу.
CREATE UNIQUE INDEX funnel_broadcast_recipients_one_sending_key ON platform_private.funnel_broadcast_recipients (organization_id)
  WHERE status = 'sending';
CREATE INDEX funnel_broadcast_recipients_queue_idx ON platform_private.funnel_broadcast_recipients (broadcast_id, status, position);
CREATE INDEX funnel_broadcast_recipients_day_idx ON platform_private.funnel_broadcast_recipients (organization_id, authorized_at)
  WHERE authorized_at IS NOT NULL;

ALTER TABLE platform_private.funnel_broadcast_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.funnel_broadcast_settings FORCE ROW LEVEL SECURITY;
ALTER TABLE platform_private.funnel_broadcasts ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.funnel_broadcasts FORCE ROW LEVEL SECURITY;
ALTER TABLE platform_private.funnel_broadcast_recipients ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.funnel_broadcast_recipients FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE platform_private.funnel_broadcast_settings, platform_private.funnel_broadcasts,
  platform_private.funnel_broadcast_recipients FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;

-- ---------------------------------------------------------------------------
-- 2. Правила рассылки (внутренние функции).
-- ---------------------------------------------------------------------------
-- Пределы в одном месте: не больше 50 в сутки, отправка с 09:00 до 20:00.
CREATE FUNCTION platform_private.funnel_broadcast_limits()
RETURNS TABLE(daily_limit INTEGER, window_start_hour INTEGER, window_end_hour INTEGER)
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = '' AS $$ SELECT 50, 9, 20 $$;

-- Единственные «часы» окна отправки. Вынесены отдельно, чтобы тест подменял их в своей откатываемой транзакции.
CREATE FUNCTION platform_private.funnel_broadcast_local_hour() RETURNS INTEGER
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT EXTRACT(HOUR FROM statement_timestamp() AT TIME ZONE 'Asia/Bishkek')::INTEGER $$;

-- Один замок на организацию для создания, паузы, выключателя и тика.
CREATE FUNCTION platform_private.funnel_broadcast_lock(p_organization_id UUID) RETURNS VOID
LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$ SELECT pg_advisory_xact_lock(hashtextextended('evo:funnel-broadcast:' || p_organization_id::TEXT, 0)) $$;

-- Сколько сообщений авторизовано за сегодняшние сутки Бишкека (это и есть расход суточного предела).
CREATE FUNCTION platform_private.funnel_broadcast_today_count(p_organization_id UUID) RETURNS INTEGER
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT count(*)::INTEGER FROM platform_private.funnel_broadcast_recipients r
  WHERE r.organization_id = p_organization_id
    AND r.authorized_at >= (date_trunc('day', statement_timestamp() AT TIME ZONE 'Asia/Bishkek') AT TIME ZONE 'Asia/Bishkek')
$$;

CREATE FUNCTION platform_private.funnel_broadcast_sender_online(p_organization_id UUID) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM platform_private.funnel_broadcast_settings s
    WHERE s.organization_id = p_organization_id AND s.worker_seen_at >= statement_timestamp() - INTERVAL '5 minutes')
$$;

-- Время проверки канала, если с него сейчас можно отправить (как в ручном ответе: путь wazzup, отправка включена, канал
-- WhatsApp активен и проверен не больше 10 минут назад), иначе NULL.
CREATE FUNCTION platform_private.funnel_broadcast_channel_observed_at(p_organization_id UUID) RETURNS TIMESTAMPTZ
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT c.observed_at FROM platform_private.whatsapp_transport_state s
  JOIN platform_private.wazzup_channels c ON c.organization_id = s.organization_id AND c.transport = 'whatsapp'
  WHERE s.organization_id = p_organization_id AND s.active_transport = 'wazzup' AND s.send_enabled
    AND c.state = 'active' AND c.observed_at >= statement_timestamp() - INTERVAL '10 minutes'
$$;

-- Создатель рассылки, если он всё ещё действующий системный администратор с правом отправки, иначе ни одной строки.
CREATE FUNCTION platform_private.funnel_broadcast_creator(p_organization_id UUID, p_membership_id UUID)
RETURNS TABLE(profile_id UUID, auth_user_id UUID)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT i.profile_id, i.auth_user_id
  FROM platform_private.staff_membership_identity(p_organization_id, p_membership_id) AS i
  WHERE i.system_role = 'admin'
    AND platform_private.staff_has_permission(p_organization_id, p_membership_id, 'communication.manual.send')
$$;

-- Кому можно (один ответ на лид): открытый продажный чат WhatsApp Wazzup с однозначной привязкой и хотя бы одним входящим
-- (предикат карточки лида, миграция 467, суженный до transport = 'whatsapp'); из нескольких - с самым свежим входящим.
-- p_lead_ids = NULL - все лиды организации.
CREATE FUNCTION platform_private.funnel_broadcast_leads(p_organization_id UUID, p_lead_ids UUID[])
RETURNS TABLE(lead_id UUID, conversation_id UUID)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT DISTINCT ON (l.id) l.id, c.id
  FROM platform.leads AS l
  JOIN platform.communication_conversations AS c
    ON c.organization_id = l.organization_id AND c.canonical_lead_id = l.id AND c.canonical_client_id = l.client_id
   AND c.queue = 'sales' AND c.sales_authority_source = 'platform_intake' AND c.status = 'open'
  JOIN platform_private.wazzup_channels AS ch
    ON ch.organization_id = c.organization_id AND ch.channel_id = c.wazzup_channel_id AND ch.transport = 'whatsapp'
  JOIN platform_private.wazzup_chat_bindings AS b
    ON b.organization_id = c.organization_id AND b.conversation_id = c.id AND b.channel_id = c.wazzup_channel_id
   AND b.identity_state <> 'ambiguous'
  JOIN LATERAL (
    SELECT m.id, m.created_at FROM platform.communication_messages AS m
    WHERE m.organization_id = c.organization_id AND m.conversation_id = c.id AND m.direction = 'inbound'
    ORDER BY m.created_at DESC, m.id DESC
    LIMIT 1
  ) AS inbound ON TRUE
  WHERE l.organization_id = p_organization_id AND (p_lead_ids IS NULL OR l.id = ANY (p_lead_ids))
  ORDER BY l.id, inbound.created_at DESC, inbound.id DESC
$$;

-- Кто-то уже пишет в этом чате после запуска рассылки - её текст туда не лезет.
CREATE FUNCTION platform_private.funnel_broadcast_chat_active(p_organization_id UUID, p_conversation_id UUID, p_since TIMESTAMPTZ)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM platform.communication_messages m
    WHERE m.organization_id = p_organization_id AND m.conversation_id = p_conversation_id AND m.created_at > p_since)
$$;

-- Клиент ждёт нашего ответа: последним в чате писал он (то же правило, что «ждёт ответа» в Inbox, 279). Таким не шлём:
-- после рассылки чат выглядел бы отвеченным, и вопрос клиента потерялся бы (решение владельца 27.12, «Не слать им»).
CREATE FUNCTION platform_private.funnel_broadcast_waiting(p_organization_id UUID, p_conversation_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE((SELECT m.direction = 'inbound' FROM platform.communication_messages m
    WHERE m.organization_id = p_organization_id AND m.conversation_id = p_conversation_id
    ORDER BY m.created_at DESC, m.id DESC
    LIMIT 1), FALSE)
$$;

-- Тот же текст в этот чат ещё в пути или с неизвестным итогом: правило `duplicate_of_unresolved` ручного ответа (266).
CREATE FUNCTION platform_private.funnel_broadcast_unresolved_text(p_organization_id UUID, p_conversation_id UUID, p_text_sha256 TEXT)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1
    FROM platform.manual_send_authorizations AS a
    JOIN platform_private.durable_work_items AS i
      ON i.organization_id = a.organization_id AND i.manual_send_authorization_id = a.id AND i.kind = 'manual_whatsapp_send'
    LEFT JOIN platform_private.durable_work_attempts AS t
      ON t.organization_id = i.organization_id AND t.work_item_id = i.id AND t.outcome = 'unknown_result'
    WHERE a.organization_id = p_organization_id AND a.conversation_id = p_conversation_id AND a.final_text_sha256 = p_text_sha256
      AND (i.state IN ('queued', 'leased', 'retry_wait')
        OR (t.id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM platform_private.manual_send_provider_bindings AS p
            WHERE p.organization_id = i.organization_id AND p.durable_work_item_id = i.id)
          AND NOT platform_private.manual_whatsapp_send_not_found_settled(t.organization_id, t.id)))
  )
$$;

-- Авторизация ровно в том виде, который читает отправщик (parseManualWhatsAppSendAuthorization: эти 18 ключей).
CREATE FUNCTION platform_private.funnel_broadcast_authorization(p_organization_id UUID, p_authorization_id UUID,
  p_observed_at TIMESTAMPTZ)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'organization_id', a.organization_id,
    'manual_send_authorization_id', a.id,
    'communication_conversation_id', a.conversation_id,
    'source_message_id', a.source_message_id,
    'ai_draft_id', NULL,
    'final_text', a.final_text,
    'final_text_sha256', a.final_text_sha256,
    'authorized_by_membership_id', a.authorized_by_membership_id,
    'state', 'manual_send_authorized',
    'requested_by_membership_id', a.authorized_by_membership_id,
    'work_item_id', i.id,
    'work_state', 'queued',
    'queue_message_id', i.queue_message_id,
    'business_key_sha256', i.business_key_sha256,
    'waha_readiness', 'ready',
    'waha_readiness_evidence_kind', 'provider_observed',
    'waha_readiness_fresh', TRUE,
    'waha_readiness_observed_at', p_observed_at)
  FROM platform.manual_send_authorizations AS a
  JOIN platform_private.durable_work_items AS i
    ON i.organization_id = a.organization_id AND i.manual_send_authorization_id = a.id
  WHERE a.organization_id = p_organization_id AND a.id = p_authorization_id
$$;

-- Снять с очереди работу, которую никто не захватывал, чтобы её не отправили позже (приём 276, под замком точного захвата).
-- FALSE - её уже кто-то взял: решает следующий тик по самой работе.
CREATE FUNCTION platform_private.funnel_broadcast_retire(p_organization_id UUID, p_recipient_id UUID, p_work_item_id UUID,
  p_reason TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_item platform_private.durable_work_items%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('evo:p5b:manual-whatsapp-exact-claim:' || p_organization_id::TEXT, 0));
  SELECT * INTO v_item FROM platform_private.durable_work_items i
  WHERE i.organization_id = p_organization_id AND i.id = p_work_item_id FOR UPDATE;
  IF NOT FOUND OR v_item.state <> 'queued' OR v_item.attempt_count <> 0 THEN
    RETURN FALSE;
  END IF;
  BEGIN
    PERFORM platform_private.p2g_dead_letter_work(v_item.id, NULL, 'funnel_broadcast_cancelled', 'funnel-broadcast:' || p_reason,
      platform_private.p3c_request_child_id(p_recipient_id, 'funnel-broadcast-cancel'));
    RETURN TRUE;
  EXCEPTION WHEN OTHERS THEN
    -- Строки очереди уже нет - захватить такую работу никто не может.
    RETURN NOT EXISTS (SELECT 1 FROM pgmq.q_platform_work_v1 q WHERE q.msg_id = v_item.queue_message_id);
  END;
END
$$;

CREATE FUNCTION platform_private.funnel_broadcast_finish_empty(p_organization_id UUID) RETURNS VOID
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  UPDATE platform_private.funnel_broadcasts AS b SET status = 'finished', hold_reason = NULL
  WHERE b.organization_id = p_organization_id AND b.status IN ('running', 'paused')
    AND NOT EXISTS (SELECT 1 FROM platform_private.funnel_broadcast_recipients r
      WHERE r.broadcast_id = b.id AND r.status IN ('queued', 'sending'))
$$;

-- Команда администратора в журнале (actor_kind user). request_id - производный, чтобы не столкнуться с чужим.
CREATE FUNCTION platform_private.funnel_broadcast_audit(p_organization_id UUID, p_actor_profile_id UUID,
  p_actor_auth_user_id UUID, p_actor_membership_id UUID, p_action TEXT, p_resource_id UUID, p_after JSONB, p_request_id UUID)
RETURNS VOID LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO platform.audit_events (organization_id, actor_kind, actor_profile_id, actor_principal, actor_membership_id,
    action, resource_type, resource_id, after_state, reason, request_id)
  VALUES (p_organization_id, 'user', p_actor_profile_id, p_actor_auth_user_id::TEXT, p_actor_membership_id,
    p_action, 'funnel_broadcast', p_resource_id, p_after, 'Funnel broadcast command',
    platform_private.p3c_request_child_id(p_request_id, p_action))
  ON CONFLICT (request_id) DO NOTHING
$$;

-- Шаг тика 2: итог того, что в пути, берётся из самой работы очереди. Ответ не NULL - тик возвращает его сразу.
CREATE FUNCTION platform_private.funnel_broadcast_settle(p_organization_id UUID, p_enabled BOOLEAN)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_r RECORD;
  v_status TEXT;
  v_reason TEXT;
  v_sent_at TIMESTAMPTZ;
  v_attempt UUID;
  v_lease TIMESTAMPTZ;
  v_observed TIMESTAMPTZ;
  v_limits RECORD;
  v_hour INTEGER;
BEGIN
  SELECT x.id, x.work_item_id, x.manual_send_authorization_id, x.conversation_id, x.authorized_at, b.id AS broadcast_id,
    b.status AS broadcast_status, b.created_at AS broadcast_created_at, b.created_by_membership_id,
    i.state::TEXT AS work_state, i.attempt_count
  INTO v_r
  FROM platform_private.funnel_broadcast_recipients AS x
  JOIN platform_private.funnel_broadcasts AS b ON b.id = x.broadcast_id
  JOIN platform_private.durable_work_items AS i ON i.organization_id = x.organization_id AND i.id = x.work_item_id
  WHERE x.organization_id = p_organization_id AND x.status = 'sending';
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  IF v_r.work_state = 'succeeded' THEN
    v_status := 'sent';
    -- Время нашего сообщения в чате (по нему видно «ответил»), иначе конец попытки.
    v_sent_at := COALESCE(
      (SELECT m.created_at FROM platform_private.wazzup_send_bindings AS s
        JOIN platform.communication_messages AS m ON m.organization_id = s.organization_id AND m.id = s.communication_message_id
        WHERE s.organization_id = p_organization_id AND s.durable_work_item_id = v_r.work_item_id LIMIT 1),
      (SELECT a.finished_at FROM platform_private.durable_work_attempts AS a
        WHERE a.organization_id = p_organization_id AND a.work_item_id = v_r.work_item_id
        ORDER BY a.attempt_number DESC LIMIT 1),
      statement_timestamp());
  ELSIF v_r.work_state IN ('unknown_manual_review', 'conflict_manual_review') THEN
    v_status := 'unknown';
  ELSIF v_r.work_state = 'dead_lettered' THEN
    v_status := 'failed';
    SELECT a.error_code INTO v_reason FROM platform_private.durable_work_attempts AS a
    WHERE a.organization_id = p_organization_id AND a.work_item_id = v_r.work_item_id
    ORDER BY a.attempt_number DESC LIMIT 1;
    v_reason := CASE WHEN v_reason ~ '^[a-z][a-z0-9_]{0,63}$' THEN v_reason ELSE 'send_failed' END;
  ELSIF v_r.work_state = 'leased' THEN
    SELECT a.id, a.lease_expires_at INTO v_attempt, v_lease FROM platform_private.durable_work_attempts AS a
    WHERE a.organization_id = p_organization_id AND a.work_item_id = v_r.work_item_id AND a.finished_at IS NULL;
    IF v_lease IS NULL OR v_lease < statement_timestamp() - INTERVAL '15 minutes' THEN
      -- Точный захват так и не закрыл брошенную попытку (например, отправку выключили и он отказывает). Закрываем её так
      -- же, как закрыл бы он: итог неизвестен, ничего не отправляется, чат и очередь рассылки не остаются занятыми.
      PERFORM pg_advisory_xact_lock(hashtextextended('evo:p5b:manual-whatsapp-exact-claim:' || p_organization_id::TEXT, 0));
      BEGIN
        PERFORM platform_private.p2g_open_unknown_review(v_r.work_item_id, v_attempt, 'worker_lease_expired_before_result',
          'funnel-broadcast:lease-expired', platform_private.p3c_request_child_id(v_r.id, 'funnel-broadcast-lease-expired'));
      EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'funnel broadcast could not close an abandoned attempt (%): %', SQLSTATE, SQLERRM;
      END;
      v_status := 'unknown';
      v_reason := 'lease_expired';
    ELSIF v_lease < statement_timestamp() - INTERVAL '30 seconds' THEN
      RETURN jsonb_build_object('status', 'recover', 'recipient_id', v_r.id, 'work_item_id', v_r.work_item_id);
    END IF;
  ELSIF v_r.attempt_count > 0 THEN
    v_status := 'unknown';
    v_reason := 'unexpected_state';
  -- Дальше работу никто не захватывал: провайдер её не видел.
  ELSIF v_r.broadcast_status = 'stopped' THEN
    IF platform_private.funnel_broadcast_retire(p_organization_id, v_r.id, v_r.work_item_id, 'stopped') THEN
      v_status := 'skipped';
      v_reason := 'stopped';
    END IF;
  ELSIF v_r.authorized_at < statement_timestamp() - INTERVAL '15 minutes' THEN
    IF platform_private.funnel_broadcast_retire(p_organization_id, v_r.id, v_r.work_item_id, 'not_claimed') THEN
      v_status := 'failed';
      v_reason := 'not_claimed';
    END IF;
  ELSIF v_r.authorized_at < statement_timestamp() - INTERVAL '60 seconds' AND v_r.broadcast_status = 'running' AND p_enabled
    AND EXISTS (SELECT 1 FROM platform_private.funnel_broadcast_creator(p_organization_id, v_r.created_by_membership_id))
  THEN
    IF platform_private.funnel_broadcast_chat_active(p_organization_id, v_r.conversation_id, v_r.broadcast_created_at) THEN
      IF platform_private.funnel_broadcast_retire(p_organization_id, v_r.id, v_r.work_item_id, 'chat_active') THEN
        v_status := 'skipped';
        v_reason := 'chat_active';
      END IF;
    ELSE
      -- Предложить ещё раз ту же авторизацию, но только в окне отправки и с готовым каналом.
      v_observed := platform_private.funnel_broadcast_channel_observed_at(p_organization_id);
      SELECT * INTO v_limits FROM platform_private.funnel_broadcast_limits();
      v_hour := platform_private.funnel_broadcast_local_hour();
      IF v_observed IS NOT NULL AND v_hour >= v_limits.window_start_hour AND v_hour < v_limits.window_end_hour THEN
        RETURN jsonb_build_object('status', 'send', 'broadcast_id', v_r.broadcast_id, 'recipient_id', v_r.id,
          'authorization', platform_private.funnel_broadcast_authorization(
            p_organization_id, v_r.manual_send_authorization_id, v_observed));
      END IF;
    END IF;
  END IF;

  IF v_status IS NOT NULL THEN
    UPDATE platform_private.funnel_broadcast_recipients AS x
    SET status = v_status, reason_code = v_reason, sent_at = v_sent_at, settled_at = statement_timestamp()
    WHERE x.id = v_r.id;
  END IF;
  RETURN NULL;
END
$$;

-- Шаг тика 6: следующий по порядку получатель. Авторизация и очередь - те же, что у ручного ответа.
CREATE FUNCTION platform_private.funnel_broadcast_send_next(p_organization_id UUID, p_broadcast_id UUID,
  p_observed_at TIMESTAMPTZ)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_broadcast platform_private.funnel_broadcasts%ROWTYPE;
  v_creator RECORD;
  v_q RECORD;
  v_hash TEXT;
  v_conversation UUID;
  v_source UUID;
  v_skip TEXT;
  v_request UUID;
  v_authorization UUID;
  v_authorize_request UUID;
  v_key TEXT;
  v_work JSONB;
BEGIN
  SELECT * INTO v_broadcast FROM platform_private.funnel_broadcasts b
  WHERE b.organization_id = p_organization_id AND b.id = p_broadcast_id;
  SELECT * INTO v_creator
  FROM platform_private.funnel_broadcast_creator(p_organization_id, v_broadcast.created_by_membership_id);
  v_hash := encode(sha256(convert_to(btrim(v_broadcast.body_text), 'UTF8')), 'hex');

  -- Пропущенных за один тик - не больше 20.
  FOR v_q IN
    SELECT r.id, r.lead_id FROM platform_private.funnel_broadcast_recipients r
    WHERE r.broadcast_id = v_broadcast.id AND r.status = 'queued'
    ORDER BY r.position
    LIMIT 20
  LOOP
    v_skip := NULL;
    SELECT l.conversation_id INTO v_conversation
    FROM platform_private.funnel_broadcast_leads(p_organization_id, ARRAY[v_q.lead_id]) AS l;
    IF v_conversation IS NOT NULL THEN
      -- Замок чата, как у ручного ответа: пока он у нас, новых сообщений в чате не появится.
      PERFORM 1 FROM platform.communication_conversations c
      WHERE c.organization_id = p_organization_id AND c.id = v_conversation AND c.status = 'open'
      FOR UPDATE;
      IF NOT FOUND THEN v_conversation := NULL; END IF;
    END IF;

    IF v_conversation IS NULL THEN
      v_skip := 'no_chat';
    ELSIF platform_private.funnel_broadcast_chat_active(p_organization_id, v_conversation, v_broadcast.created_at) THEN
      v_skip := 'chat_active';
    ELSIF platform_private.funnel_broadcast_waiting(p_organization_id, v_conversation) THEN
      -- Сообщение клиента могло прийти с опозданием, со временем раньше запуска.
      v_skip := 'waiting';
    ELSIF NOT platform_private.whatsapp_manual_send_allowed(p_organization_id, v_conversation) THEN
      v_skip := 'not_allowed';
    ELSIF platform_private.funnel_broadcast_unresolved_text(p_organization_id, v_conversation, v_hash) THEN
      v_skip := 'duplicate';
    END IF;
    IF v_skip IS NOT NULL THEN
      UPDATE platform_private.funnel_broadcast_recipients AS r
      SET status = 'skipped', reason_code = v_skip, settled_at = statement_timestamp()
      WHERE r.id = v_q.id;
      CONTINUE;
    END IF;

    BEGIN
      SELECT m.id INTO v_source FROM platform.communication_messages m
      WHERE m.organization_id = p_organization_id AND m.conversation_id = v_conversation AND m.direction = 'inbound'
      ORDER BY m.created_at DESC, m.id DESC
      LIMIT 1;
      -- Идентификаторы запроса выводятся из получателя: повтор того же тика их не размножит.
      v_request := platform_private.p3c_request_child_id(v_q.id, 'funnel-broadcast-send');
      v_authorize_request := platform_private.p3c_request_child_id(v_request, 'authorize-manual-send');
      v_authorization := gen_random_uuid();
      v_key := encode(sha256(convert_to(array_to_json(ARRAY['evo-platform-work-v2', 'manual_whatsapp_send',
        p_organization_id::TEXT, v_conversation::TEXT, v_source::TEXT, 'staff-authored', v_request::TEXT])::TEXT, 'UTF8')), 'hex');

      INSERT INTO platform.manual_send_authorizations (id, organization_id, conversation_id, source_message_id, ai_draft_id,
        final_text, final_text_sha256, authorized_by_profile_id, authorized_by_membership_id, reason, request_id)
      VALUES (v_authorization, p_organization_id, v_conversation, v_source, NULL, v_broadcast.body_text, v_hash,
        v_creator.profile_id, v_broadcast.created_by_membership_id, 'Funnel broadcast ' || v_broadcast.id::TEXT,
        v_authorize_request);
      INSERT INTO platform.audit_events (organization_id, actor_kind, actor_profile_id, actor_principal, action, resource_type,
        resource_id, before_state, after_state, reason, request_id)
      VALUES (p_organization_id, 'user', v_creator.profile_id, v_creator.auth_user_id::TEXT, 'communication.manual.authorize',
        'manual_send_authorization', v_authorization,
        jsonb_build_object('source_message_id', v_source, 'ai_draft_state', NULL),
        jsonb_build_object('organization_id', p_organization_id, 'manual_send_authorization_id', v_authorization,
          'communication_conversation_id', v_conversation, 'source_message_id', v_source, 'ai_draft_id', NULL,
          'final_text', v_broadcast.body_text, 'final_text_sha256', v_hash,
          'authorized_by_membership_id', v_broadcast.created_by_membership_id, 'state', 'manual_send_authorized'),
        'Funnel broadcast ' || v_broadcast.id::TEXT, v_authorize_request);
      v_work := platform_private.p3c_enqueue_authenticated_work(p_organization_id, 'manual_whatsapp_send', NULL,
        v_authorization, v_key, 1, platform_private.p3c_request_child_id(v_request, 'enqueue-manual-send'),
        'enqueue_manual_whatsapp_send', v_creator.profile_id, v_creator.auth_user_id,
        'Enqueue one funnel broadcast WhatsApp send');

      UPDATE platform_private.funnel_broadcast_recipients AS r
      SET status = 'sending', conversation_id = v_conversation, manual_send_authorization_id = v_authorization,
        work_item_id = (v_work ->> 'work_item_id')::UUID, authorized_at = statement_timestamp()
      WHERE r.id = v_q.id;
      -- Пауза 60-119 с до следующего сообщения, общая для всех рассылок.
      UPDATE platform_private.funnel_broadcast_settings AS s
      SET next_send_at = statement_timestamp() + make_interval(secs => 60 + floor(random() * 60)::INTEGER)
      WHERE s.organization_id = p_organization_id;
      RETURN jsonb_build_object('status', 'send', 'broadcast_id', v_broadcast.id, 'recipient_id', v_q.id,
        'authorization', platform_private.funnel_broadcast_authorization(p_organization_id, v_authorization, p_observed_at));
    EXCEPTION
      WHEN serialization_failure OR deadlock_detected OR lock_not_available THEN
        RAISE; -- временная помеха: откатить тик целиком и повторить позже
      WHEN OTHERS THEN
        RAISE WARNING 'funnel broadcast authorize failed (%): %', SQLSTATE, SQLERRM;
        UPDATE platform_private.funnel_broadcast_recipients AS r
        SET status = 'failed', reason_code = 'authorize_failed', settled_at = statement_timestamp()
        WHERE r.id = v_q.id;
        RETURN jsonb_build_object('status', 'idle', 'reason', 'authorize_failed');
    END;
  END LOOP;

  PERFORM platform_private.funnel_broadcast_finish_empty(p_organization_id);
  RETURN jsonb_build_object('status', 'idle', 'reason', 'skipped');
END
$$;

-- ---------------------------------------------------------------------------
-- 3. Функции сервера и отправщика.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.funnel_broadcast_state_v1(p_organization_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_broadcast platform_private.funnel_broadcasts%ROWTYPE;
  v_limits RECORD;
  v_enabled BOOLEAN;
  v_online BOOLEAN;
  v_ready BOOLEAN;
  v_today INTEGER;
  v_hour INTEGER;
  v_hold TEXT;
  v_view JSONB;
BEGIN
  PERFORM 1 FROM platform_private.require_admin_actor(p_organization_id, 'communication.manual.send');
  SELECT * INTO v_limits FROM platform_private.funnel_broadcast_limits();
  v_enabled := EXISTS (SELECT 1 FROM platform_private.funnel_broadcast_settings s
    WHERE s.organization_id = p_organization_id AND s.enabled);
  v_online := platform_private.funnel_broadcast_sender_online(p_organization_id);
  v_ready := platform_private.funnel_broadcast_channel_observed_at(p_organization_id) IS NOT NULL;
  v_today := platform_private.funnel_broadcast_today_count(p_organization_id);

  SELECT * INTO v_broadcast FROM platform_private.funnel_broadcasts b
  WHERE b.organization_id = p_organization_id
    AND (b.status IN ('running', 'paused') OR b.created_at >= statement_timestamp() - INTERVAL '24 hours')
  ORDER BY b.status IN ('running', 'paused') DESC, b.created_at DESC, b.id DESC
  LIMIT 1;
  IF FOUND THEN
    v_hour := platform_private.funnel_broadcast_local_hour();
    v_hold := CASE
      WHEN v_broadcast.status IN ('paused', 'stopped') THEN v_broadcast.hold_reason
      WHEN v_broadcast.status = 'finished' THEN NULL
      WHEN NOT v_online THEN 'sender_offline'
      WHEN NOT v_enabled THEN 'switch_off'
      WHEN v_hour < v_limits.window_start_hour OR v_hour >= v_limits.window_end_hour THEN 'outside_hours'
      WHEN NOT v_ready THEN 'channel_not_ready'
      WHEN v_today >= v_limits.daily_limit THEN 'daily_limit'
    END;
    WITH recipient AS (
      SELECT r.position, r.lead_id, r.status,
        r.status = 'sent' AND EXISTS (SELECT 1 FROM platform.communication_messages m
          WHERE m.organization_id = r.organization_id AND m.conversation_id = r.conversation_id AND m.direction = 'inbound'
            AND m.created_at > r.sent_at) AS replied
      FROM platform_private.funnel_broadcast_recipients r
      WHERE r.broadcast_id = v_broadcast.id
    )
    SELECT jsonb_build_object(
      'id', v_broadcast.id, 'status', v_broadcast.status, 'hold_reason', v_hold, 'text', v_broadcast.body_text,
      'created_at', v_broadcast.created_at, 'total', count(*),
      'counts', jsonb_build_object(
        'queued', count(*) FILTER (WHERE r.status = 'queued'), 'sending', count(*) FILTER (WHERE r.status = 'sending'),
        'sent', count(*) FILTER (WHERE r.status = 'sent'), 'failed', count(*) FILTER (WHERE r.status = 'failed'),
        'unknown', count(*) FILTER (WHERE r.status = 'unknown'), 'skipped', count(*) FILTER (WHERE r.status = 'skipped')),
      'replied', count(*) FILTER (WHERE r.replied),
      'recipients', COALESCE(jsonb_agg(jsonb_build_object('lead_id', r.lead_id, 'status', r.status, 'replied', r.replied)
        ORDER BY r.position), '[]'::JSONB))
    INTO v_view
    FROM recipient AS r;
  END IF;

  RETURN jsonb_build_object(
    'enabled', v_enabled, 'sender_online', v_online, 'channel_ready', v_ready,
    'daily_limit', v_limits.daily_limit, 'sent_today', v_today,
    'window_start_hour', v_limits.window_start_hour, 'window_end_hour', v_limits.window_end_hour,
    'broadcast', v_view);
END
$$;

CREATE FUNCTION platform.funnel_broadcast_eligible_leads_v1(p_organization_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM 1 FROM platform_private.require_admin_actor(p_organization_id, 'communication.manual.send');
  -- Два списка: кому можно и кто ждёт ответа (экран пишет «Ждёт ответа», а не «Клиент не писал»).
  RETURN (SELECT jsonb_build_object(
      'lead_ids', COALESCE(jsonb_agg(l.lead_id) FILTER (WHERE NOT l.waiting), '[]'::JSONB),
      'waiting_lead_ids', COALESCE(jsonb_agg(l.lead_id) FILTER (WHERE l.waiting), '[]'::JSONB))
    FROM (SELECT b.lead_id, platform_private.funnel_broadcast_waiting(p_organization_id, b.conversation_id) AS waiting
      FROM platform_private.funnel_broadcast_leads(p_organization_id, NULL) AS b) AS l);
END
$$;

CREATE FUNCTION platform.funnel_broadcast_create_v1(p_organization_id UUID, p_lead_ids UUID[], p_text TEXT, p_request_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor RECORD;
  v_broadcast platform_private.funnel_broadcasts%ROWTYPE;
  v_text TEXT;
  v_input TEXT;
  v_id UUID := gen_random_uuid();
  v_queued INTEGER;
  v_skipped INTEGER;
BEGIN
  SELECT * INTO v_actor FROM platform_private.require_admin_actor(p_organization_id, 'communication.manual.send');
  -- Как в интерфейсе (normalizeFunnelBroadcastText): переводы строк LF, пробелы по краям - те же, что убирает trim() в JS
  -- (отправщик не примет авторизацию с необрезанным текстом), прочие управляющие символы - отказ.
  v_text := btrim(replace(replace(p_text, E'\r\n', E'\n'), E'\r', E'\n'),
    E' \t\n\u000B\f\r\u00A0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF');
  IF p_request_id IS NULL OR v_text IS NULL OR v_text = '' OR char_length(v_text) > 3000
    OR v_text ~ E'[\\x01-\\x09\\x0B-\\x1F\\x7F]'
    OR starts_with(v_text, '📎 ') -- подпись отправки файла (462): без файла клиенту ушла бы одна подпись
    OR p_lead_ids IS NULL OR array_ndims(p_lead_ids) IS DISTINCT FROM 1 OR cardinality(p_lead_ids) > 4000
    OR array_position(p_lead_ids, NULL) IS NOT NULL
    OR (SELECT count(DISTINCT lead.id) FROM unnest(p_lead_ids) AS lead(id)) <> cardinality(p_lead_ids)
  THEN
    RAISE EXCEPTION 'funnel_broadcast_invalid' USING ERRCODE = '22023';
  END IF;
  v_input := encode(sha256(convert_to(jsonb_build_object('leads', p_lead_ids, 'text', v_text)::TEXT, 'UTF8')), 'hex');
  PERFORM platform_private.funnel_broadcast_lock(p_organization_id);

  -- Повтор того же запроса отвечает тем же; тот же номер с другим вводом - ошибка.
  SELECT * INTO v_broadcast FROM platform_private.funnel_broadcasts b
  WHERE b.organization_id = p_organization_id AND b.request_id = p_request_id;
  IF FOUND THEN
    IF v_broadcast.input_sha256 <> v_input THEN
      RAISE EXCEPTION 'funnel_broadcast_invalid' USING ERRCODE = '22023';
    END IF;
    RETURN jsonb_build_object('broadcast_id', v_broadcast.id, 'queued', v_broadcast.queued_count,
      'skipped', v_broadcast.skipped_count);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM platform_private.funnel_broadcast_settings s
    WHERE s.organization_id = p_organization_id AND s.enabled)
  THEN
    RAISE EXCEPTION 'funnel_broadcast_disabled' USING ERRCODE = '55000';
  END IF;
  IF NOT platform_private.funnel_broadcast_sender_online(p_organization_id) THEN
    RAISE EXCEPTION 'funnel_broadcast_sender_offline' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM platform_private.funnel_broadcasts b
    WHERE b.organization_id = p_organization_id AND b.status IN ('running', 'paused'))
  THEN
    RAISE EXCEPTION 'funnel_broadcast_busy' USING ERRCODE = '55000';
  END IF;

  INSERT INTO platform_private.funnel_broadcasts (id, organization_id, created_by_membership_id, body_text, request_id,
    input_sha256)
  VALUES (v_id, p_organization_id, v_actor.actor_membership_id, v_text, p_request_id, v_input);
  WITH chosen AS (
    SELECT i.lead_id, i.ordinal::INTEGER AS position, l.conversation_id,
      platform_private.funnel_broadcast_waiting(p_organization_id, l.conversation_id) AS waiting,
      row_number() OVER (PARTITION BY l.conversation_id ORDER BY i.ordinal) AS chat_rank
    FROM unnest(p_lead_ids) WITH ORDINALITY AS i(lead_id, ordinal)
    LEFT JOIN platform_private.funnel_broadcast_leads(p_organization_id, p_lead_ids) AS l ON l.lead_id = i.lead_id
  ), inserted AS (
    INSERT INTO platform_private.funnel_broadcast_recipients (organization_id, broadcast_id, position, lead_id, status,
      reason_code, settled_at)
    SELECT p_organization_id, v_id, c.position, c.lead_id,
      CASE WHEN c.conversation_id IS NULL OR c.waiting OR c.chat_rank > 1 THEN 'skipped' ELSE 'queued' END,
      CASE WHEN c.conversation_id IS NULL THEN 'no_chat' WHEN c.waiting THEN 'waiting' WHEN c.chat_rank > 1 THEN 'duplicate_chat' END,
      CASE WHEN c.conversation_id IS NULL OR c.waiting OR c.chat_rank > 1 THEN statement_timestamp() END
    FROM chosen AS c
    RETURNING status
  )
  SELECT count(*) FILTER (WHERE status = 'queued'), count(*) FILTER (WHERE status = 'skipped')
  INTO v_queued, v_skipped FROM inserted;
  IF v_queued = 0 THEN
    RAISE EXCEPTION 'funnel_broadcast_no_recipients' USING ERRCODE = '55000'; -- откат: ничего не сохраняется
  END IF;
  UPDATE platform_private.funnel_broadcasts AS b SET queued_count = v_queued, skipped_count = v_skipped WHERE b.id = v_id;
  PERFORM platform_private.funnel_broadcast_audit(p_organization_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id,
    v_actor.actor_membership_id, 'funnel.broadcast.create', v_id,
    jsonb_build_object('queued', v_queued, 'skipped', v_skipped), p_request_id);
  RETURN jsonb_build_object('broadcast_id', v_id, 'queued', v_queued, 'skipped', v_skipped);
END
$$;

CREATE FUNCTION platform.funnel_broadcast_control_v1(p_organization_id UUID, p_broadcast_id UUID, p_action TEXT,
  p_request_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor RECORD;
  v_broadcast platform_private.funnel_broadcasts%ROWTYPE;
  v_status TEXT;
BEGIN
  SELECT * INTO v_actor FROM platform_private.require_admin_actor(p_organization_id, 'communication.manual.send');
  IF p_broadcast_id IS NULL OR p_request_id IS NULL OR p_action IS NULL OR p_action NOT IN ('pause', 'resume', 'stop') THEN
    RAISE EXCEPTION 'funnel_broadcast_invalid' USING ERRCODE = '22023';
  END IF;
  PERFORM platform_private.funnel_broadcast_lock(p_organization_id);
  SELECT * INTO v_broadcast FROM platform_private.funnel_broadcasts b
  WHERE b.organization_id = p_organization_id AND b.id = p_broadcast_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'funnel_broadcast_invalid' USING ERRCODE = '22023';
  END IF;
  v_status := CASE
    WHEN p_action = 'pause' AND v_broadcast.status = 'running' THEN 'paused'
    WHEN p_action = 'resume' AND v_broadcast.status = 'paused' THEN 'running'
    WHEN p_action = 'stop' AND v_broadcast.status IN ('running', 'paused') THEN 'stopped'
  END;
  IF v_status IS NULL THEN
    RETURN jsonb_build_object('status', v_broadcast.status); -- переход не подходит: ничего не меняется
  END IF;
  IF v_status = 'running' AND NOT EXISTS (SELECT 1 FROM platform_private.funnel_broadcast_settings s
    WHERE s.organization_id = p_organization_id AND s.enabled)
  THEN
    RAISE EXCEPTION 'funnel_broadcast_disabled' USING ERRCODE = '55000';
  END IF;
  UPDATE platform_private.funnel_broadcasts AS b
  SET status = v_status, hold_reason = CASE WHEN v_status <> 'running' THEN 'admin' END,
    resumed_at = CASE WHEN v_status = 'running' THEN statement_timestamp() ELSE b.resumed_at END
  WHERE b.id = v_broadcast.id;
  IF v_status = 'stopped' THEN
    UPDATE platform_private.funnel_broadcast_recipients AS r
    SET status = 'skipped', reason_code = 'stopped', settled_at = statement_timestamp()
    WHERE r.broadcast_id = v_broadcast.id AND r.status = 'queued';
  END IF;
  PERFORM platform_private.funnel_broadcast_audit(p_organization_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id,
    v_actor.actor_membership_id, 'funnel.broadcast.' || p_action, v_broadcast.id,
    jsonb_build_object('status', v_status), p_request_id);
  RETURN jsonb_build_object('status', v_status);
END
$$;

CREATE FUNCTION platform.funnel_broadcast_switch_v1(p_organization_id UUID, p_enabled BOOLEAN, p_request_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_actor RECORD;
BEGIN
  SELECT * INTO v_actor FROM platform_private.require_admin_actor(p_organization_id, 'communication.manual.send');
  IF p_enabled IS NULL OR p_request_id IS NULL THEN
    RAISE EXCEPTION 'funnel_broadcast_invalid' USING ERRCODE = '22023';
  END IF;
  PERFORM platform_private.funnel_broadcast_lock(p_organization_id);
  INSERT INTO platform_private.funnel_broadcast_settings AS s (organization_id, enabled)
  VALUES (p_organization_id, p_enabled)
  ON CONFLICT (organization_id) DO UPDATE SET enabled = EXCLUDED.enabled;
  IF NOT p_enabled THEN
    UPDATE platform_private.funnel_broadcasts AS b SET status = 'paused', hold_reason = 'switch_off'
    WHERE b.organization_id = p_organization_id AND b.status = 'running';
  END IF;
  PERFORM platform_private.funnel_broadcast_audit(p_organization_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id,
    v_actor.actor_membership_id, 'funnel.broadcast.switch', p_organization_id,
    jsonb_build_object('enabled', p_enabled), p_request_id);
  RETURN jsonb_build_object('enabled', p_enabled);
END
$$;

-- Один проход отправщика: не больше одного сообщения. Только service_role.
CREATE FUNCTION platform.funnel_broadcast_tick_v1(p_organization_id UUID, p_request_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_settings platform_private.funnel_broadcast_settings%ROWTYPE;
  v_broadcast platform_private.funnel_broadcasts%ROWTYPE;
  v_result JSONB;
  v_limits RECORD;
  v_hour INTEGER;
  v_observed TIMESTAMPTZ;
BEGIN
  PERFORM platform_private.require_p2g_service();
  IF p_organization_id IS NULL OR p_request_id IS NULL THEN
    RAISE EXCEPTION 'funnel_broadcast_invalid' USING ERRCODE = '22023';
  END IF;
  -- 1. Замок и отметка «отправщик жив».
  PERFORM platform_private.funnel_broadcast_lock(p_organization_id);
  INSERT INTO platform_private.funnel_broadcast_settings AS s (organization_id, worker_seen_at)
  VALUES (p_organization_id, statement_timestamp())
  ON CONFLICT (organization_id) DO UPDATE SET worker_seen_at = EXCLUDED.worker_seen_at
  RETURNING * INTO v_settings;

  -- 2. Что в пути.
  v_result := platform_private.funnel_broadcast_settle(p_organization_id, v_settings.enabled);
  IF v_result IS NOT NULL THEN
    RETURN v_result;
  END IF;

  -- 3. Три неудачи подряд (после последнего «Продолжить») - пауза.
  UPDATE platform_private.funnel_broadcasts AS b SET status = 'paused', hold_reason = 'failures'
  WHERE b.organization_id = p_organization_id AND b.status = 'running' AND (
    SELECT count(*) = 3 AND bool_and(latest.status <> 'sent')
    FROM (
      SELECT r.status FROM platform_private.funnel_broadcast_recipients r
      WHERE r.broadcast_id = b.id AND r.status IN ('sent', 'failed', 'unknown')
        AND r.settled_at > COALESCE(b.resumed_at, b.created_at)
      ORDER BY r.settled_at DESC, r.position DESC
      LIMIT 3
    ) AS latest);

  -- 4. Некого и нечего ждать - рассылка закончена.
  PERFORM platform_private.funnel_broadcast_finish_empty(p_organization_id);

  -- 5. Ворота.
  IF NOT v_settings.enabled THEN
    UPDATE platform_private.funnel_broadcasts AS b SET status = 'paused', hold_reason = 'switch_off'
    WHERE b.organization_id = p_organization_id AND b.status = 'running';
    RETURN jsonb_build_object('status', 'idle', 'reason', 'disabled');
  END IF;
  SELECT * INTO v_broadcast FROM platform_private.funnel_broadcasts b
  WHERE b.organization_id = p_organization_id AND b.status = 'running';
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'idle', 'reason', 'no_broadcast');
  END IF;
  IF EXISTS (SELECT 1 FROM platform_private.funnel_broadcast_recipients r
    WHERE r.organization_id = p_organization_id AND r.status = 'sending')
  THEN
    RETURN jsonb_build_object('status', 'idle', 'reason', 'in_flight');
  END IF;
  IF v_settings.next_send_at > statement_timestamp() THEN
    RETURN jsonb_build_object('status', 'idle', 'reason', 'pacing');
  END IF;
  SELECT * INTO v_limits FROM platform_private.funnel_broadcast_limits();
  v_hour := platform_private.funnel_broadcast_local_hour();
  IF v_hour < v_limits.window_start_hour OR v_hour >= v_limits.window_end_hour THEN
    RETURN jsonb_build_object('status', 'idle', 'reason', 'outside_hours');
  END IF;
  IF platform_private.funnel_broadcast_today_count(p_organization_id) >= v_limits.daily_limit THEN
    RETURN jsonb_build_object('status', 'idle', 'reason', 'daily_limit');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM platform_private.funnel_broadcast_creator(p_organization_id, v_broadcast.created_by_membership_id))
  THEN
    UPDATE platform_private.funnel_broadcasts AS b SET status = 'stopped', hold_reason = 'creator_not_admin'
    WHERE b.id = v_broadcast.id;
    UPDATE platform_private.funnel_broadcast_recipients AS r
    SET status = 'skipped', reason_code = 'creator_not_admin', settled_at = statement_timestamp()
    WHERE r.broadcast_id = v_broadcast.id AND r.status = 'queued';
    RETURN jsonb_build_object('status', 'idle', 'reason', 'creator_not_admin');
  END IF;
  v_observed := platform_private.funnel_broadcast_channel_observed_at(p_organization_id);
  IF v_observed IS NULL THEN
    RETURN jsonb_build_object('status', 'idle', 'reason', 'channel_not_ready');
  END IF;

  -- 6. Следующий получатель.
  RETURN platform_private.funnel_broadcast_send_next(p_organization_id, v_broadcast.id, v_observed);
END
$$;

-- ---------------------------------------------------------------------------
-- 4. Чат сотрудника (266/276): снятую с очереди до захвата отправку там не показывать.
-- ---------------------------------------------------------------------------
-- Разбор состояния чата в приложении принимает строку без попытки только со статусом `queued`; снятая работа без попытки дала бы
-- `rejected` и сломала бы состояние всего чата. 276 скрывает такие строки у автоответа - здесь то же для любой авторизации:
-- это сообщение никто не отправлял и отправить уже не сможет. Отправки с попыткой показываются как прежде.
DO $a483_chat_state$
DECLARE
  v_signature CONSTANT TEXT := 'platform.staff_whatsapp_chat_state(uuid,uuid,integer)';
  v_old CONSTANT TEXT := $old$AND NOT (kind_row.kind = 'ai_autosend' AND attempt_state.attempt_id IS NULL
            AND attempt_state.status <> 'queued')$old$;
  v_new CONSTANT TEXT := $new$AND NOT (attempt_state.attempt_id IS NULL AND attempt_state.status <> 'queued')$new$;
  v_definition TEXT;
BEGIN
  IF (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc p WHERE p.oid = v_signature::REGPROCEDURE)
    IS DISTINCT FROM '37a71e29479aa40bcc952221eb744326' -- определение из 276
  THEN
    RAISE EXCEPTION 'a483_anchor_drift: % is not the definition of migration 276', v_signature USING ERRCODE = '55000';
  END IF;
  v_definition := pg_catalog.pg_get_functiondef(v_signature::REGPROCEDURE);
  IF position(v_old IN v_definition) = 0 OR position(v_old IN replace(v_definition, v_old, '')) <> 0 THEN
    RAISE EXCEPTION 'a483_anchor_drift: expected one filter in %', v_signature USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(v_definition, v_old, v_new);
END
$a483_chat_state$;

-- ---------------------------------------------------------------------------
-- 5. Права и самопроверка.
-- ---------------------------------------------------------------------------
DO $a483_grants$
DECLARE f RECORD;
BEGIN
  FOR f IN SELECT p.oid::regprocedure AS signature FROM pg_catalog.pg_proc p
    WHERE p.pronamespace IN ('platform'::regnamespace, 'platform_private'::regnamespace) AND p.proname LIKE 'funnel\_broadcast\_%'
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent',
      f.signature);
  END LOOP;
END
$a483_grants$;
GRANT EXECUTE ON FUNCTION platform.funnel_broadcast_state_v1(UUID), platform.funnel_broadcast_eligible_leads_v1(UUID),
  platform.funnel_broadcast_create_v1(UUID, UUID[], TEXT, UUID), platform.funnel_broadcast_control_v1(UUID, UUID, TEXT, UUID),
  platform.funnel_broadcast_switch_v1(UUID, BOOLEAN, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION platform.funnel_broadcast_tick_v1(UUID, UUID) TO service_role;

DO $a483_verify$
DECLARE f RECORD; t TEXT; admin_functions CONSTANT TEXT[] := ARRAY['funnel_broadcast_state_v1',
  'funnel_broadcast_eligible_leads_v1', 'funnel_broadcast_create_v1', 'funnel_broadcast_control_v1', 'funnel_broadcast_switch_v1'];
BEGIN
  FOR f IN SELECT p.oid, p.proname, p.pronamespace = 'platform'::regnamespace AS exposed, p.prosecdef, p.proconfig, p.proacl
    FROM pg_catalog.pg_proc p
    WHERE p.pronamespace IN ('platform'::regnamespace, 'platform_private'::regnamespace) AND p.proname LIKE 'funnel\_broadcast\_%'
  LOOP
    IF NOT f.prosecdef OR f.proconfig IS DISTINCT FROM ARRAY['search_path=""']::TEXT[]
      OR has_function_privilege('anon', f.oid, 'EXECUTE')
      OR EXISTS (SELECT 1 FROM aclexplode(f.proacl) a WHERE a.grantee = 0)
      OR has_function_privilege('authenticated', f.oid, 'EXECUTE') <> (f.exposed AND f.proname = ANY (admin_functions))
      OR has_function_privilege('service_role', f.oid, 'EXECUTE') <> (f.exposed AND f.proname = 'funnel_broadcast_tick_v1')
    THEN
      RAISE EXCEPTION 'a483_verify_function: %', f.proname USING ERRCODE = '55000';
    END IF;
  END LOOP;
  FOREACH t IN ARRAY ARRAY['platform_private.funnel_broadcast_settings', 'platform_private.funnel_broadcasts',
    'platform_private.funnel_broadcast_recipients']
  LOOP
    IF NOT (SELECT c.relrowsecurity AND c.relforcerowsecurity FROM pg_catalog.pg_class c WHERE c.oid = to_regclass(t))
      OR has_table_privilege('anon', t, 'SELECT, INSERT, UPDATE, DELETE')
      OR has_table_privilege('authenticated', t, 'SELECT, INSERT, UPDATE, DELETE')
      OR has_table_privilege('service_role', t, 'SELECT, INSERT, UPDATE, DELETE')
    THEN
      RAISE EXCEPTION 'a483_verify_table: %', t USING ERRCODE = '55000';
    END IF;
  END LOOP;
END
$a483_verify$;

NOTIFY pgrst, 'reload schema';

COMMIT;
