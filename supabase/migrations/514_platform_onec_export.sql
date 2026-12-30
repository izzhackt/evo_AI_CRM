-- Выгрузка в 1С (задача 31.12.2026): файл за период, который бухгалтер загружает в 1С, и сверка «что уже выгружено, что
-- изменилось». Прямой связи с 1С нет.
--
-- * Деньги — те же, что в «Получено за месяц» (445, 499): в одном деле, месяце и валюте берётся большая сторона (платежи дела
--   или оплата по «Отчёту продаж»), поэтому оплаты в выгрузке за месяц сходятся с этим числом. Возвраты — из дел.
-- * Журнал: каждая выгрузка записывает, что ушло (ключ записи и хеш содержимого). Повторная не повторяет то же самое: только
--   новое, изменённое и отменённое. Платёж, записанный и в деле, и в продаже, держит один ключ — продажи.
-- * Начало учёта задаёт первая выгрузка («с»); раньше него новое не выгружается.
-- * Права: Admin и «Полный просмотр финансов» на всю организацию; в «Смотреть как» запись запрещает база (490).
-- Forward-only. Повторный запуск: onec_export_already_applied (55000).
BEGIN;

DO $onec_export_guard$
BEGIN
  IF to_regclass('platform_private.onec_export_batches') IS NOT NULL THEN
    RAISE EXCEPTION 'onec_export_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform_private.sales_register_case_links(uuid)') IS NULL
    OR to_regprocedure('platform_private.report_link_finance_org_access(uuid,uuid)') IS NULL
    OR to_regclass('platform.payment_events') IS NULL
  THEN
    RAISE EXCEPTION 'onec_export_anchor_drift' USING ERRCODE = '55000';
  END IF;
END
$onec_export_guard$;

-- ---------------------------------------------------------------------------
-- 1. Журнал обмена
-- ---------------------------------------------------------------------------
CREATE TABLE platform_private.onec_export_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES platform.organizations(id),
  period_from DATE NOT NULL CHECK (period_from BETWEEN DATE '2000-01-01' AND DATE '2100-12-31'),
  period_to DATE NOT NULL CHECK (period_to BETWEEN DATE '2000-01-01' AND DATE '2100-12-31'),
  request_id UUID NOT NULL UNIQUE,
  created_by_membership_id UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  seq BIGINT GENERATED ALWAYS AS IDENTITY,
  UNIQUE (organization_id, id),
  CHECK (period_from <= period_to),
  FOREIGN KEY (organization_id, created_by_membership_id) REFERENCES platform.organization_memberships (organization_id, id)
);
CREATE TABLE platform_private.onec_export_items (
  organization_id UUID NOT NULL,
  batch_id UUID NOT NULL,
  record_type TEXT NOT NULL CHECK (record_type IN ('counterparty', 'contract', 'payment', 'refund')),
  record_key TEXT NOT NULL CHECK (length(record_key) BETWEEN 1 AND 100),
  action TEXT NOT NULL CHECK (action IN ('new', 'changed', 'cancelled')),
  content_hash TEXT NOT NULL CHECK (content_hash ~ '^[a-f0-9]{32}$'),
  -- То, что видит 1С (по нему хеш); display — подписи для файла на момент выгрузки.
  payload JSONB NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  display JSONB NOT NULL CHECK (jsonb_typeof(display) = 'object'),
  sale_id UUID,
  case_id UUID,
  PRIMARY KEY (batch_id, record_type, record_key),
  FOREIGN KEY (organization_id, batch_id) REFERENCES platform_private.onec_export_batches (organization_id, id) ON DELETE RESTRICT
);
CREATE INDEX onec_export_items_key ON platform_private.onec_export_items (organization_id, record_type, record_key);
ALTER TABLE platform_private.onec_export_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.onec_export_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON platform_private.onec_export_batches, platform_private.onec_export_items
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;

-- ---------------------------------------------------------------------------
-- 2. Что сейчас есть: контрагенты, договоры, оплаты и возвраты
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.onec_export_source(p_organization_id UUID)
RETURNS TABLE(record_type TEXT, record_key TEXT, record_date DATE, sale_id UUID, case_id UUID, payload JSONB, display JSONB)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH links AS MATERIALIZED (
    SELECT l.sale_id, l.case_id FROM platform_private.sales_register_case_links(p_organization_id) l
  ), sales AS (
    SELECT r.id AS sale_id, l.case_id, coalesce(r.linked_lead_id, r.lead_id) AS lead_id,
      left(btrim(coalesce(r.fields->>'applicant_name', '')), 200) AS name,
      NULLIF(left(btrim(coalesce(r.fields->>'phone', '')), 100), '') AS phone,
      NULLIF(btrim(r.parent_name), '') AS parent_name, NULLIF(btrim(r.parent_phone), '') AS parent_phone,
      NULLIF(left(btrim(coalesce(r.fields->>'contract_number', '')), 100), '') AS number,
      CASE WHEN r.fields->>'signing_date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN (r.fields->>'signing_date')::DATE END AS signed_on,
      NULLIF(r.fields->>'service_cost_currency', '') AS currency,
      CASE WHEN r.fields->>'service_cost_minor' ~ '^[0-9]{1,15}$' THEN (r.fields->>'service_cost_minor')::BIGINT END AS cost_minor,
      NULLIF(left(btrim(coalesce(r.fields->>'country', '')), 200), '') AS country,
      r.withdrawal_kind IS NOT NULL AS withdrawn,
      CASE WHEN r.fields->>'paid_currency' ~ '^[A-Z]{3}$' THEN r.fields->>'paid_currency' END AS paid_currency,
      CASE WHEN r.fields->>'paid_minor' ~ '^[0-9]{1,15}$' THEN (r.fields->>'paid_minor')::BIGINT END AS paid_minor,
      coalesce(r.paid_date, CASE WHEN r.fields->>'signing_date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        THEN (r.fields->>'signing_date')::DATE END) AS paid_on
    FROM platform_private.sales_register r
    JOIN links l ON l.sale_id = r.id
    WHERE r.organization_id = p_organization_id AND NOT r.archived
  ), cases AS (
    SELECT sc.id AS case_id, sc.canonical_lead_id AS lead_id, left(btrim(sc.student_display_name), 200) AS name,
      NULLIF(left(btrim(coalesce(cl.phone, '')), 100), '') AS phone, NULLIF(btrim(coalesce(sc.target_country, '')), '') AS country,
      (coalesce(sc.handoff_at, sc.created_at) AT TIME ZONE 'Asia/Bishkek')::DATE AS opened_on,
      lsc.fields->>'service_cost_currency' AS contract_currency
    FROM platform.student_cases sc
    LEFT JOIN platform.clients cl ON cl.organization_id = sc.organization_id AND cl.id = sc.canonical_client_id
    LEFT JOIN platform_private.lead_sale_conditions lsc
      ON lsc.organization_id = sc.organization_id AND lsc.lead_id = sc.canonical_lead_id
    WHERE sc.organization_id = p_organization_id
  ), fee AS (
    SELECT o.student_case_id AS case_id, o.currency, sum(o.amount_minor)::BIGINT AS amount
    FROM platform.payment_obligations o
    WHERE o.organization_id = p_organization_id AND o.category = 'evo_service_fee' AND o.archived_at IS NULL
    GROUP BY 1, 2
  ), sale_money AS (
    SELECT s.sale_id, s.case_id, s.paid_currency AS currency, s.paid_minor AS amount, s.paid_on, 'sale:' || s.sale_id::TEXT AS key
    FROM sales s WHERE s.paid_currency IS NOT NULL AND s.paid_minor > 0 AND s.paid_on IS NOT NULL
    UNION ALL
    SELECT s.sale_id, s.case_id, x.currency, x.amount_minor, x.paid_on, 'extra:' || x.id::TEXT
    FROM sales s
    JOIN platform_private.sales_register_extra_payments x ON x.organization_id = p_organization_id AND x.record_id = s.sale_id
      AND x.removed_at IS NULL AND x.amount_minor IS NOT NULL AND x.paid_on IS NOT NULL
  ), events AS (
    SELECT e.id, e.student_case_id AS case_id, e.event_type::TEXT AS kind, e.currency, e.amount_minor AS amount,
      (e.occurred_at AT TIME ZONE 'Asia/Bishkek')::DATE AS paid_on, o.label AS purpose, o.currency AS obligation_currency
    FROM platform.payment_events e
    JOIN platform.payment_obligations o ON o.organization_id = e.organization_id AND o.id = e.payment_obligation_id
    WHERE e.organization_id = p_organization_id AND e.event_type IN ('payment', 'refund')
  ), numbered_events AS (
    SELECT ev.*, row_number() OVER (PARTITION BY ev.kind, ev.case_id, ev.currency, ev.amount, ev.paid_on ORDER BY ev.id) AS n FROM events ev
  ), numbered_sales AS (
    SELECT sm.*, row_number() OVER (PARTITION BY sm.case_id, sm.currency, sm.amount, sm.paid_on ORDER BY sm.key) AS n
    FROM sale_money sm WHERE sm.case_id IS NOT NULL
  ), case_side AS (
    SELECT ev.case_id, ev.currency, date_trunc('month', ev.paid_on) AS month, sum(ev.amount) AS amount
    FROM events ev WHERE ev.kind = 'payment' GROUP BY 1, 2, 3
  ), sale_side AS (
    SELECT sm.case_id, sm.sale_id, sm.currency, date_trunc('month', sm.paid_on) AS month, sum(sm.amount) AS amount
    FROM sale_money sm WHERE sm.case_id IS NOT NULL GROUP BY 1, 2, 3, 4
  ), best_sale AS (
    SELECT DISTINCT ON (ss.case_id, ss.currency, ss.month) ss.* FROM sale_side ss
    ORDER BY ss.case_id, ss.currency, ss.month, ss.amount DESC, ss.sale_id
  ), winner AS (
    -- Большая сторона; при равенстве — продажа (она записана раньше дела).
    SELECT coalesce(c.case_id, s.case_id) AS case_id, coalesce(c.currency, s.currency) AS currency, coalesce(c.month, s.month) AS month,
      CASE WHEN coalesce(c.amount, 0) > coalesce(s.amount, 0) THEN NULL ELSE s.sale_id END AS sale_id
    FROM case_side c FULL JOIN best_sale s ON s.case_id = c.case_id AND s.currency = c.currency AND s.month = c.month
  ), money AS (
    -- Оплаты дела, когда месяц выиграла сторона дела. Та же сумма в тот же день в продаже — тот же платёж: ключ продажи.
    SELECT 'payment'::TEXT AS kind, coalesce(ns.key, 'event:' || ev.id::TEXT) AS key, ns.sale_id, ev.case_id, ev.currency, ev.amount,
      -- Запись с ключом продажи одинакова, какая бы сторона ни выиграла месяц, иначе файл писал бы «Изменить» зря.
      ev.paid_on, CASE WHEN ns.key IS NULL THEN ev.purpose END AS purpose,
      CASE WHEN ns.key IS NULL THEN ev.obligation_currency END AS obligation_currency
    FROM numbered_events ev
    JOIN winner w ON w.case_id = ev.case_id AND w.currency = ev.currency AND w.month = date_trunc('month', ev.paid_on) AND w.sale_id IS NULL
    LEFT JOIN numbered_sales ns ON ns.case_id = ev.case_id AND ns.currency = ev.currency AND ns.amount = ev.amount
      AND ns.paid_on = ev.paid_on AND ns.n = ev.n
    WHERE ev.kind = 'payment'
    UNION ALL
    SELECT 'payment', sm.key, sm.sale_id, sm.case_id, sm.currency, sm.amount, sm.paid_on, NULL, NULL
    FROM sale_money sm
    LEFT JOIN winner w ON w.case_id = sm.case_id AND w.currency = sm.currency AND w.month = date_trunc('month', sm.paid_on)
    WHERE sm.case_id IS NULL OR w.sale_id = sm.sale_id
    UNION ALL
    SELECT 'refund', 'event:' || ev.id::TEXT, NULL, ev.case_id, ev.currency, ev.amount, ev.paid_on, ev.purpose, ev.obligation_currency
    FROM events ev WHERE ev.kind = 'refund'
  ), journal_keys AS MATERIALIZED (
    -- Ключи договоров и контрагентов, уже ушедших в 1С: при появлении связи продажа ↔ дело они не меняются.
    SELECT i.record_type, i.record_key, i.sale_id, i.case_id, i.payload->>'currency' AS currency, b.seq
    FROM platform_private.onec_export_items i
    JOIN platform_private.onec_export_batches b ON b.id = i.batch_id
    WHERE i.organization_id = p_organization_id AND i.record_type IN ('counterparty', 'contract')
  ), case_fee AS (
    -- Дело без продажи: валюта договора — из условий продажи, если в ней есть строка оплаты (как «Долги», 436).
    SELECT f.case_id, f.currency AS own_currency, f.amount,
      CASE WHEN EXISTS (SELECT 1 FROM fee x WHERE x.case_id = f.case_id AND x.currency = c.contract_currency)
        THEN c.contract_currency ELSE f.currency END AS currency
    FROM fee f JOIN cases c ON c.case_id = f.case_id
    WHERE NOT EXISTS (SELECT 1 FROM sales s WHERE s.case_id = f.case_id)
  ), case_contract AS (
    SELECT cf.case_id, cf.currency, sum(cf.amount) FILTER (WHERE cf.own_currency = cf.currency)::BIGINT AS cost_minor
    FROM case_fee cf GROUP BY 1, 2
  ), contracts AS (
    SELECT coalesce((SELECT k.record_key FROM journal_keys k WHERE k.record_type = 'contract' AND k.sale_id = s.sale_id
          ORDER BY k.seq DESC LIMIT 1),
        (SELECT k.record_key FROM journal_keys k WHERE k.record_type = 'contract' AND s.case_id IS NOT NULL AND k.case_id = s.case_id
          AND k.sale_id IS NULL AND k.currency IS NOT DISTINCT FROM s.currency ORDER BY k.seq DESC LIMIT 1),
        'sale:' || s.sale_id::TEXT) AS key,
      s.sale_id, s.case_id, s.lead_id, s.number, s.signed_on AS date, s.currency,
      -- Цена — как в «Долгах»: взнос дела; у дела с несколькими продажами у каждой своя, иначе взнос посчитался бы дважды.
      coalesce(CASE WHEN (SELECT count(*) FROM sales x WHERE x.case_id = s.case_id) = 1
        THEN (SELECT f.amount FROM fee f WHERE f.case_id = s.case_id AND f.currency = s.currency) END, s.cost_minor) AS cost_minor,
      coalesce(s.country, c.country) AS country, s.withdrawn,
      s.name, s.phone, s.parent_name, s.parent_phone
    FROM sales s LEFT JOIN cases c ON c.case_id = s.case_id
    UNION ALL
    SELECT coalesce((SELECT k.record_key FROM journal_keys k WHERE k.record_type = 'contract' AND k.case_id = cc.case_id
          AND k.sale_id IS NULL AND k.currency IS NOT DISTINCT FROM cc.currency ORDER BY k.seq DESC LIMIT 1),
        'case:' || cc.case_id::TEXT || ':' || cc.currency),
      NULL, cc.case_id, c.lead_id, NULL, c.opened_on, cc.currency, cc.cost_minor, c.country, FALSE, c.name, c.phone, NULL, NULL
    FROM case_contract cc JOIN cases c ON c.case_id = cc.case_id
  ), people AS (
    SELECT ct.*, coalesce(
        (SELECT k.record_key FROM journal_keys k WHERE k.record_type = 'counterparty'
          AND ((ct.sale_id IS NOT NULL AND k.sale_id = ct.sale_id) OR (ct.case_id IS NOT NULL AND k.case_id = ct.case_id))
          ORDER BY k.seq DESC LIMIT 1),
        CASE WHEN coalesce(ct.lead_id, c.lead_id) IS NOT NULL THEN 'lead:' || coalesce(ct.lead_id, c.lead_id)::TEXT
          WHEN ct.sale_id IS NOT NULL THEN 'sale:' || ct.sale_id::TEXT ELSE 'case:' || ct.case_id::TEXT END) AS person_key
    FROM contracts ct LEFT JOIN cases c ON c.case_id = ct.case_id
  ), matched AS (
    SELECT m.kind, m.key, m.paid_on, m.sale_id, m.case_id, m.currency, m.amount, m.purpose,
      (SELECT p.key FROM people p
        WHERE (m.sale_id IS NOT NULL AND p.sale_id = m.sale_id) OR (m.sale_id IS NULL AND m.case_id IS NOT NULL AND p.case_id = m.case_id)
        ORDER BY (p.currency IS NOT DISTINCT FROM coalesce(m.obligation_currency, m.currency)) DESC, p.key LIMIT 1) AS contract_key
    FROM money m
  ), payments AS (
    -- Платёж без договора (например сбор по делу без продажи): контрагент всё равно назван — по делу.
    SELECT mt.*, coalesce((SELECT p.person_key FROM people p WHERE p.key = mt.contract_key),
        (SELECT k.record_key FROM journal_keys k WHERE k.record_type = 'counterparty' AND k.case_id = mt.case_id ORDER BY k.seq DESC LIMIT 1),
        'lead:' || c.lead_id::TEXT, 'case:' || mt.case_id::TEXT) AS person_key
    FROM matched mt LEFT JOIN cases c ON c.case_id = mt.case_id
  ), counterparties AS (
    SELECT DISTINCT ON (x.key) x.* FROM (
      SELECT p.person_key AS key, p.sale_id, p.case_id, p.name, p.phone, p.parent_name, p.parent_phone, p.date, p.key AS contract_key
      FROM people p
      UNION ALL
      SELECT pm.person_key, NULL, pm.case_id, c.name, c.phone, NULL, NULL, c.opened_on, NULL
      FROM payments pm JOIN cases c ON c.case_id = pm.case_id WHERE pm.contract_key IS NULL
    ) x ORDER BY x.key, (x.contract_key IS NOT NULL) DESC, (x.sale_id IS NOT NULL) DESC, x.date DESC NULLS LAST, x.contract_key
  )
  SELECT 'counterparty'::TEXT, cp.key, cp.date, cp.sale_id, cp.case_id,
    jsonb_strip_nulls(jsonb_build_object('name', cp.name, 'phone', cp.phone, 'parent_name', cp.parent_name, 'parent_phone', cp.parent_phone)),
    '{}'::JSONB
  FROM counterparties cp
  UNION ALL
  SELECT 'contract', p.key, p.date, p.sale_id, p.case_id,
    jsonb_strip_nulls(jsonb_build_object('counterparty_key', p.person_key, 'number', p.number, 'date', p.date, 'currency', p.currency,
      'amount_minor', p.cost_minor, 'country', p.country, 'withdrawn', CASE WHEN p.withdrawn THEN TRUE END)),
    jsonb_strip_nulls(jsonb_build_object('counterparty_name', p.name))
  FROM people p
  UNION ALL
  SELECT pm.kind, pm.key, pm.paid_on, pm.sale_id, pm.case_id,
    jsonb_strip_nulls(jsonb_build_object('counterparty_key', pm.person_key, 'contract_key', pm.contract_key, 'date', pm.paid_on,
      'currency', pm.currency, 'amount_minor', pm.amount, 'purpose', pm.purpose)),
    jsonb_strip_nulls(jsonb_build_object('counterparty_name', coalesce(p.name, c.name), 'contract_number', p.number))
  FROM payments pm LEFT JOIN people p ON p.key = pm.contract_key LEFT JOIN cases c ON c.case_id = pm.case_id
$$;

-- ---------------------------------------------------------------------------
-- 3. Разница с тем, что уже ушло
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.onec_export_diff(p_organization_id UUID, p_from DATE, p_to DATE)
RETURNS TABLE(record_type TEXT, record_key TEXT, action TEXT, content_hash TEXT, sale_id UUID, case_id UUID, payload JSONB, display JSONB)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH current_records AS MATERIALIZED (
    SELECT s.*, md5(s.payload::TEXT) AS hash FROM platform_private.onec_export_source(p_organization_id) s
  ), sent AS MATERIALIZED (
    SELECT DISTINCT ON (i.record_type, i.record_key) i.record_type, i.record_key, i.action, i.content_hash, i.sale_id, i.case_id,
      i.payload, i.display
    FROM platform_private.onec_export_items i
    JOIN platform_private.onec_export_batches b ON b.id = i.batch_id
    WHERE i.organization_id = p_organization_id
    ORDER BY i.record_type, i.record_key, b.seq DESC
  ), floor AS (
    SELECT coalesce((SELECT b.period_from FROM platform_private.onec_export_batches b
      WHERE b.organization_id = p_organization_id ORDER BY b.seq LIMIT 1), p_from) AS day
  ), fresh_money AS (
    -- Новые деньги — с начала учёта по «по»; отменённые раньше и вернувшиеся тоже новые.
    SELECT c.* FROM current_records c, floor f
    WHERE c.record_type IN ('payment', 'refund') AND c.record_date >= f.day AND c.record_date <= p_to
      AND NOT EXISTS (SELECT 1 FROM sent s WHERE s.record_type = c.record_type AND s.record_key = c.record_key AND s.action <> 'cancelled')
  ), fresh_contracts AS (
    SELECT c.* FROM current_records c, floor f
    WHERE c.record_type = 'contract'
      AND NOT EXISTS (SELECT 1 FROM sent s WHERE s.record_type = 'contract' AND s.record_key = c.record_key AND s.action <> 'cancelled')
      AND (c.record_key IN (SELECT m.payload->>'contract_key' FROM fresh_money m)
        -- Отказ без денег в 1С не нужен.
        OR (c.record_date >= f.day AND c.record_date <= p_to AND NOT coalesce((c.payload->>'withdrawn')::BOOLEAN, FALSE)))
  ), fresh_people AS (
    SELECT c.* FROM current_records c
    WHERE c.record_type = 'counterparty'
      AND NOT EXISTS (SELECT 1 FROM sent s WHERE s.record_type = 'counterparty' AND s.record_key = c.record_key AND s.action <> 'cancelled')
      AND c.record_key IN (SELECT ct.payload->>'counterparty_key' FROM fresh_contracts ct
        UNION SELECT m.payload->>'counterparty_key' FROM fresh_money m)
  )
  SELECT n.record_type, n.record_key, 'new', n.hash, n.sale_id, n.case_id, n.payload, n.display
  FROM (SELECT * FROM fresh_people UNION ALL SELECT * FROM fresh_contracts UNION ALL SELECT * FROM fresh_money) n
  UNION ALL
  SELECT c.record_type, c.record_key, 'changed', c.hash, c.sale_id, c.case_id, c.payload, c.display
  FROM current_records c JOIN sent s ON s.record_type = c.record_type AND s.record_key = c.record_key
  WHERE s.action <> 'cancelled' AND s.content_hash <> c.hash
  UNION ALL
  SELECT s.record_type, s.record_key, 'cancelled', s.content_hash, s.sale_id, s.case_id, s.payload, s.display
  FROM sent s
  -- Контрагента в 1С не отменяем: у него там могут быть другие документы.
  WHERE s.action <> 'cancelled' AND s.record_type <> 'counterparty'
    AND NOT EXISTS (SELECT 1 FROM current_records c WHERE c.record_type = s.record_type AND c.record_key = s.record_key)
$$;

REVOKE ALL ON FUNCTION platform_private.onec_export_source(UUID), platform_private.onec_export_diff(UUID, DATE, DATE)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;

-- ---------------------------------------------------------------------------
-- 4. Команды сотрудника
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.onec_export_actor(p_organization_id UUID)
RETURNS UUID LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor RECORD;
BEGIN
  SELECT a.organization_id, a.membership_id, a.platform_role INTO v_actor
  FROM platform.current_actor_authority() a
  WHERE p_organization_id IS NOT NULL AND a.organization_id = p_organization_id
    AND a.membership_id IS NOT NULL AND a.platform_role IS DISTINCT FROM 'student'
  LIMIT 1;
  IF NOT FOUND OR (v_actor.platform_role IS DISTINCT FROM 'admin'::platform.business_role
    AND NOT platform_private.report_link_finance_org_access(v_actor.organization_id, v_actor.membership_id))
  THEN
    RAISE EXCEPTION 'onec_export_forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN v_actor.membership_id;
END
$$;
REVOKE ALL ON FUNCTION platform_private.onec_export_actor(UUID) FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;

CREATE FUNCTION platform_private.onec_export_batch_payload(p_organization_id UUID, p_batch_id UUID)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object('schema_version', 1, 'organization_id', b.organization_id, 'batch_id', b.id,
    'period_from', b.period_from, 'period_to', b.period_to, 'created_at', b.created_at,
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('type', i.record_type, 'key', i.record_key, 'action', i.action,
        'data', i.payload, 'display', i.display) ORDER BY i.record_type, i.payload->>'date', i.record_key)
      FROM platform_private.onec_export_items i WHERE i.organization_id = b.organization_id AND i.batch_id = b.id), '[]'::JSONB))
  FROM platform_private.onec_export_batches b
  WHERE b.organization_id = p_organization_id AND b.id = p_batch_id
$$;
REVOKE ALL ON FUNCTION platform_private.onec_export_batch_payload(UUID, UUID) FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;

-- Выгрузить: что изменилось с прошлого раза. Нечего — пакет не создаётся. Повтор того же запроса отдаёт тот же пакет.
CREATE FUNCTION platform.onec_export_run_v1(p_organization_id UUID, p_from DATE, p_to DATE, p_request_id UUID)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_membership UUID;
  v_batch UUID;
BEGIN
  v_membership := platform_private.onec_export_actor(p_organization_id);
  IF p_from IS NULL OR p_to IS NULL OR p_from > p_to OR p_from < DATE '2000-01-01' OR p_to > DATE '2100-12-31' OR p_request_id IS NULL THEN
    RAISE EXCEPTION 'onec_export_invalid' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('onec_export:' || p_organization_id::TEXT, 0));
  SELECT b.id INTO v_batch FROM platform_private.onec_export_batches b
  WHERE b.organization_id = p_organization_id AND b.request_id = p_request_id;
  IF v_batch IS NOT NULL THEN
    RETURN platform_private.onec_export_batch_payload(p_organization_id, v_batch);
  END IF;
  WITH diff AS MATERIALIZED (
    SELECT * FROM platform_private.onec_export_diff(p_organization_id, p_from, p_to)
  ), batch AS (
    INSERT INTO platform_private.onec_export_batches (organization_id, period_from, period_to, request_id, created_by_membership_id)
    SELECT p_organization_id, p_from, p_to, p_request_id, v_membership WHERE EXISTS (SELECT 1 FROM diff)
    RETURNING id
  ), items AS (
    INSERT INTO platform_private.onec_export_items (organization_id, batch_id, record_type, record_key, action, content_hash, payload,
      display, sale_id, case_id)
    SELECT p_organization_id, batch.id, diff.record_type, diff.record_key, diff.action, diff.content_hash, diff.payload, diff.display,
      diff.sale_id, diff.case_id
    FROM diff CROSS JOIN batch
  )
  SELECT batch.id INTO v_batch FROM batch;
  IF v_batch IS NULL THEN
    RETURN jsonb_build_object('schema_version', 1, 'organization_id', p_organization_id, 'batch_id', NULL, 'items', '[]'::JSONB);
  END IF;
  RETURN platform_private.onec_export_batch_payload(p_organization_id, v_batch);
END
$$;

-- Тот же файл ещё раз.
CREATE FUNCTION platform.onec_export_batch_v1(p_organization_id UUID, p_batch_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_result JSONB;
BEGIN
  PERFORM platform_private.onec_export_actor(p_organization_id);
  v_result := platform_private.onec_export_batch_payload(p_organization_id, p_batch_id);
  IF v_result IS NULL THEN
    RAISE EXCEPTION 'onec_export_batch_missing' USING ERRCODE = 'P0002';
  END IF;
  RETURN v_result;
END
$$;

-- «Выгружено до…» и что накопилось с тех пор.
CREATE FUNCTION platform.onec_export_status_v1(p_organization_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_today DATE := (now() AT TIME ZONE 'Asia/Bishkek')::DATE;
  v_first DATE;
  v_last RECORD;
  v_pending JSONB;
BEGIN
  PERFORM platform_private.onec_export_actor(p_organization_id);
  SELECT b.period_from INTO v_first FROM platform_private.onec_export_batches b
  WHERE b.organization_id = p_organization_id ORDER BY b.seq LIMIT 1;
  SELECT b.id, b.period_to, b.created_at, i.display_name INTO v_last
  FROM platform_private.onec_export_batches b
  LEFT JOIN LATERAL platform_private.staff_membership_identity(b.organization_id, b.created_by_membership_id) i ON TRUE
  WHERE b.organization_id = p_organization_id ORDER BY b.seq DESC LIMIT 1;
  IF v_first IS NOT NULL THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('type', d.record_type, 'action', d.action, 'count', d.n)
        ORDER BY d.record_type, d.action), '[]'::JSONB) INTO v_pending
    FROM (SELECT x.record_type, x.action, count(*) AS n FROM platform_private.onec_export_diff(p_organization_id, v_first, v_today) x
      GROUP BY x.record_type, x.action) d;
  END IF;
  RETURN jsonb_build_object('schema_version', 1, 'organization_id', p_organization_id, 'today', v_today, 'first_from', v_first,
    'last', CASE WHEN v_last.id IS NULL THEN NULL ELSE jsonb_build_object('batch_id', v_last.id, 'period_to', v_last.period_to,
      'created_at', v_last.created_at, 'by', v_last.display_name) END,
    'pending', v_pending);
END
$$;

REVOKE ALL ON FUNCTION platform.onec_export_run_v1(UUID, DATE, DATE, UUID), platform.onec_export_batch_v1(UUID, UUID),
  platform.onec_export_status_v1(UUID) FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT EXECUTE ON FUNCTION platform.onec_export_run_v1(UUID, DATE, DATE, UUID), platform.onec_export_batch_v1(UUID, UUID),
  platform.onec_export_status_v1(UUID) TO authenticated;

COMMIT;
