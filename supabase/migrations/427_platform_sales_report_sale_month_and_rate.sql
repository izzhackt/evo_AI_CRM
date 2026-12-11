-- ============================================================
-- 427_platform_sales_report_sale_month_and_rate.sql
--
-- «Отчёт продаж» (владелец 11.12.2026: «fix both» + «Курс EVO в отчёте»).
--
--  a) Одно правило месяца. Число «Продажи» (staff_sales_count_v1, 247) уже считает по дате продажи, а список,
--     суммы и «Продажи по менеджерам» шли по месяцу отчёта: 18 продаж сверху и 17 в итоге таблицы. Теперь
--     read_sales_register_v5 выбирает рабочие (не архивные) записи по дате продажи. Запись без даты продажи
--     в месяц не входит: её показывает срез 'undated' (по месяцу отчёта, как раньше). Архив по-прежнему по
--     месяцу отчёта, если даты нет (иначе архивная запись без даты не нашлась бы нигде). Срезы
--     'other_sale_date' и 'filed_elsewhere' не меняются (интерфейс их больше не показывает). Порядок списка —
--     по дате продажи, новые первыми. Тело заменяется на месте (шаблон 310): ровно ожидаемые куски, иначе
--     миграция останавливается, ничего не меняя.
--  b) Курс EVO. Продажи в KGS по договору в USD/EUR не давали долга («остаток не считается»). Таблица
--     platform_private.sales_fx_rates хранит один курс на валюту («1 USD = 87,5 KGS»), задаёт его тот, кто
--     задаёт план (sales.register.target.manage), читает всякий, кто читает отчёт. Пересчёт делает экран:
--     «Оплачено в валюте договора», введённое менеджером, главнее курса; база сумм не пересчитывает.
--     platform.staff_sales_fx_rates_v1(org) -> [{currency, kgs_per_unit, updated_at}],
--     platform.staff_set_sales_fx_rate_v1(org, currency, kgs_per_unit) — строго: USD или EUR, 0 < курс <= 100000,
--     не больше 4 знаков после запятой; иначе sales_fx_rate_invalid 22023. Журнал — audit_events без сумм записей.
--
-- Forward-only: повтор — a427_already_applied.
-- ============================================================

BEGIN;

DO $a427_guard$
BEGIN
  IF to_regclass('platform_private.sales_fx_rates') IS NOT NULL THEN
    RAISE EXCEPTION 'a427_already_applied' USING ERRCODE = '55000';
  END IF;
END
$a427_guard$;

-- ---------------------------------------------------------------------------
-- a) read_sales_register_v5: рабочие записи — по дате продажи
-- ---------------------------------------------------------------------------
CREATE FUNCTION pg_temp.a427_replace(p_signature TEXT, p_old TEXT, p_new TEXT, p_count INTEGER)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE body TEXT; matches INTEGER;
BEGIN
  body := pg_get_functiondef(to_regprocedure(p_signature));
  matches := (length(body) - length(replace(body, p_old, ''))) / length(p_old);
  IF body IS NULL OR matches IS DISTINCT FROM p_count THEN
    RAISE EXCEPTION 'a427_replace_drift: % expected %, found %', p_signature, p_count, matches;
  END IF;
  EXECUTE replace(body, p_old, p_new);
END $$;

SELECT pg_temp.a427_replace('platform.read_sales_register_v5(uuid,integer,integer,integer,uuid,boolean,text,text,boolean,text,text)',
$a427_o1$     ELSE r.report_month BETWEEN first_month AND last_month END
$a427_o1$,
$a427_n1$     WHEN p_sale_slice IS NOT NULL THEN r.report_month BETWEEN first_month AND last_month
     WHEN p_archived
       THEN coalesce(date_trunc('month', NULLIF(r.fields->>'signing_date','')::DATE)::DATE, r.report_month) BETWEEN first_month AND last_month
     -- 427: рабочие записи периода — по дате продажи, как число «Продажи»; без даты — только срез 'undated'.
     ELSE NULLIF(r.fields->>'signing_date','')::DATE BETWEEN first_month AND period_end END
$a427_n1$,
1);
SELECT pg_temp.a427_replace('platform.read_sales_register_v5(uuid,integer,integer,integer,uuid,boolean,text,text,boolean,text,text)',
$a427_o2$ORDER BY page.report_month DESC,page.id) FROM
      (SELECT * FROM filtered ORDER BY report_month DESC,id LIMIT 50 OFFSET p_offset) page)$a427_o2$,
$a427_n2$ORDER BY coalesce(NULLIF(page.fields->>'signing_date','')::DATE, page.report_month) DESC,page.id) FROM
      (SELECT * FROM filtered ORDER BY coalesce(NULLIF(fields->>'signing_date','')::DATE, report_month) DESC,id LIMIT 50 OFFSET p_offset) page)$a427_n2$,
1);

-- ---------------------------------------------------------------------------
-- b) Курс EVO
-- ---------------------------------------------------------------------------
CREATE TABLE platform_private.sales_fx_rates (
  organization_id UUID NOT NULL REFERENCES platform.organizations(id),
  currency TEXT NOT NULL CHECK (currency IN ('USD', 'EUR')),
  kgs_per_unit NUMERIC(12, 4) NOT NULL CHECK (kgs_per_unit > 0 AND kgs_per_unit <= 100000),
  updated_by_membership_id UUID NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (organization_id, currency),
  FOREIGN KEY (organization_id, updated_by_membership_id)
    REFERENCES platform.organization_memberships(organization_id, id)
);
ALTER TABLE platform_private.sales_fx_rates ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.sales_fx_rates FORCE ROW LEVEL SECURITY;
REVOKE ALL ON platform_private.sales_fx_rates FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;

CREATE FUNCTION platform_private.sales_fx_rates_payload(p_organization_id UUID)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('currency', f.currency, 'kgs_per_unit', f.kgs_per_unit::TEXT,
    'updated_at', f.updated_at) ORDER BY f.currency), '[]'::JSONB)
  FROM platform_private.sales_fx_rates f WHERE f.organization_id = p_organization_id
$$;

CREATE FUNCTION platform.staff_sales_fx_rates_v1(p_organization_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor RECORD;
BEGIN
  SELECT * INTO actor FROM platform_private.sales_register_actor(p_organization_id);
  IF NOT platform_private.staff_has_permission(p_organization_id, actor.membership_id, 'sales.register.read') THEN
    RAISE EXCEPTION 'sales_register_forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN platform_private.sales_fx_rates_payload(p_organization_id);
END $$;

CREATE FUNCTION platform.staff_set_sales_fx_rate_v1(p_organization_id UUID, p_currency TEXT, p_kgs_per_unit NUMERIC)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor RECORD; before_rate NUMERIC;
BEGIN
  SELECT * INTO actor FROM platform_private.sales_register_actor(p_organization_id);
  IF NOT platform_private.staff_can_access(p_organization_id, actor.membership_id,
      'sales.register.target.manage', 'organization', p_organization_id) THEN
    RAISE EXCEPTION 'sales_register_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_currency IS NULL OR p_currency NOT IN ('USD', 'EUR') OR p_kgs_per_unit IS NULL
    OR p_kgs_per_unit <= 0 OR p_kgs_per_unit > 100000 OR p_kgs_per_unit <> round(p_kgs_per_unit, 4) THEN
    RAISE EXCEPTION 'sales_fx_rate_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT f.kgs_per_unit INTO before_rate FROM platform_private.sales_fx_rates f
    WHERE f.organization_id = p_organization_id AND f.currency = p_currency FOR UPDATE;
  INSERT INTO platform_private.sales_fx_rates (organization_id, currency, kgs_per_unit, updated_by_membership_id)
  VALUES (p_organization_id, p_currency, p_kgs_per_unit, actor.membership_id)
  ON CONFLICT (organization_id, currency) DO UPDATE
    SET kgs_per_unit = EXCLUDED.kgs_per_unit, updated_by_membership_id = EXCLUDED.updated_by_membership_id,
      updated_at = clock_timestamp();
  INSERT INTO platform.audit_events (organization_id, actor_kind, actor_profile_id, actor_principal, actor_membership_id,
    action, resource_type, resource_id, before_state, after_state, reason, request_id)
  VALUES (p_organization_id, 'user', actor.profile_id, 'service:sales-fx-rate', actor.membership_id, 'sales.register.rate',
    'organization', p_organization_id,
    CASE WHEN before_rate IS NULL THEN NULL ELSE jsonb_build_object('currency', p_currency, 'kgs_per_unit', before_rate::TEXT) END,
    jsonb_build_object('currency', p_currency, 'kgs_per_unit', p_kgs_per_unit::TEXT), 'Курс EVO в отчёте продаж', gen_random_uuid());
  RETURN platform_private.sales_fx_rates_payload(p_organization_id);
END $$;

REVOKE ALL ON FUNCTION platform_private.sales_fx_rates_payload(UUID), platform.staff_sales_fx_rates_v1(UUID),
  platform.staff_set_sales_fx_rate_v1(UUID, TEXT, NUMERIC) FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION platform.staff_sales_fx_rates_v1(UUID), platform.staff_set_sales_fx_rate_v1(UUID, TEXT, NUMERIC)
  TO authenticated;

COMMIT;
