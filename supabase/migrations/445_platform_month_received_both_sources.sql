-- Migration 445: «Получено за месяц» на вкладке «Главное» «Отчётов» — из дел и из «Отчёта продаж» вместе (владелец 14.12.2026:
-- «just do the — Карточка «Получено за месяц»… и делай»; правило 11.12 для долгов: «брать оплаты из отчёта продаж и из дело / оба же»).
--
-- Почему не прежняя сводка. platform.staff_monthly_payment_summary (156) отказывает всем, в том числе Admin: у
-- `finance.read.full` нет вида ресурса `organization`, и staff_can_access с ним отвечает FALSE (отмечено в 323). К тому же она
-- считает только платежи дел, а большая часть оплат записана лишь в «Отчёте продаж» (за ноябрь 2026 в делах 111 250 KGS, в
-- отчёте продаж 636 150 KGS). Прежнюю сводку не трогаем: её читает и «Отчёт продаж», и открывать её там владелец не просил.
--
-- Новое:
--   platform_private.sales_register_case_links(организация) -> TABLE(sale_id, case_id)
--     Рабочая (не архивная) продажа и её дело: по лиду, если у него одно дело (linked_lead_id, иначе lead_id), иначе по
--     единственному делу с теми же последними 9 цифрами телефона анкеты (студент и родители), иначе по единственному делу с тем
--     же полным именем (регистр и пробелы не важны). Не нашлось — case_id NULL. Те же правила, что у student_debts_v2 (436).
--   platform.reports_month_received_v1(организация, год, месяц) -> JSONB, STABLE, только чтение.
--     Деньги, полученные от студентов за календарный месяц (пояс Asia/Bishkek), по каждой валюте отдельно, без пересчёта:
--       * дело: платежи (payment, без возвратов) с датой оплаты в месяце;
--       * продажа: оплата при продаже (fields.paid_minor в fields.paid_currency) у продаж этого месяца отчёта (report_month);
--       * продажа и её дело — один студент: в каждой валюте берётся большее из двух записей, не сумма (путь 281/307 копирует
--         оплату продажи в дело, и в 139 из 186 случаев на проде она падает в тот же месяц);
--       * продажа без дела — сама по себе. Отозванная продажа тоже: деньги, если были, получены.
--     Ответ: schema_version 1, organization_id, year, month, totals [{currency, received_minor, student_count}] по алфавиту валют.
--     Читают Admin и держатель finance.read.full на ВСЮ организацию (platform_private.report_link_finance_org_access, как 436);
--     остальным 42501. Неверный год или месяц — 22023.
BEGIN;

DO $a445_guard$
BEGIN
  IF to_regprocedure('platform.student_debts_v2(uuid)') IS NULL OR to_regclass('platform_private.sales_register') IS NULL
    OR to_regclass('platform.payment_events') IS NULL OR to_regclass('platform.student_profile_fields') IS NULL
    OR to_regprocedure('platform_private.report_link_finance_org_access(uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'a445_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform.reports_month_received_v1(uuid,integer,integer)') IS NOT NULL
    OR to_regprocedure('platform_private.sales_register_case_links(uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'a445_already_applied' USING ERRCODE = '55000';
  END IF;
END
$a445_guard$;

CREATE FUNCTION platform_private.sales_register_case_links(p_organization_id UUID)
RETURNS TABLE(sale_id UUID, case_id UUID) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH sales AS (
    SELECT r.id AS sale_id, r.fields, (
        SELECT CASE WHEN count(*) = 1 THEN min(sc.id::TEXT)::UUID END FROM platform.student_cases sc
        WHERE sc.organization_id = r.organization_id AND sc.canonical_lead_id = coalesce(r.linked_lead_id, r.lead_id)) AS lead_case
    FROM platform_private.sales_register r
    WHERE r.organization_id = p_organization_id AND NOT r.archived
  ), case_phones AS (
    SELECT DISTINCT f.student_case_id AS case_id, right(regexp_replace(f.value, '[^0-9]', '', 'g'), 9) AS phone9
    FROM platform.student_profile_fields f
    WHERE f.organization_id = p_organization_id AND f.field_key LIKE '%mobile_phone' AND f.value IS NOT NULL
      AND length(regexp_replace(f.value, '[^0-9]', '', 'g')) >= 9
  )
  SELECT s.sale_id, coalesce(s.lead_case, (
      SELECT CASE WHEN count(DISTINCT cp.case_id) = 1 THEN min(cp.case_id::TEXT)::UUID END
      FROM case_phones cp
      WHERE length(regexp_replace(coalesce(s.fields->>'phone', ''), '[^0-9]', '', 'g')) >= 9
        AND cp.phone9 = right(regexp_replace(s.fields->>'phone', '[^0-9]', '', 'g'), 9)), (
      SELECT CASE WHEN count(*) = 1 THEN min(sc.id::TEXT)::UUID END
      FROM platform.student_cases sc
      WHERE sc.organization_id = p_organization_id AND btrim(coalesce(s.fields->>'applicant_name', '')) <> ''
        AND lower(regexp_replace(btrim(sc.student_display_name), '\s+', ' ', 'g'))
          = lower(regexp_replace(btrim(s.fields->>'applicant_name'), '\s+', ' ', 'g')))) AS case_id
  FROM sales s
$$;
REVOKE ALL ON FUNCTION platform_private.sales_register_case_links(UUID) FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
COMMENT ON FUNCTION platform_private.sales_register_case_links(UUID) IS
  'Migration 445: each working (not archived) sales report row and its student case: by lead, else by a unique last-9-digit questionnaire phone, else by a unique full name; NULL when none. Private helper of reports_month_received_v1; the same rules as student_debts_v2 (436).';

CREATE FUNCTION platform.reports_month_received_v1(p_organization_id UUID, p_year INTEGER, p_month INTEGER)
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
    WHERE r.organization_id = p_organization_id AND NOT r.archived AND r.report_month = v_month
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
  'Migration 445: money received from students in a calendar month (Asia/Bishkek) per currency, never converted or added across currencies: case payments dated in the month and the sales report payment at sale for sales of that report month; a sale and its case (platform_private.sales_register_case_links) count once per currency as the larger of the two records; a sale without a case counts on its own. Read only. Admin or finance.read.full over the WHOLE organization; others 42501.';

COMMIT;
