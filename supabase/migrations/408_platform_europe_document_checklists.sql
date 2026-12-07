-- ============================================================
-- 408_platform_europe_document_checklists.sql
--
-- Списки документов по умолчанию для Европы (задача владельца 07.12.2026). Как у Китая и Малайзии (338/371/406): дело с
-- порталом без единого пункта получает свой список. У Европы список выбирается по целевой стране дела: Италия, Чехия и
-- Польша (направление EUROPE, target_country IT/CZ/PL — так дела стоят в проде с разделения досок 05.12, 401/402).
-- Остальные страны Европы списка не получают.
--
-- Источники — данные владельца, только поступление, без визовых пакетов (как и список Китая):
--   * Италия — src/content/ai-agents/curator-eu/rules.md, «3. Документы», «Базовый пакет». Апостиль — отметка на аттестате,
--     отдельным пунктом не идёт.
--   * Чехия — факт docs.cz.application_package (402).
--   * Польша — факт docs.pl.application_package (402).
--
-- Что меняется:
--   1. четыре новых вида в каталоге (cv, certified_translation, university_contract, university_payment_receipt) и точные
--      названия пунктов новых списков в document_kind_aliases. Договор и чек вуза — отдельные виды: «Договор» и «Чек об
--      оплате» каталога — это договор и чек EVO, разбор файлов отправляет их в «Деньги»;
--   2. default_document_checklist отдаёт списки IT, CZ, PL; списки CN и MY не меняются (id прежних пунктов те же);
--   3. seed_default_document_checklist выбирает список: CN и MY — по направлению, EUROPE — по целевой стране. Правка тела
--      по фрагментам, как в 406, чтобы не переписать функцию со старой копии;
--   4. разовая постановка для уже открытых дел Европы с порталом и без пунктов (как в 338). На 07.12.2026 таких дел 0:
--      у всех 39 открытых дел Европы портал ещё не открыт; список они получат, когда портал откроют (триггер 338).
--
-- Новых прав нет. Каталог src/lib/portal/document-catalog.ts — один источник: проверка в конце цепочки
-- (scripts/checks/check-document-catalog-sql.mjs) сверяет с ним и эти списки. Forward-only: повтор — a408_already_applied.
-- Хук набора в scripts/test-runners/test-postgres-authorization.sh привязан к имени файла.
-- ============================================================

BEGIN;

DO $a408_guard$
BEGIN
  IF to_regclass('platform_private.document_kinds') IS NULL THEN
    RAISE EXCEPTION 'a408_needs_406: the document kind catalog is missing' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM platform_private.document_kinds WHERE code = 'cv') THEN
    RAISE EXCEPTION 'a408_already_applied' USING ERRCODE = '55000';
  END IF;
  IF (SELECT count(*) FROM platform_private.document_kinds) <> 19
    OR (SELECT max(sort_order) FROM platform_private.document_kinds) <> 19
    OR EXISTS (SELECT 1 FROM platform_private.default_document_checklist('IT'))
    OR (SELECT count(*) FROM platform_private.default_document_checklist('CN')) <> 14
    OR (SELECT count(*) FROM platform_private.default_document_checklist('MY')) <> 4
  THEN
    RAISE EXCEPTION 'a408_catalog_drift: the 406 document catalog is not the expected one' USING ERRCODE = '55000';
  END IF;
END
$a408_guard$;

-- ---------------------------------------------------------------------------
-- 1. Виды и точные названия.
-- ---------------------------------------------------------------------------
INSERT INTO platform_private.document_kinds (code, label, default_group_code, sort_order) VALUES
  ('cv', 'CV (резюме)', 'required', 20),
  ('certified_translation', 'Нотариальный перевод документов', 'required', 21),
  ('university_contract', 'Договор с университетом', 'required', 22),
  ('university_payment_receipt', 'Чек об оплате вузу', 'required', 23);

INSERT INTO platform_private.document_kind_aliases (label, kind_code) VALUES
  -- Названия и синонимы новых видов.
  ('CV (резюме)', 'cv'), ('CV', 'cv'), ('Резюме', 'cv'),
  ('Нотариальный перевод документов', 'certified_translation'),
  ('Договор с университетом', 'university_contract'),
  ('Чек об оплате вузу', 'university_payment_receipt'),
  -- Названия пунктов списков Европы, которых ещё нет среди названий.
  ('Аттестат или диплом с приложением или транскриптом', 'attestat'),
  ('Нотариальный перевод на итальянский', 'certified_translation'),
  ('Сертификат IELTS или TOEFL', 'language_certificate'),
  ('CV в формате Europass', 'cv'),
  ('Приложение с оценками (транскрипт)', 'transcript'),
  ('Аттестат или диплом с переводом на английский и заверением', 'attestat'),
  ('Сертификат TOEFL или IELTS', 'language_certificate'),
  ('Чек об оплате контракта и application fee', 'university_payment_receipt');

-- ---------------------------------------------------------------------------
-- 2. Списки. CN и MY — строки 406 без изменений.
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
    ('CN', 1, 'Загранпаспорт', 'Обязательные документы', 'passport', 'required'),
    ('CN', 2, 'Фото', 'Обязательные документы', 'photo', 'required'),
    ('CN', 3, 'Аттестат или транскрипт', 'Обязательные документы', 'attestat', 'required'),
    ('CN', 4, 'Сертификат по языку (HSK, IELTS или TOEFL)', 'Обязательные документы', 'language_certificate', 'required'),
    ('CN', 5, 'Результаты CSCA, для бакалавриата', 'Для бакалавриата', 'csca_result', 'bachelor'),
    ('CN', 6, 'Справка о несудимости', 'Обязательные документы', 'police_certificate', 'required'),
    ('CN', 7, 'Медицинская справка', 'Обязательные документы', 'medical', 'required'),
    ('CN', 8, 'Справка из банка', 'Обязательные документы', 'bank_statement', 'required'),
    ('CN', 9, 'Мотивационное письмо', 'Обязательные документы', 'motivation_letter', 'required'),
    ('CN', 10, 'Рекомендательные письма', 'Обязательные документы', 'recommendation_letter', 'required'),
    ('CN', 11, 'Паспорта и данные родителей', 'Обязательные документы', 'parents_documents', 'required'),
    ('CN', 12, 'Справка с места учёбы, если сейчас учитесь', 'Если сейчас учитесь', 'study_certificate', 'if_studying'),
    ('CN', 13, 'Нотариальное согласие родителей на выезд, если вам нет 18 лет', 'Если вам нет 18 лет', 'parental_consent', 'under_18'),
    ('CN', 14, 'Свидетельство о рождении, если вам нет 18 лет', 'Если вам нет 18 лет', 'birth_certificate', 'under_18'),
    ('MY', 1, 'Загранпаспорт', 'Обязательные документы', 'passport', 'required'),
    ('MY', 2, 'Фото', 'Обязательные документы', 'photo', 'required'),
    ('MY', 3, 'Аттестат или транскрипт', 'Обязательные документы', 'attestat', 'required'),
    ('MY', 4, 'Сертификат по языку (IELTS, TOEFL)', 'Обязательные документы', 'language_certificate', 'required'),
    ('IT', 1, 'Загранпаспорт', 'Обязательные документы', 'passport', 'required'),
    ('IT', 2, 'Аттестат или диплом с приложением или транскриптом', 'Обязательные документы', 'attestat', 'required'),
    ('IT', 3, 'Нотариальный перевод на итальянский', 'Обязательные документы', 'certified_translation', 'required'),
    ('IT', 4, 'Сертификат IELTS или TOEFL', 'Обязательные документы', 'language_certificate', 'required'),
    ('IT', 5, 'Мотивационное письмо', 'Обязательные документы', 'motivation_letter', 'required'),
    ('IT', 6, 'Рекомендательные письма', 'Обязательные документы', 'recommendation_letter', 'required'),
    ('IT', 7, 'CV в формате Europass', 'Обязательные документы', 'cv', 'required'),
    ('IT', 8, 'Свидетельство о рождении', 'Обязательные документы', 'birth_certificate', 'required'),
    ('IT', 9, 'Фото', 'Обязательные документы', 'photo', 'required'),
    ('CZ', 1, 'Загранпаспорт', 'Обязательные документы', 'passport', 'required'),
    ('CZ', 2, 'Аттестат или диплом', 'Обязательные документы', 'attestat', 'required'),
    ('CZ', 3, 'Приложение с оценками (транскрипт)', 'Обязательные документы', 'transcript', 'required'),
    ('PL', 1, 'Загранпаспорт', 'Обязательные документы', 'passport', 'required'),
    ('PL', 2, 'Аттестат или диплом с переводом на английский и заверением', 'Обязательные документы', 'attestat', 'required'),
    ('PL', 3, 'Сертификат TOEFL или IELTS', 'Обязательные документы', 'language_certificate', 'required'),
    ('PL', 4, 'Договор с университетом', 'Обязательные документы', 'university_contract', 'required'),
    ('PL', 5, 'Чек об оплате контракта и application fee', 'Обязательные документы', 'university_payment_receipt', 'required')
  ) AS item(direction, item_position, label, group_label, kind_code, group_code)
  WHERE item.direction = p_direction
  ORDER BY item.item_position
$$;

-- ---------------------------------------------------------------------------
-- 3. Постановка: выбор списка. Правка тела по фрагменту (как в 406), каждый фрагмент должен встретиться ровно один раз.
-- ---------------------------------------------------------------------------
CREATE FUNCTION pg_temp.a408_replace(p_signature TEXT, p_before TEXT, p_after TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE body TEXT; occurrences INTEGER;
BEGIN
  SELECT pg_get_functiondef(p_signature::regprocedure) INTO body;
  occurrences := (length(body) - length(replace(body, p_before, ''))) / length(p_before);
  IF occurrences <> 1 THEN
    RAISE EXCEPTION 'a408_anchor_mismatch: % (% instead of 1)', p_signature, occurrences USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(body, p_before, p_after);
END
$$;

SELECT pg_temp.a408_replace(
  'platform_private.seed_default_document_checklist(uuid,uuid)',
  $$  direction TEXT;
$$,
  $$  direction TEXT;
  list_key TEXT;
$$
);

SELECT pg_temp.a408_replace(
  'platform_private.seed_default_document_checklist(uuid,uuid)',
  $$  IF direction IS NULL OR direction NOT IN ('CN', 'MY') THEN
$$,
  $$  -- 408: Китай и Малайзия — список направления; Европа — список целевой страны (Италия, Чехия, Польша).
  list_key := CASE
    WHEN direction IN ('CN', 'MY') THEN direction
    WHEN direction = 'EUROPE' AND upper(btrim(target_case.target_country)) IN ('IT', 'CZ', 'PL')
      THEN upper(btrim(target_case.target_country))
  END;
  IF list_key IS NULL THEN
$$
);

SELECT pg_temp.a408_replace(
  'platform_private.seed_default_document_checklist(uuid,uuid)',
  $$FROM platform_private.default_document_checklist(direction) AS list$$,
  $$FROM platform_private.default_document_checklist(list_key) AS list$$
);

-- CREATE OR REPLACE сохраняет владельца и права; повторяем отзыв, как 338 и 406.
REVOKE ALL ON FUNCTION
  platform_private.default_document_checklist(TEXT),
  platform_private.seed_default_document_checklist(UUID, UUID)
FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;

COMMENT ON FUNCTION platform_private.default_document_checklist(TEXT)
  IS 'Default document checklist per list key (CN by the curator guide since 371, MY; IT, CZ and PL since 408), in display order, with kind and group codes since 406.';
COMMENT ON FUNCTION platform_private.seed_default_document_checklist(UUID, UUID)
  IS 'Creates the default document checklist (with kind and group codes since 406) for a case with a student portal that has never had a document slot: CN and MY by direction, EUROPE by target country IT, CZ or PL (408). Returns the number of created slots.';

-- ---------------------------------------------------------------------------
-- 4. Один раз: открытые дела Европы, у которых портал уже есть (как 338).
-- ---------------------------------------------------------------------------
DO $a408_backfill$
DECLARE
  seeded_cases INTEGER := 0;
  seeded_items INTEGER := 0;
  created INTEGER;
  student_case RECORD;
BEGIN
  FOR student_case IN
    SELECT c.organization_id, c.id
    FROM platform.student_cases AS c
    WHERE c.admissions_direction = 'EUROPE'
      AND c.student_membership_id IS NOT NULL
      AND c.portal_activated_at IS NOT NULL
      AND c.state IN ('pending', 'active')
  LOOP
    created := platform_private.seed_default_document_checklist(student_case.organization_id, student_case.id);
    IF created > 0 THEN
      seeded_cases := seeded_cases + 1;
      seeded_items := seeded_items + created;
    END IF;
  END LOOP;
  RAISE NOTICE 'a408_backfill: % Europe case(s) got % default item(s)', seeded_cases, seeded_items;
END
$a408_backfill$;

COMMIT;
