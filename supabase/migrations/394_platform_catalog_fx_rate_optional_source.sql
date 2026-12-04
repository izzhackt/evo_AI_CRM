-- 394: «Курсы валют»: источник курса необязателен (решение владельца 04.12.2026).
--
-- Зачем. Владелец: «Источник курса» и «Адрес источника» в форме «Внести курс» должны быть необязательными.
-- Адрес уже необязателен (283: source_url NULL допускается); название источника было NOT NULL и проверялось RPC.
--
-- Что делает:
--   1. platform.catalog_fx_rates.source_name: NULL допускается; заданное название по-прежнему проходит
--      catalog_text_ok(…, 200) (то же правило текста, что у веба). Пустая строка не равна «нет источника»: её
--      отклоняет та же проверка, «нет источника» = NULL;
--   2. platform.staff_catalog_fx_rate_set_v1: та же подпись и те же права (CREATE OR REPLACE сохраняет гранты);
--      p_source_name может быть NULL, заданное значение проверяется как раньше; адрес — как раньше
--      (NULL или catalog_url_ok). Отпечаток повтора по request_id включает sourceName: null;
--   3. platform_private.catalog_student_costs: курс без источника уходит студенту с sourceName 'EVO' (курс внесла
--      EVO). Уже выпущенные приложения требуют строку в sourceName: при null они отбросили бы курс, и суммы
--      потеряли бы ориентир в USD. Расчёт ориентира в USD не меняется.
--
-- Валюты: таблица и RPC уже принимают любой код ISO 4217 из трёх букв, кроме USD, поэтому KGS («1 USD = x KGS»)
-- схемы не требует; список валют формы — в src/lib/catalog-geography.ts (FX_RATE_CURRENCIES). Ориентир в USD у
-- студентов считается только для валют опубликованных строк стоимости, курс KGS без строк в KGS студентам не виден.

BEGIN;

ALTER TABLE platform.catalog_fx_rates ALTER COLUMN source_name DROP NOT NULL;
ALTER TABLE platform.catalog_fx_rates DROP CONSTRAINT catalog_fx_rates_source_name_check;
ALTER TABLE platform.catalog_fx_rates ADD CONSTRAINT catalog_fx_rates_source_name_check
  CHECK (source_name IS NULL OR platform_private.catalog_text_ok(source_name, 200));

-- Курс валюты «1 USD = p_units_per_usd <валюта>» на дату; повтор той же даты исправляет курс.
-- Источник необязателен (394): NULL или текст каталога до 200 знаков.
CREATE OR REPLACE FUNCTION platform.staff_catalog_fx_rate_set_v1(p_organization_id UUID, p_currency TEXT, p_as_of DATE,
  p_units_per_usd NUMERIC, p_source_name TEXT, p_source_url TEXT, p_request_id UUID, p_actor_membership_id UUID DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor RECORD; digest TEXT; replay JSONB; receipt JSONB;
BEGIN
  SELECT * INTO actor FROM platform_private.catalog_geo_actor(p_organization_id, FALSE, p_actor_membership_id);
  IF COALESCE(p_currency, '') !~ '^[A-Z]{3}$' OR p_currency = 'USD'
    OR p_as_of IS NULL OR p_as_of < DATE '2000-01-01' OR p_as_of > current_date
    OR p_units_per_usd IS NULL OR p_units_per_usd <= 0 OR p_units_per_usd >= 1000000000
    OR (p_source_name IS NOT NULL AND NOT platform_private.catalog_text_ok(p_source_name, 200))
    OR (p_source_url IS NOT NULL AND NOT platform_private.catalog_url_ok(p_source_url)) THEN
    RAISE EXCEPTION 'catalog_fx_rate_invalid' USING ERRCODE = '22023';
  END IF;
  digest := platform_private.bw5_input_sha256(jsonb_build_object('currency', p_currency, 'asOf', p_as_of,
    'unitsPerUsd', p_units_per_usd, 'sourceName', p_source_name, 'sourceUrl', p_source_url));
  replay := platform_private.catalog_geo_replay(p_organization_id, p_request_id, actor.membership_id, 'fx_rate_set', digest);
  IF replay IS NOT NULL THEN RETURN replay; END IF;
  INSERT INTO platform.catalog_fx_rates (organization_id, currency, as_of, units_per_usd, source_name, source_url,
    set_by_membership_id, request_id)
  VALUES (p_organization_id, p_currency, p_as_of, p_units_per_usd, p_source_name, p_source_url, actor.membership_id, p_request_id)
  ON CONFLICT (organization_id, currency, as_of) DO UPDATE SET units_per_usd = EXCLUDED.units_per_usd,
    source_name = EXCLUDED.source_name, source_url = EXCLUDED.source_url,
    set_by_membership_id = EXCLUDED.set_by_membership_id, set_at = clock_timestamp(), request_id = EXCLUDED.request_id;
  receipt := jsonb_build_object('requestId', p_request_id, 'currency', p_currency, 'asOf', p_as_of, 'unitsPerUsd', p_units_per_usd);
  RETURN platform_private.catalog_geo_record(p_organization_id, p_request_id, actor.membership_id, 'fx_rate_set', digest, receipt);
END
$$;

-- Опубликованная стоимость вуза с курсами или NULL («нет данных, нет блока»); курс без источника — 'EVO' (394).
CREATE OR REPLACE FUNCTION platform_private.catalog_student_costs(p_organization_id UUID, p_institution_id UUID)
RETURNS JSONB LANGUAGE SQL STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH costs AS (
    SELECT c.* FROM platform.catalog_costs c
    WHERE c.organization_id = p_organization_id AND c.institution_id = p_institution_id AND c.status = 'published'
  ), rates AS (
    SELECT DISTINCT ON (r.currency) r.currency, r.as_of, r.units_per_usd, r.source_name
    FROM platform.catalog_fx_rates r
    WHERE r.organization_id = p_organization_id AND r.currency IN (SELECT currency FROM costs)
    ORDER BY r.currency, r.as_of DESC
  )
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM costs) THEN NULL ELSE jsonb_build_object(
    'rows', (
      SELECT jsonb_agg(jsonb_build_object(
        'id', c.id,
        'kind', c.cost_kind,
        'period', c.period,
        'studyLevel', c.study_level,
        'programId', c.program_id,
        'teachingLanguage', c.teaching_language,
        'currency', c.currency,
        'exponent', platform_private.catalog_currency_exponent(c.currency),
        'amountMinMinor', c.amount_min_minor,
        'amountMaxMinor', c.amount_max_minor,
        'usdApproxMin', platform_private.catalog_usd_approx(c.amount_min_minor, c.currency, r.units_per_usd),
        'usdApproxMax', platform_private.catalog_usd_approx(c.amount_max_minor, c.currency, r.units_per_usd),
        'academicYear', c.academic_year,
        'note', CASE WHEN c.note_ru IS NULL THEN NULL ELSE jsonb_build_object('ru', c.note_ru, 'ky', c.note_ky) END,
        'source', jsonb_build_object('kind', c.source_kind,
          'url', CASE WHEN c.source_kind = 'official' THEN c.source_url END),
        'verifiedOn', c.verified_on
      ) ORDER BY array_position(ARRAY['tuition', 'accommodation', 'application_fee', 'insurance', 'other'], c.cost_kind),
        array_position(ARRAY['language', 'foundation', 'diploma', 'bachelor', 'master', 'doctorate'], c.study_level) NULLS FIRST,
        c.program_id NULLS FIRST, c.teaching_language NULLS FIRST,
        array_position(ARRAY['year', 'semester', 'month', 'week', 'day', 'once', 'program'], c.period),
        c.amount_min_minor, c.id)
      FROM costs c LEFT JOIN rates r ON r.currency = c.currency),
    'fxRates', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('currency', r.currency, 'unitsPerUsd', r.units_per_usd,
        'asOf', r.as_of, 'sourceName', COALESCE(r.source_name, 'EVO')) ORDER BY r.currency)
      FROM rates r), '[]'::JSONB)
  ) END
$$;

COMMIT;
