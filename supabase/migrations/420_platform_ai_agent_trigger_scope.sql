-- 420: запуск ИИ-агента по событию работает только с тем, что его вызвало (решение владельца, пакет «Г», пункт 1).
--
-- Зачем. Запуск по событию (заявка сайта, входящее WhatsApp) стартует от текста незнакомого человека. Инструменты MCP
-- отдают данные всей организации: `list_conversations` перечисляет все чаты, `send_message` пишет в любой открытый чат
-- или дело, `get_document_file` выдаёт ссылку на документ любого дела. Чужая реплика могла заставить агента прочитать
-- чужие чаты и переслать их автору реплики или получить ссылку на паспорт другого студента.
--
-- Что меняется.
--   1) `ai_agent_runs.trigger_ref`: id, который вызвал запуск (заявка сайта или беседа WhatsApp). Пишется один раз сразу
--      после резерва запуска (`ai_agent_runtime_run_trigger_v1`); пусто у запусков вручную, по расписанию и у событий
--      без id (старый путь WhatsApp по таймеру — «обход»).
--   2) `ai_agent_mcp_scope_check_v1(org, агент, инструмент, аргументы)`: сервер MCP спрашивает её перед инструментом.
--      Открытых запусков по событию у агента нет (в течение часа) — запрета нет, поведение прежнее (сотрудник
--      поручил сам, расписание). Есть — разрешено только то, что принадлежит событию:
--        * беседа: сама беседа и беседы того же лида;
--        * лид: лид беседы или лид заявки сайта (`website_lead_receipts`);
--        * дело: дело беседы и дела этого лида;
--        * клиент: клиент этих лидов, бесед и дел;
--        * документ: версия или слот документа только дел из списка выше;
--        * `list_conversations` (список всех чатов) запрещён.
--      Любой id в аргументах (conversation_id, case_id, lead_id, client_id, document_version_id, slot_id) вне списка —
--      отказ. Запуск «обход» (по событию без id) не знает цели: ему закрыты `send_message`, `get_document_file` и
--      `get_case_chat`, остальное читается как раньше.
--   Входящее WAHA раньше будило агентов без id беседы. Теперь приём после проекции спрашивает беседу по id сообщения
--   (`ai_agent_runtime_waha_message_conversation_v1`) и передаёт её в событие, как путь Wazzup.
--   Запись и чтение без указания id (создать задачу без дела, поиск по имени и т. п.) не меняются.
--   3) Резерв запуска (`ai_agent_runtime_run_reserve_v1`): раньше один открытый запуск агента по событию закрывал дорогу
--      следующим, потому что первый запуск сам «обходил все неотвеченные чаты» и новые заявки. Теперь каждый запуск видит
--      только своё событие, и закрывать дорогу нельзя: событие с id (ключ `wl:<uuid>` или `wa:<uuid>:<окно>`) стартует
--      параллельно, пока у агента этого вида открыто меньше пяти запусков за 15 минут (защита расходов от потока заявок).
--      Событие без id (обход по таймеру) и шестое подряд ждут, как раньше. Дубль того же события по-прежнему отсекает ключ.
--
-- Старые функции инструментов не трогаются. Резерв запуска правится на месте самопроверяемой заменой (как 379): кусок
-- текста должен найтись ровно один раз, иначе миграция падает (a420_reserve_anchor_drift). Права новых функций и права
-- резерва — только service_role.

BEGIN;

DO $a420_guard$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a
      WHERE a.attrelid = to_regclass('platform_private.ai_agent_runs') AND a.attname = 'trigger_ref' AND NOT a.attisdropped) THEN
    RAISE EXCEPTION 'a420_already_applied';
  END IF;
  IF to_regclass('platform_private.ai_agent_runs') IS NULL
    OR to_regclass('platform_private.website_lead_receipts') IS NULL
    OR to_regclass('platform.communication_conversations') IS NULL
    OR to_regclass('platform.student_cases') IS NULL
    OR to_regclass('platform.document_versions') IS NULL
    OR to_regclass('platform.document_slots') IS NULL THEN
    RAISE EXCEPTION 'a420_table_missing';
  END IF;
END
$a420_guard$;

ALTER TABLE platform_private.ai_agent_runs ADD COLUMN trigger_ref UUID;

-- ---------------------------------------------------------------------------
-- Резерв запуска: события с id идут параллельно (до пяти открытых), остальные ждут, как раньше.
-- ---------------------------------------------------------------------------
DO $a420_reserve$
DECLARE
  sig CONSTANT TEXT := 'platform.ai_agent_runtime_run_reserve_v1(uuid,text,text,text,uuid,text,text,text,integer,uuid,uuid)';
  anchor CONSTANT TEXT := $o1$  IF p_trigger_kind IN ('website_lead', 'whatsapp_inbound') THEN$o1$;
  replacement CONSTANT TEXT := $n1$  -- a420: событие с id (`wl:<uuid>`, `wa:<uuid>:<окно>`) не ждёт чужого запуска: каждый запуск видит только своё событие.
  -- Пять открытых запусков одного вида — предел расхода; событие без id (обход по таймеру) и шестое ждут, как раньше.
  IF p_trigger_kind IN ('website_lead', 'whatsapp_inbound')
    AND NOT (COALESCE(p_dedupe_key, '') ~ '^(wl:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|wa:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9]+)$'
      AND (SELECT count(*) FROM platform_private.ai_agent_runs q
        WHERE q.organization_id = p_organization_id AND q.agent_key = p_key AND q.trigger_kind = p_trigger_kind
          AND q.status IN ('starting', 'running') AND q.started_at > clock_timestamp() - INTERVAL '15 minutes') < 5) THEN$n1$;
  body TEXT;
BEGIN
  IF to_regprocedure(sig) IS NULL THEN
    RAISE EXCEPTION 'a420_reserve_missing';
  END IF;
  body := pg_get_functiondef(to_regprocedure(sig));
  IF position('a420' IN body) > 0 THEN
    RAISE EXCEPTION 'a420_already_applied';
  END IF;
  IF (length(body) - length(replace(body, anchor, ''))) / length(anchor) <> 1 THEN
    RAISE EXCEPTION 'a420_reserve_anchor_drift';
  END IF;
  EXECUTE replace(body, anchor, replacement);
END
$a420_reserve$;

-- ---------------------------------------------------------------------------
-- Запись события на запуск: один раз, только у открытого запуска по событию, только если событие есть в организации.
-- Возвращает лид события (подставляется в поручение агенту) или null.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.ai_agent_runtime_run_trigger_v1(p_organization_id UUID, p_run_id UUID, p_ref UUID)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE r platform_private.ai_agent_runs; v_lead UUID;
BEGIN
  PERFORM platform_private.require_p2g_service();
  IF p_organization_id IS NULL OR p_run_id IS NULL OR p_ref IS NULL THEN
    RAISE EXCEPTION 'ai_agent_invalid_run' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO r FROM platform_private.ai_agent_runs x
  WHERE x.organization_id = p_organization_id AND x.id = p_run_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ai_agent_run_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF r.trigger_kind NOT IN ('website_lead', 'whatsapp_inbound') OR r.trigger_ref IS NOT NULL
    OR r.status NOT IN ('starting', 'running') THEN
    RAISE EXCEPTION 'ai_agent_run_transition' USING ERRCODE = '55000';
  END IF;
  IF r.trigger_kind = 'whatsapp_inbound' THEN
    SELECT cv.canonical_lead_id INTO v_lead FROM platform.communication_conversations cv
    WHERE cv.organization_id = p_organization_id AND cv.id = p_ref;
  ELSE
    SELECT rc.lead_id INTO v_lead FROM platform_private.website_lead_receipts rc
    WHERE rc.organization_id = p_organization_id AND rc.request_id = p_ref;
  END IF;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ai_agent_run_not_found' USING ERRCODE = 'P0002';
  END IF;
  UPDATE platform_private.ai_agent_runs x SET trigger_ref = p_ref WHERE x.id = r.id;
  RETURN jsonb_build_object('leadId', v_lead);
END
$$;

-- ---------------------------------------------------------------------------
-- Беседа входящего сообщения WAHA по id сообщения (`waha_message_id`): приём привязывает запуск агента к этой беседе.
-- Проекция WAHA беседу в ответе не отдаёт, поэтому спрашиваем после неё. Нет сообщения — null (запуск без цели).
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.ai_agent_runtime_waha_message_conversation_v1(p_organization_id UUID, p_waha_message_id TEXT)
RETURNS UUID LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_conversation UUID;
BEGIN
  PERFORM platform_private.require_p2g_service();
  IF p_organization_id IS NULL OR p_waha_message_id IS NULL OR p_waha_message_id = '' THEN
    RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023';
  END IF;
  SELECT m.conversation_id INTO v_conversation FROM platform.communication_messages m
  WHERE m.organization_id = p_organization_id AND m.waha_message_id = p_waha_message_id AND m.direction::TEXT = 'inbound'
  ORDER BY m.created_at DESC LIMIT 1;
  RETURN v_conversation;
END
$$;

-- ---------------------------------------------------------------------------
-- Проверка границы события для вызова инструмента.
-- Ответ: {scoped, allowed, reason}. reason — короткий код без данных клиента.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.ai_agent_mcp_scope_check_v1(p_organization_id UUID, p_agent_key TEXT, p_tool TEXT, p_args JSONB)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_args JSONB := COALESCE(p_args, '{}'::JSONB);
  r RECORD; c RECORD;
  v_events INTEGER := 0; v_scoped INTEGER := 0; v_sweep BOOLEAN := FALSE;
  v_leads UUID[] := '{}'; v_convs UUID[] := '{}'; v_cases UUID[] := '{}'; v_clients UUID[] := '{}';
  v_id UUID; v_case UUID;
BEGIN
  PERFORM platform_private.require_p2g_service();
  IF p_organization_id IS NULL OR p_agent_key IS NULL OR p_tool IS NULL OR jsonb_typeof(v_args) <> 'object' THEN
    RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023';
  END IF;

  -- Открытые запуски агента по событию (час: дольше строка «в работе» считается зависшей, как в резерве запуска).
  FOR r IN SELECT x.trigger_kind, x.trigger_ref FROM platform_private.ai_agent_runs x
    WHERE x.organization_id = p_organization_id AND x.agent_key = p_agent_key
      AND x.status IN ('starting', 'running') AND x.started_at > clock_timestamp() - INTERVAL '1 hour'
      AND x.trigger_kind IN ('website_lead', 'whatsapp_inbound') LOOP
    v_events := v_events + 1;
    IF r.trigger_ref IS NULL THEN
      v_sweep := TRUE;
      CONTINUE;
    END IF;
    v_scoped := v_scoped + 1;
    IF r.trigger_kind = 'whatsapp_inbound' THEN
      SELECT cv.id, cv.canonical_lead_id, cv.canonical_client_id, cv.student_case_id INTO c
      FROM platform.communication_conversations cv
      WHERE cv.organization_id = p_organization_id AND cv.id = r.trigger_ref;
      IF FOUND THEN
        v_convs := array_append(v_convs, c.id);
        v_leads := array_append(v_leads, c.canonical_lead_id);
        v_clients := array_append(v_clients, c.canonical_client_id);
        v_cases := array_append(v_cases, c.student_case_id);
      END IF;
    ELSE
      SELECT rc.lead_id INTO v_id FROM platform_private.website_lead_receipts rc
      WHERE rc.organization_id = p_organization_id AND rc.request_id = r.trigger_ref;
      IF FOUND THEN v_leads := array_append(v_leads, v_id); END IF;
    END IF;
  END LOOP;

  IF v_events = 0 THEN
    RETURN jsonb_build_object('scoped', FALSE, 'allowed', TRUE, 'reason', NULL);
  END IF;

  -- Тот же человек: беседы и дела его лидов, клиент его лидов, бесед и дел.
  v_convs := v_convs || COALESCE((SELECT array_agg(cv.id) FROM platform.communication_conversations cv
    WHERE cv.organization_id = p_organization_id AND cv.canonical_lead_id = ANY (v_leads)), '{}');
  v_cases := v_cases || COALESCE((SELECT array_agg(sc.id) FROM platform.student_cases sc
    WHERE sc.organization_id = p_organization_id AND sc.canonical_lead_id = ANY (v_leads)), '{}');
  v_clients := v_clients
    || COALESCE((SELECT array_agg(l.client_id) FROM platform.leads l
      WHERE l.organization_id = p_organization_id AND l.id = ANY (v_leads)), '{}')
    || COALESCE((SELECT array_agg(sc.canonical_client_id) FROM platform.student_cases sc
      WHERE sc.organization_id = p_organization_id AND sc.id = ANY (v_cases)), '{}');

  -- NULL в списке сделал бы проверку «x = ANY(список)» неопределённой, а неопределённость не должна читаться как «можно».
  v_leads := array_remove(v_leads, NULL); v_convs := array_remove(v_convs, NULL);
  v_cases := array_remove(v_cases, NULL); v_clients := array_remove(v_clients, NULL);

  -- Запуск «обход» (событие без id) и больше ничего: цели нет, закрыты только три инструмента, которыми данные уходят
  -- или раскрываются целиком. Если рядом есть запуск с известной целью, действуют общие правила.
  IF v_scoped = 0 AND p_tool NOT IN ('send_message', 'get_document_file', 'get_case_chat') THEN
    RETURN jsonb_build_object('scoped', TRUE, 'allowed', TRUE, 'reason', NULL);
  END IF;

  IF p_tool = 'list_conversations' THEN
    RETURN jsonb_build_object('scoped', TRUE, 'allowed', FALSE, 'reason', 'listing');
  END IF;

  BEGIN
    IF v_args ? 'conversation_id' AND NOT COALESCE((v_args ->> 'conversation_id')::UUID = ANY (v_convs), FALSE) THEN
      RETURN jsonb_build_object('scoped', TRUE, 'allowed', FALSE, 'reason', 'conversation');
    END IF;
    IF v_args ? 'case_id' AND NOT COALESCE((v_args ->> 'case_id')::UUID = ANY (v_cases), FALSE) THEN
      RETURN jsonb_build_object('scoped', TRUE, 'allowed', FALSE, 'reason', 'case');
    END IF;
    IF v_args ? 'lead_id' AND NOT COALESCE((v_args ->> 'lead_id')::UUID = ANY (v_leads), FALSE) THEN
      RETURN jsonb_build_object('scoped', TRUE, 'allowed', FALSE, 'reason', 'lead');
    END IF;
    IF v_args ? 'client_id' AND NOT COALESCE((v_args ->> 'client_id')::UUID = ANY (v_clients), FALSE) THEN
      RETURN jsonb_build_object('scoped', TRUE, 'allowed', FALSE, 'reason', 'client');
    END IF;
    IF v_args ? 'document_version_id' THEN
      SELECT dv.student_case_id INTO v_case FROM platform.document_versions dv
      WHERE dv.organization_id = p_organization_id AND dv.id = (v_args ->> 'document_version_id')::UUID;
      IF NOT FOUND OR NOT COALESCE(v_case = ANY (v_cases), FALSE) THEN
        RETURN jsonb_build_object('scoped', TRUE, 'allowed', FALSE, 'reason', 'document');
      END IF;
    END IF;
    IF v_args ? 'slot_id' THEN
      SELECT ds.student_case_id INTO v_case FROM platform.document_slots ds
      WHERE ds.organization_id = p_organization_id AND ds.id = (v_args ->> 'slot_id')::UUID;
      IF NOT FOUND OR NOT COALESCE(v_case = ANY (v_cases), FALSE) THEN
        RETURN jsonb_build_object('scoped', TRUE, 'allowed', FALSE, 'reason', 'document');
      END IF;
    END IF;
  EXCEPTION WHEN invalid_text_representation THEN
    RETURN jsonb_build_object('scoped', TRUE, 'allowed', FALSE, 'reason', 'arguments');
  END;

  -- Три инструмента запуска «обход» без цели в аргументах (нечего сверять) тоже закрыты.
  IF v_scoped = 0 THEN
    RETURN jsonb_build_object('scoped', TRUE, 'allowed', FALSE, 'reason', 'sweep');
  END IF;
  RETURN jsonb_build_object('scoped', TRUE, 'allowed', TRUE, 'reason', NULL);
END
$$;

REVOKE ALL ON FUNCTION platform.ai_agent_runtime_run_trigger_v1(UUID, UUID, UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT EXECUTE ON FUNCTION platform.ai_agent_runtime_run_trigger_v1(UUID, UUID, UUID) TO service_role;
REVOKE ALL ON FUNCTION platform.ai_agent_runtime_waha_message_conversation_v1(UUID, TEXT)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT EXECUTE ON FUNCTION platform.ai_agent_runtime_waha_message_conversation_v1(UUID, TEXT) TO service_role;
REVOKE ALL ON FUNCTION platform.ai_agent_mcp_scope_check_v1(UUID, TEXT, TEXT, JSONB)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT EXECUTE ON FUNCTION platform.ai_agent_mcp_scope_check_v1(UUID, TEXT, TEXT, JSONB) TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
