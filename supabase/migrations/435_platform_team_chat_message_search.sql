-- ============================================================
-- 435: «Командный чат» — поиск по тексту сообщений во всех каналах, которые сотрудник может читать
-- (владелец 11.12.2026: «Командный чат … поиск по сообщениям»).
--
-- Внутриканальный поиск (`platform.team_chat_read_page`, режим search) остаётся как есть. Здесь — отдельное чтение для
-- поля поиска в списке каналов:
--   * расширение `pg_trgm` (стандартное contrib, бесплатное) и GIN-индекс по `lower(body)` с `gin_trgm_ops`: подстрока от трёх
--     знаков ищется по индексу, а не обходом всей таблицы. Расширение ставится «если его ещё нет» в ту же схему, где его
--     держит Supabase (`extensions`), а если оно уже стоит — берётся его схема: порядок с другой миграцией, которая тоже
--     его ставит (431), не важен;
--   * `platform.team_chat_message_search(org, запрос, лимит)` — обёртка SECURITY INVOKER над
--     `private.team_chat_message_search(...)` (SECURITY DEFINER, `search_path = ''`). Возвращает самые новые совпавшие
--     сообщения: id сообщения, канал, время, короткое имя автора («Айгерим С.»), полное имя (для подсказки) и вырезку (до 120
--     знаков вокруг совпадения, переносы строк схлопнуты).
-- Права те же, что у чтения канала: актор этой организации (не студент) и `platform_private.team_chat_can_access(org, канал)`
-- для каждого канала (миграции 141/156): «Общий» — всем сотрудникам, «Продажи» и «Поступление» — по праву на канал.
-- Каналы, которые актору читать нельзя, в ответ не попадают вовсе. Удалённые сообщения (текст стёрт) не ищутся.
-- Запрос короче 3 знаков и длиннее 100, лимит вне 1..50 — 22023.
--
-- Цена: `CREATE INDEX` без CONCURRENTLY (миграции идут в транзакции) на время построения останавливает ЗАПИСЬ в
-- `team_chat_messages`; чтение идёт. Таблица — сообщения команды (тысячи коротких строк), построение — доли секунды.
-- Повторный запуск — a435_already_applied.
-- ============================================================

BEGIN;

DO $a435_guard$
BEGIN
  IF to_regprocedure('private.team_chat_message_search(uuid,text,integer)') IS NOT NULL THEN
    RAISE EXCEPTION 'a435_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regclass('platform.team_chat_messages') IS NULL
    OR to_regprocedure('platform_private.team_chat_can_access(uuid,text)') IS NULL
    OR to_regprocedure('platform.current_actor_authority()') IS NULL THEN
    RAISE EXCEPTION 'a435_anchor_drift: the team chat tables or the access helpers are missing' USING ERRCODE = '55000';
  END IF;
END
$a435_guard$;

-- pg_trgm: если уже стоит (другая миграция, прежний запуск) — берём его схему; иначе ставим туда, где Supabase держит
-- расширения (`extensions`), а без неё (обычный Postgres в проверках) — в `public`, как `vector` (030).
DO $a435_ext$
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
    EXECUTE pg_catalog.format('CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA %I', ext_schema);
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
    'CREATE INDEX team_chat_messages_body_trgm_idx ON platform.team_chat_messages USING gin (pg_catalog.lower(body) %I.gin_trgm_ops) WHERE deleted_at IS NULL',
    ext_schema);
END
$a435_ext$;

CREATE FUNCTION private.team_chat_message_search(
  p_organization_id UUID,
  p_query TEXT,
  p_limit INTEGER DEFAULT 20
)
RETURNS TABLE (
  message_id UUID,
  channel_key TEXT,
  created_at TIMESTAMPTZ,
  author_short_name TEXT,
  author_name TEXT,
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
  allowed TEXT[];
BEGIN
  needle := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_query, '')));
  IF pg_catalog.length(needle) < 3 OR pg_catalog.length(needle) > 100 THEN
    RAISE EXCEPTION 'Message search query must be 3 to 100 characters' USING ERRCODE = '22023';
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 50 THEN
    RAISE EXCEPTION 'Invalid search limit' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO actor FROM platform.current_actor_authority();
  IF actor.membership_id IS NULL
    OR actor.organization_id IS DISTINCT FROM p_organization_id
    OR actor.platform_role = 'student' THEN
    RAISE EXCEPTION 'team_chat_forbidden' USING ERRCODE = '42501';
  END IF;

  -- Каналы, которые актор может читать (одно чтение права на канал, а не на каждую найденную строку).
  allowed := ARRAY(
    SELECT c.key FROM (VALUES ('general'), ('sales'), ('admissions')) AS c(key)
    WHERE platform_private.team_chat_can_access(p_organization_id, c.key) IS TRUE
  );

  pattern := '%' || pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(needle, '\', '\\'), '%', '\%'), '_', '\_') || '%';

  RETURN QUERY
  WITH hits AS (
    SELECT message.id, message.channel_key, message.created_at, message.body, message.author_membership_id,
      GREATEST(pg_catalog.strpos(pg_catalog.lower(message.body), needle) - 40, 1) AS from_at
    FROM platform.team_chat_messages AS message
    WHERE message.organization_id = p_organization_id
      AND message.channel_key = ANY (allowed)
      AND message.deleted_at IS NULL
      AND pg_catalog.lower(message.body) LIKE pattern
    ORDER BY message.created_at DESC, message.id DESC
    LIMIT p_limit
  )
  SELECT
    hits.id,
    hits.channel_key,
    hits.created_at,
    -- «Имя Ф.»: как у `shortPersonName` в интерфейсе; имя из одного слова или со второй частью не с буквы не сокращается.
    CASE WHEN pg_catalog.split_part(pg_catalog.btrim(person.display_name), ' ', 2) ~ '^[[:alpha:]]'
      THEN pg_catalog.split_part(pg_catalog.btrim(person.display_name), ' ', 1) || ' '
        || pg_catalog.substr(pg_catalog.split_part(pg_catalog.btrim(person.display_name), ' ', 2), 1, 1) || '.'
      ELSE COALESCE(pg_catalog.btrim(person.display_name), 'Участник') END,
    COALESCE(pg_catalog.btrim(person.display_name), 'Участник'),
    (CASE WHEN hits.from_at > 1 THEN '…' ELSE '' END)
      || pg_catalog.btrim(pg_catalog.regexp_replace(pg_catalog.substr(hits.body, hits.from_at, 118), '\s+', ' ', 'g'))
      || (CASE WHEN hits.from_at + 118 <= pg_catalog.length(hits.body) THEN '…' ELSE '' END)
  FROM hits
  LEFT JOIN platform.organization_memberships AS member
    ON member.organization_id = p_organization_id AND member.id = hits.author_membership_id
  LEFT JOIN platform.profiles AS person ON person.id = member.profile_id
  ORDER BY hits.created_at DESC, hits.id DESC;
END
$$;

CREATE FUNCTION platform.team_chat_message_search(
  p_organization_id UUID,
  p_query TEXT,
  p_limit INTEGER DEFAULT 20
)
RETURNS TABLE (
  message_id UUID,
  channel_key TEXT,
  created_at TIMESTAMPTZ,
  author_short_name TEXT,
  author_name TEXT,
  snippet TEXT
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT hit.*
  FROM private.team_chat_message_search(p_organization_id, p_query, p_limit) AS hit
$$;

REVOKE ALL ON FUNCTION private.team_chat_message_search(UUID, TEXT, INTEGER)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
REVOKE ALL ON FUNCTION platform.team_chat_message_search(UUID, TEXT, INTEGER)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION private.team_chat_message_search(UUID, TEXT, INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION platform.team_chat_message_search(UUID, TEXT, INTEGER) TO authenticated;

COMMENT ON FUNCTION platform.team_chat_message_search(UUID, TEXT, INTEGER) IS
  'Newest team chat messages whose text contains the query (3..100 chars), only in channels the caller may read: a short author name and a snippet of up to 120 characters (435).';

NOTIFY pgrst, 'reload schema';
COMMIT;
