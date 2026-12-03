-- 389: «История» дела называет, кто сделал, и показывает документы с названием и временем; выгрузка в базу знаний не меняется.
--
-- Решение владельца 03.12.2026: «Лента» с «Обзора» и «Что происходило» с «Истории» сливаются в одну «Историю». У каждой строки
-- три вещи: что (с объектом: «Загранпаспорт — принят», а не «Версия документа проверена»), когда и кто (имя сотрудника,
-- «Студент» или «Система»). Чтение журнала `private.staff_student_case_activity` до 389 не отдавало ни автора, ни названия
-- документа, а у событий документов не отдавало и времени.
--
-- Почему меняется решение 132. Миграция 132 сознательно не раскрывала время и автора событий документов («No … document upload
-- author/time … is exposed»): журнал дела читает каждый, у кого есть `case.read.full`, а право на документы (`document.read.full`)
-- есть не у всех. Те же время, решение и название этому читателю и так видны во вкладке «Документы»
-- (`staff_student_case_document_workspace`, гейт `staff_can_access(…, 'document.read.full', 'student_case', …)`), поэтому
-- скрывать их в «Истории» от того же человека незачем. Решение 132 снимается только для этого читателя: тот же гейт решает,
-- получит ли строка документа новые поля. Читатель без права на документы получает строки документов ровно как до 389 (без
-- времени, без автора, без названия). Гейты денег (`finance.read.summary`) и переписки (`communication.read.full`) не меняются.
--
-- Что добавляется в каждое событие ответа:
--   author           { "kind": "staff" | "student" | "system", "name": TEXT | NULL } или NULL.
--                    staff — сотрудник (членство в организации, роль не student), name — его имя из профиля (не длиннее 200
--                    знаков, без управляющих символов, иначе null); student — членство с ролью student, имя не отдаётся;
--                    system — действие автоматики (actor_kind system или service). NULL — автор неизвестен (записи сообщений
--                    без строки журнала, пользователь без членства): экран кто не пишет.
--                    У событий документов ключ есть только у читателя с правом на документы. У остальных событий он есть у
--                    каждого, кто видит само событие: имя сотрудника, сменившего этап или куратора, читателю дела видно и так.
--   document_detail  только у событий документов и только у читателя с правом на документы:
--                    { "at": TIMESTAMPTZ, "title": TEXT | NULL, "decision": "approved" | "correction_required" | "rejected" | NULL }.
--                    at — время события; title — название пункта, как во вкладке «Документы» (display_label пункта, иначе
--                    название требования; длиннее 500 знаков или с управляющими символами — null); decision — решение
--                    проверки, только у `document.version.review`.
--
-- Почему время документа лежит в document_detail, а не в occurred_at. Прежний разборщик приложения строго требует
-- `occurred_at = null` у строк документов. Между применением миграции и выкатом нового приложения прежнее приложение работает с
-- новой базой; новое время в occurred_at сломало бы ему «Историю» на эти минуты. occurred_at строк документов остаётся null, как
-- было, новое приложение берёт время из document_detail.at.
--
-- Удаление пункта (решение владельца 03.12.2026: «История удалённых пунктов» со вкладки «Документы» переезжает в «Историю»).
-- В список событий журнала добавляется `document.slot.remove` той же строкой документов: у читателя с правом на документы
-- оно приходит с автором, временем и названием пункта (название у убранного пункта остаётся), у остальных — без них, как
-- любое событие документа. Причину и файлы убранного пункта экран берёт из уже прочитанных документов дела (тот же гейт).
-- Запись есть у каждого убранного пункта (71 из 71 на 03.12.2026, время совпадает с `removed_at`).
--
-- Выгрузка в базу знаний (203, страница «История дела»; решение владельца 27.11.2026) строится той же функцией и кладёт события в
-- текст как есть. Чтобы в неё не ушли имена сотрудников, названия и время документов, у каждого события перед записью срезаются
-- `author` и `document_detail` рядом с уже срезаемым `payment_detail` (376). Единственное, что в выгрузке прибавляется, —
-- строки нового вида события `document.slot.remove` (id, действие, пункт, `occurred_at` null), без автора, названия и причины.
--
-- Тело чтения журнала заменяется целиком (CREATE OR REPLACE), но только если действующее тело ровно то, на которое написана эта
-- миграция (md5 исходника, как в 310): иначе миграция падает, а не затирает чужую правку. Повторное применение тоже падает.
-- Выгрузка меняется самопроверяемой заменой фрагмента, как в 376. Сигнатуры, владелец, SECURITY DEFINER, search_path и права
-- обеих функций не меняются.

BEGIN;

DO $a389_anchor$
BEGIN
  IF to_regprocedure('private.staff_student_case_activity(uuid,integer,timestamptz,uuid)') IS NULL
    OR to_regprocedure('platform_private.kb_canonical_snapshots(uuid,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'a389_missing';
  END IF;
  IF (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc AS p
      WHERE p.oid = 'private.staff_student_case_activity(uuid,integer,timestamptz,uuid)'::regprocedure)
      IS DISTINCT FROM '4f4a7d768089632fc9e7abc0d6b95fae' THEN
    RAISE EXCEPTION 'a389_activity_anchor_drift: the case history read is not the definition 389 was written against';
  END IF;
END
$a389_anchor$;

DO $a389_export$
DECLARE original TEXT; body TEXT;
BEGIN
  original := pg_get_functiondef('platform_private.kb_canonical_snapshots(uuid,jsonb)'::regprocedure);
  IF (length(original) - length(replace(original, $chk$history_event - 'payment_detail' ORDER BY$chk$, '')))
    / length($chk$history_event - 'payment_detail' ORDER BY$chk$) <> 1
  THEN
    RAISE EXCEPTION 'a389_export_anchor_drift';
  END IF;
  body := replace(
    original,
    $old$history_event - 'payment_detail' ORDER BY$old$,
    $new$history_event - 'payment_detail' - 'author' - 'document_detail' ORDER BY$new$
  );
  IF body = original
    OR (length(body) - length(replace(body, $chk$- 'payment_detail'$chk$, ''))) / length($chk$- 'payment_detail'$chk$) <> 1
    OR (length(body) - length(replace(body, $chk$- 'document_detail'$chk$, ''))) / length($chk$- 'document_detail'$chk$) <> 1
  THEN
    RAISE EXCEPTION 'a389_export_anchor_drift';
  END IF;
  EXECUTE body;
END
$a389_export$;

CREATE OR REPLACE FUNCTION private.staff_student_case_activity(
  p_student_case_id UUID,
  p_limit INTEGER DEFAULT 50,
  p_before_at TIMESTAMPTZ DEFAULT NULL,
  p_before_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE
  actor RECORD;
  result JSONB;
  finance_summary_ok BOOLEAN;
  document_reader_ok BOOLEAN;
  readable_conversation_ids UUID[];
BEGIN
  IF auth.role() IS DISTINCT FROM 'authenticated' THEN
    RAISE EXCEPTION 'Authenticated staff required' USING ERRCODE = '42501';
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 100
    OR (p_before_at IS NULL) <> (p_before_id IS NULL)
    OR (p_before_at IS NOT NULL AND NOT isfinite(p_before_at)) THEN
    RAISE EXCEPTION 'Invalid activity page' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO actor
    FROM platform_private.u7_require_case_workspace_actor(p_student_case_id);

  -- Computed once for the whole page, not once per audit event: the same permission and the
  -- same read check as before, for this case's conversations only.
  finance_summary_ok := private.platform_has_permission(actor.organization_id, 'finance.read.summary');
  -- 389: the gate of the «Документы» tab (staff_case_access_snapshot, staff_student_case_document_workspace).
  document_reader_ok := COALESCE(platform_private.staff_can_access(actor.organization_id, actor.membership_id,
    'document.read.full', 'student_case', p_student_case_id), FALSE);
  readable_conversation_ids := ARRAY(
    SELECT v.id
    FROM platform_private.staff_visible_ids_for_actor_v1(
      actor.organization_id, 'communication.read.full', 'conversation',
      ARRAY(
        SELECT case_conversation.id
        FROM platform.communication_conversations AS case_conversation
        WHERE case_conversation.organization_id = actor.organization_id
          AND case_conversation.student_case_id = p_student_case_id
      )
    ) AS v(id)
  );

  WITH audited AS (
    SELECT event.id, event.created_at, event.action, target.kind, target.id AS target_id,
      CASE WHEN event.action = 'task.change' THEN
        platform_private.u7_changed_field_codes(event.before_state, event.after_state,
          ARRAY['status','priority','due_at','due_on','assignee_membership_id']::TEXT[])
        ELSE '[]'::JSONB END AS changed_fields,
      event.actor_kind::TEXT AS author_kind, event.actor_membership_id AS author_membership_id,
      event.actor_profile_id AS author_profile_id,
      CASE WHEN event.action = 'document.version.review'
        AND event.after_state ->> 'decision' IN ('approved', 'correction_required', 'rejected')
        THEN event.after_state ->> 'decision' END AS review_decision
    FROM platform.audit_events AS event
    CROSS JOIN LATERAL (
      SELECT 'overview'::TEXT AS kind, p_student_case_id AS id
      WHERE event.resource_type = 'student_case' AND event.resource_id = p_student_case_id
        AND event.action = ANY(ARRAY['case.create','case.curator.set','case.lifecycle.change',
          'case.route.change','lead.admissions.handoff.completed',
          'case.handoff.acknowledge','case.handoff.clarification',
          'case.coverage.start','case.coverage.return','case.next.action.change','case.direction.set']::TEXT[])
      UNION ALL
      SELECT 'task', task.id FROM platform.case_tasks AS task
      WHERE event.resource_type = 'case_task' AND event.resource_id = task.id
        AND task.organization_id = actor.organization_id AND task.student_case_id = p_student_case_id
        AND event.action = ANY(ARRAY['task.create','task.change']::TEXT[])
      UNION ALL
      SELECT 'overview', application.id FROM platform.university_applications AS application
      WHERE event.resource_type = 'university_application' AND event.resource_id = application.id
        AND application.organization_id = actor.organization_id AND application.student_case_id = p_student_case_id
        AND event.action = ANY(ARRAY['application.create','application.details.update','application.status.change']::TEXT[])
      UNION ALL
      SELECT 'overview', visa.id FROM platform.visa_cases AS visa
      WHERE event.resource_type = 'visa_case' AND event.resource_id = visa.id
        AND visa.organization_id = actor.organization_id AND visa.student_case_id = p_student_case_id
        AND event.action = ANY(ARRAY['visa.create','visa.status.change']::TEXT[])
      UNION ALL
      SELECT 'documents', slot.id FROM platform.document_slots AS slot
      WHERE event.resource_type = 'document_slot' AND event.resource_id = slot.id
        AND slot.organization_id = actor.organization_id AND slot.student_case_id = p_student_case_id
        AND event.action = ANY(ARRAY['document.slot.create','document.slot.custom.create','document.slot.metadata.change',
          'document.slot.remove']::TEXT[])
      UNION ALL
      SELECT 'documents', version.document_slot_id FROM platform.document_versions AS version
      WHERE event.resource_type = 'document_version' AND event.resource_id = version.id
        AND version.organization_id = actor.organization_id AND version.student_case_id = p_student_case_id
        AND event.action = ANY(ARRAY['document.version.record','document.version.review','document.validation.attest']::TEXT[])
      UNION ALL
      SELECT 'money', obligation.id FROM platform.payment_obligations AS obligation
      WHERE event.resource_type = 'payment_obligation' AND event.resource_id = obligation.id
        AND obligation.organization_id = actor.organization_id AND obligation.student_case_id = p_student_case_id
        AND finance_summary_ok
        AND event.action = 'finance.obligation.create'
      UNION ALL
      SELECT 'money', payment.id FROM platform.payment_events AS payment
      WHERE event.resource_type = 'payment_event' AND event.resource_id = payment.id
        AND payment.organization_id = actor.organization_id AND payment.student_case_id = p_student_case_id
        AND finance_summary_ok
        AND event.action = 'finance.payment.record'
      UNION ALL
      SELECT 'money', stop.id FROM platform.stop_factors AS stop
      WHERE event.resource_type = 'stop_factor' AND event.resource_id = stop.id
        AND stop.organization_id = actor.organization_id AND stop.student_case_id = p_student_case_id
        AND finance_summary_ok
        AND event.action = ANY(ARRAY['finance.stop.create','finance.stop.resolve']::TEXT[])
      UNION ALL
      SELECT 'conversation', conversation.id FROM platform.communication_conversations AS conversation
      WHERE event.resource_type = 'communication_conversation' AND event.resource_id = conversation.id
        AND conversation.organization_id = actor.organization_id AND conversation.student_case_id = p_student_case_id
        AND conversation.id = ANY (readable_conversation_ids)
        AND event.action = ANY(ARRAY['communication.conversation.create','communication.conversation.link']::TEXT[])
      UNION ALL
      SELECT 'conversation', message.conversation_id FROM platform.communication_messages AS message
      JOIN platform.communication_conversations AS conversation
        ON conversation.organization_id = message.organization_id AND conversation.id = message.conversation_id
      WHERE event.resource_type = 'communication_message' AND event.resource_id = message.id
        AND message.organization_id = actor.organization_id AND conversation.student_case_id = p_student_case_id
        AND message.conversation_id = ANY (readable_conversation_ids)
        AND event.action = 'communication.message.record'
    ) AS target
    WHERE event.organization_id = actor.organization_id
      AND (p_before_at IS NULL OR (event.created_at, event.id) < (p_before_at, p_before_id))
    ORDER BY event.created_at DESC, event.id DESC
    LIMIT p_limit + 1
  ), message_records AS (
    -- Provider workers can persist a verified message without the old record RPC.
    -- Use only canonical metadata and omit records already represented by audit.
    SELECT message.id, message.created_at, 'communication.message.record'::TEXT AS action,
      'conversation'::TEXT AS kind, message.conversation_id AS target_id, '[]'::JSONB AS changed_fields,
      NULL::TEXT AS author_kind, NULL::UUID AS author_membership_id, NULL::UUID AS author_profile_id,
      NULL::TEXT AS review_decision
    FROM platform.communication_messages AS message
    JOIN platform.communication_conversations AS conversation
      ON conversation.organization_id = message.organization_id AND conversation.id = message.conversation_id
    WHERE message.organization_id = actor.organization_id AND conversation.student_case_id = p_student_case_id
      AND message.conversation_id = ANY (readable_conversation_ids)
      AND (p_before_at IS NULL OR (message.created_at, message.id) < (p_before_at, p_before_id))
      AND NOT EXISTS (SELECT 1 FROM platform.audit_events AS event
        WHERE event.organization_id = actor.organization_id AND event.resource_type = 'communication_message'
          AND event.resource_id = message.id AND event.action = 'communication.message.record')
    ORDER BY message.created_at DESC, message.id DESC LIMIT p_limit + 1
  ), scoped AS (
    SELECT * FROM (SELECT * FROM audited UNION ALL SELECT * FROM message_records) AS combined
    ORDER BY created_at DESC, id DESC LIMIT p_limit + 1
  ), numbered AS (
    SELECT scoped.*, row_number() OVER (ORDER BY scoped.created_at DESC, scoped.id DESC) AS ordinal,
      -- 389: who did it. A member of this organisation by the event's membership (or, without one, by its profile):
      -- the role student is «Студент» without a name, any other member is staff with the profile name; automation is
      -- «Система»; anything else is unknown (NULL) and the screen says nothing.
      CASE
        WHEN scoped.author_kind IN ('system', 'service') THEN jsonb_build_object('kind', 'system', 'name', NULL)
        WHEN scoped.author_kind IS DISTINCT FROM 'user' OR member.membership_id IS NULL THEN NULL
        WHEN member.member_role = 'student' THEN jsonb_build_object('kind', 'student', 'name', NULL)
        ELSE jsonb_build_object('kind', 'staff', 'name',
          CASE WHEN char_length(member.display_name) BETWEEN 1 AND 200 AND member.display_name !~ '[[:cntrl:]]'
            THEN member.display_name ELSE NULL END)
      END AS author,
      -- 389: the document line of the «Документы» tab: title of the slot, the time and the review decision.
      CASE WHEN scoped.kind = 'documents' THEN jsonb_build_object(
        'at', scoped.created_at,
        'title', (SELECT CASE WHEN char_length(slot_title.title) BETWEEN 1 AND 500 AND slot_title.title !~ '[[:cntrl:]]'
            THEN slot_title.title ELSE NULL END
          FROM (SELECT COALESCE(slot.display_label, requirement.label) AS title
            FROM platform.document_slots AS slot
            LEFT JOIN platform.document_requirements AS requirement
              ON requirement.organization_id = slot.organization_id AND requirement.id = slot.requirement_id
            WHERE slot.organization_id = actor.organization_id AND slot.id = scoped.target_id
              AND slot.student_case_id = p_student_case_id) AS slot_title),
        'decision', scoped.review_decision)
      END AS document_line
    FROM scoped
    LEFT JOIN LATERAL (
      SELECT membership.id AS membership_id, membership."current_role"::TEXT AS member_role, profile.display_name
      FROM platform.organization_memberships AS membership
      LEFT JOIN platform.profiles AS profile ON profile.id = membership.profile_id
      WHERE scoped.author_kind = 'user'
        AND membership.organization_id = actor.organization_id
        AND (membership.id = scoped.author_membership_id
          OR (scoped.author_membership_id IS NULL AND membership.profile_id = scoped.author_profile_id))
      ORDER BY membership.id
      LIMIT 1
    ) AS member ON TRUE
  )
  SELECT jsonb_build_object(
    'organization_id', actor.organization_id,
    'student_case_id', p_student_case_id,
    'events', COALESCE(jsonb_agg(jsonb_build_object(
      'id', id, 'action', action, 'target_kind', kind, 'target_id', target_id,
      'occurred_at', CASE WHEN kind = 'documents' THEN NULL ELSE created_at END,
      'changed_fields', changed_fields
    ) || CASE WHEN action = 'case.direction.set' THEN jsonb_build_object('direction_change',
        (SELECT platform_private.case_direction_change(direction_event.before_state, direction_event.after_state)
         FROM platform.audit_events AS direction_event
         WHERE direction_event.organization_id = actor.organization_id AND direction_event.id = numbered.id))
      ELSE '{}'::JSONB END
      || CASE WHEN action = 'finance.payment.record' AND kind = 'money' THEN jsonb_build_object('payment_detail',
        (SELECT jsonb_build_object(
           'amount_minor', payment.amount_minor,
           'currency', payment.currency,
           'kind', payment.event_type,
           'label', CASE WHEN char_length(obligation.label) <= 500 AND obligation.label !~ '[[:cntrl:]]'
             THEN obligation.label ELSE NULL END)
         FROM platform.payment_events AS payment
         LEFT JOIN platform.payment_obligations AS obligation
           ON obligation.organization_id = payment.organization_id AND obligation.id = payment.payment_obligation_id
         WHERE payment.organization_id = actor.organization_id AND payment.id = numbered.target_id
           AND payment.student_case_id = p_student_case_id))
      ELSE '{}'::JSONB END
      -- 389: author and document line; on a document event both only for the reader of the case's documents.
      || CASE WHEN kind <> 'documents' THEN jsonb_build_object('author', author)
        WHEN document_reader_ok THEN jsonb_build_object('author', author, 'document_detail', document_line)
        ELSE '{}'::JSONB END
      ORDER BY created_at DESC, id DESC) FILTER (WHERE ordinal <= p_limit), '[]'::JSONB),
    'next_cursor', CASE WHEN count(*) > p_limit THEN
      (SELECT jsonb_build_object('at', created_at, 'id', id) FROM numbered WHERE ordinal = p_limit)
      ELSE NULL END
  ) INTO result FROM numbered;
  RETURN result;
END
$function$;

COMMIT;
