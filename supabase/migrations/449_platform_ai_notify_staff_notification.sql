-- Migration 449: инструмент ИИ-агента `notify_staff` пишет уведомление в колокольчик, а не задачу.
--
-- Решение владельца 16.12.2026: «ИИ больше не создаёт задачи-отчёты. Сводка остаётся сводкой.» До этой миграции
-- `notify_staff` (317) ставил каждому получателю задачу «[ИИ] …» с высоким приоритетом и сроком «сегодня», поэтому
-- еженедельные сводки директора превращались в просроченные задачи. Теперь:
--  1. staff_notifications получает вид 'ai_notice' с двумя текстовыми колонками (заголовок и текст). Других связей
--     (задача, дело, чат, автор) у такой строки нет; видна она только своему получателю;
--  2. страница уведомлений (staff_notifications_page_v2) отдаёт ai_title / ai_body для этого вида;
--  3. platform.ai_agent_tool_notify_staff_v1 пишет уведомление каждому получателю: выбор получателей (staff_id / role /
--     direction), потолок в 10 человек, повтор по dedupe_key за 24 часа и запись в журнал платформы прежние; ответ
--     {created:[{staff_id, notification_id}], deduplicated} (раньше task_id). `create_task` не меняется;
--  4. разовая чистка: открытые задачи, которые поставил именно `notify_staff`, отменяются обычным путём (событие
--     staff_task_events + запись в журнале); задачи определяются по журналу платформы (`ai.agent.tool.write`,
--     tool = 'notify_staff'), а не по тексту названия. Уведомления о них отмечаются прочитанными. На чистой цепочке
--     журнала нет, чистка ничего не делает.
--
-- Forward-only. Повторный запуск: a449_already_applied (55000).
BEGIN;

DO $a449_guard$
BEGIN
  IF to_regclass('platform.staff_notifications') IS NULL
    OR to_regprocedure('platform.ai_agent_tool_notify_staff_v1(uuid,text,jsonb)') IS NULL
    OR to_regprocedure('platform.staff_notifications_page_v2(uuid,timestamp with time zone,uuid)') IS NULL
    OR to_regprocedure('platform_private.staff_notification_visible(platform.staff_notifications)') IS NULL
    OR to_regprocedure('platform_private.staff_notification_visible_as(platform.staff_notifications,uuid)') IS NULL
    OR to_regprocedure('platform_private.p7a_safe_audit_resource_types()') IS NULL
    OR to_regprocedure('platform_private.ai_agent_staff_assignable(uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'a449_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'platform' AND table_name = 'staff_notifications' AND column_name = 'ai_title') THEN
    RAISE EXCEPTION 'a449_already_applied' USING ERRCODE = '55000';
  END IF;
END
$a449_guard$;

-- ---------------------------------------------------------------------------
-- 1) Вид 'ai_notice': колонки и CHECK (прежние виды как в 358, дословно).
-- ---------------------------------------------------------------------------
ALTER TABLE platform.staff_notifications ADD COLUMN ai_title TEXT, ADD COLUMN ai_body TEXT;
ALTER TABLE platform.staff_notifications DROP CONSTRAINT staff_notifications_kind_check;
ALTER TABLE platform.staff_notifications DROP CONSTRAINT staff_notifications_check;
ALTER TABLE platform.staff_notifications
  ADD CONSTRAINT staff_notifications_kind_check CHECK (kind IN (
    'task_assigned', 'task_updated', 'chat_mention', 'case_help',
    'case_task_assigned', 'task_due', 'case_message', 'student_receipt', 'ai_notice'
  )),
  ADD CONSTRAINT staff_notifications_check CHECK (
    (kind = 'case_help' AND help_request_id IS NOT NULL AND student_case_id IS NOT NULL
      AND message_id IS NULL AND staff_task_id IS NULL AND case_task_id IS NULL)
    OR (kind = 'chat_mention' AND message_id IS NOT NULL
      AND staff_task_id IS NULL AND help_request_id IS NULL AND student_case_id IS NULL AND case_task_id IS NULL)
    OR (kind IN ('task_assigned', 'task_updated') AND staff_task_id IS NOT NULL
      AND message_id IS NULL AND help_request_id IS NULL AND student_case_id IS NULL AND case_task_id IS NULL)
    OR (kind = 'case_task_assigned' AND case_task_id IS NOT NULL AND student_case_id IS NOT NULL
      AND staff_task_id IS NULL AND message_id IS NULL AND help_request_id IS NULL)
    OR (kind = 'task_due' AND help_request_id IS NULL AND message_id IS NULL AND student_case_id IS NULL
      AND ((staff_task_id IS NOT NULL AND case_task_id IS NULL) OR (staff_task_id IS NULL AND case_task_id IS NOT NULL)))
    OR (kind = 'case_message' AND student_case_id IS NOT NULL AND actor_membership_id IS NOT NULL
      AND message_id IS NULL AND staff_task_id IS NULL AND help_request_id IS NULL AND case_task_id IS NULL)
    OR (kind = 'student_receipt' AND student_case_id IS NOT NULL AND actor_membership_id IS NOT NULL
      AND message_id IS NULL AND staff_task_id IS NULL AND help_request_id IS NULL AND case_task_id IS NULL)
    OR (kind = 'ai_notice' AND message_id IS NULL AND staff_task_id IS NULL AND help_request_id IS NULL
      AND student_case_id IS NULL AND case_task_id IS NULL AND actor_membership_id IS NULL)
  ),
  ADD CONSTRAINT staff_notifications_ai_text_check CHECK (
    (kind = 'ai_notice' AND ai_title IS NOT NULL AND char_length(btrim(ai_title)) BETWEEN 1 AND 200
      AND ai_body IS NOT NULL AND char_length(btrim(ai_body)) BETWEEN 1 AND 3000)
    OR (kind <> 'ai_notice' AND ai_title IS NULL AND ai_body IS NULL)
  );

-- ---------------------------------------------------------------------------
-- 2) Видимость (обе формы) и страница уведомлений: точечные замены с проверкой якорей (приём 358 / 360).
-- ---------------------------------------------------------------------------
DO $a449_visible$
DECLARE
  v_def TEXT;
  v_from CONSTANT TEXT := 'OR (n.kind = ''case_message'' AND platform_private.staff_can_access(';
BEGIN
  v_def := pg_catalog.pg_get_functiondef('platform_private.staff_notification_visible(platform.staff_notifications)'::regprocedure);
  IF (length(v_def) - length(replace(v_def, v_from, ''))) / length(v_from) <> 1 THEN
    RAISE EXCEPTION 'a449_anchor_drift: staff_notification_visible' USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(v_def, v_from, E'OR n.kind = ''ai_notice''\n        ' || v_from);
  v_def := pg_catalog.pg_get_functiondef('platform_private.staff_notification_visible_as(platform.staff_notifications,uuid)'::regprocedure);
  IF (length(v_def) - length(replace(v_def, v_from, ''))) / length(v_from) <> 1 THEN
    RAISE EXCEPTION 'a449_anchor_drift: staff_notification_visible_as' USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(v_def, v_from, E'OR n.kind = ''ai_notice''\n    ' || v_from);
END
$a449_visible$;

DO $a449_page$
DECLARE
  v_def TEXT;
  v_from CONSTANT TEXT := $f$ELSE '{}'::JSONB END AS item$f$;
  v_to CONSTANT TEXT := $t$ELSE '{}'::JSONB END
        || CASE WHEN n.kind = 'ai_notice' THEN jsonb_build_object('ai_title', n.ai_title, 'ai_body', n.ai_body)
          ELSE '{}'::JSONB END AS item$t$;
BEGIN
  v_def := pg_catalog.pg_get_functiondef('platform.staff_notifications_page_v2(uuid,timestamp with time zone,uuid)'::regprocedure);
  IF (length(v_def) - length(replace(v_def, v_from, ''))) / length(v_from) <> 1 THEN
    RAISE EXCEPTION 'a449_anchor_drift: staff_notifications_page_v2' USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(v_def, v_from, v_to);
END
$a449_page$;

-- Журнал: новый тип объекта для списка безопасных типов (приём 358 / 360 - переименовать и объединить).
ALTER FUNCTION platform_private.p7a_safe_audit_resource_types() RENAME TO p7a_safe_audit_resource_types_pre_ai_notify;
CREATE FUNCTION platform_private.p7a_safe_audit_resource_types()
RETURNS TEXT[] LANGUAGE SQL IMMUTABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT pg_catalog.array_agg(DISTINCT allowed.resource_type ORDER BY allowed.resource_type)
  FROM pg_catalog.unnest(
    platform_private.p7a_safe_audit_resource_types_pre_ai_notify() || ARRAY['staff_notification']::TEXT[]
  ) AS allowed(resource_type)
$$;
REVOKE ALL ON FUNCTION
  platform_private.p7a_safe_audit_resource_types_pre_ai_notify(),
  platform_private.p7a_safe_audit_resource_types()
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;

-- ---------------------------------------------------------------------------
-- 3) notify_staff: уведомление вместо задачи. Сигнатура та же, права прежние (CREATE OR REPLACE их сохраняет).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION platform.ai_agent_tool_notify_staff_v1(p_organization_id UUID, p_agent_key TEXT, p_args JSONB)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  a platform_private.ai_agents; v_resp UUID; v_like TEXT; v_ids UUID[]; v_id UUID; v_note UUID; v_created JSONB := '[]'::JSONB;
  v_dedupe TEXT := p_args ->> 'dedupe_key'; v_skipped BOOLEAN := FALSE;
  v_title TEXT; v_body TEXT;
BEGIN
  a := platform_private.ai_agent_tool_begin(p_organization_id, p_agent_key, 'notify_staff', p_args);
  IF (p_args ? 'staff_id')::INTEGER + (p_args ? 'role')::INTEGER + (p_args ? 'direction')::INTEGER <> 1 THEN
    RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023';
  END IF;
  v_resp := platform_private.ai_agents_responsible(p_organization_id);
  IF v_resp IS NULL THEN
    RAISE EXCEPTION 'ai_agent_responsible_missing' USING ERRCODE = '55000';
  END IF;
  IF p_args ? 'staff_id' THEN
    v_ids := ARRAY[(p_args ->> 'staff_id')::UUID];
  ELSIF p_args ? 'role' THEN
    v_like := '%' || replace(replace(replace(lower(p_args ->> 'role'), '\', '\\'), '%', '\%'), '_', '\_') || '%';
    SELECT COALESCE(array_agg(DISTINCT ra.membership_id), ARRAY[]::UUID[]) INTO v_ids
    FROM platform.staff_role_assignments ra
    JOIN platform.staff_role_definitions d ON d.organization_id = ra.organization_id AND d.id = ra.role_id
    WHERE ra.organization_id = p_organization_id AND ra.revoked_at IS NULL AND lower(d.label) LIKE v_like;
  ELSE
    SELECT COALESCE(array_agg(DISTINCT sd.membership_id), ARRAY[]::UUID[]) INTO v_ids
    FROM platform.staff_direction_assignments sd
    WHERE sd.organization_id = p_organization_id AND sd.direction_code = p_args ->> 'direction';
  END IF;
  IF cardinality(v_ids) > 10 THEN
    RAISE EXCEPTION 'too_large' USING ERRCODE = '54001';
  END IF;
  SELECT COALESCE(array_agg(x.id ORDER BY x.id), ARRAY[]::UUID[]) INTO v_ids
  FROM unnest(v_ids) AS x(id) WHERE platform_private.ai_agent_staff_assignable(p_organization_id, x.id);
  IF cardinality(v_ids) = 0 THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  v_title := btrim(p_args ->> 'title');
  v_body := btrim(p_args ->> 'body');
  FOREACH v_id IN ARRAY v_ids LOOP
    IF v_dedupe IS NOT NULL AND platform_private.ai_agent_dedupe_get(p_organization_id, p_agent_key,
        'notify:' || v_dedupe || ':' || v_id::TEXT, INTERVAL '24 hours') IS NOT NULL THEN
      v_skipped := TRUE;
      CONTINUE;
    END IF;
    INSERT INTO platform.staff_notifications (organization_id, recipient_membership_id, event_key, kind, ai_title, ai_body)
    VALUES (p_organization_id, v_id, 'ai-notice:' || gen_random_uuid()::TEXT, 'ai_notice', v_title, v_body)
    RETURNING id INTO v_note;
    v_created := v_created || jsonb_build_array(jsonb_build_object('staff_id', v_id, 'notification_id', v_note));
    IF v_dedupe IS NOT NULL THEN
      PERFORM platform_private.ai_agent_dedupe_put(p_organization_id, p_agent_key, 'notify:' || v_dedupe || ':' || v_id::TEXT,
        jsonb_build_object('notification_id', v_note));
    END IF;
    PERFORM platform_private.ai_agent_audit(p_organization_id, NULL, p_agent_key, 'ai.agent.tool.write', 'staff_notification',
      v_note, NULL, jsonb_build_object('agentKey', p_agent_key, 'tool', 'notify_staff', 'notificationId', v_note),
      'ИИ-агент изменил данные: уведомление сотруднику');
  END LOOP;
  RETURN jsonb_build_object('created', v_created, 'deduplicated', v_skipped);
END
$$;

-- ---------------------------------------------------------------------------
-- 4) Разовая чистка: открытые задачи, поставленные `notify_staff` (по журналу платформы, не по названию).
--    Обычный путь отмены: статус cancelled, версия +1, событие 'status', запись журнала. Триггер уведомлений на
--    событии на время чистки выключен (отмена не должна шуметь), прежние уведомления о этих задачах прочитаны.
--    Функция остаётся: повторный вызов безопасен (уже отменённые не трогаются).
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.ai_notify_staff_tasks_cleanup_v1()
RETURNS INTEGER LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  r RECORD; v_at TIMESTAMPTZ := clock_timestamp(); v_new platform.staff_tasks; v_profile UUID; v_request UUID;
  v_ids UUID[] := ARRAY[]::UUID[];
BEGIN
  ALTER TABLE platform.staff_task_events DISABLE TRIGGER staff_task_event_notifications;
  FOR r IN
    SELECT t.* FROM platform.staff_tasks t
    WHERE t.status NOT IN ('done', 'cancelled')
      AND EXISTS (SELECT 1 FROM platform.audit_events e
        WHERE e.organization_id = t.organization_id AND e.resource_id = t.id AND e.resource_type = 'staff_task'
          AND e.action = 'ai.agent.tool.write' AND e.after_state ->> 'tool' = 'notify_staff')
    ORDER BY t.created_at, t.id
  LOOP
    SELECT m.profile_id INTO v_profile FROM platform.organization_memberships m
    WHERE m.organization_id = r.organization_id AND m.id = r.creator_membership_id;
    v_request := gen_random_uuid();
    UPDATE platform.staff_tasks SET status = 'cancelled', version = version + 1, updated_at = v_at
    WHERE id = r.id RETURNING * INTO v_new;
    INSERT INTO platform.staff_task_events (organization_id, staff_task_id, actor_membership_id, actor_profile_id, action,
      version, before_state, after_state, request_id, created_at)
    VALUES (r.organization_id, r.id, r.creator_membership_id, v_profile, 'status', v_new.version, to_jsonb(r),
      to_jsonb(v_new), v_request, v_at);
    INSERT INTO platform.audit_events (organization_id, actor_kind, actor_profile_id, actor_principal, action,
      resource_type, resource_id, before_state, after_state, reason, request_id)
    VALUES (r.organization_id, 'service', NULL, 'migration:449', 'staff.task.status', 'staff_task', r.id, NULL,
      jsonb_build_object('staff_task_id', r.id, 'version', v_new.version::TEXT, 'status', 'cancelled'),
      'Отмена задачи-уведомления ИИ: теперь это уведомление, а не задача', v_request);
    v_ids := v_ids || r.id;
  END LOOP;
  ALTER TABLE platform.staff_task_events ENABLE TRIGGER staff_task_event_notifications;
  UPDATE platform.staff_notifications n SET read_at = v_at
  WHERE n.staff_task_id = ANY (v_ids) AND n.read_at IS NULL;
  RETURN cardinality(v_ids);
END
$$;
REVOKE ALL ON FUNCTION platform_private.ai_notify_staff_tasks_cleanup_v1()
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;

SELECT platform_private.ai_notify_staff_tasks_cleanup_v1();

NOTIFY pgrst, 'reload schema';
COMMIT;
