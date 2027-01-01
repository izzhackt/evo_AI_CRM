-- 522 (номер временный): инструменты отчётов ОП у агента «Директор» (задача владельца 31.12.2026: «агент для отчетов ОП… инструменты и всё
-- такое, чтобы он давал хорошие отчёты… по продажам»). НОМЕР ВРЕМЕННЫЙ: окончательный назначает ведущая сессия перед слиянием.
--
-- Что расходилось с экранами CRM (сверка 31.12.2026):
--   * «Отчёт продаж» считает по дате продажи (427), с долгом по курсу EVO и без отказов; `sales_report` считал по месяцу
--     отчёта, без долга и курса;
--   * «Получено за месяц» с «Отчётов» агенту недоступно: `payments_summary.received` — только оплаты по делам;
--   * «Долги студентов» и «Звонки» агенту были недоступны; `funnel_stats` считал «зависшими» по updated_at, хотя факт
--     компании — «без движения по этапам больше 7 дней», и не было ни движения по этапам, ни конверсии как на экране.
--
-- Что делает:
--   1. `telephony_report_v1`, `student_debts_v2`, `reports_month_received_v1` и «Ждут» (`staff_waiting_chats_v1`) разделены
--      на закрытое ядро и обёртку с прежней проверкой прав (ядро — фрагментом из ТЕКУЩЕГО тела, якорь ровно один раз): экран и агент считают одним кодом.
--   2. `sales_report` отдаёт приложению строки отчёта тем же отбором, что страница, без персональных данных; суммы считают
--      те же функции, что и страницу (src/lib/sales-report-totals.ts), плюс «Получено за месяц» по месяцам периода.
--   3. `funnel_stats` (аргументы прежние): новые лиды и конверсия — когорта «Маркетинга» (485), второго определения нет;
--      перенесённые из amoCRM — в итоге, отдельно только карточки телефонии, встречи по отметке этапа; эти отметки —
--      в общей с дашбордом «Сегодня» когорте `sales_cohort_facts_v1` (#1942);
--      движение по этапам по журналу смен этапа, зависшие по факту компании, просроченные и пустые следующие шаги.
--      Период с днями до переноса из amoCRM помечен неполным (`incomplete_history`), день переноса — как в #1941.
--   4. Новые `sales_activity` (ждущие чаты по правилу «Сегодня», скорость первого ответа, звонки и перезвоны) и
--      `student_debts` (итоги «Долгов студентов»).
--   5. Отчёты по всей организации: только агенту `director` (проверка здесь и в tools.json) и не в запуске по событию (420).
-- Ничего не включает и не отправляет.
BEGIN;

DO $asr_guard$
BEGIN
  IF to_regprocedure('platform.ai_agent_tool_sales_activity_v1(uuid,text,jsonb)') IS NOT NULL THEN
    RAISE EXCEPTION 'agent_sales_reports_already_applied' USING ERRCODE = '55000';
  END IF;
  -- Когорту создаёт только эта миграция: уже есть — значит её поставил кто-то другой, молча не заменяем.
  IF to_regprocedure('platform_private.sales_cohort_facts_v1(uuid,date,date)') IS NOT NULL THEN
    RAISE EXCEPTION 'agent_sales_reports_cohort_exists' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform.telephony_report_v1(uuid,date,date)') IS NULL
    OR to_regprocedure('platform.student_debts_v2(uuid)') IS NULL
    OR to_regprocedure('platform.reports_month_received_v1(uuid,integer,integer)') IS NULL
    OR to_regprocedure('platform.ai_agent_tool_sales_report_v1(uuid,text,jsonb)') IS NULL
    OR to_regprocedure('platform.ai_agent_tool_funnel_stats_v1(uuid,text,jsonb)') IS NULL
    OR to_regprocedure('platform.ai_agent_mcp_scope_check_v1(uuid,text,text,jsonb)') IS NULL
    OR to_regprocedure('platform_private.sales_register_row_v4(platform_private.sales_register)') IS NULL
    OR to_regprocedure('platform_private.sales_fx_rates_payload(uuid)') IS NULL
    OR to_regprocedure('platform_private.sales_manager_label_key(text)') IS NULL
    OR to_regprocedure('platform_private.sales_lead_handoffs(uuid,uuid[])') IS NULL
    OR to_regprocedure('platform_private.marketing_cohort(uuid,date,date)') IS NULL
    OR to_regprocedure('platform_private.lead_is_partner(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.b2b_partner_chat(uuid,uuid)') IS NULL
    OR to_regprocedure('platform.staff_waiting_chats_v1(uuid)') IS NULL
    OR to_regprocedure('platform_private.telephony_work_seconds_between(timestamptz,timestamptz,smallint[],time,time)') IS NULL THEN
    RAISE EXCEPTION 'agent_sales_reports_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
  -- sales_report и funnel_stats переписываются целиком: другое тело — значит их меняли после этой миграции, отказ.
  IF (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc p
        WHERE p.oid = 'platform.ai_agent_tool_sales_report_v1(uuid,text,jsonb)'::REGPROCEDURE)
      IS DISTINCT FROM '290ca55732b696fcea6d681855d6d5ee'
    OR (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc p
        WHERE p.oid = 'platform.ai_agent_tool_funnel_stats_v1(uuid,text,jsonb)'::REGPROCEDURE)
      IS DISTINCT FROM '96b793669bee0326d5bce21b8564511e' THEN
    RAISE EXCEPTION 'agent_sales_reports_tool_body_drift' USING ERRCODE = '55000';
  END IF;
END
$asr_guard$;

-- Замена фрагмента тела функции: якорь обязан встретиться ровно один раз, иначе миграция падает.
CREATE FUNCTION pg_temp.asr_once(p_body TEXT, p_old TEXT, p_new TEXT, p_label TEXT)
RETURNS TEXT LANGUAGE plpgsql AS $$
BEGIN
  IF length(p_body) - length(replace(p_body, p_old, '')) <> length(p_old) THEN
    RAISE EXCEPTION 'agent_sales_reports_anchor_drift:%', p_label USING ERRCODE = '55000';
  END IF;
  RETURN replace(p_body, p_old, p_new);
END
$$;

-- ---------------------------------------------------------------------------
-- 1. «Звонки»: ядро отчёта без проверки прав, экранная функция — прежние проверки и вызов ядра.
-- ---------------------------------------------------------------------------
DO $asr_telephony$
DECLARE body TEXT;
BEGIN
  SELECT p.prosrc INTO STRICT body FROM pg_catalog.pg_proc p
    WHERE p.oid = 'platform.telephony_report_v1(uuid,date,date)'::REGPROCEDURE;
  body := pg_temp.asr_once(body, $gate$  SELECT a.membership_id INTO v_actor FROM platform.current_actor_authority() a
   WHERE a.organization_id = p_organization_id AND a.platform_role IS DISTINCT FROM 'student' LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'telephony_report_forbidden' USING ERRCODE = '42501';
  END IF;
  v_all := platform_private.staff_can_access(p_organization_id, v_actor.membership_id,
    'telephony.report.read.all', 'organization', p_organization_id);
  IF NOT v_all AND NOT platform_private.staff_can_access(p_organization_id, v_actor.membership_id,
       'telephony.report.read.own', 'organization', p_organization_id) THEN
    RAISE EXCEPTION 'telephony_report_forbidden' USING ERRCODE = '42501';
  END IF;
$gate$, $core$  -- Права проверил вызывающий (обёртка экрана или инструмент директора).
  v_all := p_all;
  SELECT p_membership_id AS membership_id INTO v_actor;
$core$, 'telephony.gate');
  EXECUTE 'CREATE FUNCTION platform_private.telephony_report_core_v1(p_organization_id UUID, p_from DATE, p_to DATE, '
    || 'p_all BOOLEAN, p_membership_id UUID) RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '''' AS '
    || quote_literal(body);
END
$asr_telephony$;

CREATE OR REPLACE FUNCTION platform.telephony_report_v1(
  p_organization_id UUID,
  p_from DATE,
  p_to DATE
) RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor RECORD;
  v_all BOOLEAN;
BEGIN
  IF p_organization_id IS NULL OR p_from IS NULL OR p_to IS NULL OR NOT isfinite(p_from) OR NOT isfinite(p_to)
     OR p_from < DATE '2020-01-01' OR p_to > DATE '2200-01-01' OR p_to < p_from OR p_to - p_from > 365 THEN
    RAISE EXCEPTION 'telephony_report_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT a.membership_id INTO v_actor FROM platform.current_actor_authority() a
   WHERE a.organization_id = p_organization_id AND a.platform_role IS DISTINCT FROM 'student' LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'telephony_report_forbidden' USING ERRCODE = '42501';
  END IF;
  v_all := platform_private.staff_can_access(p_organization_id, v_actor.membership_id,
    'telephony.report.read.all', 'organization', p_organization_id);
  IF NOT v_all AND NOT platform_private.staff_can_access(p_organization_id, v_actor.membership_id,
       'telephony.report.read.own', 'organization', p_organization_id) THEN
    RAISE EXCEPTION 'telephony_report_forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN platform_private.telephony_report_core_v1(p_organization_id, p_from, p_to, v_all, v_actor.membership_id);
END
$$;

-- ---------------------------------------------------------------------------
-- 2. «Долги студентов»: так же.
-- ---------------------------------------------------------------------------
DO $asr_debts$
DECLARE body TEXT;
BEGIN
  SELECT p.prosrc INTO STRICT body FROM pg_catalog.pg_proc p
    WHERE p.oid = 'platform.student_debts_v2(uuid)'::REGPROCEDURE;
  body := pg_temp.asr_once(body, $gate$  SELECT a.organization_id, a.membership_id, a.platform_role INTO v_actor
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
$gate$, $core$  -- Права проверил вызывающий (обёртка экрана или инструмент директора).
$core$, 'debts.gate');
  -- Экран берёт 500 крупнейших строк (в любых валютах), инструменту нужны все: сомы в мелких единицах иначе вытесняют доллары.
  body := pg_temp.asr_once(body, $top$ORDER BY debt_minor DESC, coalesce(case_id, sale_id) LIMIT 500$top$,
    $all$ORDER BY debt_minor DESC, coalesce(case_id, sale_id) LIMIT p_row_limit$all$, 'debts.limit');
  EXECUTE 'CREATE FUNCTION platform_private.student_debts_core_v1(p_organization_id UUID, p_row_limit INTEGER DEFAULT 500) '
    || 'RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '''' AS ' || quote_literal(body);
END
$asr_debts$;

CREATE OR REPLACE FUNCTION platform.student_debts_v2(p_organization_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor RECORD;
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
  RETURN platform_private.student_debts_core_v1(p_organization_id);
END
$$;

-- ---------------------------------------------------------------------------
-- 2б. «Получено за месяц» («Отчёты» → «Главное», 446/499): так же.
-- ---------------------------------------------------------------------------
DO $asr_received$
DECLARE body TEXT;
BEGIN
  SELECT p.prosrc INTO STRICT body FROM pg_catalog.pg_proc p
    WHERE p.oid = 'platform.reports_month_received_v1(uuid,integer,integer)'::REGPROCEDURE;
  body := pg_temp.asr_once(body, $gate$  SELECT a.organization_id, a.membership_id, a.platform_role INTO v_actor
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
$gate$, $core$  -- Права проверил вызывающий (обёртка экрана или инструмент директора).
$core$, 'received.gate');
  EXECUTE 'CREATE FUNCTION platform_private.reports_month_received_core_v1(p_organization_id UUID, p_year INTEGER, '
    || 'p_month INTEGER) RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '''' AS ' || quote_literal(body);
END
$asr_received$;

CREATE OR REPLACE FUNCTION platform.reports_month_received_v1(p_organization_id UUID, p_year INTEGER, p_month INTEGER)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor RECORD;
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
  RETURN platform_private.reports_month_received_core_v1(p_organization_id, p_year, p_month);
END
$$;

REVOKE ALL ON FUNCTION platform_private.telephony_report_core_v1(UUID, DATE, DATE, BOOLEAN, UUID),
  platform_private.student_debts_core_v1(UUID, INTEGER), platform_private.reports_month_received_core_v1(UUID, INTEGER, INTEGER)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
COMMENT ON FUNCTION platform_private.reports_month_received_core_v1(UUID, INTEGER, INTEGER) IS
  'Расчёт «Получено за месяц» (446/499) без проверки прав; зовут только reports_month_received_v1 и инструмент агента sales_report.';
COMMENT ON FUNCTION platform_private.telephony_report_core_v1(UUID, DATE, DATE, BOOLEAN, UUID) IS
  'Расчёт «Звонков» (301) без проверки прав; зовут только telephony_report_v1 и инструмент агента sales_activity.';
COMMENT ON FUNCTION platform_private.student_debts_core_v1(UUID, INTEGER) IS
  'Расчёт «Долгов студентов» (436/499) без проверки прав; зовут только student_debts_v2 и инструмент агента student_debts.';

-- ---------------------------------------------------------------------------
-- 2в. «Сегодня» → «Ждут» (486): какие чаты ждут ответа и чьи они — общее ядро. Экран передаёт переписки, которые читает
--     сотрудник, инструмент директора — все; проверки прав и видимости остаются в экранной функции.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.waiting_chats_core_v1(p_organization_id UUID, p_conversation_ids UUID[])
RETURNS TABLE(id UUID, queue platform.communication_queue, subject TEXT, student_case_id UUID, canonical_client_id UUID,
  canonical_lead_id UUID, current_curator_membership_id UUID, wazzup_channel_id UUID, waiting_since TIMESTAMPTZ,
  case_id UUID, case_curator UUID, section TEXT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $core$
  WITH waiting AS MATERIALIZED (
    SELECT c.id, c.queue, c.subject, c.student_case_id, c.canonical_client_id, c.canonical_lead_id,
      c.current_curator_membership_id, c.wazzup_channel_id, unanswered.created_at AS waiting_since
    FROM platform.communication_conversations AS c
    JOIN LATERAL (
      SELECT m.direction FROM platform.communication_messages AS m
      WHERE m.organization_id = c.organization_id AND m.conversation_id = c.id
      ORDER BY m.created_at DESC, m.id DESC
      LIMIT 1
    ) AS latest ON latest.direction = 'inbound'
    LEFT JOIN LATERAL (
      SELECT m.created_at, m.id FROM platform.communication_messages AS m
      WHERE m.organization_id = c.organization_id AND m.conversation_id = c.id AND m.direction = 'outbound'
      ORDER BY m.created_at DESC, m.id DESC
      LIMIT 1
    ) AS answered ON TRUE
    JOIN LATERAL (
      SELECT m.created_at FROM platform.communication_messages AS m
      WHERE m.organization_id = c.organization_id AND m.conversation_id = c.id AND m.direction = 'inbound'
        AND (answered.id IS NULL OR (m.created_at, m.id) > (answered.created_at, answered.id))
      ORDER BY m.created_at, m.id
      LIMIT 1
    ) AS unanswered ON TRUE
    WHERE c.organization_id = p_organization_id AND (p_conversation_ids IS NULL OR c.id = ANY (p_conversation_ids))
  )
  -- Клиент уже студент: дело переписки или незакрытое дело клиента (как в 470: студент — не новое обращение).
  SELECT w.*, student.id AS case_id, student.current_curator_membership_id AS case_curator,
    CASE WHEN student.id IS NOT NULL OR w.queue = 'curator' THEN 'admissions' ELSE 'sales' END AS section
  FROM waiting AS w
  LEFT JOIN LATERAL (
    SELECT s.id, s.current_curator_membership_id FROM platform.student_cases AS s
    WHERE s.organization_id = p_organization_id
      AND (s.id = w.student_case_id
        OR (w.student_case_id IS NULL AND s.canonical_client_id = w.canonical_client_id AND s.state <> 'closed'))
    ORDER BY s.created_at DESC, s.id
    LIMIT 1
  ) AS student ON TRUE
$core$;

DO $asr_waiting$
DECLARE body TEXT;
BEGIN
  SELECT p.prosrc INTO STRICT body FROM pg_catalog.pg_proc p
    WHERE p.oid = 'platform.staff_waiting_chats_v1(uuid)'::REGPROCEDURE;
  body := pg_temp.asr_once(body, $old$  waiting AS MATERIALIZED (
    SELECT c.id, c.queue, c.subject, c.student_case_id, c.canonical_client_id, c.canonical_lead_id,
      c.current_curator_membership_id, c.wazzup_channel_id, unanswered.created_at AS waiting_since
    FROM platform.communication_conversations AS c
    JOIN LATERAL (
      SELECT m.direction FROM platform.communication_messages AS m
      WHERE m.organization_id = c.organization_id AND m.conversation_id = c.id
      ORDER BY m.created_at DESC, m.id DESC
      LIMIT 1
    ) AS latest ON latest.direction = 'inbound'
    LEFT JOIN LATERAL (
      SELECT m.created_at, m.id FROM platform.communication_messages AS m
      WHERE m.organization_id = c.organization_id AND m.conversation_id = c.id AND m.direction = 'outbound'
      ORDER BY m.created_at DESC, m.id DESC
      LIMIT 1
    ) AS answered ON TRUE
    JOIN LATERAL (
      SELECT m.created_at FROM platform.communication_messages AS m
      WHERE m.organization_id = c.organization_id AND m.conversation_id = c.id AND m.direction = 'inbound'
        AND (answered.id IS NULL OR (m.created_at, m.id) > (answered.created_at, answered.id))
      ORDER BY m.created_at, m.id
      LIMIT 1
    ) AS unanswered ON TRUE
    WHERE c.organization_id = p_organization_id AND c.id IN (SELECT r.id FROM readable AS r)
  ),
  -- Клиент уже студент: дело переписки или незакрытое дело клиента (как в 470: студент — не новое обращение).
  located AS MATERIALIZED (
    SELECT w.*, student.id AS case_id, student.current_curator_membership_id AS case_curator,
      CASE WHEN student.id IS NOT NULL OR w.queue = 'curator' THEN 'admissions' ELSE 'sales' END AS section
    FROM waiting AS w
    LEFT JOIN LATERAL (
      SELECT s.id, s.current_curator_membership_id FROM platform.student_cases AS s
      WHERE s.organization_id = p_organization_id
        AND (s.id = w.student_case_id
          OR (w.student_case_id IS NULL AND s.canonical_client_id = w.canonical_client_id AND s.state <> 'closed'))
      ORDER BY s.created_at DESC, s.id
      LIMIT 1
    ) AS student ON TRUE
  ),
$old$, $new$  -- «Кто ждёт и чей это чат» — общий расчёт с отчётом агента «Директор»: среди переписок, которые читает сотрудник.
  located AS MATERIALIZED (
    SELECT * FROM platform_private.waiting_chats_core_v1(p_organization_id, ARRAY(SELECT r.id FROM readable AS r))
  ),
$new$, 'waiting.chats');
  EXECUTE 'CREATE OR REPLACE FUNCTION platform.staff_waiting_chats_v1(p_organization_id UUID) RETURNS JSONB '
    || 'LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '''' AS ' || quote_literal(body);
END
$asr_waiting$;

REVOKE ALL ON FUNCTION platform_private.waiting_chats_core_v1(UUID, UUID[])
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
COMMENT ON FUNCTION platform_private.waiting_chats_core_v1(UUID, UUID[]) IS
  'Кто ждёт ответа и чей это чат (486) без проверки прав; зовут только staff_waiting_chats_v1 и инструмент агента sales_activity.';

-- Имена менеджеров как в меню «Отчёта продаж» (499): таблица владельца, иначе самое частое написание по всем записям.
-- Один расчёт для sales_report и student_debts: «Асель» и «асель.» — один человек в обоих.
CREATE FUNCTION platform_private.ai_agent_sales_manager_names(p_organization_id UUID)
RETURNS JSONB LANGUAGE SQL STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH spelled AS (
    SELECT platform_private.sales_manager_label_key(r.fields ->> 'manager_label') AS key,
      regexp_replace(btrim(r.fields ->> 'manager_label'), '[[:space:]]+', ' ', 'g') AS tidy, count(*) AS n
    FROM platform_private.sales_register r
    WHERE r.organization_id = p_organization_id AND r.fields ->> 'manager_label' <> '' GROUP BY 1, 2),
  best AS (SELECT DISTINCT ON (s.key) s.key, s.tidy FROM spelled s WHERE s.key <> '' ORDER BY s.key, s.n DESC, s.tidy)
  SELECT COALESCE(jsonb_object_agg(b.key, left(COALESCE(m.display_name, b.tidy), 300)), '{}'::JSONB)
  FROM best b LEFT JOIN platform_private.sales_manager_labels m
    ON m.organization_id = p_organization_id AND m.label_key = b.key AND m.display_name IS NOT NULL
$$;
REVOKE ALL ON FUNCTION platform_private.ai_agent_sales_manager_names(UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;

-- День переноса из amoCRM по Бишкеку: первый, когда перенос сам завёл карточку (дата карточки равна дате сделки); NULL —
-- переноса не было. До него в CRM только открытые на тот день сделки и старая закрытая база, поэтому данные неполные.
-- Этот день и когорта ниже — общие с дашбордом «Сегодня» (izzhackt/evo_AI_CRM#1942): дашборд берёт их отсюда.
CREATE OR REPLACE FUNCTION platform_private.sales_transfer_day_v1(p_organization_id UUID)
RETURNS DATE
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT (min(e.imported_at) AT TIME ZONE 'Asia/Bishkek')::DATE
  FROM platform.external_identifiers AS e
  JOIN platform.leads AS l ON l.organization_id = e.organization_id AND l.id = e.lead_id AND l.created_at = e.observed_at
  WHERE e.organization_id = p_organization_id AND e.source_system = 'amocrm' AND e.external_object_type = 'lead';
$$;
REVOKE ALL ON FUNCTION platform_private.sales_transfer_day_v1(UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
COMMENT ON FUNCTION platform_private.sales_transfer_day_v1(UUID) IS
  'День переноса из amoCRM (NULL — не было); раньше него данные по лидам неполные. Общая с дашбордом «Сегодня».';

-- Когорта продаж с отметками, одна на funnel_stats и дашборд «Сегодня» (план исправлений ИИ-агентов, 5.2: одно определение
-- на число). Кто «новый лид», «квалифицирован» и «передан», решает только когорта «Маркетинга» (485 и 514); здесь к ней
-- добавлены отметки: imported — карточку завёл перенос из amoCRM; from_calls — телефония по звонку с незнакомого номера;
-- meeting и met — стоит на шаге встречи или записан переход в него или из него; stage_changed — есть записанная смена этапа.
-- Прав не проверяет: закрыта для всех ролей, вызывают её только функции со своей проверкой.
-- Один лид когорты — одна строка. Дни считаются по Бишкеку, как в «Маркетинге».
CREATE FUNCTION platform_private.sales_cohort_facts_v1(p_organization_id UUID, p_from DATE, p_to DATE)
RETURNS TABLE (lead_id UUID, created_at TIMESTAMPTZ, day DATE, owner_membership_id UUID, client_name TEXT, client_phone TEXT,
  source_key TEXT, stage TEXT, lead_stage_key TEXT, lifecycle_state TEXT, interest_direction TEXT, qualified BOOLEAN,
  handed_off BOOLEAN, meeting BOOLEAN, met BOOLEAN, stage_changed BOOLEAN, imported BOOLEAN, from_calls BOOLEAN)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH cohort AS MATERIALIZED (
    SELECT c.lead_id, c.created_at, c.owner_membership_id, c.client_name, c.client_phone, c.source_key, c.stage,
      c.lifecycle_state::TEXT AS lifecycle_state, c.qualified, c.handed_off
    FROM platform_private.marketing_cohort(p_organization_id, p_from, p_to) AS c
  ), marks AS MATERIALIZED (
    SELECT e.lead_id,
      bool_or(e.source_system = 'amocrm' AND e.external_object_type = 'lead' AND e.observed_at = c.created_at) AS imported,
      bool_or(e.source_system = 'beeline_pbx' AND e.external_object_type = 'call_lead') AS auto_call
    FROM cohort AS c
    JOIN platform.external_identifiers AS e ON e.organization_id = p_organization_id AND e.lead_id = c.lead_id
    GROUP BY e.lead_id
  ), history AS MATERIALIZED (
    -- Записанные смены этапа: та же проверка «этап действительно сменился», что у квалификации в 485.
    SELECT r.lead_id,
      bool_or(r.desired_stage_key IN ('meeting_scheduled', 'meeting_completed', 'meeting_no_show')
        OR ae.before_state->>'stage_key' IN ('meeting_scheduled', 'meeting_completed', 'meeting_no_show')) AS meeting,
      bool_or(r.desired_stage_key = 'meeting_completed' OR ae.before_state->>'stage_key' = 'meeting_completed') AS completed
    FROM platform_private.sales_lead_workflow_receipts AS r
    JOIN platform.audit_events AS ae ON ae.request_id = r.request_id AND ae.action = 'lead.sales.workflow.changed'
      AND ae.resource_id = r.lead_id
    WHERE r.organization_id = p_organization_id AND r.lead_id IN (SELECT cc.lead_id FROM cohort AS cc)
      AND ae.before_state->>'stage_key' IS DISTINCT FROM ae.after_state->>'stage_key'
    GROUP BY r.lead_id
  )
  SELECT c.lead_id, c.created_at, (c.created_at AT TIME ZONE 'Asia/Bishkek')::DATE, c.owner_membership_id, c.client_name,
    c.client_phone, c.source_key, c.stage, l.stage_key, c.lifecycle_state, l.interest_direction, c.qualified, c.handed_off,
    coalesce(l.stage_key IN ('meeting_scheduled', 'meeting_completed', 'meeting_no_show'), FALSE) OR coalesce(h.meeting, FALSE),
    coalesce(l.stage_key = 'meeting_completed', FALSE) OR coalesce(h.completed, FALSE),
    h.lead_id IS NOT NULL,
    coalesce(m.imported, FALSE),
    coalesce(NOT coalesce(m.imported, FALSE) AND c.source_key = 'phone_call' AND m.auto_call, FALSE)
  FROM cohort AS c
  JOIN platform.leads AS l ON l.organization_id = p_organization_id AND l.id = c.lead_id
  LEFT JOIN marks AS m ON m.lead_id = c.lead_id
  LEFT JOIN history AS h ON h.lead_id = c.lead_id
$$;
REVOKE ALL ON FUNCTION platform_private.sales_cohort_facts_v1(UUID, DATE, DATE)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
COMMENT ON FUNCTION platform_private.sales_cohort_facts_v1(UUID, DATE, DATE) IS
  'Когорта новых лидов «Маркетинга» с отметками встреч, переноса и телефонии, без проверки прав; funnel_stats и «Сегодня».';

-- Входы лида в этап: подтверждённые смены (квитанция и запись журнала с другим этапом, правило 111). NULL — все лиды.
-- Один расчёт для «движения по этапам» и «дней на этапе» воронки и для переходов на «Сотрудничество» в отчёте B2B.
CREATE FUNCTION platform_private.sales_stage_entries_v1(p_organization_id UUID, p_lead_ids UUID[])
RETURNS TABLE (lead_id UUID, stage_key TEXT, entered_at TIMESTAMPTZ, version BIGINT, request_id UUID)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT r.lead_id, r.desired_stage_key, r.created_at, r.resulting_workflow_version, r.request_id
  FROM platform_private.sales_lead_workflow_receipts AS r
  JOIN platform.audit_events AS e ON e.request_id = r.request_id AND e.organization_id = r.organization_id
    AND e.resource_type = 'lead' AND e.resource_id = r.lead_id AND e.action = 'lead.sales.workflow.changed'
  WHERE r.organization_id = p_organization_id AND (p_lead_ids IS NULL OR r.lead_id = ANY (p_lead_ids))
    AND e.before_state ->> 'stage_key' <> e.after_state ->> 'stage_key'
$$;
REVOKE ALL ON FUNCTION platform_private.sales_stage_entries_v1(UUID, UUID[])
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
COMMENT ON FUNCTION platform_private.sales_stage_entries_v1(UUID, UUID[]) IS
  'Подтверждённые входы лидов в этапы, без проверки прав; зовут только инструменты агента funnel_stats и b2b_report.';

-- ---------------------------------------------------------------------------
-- 3. sales_report: те же строки, что у страницы «Отчёт продаж» за эти месяцы (по дате продажи, без архива). Суммы, долг
--    по курсу EVO, менеджеров и отказы считает приложение теми же функциями, что страница. Персональные поля пустые.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION platform.ai_agent_tool_sales_report_v1(p_organization_id UUID, p_agent_key TEXT, p_args JSONB)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  a platform_private.ai_agents; v_from DATE; v_to DATE; v_end DATE; v_rows JSONB; v_undated BIGINT; v_managers JSONB;
  v_targets JSONB; v_received JSONB; v_signed_from DATE; v_signed_to DATE;
BEGIN
  a := platform_private.ai_agent_tool_begin(p_organization_id, p_agent_key, 'sales_report', p_args);
  IF a.key <> 'director' THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  BEGIN
    v_from := (p_args ->> 'from_month' || '-01')::DATE;
    v_to := (COALESCE(p_args ->> 'to_month', p_args ->> 'from_month') || '-01')::DATE;
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023';
  END;
  IF v_to < v_from OR v_to > v_from + INTERVAL '36 months' THEN
    RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023';
  END IF;
  v_end := (v_to + INTERVAL '1 month' - INTERVAL '1 day')::DATE;
  -- Отбор по дате продажи внутри месяцев (отчёт за день и неделю).
  IF p_args ? 'signed_from' THEN v_signed_from := platform_private.ai_agent_arg_date(p_args, 'signed_from'); END IF;
  IF p_args ? 'signed_to' THEN v_signed_to := platform_private.ai_agent_arg_date(p_args, 'signed_to'); END IF;
  IF v_signed_from < v_from OR v_signed_from > v_end OR v_signed_to < v_from OR v_signed_to > v_end
    OR v_signed_to < v_signed_from THEN
    RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023';
  END IF;

  SELECT COALESCE(jsonb_agg(x.row || jsonb_build_object(
      'applicant_name', '—', 'phone', '', 'parent_name', '', 'parent_phone', '', 'notes', '', 'contract_number', '',
      'status_raw', '', 'receipt_note', '', 'receipts', '[]'::JSONB,
      -- Пустота «стоимости» и «оплаты» решает, считается ли долг; сам текст не отдаётся.
      'service_cost_raw', CASE WHEN regexp_replace(COALESCE(x.row ->> 'service_cost_raw', ''), '[\s\u00a0\ufeff]+', '', 'g') <> ''
        THEN '—' ELSE '' END,
      'paid_raw', CASE WHEN regexp_replace(COALESCE(x.row ->> 'paid_raw', ''), '[\s\u00a0\ufeff]+', '', 'g') <> ''
        THEN '—' ELSE '' END,
      'extra_payments', COALESCE((SELECT jsonb_agg(e.value || jsonb_build_object('note', '') ORDER BY e.n)
        FROM jsonb_array_elements(x.row -> 'extra_payments') WITH ORDINALITY AS e(value, n)), '[]'::JSONB),
      'withdrawal', CASE WHEN jsonb_typeof(x.row -> 'withdrawal') = 'object'
        THEN (x.row -> 'withdrawal') || jsonb_build_object('note', NULL, 'by', '') ELSE NULL END)
    ORDER BY x.id), '[]'::JSONB)
  INTO v_rows
  FROM (SELECT r.id, platform_private.sales_register_row_v4(r) AS row FROM platform_private.sales_register r
    WHERE r.organization_id = p_organization_id AND NOT r.archived
      AND NULLIF(r.fields ->> 'signing_date', '')::DATE
        BETWEEN COALESCE(v_signed_from, v_from) AND COALESCE(v_signed_to, v_end)) x;

  -- Записи без даты продажи в суммы не входят (на странице — отдельный срез «без даты»).
  SELECT count(*) INTO v_undated FROM platform_private.sales_register r
  WHERE r.organization_id = p_organization_id AND NOT r.archived AND r.withdrawal_kind IS NULL
    AND r.report_month BETWEEN v_from AND v_to AND NULLIF(r.fields ->> 'signing_date', '') IS NULL;

  v_managers := platform_private.ai_agent_sales_manager_names(p_organization_id);

  -- План отдела (без менеджера) и планы менеджеров: сводка экрана читает оба.
  SELECT COALESCE(jsonb_agg(jsonb_build_object('month', to_char(t.report_month, 'YYYY-MM'), 'manager_label', t.manager_label,
      'target', t.target_count) ORDER BY t.report_month, t.manager_label NULLS FIRST), '[]'::JSONB) INTO v_targets
  FROM platform_private.sales_register_targets t
  WHERE t.organization_id = p_organization_id AND t.report_month BETWEEN v_from AND v_to;

  -- «Получено за месяц» по каждому месяцу периода: тем же расчётом, что «Отчёты» → «Главное».
  SELECT COALESCE(jsonb_agg(jsonb_build_object('month', to_char(m.month, 'YYYY-MM'), 'currency', t.value ->> 'currency',
      'amount', platform_private.ai_agent_money((t.value ->> 'received_minor')::NUMERIC),
      'students', (t.value ->> 'student_count')::BIGINT) ORDER BY m.month, t.value ->> 'currency'), '[]'::JSONB)
  INTO v_received
  FROM generate_series(v_from::TIMESTAMP, v_to::TIMESTAMP, INTERVAL '1 month') AS m(month)
  CROSS JOIN LATERAL jsonb_array_elements(platform_private.reports_month_received_core_v1(p_organization_id,
    EXTRACT(YEAR FROM m.month)::INTEGER, EXTRACT(MONTH FROM m.month)::INTEGER) -> 'totals') AS t(value);

  RETURN jsonb_build_object('from_month', to_char(v_from, 'YYYY-MM'), 'to_month', to_char(v_to, 'YYYY-MM'),
    'group_by', COALESCE(p_args ->> 'group_by', 'month'), 'signed_from', v_signed_from, 'signed_to', v_signed_to,
    'rows', v_rows, 'undated', v_undated,
    'rates', platform_private.sales_fx_rates_payload(p_organization_id), 'managers', v_managers, 'targets', v_targets,
    'received', v_received);
END
$$;

-- ---------------------------------------------------------------------------
-- 4. funnel_stats: новые лиды и конверсия — когорта «Маркетинга» (485; тестовые входят, как там). «На сейчас» (открытые,
--    шаги, застрявшие) — без тестовых (385); этап и «дней на этапе» — как на доске (последний подтверждённый вход в
--    текущий этап, иначе создание); переданные — `sales_lead_handoffs` (247), в открытые и зависшие не входят.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION platform.ai_agent_tool_funnel_stats_v1(p_organization_id UUID, p_agent_key TEXT, p_args JSONB)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  a platform_private.ai_agents; v_from DATE; v_to DATE; v_from_ts TIMESTAMPTZ; v_to_ts TIMESTAMPTZ;
  v_today DATE := (clock_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE;
  v_direction TEXT; v_out JSONB;
  -- Данные за дни до переноса неполные: период, который их захватывает, помечается (правило дашборда «Сегодня»).
  v_transfer DATE := platform_private.sales_transfer_day_v1(p_organization_id);
BEGIN
  a := platform_private.ai_agent_tool_begin(p_organization_id, p_agent_key, 'funnel_stats', p_args);
  IF a.key <> 'director' THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  v_from := platform_private.ai_agent_arg_date(p_args, 'from');
  v_to := platform_private.ai_agent_arg_date(p_args, 'to');
  IF v_to < v_from OR v_to > v_from + 800 THEN
    RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023';
  END IF;
  v_from_ts := v_from::TIMESTAMP AT TIME ZONE 'Asia/Bishkek';
  v_to_ts := (v_to + 1)::TIMESTAMP AT TIME ZONE 'Asia/Bishkek';
  -- У лида Европа записана как EU (143), в инструментах она называется EUROPE.
  v_direction := CASE p_args ->> 'direction' WHEN 'EUROPE' THEN 'EU' ELSE p_args ->> 'direction' END;

  WITH
  -- Перенесённые из amoCRM: карточку завёл сам перенос (дата карточки — дата сделки); сделка, дописанная в уже бывшую
  -- карточку, не считается. Их источник не переносился, поэтому в отчёте он — previous_crm, и в отборе по источнику тоже.
  transferred AS MATERIALIZED (
    SELECT DISTINCT e.lead_id
    FROM platform.external_identifiers e
    JOIN platform.leads l ON l.organization_id = e.organization_id AND l.id = e.lead_id AND l.created_at = e.observed_at
    WHERE e.organization_id = p_organization_id AND e.source_system = 'amocrm' AND e.external_object_type = 'lead'),
  scope AS MATERIALIZED (
    SELECT l.id, l.lifecycle_state::TEXT AS lifecycle, l.stage_key, l.source_key, l.created_at,
      l.current_owner_membership_id AS owner_id, l.next_action_due_date AS due_on
    FROM platform.leads l
    LEFT JOIN transferred t ON t.lead_id = l.id
    WHERE l.organization_id = p_organization_id AND NOT l.is_test
      -- Лид, закрытый кнопкой «Это партнёр», не лид продаж (514, как в прежней функции).
      AND NOT platform_private.lead_is_partner(l.organization_id, l.id)
      AND (NOT p_args ? 'source'
        OR CASE WHEN t.lead_id IS NULL THEN l.source_key ELSE 'previous_crm' END = p_args ->> 'source')
      AND (NOT p_args ? 'direction' OR l.interest_direction = v_direction)),
  handed AS MATERIALIZED (
    SELECT DISTINCT h.lead_id FROM platform_private.sales_lead_handoffs(p_organization_id,
      ARRAY(SELECT s.id FROM scope s WHERE s.lifecycle = 'open')) h),
  entries AS MATERIALIZED (
    SELECT * FROM platform_private.sales_stage_entries_v1(p_organization_id, ARRAY(SELECT s.id FROM scope s))),
  last_entry AS MATERIALIZED (
    SELECT DISTINCT ON (e.lead_id, e.stage_key) e.lead_id, e.stage_key, e.entered_at
    FROM entries e ORDER BY e.lead_id, e.stage_key, e.version DESC, e.request_id DESC),
  live AS MATERIALIZED (
    SELECT s.id, s.stage_key, s.owner_id, s.due_on,
      -- Лид первого этапа без ответственного никому не распределён: это «Неразобранное», а не «Лид распределён».
      CASE WHEN s.stage_key = 'new' AND s.owner_id IS NULL THEN 'unsorted' ELSE s.stage_key END AS stage_shown,
      v_today - (COALESCE(le.entered_at, s.created_at) AT TIME ZONE 'Asia/Bishkek')::DATE AS stage_days,
      le.lead_id IS NULL AS no_movement_record
    FROM scope s
    LEFT JOIN last_entry le ON le.lead_id = s.id AND le.stage_key = s.stage_key
    WHERE s.lifecycle = 'open' AND s.id NOT IN (SELECT h.lead_id FROM handed h)),
  moved AS MATERIALIZED (
    SELECT DISTINCT e.lead_id, e.stage_key FROM entries e WHERE e.entered_at >= v_from_ts AND e.entered_at < v_to_ts),
  -- Пачка — 10 и больше закрытий одним человеком за минуту: действие по списку, а не разбор лидов по одному (считается
  -- до отбора по источнику и направлению, чтобы отбор не прятал пачку).
  closed_all AS MATERIALIZED (
    SELECT e.resource_id, e.after_state ->> 'reason' AS reason, (e.created_at AT TIME ZONE 'Asia/Bishkek')::DATE AS day,
      count(*) OVER (PARTITION BY e.actor_principal, date_trunc('minute', e.created_at)) >= 10 AS bulk
    FROM platform.audit_events e
    WHERE e.organization_id = p_organization_id AND e.action = 'lead.lifecycle.change' AND e.resource_type = 'lead'
      AND e.after_state ->> 'lifecycle' = 'closed' AND e.created_at >= v_from_ts AND e.created_at < v_to_ts),
  closed AS MATERIALIZED (
    SELECT ca.reason, ca.day, ca.bulk FROM closed_all ca WHERE ca.resource_id IN (SELECT s.id FROM scope s)),
  -- Новые лиды периода с отметками: общая с дашбордом «Сегодня» когорта (в ней «Маркетинг», 485 и 514). Перенесённые из
  -- amoCRM — настоящие обращения периода (дата карточки равна дате сделки): они в итоге; вне итога только карточки, что
  -- телефония завела по звонку с незнакомого номера (from_calls).
  facts AS MATERIALIZED (
    SELECT c.lead_id AS id, c.owner_membership_id AS owner_id, c.qualified, c.handed_off AS handed, c.imported, c.from_calls,
      c.meeting, c.met,
      -- Источник перенесённых не переносился (в базе у всех «other»): в источниках они отдельной строкой, как на «Сегодня».
      CASE WHEN c.imported THEN 'previous_crm' ELSE c.source_key END AS source_shown,
      CASE WHEN c.stage = 'new' AND c.owner_membership_id IS NULL THEN 'unsorted' ELSE c.stage END AS stage,
      -- Перенесённый, закрытый без единой записанной смены этапа и не считающийся квалифицированным: был ли он им до
      -- переноса, CRM не знает.
      c.imported AND c.lifecycle_state = 'disqualified' AND NOT c.stage_changed AND NOT c.qualified AS closed_without_history
    FROM platform_private.sales_cohort_facts_v1(p_organization_id, v_from, v_to) AS c
    WHERE (NOT p_args ? 'source'
        OR CASE WHEN c.imported THEN 'previous_crm' ELSE c.source_key END = p_args ->> 'source')
      AND (NOT p_args ? 'direction' OR c.interest_direction = v_direction)),
  parts AS (
    SELECT v.part, jsonb_build_object('leads', count(f.id), 'qualified', count(*) FILTER (WHERE f.qualified),
        'meeting', count(*) FILTER (WHERE f.meeting), 'met', count(*) FILTER (WHERE f.met),
        'handed', count(*) FILTER (WHERE f.handed))
      || CASE WHEN v.part = 'previous_crm'
          THEN jsonb_build_object('closed_without_history', count(*) FILTER (WHERE f.closed_without_history))
          ELSE '{}'::JSONB END AS counts
    FROM (VALUES ('main'), ('previous_crm'), ('calls'), ('with_calls')) AS v(part)
    LEFT JOIN facts f ON CASE v.part WHEN 'main' THEN NOT f.from_calls WHEN 'previous_crm' THEN f.imported
      WHEN 'calls' THEN f.from_calls ELSE TRUE END
    GROUP BY v.part),
  owner_keys AS (
    SELECT owner_id FROM facts WHERE NOT from_calls UNION SELECT owner_id FROM live
    UNION SELECT s.owner_id FROM moved m JOIN scope s ON s.id = m.lead_id),
  by_owner AS (
    SELECT COALESCE(platform_private.ai_agent_member_name(p_organization_id, k.owner_id), 'Без ответственного') AS owner,
      (SELECT jsonb_build_object('leads', count(*), 'qualified', count(*) FILTER (WHERE f.qualified),
          'meeting', count(*) FILTER (WHERE f.meeting), 'met', count(*) FILTER (WHERE f.met),
          'handed', count(*) FILTER (WHERE f.handed))
        FROM facts f WHERE NOT f.from_calls AND f.owner_id IS NOT DISTINCT FROM k.owner_id) AS cohort,
      (SELECT count(*) FROM live v WHERE v.owner_id IS NOT DISTINCT FROM k.owner_id) AS open,
      (SELECT count(*) FROM live v WHERE v.owner_id IS NOT DISTINCT FROM k.owner_id AND v.stage_days > 7) AS stuck,
      (SELECT count(*) FROM live v WHERE v.owner_id IS NOT DISTINCT FROM k.owner_id AND v.due_on < v_today) AS overdue_step,
      (SELECT count(*) FROM live v WHERE v.owner_id IS NOT DISTINCT FROM k.owner_id AND v.due_on IS NULL) AS no_step,
      (SELECT count(DISTINCT m.lead_id) FROM moved m JOIN scope s ON s.id = m.lead_id
        WHERE s.owner_id IS NOT DISTINCT FROM k.owner_id) AS moved_leads,
      (SELECT count(*) FROM moved m JOIN scope s ON s.id = m.lead_id
        WHERE s.owner_id IS NOT DISTINCT FROM k.owner_id AND m.stage_key = 'qualified') AS qualified_entries,
      (SELECT count(*) FROM moved m JOIN scope s ON s.id = m.lead_id
        WHERE s.owner_id IS NOT DISTINCT FROM k.owner_id AND m.stage_key = 'meeting_scheduled') AS meetings_scheduled,
      (SELECT count(*) FROM moved m JOIN scope s ON s.id = m.lead_id
        WHERE s.owner_id IS NOT DISTINCT FROM k.owner_id AND m.stage_key = 'meeting_completed') AS meetings_done,
      (SELECT count(*) FROM moved m JOIN scope s ON s.id = m.lead_id
        WHERE s.owner_id IS NOT DISTINCT FROM k.owner_id AND m.stage_key = 'meeting_no_show') AS meetings_no_show
    FROM owner_keys k)
  SELECT jsonb_build_object(
    'period', jsonb_build_object('from', v_from, 'to', v_to),
    'incomplete_history', CASE WHEN v_from < v_transfer THEN jsonb_build_object('complete_from', v_transfer, 'note',
        'Обращения до ' || to_char(v_transfer, 'DD.MM.YYYY') || ' неполные: из прежней системы перенесены только '
        || 'открытые на день переноса сделки и старая закрытая база, истории этапов нет. Встречи и квалификация за эти '
        || 'дни занижены, конверсия неточна: по ним не оценить работу менеджеров и не судить о росте или падении.') END,
    'cohort', (SELECT jsonb_build_object('rule',
          'новые лиды периода — как считает «Маркетинг»: созданные в эти дни по Бишкеку, без технических карточек '
          || '«Отчёта продаж», прямого добавления студента и закрытых как «Это партнёр» (тестовые входят). Лиды на этапе '
          || '«Сотрудничество» входят и считаются квалифицированными. Перенесённые из прежней системы входят '
          || '(сколько их — of_them_from_previous_crm), не входят только карточки, что телефония завела по звонку '
          || '(from_calls); with_calls — вместе с ними, это числа «Маркетинга». qualified — стоит на этапе «Лид '
          || 'квалифицирован» или дальше, переходил в него или передан; meeting и met — встреча назначена и проведена по '
          || 'отметке этапа; handed — передан куратору (передача завершена, куратор взял дело или лид стал студентом). '
          || 'История этапов до переноса не переносилась: у перенесённых виден этап, на котором их перенесли, и смены '
          || 'после, поэтому meeting и met по ним неполные; про closed_without_history (закрыты без записей и не '
          || 'квалифицированы) неизвестно, были ли они квалифицированы раньше. Источник перенесённых не переносился: в '
          || 'by_source они отдельной строкой. Это не «Отчёт продаж» → «Динамика по дням»: там только открытые лиды')
        || p.counts FROM parts p WHERE p.part = 'main')
      || jsonb_build_object(
        'of_them_from_previous_crm', (SELECT p.counts FROM parts p WHERE p.part = 'previous_crm'),
        'from_calls', (SELECT p.counts FROM parts p WHERE p.part = 'calls'),
        'with_calls', (SELECT p.counts FROM parts p WHERE p.part = 'with_calls')),
    'by_source', COALESCE((SELECT jsonb_agg(jsonb_build_object('source', g.source_shown, 'leads', g.leads,
        'qualified', g.qualified, 'meeting', g.meeting, 'met', g.met, 'handed', g.handed) ORDER BY g.leads DESC, g.source_shown)
      FROM (SELECT source_shown, count(*) AS leads, count(*) FILTER (WHERE qualified) AS qualified,
          count(*) FILTER (WHERE meeting) AS meeting, count(*) FILTER (WHERE met) AS met,
          count(*) FILTER (WHERE handed) AS handed
        FROM facts WHERE NOT from_calls GROUP BY source_shown) g), '[]'::JSONB),
    'by_stage', COALESCE((SELECT jsonb_agg(jsonb_build_object('stage', g.stage, 'count', g.n) ORDER BY g.n DESC, g.stage)
      FROM (SELECT stage, count(*) AS n FROM facts WHERE NOT from_calls GROUP BY stage) g), '[]'::JSONB),
    'stage_entries', COALESCE((SELECT jsonb_agg(jsonb_build_object('stage', g.stage_key, 'leads', g.n) ORDER BY g.n DESC, g.stage_key)
      FROM (SELECT stage_key, count(*) AS n FROM moved GROUP BY stage_key) g), '[]'::JSONB),
    'closed', jsonb_build_object(
      'count', (SELECT count(*) FROM closed),
      'by_reason', COALESCE((SELECT jsonb_object_agg(g.reason, g.n)
        FROM (SELECT COALESCE(reason, 'unknown') AS reason, count(*) AS n FROM closed GROUP BY 1) g), '{}'::JSONB),
      'largest_day', (SELECT jsonb_build_object('date', g.day, 'count', g.n)
        FROM (SELECT day, count(*) AS n FROM closed GROUP BY day ORDER BY count(*) DESC, day DESC LIMIT 1) g),
      'bulk', (SELECT jsonb_build_object('count', count(*), 'days', jsonb_agg(DISTINCT c.day ORDER BY c.day), 'note',
          'Закрыты пачками (10 и больше за минуту одним действием): это не разбор лидов по одному. Не считай это '
          || 'изменением спроса и не оценивай по этим закрытиям менеджеров.')
        FROM closed c WHERE c.bulk HAVING count(*) > 0)),
    'open_now', (SELECT jsonb_build_object('rule', 'открытые лиды без переданных куратору и без тестовых; всего — как на доске '
          || '«Продажи». «Неразобранное» — все новые без ответственного, как в воронке «Динамики по дням»; в колонке доски с '
          || 'этим названием только лиды с чатом, остальные доска показывает в «Лид распределён»',
        'total', count(*), 'unassigned', count(*) FILTER (WHERE owner_id IS NULL),
        'overdue_step', count(*) FILTER (WHERE due_on < v_today), 'due_today', count(*) FILTER (WHERE due_on = v_today),
        'no_step', count(*) FILTER (WHERE due_on IS NULL),
        'by_stage', COALESCE((SELECT jsonb_agg(jsonb_build_object('stage', g.stage_shown, 'count', g.n) ORDER BY g.n DESC, g.stage_shown)
          FROM (SELECT stage_shown, count(*) AS n FROM live GROUP BY stage_shown) g), '[]'::JSONB),
        -- Кого догонять: шаг на сегодня и просроченный; у каждого ответственного свои двадцать, чтобы никто не выпал.
        'follow_up_rule', 'до 20 лидов на ответственного: сначала шаг на сегодня, потом просроченные с самых давних; всего '
          || 'таких лидов — overdue_step + due_today',
        'follow_up', COALESCE((SELECT jsonb_agg(jsonb_build_object('lead_id', f.id, 'name', c.display_name, 'stage', f.stage_shown,
            'due', f.due_on, 'owner', platform_private.ai_agent_member_name(p_organization_id, f.owner_id))
            ORDER BY (f.due_on = v_today) DESC, f.due_on, f.id)
          FROM (SELECT q.*, row_number() OVER (PARTITION BY q.owner_id ORDER BY (q.due_on = v_today) DESC, q.due_on, q.id) AS place
            FROM live q WHERE q.due_on <= v_today) f
          JOIN platform.leads x ON x.organization_id = p_organization_id AND x.id = f.id
          LEFT JOIN platform.clients c ON c.organization_id = x.organization_id AND c.id = x.client_id
          WHERE f.place <= 20), '[]'::JSONB))
      FROM live),
    'stuck', (SELECT jsonb_build_object('rule',
          'без движения по этапам больше 7 дней (со входа в текущий этап, без записи о входе — с создания лида)',
        'count', count(*) FILTER (WHERE stage_days > 7), 'open_total', count(*),
        'share', CASE WHEN count(*) > 0 THEN round(count(*) FILTER (WHERE stage_days > 7)::NUMERIC / count(*), 4) END,
        'without_recorded_movement', count(*) FILTER (WHERE stage_days > 7 AND no_movement_record),
        'by_stage', COALESCE((SELECT jsonb_agg(jsonb_build_object('stage', g.stage_shown, 'count', g.n) ORDER BY g.n DESC, g.stage_shown)
          FROM (SELECT stage_shown, count(*) AS n FROM live WHERE stage_days > 7 GROUP BY stage_shown) g), '[]'::JSONB),
        'oldest', COALESCE((SELECT jsonb_agg(jsonb_build_object('lead_id', o.id, 'stage', o.stage_shown, 'days', o.stage_days,
            'owner', platform_private.ai_agent_member_name(p_organization_id, o.owner_id)) ORDER BY o.stage_days DESC, o.id)
          FROM (SELECT * FROM live WHERE stage_days > 7 ORDER BY stage_days DESC, id LIMIT 10) o), '[]'::JSONB))
      FROM live),
    'stage_entries_rule', 'сколько лидов переходили в этап за период (по журналу смен этапа)',
    'by_owner_rule', 'по нынешнему ответственному лида; cohort — его новые лиды периода по тому же определению, что сверху; '
      || 'qualified_entries и meetings_* — его лиды, переходившие в этап за период (работа за период, не конверсия)',
    'by_owner', COALESCE((SELECT jsonb_agg(to_jsonb(o) ORDER BY o.open DESC, o.owner) FROM by_owner o), '[]'::JSONB))
  INTO v_out;
  RETURN v_out;
END
$$;

-- ---------------------------------------------------------------------------
-- 5. sales_activity: ждущие ответа чаты сейчас (правило «Сегодня» → «Ждут», 486), скорость первого ответа в новых чатах
--    периода (рабочие часы из настроек телефонии) и «Звонки» периода без номеров.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.ai_agent_tool_sales_activity_v1(p_organization_id UUID, p_agent_key TEXT, p_args JSONB)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  a platform_private.ai_agents; v_from DATE; v_to DATE; v_from_ts TIMESTAMPTZ; v_to_ts TIMESTAMPTZ;
  v_now TIMESTAMPTZ := clock_timestamp(); v_settings platform_private.telephony_settings; v_day_minutes BIGINT;
  v_chats JSONB; v_calls JSONB;
BEGIN
  a := platform_private.ai_agent_tool_begin(p_organization_id, p_agent_key, 'sales_activity', p_args);
  IF a.key <> 'director' THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  v_from := platform_private.ai_agent_arg_date(p_args, 'from');
  v_to := platform_private.ai_agent_arg_date(p_args, 'to');
  IF v_from < DATE '2020-01-01' OR v_to < v_from OR v_to - v_from > 365 THEN
    RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023';
  END IF;
  v_from_ts := v_from::TIMESTAMP AT TIME ZONE 'Asia/Bishkek';
  v_to_ts := (v_to + 1)::TIMESTAMP AT TIME ZONE 'Asia/Bishkek';
  SELECT * INTO v_settings FROM platform_private.telephony_settings t WHERE t.organization_id = p_organization_id;
  v_day_minutes := COALESCE(floor(extract(epoch FROM (v_settings.work_to - v_settings.work_from)) / 60)::BIGINT, 1440);

  WITH
  -- Переписки продаж для скорости первого ответа: без очереди куратора (своего экрана у этой скорости нет).
  chats AS MATERIALIZED (
    SELECT c.id, l.current_owner_membership_id AS owner_id, COALESCE(l.is_test, FALSE) AS is_test
    FROM platform.communication_conversations c
    LEFT JOIN platform.leads l ON l.organization_id = c.organization_id AND l.id = c.canonical_lead_id
    WHERE c.organization_id = p_organization_id AND c.queue::TEXT <> 'curator'),
  -- Ждущие ответа — тот же расчёт, что у «Сегодня» → «Ждут», раздел продаж.
  waiting AS MATERIALIZED (
    SELECT w.id, w.canonical_lead_id AS lead_id, l.current_owner_membership_id AS owner_id,
      l.lifecycle_state::TEXT AS lifecycle, w.waiting_since AS since
    FROM platform_private.waiting_chats_core_v1(p_organization_id, NULL) w
    LEFT JOIN platform.leads l ON l.organization_id = p_organization_id AND l.id = w.canonical_lead_id
    WHERE w.section = 'sales'),
  new_chats AS MATERIALIZED (
    SELECT c.id, c.owner_id, f.created_at AS first_at
    FROM chats c
    JOIN LATERAL (SELECT m.created_at, m.direction FROM platform.communication_messages m
      WHERE m.organization_id = p_organization_id AND m.conversation_id = c.id
      ORDER BY m.created_at, m.id LIMIT 1) f
      ON f.direction = 'inbound' AND f.created_at >= v_from_ts AND f.created_at < v_to_ts
    -- Чат партнёра (514) не новый клиент: в скорости первого ответа продаж его нет.
    WHERE NOT c.is_test AND NOT platform_private.b2b_partner_chat(p_organization_id, c.id)),
  replies AS MATERIALIZED (
    SELECT n.id, n.owner_id, r.created_at AS reply_at,
      CASE WHEN r.created_at IS NULL THEN NULL
        WHEN v_settings.organization_id IS NULL THEN floor(extract(epoch FROM r.created_at - n.first_at) / 60)::BIGINT
        ELSE platform_private.telephony_work_seconds_between(n.first_at, r.created_at,
          v_settings.working_days, v_settings.work_from, v_settings.work_to) / 60 END AS minutes
    FROM new_chats n
    LEFT JOIN LATERAL (SELECT m.created_at FROM platform.communication_messages m
      WHERE m.organization_id = p_organization_id AND m.conversation_id = n.id AND m.direction = 'outbound'
        AND m.created_at >= n.first_at
      ORDER BY m.created_at, m.id LIMIT 1) r ON TRUE)
  SELECT jsonb_build_object(
    'waiting_chats', (SELECT jsonb_build_object(
        'rule', 'как «Сегодня» → «Ждут»: последнее сообщение от клиента, мы не ответили; клиент ещё не студент; сейчас',
        'total', count(*),
        'b2b_partner_chats', count(*) FILTER (WHERE platform_private.b2b_partner_chat(p_organization_id, w.id)),
        'by_age', jsonb_build_object(
          'under_1h', count(*) FILTER (WHERE v_now - w.since < INTERVAL '1 hour'),
          'from_1h_to_24h', count(*) FILTER (WHERE v_now - w.since >= INTERVAL '1 hour' AND v_now - w.since < INTERVAL '24 hours'),
          'from_1d_to_3d', count(*) FILTER (WHERE v_now - w.since >= INTERVAL '24 hours' AND v_now - w.since < INTERVAL '3 days'),
          'from_3d_to_7d', count(*) FILTER (WHERE v_now - w.since >= INTERVAL '3 days' AND v_now - w.since < INTERVAL '7 days'),
          'over_7d', count(*) FILTER (WHERE v_now - w.since >= INTERVAL '7 days')),
        'on_closed_leads', count(*) FILTER (WHERE w.lifecycle <> 'open'),
        'unassigned', count(*) FILTER (WHERE w.owner_id IS NULL),
        'by_owner', COALESCE((SELECT jsonb_agg(jsonb_build_object(
              'owner', COALESCE(platform_private.ai_agent_member_name(p_organization_id, g.owner_id), 'Без ответственного'),
              'count', g.n, 'waiting_over_24h', g.old) ORDER BY g.n DESC, g.owner_id)
            FROM (SELECT owner_id, count(*) AS n, count(*) FILTER (WHERE v_now - since >= INTERVAL '24 hours') AS old
              FROM waiting GROUP BY owner_id) g), '[]'::JSONB),
        'longest_waiting_this_week', COALESCE((SELECT jsonb_agg(jsonb_build_object('conversation_id', t.id, 'lead_id', t.lead_id,
              'owner', platform_private.ai_agent_member_name(p_organization_id, t.owner_id),
              'waiting_hours', floor(extract(epoch FROM v_now - t.since) / 3600)::BIGINT) ORDER BY t.since, t.id)
            FROM (SELECT * FROM waiting WHERE since >= v_now - INTERVAL '7 days' ORDER BY since, id LIMIT 10) t), '[]'::JSONB))
      FROM waiting w),
    'first_reply', (SELECT jsonb_build_object(
        'rule', 'новые чаты периода (первое сообщение от клиента; тестовые лиды и чаты партнёров не считаются): минуты до '
          || 'нашего первого сообщения; answered_within накопительно: within_1h включает within_15m, within_1_work_day — оба, '
          || 'longer — дольше одного рабочего дня',
        'minutes_are', CASE WHEN v_settings.organization_id IS NULL THEN 'календарные' ELSE 'рабочие по часам телефонии' END,
        'new_chats', count(*), 'answered', count(x.reply_at), 'not_answered', count(*) - count(x.reply_at),
        'median_minutes', round(percentile_cont(0.5) WITHIN GROUP (ORDER BY x.minutes)::NUMERIC),
        'answered_within', jsonb_build_object(
          'within_15m', count(*) FILTER (WHERE x.minutes <= 15),
          'within_1h', count(*) FILTER (WHERE x.minutes <= 60),
          'within_1_work_day', count(*) FILTER (WHERE x.minutes <= v_day_minutes),
          'longer', count(*) FILTER (WHERE x.minutes > v_day_minutes)),
        'by_owner', COALESCE((SELECT jsonb_agg(jsonb_build_object(
              'owner', COALESCE(platform_private.ai_agent_member_name(p_organization_id, g.owner_id), 'Без ответственного'),
              'new_chats', g.n, 'answered', g.answered, 'median_minutes', g.median) ORDER BY g.n DESC, g.owner_id)
            FROM (SELECT owner_id, count(*) AS n, count(reply_at) AS answered,
                round(percentile_cont(0.5) WITHIN GROUP (ORDER BY minutes)::NUMERIC) AS median
              FROM replies GROUP BY owner_id) g), '[]'::JSONB))
      FROM replies x))
  INTO v_chats;

  -- «Звонки» периода тем же расчётом, что в «Отчётах»; номера телефонов из ответа убраны.
  v_calls := platform_private.telephony_report_core_v1(p_organization_id, v_from, v_to, TRUE, NULL);
  IF (v_calls ->> 'enabled')::BOOLEAN THEN
    v_calls := (v_calls - 'missedList' - 'missedMore') || jsonb_build_object('rule',
      'firstCall — новые лиды периода (без прямых студентов и лидов от самого входящего звонка): called — был набор или принятый '
      || 'входящий, reached — разговор состоялся, inTime и late — первый звонок в пределах slaMinutes рабочих минут или позже, '
      || 'pending — срок идёт; missed — входящие без ответа: inTime и late — перезвонили (в пределах slaMinutes или позже), '
      || 'pending — срок (конец следующего рабочего дня) идёт, without — не перезвонили; talk.seconds — разговор; '
      || '*Seconds — рабочие секунды; without_staff — звонки периода, не привязанные ни к одному сотруднику: в строках '
      || 'менеджеров их нет; missed_without_callback — не больше 20 самых свежих пропущенных без перезвона, всего их '
      || 'missed_without_callback_total', 'missed_without_callback_total', (v_calls #>> '{team,missed,without}')::BIGINT,
      'missed_without_callback',
      COALESCE((SELECT jsonb_agg(jsonb_build_object('lead_id', x.value ->> 'leadId', 'owner', x.value ->> 'ownerName',
          'at', x.value ->> 'startedAt') ORDER BY x.n)
        FROM jsonb_array_elements(v_calls -> 'missedList') WITH ORDINALITY AS x(value, n) WHERE x.n <= 20), '[]'::JSONB),
      'without_staff', (SELECT jsonb_build_object('in', count(*) FILTER (WHERE c.direction = 'in'),
          'out', count(*) FILTER (WHERE c.direction = 'out'))
        FROM platform_private.telephony_calls c
        WHERE c.organization_id = p_organization_id AND c.started_at >= v_from_ts AND c.started_at < v_to_ts
          AND c.outcome IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM platform_private.telephony_call_legs g
            WHERE g.organization_id = c.organization_id AND g.call_id = c.id AND g.membership_id IS NOT NULL)));
  END IF;

  RETURN jsonb_build_object('period', jsonb_build_object('from', v_from, 'to', v_to)) || v_chats
    || jsonb_build_object('calls', v_calls);
END
$$;

-- ---------------------------------------------------------------------------
-- 6. student_debts: «Долги студентов» на сейчас — итоги по валютам и крупнейшие долги (имя, куратор, менеджер продажи).
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.ai_agent_tool_student_debts_v1(p_organization_id UUID, p_agent_key TEXT, p_args JSONB)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  a platform_private.ai_agents; v_limit INTEGER; v_debts JSONB; v_names JSONB; v_out JSONB;
BEGIN
  a := platform_private.ai_agent_tool_begin(p_organization_id, p_agent_key, 'student_debts', p_args);
  IF a.key <> 'director' THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  v_limit := COALESCE((p_args ->> 'limit')::INTEGER, 5);
  v_debts := platform_private.student_debts_core_v1(p_organization_id, NULL);
  v_names := platform_private.ai_agent_sales_manager_names(p_organization_id);
  WITH ranked AS (
    SELECT t.value AS x, row_number() OVER (PARTITION BY t.value ->> 'currency'
      ORDER BY (t.value ->> 'debt_minor')::BIGINT DESC, t.n) AS place
    FROM jsonb_array_elements(v_debts -> 'rows') WITH ORDINALITY AS t(value, n))
  SELECT jsonb_build_object(
    'source_note', '«Отчёты» → «Долги студентов»: все работающие продажи и дела, по валюте договора, на сейчас. Долг — '
      || 'стоимость договора минус оплаты (по делу или из отчёта продаж, берётся большее); оплата в другой валюте — по курсу '
      || 'EVO, без курса не вычитается (payments_without_rate)',
    'students_with_debt', (v_debts ->> 'row_count')::BIGINT,
    'totals', COALESCE((SELECT jsonb_agg(jsonb_build_object('currency', t.value ->> 'currency',
        'students', (t.value ->> 'row_count')::BIGINT,
        'cost', platform_private.ai_agent_money((t.value ->> 'cost_minor')::NUMERIC),
        'paid', platform_private.ai_agent_money((t.value ->> 'paid_minor')::NUMERIC),
        'debt', platform_private.ai_agent_money((t.value ->> 'debt_minor')::NUMERIC)) ORDER BY t.value ->> 'currency')
      FROM jsonb_array_elements(v_debts -> 'totals') AS t(value)), '[]'::JSONB),
    'by_manager', COALESCE((SELECT jsonb_agg(jsonb_build_object('manager', g.manager, 'currency', g.currency,
        'students', g.students, 'debt', platform_private.ai_agent_money(g.debt)) ORDER BY g.currency, g.debt DESC, g.manager)
      FROM (SELECT COALESCE(v_names ->> platform_private.sales_manager_label_key(s.fields ->> 'manager_label'), 'не указан')
            AS manager,
          r.x ->> 'currency' AS currency, count(*) AS students, sum((r.x ->> 'debt_minor')::BIGINT) AS debt
        FROM ranked r LEFT JOIN platform_private.sales_register s
          ON s.organization_id = p_organization_id AND s.id = (r.x ->> 'sale_id')::UUID
        GROUP BY 1, 2) g), '[]'::JSONB),
    'largest', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'student_name', r.x ->> 'student_name', 'currency', r.x ->> 'currency',
        'debt', platform_private.ai_agent_money((r.x ->> 'debt_minor')::NUMERIC),
        'cost', platform_private.ai_agent_money((r.x ->> 'cost_minor')::NUMERIC),
        'paid', platform_private.ai_agent_money((r.x ->> 'paid_minor')::NUMERIC),
        'country', r.x ->> 'country', 'case_id', r.x ->> 'case_id', 'curator', r.x ->> 'curator',
        'manager', v_names ->> platform_private.sales_manager_label_key(s.fields ->> 'manager_label'), 'signed_on', NULLIF(s.fields ->> 'signing_date', ''),
        'payments_without_rate', (r.x ->> 'has_unconverted_payments')::BOOLEAN)
        ORDER BY r.x ->> 'currency', r.place)
      FROM ranked r LEFT JOIN platform_private.sales_register s
        ON s.organization_id = p_organization_id AND s.id = (r.x ->> 'sale_id')::UUID
      WHERE r.place <= v_limit), '[]'::JSONB))
  INTO v_out;
  RETURN v_out;
END
$$;

-- ---------------------------------------------------------------------------
-- 7. Схемы аргументов (те же, что в src/lib/ai-agents/contract.ts) и права.
-- ---------------------------------------------------------------------------
-- sales_report получил отбор по дате продажи (signed_from, signed_to).
UPDATE platform_private.ai_agent_tool_schemas SET input_schema = $j${"type":"object","properties":{"from_month":{"type":"string","pattern":"^\\d{4}-(0[1-9]|1[0-2])$","description":"First report month (YYYY-MM)"},"to_month":{"type":"string","pattern":"^\\d{4}-(0[1-9]|1[0-2])$","description":"Last report month (default = from_month) (YYYY-MM)"},"signed_from":{"type":"string","pattern":"^\\d{4}-\\d{2}-\\d{2}$","description":"Only contracts signed from this day, inside the months (YYYY-MM-DD)"},"signed_to":{"type":"string","pattern":"^\\d{4}-\\d{2}-\\d{2}$","description":"Only contracts signed up to this day, inside the months (YYYY-MM-DD)"},"group_by":{"type":"string","enum":["month","country","manager","direction"],"default":"month","description":"Grouping."}},"required":["from_month"],"additionalProperties":false}$j$::jsonb
  WHERE tool = 'sales_report';

INSERT INTO platform_private.ai_agent_tool_schemas (tool, kind, audit, input_schema) VALUES
  ('sales_activity', 'read', 'none', $j${"type":"object","properties":{"from":{"type":"string","pattern":"^\\d{4}-\\d{2}-\\d{2}$","description":"First day of the period (YYYY-MM-DD)"},"to":{"type":"string","pattern":"^\\d{4}-\\d{2}-\\d{2}$","description":"Last day of the period (YYYY-MM-DD)"}},"required":["from","to"],"additionalProperties":false}$j$::jsonb),
  ('student_debts', 'read', 'none', $j${"type":"object","properties":{"limit":{"type":"integer","minimum":1,"maximum":20,"default":5,"description":"Largest debts to list per currency."}},"required":[],"additionalProperties":false}$j$::jsonb);

REVOKE ALL ON FUNCTION
  platform.ai_agent_tool_sales_activity_v1(UUID, TEXT, JSONB),
  platform.ai_agent_tool_student_debts_v1(UUID, TEXT, JSONB)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT EXECUTE ON FUNCTION
  platform.ai_agent_tool_sales_activity_v1(UUID, TEXT, JSONB),
  platform.ai_agent_tool_student_debts_v1(UUID, TEXT, JSONB) TO service_role;

COMMENT ON FUNCTION platform.ai_agent_tool_sales_activity_v1(UUID, TEXT, JSONB) IS
  'Только агент «director»: ждущие чаты (правило «Сегодня»), скорость первого ответа, звонки периода без номеров.';
COMMENT ON FUNCTION platform.ai_agent_tool_student_debts_v1(UUID, TEXT, JSONB) IS
  'Только агент «director»: итоги «Долгов студентов» и крупнейшие долги.';

-- ---------------------------------------------------------------------------
-- 8. Запуск по событию читает только свой диалог, лид или дело: отчётов по всей организации в нём нет.
-- ---------------------------------------------------------------------------
DO $asr_scope$
DECLARE body TEXT;
BEGIN
  SELECT p.prosrc INTO STRICT body FROM pg_catalog.pg_proc p
    WHERE p.oid = 'platform.ai_agent_mcp_scope_check_v1(uuid,text,text,jsonb)'::REGPROCEDURE;
  body := pg_temp.asr_once(body, $old$  IF v_events = 0 THEN
    RETURN jsonb_build_object('scoped', FALSE, 'allowed', TRUE, 'reason', NULL);
  END IF;
$old$, $new$  IF v_events = 0 THEN
    RETURN jsonb_build_object('scoped', FALSE, 'allowed', TRUE, 'reason', NULL);
  END IF;

  -- Отчёты по всей организации не относятся ни к одному чату, лиду или делу.
  IF p_tool IN ('sales_report', 'funnel_stats', 'sales_activity', 'student_debts') THEN
    RETURN jsonb_build_object('scoped', TRUE, 'allowed', FALSE, 'reason', 'report');
  END IF;
$new$, 'scope.report');
  EXECUTE 'CREATE OR REPLACE FUNCTION platform.ai_agent_mcp_scope_check_v1(p_organization_id UUID, p_agent_key TEXT, '
    || 'p_tool TEXT, p_args JSONB) RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '''' AS '
    || quote_literal(body);
END
$asr_scope$;

-- ---------------------------------------------------------------------------
-- Проверка в конце: определитель, пустой search_path, права.
-- ---------------------------------------------------------------------------
DO $asr_verify$
DECLARE f REGPROCEDURE;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'platform.ai_agent_tool_sales_report_v1(uuid,text,jsonb)'::REGPROCEDURE,
    'platform.ai_agent_tool_funnel_stats_v1(uuid,text,jsonb)'::REGPROCEDURE,
    'platform.ai_agent_tool_sales_activity_v1(uuid,text,jsonb)'::REGPROCEDURE,
    'platform.ai_agent_tool_student_debts_v1(uuid,text,jsonb)'::REGPROCEDURE,
    'platform.ai_agent_mcp_scope_check_v1(uuid,text,text,jsonb)'::REGPROCEDURE,
    'platform.telephony_report_v1(uuid,date,date)'::REGPROCEDURE,
    'platform.student_debts_v2(uuid)'::REGPROCEDURE,
    'platform.reports_month_received_v1(uuid,integer,integer)'::REGPROCEDURE,
    'platform_private.telephony_report_core_v1(uuid,date,date,boolean,uuid)'::REGPROCEDURE,
    'platform_private.student_debts_core_v1(uuid,integer)'::REGPROCEDURE,
    'platform_private.reports_month_received_core_v1(uuid,integer,integer)'::REGPROCEDURE,
    'platform_private.ai_agent_sales_manager_names(uuid)'::REGPROCEDURE,
    'platform_private.sales_transfer_day_v1(uuid)'::REGPROCEDURE,
    'platform_private.sales_cohort_facts_v1(uuid,date,date)'::REGPROCEDURE,
    'platform_private.sales_stage_entries_v1(uuid,uuid[])'::REGPROCEDURE,
    'platform_private.waiting_chats_core_v1(uuid,uuid[])'::REGPROCEDURE,
    'platform.staff_waiting_chats_v1(uuid)'::REGPROCEDURE] LOOP
    IF (SELECT p.proconfig IS DISTINCT FROM ARRAY['search_path=""']::TEXT[] OR NOT p.prosecdef
        FROM pg_catalog.pg_proc p WHERE p.oid = f) THEN
      RAISE EXCEPTION 'agent_sales_reports_verify_function: %', f USING ERRCODE = '55000';
    END IF;
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'platform.ai_agent_tool_sales_report_v1(uuid,text,jsonb)'::REGPROCEDURE,
    'platform.ai_agent_tool_funnel_stats_v1(uuid,text,jsonb)'::REGPROCEDURE,
    'platform.ai_agent_tool_sales_activity_v1(uuid,text,jsonb)'::REGPROCEDURE,
    'platform.ai_agent_tool_student_debts_v1(uuid,text,jsonb)'::REGPROCEDURE,
    'platform.ai_agent_mcp_scope_check_v1(uuid,text,text,jsonb)'::REGPROCEDURE] LOOP
    IF NOT has_function_privilege('service_role', f::OID, 'EXECUTE')
      OR has_function_privilege('authenticated', f::OID, 'EXECUTE') OR has_function_privilege('anon', f::OID, 'EXECUTE')
      OR has_function_privilege('evo_ai_agent', f::OID, 'EXECUTE') THEN
      RAISE EXCEPTION 'agent_sales_reports_verify_tool_grant: %', f USING ERRCODE = '55000';
    END IF;
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'platform_private.telephony_report_core_v1(uuid,date,date,boolean,uuid)'::REGPROCEDURE,
    'platform_private.student_debts_core_v1(uuid,integer)'::REGPROCEDURE,
    'platform_private.reports_month_received_core_v1(uuid,integer,integer)'::REGPROCEDURE,
    'platform_private.ai_agent_sales_manager_names(uuid)'::REGPROCEDURE,
    'platform_private.sales_transfer_day_v1(uuid)'::REGPROCEDURE,
    'platform_private.sales_cohort_facts_v1(uuid,date,date)'::REGPROCEDURE,
    'platform_private.sales_stage_entries_v1(uuid,uuid[])'::REGPROCEDURE,
    'platform_private.waiting_chats_core_v1(uuid,uuid[])'::REGPROCEDURE] LOOP
    IF has_function_privilege('service_role', f::OID, 'EXECUTE') OR has_function_privilege('authenticated', f::OID, 'EXECUTE')
      OR has_function_privilege('anon', f::OID, 'EXECUTE') OR has_function_privilege('evo_ai_agent', f::OID, 'EXECUTE') THEN
      RAISE EXCEPTION 'agent_sales_reports_verify_core_grant: %', f USING ERRCODE = '55000';
    END IF;
  END LOOP;
  IF NOT has_function_privilege('authenticated', 'platform.telephony_report_v1(uuid,date,date)'::REGPROCEDURE::OID, 'EXECUTE')
    OR NOT has_function_privilege('authenticated', 'platform.student_debts_v2(uuid)'::REGPROCEDURE::OID, 'EXECUTE')
    OR NOT has_function_privilege('authenticated',
      'platform.reports_month_received_v1(uuid,integer,integer)'::REGPROCEDURE::OID, 'EXECUTE')
    OR NOT has_function_privilege('authenticated', 'platform.staff_waiting_chats_v1(uuid)'::REGPROCEDURE::OID, 'EXECUTE') THEN
    RAISE EXCEPTION 'agent_sales_reports_verify_screen_grant' USING ERRCODE = '55000';
  END IF;
END
$asr_verify$;

NOTIFY pgrst, 'reload schema';

COMMIT;
