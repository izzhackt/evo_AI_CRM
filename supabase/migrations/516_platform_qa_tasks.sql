-- Замечания проверки 30.12.2026 о задачах по делу.
--
--  1. Свой «Следующий шаг» сотрудника приходил ему в колокольчик задачей от администратора: задачу шага и её события
--     записывали на ответственного администратора. Теперь их автор — тот, кто сохранил шаг (администратор — только когда
--     записал не человек). Уведомление о назначении (188) и так не шлётся самому себе.
--  2. Возвращённая в работу задача шага снова становится шагом дела. Если у дела уже другой шаг, она возвращается
--     обычной задачей: иначе следующая запись шага переименовала бы именно её. Обычной задачей она возвращается и тогда,
--     когда у того, кто её вернул, нет права задавать шаг.
--  3. platform.staff_case_task_result_v1: результат выполненной задачи по студенту для её панели — за той же дверью,
--     что и сама задача (platform.staff_case_task_target).
BEGIN;

DO $qa_tasks_guard$
DECLARE pinned RECORD; actual TEXT;
BEGIN
  IF to_regprocedure('platform.staff_case_task_result_v1(uuid,uuid,uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'qa_tasks_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform.staff_case_task_target(uuid,uuid,uuid)') IS NULL
    OR to_regprocedure('platform.current_actor_authority()') IS NULL THEN
    RAISE EXCEPTION 'qa_tasks_anchor_drift' USING ERRCODE = '55000';
  END IF;
  FOR pinned IN SELECT * FROM (VALUES
    ('platform_private.case_step_task_sync(uuid)', 'db72a46f9a654ccd3df0300ea5dc4244'),
    ('platform_private.case_step_task_to_case()', '307d85b5afbdf1ae6edd5dc8fedf9b41')
  ) AS t(signature, source_md5) LOOP
    SELECT md5(p.prosrc) INTO actual FROM pg_catalog.pg_proc p WHERE p.oid = to_regprocedure(pinned.signature);
    IF actual IS DISTINCT FROM pinned.source_md5 THEN
      RAISE EXCEPTION 'qa_tasks_drift: % has % (expected %)', pinned.signature, actual, pinned.source_md5 USING ERRCODE = '55000';
    END IF;
  END LOOP;
END
$qa_tasks_guard$;

-- ---------------------------------------------------------------------------
-- 1. Шаг дела -> задача: автор — тот, кто сохранил шаг
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION platform_private.case_step_task_sync(p_case_id UUID)
RETURNS VOID LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  c platform.student_cases%ROWTYPE; t platform.case_tasks%ROWTYPE; v_found BOOLEAN;
  v_saver UUID; v_resp UUID; v_assignee UUID; v_creator UUID; v_task UUID;
  v_task_due DATE;
BEGIN
  SELECT * INTO c FROM platform.student_cases WHERE id = p_case_id;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT * INTO t FROM platform.case_tasks k
  WHERE k.organization_id = c.organization_id AND k.student_case_id = c.id AND k.task_type = 'next_step'
    AND k.status NOT IN ('done', 'cancelled')
  ORDER BY k.created_at DESC, k.id LIMIT 1 FOR UPDATE;
  v_found := FOUND;
  -- Сотрудник, сохраняющий шаг прямо сейчас; пусто — записал не человек (служба, перенос).
  SELECT a.membership_id INTO v_saver FROM platform.current_actor_authority() AS a
  WHERE a.organization_id = c.organization_id AND a.platform_role IS DISTINCT FROM 'student';
  v_resp := platform_private.ai_agents_responsible(c.organization_id);

  IF c.next_action IS NULL THEN
    IF v_found THEN
      PERFORM set_config('evo.case_step_sync', '1', TRUE);
      UPDATE platform.case_tasks SET status = 'cancelled', version = version + 1 WHERE id = t.id;
      INSERT INTO platform.case_task_events (organization_id, case_task_id, student_case_id, previous_status, new_status,
        previous_assignee_membership_id, new_assignee_membership_id, actor_membership_id, request_id)
      VALUES (t.organization_id, t.id, t.student_case_id, t.status, 'cancelled', t.assignee_membership_id,
        t.assignee_membership_id, COALESCE(v_saver, v_resp, t.assignee_membership_id), gen_random_uuid());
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
  v_creator := COALESCE(v_saver, v_resp, v_assignee);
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

-- ---------------------------------------------------------------------------
-- 2. Задача шага -> шаг дела: возвращённая в работу
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION platform_private.case_step_task_to_case() RETURNS TRIGGER
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_due DATE;
BEGIN
  IF COALESCE(current_setting('evo.case_step_sync', TRUE), '') <> '' THEN RETURN NULL; END IF;
  PERFORM set_config('evo.case_step_sync', '1', TRUE);
  v_due := COALESCE(NEW.due_on, (NEW.due_at AT TIME ZONE 'Asia/Bishkek')::DATE);
  IF NEW.status IN ('done', 'cancelled') THEN
    IF OLD.status NOT IN ('done', 'cancelled') THEN
      -- admissions_version +1 нужен для 137 (admissions_case_command_guard) и для оптимистичной версии шага.
      UPDATE platform.student_cases SET next_action = NULL, next_action_due_on = NULL, admissions_version = admissions_version + 1
      WHERE organization_id = NEW.organization_id AND id = NEW.student_case_id AND state = 'active' AND next_action IS NOT NULL;
    END IF;
  ELSIF OLD.status IN ('done', 'cancelled') THEN
    -- Вернули в работу. Снова шагом дела задача становится, только если другого шага нет, а у того, кто её вернул, есть
    -- право задавать шаг (case.route.manage, как у set_case_next_action_v1). Иначе — обычная задача.
    UPDATE platform.student_cases SET next_action = NEW.title, next_action_due_on = v_due, admissions_version = admissions_version + 1
    WHERE organization_id = NEW.organization_id AND id = NEW.student_case_id AND state = 'active' AND next_action IS NULL
      AND EXISTS (SELECT 1 FROM platform.current_actor_authority() AS a
        WHERE a.organization_id = NEW.organization_id AND platform_private.staff_can_access(
          a.organization_id, a.membership_id, 'case.route.manage', 'student_case', NEW.student_case_id));
    IF NOT FOUND THEN
      UPDATE platform.case_tasks SET task_type = 'follow_up' WHERE organization_id = NEW.organization_id AND id = NEW.id;
    END IF;
  ELSE
    UPDATE platform.student_cases SET next_action_due_on = v_due, admissions_version = admissions_version + 1
    WHERE organization_id = NEW.organization_id AND id = NEW.student_case_id AND state = 'active'
      AND next_action IS NOT NULL AND next_action_due_on IS DISTINCT FROM v_due;
  END IF;
  PERFORM set_config('evo.case_step_sync', '', TRUE);
  RETURN NULL;
END
$$;

REVOKE ALL ON FUNCTION platform_private.case_step_task_sync(UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
REVOKE ALL ON FUNCTION platform_private.case_step_task_to_case()
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;

-- ---------------------------------------------------------------------------
-- 3. Результат выполненной задачи по студенту
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.staff_case_task_result_v1(p_organization_id UUID, p_student_case_id UUID, p_case_task_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- Та же проверка прав, что у самой задачи: кто не может открыть панель, получает тот же отказ 42501.
  PERFORM platform.staff_case_task_target(p_organization_id, p_student_case_id, p_case_task_id);
  RETURN (
    WITH completions AS (
      SELECT event.id, event.created_at AS completed_at, profile.display_name AS completed_by,
        -- Команда без своей причины пишет служебную строку (129): это не результат.
        NULLIF(event.reason, 'Student case task changed') AS result
      FROM platform.audit_events AS event
      LEFT JOIN platform.profiles AS profile ON profile.id = event.actor_profile_id
      WHERE event.organization_id = p_organization_id AND event.resource_type = 'case_task'
        AND event.resource_id = p_case_task_id AND event.action = 'task.change'
        AND event.after_state ->> 'status' = 'done' AND event.before_state ->> 'status' IS DISTINCT FROM 'done'
      ORDER BY event.created_at DESC, event.id DESC LIMIT 20
    ), latest AS (
      SELECT * FROM completions ORDER BY completed_at DESC, id DESC LIMIT 1
    )
    SELECT jsonb_build_object('result', latest.result, 'completed_by', latest.completed_by, 'completed_at', latest.completed_at,
      -- Прежние завершения («Вернуть» и снова «Готово»): «История» дела подписывает каждое своим результатом.
      'earlier', COALESCE((SELECT jsonb_agg(jsonb_build_object('result', one.result, 'completed_by', one.completed_by,
        'completed_at', one.completed_at) ORDER BY one.completed_at DESC, one.id DESC)
        FROM completions AS one WHERE one.id <> latest.id), '[]'::JSONB))
    FROM latest
  );
END
$$;

REVOKE ALL ON FUNCTION platform.staff_case_task_result_v1(UUID, UUID, UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT EXECUTE ON FUNCTION platform.staff_case_task_result_v1(UUID, UUID, UUID) TO authenticated;
COMMENT ON FUNCTION platform.staff_case_task_result_v1(UUID, UUID, UUID) IS
  'Results of a completed student-case task (task.change to done: reason, actor, time; latest, then earlier). Authority = staff_case_task_target.';

NOTIFY pgrst, 'reload schema';
COMMIT;
