-- 476: ИИ-помощник в чатах Instagram — тот же, что в WhatsApp (владелец 27.12.2026: «Да, черновики», «тот же помощник
-- должен быть»): черновик по кнопке «Помочь с ответом», сохранённый ответ и память чата. Сам ИИ по-прежнему никому не
-- пишет: ночной автоответчик такие чаты не берёт, а управляемые агенты, досье лида и старые предложения Gemini их не
-- читают.
--
-- Запреты 472 остаются в двух общих воротах. Помощнику даны их половины без Instagram: согласие студента и выключатель
-- передачи текстов ИИ. Новая функция, взявшая общие ворота, по умолчанию Instagram не увидит.

DO $a476_guard$
BEGIN
  IF to_regprocedure('platform_private.ai_assistant_consent_allowed(uuid,uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'a476_already_applied';
  END IF;
  IF to_regprocedure('platform_private.wazzup_is_instagram_conversation(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.ai_agent_conversation_ai_allowed(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.whatsapp_gemini_allowed(uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'a476_prerequisite_missing';
  END IF;
END
$a476_guard$;

-- Подстановка в живое определение: ровно p_count совпадений, иначе откат всей миграции (приём 424).
CREATE FUNCTION pg_temp.a476_replace(p_signature TEXT, p_old TEXT, p_new TEXT, p_count INTEGER DEFAULT 1)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE body TEXT; matches INTEGER;
BEGIN
  body := pg_get_functiondef(to_regprocedure(p_signature));
  matches := (length(body) - length(replace(body, p_old, ''))) / length(p_old);
  IF body IS NULL OR matches IS DISTINCT FROM p_count THEN
    RAISE EXCEPTION 'a476_replace_drift: % expected %, found %', p_signature, p_count, matches USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(body, p_old, p_new);
END $$;

-- ---------------------------------------------------------------------------
-- 1. Половины ворот без запрета Instagram — из живых определений, чтобы правило согласия и выключатель не разошлись.
-- ---------------------------------------------------------------------------
CREATE FUNCTION pg_temp.a476_split(p_gate TEXT, p_base TEXT, p_instagram_clause TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE body TEXT; base TEXT;
BEGIN
  body := pg_get_functiondef(to_regprocedure('platform_private.' || p_gate || '(uuid,uuid)'));
  base := replace(replace(body, 'FUNCTION platform_private.' || p_gate || '(', 'FUNCTION platform_private.' || p_base || '('),
    p_instagram_clause, '');
  IF strpos(body, p_instagram_clause) = 0 OR strpos(base, 'wazzup_is_instagram_conversation') <> 0
    OR strpos(base, 'FUNCTION platform_private.' || p_base || '(') = 0 THEN
    RAISE EXCEPTION 'a476_split_drift: %', p_gate USING ERRCODE = '55000';
  END IF;
  EXECUTE base;
END $$;

SELECT pg_temp.a476_split('ai_agent_conversation_ai_allowed', 'ai_assistant_consent_allowed',
  'NOT platform_private.wazzup_is_instagram_conversation(p_organization_id, p_conversation_id) AND ');
SELECT pg_temp.a476_split('whatsapp_gemini_allowed', 'ai_assistant_transport_allowed',
  'AND NOT platform_private.wazzup_is_instagram_conversation(p_organization_id, p_conversation_id)');
REVOKE ALL ON FUNCTION platform_private.ai_assistant_consent_allowed(UUID, UUID),
  platform_private.ai_assistant_transport_allowed(UUID, UUID) FROM PUBLIC, anon, authenticated, service_role;

COMMENT ON FUNCTION platform_private.ai_assistant_consent_allowed(UUID, UUID) IS
  '476: согласие студента для окна «Помощник» (WhatsApp и Instagram). Остальной ИИ берёт ai_agent_conversation_ai_allowed.';
COMMENT ON FUNCTION platform_private.ai_assistant_transport_allowed(UUID, UUID) IS
  '476: выключатель передачи текстов ИИ для окна «Помощник» (WhatsApp и Instagram). Остальной ИИ берёт whatsapp_gemini_allowed.';

-- Общие ворота — те же правила плюс запрет Instagram; права функций сохраняются.
CREATE OR REPLACE FUNCTION platform_private.ai_agent_conversation_ai_allowed(p_organization_id UUID, p_conversation_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT NOT platform_private.wazzup_is_instagram_conversation(p_organization_id, p_conversation_id)
    AND platform_private.ai_assistant_consent_allowed(p_organization_id, p_conversation_id)
$$;
CREATE OR REPLACE FUNCTION platform_private.whatsapp_gemini_allowed(p_organization_id UUID, p_conversation_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT NOT platform_private.wazzup_is_instagram_conversation(p_organization_id, p_conversation_id)
    AND platform_private.ai_assistant_transport_allowed(p_organization_id, p_conversation_id)
$$;

-- ---------------------------------------------------------------------------
-- 2. Пути окна «Помощник»: билет, ответ, память. Автоответчик (ai_autosend_check), агенты (ai_agent_tool_*), досье и
--    старые предложения Gemini остаются на общих воротах.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a476_replace(signature, 'platform_private.ai_agent_conversation_ai_allowed(',
    'platform_private.ai_assistant_consent_allowed(')
FROM unnest(ARRAY[
  'platform.ai_agent_ticket_v1(uuid,text,uuid,uuid)',
  'platform_private.ai_ticket_allowed(platform_private.ai_tickets)',
  'platform.ai_agent_answer_current_v1(uuid,uuid,text)',
  'platform.ai_agent_memory_v1(uuid,uuid)',
  'platform_private.ai_memory_poke(uuid,boolean,integer)',
  'platform_ai_agent.memory_context_v1(uuid,text,integer)',
  'platform_ai_agent.memory_put_v1(uuid,text,bigint,text,text,uuid,integer,uuid,text)']) AS signature;
SELECT pg_temp.a476_replace(signature, 'platform_private.whatsapp_gemini_allowed(',
    'platform_private.ai_assistant_transport_allowed(')
FROM unnest(ARRAY[
  'platform.ai_agent_ticket_v1(uuid,text,uuid,uuid)',
  'platform_private.ai_ticket_allowed(platform_private.ai_tickets)',
  'platform_private.ai_memory_poke(uuid,boolean,integer)',
  'platform_ai_agent.memory_context_v1(uuid,text,integer)',
  'platform_ai_agent.inbound_since_v1(timestamp with time zone,uuid,integer)']) AS signature;

-- Вложение без подписи из Instagram (472 пишет «… — откройте в Instagram») модель получает вложением, а не словами
-- клиента.
SELECT pg_temp.a476_replace('platform_private.ai_message_view(platform.communication_messages)',
  $old$откройте в WhatsApp продаж(?:\n|$)$old$, $new$откройте в (?:WhatsApp продаж|Instagram)(?:\n|$)$new$);

-- ---------------------------------------------------------------------------
-- 3. Ночной автоответчик сообщения Instagram не берёт вовсе. Раньше они до него не доходили (inbound_since_v1 их не
--    отдавал); теперь опрос отдаёт их ради памяти чата, а автоответчик отказывает до записи в свой журнал.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a476_replace('platform_ai_agent.autosend_due_v1(jsonb)',
  'IF v_conv.queue <> ''sales'' OR v_msg.direction <> ''inbound'' THEN',
  'IF v_conv.queue <> ''sales'' OR v_msg.direction <> ''inbound''
      OR platform_private.wazzup_is_instagram_conversation(v_msg.organization_id, v_conv.id) THEN');
SELECT pg_temp.a476_replace('platform_ai_agent.autosend_due_v1(jsonb)',
  'CASE WHEN v_conv.queue <> ''sales'' THEN ''not_sales'' ELSE ''not_inbound'' END',
  'CASE WHEN v_conv.queue <> ''sales'' THEN ''not_sales'' WHEN v_msg.direction <> ''inbound'' THEN ''not_inbound'' ELSE ''instagram'' END');
