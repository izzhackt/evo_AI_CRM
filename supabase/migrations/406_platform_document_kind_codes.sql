-- ============================================================
-- 406_platform_document_kind_codes.sql
--
-- Коды видов и групп документов дела (задача владельца 07.12.2026: «почему тут не выборы?», один источник правды для
-- документов). Источник — src/lib/portal/document-catalog.ts; база держит те же коды, проверка в конце цепочки миграций
-- (scripts/checks/check-document-catalog-sql.mjs) сверяет их с этим файлом.
--
--  1. Справочники (platform_private, закрыты от всех ролей): document_kinds (код и название вида), document_groups (код и
--     название группы), document_kind_aliases (точное название пункта -> код вида: название вида, его синонимы, названия
--     пунктов списков стран и прежних списков 338).
--  2. У пункта дела (platform.document_slots) — kind_code и group_code, оба необязательные, значения только из справочников
--     (внешние ключи). Пункт без кода остаётся, как был.
--  3. Список по умолчанию (338, Китай по руководству куратора — 371) отдаёт ещё код вида и код группы; названия, порядок и
--     группы те же, поэтому id новых пунктов прежние (номер и md5 дела с названием). Новые дела получают пункты с кодами.
--  4. Кабинет студента: student_portal_documents() в requirement_key отдаёт код вида пункта, если у пункта нет шаблона
--     страны (так ключ доходит до уже выпущенного приложения без нового поля: его декодер строгий). Справка «Пример» и
--     подсказка находят документ по коду, а не по названию.
--  5. Сотрудник: staff_student_case_document_workspace() отдаёт kind_code и group_code пункта (веб читает их терпимо).
--  6. Перенос живых пунктов: код вида ставится только по точному названию (без пробелов по краям) из document_kind_aliases,
--     код группы — только по точному названию группы. Остальные пункты остаются без кода; названия, группы, статусы,
--     версии и updated_at не меняются, убранные пункты не трогаются, ничего не удаляется. Защитный триггер перехода и
--     updated_at на время переноса выключены (как в 115) — это не действие сотрудника, а разметка.
--
-- Новых прав нет. Forward-only: повтор отказывает a406_already_applied; если список 338/371 уже не тот — a406_list_drift.
-- Хук набора в scripts/test-runners/test-postgres-authorization.sh привязан к имени файла.
-- ============================================================

BEGIN;

DO $a406_guard$
BEGIN
  IF to_regclass('platform_private.document_kinds') IS NOT NULL THEN
    RAISE EXCEPTION 'a406_already_applied' USING ERRCODE = '55000';
  END IF;
  IF (
    SELECT string_agg(list.direction || ':' || list.item_position || ':' || list.label || ':' || list.group_label, ' | '
      ORDER BY list.direction, list.item_position)
    FROM (
      SELECT 'CN' AS direction, cn.* FROM platform_private.default_document_checklist('CN') AS cn
      UNION ALL
      SELECT 'MY', my.* FROM platform_private.default_document_checklist('MY') AS my
    ) AS list
  ) IS DISTINCT FROM 'CN:1:Загранпаспорт:Обязательные документы | CN:2:Фото:Обязательные документы | '
      || 'CN:3:Аттестат или транскрипт:Обязательные документы | '
      || 'CN:4:Сертификат по языку (HSK, IELTS или TOEFL):Обязательные документы | '
      || 'CN:5:Результаты CSCA, для бакалавриата:Для бакалавриата | CN:6:Справка о несудимости:Обязательные документы | '
      || 'CN:7:Медицинская справка:Обязательные документы | CN:8:Справка из банка:Обязательные документы | '
      || 'CN:9:Мотивационное письмо:Обязательные документы | CN:10:Рекомендательные письма:Обязательные документы | '
      || 'CN:11:Паспорта и данные родителей:Обязательные документы | '
      || 'CN:12:Справка с места учёбы, если сейчас учитесь:Если сейчас учитесь | '
      || 'CN:13:Нотариальное согласие родителей на выезд, если вам нет 18 лет:Если вам нет 18 лет | '
      || 'CN:14:Свидетельство о рождении, если вам нет 18 лет:Если вам нет 18 лет | '
      || 'MY:1:Загранпаспорт:Обязательные документы | MY:2:Фото:Обязательные документы | '
      || 'MY:3:Аттестат или транскрипт:Обязательные документы | MY:4:Сертификат по языку (IELTS, TOEFL):Обязательные документы'
  THEN
    RAISE EXCEPTION 'a406_list_drift: the 371 default document checklist is not the expected one' USING ERRCODE = '55000';
  END IF;
END
$a406_guard$;

-- ---------------------------------------------------------------------------
-- 1. Справочники.
-- ---------------------------------------------------------------------------
CREATE TABLE platform_private.document_kinds (
  code TEXT PRIMARY KEY CHECK (code ~ '^[a-z][a-z0-9_]{0,63}$'),
  label TEXT NOT NULL CHECK (label = btrim(label) AND char_length(label) BETWEEN 1 AND 120),
  default_group_code TEXT NOT NULL,
  sort_order INTEGER NOT NULL UNIQUE CHECK (sort_order > 0)
);
CREATE TABLE platform_private.document_groups (
  code TEXT PRIMARY KEY CHECK (code ~ '^[a-z][a-z0-9_]{0,63}$'),
  label TEXT NOT NULL UNIQUE CHECK (label = btrim(label) AND char_length(label) BETWEEN 1 AND 200),
  sort_order INTEGER NOT NULL UNIQUE CHECK (sort_order > 0)
);
ALTER TABLE platform_private.document_kinds
  ADD CONSTRAINT document_kinds_default_group_fkey FOREIGN KEY (default_group_code) REFERENCES platform_private.document_groups(code);
CREATE TABLE platform_private.document_kind_aliases (
  label TEXT PRIMARY KEY CHECK (label = btrim(label) AND char_length(label) BETWEEN 1 AND 500),
  kind_code TEXT NOT NULL REFERENCES platform_private.document_kinds(code)
);

INSERT INTO platform_private.document_groups (code, label, sort_order) VALUES
  ('required', 'Обязательные документы', 1),
  ('bachelor', 'Для бакалавриата', 2),
  ('if_studying', 'Если сейчас учитесь', 3),
  ('under_18', 'Если вам нет 18 лет', 4),
  ('if_available', 'Если есть', 5),
  ('additional', 'Дополнительные документы', 6),
  ('student_documents', 'Документы студента', 7),
  ('import_unsorted', 'Импорт: не разобрано', 8);

INSERT INTO platform_private.document_kinds (code, label, default_group_code, sort_order) VALUES
  ('passport', 'Загранпаспорт', 'required', 1),
  ('photo', 'Фото', 'required', 2),
  ('attestat', 'Аттестат или диплом', 'required', 3),
  ('transcript', 'Транскрипт / приложение к аттестату', 'required', 4),
  ('language_certificate', 'Сертификат по языку', 'required', 5),
  ('csca_result', 'Результаты CSCA', 'bachelor', 6),
  ('police_certificate', 'Справка о несудимости', 'required', 7),
  ('medical', 'Медицинская справка', 'required', 8),
  ('bank_statement', 'Справка из банка', 'required', 9),
  ('motivation_letter', 'Мотивационное письмо', 'required', 10),
  ('recommendation_letter', 'Рекомендательные письма', 'required', 11),
  ('parents_documents', 'Паспорта и данные родителей', 'required', 12),
  ('study_certificate', 'Справка с места учёбы', 'if_studying', 13),
  ('parental_consent', 'Нотариальное согласие родителей на выезд', 'under_18', 14),
  ('birth_certificate', 'Свидетельство о рождении', 'under_18', 15),
  ('application_form', 'Анкета / заявление', 'additional', 16),
  ('id_card', 'ID-карта', 'additional', 17),
  ('payment_receipt', 'Чек об оплате', 'additional', 18),
  ('contract', 'Договор', 'additional', 19);

INSERT INTO platform_private.document_kind_aliases (label, kind_code) VALUES
  -- Названия видов.
  ('Загранпаспорт', 'passport'), ('Фото', 'photo'), ('Аттестат или диплом', 'attestat'),
  ('Транскрипт / приложение к аттестату', 'transcript'), ('Сертификат по языку', 'language_certificate'),
  ('Результаты CSCA', 'csca_result'), ('Справка о несудимости', 'police_certificate'), ('Медицинская справка', 'medical'),
  ('Справка из банка', 'bank_statement'), ('Мотивационное письмо', 'motivation_letter'),
  ('Рекомендательные письма', 'recommendation_letter'), ('Паспорта и данные родителей', 'parents_documents'),
  ('Справка с места учёбы', 'study_certificate'), ('Нотариальное согласие родителей на выезд', 'parental_consent'),
  ('Свидетельство о рождении', 'birth_certificate'), ('Анкета / заявление', 'application_form'), ('ID-карта', 'id_card'),
  ('Чек об оплате', 'payment_receipt'), ('Договор', 'contract'),
  -- Синонимы (прежние названия видов ИИ-сортировки, KY и EN).
  ('Паспорт', 'passport'), ('Passport', 'passport'),
  ('Сүрөт', 'photo'), ('Photo', 'photo'),
  ('Аттестат / диплом', 'attestat'), ('Аттестат', 'attestat'), ('Диплом', 'attestat'), ('Certificate / diploma', 'attestat'),
  ('Diploma', 'attestat'), ('School certificate', 'attestat'),
  ('Транскрипт', 'transcript'), ('Transcript', 'transcript'), ('Academic transcript', 'transcript'),
  ('Сертификат о знании языка', 'language_certificate'), ('Тил билүү сертификаты', 'language_certificate'),
  ('Language certificate', 'language_certificate'),
  ('Соттолбогондугу тууралуу справка', 'police_certificate'), ('Police certificate', 'police_certificate'),
  ('Police clearance certificate', 'police_certificate'),
  ('Медициналык справка', 'medical'), ('Medical certificate', 'medical'),
  ('Банковская выписка', 'bank_statement'), ('Банк көчүрмөсү', 'bank_statement'), ('Bank statement', 'bank_statement'),
  ('Мотивациялык кат', 'motivation_letter'), ('Motivation letter', 'motivation_letter'),
  ('Рекомендательное письмо', 'recommendation_letter'), ('Сунуштама кат', 'recommendation_letter'),
  ('Recommendation letter', 'recommendation_letter'),
  ('Туулгандыгы тууралуу күбөлүк', 'birth_certificate'), ('Birth certificate', 'birth_certificate'),
  ('Анкета', 'application_form'), ('Заявление', 'application_form'), ('Анкета / арыз', 'application_form'),
  ('Арыз', 'application_form'), ('Application form', 'application_form'),
  ('Чек', 'payment_receipt'), ('Төлөм чеги', 'payment_receipt'), ('Чек (төлөм)', 'payment_receipt'),
  ('Payment receipt', 'payment_receipt'), ('Receipt', 'payment_receipt'),
  ('Келишим', 'contract'), ('Contract', 'contract'), ('Agreement', 'contract'),
  -- Названия пунктов списков стран (371 и 338), которых нет среди названий видов.
  ('Аттестат или транскрипт', 'attestat'),
  ('Сертификат по языку (HSK, IELTS или TOEFL)', 'language_certificate'),
  ('Сертификат по языку (IELTS, TOEFL)', 'language_certificate'),
  ('Результаты CSCA, для бакалавриата', 'csca_result'),
  ('Справка с места учёбы, если сейчас учитесь', 'study_certificate'),
  ('Нотариальное согласие родителей на выезд, если вам нет 18 лет', 'parental_consent'),
  ('Свидетельство о рождении, если вам нет 18 лет', 'birth_certificate'),
  -- Прежний пункт списка 338.
  ('Сертификат по языку (IELTS, TOEFL), если есть', 'language_certificate');

ALTER TABLE platform_private.document_kinds ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.document_kinds FORCE ROW LEVEL SECURITY;
ALTER TABLE platform_private.document_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.document_groups FORCE ROW LEVEL SECURITY;
ALTER TABLE platform_private.document_kind_aliases ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.document_kind_aliases FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE
  platform_private.document_kinds,
  platform_private.document_groups,
  platform_private.document_kind_aliases
FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;

COMMENT ON TABLE platform_private.document_kinds
  IS 'Document kinds of a case checklist: permanent code, current label (src/lib/portal/document-catalog.ts is the source).';
COMMENT ON TABLE platform_private.document_groups
  IS 'Document groups of a case checklist: permanent code, current label (src/lib/portal/document-catalog.ts is the source).';
COMMENT ON TABLE platform_private.document_kind_aliases
  IS 'Exact item label -> document kind: kind labels, synonyms and the labels of the country checklists (406).';

-- ---------------------------------------------------------------------------
-- 2. Коды у пункта дела.
-- ---------------------------------------------------------------------------
ALTER TABLE platform.document_slots
  ADD COLUMN kind_code TEXT REFERENCES platform_private.document_kinds(code),
  ADD COLUMN group_code TEXT REFERENCES platform_private.document_groups(code);

COMMENT ON COLUMN platform.document_slots.kind_code
  IS 'Permanent document kind code (platform_private.document_kinds); NULL when the item is not a known kind.';
COMMENT ON COLUMN platform.document_slots.group_code
  IS 'Permanent document group code (platform_private.document_groups); NULL when the group is not a known group.';

-- ---------------------------------------------------------------------------
-- 3. Список по умолчанию с кодами. Названия, порядок и группы — как в 371.
-- ---------------------------------------------------------------------------
DROP FUNCTION platform_private.default_document_checklist(TEXT);

CREATE FUNCTION platform_private.default_document_checklist(p_direction TEXT)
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
    ('MY', 4, 'Сертификат по языку (IELTS, TOEFL)', 'Обязательные документы', 'language_certificate', 'required')
  ) AS item(direction, item_position, label, group_label, kind_code, group_code)
  WHERE item.direction = p_direction
  ORDER BY item.item_position
$$;

-- Постановка 338 без изменений, кроме кодов у новых пунктов.
CREATE OR REPLACE FUNCTION platform_private.seed_default_document_checklist(
  p_organization_id UUID,
  p_student_case_id UUID
)
RETURNS INTEGER
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  target_case platform.student_cases%ROWTYPE;
  direction TEXT;
  creator UUID;
  created_count INTEGER;
BEGIN
  SELECT * INTO target_case
  FROM platform.student_cases AS student_case
  WHERE student_case.organization_id = p_organization_id
    AND student_case.id = p_student_case_id
  FOR UPDATE;

  IF NOT FOUND
    OR target_case.state NOT IN ('pending', 'active')
    OR target_case.student_membership_id IS NULL
    OR target_case.portal_activated_at IS NULL
  THEN
    RETURN 0;
  END IF;

  -- Пункты уже есть или были: список не ставится повторно и не дополняется.
  IF EXISTS (
    SELECT 1
    FROM platform.document_slots AS slot
    WHERE slot.organization_id = p_organization_id
      AND slot.student_case_id = p_student_case_id
  ) THEN
    RETURN 0;
  END IF;

  direction := target_case.admissions_direction;
  IF direction IS NULL THEN
    direction := platform_private.student_application_direction(upper(btrim(target_case.target_country)));
  END IF;
  IF direction IS NULL THEN
    SELECT application.admissions_direction INTO direction
    FROM platform_private.student_applications AS application
    WHERE application.organization_id = p_organization_id
      AND (application.student_case_id = p_student_case_id OR application.invited_case_id = p_student_case_id)
    ORDER BY application.submitted_at DESC NULLS LAST, application.id DESC
    LIMIT 1;
  END IF;
  IF direction IS NULL OR direction NOT IN ('CN', 'MY') THEN
    RETURN 0;
  END IF;

  -- Автор пункта: куратор дела, пока его нет — сам студент (поле обязательное, на экран не выводится).
  creator := COALESCE(target_case.current_curator_membership_id, target_case.student_membership_id);

  -- Кабинет показывает пункты по id (128): первый байт id — номер пункта, поэтому порядок как в списке.
  INSERT INTO platform.document_slots (
    id,
    organization_id,
    student_case_id,
    requirement_id,
    intent_kind,
    display_label,
    group_label,
    kind_code,
    group_code,
    status,
    version,
    created_by_membership_id
  )
  SELECT
    (lpad(to_hex(item.item_position), 2, '0') || substr(item.hash, 3, 10) || '4' || substr(item.hash, 14, 3)
      || '8' || substr(item.hash, 18, 15))::UUID,
    p_organization_id,
    p_student_case_id,
    NULL,
    'custom',
    item.label,
    item.group_label,
    item.kind_code,
    item.group_code,
    'required',
    1,
    creator
  FROM (
    SELECT list.item_position, list.label, list.group_label, list.kind_code, list.group_code,
      md5(p_student_case_id::TEXT || ':' || list.label) AS hash
    FROM platform_private.default_document_checklist(direction) AS list
  ) AS item
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS created_count = ROW_COUNT;

  IF created_count > 0 THEN
    INSERT INTO platform.audit_events (
      organization_id,
      actor_kind,
      actor_profile_id,
      actor_principal,
      action,
      resource_type,
      resource_id,
      before_state,
      after_state,
      reason,
      request_id
    )
    VALUES (
      p_organization_id,
      'system',
      NULL,
      'system:default-document-checklist',
      'document.checklist.baseline.seed',
      'student_case',
      p_student_case_id,
      NULL,
      jsonb_build_object(
        'organization_id', p_organization_id,
        'student_case_id', p_student_case_id,
        'admissions_direction', direction,
        'seeded_count', created_count::TEXT
      ),
      'Default document checklist for a student with a portal',
      public.uuid_generate_v5(p_student_case_id, 'default-document-checklist')
    )
    ON CONFLICT DO NOTHING;
  END IF;

  RETURN created_count;
END
$$;

REVOKE ALL ON FUNCTION
  platform_private.default_document_checklist(TEXT),
  platform_private.seed_default_document_checklist(UUID, UUID)
FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;

COMMENT ON FUNCTION platform_private.default_document_checklist(TEXT)
  IS 'Default document checklist per admissions direction (CN by the curator guide since 371, MY), in display order, with kind and group codes since 406.';
COMMENT ON FUNCTION platform_private.seed_default_document_checklist(UUID, UUID)
  IS 'Creates the default document checklist (with kind and group codes since 406) for a case with a student portal and a CN or MY direction that has never had a document slot. Returns the number of created slots.';

-- ---------------------------------------------------------------------------
-- 4–5. Чтения: правка тела по фрагменту (как в 192), чтобы не переписать функцию со старой копии.
-- ---------------------------------------------------------------------------
CREATE FUNCTION pg_temp.a406_replace(p_signature TEXT, p_before TEXT, p_after TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE body TEXT; occurrences INTEGER;
BEGIN
  SELECT pg_get_functiondef(p_signature::regprocedure) INTO body;
  occurrences := (length(body) - length(replace(body, p_before, ''))) / length(p_before);
  IF occurrences <> 1 THEN
    RAISE EXCEPTION 'a406_anchor_mismatch: % (% instead of 1)', p_signature, occurrences USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(body, p_before, p_after);
END
$$;

-- Кабинет: код вида пункта без шаблона идёт в requirement_key (у пункта с шаблоном — ключ шаблона, как раньше).
SELECT pg_temp.a406_replace(
  'platform.student_portal_documents()',
  $$requirement.requirement_key,$$,
  $$COALESCE(requirement.requirement_key, slot.kind_code),$$
);

-- Сотрудник: коды вида и группы пункта.
SELECT pg_temp.a406_replace(
  'platform.staff_student_case_document_workspace(uuid)',
  $$'intent_kind', slot.intent_kind,$$,
  $$'intent_kind', slot.intent_kind,
        'kind_code', slot.kind_code,
        'group_code', slot.group_code,$$
);

-- ---------------------------------------------------------------------------
-- 6. Перенос живых пунктов по точному названию.
-- ---------------------------------------------------------------------------
-- Разметить живые пункты организации-агностично. Возвращает число пунктов, получивших код вида и код группы. Повтор ничего
-- не меняет: код ставится только пункту без кода. Вызывается этой миграцией и набором; закрыта от всех ролей.
CREATE FUNCTION platform_private.backfill_document_slot_codes(OUT kind_set INTEGER, OUT group_set INTEGER)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  -- Разметка — не действие сотрудника: версия, updated_at и проверка перехода не участвуют (как в 115).
  ALTER TABLE platform.document_slots DISABLE TRIGGER document_slots_transition_guard;
  ALTER TABLE platform.document_slots DISABLE TRIGGER document_slots_set_updated_at;

  UPDATE platform.document_slots AS slot
  SET kind_code = alias.kind_code
  FROM platform_private.document_kind_aliases AS alias
  WHERE slot.removed_at IS NULL
    AND slot.kind_code IS NULL
    AND alias.label = btrim(slot.display_label);
  GET DIAGNOSTICS kind_set = ROW_COUNT;

  UPDATE platform.document_slots AS slot
  SET group_code = document_group.code
  FROM platform_private.document_groups AS document_group
  WHERE slot.removed_at IS NULL
    AND slot.group_code IS NULL
    AND document_group.label = btrim(slot.group_label);
  GET DIAGNOSTICS group_set = ROW_COUNT;

  ALTER TABLE platform.document_slots ENABLE TRIGGER document_slots_set_updated_at;
  ALTER TABLE platform.document_slots ENABLE TRIGGER document_slots_transition_guard;
END
$$;

REVOKE ALL ON FUNCTION platform_private.backfill_document_slot_codes()
FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;

COMMENT ON FUNCTION platform_private.backfill_document_slot_codes()
  IS 'One-time 406 marking of live document slots: kind code by exact label (document_kind_aliases), group code by exact group label. Returns the counts.';

DO $a406_backfill$
DECLARE
  live_slots INTEGER;
  kind_before INTEGER;
  group_before INTEGER;
  result RECORD;
BEGIN
  SELECT count(*), count(slot.kind_code), count(slot.group_code) INTO live_slots, kind_before, group_before
  FROM platform.document_slots AS slot WHERE slot.removed_at IS NULL;
  SELECT * INTO result FROM platform_private.backfill_document_slot_codes();
  RAISE NOTICE 'a406_backfill: % live item(s); kind code % -> %, group code % -> %',
    live_slots, kind_before, kind_before + result.kind_set, group_before, group_before + result.group_set;
END
$a406_backfill$;

COMMIT;
