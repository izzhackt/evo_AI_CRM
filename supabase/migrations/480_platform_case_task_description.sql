-- 480: описание задачи по делу, созданной ИИ-агентом, больше не теряется.
--
-- Было: `create_task` принимал описание, но у `platform.case_tasks` не было для него колонки — описание задачи по делу
-- пропадало (у рабочих задач сотрудников оно сохранялось).
-- Стало: колонка `description`; её пишет инструмент агента и читают панель задачи и личный календарь. Студенту
-- описание не отдаётся: портал читает свои колонки поимённо. `staff_case_task_target` добавляет ключ `description`
-- только когда описание есть, поэтому прежнее приложение читает остальные задачи как раньше. Права не меняются.

DO $a480$
DECLARE target REGPROCEDURE; definition TEXT; change RECORD;
BEGIN
  IF to_regprocedure('platform.ai_agent_tool_create_task_v1(uuid,text,jsonb)') IS NULL
    OR to_regprocedure('platform.staff_case_task_target(uuid,uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.personal_calendar_rows_v1(text,uuid,text,date,date)') IS NULL THEN
    RAISE EXCEPTION 'a480_prerequisite_missing';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid = 'platform.case_tasks'::REGCLASS
      AND a.attname = 'description' AND NOT a.attisdropped) THEN
    RAISE EXCEPTION 'a480_already_applied';
  END IF;

  ALTER TABLE platform.case_tasks ADD COLUMN description TEXT
    CONSTRAINT case_tasks_description_check CHECK (description IS NULL
      OR (char_length(description) BETWEEN 1 AND 5000
        AND btrim(description, E' \t\n\r') <> ''
        AND regexp_replace(description, E'[\n\r\t]', '', 'g') !~ '[[:cntrl:]]'));
  COMMENT ON COLUMN platform.case_tasks.description IS 'Подробности задачи для сотрудников. Студенту не показываются.';

  -- Каждая замена обязана найти своё место ровно один раз, иначе миграция останавливается.
  FOR change IN
    SELECT * FROM (VALUES
      ('platform.ai_agent_tool_create_task_v1(uuid,text,jsonb)',
       $old$v_desc := NULLIF(btrim(p_args ->> 'description'), '');$old$,
       $new$v_desc := NULLIF(btrim(p_args ->> 'description', E' \t\n\r'), '');$new$),
      ('platform.ai_agent_tool_create_task_v1(uuid,text,jsonb)',
       $old$due_on, status, student_visible, created_by_membership_id)$old$,
       $new$due_on, status, student_visible, created_by_membership_id, description)$new$),
      ('platform.ai_agent_tool_create_task_v1(uuid,text,jsonb)',
       $old$'open', FALSE, v_resp)$old$,
       $new$'open', FALSE, v_resp, v_desc)$new$),
      ('platform.staff_case_task_target(uuid,uuid,uuid)',
       $old$'updated_at', task.updated_at
  ) INTO task_json$old$,
       $new$'updated_at', task.updated_at
  ) || CASE WHEN task.description IS NULL THEN '{}'::JSONB
    ELSE jsonb_build_object('description', task.description) END INTO task_json$new$),
      ('platform_private.personal_calendar_rows_v1(text,uuid,text,date,date)',
       $old$'details', NULL::TEXT,$old$,
       $new$'details', t.description,$new$)
    ) AS c(signature, old_text, new_text)
  LOOP
    target := change.signature::REGPROCEDURE;
    definition := pg_get_functiondef(target);
    IF (length(definition) - length(replace(definition, change.old_text, ''))) / length(change.old_text) <> 1 THEN
      RAISE EXCEPTION 'a480_replace_drift %', change.signature;
    END IF;
    EXECUTE replace(definition, change.old_text, change.new_text);
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc p WHERE p.oid = target
        AND p.prosecdef AND p.proconfig @> ARRAY['search_path=""']) THEN
      RAISE EXCEPTION 'a480_security_drift %', change.signature;
    END IF;
  END LOOP;
END
$a480$;
