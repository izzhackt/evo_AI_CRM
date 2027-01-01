-- «ИИ-агенты»: Closer не готовит ответ в запуске по входящему сообщению. На входящее отвечает помощник в чате, а два
-- разных черновика на одно сообщение сбивают сотрудника с толку; Closer в таком запуске пишет заметки и ставит задачи.
-- Клиенту — это и этот чат, и другие его чаты, и портал дела по тому же лиду.
-- Закрыто в базе, а не только в тексте правил. Отказ — обычный ответ инструмента (`status: not_created`), а не ошибка:
-- запуск не падает и вызов не повторяется.
--
-- Не затронуто: запуски по заявке с сайта, по расписанию и поручения без открытого запуска по сообщению этого чата,
-- прямое поручение с кодом полномочия, «Одобрить и отправить» для уже готовых черновиков, остальные агенты.
-- MCP называет только агента, не запуск: поэтому пока открыт запуск по сообщению чата, Closer не пишет этому клиенту и
-- по другому своему запуску (кроме поручения с кодом).

DO $closer_no_reply_guard$
BEGIN
  IF to_regprocedure('platform_private.ai_agent_inbound_run_open(uuid,text,uuid,uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'closer_no_reply_already_applied';
  END IF;
END
$closer_no_reply_guard$;

-- Открыт ли у агента запуск по входящему сообщению этого клиента: его чата, другого чата того же лида или без
-- записанного чата (такой может быть о ком угодно). «Открыт» — как в резерве запуска: строка «в работе» или запуск, чья
-- сессия могла начаться, не старше часа.
CREATE FUNCTION platform_private.ai_agent_inbound_run_open(p_organization_id UUID, p_agent_key TEXT, p_conversation_id UUID,
  p_lead_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM platform_private.ai_agent_runs r
    WHERE r.organization_id = p_organization_id AND r.agent_key = p_agent_key AND r.trigger_kind = 'whatsapp_inbound'
      AND (r.trigger_ref IS NULL OR r.trigger_ref = p_conversation_id
        OR EXISTS (SELECT 1 FROM platform.communication_conversations c
          WHERE c.organization_id = r.organization_id AND c.id = r.trigger_ref AND c.canonical_lead_id = p_lead_id))
      AND (r.status IN ('starting', 'running')
        OR r.status = 'failed' AND r.error_code IN ('create_unconfirmed', 'session_unlinked', 'start_lost'))
      AND r.started_at > clock_timestamp() - INTERVAL '1 hour')
$$;
REVOKE ALL ON FUNCTION platform_private.ai_agent_inbound_run_open(UUID, TEXT, UUID, UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;

-- Вставка куска перед выбором режима отправки, а не копия всей функции: код полномочия к этому месту уже разобран.
DO $closer_no_reply$
DECLARE
  sig CONSTANT TEXT := 'platform.ai_agent_tool_send_message_v1(uuid,text,jsonb)';
  anchor CONSTANT TEXT := $o$  IF a.auto_send THEN
    v_direct := TRUE;
  END IF;
$o$;
  refusal CONSTANT TEXT := $n$  -- Ответ на входящее готовит помощник в чате: Closer по этому сообщению клиенту не пишет ни в чат, ни в портал.
  -- Поручение сотрудника с кодом полномочия на этот чат или дело — исключение.
  IF p_agent_key = 'sales' AND v_auth_run.id IS NULL
    AND platform_private.ai_agent_inbound_run_open(p_organization_id, p_agent_key, v_conv.id, v_lead) THEN
    RETURN jsonb_build_object('status', 'not_created', 'mode', 'none', 'reason', 'reply_by_assistant',
      'hint', 'Ответ на входящее сообщение готовит помощник в чате: черновик не создан. Это не ошибка, повторять не нужно. Запишите заметку (add_note) и, если нужен человек, задачу (create_task).');
  END IF;
$n$;
  body TEXT := pg_get_functiondef(sig::REGPROCEDURE);
BEGIN
  IF (length(body) - length(replace(body, anchor, ''))) / length(anchor) <> 1 THEN
    RAISE EXCEPTION 'closer_no_reply_drift';
  END IF;
  EXECUTE replace(body, anchor, refusal || anchor);
END
$closer_no_reply$;
