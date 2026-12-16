-- «Просрочено» живёт только на задаче (решение владельца 16.12.2026, docs/design/v3/product.md).
--
-- Раньше у дела было две «датированные вещи» с просрочкой: «Следующий шаг» (`student_cases.next_action` /
-- `next_action_due_on`) и сроки заявок и виз (`admissions_deadline_rows`). Теперь:
--
--  a) «Следующий шаг» — задача дела (`case_tasks.task_type = 'next_step'`). Любая запись шага (`set_case_next_action_v1`,
--     передача от продаж, команды плейбука, агент) ставит, обновляет или отменяет ОДНУ открытую задачу шага куратору дела
--     (если куратор не может принять задачу — ответственному администратору организации, как у сторожа сроков).
--     Колонки `next_action` / `next_action_due_on` остаются проекцией: их по-прежнему читают очередь и карточка.
--     Сама функция `set_case_next_action_v1`, её подпись и аудит не менялись: связь стоит в триггере на `student_cases`,
--     поэтому покрыты все способы записи шага, а не один.
--  b) Обратная связь: задачу шага закрыли или отменили (любым путём: кнопка, агент, пакетное действие) — шаг дела
--     очищается; у открытой задачи шага изменили срок — меняется срок шага. Петли нет: каждая сторона на время своей
--     записи ставит служебный флаг транзакции `evo.case_step_sync`, и вторая сторона его видит.
--  c) Перенос: у каждого активного дела с шагом и без открытой задачи шага она появляется (на чистой цепочке — ничего).
--  d) `admissions_attention_flags`: флаг 'overdue' — только от открытой задачи дела с прошедшим сроком. Срок шага и сроки
--     заявок и виз флаг больше не поднимают.
--  e) Сторож сроков (380): причина `next_step_overdue` снята (шаг теперь задача). Новая причина `deadline_due`: срок заявки
--     или поездочных документов из `admissions_deadline_rows` наступает в ближайшие 7 дней или уже прошёл, тот же горизонт,
--     что у `slot_due`. Задача ставится со сроком САМОГО срока (прошёл — значит уже просрочена). Прежние ключи
--     `next_step_overdue` в журнале остаются и допустимы.
--
-- Порядок блокировок: функция шага держит строку дела и берёт строку задачи; смена статуса задачи держит задачу и берёт
-- дело. Оба пути редкие и короткие; при столкновении база откатит одну из транзакций, а не повесит обе.
BEGIN;

DO $a450_anchor$
BEGIN
  IF to_regprocedure('platform.set_case_next_action_v1(uuid,uuid,bigint,text,date,uuid)') IS NULL
    OR to_regprocedure('platform_private.admissions_attention_flags(uuid)') IS NULL
    OR to_regprocedure('platform_private.admissions_deadline_rows(uuid)') IS NULL
    OR to_regprocedure('platform_private.case_deadline_watch_rows(uuid,date)') IS NULL
    OR to_regprocedure('platform.case_deadline_watch_run_v1(uuid,date,boolean,integer)') IS NULL
    OR to_regprocedure('platform_private.ai_agents_responsible(uuid)') IS NULL
    OR to_regprocedure('platform_private.ai_agent_staff_assignable(uuid,uuid)') IS NULL
    OR to_regclass('platform_private.case_deadline_watch_log') IS NULL
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc WHERE oid = 'platform_private.admissions_attention_flags(uuid)'::regprocedure
      AND prosrc LIKE '%is_direct_needs_curator_case%')
  THEN
    RAISE EXCEPTION 'a450_anchor_drift: the objects this migration builds on are missing or changed' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform_private.case_step_task_sync(uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'a450_already_applied' USING ERRCODE = '55000';
  END IF;
END
$a450_anchor$;

-- ---------------------------------------------------------------------------
-- a) Шаг дела -> задача
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.case_step_task_sync(p_case_id UUID)
RETURNS VOID LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  c platform.student_cases%ROWTYPE; t platform.case_tasks%ROWTYPE; v_found BOOLEAN;
  v_resp UUID; v_assignee UUID; v_creator UUID; v_task UUID;
  v_task_due DATE;
BEGIN
  SELECT * INTO c FROM platform.student_cases WHERE id = p_case_id;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT * INTO t FROM platform.case_tasks k
  WHERE k.organization_id = c.organization_id AND k.student_case_id = c.id AND k.task_type = 'next_step'
    AND k.status NOT IN ('done', 'cancelled')
  ORDER BY k.created_at DESC, k.id LIMIT 1 FOR UPDATE;
  v_found := FOUND;
  v_resp := platform_private.ai_agents_responsible(c.organization_id);

  IF c.next_action IS NULL THEN
    IF v_found THEN
      PERFORM set_config('evo.case_step_sync', '1', TRUE);
      UPDATE platform.case_tasks SET status = 'cancelled', version = version + 1 WHERE id = t.id;
      INSERT INTO platform.case_task_events (organization_id, case_task_id, student_case_id, previous_status, new_status,
        previous_assignee_membership_id, new_assignee_membership_id, actor_membership_id, request_id)
      VALUES (t.organization_id, t.id, t.student_case_id, t.status, 'cancelled', t.assignee_membership_id,
        t.assignee_membership_id, COALESCE(v_resp, t.assignee_membership_id), gen_random_uuid());
      PERFORM set_config('evo.case_step_sync', '', TRUE);
    END IF;
    RETURN;
  END IF;
  IF c.state <> 'active' THEN RETURN; END IF;

  IF v_found THEN
    v_task_due := COALESCE(t.due_on, (t.due_at AT TIME ZONE 'Asia/Bishkek')::DATE);
    IF t.title IS DISTINCT FROM c.next_action OR v_task_due IS DISTINCT FROM c.next_action_due_on THEN
      PERFORM set_config('evo.case_step_sync', '1', TRUE);
      UPDATE platform.case_tasks SET title = c.next_action, due_on = c.next_action_due_on, due_at = NULL,
        version = version + 1 WHERE id = t.id;
      PERFORM set_config('evo.case_step_sync', '', TRUE);
    END IF;
    RETURN;
  END IF;

  v_assignee := CASE WHEN platform_private.ai_agent_staff_assignable(c.organization_id, c.current_curator_membership_id)
    THEN c.current_curator_membership_id ELSE v_resp END;
  v_creator := COALESCE(v_resp, v_assignee);
  -- Некому назначить: шаг остаётся полем дела, задачи нет (так же сторож сроков не ставит задачу без исполнителя).
  IF v_assignee IS NULL OR v_creator IS NULL THEN RETURN; END IF;
  PERFORM set_config('evo.case_step_sync', '1', TRUE);
  INSERT INTO platform.case_tasks (organization_id, student_case_id, task_type, title, assignee_membership_id, priority,
    due_on, status, student_visible, created_by_membership_id)
  VALUES (c.organization_id, c.id, 'next_step', c.next_action, v_assignee, 'normal', c.next_action_due_on, 'open', FALSE, v_creator)
  RETURNING id INTO v_task;
  INSERT INTO platform.case_task_events (organization_id, case_task_id, student_case_id, previous_status, new_status,
    previous_assignee_membership_id, new_assignee_membership_id, actor_membership_id, request_id)
  VALUES (c.organization_id, v_task, c.id, NULL, 'open', NULL, v_assignee, v_creator, gen_random_uuid());
  PERFORM set_config('evo.case_step_sync', '', TRUE);
END
$$;

CREATE FUNCTION platform_private.case_step_task_from_case() RETURNS TRIGGER
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF COALESCE(current_setting('evo.case_step_sync', TRUE), '') <> '' THEN RETURN NULL; END IF;
  PERFORM platform_private.case_step_task_sync(NEW.id);
  RETURN NULL;
END
$$;

CREATE TRIGGER student_cases_step_task_insert AFTER INSERT ON platform.student_cases
  FOR EACH ROW WHEN (NEW.next_action IS NOT NULL)
  EXECUTE FUNCTION platform_private.case_step_task_from_case();
CREATE TRIGGER student_cases_step_task_update AFTER UPDATE OF next_action, next_action_due_on ON platform.student_cases
  FOR EACH ROW WHEN (OLD.next_action IS DISTINCT FROM NEW.next_action OR OLD.next_action_due_on IS DISTINCT FROM NEW.next_action_due_on)
  EXECUTE FUNCTION platform_private.case_step_task_from_case();

-- ---------------------------------------------------------------------------
-- b) Задача шага -> шаг дела
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.case_step_task_to_case() RETURNS TRIGGER
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_due DATE;
BEGIN
  IF COALESCE(current_setting('evo.case_step_sync', TRUE), '') <> '' THEN RETURN NULL; END IF;
  PERFORM set_config('evo.case_step_sync', '1', TRUE);
  IF NEW.status IN ('done', 'cancelled') THEN
    IF OLD.status NOT IN ('done', 'cancelled') THEN
      -- admissions_version +1 нужен для 137 (admissions_case_command_guard) и для оптимистичной версии шага.
      UPDATE platform.student_cases SET next_action = NULL, next_action_due_on = NULL, admissions_version = admissions_version + 1
      WHERE organization_id = NEW.organization_id AND id = NEW.student_case_id AND state = 'active' AND next_action IS NOT NULL;
    END IF;
  ELSE
    v_due := COALESCE(NEW.due_on, (NEW.due_at AT TIME ZONE 'Asia/Bishkek')::DATE);
    UPDATE platform.student_cases SET next_action_due_on = v_due, admissions_version = admissions_version + 1
    WHERE organization_id = NEW.organization_id AND id = NEW.student_case_id AND state = 'active'
      AND next_action IS NOT NULL AND next_action_due_on IS DISTINCT FROM v_due;
  END IF;
  PERFORM set_config('evo.case_step_sync', '', TRUE);
  RETURN NULL;
END
$$;

CREATE TRIGGER case_tasks_step_to_case AFTER UPDATE ON platform.case_tasks
  FOR EACH ROW WHEN (OLD.task_type = 'next_step'
    AND (OLD.status IS DISTINCT FROM NEW.status OR OLD.due_on IS DISTINCT FROM NEW.due_on OR OLD.due_at IS DISTINCT FROM NEW.due_at))
  EXECUTE FUNCTION platform_private.case_step_task_to_case();

REVOKE ALL ON FUNCTION platform_private.case_step_task_sync(UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
REVOKE ALL ON FUNCTION platform_private.case_step_task_from_case()
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
REVOKE ALL ON FUNCTION platform_private.case_step_task_to_case()
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;

-- ---------------------------------------------------------------------------
-- c) Перенос: активные дела с шагом получают задачу шага (на чистой цепочке дел нет)
-- ---------------------------------------------------------------------------
DO $a450_backfill$
DECLARE r RECORD;
BEGIN
  FOR r IN SELECT c.id FROM platform.student_cases c
    WHERE c.state = 'active' AND c.next_action IS NOT NULL ORDER BY c.created_at, c.id LOOP
    PERFORM platform_private.case_step_task_sync(r.id);
  END LOOP;
END
$a450_backfill$;

-- ---------------------------------------------------------------------------
-- d) Флаг 'overdue' — только от открытой задачи с прошедшим сроком
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION platform_private.admissions_attention_flags(p_case_id UUID)
RETURNS TEXT[] LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE c platform.student_cases%ROWTYPE; flags TEXT[]:=ARRAY[]::TEXT[]; ack TEXT;
 today DATE:=(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Bishkek')::DATE;
BEGIN
 SELECT * INTO STRICT c FROM platform.student_cases WHERE id=p_case_id;
 IF c.state='pending' THEN
  IF platform_private.case_sale_or_handoff_evidence(c.organization_id,c.id)
    -- 281: a pending direct-admissions case without a curator.
    OR platform_private.is_direct_needs_curator_case(c.organization_id,c.id) THEN
   flags:=array_append(flags,'needs_curator');
  END IF;
  RETURN flags;
 END IF;
 IF c.state<>'active' THEN RETURN flags; END IF;
 -- 450: «просрочено» только на задаче. Шаг дела и сроки заявок и виз сюда не входят (шаг — задача, сроки превращает в
 -- задачи сторож сроков).
 IF EXISTS(SELECT 1 FROM platform.case_tasks t WHERE t.organization_id=c.organization_id AND t.student_case_id=c.id AND t.status NOT IN ('done','cancelled') AND (t.due_at<CURRENT_TIMESTAMP OR t.due_on<today))
 THEN flags:=array_append(flags,'overdue'); END IF;
 IF EXISTS(SELECT 1 FROM platform.university_applications a WHERE a.organization_id=c.organization_id AND a.student_case_id=c.id
  AND a.status IN ('preparation','ready','submitted','under_review','offer')
  AND a.admissions_details ? 'partnerSentOn' AND NOT a.admissions_details ? 'universitySubmittedOn')
 THEN flags:=array_append(flags,'awaiting_partner'); END IF;
 IF c.operational_stage='applications' AND EXISTS(SELECT 1 FROM platform.university_applications a WHERE a.student_case_id=c.id AND a.is_primary AND a.admissions_details ? 'universitySubmittedOn' AND a.status IN ('submitted','under_review','offer','enrolled')) THEN flags:=array_append(flags,'submitted'); END IF;
 IF c.operational_stage='decisions' THEN flags:=array_append(flags,'decisions'); END IF;
 IF c.operational_stage='visa_and_predeparture' THEN flags:=array_append(flags,'visas'); END IF;
 IF c.operational_stage='arrival_and_adaptation' THEN flags:=array_append(flags,'arrivals'); END IF;
 SELECT r.decision INTO ack FROM platform.student_case_handoff_acknowledgements r JOIN platform.student_case_assignment_events x ON x.id=r.assignment_event_id
  WHERE r.organization_id=c.organization_id AND r.student_case_id=c.id AND x.new_scope_version=c.current_scope_version AND r.curator_membership_id=c.current_curator_membership_id ORDER BY r.revision DESC LIMIT 1;
 IF ack IS DISTINCT FROM 'accepted' AND platform_private.case_sale_or_handoff_evidence(c.organization_id,c.id) THEN flags:=array_append(flags,'awaiting_ack'); END IF;
 RETURN flags;
END $$;

-- ---------------------------------------------------------------------------
-- e) Сторож сроков: без next_step_overdue, с deadline_due
-- ---------------------------------------------------------------------------
ALTER TABLE platform_private.case_deadline_watch_log DROP CONSTRAINT case_deadline_watch_log_key_check;
ALTER TABLE platform_private.case_deadline_watch_log ADD CONSTRAINT case_deadline_watch_log_key_check
  CHECK (watch_key ~ '^watch:[0-9a-f-]{36}:(slot_due|next_step_overdue|deadline_due|tranche_overdue):\d{4}-\d{2}-\d{2}$');

-- Те же слова лежат в `CASE_DEADLINE_WATCH_TITLES` (src/lib/v3/wording.ts), равенство проверяет tests/case-deadline-watch.test.mjs.
CREATE OR REPLACE FUNCTION platform_private.case_deadline_watch_title(p_reason TEXT, p_detail TEXT, p_due DATE)
RETURNS TEXT LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT replace(replace(CASE p_reason
    WHEN 'slot_due' THEN 'Срок документа — {detail}: {date}'
    WHEN 'deadline_due' THEN 'Срок заявки или визы — {detail}: {date}'
    WHEN 'tranche_overdue' THEN 'Платёж просрочен — {detail}: срок был {date}'
  END, '{detail}', COALESCE(p_detail, '')), '{date}', to_char(p_due, 'DD.MM.YYYY'))
$$;

CREATE OR REPLACE FUNCTION platform_private.case_deadline_watch_rows(p_organization_id UUID, p_today DATE)
RETURNS TABLE (case_id UUID, reason_code TEXT, due_date DATE, detail TEXT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH slots AS (
    SELECT s.student_case_id AS cid, (s.deadline AT TIME ZONE 'Asia/Bishkek')::DATE AS due,
      COALESCE(s.display_label, r.label) AS label
    FROM platform.document_slots s
    JOIN platform.student_cases c ON c.organization_id = s.organization_id AND c.id = s.student_case_id
    LEFT JOIN platform.document_requirements r ON r.organization_id = s.organization_id AND r.id = s.requirement_id
    WHERE s.organization_id = p_organization_id AND c.state = 'active' AND (r.id IS NULL OR r.status = 'active')
      AND s.removed_at IS NULL AND s.status <> 'approved' AND s.deadline IS NOT NULL
      AND (s.deadline AT TIME ZONE 'Asia/Bishkek')::DATE <= p_today + 7
  ), deadlines AS (
    SELECT d.student_case_id AS cid, d.deadline AS due,
      CASE d.deadline_kind
        WHEN 'application' THEN 'подача заявки'
        WHEN 'partner_reply' THEN 'ответ партнёра'
        WHEN 'correction' THEN 'исправления по заявке'
        WHEN 'offer' THEN 'ответ на оффер'
        WHEN 'passport_expiry' THEN 'срок паспорта'
        WHEN 'visa_expiry' THEN 'срок визы'
        WHEN 'eval_expiry' THEN 'срок eVAL'
        WHEN 'entry_visa_expiry' THEN 'срок въездной визы'
        ELSE 'срок' END
      || CASE WHEN d.source_key LIKE 'application:%' AND btrim(COALESCE(d.university_name, '')) <> ''
        THEN ' · ' || btrim(d.university_name) ELSE '' END AS label
    FROM platform_private.admissions_deadline_rows(NULL) d
    JOIN platform.student_cases c ON c.id = d.student_case_id
    WHERE c.organization_id = p_organization_id AND c.state = 'active' AND d.deadline <= p_today + 7
  ), tranches AS (
    SELECT o.student_case_id AS cid, (o.due_at AT TIME ZONE 'Asia/Bishkek')::DATE AS due, o.label AS label
    FROM platform.payment_obligations o
    JOIN platform.student_cases c ON c.organization_id = o.organization_id AND c.id = o.student_case_id
    WHERE o.organization_id = p_organization_id AND c.state = 'active' AND o.archived_at IS NULL
      AND o.total_paid_minor - o.total_refunded_minor < o.amount_minor
      AND (o.due_at AT TIME ZONE 'Asia/Bishkek')::DATE < p_today
  )
  SELECT g.cid, 'slot_due'::TEXT, min(g.due),
    '«' || (array_agg(g.label ORDER BY g.due, g.label))[1] || '»'
      || CASE WHEN count(*) > 1 THEN ' и ещё ' || (count(*) - 1)::TEXT ELSE '' END
  FROM slots g GROUP BY g.cid
  UNION ALL
  SELECT g.cid, 'deadline_due'::TEXT, min(g.due),
    '«' || (array_agg(g.label ORDER BY g.due, g.label))[1] || '»'
      || CASE WHEN count(*) > 1 THEN ' и ещё ' || (count(*) - 1)::TEXT ELSE '' END
  FROM deadlines g GROUP BY g.cid
  UNION ALL
  SELECT g.cid, 'tranche_overdue'::TEXT, min(g.due),
    '«' || (array_agg(g.label ORDER BY g.due, g.label))[1] || '»'
      || CASE WHEN count(*) > 1 THEN ' и ещё ' || (count(*) - 1)::TEXT ELSE '' END
  FROM tranches g GROUP BY g.cid
  ORDER BY 1, 2, 3
$$;

CREATE OR REPLACE FUNCTION platform.case_deadline_watch_run_v1(p_organization_id UUID, p_today DATE DEFAULT NULL,
  p_dry_run BOOLEAN DEFAULT TRUE, p_max_tasks INTEGER DEFAULT 50)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_today DATE; r RECORD; v_key TEXT; v_resp UUID; v_curator UUID; v_assignee UUID; v_task UUID; v_title TEXT;
  v_priority TEXT; v_outcome TEXT; v_items JSONB := '[]'::JSONB; v_item_count INTEGER := 0; v_due_on DATE;
  v_by JSONB := jsonb_build_object(
    'slot_due', jsonb_build_object('found', 0, 'created', 0, 'would_create', 0, 'skipped', 0, 'no_assignee', 0, 'capped', 0),
    'deadline_due', jsonb_build_object('found', 0, 'created', 0, 'would_create', 0, 'skipped', 0, 'no_assignee', 0, 'capped', 0),
    'tranche_overdue', jsonb_build_object('found', 0, 'created', 0, 'would_create', 0, 'skipped', 0, 'no_assignee', 0, 'capped', 0));
  v_found INTEGER := 0; v_created INTEGER := 0; v_would INTEGER := 0; v_skipped INTEGER := 0; v_none INTEGER := 0;
  v_capped INTEGER := 0; v_planned INTEGER := 0;
BEGIN
  PERFORM platform_private.require_p2g_service();
  IF p_organization_id IS NULL OR p_dry_run IS NULL OR p_max_tasks IS NULL OR p_max_tasks < 1 OR p_max_tasks > 1000 THEN
    RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM platform.organizations o WHERE o.id = p_organization_id AND o.status = 'active') THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  v_today := COALESCE(p_today, (clock_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE);
  IF NOT p_dry_run THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('case_deadline_watch:' || p_organization_id::TEXT, 0));
  END IF;
  v_resp := platform_private.ai_agents_responsible(p_organization_id);
  FOR r IN SELECT * FROM platform_private.case_deadline_watch_rows(p_organization_id, v_today) x
    ORDER BY x.due_date, x.case_id, x.reason_code LOOP
    v_found := v_found + 1;
    v_key := 'watch:' || r.case_id::TEXT || ':' || r.reason_code || ':' || to_char(r.due_date, 'YYYY-MM-DD');
    IF EXISTS (SELECT 1 FROM platform_private.case_deadline_watch_log l
      WHERE l.organization_id = p_organization_id AND l.watch_key = v_key) THEN
      v_outcome := 'skipped';
    ELSE
      SELECT c.current_curator_membership_id INTO v_curator FROM platform.student_cases c
      WHERE c.organization_id = p_organization_id AND c.id = r.case_id;
      v_assignee := CASE WHEN platform_private.ai_agent_staff_assignable(p_organization_id, v_curator) THEN v_curator
        ELSE v_resp END;
      IF v_assignee IS NULL OR v_resp IS NULL THEN
        v_outcome := 'no_assignee';
      ELSIF v_planned >= p_max_tasks THEN
        v_outcome := 'capped';
      ELSIF p_dry_run THEN
        v_planned := v_planned + 1;
        v_outcome := 'would_create';
      ELSE
        v_planned := v_planned + 1;
        v_title := platform_private.case_deadline_watch_title(r.reason_code, r.detail, r.due_date);
        v_priority := CASE WHEN r.due_date < v_today THEN 'high' ELSE 'normal' END;
        -- Срок заявки или визы — это и есть срок задачи: прошёл, значит задача уже просрочена.
        v_due_on := CASE WHEN r.reason_code = 'deadline_due' THEN r.due_date ELSE v_today END;
        INSERT INTO platform.case_tasks (organization_id, student_case_id, task_type, title, assignee_membership_id, priority,
          due_on, status, student_visible, created_by_membership_id)
        VALUES (p_organization_id, r.case_id, 'deadline_watch', v_title, v_assignee, v_priority::platform.case_task_priority,
          v_due_on, 'open', FALSE, v_resp)
        RETURNING id INTO v_task;
        INSERT INTO platform.case_task_events (organization_id, case_task_id, student_case_id, previous_status, new_status,
          previous_assignee_membership_id, new_assignee_membership_id, actor_membership_id, request_id)
        VALUES (p_organization_id, v_task, r.case_id, NULL, 'open', NULL, v_assignee, v_resp, gen_random_uuid());
        INSERT INTO platform_private.case_deadline_watch_log (organization_id, watch_key, case_task_id)
        VALUES (p_organization_id, v_key, v_task);
        PERFORM platform_private.ai_agent_audit(p_organization_id, NULL, 'case-deadline-watch', 'ai.agent.tool.write',
          'case_task', v_task, NULL,
          jsonb_build_object('agentKey', 'case-deadline-watch', 'tool', 'case_deadline_watch', 'taskId', v_task),
          'Сторож сроков поставил задачу по сроку из дела');
        v_outcome := 'created';
      END IF;
    END IF;
    v_by := jsonb_set(v_by, ARRAY[r.reason_code, 'found'], to_jsonb((v_by -> r.reason_code ->> 'found')::INTEGER + 1));
    v_by := jsonb_set(v_by, ARRAY[r.reason_code, v_outcome],
      to_jsonb((v_by -> r.reason_code ->> v_outcome)::INTEGER + 1));
    IF v_outcome = 'created' THEN v_created := v_created + 1;
    ELSIF v_outcome = 'would_create' THEN v_would := v_would + 1;
    ELSIF v_outcome = 'skipped' THEN v_skipped := v_skipped + 1;
    ELSIF v_outcome = 'capped' THEN v_capped := v_capped + 1;
    ELSE v_none := v_none + 1; END IF;
    IF p_dry_run AND v_item_count < 500 THEN
      v_items := v_items || jsonb_build_array(jsonb_build_object('case_id', r.case_id, 'reason_code', r.reason_code,
        'due_date', r.due_date, 'outcome', v_outcome));
      v_item_count := v_item_count + 1;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('dry_run', p_dry_run, 'today', v_today, 'found', v_found, 'created', v_created,
    'would_create', v_would, 'skipped', v_skipped, 'no_assignee', v_none, 'capped', v_capped,
    'max_tasks', p_max_tasks, 'by_reason', v_by)
    || CASE WHEN p_dry_run THEN jsonb_build_object('items', v_items, 'items_truncated', v_found > v_item_count) ELSE '{}'::JSONB END;
END
$$;

DO $a450_verify$
DECLARE f REGPROCEDURE;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'platform_private.case_step_task_sync(uuid)'::REGPROCEDURE,
    'platform_private.case_step_task_from_case()'::REGPROCEDURE,
    'platform_private.case_step_task_to_case()'::REGPROCEDURE] LOOP
    IF has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE')
      OR has_function_privilege('service_role', f, 'EXECUTE') THEN
      RAISE EXCEPTION 'a450_posture: wrong grants on %', f USING ERRCODE = '55000';
    END IF;
  END LOOP;
  IF NOT has_function_privilege('service_role', 'platform.case_deadline_watch_run_v1(uuid,date,boolean,integer)'::REGPROCEDURE, 'EXECUTE')
    OR has_function_privilege('authenticated', 'platform.case_deadline_watch_run_v1(uuid,date,boolean,integer)'::REGPROCEDURE, 'EXECUTE')
    OR has_function_privilege('authenticated', 'platform_private.case_deadline_watch_rows(uuid,date)'::REGPROCEDURE, 'EXECUTE') THEN
    RAISE EXCEPTION 'a450_posture: the watch grants changed' USING ERRCODE = '55000';
  END IF;
END
$a450_verify$;

NOTIFY pgrst, 'reload schema';

COMMIT;
