-- ============================================================
-- 438: вкладка «Мои» в «WhatsApp» (владелец 11.12.2026: вкладки «Мои · Ждут ответа · Все»)
--
-- «Мои» - переписки, у которых `responsible_sales_membership_id` равен участнику, открывшему страницу. Фильтр обязан
-- работать ДО LIMIT, иначе страница «Мои» окажется короче 50 строк из-за чужих чатов. `platform.staff_communication_page`
-- (279/310, под md5-якорем) такого параметра не имеет, и тело её не копируется и не заменяется.
--
-- Что добавляется (только новое, ничего прежнего не меняется):
--   1. private.staff_communication_mine_page: берёт страницы прежней private.staff_communication_page (поиск, порядок,
--      курсор «Неотвеченных», права `communication.read.full` и множество переписок актёра - всё оттуда), оставляет
--      строки, где ответственный - сам актёр, и дочитывает следующие куски, пока не наберёт p_limit строк или не
--      кончится очередь. Участника берёт из активного допуска базы (`require_domain_actor_read`), а не из аргумента.
--
--      ПОТОЛОК ЧТЕНИЯ: за один вызов читается не больше 20 кусков по 101 строке (2020 переписок). Каждый кусок заново
--      строит множество переписок актёра, поэтому без потолка один вызов у человека с одним-двумя своими чатами
--      в большой организации обошёл бы всю таблицу. Если потолок достигнут раньше, чем набралось p_limit строк, функция
--      отдаёт найденное и ещё одну служебную строку без переписки (conversation_id IS NULL): в ней resume_sort_at,
--      resume_conversation_id и resume_waiting - курсор последней просмотренной строки. Страница честно короче, а
--      «Ранее →» продолжает с этого места; ничего не пропускается и не придумывается.
--   2. platform.staff_communication_mine_page: тонкая обёртка SECURITY INVOKER для RPC, как у прежней функции.
-- Права: EXECUTE только authenticated (anon и service_role отказ); `SET search_path = ''`.
-- ============================================================

BEGIN;

DO $a438_anchor$
BEGIN
  IF to_regprocedure('private.staff_communication_mine_page(uuid,integer,timestamp with time zone,uuid,platform.communication_queue,text,boolean,boolean,boolean)') IS NOT NULL THEN
    RAISE EXCEPTION 'a438_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('private.staff_communication_page(uuid,integer,timestamp with time zone,uuid,platform.communication_queue,platform.communication_status,uuid,text,boolean,boolean,boolean)') IS NULL THEN
    RAISE EXCEPTION 'a438_anchor_drift: private.staff_communication_page (279) is missing' USING ERRCODE = '55000';
  END IF;
END
$a438_anchor$;

CREATE FUNCTION private.staff_communication_mine_page(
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
        WHERE conversation.organization_id = p_organization_id
          AND conversation.id = page_row.conversation_id
          AND conversation.responsible_sales_membership_id = actor_membership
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

CREATE FUNCTION platform.staff_communication_mine_page(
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
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT page.*
  FROM private.staff_communication_mine_page(
    p_organization_id,
    p_limit,
    p_before_sort_at,
    p_before_conversation_id,
    p_queue,
    p_query,
    p_waiting_only,
    p_unanswered_first,
    p_before_waiting
  ) AS page
$$;

REVOKE ALL ON FUNCTION private.staff_communication_mine_page(
  UUID, INTEGER, TIMESTAMPTZ, UUID, platform.communication_queue, TEXT, BOOLEAN, BOOLEAN, BOOLEAN
) FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
REVOKE ALL ON FUNCTION platform.staff_communication_mine_page(
  UUID, INTEGER, TIMESTAMPTZ, UUID, platform.communication_queue, TEXT, BOOLEAN, BOOLEAN, BOOLEAN
) FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION private.staff_communication_mine_page(
  UUID, INTEGER, TIMESTAMPTZ, UUID, platform.communication_queue, TEXT, BOOLEAN, BOOLEAN, BOOLEAN
) TO authenticated;
GRANT EXECUTE ON FUNCTION platform.staff_communication_mine_page(
  UUID, INTEGER, TIMESTAMPTZ, UUID, platform.communication_queue, TEXT, BOOLEAN, BOOLEAN, BOOLEAN
) TO authenticated;

COMMENT ON FUNCTION platform.staff_communication_mine_page(
  UUID, INTEGER, TIMESTAMPTZ, UUID, platform.communication_queue, TEXT, BOOLEAN, BOOLEAN, BOOLEAN
) IS
  'Communication queue page limited to conversations whose responsible sales member is the caller (438); delegates to staff_communication_page for search, order, cursor and access, filters before LIMIT.';

NOTIFY pgrst, 'reload schema';
COMMIT;
