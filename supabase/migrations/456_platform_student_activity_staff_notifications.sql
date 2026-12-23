-- Migration 456: студент загрузил документ или написал в чат дела — это видно в колокольчике сотрудников.
--
-- Просьба 23.12.2026 (голосовое сотрудницы, переслал владелец; пересказ): когда студент загружает документы или пишет нам,
-- это должно отражаться в уведомлениях. Владелец выбрал получателей: «всем по делу» — куратору дела и сотрудникам, которые
-- ведут все дела направления (роль с областью «Направление», как у сопровождения Китая с 18.12).
--
-- Что меняется:
--  1. platform_private.case_attention_recipients(организация, дело, автор): куратор дела и держатели case.read.full с
--     областью «Направление» этого дела. Только активные участники и профили; автор события себя не уведомляет. Каждый
--     получатель ещё раз проверяется staff_can_access(case.read.full) к самому делу.
--  2. Новый вид staff_notifications.kind = 'student_document' и колонка document_slot_id (пункт чек-листа). Триггер на
--     platform.document_versions: версия, которую прислал сам студент дела, создаёт уведомление каждому получателю
--     (ключ события 'student-document:<версия>'). Строка версии появляется ещё при начале загрузки (резерв, 447), поэтому
--     триггер стоит не на вставке, а на приёме файла: pending → verified и clean (115). Сорванная или заражённая загрузка
--     уведомления не даёт. Версии, загруженные сотрудником, уведомлений не создают.
--  3. Сообщение студента в чате дела (191 / 330): кроме куратора, как раньше, уведомление получают и сотрудники направления.
--     Сообщения сотрудников по-прежнему уведомляют только куратора. Ветка студента (330) не меняется.
--  4. Видимость (обе формы) и страница уведомлений: 'student_document' видна тому, кто читает дело целиком; в строке
--     страницы subject_title — название пункта чек-листа.
--
-- Забытые уведомления не досоздаются: событие до миграции уведомления не получает. Новых прав нет.
-- Forward-only. Повторный запуск: a456_already_applied (55000).
BEGIN;

DO $a456_guard$
BEGIN
  IF to_regclass('platform.staff_notifications') IS NULL
    OR to_regclass('platform.document_versions') IS NULL
    OR to_regprocedure('platform_private.notify_case_chat_message()') IS NULL
    OR to_regprocedure('platform.staff_notifications_page_v2(uuid,timestamp with time zone,uuid)') IS NULL
    OR to_regprocedure('platform_private.staff_notification_visible(platform.staff_notifications)') IS NULL
    OR to_regprocedure('platform_private.staff_notification_visible_as(platform.staff_notifications,uuid)') IS NULL
    OR to_regprocedure('platform_private.staff_can_access(uuid,uuid,text,text,uuid)') IS NULL
    OR NOT EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'platform' AND table_name = 'staff_notifications' AND column_name = 'ai_title') THEN
    RAISE EXCEPTION 'a456_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'platform' AND table_name = 'staff_notifications' AND column_name = 'document_slot_id') THEN
    RAISE EXCEPTION 'a456_already_applied' USING ERRCODE = '55000';
  END IF;
END
$a456_guard$;

-- ---------------------------------------------------------------------------
-- 1) Получатели «по делу».
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.case_attention_recipients(p_organization_id UUID, p_student_case_id UUID, p_author UUID)
RETURNS SETOF UUID LANGUAGE SQL STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT DISTINCT candidate.membership_id
  FROM platform.student_cases c
  CROSS JOIN LATERAL (
    SELECT c.current_curator_membership_id AS membership_id
    WHERE c.current_curator_membership_id IS NOT NULL
    UNION
    SELECT a.membership_id
    FROM platform.staff_role_assignments a
    JOIN platform.staff_role_definitions r ON r.organization_id = a.organization_id AND r.id = a.role_id
      AND r.status = 'active' AND r.current_bundle_id = a.bundle_id
    JOIN platform.role_bundle_versions b ON b.id = a.bundle_id AND b.status = 'published'
    JOIN platform.role_bundle_permissions bp ON bp.bundle_id = a.bundle_id AND bp.permission_key = 'case.read.full'
    WHERE a.organization_id = c.organization_id AND a.revoked_at IS NULL
      AND a.scope_kind = 'direction' AND c.admissions_direction IS NOT NULL AND a.scope_key = c.admissions_direction
  ) AS candidate
  JOIN platform.organization_memberships m ON m.organization_id = c.organization_id AND m.id = candidate.membership_id
    AND m.status = 'active'
  JOIN platform.profiles p ON p.id = m.profile_id AND p.status = 'active'
  WHERE c.organization_id = p_organization_id AND c.id = p_student_case_id
    AND candidate.membership_id IS DISTINCT FROM p_author
    AND candidate.membership_id IS DISTINCT FROM c.student_membership_id
    AND platform_private.staff_can_access(c.organization_id, candidate.membership_id, 'case.read.full', 'student_case', c.id)
$$;
REVOKE ALL ON FUNCTION platform_private.case_attention_recipients(UUID, UUID, UUID)
FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
COMMENT ON FUNCTION platform_private.case_attention_recipients(UUID, UUID, UUID)
  IS '456: who hears about a Student''s own activity in a case — its curator and the direction-scoped holders of case.read.full; never the author or the Student.';

-- ---------------------------------------------------------------------------
-- 2) Вид 'student_document': колонка и CHECK (прежние виды как в 449, дословно).
-- ---------------------------------------------------------------------------
ALTER TABLE platform.staff_notifications ADD COLUMN document_slot_id UUID;
ALTER TABLE platform.staff_notifications DROP CONSTRAINT staff_notifications_kind_check;
ALTER TABLE platform.staff_notifications DROP CONSTRAINT staff_notifications_check;
ALTER TABLE platform.staff_notifications
  ADD CONSTRAINT staff_notifications_kind_check CHECK (kind IN (
    'task_assigned', 'task_updated', 'chat_mention', 'case_help',
    'case_task_assigned', 'task_due', 'case_message', 'student_receipt', 'ai_notice', 'student_document'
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
    OR (kind = 'student_document' AND student_case_id IS NOT NULL AND actor_membership_id IS NOT NULL
      AND document_slot_id IS NOT NULL
      AND message_id IS NULL AND staff_task_id IS NULL AND help_request_id IS NULL AND case_task_id IS NULL)
  ),
  ADD CONSTRAINT staff_notifications_document_slot_check CHECK (kind = 'student_document' OR document_slot_id IS NULL);

-- Принятый файл от самого студента дела: уведомление получателям «по делу».
CREATE FUNCTION platform_private.notify_student_document_version()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM platform.student_cases c
    WHERE c.organization_id = NEW.organization_id AND c.id = NEW.student_case_id
      AND c.student_membership_id = NEW.submitted_by_membership_id) THEN
    RETURN NEW;
  END IF;
  INSERT INTO platform.staff_notifications
    (organization_id, recipient_membership_id, event_key, kind, student_case_id, actor_membership_id, document_slot_id)
  SELECT NEW.organization_id, r.membership_id, 'student-document:' || NEW.id::TEXT, 'student_document',
    NEW.student_case_id, NEW.submitted_by_membership_id, NEW.document_slot_id
  FROM platform_private.case_attention_recipients(NEW.organization_id, NEW.student_case_id, NEW.submitted_by_membership_id)
    AS r(membership_id)
  ON CONFLICT (organization_id, recipient_membership_id, event_key) DO NOTHING;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION platform_private.notify_student_document_version()
FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
CREATE TRIGGER document_versions_notify_student_upload
  AFTER UPDATE OF integrity_status, malware_status ON platform.document_versions
  FOR EACH ROW
  WHEN (OLD.integrity_status = 'pending' AND NEW.integrity_status = 'verified' AND NEW.malware_status = 'clean')
  EXECUTE FUNCTION platform_private.notify_student_document_version();

-- ---------------------------------------------------------------------------
-- 3) Сообщение студента в чате дела: и куратору, и сотрудникам направления. Точечная замена (тело 330) с проверкой якоря.
-- ---------------------------------------------------------------------------
DO $a456_chat$
DECLARE
  v_def TEXT;
  v_from CONSTANT TEXT := $f$  IF curator_id IS NULL OR curator_id = NEW.author_membership_id THEN RETURN NEW; END IF;
  INSERT INTO platform.staff_notifications
    (organization_id, recipient_membership_id, event_key, kind, student_case_id, actor_membership_id)
  SELECT NEW.organization_id, m.id, 'case-message:' || NEW.id::TEXT, 'case_message', NEW.student_case_id, NEW.author_membership_id
  FROM platform.organization_memberships m JOIN platform.profiles p ON p.id = m.profile_id
  WHERE m.organization_id = NEW.organization_id AND m.id = curator_id AND m.status = 'active' AND p.status = 'active'
  ON CONFLICT (organization_id, recipient_membership_id, event_key) DO NOTHING;$f$;
  v_to CONSTANT TEXT := $t$  -- 456: сообщение самого студента слышат все «по делу» (куратор и сотрудники направления); сообщение сотрудника —
  -- только куратор, как прежде.
  IF student_id IS NOT NULL AND NEW.author_membership_id = student_id THEN
    INSERT INTO platform.staff_notifications
      (organization_id, recipient_membership_id, event_key, kind, student_case_id, actor_membership_id)
    SELECT NEW.organization_id, r.membership_id, 'case-message:' || NEW.id::TEXT, 'case_message', NEW.student_case_id,
      NEW.author_membership_id
    FROM platform_private.case_attention_recipients(NEW.organization_id, NEW.student_case_id, NEW.author_membership_id)
      AS r(membership_id)
    ON CONFLICT (organization_id, recipient_membership_id, event_key) DO NOTHING;
    RETURN NEW;
  END IF;
  IF curator_id IS NULL OR curator_id = NEW.author_membership_id THEN RETURN NEW; END IF;
  INSERT INTO platform.staff_notifications
    (organization_id, recipient_membership_id, event_key, kind, student_case_id, actor_membership_id)
  SELECT NEW.organization_id, m.id, 'case-message:' || NEW.id::TEXT, 'case_message', NEW.student_case_id, NEW.author_membership_id
  FROM platform.organization_memberships m JOIN platform.profiles p ON p.id = m.profile_id
  WHERE m.organization_id = NEW.organization_id AND m.id = curator_id AND m.status = 'active' AND p.status = 'active'
  ON CONFLICT (organization_id, recipient_membership_id, event_key) DO NOTHING;$t$;
BEGIN
  v_def := pg_catalog.pg_get_functiondef('platform_private.notify_case_chat_message()'::regprocedure);
  IF (length(v_def) - length(replace(v_def, v_from, ''))) / length(v_from) <> 1 THEN
    RAISE EXCEPTION 'a456_anchor_drift: notify_case_chat_message is not the 330 body' USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(v_def, v_from, v_to);
END
$a456_chat$;

-- ---------------------------------------------------------------------------
-- 4) Видимость (обе формы) и страница уведомлений (приём 358 / 449).
-- ---------------------------------------------------------------------------
DO $a456_visible$
DECLARE
  v_def TEXT;
  v_from CONSTANT TEXT := 'OR (n.kind = ''case_message'' AND platform_private.staff_can_access(';
BEGIN
  v_def := pg_catalog.pg_get_functiondef('platform_private.staff_notification_visible(platform.staff_notifications)'::regprocedure);
  IF (length(v_def) - length(replace(v_def, v_from, ''))) / length(v_from) <> 1 THEN
    RAISE EXCEPTION 'a456_anchor_drift: staff_notification_visible' USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(v_def, v_from, 'OR (n.kind = ''student_document'' AND platform_private.staff_can_access('
    || 'n.organization_id, a.membership_id, ''case.read.full'', ''student_case'', n.student_case_id))'
    || E'\n        ' || v_from);
  v_def := pg_catalog.pg_get_functiondef('platform_private.staff_notification_visible_as(platform.staff_notifications,uuid)'::regprocedure);
  IF (length(v_def) - length(replace(v_def, v_from, ''))) / length(v_from) <> 1 THEN
    RAISE EXCEPTION 'a456_anchor_drift: staff_notification_visible_as' USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(v_def, v_from, 'OR (n.kind = ''student_document'' AND platform_private.staff_can_access('
    || 'n.organization_id, p_membership_id, ''case.read.full'', ''student_case'', n.student_case_id))'
    || E'\n    ' || v_from);
END
$a456_visible$;

DO $a456_page$
DECLARE
  v_def TEXT;
  v_from CONSTANT TEXT := $f$WHEN n.case_task_id IS NOT NULL THEN subject_case_task.title$f$;
  v_to CONSTANT TEXT := $t$WHEN n.case_task_id IS NOT NULL THEN subject_case_task.title
          WHEN n.kind = 'student_document' THEN (SELECT left(COALESCE(s.display_label, req.label), 200)
            FROM platform.document_slots s
            LEFT JOIN platform.document_requirements req ON req.organization_id = s.organization_id AND req.id = s.requirement_id
            WHERE s.organization_id = n.organization_id AND s.id = n.document_slot_id)$t$;
BEGIN
  v_def := pg_catalog.pg_get_functiondef('platform.staff_notifications_page_v2(uuid,timestamp with time zone,uuid)'::regprocedure);
  IF (length(v_def) - length(replace(v_def, v_from, ''))) / length(v_from) <> 1 THEN
    RAISE EXCEPTION 'a456_anchor_drift: staff_notifications_page_v2' USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(v_def, v_from, v_to);
END
$a456_page$;

DO $a456_verify$
BEGIN
  IF strpos(pg_get_functiondef('platform_private.notify_case_chat_message()'::regprocedure), 'case_attention_recipients') = 0
    OR strpos(pg_get_functiondef('platform_private.staff_notification_visible(platform.staff_notifications)'::regprocedure), 'student_document') = 0
    OR strpos(pg_get_functiondef('platform_private.staff_notification_visible_as(platform.staff_notifications,uuid)'::regprocedure), 'student_document') = 0
    OR strpos(pg_get_functiondef('platform.staff_notifications_page_v2(uuid,timestamp with time zone,uuid)'::regprocedure), 'student_document') = 0
    OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'document_versions_notify_student_upload'
      AND tgrelid = 'platform.document_versions'::regclass AND NOT tgisinternal)
    OR has_function_privilege('authenticated', 'platform_private.case_attention_recipients(uuid,uuid,uuid)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'platform_private.notify_student_document_version()', 'EXECUTE') THEN
    RAISE EXCEPTION 'a456_not_applied';
  END IF;
END
$a456_verify$;

COMMIT;
