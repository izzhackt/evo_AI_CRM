-- 400: группа разбора импортированных файлов называется «Импорт: не разобрано» (решение владельца 05.12.2026: «Импорт: не
-- разобрано»). До 400 перенос из amoCRM (02–03.12) складывал файлы в группу «Из amoCRM (не разобрано)», перенос с Google Диска
-- (04.12) - в «Из amoCRM · Google Диск (не разобрано)»: панель разбора (333) узнавала группу по русскому префиксу «Из amoCRM».
--
--  a) Одно правило вместо префикса в теле функции: platform_private.import_unsorted_group_label() - название группы,
--     platform_private.is_import_unsorted_group(label) - «это группа разбора»: новое название (без пробелов по краям) или прежнее
--     «Из amoCRM…» (у удалённых пунктов название не меняется никогда, а старый скрипт импорта мог бы снова создать такую группу).
--     То же правило в TypeScript - isImportUnsortedGroup (src/lib/document-classification.ts); название и прежний префикс лежат
--     в src/lib/import-review-group.json, набор supabase/tests/platform_import_review_group.sql сверяет базу с этим файлом.
--  b) platform_private.doc_class_unsorted (333) - единственное место базы с префиксом - спрашивает помощника (замена ровно одного
--     фрагмента тела, как в 399; права, владелец и search_path прежние).
--  c) platform_private.rename_legacy_import_review_groups() переименовывает действующие (не удалённые) пункты групп «Из amoCRM…»
--     в «Импорт: не разобрано» и возвращает их число; миграция вызывает её один раз, повтор ничего не меняет. Пункты двух
--     прежних групп одного дела оказываются в одной группе. Файлы, статусы, версии документов и решения по разбору не
--     меняются; номер версии пункта растёт на один (обычное правило 108 для смены названия группы), поэтому открытая в это
--     время карточка дела попросит обновить страницу. Удалённые пункты неизменяемы (108) и сохраняют прежнее название; панель
--     их и так не показывает. Уведомлений студентам нет: у таблицы пунктов нет триггеров уведомлений и аудита, записей в
--     журнал аудита миграция не пишет (запись о переименовании - эта миграция и квитанция в docs/PLAN_CHANGES.md).
-- Forward-only: повтор отказывает a400_already_applied.
BEGIN;

DO $a400_pre$
BEGIN
  IF to_regprocedure('platform_private.doc_class_unsorted(uuid,uuid)') IS NULL
    OR to_regclass('platform.document_slots') IS NULL THEN
    RAISE EXCEPTION 'a400_requires_333';
  END IF;
  IF to_regprocedure('platform_private.is_import_unsorted_group(text)') IS NOT NULL THEN
    RAISE EXCEPTION 'a400_already_applied' USING ERRCODE = '55000';
  END IF;
END
$a400_pre$;

-- ---------------------------------------------------------------------------
-- a) Название группы и правило «это группа разбора»
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.import_unsorted_group_label()
RETURNS TEXT LANGUAGE SQL IMMUTABLE PARALLEL SAFE SET search_path = '' AS $$
  SELECT 'Импорт: не разобрано'::TEXT
$$;

-- STABLE, а не IMMUTABLE: сравнение без учёта регистра (~*) зависит от локали базы.
CREATE FUNCTION platform_private.is_import_unsorted_group(p_label TEXT)
RETURNS BOOLEAN LANGUAGE SQL STABLE PARALLEL SAFE SET search_path = '' AS $$
  SELECT p_label IS NOT NULL
    AND (pg_catalog.btrim(p_label) = platform_private.import_unsorted_group_label()
      OR p_label ~* '^[[:space:]]*Из amoCRM')
$$;

COMMENT ON FUNCTION platform_private.import_unsorted_group_label() IS
  'Группа разбора импортированных файлов (400, решение владельца 05.12.2026); то же название, что src/lib/import-review-group.json.';
COMMENT ON FUNCTION platform_private.is_import_unsorted_group(TEXT) IS
  'Группа разбора: «Импорт: не разобрано» или прежнее «Из amoCRM…» (до 400). То же правило, что isImportUnsortedGroup в TypeScript.';

-- ---------------------------------------------------------------------------
-- b) Отбор неразобранных файлов спрашивает помощника
-- ---------------------------------------------------------------------------
CREATE FUNCTION pg_temp.a400_replace(p_signature TEXT, p_old TEXT, p_new TEXT, p_count INTEGER)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE body TEXT; matches INTEGER;
BEGIN
  body := pg_get_functiondef(to_regprocedure(p_signature));
  matches := (length(body) - length(replace(body, p_old, ''))) / length(p_old);
  IF body IS NULL OR matches IS DISTINCT FROM p_count THEN
    RAISE EXCEPTION 'a400_replace_drift: % expected %, found %', p_signature, p_count, matches USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(body, p_old, p_new);
END $$;

SELECT pg_temp.a400_replace('platform_private.doc_class_unsorted(uuid,uuid)',
  $old$AND s.group_label ~* '^[[:space:]]*Из amoCRM'$old$,
  $new$AND platform_private.is_import_unsorted_group(s.group_label)$new$, 1);

-- ---------------------------------------------------------------------------
-- c) Переименование действующих пунктов
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.rename_legacy_import_review_groups()
RETURNS BIGINT LANGUAGE plpgsql VOLATILE SET search_path = '' AS $$
DECLARE renamed BIGINT;
BEGIN
  UPDATE platform.document_slots AS s
  SET group_label = platform_private.import_unsorted_group_label()
  WHERE s.removed_at IS NULL
    AND platform_private.is_import_unsorted_group(s.group_label)
    AND s.group_label IS DISTINCT FROM platform_private.import_unsorted_group_label();
  GET DIAGNOSTICS renamed = ROW_COUNT;
  RETURN renamed;
END
$$;

COMMENT ON FUNCTION platform_private.rename_legacy_import_review_groups() IS
  'Переименовать действующие пункты групп «Из amoCRM…» в «Импорт: не разобрано» (400); повтор ничего не меняет. Только для владельца базы.';

DO $a400_rename$
DECLARE renamed BIGINT;
BEGIN
  renamed := platform_private.rename_legacy_import_review_groups();
  RAISE NOTICE 'a400: renamed % document slots to «Импорт: не разобрано»', renamed;
END
$a400_rename$;

-- ---------------------------------------------------------------------------
-- Права и проверка
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION platform_private.import_unsorted_group_label()
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
REVOKE ALL ON FUNCTION platform_private.is_import_unsorted_group(TEXT)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
REVOKE ALL ON FUNCTION platform_private.rename_legacy_import_review_groups()
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;

DO $a400_verify$
DECLARE routine RECORD; body TEXT;
BEGIN
  body := pg_get_functiondef('platform_private.doc_class_unsorted(uuid,uuid)'::REGPROCEDURE);
  IF position('platform_private.is_import_unsorted_group(s.group_label)' IN body) = 0 OR position('Из amoCRM' IN body) > 0 THEN
    RAISE EXCEPTION 'a400_verify: doc_class_unsorted still matches the label prefix';
  END IF;
  IF NOT (SELECT p.prosecdef FROM pg_proc p WHERE p.oid = 'platform_private.doc_class_unsorted(uuid,uuid)'::REGPROCEDURE) THEN
    RAISE EXCEPTION 'a400_verify: doc_class_unsorted lost SECURITY DEFINER';
  END IF;
  IF EXISTS (SELECT 1 FROM platform.document_slots s WHERE s.removed_at IS NULL AND s.group_label ~* '^[[:space:]]*Из amoCRM') THEN
    RAISE EXCEPTION 'a400_verify: an active slot still carries an «Из amoCRM…» group';
  END IF;
  FOR routine IN
    SELECT p.oid::REGPROCEDURE::TEXT AS signature, p.proconfig
    FROM pg_proc p
    WHERE p.oid IN ('platform_private.doc_class_unsorted(uuid,uuid)'::REGPROCEDURE,
      'platform_private.import_unsorted_group_label()'::REGPROCEDURE,
      'platform_private.is_import_unsorted_group(text)'::REGPROCEDURE,
      'platform_private.rename_legacy_import_review_groups()'::REGPROCEDURE)
  LOOP
    IF routine.proconfig IS DISTINCT FROM ARRAY['search_path=""']
      OR has_function_privilege('anon', routine.signature, 'EXECUTE')
      OR has_function_privilege('authenticated', routine.signature, 'EXECUTE')
      OR has_function_privilege('service_role', routine.signature, 'EXECUTE')
      OR has_function_privilege('evo_ai_agent', routine.signature, 'EXECUTE')
    THEN
      RAISE EXCEPTION 'a400_posture_drift: %', routine.signature;
    END IF;
  END LOOP;
END
$a400_verify$;

COMMIT;
