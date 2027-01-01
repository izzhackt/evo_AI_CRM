-- «Отчёт ОЗО»: один сводный инструмент агента «Директор / Аналитик» по делам студентов (слова владельца 31.12.2026: «отчет
-- агент для ОЗО»). Прежние list_student_cases и get_case дают по одному делу, и отчёт по сотне дел собирать из них нельзя.
--
-- Что добавляется: platform.ai_agent_tool_admissions_report_v1(организация, агент, аргументы) -> JSONB и строка схемы
-- инструмента admissions_report. Функция только читает. Вызвать её может только служба (service_role) и только агент
-- «director»: куратор видит только своих студентов (решение владельца 28.12), сводка по всей компании ему не положена.
--
-- Определения те же, что на экранах CRM:
--   * активное дело — student_cases.state = 'active' (как «Студенты» и «Отделы»);
--   * этап — pipeline_stage (колонки «Воронки поступления»; подписи по доскам подставляет приложение);
--   * «нет следующего шага» — пустой next_action (245); «просрочено» — только открытая задача с прошедшим сроком (450);
--   * документы — пункты без removed_at (как «Студенты»): не загружен = required, на исправлении = correction_required
--     и rejected, ждёт проверки = submitted; неразобранный импорт — группа 400;
--   * портал открыт — дело в работе, portal_activated_at и привязанный пользователь; вход — auth.users.last_sign_in_at (410);
--   * действие сотрудника по делу — запись журнала platform.audit_events с автором-сотрудником по делу, его задачам,
--     заявкам, визе, документам, анкете и записям для студента; открытие и выгрузка файлов, деньги, переписка WhatsApp
--     и смена куратора не считаются. Отсутствие записи не значит, что работы не было: это «в CRM не записано».
--     Прибывшие (колонка «Прибыл») не считаются застрявшими; убранные с доски не стоят в колонках.
-- Отчёт только про записи CRM. Пустые поля возвращаются в data_gaps. Визы и выезд — по колонкам «Воронки поступления» и
-- документам группы «visa»: визовую карточку со статусами из продукта убрали 18.09, и визовые записи никто не пишет,
-- поэтому статусы из них не показываются. Срок паспорта — из анкеты («Паспорт действует до»).
-- Определения для агента и людей — три внутренних факта компании metric.admissions.* (страница «Факты»).
--
-- Запуск по событию клиента (заявка сайта, сообщение WhatsApp) отчёт не получает: общая проверка охвата
-- ai_agent_mcp_scope_check_v1 отказывает ему своим условием, и функция инструмента проверяет это сама.
--
-- Повтор отказывает admissions_report_already_applied (55000).
BEGIN;

DO $admissions_report_guard$
BEGIN
  IF to_regprocedure('platform_private.ai_agent_tool_begin(uuid,text,text,jsonb)') IS NULL
    OR to_regclass('platform_private.ai_agent_tool_schemas') IS NULL
    OR to_regprocedure('platform_private.ai_agent_member_name(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.is_import_unsorted_group(text)') IS NULL
    OR to_regprocedure('platform_private.study_country_from_text(text)') IS NULL
    OR to_regprocedure('platform_private.student_case_bound_auth_user(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.case_needs_reply(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.admissions_deadline_rows(uuid)') IS NULL
    OR to_regclass('platform.student_case_lifecycle_events') IS NULL
    OR to_regclass('platform.student_profile_fields') IS NULL
    OR to_regprocedure('platform_private.admissions_attention_flags(uuid)') IS NULL
    OR to_regclass('platform_private.company_facts') IS NULL
    OR to_regprocedure('platform.ai_agent_mcp_scope_check_v1(uuid,text,text,jsonb)') IS NULL
    OR to_regprocedure('platform.ai_agent_tool_sales_activity_v1(uuid,text,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'admissions_report_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform.ai_agent_tool_admissions_report_v1(uuid,text,jsonb)') IS NOT NULL
    OR EXISTS (SELECT 1 FROM platform_private.ai_agent_tool_schemas WHERE tool = 'admissions_report') THEN
    RAISE EXCEPTION 'admissions_report_already_applied' USING ERRCODE = '55000';
  END IF;
END
$admissions_report_guard$;

INSERT INTO platform_private.ai_agent_tool_schemas (tool, kind, audit, input_schema) VALUES
  ('admissions_report', 'read', 'none', $j${"type": "object", "properties": {"from": {"type": "string", "pattern": "^\\d{4}-\\d{2}-\\d{2}$", "description": "Period start, default 6 days before the end (YYYY-MM-DD)"}, "to": {"type": "string", "pattern": "^\\d{4}-\\d{2}-\\d{2}$", "description": "Period end, default today (YYYY-MM-DD)"}, "direction": {"type": "string", "enum": ["CN", "MY", "EUROPE", "AE", "TR"], "description": "Staff direction."}, "country": {"type": "string", "pattern": "^[A-Z]{2}$", "description": "Destination country code (CN, MY, AE, TR, IT, CZ, PL, AT, DE); narrower than direction."}, "curator_id": {"type": "string", "pattern": "^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", "description": "Curator staff id (membership)."}, "stale_days": {"type": "integer", "minimum": 3, "maximum": 90, "default": 14, "description": "A case is stuck after this many days without a recorded staff action."}, "deadline_days": {"type": "integer", "minimum": 1, "maximum": 60, "default": 14, "description": "Look-ahead window for deadlines, in days."}, "limit": {"type": "integer", "minimum": 1, "maximum": 15, "default": 10, "description": "Max rows per list."}}, "required": [], "additionalProperties": false}$j$::jsonb);

-- ---------------------------------------------------------------------------
-- a) Что считается действием сотрудника по делу.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.admissions_report_is_work(p_action TEXT)
RETURNS BOOLEAN LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = '' AS $$
  SELECT p_action !~ '\.(read|download|export)(\.|$)' AND p_action !~ '\.seed$'
    AND p_action !~ '^(finance|communication)\.'
    AND p_action !~ '^case\.(payment|tranche|cost|receipt|contract|sales|curator|direction|coverage)\.'
$$;

-- Действия сотрудников по названным делам: журнал платформы по делу, его задачам, заявкам, визе, документам, анкете и
-- записям для студента. Студент дела не сотрудник: его загрузки сюда не входят. p_start / p_end NULL — без границы.
CREATE FUNCTION platform_private.admissions_report_work(p_organization_id UUID, p_case_ids UUID[],
  p_start TIMESTAMPTZ, p_end TIMESTAMPTZ)
RETURNS TABLE (case_id UUID, actor_profile_id UUID, action TEXT, before_state JSONB, after_state JSONB, at TIMESTAMPTZ)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH cases AS (
    SELECT c.id AS cid, m.profile_id AS student_profile
    FROM platform.student_cases c
    LEFT JOIN platform.organization_memberships m ON m.organization_id = c.organization_id AND m.id = c.student_membership_id
    WHERE c.organization_id = p_organization_id AND c.id = ANY (p_case_ids)
  ), res AS (
    SELECT k.cid, k.student_profile, 'student_case'::TEXT AS rtype, k.cid AS rid FROM cases k
    UNION ALL
    SELECT k.cid, k.student_profile, 'case_task', t.id FROM cases k
    JOIN platform.case_tasks t ON t.organization_id = p_organization_id AND t.student_case_id = k.cid
    UNION ALL
    SELECT k.cid, k.student_profile, 'university_application', u.id FROM cases k
    JOIN platform.university_applications u ON u.organization_id = p_organization_id AND u.student_case_id = k.cid
    UNION ALL
    SELECT k.cid, k.student_profile, 'visa_case', v.id FROM cases k
    JOIN platform.visa_cases v ON v.organization_id = p_organization_id AND v.student_case_id = k.cid
    UNION ALL
    SELECT k.cid, k.student_profile, 'document_slot', s.id FROM cases k
    JOIN platform.document_slots s ON s.organization_id = p_organization_id AND s.student_case_id = k.cid
    UNION ALL
    SELECT k.cid, k.student_profile, 'document_version', dv.id FROM cases k
    JOIN platform.document_versions dv ON dv.organization_id = p_organization_id AND dv.student_case_id = k.cid
    UNION ALL
    SELECT k.cid, k.student_profile, 'student_profile', sp.id FROM cases k
    JOIN platform.student_profiles sp ON sp.organization_id = p_organization_id AND sp.student_case_id = k.cid
    UNION ALL
    SELECT k.cid, k.student_profile, 'student_case_update', su.id FROM cases k
    JOIN platform.student_case_updates su ON su.organization_id = p_organization_id AND su.student_case_id = k.cid
  )
  SELECT r.cid, e.actor_profile_id, e.action, e.before_state, e.after_state, e.created_at
  FROM res r
  JOIN platform.audit_events e ON e.organization_id = p_organization_id AND e.resource_id = r.rid AND e.resource_type = r.rtype
  WHERE e.actor_kind = 'user' AND e.actor_profile_id IS DISTINCT FROM r.student_profile
    AND platform_private.admissions_report_is_work(e.action)
    AND (p_start IS NULL OR e.created_at >= p_start) AND (p_end IS NULL OR e.created_at < p_end)
$$;

-- ---------------------------------------------------------------------------
-- b) Факты по каждому делу.
-- ---------------------------------------------------------------------------
CREATE TYPE platform_private.admissions_report_case AS (
  case_id UUID, student_name TEXT, direction TEXT, country TEXT, stage TEXT, hidden BOOLEAN, curator_id UUID,
  has_next_step BOOLEAN, started_on DATE, stage_since DATE, stage_since_known BOOLEAN, last_work_on DATE,
  docs_total INTEGER, docs_missing INTEGER, docs_correction INTEGER, docs_waiting INTEGER, docs_unsorted INTEGER,
  docs_approved INTEGER, oldest_waiting_on DATE, overdue_tasks INTEGER, needs_reply BOOLEAN, portal_open BOOLEAN,
  portal_opened_on DATE, last_sign_in TIMESTAMPTZ, oldest_returned_on DATE, visa_docs_total INTEGER,
  visa_docs_missing INTEGER, visa_docs_correction INTEGER, visa_docs_waiting INTEGER,
  passport_expires_on DATE, passport_confirmed BOOLEAN
);

-- Дата из анкеты — текст «ГГГГ-ММ-ДД» (160). Всё, что не дата, читается как «не указана» и не роняет отчёт.
CREATE FUNCTION platform_private.admissions_report_date(p_value TEXT)
RETURNS DATE LANGUAGE plpgsql STABLE SET search_path = '' AS $$
BEGIN
  IF p_value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
    RETURN NULL;
  END IF;
  RETURN p_value::DATE;
EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
  RETURN NULL;
END
$$;

-- plpgsql, а не sql: тело читает auth.users.last_sign_in_at, а заглушка auth одноразовой цепочки миграций в CI такой
-- колонки не имеет, и проверка тела sql-функции при создании там падала бы (так же сделано в 388 и 410).
CREATE FUNCTION platform_private.admissions_report_cases(p_organization_id UUID, p_case_ids UUID[], p_today DATE)
RETURNS SETOF platform_private.admissions_report_case
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  RETURN QUERY
  WITH cases AS MATERIALIZED (
    SELECT c.* FROM platform.student_cases c WHERE c.organization_id = p_organization_id AND c.id = ANY (p_case_ids)
  ), work AS (
    SELECT w.case_id, max(w.at) AS at
    FROM platform_private.admissions_report_work(p_organization_id, p_case_ids, NULL, NULL) w GROUP BY w.case_id
  ), moves AS (
    SELECT c.id AS case_id, max(e.created_at) AS at
    FROM cases c
    JOIN platform.audit_events e ON e.organization_id = p_organization_id AND e.resource_id = c.id
      AND e.resource_type = 'student_case' AND e.action = 'case.pipeline.move'
      AND e.after_state ->> 'pipeline_stage' = c.pipeline_stage
      AND (e.before_state ->> 'pipeline_stage') IS DISTINCT FROM c.pipeline_stage
    GROUP BY c.id
  ), docs AS (
    SELECT s.student_case_id AS case_id,
      count(*) AS total,
      count(*) FILTER (WHERE s.status = 'required') AS missing,
      count(*) FILTER (WHERE s.status IN ('correction_required', 'rejected')) AS correction,
      count(*) FILTER (WHERE s.status = 'submitted') AS waiting,
      count(*) FILTER (WHERE s.status = 'submitted' AND platform_private.is_import_unsorted_group(s.group_label)) AS unsorted,
      count(*) FILTER (WHERE s.status = 'approved') AS approved,
      min(v.created_at) FILTER (WHERE s.status = 'submitted') AS oldest_waiting,
      min(back.at) AS oldest_returned,
      count(*) FILTER (WHERE s.group_code = 'visa') AS visa_total,
      count(*) FILTER (WHERE s.group_code = 'visa' AND s.status = 'required') AS visa_missing,
      count(*) FILTER (WHERE s.group_code = 'visa' AND s.status IN ('correction_required', 'rejected')) AS visa_correction,
      count(*) FILTER (WHERE s.group_code = 'visa' AND s.status = 'submitted') AS visa_waiting
    FROM platform.document_slots s
    LEFT JOIN platform.document_versions v ON v.organization_id = s.organization_id AND v.id = s.current_version_id
    -- Когда пункт вернули на исправление (только для тех, что сейчас на исправлении).
    LEFT JOIN LATERAL (SELECT max(r.created_at) AS at FROM platform.document_reviews r
      WHERE r.organization_id = s.organization_id AND r.document_slot_id = s.id
        AND r.decision IN ('correction_required', 'rejected') AND s.status IN ('correction_required', 'rejected')) back ON TRUE
    WHERE s.organization_id = p_organization_id AND s.student_case_id = ANY (p_case_ids) AND s.removed_at IS NULL
    GROUP BY s.student_case_id
  ), overdue AS (
    SELECT t.student_case_id AS case_id, count(*) AS n
    FROM platform.case_tasks t
    WHERE t.organization_id = p_organization_id AND t.student_case_id = ANY (p_case_ids)
      AND t.status IN ('open', 'in_progress', 'blocked')
      AND ((t.due_at IS NOT NULL AND t.due_at < statement_timestamp()) OR (t.due_on IS NOT NULL AND t.due_on < p_today))
    GROUP BY t.student_case_id
  ), passport AS (
    -- «Паспорт действует до» из анкеты: это поле заполняют сотрудники.
    SELECT DISTINCT ON (pf.student_case_id) pf.student_case_id AS case_id,
      platform_private.admissions_report_date(pf.value) AS expires_on, pf.review_state = 'confirmed' AS confirmed
    FROM platform.student_profile_fields pf
    WHERE pf.organization_id = p_organization_id AND pf.student_case_id = ANY (p_case_ids)
      AND pf.field_key = 'passport_expiry_date'
    ORDER BY pf.student_case_id, pf.updated_at DESC, pf.student_profile_id
  ), portal AS (
    SELECT c.id AS case_id, platform_private.student_case_bound_auth_user(c.organization_id, c.id) AS auth_user_id
    FROM cases c
  )
  SELECT c.id, c.student_display_name, c.admissions_direction,
    platform_private.study_country_from_text(c.target_country), c.pipeline_stage, c.pipeline_hidden_at IS NOT NULL,
    c.current_curator_membership_id, NULLIF(btrim(c.next_action), '') IS NOT NULL,
    (COALESCE(c.handoff_at, c.created_at) AT TIME ZONE 'Asia/Bishkek')::DATE,
    (COALESCE(m.at, c.handoff_at, c.created_at) AT TIME ZONE 'Asia/Bishkek')::DATE, m.at IS NOT NULL,
    (w.at AT TIME ZONE 'Asia/Bishkek')::DATE,
    COALESCE(d.total, 0)::INTEGER, COALESCE(d.missing, 0)::INTEGER, COALESCE(d.correction, 0)::INTEGER,
    COALESCE(d.waiting, 0)::INTEGER, COALESCE(d.unsorted, 0)::INTEGER, COALESCE(d.approved, 0)::INTEGER,
    (d.oldest_waiting AT TIME ZONE 'Asia/Bishkek')::DATE, COALESCE(o.n, 0)::INTEGER,
    platform_private.case_needs_reply(c.organization_id, c.id),
    c.state = 'active' AND c.portal_activated_at IS NOT NULL AND p.auth_user_id IS NOT NULL,
    (c.portal_activated_at AT TIME ZONE 'Asia/Bishkek')::DATE,
    (SELECT u.last_sign_in_at FROM auth.users u WHERE u.id = p.auth_user_id),
    (d.oldest_returned AT TIME ZONE 'Asia/Bishkek')::DATE, COALESCE(d.visa_total, 0)::INTEGER,
    COALESCE(d.visa_missing, 0)::INTEGER, COALESCE(d.visa_correction, 0)::INTEGER, COALESCE(d.visa_waiting, 0)::INTEGER,
    pp.expires_on, COALESCE(pp.confirmed, FALSE)
  FROM cases c
  LEFT JOIN work w ON w.case_id = c.id
  LEFT JOIN moves m ON m.case_id = c.id
  LEFT JOIN docs d ON d.case_id = c.id
  LEFT JOIN overdue o ON o.case_id = c.id
  LEFT JOIN passport pp ON pp.case_id = c.id
  LEFT JOIN portal p ON p.case_id = c.id;
END
$$;

-- ---------------------------------------------------------------------------
-- c) Что произошло за период по названным делам (любого состояния).
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.admissions_report_movement(p_organization_id UUID, p_case_ids UUID[],
  p_start TIMESTAMPTZ, p_end TIMESTAMPTZ)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH cases AS MATERIALIZED (
    SELECT c.id, c.student_membership_id,
      CASE WHEN c.state <> 'pending' THEN COALESCE(c.handoff_at, c.created_at) END AS started_at
    FROM platform.student_cases c WHERE c.organization_id = p_organization_id AND c.id = ANY (p_case_ids)
  ), work AS MATERIALIZED (
    SELECT * FROM platform_private.admissions_report_work(p_organization_id, p_case_ids, p_start, p_end)
  ), moves AS (
    SELECT w.case_id, w.after_state ->> 'pipeline_stage' AS stage FROM work w
    WHERE w.action = 'case.pipeline.move'
      AND (w.before_state ->> 'pipeline_stage') IS DISTINCT FROM (w.after_state ->> 'pipeline_stage')
  ), closed AS (
    -- Исход закрытия — запись журнала этого события (как колонка «Успешно завершённые», 463).
    SELECT DISTINCT ON (e.student_case_id) e.student_case_id, a.after_state ->> 'outcome' AS outcome
    FROM platform.student_case_lifecycle_events e
    LEFT JOIN platform.audit_events a ON a.request_id = e.request_id AND a.action = 'case.lifecycle.change'
      AND a.resource_type = 'student_case' AND a.resource_id = e.student_case_id
    WHERE e.organization_id = p_organization_id AND e.student_case_id = ANY (p_case_ids) AND e.event_type = 'closed'
      AND e.created_at >= p_start AND e.created_at < p_end
    ORDER BY e.student_case_id, e.created_at DESC, e.id DESC
  ), versions AS (
    SELECT v.student_case_id, COALESCE(v.submitted_by_membership_id = c.student_membership_id, FALSE) AS by_student
    FROM platform.document_versions v JOIN cases c ON c.id = v.student_case_id
    WHERE v.organization_id = p_organization_id AND v.created_at >= p_start AND v.created_at < p_end
  ), reviews AS (
    SELECT r.decision::TEXT AS decision FROM platform.document_reviews r
    WHERE r.organization_id = p_organization_id AND r.student_case_id = ANY (p_case_ids)
      AND r.created_at >= p_start AND r.created_at < p_end
  ), app_events AS (
    SELECT e.application_id, e.new_status::TEXT AS status FROM platform.university_application_events e
    WHERE e.organization_id = p_organization_id AND e.student_case_id = ANY (p_case_ids)
      AND e.created_at >= p_start AND e.created_at < p_end
  )
  SELECT jsonb_build_object(
    'new_cases', (SELECT count(*) FROM cases c WHERE c.started_at >= p_start AND c.started_at < p_end),
    'closed', (SELECT count(*) FROM closed),
    'closed_by_outcome', (SELECT COALESCE(jsonb_object_agg(x.outcome, x.n), '{}'::JSONB)
      FROM (SELECT COALESCE(k.outcome, 'unknown') AS outcome, count(*) AS n FROM closed k GROUP BY 1) x),
    'stage_moves', (SELECT count(*) FROM moves),
    'cases_moved', (SELECT count(DISTINCT m.case_id) FROM moves m),
    'moved_to_visa', (SELECT count(DISTINCT m.case_id) FROM moves m WHERE m.stage = 'visa'),
    'moved_to_predeparture', (SELECT count(DISTINCT m.case_id) FROM moves m WHERE m.stage = 'predeparture'),
    'moved_to_arrived', (SELECT count(DISTINCT m.case_id) FROM moves m WHERE m.stage = 'arrived'),
    'files_from_students', (SELECT count(*) FROM versions v WHERE v.by_student),
    'students_who_uploaded', (SELECT count(DISTINCT v.student_case_id) FROM versions v WHERE v.by_student),
    'files_from_staff', (SELECT count(*) FROM versions v WHERE NOT v.by_student),
    'documents_approved', (SELECT count(*) FROM reviews r WHERE r.decision = 'approved'),
    'documents_returned', (SELECT count(*) FROM reviews r WHERE r.decision IN ('correction_required', 'rejected')),
    'tasks_done', (SELECT count(*) FROM platform.case_task_events t WHERE t.organization_id = p_organization_id
      AND t.student_case_id = ANY (p_case_ids) AND t.new_status = 'done' AND t.previous_status IS DISTINCT FROM 'done'
      AND t.created_at >= p_start AND t.created_at < p_end),
    'applications_submitted', (SELECT count(DISTINCT e.application_id) FROM app_events e WHERE e.status = 'submitted'),
    'offers', (SELECT count(DISTINCT e.application_id) FROM app_events e WHERE e.status = 'offer'),
    'university_rejections', (SELECT count(DISTINCT e.application_id) FROM app_events e WHERE e.status = 'rejected'),
    'notes', (SELECT count(*) FROM platform.case_notes n WHERE n.organization_id = p_organization_id
      AND n.student_case_id = ANY (p_case_ids) AND n.created_at >= p_start AND n.created_at < p_end),
    'portal_messages_from_students', (SELECT count(*) FROM platform.case_chat_messages m JOIN cases c ON c.id = m.student_case_id
      WHERE m.organization_id = p_organization_id AND m.author_membership_id = c.student_membership_id
        AND m.created_at >= p_start AND m.created_at < p_end),
    'portal_messages_from_staff', (SELECT count(*) FROM platform.case_chat_messages m JOIN cases c ON c.id = m.student_case_id
      WHERE m.organization_id = p_organization_id AND m.author_membership_id IS DISTINCT FROM c.student_membership_id
        AND m.created_at >= p_start AND m.created_at < p_end),
    'staff_actions', (SELECT count(*) FROM work),
    'cases_with_staff_actions', (SELECT count(DISTINCT w.case_id) FROM work w))
$$;

-- ---------------------------------------------------------------------------
-- d) Инструмент.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.ai_agent_tool_admissions_report_v1(p_organization_id UUID, p_agent_key TEXT, p_args JSONB)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  a platform_private.ai_agents;
  v_today DATE := (clock_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE;
  v_from DATE; v_to DATE; v_start TIMESTAMPTZ; v_end TIMESTAMPTZ; v_prev_start TIMESTAMPTZ;
  v_direction TEXT; v_country TEXT; v_curator UUID;
  v_stale INTEGER; v_deadline_days INTEGER; v_limit INTEGER;
  v_all UUID[]; v_active UUID[]; v_pending INTEGER; v_pending_total INTEGER;
  v_facts platform_private.admissions_report_case[];
  v_deadlines JSONB; v_applications JSONB; v_curators JSONB; v_result JSONB;
BEGIN
  a := platform_private.ai_agent_tool_begin(p_organization_id, p_agent_key, 'admissions_report', p_args);
  -- Права в базе: сводка по всей компании только у «Директора».
  IF a.key <> 'director' THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  -- Охват запуска по событию (420): пока открыт запуск по заявке сайта или сообщению клиента, сводки по всем делам нет.
  -- Запуск по такому событию можно включить и «Директору» в настройках.
  IF EXISTS (SELECT 1 FROM platform_private.ai_agent_runs x
      WHERE x.organization_id = p_organization_id AND x.agent_key = a.key AND x.status IN ('starting', 'running')
        AND x.started_at > clock_timestamp() - INTERVAL '1 hour' AND x.trigger_kind IN ('website_lead', 'whatsapp_inbound')) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  BEGIN
    v_to := LEAST(COALESCE((p_args ->> 'to')::DATE, v_today), v_today);
    v_from := COALESCE((p_args ->> 'from')::DATE, v_to - 6);
  EXCEPTION WHEN data_exception THEN
    RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023';
  END;
  IF v_from > v_to OR v_to - v_from > 92 OR v_from < DATE '2020-01-01' THEN
    RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023';
  END IF;
  v_start := v_from::TIMESTAMP AT TIME ZONE 'Asia/Bishkek';
  v_end := (v_to + 1)::TIMESTAMP AT TIME ZONE 'Asia/Bishkek';
  -- Предыдущий период той же длины, чтобы сравнивать.
  v_prev_start := (v_from - (v_to - v_from + 1))::TIMESTAMP AT TIME ZONE 'Asia/Bishkek';
  v_direction := p_args ->> 'direction';
  v_country := p_args ->> 'country';
  v_curator := (p_args ->> 'curator_id')::UUID;
  v_stale := COALESCE((p_args ->> 'stale_days')::INTEGER, 14);
  v_deadline_days := COALESCE((p_args ->> 'deadline_days')::INTEGER, 14);
  v_limit := COALESCE((p_args ->> 'limit')::INTEGER, 10);

  -- У дела в работе куратор есть всегда (ограничение student_cases_state_shape_check, 088 и 180), у ждущего передачи — никогда.
  -- «Ждут передачи» — те, кого CRM отмечает «нужен куратор» (450): есть продажа или это прямо добавленный студент.
  -- Прочие дела в статусе «ожидает» (например, самостоятельная регистрация без продажи) считаются отдельно.
  SELECT COALESCE(array_agg(c.id), '{}'),
    COALESCE(array_agg(c.id) FILTER (WHERE c.state = 'active'), '{}'),
    count(*) FILTER (WHERE CASE WHEN c.state = 'pending'
      THEN 'needs_curator' = ANY (platform_private.admissions_attention_flags(c.id)) ELSE FALSE END),
    count(*) FILTER (WHERE c.state = 'pending')
  INTO v_all, v_active, v_pending, v_pending_total
  FROM platform.student_cases c
  WHERE c.organization_id = p_organization_id
    AND (v_direction IS NULL OR c.admissions_direction = v_direction)
    AND (v_country IS NULL OR platform_private.study_country_from_text(c.target_country) = v_country)
    AND (v_curator IS NULL OR c.current_curator_membership_id = v_curator);

  SELECT COALESCE(array_agg(f), '{}') INTO v_facts
  FROM platform_private.admissions_report_cases(p_organization_id, v_active, v_today) AS f;

  -- Сроки: открытые задачи дела, сроки документов и сроки заявок и виз.
  WITH f AS (SELECT * FROM unnest(v_facts)), items AS (
    -- Задачи «сторожа сроков» (450) повторяют срок документа, заявки или платежа: сам срок берём ниже.
    SELECT 'task'::TEXT AS kind, t.student_case_id AS case_id,
      COALESCE(t.due_on, (t.due_at AT TIME ZONE 'Asia/Bishkek')::DATE) AS due, left(t.title, 120) AS title,
      COALESCE(t.due_at < statement_timestamp() OR t.due_on < v_today, FALSE) AS past, NULL::TEXT AS source
    FROM platform.case_tasks t
    WHERE t.organization_id = p_organization_id AND t.student_case_id = ANY (v_active) AND t.task_type <> 'deadline_watch'
      AND t.status IN ('open', 'in_progress', 'blocked') AND (t.due_on IS NOT NULL OR t.due_at IS NOT NULL)
    UNION ALL
    SELECT 'document', s.student_case_id, (s.deadline AT TIME ZONE 'Asia/Bishkek')::DATE,
      left(COALESCE(s.display_label, r.label), 120), (s.deadline AT TIME ZONE 'Asia/Bishkek')::DATE < v_today, NULL
    FROM platform.document_slots s
    LEFT JOIN platform.document_requirements r ON r.organization_id = s.organization_id AND r.id = s.requirement_id
    WHERE s.organization_id = p_organization_id AND s.student_case_id = ANY (v_active) AND s.removed_at IS NULL
      AND (r.id IS NULL OR r.status = 'active') AND s.status <> 'approved' AND s.deadline IS NOT NULL
    UNION ALL
    -- У сроков действия паспорта и визы вместо названия стоит общая подпись: вид строки уже говорит, что кончается.
    SELECT d.deadline_kind, d.student_case_id, d.deadline,
      CASE WHEN d.deadline_kind IN ('passport_expiry', 'visa_expiry', 'eval_expiry', 'entry_visa_expiry') THEN NULL
        ELSE left(d.university_name, 120) END, d.deadline < v_today,
      CASE WHEN d.source_key LIKE 'visa:%' THEN 'visa_record' END
    FROM platform_private.admissions_deadline_rows(NULL) d WHERE d.student_case_id = ANY (v_active)
      -- Паспорт из анкеты главнее старой визовой записи.
      AND NOT (d.deadline_kind = 'passport_expiry'
        AND EXISTS (SELECT 1 FROM f p WHERE p.case_id = d.student_case_id AND p.passport_expires_on IS NOT NULL))
    UNION ALL
    SELECT 'passport_expiry', f.case_id, f.passport_expires_on, NULL, f.passport_expires_on < v_today,
      CASE WHEN f.passport_confirmed THEN 'anketa' ELSE 'anketa_unconfirmed' END
    FROM f WHERE f.passport_expires_on IS NOT NULL
  ), named AS (
    -- validity — сроки действия паспорта и визы: их меняют неделями, это не рабочий срок дела.
    SELECT i.*, f.student_name, f.direction, f.country,
      platform_private.ai_agent_member_name(p_organization_id, f.curator_id) AS curator_name,
      i.kind IN ('passport_expiry', 'visa_expiry', 'eval_expiry', 'entry_visa_expiry') AS validity
    FROM items i JOIN f ON f.case_id = i.case_id
  )
  SELECT jsonb_build_object(
    'window_days', v_deadline_days,
    'overdue', (SELECT count(*) FROM named n WHERE n.past AND NOT n.validity),
    'due_today', (SELECT count(*) FROM named n WHERE NOT n.validity AND NOT n.past AND n.due = v_today),
    'upcoming', (SELECT count(*) FROM named n WHERE NOT n.validity AND NOT n.past AND n.due > v_today
      AND n.due <= v_today + v_deadline_days),
    'overdue_items', (SELECT COALESCE(jsonb_agg(jsonb_build_object('kind', x.kind, 'due_on', x.due, 'days_overdue', v_today - x.due,
        'case_id', x.case_id, 'student_name', x.student_name, 'curator_name', x.curator_name, 'direction', x.direction,
        'country', x.country, 'title', x.title) ORDER BY x.due, x.case_id), '[]'::JSONB)
      FROM (SELECT * FROM named n WHERE n.past AND NOT n.validity ORDER BY n.due, n.case_id LIMIT v_limit) x),
    'upcoming_items', (SELECT COALESCE(jsonb_agg(jsonb_build_object('kind', x.kind, 'due_on', x.due, 'days_left', x.due - v_today,
        'case_id', x.case_id, 'student_name', x.student_name, 'curator_name', x.curator_name, 'direction', x.direction,
        'country', x.country, 'title', x.title) ORDER BY x.due, x.case_id), '[]'::JSONB)
      FROM (SELECT * FROM named n WHERE NOT n.validity AND NOT n.past AND n.due >= v_today
        AND n.due <= v_today + v_deadline_days ORDER BY n.due, n.case_id LIMIT v_limit) x),
    -- Сроки действия паспорта и визы — отдельно: кончившиеся (passports_expired) и кончающиеся в ближайшие 90 дней (expiring), в
    -- списке оба вида, кончившиеся первыми. В «просрочено» и ближайшие рабочие сроки они не входят.
    'passport_window_days', 90,
    'passports_expiring', (SELECT count(*) FROM named n WHERE n.validity AND n.due >= v_today AND n.due <= v_today + 90),
    'passports_expired', (SELECT count(*) FROM named n WHERE n.validity AND n.due < v_today),
    'passport_items', (SELECT COALESCE(jsonb_agg(jsonb_build_object('kind', x.kind, 'due_on', x.due, 'days_left', x.due - v_today,
        'case_id', x.case_id, 'student_name', x.student_name, 'curator_name', x.curator_name, 'direction', x.direction,
        'country', x.country, 'source', x.source)
        ORDER BY (x.due < v_today) DESC, abs(x.due - v_today), x.case_id, x.kind), '[]'::JSONB)
      FROM (SELECT * FROM named n WHERE n.validity AND n.due <= v_today + 90
        ORDER BY (n.due < v_today) DESC, abs(n.due - v_today), n.case_id, n.kind LIMIT v_limit) x),
    'cases_without_any_deadline', (SELECT count(*) FROM f WHERE NOT EXISTS (SELECT 1 FROM items i WHERE i.case_id = f.case_id
      AND i.kind NOT IN ('passport_expiry', 'visa_expiry', 'eval_expiry', 'entry_visa_expiry'))))
  INTO v_deadlines;

  -- Заявки в университеты: состояние сейчас и ответы за период.
  WITH f AS (SELECT * FROM unnest(v_facts)), apps AS (
    SELECT u.*, (SELECT max(e.created_at) FROM platform.university_application_events e
      WHERE e.organization_id = u.organization_id AND e.application_id = u.id AND e.new_status = 'submitted') AS submitted_at
    FROM platform.university_applications u
    WHERE u.organization_id = p_organization_id AND u.student_case_id = ANY (v_active)
  ), answers AS (
    SELECT e.student_case_id, e.new_status::TEXT AS result, (e.created_at AT TIME ZONE 'Asia/Bishkek')::DATE AS on_day,
      u.institution_name, e.created_at
    FROM platform.university_application_events e
    JOIN platform.university_applications u ON u.organization_id = e.organization_id AND u.id = e.application_id
    WHERE e.organization_id = p_organization_id AND e.student_case_id = ANY (v_all)
      AND e.new_status IN ('offer', 'rejected', 'enrolled') AND e.created_at >= v_start AND e.created_at < v_end
  )
  SELECT jsonb_build_object(
    'cases_with_application', (SELECT count(DISTINCT x.student_case_id) FROM apps x),
    'by_status', (SELECT COALESCE(jsonb_object_agg(x.status, x.n), '{}'::JSONB)
      FROM (SELECT y.status::TEXT AS status, count(*) AS n FROM apps y GROUP BY 1) x),
    'waiting_answer', (SELECT count(*) FROM apps x WHERE x.status IN ('submitted', 'under_review')),
    'waiting_items', (SELECT COALESCE(jsonb_agg(jsonb_build_object('case_id', x.student_case_id, 'student_name', f.student_name,
        'curator_name', platform_private.ai_agent_member_name(p_organization_id, f.curator_id), 'direction', f.direction,
        'country', f.country, 'institution', left(x.institution_name, 120),
        'program', left(x.program_name, 120), 'days_since_submitted', v_today - (x.submitted_at AT TIME ZONE 'Asia/Bishkek')::DATE)
        ORDER BY x.submitted_at NULLS LAST, x.id), '[]'::JSONB)
      FROM (SELECT * FROM apps y WHERE y.status IN ('submitted', 'under_review') ORDER BY y.submitted_at NULLS LAST, y.id LIMIT v_limit) x
      JOIN f ON f.case_id = x.student_case_id),
    'answers_in_period', (SELECT COALESCE(jsonb_agg(jsonb_build_object('case_id', x.student_case_id, 'student_name', c.student_display_name,
        'direction', c.admissions_direction, 'country', platform_private.study_country_from_text(c.target_country),
        'institution', left(x.institution_name, 120), 'result', x.result, 'on', x.on_day) ORDER BY x.created_at DESC), '[]'::JSONB)
      FROM (SELECT * FROM answers ORDER BY created_at DESC LIMIT v_limit) x
      JOIN platform.student_cases c ON c.organization_id = p_organization_id AND c.id = x.student_case_id),
    'answers_total', (SELECT count(*) FROM answers),
    'late_stage_without_application', (SELECT count(*) FROM f
      WHERE f.stage IN ('awaiting_decision', 'confirmed', 'scholarship', 'ddv', 'visa', 'insurance', 'predeparture', 'arrived')
        AND NOT EXISTS (SELECT 1 FROM apps x WHERE x.student_case_id = f.case_id
          AND x.status IN ('submitted', 'under_review', 'offer', 'rejected', 'enrolled'))))
  INTO v_applications;

  -- Кураторы: нагрузка по активным делам и что записано в CRM за период.
  WITH f AS (SELECT * FROM unnest(v_facts)),
  period_work AS MATERIALIZED (
    SELECT * FROM platform_private.admissions_report_work(p_organization_id, v_all, v_start, v_end)
  ), previous_work AS MATERIALIZED (
    SELECT * FROM platform_private.admissions_report_work(p_organization_id, v_all, v_prev_start, v_start)
  ), last_by_actor AS (
    SELECT w.actor_profile_id, max(w.at) AS at
    FROM platform_private.admissions_report_work(p_organization_id, v_all, NULL, NULL) w GROUP BY w.actor_profile_id
  ), k AS (
    SELECT f.curator_id AS id, m.profile_id FROM f
    JOIN platform.organization_memberships m ON m.organization_id = p_organization_id AND m.id = f.curator_id
    GROUP BY f.curator_id, m.profile_id
  )
  SELECT COALESCE(jsonb_agg(row_json ORDER BY cases DESC, curator_name, curator_id), '[]'::JSONB) INTO v_curators
  FROM (
    SELECT k.id AS curator_id, platform_private.ai_agent_member_name(p_organization_id, k.id) AS curator_name,
      (SELECT count(*) FROM f WHERE f.curator_id = k.id) AS cases,
      jsonb_build_object('curator_id', k.id, 'name', platform_private.ai_agent_member_name(p_organization_id, k.id),
        'cases', (SELECT count(*) FROM f WHERE f.curator_id = k.id),
        'by_direction', (SELECT COALESCE(jsonb_object_agg(x.direction, x.n), '{}'::JSONB)
          FROM (SELECT COALESCE(f.direction, 'unknown') AS direction, count(*) AS n FROM f WHERE f.curator_id = k.id GROUP BY 1) x),
        'stale', (SELECT count(*) FROM f WHERE f.curator_id = k.id AND f.stage IS DISTINCT FROM 'arrived'
          AND v_today - GREATEST(f.last_work_on, f.started_on) >= v_stale),
        'without_next_step', (SELECT count(*) FROM f WHERE f.curator_id = k.id AND NOT f.has_next_step),
        'overdue_tasks', (SELECT count(*) FROM platform.case_tasks t WHERE t.organization_id = p_organization_id
          AND t.assignee_membership_id = k.id AND t.status IN ('open', 'in_progress', 'blocked')
          AND ((v_direction IS NULL AND v_country IS NULL) OR t.student_case_id = ANY (v_all))
          AND ((t.due_at IS NOT NULL AND t.due_at < statement_timestamp()) OR (t.due_on IS NOT NULL AND t.due_on < v_today))),
        'cases_with_overdue_tasks', (SELECT count(*) FROM f WHERE f.curator_id = k.id AND f.overdue_tasks > 0),
        -- Убранные с доски дела в колонке не стоят: их нет ни здесь, ни в by_stage.
        'in_stage_30_days_or_more', (SELECT count(*) FROM f WHERE f.curator_id = k.id AND f.stage IS DISTINCT FROM 'arrived'
          AND NOT f.hidden AND v_today - f.stage_since >= 30),
        'documents_waiting_review', (SELECT COALESCE(sum(f.docs_waiting), 0) FROM f WHERE f.curator_id = k.id),
        'documents_on_correction', (SELECT COALESCE(sum(f.docs_correction), 0) FROM f WHERE f.curator_id = k.id),
        'documents_missing', (SELECT COALESCE(sum(f.docs_missing), 0) FROM f WHERE f.curator_id = k.id),
        'cases_without_document_list', (SELECT count(*) FROM f WHERE f.curator_id = k.id AND f.docs_total = 0),
        'portal_never_signed_in', (SELECT count(*) FROM f WHERE f.curator_id = k.id AND f.portal_open AND f.last_sign_in IS NULL),
        'own_actions_in_period', (SELECT count(*) FROM period_work w WHERE w.actor_profile_id = k.profile_id),
        'own_cases_touched_in_period', (SELECT count(DISTINCT w.case_id) FROM period_work w JOIN f ON f.case_id = w.case_id
          WHERE f.curator_id = k.id AND w.actor_profile_id = k.profile_id),
        'others_actions_on_own_cases_in_period', (SELECT count(*) FROM period_work w JOIN f ON f.case_id = w.case_id
          WHERE f.curator_id = k.id AND w.actor_profile_id IS DISTINCT FROM k.profile_id),
        'documents_reviewed_in_period', (SELECT count(*) FROM platform.document_reviews r WHERE r.organization_id = p_organization_id
          AND r.reviewer_membership_id = k.id AND r.student_case_id = ANY (v_all) AND r.created_at >= v_start AND r.created_at < v_end),
        'tasks_done_in_period', (SELECT count(*) FROM platform.case_task_events t WHERE t.organization_id = p_organization_id
          AND t.actor_membership_id = k.id AND t.student_case_id = ANY (v_all) AND t.new_status = 'done'
          AND t.previous_status IS DISTINCT FROM 'done' AND t.created_at >= v_start AND t.created_at < v_end),
        'stage_moves_in_period', (SELECT count(*) FROM period_work w WHERE w.actor_profile_id = k.profile_id
          AND w.action = 'case.pipeline.move' AND (w.before_state ->> 'pipeline_stage') IS DISTINCT FROM (w.after_state ->> 'pipeline_stage')),
        -- Те же числа за прошлый период той же длины: «отстаёт» видно по движению, а не только по состоянию.
        'previous_period_own_actions', (SELECT count(*) FROM previous_work w WHERE w.actor_profile_id = k.profile_id),
        'previous_period_stage_moves', (SELECT count(*) FROM previous_work w WHERE w.actor_profile_id = k.profile_id
          AND w.action = 'case.pipeline.move' AND (w.before_state ->> 'pipeline_stage') IS DISTINCT FROM (w.after_state ->> 'pipeline_stage')),
        'previous_period_documents_reviewed', (SELECT count(*) FROM platform.document_reviews r WHERE r.organization_id = p_organization_id
          AND r.reviewer_membership_id = k.id AND r.student_case_id = ANY (v_all) AND r.created_at >= v_prev_start AND r.created_at < v_start),
        'last_own_action_on', (SELECT (l.at AT TIME ZONE 'Asia/Bishkek')::DATE FROM last_by_actor l WHERE l.actor_profile_id = k.profile_id)
      ) AS row_json
    FROM k
  ) ranked;

  -- Дни без записи — не раньше передачи в поступление: записи до неё (создание дела продажей) не старят только что
  -- переданное дело, а само назначение куратора действием не считается.
  WITH f AS (
    SELECT x.*, v_today - GREATEST(x.last_work_on, x.started_on) AS idle_days, v_today - x.stage_since AS stage_days,
      platform_private.ai_agent_member_name(p_organization_id, x.curator_id) AS curator_name
    FROM unnest(v_facts) x
  ), listed AS (
    SELECT f.case_id, f.idle_days, f.stage_days, f.stage, f.has_next_step, jsonb_build_object('case_id', f.case_id,
      'student_name', f.student_name, 'direction', f.direction, 'country', f.country, 'stage', f.stage, 'curator_name', f.curator_name,
      'days_without_action', f.idle_days, 'last_action_on', f.last_work_on, 'days_in_stage', f.stage_days,
      'stage_since_known', f.stage_since_known, 'has_next_step', f.has_next_step, 'documents_missing', f.docs_missing,
      'documents_on_correction', f.docs_correction, 'documents_waiting_review', f.docs_waiting,
      'documents_total', f.docs_total, 'overdue_tasks', f.overdue_tasks)
      || CASE WHEN f.hidden THEN jsonb_build_object('hidden_from_board', TRUE) ELSE '{}'::JSONB END AS item, f.hidden
    FROM f
  )
  SELECT jsonb_build_object(
    'today', v_today,
    'period', jsonb_build_object('from', v_from, 'to', v_to),
    'previous_period', jsonb_build_object('from', (v_prev_start AT TIME ZONE 'Asia/Bishkek')::DATE, 'to', v_from - 1),
    'filters', jsonb_strip_nulls(jsonb_build_object('direction', v_direction, 'country', v_country, 'curator_id', v_curator,
      'curator_name', platform_private.ai_agent_member_name(p_organization_id, v_curator))) || jsonb_build_object(
      'stale_days', v_stale, 'deadline_days', v_deadline_days),
    'totals', (SELECT jsonb_build_object(
      'active_cases', count(*),
      'pending_cases', v_pending,
      'pending_without_sale', v_pending_total - v_pending,
      'without_next_step', count(*) FILTER (WHERE NOT f.has_next_step),
      'with_overdue_tasks', count(*) FILTER (WHERE f.overdue_tasks > 0),
      'stale', count(*) FILTER (WHERE f.idle_days >= v_stale AND f.stage IS DISTINCT FROM 'arrived'),
      'waiting_for_staff_reply_in_portal_chat', count(*) FILTER (WHERE f.needs_reply),
      'hidden_from_board', count(*) FILTER (WHERE f.hidden)) FROM f),
    -- Кто ждёт передачи в поступление (куратора ещё нет): назначает руководитель.
    'pending_items', (SELECT COALESCE(jsonb_agg(jsonb_build_object('case_id', c.id, 'student_name', c.student_display_name,
        'direction', c.admissions_direction, 'country', platform_private.study_country_from_text(c.target_country),
        'days_since_case_created', v_today - (c.created_at AT TIME ZONE 'Asia/Bishkek')::DATE)
        ORDER BY c.created_at, c.id), '[]'::JSONB)
      FROM (SELECT * FROM platform.student_cases z WHERE z.organization_id = p_organization_id AND z.id = ANY (v_all)
        AND CASE WHEN z.state = 'pending'
          THEN 'needs_curator' = ANY (platform_private.admissions_attention_flags(z.id)) ELSE FALSE END
        ORDER BY z.created_at, z.id LIMIT v_limit) c),
    -- Колонки доски: дела, убранные с доски, в них не стоят (их число — totals.hidden_from_board).
    'by_stage', (SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.direction, x.country, x.stage), '[]'::JSONB) FROM (
      SELECT f.direction, f.country, f.stage, count(*) AS cases,
        count(*) FILTER (WHERE f.idle_days >= v_stale AND f.stage IS DISTINCT FROM 'arrived') AS stale,
        count(*) FILTER (WHERE f.stage_days >= 30 AND f.stage IS DISTINCT FROM 'arrived') AS in_stage_30_days_or_more,
        max(f.stage_days) AS max_days_in_stage
      FROM f WHERE NOT f.hidden GROUP BY f.direction, f.country, f.stage) x),
    'documents', (SELECT jsonb_build_object(
      'cases_without_list', count(*) FILTER (WHERE f.docs_total = 0),
      'cases_with_list_but_no_file', count(*) FILTER (WHERE f.docs_total > 0 AND f.docs_total = f.docs_missing),
      'items_total', COALESCE(sum(f.docs_total), 0),
      'items_approved', COALESCE(sum(f.docs_approved), 0),
      'items_missing', COALESCE(sum(f.docs_missing), 0),
      'cases_with_missing', count(*) FILTER (WHERE f.docs_missing > 0),
      'items_on_correction', COALESCE(sum(f.docs_correction), 0),
      'cases_on_correction', count(*) FILTER (WHERE f.docs_correction > 0),
      'files_waiting_review', COALESCE(sum(f.docs_waiting), 0),
      'cases_waiting_review', count(*) FILTER (WHERE f.docs_waiting > 0),
      'unsorted_imported_files_waiting', COALESCE(sum(f.docs_unsorted), 0),
      'oldest_waiting_days', v_today - min(f.oldest_waiting_on),
      'waiting_items', (SELECT COALESCE(jsonb_agg(jsonb_build_object('case_id', y.case_id, 'student_name', y.student_name,
          'curator_name', y.curator_name, 'direction', y.direction, 'country', y.country, 'files_waiting', y.docs_waiting,
          'unsorted_imports', y.docs_unsorted,
          'oldest_days', v_today - y.oldest_waiting_on) ORDER BY y.oldest_waiting_on, y.case_id), '[]'::JSONB)
        FROM (SELECT * FROM f z WHERE z.docs_waiting > 0 ORDER BY z.oldest_waiting_on, z.case_id LIMIT v_limit) y),
      'correction_items', (SELECT COALESCE(jsonb_agg(jsonb_build_object('case_id', y.case_id, 'student_name', y.student_name,
          'curator_name', y.curator_name, 'direction', y.direction, 'country', y.country, 'items_on_correction', y.docs_correction,
          'days_since_returned', v_today - y.oldest_returned_on) ORDER BY y.oldest_returned_on, y.case_id), '[]'::JSONB)
        FROM (SELECT * FROM f z WHERE z.docs_correction > 0 ORDER BY z.oldest_returned_on, z.case_id LIMIT v_limit) y),
      'missing_items', (SELECT COALESCE(jsonb_agg(jsonb_build_object('case_id', y.case_id, 'student_name', y.student_name,
          'curator_name', y.curator_name, 'direction', y.direction, 'country', y.country, 'stage', y.stage,
          'items_missing', y.docs_missing, 'items_total', y.docs_total, 'days_in_stage', y.stage_days,
          'stage_since_known', y.stage_since_known)
          ORDER BY y.docs_missing DESC, y.stage_days DESC, y.case_id), '[]'::JSONB)
        FROM (SELECT * FROM f z WHERE z.docs_missing > 0 ORDER BY z.docs_missing DESC, z.stage_days DESC, z.case_id LIMIT v_limit) y),
      'without_list_items', (SELECT COALESCE(jsonb_agg(jsonb_build_object('case_id', y.case_id, 'student_name', y.student_name,
          'curator_name', y.curator_name, 'direction', y.direction, 'country', y.country, 'stage', y.stage,
          'days_in_work', v_today - y.started_on) ORDER BY y.started_on, y.case_id), '[]'::JSONB)
        FROM (SELECT * FROM f z WHERE z.docs_total = 0 ORDER BY z.started_on, z.case_id LIMIT v_limit) y)) FROM f),
    'without_next_step_items', (SELECT COALESCE(jsonb_agg(x.item ORDER BY x.idle_days DESC, x.stage_days DESC, x.case_id), '[]'::JSONB)
      FROM (SELECT * FROM listed l WHERE NOT l.has_next_step ORDER BY l.idle_days DESC, l.stage_days DESC, l.case_id LIMIT v_limit) x),
    'stale_cases', (SELECT COALESCE(jsonb_agg(x.item ORDER BY x.idle_days DESC, x.stage_days DESC, x.case_id), '[]'::JSONB)
      FROM (SELECT * FROM listed l WHERE l.idle_days >= v_stale AND l.stage IS DISTINCT FROM 'arrived' ORDER BY l.idle_days DESC, l.stage_days DESC, l.case_id LIMIT v_limit) x),
    'longest_in_stage', (SELECT COALESCE(jsonb_agg(x.item ORDER BY x.stage_days DESC, x.idle_days DESC, x.case_id), '[]'::JSONB)
      FROM (SELECT * FROM listed l WHERE l.stage IS DISTINCT FROM 'arrived' AND NOT l.hidden ORDER BY l.stage_days DESC, l.idle_days DESC, l.case_id LIMIT v_limit) x),
    'deadlines', v_deadlines,
    'applications', v_applications,
    'visa_and_departure', (SELECT jsonb_build_object(
      'at_visa_stage', count(*) FILTER (WHERE f.stage = 'visa'),
      'at_insurance_stage', count(*) FILTER (WHERE f.stage = 'insurance'),
      'at_predeparture_stage', count(*) FILTER (WHERE f.stage = 'predeparture'),
      'arrived', count(*) FILTER (WHERE f.stage = 'arrived'),
      'items', (SELECT COALESCE(jsonb_agg(jsonb_build_object('case_id', y.case_id, 'student_name', y.student_name,
          'curator_name', y.curator_name, 'direction', y.direction, 'country', y.country, 'stage', y.stage,
          'days_in_stage', y.stage_days, 'stage_since_known', y.stage_since_known, 'days_without_action', y.idle_days,
          -- Паспорт каждого, кто на визе и выезде: дата из анкеты или пусто («даты нет» пишет приложение).
          'passport_expires_on', y.passport_expires_on, 'passport_confirmed', y.passport_confirmed,
          'visa_documents_total', y.visa_docs_total, 'visa_documents_missing', y.visa_docs_missing,
          'visa_documents_on_correction', y.visa_docs_correction, 'visa_documents_waiting_review', y.visa_docs_waiting,
          -- Каких документов для визы нет: названия пунктов, как в карточке дела (не больше восьми).
          'visa_documents_missing_names', (SELECT COALESCE(jsonb_agg(w.label ORDER BY w.label), '[]'::JSONB) FROM (
            SELECT left(COALESCE(s.display_label, r.label), 80) AS label FROM platform.document_slots s
            LEFT JOIN platform.document_requirements r ON r.organization_id = s.organization_id AND r.id = s.requirement_id
            WHERE s.organization_id = p_organization_id AND s.student_case_id = y.case_id AND s.removed_at IS NULL
              AND s.group_code = 'visa' AND s.status = 'required'
            ORDER BY 1 LIMIT 8) w))
          ORDER BY y.stage_days DESC, y.case_id), '[]'::JSONB)
        FROM (SELECT * FROM f z WHERE z.stage IN ('visa', 'insurance', 'predeparture') AND NOT z.hidden
          ORDER BY z.stage_days DESC, z.case_id LIMIT v_limit) y),
      'arrived_items', (SELECT COALESCE(jsonb_agg(jsonb_build_object('case_id', y.case_id, 'student_name', y.student_name,
          'curator_name', y.curator_name, 'direction', y.direction, 'country', y.country, 'days_in_stage', y.stage_days,
          'stage_since_known', y.stage_since_known)
          ORDER BY y.stage_days DESC, y.case_id), '[]'::JSONB)
        FROM (SELECT * FROM f z WHERE z.stage = 'arrived' AND NOT z.hidden ORDER BY z.stage_days DESC, z.case_id LIMIT v_limit) y)) FROM f WHERE NOT f.hidden),
    'portal', (SELECT jsonb_build_object(
      'open', count(*) FILTER (WHERE f.portal_open),
      'not_open', count(*) FILTER (WHERE NOT f.portal_open),
      'never_signed_in', count(*) FILTER (WHERE f.portal_open AND f.last_sign_in IS NULL),
      'signed_in_last_7_days', count(*) FILTER (WHERE f.portal_open AND f.last_sign_in >= statement_timestamp() - INTERVAL '7 days'),
      'signed_in_last_30_days', count(*) FILTER (WHERE f.portal_open AND f.last_sign_in >= statement_timestamp() - INTERVAL '30 days'),
      'signed_in_since_period_start', count(*) FILTER (WHERE f.portal_open AND f.last_sign_in >= v_start),
      'never_signed_in_items', (SELECT COALESCE(jsonb_agg(jsonb_build_object('case_id', y.case_id, 'student_name', y.student_name,
          'curator_name', y.curator_name, 'direction', y.direction, 'country', y.country,
          'days_since_portal_opened', v_today - y.portal_opened_on) ORDER BY y.portal_opened_on, y.case_id), '[]'::JSONB)
        FROM (SELECT * FROM f z WHERE z.portal_open AND z.last_sign_in IS NULL ORDER BY z.portal_opened_on, z.case_id LIMIT v_limit) y),
      'not_open_items', (SELECT COALESCE(jsonb_agg(jsonb_build_object('case_id', y.case_id, 'student_name', y.student_name,
          'curator_name', y.curator_name, 'direction', y.direction, 'country', y.country, 'stage', y.stage,
          'days_in_work', v_today - y.started_on) ORDER BY y.started_on, y.case_id), '[]'::JSONB)
        FROM (SELECT * FROM f z WHERE NOT z.portal_open ORDER BY z.started_on, z.case_id LIMIT v_limit) y),
      'waiting_reply_items', (SELECT COALESCE(jsonb_agg(jsonb_build_object('case_id', y.case_id, 'student_name', y.student_name,
          'curator_name', y.curator_name, 'direction', y.direction, 'country', y.country,
          'days_since_last_message', v_today - (y.waiting_from AT TIME ZONE 'Asia/Bishkek')::DATE)
          ORDER BY y.waiting_from, y.case_id), '[]'::JSONB)
        -- Отметку «Нужен ответ» могут поставить и без сообщения: тогда день отметки.
        FROM (SELECT z.case_id, z.student_name, z.curator_name, z.direction, z.country,
            COALESCE(c.last_message_at, c.await_set_at) AS waiting_from
          FROM f z JOIN platform.case_chat_threads c ON c.organization_id = p_organization_id AND c.student_case_id = z.case_id
          WHERE z.needs_reply ORDER BY COALESCE(c.last_message_at, c.await_set_at), z.case_id LIMIT v_limit) y)) FROM f),
    'movement', platform_private.admissions_report_movement(p_organization_id, v_all, v_start, v_end),
    'previous_movement', platform_private.admissions_report_movement(p_organization_id, v_all, v_prev_start, v_start),
    -- Кто закрыт за период и с каким исходом: те же события и тот же исход, что в счётчике movement.closed.
    'closed_items', (SELECT COALESCE(jsonb_agg(jsonb_build_object('case_id', x.student_case_id,
        'student_name', c.student_display_name, 'direction', c.admissions_direction,
        'country', platform_private.study_country_from_text(c.target_country),
        'curator_name', platform_private.ai_agent_member_name(p_organization_id, c.current_curator_membership_id),
        'outcome', COALESCE(x.outcome, 'unknown'), 'on', (x.created_at AT TIME ZONE 'Asia/Bishkek')::DATE)
        ORDER BY x.created_at DESC, x.student_case_id), '[]'::JSONB)
      FROM (SELECT * FROM (
          SELECT DISTINCT ON (e.student_case_id) e.student_case_id, e.created_at, au.after_state ->> 'outcome' AS outcome
          FROM platform.student_case_lifecycle_events e
          LEFT JOIN platform.audit_events au ON au.request_id = e.request_id AND au.action = 'case.lifecycle.change'
            AND au.resource_type = 'student_case' AND au.resource_id = e.student_case_id
          WHERE e.organization_id = p_organization_id AND e.student_case_id = ANY (v_all) AND e.event_type = 'closed'
            AND e.created_at >= v_start AND e.created_at < v_end
          ORDER BY e.student_case_id, e.created_at DESC, e.id DESC) latest
        ORDER BY created_at DESC, student_case_id LIMIT v_limit) x
      JOIN platform.student_cases c ON c.organization_id = p_organization_id AND c.id = x.student_case_id),
    'curators', v_curators,
    'data_gaps', (SELECT jsonb_build_object(
      'cases_without_next_step', count(*) FILTER (WHERE NOT f.has_next_step),
      'cases_without_any_deadline', (v_deadlines ->> 'cases_without_any_deadline')::INTEGER,
      'cases_without_document_list', count(*) FILTER (WHERE f.docs_total = 0),
      'late_stage_without_application', (v_applications ->> 'late_stage_without_application')::INTEGER,
      'cases_never_acted_on', count(*) FILTER (WHERE f.last_work_on IS NULL),
      'cases_with_unknown_stage_start', count(*) FILTER (WHERE NOT f.stage_since_known),
      'visa_stage_without_visa_documents', count(*) FILTER (WHERE f.stage IN ('visa', 'insurance', 'predeparture')
        AND NOT f.hidden AND f.visa_docs_total = 0),
      'cases_without_passport_date', count(*) FILTER (WHERE f.passport_expires_on IS NULL),
      'cases_without_direction', count(*) FILTER (WHERE f.direction IS NULL)) FROM f)
  ) INTO v_result FROM (SELECT 1) one;

  RETURN v_result;
END
$$;

-- ---------------------------------------------------------------------------
-- e) Определения словами: внутренние факты компании (их видит и правит руководитель на странице «Факты»).
-- ---------------------------------------------------------------------------
INSERT INTO platform_private.company_facts (organization_id, topic, statement_ru, audience, source, source_ref,
  verified_at, status)
SELECT o.id, s.topic, s.statement_ru, 'internal', 'agent_instruction',
  'src/content/ai-agents/director/rules.md#Отчёт ОЗО', DATE '2026-12-31', 'active'
FROM platform.organizations o
CROSS JOIN (VALUES
  ('metric.admissions.stuck_case', 'Застрявшее дело в поступлении: дело в работе, по которому 14 дней и больше нет действия сотрудника в CRM (задачи, заявки в вузы, этапы воронки, документы, анкета, заметки). Дни без записи считаются не раньше дня передачи дела в поступление. Открытие и скачивание файлов, переписка WhatsApp, звонки и платежи не считаются, поэтому отсутствие записи не значит, что работы не было. Прибывшие (колонка «Прибыл») застрявшими не считаются. Отдельный признак — дело 30 дней и больше стоит в одной колонке «Воронки поступления».'),
  ('metric.admissions.case_owner', 'Чей это студент в поступлении: куратор, назначенный в деле CRM. Менеджер продажи студента не ведёт. Дела, ожидающие передачи в поступление, ещё без куратора и считаются отдельно.'),
  ('metric.admissions.stages', 'Этап дела в поступлении — колонка «Воронки поступления» доски его страны: у Китая, Малайзии, Италии, Чехии, Польши, Австрии, Германии, ОАЭ и Турции свои колонки. Дни в колонке считаются с последнего перевода карточки в неё, а без перевода — с передачи дела в поступление. Визу видно только по колонкам визы и выезда и по документам группы «Для визы»: статусов визы и дат вылета CRM не хранит. Если пунктов «Для визы» в списке дела нет, по документам о визе судить нельзя. Срок паспорта берётся из анкеты («Паспорт действует до»).')
) AS s(topic, statement_ru)
ON CONFLICT (organization_id, topic, audience) WHERE status = 'active' DO NOTHING;

-- ---------------------------------------------------------------------------
-- f) Запуск по событию читает только свой диалог, лид или дело: отчёт по всей компании в нём закрыт.
--    Своё условие вставляется сразу после раннего выхода для запуска без событий, как у соседних отчётов, поэтому их
--    добавления ему не мешают. Якорь обязан встретиться ровно один раз: иначе миграция падает и не теряет чужие правки.
-- ---------------------------------------------------------------------------
DO $admissions_report_scope$
DECLARE
  body TEXT;
  anchor CONSTANT TEXT := $a$  IF v_events = 0 THEN
    RETURN jsonb_build_object('scoped', FALSE, 'allowed', TRUE, 'reason', NULL);
  END IF;
$a$;
BEGIN
  SELECT p.prosrc INTO STRICT body FROM pg_catalog.pg_proc p
    WHERE p.oid = 'platform.ai_agent_mcp_scope_check_v1(uuid,text,text,jsonb)'::REGPROCEDURE;
  IF length(body) - length(replace(body, anchor, '')) <> length(anchor) THEN
    RAISE EXCEPTION 'admissions_report_scope_drift' USING ERRCODE = '55000';
  END IF;
  body := replace(body, anchor, anchor || $b$
  IF p_tool = 'admissions_report' THEN
    RETURN jsonb_build_object('scoped', TRUE, 'allowed', FALSE, 'reason', 'report');
  END IF;
$b$);
  EXECUTE 'CREATE OR REPLACE FUNCTION platform.ai_agent_mcp_scope_check_v1(p_organization_id UUID, p_agent_key TEXT, '
    || 'p_tool TEXT, p_args JSONB) RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '''' AS '
    || quote_literal(body);
END
$admissions_report_scope$;

-- ---------------------------------------------------------------------------
-- Права: инструмент только службе, помощники никому.
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION
  platform.ai_agent_tool_admissions_report_v1(UUID, TEXT, JSONB),
  platform_private.admissions_report_is_work(TEXT),
  platform_private.admissions_report_date(TEXT),
  platform_private.admissions_report_work(UUID, UUID[], TIMESTAMPTZ, TIMESTAMPTZ),
  platform_private.admissions_report_cases(UUID, UUID[], DATE),
  platform_private.admissions_report_movement(UUID, UUID[], TIMESTAMPTZ, TIMESTAMPTZ)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT EXECUTE ON FUNCTION platform.ai_agent_tool_admissions_report_v1(UUID, TEXT, JSONB) TO service_role;

COMMENT ON FUNCTION platform.ai_agent_tool_admissions_report_v1(UUID, TEXT, JSONB) IS
  'Сводка по делам студентов для «Отчёта ОЗО»: этапы, застрявшие, документы, сроки, заявки, визы, портал, движение и кураторы. Только агент director, только service_role; читает, ничего не пишет.';

DO $admissions_report_verify$
BEGIN
  IF (SELECT count(*) FROM platform_private.ai_agent_tool_schemas WHERE tool = 'admissions_report' AND kind = 'read' AND audit = 'none') <> 1 THEN
    RAISE EXCEPTION 'admissions_report_verify_schema' USING ERRCODE = '55000';
  END IF;
  IF (SELECT p.proconfig IS DISTINCT FROM ARRAY['search_path=""']::TEXT[] OR NOT p.prosecdef FROM pg_catalog.pg_proc p
      WHERE p.oid = 'platform.ai_agent_tool_admissions_report_v1(uuid,text,jsonb)'::regprocedure)
    OR has_function_privilege('authenticated', 'platform.ai_agent_tool_admissions_report_v1(uuid,text,jsonb)', 'EXECUTE')
    OR has_function_privilege('anon', 'platform.ai_agent_tool_admissions_report_v1(uuid,text,jsonb)', 'EXECUTE')
    OR NOT has_function_privilege('service_role', 'platform.ai_agent_tool_admissions_report_v1(uuid,text,jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'admissions_report_verify_grants' USING ERRCODE = '55000';
  END IF;
  IF (SELECT p.proconfig IS DISTINCT FROM ARRAY['search_path=""']::TEXT[] OR NOT p.prosecdef
        OR position('''admissions_report''' IN p.prosrc) = 0 FROM pg_catalog.pg_proc p
      WHERE p.oid = 'platform.ai_agent_mcp_scope_check_v1(uuid,text,text,jsonb)'::regprocedure)
    OR has_function_privilege('authenticated', 'platform.ai_agent_mcp_scope_check_v1(uuid,text,text,jsonb)', 'EXECUTE')
    OR has_function_privilege('anon', 'platform.ai_agent_mcp_scope_check_v1(uuid,text,text,jsonb)', 'EXECUTE')
    OR NOT has_function_privilege('service_role', 'platform.ai_agent_mcp_scope_check_v1(uuid,text,text,jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'admissions_report_verify_scope' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM platform.organizations o WHERE (SELECT count(*) FROM platform_private.company_facts c
      WHERE c.organization_id = o.id AND c.status = 'active' AND c.audience = 'internal'
        AND c.topic IN ('metric.admissions.stuck_case', 'metric.admissions.case_owner', 'metric.admissions.stages')) <> 3) THEN
    RAISE EXCEPTION 'admissions_report_verify_facts' USING ERRCODE = '55000';
  END IF;
END
$admissions_report_verify$;

NOTIFY pgrst, 'reload schema';

COMMIT;
