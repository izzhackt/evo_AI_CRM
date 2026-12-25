-- Migration 460: число непрочитанных сообщений студентов для значка «Переписка».
--
-- Просьба владельца 26.12.2026: когда студент пишет в чат куратору или команде поступления, у значка переписки
-- должно стоять число пришедших сообщений. Раньше такое число было только у колокольчика, вместе с остальным.
--
-- Что меняется:
--  1. platform_private.case_chat_unread_count(организация, участник): сообщения самих студентов в открытых делах, которые
--     участник ещё не дочитал (позиция чтения, 191) и которые ждут ответа («Нужен ответ», 245). Считаются только дела, где
--     он получатель «по делу» (456): куратор или держатель case.read.full с областью «Направление». Ответы сотрудников не
--     считаются, а после ответа коллеги переписка не числится ни у кого: число совпадает с очередью «Нужен ответ», которую
--     «Переписка» открывает первой.
--  2. platform.staff_notifications_state_v1() (309) отдаёт ещё ключ chat_unread тем же одним опросом раз в минуту.
--     Новых вызовов и новых прав нет. Старая сборка лишний ключ не читает.
--
-- Forward-only. Повторный запуск: a460_already_applied (55000).
BEGIN;

DO $a460_guard$
BEGIN
  IF to_regclass('platform_private.case_chat_read_positions') IS NULL
    OR to_regclass('platform.case_chat_messages') IS NULL
    OR to_regclass('platform.case_chat_threads') IS NULL
    OR to_regprocedure('platform.staff_notifications_state_v1()') IS NULL
    OR to_regprocedure('platform.staff_notifications_page_v2(uuid,timestamp with time zone,uuid)') IS NULL
    OR to_regprocedure('platform_private.case_attention_recipients(uuid,uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'a460_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform_private.case_chat_unread_count(uuid,uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'a460_already_applied' USING ERRCODE = '55000';
  END IF;
END
$a460_guard$;

CREATE FUNCTION platform_private.case_chat_unread_count(p_organization_id UUID, p_membership_id UUID)
RETURNS BIGINT LANGUAGE SQL STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH unread AS (
    SELECT m.student_case_id, count(*) AS messages
    FROM platform.case_chat_messages m
    JOIN platform.student_cases c ON c.organization_id = m.organization_id AND c.id = m.student_case_id
      AND c.state = 'active' AND c.student_membership_id = m.author_membership_id
    JOIN platform.case_chat_threads t ON t.organization_id = m.organization_id AND t.student_case_id = m.student_case_id
      AND t.await_state = 'needs_reply'
    LEFT JOIN platform_private.case_chat_read_positions p ON p.organization_id = m.organization_id
      AND p.membership_id = p_membership_id AND p.student_case_id = m.student_case_id
    WHERE m.organization_id = p_organization_id
      AND m.sequence_id > COALESCE(p.last_read_sequence_id, 0)
    GROUP BY m.student_case_id
  )
  SELECT COALESCE(sum(unread.messages), 0)::BIGINT
  FROM unread
  WHERE p_membership_id IN (
    SELECT platform_private.case_attention_recipients(p_organization_id, unread.student_case_id, NULL)
  )
$$;
REVOKE ALL ON FUNCTION platform_private.case_chat_unread_count(UUID, UUID)
FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
COMMENT ON FUNCTION platform_private.case_chat_unread_count(UUID, UUID)
  IS '460: unread Student messages still waiting for a staff answer, in open cases this staff member hears about (456).';

CREATE OR REPLACE FUNCTION platform.staff_notifications_state_v1()
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor RECORD;
  page JSONB;
BEGIN
  SELECT authority.organization_id, authority.membership_id
  INTO actor
  FROM platform.current_actor_authority() AS authority
  WHERE authority.platform_role IS DISTINCT FROM 'student'
  LIMIT 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('access', FALSE);
  END IF;

  -- Прямой вызов страницы v2 (188): он же создаёт напоминания о сроках и гасит
  -- устаревшие, ради этого побочного эффекта функция и VOLATILE.
  BEGIN
    page := platform.staff_notifications_page_v2(actor.organization_id, NULL, NULL);
  EXCEPTION WHEN SQLSTATE '42501' THEN
    RETURN jsonb_build_object('access', FALSE);
  END;

  RETURN jsonb_build_object(
    'access', TRUE,
    'unread', (page ->> 'unread_count')::BIGINT,
    'version', md5(page::TEXT),
    'chat_unread', platform_private.case_chat_unread_count(actor.organization_id, actor.membership_id)
  );
END
$$;

NOTIFY pgrst, 'reload schema';
COMMIT;
