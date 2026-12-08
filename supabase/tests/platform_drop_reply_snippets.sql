\set ON_ERROR_STOP on
-- Boundary suite for migration 413 «Удаление шаблонов ответов» (решение владельца 08.12.2026). Runs on the real chain right after
-- 413 inside one transaction that is rolled back. Synthetic data only.
--
-- Proves:
--  1. the table and all ten template functions are gone;
--  2. «Материалы CRM»: the export and the search no longer mention templates, the search still takes the other kinds and
--     keeps its closed posture (SECURITY DEFINER, empty search_path, authenticated only); 
--  3. what stays on purpose: the permission codes (append-only catalog) and the audit allow-lists, so old journal rows still read.
BEGIN;

\echo A413_DROP_REPLY_SNIPPETS_SUITE_START

CREATE FUNCTION pg_temp.a413_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A413: %', message; END IF;
END
$$;

-- 1. Gone.
SELECT pg_temp.a413_assert(to_regclass('platform.reply_snippets') IS NULL, 'the table is gone');
SELECT pg_temp.a413_assert(NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('platform', 'private') AND p.proname LIKE '%reply\_snippet%'),
  'no template function is left in platform or private');

-- 2. Materials of the CRM.
SELECT pg_temp.a413_assert(position('snippet' IN pg_get_functiondef('platform.kb_search_canonical_v1(uuid,jsonb)'::regprocedure)) = 0
    AND position('''company_folder'',''case''' IN pg_get_functiondef('platform.kb_search_canonical_v1(uuid,jsonb)'::regprocedure)) > 0,
  'the search no longer knows the template kind and still knows the others');
SELECT pg_temp.a413_assert(position('reply_snippet' IN pg_get_functiondef('platform_private.kb_canonical_snapshots(uuid,jsonb)'::regprocedure)) = 0,
  'the export no longer reads templates');
SELECT pg_temp.a413_assert((SELECT p.prosecdef AND p.proconfig = ARRAY['search_path=""'] AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
      AND NOT has_function_privilege('anon', p.oid, 'EXECUTE') AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE')
    FROM pg_catalog.pg_proc p WHERE p.oid = 'platform.kb_search_canonical_v1(uuid,jsonb)'::regprocedure),
  'the search keeps its posture');
SELECT pg_temp.a413_assert((SELECT NOT has_function_privilege('authenticated', p.oid, 'EXECUTE') AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
    FROM pg_catalog.pg_proc p WHERE p.oid = 'platform_private.kb_canonical_snapshots(uuid,jsonb)'::regprocedure),
  'the export stays closed to API roles');

-- 3. Left on purpose.
SELECT pg_temp.a413_assert((SELECT count(*) FROM platform.permission_definitions WHERE permission_key LIKE 'reply.snippet.%') = 5,
  'the five permission codes stay in the append-only catalog');
SELECT pg_temp.a413_assert('snippet.create' = ANY (platform_private.p7a_safe_audit_actions())
    AND 'reply_snippet' = ANY (platform_private.p7a_safe_audit_resource_types()),
  'old journal rows of templates still read');

\echo A413_DROP_REPLY_SNIPPETS_SUITE_PASSED
ROLLBACK;
