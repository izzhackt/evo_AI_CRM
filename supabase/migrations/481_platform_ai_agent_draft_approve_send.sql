-- 481 «Одобрить и отправить»: черновик WhatsApp от ИИ-агента уходит той же цепочкой, что ответ сотрудника из чата (решение
-- владельца 27.12.2026: кнопка должна отправлять; нажатие и есть одобрение). Номер 481 занят веткой feat/chat-avatars:
-- сверяется ещё раз перед слиянием.
--
-- Почему не работало. Миграция 325 закрыла все пути отправки, пока Wazzup только принимал. 424 открыла лишь ручной ответ
-- сотрудника, а одобрение черновика шло агентским путём (`ai_agent_runtime_whatsapp_authorize_v1`), который по-прежнему
-- отказывал `receive_only`. Агентский путь НЕ меняется: сам агент (режим «Авто», автоответчик) не отправляет ничего.
--
-- Что нового (повторный запуск отказывает `a481_already_applied`):
--  1) `platform.ai_agents_draft_approve_send_v1` - вместо `draft_decide` при одобрении. Одной транзакцией: то же решение
--     (права `ai.agent.manage`, срок, правка, журнал), а для WhatsApp - обычное разрешение ручной отправки от имени
--     утвердившего (`request_manual_whatsapp_send_with_authorization`: право писать в этот чат, свежий канал, последнее
--     сообщение клиента, очередь, журнал) и черновик `sending`. Отказ оставляет черновик с причиной, ничего не уходит.
--     Один черновик - один ключ отправки (id запроса выводится из id черновика), поэтому второй копии не бывает.
--     Доставляет приложение тем же действием, что ответ из чата, с этим же ключом: база отвечает тем же разрешением, дальше
--     обычные claim, один вызов Wazzup и finish.
--  2) `send_message` агента пишет черновику код `receive_only` только там, где ответить из CRM не может и сотрудник
--     (отправка выключена, прежний чат WAHA): иначе кнопка «Одобрить и отправить» работает, и пометка неверна.
--  3) Эта пометка снимается с уже ждущих черновиков, которые теперь можно отправить.
BEGIN;

DO $a481_guard$
BEGIN
  IF to_regprocedure('platform.ai_agents_draft_approve_send_v1(uuid,uuid,text,uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'a481_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform.ai_agents_draft_decide_v1(uuid,uuid,text,text,uuid)') IS NULL
    OR to_regprocedure('platform.request_manual_whatsapp_send_with_authorization(uuid,uuid,uuid,uuid,text,text,text,uuid)') IS NULL
    OR to_regprocedure('platform_private.whatsapp_manual_send_allowed(uuid,uuid)') IS NULL
    OR to_regprocedure('platform.ai_agent_tool_send_message_v1(uuid,text,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'a481_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
END
$a481_guard$;

CREATE FUNCTION platform.ai_agents_draft_approve_send_v1(p_organization_id UUID, p_draft_id UUID, p_edited_text TEXT,
  p_request_id UUID)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  -- Пробелы и переводы строк, которые обрезает приложение (String.prototype.trim): разрешение хранит уже обрезанный текст.
  c_space CONSTANT TEXT := '[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+';
  v_decided JSONB;
  d platform_private.ai_agent_drafts;
  v_text TEXT;
  v_hex TEXT;
  v_send_request UUID;
  v_source platform.communication_messages;
  v_reason TEXT;
  v_message TEXT;
  v_authz JSONB;
BEGIN
  -- Права, срок, состояние, правка текста и журнал решения - прежние; повтор того же запроса отвечает прежним решением.
  v_decided := platform.ai_agents_draft_decide_v1(p_organization_id, p_draft_id, 'approve', p_edited_text, p_request_id);
  IF v_decided ->> 'channel' IS DISTINCT FROM 'whatsapp' THEN
    RETURN v_decided;
  END IF;
  SELECT * INTO d FROM platform_private.ai_agent_drafts x
  WHERE x.organization_id = p_organization_id AND x.id = p_draft_id FOR UPDATE;
  IF d.status NOT IN ('approved', 'sending') THEN
    RETURN v_decided || jsonb_build_object('status', d.status, 'authorized', FALSE, 'reason', d.failure_code);
  END IF;

  -- Правило чата (parsePlatformWhatsAppChatSendInput): из управляющих символов проходит только перевод строки. Иначе
  -- разрешение создалось бы, а доставка отказала бы.
  v_text := regexp_replace(COALESCE(d.edited_text, d.text), '\r\n?', E'\n', 'g');
  v_text := regexp_replace(regexp_replace(v_text, '\t', ' ', 'g'), '[\x01-\x08\x0B-\x1F\x7F]', '', 'g');
  v_text := regexp_replace(v_text, '^' || c_space || '|' || c_space || '$', '', 'g');
  v_hex := encode(sha256(convert_to(d.id::TEXT || ':ai-agent-draft-send', 'UTF8')), 'hex');
  -- Вид UUIDv5: чат повторяет зависшую отправку тем же id запроса и принимает только настоящий UUID.
  v_send_request := (substr(v_hex, 1, 8) || '-' || substr(v_hex, 9, 4) || '-5' || substr(v_hex, 14, 3) || '-8'
    || substr(v_hex, 18, 3) || '-' || substr(v_hex, 21, 12))::UUID;

  IF d.status = 'approved' THEN
    SELECT * INTO v_source FROM platform.communication_messages m
    WHERE m.organization_id = p_organization_id AND m.id = d.source_message_id;
    IF NOT EXISTS (SELECT 1 FROM platform.communication_conversations c
        WHERE c.organization_id = p_organization_id AND c.id = d.conversation_id AND c.status = 'open') THEN
      v_reason := 'conversation_closed';
    ELSIF char_length(v_text) > 3000 THEN
      -- Предел ответа из чата: длиннее приложение не доставит.
      v_reason := 'text_too_long';
    ELSIF EXISTS (SELECT 1 FROM platform.communication_messages m
        WHERE m.organization_id = p_organization_id AND m.conversation_id = d.conversation_id AND m.direction = 'outbound'
          AND (m.created_at, m.id) > (v_source.created_at, v_source.id)
          AND regexp_replace(m.body_text, '\s+', ' ', 'g') = regexp_replace(v_text, '\s+', ' ', 'g')) THEN
      -- Тот же ответ уже ушёл в этот чат другим путём (из чата, телефона, Wazzup): второй копии не шлём.
      v_reason := 'already_sent';
    END IF;
  END IF;

  IF v_reason IS NULL THEN
    BEGIN
      v_authz := platform.request_manual_whatsapp_send_with_authorization(
        p_organization_id, d.conversation_id, d.source_message_id, NULL, v_text,
        -- Та же пометка, что у ответа из чата: повтор зависшей отправки из чата работает и для черновика.
        'staff_chat_reply',
        encode(sha256(convert_to(array_to_json(ARRAY['evo-platform-work-v2', 'manual_whatsapp_send', p_organization_id::TEXT,
          d.conversation_id::TEXT, d.source_message_id::TEXT, 'staff-authored', v_send_request::TEXT])::TEXT, 'UTF8')), 'hex'),
        v_send_request);
    EXCEPTION
      WHEN insufficient_privilege THEN
        v_reason := 'sender_unavailable';
      WHEN SQLSTATE '55000' THEN
        GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT;
        v_reason := CASE
          WHEN v_message LIKE 'receive_only%' THEN 'receive_only'
          WHEN v_message LIKE 'duplicate_of_unresolved%' THEN 'duplicate_unresolved'
          WHEN v_message LIKE '%fresh provider-observed ready%' THEN 'whatsapp_unavailable'
          WHEN v_message LIKE '%latest inbound message%' THEN 'conversation_moved_on'
        END;
        IF v_reason IS NULL THEN
          RAISE;
        END IF;
    END;
  END IF;

  IF v_reason IS NOT NULL THEN
    -- Отказано. Черновик, чей ответ больше не нужен, - failed; остальные ждут следующего одобрения. Уже начатую отправку
    -- (повтор запроса при черновике `sending`) не трогаем.
    IF d.status = 'approved' THEN
      UPDATE platform_private.ai_agent_drafts x
      SET status = CASE WHEN v_reason IN ('conversation_moved_on', 'conversation_closed', 'already_sent') THEN 'failed'
          ELSE 'pending' END, failure_code = v_reason
      WHERE x.id = d.id RETURNING * INTO d;
    END IF;
    RETURN v_decided || jsonb_build_object('status', d.status, 'authorized', FALSE, 'reason', v_reason);
  END IF;

  IF d.status = 'approved' THEN
    UPDATE platform_private.ai_agent_drafts x
    SET status = 'sending', failure_code = NULL, sent_by_agent = FALSE,
      provider = COALESCE(x.provider, '{}'::JSONB) || jsonb_build_object(
        'authorizationId', v_authz ->> 'manual_send_authorization_id', 'workItemId', v_authz ->> 'work_item_id')
    WHERE x.id = d.id RETURNING * INTO d;
  END IF;
  -- Что доставлять: тем же запросом, что ответ из чата (последнее сообщение клиента, ключ отправки, обрезанный текст).
  RETURN v_decided || jsonb_build_object('status', d.status, 'authorized', TRUE, 'sourceMessageId', d.source_message_id,
    'sendRequestId', v_send_request, 'sendText', v_text);
END
$$;

REVOKE ALL ON FUNCTION platform.ai_agents_draft_approve_send_v1(UUID, UUID, TEXT, UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT EXECUTE ON FUNCTION platform.ai_agents_draft_approve_send_v1(UUID, UUID, TEXT, UUID) TO authenticated;

COMMENT ON FUNCTION platform.ai_agents_draft_approve_send_v1(UUID, UUID, TEXT, UUID) IS
  '481: approves an agent draft and, for WhatsApp, authorizes it as the approver''s own manual send (the same database path as a chat reply); the draft goes to sending, or keeps a reason and nothing is sent.';

-- ---------------------------------------------------------------------------
-- Пометка «только чтение» у черновика агента: только там, где из CRM не может ответить и сотрудник.
-- ---------------------------------------------------------------------------
DO $a481_send_tool$
DECLARE
  v_signature CONSTANT TEXT := 'platform.ai_agent_tool_send_message_v1(uuid,text,jsonb)';
  v_old CONSTANT TEXT := $old$  IF v_channel = 'whatsapp' AND NOT platform_private.whatsapp_send_allowed(p_organization_id, v_conv.id) THEN
    v_fail := 'receive_only';
    v_direct := FALSE;
  END IF;$old$;
  v_new CONSTANT TEXT := $new$  IF v_channel = 'whatsapp' AND NOT platform_private.whatsapp_send_allowed(p_organization_id, v_conv.id) THEN
    -- 481: сам агент не отправляет; если сотрудник может отправить из CRM, черновик просто ждёт его одобрения.
    IF NOT platform_private.whatsapp_manual_send_allowed(p_organization_id, v_conv.id) THEN
      v_fail := 'receive_only';
    END IF;
    v_direct := FALSE;
  END IF;$new$;
  v_body TEXT;
BEGIN
  v_body := pg_get_functiondef(to_regprocedure(v_signature));
  IF (length(v_body) - length(replace(v_body, v_old, ''))) / length(v_old) <> 1 THEN
    RAISE EXCEPTION 'a481_replace_drift: %', v_signature USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(v_body, v_old, v_new);
END
$a481_send_tool$;

UPDATE platform_private.ai_agent_drafts x SET failure_code = NULL
WHERE x.status = 'pending' AND x.channel = 'whatsapp' AND x.failure_code = 'receive_only'
  AND platform_private.whatsapp_manual_send_allowed(x.organization_id, x.conversation_id);

COMMIT;
