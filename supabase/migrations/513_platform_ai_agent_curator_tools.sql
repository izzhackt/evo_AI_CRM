-- Инструменты кураторов на весь путь студента (владелец 31.12.2026: «check that every admissions agent has enough tools to support
-- and materials … if not build and do that»). Номер 513 временный: окончательный даёт ведущая сессия перед слиянием.
--
-- 1) Направление куратора проверяет база, а не только промпт: кураторский агент видит и меняет только дела своего направления
--    (platform_private.ai_agents.direction). «Директор» и «Продажи» (direction NULL) — как раньше.
-- 2) Новые инструменты: get_case_anketa (каких полей анкеты нет, без значений) и четыре предложения человеку —
--    propose_document_review, propose_document_deadlines, propose_university, propose_stage.
-- 3) Сотрудник принимает или отклоняет: agent_case_proposals_v1 и agent_proposal_decide_v1. «Принять» выполняет обычную
--    команду сотрудника с ЕГО правами (проверка документа, срок пункта, заявка «Подготовка», шаг доски).
-- 4) Срок пункта документов меняет только новая set_document_slot_deadline_v1; до этого он задавался лишь при создании пункта.
-- Forward-only: повтор отказывает a513_already_applied.
BEGIN;

SET LOCAL lock_timeout = '10s';

DO $a513_anchor$
BEGIN
  IF to_regprocedure('platform_private.ai_agent_tool_begin(uuid,text,text,jsonb)') IS NULL
    OR to_regclass('platform_private.agent_suggestions') IS NULL
    OR to_regprocedure('platform.agent_suggestion_decide_v1(uuid,uuid,text,bigint,text,uuid)') IS NULL
    OR to_regprocedure('platform.review_document_version(uuid,uuid,platform.document_review_decision,text,uuid)') IS NULL
    OR to_regprocedure('platform.review_document_version_with_portal_notification_v1(uuid,uuid,platform.document_review_decision,text,uuid)') IS NULL
    OR to_regprocedure('platform.create_catalog_university_application(uuid,uuid,uuid,text,platform.application_status,text,text,boolean,date,text,text,bigint,uuid)') IS NULL
    OR to_regprocedure('platform.move_case_pipeline_v2(uuid,uuid,text,boolean,uuid,bigint)') IS NULL
    OR to_regprocedure('platform_private.require_case_operator(uuid,uuid,text)') IS NULL
    OR to_regprocedure('platform_private.ai_agent_student_ai_allowed(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.student_profile_field_registry()') IS NULL
    OR to_regprocedure('platform_private.guard_dynamic_document_slot_transition()') IS NULL THEN
    RAISE EXCEPTION 'a513_anchor_drift: the objects this migration builds on are missing' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform.ai_agent_tool_propose_stage_v1(uuid,text,jsonb)') IS NOT NULL
    OR EXISTS (SELECT 1 FROM platform_private.ai_agent_tool_schemas WHERE tool = 'propose_stage') THEN
    RAISE EXCEPTION 'a513_already_applied' USING ERRCODE = '55000';
  END IF;
END
$a513_anchor$;

-- Замена куска тела функции: кусок должен встречаться ровно p_count раз, иначе вся миграция откатывается.
CREATE FUNCTION pg_temp.a513_patch(p_function REGPROCEDURE, p_old TEXT, p_new TEXT, p_count INTEGER)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE d TEXT := pg_catalog.pg_get_functiondef(p_function); n INTEGER;
BEGIN
  n := (char_length(d) - char_length(replace(d, p_old, ''))) / char_length(p_old);
  IF n <> p_count THEN
    RAISE EXCEPTION 'a513_patch_drift: % expected % match(es), found %', p_function, p_count, n USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(d, p_old, p_new);
END
$$;

-- ---------------------------------------------------------------------------
-- 1. Направление куратора.
-- ---------------------------------------------------------------------------
-- direction NULL (директор, продажи) видит всё, что и раньше.
CREATE FUNCTION platform_private.ai_agent_case_visible(p_organization_id UUID, p_direction TEXT, p_case_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p_direction IS NULL OR EXISTS (SELECT 1 FROM platform.student_cases s
    WHERE s.organization_id = p_organization_id AND s.id = p_case_id AND s.admissions_direction = p_direction)
$$;

-- Карточка клиента открывается, если у него есть дело этого направления; что в ней видно, решают проверки ниже.
CREATE FUNCTION platform_private.ai_agent_client_visible(p_organization_id UUID, p_direction TEXT, p_client_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p_direction IS NULL OR EXISTS (SELECT 1 FROM platform.student_cases s
    WHERE s.organization_id = p_organization_id AND s.admissions_direction = p_direction
      AND (s.canonical_client_id = p_client_id OR s.canonical_lead_id IN (SELECT l.id FROM platform.leads l
        WHERE l.organization_id = p_organization_id AND l.client_id = p_client_id)))
$$;

-- Все дела клиента этого направления: только тогда ничьё (лид и чат без своего дела) можно считать его. У клиента с двумя
-- направлениями такой лид или чат неоднозначен и закрыт обоим кураторам.
CREATE FUNCTION platform_private.ai_agent_client_only(p_organization_id UUID, p_direction TEXT, p_client_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p_direction IS NULL OR COALESCE(bool_or(s.admissions_direction = p_direction)
    AND NOT COALESCE(bool_or(s.admissions_direction <> p_direction), FALSE), FALSE)
  FROM platform.student_cases s
  WHERE s.organization_id = p_organization_id AND (s.canonical_client_id = p_client_id OR s.canonical_lead_id IN (
    SELECT l.id FROM platform.leads l WHERE l.organization_id = p_organization_id AND l.client_id = p_client_id))
$$;

-- Лид виден по своим делам (канонический лид или передача в приёмную). Без своих дел — по правилу клиента выше, и только если
-- заявленное в лиде направление пустое или это направление агента (лид «Малайзия» клиента с китайским делом — не его).
CREATE FUNCTION platform_private.ai_agent_lead_visible(p_organization_id UUID, p_direction TEXT, p_lead_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH own AS MATERIALIZED (
    SELECT s.admissions_direction AS direction FROM platform.student_cases s
    WHERE p_direction IS NOT NULL AND s.organization_id = p_organization_id AND (s.canonical_lead_id = p_lead_id
      OR s.id IN (SELECT h.student_case_id FROM platform.sales_admissions_handoffs h WHERE h.organization_id = p_organization_id
        AND h.lead_id = p_lead_id AND h.handoff_state = 'completed'))
  )
  SELECT CASE
    WHEN p_direction IS NULL THEN TRUE
    WHEN EXISTS (SELECT 1 FROM own) THEN EXISTS (SELECT 1 FROM own WHERE direction = p_direction)
      AND NOT EXISTS (SELECT 1 FROM own WHERE direction <> p_direction)
    ELSE COALESCE((SELECT (l.interest_direction IS NULL
          OR CASE l.interest_direction WHEN 'EU' THEN 'EUROPE' ELSE l.interest_direction END = p_direction)
        AND platform_private.ai_agent_client_only(p_organization_id, p_direction, l.client_id)
      FROM platform.leads l WHERE l.organization_id = p_organization_id AND l.id = p_lead_id), FALSE)
  END
$$;

-- Чат с делом виден по делу; без дела, но с лидом — по лиду; только с клиентом — если все дела клиента этого направления.
CREATE FUNCTION platform_private.ai_agent_conversation_visible(p_organization_id UUID, p_direction TEXT, p_conversation_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p_direction IS NULL OR EXISTS (SELECT 1 FROM platform.communication_conversations cv
    WHERE cv.organization_id = p_organization_id AND cv.id = p_conversation_id AND CASE
      WHEN cv.student_case_id IS NOT NULL THEN platform_private.ai_agent_case_visible(p_organization_id, p_direction, cv.student_case_id)
      WHEN cv.canonical_lead_id IS NOT NULL THEN platform_private.ai_agent_lead_visible(p_organization_id, p_direction, cv.canonical_lead_id)
      ELSE platform_private.ai_agent_client_only(p_organization_id, p_direction, cv.canonical_client_id)
    END)
$$;

-- TRUE — хотя бы один переданный идентификатор указывает на чужое направление. Несуществующее отклонит сам инструмент.
CREATE FUNCTION platform_private.ai_agent_direction_denied(p_organization_id UUID, p_direction TEXT, p_args JSONB)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p_direction IS NOT NULL AND (
    EXISTS (SELECT 1 FROM platform.student_cases s WHERE s.organization_id = p_organization_id
      AND s.id = (p_args ->> 'case_id')::UUID AND s.admissions_direction IS DISTINCT FROM p_direction)
    OR EXISTS (SELECT 1 FROM platform.document_slots d WHERE d.organization_id = p_organization_id
      AND d.id = (p_args ->> 'slot_id')::UUID
      AND NOT platform_private.ai_agent_case_visible(p_organization_id, p_direction, d.student_case_id))
    OR EXISTS (SELECT 1 FROM platform.document_versions v WHERE v.organization_id = p_organization_id
      AND v.id = (p_args ->> 'document_version_id')::UUID
      AND NOT platform_private.ai_agent_case_visible(p_organization_id, p_direction, v.student_case_id))
    OR EXISTS (SELECT 1 FROM platform.communication_conversations cv WHERE cv.organization_id = p_organization_id
      AND cv.id = (p_args ->> 'conversation_id')::UUID
      AND NOT platform_private.ai_agent_conversation_visible(p_organization_id, p_direction, cv.id))
    OR EXISTS (SELECT 1 FROM platform.leads l WHERE l.organization_id = p_organization_id
      AND l.id = (p_args ->> 'lead_id')::UUID
      AND NOT platform_private.ai_agent_lead_visible(p_organization_id, p_direction, l.id))
    OR EXISTS (SELECT 1 FROM platform.clients c WHERE c.organization_id = p_organization_id
      AND c.id = (p_args ->> 'client_id')::UUID
      AND NOT platform_private.ai_agent_client_visible(p_organization_id, p_direction, c.id)))
$$;

SELECT pg_temp.a513_patch('platform_private.ai_agent_tool_begin(uuid,text,text,jsonb)',
  $o$    RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023';
  END IF;
  RETURN a;$o$,
  $n$    RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023';
  END IF;
  -- Куратор работает только с делами своего направления; идентификаторы другого направления отклоняются здесь.
  IF platform_private.ai_agent_direction_denied(p_organization_id, a.direction, p_args) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN a;$n$, 1);

SELECT pg_temp.a513_patch('platform.ai_agent_tool_list_student_cases_v1(uuid,text,jsonb)',
  $o$AND (NOT p_args ? 'direction' OR x.admissions_direction = p_args ->> 'direction')$o$,
  $n$AND (NOT p_args ? 'direction' OR x.admissions_direction = p_args ->> 'direction')
      AND (a.direction IS NULL OR x.admissions_direction = a.direction)$n$, 1);
SELECT pg_temp.a513_patch('platform.ai_agent_tool_list_tasks_v1(uuid,text,jsonb)',
  $o$FROM platform.staff_tasks t WHERE t.organization_id = p_organization_id AND NOT p_args ? 'case_id'$o$,
  $n$FROM platform.staff_tasks t WHERE t.organization_id = p_organization_id AND NOT p_args ? 'case_id'
        AND (a.direction IS NULL OR EXISTS (SELECT 1 FROM platform_private.staff_lead_task_links k
          WHERE k.organization_id = t.organization_id AND k.staff_task_id = t.id
            AND platform_private.ai_agent_lead_visible(t.organization_id, a.direction, k.lead_id)))$n$, 1);
SELECT pg_temp.a513_patch('platform.ai_agent_tool_list_tasks_v1(uuid,text,jsonb)',
  $o$FROM platform.case_tasks c WHERE c.organization_id = p_organization_id AND NOT p_args ? 'lead_id'$o$,
  $n$FROM platform.case_tasks c WHERE c.organization_id = p_organization_id AND NOT p_args ? 'lead_id'
        AND platform_private.ai_agent_case_visible(c.organization_id, a.direction, c.student_case_id)$n$, 1);
SELECT pg_temp.a513_patch('platform.ai_agent_tool_payments_summary_v1(uuid,text,jsonb)',
  $o$(v_case IS NULL OR x.student_case_id = v_case)$o$,
  $n$(v_case IS NULL OR x.student_case_id = v_case)
      AND platform_private.ai_agent_case_visible(p_organization_id, a.direction, x.student_case_id)$n$, 2);
SELECT pg_temp.a513_patch('platform.ai_agent_tool_payments_summary_v1(uuid,text,jsonb)',
  $o$(v_case IS NULL OR e.student_case_id = v_case)$o$,
  $n$(v_case IS NULL OR e.student_case_id = v_case)
      AND platform_private.ai_agent_case_visible(p_organization_id, a.direction, e.student_case_id)$n$, 1);
SELECT pg_temp.a513_patch('platform.ai_agent_tool_list_conversations_v1(uuid,text,jsonb)',
  $o$WHERE cv.organization_id = p_organization_id
      AND (v_queue_enum IS NULL OR cv.queue::TEXT = v_queue_enum)$o$,
  $n$WHERE cv.organization_id = p_organization_id
      AND platform_private.ai_agent_conversation_visible(p_organization_id, a.direction, cv.id)
      AND (v_queue_enum IS NULL OR cv.queue::TEXT = v_queue_enum)$n$, 1);
SELECT pg_temp.a513_patch('platform.ai_agent_tool_search_clients_v1(uuid,text,jsonb)',
  $o$WHERE x.organization_id = p_organization_id AND x.lifecycle_state <> 'merged'$o$,
  $n$WHERE x.organization_id = p_organization_id AND x.lifecycle_state <> 'merged'
      AND platform_private.ai_agent_client_visible(p_organization_id, a.direction, x.id)$n$, 1);
SELECT pg_temp.a513_patch('platform.ai_agent_tool_search_clients_v1(uuid,text,jsonb)',
  $o$AND x.client_id = c.id ORDER BY$o$,
  $n$AND x.client_id = c.id AND platform_private.ai_agent_lead_visible(p_organization_id, a.direction, x.id) ORDER BY$n$, 1);
SELECT pg_temp.a513_patch('platform.ai_agent_tool_search_clients_v1(uuid,text,jsonb)',
  $o$AND x.canonical_client_id = c.id ORDER BY$o$,
  $n$AND x.canonical_client_id = c.id AND (a.direction IS NULL OR x.admissions_direction = a.direction) ORDER BY$n$, 1);
-- Карточка клиента и лида: внутри только дела, лиды, чаты и заметки своего направления.
SELECT pg_temp.a513_patch('platform.ai_agent_tool_get_client_card_v1(uuid,text,jsonb)',
  $o$AND x.client_id = v_c.id$o$,
  $n$AND x.client_id = v_c.id AND platform_private.ai_agent_lead_visible(p_organization_id, a.direction, x.id)$n$, 1);
SELECT pg_temp.a513_patch('platform.ai_agent_tool_get_client_card_v1(uuid,text,jsonb)',
  $o$ORDER BY x.created_at DESC LIMIT 20) s)$o$,
  $n$AND (a.direction IS NULL OR x.admissions_direction = a.direction)
        ORDER BY x.created_at DESC LIMIT 20) s)$n$, 1);
SELECT pg_temp.a513_patch('platform.ai_agent_tool_get_client_card_v1(uuid,text,jsonb)',
  $o$WHERE cv.organization_id = p_organization_id AND cv.canonical_client_id = v_c.id$o$,
  $n$WHERE cv.organization_id = p_organization_id AND cv.canonical_client_id = v_c.id
          AND platform_private.ai_agent_conversation_visible(p_organization_id, a.direction, cv.id)$n$, 1);
SELECT pg_temp.a513_patch('platform.ai_agent_tool_get_client_card_v1(uuid,text,jsonb)',
  $o$ORDER BY x.created_at DESC LIMIT 10) n)$o$,
  $n$AND (a.direction IS NULL OR CASE WHEN x.student_case_id IS NOT NULL
          THEN platform_private.ai_agent_case_visible(p_organization_id, a.direction, x.student_case_id)
          ELSE platform_private.ai_agent_lead_visible(p_organization_id, a.direction, x.lead_id) END)
        ORDER BY x.created_at DESC LIMIT 10) n)$n$, 1);
SELECT pg_temp.a513_patch('platform.ai_agent_tool_get_lead_v1(uuid,text,jsonb)',
  $o$AND cv.canonical_lead_id = l.id), '[]'::JSONB)$o$,
  $n$AND cv.canonical_lead_id = l.id
        AND platform_private.ai_agent_conversation_visible(p_organization_id, a.direction, cv.id)), '[]'::JSONB)$n$, 1);
SELECT pg_temp.a513_patch('platform.ai_agent_tool_get_lead_dossier_v1(uuid,text,jsonb)',
  $o$  RETURN v_out;$o$,
  $n$  -- Досье берёт самый свежий чат лида: чат с делом другого направления куратору не отдаётся.
  IF a.direction IS NOT NULL AND v_out #>> '{conversation,conversation_id}' IS NOT NULL
    AND NOT platform_private.ai_agent_conversation_visible(p_organization_id, a.direction,
      (v_out #>> '{conversation,conversation_id}')::UUID) THEN
    v_out := jsonb_set(v_out, '{conversation}', jsonb_build_object('available', FALSE, 'reason', 'other_direction'));
  END IF;
  RETURN v_out;$n$, 1);

-- ---------------------------------------------------------------------------
-- 2. Предложения агента: новые виды.
-- ---------------------------------------------------------------------------
ALTER TABLE platform_private.agent_suggestions
  DROP CONSTRAINT agent_suggestions_kind_check,
  ADD COLUMN target_key TEXT NOT NULL DEFAULT '',
  ADD COLUMN payload JSONB NOT NULL DEFAULT '{}'::JSONB,
  ADD CONSTRAINT agent_suggestions_kind_check
    CHECK (kind IN ('next_step', 'document_review', 'document_deadline', 'university', 'stage')),
  ADD CONSTRAINT agent_suggestions_target_key_check CHECK (char_length(target_key) <= 200),
  ADD CONSTRAINT agent_suggestions_payload_check
    CHECK (jsonb_typeof(payload) = 'object' AND (kind = 'next_step') = (payload = '{}'::JSONB));
DROP INDEX platform_private.agent_suggestions_one_pending_idx;
-- Одно живое предложение на (дело, вид, объект): новое о том же документе, вузе или сроке заменяет старое.
CREATE UNIQUE INDEX agent_suggestions_one_pending_idx ON platform_private.agent_suggestions
  (organization_id, case_id, kind, target_key) WHERE status = 'pending';

-- Старое «Принять / Не то» пишет только следующий шаг; остальные виды принимает agent_proposal_decide_v1.
SELECT pg_temp.a513_patch('platform.agent_suggestion_decide_v1(uuid,uuid,text,bigint,text,uuid)',
  $o$  SELECT * INTO actor FROM platform_private.u7_require_case_workspace_actor(s.case_id);$o$,
  $n$  IF s.kind <> 'next_step' THEN
    RAISE EXCEPTION 'agent_suggestion_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO actor FROM platform_private.u7_require_case_workspace_actor(s.case_id);$n$, 1);

INSERT INTO platform_private.ai_agent_tool_schemas (tool, kind, audit, input_schema) VALUES
  ('get_case_anketa', 'read', 'read', $j${"type":"object","properties":{"case_id":{"type":"string","pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$","description":"Student case id."}},"required":["case_id"],"additionalProperties":false}$j$::jsonb),
  ('propose_document_review', 'write', 'write', $j${"type":"object","properties":{"slot_id":{"type":"string","pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$","description":"Document slot id (from the dossier)."},"decision":{"type":"string","enum":["approved","correction_required"],"description":"What the curator should do with the current file."},"remark":{"type":"string","minLength":1,"maxLength":300,"description":"Only for correction_required: what to fix, in Russian, exactly as the student will read it."},"reason":{"type":"string","minLength":1,"maxLength":300,"description":"Why, what you checked in the file (shown to staff, small)."}},"required":["slot_id","decision","reason"],"additionalProperties":false}$j$::jsonb),
  ('propose_document_deadlines', 'write', 'write', $j${"type":"object","properties":{"case_id":{"type":"string","pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$","description":"Student case id."},"slot_ids":{"type":"array","items":{"type":"string","pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$","description":"Document slot id."},"minItems":1,"maxItems":20,"description":"Slots that are not approved yet and get this due date."},"due_on":{"type":"string","pattern":"^\\d{4}-\\d{2}-\\d{2}$","description":"Due date, not earlier than today (YYYY-MM-DD)"},"reason":{"type":"string","minLength":1,"maxLength":300,"description":"Where the date comes from (shown to staff, small)."}},"required":["case_id","slot_ids","due_on","reason"],"additionalProperties":false}$j$::jsonb),
  ('propose_university', 'write', 'write', $j${"type":"object","properties":{"case_id":{"type":"string","pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$","description":"Student case id."},"institution_id":{"type":"string","pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$","description":"Catalog institution id from search_catalog."},"program_id":{"type":"string","minLength":1,"maxLength":200,"description":"Program id of that institution from search_catalog."},"reason":{"type":"string","minLength":1,"maxLength":300,"description":"Why it fits this student (shown to staff, small)."}},"required":["case_id","institution_id","program_id","reason"],"additionalProperties":false}$j$::jsonb),
  ('propose_stage', 'write', 'write', $j${"type":"object","properties":{"case_id":{"type":"string","pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$","description":"Student case id."},"stage":{"type":"string","enum":["new","shortlist","documents","ready_to_submit","awaiting_decision","confirmed","scholarship","ddv","visa","insurance","predeparture","arrived"],"description":"Board stage key; use only the stages of this direction's board."},"reason":{"type":"string","minLength":1,"maxLength":300,"description":"What happened that moves the case (shown to staff, small)."}},"required":["case_id","stage","reason"],"additionalProperties":false}$j$::jsonb);

-- Общая запись предложения: прежнее pending о том же (дело, вид, объект) получает expired; журнал; ответ для повтора.
CREATE FUNCTION platform_private.agent_proposal_save(p_organization_id UUID, p_agent_key TEXT, p_tool TEXT, p_dedupe_key TEXT,
  p_kind TEXT, p_case_id UUID, p_target_key TEXT, p_text TEXT, p_reason TEXT, p_due DATE, p_payload JSONB)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_run UUID; v_id UUID; v_expires TIMESTAMPTZ; v_result JSONB;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'agent_suggestion:' || p_organization_id::TEXT || ':' || p_case_id::TEXT || ':' || p_kind, 0));
  UPDATE platform_private.agent_suggestions x SET status = 'expired'
  WHERE x.organization_id = p_organization_id AND x.case_id = p_case_id AND x.kind = p_kind AND x.target_key = p_target_key
    AND x.status = 'pending';
  v_run := (platform_private.ai_agent_open_run(p_organization_id, p_agent_key)).id;
  INSERT INTO platform_private.agent_suggestions (organization_id, kind, case_id, run_id, agent_key, text, due_on, reason,
    target_key, payload)
  VALUES (p_organization_id, p_kind, p_case_id, v_run, p_agent_key, p_text, p_due, p_reason, p_target_key, p_payload)
  RETURNING id, expires_at INTO v_id, v_expires;
  PERFORM platform_private.ai_agent_audit(p_organization_id, NULL, p_agent_key, 'ai.agent.tool.write', 'student_case', p_case_id,
    NULL, jsonb_build_object('agentKey', p_agent_key, 'tool', p_tool, 'suggestionId', v_id), 'ИИ-агент предложил изменение дела');
  v_result := jsonb_build_object('suggestion_id', v_id, 'status', 'pending', 'expires_at', v_expires);
  PERFORM platform_private.ai_agent_dedupe_put(p_organization_id, p_agent_key, p_dedupe_key, v_result);
  RETURN v_result;
END
$$;

-- Повтор того же вызова отдаёт прежний ответ с настоящим состоянием предложения. NULL — прежнего нет или его заменили
-- (expired либо часть пунктов забрало новое предложение): тогда предложение создаётся заново.
CREATE FUNCTION platform_private.agent_proposal_replay(p_organization_id UUID, p_prior JSONB, p_payload JSONB)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p_prior || jsonb_build_object('status', x.status) FROM platform_private.agent_suggestions x
  WHERE x.organization_id = p_organization_id AND x.id = (p_prior ->> 'suggestion_id')::UUID AND x.status <> 'expired'
    AND x.payload @> p_payload
$$;

-- Шаги доски страны дела: то же, что src/content/pipelines/admissions/*.json (тест расхождения сверяет).
CREATE FUNCTION platform_private.admissions_board_stages(p_country TEXT)
RETURNS TEXT[] LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE platform_private.study_country_from_text(p_country)
    WHEN 'CN' THEN ARRAY['documents', 'ready_to_submit', 'awaiting_decision', 'confirmed', 'visa', 'predeparture', 'arrived']
    WHEN 'MY' THEN ARRAY['new', 'shortlist', 'documents', 'ready_to_submit', 'awaiting_decision', 'confirmed', 'visa', 'predeparture', 'arrived']
    WHEN 'AE' THEN ARRAY['new', 'shortlist', 'documents', 'ready_to_submit', 'awaiting_decision', 'confirmed', 'visa', 'predeparture', 'arrived']
    WHEN 'TR' THEN ARRAY['new', 'shortlist', 'documents', 'ready_to_submit', 'awaiting_decision', 'confirmed', 'visa', 'predeparture', 'arrived']
    WHEN 'IT' THEN ARRAY['documents', 'ready_to_submit', 'awaiting_decision', 'confirmed', 'scholarship', 'ddv', 'visa', 'predeparture']
    WHEN 'CZ' THEN ARRAY['ready_to_submit', 'confirmed', 'visa', 'insurance', 'predeparture']
    WHEN 'PL' THEN ARRAY['ready_to_submit', 'confirmed', 'visa', 'insurance', 'predeparture']
    WHEN 'AT' THEN ARRAY['new', 'shortlist', 'documents', 'ready_to_submit', 'awaiting_decision', 'confirmed', 'visa', 'predeparture', 'arrived']
    WHEN 'DE' THEN ARRAY['new', 'shortlist', 'documents', 'ready_to_submit', 'awaiting_decision', 'confirmed', 'visa', 'predeparture', 'arrived']
    ELSE ARRAY['new', 'shortlist', 'documents', 'ready_to_submit', 'awaiting_decision', 'confirmed', 'scholarship', 'ddv', 'visa', 'insurance', 'predeparture', 'arrived']
  END
$$;

-- Одна строка без переводов строки и без обещаний; суммы денег не запрещены (замечание о выписке их называет).
CREATE FUNCTION platform_private.agent_proposal_line(p_text TEXT)
RETURNS TEXT LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE v TEXT := btrim(regexp_replace(platform_private.ai_agent_clean_text(p_text), E'\\s*\\n\\s*', ' ', 'g'));
BEGIN
  IF NOT platform_private.ai_agent_text_ok(v, 300) OR platform_private.agent_suggestion_text_forbidden(v, FALSE) THEN
    RAISE EXCEPTION 'text_invalid' USING ERRCODE = '55000';
  END IF;
  RETURN v;
END
$$;

-- Дело инструмента предложения: своё, в работе.
CREATE FUNCTION platform_private.agent_proposal_case(p_organization_id UUID, p_case_id UUID)
RETURNS platform.student_cases LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE c platform.student_cases;
BEGIN
  SELECT * INTO c FROM platform.student_cases s WHERE s.organization_id = p_organization_id AND s.id = p_case_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  IF c.state <> 'active' THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '55000';
  END IF;
  RETURN c;
END
$$;

CREATE FUNCTION platform.ai_agent_tool_propose_document_review_v1(p_organization_id UUID, p_agent_key TEXT, p_args JSONB)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  a platform_private.ai_agents; d platform.document_slots; c platform.student_cases;
  v_decision TEXT := p_args ->> 'decision'; v_remark TEXT; v_reason TEXT; v_key TEXT; v_prior JSONB;
BEGIN
  a := platform_private.ai_agent_tool_begin(p_organization_id, p_agent_key, 'propose_document_review', p_args);
  IF (v_decision = 'correction_required') <> (p_args ? 'remark') THEN
    RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023';
  END IF;
  v_reason := platform_private.agent_proposal_line(p_args ->> 'reason');
  IF p_args ? 'remark' THEN v_remark := platform_private.agent_proposal_line(p_args ->> 'remark'); END IF;
  SELECT * INTO d FROM platform.document_slots x
  WHERE x.organization_id = p_organization_id AND x.id = (p_args ->> 'slot_id')::UUID AND x.removed_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  c := platform_private.agent_proposal_case(p_organization_id, d.student_case_id);
  IF d.status <> 'submitted' OR d.current_version_id IS NULL THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '55000';
  END IF;
  -- Студент, не разрешивший ИИ: агент не читал файл и не судит о нём.
  IF NOT platform_private.ai_agent_student_ai_allowed(p_organization_id, c.id) THEN
    RAISE EXCEPTION 'ai_consent_missing' USING ERRCODE = '42501';
  END IF;
  v_key := platform_private.ai_agent_auto_key('propose_document_review',
    jsonb_build_array(d.id, d.current_version_id, v_decision, v_remark));
  v_prior := platform_private.agent_proposal_replay(p_organization_id,
    platform_private.ai_agent_dedupe_once(p_organization_id, p_agent_key, v_key), '{}'::JSONB);
  IF v_prior IS NOT NULL THEN
    RETURN v_prior;
  END IF;
  RETURN platform_private.agent_proposal_save(p_organization_id, p_agent_key, 'propose_document_review', v_key,
    'document_review', c.id, d.id::TEXT, COALESCE(v_remark, 'Принять документ'), v_reason, NULL,
    jsonb_build_object('slot_id', d.id, 'version_id', d.current_version_id, 'decision', v_decision, 'remark', v_remark));
END
$$;

CREATE FUNCTION platform.ai_agent_tool_propose_document_deadlines_v1(p_organization_id UUID, p_agent_key TEXT, p_args JSONB)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  a platform_private.ai_agents; c platform.student_cases; v_ids UUID[]; v_due DATE; v_reason TEXT; v_key TEXT; v_prior JSONB;
  v_before JSONB; v_today DATE := (clock_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE;
BEGIN
  a := platform_private.ai_agent_tool_begin(p_organization_id, p_agent_key, 'propose_document_deadlines', p_args);
  v_reason := platform_private.agent_proposal_line(p_args ->> 'reason');
  v_due := platform_private.ai_agent_arg_date(p_args, 'due_on');
  IF v_due < v_today OR v_due > v_today + 366 THEN
    RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023';
  END IF;
  SELECT array_agg(DISTINCT e.value::UUID ORDER BY e.value::UUID) INTO v_ids
  FROM jsonb_array_elements_text(p_args -> 'slot_ids') e;
  c := platform_private.agent_proposal_case(p_organization_id, (p_args ->> 'case_id')::UUID);
  IF (SELECT count(*) FROM platform.document_slots x WHERE x.organization_id = p_organization_id AND x.student_case_id = c.id
      AND x.id = ANY (v_ids) AND x.removed_at IS NULL AND x.status <> 'approved') <> cardinality(v_ids) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  v_key := platform_private.ai_agent_auto_key('propose_document_deadlines', jsonb_build_array(c.id, to_jsonb(v_ids), v_due));
  v_prior := platform_private.agent_proposal_replay(p_organization_id,
    platform_private.ai_agent_dedupe_once(p_organization_id, p_agent_key, v_key), jsonb_build_object('slot_ids', to_jsonb(v_ids)));
  IF v_prior IS NOT NULL THEN
    RETURN v_prior;
  END IF;
  -- Новое предложение забирает свои пункты у прежних: у пункта не бывает двух предложенных сроков. Прежняя карточка гаснет
  -- целиком (нажатие на неё ответит «заменено», а не запишет часть сроков), остаток её пунктов ложится новой строкой.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'agent_suggestion:' || p_organization_id::TEXT || ':' || c.id::TEXT || ':document_deadline', 0));
  WITH taken AS (
    SELECT y.id, COALESCE(jsonb_agg(e.value ORDER BY e.value) FILTER (WHERE NOT e.value::UUID = ANY (v_ids)), '[]'::JSONB) AS rest
    FROM platform_private.agent_suggestions y CROSS JOIN LATERAL jsonb_array_elements_text(y.payload -> 'slot_ids') e
    WHERE y.organization_id = p_organization_id AND y.case_id = c.id AND y.kind = 'document_deadline' AND y.status = 'pending'
    GROUP BY y.id HAVING bool_or(e.value::UUID = ANY (v_ids))
  ), expired AS (
    UPDATE platform_private.agent_suggestions x SET status = 'expired' FROM taken t WHERE x.id = t.id
    RETURNING x.*, t.rest
  )
  INSERT INTO platform_private.agent_suggestions (organization_id, kind, case_id, run_id, agent_key, text, due_on, reason,
    target_key, payload, created_at, expires_at)
  SELECT x.organization_id, x.kind, x.case_id, x.run_id, x.agent_key, x.text, x.due_on, x.reason,
    md5((SELECT string_agg(r.value, ',' ORDER BY r.value) FROM jsonb_array_elements_text(x.rest) r)),
    jsonb_set(x.payload, '{slot_ids}', x.rest), x.created_at, x.expires_at
  FROM expired x WHERE x.rest <> '[]'::JSONB;
  -- Прежние сроки пунктов: если их с тех пор поменяли, предложение уже не принять.
  SELECT jsonb_object_agg(x.id, x.deadline) INTO v_before FROM platform.document_slots x
  WHERE x.organization_id = p_organization_id AND x.id = ANY (v_ids);
  RETURN platform_private.agent_proposal_save(p_organization_id, p_agent_key, 'propose_document_deadlines', v_key,
    'document_deadline', c.id, md5(array_to_string(v_ids, ',')), 'Срок документов: ' || to_char(v_due, 'DD.MM.YYYY'), v_reason,
    v_due, jsonb_build_object('slot_ids', to_jsonb(v_ids), 'due_on', v_due, 'before', v_before));
END
$$;

CREATE FUNCTION platform.ai_agent_tool_propose_university_v1(p_organization_id UUID, p_agent_key TEXT, p_args JSONB)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  a platform_private.ai_agents; c platform.student_cases; ci platform.catalog_institutions; v_program JSONB; v_title TEXT;
  v_degree TEXT; v_reason TEXT; v_key TEXT; v_prior JSONB;
BEGIN
  a := platform_private.ai_agent_tool_begin(p_organization_id, p_agent_key, 'propose_university', p_args);
  v_reason := platform_private.agent_proposal_line(p_args ->> 'reason');
  c := platform_private.agent_proposal_case(p_organization_id, (p_args ->> 'case_id')::UUID);
  SELECT * INTO ci FROM platform.catalog_institutions x
  WHERE x.organization_id = p_organization_id AND x.id = (p_args ->> 'institution_id')::UUID;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  SELECT p.value INTO v_program FROM platform_private.university_catalog_publications u
    CROSS JOIN LATERAL jsonb_array_elements(COALESCE(u.content -> 'programs', '[]'::JSONB)) p
  WHERE u.organization_id = p_organization_id AND u.institution_id = ci.id AND u.status = 'published'
    AND p.value ->> 'id' = p_args ->> 'program_id'
  ORDER BY u.version DESC LIMIT 1;
  v_title := left(btrim(regexp_replace(COALESCE(v_program ->> 'title', ''), '[[:cntrl:]]+', ' ', 'g')), 300);
  IF v_program IS NULL OR v_title = '' THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  -- Страны заявки (как у create_catalog_university_application) и без повтора уже живой заявки.
  IF ci.country_code NOT IN ('CN', 'MY', 'AE', 'TR', 'IT', 'CZ', 'PL', 'AT', 'DE') OR EXISTS (
    SELECT 1 FROM platform.university_applications x WHERE x.organization_id = p_organization_id AND x.student_case_id = c.id
      AND x.catalog_institution_id = ci.id AND x.program_name = v_title AND x.status NOT IN ('rejected', 'withdrawn')) THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '55000';
  END IF;
  -- Степень заявки отличается от уровня каталога только «doctorate» → «phd» (catalogApplicationDegree, тест расхождения).
  v_degree := CASE WHEN v_program ->> 'level' = 'doctorate' THEN 'phd'
    WHEN v_program ->> 'level' IN ('foundation', 'language', 'diploma', 'bachelor', 'master') THEN v_program ->> 'level' END;
  v_key := platform_private.ai_agent_auto_key('propose_university', jsonb_build_array(c.id, ci.id, p_args ->> 'program_id'));
  v_prior := platform_private.agent_proposal_replay(p_organization_id,
    platform_private.ai_agent_dedupe_once(p_organization_id, p_agent_key, v_key), '{}'::JSONB);
  IF v_prior IS NOT NULL THEN
    RETURN v_prior;
  END IF;
  RETURN platform_private.agent_proposal_save(p_organization_id, p_agent_key, 'propose_university', v_key, 'university', c.id,
    left(ci.id::TEXT || ':' || (p_args ->> 'program_id'), 200), left(ci.institution_name || ' · ' || v_title, 300), v_reason, NULL,
    jsonb_build_object('institution_id', ci.id, 'program_name', v_title, 'degree', v_degree, 'country', ci.country_code,
      'institution_name', ci.institution_name));
END
$$;

CREATE FUNCTION platform.ai_agent_tool_propose_stage_v1(p_organization_id UUID, p_agent_key TEXT, p_args JSONB)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  a platform_private.ai_agents; c platform.student_cases; v_stage TEXT := p_args ->> 'stage'; v_reason TEXT; v_key TEXT; v_prior JSONB;
BEGIN
  a := platform_private.ai_agent_tool_begin(p_organization_id, p_agent_key, 'propose_stage', p_args);
  v_reason := platform_private.agent_proposal_line(p_args ->> 'reason');
  c := platform_private.agent_proposal_case(p_organization_id, (p_args ->> 'case_id')::UUID);
  IF NOT v_stage = ANY (platform_private.admissions_board_stages(c.target_country)) THEN
    RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023';
  END IF;
  -- Карточку, убранную с доски, предложение не возвращает: это решает человек.
  IF c.pipeline_stage = v_stage OR c.pipeline_hidden_at IS NOT NULL THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '55000';
  END IF;
  v_key := platform_private.ai_agent_auto_key('propose_stage', jsonb_build_array(c.id, v_stage, c.pipeline_version));
  v_prior := platform_private.agent_proposal_replay(p_organization_id,
    platform_private.ai_agent_dedupe_once(p_organization_id, p_agent_key, v_key), '{}'::JSONB);
  IF v_prior IS NOT NULL THEN
    RETURN v_prior;
  END IF;
  RETURN platform_private.agent_proposal_save(p_organization_id, p_agent_key, 'propose_stage', v_key, 'stage', c.id, '',
    v_stage, v_reason, NULL,
    jsonb_build_object('stage', v_stage, 'from_stage', c.pipeline_stage, 'pipeline_version', c.pipeline_version));
END
$$;

-- Что в анкете карточки не заполнено или не подтверждено: только названия полей, значения агенту не уходят.
CREATE FUNCTION platform.ai_agent_tool_get_case_anketa_v1(p_organization_id UUID, p_agent_key TEXT, p_args JSONB)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE a platform_private.ai_agents; v_case UUID; p platform.student_profiles; v_out JSONB;
BEGIN
  a := platform_private.ai_agent_tool_begin(p_organization_id, p_agent_key, 'get_case_anketa', p_args);
  SELECT s.id INTO v_case FROM platform.student_cases s
  WHERE s.organization_id = p_organization_id AND s.id = (p_args ->> 'case_id')::UUID;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM platform_private.ai_agent_audit_read(p_organization_id, p_agent_key, 'get_case_anketa', 'student_case', v_case);
  SELECT * INTO p FROM platform.student_profiles x WHERE x.organization_id = p_organization_id AND x.student_case_id = v_case;
  SELECT jsonb_build_object('case_id', v_case, 'total', count(*), 'filled', count(*) FILTER (WHERE q.present),
      'missing', COALESCE(jsonb_agg(q.field_key ORDER BY q.ordinal) FILTER (WHERE NOT q.present), '[]'::JSONB),
      'unconfirmed', COALESCE(jsonb_agg(q.field_key ORDER BY q.ordinal) FILTER (WHERE q.present AND q.unconfirmed), '[]'::JSONB))
  INTO v_out
  FROM (SELECT r.field_key, r.ordinal,
      COALESCE(btrim(CASE r.canonical_column WHEN 'date_of_birth' THEN p.date_of_birth::TEXT
        WHEN 'citizenship_country' THEN p.citizenship_country WHEN 'residency_country' THEN p.residency_country
        ELSE f.value END), '') <> '' AS present,
      r.canonical_column IS NULL AND COALESCE(f.review_state, 'needs_review') <> 'confirmed' AS unconfirmed
    FROM platform_private.student_profile_field_registry() r
    LEFT JOIN platform.student_profile_fields f ON f.organization_id = p_organization_id AND f.student_profile_id = p.id
      AND f.field_key = r.field_key) q;
  RETURN v_out;
END
$$;

-- ---------------------------------------------------------------------------
-- 3. Срок пункта документов.
-- ---------------------------------------------------------------------------
DROP TRIGGER document_slots_identity_immutable ON platform.document_slots;
CREATE TRIGGER document_slots_identity_immutable BEFORE UPDATE ON platform.document_slots
  FOR EACH ROW EXECUTE FUNCTION platform_private.protect_domain_identity(
    'id', 'organization_id', 'student_case_id', 'requirement_id', 'next_action', 'created_by_membership_id', 'created_at');
SELECT pg_temp.a513_patch('platform_private.guard_dynamic_document_slot_transition()',
  $o$  case_link_transition BOOLEAN;$o$,
  $n$  case_link_transition BOOLEAN;
  deadline_transition BOOLEAN;$n$, 1);
SELECT pg_temp.a513_patch('platform_private.guard_dynamic_document_slot_transition()',
  $o$  IF metadata_changed THEN$o$,
  $n$  -- Срок пункта меняет только set_document_slot_deadline_v1: в том же приёме, что связь пункта с делом.
  deadline_transition :=
    pg_catalog.current_setting('platform_private.document_slot_deadline_context', TRUE) IS NOT DISTINCT FROM
      OLD.organization_id::TEXT || ':' || OLD.student_case_id::TEXT || ':' || OLD.id::TEXT || ':' || OLD.version::TEXT
    AND NEW.version = OLD.version + 1
    AND (pg_catalog.to_jsonb(NEW) - ARRAY['deadline', 'version', 'updated_at']::TEXT[])
      IS NOT DISTINCT FROM (pg_catalog.to_jsonb(OLD) - ARRAY['deadline', 'version', 'updated_at']::TEXT[]);
  IF NEW.deadline IS DISTINCT FROM OLD.deadline AND NOT deadline_transition THEN
    RAISE EXCEPTION 'Document slot deadline transition is not allowed' USING ERRCODE = '55000';
  END IF;

  IF metadata_changed THEN$n$, 1);
SELECT pg_temp.a513_patch('platform_private.guard_dynamic_document_slot_transition()',
  $o$  ELSIF case_link_transition THEN$o$,
  $n$  ELSIF deadline_transition THEN
    NULL;
  ELSIF case_link_transition THEN$n$, 1);

CREATE FUNCTION platform.set_document_slot_deadline_v1(p_organization_id UUID, p_document_slot_id UUID, p_due_on DATE, p_request_id UUID)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor RECORD; d platform.document_slots; v_deadline TIMESTAMPTZ; v_before TIMESTAMPTZ;
  v_today DATE := (clock_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE;
BEGIN
  IF p_organization_id IS NULL OR p_document_slot_id IS NULL OR p_due_on IS NULL OR p_request_id IS NULL
    OR p_due_on < v_today OR p_due_on > v_today + 730 THEN
    RAISE EXCEPTION 'document_slot_deadline_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO d FROM platform.document_slots x WHERE x.organization_id = p_organization_id AND x.id = p_document_slot_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Student case is unavailable' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO actor FROM platform_private.require_case_operator(p_organization_id, d.student_case_id, 'document.manage');
  SELECT * INTO d FROM platform.document_slots x WHERE x.id = p_document_slot_id FOR UPDATE;
  IF d.removed_at IS NOT NULL OR NOT EXISTS (SELECT 1 FROM platform.student_cases s
      WHERE s.organization_id = p_organization_id AND s.id = d.student_case_id AND s.state = 'active') THEN
    RAISE EXCEPTION 'document_slot_deadline_unavailable' USING ERRCODE = '55000';
  END IF;
  v_before := d.deadline;
  v_deadline := (p_due_on + TIME '23:59:59') AT TIME ZONE 'Asia/Bishkek';
  IF v_before IS DISTINCT FROM v_deadline THEN
    PERFORM pg_catalog.set_config('platform_private.document_slot_deadline_context',
      d.organization_id::TEXT || ':' || d.student_case_id::TEXT || ':' || d.id::TEXT || ':' || d.version::TEXT, TRUE);
    UPDATE platform.document_slots SET deadline = v_deadline, version = version + 1 WHERE id = d.id;
    PERFORM pg_catalog.set_config('platform_private.document_slot_deadline_context', '', TRUE);
    INSERT INTO platform.audit_events (organization_id, actor_kind, actor_profile_id, actor_principal, action,
      resource_type, resource_id, before_state, after_state, reason, request_id)
    VALUES (p_organization_id, 'user', actor.actor_profile_id, 'auth:' || actor.actor_auth_user_id::TEXT,
      'document.slot.metadata.change', 'document_slot', d.id,
      jsonb_build_object('deadline', v_before), jsonb_build_object('deadline', v_deadline),
      'Задан срок пункта документов', p_request_id);
  END IF;
  RETURN jsonb_build_object('document_slot_id', d.id, 'deadline', v_deadline, 'changed', v_before IS DISTINCT FROM v_deadline);
END
$$;

-- ---------------------------------------------------------------------------
-- 4. Сотрудник: читает предложения дела и принимает их.
-- ---------------------------------------------------------------------------
-- Подробности предложения словами для карточки; `current` = ещё можно принять (ничего не поменялось).
CREATE FUNCTION platform_private.agent_proposal_detail(s platform_private.agent_suggestions)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE d platform.document_slots; c platform.student_cases; v_label TEXT; v_active BOOLEAN;
BEGIN
  SELECT * INTO c FROM platform.student_cases x WHERE x.organization_id = s.organization_id AND x.id = s.case_id;
  -- В закрытом или ещё не принятом деле ничего принимать нельзя.
  v_active := c.state = 'active';
  IF s.kind = 'document_review' THEN
    SELECT * INTO d FROM platform.document_slots x
    WHERE x.organization_id = s.organization_id AND x.id = (s.payload ->> 'slot_id')::UUID;
    SELECT COALESCE(d.display_label, r.label, 'Документ') INTO v_label FROM (SELECT 1) one
      LEFT JOIN platform.document_requirements r ON r.organization_id = d.organization_id AND r.id = d.requirement_id;
    RETURN jsonb_build_object('slot_label', v_label, 'decision', s.payload ->> 'decision', 'remark', s.payload ->> 'remark',
      'current', v_active AND d.removed_at IS NULL AND d.status = 'submitted'
        AND d.current_version_id = (s.payload ->> 'version_id')::UUID);
  ELSIF s.kind = 'document_deadline' THEN
    RETURN jsonb_build_object('due_on', s.payload ->> 'due_on',
      'slot_labels', COALESCE((SELECT jsonb_agg(COALESCE(x.display_label, r.label, 'Документ') ORDER BY x.created_at, x.id)
        FROM platform.document_slots x
        LEFT JOIN platform.document_requirements r ON r.organization_id = x.organization_id AND r.id = x.requirement_id
        WHERE x.organization_id = s.organization_id AND x.student_case_id = s.case_id AND x.removed_at IS NULL
          AND x.status <> 'approved'
          AND x.id IN (SELECT e.value::UUID FROM jsonb_array_elements_text(s.payload -> 'slot_ids') e)), '[]'::JSONB),
      'current', v_active AND (s.payload ->> 'due_on')::DATE >= (clock_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE AND EXISTS (
        SELECT 1 FROM platform.document_slots x WHERE x.organization_id = s.organization_id AND x.student_case_id = s.case_id
          AND x.removed_at IS NULL AND x.status <> 'approved'
          AND x.id IN (SELECT e.value::UUID FROM jsonb_array_elements_text(s.payload -> 'slot_ids') e))
        -- Срок пункта с тех пор поменяли (сотрудник или другое решение): старое предложение его не перезапишет.
        AND NOT EXISTS (SELECT 1 FROM platform.document_slots x WHERE x.organization_id = s.organization_id
          AND x.student_case_id = s.case_id AND x.removed_at IS NULL AND x.status <> 'approved'
          AND x.id IN (SELECT e.value::UUID FROM jsonb_array_elements_text(s.payload -> 'slot_ids') e)
          AND x.deadline IS DISTINCT FROM (s.payload -> 'before' ->> x.id::TEXT)::TIMESTAMPTZ));
  ELSIF s.kind = 'university' THEN
    RETURN jsonb_build_object('institution_name', s.payload ->> 'institution_name', 'program_name', s.payload ->> 'program_name',
      'degree', s.payload ->> 'degree', 'country', s.payload ->> 'country',
      'current', v_active AND NOT EXISTS (SELECT 1 FROM platform.university_applications x WHERE x.organization_id = s.organization_id
        AND x.student_case_id = s.case_id AND x.catalog_institution_id = (s.payload ->> 'institution_id')::UUID
        AND x.program_name = s.payload ->> 'program_name' AND x.status NOT IN ('rejected', 'withdrawn')));
  ELSIF s.kind = 'stage' THEN
    RETURN jsonb_build_object('stage', s.payload ->> 'stage', 'from_stage', s.payload ->> 'from_stage',
      'direction', c.admissions_direction, 'country', c.target_country,
      'current', v_active AND c.pipeline_hidden_at IS NULL AND c.pipeline_version = (s.payload ->> 'pipeline_version')::BIGINT
        AND s.payload ->> 'stage' = ANY (platform_private.admissions_board_stages(c.target_country)));
  END IF;
  RETURN '{}'::JSONB;
END
$$;

CREATE FUNCTION platform.agent_case_proposals_v1(p_organization_id UUID, p_student_case_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor RECORD;
BEGIN
  IF p_organization_id IS NULL OR p_student_case_id IS NULL THEN
    RAISE EXCEPTION 'agent_suggestion_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO actor FROM platform_private.u7_require_case_workspace_actor(p_student_case_id);
  IF actor.organization_id IS DISTINCT FROM p_organization_id THEN
    RAISE EXCEPTION 'Student case is unavailable' USING ERRCODE = '42501';
  END IF;
  RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('suggestion_id', s.id, 'kind', s.kind, 'agent_title', g.title,
      'reason', s.reason, 'created_at', s.created_at, 'detail', platform_private.agent_proposal_detail(s))
    ORDER BY s.created_at, s.id)
    FROM platform_private.agent_suggestions s
    LEFT JOIN platform_private.ai_agents g ON g.organization_id = s.organization_id AND g.key = s.agent_key
    WHERE s.organization_id = p_organization_id AND s.case_id = p_student_case_id AND s.kind <> 'next_step'
      AND s.status = 'pending' AND s.expires_at > clock_timestamp()), '[]'::JSONB);
END
$$;

-- «Принять» выполняет команду сотрудника в той же транзакции: при отказе команды предложение остаётся pending.
CREATE FUNCTION platform.agent_proposal_decide_v1(p_organization_id UUID, p_suggestion_id UUID, p_decision TEXT,
  p_dismiss_reason TEXT, p_request_id UUID)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor RECORD; s platform_private.agent_suggestions; v_reason TEXT; v_receipt JSONB;
  v_slot UUID; v_count INTEGER := 0;
BEGIN
  IF p_organization_id IS NULL OR p_suggestion_id IS NULL OR p_request_id IS NULL OR p_decision IS NULL
    OR p_decision NOT IN ('accept', 'dismiss') THEN
    RAISE EXCEPTION 'agent_suggestion_invalid' USING ERRCODE = '22023';
  END IF;
  v_reason := NULLIF(btrim(regexp_replace(COALESCE(p_dismiss_reason, ''), E'\\s*[\\r\\n]+\\s*', ' ', 'g')), '');
  IF v_reason IS NOT NULL AND (p_decision = 'accept' OR char_length(v_reason) > 300 OR v_reason ~ E'[\\x01-\\x1F\\x7F]') THEN
    RAISE EXCEPTION 'agent_suggestion_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO s FROM platform_private.agent_suggestions x WHERE x.organization_id = p_organization_id AND x.id = p_suggestion_id;
  IF NOT FOUND OR s.kind = 'next_step' THEN
    RAISE EXCEPTION 'Student case is unavailable' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO actor FROM platform_private.u7_require_case_workspace_actor(s.case_id);
  IF actor.organization_id IS DISTINCT FROM p_organization_id THEN
    RAISE EXCEPTION 'Student case is unavailable' USING ERRCODE = '42501';
  END IF;
  -- Решать может тот, кому разрешено само действие этого вида.
  PERFORM platform_private.require_case_operator(p_organization_id, s.case_id, CASE s.kind
    WHEN 'document_review' THEN 'document.review' WHEN 'document_deadline' THEN 'document.manage'
    WHEN 'university' THEN 'application.manage' ELSE 'case.update.append' END);
  SELECT * INTO s FROM platform_private.agent_suggestions x WHERE x.id = p_suggestion_id FOR UPDATE;
  IF s.status = 'accepted' AND p_decision = 'accept' AND s.decided_by_membership_id = actor.membership_id
    AND s.accept_request_id = p_request_id THEN
    RETURN jsonb_build_object('suggestion_id', s.id, 'status', 'accepted', 'receipt', s.accept_receipt, 'replayed', TRUE);
  END IF;
  IF s.status <> 'pending' OR s.expires_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'agent_suggestion_not_pending' USING ERRCODE = '55000';
  END IF;
  IF p_decision = 'dismiss' THEN
    UPDATE platform_private.agent_suggestions x SET status = 'dismissed', decided_by_membership_id = actor.membership_id,
      decided_at = clock_timestamp(), dismiss_reason = v_reason WHERE x.id = s.id RETURNING * INTO s;
  ELSE
    IF NOT (platform_private.agent_proposal_detail(s) ->> 'current')::BOOLEAN THEN
      RAISE EXCEPTION 'agent_suggestion_stale' USING ERRCODE = '55000';
    END IF;
    IF s.kind = 'document_review' THEN
      -- Судим именно тот файл, что читал агент: если успели загрузить новый, команда проверки откажет.
      IF s.payload ->> 'decision' = 'approved' THEN
        v_receipt := platform.review_document_version(p_organization_id, (s.payload ->> 'version_id')::UUID, 'approved', NULL,
          p_request_id);
      ELSE
        v_receipt := platform.review_document_version_with_portal_notification_v1(p_organization_id,
          (s.payload ->> 'version_id')::UUID, 'correction_required', s.payload ->> 'remark', p_request_id);
      END IF;
    ELSIF s.kind = 'document_deadline' THEN
      FOR v_slot IN SELECT x.id FROM platform.document_slots x WHERE x.organization_id = p_organization_id
          AND x.student_case_id = s.case_id AND x.removed_at IS NULL AND x.status <> 'approved'
          AND x.id IN (SELECT e.value::UUID FROM jsonb_array_elements_text(s.payload -> 'slot_ids') e) ORDER BY x.id LOOP
        PERFORM platform.set_document_slot_deadline_v1(p_organization_id, v_slot, (s.payload ->> 'due_on')::DATE,
          md5(p_request_id::TEXT || v_slot::TEXT)::UUID);
        v_count := v_count + 1;
      END LOOP;
      v_receipt := jsonb_build_object('due_on', s.payload ->> 'due_on', 'slots', v_count);
    ELSIF s.kind = 'university' THEN
      v_receipt := platform.create_catalog_university_application(p_organization_id, s.case_id,
        (s.payload ->> 'institution_id')::UUID, s.payload ->> 'program_name', 'preparation', NULL, NULL, FALSE, NULL,
        s.payload ->> 'country', s.payload ->> 'degree', 0, p_request_id);
    ELSE
      v_receipt := platform.move_case_pipeline_v2(p_organization_id, s.case_id, s.payload ->> 'stage', FALSE, p_request_id,
        (s.payload ->> 'pipeline_version')::BIGINT);
    END IF;
    UPDATE platform_private.agent_suggestions x SET status = 'accepted', decided_by_membership_id = actor.membership_id,
      decided_at = clock_timestamp(), accept_request_id = p_request_id, accept_receipt = v_receipt WHERE x.id = s.id
    RETURNING * INTO s;
  END IF;
  PERFORM platform_private.ai_agent_audit(p_organization_id, actor.membership_id, s.agent_key, 'ai.agent.draft.decide',
    'student_case', s.case_id, jsonb_build_object('status', 'pending'),
    jsonb_build_object('agentKey', s.agent_key, 'kind', s.kind, 'decision', p_decision, 'status', s.status, 'suggestionId', s.id),
    'ИИ-агент: решение по предложению');
  RETURN jsonb_build_object('suggestion_id', s.id, 'status', s.status, 'receipt', v_receipt, 'replayed', FALSE);
END
$$;

-- ---------------------------------------------------------------------------
-- 5. Права и проверка в конце.
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION
  platform_private.ai_agent_case_visible(UUID, TEXT, UUID),
  platform_private.ai_agent_client_visible(UUID, TEXT, UUID),
  platform_private.ai_agent_client_only(UUID, TEXT, UUID),
  platform_private.ai_agent_lead_visible(UUID, TEXT, UUID),
  platform_private.ai_agent_conversation_visible(UUID, TEXT, UUID),
  platform_private.ai_agent_direction_denied(UUID, TEXT, JSONB),
  platform_private.agent_proposal_save(UUID, TEXT, TEXT, TEXT, TEXT, UUID, TEXT, TEXT, TEXT, DATE, JSONB),
  platform_private.agent_proposal_replay(UUID, JSONB, JSONB),
  platform_private.admissions_board_stages(TEXT),
  platform_private.agent_proposal_line(TEXT),
  platform_private.agent_proposal_case(UUID, UUID),
  platform_private.agent_proposal_detail(platform_private.agent_suggestions),
  platform.ai_agent_tool_propose_document_review_v1(UUID, TEXT, JSONB),
  platform.ai_agent_tool_propose_document_deadlines_v1(UUID, TEXT, JSONB),
  platform.ai_agent_tool_propose_university_v1(UUID, TEXT, JSONB),
  platform.ai_agent_tool_propose_stage_v1(UUID, TEXT, JSONB),
  platform.ai_agent_tool_get_case_anketa_v1(UUID, TEXT, JSONB),
  platform.set_document_slot_deadline_v1(UUID, UUID, DATE, UUID),
  platform.agent_case_proposals_v1(UUID, UUID),
  platform.agent_proposal_decide_v1(UUID, UUID, TEXT, TEXT, UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT EXECUTE ON FUNCTION
  platform.ai_agent_tool_propose_document_review_v1(UUID, TEXT, JSONB),
  platform.ai_agent_tool_propose_document_deadlines_v1(UUID, TEXT, JSONB),
  platform.ai_agent_tool_propose_university_v1(UUID, TEXT, JSONB),
  platform.ai_agent_tool_propose_stage_v1(UUID, TEXT, JSONB),
  platform.ai_agent_tool_get_case_anketa_v1(UUID, TEXT, JSONB)
  TO service_role;
GRANT EXECUTE ON FUNCTION
  platform.set_document_slot_deadline_v1(UUID, UUID, DATE, UUID),
  platform.agent_case_proposals_v1(UUID, UUID),
  platform.agent_proposal_decide_v1(UUID, UUID, TEXT, TEXT, UUID)
  TO authenticated;

COMMENT ON TABLE platform_private.agent_suggestions IS
  'Предложение агента сотруднику: следующий шаг, решение по документу, срок, вуз, этап. Принимает человек.';

DO $a513_verify$
DECLARE f REGPROCEDURE;
BEGIN
  IF (SELECT count(*) FROM platform_private.ai_agent_tool_schemas WHERE tool IN ('get_case_anketa', 'propose_document_review',
      'propose_document_deadlines', 'propose_university', 'propose_stage')) <> 5 THEN
    RAISE EXCEPTION 'a513_verify_schema' USING ERRCODE = '55000';
  END IF;
  FOREACH f IN ARRAY ARRAY[
    'platform.ai_agent_tool_propose_document_review_v1(uuid,text,jsonb)'::REGPROCEDURE,
    'platform.ai_agent_tool_propose_document_deadlines_v1(uuid,text,jsonb)'::REGPROCEDURE,
    'platform.ai_agent_tool_propose_university_v1(uuid,text,jsonb)'::REGPROCEDURE,
    'platform.ai_agent_tool_propose_stage_v1(uuid,text,jsonb)'::REGPROCEDURE,
    'platform.ai_agent_tool_get_case_anketa_v1(uuid,text,jsonb)'::REGPROCEDURE] LOOP
    IF NOT has_function_privilege('service_role', f::OID, 'EXECUTE') OR has_function_privilege('authenticated', f::OID, 'EXECUTE')
      OR has_function_privilege('anon', f::OID, 'EXECUTE') OR has_function_privilege('evo_ai_agent', f::OID, 'EXECUTE')
      OR (SELECT p.proconfig IS DISTINCT FROM ARRAY['search_path=""']::TEXT[] FROM pg_catalog.pg_proc p WHERE p.oid = f) THEN
      RAISE EXCEPTION 'a513_verify_tool: %', f USING ERRCODE = '55000';
    END IF;
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'platform.set_document_slot_deadline_v1(uuid,uuid,date,uuid)'::REGPROCEDURE,
    'platform.agent_case_proposals_v1(uuid,uuid)'::REGPROCEDURE,
    'platform.agent_proposal_decide_v1(uuid,uuid,text,text,uuid)'::REGPROCEDURE] LOOP
    IF NOT has_function_privilege('authenticated', f::OID, 'EXECUTE') OR has_function_privilege('anon', f::OID, 'EXECUTE')
      OR has_function_privilege('service_role', f::OID, 'EXECUTE') OR has_function_privilege('evo_ai_agent', f::OID, 'EXECUTE') THEN
      RAISE EXCEPTION 'a513_verify_staff: %', f USING ERRCODE = '55000';
    END IF;
  END LOOP;
  IF has_table_privilege('authenticated', 'platform_private.agent_suggestions', 'SELECT')
    OR has_table_privilege('service_role', 'platform_private.agent_suggestions', 'SELECT') THEN
    RAISE EXCEPTION 'a513_verify_table' USING ERRCODE = '55000';
  END IF;
END
$a513_verify$;

NOTIFY pgrst, 'reload schema';

COMMIT;
