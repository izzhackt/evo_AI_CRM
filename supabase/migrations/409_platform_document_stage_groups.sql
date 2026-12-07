-- ============================================================
-- 409_platform_document_stage_groups.sql
--
-- Группы документов по этапам (решение владельца 07.12.2026: «это норм варианты?»). Прежние 7 групп смешивали важность
-- («Обязательные», «Дополнительные»), условия («Для бакалавриата», «Если сейчас учитесь», «Если вам нет 18 лет», «Если есть»
-- — условие уже стоит в названии пункта) и служебное («Документы студента» — туда ИИ-сортировка клала файлы импорта).
-- Теперь 6 групп с кодами: core «Основные документы», admission «Для поступления», visa «Для визы», after_arrival «После
-- приезда», contracts_payments «Договоры и оплата», other «Другое». «Импорт: не разобрано» остаётся служебной группой.
--
--   1. новые группы; у каждого вида — группа по умолчанию (src/lib/portal/document-catalog.ts);
--   2. списки стран (CN, MY, IT, CZ, PL): названия, порядок и коды видов прежние, поэтому id пунктов 338 те же; группа
--      пункта — по списку страны (сейчас везде совпадает с группой вида);
--   3. перенос живых пунктов (platform_private.document_stage_group): по коду вида, если он есть; иначе прежние
--      обязательные и условные группы → «Для поступления», «Дополнительные» и «Документы студента» → «Другое». Пункты
--      разбора импорта и пункты своей группы без кода вида не трогаются. Названия пунктов, версии и updated_at не меняются
--      (как в 406). У удалённых пунктов (история) прежний код группы снимается, название группы остаётся;
--   4. прежние строки справочника удаляются: после переноса на них не ссылается ни один пункт. Запись прежнего кода после этого отказывает 22023 (проверка 407: код группы
--      должен быть в справочнике) — строгая запись; веб и приложение читают неизвестный код как null — терпимое чтение.
--
-- Студент групп пункта не видит: student_portal_documents их не отдаёт, портал и приложение делят документы по статусу.
-- Новых прав нет. Forward-only: повтор — a409_already_applied. Хук набора в scripts/test-runners/test-postgres-authorization.sh
-- привязан к имени файла.
-- ============================================================

BEGIN;

DO $a409_guard$
BEGIN
  IF to_regclass('platform_private.document_groups') IS NULL
    OR NOT EXISTS (SELECT 1 FROM platform_private.document_kinds WHERE code = 'cv')
  THEN
    RAISE EXCEPTION 'a409_needs_408: the document catalog with the Europe lists is missing' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM platform_private.document_groups WHERE code = 'core') THEN
    RAISE EXCEPTION 'a409_already_applied' USING ERRCODE = '55000';
  END IF;
  IF (SELECT string_agg(code, ',' ORDER BY sort_order) FROM platform_private.document_groups)
    IS DISTINCT FROM 'required,bachelor,if_studying,under_18,if_available,additional,student_documents,import_unsorted'
    OR (SELECT count(*) FROM platform_private.document_kinds) <> 23
  THEN
    RAISE EXCEPTION 'a409_catalog_drift: the 406/408 document catalog is not the expected one' USING ERRCODE = '55000';
  END IF;
END
$a409_guard$;

-- ---------------------------------------------------------------------------
-- 1. Группы и группы видов по умолчанию.
-- ---------------------------------------------------------------------------
INSERT INTO platform_private.document_groups (code, label, sort_order) VALUES
  ('core', 'Основные документы', 101),
  ('admission', 'Для поступления', 102),
  ('visa', 'Для визы', 103),
  ('after_arrival', 'После приезда', 104),
  ('contracts_payments', 'Договоры и оплата', 105),
  ('other', 'Другое', 106);

UPDATE platform_private.document_kinds AS kind
SET default_group_code = target.group_code
FROM (VALUES
  ('passport', 'core'),
  ('photo', 'core'),
  ('attestat', 'core'),
  ('transcript', 'core'),
  ('language_certificate', 'admission'),
  ('csca_result', 'admission'),
  ('police_certificate', 'admission'),
  ('medical', 'admission'),
  ('bank_statement', 'admission'),
  ('motivation_letter', 'admission'),
  ('recommendation_letter', 'admission'),
  ('parents_documents', 'core'),
  ('study_certificate', 'admission'),
  ('parental_consent', 'admission'),
  ('birth_certificate', 'core'),
  ('application_form', 'admission'),
  ('id_card', 'core'),
  ('payment_receipt', 'contracts_payments'),
  ('contract', 'contracts_payments'),
  ('cv', 'admission'),
  ('certified_translation', 'admission'),
  ('university_contract', 'contracts_payments'),
  ('university_payment_receipt', 'contracts_payments')
) AS target(code, group_code)
WHERE kind.code = target.code;

-- ---------------------------------------------------------------------------
-- 2. Списки стран: прежние названия, порядок и коды видов; группы по этапам.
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
    ('CN', 10, 'Рекомендательные письма', 'Для поступления', 'recommendation_letter', 'admission'),
    ('CN', 11, 'Паспорта и данные родителей', 'Основные документы', 'parents_documents', 'core'),
    ('CN', 12, 'Справка с места учёбы, если сейчас учитесь', 'Для поступления', 'study_certificate', 'admission'),
    ('CN', 13, 'Нотариальное согласие родителей на выезд, если вам нет 18 лет', 'Для поступления', 'parental_consent', 'admission'),
    ('CN', 14, 'Свидетельство о рождении, если вам нет 18 лет', 'Основные документы', 'birth_certificate', 'core'),
    ('MY', 1, 'Загранпаспорт', 'Основные документы', 'passport', 'core'),
    ('MY', 2, 'Фото', 'Основные документы', 'photo', 'core'),
    ('MY', 3, 'Аттестат или транскрипт', 'Основные документы', 'attestat', 'core'),
    ('MY', 4, 'Сертификат по языку (IELTS, TOEFL)', 'Для поступления', 'language_certificate', 'admission'),
    ('IT', 1, 'Загранпаспорт', 'Основные документы', 'passport', 'core'),
    ('IT', 2, 'Аттестат или диплом с приложением или транскриптом', 'Основные документы', 'attestat', 'core'),
    ('IT', 3, 'Нотариальный перевод на итальянский', 'Для поступления', 'certified_translation', 'admission'),
    ('IT', 4, 'Сертификат IELTS или TOEFL', 'Для поступления', 'language_certificate', 'admission'),
    ('IT', 5, 'Мотивационное письмо', 'Для поступления', 'motivation_letter', 'admission'),
    ('IT', 6, 'Рекомендательные письма', 'Для поступления', 'recommendation_letter', 'admission'),
    ('IT', 7, 'CV в формате Europass', 'Для поступления', 'cv', 'admission'),
    ('IT', 8, 'Свидетельство о рождении', 'Основные документы', 'birth_certificate', 'core'),
    ('IT', 9, 'Фото', 'Основные документы', 'photo', 'core'),
    ('CZ', 1, 'Загранпаспорт', 'Основные документы', 'passport', 'core'),
    ('CZ', 2, 'Аттестат или диплом', 'Основные документы', 'attestat', 'core'),
    ('CZ', 3, 'Приложение с оценками (транскрипт)', 'Основные документы', 'transcript', 'core'),
    ('PL', 1, 'Загранпаспорт', 'Основные документы', 'passport', 'core'),
    ('PL', 2, 'Аттестат или диплом с переводом на английский и заверением', 'Основные документы', 'attestat', 'core'),
    ('PL', 3, 'Сертификат TOEFL или IELTS', 'Для поступления', 'language_certificate', 'admission'),
    ('PL', 4, 'Договор с университетом', 'Договоры и оплата', 'university_contract', 'contracts_payments'),
    ('PL', 5, 'Чек об оплате контракта и application fee', 'Договоры и оплата', 'university_payment_receipt', 'contracts_payments')
  ) AS item(direction, item_position, label, group_label, kind_code, group_code)
  WHERE item.direction = p_direction
  ORDER BY item.item_position
$$;

-- ---------------------------------------------------------------------------
-- 3. Перенос живых пунктов.
-- ---------------------------------------------------------------------------
-- Новая группа пункта: по коду вида, если он есть; иначе по прежней группе. NULL — пункт не переносится.
CREATE FUNCTION platform_private.document_stage_group(p_kind_code TEXT, p_group_code TEXT)
RETURNS TEXT
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    (SELECT kind.default_group_code FROM platform_private.document_kinds AS kind WHERE kind.code = p_kind_code),
    CASE
      WHEN p_group_code IN ('required', 'bachelor', 'if_studying', 'under_18', 'if_available') THEN 'admission'
      WHEN p_group_code IN ('additional', 'student_documents') THEN 'other'
    END)
$$;

REVOKE ALL ON FUNCTION platform_private.document_stage_group(TEXT, TEXT)
FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
COMMENT ON FUNCTION platform_private.document_stage_group(TEXT, TEXT)
  IS 'One-time 409 rule: the stage group of a live item by its kind code, else by its pre-409 group code; NULL keeps the item where it is.';

DO $a409_move$
DECLARE
  live_slots INTEGER;
  moved INTEGER;
  uncoded INTEGER;
  before_state TEXT;
  after_state TEXT;
BEGIN
  SELECT COALESCE(sum(g.n), 0)::INTEGER, string_agg(g.code || ' ' || g.n, ', ' ORDER BY g.code) INTO live_slots, before_state
  FROM (SELECT COALESCE(slot.group_code, '-') AS code, count(*) AS n FROM platform.document_slots AS slot
    WHERE slot.removed_at IS NULL GROUP BY 1) AS g;

  -- Перенос — не действие сотрудника: версия, updated_at и проверка перехода не участвуют (как в 406).
  ALTER TABLE platform.document_slots DISABLE TRIGGER document_slots_transition_guard;
  ALTER TABLE platform.document_slots DISABLE TRIGGER document_slots_set_updated_at;

  UPDATE platform.document_slots AS slot
  SET group_code = target.code, group_label = target.label
  FROM (
    SELECT candidate.id, document_group.code, document_group.label
    FROM platform.document_slots AS candidate
    JOIN platform_private.document_groups AS document_group
      ON document_group.code = platform_private.document_stage_group(candidate.kind_code, candidate.group_code)
    WHERE candidate.removed_at IS NULL
      AND candidate.group_code IS DISTINCT FROM 'import_unsorted'
      AND NOT platform_private.is_import_unsorted_group(candidate.group_label)
  ) AS target
  WHERE slot.id = target.id
    AND (slot.group_code IS DISTINCT FROM target.code OR slot.group_label IS DISTINCT FROM target.label);
  GET DIAGNOSTICS moved = ROW_COUNT;

  -- Удалённые пункты — история: название группы остаётся, а прежний код группы снимается (как у удалённых пунктов до 406),
  -- иначе прежнюю строку справочника не удалить. Код у них мог появиться, если пункт удалили после разметки 406.
  UPDATE platform.document_slots AS slot
  SET group_code = NULL
  WHERE slot.removed_at IS NOT NULL
    AND slot.group_code IN ('required', 'bachelor', 'if_studying', 'under_18', 'if_available', 'additional', 'student_documents');
  GET DIAGNOSTICS uncoded = ROW_COUNT;

  ALTER TABLE platform.document_slots ENABLE TRIGGER document_slots_set_updated_at;
  ALTER TABLE platform.document_slots ENABLE TRIGGER document_slots_transition_guard;

  SELECT string_agg(g.code || ' ' || g.n, ', ' ORDER BY g.code) INTO after_state
  FROM (SELECT COALESCE(slot.group_code, '-') AS code, count(*) AS n FROM platform.document_slots AS slot
    WHERE slot.removed_at IS NULL GROUP BY 1) AS g;
  RAISE NOTICE 'a409_move: % live item(s), % moved; before: %; after: %; removed item(s) without the old group code: %',
    live_slots, moved, before_state, after_state, uncoded;
END
$a409_move$;

-- ---------------------------------------------------------------------------
-- 4. Прежние группы: удалить (на них больше никто не ссылается) и пронумеровать новые.
-- ---------------------------------------------------------------------------
DO $a409_retire$
BEGIN
  IF EXISTS (SELECT 1 FROM platform.document_slots AS slot
    WHERE slot.group_code IN ('required', 'bachelor', 'if_studying', 'under_18', 'if_available', 'additional', 'student_documents'))
  THEN
    RAISE EXCEPTION 'a409_old_group_in_use: an item still has a pre-409 group code' USING ERRCODE = '55000';
  END IF;
END
$a409_retire$;

DELETE FROM platform_private.document_groups
WHERE code IN ('required', 'bachelor', 'if_studying', 'under_18', 'if_available', 'additional', 'student_documents');

UPDATE platform_private.document_groups AS document_group
SET sort_order = target.sort_order
FROM (VALUES ('core', 1), ('admission', 2), ('visa', 3), ('after_arrival', 4), ('contracts_payments', 5), ('other', 6),
  ('import_unsorted', 7)) AS target(code, sort_order)
WHERE document_group.code = target.code;

REVOKE ALL ON FUNCTION
  platform_private.default_document_checklist(TEXT),
  platform_private.seed_default_document_checklist(UUID, UUID)
FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;

COMMENT ON FUNCTION platform_private.default_document_checklist(TEXT)
  IS 'Default document checklist per list key (CN by the curator guide since 371, MY; IT, CZ and PL since 408), in display order, with kind and group codes since 406, stage groups since 409.';

COMMIT;
