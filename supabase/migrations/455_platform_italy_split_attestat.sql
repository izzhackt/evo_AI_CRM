-- ============================================================
-- 455_platform_italy_split_attestat.sql
--
-- Италия: прежний пункт «Аттестат или диплом с приложением или транскриптом» разделён на три (просьба 18.12.2026 со
-- скриншотом дела Италии, переслал владелец; пересказ: разделить эти документы — аттестат, диплом, транскрипт вместе со
-- справкой с учёбы). В пункте лежит один файл, поэтому документы, которые приходят отдельно, — отдельные пункты:
--
--   1. «Аттестат» и «Диплом» — вид attestat (оба названия уже точные названия вида), «Транскрипт и справка с места учёбы» —
--      вид transcript; новое точное название — только у третьего пункта;
--   2. default_document_checklist: у Италии три пункта на месте прежнего, остальные пункты и списки других стран прежние.
--
-- Уже поставленные списки не дополняются (правило 338): в открытых делах Италии пункты добавляет куратор («+ Документ»);
-- прежнее название остаётся точным названием вида (408), старые дела узнают его как раньше. Новых прав нет.
-- Каталог src/lib/portal/document-catalog.ts — один источник: scripts/checks/check-document-catalog-sql.mjs сверяет с ним
-- и названия, и списки. Forward-only: повтор — a455_already_applied.
-- ============================================================

BEGIN;

DO $a455_guard$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM platform_private.document_kind_aliases WHERE label = 'Рекомендательное письмо 1') THEN
    RAISE EXCEPTION 'a455_needs_454: the two recommendation letters are missing' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM platform_private.document_kind_aliases WHERE label = 'Транскрипт и справка с места учёбы') THEN
    RAISE EXCEPTION 'a455_already_applied' USING ERRCODE = '55000';
  END IF;
  IF (SELECT count(*) FROM platform_private.default_document_checklist('IT')) <> 11
    OR NOT EXISTS (SELECT 1 FROM platform_private.default_document_checklist('IT') AS item
      WHERE item.item_position = 2 AND item.label = 'Аттестат или диплом с приложением или транскриптом')
    OR (SELECT count(*) FROM platform_private.document_kind_aliases
      WHERE label IN ('Аттестат', 'Диплом') AND kind_code = 'attestat') <> 2
  THEN
    RAISE EXCEPTION 'a455_catalog_drift: the 454 Italy list is not the expected one' USING ERRCODE = '55000';
  END IF;
END
$a455_guard$;

-- ---------------------------------------------------------------------------
-- 1. Точное название нового пункта.
-- ---------------------------------------------------------------------------
INSERT INTO platform_private.document_kind_aliases (label, kind_code) VALUES
  ('Транскрипт и справка с места учёбы', 'transcript');

-- ---------------------------------------------------------------------------
-- 2. Списки стран (Италия — три пункта вместо одного).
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
    ('IT', 2, 'Аттестат', 'Основные документы', 'attestat', 'core'),
    ('IT', 3, 'Диплом', 'Основные документы', 'attestat', 'core'),
    ('IT', 4, 'Транскрипт и справка с места учёбы', 'Основные документы', 'transcript', 'core'),
    ('IT', 5, 'Нотариальный перевод на итальянский', 'Для поступления', 'certified_translation', 'admission'),
    ('IT', 6, 'Сертификат IELTS или TOEFL', 'Для поступления', 'language_certificate', 'admission'),
    ('IT', 7, 'Мотивационное письмо', 'Для поступления', 'motivation_letter', 'admission'),
    ('IT', 8, 'Рекомендательное письмо 1', 'Для поступления', 'recommendation_letter', 'admission'),
    ('IT', 9, 'Рекомендательное письмо 2', 'Для поступления', 'recommendation_letter', 'admission'),
    ('IT', 10, 'CV в формате Europass', 'Для поступления', 'cv', 'admission'),
    ('IT', 11, 'Свидетельство о рождении', 'Основные документы', 'birth_certificate', 'core'),
    ('IT', 12, 'Фото', 'Основные документы', 'photo', 'core'),
    ('IT', 13, 'Результаты вступительного теста CEnT', 'Для поступления', 'cent_result', 'admission'),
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

-- CREATE OR REPLACE сохраняет владельца и права; повторяем отзыв, как 338, 406, 408, 451 и 454.
REVOKE ALL ON FUNCTION platform_private.default_document_checklist(TEXT)
FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;

COMMENT ON FUNCTION platform_private.default_document_checklist(TEXT)
  IS 'Default document checklist per list key (CN by the curator guide since 371, MY; IT, CZ and PL since 408; IT with CEnT since 451; two recommendation letters in every list since 454; IT attestat, diploma and transcript apart since 455), in display order, with kind and group codes since 406, stage groups since 409.';

DO $a455_verify$
BEGIN
  IF (SELECT count(*) FROM platform_private.default_document_checklist('IT')) <> 13
    OR (SELECT string_agg(item.label || '=' || item.kind_code, ' | ' ORDER BY item.item_position)
      FROM platform_private.default_document_checklist('IT') AS item WHERE item.item_position BETWEEN 2 AND 4)
      IS DISTINCT FROM 'Аттестат=attestat | Диплом=attestat | Транскрипт и справка с места учёбы=transcript'
    OR EXISTS (SELECT 1 FROM platform_private.default_document_checklist('IT') AS item
      WHERE item.label = 'Аттестат или диплом с приложением или транскриптом')
    OR (SELECT count(*) FROM platform_private.default_document_checklist('CN')) <> 15
    OR (SELECT count(*) FROM platform_private.default_document_checklist('MY')) <> 6
    OR (SELECT count(*) FROM platform_private.default_document_checklist('CZ')) <> 5
    OR (SELECT count(*) FROM platform_private.default_document_checklist('PL')) <> 7
    OR (SELECT proconfig FROM pg_catalog.pg_proc WHERE oid = 'platform_private.default_document_checklist(text)'::REGPROCEDURE)
      IS DISTINCT FROM ARRAY['search_path=""']
    OR has_function_privilege('authenticated', 'platform_private.default_document_checklist(text)', 'EXECUTE')
  THEN
    RAISE EXCEPTION 'a455_not_applied';
  END IF;
END
$a455_verify$;

NOTIFY pgrst, 'reload schema';
COMMIT;
