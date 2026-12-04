-- 399: Польша возвращается в единый список стран продукта (решение владельца 04.12.2026: «Польшу продолжают
-- продавать… Надо Польшу добавить тоже»; убрана 16.10.2026 миграцией 282). Страны продукта теперь CN, MY, AE, TR, IT, CZ, PL
-- в этом порядке; источник для веба, CRM и приложения - src/lib/study-countries.json, здесь его коды и значения формы сайта.
-- Польша входит в направление сотрудников EUROPE (куратор вместе с Италией и Чехией): `student_application_direction` (177)
-- и приёмник заявок сайта (170/263: `poland` -> `EU`) уже так делали, их тела не меняются.
--
--  a) platform_private.study_country_codes(): добавлена PL седьмой.
--  b) Форма сайта: website_enquiry_country_values() получает «Poland» перед «Undecided», из website_enquiry_legacy_country_values()
--     «Poland» уходит. Приёмник receive_website_lead (282) принимает объединение обоих наборов, поэтому принимает то же самое,
--     что до 399; он не меняется и не сужается (план 282 §6.4).
--  c) platform.study_countries: строка PL седьмой, названия RU/KY/EN как в файле. Фото и описание пусты (допустимо: клиенты
--     читают страну без фото); их добавляет отдельный контентный PR.
--  d) study_country_from_text (284): poland, польша, polska, republic of poland -> PL.
--  e) Всё, что держало шесть стран литералом (шаблон 282: каждый фрагмент обязан встретиться ровно столько раз, сколько
--     ожидается, иначе миграция падает): заявки в вуз 118/190 (три команды) и CHECK university_applications_country_check,
--     подготовка каталога 214 (guard_catalog_preparation_insert, select_catalog_intake), перенос стран анкеты в карточку при
--     одобрении (337, decide_student_application_v1: «Польша» вместо пустого значения).
-- Каталог не меняется: опубликованные карточки Польши появятся у студента сами, когда PL в списке; публикация - отдельное решение.
-- Forward-only: повтор отказывает a399_already_applied.
BEGIN;

DO $a399_pre$
BEGIN
  IF to_regprocedure('platform_private.study_country_codes()') IS NULL
    OR to_regclass('platform.study_countries') IS NULL THEN
    RAISE EXCEPTION 'a399_requires_282_283';
  END IF;
  IF 'PL' = ANY (platform_private.study_country_codes()) THEN
    RAISE EXCEPTION 'a399_already_applied' USING ERRCODE = '55000';
  END IF;
  IF platform_private.study_country_codes() IS DISTINCT FROM ARRAY['CN', 'MY', 'AE', 'TR', 'IT', 'CZ']::TEXT[] THEN
    RAISE EXCEPTION 'a399_replace_drift: study_country_codes is not the six countries of 282';
  END IF;
END
$a399_pre$;

CREATE FUNCTION pg_temp.a399_replace(p_signature TEXT, p_old TEXT, p_new TEXT, p_count INTEGER)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE body TEXT; matches INTEGER;
BEGIN
  body := pg_get_functiondef(to_regprocedure(p_signature));
  matches := (length(body) - length(replace(body, p_old, ''))) / length(p_old);
  IF body IS NULL OR matches IS DISTINCT FROM p_count THEN
    RAISE EXCEPTION 'a399_replace_drift: % expected %, found %', p_signature, p_count, matches USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(body, p_old, p_new);
END $$;

-- ---------------------------------------------------------------------------
-- a) + b) Список стран и значения формы сайта (тот же вид, владелец и права, что у 282)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION platform_private.study_country_codes()
RETURNS TEXT[] LANGUAGE SQL IMMUTABLE PARALLEL SAFE SET search_path = '' AS $$
  SELECT ARRAY['CN', 'MY', 'AE', 'TR', 'IT', 'CZ', 'PL']::TEXT[]
$$;

CREATE OR REPLACE FUNCTION platform_private.website_enquiry_country_values()
RETURNS TEXT[] LANGUAGE SQL IMMUTABLE PARALLEL SAFE SET search_path = '' AS $$
  SELECT ARRAY['China', 'Malaysia', 'United Arab Emirates', 'Turkey', 'Italy', 'Czechia', 'Poland', 'Undecided']::TEXT[]
$$;

CREATE OR REPLACE FUNCTION platform_private.website_enquiry_legacy_country_values()
RETURNS TEXT[] LANGUAGE SQL IMMUTABLE PARALLEL SAFE SET search_path = '' AS $$
  SELECT ARRAY['Europe', 'Germany', 'United Kingdom', 'Netherlands', 'France', 'Austria', 'Cyprus']::TEXT[]
$$;

-- ---------------------------------------------------------------------------
-- c) Карточка страны
-- ---------------------------------------------------------------------------
INSERT INTO platform.study_countries (country_code, sort_order, name_ru, name_ky, name_en)
VALUES ('PL', 7, 'Польша', 'Польша', 'Poland');

-- ---------------------------------------------------------------------------
-- d) Страна по свободному тексту
-- ---------------------------------------------------------------------------
SELECT pg_temp.a399_replace('platform_private.study_country_from_text(text)',
  $old$WHEN 'чешская республика' THEN 'CZ'$old$,
  $new$WHEN 'чешская республика' THEN 'CZ'
      WHEN 'poland' THEN 'PL' WHEN 'польша' THEN 'PL' WHEN 'polska' THEN 'PL' WHEN 'republic of poland' THEN 'PL'$new$, 1);

-- ---------------------------------------------------------------------------
-- e) Литералы из шести стран
-- ---------------------------------------------------------------------------
SELECT pg_temp.a399_replace(s.signature, $old$'IT', 'CZ')$old$, $new$'IT', 'CZ', 'PL')$new$, 1)
FROM (VALUES
  ('private.platform_create_university_application(uuid,uuid,text,text,platform.application_status,text,text,boolean,date,text,text,bigint,uuid)'),
  ('private.platform_create_catalog_university_application(uuid,uuid,uuid,text,platform.application_status,text,text,boolean,date,text,text,bigint,uuid)'),
  ('private.platform_update_university_application_details(uuid,uuid,boolean,date,text,text,bigint,uuid)')) AS s(signature);

SELECT pg_temp.a399_replace(s.signature, $old$'IT','CZ')$old$, $new$'IT','CZ','PL')$new$, 1)
FROM (VALUES
  ('platform_private.guard_catalog_preparation_insert()'),
  ('platform_private.select_catalog_intake(uuid,uuid,uuid,text,uuid,bigint,uuid,boolean)')) AS s(signature);

SELECT pg_temp.a399_replace('platform.decide_student_application_v1(uuid,bigint,text,text,uuid)',
  $old$WHEN 'CZ' THEN 'Чехия' END$old$, $new$WHEN 'CZ' THEN 'Чехия' WHEN 'PL' THEN 'Польша' END$new$, 2);

DO $a399_constraint$
DECLARE definition TEXT;
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO definition FROM pg_constraint c
  WHERE c.conrelid = 'platform.university_applications'::REGCLASS AND c.conname = 'university_applications_country_check';
  IF definition IS NULL OR (length(definition) - length(replace(definition, $old$'CZ'::text]$old$, ''))) / length($old$'CZ'::text]$old$) <> 1 THEN
    RAISE EXCEPTION 'a399_replace_drift: university_applications_country_check' USING ERRCODE = '55000';
  END IF;
  ALTER TABLE platform.university_applications DROP CONSTRAINT university_applications_country_check;
  EXECUTE 'ALTER TABLE platform.university_applications ADD CONSTRAINT university_applications_country_check '
    || replace(definition, $old$'CZ'::text]$old$, $new$'CZ'::text, 'PL'::text]$new$);
END
$a399_constraint$;

COMMENT ON FUNCTION platform_private.study_country_codes() IS
  'Страны продукта (282, решение владельца 16.10.2026; Польша возвращена в 399, 04.12.2026) в порядке продукта; тот же список, что src/lib/study-countries.json.';
COMMENT ON COLUMN platform.university_applications.country IS
  'Nullable destination country of this exact application; limited to the product allowlist CN, MY, AE, TR, IT, CZ and PL.';
COMMENT ON FUNCTION platform.set_student_country_choice_v1(TEXT, UUID) IS
  'Сохранить свой выбор страны (284, 399): CN, MY, AE, TR, IT, CZ, PL или UNDECIDED; идемпотентно по request_id.';

-- ---------------------------------------------------------------------------
-- Проверка: новые тела на месте, права и search_path прежние, связанные списки согласованы.
-- ---------------------------------------------------------------------------
DO $a399_verify$
DECLARE routine RECORD;
BEGIN
  IF platform_private.study_country_codes() IS DISTINCT FROM ARRAY['CN', 'MY', 'AE', 'TR', 'IT', 'CZ', 'PL']::TEXT[]
    OR platform_private.website_enquiry_country_values()
      IS DISTINCT FROM ARRAY['China', 'Malaysia', 'United Arab Emirates', 'Turkey', 'Italy', 'Czechia', 'Poland', 'Undecided']::TEXT[]
    OR platform_private.website_enquiry_country_values() && platform_private.website_enquiry_legacy_country_values()
    OR cardinality(platform_private.website_enquiry_legacy_country_values()) <> 7
    OR (SELECT array_agg(country_code ORDER BY sort_order) FROM platform.study_countries)
      IS DISTINCT FROM platform_private.study_country_codes()
    OR platform_private.study_country_from_text(' ПОЛЬША ') IS DISTINCT FROM 'PL'
    OR platform_private.study_country_from_text('Poland') IS DISTINCT FROM 'PL'
    OR platform_private.study_country_from_text('pl') IS DISTINCT FROM 'PL'
    OR platform_private.study_country_from_text('Чехия') IS DISTINCT FROM 'CZ'
    OR (SELECT count(*) FROM pg_catalog.pg_proc p WHERE p.oid IN (
      'private.platform_create_university_application(uuid,uuid,text,text,platform.application_status,text,text,boolean,date,text,text,bigint,uuid)'::REGPROCEDURE,
      'private.platform_create_catalog_university_application(uuid,uuid,uuid,text,platform.application_status,text,text,boolean,date,text,text,bigint,uuid)'::REGPROCEDURE,
      'private.platform_update_university_application_details(uuid,uuid,boolean,date,text,text,bigint,uuid)'::REGPROCEDURE,
      'platform_private.guard_catalog_preparation_insert()'::REGPROCEDURE,
      'platform_private.select_catalog_intake(uuid,uuid,uuid,text,uuid,bigint,uuid,boolean)'::REGPROCEDURE)
      AND (strpos(p.prosrc, $s$'IT', 'CZ', 'PL')$s$) > 0 OR strpos(p.prosrc, $s$'IT','CZ','PL')$s$) > 0)
      AND strpos(p.prosrc, $s$'CZ')$s$) = 0) <> 5
    OR (SELECT strpos(pg_get_constraintdef(c.oid), $s$'CZ'::text, 'PL'::text]$s$) FROM pg_catalog.pg_constraint c
      WHERE c.conrelid = 'platform.university_applications'::REGCLASS AND c.conname = 'university_applications_country_check') = 0
    OR (SELECT strpos(prosrc, $s$WHEN 'PL' THEN 'Польша'$s$) FROM pg_catalog.pg_proc
      WHERE oid = 'platform.decide_student_application_v1(uuid,bigint,text,text,uuid)'::REGPROCEDURE) = 0
  THEN
    RAISE EXCEPTION 'a399_replace_not_applied';
  END IF;
  FOR routine IN SELECT p.oid::REGPROCEDURE AS signature, p.proconfig FROM pg_catalog.pg_proc p
    WHERE p.oid IN ('platform_private.study_country_codes()'::REGPROCEDURE,
      'platform_private.website_enquiry_country_values()'::REGPROCEDURE,
      'platform_private.website_enquiry_legacy_country_values()'::REGPROCEDURE,
      'platform_private.study_country_from_text(text)'::REGPROCEDURE)
  LOOP
    IF routine.proconfig IS DISTINCT FROM ARRAY['search_path=""']
      OR has_function_privilege('anon', routine.signature, 'EXECUTE')
      OR has_function_privilege('authenticated', routine.signature, 'EXECUTE')
      OR has_function_privilege('service_role', routine.signature, 'EXECUTE')
    THEN
      RAISE EXCEPTION 'a399_posture_drift: %', routine.signature;
    END IF;
  END LOOP;
END
$a399_verify$;

NOTIFY pgrst, 'reload schema';
COMMIT;
