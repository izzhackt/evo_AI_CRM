-- ============================================================
-- 454_platform_two_recommendation_letters.sql
--
-- Два рекомендательных письма в списке документов каждой страны (просьба 18.12.2026, пересказ: нужно два документа
-- рекомендательных, и для всех стран). В пункте лежит один файл, поэтому писем два — два пункта одного вида
-- recommendation_letter: «Рекомендательное письмо 1» и «Рекомендательное письмо 2».
--
--   1. новые названия пунктов — точные названия вида (разбор файлов узнаёт их, как названия других пунктов списков);
--   2. default_document_checklist: у Китая и Италии прежний пункт «Рекомендательные письма» заменён двумя, у Малайзии,
--      Чехии и Польши два пункта добавлены (в Польше — перед договорами). Остальные пункты, их названия и группы прежние,
--      поэтому id прежних пунктов 338 у новых дел те же (id пункта считается по названию, а не по месту).
--
-- Уже поставленные списки не дополняются (правило 338): у открытых дел второй пункт добавляет куратор в карточке дела;
-- прежнее название «Рекомендательные письма» остаётся названием вида и в старых делах узнаётся как раньше. Новых прав нет.
-- Каталог src/lib/portal/document-catalog.ts — один источник: scripts/checks/check-document-catalog-sql.mjs сверяет с ним
-- и названия, и списки. Forward-only: повтор — a454_already_applied.
-- ============================================================

BEGIN;

DO $a454_guard$
BEGIN
  IF to_regclass('platform_private.document_kind_aliases') IS NULL
    OR NOT EXISTS (SELECT 1 FROM platform_private.document_kinds WHERE code = 'recommendation_letter')
  THEN
    RAISE EXCEPTION 'a454_needs_406: the document catalog is missing' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM platform_private.document_kind_aliases WHERE label = 'Рекомендательное письмо 1') THEN
    RAISE EXCEPTION 'a454_already_applied' USING ERRCODE = '55000';
  END IF;
  IF (SELECT count(*) FROM platform_private.default_document_checklist('CN')) <> 14
    OR (SELECT count(*) FROM platform_private.default_document_checklist('MY')) <> 4
    OR (SELECT count(*) FROM platform_private.default_document_checklist('IT')) <> 10
    OR (SELECT count(*) FROM platform_private.default_document_checklist('CZ')) <> 3
    OR (SELECT count(*) FROM platform_private.default_document_checklist('PL')) <> 5
  THEN
    RAISE EXCEPTION 'a454_catalog_drift: the 451 document checklists are not the expected ones' USING ERRCODE = '55000';
  END IF;
END
$a454_guard$;

-- ---------------------------------------------------------------------------
-- 1. Точные названия новых пунктов.
-- ---------------------------------------------------------------------------
INSERT INTO platform_private.document_kind_aliases (label, kind_code) VALUES
  ('Рекомендательное письмо 1', 'recommendation_letter'),
  ('Рекомендательное письмо 2', 'recommendation_letter');

-- ---------------------------------------------------------------------------
-- 2. Списки стран.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION platform_private.default_document_checklist(p_direction TEXT)
RETURNS TABLE (item_position INTEGER, label TEXT, group_label TEXT, kind_code TEXT, group_code TEXT)
LANGUAGE SQL
IMMUTABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT item.item_position, item.label, item.group_label, item.kind_code, item.group_code
  FROM (VALUES
    ('CN', 1, 'Загранпаспорт', 'Основные документы', 'passport', 'core'),
    ('CN', 2, 'Фото', 'Основные документы', 'photo', 'core'),
    ('CN', 3, 'Аттестат или транскрипт', 'Основные документы', 'attestat', 'core'),
    ('CN', 4, 'Сертификат по языку (HSK, IELTS или TOEFL)', 'Для поступления', 'language_certificate', 'admission'),
    ('CN', 5, 'Результаты CSCA, для бакалавриата', 'Для поступления', 'csca_result', 'admission'),
    ('CN', 6, 'Справка о несудимости', 'Для поступления', 'police_certificate', 'admission'),
    ('CN', 7, 'Медицинская справка', 'Для поступления', 'medical', 'admission'),
    ('CN', 8, 'Справка из банка', 'Для поступления', 'bank_statement', 'admission'),
    ('CN', 9, 'Мотивационное письмо', 'Для поступления', 'motivation_letter', 'admission'),
    ('CN', 10, 'Рекомендательное письмо 1', 'Для поступления', 'recommendation_letter', 'admission'),
    ('CN', 11, 'Рекомендательное письмо 2', 'Для поступления', 'recommendation_letter', 'admission'),
    ('CN', 12, 'Паспорта и данные родителей', 'Основные документы', 'parents_documents', 'core'),
    ('CN', 13, 'Справка с места учёбы, если сейчас учитесь', 'Для поступления', 'study_certificate', 'admission'),
    ('CN', 14, 'Нотариальное согласие родителей на выезд, если вам нет 18 лет', 'Для поступления', 'parental_consent', 'admission'),
    ('CN', 15, 'Свидетельство о рождении, если вам нет 18 лет', 'Основные документы', 'birth_certificate', 'core'),
    ('MY', 1, 'Загранпаспорт', 'Основные документы', 'passport', 'core'),
    ('MY', 2, 'Фото', 'Основные документы', 'photo', 'core'),
    ('MY', 3, 'Аттестат или транскрипт', 'Основные документы', 'attestat', 'core'),
    ('MY', 4, 'Сертификат по языку (IELTS, TOEFL)', 'Для поступления', 'language_certificate', 'admission'),
    ('MY', 5, 'Рекомендательное письмо 1', 'Для поступления', 'recommendation_letter', 'admission'),
    ('MY', 6, 'Рекомендательное письмо 2', 'Для поступления', 'recommendation_letter', 'admission'),
    ('IT', 1, 'Загранпаспорт', 'Основные документы', 'passport', 'core'),
    ('IT', 2, 'Аттестат или диплом с приложением или транскриптом', 'Основные документы', 'attestat', 'core'),
    ('IT', 3, 'Нотариальный перевод на итальянский', 'Для поступления', 'certified_translation', 'admission'),
    ('IT', 4, 'Сертификат IELTS или TOEFL', 'Для поступления', 'language_certificate', 'admission'),
    ('IT', 5, 'Мотивационное письмо', 'Для поступления', 'motivation_letter', 'admission'),
    ('IT', 6, 'Рекомендательное письмо 1', 'Для поступления', 'recommendation_letter', 'admission'),
    ('IT', 7, 'Рекомендательное письмо 2', 'Для поступления', 'recommendation_letter', 'admission'),
    ('IT', 8, 'CV в формате Europass', 'Для поступления', 'cv', 'admission'),
    ('IT', 9, 'Свидетельство о рождении', 'Основные документы', 'birth_certificate', 'core'),
    ('IT', 10, 'Фото', 'Основные документы', 'photo', 'core'),
    ('IT', 11, 'Результаты вступительного теста CEnT', 'Для поступления', 'cent_result', 'admission'),
    ('CZ', 1, 'Загранпаспорт', 'Основные документы', 'passport', 'core'),
    ('CZ', 2, 'Аттестат или диплом', 'Основные документы', 'attestat', 'core'),
    ('CZ', 3, 'Приложение с оценками (транскрипт)', 'Основные документы', 'transcript', 'core'),
    ('CZ', 4, 'Рекомендательное письмо 1', 'Для поступления', 'recommendation_letter', 'admission'),
    ('CZ', 5, 'Рекомендательное письмо 2', 'Для поступления', 'recommendation_letter', 'admission'),
    ('PL', 1, 'Загранпаспорт', 'Основные документы', 'passport', 'core'),
    ('PL', 2, 'Аттестат или диплом с переводом на английский и заверением', 'Основные документы', 'attestat', 'core'),
    ('PL', 3, 'Сертификат TOEFL или IELTS', 'Для поступления', 'language_certificate', 'admission'),
    ('PL', 4, 'Рекомендательное письмо 1', 'Для поступления', 'recommendation_letter', 'admission'),
    ('PL', 5, 'Рекомендательное письмо 2', 'Для поступления', 'recommendation_letter', 'admission'),
    ('PL', 6, 'Договор с университетом', 'Договоры и оплата', 'university_contract', 'contracts_payments'),
    ('PL', 7, 'Чек об оплате контракта и application fee', 'Договоры и оплата', 'university_payment_receipt', 'contracts_payments')
  ) AS item(direction, item_position, label, group_label, kind_code, group_code)
  WHERE item.direction = p_direction
  ORDER BY item.item_position
$$;

-- CREATE OR REPLACE сохраняет владельца и права; повторяем отзыв, как 338, 406, 408 и 451.
REVOKE ALL ON FUNCTION platform_private.default_document_checklist(TEXT)
FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;

COMMENT ON FUNCTION platform_private.default_document_checklist(TEXT)
  IS 'Default document checklist per list key (CN by the curator guide since 371, MY; IT, CZ and PL since 408; IT with CEnT since 451; two recommendation letters in every list since 454), in display order, with kind and group codes since 406, stage groups since 409.';

DO $a454_verify$
BEGIN
  IF (SELECT count(*) FROM platform_private.default_document_checklist('CN')) <> 15
    OR (SELECT count(*) FROM platform_private.default_document_checklist('MY')) <> 6
    OR (SELECT count(*) FROM platform_private.default_document_checklist('IT')) <> 11
    OR (SELECT count(*) FROM platform_private.default_document_checklist('CZ')) <> 5
    OR (SELECT count(*) FROM platform_private.default_document_checklist('PL')) <> 7
    OR EXISTS (
      SELECT 1 FROM (VALUES ('CN'), ('MY'), ('IT'), ('CZ'), ('PL')) AS list(code)
      WHERE (SELECT count(*) FROM platform_private.default_document_checklist(list.code) AS item
        WHERE item.kind_code = 'recommendation_letter'
          AND item.label IN ('Рекомендательное письмо 1', 'Рекомендательное письмо 2')) <> 2
        OR EXISTS (SELECT 1 FROM platform_private.default_document_checklist(list.code) AS item
          WHERE item.label = 'Рекомендательные письма')
    )
    OR (SELECT count(*) FROM platform_private.document_kind_aliases
      WHERE label IN ('Рекомендательное письмо 1', 'Рекомендательное письмо 2') AND kind_code = 'recommendation_letter') <> 2
    OR (SELECT proconfig FROM pg_catalog.pg_proc WHERE oid = 'platform_private.default_document_checklist(text)'::REGPROCEDURE)
      IS DISTINCT FROM ARRAY['search_path=""']
    OR has_function_privilege('authenticated', 'platform_private.default_document_checklist(text)', 'EXECUTE')
  THEN
    RAISE EXCEPTION 'a454_not_applied';
  END IF;
END
$a454_verify$;

NOTIFY pgrst, 'reload schema';
COMMIT;
