-- 452: Австрия и Германия входят в единый список стран продукта (просьба руководителя в чате 17.12.2026, пересказ: в Европе
-- пока работаем только с Италией, Чехией, Польшей, Австрией и Германией). Страны продукта теперь CN, MY, AE, TR, IT, CZ, PL,
-- AT, DE в этом порядке; источник для веба, CRM и приложения - src/lib/study-countries.json, здесь его коды и значения формы
-- сайта. Обе страны входят в направление сотрудников EUROPE: `student_application_direction` (177) и приёмник заявок сайта
-- (240/263: `austria`, `germany` -> `EU`) уже так делали, их тела не меняются. Шаблон - миграция 399 (Польша).
--
--  a) platform_private.study_country_codes(): AT восьмой, DE девятой.
--  b) Форма сайта: website_enquiry_country_values() получает «Austria» и «Germany» перед «Undecided», из
--     website_enquiry_legacy_country_values() они уходят. Приёмник принимает объединение обоих наборов, поэтому принимает то
--     же самое, что до 452; он не меняется и не сужается.
--  c) platform.study_countries: строки AT и DE, названия RU/KY/EN как в файле. Фото и описание пусты (как у Польши в 399).
--  d) study_country_from_text: austria, австрия, österreich, osterreich, republic of austria -> AT; germany, германия,
--     deutschland, federal republic of germany -> DE.
--  e) Всё, что держало семь стран литералом (как в 399, каждый фрагмент обязан встретиться ровно столько раз, сколько
--     ожидается): заявки в вуз (три команды) и CHECK university_applications_country_check, подготовка каталога
--     (guard_catalog_preparation_insert, select_catalog_intake), перенос стран анкеты в карточку при одобрении
--     (decide_student_application_v1).
-- Каталог не меняется. Forward-only: повтор отказывает a452_already_applied.
BEGIN;

DO $a452_pre$
BEGIN
  IF to_regprocedure('platform_private.study_country_codes()') IS NULL
    OR to_regclass('platform.study_countries') IS NULL THEN
    RAISE EXCEPTION 'a452_requires_399';
  END IF;
  IF 'AT' = ANY (platform_private.study_country_codes()) OR 'DE' = ANY (platform_private.study_country_codes()) THEN
    RAISE EXCEPTION 'a452_already_applied' USING ERRCODE = '55000';
  END IF;
  IF platform_private.study_country_codes() IS DISTINCT FROM ARRAY['CN', 'MY', 'AE', 'TR', 'IT', 'CZ', 'PL']::TEXT[] THEN
    RAISE EXCEPTION 'a452_replace_drift: study_country_codes is not the seven countries of 399';
  END IF;
END
$a452_pre$;

CREATE FUNCTION pg_temp.a452_replace(p_signature TEXT, p_old TEXT, p_new TEXT, p_count INTEGER)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE body TEXT; matches INTEGER;
BEGIN
  body := pg_get_functiondef(to_regprocedure(p_signature));
  matches := (length(body) - length(replace(body, p_old, ''))) / length(p_old);
  IF body IS NULL OR matches IS DISTINCT FROM p_count THEN
    RAISE EXCEPTION 'a452_replace_drift: % expected %, found %', p_signature, p_count, matches USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(body, p_old, p_new);
END $$;

-- ---------------------------------------------------------------------------
-- a) + b) Список стран и значения формы сайта (тот же вид, владелец и права, что у 282)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION platform_private.study_country_codes()
RETURNS TEXT[] LANGUAGE SQL IMMUTABLE PARALLEL SAFE SET search_path = '' AS $$
  SELECT ARRAY['CN', 'MY', 'AE', 'TR', 'IT', 'CZ', 'PL', 'AT', 'DE']::TEXT[]
$$;

CREATE OR REPLACE FUNCTION platform_private.website_enquiry_country_values()
RETURNS TEXT[] LANGUAGE SQL IMMUTABLE PARALLEL SAFE SET search_path = '' AS $$
  SELECT ARRAY['China', 'Malaysia', 'United Arab Emirates', 'Turkey', 'Italy', 'Czechia', 'Poland', 'Austria', 'Germany', 'Undecided']::TEXT[]
$$;

CREATE OR REPLACE FUNCTION platform_private.website_enquiry_legacy_country_values()
RETURNS TEXT[] LANGUAGE SQL IMMUTABLE PARALLEL SAFE SET search_path = '' AS $$
  SELECT ARRAY['Europe', 'United Kingdom', 'Netherlands', 'France', 'Cyprus']::TEXT[]
$$;

-- ---------------------------------------------------------------------------
-- c) Карточка страны
-- ---------------------------------------------------------------------------
INSERT INTO platform.study_countries (country_code, sort_order, name_ru, name_ky, name_en)
VALUES ('AT', 8, 'Австрия', 'Австрия', 'Austria'), ('DE', 9, 'Германия', 'Германия', 'Germany');

-- ---------------------------------------------------------------------------
-- d) Страна по свободному тексту
-- ---------------------------------------------------------------------------
SELECT pg_temp.a452_replace('platform_private.study_country_from_text(text)',
  $old$WHEN 'republic of poland' THEN 'PL'$old$,
  $new$WHEN 'republic of poland' THEN 'PL'
      WHEN 'austria' THEN 'AT' WHEN 'австрия' THEN 'AT' WHEN 'österreich' THEN 'AT' WHEN 'osterreich' THEN 'AT'
      WHEN 'republic of austria' THEN 'AT'
      WHEN 'germany' THEN 'DE' WHEN 'германия' THEN 'DE' WHEN 'deutschland' THEN 'DE'
      WHEN 'federal republic of germany' THEN 'DE'$new$, 1);

-- ---------------------------------------------------------------------------
-- e) Литералы из семи стран
-- ---------------------------------------------------------------------------
SELECT pg_temp.a452_replace(s.signature, $old$'IT', 'CZ', 'PL')$old$, $new$'IT', 'CZ', 'PL', 'AT', 'DE')$new$, 1)
FROM (VALUES
  ('private.platform_create_university_application(uuid,uuid,text,text,platform.application_status,text,text,boolean,date,text,text,bigint,uuid)'),
  ('private.platform_create_catalog_university_application(uuid,uuid,uuid,text,platform.application_status,text,text,boolean,date,text,text,bigint,uuid)'),
  ('private.platform_update_university_application_details(uuid,uuid,boolean,date,text,text,bigint,uuid)')) AS s(signature);

SELECT pg_temp.a452_replace(s.signature, $old$'IT','CZ','PL')$old$, $new$'IT','CZ','PL','AT','DE')$new$, 1)
FROM (VALUES
  ('platform_private.guard_catalog_preparation_insert()'),
  ('platform_private.select_catalog_intake(uuid,uuid,uuid,text,uuid,bigint,uuid,boolean)')) AS s(signature);

SELECT pg_temp.a452_replace('platform.decide_student_application_v1(uuid,bigint,text,text,uuid)',
  $old$WHEN 'PL' THEN 'Польша' END$old$, $new$WHEN 'PL' THEN 'Польша' WHEN 'AT' THEN 'Австрия' WHEN 'DE' THEN 'Германия' END$new$, 2);

DO $a452_constraint$
DECLARE definition TEXT;
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO definition FROM pg_constraint c
  WHERE c.conrelid = 'platform.university_applications'::REGCLASS AND c.conname = 'university_applications_country_check';
  IF definition IS NULL OR (length(definition) - length(replace(definition, $old$'PL'::text]$old$, ''))) / length($old$'PL'::text]$old$) <> 1 THEN
    RAISE EXCEPTION 'a452_replace_drift: university_applications_country_check' USING ERRCODE = '55000';
  END IF;
  ALTER TABLE platform.university_applications DROP CONSTRAINT university_applications_country_check;
  EXECUTE 'ALTER TABLE platform.university_applications ADD CONSTRAINT university_applications_country_check '
    || replace(definition, $old$'PL'::text]$old$, $new$'PL'::text, 'AT'::text, 'DE'::text]$new$);
END
$a452_constraint$;

COMMENT ON FUNCTION platform_private.study_country_codes() IS
  'Страны продукта (282, решение владельца 16.10.2026; Польша возвращена в 399, 04.12.2026; Австрия и Германия - 452, 17.12.2026) в порядке продукта; тот же список, что src/lib/study-countries.json.';
COMMENT ON COLUMN platform.university_applications.country IS
  'Nullable destination country of this exact application; limited to the product allowlist CN, MY, AE, TR, IT, CZ, PL, AT and DE.';
COMMENT ON FUNCTION platform.set_student_country_choice_v1(TEXT, UUID) IS
  'Сохранить свой выбор страны (284, 399, 452): CN, MY, AE, TR, IT, CZ, PL, AT, DE или UNDECIDED; идемпотентно по request_id.';

-- ---------------------------------------------------------------------------
-- Проверка: новые тела на месте, права и search_path прежние, связанные списки согласованы.
-- ---------------------------------------------------------------------------
DO $a452_verify$
DECLARE routine RECORD;
BEGIN
  IF platform_private.study_country_codes() IS DISTINCT FROM ARRAY['CN', 'MY', 'AE', 'TR', 'IT', 'CZ', 'PL', 'AT', 'DE']::TEXT[]
    OR platform_private.website_enquiry_country_values()
      IS DISTINCT FROM ARRAY['China', 'Malaysia', 'United Arab Emirates', 'Turkey', 'Italy', 'Czechia', 'Poland', 'Austria', 'Germany', 'Undecided']::TEXT[]
    OR platform_private.website_enquiry_country_values() && platform_private.website_enquiry_legacy_country_values()
    OR cardinality(platform_private.website_enquiry_legacy_country_values()) <> 5
    OR (SELECT array_agg(country_code ORDER BY sort_order) FROM platform.study_countries)
      IS DISTINCT FROM platform_private.study_country_codes()
    OR platform_private.study_country_from_text(' АВСТРИЯ ') IS DISTINCT FROM 'AT'
    OR platform_private.study_country_from_text('Austria') IS DISTINCT FROM 'AT'
    OR platform_private.study_country_from_text('at') IS DISTINCT FROM 'AT'
    OR platform_private.study_country_from_text('Германия') IS DISTINCT FROM 'DE'
    OR platform_private.study_country_from_text('Deutschland') IS DISTINCT FROM 'DE'
    OR platform_private.study_country_from_text('de') IS DISTINCT FROM 'DE'
    OR platform_private.study_country_from_text('Poland') IS DISTINCT FROM 'PL'
    OR (SELECT count(*) FROM pg_catalog.pg_proc p WHERE p.oid IN (
      'private.platform_create_university_application(uuid,uuid,text,text,platform.application_status,text,text,boolean,date,text,text,bigint,uuid)'::REGPROCEDURE,
      'private.platform_create_catalog_university_application(uuid,uuid,uuid,text,platform.application_status,text,text,boolean,date,text,text,bigint,uuid)'::REGPROCEDURE,
      'private.platform_update_university_application_details(uuid,uuid,boolean,date,text,text,bigint,uuid)'::REGPROCEDURE,
      'platform_private.guard_catalog_preparation_insert()'::REGPROCEDURE,
      'platform_private.select_catalog_intake(uuid,uuid,uuid,text,uuid,bigint,uuid,boolean)'::REGPROCEDURE)
      AND (strpos(p.prosrc, $s$'IT', 'CZ', 'PL', 'AT', 'DE')$s$) > 0 OR strpos(p.prosrc, $s$'IT','CZ','PL','AT','DE')$s$) > 0)
      AND strpos(p.prosrc, $s$'PL')$s$) = 0) <> 5
    OR (SELECT strpos(pg_get_constraintdef(c.oid), $s$'PL'::text, 'AT'::text, 'DE'::text]$s$) FROM pg_catalog.pg_constraint c
      WHERE c.conrelid = 'platform.university_applications'::REGCLASS AND c.conname = 'university_applications_country_check') = 0
    OR (SELECT strpos(prosrc, $s$WHEN 'DE' THEN 'Германия'$s$) FROM pg_catalog.pg_proc
      WHERE oid = 'platform.decide_student_application_v1(uuid,bigint,text,text,uuid)'::REGPROCEDURE) = 0
  THEN
    RAISE EXCEPTION 'a452_replace_not_applied';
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
      RAISE EXCEPTION 'a452_posture_drift: %', routine.signature;
    END IF;
  END LOOP;
END
$a452_verify$;

NOTIFY pgrst, 'reload schema';
COMMIT;
