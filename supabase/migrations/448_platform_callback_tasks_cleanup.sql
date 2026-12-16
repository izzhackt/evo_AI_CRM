-- 448_platform_callback_tasks_cleanup — автоматические задачи «Перезвонить клиенту»: кому они уходят, когда
-- закрываются и как убрать накопившуюся кучу (решение владельца 16.12.2026).
-- Зачем. Задачи «Перезвонить» от телефонии (298/300) копились: на проде из открытых задач сотрудников
-- почти все — они, большинство на общем системном администраторе, многие старше недели. Владелец решил:
--  (1) закрывать автоматические «Перезвонить» старше семи дней и закрывать их при ЛЮБОМ контакте с клиентом,
--      а не только после отвеченного звонка;
--  (2) отдавать их продажам: владельцу лида или менеджеру продаж, а не администратору.
-- Слияние само ничего не включает: тик по-прежнему закрыт флагами настроек телефонии; миграция один раз
-- чистит уже накопленное (в чистой цепочке таких строк нет — там она ничего не делает).
--
-- Что делает:
--  * Маршрутизация (telephony_pick_assignee): кандидаты (кто нажал результат, владелец лида, получатель
--    эскалаций) → менеджер продаж → только потом администратор. Менеджер — активный сотрудник с
--    неотозванной ролью, у которой workflow_key = 'sales_manager' (по коду, не по подписи), который может
--    получить задачу; живой человек раньше системного администратора, из нескольких — у кого меньше
--    открытых «Перезвонить», при равенстве — по id. Это же правило даёт «Проверить звонок» и подсказку
--    руководителю (telephony_head_assignee).
--  * Закрытие при контакте (шаг 4a тика, не больше p_limit за минуту, идемпотентно): после создания
--    задачи сотрудник написал клиенту в WhatsApp или Instagram (исходящее сообщение разговора клиента или
--    лида; автоответ ИИ не считается) — задача done, причина contacted; либо лид ушёл из открытых
--    (закрыт, отказ, передан) — задача отменяется, причина lead_closed. «Перезвонить» с явным днём из
--    результата звонка письмом раньше этого дня не закрывается. Ответ по телефону закрывает как раньше.
--  * Срок (шаг 4b тика): открытая «Перезвонить», чей день срока по Asia/Bishkek больше семи дней назад,
--    отменяется с причиной stale — куча не вырастет снова.
--  * telephony_task_links.closed_reason принимает три новые причины; telephony_task_close их знает.
--  * Разовая чистка (внизу): просроченные больше недели открытые «Перезвонить» отменяются (stale); остальные
--    открытые «Перезвонить» на системном администраторе переходят к результату новой маршрутизации.
--    Каждая правка — обычное событие задачи (версия растёт) и строка журнала; новый исполнитель — автор
--    события, поэтому сотни уведомлений «назначена» ему не сыплются.
-- Повторный запуск целой миграции отказывает (a448_already_applied), ничего не меняя.
BEGIN;

DO $a448_guard$
BEGIN
  IF to_regprocedure('platform_private.telephony_pick_assignee(uuid,uuid[])') IS NULL
    OR to_regprocedure('platform_private.telephony_task_close(uuid,uuid,text,uuid)') IS NULL
    OR to_regprocedure('platform_private.telephony_task_assignee_ok(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.telephony_call_responsible(uuid,uuid,uuid,uuid)') IS NULL
    OR to_regprocedure('platform.telephony_automation_tick_v1(uuid,integer)') IS NULL
    OR to_regclass('platform_private.telephony_task_links') IS NULL
    OR to_regclass('platform.staff_role_definitions') IS NULL
    OR to_regclass('platform.manual_send_authorizations') IS NULL THEN
    RAISE EXCEPTION 'a448_anchor_drift: migrations 298 and 300 (telephony) are not applied' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform_private.telephony_sales_manager_assignee(uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'a448_already_applied' USING ERRCODE = '55000';
  END IF;
END
$a448_guard$;

-- ---------------------------------------------------------------------------
-- Новые причины закрытия связи.
-- ---------------------------------------------------------------------------
ALTER TABLE platform_private.telephony_task_links DROP CONSTRAINT telephony_task_links_closed_reason_check;
ALTER TABLE platform_private.telephony_task_links ADD CONSTRAINT telephony_task_links_closed_reason_check
  CHECK (closed_reason IN ('task_done', 'answered_call', 'replaced', 'cancelled', 'contacted', 'lead_closed', 'stale'));

-- ---------------------------------------------------------------------------
-- Маршрутизация: менеджер продаж раньше администратора.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.telephony_sales_manager_assignee(p_org UUID)
RETURNS UUID LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE v_candidate UUID;
BEGIN
  FOR v_candidate IN SELECT m.id FROM platform.organization_memberships m
    WHERE m.organization_id = p_org AND m.status = 'active'
      AND EXISTS (SELECT 1 FROM platform.staff_role_assignments a
        JOIN platform.staff_role_definitions r ON r.organization_id = a.organization_id AND r.id = a.role_id
        WHERE a.organization_id = m.organization_id AND a.membership_id = m.id AND a.revoked_at IS NULL
          AND r.status = 'active' AND r.workflow_key = 'sales_manager')
    ORDER BY m.is_system_admin,
      (SELECT count(*) FROM platform_private.telephony_task_links l
        JOIN platform.staff_tasks t ON t.organization_id = l.organization_id AND t.id = l.task_id
        WHERE l.organization_id = m.organization_id AND l.closed_at IS NULL AND t.status = 'open'
          AND t.assignee_membership_id = m.id AND l.kind IN ('missed_callback', 'no_answer_callback', 'result_callback')),
      m.id
  LOOP
    IF platform_private.telephony_task_assignee_ok(p_org, v_candidate) THEN
      RETURN v_candidate;
    END IF;
  END LOOP;
  RETURN NULL;
END
$$;

-- Первый из кандидатов, кто может получить задачу; иначе менеджер продаж; иначе первый подходящий
-- администратор (по дате создания, затем id); иначе NULL.
CREATE OR REPLACE FUNCTION platform_private.telephony_pick_assignee(p_org UUID, p_candidates UUID[])
RETURNS UUID LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE v_candidate UUID;
BEGIN
  FOREACH v_candidate IN ARRAY COALESCE(p_candidates, ARRAY[]::UUID[]) LOOP
    IF v_candidate IS NOT NULL AND platform_private.telephony_task_assignee_ok(p_org, v_candidate) THEN
      RETURN v_candidate;
    END IF;
  END LOOP;
  v_candidate := platform_private.telephony_sales_manager_assignee(p_org);
  IF v_candidate IS NOT NULL THEN
    RETURN v_candidate;
  END IF;
  FOR v_candidate IN SELECT m.id FROM platform.organization_memberships m
    WHERE m.organization_id = p_org AND m.is_system_admin AND m.status = 'active'
    ORDER BY m.created_at, m.id LOOP
    IF platform_private.telephony_task_assignee_ok(p_org, v_candidate) THEN
      RETURN v_candidate;
    END IF;
  END LOOP;
  RETURN NULL;
END
$$;

-- Смена исполнителя открытой системной задачи: версия растёт, событие (автор — новый исполнитель, поэтому
-- уведомления «назначена» нет) и строка журнала от имени system. Возвращает TRUE, если задача перешла.
CREATE FUNCTION platform_private.telephony_task_reassign(p_org UUID, p_task_id UUID, p_to UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_old platform.staff_tasks; v_new platform.staff_tasks; v_at TIMESTAMPTZ := clock_timestamp();
  v_profile UUID; v_req UUID;
BEGIN
  SELECT * INTO v_old FROM platform.staff_tasks t WHERE t.organization_id = p_org AND t.id = p_task_id FOR UPDATE;
  IF NOT FOUND OR v_old.status <> 'open' OR v_old.assignee_membership_id = p_to
     OR NOT platform_private.telephony_task_assignee_ok(p_org, p_to) THEN
    RETURN FALSE;
  END IF;
  UPDATE platform.staff_tasks t SET assignee_membership_id = p_to, version = t.version + 1, updated_at = v_at
  WHERE t.id = v_old.id RETURNING * INTO v_new;
  SELECT m.profile_id INTO v_profile FROM platform.organization_memberships m
  WHERE m.organization_id = p_org AND m.id = p_to;
  v_req := platform_private.p3c_request_child_id(v_new.id, 'telephony-reassign:' || v_new.version::TEXT);
  INSERT INTO platform.staff_task_events (organization_id, staff_task_id, actor_membership_id, actor_profile_id, action,
    version, before_state, after_state, request_id, created_at)
  VALUES (p_org, v_new.id, p_to, v_profile, 'edit', v_new.version, to_jsonb(v_old), to_jsonb(v_new), v_req, v_at);
  INSERT INTO platform.audit_events (organization_id, actor_kind, actor_profile_id, actor_principal, action,
    resource_type, resource_id, before_state, after_state, reason, request_id, created_at)
  VALUES (p_org, 'system', NULL, 'telephony-automation', 'staff.task.edit', 'staff_task', v_new.id, NULL,
    jsonb_build_object('staff_task_id', v_new.id, 'version', v_new.version::TEXT, 'assigneeMembershipId', p_to),
    'Телефония: «Перезвонить» передана продажам', v_req, v_at);
  RETURN TRUE;
END
$$;

-- ---------------------------------------------------------------------------
-- Закрытие связи и тик с новыми шагами 4a (контакт) и 4b (срок).
-- ---------------------------------------------------------------------------
-- Закрытие связи и её задачи. Причины: answered_call и contacted (задача done), replaced, cancelled,
-- lead_closed и stale (задача cancelled). Если задачу уже закрыл человек — связь закрывается как
-- task_done без записей о задаче. Возвращает TRUE, если связь была открыта.
CREATE OR REPLACE FUNCTION platform_private.telephony_task_close(p_org UUID, p_link_id UUID, p_reason TEXT, p_call_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  l platform_private.telephony_task_links%ROWTYPE; v_old platform.staff_tasks; v_new platform.staff_tasks;
  v_at TIMESTAMPTZ := clock_timestamp(); v_profile UUID; v_req UUID; v_reason TEXT := p_reason;
BEGIN
  IF p_reason IS NULL OR p_reason NOT IN ('answered_call', 'replaced', 'cancelled', 'contacted', 'lead_closed', 'stale') THEN
    RAISE EXCEPTION 'telephony_task_close_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO l FROM platform_private.telephony_task_links x
  WHERE x.organization_id = p_org AND x.id = p_link_id AND x.closed_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;
  SELECT * INTO v_old FROM platform.staff_tasks t WHERE t.organization_id = p_org AND t.id = l.task_id FOR UPDATE;
  IF FOUND AND v_old.status NOT IN ('done', 'cancelled') THEN
    UPDATE platform.staff_tasks t SET
      status = CASE WHEN p_reason IN ('answered_call', 'contacted') THEN 'done'::platform.case_task_status
        ELSE 'cancelled'::platform.case_task_status END,
      version = t.version + 1, updated_at = v_at
    WHERE t.id = v_old.id RETURNING * INTO v_new;
    SELECT p.id INTO v_profile FROM platform.organization_memberships m JOIN platform.profiles p ON p.id = m.profile_id
    WHERE m.organization_id = p_org AND m.id = v_new.assignee_membership_id;
    v_req := platform_private.p3c_request_child_id(v_new.id, 'telephony-close:' || v_new.version::TEXT);
    INSERT INTO platform.staff_task_events (organization_id, staff_task_id, actor_membership_id, actor_profile_id, action,
      version, before_state, after_state, request_id, created_at)
    VALUES (p_org, v_new.id, v_new.assignee_membership_id, v_profile, 'status', v_new.version, to_jsonb(v_old),
      to_jsonb(v_new), v_req, v_at);
    INSERT INTO platform.audit_events (organization_id, actor_kind, actor_profile_id, actor_principal, action,
      resource_type, resource_id, before_state, after_state, reason, request_id, created_at)
    VALUES (p_org, 'system', NULL, 'telephony-automation', 'staff.task.status', 'staff_task', v_new.id, NULL,
      jsonb_build_object('staff_task_id', v_new.id, 'version', v_new.version::TEXT, 'status', v_new.status,
        'reason', p_reason, 'callId', p_call_id, 'kind', l.kind),
      'Телефония: задача закрыта автоматически', v_req, v_at);
  ELSE
    v_reason := 'task_done';
  END IF;
  UPDATE platform_private.telephony_task_links x SET closed_at = v_at, closed_reason = v_reason,
    closed_call_id = CASE WHEN v_reason = 'task_done' THEN NULL ELSE p_call_id END
  WHERE x.id = l.id;
  RETURN TRUE;
END
$$;

CREATE OR REPLACE FUNCTION platform.telephony_automation_tick_v1(p_organization_id UUID, p_limit INTEGER DEFAULT 100)
RETURNS JSONB
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  s platform_private.telephony_settings%ROWTYPE; v_now TIMESTAMPTZ; v_today DATE; r RECORD; v_outcome TEXT;
  v_trip TEXT := NULL; v_synced INTEGER := 0;
  v_cb_created INTEGER := 0; v_cb_closed INTEGER := 0; v_contacted INTEGER := 0; v_lead_closed INTEGER := 0;
  v_stale INTEGER := 0; v_created INTEGER := 0; v_merged INTEGER := 0;
  v_closed INTEGER := 0; v_marked INTEGER := 0; v_skipped INTEGER := 0; v_failed INTEGER := 0;
  v_sqlstate TEXT; v_constraint TEXT; v_column TEXT; v_error TEXT := NULL;
BEGIN
  IF (SELECT auth.jwt() ->> 'role') IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role is required' USING ERRCODE = '42501';
  END IF;
  IF p_organization_id IS NULL OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 1000 THEN
    RAISE EXCEPTION 'telephony_invalid_request' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM platform.organizations o WHERE o.id = p_organization_id) THEN
    RAISE EXCEPTION 'telephony_unknown_organization' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO s FROM platform_private.telephony_settings x WHERE x.organization_id = p_organization_id;
  IF NOT FOUND OR NOT s.projection_enabled OR NOT s.missed_task_enabled THEN
    RETURN jsonb_build_object('status', 'disabled');
  END IF;
  -- Один тик на организацию: второй параллельный запуск уходит, не дублируя работу.
  IF NOT pg_try_advisory_xact_lock(hashtextextended('telephony-automation:' || p_organization_id::TEXT, 0)) THEN
    RETURN jsonb_build_object('status', 'busy');
  END IF;
  v_now := clock_timestamp();
  v_today := (v_now AT TIME ZONE 'Asia/Bishkek')::DATE;

  -- 0. Задачу закрыл человек — связь закрывается, иначе она мешала бы следующей задаче.
  UPDATE platform_private.telephony_task_links l SET closed_at = v_now, closed_reason = 'task_done'
  FROM platform.staff_tasks t
  WHERE l.organization_id = p_organization_id AND l.closed_at IS NULL
    AND t.organization_id = l.organization_id AND t.id = l.task_id AND t.status IN ('done', 'cancelled');
  GET DIAGNOSTICS v_synced = ROW_COUNT;

  -- 1. Результат «Перезвонить» + день, по которому задачи ещё нет.
  FOR r IN SELECT c.id FROM platform_private.telephony_calls c
    WHERE c.organization_id = p_organization_id AND c.result_code = 'callback' AND c.result_callback_on >= v_today
      AND c.client_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM platform_private.telephony_task_links l
        WHERE l.organization_id = c.organization_id AND l.kind = 'result_callback' AND l.call_id = c.id
          AND l.created_at >= c.result_at)
    ORDER BY c.result_at, c.id
    LIMIT p_limit
    FOR UPDATE OF c SKIP LOCKED
  LOOP
    BEGIN
      IF platform_private.telephony_automation_result_callback(p_organization_id, r.id) = 'created' THEN
        v_cb_created := v_cb_created + 1;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_constraint = CONSTRAINT_NAME, v_column = COLUMN_NAME;
      v_error := platform_private.telephony_error_code(v_sqlstate, v_constraint, v_column);
      v_failed := v_failed + 1;
    END;
  END LOOP;

  -- 2. «Не интересно»: открытые «Перезвонить» клиента закрываются, лид остаётся как есть.
  FOR r IN SELECT DISTINCT ON (l.id) l.id AS link_id, c.id AS call_id
    FROM platform_private.telephony_task_links l
    JOIN platform_private.telephony_calls c ON c.organization_id = l.organization_id AND c.client_id = l.client_id
      AND c.result_code = 'not_interested' AND c.result_at > l.created_at
    WHERE l.organization_id = p_organization_id AND l.closed_at IS NULL
      AND l.kind IN ('missed_callback', 'no_answer_callback', 'result_callback', 'no_answer_hint')
    ORDER BY l.id, c.result_at DESC
    LIMIT p_limit
  LOOP
    BEGIN
      IF platform_private.telephony_task_close(p_organization_id, r.link_id, 'cancelled', r.call_id) THEN
        v_cb_closed := v_cb_closed + 1;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_constraint = CONSTRAINT_NAME, v_column = COLUMN_NAME;
      v_error := platform_private.telephony_error_code(v_sqlstate, v_constraint, v_column);
      v_failed := v_failed + 1;
    END;
  END LOOP;

  -- 3. Результат «Перезвонить» изменён на другой (или убран): задача по нему отменяется.
  FOR r IN SELECT l.id AS link_id FROM platform_private.telephony_task_links l
    JOIN platform_private.telephony_calls c ON c.organization_id = l.organization_id AND c.id = l.call_id
    WHERE l.organization_id = p_organization_id AND l.closed_at IS NULL AND l.kind = 'result_callback'
      AND c.result_code IS DISTINCT FROM 'callback'
    LIMIT p_limit
  LOOP
    BEGIN
      IF platform_private.telephony_task_close(p_organization_id, r.link_id, 'cancelled', NULL) THEN
        v_cb_closed := v_cb_closed + 1;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_constraint = CONSTRAINT_NAME, v_column = COLUMN_NAME;
      v_error := platform_private.telephony_error_code(v_sqlstate, v_constraint, v_column);
      v_failed := v_failed + 1;
    END;
  END LOOP;

  -- 4. Звонок, по которому создана задача, сверка позже признала отвеченным.
  --    «Недозвон» у отвеченного звонка снимается: результат ответа ставит сотрудник (T5).
  UPDATE platform_private.telephony_calls c SET result_code = NULL, result_at = NULL, updated_at = clock_timestamp()
  WHERE c.organization_id = p_organization_id AND c.result_code = 'no_answer' AND c.outcome = 'answered';
  FOR r IN SELECT l.id AS link_id, l.call_id FROM platform_private.telephony_task_links l
    JOIN platform_private.telephony_calls c ON c.organization_id = l.organization_id AND c.id = l.call_id
    WHERE l.organization_id = p_organization_id AND l.closed_at IS NULL
      AND l.kind IN ('missed_callback', 'no_answer_callback', 'verify_call') AND c.outcome = 'answered'
    LIMIT p_limit
  LOOP
    BEGIN
      IF platform_private.telephony_task_close(p_organization_id, r.link_id, 'answered_call', r.call_id) THEN
        v_closed := v_closed + 1;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_constraint = CONSTRAINT_NAME, v_column = COLUMN_NAME;
      v_error := platform_private.telephony_error_code(v_sqlstate, v_constraint, v_column);
      v_failed := v_failed + 1;
    END;
  END LOOP;

  -- 4a. Любой контакт с клиентом закрывает «Перезвонить»: после создания задачи сотрудник написал клиенту
  --     в WhatsApp или Instagram (автоответ ИИ не считается), либо лид ушёл из открытых. Задача «Перезвонить»
  --     с явным днём (результат звонка) не закрывается письмом раньше этого дня. Ответ на звонок — шаг 5.
  FOR r IN SELECT l.id AS link_id,
      NOT EXISTS (SELECT 1 FROM platform.communication_conversations cv
        JOIN platform.communication_messages m ON m.organization_id = cv.organization_id AND m.conversation_id = cv.id
        WHERE cv.organization_id = l.organization_id
          AND (cv.canonical_client_id = l.client_id OR cv.canonical_lead_id = l.lead_id)
          AND m.direction = 'outbound'
          AND m.created_at > GREATEST(l.created_at, CASE WHEN l.kind = 'result_callback' THEN t.due_at END)
          AND NOT EXISTS (SELECT 1 FROM platform.manual_send_authorizations a
            WHERE a.organization_id = m.organization_id AND a.id = m.manual_send_authorization_id
              AND a.kind = 'ai_autosend')) AS by_lead
    FROM platform_private.telephony_task_links l
    JOIN platform.staff_tasks t ON t.organization_id = l.organization_id AND t.id = l.task_id
    WHERE l.organization_id = p_organization_id AND l.closed_at IS NULL AND t.status = 'open'
      AND l.kind IN ('missed_callback', 'no_answer_callback', 'result_callback')
      AND (EXISTS (SELECT 1 FROM platform.leads ld
          WHERE ld.organization_id = l.organization_id AND ld.id = l.lead_id AND ld.lifecycle_state <> 'open')
        OR EXISTS (SELECT 1 FROM platform.communication_conversations cv
          JOIN platform.communication_messages m ON m.organization_id = cv.organization_id AND m.conversation_id = cv.id
          WHERE cv.organization_id = l.organization_id
            AND (cv.canonical_client_id = l.client_id OR cv.canonical_lead_id = l.lead_id)
            AND m.direction = 'outbound'
            AND m.created_at > GREATEST(l.created_at, CASE WHEN l.kind = 'result_callback' THEN t.due_at END)
            AND NOT EXISTS (SELECT 1 FROM platform.manual_send_authorizations a
              WHERE a.organization_id = m.organization_id AND a.id = m.manual_send_authorization_id
                AND a.kind = 'ai_autosend')))
    ORDER BY l.created_at, l.id
    LIMIT p_limit
  LOOP
    BEGIN
      IF platform_private.telephony_task_close(p_organization_id, r.link_id,
           CASE WHEN r.by_lead THEN 'lead_closed' ELSE 'contacted' END, NULL) THEN
        IF r.by_lead THEN v_lead_closed := v_lead_closed + 1; ELSE v_contacted := v_contacted + 1; END IF;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_constraint = CONSTRAINT_NAME, v_column = COLUMN_NAME;
      v_error := platform_private.telephony_error_code(v_sqlstate, v_constraint, v_column);
      v_failed := v_failed + 1;
    END;
  END LOOP;

  -- 4b. Срок «Перезвонить» давно вышел (больше семи дней по местному дню): задача отменяется, чтобы куча не росла.
  FOR r IN SELECT l.id AS link_id FROM platform_private.telephony_task_links l
    JOIN platform.staff_tasks t ON t.organization_id = l.organization_id AND t.id = l.task_id
    WHERE l.organization_id = p_organization_id AND l.closed_at IS NULL AND t.status = 'open'
      AND l.kind IN ('missed_callback', 'no_answer_callback', 'result_callback')
      AND COALESCE((t.due_at AT TIME ZONE 'Asia/Bishkek')::DATE, t.due_on) < v_today - 7
    ORDER BY l.created_at, l.id
    LIMIT p_limit
  LOOP
    BEGIN
      IF platform_private.telephony_task_close(p_organization_id, r.link_id, 'stale', NULL) THEN
        v_stale := v_stale + 1;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_constraint = CONSTRAINT_NAME, v_column = COLUMN_NAME;
      v_error := platform_private.telephony_error_code(v_sqlstate, v_constraint, v_column);
      v_failed := v_failed + 1;
    END;
  END LOOP;

  -- 5. Завершённые звонки без метки, старые вперёд; каждый — в своей точке сохранения.
  FOR r IN SELECT x.id FROM platform_private.telephony_calls x
    WHERE x.organization_id = p_organization_id AND x.settled_at IS NOT NULL AND x.automation_done_at IS NULL
      AND x.created_via <> 'backfill'
    ORDER BY x.settled_at, x.id
    LIMIT p_limit
    FOR UPDATE SKIP LOCKED
  LOOP
    BEGIN
      v_outcome := platform_private.telephony_automation_decide(p_organization_id, r.id);
      UPDATE platform_private.telephony_calls x SET automation_done_at = clock_timestamp(),
        automation_outcome = v_outcome, updated_at = clock_timestamp()
      WHERE x.organization_id = p_organization_id AND x.id = r.id;
      IF v_outcome IN ('task_created', 'no_answer_task') THEN
        v_created := v_created + 1;
      ELSIF v_outcome = 'task_merged' THEN
        v_merged := v_merged + 1;
      ELSIF v_outcome = 'tasks_closed' THEN
        v_closed := v_closed + 1;
      ELSIF v_outcome = 'no_answer_marked' THEN
        v_marked := v_marked + 1;
      ELSE
        v_skipped := v_skipped + 1;
      END IF;
    EXCEPTION
      WHEN SQLSTATE 'PT429' THEN
        v_trip := substr(SQLERRM, length('telephony_ceiling_') + 1);
        EXIT;
      WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_constraint = CONSTRAINT_NAME, v_column = COLUMN_NAME;
        v_error := platform_private.telephony_error_code(v_sqlstate, v_constraint, v_column);
        v_failed := v_failed + 1;
    END;
  END LOOP;

  IF v_trip IS NOT NULL THEN
    PERFORM platform_private.telephony_automation_trip(p_organization_id, v_trip);
  END IF;
  RETURN jsonb_build_object('status', CASE WHEN v_trip IS NULL THEN 'ok' ELSE 'stopped' END,
    'stop_code', v_trip, 'synced', v_synced, 'callback_tasks', v_cb_created, 'cancelled', v_cb_closed,
    'created', v_created, 'merged', v_merged, 'closed', v_closed, 'contacted', v_contacted,
    'lead_closed', v_lead_closed, 'stale', v_stale, 'marked', v_marked, 'skipped', v_skipped,
    'failed', v_failed, 'last_error_code', v_error);
END
$$;

-- ---------------------------------------------------------------------------
-- Чистка, права и самопроверка.
-- ---------------------------------------------------------------------------
-- Разовая чистка: сначала отмена просроченного (stale), потом передача оставшегося продажам. Строка, на которой
-- чистка споткнулась, пропускается с предупреждением и не ломает слияние. Функция остаётся: она идемпотентна,
-- и на ней держится тест миграции.
CREATE FUNCTION platform_private.telephony_callback_cleanup()
RETURNS JSONB
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  r RECORD; v_today DATE := (clock_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE; v_to UUID;
  v_stale INTEGER := 0; v_moved INTEGER := 0;
BEGIN
  FOR r IN SELECT l.organization_id, l.id AS link_id FROM platform_private.telephony_task_links l
    JOIN platform.staff_tasks t ON t.organization_id = l.organization_id AND t.id = l.task_id
    WHERE l.closed_at IS NULL AND t.status = 'open' AND l.kind IN ('missed_callback', 'no_answer_callback', 'result_callback')
      AND COALESCE((t.due_at AT TIME ZONE 'Asia/Bishkek')::DATE, t.due_on) < v_today - 7
    ORDER BY l.created_at, l.id
  LOOP
    BEGIN
      IF platform_private.telephony_task_close(r.organization_id, r.link_id, 'stale', NULL) THEN
        v_stale := v_stale + 1;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'a448_cleanup_stale_skipped: %', SQLSTATE;
    END;
  END LOOP;
  FOR r IN SELECT l.organization_id, l.task_id, l.client_id, l.lead_id FROM platform_private.telephony_task_links l
    JOIN platform.staff_tasks t ON t.organization_id = l.organization_id AND t.id = l.task_id
    JOIN platform.organization_memberships m ON m.organization_id = t.organization_id AND m.id = t.assignee_membership_id
    WHERE l.closed_at IS NULL AND t.status = 'open' AND m.is_system_admin
      AND l.kind IN ('missed_callback', 'no_answer_callback', 'result_callback')
    ORDER BY l.created_at, l.id
  LOOP
    BEGIN
      v_to := platform_private.telephony_call_responsible(r.organization_id, r.client_id, r.lead_id, NULL);
      IF v_to IS NOT NULL AND NOT EXISTS (SELECT 1 FROM platform.organization_memberships x
          WHERE x.organization_id = r.organization_id AND x.id = v_to AND x.is_system_admin)
         AND platform_private.telephony_task_reassign(r.organization_id, r.task_id, v_to) THEN
        v_moved := v_moved + 1;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'a448_cleanup_reassign_skipped: %', SQLSTATE;
    END;
  END LOOP;
  RETURN jsonb_build_object('stale', v_stale, 'moved', v_moved);
END
$$;

DO $a448_acl$
DECLARE f REGPROCEDURE;
BEGIN
  FOR f IN SELECT p.oid::REGPROCEDURE FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'platform_private' AND p.proname IN ('telephony_sales_manager_assignee', 'telephony_task_reassign',
      'telephony_callback_cleanup') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent', f);
  END LOOP;
END
$a448_acl$;

REVOKE ALL ON FUNCTION platform.telephony_automation_tick_v1(UUID, INTEGER)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT EXECUTE ON FUNCTION platform.telephony_automation_tick_v1(UUID, INTEGER) TO service_role;

DO $a448_run$
DECLARE v_result JSONB;
BEGIN
  v_result := platform_private.telephony_callback_cleanup();
  RAISE NOTICE 'a448 cleanup: %', v_result;
END
$a448_run$;

DO $a448_verify$
DECLARE f REGPROCEDURE; p pg_catalog.pg_proc%ROWTYPE;
BEGIN
  FOR f IN SELECT x.oid::REGPROCEDURE FROM pg_catalog.pg_proc x
    JOIN pg_catalog.pg_namespace n ON n.oid = x.pronamespace
    WHERE n.nspname = 'platform_private' AND x.proname LIKE 'telephony\_%' LOOP
    SELECT * INTO p FROM pg_catalog.pg_proc WHERE oid = f;
    IF has_function_privilege('anon', p.oid, 'EXECUTE')
      OR has_function_privilege('authenticated', p.oid, 'EXECUTE')
      OR has_function_privilege('service_role', p.oid, 'EXECUTE')
      OR has_function_privilege('supabase_auth_admin', p.oid, 'EXECUTE')
      OR has_function_privilege('evo_ai_agent', p.oid, 'EXECUTE')
      OR EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0)
      OR p.proconfig IS DISTINCT FROM ARRAY['search_path=""']::TEXT[] THEN
      RAISE EXCEPTION 'a448_private_function_posture: %', f USING ERRCODE = '55000';
    END IF;
  END LOOP;
  SELECT * INTO p FROM pg_catalog.pg_proc WHERE oid = 'platform.telephony_automation_tick_v1(uuid,integer)'::regprocedure;
  IF NOT p.prosecdef OR p.proconfig IS DISTINCT FROM ARRAY['search_path=""']::TEXT[]
    OR NOT has_function_privilege('service_role', p.oid, 'EXECUTE')
    OR has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'a448_tick_posture' USING ERRCODE = '55000';
  END IF;
END
$a448_verify$;

COMMIT;
