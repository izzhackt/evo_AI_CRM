-- ============================================================
-- 520_platform_catalog_bishkek_dates.sql
--
-- Проверка CRM 30.12.2026, №73: с 00:00 до 06:00 по Бишкеку «сегодня» каталога вузов было вчерашним днём — база брала
-- current_date, то есть день по UTC. Сегодняшний курс, цену или дату проверки факта о городе нельзя было сохранить,
-- подтверждение агентства получало вчерашнюю дату, а возраст курса (ageDays) был на день меньше.
--
-- Теперь «сегодня» каталога — день по Бишкеку (platform_private.company_facts_today(), 381):
--  - catalog_cost_input: дата проверки цены не позже сегодняшней;
--  - staff_catalog_city_upsert_v1: дата проверки факта о городе не позже сегодняшней;
--  - staff_catalog_cost_confirm_v1: подтверждение датируется сегодняшним днём;
--  - staff_catalog_cost_import_v1: дата подтверждения из файла не позже сегодняшней;
--  - staff_catalog_fx_rate_set_v1: дата курса не позже сегодняшней;
--  - catalog_geography_staff_json: ageDays курса считается от сегодняшнего дня.
--
-- Принимаемые даты только расширяются (день по UTC никогда не позже дня по Бишкеку), поэтому миграцию применяют ДО
-- выпуска приложения: выпущенное приложение присылает день по UTC и продолжает работать.
--
-- Тела прежних функций правятся по фрагментам с проверкой md5; подписи, права и владельцы не меняются.
-- Forward-only: повтор отказывает catalog_bishkek_dates_already_applied.
-- ============================================================

BEGIN;

DO $catalog_bishkek_dates_guard$
DECLARE
  anchor RECORD;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p
    WHERE p.oid = to_regprocedure('platform_private.catalog_cost_input(uuid,uuid,jsonb)')
      AND pg_catalog.strpos(p.prosrc, 'company_facts_today') > 0) THEN
    RAISE EXCEPTION 'catalog_bishkek_dates_already_applied' USING ERRCODE = '55000';
  END IF;
  FOR anchor IN SELECT * FROM (VALUES
    ('platform_private.company_facts_today()', '34a071d12d5dee418e9a401181f731ea'),
    ('platform_private.catalog_cost_input(uuid,uuid,jsonb)', 'f8cde71aeffed86f8d88a2793f2c529e'),
    ('platform.staff_catalog_city_upsert_v1(uuid,jsonb,bigint,uuid)', '0d8981fe1044bc6854ab0c3b37345fe2'),
    ('platform.staff_catalog_cost_confirm_v1(uuid,uuid,bigint,text,uuid)', '7ebe63d597da4e604f62cc71d10d5307'),
    ('platform.staff_catalog_cost_import_v1(uuid,jsonb,uuid,uuid)', '60ef0668ff186528721bc5417631d75c'),
    ('platform.staff_catalog_fx_rate_set_v1(uuid,text,date,numeric,text,text,uuid,uuid)', '6b2d7a08107efe54204a4c263fda698d'),
    ('platform_private.catalog_geography_staff_json(uuid,uuid)', '25557eb08682ae7a0397da32e0e2bfef')
  ) AS anchors(signature, body_md5)
  LOOP
    IF (SELECT pg_catalog.md5(p.prosrc) FROM pg_catalog.pg_proc AS p WHERE p.oid = to_regprocedure(anchor.signature))
      IS DISTINCT FROM anchor.body_md5 THEN
      RAISE EXCEPTION 'catalog_bishkek_dates_anchor_drift: %', anchor.signature USING ERRCODE = '55000';
    END IF;
  END LOOP;
END
$catalog_bishkek_dates_guard$;

-- Якорь обязан встретиться ровно один раз.
CREATE FUNCTION pg_temp.bishkek_replace(p_signature TEXT, p_old TEXT, p_new TEXT)
RETURNS VOID
LANGUAGE plpgsql
AS $$
DECLARE
  body TEXT := pg_catalog.pg_get_functiondef(p_signature::REGPROCEDURE);
BEGIN
  IF pg_catalog.length(body) - pg_catalog.length(pg_catalog.replace(body, p_old, '')) <> pg_catalog.length(p_old) THEN
    RAISE EXCEPTION 'catalog_bishkek_dates_replace_drift: %', p_signature USING ERRCODE = '55000';
  END IF;
  EXECUTE pg_catalog.replace(body, p_old, p_new);
END
$$;

SELECT pg_temp.bishkek_replace('platform_private.catalog_cost_input(uuid,uuid,jsonb)',
  'c.verified_on > current_date', 'c.verified_on > platform_private.company_facts_today()');
SELECT pg_temp.bishkek_replace('platform.staff_catalog_city_upsert_v1(uuid,jsonb,bigint,uuid)',
  'v_verified > current_date', 'v_verified > platform_private.company_facts_today()');
SELECT pg_temp.bishkek_replace('platform.staff_catalog_cost_confirm_v1(uuid,uuid,bigint,text,uuid)',
  'confirmed_on = current_date', 'confirmed_on = platform_private.company_facts_today()');
SELECT pg_temp.bishkek_replace('platform.staff_catalog_cost_import_v1(uuid,jsonb,uuid,uuid)',
  'v_confirmed_on > current_date', 'v_confirmed_on > platform_private.company_facts_today()');
SELECT pg_temp.bishkek_replace('platform.staff_catalog_fx_rate_set_v1(uuid,text,date,numeric,text,text,uuid,uuid)',
  'p_as_of > current_date', 'p_as_of > platform_private.company_facts_today()');
-- Подзапрос: день читается один раз на запрос, а не на каждый курс (364).
SELECT pg_temp.bishkek_replace('platform_private.catalog_geography_staff_json(uuid,uuid)',
  'current_date - r.as_of', '(SELECT platform_private.company_facts_today()) - r.as_of');

COMMIT;
