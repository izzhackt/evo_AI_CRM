-- ============================================================
-- 502_platform_czech_document_checklist.sql
--
-- Список документов новых дел Чехии дополнен четырьмя пунктами (решение владельца 29.12.2026: «да» на вопрос, добавить ли
-- документы с чешскими примерами в обычный список):
--
--   «Анкета языковой школы»              — application_form, «Для поступления»;
--   «Чек об оплате депозита за учёбу»    — university_payment_receipt, «Договоры и оплата» (это чек школе, а не EVO);
--   «Справка из банка»                   — bank_statement, «Для визы»;
--   «Нотариальное согласие родителей на выезд, если вам нет 18 лет» — parental_consent, «Для визы».
--
-- Источник — «Путеводитель студента. Чехия», набор 2027. Счёт на депозит студент не загружает: он остаётся вторым примером у чека.
-- Прежние шесть пунктов Чехии и списки других стран не меняются. Уже поставленные списки не дополняются (правило 338): в
-- открытых делах пункты добавляет куратор («+ Документ»). Новых прав нет. Каталог src/lib/portal/document-catalog.ts — один
-- источник: scripts/checks/check-document-catalog-sql.mjs сверяет с ним названия и списки. Forward-only: повтор —
-- a502_already_applied.
-- ============================================================

BEGIN;

DO $a502_guard$
BEGIN
  IF EXISTS (SELECT 1 FROM platform_private.document_kind_aliases WHERE label = 'Анкета языковой школы') THEN
    RAISE EXCEPTION 'a502_already_applied' USING ERRCODE = '55000';
  END IF;
  IF (SELECT count(*) FROM platform_private.default_document_checklist('CN')) <> 17
    OR (SELECT count(*) FROM platform_private.default_document_checklist('MY')) <> 8
    OR (SELECT count(*) FROM platform_private.default_document_checklist('IT')) <> 13
    OR (SELECT count(*) FROM platform_private.default_document_checklist('CZ')) <> 6
    OR (SELECT count(*) FROM platform_private.default_document_checklist('PL')) <> 8
    OR (SELECT count(*) FROM platform_private.document_kind_aliases
      WHERE (label = 'Справка из банка' AND kind_code = 'bank_statement')
        OR (label = 'Нотариальное согласие родителей на выезд, если вам нет 18 лет' AND kind_code = 'parental_consent')) <> 2
    OR (SELECT count(*) FROM platform_private.document_groups
      WHERE (code = 'visa' AND label = 'Для визы') OR (code = 'contracts_payments' AND label = 'Договоры и оплата')) <> 2
  THEN
    RAISE EXCEPTION 'a502_catalog_drift: the 455 document checklists are not the expected ones' USING ERRCODE = '55000';
  END IF;
END
$a502_guard$;

-- ---------------------------------------------------------------------------
-- 1. Точные названия новых пунктов (названия справки из банка и согласия каталог уже знает).
-- ---------------------------------------------------------------------------
INSERT INTO platform_private.document_kind_aliases (label, kind_code) VALUES
  ('Анкета языковой школы', 'application_form'),
  ('Чек об оплате депозита за учёбу', 'university_payment_receipt');

-- ---------------------------------------------------------------------------
-- 2. Списки стран: тело 455 и пункты Чехии 7–10.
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
    ('CN', 3, 'Аттестат', 'Основные документы', 'attestat', 'core'),
    ('CN', 4, 'Диплом', 'Основные документы', 'attestat', 'core'),
    ('CN', 5, 'Транскрипт', 'Основные документы', 'transcript', 'core'),
    ('CN', 6, 'Сертификат по языку (HSK, IELTS или TOEFL)', 'Для поступления', 'language_certificate', 'admission'),
    ('CN', 7, 'Результаты CSCA, для бакалавриата', 'Для поступления', 'csca_result', 'admission'),
    ('CN', 8, 'Справка о несудимости', 'Для поступления', 'police_certificate', 'admission'),
    ('CN', 9, 'Медицинская справка', 'Для поступления', 'medical', 'admission'),
    ('CN', 10, 'Справка из банка', 'Для поступления', 'bank_statement', 'admission'),
    ('CN', 11, 'Мотивационное письмо', 'Для поступления', 'motivation_letter', 'admission'),
    ('CN', 12, 'Рекомендательное письмо 1', 'Для поступления', 'recommendation_letter', 'admission'),
    ('CN', 13, 'Рекомендательное письмо 2', 'Для поступления', 'recommendation_letter', 'admission'),
    ('CN', 14, 'Паспорта и данные родителей', 'Основные документы', 'parents_documents', 'core'),
    ('CN', 15, 'Справка с места учёбы, если сейчас учитесь', 'Для поступления', 'study_certificate', 'admission'),
    ('CN', 16, 'Нотариальное согласие родителей на выезд, если вам нет 18 лет', 'Для поступления', 'parental_consent', 'admission'),
    ('CN', 17, 'Свидетельство о рождении, если вам нет 18 лет', 'Основные документы', 'birth_certificate', 'core'),
    ('MY', 1, 'Загранпаспорт', 'Основные документы', 'passport', 'core'),
    ('MY', 2, 'Фото', 'Основные документы', 'photo', 'core'),
    ('MY', 3, 'Аттестат', 'Основные документы', 'attestat', 'core'),
    ('MY', 4, 'Диплом', 'Основные документы', 'attestat', 'core'),
    ('MY', 5, 'Транскрипт и справка с места учёбы', 'Основные документы', 'transcript', 'core'),
    ('MY', 6, 'Сертификат по языку (IELTS, TOEFL)', 'Для поступления', 'language_certificate', 'admission'),
    ('MY', 7, 'Рекомендательное письмо 1', 'Для поступления', 'recommendation_letter', 'admission'),
    ('MY', 8, 'Рекомендательное письмо 2', 'Для поступления', 'recommendation_letter', 'admission'),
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
    ('CZ', 2, 'Аттестат', 'Основные документы', 'attestat', 'core'),
    ('CZ', 3, 'Диплом', 'Основные документы', 'attestat', 'core'),
    ('CZ', 4, 'Приложение с оценками (транскрипт)', 'Основные документы', 'transcript', 'core'),
    ('CZ', 5, 'Рекомендательное письмо 1', 'Для поступления', 'recommendation_letter', 'admission'),
    ('CZ', 6, 'Рекомендательное письмо 2', 'Для поступления', 'recommendation_letter', 'admission'),
    ('CZ', 7, 'Анкета языковой школы', 'Для поступления', 'application_form', 'admission'),
    ('CZ', 8, 'Чек об оплате депозита за учёбу', 'Договоры и оплата', 'university_payment_receipt', 'contracts_payments'),
    ('CZ', 9, 'Справка из банка', 'Для визы', 'bank_statement', 'visa'),
    ('CZ', 10, 'Нотариальное согласие родителей на выезд, если вам нет 18 лет', 'Для визы', 'parental_consent', 'visa'),
    ('PL', 1, 'Загранпаспорт', 'Основные документы', 'passport', 'core'),
    ('PL', 2, 'Аттестат с переводом на английский и заверением', 'Основные документы', 'attestat', 'core'),
    ('PL', 3, 'Диплом с переводом на английский и заверением', 'Основные документы', 'attestat', 'core'),
    ('PL', 4, 'Сертификат TOEFL или IELTS', 'Для поступления', 'language_certificate', 'admission'),
    ('PL', 5, 'Рекомендательное письмо 1', 'Для поступления', 'recommendation_letter', 'admission'),
    ('PL', 6, 'Рекомендательное письмо 2', 'Для поступления', 'recommendation_letter', 'admission'),
    ('PL', 7, 'Договор с университетом', 'Договоры и оплата', 'university_contract', 'contracts_payments'),
    ('PL', 8, 'Чек об оплате контракта и application fee', 'Договоры и оплата', 'university_payment_receipt', 'contracts_payments')
  ) AS item(direction, item_position, label, group_label, kind_code, group_code)
  WHERE item.direction = p_direction
  ORDER BY item.item_position
$$;

-- CREATE OR REPLACE сохраняет владельца и права; повторяем отзыв, как 338, 406, 408, 451, 454 и 455.
REVOKE ALL ON FUNCTION platform_private.default_document_checklist(TEXT)
FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;

COMMENT ON FUNCTION platform_private.default_document_checklist(TEXT)
  IS 'Default document checklist per list key (CN by the curator guide since 371, MY; IT, CZ and PL since 408; IT with CEnT since 451; two recommendation letters in every list since 454; attestat, diploma and transcript apart since 455; CZ with the school form, deposit receipt, bank letter and parental consent since 502), in display order, with kind and group codes since 406, stage groups since 409.';

DO $a502_verify$
BEGIN
  IF (SELECT count(*) FROM platform_private.default_document_checklist('CN')) <> 17
    OR (SELECT count(*) FROM platform_private.default_document_checklist('MY')) <> 8
    OR (SELECT count(*) FROM platform_private.default_document_checklist('IT')) <> 13
    OR (SELECT count(*) FROM platform_private.default_document_checklist('CZ')) <> 10
    OR (SELECT count(*) FROM platform_private.default_document_checklist('PL')) <> 8
    OR (SELECT string_agg(item.kind_code || '/' || item.group_code, ' ' ORDER BY item.item_position)
      FROM platform_private.default_document_checklist('CZ') AS item WHERE item.item_position > 6)
      IS DISTINCT FROM 'application_form/admission university_payment_receipt/contracts_payments bank_statement/visa parental_consent/visa'
    OR (SELECT count(*) FROM platform_private.default_document_checklist('CZ') AS item
      JOIN platform_private.document_kind_aliases AS alias ON alias.label = item.label AND alias.kind_code = item.kind_code) <> 10
    OR (SELECT proconfig FROM pg_catalog.pg_proc WHERE oid = 'platform_private.default_document_checklist(text)'::REGPROCEDURE)
      IS DISTINCT FROM ARRAY['search_path=""']
    OR has_function_privilege('authenticated', 'platform_private.default_document_checklist(text)', 'EXECUTE')
  THEN
    RAISE EXCEPTION 'a502_not_applied';
  END IF;
END
$a502_verify$;

NOTIFY pgrst, 'reload schema';
COMMIT;
