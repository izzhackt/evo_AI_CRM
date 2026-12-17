-- ============================================================
-- 451_platform_italy_cent_document.sql
--
-- Вступительный тест CEnT в документах Италии (просьба руководителя в чате 17.12.2026, пересказ: у Италии в документах нужен
-- CEnT — это вступительный тест). Как у Китая с CSCA (406): свой вид документа и пункт в списке страны.
--
--   1. новый вид cent_result «Результаты CEnT» (группа «Для поступления») и названия для разбора файлов;
--   2. список Италии по умолчанию получает десятый пункт «Результаты вступительного теста CEnT». Прежние девять пунктов,
--      их порядок и названия не меняются, поэтому id пунктов 338 у новых дел те же. Правка тела по фрагменту (как 408):
--      фрагмент должен встретиться ровно один раз.
--
-- Уже поставленные списки не дополняются (правило 338: список ставится один раз и не дополняется): у открытых дел Италии
-- пункт добавляет куратор в карточке дела. Новых прав нет. Каталог src/lib/portal/document-catalog.ts — один источник:
-- scripts/checks/check-document-catalog-sql.mjs сверяет с ним и вид, и список. Forward-only: повтор — a451_already_applied.
-- ============================================================

BEGIN;

DO $a451_guard$
BEGIN
  IF to_regclass('platform_private.document_kinds') IS NULL
    OR NOT EXISTS (SELECT 1 FROM platform_private.document_groups WHERE code = 'admission')
  THEN
    RAISE EXCEPTION 'a451_needs_409: the document catalog with stage groups is missing' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM platform_private.document_kinds WHERE code = 'cent_result') THEN
    RAISE EXCEPTION 'a451_already_applied' USING ERRCODE = '55000';
  END IF;
  IF (SELECT count(*) FROM platform_private.document_kinds) <> 23
    OR (SELECT max(sort_order) FROM platform_private.document_kinds) <> 23
    OR (SELECT count(*) FROM platform_private.default_document_checklist('IT')) <> 9
  THEN
    RAISE EXCEPTION 'a451_catalog_drift: the 408/409 document catalog is not the expected one' USING ERRCODE = '55000';
  END IF;
END
$a451_guard$;

-- ---------------------------------------------------------------------------
-- 1. Вид и названия.
-- ---------------------------------------------------------------------------
INSERT INTO platform_private.document_kinds (code, label, default_group_code, sort_order) VALUES
  ('cent_result', 'Результаты CEnT', 'admission', 24);

INSERT INTO platform_private.document_kind_aliases (label, kind_code) VALUES
  ('Результаты CEnT', 'cent_result'),
  ('Результаты вступительного теста CEnT', 'cent_result'),
  ('CEnT', 'cent_result'),
  ('CEnT-S', 'cent_result');

-- ---------------------------------------------------------------------------
-- 2. Список Италии: десятый пункт.
-- ---------------------------------------------------------------------------
DO $a451_list$
DECLARE
  body TEXT;
  anchor CONSTANT TEXT := $$('IT', 9, 'Фото', 'Основные документы', 'photo', 'core'),$$;
  occurrences INTEGER;
BEGIN
  body := pg_get_functiondef('platform_private.default_document_checklist(text)'::REGPROCEDURE);
  occurrences := (length(body) - length(replace(body, anchor, ''))) / length(anchor);
  IF occurrences <> 1 THEN
    RAISE EXCEPTION 'a451_anchor_mismatch: default_document_checklist (% instead of 1)', occurrences USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(body, anchor, anchor || $$
    ('IT', 10, 'Результаты вступительного теста CEnT', 'Для поступления', 'cent_result', 'admission'),$$);
END
$a451_list$;

-- CREATE OR REPLACE сохраняет владельца и права; повторяем отзыв, как 338, 406 и 408.
REVOKE ALL ON FUNCTION platform_private.default_document_checklist(TEXT)
FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;

COMMENT ON FUNCTION platform_private.default_document_checklist(TEXT)
  IS 'Default document checklist per list key (CN by the curator guide since 371, MY; IT, CZ and PL since 408; IT with CEnT since 451), in display order, with kind and group codes since 406.';

DO $a451_verify$
BEGIN
  IF (SELECT count(*) FROM platform_private.default_document_checklist('IT')) <> 10
    OR NOT EXISTS (
      SELECT 1 FROM platform_private.default_document_checklist('IT') AS item
      WHERE item.item_position = 10 AND item.kind_code = 'cent_result' AND item.group_code = 'admission'
        AND item.label = 'Результаты вступительного теста CEnT'
    )
    OR (SELECT count(*) FROM platform_private.default_document_checklist('CN')) <> 14
    OR (SELECT count(*) FROM platform_private.default_document_checklist('CZ')) <> 3
    OR (SELECT count(*) FROM platform_private.default_document_checklist('PL')) <> 5
    OR (SELECT proconfig FROM pg_catalog.pg_proc WHERE oid = 'platform_private.default_document_checklist(text)'::REGPROCEDURE)
      IS DISTINCT FROM ARRAY['search_path=""']
    OR has_function_privilege('authenticated', 'platform_private.default_document_checklist(text)', 'EXECUTE')
  THEN
    RAISE EXCEPTION 'a451_not_applied';
  END IF;
END
$a451_verify$;

NOTIFY pgrst, 'reload schema';
COMMIT;
