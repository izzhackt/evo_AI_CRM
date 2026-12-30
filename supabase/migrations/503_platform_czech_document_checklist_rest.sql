-- ============================================================
-- 503_platform_czech_document_checklist_rest.sql
--
-- Остальные документы чек-листа «Путеводителя студента. Чехия» (набор 2027) в списке новых дел Чехии. Владелец 29.12.2026 на
-- список недостающих: «нужны скорее всего».
--
--   «Фото», «Свидетельство о рождении»                          — «Основные документы»;
--   «Сертификат по языку (чешский или английский), если есть»,
--   «Справка с места учёбы, если сейчас учитесь»                — «Для поступления»;
--   «Справка о несудимости»                                     — «Для визы».
--
-- Прежние десять пунктов Чехии и списки других стран не меняются. Уже поставленные списки не дополняются (правило 338): в
-- открытых делах пункты добавляет куратор («+ Документ»). Новых прав нет. Каталог src/lib/portal/document-catalog.ts — один
-- источник: scripts/checks/check-document-catalog-sql.mjs сверяет с ним названия и списки. Forward-only: повтор —
-- a503_already_applied.
-- ============================================================

BEGIN;

DO $a503_guard$
BEGIN
  IF EXISTS (SELECT 1 FROM platform_private.document_kind_aliases WHERE label = 'Сертификат по языку (чешский или английский), если есть') THEN
    RAISE EXCEPTION 'a503_already_applied' USING ERRCODE = '55000';
  END IF;
  IF (SELECT count(*) FROM platform_private.default_document_checklist('CN')) <> 17
    OR (SELECT count(*) FROM platform_private.default_document_checklist('MY')) <> 8
    OR (SELECT count(*) FROM platform_private.default_document_checklist('IT')) <> 13
    OR (SELECT count(*) FROM platform_private.default_document_checklist('CZ')) <> 10
    OR (SELECT count(*) FROM platform_private.default_document_checklist('PL')) <> 8
    OR (SELECT count(*) FROM platform_private.document_kind_aliases
      WHERE (label = 'Фото' AND kind_code = 'photo')
        OR (label = 'Свидетельство о рождении' AND kind_code = 'birth_certificate')
        OR (label = 'Справка с места учёбы, если сейчас учитесь' AND kind_code = 'study_certificate')
        OR (label = 'Справка о несудимости' AND kind_code = 'police_certificate')) <> 4
  THEN
    RAISE EXCEPTION 'a503_catalog_drift: the 502 document checklists are not the expected ones' USING ERRCODE = '55000';
  END IF;
END
$a503_guard$;

-- ---------------------------------------------------------------------------
-- 1. Точное название нового пункта (остальные четыре каталог уже знает).
-- ---------------------------------------------------------------------------
INSERT INTO platform_private.document_kind_aliases (label, kind_code) VALUES
  ('Сертификат по языку (чешский или английский), если есть', 'language_certificate');

-- ---------------------------------------------------------------------------
-- 2. Списки стран: тело 502 и пункты Чехии 11–15.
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
    ('CZ', 11, 'Фото', 'Основные документы', 'photo', 'core'),
    ('CZ', 12, 'Свидетельство о рождении', 'Основные документы', 'birth_certificate', 'core'),
    ('CZ', 13, 'Сертификат по языку (чешский или английский), если есть', 'Для поступления', 'language_certificate', 'admission'),
    ('CZ', 14, 'Справка с места учёбы, если сейчас учитесь', 'Для поступления', 'study_certificate', 'admission'),
    ('CZ', 15, 'Справка о несудимости', 'Для визы', 'police_certificate', 'visa'),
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

-- CREATE OR REPLACE сохраняет владельца и права; повторяем отзыв, как 338, 406, 408, 451, 454, 455 и 502.
REVOKE ALL ON FUNCTION platform_private.default_document_checklist(TEXT)
FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;

COMMENT ON FUNCTION platform_private.default_document_checklist(TEXT)
  IS 'Default document checklist per list key (CN by the curator guide since 371, MY; IT, CZ and PL since 408; IT with CEnT since 451; two recommendation letters in every list since 454; attestat, diploma and transcript apart since 455; CZ by the Czech student guide since 502 and 503), in display order, with kind and group codes since 406, stage groups since 409.';

DO $a503_verify$
BEGIN
  IF (SELECT count(*) FROM platform_private.default_document_checklist('CN')) <> 17
    OR (SELECT count(*) FROM platform_private.default_document_checklist('MY')) <> 8
    OR (SELECT count(*) FROM platform_private.default_document_checklist('IT')) <> 13
    OR (SELECT count(*) FROM platform_private.default_document_checklist('CZ')) <> 15
    OR (SELECT count(*) FROM platform_private.default_document_checklist('PL')) <> 8
    OR (SELECT string_agg(item.kind_code || '/' || item.group_code, ' ' ORDER BY item.item_position)
      FROM platform_private.default_document_checklist('CZ') AS item WHERE item.item_position > 10)
      IS DISTINCT FROM 'photo/core birth_certificate/core language_certificate/admission study_certificate/admission police_certificate/visa'
    OR (SELECT count(*) FROM platform_private.default_document_checklist('CZ') AS item
      JOIN platform_private.document_kind_aliases AS alias ON alias.label = item.label AND alias.kind_code = item.kind_code) <> 15
    OR (SELECT proconfig FROM pg_catalog.pg_proc WHERE oid = 'platform_private.default_document_checklist(text)'::REGPROCEDURE)
      IS DISTINCT FROM ARRAY['search_path=""']
    OR has_function_privilege('authenticated', 'platform_private.default_document_checklist(text)', 'EXECUTE')
  THEN
    RAISE EXCEPTION 'a503_not_applied';
  END IF;
END
$a503_verify$;

NOTIFY pgrst, 'reload schema';
COMMIT;
