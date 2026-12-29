-- ============================================================
-- 508: «Мои» в Inbox — чаты по лидам, которые ведёт сотрудник (владелец 29.12.2026: вкладка была пустой)
--
-- 440 считала «своим» чат, где responsible_sales_membership_id равен сотруднику. У чата WhatsApp и Instagram это не продавец, а
-- служебный ответственный приёма: одна учётная запись на все чаты (325). Назначение лида («Взять себе», «Ведёт», перенос из
-- amoCRM) это поле не меняет. Поэтому у всех, кроме этой записи, «Мои» были пустыми.
--
-- Теперь «свой» чат — привязанный к лиду, который ведёт сотрудник (leads.current_owner_membership_id): то же правило, что у
-- чатов продаж в «Сегодня» → «Ждут» (486). Чат без лида и лид без ответственного никому не «мои»; закрытый лид остаётся
-- в «Моих» своего ответственного.
--
-- Меняется только тело private.staff_communication_mine_page: сигнатура, гранты, права доступа, порядок, поиск, курсор и потолок
-- чтения — прежние (440). Дочитывание не начинается, если ни один чат не привязан к лиду сотрудника: пустая вкладка отвечает
-- пусто, без «Ранее →». Данные не меняются; кто какие чаты читает, не меняется.
-- ============================================================

BEGIN;

DO $a508_anchor$
DECLARE
  v_body TEXT;
BEGIN
  IF to_regprocedure('private.staff_communication_mine_page(uuid,integer,timestamp with time zone,uuid,platform.communication_queue,text,boolean,boolean,boolean)') IS NULL THEN
    RAISE EXCEPTION 'a508_anchor_drift: private.staff_communication_mine_page (440) is missing' USING ERRCODE = '55000';
  END IF;
  v_body := pg_catalog.pg_get_functiondef(
    'private.staff_communication_mine_page(uuid,integer,timestamp with time zone,uuid,platform.communication_queue,text,boolean,boolean,boolean)'::regprocedure);
  IF pg_catalog.strpos(v_body, 'current_owner_membership_id') > 0 THEN
    RAISE EXCEPTION 'a508_already_applied' USING ERRCODE = '55000';
  END IF;
  IF pg_catalog.strpos(v_body, 'conversation.responsible_sales_membership_id = actor_membership') = 0 THEN
    RAISE EXCEPTION 'a508_anchor_drift: the body of 440 changed' USING ERRCODE = '55000';
  END IF;
END
$a508_anchor$;

CREATE OR REPLACE FUNCTION private.staff_communication_mine_page(
  p_organization_id UUID,
  p_limit INTEGER,
  p_before_sort_at TIMESTAMPTZ DEFAULT NULL,
  p_before_conversation_id UUID DEFAULT NULL,
  p_queue platform.communication_queue DEFAULT NULL,
  p_query TEXT DEFAULT NULL,
  p_waiting_only BOOLEAN DEFAULT FALSE,
  p_unanswered_first BOOLEAN DEFAULT FALSE,
  p_before_waiting BOOLEAN DEFAULT NULL
)
RETURNS TABLE (
  conversation_id UUID,
  student_case_id UUID,
  queue platform.communication_queue,
  status platform.communication_status,
  subject TEXT,
  waha_session_name TEXT,
  kommo_account_id BIGINT,
  kommo_conversation_id TEXT,
  amocrm_account_id BIGINT,
  amocrm_lead_id BIGINT,
  amocrm_contact_id BIGINT,
  created_at TIMESTAMPTZ,
  sort_at TIMESTAMPTZ,
  last_message_direction platform.communication_direction,
  last_message_at TIMESTAMPTZ,
  waiting_since TIMESTAMPTZ,
  resume_sort_at TIMESTAMPTZ,
  resume_conversation_id UUID,
  resume_waiting BOOLEAN
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor_membership UUID;
  cursor_at TIMESTAMPTZ := p_before_sort_at;
  cursor_id UUID := p_before_conversation_id;
  cursor_waiting BOOLEAN := p_before_waiting;
  chunk_size CONSTANT INTEGER := 101;
  max_chunks CONSTANT INTEGER := 20;
  chunks_read INTEGER := 0;
  chunk_rows INTEGER;
  emitted INTEGER := 0;
  page_row RECORD;
BEGIN
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 101 THEN
    RAISE EXCEPTION 'Invalid page limit' USING ERRCODE = '22023';
  END IF;

  SELECT actor.actor_membership_id
  INTO actor_membership
  FROM platform_private.require_domain_actor_read(
    p_organization_id,
    'communication.read.full'
  ) AS actor;

  -- Ни одного чата по своим лидам: листать общую очередь незачем.
  IF NOT EXISTS (
    SELECT 1
    FROM platform.leads AS lead
    JOIN platform.communication_conversations AS conversation
      ON conversation.organization_id = lead.organization_id AND conversation.canonical_lead_id = lead.id
    WHERE lead.organization_id = p_organization_id AND lead.current_owner_membership_id = actor_membership
  ) THEN
    RETURN;
  END IF;

  LOOP
    chunk_rows := 0;
    chunks_read := chunks_read + 1;
    FOR page_row IN
      SELECT page.*
      FROM private.staff_communication_page(
        p_organization_id,
        chunk_size,
        cursor_at,
        cursor_id,
        p_queue,
        NULL,
        NULL,
        p_query,
        p_waiting_only,
        p_unanswered_first,
        cursor_waiting
      ) AS page
    LOOP
      chunk_rows := chunk_rows + 1;
      cursor_at := page_row.sort_at;
      cursor_id := page_row.conversation_id;
      cursor_waiting := CASE
        WHEN COALESCE(p_unanswered_first, FALSE) THEN page_row.waiting_since IS NOT NULL
        ELSE NULL
      END;
      IF EXISTS (
        SELECT 1
        FROM platform.communication_conversations AS conversation
        JOIN platform.leads AS lead
          ON lead.organization_id = conversation.organization_id AND lead.id = conversation.canonical_lead_id
        WHERE conversation.organization_id = p_organization_id
          AND conversation.id = page_row.conversation_id
          AND lead.current_owner_membership_id = actor_membership
      ) THEN
        conversation_id := page_row.conversation_id;
        student_case_id := page_row.student_case_id;
        queue := page_row.queue;
        status := page_row.status;
        subject := page_row.subject;
        waha_session_name := page_row.waha_session_name;
        kommo_account_id := page_row.kommo_account_id;
        kommo_conversation_id := page_row.kommo_conversation_id;
        amocrm_account_id := page_row.amocrm_account_id;
        amocrm_lead_id := page_row.amocrm_lead_id;
        amocrm_contact_id := page_row.amocrm_contact_id;
        created_at := page_row.created_at;
        sort_at := page_row.sort_at;
        last_message_direction := page_row.last_message_direction;
        last_message_at := page_row.last_message_at;
        waiting_since := page_row.waiting_since;
        resume_sort_at := NULL;
        resume_conversation_id := NULL;
        resume_waiting := NULL;
        RETURN NEXT;
        emitted := emitted + 1;
        EXIT WHEN emitted >= p_limit;
      END IF;
    END LOOP;
    EXIT WHEN emitted >= p_limit OR chunk_rows < chunk_size;
    IF chunks_read >= max_chunks THEN
      -- The cap: hand back where the scan stopped instead of reading on.
      conversation_id := NULL; student_case_id := NULL; queue := NULL; status := NULL; subject := NULL;
      waha_session_name := NULL; kommo_account_id := NULL; kommo_conversation_id := NULL; amocrm_account_id := NULL;
      amocrm_lead_id := NULL; amocrm_contact_id := NULL; created_at := NULL; sort_at := NULL;
      last_message_direction := NULL; last_message_at := NULL; waiting_since := NULL;
      resume_sort_at := cursor_at;
      resume_conversation_id := cursor_id;
      resume_waiting := cursor_waiting;
      RETURN NEXT;
      EXIT;
    END IF;
  END LOOP;
  RETURN;
END
$$;

COMMENT ON FUNCTION platform.staff_communication_mine_page(
  UUID, INTEGER, TIMESTAMPTZ, UUID, platform.communication_queue, TEXT, BOOLEAN, BOOLEAN, BOOLEAN
) IS
  'Communication queue page limited to conversations whose lead the caller leads (508; 440 used the chat''s intake owner); delegates to staff_communication_page for search, order, cursor and access, filters before LIMIT.';

NOTIFY pgrst, 'reload schema';
COMMIT;
