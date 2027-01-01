-- Дашборд «Финансового отчёта» (владелец 31.12.2026: «получено, ждём по графику, просрочено, долги по валютам, что по
-- направлениям и с кем говорить сегодня за 10 секунд»). Валюты нигде не складываются; курс EVO считает приложение.
--
-- 1. Долг и «Получено за месяц» не считаются дважды у студента с двумя делами одного лида. Правило долгов то же, что в
--    миграции про пункт 74 проверки CRM (одна продажа лида — одно дело: где записаны взносы по договору, затем открытое,
--    затем последнее; при нескольких продажах лида соединение прежнее), с одним добавлением: дело, закрытое ещё до
--    подписания продажи, берётся в последнюю очередь, иначе долг нового договора садится на старое оплаченное дело и
--    пропадает. «Получено» по этому же правилу находит дело продажи (platform_private.sales_register_case_links).
-- 2. student_debts_v2 получает ключ country_totals, reports_month_received_v1 — by_country (прежние ключи и числа долгов те же).
--    Долги, «Получено» и график читают старый код «SOM» и «KGS» как одни сомы: оплата, записанная в деле одним кодом, а в
--    продаже другим, считалась в «Получено» дважды, а в долгах не вычиталась.
-- 3. Новое чтение platform.finance_schedule_v1: график платежей активных дел — просрочено (срок раньше сегодня, как в
--    задаче «Платёж просрочен»), ждём за 30 дней, без срока, по странам и список тех, с кем говорить на этой неделе.
--
-- Долги и «Получено» меняются по кускам (каждый обязан встретиться ровно один раз), а не целиком: эти функции правят и
-- соседние миграции. Куски применяются там, где идёт расчёт: в *_core_v1, если он уже вынесен из-под проверки прав, иначе
-- в самой функции; подписи, права и владелец прежние. Ничего не пишет и не удаляет; новая функция — Admin и «Полный
-- просмотр финансов» на всю организацию. Forward-only. Повторный запуск: finance_dashboard_already_applied (55000).
BEGIN;

DO $finance_dashboard_guard$
BEGIN
  IF to_regprocedure('platform.finance_schedule_v1(uuid,date)') IS NOT NULL THEN
    RAISE EXCEPTION 'finance_dashboard_already_applied' USING ERRCODE = '55000';
  END IF;
  -- Связь «продажа — дело» заменяется целиком, поэтому она должна быть ровно той, с которой снята (445).
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = to_regprocedure('platform_private.sales_register_case_links(uuid)'))
       IS DISTINCT FROM '29f1769957007974e5ae8c406f13d780' THEN
    RAISE EXCEPTION 'finance_dashboard_body_drift' USING ERRCODE = '55000';
  END IF;
END
$finance_dashboard_guard$;

-- Замена куска функции: он обязан встретиться ровно один раз, иначе миграция падает и ничего не меняет.
CREATE FUNCTION pg_temp.fd_once(p_body TEXT, p_was TEXT, p_new TEXT, p_label TEXT)
RETURNS TEXT LANGUAGE plpgsql AS $$
BEGIN
  IF pg_catalog.length(p_body) - pg_catalog.length(pg_catalog.replace(p_body, p_was, '')) <> pg_catalog.length(p_was) THEN
    RAISE EXCEPTION 'finance_dashboard_anchor_drift:%', p_label USING ERRCODE = '55000';
  END IF;
  RETURN pg_catalog.replace(p_body, p_was, p_new);
END
$$;

-- Сомы записаны и как «KGS», и как старый «SOM»: это одни и те же деньги (то же правило, что в src/lib/money-kgs.ts).
CREATE FUNCTION platform_private.kgs_code(p_currency TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = '' AS $$
  SELECT CASE p_currency WHEN 'SOM' THEN 'KGS' ELSE p_currency END
$$;
REVOKE ALL ON FUNCTION platform_private.kgs_code(TEXT) FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;

-- ---------------------------------------------------------------------------
-- 1. Какому делу принадлежит строка «Отчёта продаж» (для «Получено за месяц»; долги берут то же правило ниже)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION platform_private.sales_register_case_links(p_organization_id UUID)
RETURNS TABLE(sale_id UUID, case_id UUID) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH sales AS (
    SELECT r.id AS sale_id, r.fields, coalesce(r.linked_lead_id, r.lead_id) AS lead_id,
      CASE WHEN r.fields->>'signing_date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN r.fields->>'signing_date' END AS signed_on,
      -- Есть ли у того же лида другая рабочая продажа: тогда чьё дело чьё, по данным не определить.
      count(*) FILTER (WHERE r.withdrawal_kind IS NULL) OVER (PARTITION BY coalesce(r.linked_lead_id, r.lead_id))
        > (r.withdrawal_kind IS NULL)::INTEGER AS shared_lead
    FROM platform_private.sales_register r
    WHERE r.organization_id = p_organization_id AND NOT r.archived
  ), case_phones AS (
    SELECT DISTINCT f.student_case_id AS case_id, right(regexp_replace(f.value, '[^0-9]', '', 'g'), 9) AS phone9
    FROM platform.student_profile_fields f
    WHERE f.organization_id = p_organization_id AND f.field_key LIKE '%mobile_phone' AND f.value IS NOT NULL
      AND length(regexp_replace(f.value, '[^0-9]', '', 'g')) >= 9
  )
  SELECT s.sale_id, coalesce(
      CASE WHEN s.shared_lead THEN (
        -- Прежнее правило: дело находится по лиду, только если оно одно.
        SELECT CASE WHEN count(*) = 1 THEN min(sc.id::TEXT)::UUID END FROM platform.student_cases sc
        WHERE sc.organization_id = p_organization_id AND sc.canonical_lead_id = s.lead_id)
      ELSE (
        -- Одна продажа лида — одно дело: не закрытое ещё до подписания, затем где записаны взносы по договору, затем
        -- открытое, затем последнее. Взносы берутся по индексу дела, а не общим списком на каждую продажу.
        SELECT c.id FROM platform.student_cases c
        WHERE c.organization_id = p_organization_id AND c.canonical_lead_id = s.lead_id
        ORDER BY coalesce(to_char(c.closed_at AT TIME ZONE 'Asia/Bishkek', 'YYYY-MM-DD') < s.signed_on, FALSE),
          EXISTS (SELECT 1 FROM platform.payment_obligations o WHERE o.organization_id = c.organization_id
            AND o.student_case_id = c.id AND o.category = 'evo_service_fee' AND o.archived_at IS NULL) DESC,
          (c.state <> 'closed') DESC, c.created_at DESC, c.id
        LIMIT 1) END, (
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
  'Each working (not archived) sales report row and its student case: by lead (a lead with one working sale takes one case: not closed before the sale was signed, then the one holding the contract fees, then the open one, then the latest; with several sales only when the lead has one case), else by a unique last-9-digit questionnaire phone, else by a unique full name; NULL when none. Private helper of reports_month_received_v1; student_debts_v2 joins cases by the same rule.';

-- ---------------------------------------------------------------------------
-- 2а. «Долги студентов»: правило «одна продажа — одно дело», сомы под любым кодом, итоги по странам
-- ---------------------------------------------------------------------------
DO $finance_dashboard_debts$
DECLARE
  target CONSTANT REGPROCEDURE := coalesce(pg_catalog.to_regprocedure('platform_private.student_debts_core_v1(uuid,integer)'),
    'platform.student_debts_v2(uuid)'::REGPROCEDURE);
  definition TEXT := pg_catalog.pg_get_functiondef(target);
BEGIN
  -- Если соединение ещё прежнее (продажа на каждое дело лида), оно становится соединением из пункта 74.
  IF pg_catalog.strpos(definition, 'lead_case.canonical_lead_id') = 0 THEN
    definition := pg_temp.fd_once(definition, $was$    LEFT JOIN platform.student_cases sc ON sc.organization_id = r.organization_id
      AND sc.canonical_lead_id = coalesce(r.linked_lead_id, r.lead_id)$was$,
    $new$    -- Одна продажа лида считается в одном его деле: где записаны деньги, затем открытое, затем последнее.
    -- Когда у лида несколько продаж, какая из них чьё дело, по данным не определить — соединение прежнее, ничего не прячем.
    LEFT JOIN LATERAL (
      SELECT lead_case.id, row_number() OVER (ORDER BY EXISTS (SELECT 1 FROM fee f WHERE f.student_case_id = lead_case.id) DESC,
          (lead_case.state <> 'closed') DESC, lead_case.created_at DESC, lead_case.id) AS place
      FROM platform.student_cases lead_case
      WHERE lead_case.organization_id = r.organization_id
        AND lead_case.canonical_lead_id = coalesce(r.linked_lead_id, r.lead_id)
    ) sc ON sc.place = 1 OR EXISTS (
      SELECT 1 FROM platform_private.sales_register other
      WHERE other.organization_id = r.organization_id AND other.id <> r.id AND NOT other.archived AND other.withdrawal_kind IS NULL
        AND coalesce(other.linked_lead_id, other.lead_id) = coalesce(r.linked_lead_id, r.lead_id))$new$, 'debts.join');
  END IF;
  -- Дело, закрытое до подписания продажи, берётся последним.
  IF pg_catalog.strpos(definition, 'lead_case.closed_at') = 0 THEN
    definition := pg_temp.fd_once(definition, $was$SELECT lead_case.id, row_number() OVER (ORDER BY EXISTS (SELECT 1 FROM fee f WHERE f.student_case_id = lead_case.id) DESC,$was$,
    $new$SELECT lead_case.id, row_number() OVER (ORDER BY coalesce(to_char(lead_case.closed_at AT TIME ZONE 'Asia/Bishkek', 'YYYY-MM-DD')
            < CASE WHEN r.fields->>'signing_date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN r.fields->>'signing_date' END, FALSE),
          EXISTS (SELECT 1 FROM fee f WHERE f.student_case_id = lead_case.id) DESC,$new$, 'debts.order');
  END IF;
  definition := pg_temp.fd_once(definition, $was$SELECT o.id, o.student_case_id, o.currency, o.amount_minor FROM platform.payment_obligations o$was$,
    $new$SELECT o.id, o.student_case_id, platform_private.kgs_code(o.currency) AS currency, o.amount_minor FROM platform.payment_obligations o$new$, 'debts.fee');
  definition := pg_temp.fd_once(definition, $was$SELECT DISTINCT sc.id AS case_id, lsc.fields->>'service_cost_currency' AS currency$was$,
    $new$SELECT DISTINCT sc.id AS case_id, platform_private.kgs_code(lsc.fields->>'service_cost_currency') AS currency$new$, 'debts.contract');
  definition := pg_temp.fd_once(definition, $was$AND f.currency = lsc.fields->>'service_cost_currency')$was$,
    $new$AND f.currency = platform_private.kgs_code(lsc.fields->>'service_cost_currency'))$new$, 'debts.contract_fee');
  definition := pg_temp.fd_once(definition, $was$CASE WHEN e.currency = fr.row_currency THEN$was$,
    $new$CASE WHEN platform_private.kgs_code(e.currency) = fr.row_currency THEN$new$, 'debts.event');
  definition := pg_temp.fd_once(definition, $was$LEFT JOIN rates rf ON rf.currency = e.currency$was$,
    $new$LEFT JOIN rates rf ON rf.currency = platform_private.kgs_code(e.currency)$new$, 'debts.event_rate');
  definition := pg_temp.fd_once(definition, $was$      NULLIF(r.fields->>'service_cost_currency', '') AS currency,
      (NULLIF(r.fields->>'service_cost_minor', ''))::BIGINT AS cost_minor,
      CASE WHEN r.paid_contract_minor IS NOT NULL AND r.paid_contract_currency = r.fields->>'service_cost_currency'
          AND r.fields->>'paid_currency' IS DISTINCT FROM r.fields->>'service_cost_currency'
        THEN r.paid_contract_minor ELSE (NULLIF(r.fields->>'paid_minor', ''))::BIGINT END AS paid_amount,
      CASE WHEN r.paid_contract_minor IS NOT NULL AND r.paid_contract_currency = r.fields->>'service_cost_currency'
          AND r.fields->>'paid_currency' IS DISTINCT FROM r.fields->>'service_cost_currency'
        THEN r.paid_contract_currency ELSE NULLIF(r.fields->>'paid_currency', '') END AS paid_currency
$was$,
    $new$      platform_private.kgs_code(NULLIF(r.fields->>'service_cost_currency', '')) AS currency,
      (NULLIF(r.fields->>'service_cost_minor', ''))::BIGINT AS cost_minor,
      CASE WHEN r.paid_contract_minor IS NOT NULL AND r.paid_contract_currency = platform_private.kgs_code(r.fields->>'service_cost_currency')
          AND platform_private.kgs_code(r.fields->>'paid_currency') IS DISTINCT FROM platform_private.kgs_code(r.fields->>'service_cost_currency')
        THEN r.paid_contract_minor ELSE (NULLIF(r.fields->>'paid_minor', ''))::BIGINT END AS paid_amount,
      CASE WHEN r.paid_contract_minor IS NOT NULL AND r.paid_contract_currency = platform_private.kgs_code(r.fields->>'service_cost_currency')
          AND platform_private.kgs_code(r.fields->>'paid_currency') IS DISTINCT FROM platform_private.kgs_code(r.fields->>'service_cost_currency')
        THEN r.paid_contract_currency ELSE platform_private.kgs_code(NULLIF(r.fields->>'paid_currency', '')) END AS paid_currency
$new$, 'debts.sale_currency');
  definition := pg_temp.fd_once(definition, $was$  v_count BIGINT;
BEGIN
$was$,
    $new$  v_count BIGINT;
  v_countries JSONB;
BEGIN
$new$, 'debts.declare');
  definition := pg_temp.fd_once(definition, $was$    (SELECT coalesce(jsonb_agg(x.row ORDER BY x.debt DESC, x.name, x.id), '[]'::JSONB) FROM ($was$,
    $new$    (SELECT coalesce(jsonb_agg(jsonb_build_object('country', t.country, 'currency', t.currency, 'debt_minor', t.debt,
        'row_count', t.cnt) ORDER BY t.country, t.currency), '[]'::JSONB)
      FROM (SELECT coalesce(NULLIF(btrim(left(CASE WHEN d.kind = 'case' THEN sc.target_country ELSE sp.fields->>'country' END, 200)), ''), '') AS country,
              d.currency, sum(d.debt_minor)::BIGINT AS debt, count(*) AS cnt
            FROM debts d
            LEFT JOIN platform.student_cases sc ON sc.organization_id = p_organization_id AND sc.id = d.case_id
            LEFT JOIN sale_paid sp ON d.kind = 'sale' AND sp.sale_id = d.sale_id
            GROUP BY 1, 2) t),
    (SELECT coalesce(jsonb_agg(x.row ORDER BY x.debt DESC, x.name, x.id), '[]'::JSONB) FROM ($new$, 'debts.countries');
  definition := pg_temp.fd_once(definition, $was$  INTO v_count, v_totals, v_rows;$was$,
    $new$  INTO v_count, v_totals, v_countries, v_rows;$new$, 'debts.into');
  definition := pg_temp.fd_once(definition, $was$'rows', v_rows, 'totals', v_totals, 'row_count'$was$,
    $new$'rows', v_rows, 'totals', v_totals, 'country_totals', v_countries, 'row_count'$new$, 'debts.result');
  EXECUTE definition;
END
$finance_dashboard_debts$;

-- ---------------------------------------------------------------------------
-- 2б. «Получено за месяц»: сомы под любым кодом и разбивка по странам (связь с делом меняется выше)
-- ---------------------------------------------------------------------------
DO $finance_dashboard_month$
DECLARE
  target CONSTANT REGPROCEDURE := coalesce(
    pg_catalog.to_regprocedure('platform_private.reports_month_received_core_v1(uuid,integer,integer)'),
    'platform.reports_month_received_v1(uuid,integer,integer)'::REGPROCEDURE);
  definition TEXT := pg_catalog.pg_get_functiondef(target);
BEGIN
  definition := pg_temp.fd_once(definition, $was$SELECT e.student_case_id AS case_id, e.currency, sum(e.amount_minor)::BIGINT AS amount$was$,
    $new$SELECT e.student_case_id AS case_id, platform_private.kgs_code(e.currency) AS currency, sum(e.amount_minor)::BIGINT AS amount$new$, 'month.case_currency');
  definition := pg_temp.fd_once(definition, $was$SELECT r.id AS sale_id, l.case_id, r.fields->>'paid_currency' AS currency,$was$,
    $new$SELECT r.id AS sale_id, l.case_id, platform_private.kgs_code(r.fields->>'paid_currency') AS currency,$new$, 'month.sale_currency');
  definition := pg_temp.fd_once(definition, $was$  v_totals JSONB;
BEGIN
$was$,
    $new$  v_totals JSONB;
  v_countries JSONB;
BEGIN
$new$, 'month.declare');
  definition := pg_temp.fd_once(definition, $was$  ), students AS (
    SELECT coalesce(c.case_id, sc.case_id) AS student, coalesce(c.currency, sc.currency) AS currency,
      greatest(coalesce(c.amount, 0), coalesce(sc.amount, 0)) AS amount
    FROM case_month c FULL JOIN sale_case sc ON sc.case_id = c.case_id AND sc.currency = c.currency
    UNION ALL
    SELECT s.sale_id, s.currency, s.amount FROM sale_side s WHERE s.case_id IS NULL
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('currency', t.currency, 'received_minor', t.amount::TEXT,
      'student_count', t.students) ORDER BY t.currency), '[]'::JSONB)
  INTO v_totals
  FROM (SELECT currency, sum(amount)::BIGINT AS amount, count(DISTINCT student) AS students
        FROM students WHERE amount > 0 GROUP BY currency) t;

  RETURN jsonb_build_object('schema_version', 1, 'organization_id', p_organization_id, 'year', p_year, 'month', p_month,
    'totals', v_totals);
$was$,
    $new$  ), students AS (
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
$new$, 'month.countries');
  EXECUTE definition;
END
$finance_dashboard_month$;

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
