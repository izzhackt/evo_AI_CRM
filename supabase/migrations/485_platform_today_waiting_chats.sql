-- ============================================================
-- 485: «Сегодня» → «Ждут»: все чаты WhatsApp и Instagram без ответа (владелец 28.12.2026: «всее должны быть там»)
--
-- Одно чтение сразу всех таких чатов (как задачи в 372): список «Сообщений» отдаёт по 100 строк и не называет ответственного.
--  1. Какие переписки: те, что сам сотрудник читает в «Сообщениях» (`communication.read.full`, то же множество, что у
--     staff_communication_page после 310), где клиенту не ответили — последнее сообщение входящее. waiting_since — первое
--     входящее после последнего исходящего: то же правило, что у 279 (расхождение ловит набор supabase/tests).
--  2. Кто отвечает: клиент уже студент (у переписки есть дело, или у клиента есть незакрытое) — раздел «admissions», куратор
--     дела; иначе раздел «sales», ответственный за лид переписки; нет ни того, ни другого — никто.
--  3. Чужое не раскрывается: строка, чей лид или дело сотрудник не читает, не отдаётся вовсе. Исключение — новое обращение,
--     которое ещё никто не взял: те, кому 470 разрешает его взять («Неразобранное»), видят и чат, и сам лид.
--  4. Имён клиентов, номеров и текстов сообщений функция не отдаёт (тема чата — маска вида «WhatsApp ••••1234»):
--     имя и номер «Сегодня» читает штатным 278, по его правилам доступа.
-- Отдаёт не больше 5000 самых недавних; если их больше — truncated, и «Сегодня» число не показывает.
-- Права: EXECUTE только authenticated (anon и service_role отказ); SECURITY DEFINER с SET search_path = ''.
-- ============================================================

BEGIN;

DO $a485_guard$
BEGIN
  IF to_regprocedure('platform.staff_waiting_chats_v1(uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'a485_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform_private.require_domain_actor_read(uuid,text)') IS NULL
    OR to_regprocedure('platform_private.staff_visible_ids_for_actor_v1(uuid,text,text,uuid[])') IS NULL
    OR to_regprocedure('platform_private.staff_readable_case_ids_for_actor_v1(uuid,uuid[])') IS NULL
    OR to_regprocedure('platform_private.sales_unsorted_actor()') IS NULL
    OR to_regclass('platform_private.wazzup_channels') IS NULL THEN
    RAISE EXCEPTION 'a485_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
END
$a485_guard$;

CREATE FUNCTION platform.staff_waiting_chats_v1(p_organization_id UUID)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_limit CONSTANT INTEGER := 5000;
  v_result JSONB;
BEGIN
  PERFORM 1 FROM platform_private.require_domain_actor_read(p_organization_id, 'communication.read.full');

  WITH readable AS MATERIALIZED (
    SELECT v.id FROM platform_private.staff_visible_ids_for_actor_v1(
      p_organization_id, 'communication.read.full', 'conversation') AS v(id)
  ),
  waiting AS MATERIALIZED (
    SELECT c.id, c.queue, c.subject, c.student_case_id, c.canonical_client_id, c.canonical_lead_id,
      c.current_curator_membership_id, c.wazzup_channel_id, unanswered.created_at AS waiting_since
    FROM platform.communication_conversations AS c
    JOIN LATERAL (
      SELECT m.direction FROM platform.communication_messages AS m
      WHERE m.organization_id = c.organization_id AND m.conversation_id = c.id
      ORDER BY m.created_at DESC, m.id DESC
      LIMIT 1
    ) AS latest ON latest.direction = 'inbound'
    LEFT JOIN LATERAL (
      SELECT m.created_at, m.id FROM platform.communication_messages AS m
      WHERE m.organization_id = c.organization_id AND m.conversation_id = c.id AND m.direction = 'outbound'
      ORDER BY m.created_at DESC, m.id DESC
      LIMIT 1
    ) AS answered ON TRUE
    JOIN LATERAL (
      SELECT m.created_at FROM platform.communication_messages AS m
      WHERE m.organization_id = c.organization_id AND m.conversation_id = c.id AND m.direction = 'inbound'
        AND (answered.id IS NULL OR (m.created_at, m.id) > (answered.created_at, answered.id))
      ORDER BY m.created_at, m.id
      LIMIT 1
    ) AS unanswered ON TRUE
    WHERE c.organization_id = p_organization_id AND c.id IN (SELECT r.id FROM readable AS r)
  ),
  -- Клиент уже студент: дело переписки или незакрытое дело клиента (как в 470: студент — не новое обращение).
  located AS MATERIALIZED (
    SELECT w.*, student.id AS case_id, student.current_curator_membership_id AS case_curator,
      CASE WHEN student.id IS NOT NULL OR w.queue = 'curator' THEN 'admissions' ELSE 'sales' END AS section
    FROM waiting AS w
    LEFT JOIN LATERAL (
      SELECT s.id, s.current_curator_membership_id FROM platform.student_cases AS s
      WHERE s.organization_id = p_organization_id
        AND (s.id = w.student_case_id
          OR (w.student_case_id IS NULL AND s.canonical_client_id = w.canonical_client_id AND s.state <> 'closed'))
      ORDER BY s.created_at DESC, s.id
      LIMIT 1
    ) AS student ON TRUE
  ),
  readable_cases AS MATERIALIZED (
    SELECT v.id FROM platform_private.staff_readable_case_ids_for_actor_v1(p_organization_id,
      ARRAY(SELECT l.case_id FROM located AS l WHERE l.case_id IS NOT NULL)) AS v(id)
  ),
  readable_leads AS MATERIALIZED (
    SELECT v.id FROM platform_private.staff_visible_ids_for_actor_v1(p_organization_id, 'lead.read', 'lead',
      ARRAY(SELECT l.canonical_lead_id FROM located AS l WHERE l.section = 'sales' AND l.canonical_lead_id IS NOT NULL)) AS v(id)
  ),
  -- Кому 470 разрешает брать «Неразобранное».
  pool AS MATERIALIZED (
    SELECT EXISTS (SELECT 1 FROM platform_private.sales_unsorted_actor() AS a
      WHERE a.organization_id = p_organization_id) AS eligible
  ),
  owned AS MATERIALIZED (
    SELECT l.id AS conversation_id, l.waiting_since, l.section, l.subject, l.case_id, lead.id AS lead_id,
      CASE WHEN channel.transport = 'instagram' THEN 'instagram' ELSE 'whatsapp' END AS channel,
      CASE WHEN l.section = 'admissions' THEN COALESCE(l.case_curator, l.current_curator_membership_id)
        ELSE lead.current_owner_membership_id END AS owner_membership_id
    FROM located AS l
    LEFT JOIN platform.leads AS lead
      ON l.section = 'sales' AND lead.organization_id = p_organization_id AND lead.id = l.canonical_lead_id
    LEFT JOIN platform_private.wazzup_channels AS channel
      ON channel.organization_id = p_organization_id AND channel.channel_id = l.wazzup_channel_id
    WHERE (l.case_id IS NULL OR l.case_id IN (SELECT rc.id FROM readable_cases AS rc))
      AND (l.section <> 'sales' OR l.canonical_lead_id IS NULL OR l.canonical_lead_id IN (SELECT rl.id FROM readable_leads AS rl)
        OR (lead.current_owner_membership_id IS NULL AND lead.lifecycle_state = 'open' AND lead.stage_key = 'new'
          AND (SELECT p.eligible FROM pool AS p)))
    ORDER BY l.waiting_since DESC, l.id
    LIMIT v_limit + 1
  )
  SELECT jsonb_build_object(
    'truncated', (SELECT count(*) FROM owned) > v_limit,
    'chats', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('conversation_id', o.conversation_id, 'waiting_since', o.waiting_since,
          'section', o.section, 'channel', o.channel, 'subject', o.subject, 'student_case_id', o.case_id, 'lead_id', o.lead_id,
          'owner_membership_id', o.owner_membership_id, 'owner_display_name', profile.display_name)
        ORDER BY o.waiting_since DESC, o.conversation_id)
      FROM (SELECT * FROM owned ORDER BY waiting_since DESC, conversation_id LIMIT v_limit) AS o
      LEFT JOIN platform.organization_memberships AS membership
        ON membership.organization_id = p_organization_id AND membership.id = o.owner_membership_id
      LEFT JOIN platform.profiles AS profile ON profile.id = membership.profile_id), '[]'::JSONB))
  INTO v_result;
  RETURN v_result;
END
$$;

REVOKE ALL ON FUNCTION platform.staff_waiting_chats_v1(UUID) FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION platform.staff_waiting_chats_v1(UUID) TO authenticated;
COMMENT ON FUNCTION platform.staff_waiting_chats_v1(UUID) IS
  'Migration 485: every WhatsApp/Instagram chat the member reads where the client is still unanswered, with who is responsible (case curator for students, else the lead owner); chats whose lead or case the member cannot read are left out; no client names, numbers or message text; at most 5000, newest first.';

COMMIT;
