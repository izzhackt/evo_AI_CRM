-- Migration 446: «Получено за месяц» (445) относит оплату при продаже к месяцу ДАТЫ ПРОДАЖИ, а не к месяцу отчёта.
--
-- Правило владельца 11.12.2026 (миграция 427, «одно правило месяца»): продажа живёт в месяце своей даты продажи
-- (fields.signing_date) — так считают «Отчёт продаж» (read_sales_register_v5) и число продаж (staff_sales_count_v1). 445 брала
-- report_month, и на проде продажа, подписанная 03.11, попала в декабрь (+10 000 KGS). Продажа без даты в месяц не входит —
-- как и в «Отчёте продаж», где она лежит в срезе «без даты». Остальное как в 445: платежи дел по дате оплаты, у продажи и её дела
-- большая запись, каждая валюта отдельно, доступ — Admin или finance.read.full на всю организацию.
BEGIN;

DO $a446_guard$
BEGIN
  IF to_regprocedure('platform.reports_month_received_v1(uuid,integer,integer)') IS NULL
    OR to_regprocedure('platform_private.sales_register_case_links(uuid)') IS NULL THEN
    RAISE EXCEPTION 'a446_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
  IF obj_description('platform.reports_month_received_v1(uuid,integer,integer)'::regprocedure, 'pg_proc') LIKE 'Migration 446:%' THEN
    RAISE EXCEPTION 'a446_already_applied' USING ERRCODE = '55000';
  END IF;
END
$a446_guard$;

CREATE OR REPLACE FUNCTION platform.reports_month_received_v1(p_organization_id UUID, p_year INTEGER, p_month INTEGER)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor RECORD;
  v_month DATE;
  v_starts TIMESTAMPTZ;
  v_ends TIMESTAMPTZ;
  v_totals JSONB;
BEGIN
  SELECT a.organization_id, a.membership_id, a.platform_role INTO v_actor
  FROM platform.current_actor_authority() a
  WHERE p_organization_id IS NOT NULL AND a.organization_id = p_organization_id
    AND a.membership_id IS NOT NULL AND a.platform_role IS DISTINCT FROM 'student'
  LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'month_received_forbidden' USING ERRCODE = '42501';
  END IF;
  IF v_actor.platform_role IS DISTINCT FROM 'admin'::platform.business_role
    AND NOT platform_private.report_link_finance_org_access(v_actor.organization_id, v_actor.membership_id)
  THEN
    RAISE EXCEPTION 'month_received_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_year IS NULL OR p_year NOT BETWEEN 2000 AND 2100 OR p_month IS NULL OR p_month NOT BETWEEN 1 AND 12 THEN
    RAISE EXCEPTION 'month_received_invalid' USING ERRCODE = '22023';
  END IF;
  v_month := make_date(p_year, p_month, 1);
  v_starts := v_month::TIMESTAMP AT TIME ZONE 'Asia/Bishkek';
  v_ends := (v_month + INTERVAL '1 month')::TIMESTAMP AT TIME ZONE 'Asia/Bishkek';

  WITH links AS MATERIALIZED (
    SELECT l.sale_id, l.case_id FROM platform_private.sales_register_case_links(p_organization_id) l
  ), case_month AS (
    SELECT e.student_case_id AS case_id, e.currency, sum(e.amount_minor)::BIGINT AS amount
    FROM platform.payment_events e
    WHERE e.organization_id = p_organization_id AND e.event_type = 'payment'
      AND e.occurred_at >= v_starts AND e.occurred_at < v_ends
    GROUP BY 1, 2
  ), sale_month AS (
    SELECT r.id AS sale_id, l.case_id, r.fields->>'paid_currency' AS currency,
      CASE WHEN r.fields->>'paid_minor' ~ '^[0-9]{1,15}$' THEN (r.fields->>'paid_minor')::BIGINT END AS amount
    FROM platform_private.sales_register r
    JOIN links l ON l.sale_id = r.id
    WHERE r.organization_id = p_organization_id AND NOT r.archived
      AND CASE WHEN r.fields->>'signing_date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN (r.fields->>'signing_date')::DATE END >= v_month
      AND CASE WHEN r.fields->>'signing_date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN (r.fields->>'signing_date')::DATE END < (v_month + INTERVAL '1 month')::DATE
      AND coalesce(r.fields->>'paid_currency', '') ~ '^[A-Z]{3}$'
      AND CASE WHEN coalesce(r.fields->>'paid_minor', '') ~ '^[0-9]{1,15}$' THEN (r.fields->>'paid_minor')::BIGINT END > 0
  ), sale_case AS (
    SELECT s.case_id, s.currency, max(s.amount) AS amount FROM sale_month s WHERE s.case_id IS NOT NULL GROUP BY 1, 2
  ), students AS (
    SELECT coalesce(c.case_id, sc.case_id) AS student, coalesce(c.currency, sc.currency) AS currency,
      greatest(coalesce(c.amount, 0), coalesce(sc.amount, 0)) AS amount
    FROM case_month c FULL JOIN sale_case sc ON sc.case_id = c.case_id AND sc.currency = c.currency
    UNION ALL
    SELECT s.sale_id, s.currency, s.amount FROM sale_month s WHERE s.case_id IS NULL
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('currency', t.currency, 'received_minor', t.amount::TEXT,
      'student_count', t.students) ORDER BY t.currency), '[]'::JSONB)
  INTO v_totals
  FROM (SELECT currency, sum(amount)::BIGINT AS amount, count(DISTINCT student) AS students
        FROM students WHERE amount > 0 GROUP BY currency) t;

  RETURN jsonb_build_object('schema_version', 1, 'organization_id', p_organization_id, 'year', p_year, 'month', p_month,
    'totals', v_totals);
END
$$;
REVOKE ALL ON FUNCTION platform.reports_month_received_v1(UUID, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION platform.reports_month_received_v1(UUID, INTEGER, INTEGER) TO authenticated;
COMMENT ON FUNCTION platform.reports_month_received_v1(UUID, INTEGER, INTEGER) IS
  'Migration 446: money received from students in a calendar month (Asia/Bishkek) per currency, never converted or added across currencies: case payments dated in the month and the sales report payment at sale for sales whose sale date (fields.signing_date) is in the month, as the sales report counts them (427); undated sales are in no month. A sale and its case (platform_private.sales_register_case_links) count once per currency as the larger of the two records; a sale without a case counts on its own. Read only. Admin or finance.read.full over the WHOLE organization; others 42501.';

COMMIT;
