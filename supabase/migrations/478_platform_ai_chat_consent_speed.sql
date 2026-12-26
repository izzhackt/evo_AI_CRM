-- 478: проверка согласия студента по чату считается только по делам этого чата.
--
-- Было: `ai_agent_conversation_ai_allowed` (320) звала `ai_agent_student_ai_allowed` в фильтре соединения, и
-- планировщик проталкивал этот фильтр в саму таблицу дел: согласие проверялось у ВСЕХ дел организации, а не у дел
-- этого чата (замер на проде 27.12.2026: ~110 мс на один чат). Список чатов агента зовёт проверку дважды на строку,
-- и 100 строк не укладывались в 8-секундный предел: Директор часто не получал список. Та же задержка сидела в
-- «Помочь с ответом», памяти чата и досье лида.
--
-- Стало: сначала собираются дела этого чата (OFFSET 0 не даёт планировщику слить два шага), потом согласие по ним.
-- Ответ функции не меняется. Правится тело той функции, где стоит это соединение: после 476 это
-- `ai_assistant_consent_allowed` (её зовут и общие ворота), без 476 — сами общие ворота.

DO $a478$
DECLARE
  v_target REGPROCEDURE := COALESCE(
    to_regprocedure('platform_private.ai_assistant_consent_allowed(uuid,uuid)'),
    to_regprocedure('platform_private.ai_agent_conversation_ai_allowed(uuid,uuid)'));
  v_body TEXT;
  v_old_head CONSTANT TEXT := $old$    SELECT 1
    FROM platform.communication_conversations cv$old$;
  v_new_head CONSTANT TEXT := $new$    SELECT 1
    FROM (
    -- 478: сначала дела этого чата. OFFSET 0 не даёт планировщику слить этот шаг с проверкой согласия ниже.
    SELECT s.organization_id, s.id
    FROM platform.communication_conversations cv$new$;
  v_old_tail CONSTANT TEXT := $old$    WHERE cv.organization_id = p_organization_id AND cv.id = p_conversation_id
      AND NOT platform_private.ai_agent_student_ai_allowed(s.organization_id, s.id))$old$;
  v_new_tail CONSTANT TEXT := $new$    WHERE cv.organization_id = p_organization_id AND cv.id = p_conversation_id
    OFFSET 0) linked
    WHERE NOT platform_private.ai_agent_student_ai_allowed(linked.organization_id, linked.id))$new$;
BEGIN
  IF v_target IS NULL THEN
    RAISE EXCEPTION 'a478_prerequisite_missing';
  END IF;
  v_body := pg_get_functiondef(v_target);
  IF strpos(v_body, 'OFFSET 0) linked') > 0 THEN
    RAISE EXCEPTION 'a478_already_applied';
  END IF;
  -- Подстановка в живое определение: каждый фрагмент ровно один раз, иначе миграция падает, ничего не меняя.
  IF (length(v_body) - length(replace(v_body, v_old_head, ''))) / length(v_old_head) IS DISTINCT FROM 1
    OR (length(v_body) - length(replace(v_body, v_old_tail, ''))) / length(v_old_tail) IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'a478_replace_drift: %', v_target USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(replace(v_body, v_old_head, v_new_head), v_old_tail, v_new_tail);

  -- Самопроверка: та же защищённая функция, изменилось только тело.
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc p
      WHERE p.oid = v_target AND p.prosecdef AND p.provolatile = 's'
        AND p.proconfig = ARRAY['search_path=""']::TEXT[] AND strpos(p.prosrc, 'OFFSET 0) linked') > 0) THEN
    RAISE EXCEPTION 'a478_verify_failed: %', v_target;
  END IF;
END
$a478$;
