-- ============================================================
-- 413_platform_drop_reply_snippets.sql
--
-- Удаление «Шаблонов ответов» (решение владельца 08.12.2026: «не нужно, мусор»; в проде 2 шаблона, удалять их владелец
-- разрешил). Код и интерфейс убраны отдельным PR (#1733), этот PR должен сливаться после него. Миграция:
--   1. «Материалы CRM»: выгрузка (platform_private.kb_canonical_snapshots, 203) больше не читает шаблоны, поиск
--      (platform.kb_search_canonical_v1, 205) не отдаёт вид «snippet»; тело меняется самопроверяемой заменой фрагмента, как в 376/389;
--   2. удаляются 9 функций шаблонов (private.* — 156 уже убрала reply_snippet_audience_visible — и platform.*) и таблица
--      platform.reply_snippets вместе с индексами и триггером (строки таблицы удаляются вместе с ней, число — в NOTICE).
--
-- Намеренно НЕ тронуто:
--   * platform.permission_definitions (append-only, триггер 041) и опубликованные наборы ролей (неизменяемы): коды
--     reply.snippet.* остаются как неиспользуемые, ни одна функция их больше не проверяет;
--   * журнал аудита: действия snippet.* и вид записи reply_snippet остаются в списках p7a_safe_audit_*, чтобы прежние записи читались.
--
-- Защита: если таблица, набор функций или чужие ссылки на таблицу выглядят иначе, чем ожидается, миграция падает и ничего не
-- меняет. Forward-only: повтор — a413_already_applied. Хук набора в scripts/test-runners/test-postgres-authorization.sh
-- привязан к имени файла.
-- ============================================================

BEGIN;

DO $a413_guard$
DECLARE
  expected_functions CONSTANT TEXT[] := ARRAY[
    'platform.archive_reply_snippet', 'platform.create_reply_snippet', 'platform.list_reply_snippets', 'platform.update_reply_snippet',
    'private.archive_reply_snippet', 'private.assert_reply_snippet_request_actor', 'private.create_reply_snippet',
    'private.list_reply_snippets', 'private.require_reply_snippet_actor', 'private.update_reply_snippet'
  ];
  found_functions TEXT[];
  snippet_count BIGINT;
  columns_found TEXT;
BEGIN
  IF to_regclass('platform.reply_snippets') IS NULL THEN
    RAISE EXCEPTION 'a413_already_applied' USING ERRCODE = '55000';
  END IF;
  SELECT string_agg(a.attname, ',' ORDER BY a.attnum) INTO columns_found
  FROM pg_catalog.pg_attribute AS a
  WHERE a.attrelid = 'platform.reply_snippets'::regclass AND a.attnum > 0 AND NOT a.attisdropped;
  IF columns_found IS DISTINCT FROM
    'id,organization_id,audience,title,body,archived_at,created_by_membership_id,created_at,updated_at,version'
  THEN
    RAISE EXCEPTION 'a413_table_drift: platform.reply_snippets has columns %', columns_found USING ERRCODE = '55000';
  END IF;
  -- Ни одной внешней ссылки на таблицу: иначе удаление стёрло бы чужое.
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE confrelid = 'platform.reply_snippets'::regclass) THEN
    RAISE EXCEPTION 'a413_table_drift: another table references platform.reply_snippets' USING ERRCODE = '55000';
  END IF;
  SELECT array_agg(n.nspname || '.' || p.proname ORDER BY n.nspname, p.proname) INTO found_functions
  FROM pg_catalog.pg_proc AS p JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
  WHERE p.proname LIKE '%reply\_snippet%' AND n.nspname IN ('platform', 'private');
  IF found_functions IS DISTINCT FROM expected_functions THEN
    RAISE EXCEPTION 'a413_function_drift: found % instead of the expected set', found_functions USING ERRCODE = '55000';
  END IF;
  -- Чужие функции, читающие таблицу, кроме двух, которые переписываются ниже.
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc AS p JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
    WHERE p.prosrc LIKE '%platform.reply\_snippets%' AND p.proname NOT LIKE '%reply\_snippet%'
      AND p.oid NOT IN (
        'platform_private.kb_canonical_snapshots(uuid,jsonb)'::regprocedure,
        'platform.kb_search_canonical_v1(uuid,jsonb)'::regprocedure)
  ) THEN
    RAISE EXCEPTION 'a413_reader_drift: another function reads platform.reply_snippets' USING ERRCODE = '55000';
  END IF;
  EXECUTE 'SELECT count(*) FROM platform.reply_snippets' INTO snippet_count;
  IF snippet_count > 100 THEN
    RAISE EXCEPTION 'a413_data_drift: % templates, expected a handful', snippet_count USING ERRCODE = '55000';
  END IF;
END
$a413_guard$;

-- ---------------------------------------------------------------------------
-- 1. «Материалы CRM»: выгрузка и поиск без шаблонов.
-- ---------------------------------------------------------------------------
DO $a413_export$
DECLARE original TEXT; body TEXT;
BEGIN
  original := pg_get_functiondef('platform_private.kb_canonical_snapshots(uuid,jsonb)'::regprocedure);
  IF (length(original) - length(replace(original, 'platform.reply_snippets', ''))) / length('platform.reply_snippets') <> 1 THEN
    RAISE EXCEPTION 'a413_export_anchor_drift';
  END IF;
  body := regexp_replace(original, E'FOR f IN SELECT \\* FROM platform\\.reply_snippets.*?END LOOP;', '');
  IF body = original OR position('reply_snippet' IN body) > 0 THEN
    RAISE EXCEPTION 'a413_export_anchor_drift';
  END IF;
  EXECUTE body;
END
$a413_export$;

DO $a413_search$
DECLARE original TEXT; body TEXT;
BEGIN
  original := pg_get_functiondef('platform.kb_search_canonical_v1(uuid,jsonb)'::regprocedure);
  IF (length(original) - length(replace(original, 'platform.reply_snippets', ''))) / length('platform.reply_snippets') <> 1
    OR (length(original) - length(replace(original, '''company_folder'',''snippet'',''case''', ''))) / length('''company_folder'',''snippet'',''case''') <> 1
  THEN
    RAISE EXCEPTION 'a413_search_anchor_drift';
  END IF;
  body := replace(original, '''company_folder'',''snippet'',''case''', '''company_folder'',''case''');
  body := regexp_replace(body, E'\\s*UNION ALL\\s*SELECT ''snippet'',[^\\n]*\\n[^\\n]*platform\\.reply_snippets s WHERE[^\\n]*archived_at IS NULL', '');
  IF body = original OR position('snippet' IN body) > 0 THEN
    RAISE EXCEPTION 'a413_search_anchor_drift';
  END IF;
  EXECUTE body;
END
$a413_search$;

-- ---------------------------------------------------------------------------
-- 2. Функции и таблица.
-- ---------------------------------------------------------------------------
DO $a413_drop$
DECLARE fn RECORD; snippet_count BIGINT; active_count BIGINT;
BEGIN
  FOR fn IN
    SELECT p.oid::regprocedure AS signature
    FROM pg_catalog.pg_proc AS p JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
    WHERE p.proname LIKE '%reply\_snippet%' AND n.nspname IN ('platform', 'private')
    ORDER BY n.nspname DESC, p.proname
  LOOP
    EXECUTE 'DROP FUNCTION ' || fn.signature;
  END LOOP;
  EXECUTE 'SELECT count(*), count(*) FILTER (WHERE archived_at IS NULL) FROM platform.reply_snippets' INTO snippet_count, active_count;
  DROP TABLE platform.reply_snippets;
  RAISE NOTICE 'a413: deleted % reply snippets (% not archived)', snippet_count, active_count;
END
$a413_drop$;

COMMIT;
