-- 424 «Ответ сотрудника из CRM через Wazzup» (решение владельца 10.12.2026: сотрудники отвечают клиентам прямо из
-- «Продажи -> WhatsApp»; приём Wazzup - миграции 324-326, ADR 0036, runbook wazzup-whatsapp.md). Номер 424: на origin/main
-- последняя 422; 423-424 заняты PR Instagram, 425 - PR медиа; сверяется ещё раз перед слиянием.
--
-- Идея. Ответ идёт по уже существующей цепочке ручной отправки (авторизация -> работа в очереди -> точный захват -> вызов
-- провайдера -> завершение): права, журнал, единственная попытка и идемпотентность остаются теми же. Меняется только то, что
-- было привязано к WAHA: ворота, готовность канала, захват (чат Wazzup вместо привязок WAHA) и запись результата. Отправка
-- ВЫКЛЮЧЕНА, пока оператор не включит её командой `wazzup-ops send on` (флаг `send_enabled`); ИИ-агенты по-прежнему закрыты:
-- ворота `whatsapp_send_allowed` (для агентов и автоответчика) НЕ менялись, открывается только новая функция ручной отправки.
--
-- Что нового (повторный запуск целой миграции отказывает `a424_already_applied`):
--  1) `platform_private.wazzup_send_bindings` - messageId, который вернул Wazzup на нашу отправку, -> сообщение в CRM
--     (только добавление). По нему эхо этого же сообщения (`isEcho`) не создаёт второй копии.
--  2) Ограничение `whatsapp_transport_state_send_check` заменено: `send_enabled` допустим только при пути wazzup.
--  3) `platform.whatsapp_transport_send_v1(организация, вкл/выкл, request_id)` - service_role, команда оператора.
--  4) `platform_private.whatsapp_wazzup_send_allowed` / `whatsapp_manual_send_allowed` - ворота ручного ответа: путь wazzup,
--     флаг включён, беседа привязана к каналу организации и клиент определён однозначно.
--  5) Заменяются под md5-якорями (приём 303/316/320/325/326): запрос ручной отправки и точный захват (ворота), внутренний
--     захват (чат Wazzup), триггер привязки ручной отправки, проекция события Wazzup (эхо нашей отправки), чтение пути для
--     сотрудника (`canReply`, `replyMode = wazzup`).
--  6) `platform.finish_manual_wazzup_send_v1` - запись результата отправки Wazzup (сообщение + привязка); если эхо успело
--     создать сообщение раньше, привязка указывает на него, второго сообщения нет. Замок чата тот же, что у проекции.
BEGIN;

CREATE TEMP TABLE a424_pins (sig TEXT PRIMARY KEY, md5sum TEXT NOT NULL) ON COMMIT DROP;
INSERT INTO a424_pins (sig, md5sum) VALUES
  ('platform.request_manual_whatsapp_send_with_authorization(uuid,uuid,uuid,uuid,text,text,text,uuid)', 'd89f499ee255d5fb161ac74f92ece933'),
  ('platform.claim_manual_whatsapp_send_item(uuid,uuid,integer,text,uuid)', '155b433b99bffab02c9e161cb8a115b6'),
  ('platform_private.claim_next_manual_whatsapp_send_internal(uuid,integer,text,uuid,uuid)', '2c30f5bbc507db484643357921f2ca7d'),
  ('platform_private.require_private_manual_send_binding()', '045184ec950f3be9915e63eed5dffe2d'),
  ('platform_private.wazzup_project_core(uuid,uuid,uuid,uuid,boolean)', 'f474a0642f138968927b3b174cf506a5'),
  ('platform.staff_whatsapp_transport_v1(uuid)', '9049bde902611d9da69c86ace3b183a4');

DO $a424_anchor$
DECLARE r RECORD;
BEGIN
  IF to_regclass('platform_private.whatsapp_transport_state') IS NULL
    OR to_regclass('platform_private.wazzup_message_bindings') IS NULL
    OR to_regclass('platform_private.wazzup_chat_bindings') IS NULL
    OR to_regclass('platform_private.wazzup_operator_events') IS NULL
    OR to_regprocedure('platform_private.whatsapp_send_allowed(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.wazzup_conversation_unresolved(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.wazzup_chat_lock(uuid,uuid,text,boolean)') IS NULL
    OR to_regprocedure('platform_private.wazzup_operator_replay(uuid,uuid,text,text)') IS NULL
    OR to_regprocedure('platform.whatsapp_transport_read_v1(uuid)') IS NULL
    OR to_regprocedure('platform.finish_manual_whatsapp_send(uuid,uuid,uuid,uuid,platform.durable_work_finish_outcome,text,text,timestamptz,uuid)') IS NULL
  THEN
    RAISE EXCEPTION 'a424_anchor_drift: migrations 325 / 326 (Wazzup intake) are not applied' USING ERRCODE = '55000';
  END IF;
  IF to_regclass('platform_private.wazzup_send_bindings') IS NOT NULL
    OR to_regprocedure('platform.whatsapp_transport_send_v1(uuid,boolean,uuid)') IS NOT NULL
    OR to_regprocedure('platform.finish_manual_wazzup_send_v1(uuid,uuid,uuid,uuid,platform.durable_work_finish_outcome,text,text,timestamptz,uuid)') IS NOT NULL
  THEN
    RAISE EXCEPTION 'a424_already_applied' USING ERRCODE = '55000';
  END IF;
  FOR r IN SELECT p.sig, p.md5sum FROM a424_pins p LOOP
    IF (SELECT md5(x.prosrc) FROM pg_catalog.pg_proc x WHERE x.oid = to_regprocedure(r.sig)) IS DISTINCT FROM r.md5sum THEN
      RAISE EXCEPTION 'a424_anchor_drift: % is not the expected definition', r.sig USING ERRCODE = '55000';
    END IF;
  END LOOP;
END
$a424_anchor$;

CREATE TEMP TABLE a424_before ON COMMIT DROP AS
  SELECT p.oid, pins.sig, p.prosecdef, p.provolatile, p.proconfig, p.proacl::TEXT AS acl, p.proowner, p.proleakproof,
    p.proparallel, p.prorettype, p.proretset, p.pronargdefaults
  FROM a424_pins pins JOIN pg_catalog.pg_proc p ON p.oid = to_regprocedure(pins.sig);

CREATE FUNCTION pg_temp.a424_replace(p_signature TEXT, p_old TEXT, p_new TEXT, p_count INTEGER, p_forbid TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE body TEXT; matches INTEGER;
BEGIN
  body := pg_get_functiondef(to_regprocedure(p_signature));
  matches := (length(body) - length(replace(body, p_old, ''))) / length(p_old);
  IF body IS NULL OR matches IS DISTINCT FROM p_count OR (p_forbid IS NOT NULL AND strpos(body, p_forbid) <> 0) THEN
    RAISE EXCEPTION 'a424_replace_drift: % expected %, found %', p_signature, p_count, matches USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(body, p_old, p_new);
END $$;

-- ---------------------------------------------------------------------------
-- 1. Привязка нашей отправки к messageId Wazzup (только добавление).
-- ---------------------------------------------------------------------------
CREATE TABLE platform_private.wazzup_send_bindings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES platform.organizations(id) ON DELETE RESTRICT,
  manual_send_authorization_id UUID NOT NULL,
  durable_work_item_id UUID NOT NULL,
  durable_work_attempt_id UUID NOT NULL,
  communication_message_id UUID NOT NULL,
  channel_id UUID NOT NULL,
  wazzup_message_id TEXT NOT NULL,
  provider_observed_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT wazzup_send_bindings_authorization_key UNIQUE (organization_id, manual_send_authorization_id),
  CONSTRAINT wazzup_send_bindings_work_key UNIQUE (organization_id, durable_work_item_id),
  CONSTRAINT wazzup_send_bindings_attempt_key UNIQUE (organization_id, durable_work_attempt_id),
  CONSTRAINT wazzup_send_bindings_message_key UNIQUE (organization_id, communication_message_id),
  CONSTRAINT wazzup_send_bindings_provider_key UNIQUE (organization_id, channel_id, wazzup_message_id),
  CONSTRAINT wazzup_send_bindings_message_id_check CHECK (wazzup_message_id ~ '^[ -~]+$' AND char_length(wazzup_message_id) <= 128),
  CONSTRAINT wazzup_send_bindings_authorization_fkey FOREIGN KEY (organization_id, manual_send_authorization_id)
    REFERENCES platform.manual_send_authorizations(organization_id, id) ON DELETE RESTRICT,
  CONSTRAINT wazzup_send_bindings_work_fkey FOREIGN KEY (organization_id, durable_work_item_id)
    REFERENCES platform_private.durable_work_items(organization_id, id) ON DELETE RESTRICT,
  CONSTRAINT wazzup_send_bindings_attempt_fkey FOREIGN KEY (organization_id, durable_work_attempt_id)
    REFERENCES platform_private.durable_work_attempts(organization_id, id) ON DELETE RESTRICT,
  CONSTRAINT wazzup_send_bindings_message_fkey FOREIGN KEY (organization_id, communication_message_id)
    REFERENCES platform.communication_messages(organization_id, id) ON DELETE RESTRICT,
  CONSTRAINT wazzup_send_bindings_channel_fkey FOREIGN KEY (organization_id, channel_id)
    REFERENCES platform_private.wazzup_channels(organization_id, channel_id) ON DELETE RESTRICT
);
COMMENT ON TABLE platform_private.wazzup_send_bindings IS
  '424: the messageId Wazzup returned for a send from the CRM -> the stored message; the echo of the same message binds onto it instead of creating a second one. Append-only.';
CREATE TRIGGER wazzup_send_bindings_append_only BEFORE DELETE OR UPDATE ON platform_private.wazzup_send_bindings
  FOR EACH ROW EXECUTE FUNCTION platform_private.block_append_only_mutation();
CREATE TRIGGER wazzup_send_bindings_no_truncate BEFORE TRUNCATE ON platform_private.wazzup_send_bindings
  FOR EACH STATEMENT EXECUTE FUNCTION platform_private.block_append_only_mutation();
ALTER TABLE platform_private.wazzup_send_bindings ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.wazzup_send_bindings FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE platform_private.wazzup_send_bindings FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;

-- ---------------------------------------------------------------------------
-- 2. Флаг отправки допустим при пути wazzup; журнал команд оператора знает действие.
-- ---------------------------------------------------------------------------
ALTER TABLE platform_private.whatsapp_transport_state DROP CONSTRAINT whatsapp_transport_state_send_check;
ALTER TABLE platform_private.whatsapp_transport_state ADD CONSTRAINT whatsapp_transport_state_send_check
  CHECK (NOT send_enabled OR active_transport = 'wazzup');
ALTER TABLE platform_private.wazzup_operator_events DROP CONSTRAINT wazzup_operator_events_action_check;
ALTER TABLE platform_private.wazzup_operator_events ADD CONSTRAINT wazzup_operator_events_action_check
  CHECK (action IN ('transport.configure', 'channel.bind', 'key.provision', 'send.configure'));
COMMENT ON TABLE platform_private.whatsapp_transport_state IS
  '325/424: the one active WhatsApp transport (none, waha, wazzup), the send flag (true only for wazzup, set by whatsapp_transport_send_v1, reset to false by every transport change), the AI trigger flag and the Gemini flag; changed by operator commands without a release.';

-- ---------------------------------------------------------------------------
-- 3. Команда оператора: включить или выключить ответы из CRM.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.whatsapp_transport_send_v1(p_organization_id UUID, p_enabled BOOLEAN, p_request_id UUID)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_input TEXT; v_replay JSONB; v_before platform_private.whatsapp_transport_state; v_after platform_private.whatsapp_transport_state;
  v_result JSONB;
BEGIN
  PERFORM platform_private.require_p2g_service();
  IF p_organization_id IS NULL OR p_request_id IS NULL OR p_enabled IS NULL THEN
    RAISE EXCEPTION 'whatsapp_transport_invalid_request' USING ERRCODE = '22023';
  END IF;
  v_input := encode(sha256(convert_to(jsonb_build_object('org', p_organization_id, 'send', p_enabled)::TEXT, 'UTF8')), 'hex');
  PERFORM pg_advisory_xact_lock(hashtextextended('evo:wazzup:operator:' || p_organization_id::TEXT, 0));
  v_replay := platform_private.wazzup_operator_replay(p_organization_id, p_request_id, 'send.configure', v_input);
  IF v_replay IS NOT NULL THEN
    RETURN v_replay;
  END IF;
  SELECT * INTO v_before FROM platform_private.whatsapp_transport_state s WHERE s.organization_id = p_organization_id FOR UPDATE;
  IF NOT FOUND OR v_before.active_transport <> 'wazzup' THEN
    RAISE EXCEPTION 'whatsapp_transport_not_wazzup' USING ERRCODE = '55000';
  END IF;
  IF p_enabled AND NOT EXISTS (SELECT 1 FROM platform_private.wazzup_channels c WHERE c.organization_id = p_organization_id) THEN
    RAISE EXCEPTION 'wazzup_channel_missing' USING ERRCODE = '55000';
  END IF;
  UPDATE platform_private.whatsapp_transport_state s
  SET send_enabled = p_enabled, version = s.version + 1, updated_at = clock_timestamp()
  WHERE s.organization_id = p_organization_id
  RETURNING * INTO v_after;
  v_result := jsonb_build_object('transport', v_after.active_transport, 'sendEnabled', v_after.send_enabled, 'version', v_after.version);
  INSERT INTO platform_private.wazzup_operator_events (organization_id, request_id, action, input_sha256, before_state, after_state)
  VALUES (p_organization_id, p_request_id, 'send.configure', v_input,
    jsonb_build_object('sendEnabled', v_before.send_enabled, 'version', v_before.version), v_result);
  RETURN v_result || jsonb_build_object('replayed', FALSE);
END
$$;

-- ---------------------------------------------------------------------------
-- 4. Ворота ручного ответа. Ворота агентов (`whatsapp_send_allowed`) не менялись и по-прежнему закрыты при пути wazzup.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.whatsapp_wazzup_send_allowed(p_organization_id UUID, p_conversation_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1
    FROM platform_private.whatsapp_transport_state s
    JOIN platform_private.wazzup_channels ch ON ch.organization_id = s.organization_id
    JOIN platform.communication_conversations c ON c.organization_id = s.organization_id AND c.wazzup_channel_id = ch.channel_id
    WHERE s.organization_id = p_organization_id AND s.active_transport = 'wazzup' AND s.send_enabled
      AND c.id = p_conversation_id)
  AND NOT platform_private.wazzup_conversation_unresolved(p_organization_id, p_conversation_id)
$$;

CREATE FUNCTION platform_private.whatsapp_manual_send_allowed(p_organization_id UUID, p_conversation_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT platform_private.whatsapp_send_allowed(p_organization_id, p_conversation_id)
    OR platform_private.whatsapp_wazzup_send_allowed(p_organization_id, p_conversation_id)
$$;

-- ---------------------------------------------------------------------------
-- 5. Замены под якорями.
-- ---------------------------------------------------------------------------
-- 5.1 Запрос ручной отправки: ворота и готовность канала.
SELECT pg_temp.a424_replace('platform.request_manual_whatsapp_send_with_authorization(uuid,uuid,uuid,uuid,text,text,text,uuid)',
  $old$IF NOT platform_private.whatsapp_send_allowed(p_organization_id, p_conversation_id) THEN$old$,
  $new$IF NOT platform_private.whatsapp_manual_send_allowed(p_organization_id, p_conversation_id) THEN$new$, 1, 'whatsapp_manual_send_allowed');
SELECT pg_temp.a424_replace('platform.request_manual_whatsapp_send_with_authorization(uuid,uuid,uuid,uuid,text,text,text,uuid)',
  $old$  SELECT *
  INTO health
  FROM platform_private.require_ready_messaging_integration(
    p_organization_id,
    'waha'
  );$old$,
  $new$  -- 424: беседа Wazzup проверяется по состоянию канала Wazzup (WAHA здесь запасной путь), остальные - как раньше.
  IF EXISTS (
    SELECT 1 FROM platform.communication_conversations AS wazzup_conversation
    WHERE wazzup_conversation.organization_id = p_organization_id
      AND wazzup_conversation.id = p_conversation_id
      AND wazzup_conversation.wazzup_channel_id IS NOT NULL
  ) THEN
    SELECT
      'ready'::platform.messaging_integration_readiness AS readiness,
      'provider_observed'::platform.messaging_integration_evidence_kind AS evidence_kind,
      'wazzup_channel_active'::TEXT AS reason,
      'wazzup:channel'::TEXT AS evidence_ref,
      wazzup_channel.observed_at AS observed_at
    INTO health
    FROM platform_private.wazzup_channels AS wazzup_channel
    WHERE wazzup_channel.organization_id = p_organization_id
      AND wazzup_channel.state = 'active'
      AND wazzup_channel.observed_at >= statement_timestamp() - INTERVAL '10 minutes';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'wazzup integration is not fresh provider-observed ready' USING ERRCODE = '55000';
    END IF;
  ELSE
    SELECT *
    INTO health
    FROM platform_private.require_ready_messaging_integration(
      p_organization_id,
      'waha'
    );
  END IF;$new$, 1, 'wazzup_channel_active');

-- 5.2 Точный захват: ворота.
SELECT pg_temp.a424_replace('platform.claim_manual_whatsapp_send_item(uuid,uuid,integer,text,uuid)',
  $old$IF NOT platform_private.whatsapp_send_allowed($old$,
  $new$IF NOT platform_private.whatsapp_manual_send_allowed($new$, 1, 'whatsapp_manual_send_allowed');

-- 5.3 Внутренний захват: чат Wazzup вместо привязок WAHA.
SELECT pg_temp.a424_replace('platform_private.claim_next_manual_whatsapp_send_internal(uuid,integer,text,uuid,uuid)',
  $old$  reply_binding platform_private.waha_message_bindings%ROWTYPE;$old$,
  $new$  reply_binding platform_private.waha_message_bindings%ROWTYPE;
  wazzup_chat platform_private.wazzup_chat_bindings%ROWTYPE;
  wazzup_route BOOLEAN;$new$, 1, 'wazzup_route');
SELECT pg_temp.a424_replace('platform_private.claim_next_manual_whatsapp_send_internal(uuid,integer,text,uuid,uuid)',
  $old$  IF authorization_row.id IS NULL
    OR conversation_row.id IS NULL
    OR conversation_row.waha_session_name <> 'crm_primary'
    OR source_message_row.id IS NULL
    OR chat_binding.id IS NULL
    OR reply_binding.id IS NULL
    OR authorization_row.final_text_sha256 <>$old$,
  $new$  wazzup_route := conversation_row.wazzup_channel_id IS NOT NULL;
  IF wazzup_route THEN
    SELECT *
    INTO wazzup_chat
    FROM platform_private.wazzup_chat_bindings AS wazzup_binding
    WHERE wazzup_binding.organization_id = work_item.organization_id
      AND wazzup_binding.conversation_id = authorization_row.conversation_id
      AND wazzup_binding.channel_id = conversation_row.wazzup_channel_id;
  END IF;

  IF authorization_row.id IS NULL
    OR conversation_row.id IS NULL
    OR source_message_row.id IS NULL
    OR (
      NOT wazzup_route
      AND (
        conversation_row.waha_session_name IS DISTINCT FROM 'crm_primary'
        OR chat_binding.id IS NULL
        OR reply_binding.id IS NULL
      )
    )
    OR (wazzup_route AND wazzup_chat.id IS NULL)
    OR authorization_row.final_text_sha256 <>$new$, 1, 'wazzup_binding');
SELECT pg_temp.a424_replace('platform_private.claim_next_manual_whatsapp_send_internal(uuid,integer,text,uuid,uuid)',
  $old$    'queue_payload_is_pointer_only', TRUE
  );
$old$,
  $new$    'queue_payload_is_pointer_only', TRUE
  );

  -- 424: ответ в чат Wazzup: канал и номер чата вместо сессии WAHA и цитаты (ключ `transport` отличает форму).
  IF wazzup_route THEN
    result := (result - 'waha_session_name' - 'raw_reply_to') || pg_catalog.jsonb_build_object(
      'transport', 'wazzup',
      'wazzup_channel_id', conversation_row.wazzup_channel_id,
      'raw_chat_id', wazzup_chat.chat_digits
    );
  END IF;
$new$, 1, '''transport'', ''wazzup''');

-- 5.4 Триггер привязки ручной отправки: привязка Wazzup тоже годится.
SELECT pg_temp.a424_replace('platform_private.require_private_manual_send_binding()',
  $old$    AND NOT EXISTS ($old$,
  $new$    AND NOT EXISTS (
      SELECT 1
      FROM platform_private.wazzup_send_bindings AS wazzup_binding
      WHERE wazzup_binding.organization_id = NEW.organization_id
        AND wazzup_binding.communication_message_id = NEW.id
        AND wazzup_binding.manual_send_authorization_id = NEW.manual_send_authorization_id
    )
    AND NOT EXISTS ($new$, 1, 'wazzup_send_bindings');

-- 5.5 Проекция: эхо нашей отправки привязывается к уже записанному сообщению, второй копии нет.
SELECT pg_temp.a424_replace('platform_private.wazzup_project_core(uuid,uuid,uuid,uuid,boolean)',
  $old$    v_msg := platform_private.wazzup_insert_message(p_organization_id, ch.channel_id, p_event_id, e.payload_id, e.provider_account_ref,
      e.provider_occurred_at, conv.id, CASE WHEN v_echo THEN v_sales ELSE v_customer END, v_echo, v_body);$old$,
  $new$    v_msg := NULL;
    IF v_echo THEN
      -- 424: это эхо сообщения, отправленного из CRM: оно уже записано при завершении отправки.
      SELECT sb.communication_message_id INTO v_msg FROM platform_private.wazzup_send_bindings sb
      WHERE sb.organization_id = p_organization_id AND sb.channel_id = ch.channel_id AND sb.wazzup_message_id = e.payload_id;
    END IF;
    IF v_msg IS NULL THEN
      v_msg := platform_private.wazzup_insert_message(p_organization_id, ch.channel_id, p_event_id, e.payload_id, e.provider_account_ref,
        e.provider_occurred_at, conv.id, CASE WHEN v_echo THEN v_sales ELSE v_customer END, v_echo, v_body);
    END IF;$new$, 1, 'wazzup_send_bindings');

-- 5.6 Чтение пути для сотрудника: можно ли отвечать из CRM.
SELECT pg_temp.a424_replace('platform.staff_whatsapp_transport_v1(uuid)',
  $old$'canReply', COALESCE(v_state.active_transport, 'none') <> 'wazzup',$old$,
  $new$'canReply', COALESCE(v_state.active_transport, 'none') <> 'wazzup' OR COALESCE(v_state.send_enabled, FALSE),$new$, 1, 'send_enabled');
SELECT pg_temp.a424_replace('platform.staff_whatsapp_transport_v1(uuid)',
  $old$'replyMode', CASE WHEN COALESCE(v_state.active_transport, 'none') = 'wazzup' THEN 'receive_only' ELSE 'waha' END,$old$,
  $new$'replyMode', CASE WHEN COALESCE(v_state.active_transport, 'none') = 'wazzup'
      THEN CASE WHEN COALESCE(v_state.send_enabled, FALSE) THEN 'wazzup' ELSE 'receive_only' END ELSE 'waha' END,$new$, 1, 'THEN ''wazzup''');

DROP FUNCTION pg_temp.a424_replace(TEXT, TEXT, TEXT, INTEGER, TEXT);

-- ---------------------------------------------------------------------------
-- 6. Запись результата отправки Wazzup (по образцу finish_manual_whatsapp_send, 080, с привязкой Wazzup).
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.finish_manual_wazzup_send_v1(
  p_organization_id UUID,
  p_work_item_id UUID,
  p_attempt_id UUID,
  p_authorization_id UUID,
  p_outcome platform.durable_work_finish_outcome,
  p_error_code TEXT,
  p_provider_message_id TEXT,
  p_provider_observed_at TIMESTAMPTZ,
  p_request_id UUID
)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  work_item platform_private.durable_work_items%ROWTYPE;
  attempt_row platform_private.durable_work_attempts%ROWTYPE;
  authorization_row platform.manual_send_authorizations%ROWTYPE;
  conversation_row platform.communication_conversations%ROWTYPE;
  source_message_row platform.communication_messages%ROWTYPE;
  sender_participant platform.conversation_participants%ROWTYPE;
  chat_row platform_private.wazzup_chat_bindings%ROWTYPE;
  echo_binding platform_private.wazzup_message_bindings%ROWTYPE;
  replay_binding platform_private.wazzup_send_bindings%ROWTYPE;
  created_message_id UUID := gen_random_uuid();
  finish_result JSONB;
  evidence_ref TEXT;
  input_sha256 TEXT;
  replayed JSONB;
BEGIN
  PERFORM platform_private.require_p2g_service();

  IF p_organization_id IS NULL OR p_work_item_id IS NULL OR p_attempt_id IS NULL OR p_authorization_id IS NULL
    OR p_outcome IS NULL OR p_outcome NOT IN ('succeeded', 'terminal_error', 'unknown_result')
    OR (p_outcome = 'succeeded' AND (p_error_code IS NOT NULL OR p_provider_message_id IS NULL
      OR btrim(p_provider_message_id) = '' OR char_length(btrim(p_provider_message_id)) > 128
      OR btrim(p_provider_message_id) !~ '^[ -~]+$' OR p_provider_observed_at IS NULL))
    OR (p_outcome <> 'succeeded' AND (p_error_code IS NULL OR btrim(p_error_code) !~ '^[a-z][a-z0-9_]{1,63}$'
      OR p_provider_message_id IS NOT NULL OR p_provider_observed_at IS NOT NULL))
  THEN
    RAISE EXCEPTION 'Manual-send finish input is invalid' USING ERRCODE = '22023';
  END IF;

  evidence_ref := CASE p_outcome
    WHEN 'succeeded' THEN 'manual-send-provider-accepted'
    WHEN 'unknown_result' THEN 'manual-send-provider-ambiguous'
    ELSE 'manual-send-provider-rejected'
  END;

  PERFORM platform_private.lock_p2g_request(p_request_id);
  input_sha256 := encode(sha256(convert_to(jsonb_build_object(
    'work_item_id', p_work_item_id, 'attempt_id', p_attempt_id, 'outcome', p_outcome,
    'error_code', CASE WHEN p_outcome = 'succeeded' THEN NULL ELSE btrim(p_error_code) END,
    'evidence_ref', evidence_ref, 'retry_delay_seconds', NULL)::TEXT, 'UTF8')), 'hex');
  replayed := platform_private.p2g_replay_request(p_request_id, 'finish', input_sha256);
  IF replayed IS NOT NULL THEN
    IF p_outcome = 'succeeded' THEN
      SELECT * INTO replay_binding FROM platform_private.wazzup_send_bindings b
      WHERE b.organization_id = p_organization_id AND b.manual_send_authorization_id = p_authorization_id
        AND b.durable_work_item_id = p_work_item_id AND b.durable_work_attempt_id = p_attempt_id;
      IF replay_binding.id IS NULL OR replay_binding.wazzup_message_id <> btrim(p_provider_message_id)
        OR replay_binding.provider_observed_at <> p_provider_observed_at THEN
        RAISE EXCEPTION 'Manual-send finish replay does not match provider binding' USING ERRCODE = '23505';
      END IF;
    END IF;
    RETURN replayed || jsonb_build_object('organization_id', p_organization_id, 'work_item_id', p_work_item_id,
      'attempt_id', p_attempt_id, 'outcome', p_outcome, 'provider_identity_private', p_outcome = 'succeeded');
  END IF;

  SELECT * INTO work_item FROM platform_private.durable_work_items AS item
  WHERE item.organization_id = p_organization_id AND item.id = p_work_item_id AND item.kind = 'manual_whatsapp_send'
    AND item.manual_send_authorization_id = p_authorization_id AND item.state = 'leased'
  FOR UPDATE;
  SELECT * INTO attempt_row FROM platform_private.durable_work_attempts AS attempt
  WHERE attempt.organization_id = p_organization_id AND attempt.id = p_attempt_id AND attempt.work_item_id = p_work_item_id
    AND attempt.attempt_number = 1 AND attempt.finished_at IS NULL
  FOR UPDATE;
  SELECT * INTO authorization_row FROM platform.manual_send_authorizations AS authz
  WHERE authz.organization_id = p_organization_id AND authz.id = p_authorization_id;
  SELECT * INTO conversation_row FROM platform.communication_conversations AS conversation
  WHERE conversation.organization_id = p_organization_id AND conversation.id = authorization_row.conversation_id
    AND conversation.wazzup_channel_id IS NOT NULL;
  SELECT * INTO source_message_row FROM platform.communication_messages AS message
  WHERE message.organization_id = p_organization_id AND message.id = authorization_row.source_message_id
    AND message.conversation_id = authorization_row.conversation_id AND message.direction = 'inbound';
  SELECT * INTO sender_participant FROM platform.conversation_participants AS participant
  WHERE participant.organization_id = p_organization_id AND participant.conversation_id = authorization_row.conversation_id
    AND participant.membership_id = authorization_row.authorized_by_membership_id
    AND participant.participant_kind IN ('admin', 'sales', 'curator')
  ORDER BY participant.created_at DESC, participant.id DESC LIMIT 1;
  SELECT * INTO chat_row FROM platform_private.wazzup_chat_bindings AS chat
  WHERE chat.organization_id = p_organization_id AND chat.conversation_id = authorization_row.conversation_id
    AND chat.channel_id = conversation_row.wazzup_channel_id;

  IF work_item.id IS NULL OR attempt_row.id IS NULL OR authorization_row.id IS NULL OR conversation_row.id IS NULL
    OR source_message_row.id IS NULL OR sender_participant.id IS NULL OR chat_row.id IS NULL
    OR authorization_row.final_text_sha256 <> encode(sha256(convert_to(btrim(authorization_row.final_text), 'UTF8')), 'hex')
  THEN
    RAISE EXCEPTION 'Manual-send finish identity does not match the live lease' USING ERRCODE = '42501';
  END IF;

  IF p_outcome = 'succeeded' THEN
    -- Тот же замок чата, что у проекции: эхо и эта запись не пишут сообщение одновременно.
    PERFORM platform_private.wazzup_chat_lock(p_organization_id, conversation_row.wazzup_channel_id, chat_row.chat_digits, TRUE);
    SELECT * INTO echo_binding FROM platform_private.wazzup_message_bindings b
    WHERE b.organization_id = p_organization_id AND b.channel_id = conversation_row.wazzup_channel_id
      AND b.wazzup_message_id = btrim(p_provider_message_id);
    IF echo_binding.id IS NOT NULL THEN
      -- Эхо успело раньше: сообщение уже в беседе, второй копии не создаём.
      created_message_id := echo_binding.communication_message_id;
    ELSE
      INSERT INTO platform.communication_messages (id, organization_id, conversation_id, student_case_id, sender_participant_id,
        direction, body_text, language, student_visible, message_identity_source, waha_session_name, waha_message_id,
        kommo_account_id, kommo_conversation_id, kommo_message_id, amocrm_account_id, amocrm_lead_id, amocrm_contact_id,
        source_webhook_event_id, manual_send_authorization_id, autonomous_reply_intent_id, created_at)
      VALUES (created_message_id, p_organization_id, conversation_row.id, conversation_row.student_case_id, sender_participant.id,
        'outbound', authorization_row.final_text, source_message_row.language, TRUE, 'private_manual_send_binding',
        NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, source_message_row.source_webhook_event_id, authorization_row.id, NULL,
        p_provider_observed_at);
    END IF;
    INSERT INTO platform_private.wazzup_send_bindings (organization_id, manual_send_authorization_id, durable_work_item_id,
      durable_work_attempt_id, communication_message_id, channel_id, wazzup_message_id, provider_observed_at)
    VALUES (p_organization_id, authorization_row.id, work_item.id, attempt_row.id, created_message_id,
      conversation_row.wazzup_channel_id, btrim(p_provider_message_id), p_provider_observed_at);
  END IF;

  finish_result := platform.finish_durable_work(p_work_item_id, p_attempt_id, p_outcome,
    CASE WHEN p_outcome = 'succeeded' THEN NULL ELSE btrim(p_error_code) END, evidence_ref, NULL, p_request_id);

  RETURN finish_result || jsonb_build_object('organization_id', p_organization_id, 'work_item_id', p_work_item_id,
    'attempt_id', p_attempt_id, 'outcome', p_outcome,
    'communication_message_id', CASE WHEN p_outcome = 'succeeded' THEN created_message_id ELSE NULL END,
    'provider_identity_private', TRUE);
END
$$;

-- ---------------------------------------------------------------------------
-- Права: новые функции - только service_role (внутренние - никому); заменённые сохраняют прежние права.
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION platform.whatsapp_transport_send_v1(UUID, BOOLEAN, UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT EXECUTE ON FUNCTION platform.whatsapp_transport_send_v1(UUID, BOOLEAN, UUID) TO service_role;
REVOKE ALL ON FUNCTION platform.finish_manual_wazzup_send_v1(UUID, UUID, UUID, UUID, platform.durable_work_finish_outcome, TEXT, TEXT, TIMESTAMPTZ, UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT EXECUTE ON FUNCTION platform.finish_manual_wazzup_send_v1(UUID, UUID, UUID, UUID, platform.durable_work_finish_outcome, TEXT, TEXT, TIMESTAMPTZ, UUID) TO service_role;
REVOKE ALL ON FUNCTION platform_private.whatsapp_wazzup_send_allowed(UUID, UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
REVOKE ALL ON FUNCTION platform_private.whatsapp_manual_send_allowed(UUID, UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;

COMMENT ON FUNCTION platform.whatsapp_transport_send_v1(UUID, BOOLEAN, UUID) IS
  '424: service-only operator command; turns replies from the CRM through Wazzup on or off (only while the transport is wazzup); every transport change turns it off again.';
COMMENT ON FUNCTION platform.finish_manual_wazzup_send_v1(UUID, UUID, UUID, UUID, platform.durable_work_finish_outcome, TEXT, TEXT, TIMESTAMPTZ, UUID) IS
  '424: service-only; records the result of one claimed manual send through Wazzup (message + messageId binding); an echo that arrived first is reused, never duplicated.';

-- ---------------------------------------------------------------------------
-- Самопроверка.
-- ---------------------------------------------------------------------------
DO $a424_verify$
DECLARE f REGPROCEDURE; p pg_catalog.pg_proc%ROWTYPE; b RECORD; v_owner OID;
BEGIN
  SELECT x.proowner INTO v_owner FROM pg_catalog.pg_proc x
  WHERE x.oid = 'platform.whatsapp_transport_configure_v1(uuid,text,boolean,boolean,uuid)'::REGPROCEDURE;
  FOREACH f IN ARRAY ARRAY[
    'platform.whatsapp_transport_send_v1(uuid,boolean,uuid)'::REGPROCEDURE,
    'platform.finish_manual_wazzup_send_v1(uuid,uuid,uuid,uuid,platform.durable_work_finish_outcome,text,text,timestamptz,uuid)'::REGPROCEDURE] LOOP
    SELECT * INTO p FROM pg_catalog.pg_proc WHERE oid = f;
    IF NOT p.prosecdef OR p.proconfig IS DISTINCT FROM ARRAY['search_path=""']::TEXT[] OR p.proowner IS DISTINCT FROM v_owner
      OR NOT has_function_privilege('service_role', p.oid, 'EXECUTE')
      OR has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE')
      OR has_function_privilege('supabase_auth_admin', p.oid, 'EXECUTE') OR has_function_privilege('evo_ai_agent', p.oid, 'EXECUTE')
      OR EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0) THEN
      RAISE EXCEPTION 'a424_verify_service_function: %', f USING ERRCODE = '55000';
    END IF;
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'platform_private.whatsapp_wazzup_send_allowed(uuid,uuid)'::REGPROCEDURE,
    'platform_private.whatsapp_manual_send_allowed(uuid,uuid)'::REGPROCEDURE] LOOP
    SELECT * INTO p FROM pg_catalog.pg_proc WHERE oid = f;
    IF NOT p.prosecdef OR has_function_privilege('service_role', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE')
      OR has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('evo_ai_agent', p.oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'a424_verify_internal_function: %', f USING ERRCODE = '55000';
    END IF;
  END LOOP;
  FOR b IN SELECT * FROM a424_before LOOP
    SELECT * INTO p FROM pg_catalog.pg_proc WHERE oid = b.oid;
    IF p.prosecdef IS DISTINCT FROM b.prosecdef OR p.provolatile IS DISTINCT FROM b.provolatile
      OR p.proconfig IS DISTINCT FROM b.proconfig OR p.proacl::TEXT IS DISTINCT FROM b.acl OR p.proowner IS DISTINCT FROM b.proowner
      OR p.proleakproof IS DISTINCT FROM b.proleakproof OR p.proparallel IS DISTINCT FROM b.proparallel
      OR p.prorettype IS DISTINCT FROM b.prorettype OR p.proretset IS DISTINCT FROM b.proretset
      OR p.pronargdefaults IS DISTINCT FROM b.pronargdefaults THEN
      RAISE EXCEPTION 'a424_verify_attributes: %', b.sig USING ERRCODE = '55000';
    END IF;
    IF md5(p.prosrc) = (SELECT pin.md5sum FROM a424_pins pin WHERE pin.sig = b.sig) THEN
      RAISE EXCEPTION 'a424_verify_unchanged_body: %', b.sig USING ERRCODE = '55000';
    END IF;
  END LOOP;
  -- Ворота агентов не тронуты: по-прежнему закрыты при пути wazzup и не знают флага отправки.
  SELECT * INTO p FROM pg_catalog.pg_proc WHERE oid = 'platform_private.whatsapp_send_allowed(uuid,uuid)'::REGPROCEDURE;
  IF strpos(p.prosrc, 'send_enabled') <> 0 THEN
    RAISE EXCEPTION 'a424_verify_agent_gate_changed' USING ERRCODE = '55000';
  END IF;
END
$a424_verify$;

NOTIFY pgrst, 'reload schema';

COMMIT;
