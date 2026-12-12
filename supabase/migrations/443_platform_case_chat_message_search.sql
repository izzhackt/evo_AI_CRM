-- ============================================================
-- 443: «Переписка» (чат по делу, /messages) — поиск дела по тексту сообщения (владелец 11.12.2026: «поиск по тексту сообщения»,
-- как в списке «WhatsApp», миграция 431).
--
-- Имя студента список «Переписки» уже ищет (`platform.staff_case_chat_threads_v2`, миграция 234 — её не трогаем). Текст
-- сообщений (`case_chat_messages.body`) не искался. Здесь — отдельное чтение, которое страница вызывает рядом со списком:
--   * GIN-индекс по `lower(body)` с `gin_trgm_ops`: подстрока от трёх знаков ищется по индексу. Расширение `pg_trgm` уже
--     поставила 431 (бесплатное contrib); здесь оно только проверяется, а схема берётся у него самого;
--   * `platform.staff_case_chat_message_search_v1(запрос, очередь, лимит)` — SECURITY DEFINER, `search_path = ''`. Возвращает
--     дела, где есть совпавшее сообщение: id дела, имя студента, id и время самого НОВОГО совпавшего сообщения и короткая
--     вырезка (до 120 знаков вокруг совпадения, переносы строк схлопнуты). Тело сообщения целиком не отдаётся.
-- Права те же, что у списка 234: актор этой организации, не студент; только дела `state = 'active'` и только те, что
-- актору можно читать (`private.platform_can_read_student_case`, то есть `case.read.full` на этом деле). Очередь («Нужен
-- ответ», «Ждём студента») сужает так же, как в списке. Запрос короче 3 и длиннее 100 знаков, очередь вне двух значений и
-- лимит вне 1..50 — 22023. Из 200 самых новых совпавших дел берутся те, что актору можно читать; отдаётся не больше лимита.
--
-- Цена: `CREATE INDEX` без CONCURRENTLY (миграции идут в транзакции) на время построения останавливает ЗАПИСЬ в
-- `case_chat_messages`; чтение идёт. Таблица — сообщения кураторов и студентов по делам, короткие строки; построение —
-- секунды. Индекс растёт пропорционально тексту.
-- Повторный запуск — a443_already_applied.
-- ============================================================

BEGIN;

DO $a443_guard$
BEGIN
  IF to_regprocedure('platform.staff_case_chat_message_search_v1(text,text,integer)') IS NOT NULL THEN
    RAISE EXCEPTION 'a443_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regclass('platform.case_chat_messages') IS NULL
    OR to_regclass('platform.case_chat_threads') IS NULL
    OR to_regprocedure('private.platform_can_read_student_case(uuid,uuid)') IS NULL
    OR to_regprocedure('platform.current_actor_authority()') IS NULL THEN
    RAISE EXCEPTION 'a443_anchor_drift: the case chat tables or the access helpers are missing' USING ERRCODE = '55000';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_extension WHERE extname = 'pg_trgm') THEN
    RAISE EXCEPTION 'a443_prerequisite_missing: pg_trgm is not installed (migration 431 installs it)' USING ERRCODE = '55000';
  END IF;
END
$a443_guard$;

DO $a443_index$
DECLARE
  ext_schema TEXT;
BEGIN
  SELECT n.nspname INTO ext_schema
  FROM pg_catalog.pg_extension e JOIN pg_catalog.pg_namespace n ON n.oid = e.extnamespace
  WHERE e.extname = 'pg_trgm';
  EXECUTE pg_catalog.format(
    'CREATE INDEX case_chat_messages_body_trgm_idx ON platform.case_chat_messages USING gin (pg_catalog.lower(body) %I.gin_trgm_ops)',
    ext_schema);
END
$a443_index$;

CREATE FUNCTION platform.staff_case_chat_message_search_v1(
  p_query TEXT,
  p_await_state TEXT DEFAULT NULL,
  p_limit INTEGER DEFAULT 20
)
RETURNS TABLE (
  student_case_id UUID,
  student_display_name TEXT,
  message_id UUID,
  message_at TIMESTAMPTZ,
  snippet TEXT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor RECORD;
  needle TEXT;
  pattern TEXT;
BEGIN
  SELECT * INTO actor FROM platform.current_actor_authority();
  IF actor.membership_id IS NULL OR actor.platform_role = 'student' THEN
    RAISE EXCEPTION 'case_chat_forbidden' USING ERRCODE = '42501';
  END IF;

  needle := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_query, '')));
  IF pg_catalog.length(needle) < 3 OR pg_catalog.length(needle) > 100 THEN
    RAISE EXCEPTION 'Message search query must be 3 to 100 characters' USING ERRCODE = '22023';
  END IF;
  IF p_await_state IS NOT NULL AND p_await_state NOT IN ('needs_reply', 'awaiting_student') THEN
    RAISE EXCEPTION 'case_chat_invalid' USING ERRCODE = '22023';
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 50 THEN
    RAISE EXCEPTION 'Invalid search limit' USING ERRCODE = '22023';
  END IF;

  pattern := '%' || pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(needle, '\', '\\'), '%', '\%'), '_', '\_') || '%';

  RETURN QUERY
  WITH matched AS (
    SELECT DISTINCT ON (message.student_case_id)
      message.id AS message_id,
      message.student_case_id,
      message.created_at,
      message.body
    FROM platform.case_chat_messages AS message
    JOIN platform.student_cases AS student_case
      ON student_case.organization_id = message.organization_id
      AND student_case.id = message.student_case_id
      AND student_case.state = 'active'
    LEFT JOIN platform.case_chat_threads AS thread
      ON thread.organization_id = message.organization_id
      AND thread.student_case_id = message.student_case_id
    WHERE message.organization_id = actor.organization_id
      AND (p_await_state IS NULL OR thread.await_state = p_await_state)
      AND pg_catalog.lower(message.body) LIKE pattern
      -- Права — до любого предела: иначе 200 свежих совпадений в чужих делах скрыли бы совпадения в своих.
      AND COALESCE(private.platform_can_read_student_case(message.organization_id, message.student_case_id), FALSE)
    ORDER BY message.student_case_id, message.created_at DESC, message.id DESC
  ),
  newest AS (
    SELECT matched.* FROM matched
    ORDER BY matched.created_at DESC, matched.message_id DESC
    LIMIT 200
  ),
  readable AS (
    SELECT newest.message_id, newest.created_at, newest.body, student_case.id AS student_case_id,
      student_case.student_display_name,
      GREATEST(pg_catalog.strpos(pg_catalog.lower(newest.body), needle) - 40, 1) AS from_at
    FROM newest
    JOIN platform.student_cases AS student_case
      ON student_case.organization_id = actor.organization_id
      AND student_case.id = newest.student_case_id
    WHERE COALESCE(private.platform_can_read_student_case(student_case.organization_id, student_case.id), FALSE)
    ORDER BY newest.created_at DESC, newest.message_id DESC
    LIMIT p_limit
  )
  SELECT
    readable.student_case_id,
    readable.student_display_name,
    readable.message_id,
    readable.created_at,
    (CASE WHEN readable.from_at > 1 THEN '…' ELSE '' END)
      || pg_catalog.btrim(pg_catalog.regexp_replace(pg_catalog.substr(readable.body, readable.from_at, 118), '\s+', ' ', 'g'))
      || (CASE WHEN readable.from_at + 118 <= pg_catalog.length(readable.body) THEN '…' ELSE '' END)
  FROM readable
  ORDER BY readable.created_at DESC, readable.message_id DESC;
END
$$;

REVOKE ALL ON FUNCTION platform.staff_case_chat_message_search_v1(TEXT, TEXT, INTEGER)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION platform.staff_case_chat_message_search_v1(TEXT, TEXT, INTEGER) TO authenticated;

COMMENT ON FUNCTION platform.staff_case_chat_message_search_v1(TEXT, TEXT, INTEGER) IS
  'Active cases whose chat holds the query text (3..100 chars): newest matching message per case and a snippet of up to 120 characters, only cases the caller can read in full (443).';

NOTIFY pgrst, 'reload schema';
COMMIT;
