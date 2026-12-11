-- ============================================================
-- 431: «WhatsApp» в CRM — поиск чата по тексту сообщения (владелец 11.12.2026: «найти чат по имени, номеру или тексту»)
--
-- Имя и номер список уже ищет (`platform.staff_communication_page`, миграции 122/279/310 — их не трогаем). Текст сообщений
-- (`communication_messages.body_text`) не искался. Здесь — отдельное чтение, которое страница вызывает рядом со списком:
--   * расширение `pg_trgm` (стандартное contrib, бесплатное) и GIN-индекс по `lower(body_text)` с `gin_trgm_ops`:
--     подстрока от трёх букв ищется по индексу, а не обходом всей таблицы;
--   * `platform.staff_communication_message_search(org, запрос, лимит, очередь)` — обёртка SECURITY INVOKER над
--     `private.staff_communication_message_search(...)` (SECURITY DEFINER, `search_path = ''`). Возвращает чаты, где есть
--     совпавшее сообщение: id чата, id и время самого НОВОГО совпавшего сообщения, тема, очередь и короткая вырезка
--     (до 120 знаков вокруг совпадения, переносы строк схлопнуты).
-- Права те же, что у списка: актор с `communication.read.full` и `platform_can_read_communication_full(org, чат)` для КАЖДОГО
-- чата; очередь можно сузить так же, как в списке. Запрос короче 3 знаков и длиннее 100, лимит вне 1..50 — 22023.
-- Из 200 самых новых совпавших чатов выбираются те, что актору можно читать; отдаётся не больше `p_limit`.
--
-- Цена: `CREATE INDEX` без CONCURRENTLY (миграции идут в транзакции) берёт на таблицу блокировку, которая останавливает ЗАПИСЬ
-- новых сообщений на время построения; чтение идёт. На таблице в десятки тысяч коротких сообщений это секунды. Индекс растёт
-- пропорционально тексту (оценка: порядка размера самих `body_text`).
-- Повторный запуск — a431_already_applied.
-- ============================================================

BEGIN;

DO $a431_guard$
BEGIN
  IF to_regprocedure('private.staff_communication_message_search(uuid,text,integer,platform.communication_queue)') IS NOT NULL THEN
    RAISE EXCEPTION 'a431_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regclass('platform.communication_messages') IS NULL
    OR to_regprocedure('private.platform_can_read_communication_full(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.require_domain_actor_read(uuid,text)') IS NULL THEN
    RAISE EXCEPTION 'a431_anchor_drift: the communication tables or the access helpers are missing' USING ERRCODE = '55000';
  END IF;
END
$a431_guard$;

-- pg_trgm: там, где Supabase держит расширения (`extensions`); если расширение уже стоит, берём его схему; без схемы
-- `extensions` (обычный Postgres в проверках) — `public`, как `vector` (030).
DO $a431_ext$
DECLARE
  ext_schema TEXT;
  fn pg_catalog.regprocedure;
  grantee TEXT;
BEGIN
  SELECT n.nspname INTO ext_schema
  FROM pg_catalog.pg_extension e JOIN pg_catalog.pg_namespace n ON n.oid = e.extnamespace
  WHERE e.extname = 'pg_trgm';
  IF ext_schema IS NULL THEN
    ext_schema := CASE WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname = 'extensions')
      THEN 'extensions' ELSE 'public' END;
    EXECUTE pg_catalog.format('CREATE EXTENSION pg_trgm WITH SCHEMA %I', ext_schema);
  END IF;
  -- В `public` (обычный Postgres в проверках) функции расширения достались бы всем ролям по умолчанию, а 038 держит
  -- `public` закрытой: там исполняются только проверенные RPC. Индексу и читателю (SECURITY DEFINER) это право не нужно,
  -- поэтому оно снимается у PUBLIC, anon и authenticated. В схеме `extensions` (Supabase) права расширения не трогаем.
  IF ext_schema = 'public' THEN
    FOR fn IN
      SELECT p.oid::pg_catalog.regprocedure
      FROM pg_catalog.pg_depend d JOIN pg_catalog.pg_proc p ON p.oid = d.objid
      WHERE d.classid = 'pg_catalog.pg_proc'::pg_catalog.regclass
        AND d.refclassid = 'pg_catalog.pg_extension'::pg_catalog.regclass
        AND d.refobjid = (SELECT e.oid FROM pg_catalog.pg_extension e WHERE e.extname = 'pg_trgm')
        AND d.deptype = 'e'
    LOOP
      EXECUTE pg_catalog.format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', fn);
      FOREACH grantee IN ARRAY ARRAY['anon', 'authenticated'] LOOP
        IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = grantee) THEN
          EXECUTE pg_catalog.format('REVOKE EXECUTE ON FUNCTION %s FROM %I', fn, grantee);
        END IF;
      END LOOP;
    END LOOP;
  END IF;
  EXECUTE pg_catalog.format(
    'CREATE INDEX communication_messages_body_trgm_idx ON platform.communication_messages USING gin (pg_catalog.lower(body_text) %I.gin_trgm_ops)',
    ext_schema);
END
$a431_ext$;

CREATE FUNCTION private.staff_communication_message_search(
  p_organization_id UUID,
  p_query TEXT,
  p_limit INTEGER DEFAULT 20,
  p_queue platform.communication_queue DEFAULT NULL
)
RETURNS TABLE (
  conversation_id UUID,
  message_id UUID,
  message_at TIMESTAMPTZ,
  subject TEXT,
  queue platform.communication_queue,
  snippet TEXT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  needle TEXT;
  pattern TEXT;
BEGIN
  needle := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_query, '')));
  IF pg_catalog.length(needle) < 3 OR pg_catalog.length(needle) > 100 THEN
    RAISE EXCEPTION 'Message search query must be 3 to 100 characters' USING ERRCODE = '22023';
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 50 THEN
    RAISE EXCEPTION 'Invalid search limit' USING ERRCODE = '22023';
  END IF;

  PERFORM 1
  FROM platform_private.require_domain_actor_read(p_organization_id, 'communication.read.full');

  pattern := '%' || pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(needle, '\', '\\'), '%', '\%'), '_', '\_') || '%';

  RETURN QUERY
  WITH matched AS (
    SELECT DISTINCT ON (message.conversation_id)
      message.id AS message_id,
      message.conversation_id,
      message.created_at,
      message.body_text
    FROM platform.communication_messages AS message
    WHERE message.organization_id = p_organization_id
      AND pg_catalog.lower(message.body_text) LIKE pattern
    ORDER BY message.conversation_id, message.created_at DESC, message.id DESC
  ),
  newest AS (
    SELECT matched.* FROM matched
    ORDER BY matched.created_at DESC, matched.message_id DESC
    LIMIT 200
  ),
  readable AS (
    SELECT newest.message_id, newest.created_at, newest.body_text, conversation.id AS conversation_id,
      conversation.subject, conversation.queue,
      GREATEST(pg_catalog.strpos(pg_catalog.lower(newest.body_text), needle) - 40, 1) AS from_at
    FROM newest
    JOIN platform.communication_conversations AS conversation
      ON conversation.organization_id = p_organization_id
      AND conversation.id = newest.conversation_id
    WHERE (p_queue IS NULL OR conversation.queue = p_queue)
      AND COALESCE(private.platform_can_read_communication_full(conversation.organization_id, conversation.id), FALSE)
    ORDER BY newest.created_at DESC, newest.message_id DESC
    LIMIT p_limit
  )
  SELECT
    readable.conversation_id,
    readable.message_id,
    readable.created_at,
    readable.subject,
    readable.queue,
    (CASE WHEN readable.from_at > 1 THEN '…' ELSE '' END)
      || pg_catalog.btrim(pg_catalog.regexp_replace(pg_catalog.substr(readable.body_text, readable.from_at, 118), '\s+', ' ', 'g'))
      || (CASE WHEN readable.from_at + 118 <= pg_catalog.length(readable.body_text) THEN '…' ELSE '' END)
  FROM readable
  ORDER BY readable.created_at DESC, readable.message_id DESC;
END
$$;

CREATE FUNCTION platform.staff_communication_message_search(
  p_organization_id UUID,
  p_query TEXT,
  p_limit INTEGER DEFAULT 20,
  p_queue platform.communication_queue DEFAULT NULL
)
RETURNS TABLE (
  conversation_id UUID,
  message_id UUID,
  message_at TIMESTAMPTZ,
  subject TEXT,
  queue platform.communication_queue,
  snippet TEXT
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT hit.*
  FROM private.staff_communication_message_search(p_organization_id, p_query, p_limit, p_queue) AS hit
$$;

REVOKE ALL ON FUNCTION private.staff_communication_message_search(UUID, TEXT, INTEGER, platform.communication_queue)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
REVOKE ALL ON FUNCTION platform.staff_communication_message_search(UUID, TEXT, INTEGER, platform.communication_queue)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION private.staff_communication_message_search(UUID, TEXT, INTEGER, platform.communication_queue)
  TO authenticated;
GRANT EXECUTE ON FUNCTION platform.staff_communication_message_search(UUID, TEXT, INTEGER, platform.communication_queue)
  TO authenticated;

COMMENT ON FUNCTION platform.staff_communication_message_search(UUID, TEXT, INTEGER, platform.communication_queue) IS
  'Chats whose message text contains the query (3..100 chars): newest matching message per chat, a short snippet, only chats the caller can read in full (431).';

NOTIFY pgrst, 'reload schema';
COMMIT;
