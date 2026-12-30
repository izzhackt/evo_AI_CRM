-- Дашборд «Финансового отчёта» (владелец 31.12.2026: «получено, ждём по графику, просрочено, долги по валютам, что по
-- направлениям и с кем говорить сегодня за 10 секунд»). Валюты нигде не складываются; курс EVO считает приложение.
--
-- 1. Долг и «Получено за месяц» не считаются дважды у студента с закрытым и открытым делом одного лида. Было: продажа такого
--    лида приходила в долги на КАЖДОЕ его дело, а «Получено» вообще не находило ей дело и складывало с платежом дела.
--    Стало: одна продажа — одно дело (platform_private.sales_register_case_links, общая для обоих чтений). По телефону и имени
--    правило прежнее: только если дело одно — догадки здесь прячут долг.
-- 2. student_debts_v2 получает ключ country_totals, reports_month_received_v1 — by_country (прежние ключи и числа долгов те же).
--    Долги, «Получено» и график читают старый код «SOM» и «KGS» как одни сомы: оплата, записанная в деле одним кодом, а в
--    продаже другим, считалась в «Получено» дважды, а в долгах не вычиталась.
-- 3. Новое чтение platform.finance_schedule_v1: график платежей активных дел — просрочено (срок раньше сегодня, как в
--    задаче «Платёж просрочен»), ждём за 30 дней, без срока, по странам и список тех, с кем говорить на этой неделе.
--
-- Ничего не пишет и не удаляет. Права функций не меняются; новая — Admin и «Полный просмотр финансов» на всю организацию.
-- Forward-only. Повторный запуск: finance_dashboard_already_applied (55000).
BEGIN;

DO $finance_dashboard_guard$
BEGIN
  IF to_regprocedure('platform.finance_schedule_v1(uuid,date)') IS NOT NULL THEN
    RAISE EXCEPTION 'finance_dashboard_already_applied' USING ERRCODE = '55000';
  END IF;
  -- Тела заменяются целиком, поэтому они должны быть ровно теми, с которых сняты (после правок 499).
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = to_regprocedure('platform.student_debts_v2(uuid)'))
       IS DISTINCT FROM '2378fdc9c81465fe57956b61cc02f2bd'
    OR (SELECT md5(prosrc) FROM pg_proc WHERE oid = to_regprocedure('platform.reports_month_received_v1(uuid,integer,integer)'))
       IS DISTINCT FROM 'fbcad0572e510554c3eec9ef876dc2f4'
    OR (SELECT md5(prosrc) FROM pg_proc WHERE oid = to_regprocedure('platform_private.sales_register_case_links(uuid)'))
       IS DISTINCT FROM '29f1769957007974e5ae8c406f13d780' THEN
    RAISE EXCEPTION 'finance_dashboard_body_drift' USING ERRCODE = '55000';
  END IF;
END
$finance_dashboard_guard$;

-- Сомы записаны и как «KGS», и как старый «SOM»: это одни и те же деньги (то же правило, что в src/lib/money-kgs.ts).
CREATE FUNCTION platform_private.kgs_code(p_currency TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = '' AS $$
  SELECT CASE p_currency WHEN 'SOM' THEN 'KGS' ELSE p_currency END
$$;
REVOKE ALL ON FUNCTION platform_private.kgs_code(TEXT) FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;

-- ---------------------------------------------------------------------------
-- 1. Какому делу принадлежит строка «Отчёта продаж»
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION platform_private.sales_register_case_links(p_organization_id UUID)
RETURNS TABLE(sale_id UUID, case_id UUID) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH sales AS (
    SELECT r.id AS sale_id, r.fields, coalesce(r.linked_lead_id, r.lead_id) AS lead_id,
      CASE WHEN r.fields->>'signing_date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN r.fields->>'signing_date' END AS signed_on,
      CASE WHEN r.fields->>'service_cost_minor' ~ '^[0-9]{1,15}$' THEN (r.fields->>'service_cost_minor')::BIGINT END AS cost_minor
    FROM platform_private.sales_register r
    WHERE r.organization_id = p_organization_id AND NOT r.archived
  ), case_phones AS (
    SELECT DISTINCT f.student_case_id AS case_id, right(regexp_replace(f.value, '[^0-9]', '', 'g'), 9) AS phone9
    FROM platform.student_profile_fields f
    WHERE f.organization_id = p_organization_id AND f.field_key LIKE '%mobile_phone' AND f.value IS NOT NULL
      AND length(regexp_replace(f.value, '[^0-9]', '', 'g')) >= 9
  )
  SELECT s.sale_id, coalesce((
      -- У лида одно открытое и сколько угодно закрытых дел, а продажа — одно: не закрытое ещё до подписания, затем то, где
      -- оплата EVO равна цене продажи, затем открытое, затем самое позднее.
      SELECT c.id FROM platform.student_cases c
      -- Взнос дела берётся по индексу дела: общий список взносов перебирался бы на каждую продажу.
      CROSS JOIN LATERAL (
        SELECT sum(o.amount_minor) AS amount_minor FROM platform.payment_obligations o
        WHERE o.organization_id = c.organization_id AND o.student_case_id = c.id AND o.category = 'evo_service_fee'
          AND o.archived_at IS NULL
          AND platform_private.kgs_code(o.currency) = platform_private.kgs_code(s.fields->>'service_cost_currency')) f
      WHERE c.organization_id = p_organization_id AND c.canonical_lead_id = s.lead_id
      ORDER BY coalesce(to_char(c.closed_at AT TIME ZONE 'Asia/Bishkek', 'YYYY-MM-DD') < s.signed_on, FALSE),
        (f.amount_minor = s.cost_minor) IS TRUE DESC, c.state IN ('pending', 'active') DESC,
        c.handoff_at DESC NULLS LAST, c.created_at DESC, c.id
      LIMIT 1), (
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
COMMENT ON FUNCTION platform_private.sales_register_case_links(UUID) IS
  'Each working (not archived) sales report row and its ONE student case: by lead (not closed before the sale was signed, then the case whose EVO fee equals the sale price, then the open one, then the latest), else by a unique last-9-digit questionnaire phone, else by a unique full name; NULL when none. Shared by student_debts_v2 and reports_month_received_v1.';

-- ---------------------------------------------------------------------------
-- 2. Долги и «Получено за месяц»: те же правила, общая связь, разбивка по странам
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION platform.student_debts_v2(p_organization_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_actor RECORD;
  v_rows JSONB;
  v_totals JSONB;
  v_count BIGINT;
  v_countries JSONB;
BEGIN
  SELECT a.organization_id, a.membership_id, a.platform_role INTO v_actor
  FROM platform.current_actor_authority() a
  WHERE p_organization_id IS NOT NULL AND a.organization_id = p_organization_id
    AND a.membership_id IS NOT NULL AND a.platform_role IS DISTINCT FROM 'student'
  LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'student_debts_forbidden' USING ERRCODE = '42501';
  END IF;
  IF v_actor.platform_role IS DISTINCT FROM 'admin'::platform.business_role
    AND NOT platform_private.report_link_finance_org_access(v_actor.organization_id, v_actor.membership_id)
  THEN
    RAISE EXCEPTION 'student_debts_forbidden' USING ERRCODE = '42501';
  END IF;

  WITH rates AS (
    SELECT 'KGS'::TEXT AS currency, 1::NUMERIC AS kgs_per_unit
    UNION ALL
    SELECT r.currency, r.kgs_per_unit FROM platform_private.sales_fx_rates r WHERE r.organization_id = p_organization_id
  ), fee AS (
    SELECT o.id, o.student_case_id, platform_private.kgs_code(o.currency) AS currency, o.amount_minor FROM platform.payment_obligations o
    WHERE o.organization_id = p_organization_id AND o.category = 'evo_service_fee' AND o.archived_at IS NULL
  ), case_contract AS (
    SELECT DISTINCT sc.id AS case_id, platform_private.kgs_code(lsc.fields->>'service_cost_currency') AS currency
    FROM platform.student_cases sc
    JOIN platform_private.lead_sale_conditions lsc ON lsc.organization_id = sc.organization_id AND lsc.lead_id = sc.canonical_lead_id
    WHERE sc.organization_id = p_organization_id
      AND EXISTS (SELECT 1 FROM fee f WHERE f.student_case_id = sc.id AND f.currency = platform_private.kgs_code(lsc.fields->>'service_cost_currency'))
  ), fee_row AS (
    SELECT f.id, f.student_case_id, f.currency, f.amount_minor, coalesce(cc.currency, f.currency) AS row_currency
    FROM fee f LEFT JOIN case_contract cc ON cc.case_id = f.student_case_id
  ), case_cost AS (
    SELECT fr.student_case_id AS case_id, fr.row_currency AS currency,
      sum(fr.amount_minor) FILTER (WHERE fr.currency = fr.row_currency)::BIGINT AS cost_minor
    FROM fee_row fr GROUP BY 1, 2
  ), case_events AS (
    SELECT fr.student_case_id AS case_id, fr.row_currency AS currency,
      CASE e.event_type WHEN 'payment' THEN 1 WHEN 'refund' THEN -1 ELSE 0 END AS sign,
      CASE WHEN platform_private.kgs_code(e.currency) = fr.row_currency THEN e.amount_minor::NUMERIC
        ELSE round(e.amount_minor * rf.kgs_per_unit / NULLIF(rt.kgs_per_unit, 0)) END AS amount
    FROM platform.payment_events e
    JOIN fee_row fr ON fr.id = e.payment_obligation_id
    LEFT JOIN rates rf ON rf.currency = platform_private.kgs_code(e.currency)
    LEFT JOIN rates rt ON rt.currency = fr.row_currency
    WHERE e.organization_id = p_organization_id
  ), case_paid AS (
    SELECT ce.case_id, ce.currency,
      coalesce(sum(ce.sign * ce.amount) FILTER (WHERE ce.amount IS NOT NULL), 0)::BIGINT AS paid_minor,
      coalesce(bool_or(ce.amount IS NULL AND ce.sign <> 0), FALSE) AS unconverted
    FROM case_events ce GROUP BY 1, 2
  ), links AS MATERIALIZED (
    -- Какому делу принадлежит продажа, решает одна функция (та же, что у «Получено за месяц»): одна продажа — одно дело.
    SELECT l.sale_id, l.case_id FROM platform_private.sales_register_case_links(p_organization_id) l
  ), sales AS (
    SELECT r.id AS sale_id, l.case_id, r.fields,
      platform_private.kgs_code(NULLIF(r.fields->>'service_cost_currency', '')) AS currency,
      (NULLIF(r.fields->>'service_cost_minor', ''))::BIGINT AS cost_minor,
      CASE WHEN r.paid_contract_minor IS NOT NULL AND r.paid_contract_currency = platform_private.kgs_code(r.fields->>'service_cost_currency')
          AND platform_private.kgs_code(r.fields->>'paid_currency') IS DISTINCT FROM platform_private.kgs_code(r.fields->>'service_cost_currency')
        THEN r.paid_contract_minor ELSE (NULLIF(r.fields->>'paid_minor', ''))::BIGINT END AS paid_amount,
      CASE WHEN r.paid_contract_minor IS NOT NULL AND r.paid_contract_currency = platform_private.kgs_code(r.fields->>'service_cost_currency')
          AND platform_private.kgs_code(r.fields->>'paid_currency') IS DISTINCT FROM platform_private.kgs_code(r.fields->>'service_cost_currency')
        THEN r.paid_contract_currency ELSE platform_private.kgs_code(NULLIF(r.fields->>'paid_currency', '')) END AS paid_currency
    FROM platform_private.sales_register r
    JOIN links l ON l.sale_id = r.id
    WHERE r.organization_id = p_organization_id AND NOT r.archived AND r.withdrawal_kind IS NULL
  ), sale_first AS (
    SELECT s.sale_id, s.case_id, s.fields, s.currency, s.cost_minor, s.paid_amount,
      CASE WHEN s.paid_amount IS NULL THEN NULL
        WHEN s.paid_amount = 0 OR s.paid_currency = s.currency THEN s.paid_amount::NUMERIC
        ELSE round(s.paid_amount * rf.kgs_per_unit / NULLIF(rt.kgs_per_unit, 0)) END AS paid_minor,
      (s.paid_amount IS NOT NULL AND s.paid_amount <> 0 AND s.paid_currency IS DISTINCT FROM s.currency
        AND (rf.kgs_per_unit IS NULL OR rt.kgs_per_unit IS NULL)) AS unconverted
    FROM sales s
    LEFT JOIN rates rf ON rf.currency = s.paid_currency
    LEFT JOIN rates rt ON rt.currency = s.currency
  ), sale_extra AS (
    SELECT s.sale_id,
      sum(CASE WHEN x.currency = s.currency THEN x.amount_minor::NUMERIC
            ELSE round(x.amount_minor * rf.kgs_per_unit / NULLIF(rt.kgs_per_unit, 0)) END) AS paid_minor,
      bool_or(x.currency IS DISTINCT FROM s.currency AND (rf.kgs_per_unit IS NULL OR rt.kgs_per_unit IS NULL)) AS unconverted
    FROM sales s
    JOIN platform_private.sales_register_extra_payments x
      ON x.organization_id = p_organization_id AND x.record_id = s.sale_id AND x.removed_at IS NULL AND x.amount_minor IS NOT NULL
    LEFT JOIN rates rf ON rf.currency = x.currency
    LEFT JOIN rates rt ON rt.currency = s.currency
    GROUP BY s.sale_id
  ), sale_paid AS (
    SELECT f.sale_id, f.case_id, f.fields, f.currency, f.cost_minor,
      -- Первая оплата не разобрана (текст есть, суммы нет): продажа без дела в долги не входит, доплаты её не подменяют.
      coalesce(f.paid_amount,
        CASE WHEN e.sale_id IS NOT NULL AND btrim(coalesce(f.fields->>'paid_raw', '')) = '' THEN 0 END) AS paid_amount,
      CASE WHEN f.paid_minor IS NULL AND e.sale_id IS NULL THEN NULL
        ELSE coalesce(f.paid_minor, 0) + coalesce(e.paid_minor, 0) END AS paid_minor,
      f.unconverted OR coalesce(e.unconverted, FALSE) AS unconverted
    FROM sale_first f LEFT JOIN sale_extra e ON e.sale_id = f.sale_id
  ), sale_by_case AS (
    SELECT sp.case_id, sp.currency, max(sp.cost_minor) AS cost_minor, max(sp.paid_minor) AS paid_minor,
      bool_or(sp.unconverted) AS unconverted, (array_agg(sp.sale_id ORDER BY sp.sale_id))[1] AS sale_id
    FROM sale_paid sp WHERE sp.case_id IS NOT NULL AND sp.currency IS NOT NULL GROUP BY 1, 2
  ), case_rows AS (
    SELECT c.case_id, c.currency, c.cost_minor, coalesce(p.paid_minor, 0) AS paid_minor, coalesce(p.unconverted, FALSE) AS unconverted
    FROM case_cost c LEFT JOIN case_paid p ON p.case_id = c.case_id AND p.currency = c.currency
    UNION ALL
    SELECT sb.case_id, sb.currency, sb.cost_minor, 0, FALSE FROM sale_by_case sb
    WHERE sb.cost_minor IS NOT NULL AND NOT EXISTS (SELECT 1 FROM fee f WHERE f.student_case_id = sb.case_id)
  ), merged AS (
    SELECT 'case'::TEXT AS kind, cr.case_id, sb.sale_id, cr.currency, cr.cost_minor,
      greatest(cr.paid_minor, sb.paid_minor)::BIGINT AS paid_minor,
      cr.unconverted OR coalesce(sb.unconverted, FALSE) AS unconverted
    FROM case_rows cr LEFT JOIN sale_by_case sb ON sb.case_id = cr.case_id AND sb.currency = cr.currency
    UNION ALL
    SELECT 'sale', NULL::UUID, sp.sale_id, sp.currency, sp.cost_minor, coalesce(sp.paid_minor, 0)::BIGINT, sp.unconverted
    FROM sale_paid sp
    WHERE sp.case_id IS NULL AND sp.cost_minor IS NOT NULL AND sp.currency IS NOT NULL AND sp.paid_amount IS NOT NULL
  ), debts AS (
    SELECT m.*, m.cost_minor - m.paid_minor AS debt_minor FROM merged m WHERE m.cost_minor - m.paid_minor > 0
  )
  , top_rows AS (
    SELECT * FROM debts ORDER BY debt_minor DESC, coalesce(case_id, sale_id) LIMIT 500
  )
  SELECT
    (SELECT count(*) FROM debts),
    (SELECT coalesce(jsonb_agg(jsonb_build_object('currency', t.currency, 'cost_minor', t.cost, 'paid_minor', t.paid,
        'debt_minor', t.debt, 'row_count', t.cnt) ORDER BY t.currency), '[]'::JSONB)
      FROM (SELECT currency, sum(cost_minor)::BIGINT cost, sum(paid_minor)::BIGINT paid, sum(debt_minor)::BIGINT debt, count(*) cnt
            FROM debts GROUP BY currency) t),
    (SELECT coalesce(jsonb_agg(jsonb_build_object('country', t.country, 'currency', t.currency, 'debt_minor', t.debt,
        'row_count', t.cnt) ORDER BY t.country, t.currency), '[]'::JSONB)
      FROM (SELECT coalesce(NULLIF(btrim(left(CASE WHEN d.kind = 'case' THEN sc.target_country ELSE sp.fields->>'country' END, 200)), ''), '') AS country,
              d.currency, sum(d.debt_minor)::BIGINT AS debt, count(*) AS cnt
            FROM debts d
            LEFT JOIN platform.student_cases sc ON sc.organization_id = p_organization_id AND sc.id = d.case_id
            LEFT JOIN sale_paid sp ON d.kind = 'sale' AND sp.sale_id = d.sale_id
            GROUP BY 1, 2) t),
    (SELECT coalesce(jsonb_agg(x.row ORDER BY x.debt DESC, x.name, x.id), '[]'::JSONB) FROM (
      SELECT r.debt_minor AS debt, coalesce(sc.student_display_name, sp.fields->>'applicant_name', '') AS name,
        coalesce(r.case_id, r.sale_id) AS id,
        jsonb_build_object('kind', r.kind, 'case_id', r.case_id, 'sale_id', r.sale_id,
          'student_name', CASE WHEN r.kind = 'case' THEN sc.student_display_name
            ELSE NULLIF(btrim(left(sp.fields->>'applicant_name', 300)), '') END,
          'country', CASE WHEN r.kind = 'case' THEN sc.target_country ELSE NULLIF(btrim(left(sp.fields->>'country', 200)), '') END,
          'direction', CASE WHEN r.kind = 'case' THEN sc.program_direction ELSE NULLIF(btrim(left(sp.fields->>'program', 300)), '') END,
          'curator', cp.display_name, 'currency', r.currency,
          'cost_minor', r.cost_minor, 'paid_minor', r.paid_minor, 'debt_minor', r.debt_minor,
          'has_unconverted_payments', r.unconverted) AS row
      FROM top_rows r
      LEFT JOIN platform.student_cases sc ON sc.organization_id = p_organization_id AND sc.id = r.case_id
      LEFT JOIN sale_paid sp ON r.kind = 'sale' AND sp.sale_id = r.sale_id
      LEFT JOIN platform.organization_memberships cm ON cm.organization_id = p_organization_id AND cm.id = sc.current_curator_membership_id
      LEFT JOIN platform.profiles cp ON cp.id = cm.profile_id) x)
  INTO v_count, v_totals, v_countries, v_rows;

  RETURN jsonb_build_object('schema_version', 2, 'organization_id', p_organization_id,
    'rows', v_rows, 'totals', v_totals, 'country_totals', v_countries, 'row_count', v_count, 'truncated', v_count > 500);
END
$function$;
CREATE OR REPLACE FUNCTION platform.reports_month_received_v1(p_organization_id uuid, p_year integer, p_month integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_actor RECORD;
  v_month DATE;
  v_starts TIMESTAMPTZ;
  v_ends TIMESTAMPTZ;
  v_totals JSONB;
  v_countries JSONB;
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
    SELECT e.student_case_id AS case_id, platform_private.kgs_code(e.currency) AS currency, sum(e.amount_minor)::BIGINT AS amount
    FROM platform.payment_events e
    WHERE e.organization_id = p_organization_id AND e.event_type = 'payment'
      AND e.occurred_at >= v_starts AND e.occurred_at < v_ends
    GROUP BY 1, 2
  ), sale_month AS (
    SELECT r.id AS sale_id, l.case_id, platform_private.kgs_code(r.fields->>'paid_currency') AS currency,
      CASE WHEN r.fields->>'paid_minor' ~ '^[0-9]{1,15}$' THEN (r.fields->>'paid_minor')::BIGINT END AS amount
    FROM platform_private.sales_register r
    JOIN links l ON l.sale_id = r.id
    WHERE r.organization_id = p_organization_id AND NOT r.archived
      AND coalesce(r.paid_date, CASE WHEN r.fields->>'signing_date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN (r.fields->>'signing_date')::DATE END) >= v_month
      AND coalesce(r.paid_date, CASE WHEN r.fields->>'signing_date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN (r.fields->>'signing_date')::DATE END) < (v_month + INTERVAL '1 month')::DATE
      AND coalesce(r.fields->>'paid_currency', '') ~ '^[A-Z]{3}$'
      AND CASE WHEN coalesce(r.fields->>'paid_minor', '') ~ '^[0-9]{1,15}$' THEN (r.fields->>'paid_minor')::BIGINT END > 0
  ), extra_month AS (
    SELECT r.id AS sale_id, l.case_id, platform_private.kgs_code(x.currency) AS currency, sum(x.amount_minor)::BIGINT AS amount
    FROM platform_private.sales_register r
    JOIN links l ON l.sale_id = r.id
    JOIN platform_private.sales_register_extra_payments x ON x.organization_id = r.organization_id AND x.record_id = r.id
      AND x.removed_at IS NULL AND x.amount_minor IS NOT NULL AND x.paid_on >= v_month AND x.paid_on < (v_month + INTERVAL '1 month')::DATE
    WHERE r.organization_id = p_organization_id AND NOT r.archived
    GROUP BY 1, 2, 3
  ), sale_side AS (
    SELECT coalesce(f.sale_id, e.sale_id) AS sale_id, coalesce(f.case_id, e.case_id) AS case_id,
      coalesce(f.currency, e.currency) AS currency, coalesce(f.amount, 0) + coalesce(e.amount, 0) AS amount
    FROM sale_month f FULL JOIN extra_month e ON e.sale_id = f.sale_id AND e.currency = f.currency
  ), sale_case AS (
    SELECT s.case_id, s.currency, max(s.amount) AS amount FROM sale_side s WHERE s.case_id IS NOT NULL GROUP BY 1, 2
  ), students AS (
    SELECT coalesce(c.case_id, sc.case_id) AS student, coalesce(c.case_id, sc.case_id) AS case_id, NULL::TEXT AS sale_country,
      coalesce(c.currency, sc.currency) AS currency, greatest(coalesce(c.amount, 0), coalesce(sc.amount, 0)) AS amount
    FROM case_month c FULL JOIN sale_case sc ON sc.case_id = c.case_id AND sc.currency = c.currency
    UNION ALL
    SELECT s.sale_id, NULL::UUID, r.fields->>'country', s.currency, s.amount
    FROM sale_side s JOIN platform_private.sales_register r ON r.organization_id = p_organization_id AND r.id = s.sale_id
    WHERE s.case_id IS NULL
  ), placed AS (
    -- Страна: у дела — страна дела, у продажи без дела — записанная в отчёте.
    SELECT st.student, st.currency, st.amount,
      coalesce(NULLIF(btrim(left(CASE WHEN st.case_id IS NULL THEN st.sale_country ELSE sc.target_country END, 200)), ''), '') AS country
    FROM students st LEFT JOIN platform.student_cases sc ON sc.organization_id = p_organization_id AND sc.id = st.case_id
    WHERE st.amount > 0
  )
  SELECT
    (SELECT coalesce(jsonb_agg(jsonb_build_object('currency', t.currency, 'received_minor', t.amount::TEXT,
        'student_count', t.students) ORDER BY t.currency), '[]'::JSONB)
      FROM (SELECT currency, sum(amount)::BIGINT AS amount, count(DISTINCT student) AS students
            FROM placed GROUP BY currency) t),
    (SELECT coalesce(jsonb_agg(jsonb_build_object('country', t.country, 'currency', t.currency,
        'received_minor', t.amount::TEXT) ORDER BY t.country, t.currency), '[]'::JSONB)
      FROM (SELECT country, currency, sum(amount)::BIGINT AS amount FROM placed GROUP BY country, currency) t)
  INTO v_totals, v_countries;

  RETURN jsonb_build_object('schema_version', 1, 'organization_id', p_organization_id, 'year', p_year, 'month', p_month,
    'totals', v_totals, 'by_country', v_countries);
END
$function$;

-- ---------------------------------------------------------------------------
-- 3. График платежей активных дел
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.finance_schedule_v1(p_organization_id UUID, p_today DATE DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor RECORD;
  v_today DATE;
  v_result JSONB;
BEGIN
  SELECT a.organization_id, a.membership_id, a.platform_role INTO v_actor
  FROM platform.current_actor_authority() a
  WHERE p_organization_id IS NOT NULL AND a.organization_id = p_organization_id
    AND a.membership_id IS NOT NULL AND a.platform_role IS DISTINCT FROM 'student'
  LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'finance_schedule_forbidden' USING ERRCODE = '42501';
  END IF;
  IF v_actor.platform_role IS DISTINCT FROM 'admin'::platform.business_role
    AND NOT platform_private.report_link_finance_org_access(v_actor.organization_id, v_actor.membership_id)
  THEN
    RAISE EXCEPTION 'finance_schedule_forbidden' USING ERRCODE = '42501';
  END IF;
  v_today := coalesce(p_today, (statement_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE);

  WITH open_rows AS (
    SELECT o.student_case_id AS case_id, platform_private.kgs_code(o.currency) AS currency, (o.due_at AT TIME ZONE 'Asia/Bishkek')::DATE AS due_on,
      o.amount_minor - (o.total_paid_minor - o.total_refunded_minor) AS left_minor,
      coalesce(NULLIF(btrim(left(c.target_country, 200)), ''), '') AS country
    FROM platform.payment_obligations o
    JOIN platform.student_cases c ON c.organization_id = o.organization_id AND c.id = o.student_case_id
    WHERE o.organization_id = p_organization_id AND c.state = 'active' AND o.archived_at IS NULL
      AND o.total_paid_minor - o.total_refunded_minor < o.amount_minor
  ), totals AS (
    SELECT currency,
      coalesce(sum(left_minor) FILTER (WHERE due_on < v_today), 0)::BIGINT AS overdue_minor,
      count(DISTINCT case_id) FILTER (WHERE due_on < v_today) AS overdue_students,
      coalesce(sum(left_minor) FILTER (WHERE due_on BETWEEN v_today AND v_today + 30), 0)::BIGINT AS expected_minor,
      count(DISTINCT case_id) FILTER (WHERE due_on BETWEEN v_today AND v_today + 30) AS expected_students,
      coalesce(sum(left_minor) FILTER (WHERE due_on IS NULL), 0)::BIGINT AS undated_minor,
      count(DISTINCT case_id) FILTER (WHERE due_on IS NULL) AS undated_students
    FROM open_rows GROUP BY currency
  ), countries AS (
    SELECT country, currency,
      coalesce(sum(left_minor) FILTER (WHERE due_on < v_today), 0)::BIGINT AS overdue_minor,
      coalesce(sum(left_minor) FILTER (WHERE due_on BETWEEN v_today AND v_today + 30), 0)::BIGINT AS expected_minor
    FROM open_rows GROUP BY country, currency
  ), talk AS (
    SELECT case_id, currency, due_on < v_today AS overdue, min(due_on) AS due_on, sum(left_minor)::BIGINT AS left_minor
    FROM open_rows WHERE due_on <= v_today + 7 GROUP BY 1, 2, 3
  ), talk_rows AS (
    SELECT t.case_id, t.currency, t.due_on, t.left_minor, sc.student_display_name AS student_name, cp.display_name AS curator
    FROM talk t
    JOIN platform.student_cases sc ON sc.organization_id = p_organization_id AND sc.id = t.case_id
    LEFT JOIN platform.organization_memberships cm ON cm.organization_id = p_organization_id AND cm.id = sc.current_curator_membership_id
    LEFT JOIN platform.profiles cp ON cp.id = cm.profile_id
    ORDER BY t.due_on, t.left_minor DESC, t.case_id, t.currency LIMIT 100
  )
  SELECT jsonb_build_object(
    'schema_version', 1, 'organization_id', p_organization_id, 'today', v_today, 'horizon_days', 30, 'soon_days', 7,
    'totals', (SELECT coalesce(jsonb_agg(jsonb_build_object('currency', t.currency,
        'overdue_minor', t.overdue_minor, 'overdue_students', t.overdue_students,
        'expected_minor', t.expected_minor, 'expected_students', t.expected_students,
        'undated_minor', t.undated_minor, 'undated_students', t.undated_students) ORDER BY t.currency), '[]'::JSONB) FROM totals t),
    'by_country', (SELECT coalesce(jsonb_agg(jsonb_build_object('country', c.country, 'currency', c.currency,
        'overdue_minor', c.overdue_minor, 'expected_minor', c.expected_minor) ORDER BY c.country, c.currency), '[]'::JSONB)
      FROM countries c WHERE c.overdue_minor > 0 OR c.expected_minor > 0),
    'talk', (SELECT coalesce(jsonb_agg(jsonb_build_object('case_id', r.case_id, 'student_name', r.student_name,
        'curator', r.curator, 'currency', r.currency, 'amount_minor', r.left_minor, 'due_on', r.due_on)
        ORDER BY r.due_on, r.left_minor DESC, r.case_id, r.currency), '[]'::JSONB) FROM talk_rows r),
    'talk_count', (SELECT count(*) FROM talk),
    'overdue_students', (SELECT count(DISTINCT case_id) FROM open_rows WHERE due_on < v_today),
    'expected_students', (SELECT count(DISTINCT case_id) FROM open_rows WHERE due_on BETWEEN v_today AND v_today + 30),
    'next_due_on', (SELECT min(due_on) FROM open_rows WHERE due_on >= v_today),
    -- Тот же «Курс EVO», что у долгов: бухгалтеру без «Отчёта продаж» без него не показать сумму в сомах.
    'rates', platform_private.sales_fx_rates_payload(p_organization_id)
  ) INTO v_result;
  RETURN v_result;
END
$$;
REVOKE ALL ON FUNCTION platform.finance_schedule_v1(UUID, DATE) FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION platform.finance_schedule_v1(UUID, DATE) TO authenticated;
COMMENT ON FUNCTION platform.finance_schedule_v1(UUID, DATE) IS
  'Payment schedule of active student cases per currency, never converted: overdue (due date before today, Asia/Bishkek), expected within 30 days, without a due date, the same per destination country, and the students to talk to (overdue or due within 7 days, at most 100). Read only. Admin or finance.read.full over the WHOLE organization; others 42501.';

COMMIT;
