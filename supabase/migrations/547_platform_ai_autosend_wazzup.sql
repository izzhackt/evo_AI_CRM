-- Ночной режим «Помощника» ОП через Wazzup (план правок агентов 01.01.2027, §4.2 пп. 3, 4, 6, 10). Номер миграции временный:
-- окончательный даёт ведущая сессия при слиянии.
--
-- Что добавляет:
--   * переключатели каналов помощника: WhatsApp (включён) и Instagram (выключен). Меняет только администратор, каждая смена в
--     журнале. Выключенный канал не работает ни днём (нет «Помочь с ответом» и памяти чата), ни ночью;
--   * отдельное разрешение «автоответы через Wazzup» (`whatsapp_transport_state.ai_autosend_enabled`, выключено). Включает его
--     только команда оператора по слову владельца; без него ночной ответ через Wazzup не уходит. Остальные агенты не открываются;
--   * партнёрские чаты (B2B) ночной режим не берёт, чаты студентов и действующих клиентов тоже (общий разбор
--     входящих 539), и их текст не уходит в утреннюю квалификацию;
--   * отправка через Wazzup тем же путём, что ответ сотрудника; готовность канала проверяет база;
--   * проверка «прямо перед отправкой»: между разрешением и захватом работы выключили что-нибудь — сообщение не уйдёт;
--   * эхо своего же ночного ответа больше не считается ответом продавца; «отправлено» и уборка знают подтверждения Wazzup.
--
-- Тихий режим («проверка без отправки») не требует разрешения на отправку: он ничего не отправляет. Правки прежних функций —
-- самопроверяемой заменой над текущим определением. Forward-only.

BEGIN;

DO $a547_guard$
BEGIN
  IF to_regprocedure('platform_private.ai_channel_enabled(uuid,uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'a547_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform_private.ai_autosend_check(platform_private.ai_autosend_log,text,text,bigint[])') IS NULL
    OR to_regprocedure('platform_private.whatsapp_wazzup_send_allowed(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.wazzup_is_instagram_conversation(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.ai_assistant_consent_allowed(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.lead_is_partner(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.inbound_route_v1(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.ai_admin_actor(uuid)') IS NULL
    OR to_regprocedure('platform.whatsapp_transport_send_v1(uuid,boolean,uuid)') IS NULL
    OR to_regclass('platform_private.b2b_partner_conversations') IS NULL
    OR to_regclass('platform_private.b2b_partner_contacts') IS NULL
    OR to_regclass('platform_private.wazzup_send_bindings') IS NULL THEN
    RAISE EXCEPTION 'a547_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
  IF pg_get_constraintdef((SELECT oid FROM pg_constraint WHERE conname = 'wazzup_operator_events_action_check'))
    IS DISTINCT FROM 'CHECK ((action = ANY (ARRAY[''transport.configure''::text, ''channel.bind''::text, ''key.provision''::text, ''send.configure''::text, ''instagram.bind''::text])))' THEN
    RAISE EXCEPTION 'a547_operator_actions_drift' USING ERRCODE = '55000';
  END IF;
END
$a547_guard$;

-- Подстановка в живое определение: ровно p_count совпадений, иначе откат всей миграции.
CREATE FUNCTION pg_temp.a547_replace(p_signature TEXT, p_old TEXT, p_new TEXT, p_count INTEGER DEFAULT 1)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE body TEXT; matches INTEGER;
BEGIN
  body := pg_get_functiondef(to_regprocedure(p_signature));
  matches := (length(body) - length(replace(body, p_old, ''))) / length(p_old);
  IF body IS NULL OR matches IS DISTINCT FROM p_count THEN
    RAISE EXCEPTION 'a547_replace_drift: % expected %, found %', p_signature, p_count, matches USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(body, p_old, p_new);
END $$;

-- ---------------------------------------------------------------------------
-- 1. Переключатели каналов помощника.
-- ---------------------------------------------------------------------------
ALTER TABLE platform_private.ai_settings
  ADD COLUMN whatsapp_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN instagram_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  -- Кто и когда последним менял переключатель канала (для экрана); пусто — не меняли.
  ADD COLUMN whatsapp_changed_at TIMESTAMPTZ,
  ADD COLUMN whatsapp_changed_by UUID,
  ADD COLUMN instagram_changed_at TIMESTAMPTZ,
  ADD COLUMN instagram_changed_by UUID;

CREATE FUNCTION platform_private.ai_channel_enabled(p_organization_id UUID, p_conversation_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN platform_private.wazzup_is_instagram_conversation(p_organization_id, p_conversation_id)
    THEN COALESCE((SELECT s.instagram_enabled FROM platform_private.ai_settings s
      WHERE s.organization_id = p_organization_id), FALSE)
    ELSE COALESCE((SELECT s.whatsapp_enabled FROM platform_private.ai_settings s
      WHERE s.organization_id = p_organization_id), TRUE) END
$$;

-- Только чтение (без создания строки настроек): работает и в режиме «Смотреть как».
CREATE FUNCTION platform.ai_agent_channels_v1(p_organization_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_actor RECORD; v_ai platform_private.ai_settings; v_state platform_private.whatsapp_transport_state;
BEGIN
  SELECT * INTO v_actor FROM platform_private.ai_assistant_actor(p_organization_id, 'ai.agent.use');
  SELECT * INTO v_ai FROM platform_private.ai_settings s WHERE s.organization_id = p_organization_id;
  SELECT * INTO v_state FROM platform_private.whatsapp_transport_state s WHERE s.organization_id = p_organization_id;
  RETURN jsonb_build_object('whatsapp', COALESCE(v_ai.whatsapp_enabled, TRUE),
    'instagram', COALESCE(v_ai.instagram_enabled, FALSE),
    'wazzupAutosend', COALESCE(v_state.ai_autosend_enabled, FALSE),
    'whatsappChange', (SELECT jsonb_build_object('at', v_ai.whatsapp_changed_at, 'byName', p.display_name)
      FROM platform.organization_memberships m JOIN platform.profiles p ON p.id = m.profile_id
      WHERE m.organization_id = p_organization_id AND m.id = v_ai.whatsapp_changed_by),
    'instagramChange', (SELECT jsonb_build_object('at', v_ai.instagram_changed_at, 'byName', p.display_name)
      FROM platform.organization_memberships m JOIN platform.profiles p ON p.id = m.profile_id
      WHERE m.organization_id = p_organization_id AND m.id = v_ai.instagram_changed_by),
    'canManage', v_actor.is_admin);
END
$$;

CREATE FUNCTION platform.ai_agent_channel_set_v1(p_organization_id UUID, p_channel TEXT, p_enabled BOOLEAN)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_actor RECORD; v_was BOOLEAN; v_ai platform_private.ai_settings; v_label TEXT;
BEGIN
  SELECT * INTO v_actor FROM platform_private.ai_admin_actor(p_organization_id);
  IF p_channel IS NULL OR p_channel NOT IN ('whatsapp', 'instagram') OR p_enabled IS NULL THEN
    RAISE EXCEPTION 'ai_channel_invalid' USING ERRCODE = '22023';
  END IF;
  -- Тот же замок, что у захвата отправки: выключение и отправка не идут одновременно.
  PERFORM platform_private.ai_autosend_claim_lock(p_organization_id);
  PERFORM platform_private.ai_settings_row(p_organization_id);
  SELECT * INTO v_ai FROM platform_private.ai_settings s WHERE s.organization_id = p_organization_id FOR UPDATE;
  v_was := CASE WHEN p_channel = 'instagram' THEN v_ai.instagram_enabled ELSE v_ai.whatsapp_enabled END;
  IF v_was IS DISTINCT FROM p_enabled THEN
    UPDATE platform_private.ai_settings s SET
      whatsapp_enabled = CASE WHEN p_channel = 'whatsapp' THEN p_enabled ELSE s.whatsapp_enabled END,
      instagram_enabled = CASE WHEN p_channel = 'instagram' THEN p_enabled ELSE s.instagram_enabled END,
      whatsapp_changed_at = CASE WHEN p_channel = 'whatsapp' THEN statement_timestamp() ELSE s.whatsapp_changed_at END,
      whatsapp_changed_by = CASE WHEN p_channel = 'whatsapp' THEN v_actor.membership_id ELSE s.whatsapp_changed_by END,
      instagram_changed_at = CASE WHEN p_channel = 'instagram' THEN statement_timestamp() ELSE s.instagram_changed_at END,
      instagram_changed_by = CASE WHEN p_channel = 'instagram' THEN v_actor.membership_id ELSE s.instagram_changed_by END,
      updated_at = statement_timestamp(), updated_by = v_actor.membership_id
    WHERE s.organization_id = p_organization_id;
    v_label := CASE WHEN p_channel = 'instagram' THEN 'Instagram' ELSE 'WhatsApp' END;
    PERFORM platform_private.ai_agent_audit(p_organization_id, v_actor.membership_id, NULL, 'ai.agent.config.change',
      'ai_agent', p_organization_id, jsonb_build_object('channel', p_channel, 'enabled', v_was),
      jsonb_build_object('channel', p_channel, 'enabled', p_enabled),
      'Помощник в чате: канал ' || v_label || CASE WHEN p_enabled THEN ' включён' ELSE ' выключен' END);
  END IF;
  RETURN platform.ai_agent_channels_v1(p_organization_id);
END
$$;

-- ---------------------------------------------------------------------------
-- 2. Разрешение автоответов через Wazzup (выключено) и команда оператора.
-- ---------------------------------------------------------------------------
ALTER TABLE platform_private.whatsapp_transport_state
  ADD COLUMN ai_autosend_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  ADD CONSTRAINT whatsapp_transport_state_autosend_check
    CHECK (NOT ai_autosend_enabled OR active_transport = 'wazzup');
ALTER TABLE platform_private.wazzup_operator_events DROP CONSTRAINT wazzup_operator_events_action_check;
ALTER TABLE platform_private.wazzup_operator_events ADD CONSTRAINT wazzup_operator_events_action_check
  CHECK (action IN ('transport.configure', 'channel.bind', 'key.provision', 'send.configure', 'instagram.bind',
    'autosend.configure'));

-- Смена пути WhatsApp сбрасывает оба разрешения: отправки и автоответов. Выключение отправки тоже снимает разрешение
-- автоответов: включить обратно отправку сотрудников не значит снова разрешить ночь.
SELECT pg_temp.a547_replace('platform.whatsapp_transport_configure_v1(uuid,text,boolean,boolean,uuid)',
  'send_enabled = FALSE, version = s.version + 1',
  'send_enabled = FALSE, ai_autosend_enabled = FALSE, version = s.version + 1');
SELECT pg_temp.a547_replace('platform.whatsapp_transport_send_v1(uuid,boolean,uuid)',
  'SET send_enabled = p_enabled, version = s.version + 1',
  'SET send_enabled = p_enabled, ai_autosend_enabled = s.ai_autosend_enabled AND p_enabled, version = s.version + 1');

CREATE FUNCTION platform.whatsapp_transport_ai_autosend_v1(p_organization_id UUID, p_enabled BOOLEAN, p_request_id UUID)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_input TEXT; v_replay JSONB; v_before platform_private.whatsapp_transport_state;
  v_after platform_private.whatsapp_transport_state; v_result JSONB;
BEGIN
  PERFORM platform_private.require_p2g_service();
  IF p_organization_id IS NULL OR p_request_id IS NULL OR p_enabled IS NULL THEN
    RAISE EXCEPTION 'whatsapp_transport_invalid_request' USING ERRCODE = '22023';
  END IF;
  v_input := encode(sha256(convert_to(jsonb_build_object('org', p_organization_id, 'autosend', p_enabled)::TEXT, 'UTF8')), 'hex');
  PERFORM pg_advisory_xact_lock(hashtextextended('evo:wazzup:operator:' || p_organization_id::TEXT, 0));
  PERFORM platform_private.ai_autosend_claim_lock(p_organization_id);
  v_replay := platform_private.wazzup_operator_replay(p_organization_id, p_request_id, 'autosend.configure', v_input);
  IF v_replay IS NOT NULL THEN
    RETURN v_replay;
  END IF;
  SELECT * INTO v_before FROM platform_private.whatsapp_transport_state s WHERE s.organization_id = p_organization_id FOR UPDATE;
  IF NOT FOUND OR v_before.active_transport <> 'wazzup' THEN
    RAISE EXCEPTION 'whatsapp_transport_not_wazzup' USING ERRCODE = '55000';
  END IF;
  IF p_enabled AND NOT v_before.send_enabled THEN
    RAISE EXCEPTION 'whatsapp_send_not_enabled' USING ERRCODE = '55000';
  END IF;
  UPDATE platform_private.whatsapp_transport_state s
  SET ai_autosend_enabled = p_enabled, version = s.version + 1, updated_at = clock_timestamp()
  WHERE s.organization_id = p_organization_id
  RETURNING * INTO v_after;
  v_result := jsonb_build_object('transport', v_after.active_transport, 'sendEnabled', v_after.send_enabled,
    'aiAutosendEnabled', v_after.ai_autosend_enabled, 'version', v_after.version);
  INSERT INTO platform_private.wazzup_operator_events (organization_id, request_id, action, input_sha256, before_state, after_state)
  VALUES (p_organization_id, p_request_id, 'autosend.configure', v_input,
    jsonb_build_object('aiAutosendEnabled', v_before.ai_autosend_enabled, 'version', v_before.version), v_result);
  RETURN v_result || jsonb_build_object('replayed', FALSE);
END
$$;

-- ---------------------------------------------------------------------------
-- 3. Ворота ночного режима.
-- ---------------------------------------------------------------------------
-- Почему сейчас нельзя отправить (NULL — можно): прежний путь WAHA как был; через Wazzup нужны ещё отправка из CRM,
-- разрешение автоответов и живой канал этого чата.
CREATE FUNCTION platform_private.ai_autosend_transport_reason(p_organization_id UUID, p_conversation_id UUID)
RETURNS TEXT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE
    WHEN platform_private.whatsapp_send_allowed(p_organization_id, p_conversation_id) THEN NULL
    WHEN NOT platform_private.whatsapp_wazzup_send_allowed(p_organization_id, p_conversation_id) THEN 'receive_only'
    WHEN NOT COALESCE((SELECT s.ai_autosend_enabled FROM platform_private.whatsapp_transport_state s
      WHERE s.organization_id = p_organization_id), FALSE) THEN 'auto_send_off'
    WHEN NOT EXISTS (SELECT 1 FROM platform.communication_conversations c
      JOIN platform_private.wazzup_channels ch ON ch.organization_id = c.organization_id AND ch.channel_id = c.wazzup_channel_id
      WHERE c.organization_id = p_organization_id AND c.id = p_conversation_id AND ch.state = 'active'
        AND ch.observed_at >= statement_timestamp() - INTERVAL '10 minutes') THEN 'channel_down'
  END
$$;

-- Что за ответ о сессии приходит от CRM: при пути Wazzup готовность канала проверяет сама база (выше), WAHA — как раньше.
CREATE FUNCTION platform_private.ai_autosend_provider_ready(p_organization_id UUID, p_provider_status TEXT)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE((SELECT s.active_transport = 'wazzup' FROM platform_private.whatsapp_transport_state s
    WHERE s.organization_id = p_organization_id), FALSE) OR p_provider_status = 'WORKING'
$$;

CREATE FUNCTION platform_private.ai_autosend_direct_chat(p_organization_id UUID, p_conversation_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM platform.communication_conversations c
    WHERE c.organization_id = p_organization_id AND c.id = p_conversation_id AND (
      -- Wazzup: группы отсекаются ещё в приёме, привязка чата есть только у личной переписки.
      (c.wazzup_channel_id IS NOT NULL AND EXISTS (SELECT 1 FROM platform_private.wazzup_chat_bindings b
        WHERE b.organization_id = c.organization_id AND b.conversation_id = c.id AND b.channel_id = c.wazzup_channel_id))
      OR (c.waha_session_name = 'crm_primary' AND EXISTS (SELECT 1 FROM platform_private.waha_direct_chat_bindings b
        WHERE b.organization_id = c.organization_id AND b.conversation_id = c.id AND b.waha_session_name = 'crm_primary'))))
$$;

CREATE FUNCTION platform_private.ai_autosend_instagram_comment(p_organization_id UUID, p_message_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM platform_private.wazzup_message_bindings b
    JOIN platform_private.provider_webhook_events e ON e.organization_id = b.organization_id AND e.id = b.source_webhook_event_id
    WHERE b.organization_id = p_organization_id AND b.communication_message_id = p_message_id
      AND COALESCE(jsonb_typeof(e.raw_payload -> 'instPost'), 'null') <> 'null')
$$;

-- Партнёрский чат: единый помощник ночью его не берёт (им занимается B2B-агент). Намеренно осторожно: номер или Instagram
-- из контактов «Партнёров» партнёрский и без связки — чат с открытой карточкой связка не берёт (514). Контакты, найденные
-- агентом, как и там, не в счёт.
CREATE FUNCTION platform_private.ai_autosend_partner_chat(p_organization_id UUID, p_conversation_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM platform_private.b2b_partner_conversations pc
      WHERE pc.organization_id = p_organization_id AND pc.conversation_id = p_conversation_id)
    OR EXISTS (SELECT 1 FROM platform.communication_conversations c
      JOIN platform.leads l ON l.organization_id = c.organization_id
        AND (l.id = c.canonical_lead_id OR (l.client_id = c.canonical_client_id AND l.lifecycle_state = 'open'))
      WHERE c.organization_id = p_organization_id AND c.id = p_conversation_id
        AND (l.stage_key = 'partnership' OR platform_private.lead_is_partner(c.organization_id, l.id)))
    OR EXISTS (SELECT 1 FROM platform_private.wazzup_chat_bindings b
      JOIN platform_private.b2b_partner_contacts k ON k.organization_id = b.organization_id AND NOT k.added_by_agent
      WHERE b.organization_id = p_organization_id AND b.conversation_id = p_conversation_id
        AND CASE WHEN b.chat_digits LIKE 'ig:%' THEN k.channel = 'instagram' AND b.chat_digits = ANY (k.match_keys)
          -- Казахстанский и российский номер часто записан через «8»: «8 7XX …» — тот же, что +7.
          ELSE k.channel IN ('phone', 'whatsapp')
            AND k.match_keys && (platform_private.person_phone_match_keys('+' || b.chat_digits)
              || platform_private.person_phone_match_keys(
                CASE WHEN b.chat_digits ~ '^7[0-9]{10}$' THEN '8' || substr(b.chat_digits, 2) END)) END)
    OR EXISTS (SELECT 1 FROM platform_private.waha_direct_chat_bindings w
      JOIN platform_private.b2b_partner_contacts k ON k.organization_id = w.organization_id AND NOT k.added_by_agent
        AND k.channel IN ('phone', 'whatsapp')
      WHERE w.organization_id = p_organization_id AND w.conversation_id = p_conversation_id
        AND w.normalized_chat_id LIKE '%@c.us'
        AND k.match_keys && (platform_private.person_phone_match_keys('+' || split_part(w.normalized_chat_id, '@', 1))
          || platform_private.person_phone_match_keys(CASE WHEN split_part(w.normalized_chat_id, '@', 1) ~ '^7[0-9]{10}$'
            THEN '8' || substr(split_part(w.normalized_chat_id, '@', 1), 2) END)))
$$;

-- Родитель действующего студента пишет со своего номера. Разбор 539 анкету не смотрит, поэтому ночной режим сверяет
-- номер этого чата с телефонами отца и матери из анкет незакрытых дел (разбор написаний как в 306 и запись через «8»,
-- как у партнёров). Закрытое дело, как и у самого студента по 539, уже продажи. Индекс — чтобы не обходить все анкеты.
CREATE INDEX student_profile_fields_parent_phone_idx ON platform.student_profile_fields
  (organization_id, (right(regexp_replace(value, '[^0-9]', '', 'g'), 7)))
  WHERE field_key IN ('father_mobile_phone', 'mother_mobile_phone') AND value IS NOT NULL;

CREATE FUNCTION platform_private.ai_autosend_parent_chat(p_organization_id UUID, p_conversation_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1
    FROM (
      SELECT b.chat_digits AS digits FROM platform_private.wazzup_chat_bindings b
        WHERE b.organization_id = p_organization_id AND b.conversation_id = p_conversation_id
          AND b.chat_digits NOT LIKE 'ig:%'
      UNION ALL
      SELECT split_part(w.normalized_chat_id, '@', 1) FROM platform_private.waha_direct_chat_bindings w
        WHERE w.organization_id = p_organization_id AND w.conversation_id = p_conversation_id
          AND w.normalized_chat_id LIKE '%@c.us'
    ) AS number
    JOIN platform.student_profile_fields f ON f.organization_id = p_organization_id
      AND f.field_key IN ('father_mobile_phone', 'mother_mobile_phone') AND f.value IS NOT NULL
      AND right(regexp_replace(f.value, '[^0-9]', '', 'g'), 7) = right(number.digits, 7)
    JOIN platform.student_cases s ON s.organization_id = f.organization_id AND s.id = f.student_case_id
      AND s.state <> 'closed'
    WHERE platform_private.person_phone_match_keys(f.value)
      && (platform_private.person_phone_match_keys('+' || number.digits)
        || platform_private.person_phone_match_keys(
          CASE WHEN number.digits ~ '^7[0-9]{10}$' THEN '8' || substr(number.digits, 2) END)))
$$;

-- Тот же текст в этот чат ещё в пути или с неизвестным итогом: правило `duplicate_of_unresolved` ручного ответа (266).
-- Свои части того же решения не в счёт; подтверждение Wazzup или WAHA снимает запрет.
CREATE FUNCTION platform_private.ai_autosend_unresolved_text(p_organization_id UUID, p_conversation_id UUID,
  p_decision_id UUID, p_text TEXT)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p_text IS NOT NULL AND EXISTS (SELECT 1 FROM platform.manual_send_authorizations a
    JOIN platform_private.durable_work_items i ON i.organization_id = a.organization_id
      AND i.manual_send_authorization_id = a.id AND i.kind = 'manual_whatsapp_send'
    LEFT JOIN platform_private.durable_work_attempts t ON t.organization_id = i.organization_id
      AND t.work_item_id = i.id AND t.outcome = 'unknown_result'
    WHERE a.organization_id = p_organization_id AND a.conversation_id = p_conversation_id
      AND a.final_text_sha256 = encode(sha256(convert_to(p_text, 'UTF8')), 'hex')
      AND a.ai_autosend_decision_id IS DISTINCT FROM p_decision_id
      -- Отменённая или пропущенная ночная отправка не уйдёт: взять её работу нельзя.
      AND NOT EXISTS (SELECT 1 FROM platform_private.ai_autosend_log d
        WHERE d.id = a.ai_autosend_decision_id AND d.status IN ('cancelled', 'skipped'))
      AND (i.state IN ('queued', 'leased', 'retry_wait') OR (t.id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM platform_private.manual_send_provider_bindings b
          WHERE b.organization_id = i.organization_id AND b.durable_work_item_id = i.id)
        AND NOT EXISTS (SELECT 1 FROM platform_private.wazzup_send_bindings w
          WHERE w.organization_id = i.organization_id AND w.durable_work_item_id = i.id)
        AND NOT platform_private.manual_whatsapp_send_not_found_settled(t.organization_id, t.id))))
$$;

-- Сообщение в чате — это наш же ночной ответ, записанный эхом Wazzup раньше, чем завершилась отправка.
CREATE FUNCTION platform_private.ai_autosend_echo(p_organization_id UUID, p_message_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM platform_private.wazzup_send_bindings w
    JOIN platform.manual_send_authorizations a
      ON a.organization_id = w.organization_id AND a.id = w.manual_send_authorization_id
    WHERE w.organization_id = p_organization_id AND w.communication_message_id = p_message_id AND a.kind = 'ai_autosend')
$$;

-- Прямо перед отправкой: захват работы автоответа ещё раз проходит все правила. Что-то выключили — решение отменяется,
-- работа остаётся несхваченной, ничего не уходит. Ручные отправки эта проверка не касается.
CREATE FUNCTION platform_private.ai_autosend_claim_blocked(p_organization_id UUID, p_work_item_id UUID)
RETURNS BOOLEAN LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_row platform_private.ai_autosend_log; v_reason TEXT;
BEGIN
  SELECT l.* INTO v_row FROM platform_private.durable_work_items i
  JOIN platform.manual_send_authorizations a
    ON a.organization_id = i.organization_id AND a.id = i.manual_send_authorization_id AND a.kind = 'ai_autosend'
  JOIN platform_private.ai_autosend_log l ON l.organization_id = a.organization_id AND l.id = a.ai_autosend_decision_id
  WHERE i.organization_id = p_organization_id AND i.id = p_work_item_id AND i.kind = 'manual_whatsapp_send';
  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;
  -- Замок захвата (тот же, что берёт сам захват): пока идут проверка и захват, выключатели ждут.
  PERFORM platform_private.ai_autosend_claim_lock(p_organization_id);
  SELECT l.* INTO v_row FROM platform_private.ai_autosend_log l WHERE l.id = v_row.id;
  IF v_row.status <> 'authorized' THEN
    RETURN TRUE;
  END IF;
  v_reason := platform_private.ai_autosend_check(v_row, 'authorize', v_row.text, v_row.cited_chunk_ids);
  IF v_reason IS NULL THEN
    RETURN FALSE;
  END IF;
  PERFORM platform_private.ai_autosend_cancel_pending(v_row.organization_id, NULL, v_row.id, v_reason);
  RETURN TRUE;
END
$$;

-- Захват ночной отправки, брошенный на полпути (CRM перезапустилась, итог не записался): аренда вышла, и работа стоит в
-- голове очереди этого чата (266: голова своя у каждого чата) — тогда любая следующая отправка в него, в том числе ответ
-- сотрудника, отказывает («not the next eligible item»). Закрываем так же, как закрыл бы следующий захват именно этой
-- работы: «неизвестно», ничего не уходит.
CREATE FUNCTION platform_private.ai_autosend_release_abandoned(p_organization_id UUID)
RETURNS INTEGER LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE r RECORD; v_released INTEGER := 0;
BEGIN
  -- Тот же замок, что берёт захват.
  PERFORM pg_advisory_xact_lock(hashtextextended('evo:p5b:manual-whatsapp-exact-claim:' || p_organization_id::TEXT, 0));
  FOR r IN SELECT i.id AS work_item_id, t.id AS attempt_id
    FROM platform_private.durable_work_items i
    JOIN platform.manual_send_authorizations a
      ON a.organization_id = i.organization_id AND a.id = i.manual_send_authorization_id AND a.kind = 'ai_autosend'
    JOIN platform_private.durable_work_attempts t
      ON t.organization_id = i.organization_id AND t.work_item_id = i.id AND t.finished_at IS NULL
    WHERE i.organization_id = p_organization_id AND i.kind = 'manual_whatsapp_send' AND i.state = 'leased'
      AND t.lease_expires_at <= clock_timestamp()
    ORDER BY i.queue_message_id LIMIT 20 LOOP
    BEGIN
      PERFORM platform_private.p2g_open_unknown_review(r.work_item_id, r.attempt_id, 'worker_lease_expired_before_result',
        'ai-autosend:lease-expired', platform_private.p3c_request_child_id(r.work_item_id, 'ai-autosend-lease-expired'));
      v_released := v_released + 1;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'night send could not close an abandoned attempt (%): %', SQLSTATE, SQLERRM;
    END;
  END LOOP;
  RETURN v_released;
END
$$;

-- Канал решения в журнале автоответчика.
ALTER TABLE platform_private.ai_autosend_log ADD COLUMN channel TEXT
  CONSTRAINT ai_autosend_log_channel_check CHECK (channel IS NULL OR channel IN ('whatsapp', 'instagram'));

CREATE FUNCTION platform_private.ai_autosend_log_channel()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  NEW.channel := CASE WHEN platform_private.wazzup_is_instagram_conversation(NEW.organization_id, NEW.conversation_id)
    THEN 'instagram' ELSE 'whatsapp' END;
  RETURN NEW;
END
$$;

CREATE TRIGGER ai_autosend_log_channel BEFORE INSERT ON platform_private.ai_autosend_log
  FOR EACH ROW EXECUTE FUNCTION platform_private.ai_autosend_log_channel();

-- ---------------------------------------------------------------------------
-- 4. Правки прежних функций.
-- ---------------------------------------------------------------------------
-- 4.1 Правила решения (275–277): общий выключатель, канал, партнёры; для отправки (не тихий режим) — путь и разрешение;
--     согласие без запрета Instagram (его закрывает переключатель канала); личный чат Wazzup; комментарий под постом.
SELECT pg_temp.a547_replace('platform_private.ai_autosend_check(platform_private.ai_autosend_log,text,text,bigint[])',
  $old$    RETURN 'disabled';
  END IF;$old$,
  $new$    RETURN 'disabled';
  END IF;
  IF platform_private.ai_agents_off(p_log.organization_id) THEN
    RETURN 'agents_off';
  END IF;
  IF NOT platform_private.ai_channel_enabled(p_log.organization_id, p_log.conversation_id) THEN
    RETURN 'channel_off';
  END IF;
  IF platform_private.ai_autosend_partner_chat(p_log.organization_id, p_log.conversation_id) THEN
    RETURN 'b2b_chat';
  END IF;$new$);
SELECT pg_temp.a547_replace('platform_private.ai_autosend_check(platform_private.ai_autosend_log,text,text,bigint[])',
  $old$  IF NOT platform_private.whatsapp_send_allowed(p_log.organization_id, p_log.conversation_id) THEN
    RETURN 'receive_only';
  END IF;$old$,
  $new$  -- Тихий режим ничего не отправляет и разрешения на отправку не требует.
  IF p_log.mode IS DISTINCT FROM 'shadow' THEN
    v_reason := platform_private.ai_autosend_transport_reason(p_log.organization_id, p_log.conversation_id);
    IF v_reason IS NOT NULL THEN
      RETURN v_reason;
    END IF;
  END IF;$new$);
SELECT pg_temp.a547_replace('platform_private.ai_autosend_check(platform_private.ai_autosend_log,text,text,bigint[])',
  'platform_private.ai_agent_conversation_ai_allowed(', 'platform_private.ai_assistant_consent_allowed(');
SELECT pg_temp.a547_replace('platform_private.ai_autosend_check(platform_private.ai_autosend_log,text,text,bigint[])',
  $old$  v_reason := platform_private.ai_autosend_text_reason(p_text);
  IF v_reason IS NOT NULL THEN
    RETURN v_reason;
  END IF;$old$,
  $new$  v_reason := platform_private.ai_autosend_text_reason(p_text);
  IF v_reason IS NOT NULL THEN
    RETURN v_reason;
  END IF;
  IF platform_private.ai_autosend_unresolved_text(p_log.organization_id, p_log.conversation_id, p_log.id, p_text) THEN
    RETURN 'duplicate_of_unresolved';
  END IF;$new$);
-- Тот же разрешающий путь без запрета Instagram: его закрывает переключатель канала выше.
SELECT pg_temp.a547_replace('platform_private.ai_autosend_check(platform_private.ai_autosend_log,text,text,bigint[])',
  'platform_private.whatsapp_gemini_allowed(', 'platform_private.ai_assistant_transport_allowed(');
SELECT pg_temp.a547_replace('platform_private.ai_autosend_check(platform_private.ai_autosend_log,text,text,bigint[])',
  $old$  IF v_conv.waha_session_name <> 'crm_primary' OR NOT EXISTS (SELECT 1 FROM platform_private.waha_direct_chat_bindings b
    WHERE b.organization_id = v_conv.organization_id AND b.conversation_id = v_conv.id
      AND b.waha_session_name = 'crm_primary') THEN$old$,
  $new$  IF NOT platform_private.ai_autosend_direct_chat(v_conv.organization_id, v_conv.id) THEN$new$);
SELECT pg_temp.a547_replace('platform_private.ai_autosend_check(platform_private.ai_autosend_log,text,text,bigint[])',
  $old$    RETURN 'history_message';
  END IF;$old$,
  $new$    RETURN 'history_message';
  END IF;
  IF platform_private.ai_autosend_instagram_comment(v_msg.organization_id, v_msg.id) THEN
    RETURN 'instagram_comment';
  END IF;$new$);

-- Общий разбор входящих (539): студенту и действующему клиенту ночью не отвечаем, даже когда чат стоит в очереди продаж
-- (общий номер с ребёнком, двойник карточки, продажа без дела). Партнёра он тоже называет; наша проверка выше строже.
SELECT pg_temp.a547_replace('platform_private.ai_autosend_check(platform_private.ai_autosend_log,text,text,bigint[])',
  $old$  IF NOT FOUND OR v_conv.queue <> 'sales' THEN
    RETURN 'not_sales';
  END IF;$old$,
  $new$  IF NOT FOUND OR v_conv.queue <> 'sales' THEN
    RETURN 'not_sales';
  END IF;
  CASE platform_private.inbound_route_v1(p_log.organization_id, p_log.conversation_id) ->> 'route'
    WHEN 'sales' THEN
      -- Родитель со своего номера: телефон в анкете действующего студента.
      IF platform_private.ai_autosend_parent_chat(p_log.organization_id, p_log.conversation_id) THEN
        RETURN 'student_chat';
      END IF;
    WHEN 'student' THEN RETURN 'student_chat';
    WHEN 'partner' THEN RETURN 'b2b_chat';
    ELSE RETURN 'not_sales';
  END CASE;$new$);

-- 4.2 Авторизация (276): ответ CRM о сессии нужен только пути WAHA.
SELECT pg_temp.a547_replace('platform.ai_autosend_authorize_v1(uuid,uuid,text,uuid)',
  'p_provider_status <> ''WORKING''',
  'NOT platform_private.ai_autosend_provider_ready(p_organization_id, p_provider_status)', 2);

-- 4.3 Захват работы: проверка прямо перед отправкой.
SELECT pg_temp.a547_replace('platform.claim_manual_whatsapp_send_item(uuid,uuid,integer,text,uuid)',
  '  -- 325: WhatsApp подключён только на чтение: работа остаётся в очереди нетронутой (ворота отправки).',
  $new$  -- Ночной режим: автоответ проходит все правила ещё раз прямо перед отправкой.
  IF platform_private.ai_autosend_claim_blocked(p_organization_id, p_work_item_id) THEN
    RETURN pg_catalog.jsonb_build_object('claimed', FALSE, 'queue', 'platform_work_v1',
      'requested_work_item_id', p_work_item_id);
  END IF;
  -- 325: WhatsApp подключён только на чтение: работа остаётся в очереди нетронутой (ворота отправки).$new$);

-- Брошенный захват освобождается перед выбором головы очереди, и часовой уборкой.
SELECT pg_temp.a547_replace('platform.claim_manual_whatsapp_send_item(uuid,uuid,integer,text,uuid)',
  '  -- Find the true per-organization queue head from the durable binding first.',
  $new$  PERFORM platform_private.ai_autosend_release_abandoned(p_organization_id);
  -- Find the true per-organization queue head from the durable binding first.$new$);
SELECT pg_temp.a547_replace('platform_ai_agent.maintenance_v1()',
  '  -- Первым (до замков строк журнала): авторизованные, но не взятые claim за 2',
  $new$  -- Захват, брошенный на полпути (до замков строк журнала): не ждём следующей отправки человека.
  PERFORM platform_private.ai_autosend_release_abandoned(x.organization_id)
  FROM (SELECT DISTINCT i.organization_id FROM platform_private.durable_work_items i
    WHERE i.kind = 'manual_whatsapp_send' AND i.state = 'leased' AND i.leased_until <= clock_timestamp()) x;
  -- Первым (до замков строк журнала): авторизованные, но не взятые claim за 2$new$);

-- 4.4 «Отправлено» и уборка знают подтверждения Wazzup.
SELECT pg_temp.a547_replace('platform.ai_autosend_record_v1(uuid,uuid,text,text,uuid)',
  $old$    WHERE b.organization_id = v_row.organization_id AND b.durable_work_item_id = v_row.work_item_id) THEN$old$,
  $new$    WHERE b.organization_id = v_row.organization_id AND b.durable_work_item_id = v_row.work_item_id)
    AND NOT EXISTS (SELECT 1 FROM platform_private.wazzup_send_bindings w
    WHERE w.organization_id = v_row.organization_id AND w.durable_work_item_id = v_row.work_item_id) THEN$new$);
SELECT pg_temp.a547_replace('platform_ai_agent.maintenance_v1()',
  $old$        WHERE pb.organization_id = l.organization_id AND pb.durable_work_item_id = l.work_item_id LIMIT 1) b ON TRUE$old$,
  $new$        WHERE pb.organization_id = l.organization_id AND pb.durable_work_item_id = l.work_item_id
        UNION ALL SELECT wb.durable_work_item_id FROM platform_private.wazzup_send_bindings wb
        WHERE wb.organization_id = l.organization_id AND wb.durable_work_item_id = l.work_item_id LIMIT 1) b ON TRUE$new$);

-- 4.5 Эхо своего ночного ответа — не ответ продавца.
SELECT pg_temp.a547_replace('platform_private.ai_autosend_staff_signal(uuid,uuid,timestamp with time zone,uuid)',
  $old$            AND a.kind = 'ai_autosend'))$old$,
  $new$            AND a.kind = 'ai_autosend')
        AND NOT platform_private.ai_autosend_echo(m.organization_id, m.id))$new$);
-- Wazzup не подтверждает неизвестный итог (сверка чтением есть только у WAHA): «unknown» держит чат, только пока свежий.
SELECT pg_temp.a547_replace('platform_private.ai_autosend_staff_signal(uuid,uuid,timestamp with time zone,uuid)',
  $old$(s.status = 'unknown' AND NOT s.readback_settled))$old$,
  $new$(s.status = 'unknown' AND NOT s.readback_settled
          AND (COALESCE(s.claimed_at, s.authorized_at) > p_since OR NOT EXISTS (SELECT 1 FROM platform.communication_conversations wc
            WHERE wc.organization_id = p_organization_id AND wc.id = p_conversation_id
              AND wc.wazzup_channel_id IS NOT NULL))))$new$);
SELECT pg_temp.a547_replace('platform_private.ai_autosend_message_view(platform.communication_messages)',
  $old$    WHEN p_message.direction = 'inbound' THEN 'client'$old$,
  $new$    WHEN p_message.direction = 'inbound' THEN 'client'
    WHEN platform_private.ai_autosend_echo(p_message.organization_id, p_message.id) THEN 'autoreply'$new$);

-- 4.6 Причины пропуска словами.
SELECT pg_temp.a547_replace('platform_private.ai_autosend_reason_ru(text)',
  $old$    ELSE 'Пропущено агентом'$old$,
  $new$    WHEN 'agents_off' THEN 'Все ИИ-агенты выключены'
    WHEN 'channel_off' THEN 'Помощник выключен для этого канала'
    WHEN 'b2b_chat' THEN 'Чат партнёра: ночной режим его не берёт'
    WHEN 'student_chat' THEN 'Чат студента или клиента: ночной режим его не берёт'
    WHEN 'auto_send_off' THEN 'Автоответы через Wazzup не разрешены'
    WHEN 'channel_down' THEN 'Канал Wazzup не в работе'
    WHEN 'instagram_comment' THEN 'Комментарий в Instagram, а не личное сообщение'
    WHEN 'duplicate_of_unresolved' THEN 'Тот же текст уже отправлялся, а итог неизвестен'
    ELSE 'Пропущено агентом'$new$);

-- 4.7 Очередь ночных решений: вместо запрета Instagram — переключатель канала.
SELECT pg_temp.a547_replace('platform_ai_agent.autosend_due_v1(jsonb)',
  'OR platform_private.wazzup_is_instagram_conversation(v_msg.organization_id, v_conv.id) THEN',
  'OR NOT platform_private.ai_channel_enabled(v_msg.organization_id, v_conv.id) THEN');
SELECT pg_temp.a547_replace('platform_ai_agent.autosend_due_v1(jsonb)',
  'ELSE ''instagram'' END', 'ELSE ''channel_off'' END');

-- 4.8 Выключенный канал: опрос новых сообщений, память чата, «Помочь с ответом» и сводка.
SELECT pg_temp.a547_replace('platform_ai_agent.inbound_since_v1(timestamp with time zone,uuid,integer)',
  $old$      AND (c.wazzup_channel_id IS NULL OR platform_private.ai_assistant_transport_allowed(c.organization_id, c.id))$old$,
  -- Канал проверяется по найденной строке: так функция не вызывается для каждого чата без новых сообщений.
  $new$      AND (c.wazzup_channel_id IS NULL OR platform_private.ai_assistant_transport_allowed(c.organization_id, c.id))
      AND platform_private.ai_channel_enabled(hit.organization_id, hit.conversation_id)$new$);
SELECT pg_temp.a547_replace('platform.ai_agent_ticket_v1(uuid,text,uuid,uuid)',
  '  -- 325: чат Wazzup, а владелец не разрешил передавать такие тексты в Gemini: билет окна не выдаётся.',
  $new$  -- Ночной режим: помощник выключен для этого канала.
  IF p_purpose = 'answer' AND NOT platform_private.ai_channel_enabled(p_organization_id, p_conversation_id) THEN
    RAISE EXCEPTION 'ai_channel_off' USING ERRCODE = '42501';
  END IF;
  -- 325: чат Wazzup, а владелец не разрешил передавать такие тексты в Gemini: билет окна не выдаётся.$new$);
SELECT pg_temp.a547_replace('platform_private.ai_ticket_allowed(platform_private.ai_tickets)',
  '      -- 325: чат Wazzup без разрешения владельца окну ИИ недоступен.',
  $new$      -- Ночной режим: помощник выключен для этого канала.
      AND platform_private.ai_channel_enabled(p_ticket.organization_id, p_ticket.conversation_id)
      -- 325: чат Wazzup без разрешения владельца окну ИИ недоступен.$new$);
SELECT pg_temp.a547_replace('platform_private.ai_memory_poke(uuid,boolean,integer)',
  '  -- 325: чат Wazzup, а владелец не разрешил передавать такие тексты в Gemini: сводка и интерес не собираются.',
  $new$  -- Ночной режим: помощник выключен для этого канала.
  IF NOT platform_private.ai_channel_enabled(
      (SELECT c.organization_id FROM platform.communication_conversations c WHERE c.id = p_conversation_id), p_conversation_id) THEN
    RETURN jsonb_build_object('conversationId', p_conversation_id, 'status', 'skipped', 'reason', 'ai_channel_off');
  END IF;
  -- 325: чат Wazzup, а владелец не разрешил передавать такие тексты в Gemini: сводка и интерес не собираются.$new$);
SELECT pg_temp.a547_replace('platform_ai_agent.memory_context_v1(uuid,text,integer)',
  'IF NOT platform_private.ai_assistant_transport_allowed(v_org, p_conversation_id) THEN',
  'IF NOT platform_private.ai_assistant_transport_allowed(v_org, p_conversation_id)
    OR NOT platform_private.ai_channel_enabled(v_org, p_conversation_id) THEN');
SELECT pg_temp.a547_replace('platform_ai_agent.memory_context_v1(uuid,text,integer)',
  '''reason'', ''wazzup_ai_off'');',
  '''reason'', CASE WHEN platform_private.ai_channel_enabled(v_org, p_conversation_id) THEN ''wazzup_ai_off'' ELSE ''ai_channel_off'' END);');
SELECT pg_temp.a547_replace('platform.ai_agent_memory_v1(uuid,uuid)',
  $old$v_gate AND v_allowed$old$,
  $new$v_gate AND v_allowed AND platform_private.ai_channel_enabled(p_organization_id, p_conversation_id)$new$, 3);
SELECT pg_temp.a547_replace('platform.ai_agent_memory_v1(uuid,uuid)',
  $old$CASE WHEN v_memory.interest IS NOT NULL OR v_memory.summary IS NOT NULL THEN$old$,
  $new$CASE WHEN platform_private.ai_channel_enabled(p_organization_id, p_conversation_id)
      AND (v_memory.interest IS NOT NULL OR v_memory.summary IS NOT NULL) THEN$new$);
SELECT pg_temp.a547_replace('platform.ai_agent_answer_current_v1(uuid,uuid,text)',
  '  SELECT * INTO v_answer FROM platform_private.ai_answers a',
  $new$  -- Ночной режим: помощник выключен для этого канала — старый черновик не показывается.
  IF NOT platform_private.ai_channel_enabled(p_organization_id, p_conversation_id) THEN
    RETURN jsonb_build_object('answer', NULL, 'latestInboundMessageId', v_latest, 'lastMessageDirection', v_last_direction,
      'consentRecorded', v_settings.gemini_consent_at IS NOT NULL, 'studentAiAllowed', TRUE);
  END IF;
  SELECT * INTO v_answer FROM platform_private.ai_answers a$new$);
SELECT pg_temp.a547_replace('platform.ai_agent_answer_insert_v1(uuid,uuid,text)',
  '  v_settings := platform_private.ai_settings_row(p_organization_id);',
  $new$  -- Ночной режим: помощник выключен для этого канала — черновик не вставляется.
  IF NOT platform_private.ai_channel_enabled(p_organization_id, v_answer.conversation_id) THEN
    RAISE EXCEPTION 'ai_channel_off' USING ERRCODE = '42501';
  END IF;
  v_settings := platform_private.ai_settings_row(p_organization_id);$new$);
SELECT pg_temp.a547_replace('platform_ai_agent.autosend_summary_context_v1(uuid,text,integer)',
  $old$    AND platform_private.ai_agent_conversation_ai_allowed(c.organization_id, c.id)$old$,
  $new$    AND platform_private.ai_assistant_consent_allowed(c.organization_id, c.id)
    AND platform_private.ai_channel_enabled(c.organization_id, c.id)
    AND NOT platform_private.ai_autosend_partner_chat(c.organization_id, c.id)
    AND platform_private.inbound_route_v1(c.organization_id, c.id) ->> 'route' = 'sales'
    AND NOT platform_private.ai_autosend_parent_chat(c.organization_id, c.id)$new$);
SELECT pg_temp.a547_replace('platform_ai_agent.autosend_summary_context_v1(uuid,text,integer)',
  'platform_private.whatsapp_gemini_allowed(', 'platform_private.ai_assistant_transport_allowed(');

-- ---------------------------------------------------------------------------
-- 5. Права.
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION
  platform_private.ai_channel_enabled(UUID, UUID),
  platform_private.ai_autosend_transport_reason(UUID, UUID),
  platform_private.ai_autosend_provider_ready(UUID, TEXT),
  platform_private.ai_autosend_direct_chat(UUID, UUID),
  platform_private.ai_autosend_instagram_comment(UUID, UUID),
  platform_private.ai_autosend_partner_chat(UUID, UUID),
  platform_private.ai_autosend_parent_chat(UUID, UUID),
  platform_private.ai_autosend_unresolved_text(UUID, UUID, UUID, TEXT),
  platform_private.ai_autosend_echo(UUID, UUID),
  platform_private.ai_autosend_claim_blocked(UUID, UUID),
  platform_private.ai_autosend_release_abandoned(UUID),
  platform_private.ai_autosend_log_channel(),
  platform.ai_agent_channels_v1(UUID),
  platform.ai_agent_channel_set_v1(UUID, TEXT, BOOLEAN),
  platform.whatsapp_transport_ai_autosend_v1(UUID, BOOLEAN, UUID)
FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT EXECUTE ON FUNCTION platform.ai_agent_channels_v1(UUID), platform.ai_agent_channel_set_v1(UUID, TEXT, BOOLEAN)
  TO authenticated;
GRANT EXECUTE ON FUNCTION platform.whatsapp_transport_ai_autosend_v1(UUID, BOOLEAN, UUID) TO service_role;

DO $a547_verify$
BEGIN
  IF EXISTS (SELECT 1 FROM platform_private.ai_settings s WHERE s.instagram_enabled) THEN
    RAISE EXCEPTION 'a547_instagram_on';
  END IF;
  IF EXISTS (SELECT 1 FROM platform_private.whatsapp_transport_state s WHERE s.ai_autosend_enabled) THEN
    RAISE EXCEPTION 'a547_autosend_on';
  END IF;
END
$a547_verify$;

COMMIT;
