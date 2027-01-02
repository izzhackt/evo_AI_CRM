-- ============================================================
-- 552_platform_inbox_order_by_message.sql
--
-- Список «Сообщений» стоит по последнему сообщению, а не по изменению записи (бриф владельца 02.01.2027).
--
-- До этого место и время строки считались как GREATEST(conversation.updated_at, время последнего сообщения). updated_at
-- двигает любой UPDATE диалога (триггер 044): привязка лида кнопкой «Карточка лида» (464), автопривязка лидов (467, 470),
-- передача. Старый чат без новых сообщений поднимался наверх со временем «сейчас».
--
-- Теперь во всех четырёх местах — сообщение; у чата без сообщений — время его создания. Место строки нигде не хранится,
-- поэтому поднятые чаты сами вернутся на места: данные миграция не трогает, updated_at по-прежнему время изменения записи.
--
-- Меняется только тело private.staff_communication_page (279, 310, 517): подпись, права, поиск, отбор, курсор, waiting_since
-- и «Неотвеченные» прежние. Через неё же идут «Мои» (508) и снимок 122.
-- Forward-only: повтор отказывает inbox_order_by_message_already_applied.
-- ============================================================

BEGIN;

DO $inbox_order_by_message$
DECLARE
  reader CONSTANT REGPROCEDURE := to_regprocedure(
    'private.staff_communication_page(uuid,integer,timestamp with time zone,uuid,platform.communication_queue,platform.communication_status,uuid,text,boolean,boolean,boolean)');
  old_time CONSTANT TEXT :=
    'GREATEST\(\s*conversation\.updated_at,\s*COALESCE\(latest_message\.created_at, conversation\.updated_at\)\s*\)';
  new_time CONSTANT TEXT := 'COALESCE(latest_message.created_at, conversation.created_at)';
  body TEXT;
BEGIN
  IF reader IS NULL THEN
    RAISE EXCEPTION 'inbox_order_by_message_anchor_drift: the reader is missing' USING ERRCODE = '55000';
  END IF;
  SELECT p.prosrc INTO body FROM pg_catalog.pg_proc AS p WHERE p.oid = reader;
  IF pg_catalog.strpos(body, new_time) > 0 THEN
    RAISE EXCEPTION 'inbox_order_by_message_already_applied' USING ERRCODE = '55000';
  END IF;
  IF pg_catalog.md5(body) IS DISTINCT FROM '1558eca15db2f2cef4ddaa67c9134f88'
    OR (SELECT pg_catalog.count(*) FROM pg_catalog.regexp_matches(body, old_time, 'g')) <> 4 THEN
    RAISE EXCEPTION 'inbox_order_by_message_anchor_drift: the body of 279, 310 and 517 changed' USING ERRCODE = '55000';
  END IF;

  EXECUTE pg_catalog.regexp_replace(pg_catalog.pg_get_functiondef(reader), old_time, new_time, 'g');

  SELECT p.prosrc INTO body FROM pg_catalog.pg_proc AS p WHERE p.oid = reader;
  IF pg_catalog.strpos(body, 'updated_at') > 0
    OR (pg_catalog.length(body) - pg_catalog.length(pg_catalog.replace(body, new_time, ''))) <> 4 * pg_catalog.length(new_time) THEN
    RAISE EXCEPTION 'inbox_order_by_message_replace_drift' USING ERRCODE = '55000';
  END IF;
END
$inbox_order_by_message$;

COMMENT ON FUNCTION platform.staff_communication_page(
  UUID, INTEGER, TIMESTAMPTZ, UUID, platform.communication_queue, platform.communication_status, UUID, TEXT,
  BOOLEAN, BOOLEAN, BOOLEAN
) IS
  'Bounded communication queue with canonical search/keyset ordering and the first inbound message in the current unanswered tail; sort_at (552) is the last message time, or the chat''s creation when it has none, never the record''s updated_at; p_waiting_only filters that projection before LIMIT; p_unanswered_first (279) puts awaiting chats first with the cursor (p_before_waiting, p_before_sort_at, p_before_conversation_id).';

NOTIFY pgrst, 'reload schema';
COMMIT;
