-- Выгрузка в 1С (задача 31.12.2026): файл за период, который бухгалтер загружает в 1С, и сверка «что уже выгружено, что
-- изменилось». Прямой связи с 1С нет.
--
-- * Деньги: оплата из «Отчёта продаж» и платёж дела с той же суммой (или суммой в валюте договора) и близкой датой — одна
--   запись, строго один к одному. Несошедшийся остаток месяца (один платёж записан частями или другой суммой) — большая
--   сторона, как в «Получено за месяц» (445, 499). В отличие от него, две разные продажи одного дела идут обе; две одинаковые
--   строки отчёта, которые дело не подтверждает, — один раз. Возвраты — из дел.
-- * Одни и те же деньги не идут дважды: продажа без найденного дела и дело, похожее на неё (тот же лид, телефон ученика, та
--   же сумма или цена договора в близкие дни), в файл вдвоём не попадают. Идёт одна сторона (продажа, а если дело уже в 1С
--   — дело), вторая ждёт в списке «Проверьте связь вручную»; «Разные люди» запоминает решение, и идут обе.
-- * Журнал: каждая выгрузка записывает, что ушло (ключ записи и хеш содержимого). Повторная не повторяет то же самое: только
--   новое, изменённое и отменённое. Ушедшие деньги держат свой ключ, даже когда их начинает «показывать» другая сторона.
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
-- Решение человека: эта продажа и это дело — разные люди (выгружаются обе).
CREATE TABLE platform_private.onec_export_unrelated (
  organization_id UUID NOT NULL REFERENCES platform.organizations(id),
  sale_id UUID NOT NULL,
  case_id UUID NOT NULL,
  decided_by_membership_id UUID NOT NULL,
  decided_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (organization_id, sale_id, case_id),
  FOREIGN KEY (organization_id, decided_by_membership_id) REFERENCES platform.organization_memberships (organization_id, id)
);
ALTER TABLE platform_private.onec_export_unrelated ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.onec_export_unrelated FORCE ROW LEVEL SECURITY;
ALTER TABLE platform_private.onec_export_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.onec_export_batches FORCE ROW LEVEL SECURITY;
ALTER TABLE platform_private.onec_export_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.onec_export_items FORCE ROW LEVEL SECURITY;
REVOKE ALL ON platform_private.onec_export_batches, platform_private.onec_export_items, platform_private.onec_export_unrelated
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;

-- ---------------------------------------------------------------------------
-- 2. Что сейчас есть: контрагенты, договоры, оплаты и возвраты
-- ---------------------------------------------------------------------------
-- Пары-кандидаты уже отсортированы по предпочтению; берётся каждая, где свободны обе стороны.
CREATE FUNCTION platform_private.onec_one_to_one(p_left TEXT[], p_right UUID[])
RETURNS TABLE(left_key TEXT, right_id UUID) LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE
  used_left TEXT[] := '{}';
  used_right UUID[] := '{}';
  i INTEGER;
BEGIN
  FOR i IN 1 .. coalesce(array_length(p_left, 1), 0) LOOP
    CONTINUE WHEN p_left[i] = ANY(used_left) OR p_right[i] = ANY(used_right);
    used_left := used_left || p_left[i];
    used_right := used_right || p_right[i];
    left_key := p_left[i];
    right_id := p_right[i];
    RETURN NEXT;
  END LOOP;
END
$$;
REVOKE ALL ON FUNCTION platform_private.onec_one_to_one(TEXT[], UUID[]) FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;

-- enable_nestloop: размер промежуточных наборов планировщик оценивает в одну строку и соединяет их перебором (секунды на
-- тысячах записей); соединения по равенству должны идти через хеш.
CREATE FUNCTION platform_private.onec_export_source(p_organization_id UUID)
RETURNS TABLE(record_type TEXT, record_key TEXT, record_date DATE, sale_id UUID, case_id UUID, payload JSONB, display JSONB, hold JSONB)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' SET enable_nestloop = off AS $$
  WITH journal AS MATERIALIZED (
    -- Что уже уходило в 1С: по нему ключи остаются прежними.
    SELECT i.record_type, i.record_key, i.action, i.sale_id, i.case_id, i.payload, b.seq
    FROM platform_private.onec_export_items i
    JOIN platform_private.onec_export_batches b ON b.id = i.batch_id
    WHERE i.organization_id = p_organization_id
  ), live AS MATERIALIZED (
    -- Что сейчас числится в 1С: последняя отправка по ключу, если это не «Отменить».
    SELECT x.* FROM (SELECT DISTINCT ON (j.record_type, j.record_key) j.* FROM journal j
      ORDER BY j.record_type, j.record_key, j.seq DESC) x
    WHERE x.action <> 'cancelled'
  ), links AS MATERIALIZED (
    SELECT l.sale_id, l.case_id FROM platform_private.sales_register_case_links(p_organization_id) l
  ), cases AS MATERIALIZED (
    SELECT sc.id AS case_id, sc.canonical_lead_id AS lead_id, left(btrim(sc.student_display_name), 200) AS name,
      NULLIF(left(btrim(coalesce(cl.phone, '')), 100), '') AS phone, NULLIF(btrim(coalesce(sc.target_country, '')), '') AS country,
      (coalesce(sc.handoff_at, sc.created_at) AT TIME ZONE 'Asia/Bishkek')::DATE AS opened_on,
      platform_private.kgs_code(lsc.fields->>'service_cost_currency') AS contract_currency
    FROM platform.student_cases sc
    LEFT JOIN platform.clients cl ON cl.organization_id = sc.organization_id AND cl.id = sc.canonical_client_id
    LEFT JOIN platform_private.lead_sale_conditions lsc
      ON lsc.organization_id = sc.organization_id AND lsc.lead_id = sc.canonical_lead_id
    WHERE sc.organization_id = p_organization_id
  ), case_phones AS MATERIALIZED (
    -- Последние 9 цифр телефонов анкеты дела: свой номер ученика и номера родителей.
    SELECT f.student_case_id AS case_id, right(regexp_replace(f.value, '[^0-9]', '', 'g'), 9) AS phone9, f.field_key = 'mobile_phone' AS own
    FROM platform.student_profile_fields f
    WHERE f.organization_id = p_organization_id AND f.field_key LIKE '%mobile_phone'
      AND length(regexp_replace(coalesce(f.value, ''), '[^0-9]', '', 'g')) >= 9
  ), own_phones AS MATERIALIZED (
    -- Номер только ученика: записанный ещё и у родителя не отличает братьев и сестёр.
    SELECT p.case_id, p.phone9 FROM case_phones p WHERE p.own
    EXCEPT SELECT p.case_id, p.phone9 FROM case_phones p WHERE NOT p.own
  ), sales AS MATERIALIZED (
    -- Связь по телефону родителя приводит и брата: свой лид и другое имя — другой человек, к этому делу его не относим. Свой номер
    -- ученика из анкеты — тот же человек, как бы ни было записано имя.
    SELECT r.id AS sale_id,
      CASE WHEN coalesce(r.linked_lead_id, r.lead_id) IS NOT NULL AND coalesce(r.linked_lead_id, r.lead_id) IS DISTINCT FROM c.lead_id
        AND lower(regexp_replace(btrim(coalesce(r.fields->>'applicant_name', '')), '\s+', ' ', 'g'))
          IS DISTINCT FROM lower(regexp_replace(c.name, '\s+', ' ', 'g'))
        AND op.case_id IS NULL
        THEN NULL ELSE l.case_id END AS case_id,
      right(regexp_replace(coalesce(r.fields->>'phone', ''), '[^0-9]', '', 'g'), 9) AS phone9,
      coalesce(r.linked_lead_id, r.lead_id) AS lead_id,
      left(btrim(coalesce(r.fields->>'applicant_name', '')), 200) AS name,
      NULLIF(left(btrim(coalesce(r.fields->>'phone', '')), 100), '') AS phone,
      NULLIF(btrim(r.parent_name), '') AS parent_name, NULLIF(btrim(r.parent_phone), '') AS parent_phone,
      NULLIF(left(btrim(coalesce(r.fields->>'contract_number', '')), 100), '') AS number,
      CASE WHEN r.fields->>'signing_date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN (r.fields->>'signing_date')::DATE END AS signed_on,
      (r.created_at AT TIME ZONE 'Asia/Bishkek')::DATE AS created_on,
      platform_private.kgs_code(NULLIF(r.fields->>'service_cost_currency', '')) AS currency,
      CASE WHEN r.fields->>'service_cost_minor' ~ '^[0-9]{1,15}$' THEN (r.fields->>'service_cost_minor')::BIGINT END AS cost_minor,
      NULLIF(left(btrim(coalesce(r.fields->>'country', '')), 200), '') AS country,
      r.withdrawal_kind IS NOT NULL AS withdrawn,
      CASE WHEN r.fields->>'paid_currency' ~ '^[A-Z]{3}$' THEN platform_private.kgs_code(r.fields->>'paid_currency') END AS paid_currency,
      CASE WHEN r.fields->>'paid_minor' ~ '^[0-9]{1,15}$' THEN (r.fields->>'paid_minor')::BIGINT END AS paid_minor,
      coalesce(r.paid_date, CASE WHEN r.fields->>'signing_date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        THEN (r.fields->>'signing_date')::DATE END) AS paid_on,
      r.paid_date IS NOT NULL AS dated,
      -- Та же первая оплата в валюте договора, когда платили другой.
      CASE WHEN r.paid_contract_currency IS DISTINCT FROM platform_private.kgs_code(r.fields->>'paid_currency') THEN r.paid_contract_currency END AS other_currency,
      CASE WHEN r.paid_contract_currency IS DISTINCT FROM platform_private.kgs_code(r.fields->>'paid_currency') THEN r.paid_contract_minor END AS other_minor
    FROM platform_private.sales_register r
    JOIN links l ON l.sale_id = r.id
    LEFT JOIN cases c ON c.case_id = l.case_id
    LEFT JOIN own_phones op ON op.case_id = l.case_id AND op.phone9 = right(regexp_replace(coalesce(r.fields->>'phone', ''), '[^0-9]', '', 'g'), 9)
    WHERE r.organization_id = p_organization_id AND NOT r.archived
  ), fee AS MATERIALIZED (
    SELECT o.student_case_id AS case_id, platform_private.kgs_code(o.currency) AS currency, sum(o.amount_minor)::BIGINT AS amount
    FROM platform.payment_obligations o
    WHERE o.organization_id = p_organization_id AND o.category = 'evo_service_fee' AND o.archived_at IS NULL
    GROUP BY 1, 2
  ), case_cost AS MATERIALIZED (
    -- Цена договора дела, как в «Долгах»: валюта из условий продажи, если в ней есть взнос, иначе валюта взноса.
    SELECT f.case_id, v.currency, sum(f.amount) FILTER (WHERE f.currency = v.currency)::BIGINT AS cost_minor
    FROM fee f
    JOIN cases c ON c.case_id = f.case_id
    CROSS JOIN LATERAL (SELECT CASE WHEN EXISTS (SELECT 1 FROM fee x WHERE x.case_id = f.case_id AND x.currency = c.contract_currency)
      THEN c.contract_currency ELSE f.currency END AS currency) v
    GROUP BY 1, 2
  ), events AS MATERIALIZED (
    SELECT e.id, e.student_case_id AS case_id, e.event_type::TEXT AS kind, platform_private.kgs_code(e.currency) AS currency, e.amount_minor AS amount,
      (e.occurred_at AT TIME ZONE 'Asia/Bishkek')::DATE AS paid_on, o.label AS purpose, platform_private.kgs_code(o.currency) AS obligation_currency
    FROM platform.payment_events e
    JOIN platform.payment_obligations o ON o.organization_id = e.organization_id AND o.id = e.payment_obligation_id
    WHERE e.organization_id = p_organization_id AND e.event_type IN ('payment', 'refund')
  ), sale_money_raw AS MATERIALIZED (
    -- reach: на сколько дней дата платежа в деле может отличаться, чтобы это была та же оплата (без «Даты оплаты» — больше).
    SELECT s.sale_id, s.case_id, s.paid_currency AS currency, s.paid_minor AS amount, s.paid_on, 'sale:' || s.sale_id::TEXT AS key,
      CASE WHEN s.dated THEN 7 ELSE 14 END AS reach, s.other_currency, s.other_minor
    FROM sales s WHERE s.paid_currency IS NOT NULL AND s.paid_minor > 0 AND s.paid_on IS NOT NULL
    UNION ALL
    SELECT s.sale_id, s.case_id, x.currency, x.amount_minor, x.paid_on, 'extra:' || x.id::TEXT, 7, NULL, NULL
    FROM sales s
    JOIN platform_private.sales_register_extra_payments x ON x.organization_id = p_organization_id AND x.record_id = s.sale_id
      AND x.removed_at IS NULL AND x.amount_minor IS NOT NULL AND x.paid_on IS NOT NULL
  ), near AS MATERIALIZED (
    SELECT sm.key, ev.id AS event_id, ev.paid_on AS event_on, ev.currency = sm.currency AS same, abs(ev.paid_on - sm.paid_on) AS gap
    FROM sale_money_raw sm
    JOIN events ev ON ev.kind = 'payment' AND ev.case_id = sm.case_id AND abs(ev.paid_on - sm.paid_on) <= sm.reach
      AND ((ev.currency = sm.currency AND ev.amount = sm.amount) OR (ev.currency = sm.other_currency AND ev.amount = sm.other_minor))
  ), pairs AS MATERIALIZED (
    -- Одна и та же оплата в отчёте и в деле, строго один к одному: ближайшие по дате берутся первыми, остальные берут следующий
    -- свободный платёж.
    SELECT n.key, n.event_id, n.event_on, n.same
    FROM (SELECT array_agg(x.key ORDER BY x.same DESC, x.gap, x.event_on, x.key, x.event_id) AS keys,
        array_agg(x.event_id ORDER BY x.same DESC, x.gap, x.event_on, x.key, x.event_id) AS ids FROM near x) a
    CROSS JOIN LATERAL platform_private.onec_one_to_one(a.keys, a.ids) m
    JOIN near n ON n.key = m.left_key AND n.event_id = m.right_id
  ), sale_money AS MATERIALIZED (
    -- Дата — из дела: там записывают день оплаты.
    SELECT sm.sale_id, sm.case_id, sm.currency, sm.amount, CASE WHEN p.same THEN p.event_on ELSE sm.paid_on END AS paid_on, sm.key,
      p.key IS NOT NULL AS matched, l.record_key IS NOT NULL AS sent
    FROM sale_money_raw sm LEFT JOIN pairs p ON p.key = sm.key
    LEFT JOIN live l ON l.record_type = 'payment' AND l.record_key = sm.key
  ), repeats AS MATERIALIZED (
    -- Та же сумма в те же дни двумя строками отчёта по одному делу, а второй платёж дело не подтверждает: это повтор строки.
    SELECT a.key FROM sale_money a
    WHERE a.case_id IS NOT NULL AND NOT a.matched AND EXISTS (SELECT 1 FROM sale_money b WHERE b.case_id = a.case_id
      AND b.sale_id <> a.sale_id AND b.currency = a.currency AND b.amount = a.amount AND abs(b.paid_on - a.paid_on) <= 7
      AND (b.matched OR (b.sent, a.paid_on, a.key) > (a.sent, b.paid_on, b.key)))
  ), case_money AS MATERIALIZED (
    -- Платежи дела, которых нет в отчёте: записанные и там идут под ключом продажи.
    SELECT ev.* FROM events ev WHERE ev.kind = 'payment' AND NOT EXISTS (SELECT 1 FROM pairs p WHERE p.event_id = ev.id)
  ), case_wins AS MATERIALIZED (
    -- Несошедшийся остаток месяца: идут платежи дела, только если в сумме они больше несошедшихся оплат отчёта.
    SELECT c.case_id, c.currency, c.month
    FROM (SELECT ev.case_id, ev.currency, date_trunc('month', ev.paid_on) AS month, sum(ev.amount) AS amount
      FROM case_money ev GROUP BY 1, 2, 3) c
    LEFT JOIN (SELECT sm.case_id, sm.currency, date_trunc('month', sm.paid_on) AS month, sum(sm.amount) AS amount
      FROM sale_money sm WHERE sm.case_id IS NOT NULL AND NOT sm.matched AND NOT EXISTS (SELECT 1 FROM repeats r WHERE r.key = sm.key)
      GROUP BY 1, 2, 3) s ON s.case_id = c.case_id AND s.currency = c.currency AND s.month = c.month
    WHERE c.amount > coalesce(s.amount, 0)
  ), money AS MATERIALIZED (
    SELECT 'payment'::TEXT AS kind, 'event:' || ev.id::TEXT AS key, NULL::UUID AS sale_id, ev.case_id, ev.currency, ev.amount, ev.paid_on,
      ev.purpose, ev.obligation_currency, FALSE AS repeat
    FROM case_money ev
    JOIN case_wins w ON w.case_id = ev.case_id AND w.currency = ev.currency AND w.month = date_trunc('month', ev.paid_on)
    UNION ALL
    -- Запись с ключом продажи одинакова, есть у неё платёж в деле или нет, иначе файл писал бы «Изменить» зря.
    SELECT 'payment', sm.key, sm.sale_id, sm.case_id, sm.currency, sm.amount, sm.paid_on, NULL, NULL, r.key IS NOT NULL
    FROM sale_money sm
    LEFT JOIN repeats r ON r.key = sm.key
    LEFT JOIN case_wins w ON w.case_id = sm.case_id AND w.currency = sm.currency AND w.month = date_trunc('month', sm.paid_on)
    WHERE sm.case_id IS NULL OR sm.matched OR r.key IS NOT NULL OR w.case_id IS NULL
    UNION ALL
    SELECT 'refund', 'event:' || ev.id::TEXT, NULL, ev.case_id, ev.currency, ev.amount, ev.paid_on, ev.purpose, ev.obligation_currency, FALSE
    FROM events ev WHERE ev.kind = 'refund'
  ), sent_money AS (
    SELECT DISTINCT ON (j.record_key) j.record_key, j.action, j.case_id, j.payload FROM journal j
    WHERE j.record_type = 'payment' ORDER BY j.record_key, j.seq DESC
  ), free_keys AS (
    -- Ушедшие деньги, которых под этим ключом больше нет: тот же платёж теперь записан другой стороной.
    SELECT s.record_key, s.case_id, s.payload->>'currency' AS currency, (s.payload->>'amount_minor')::BIGINT AS amount,
      date_trunc('month', (s.payload->>'date')::DATE) AS month, s.payload->>'purpose' AS purpose,
      row_number() OVER (PARTITION BY s.case_id, s.payload->>'currency', s.payload->>'amount_minor',
        date_trunc('month', (s.payload->>'date')::DATE) ORDER BY s.payload->>'date', s.record_key) AS n
    FROM sent_money s
    WHERE s.action <> 'cancelled' AND s.case_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM money m WHERE m.kind = 'payment' AND m.key = s.record_key)
  ), unsent_money AS (
    SELECT m.key, m.case_id, m.currency, m.amount, date_trunc('month', m.paid_on) AS month,
      row_number() OVER (PARTITION BY m.case_id, m.currency, m.amount, date_trunc('month', m.paid_on) ORDER BY m.paid_on, m.key) AS n
    FROM money m
    WHERE m.kind = 'payment' AND m.case_id IS NOT NULL AND NOT m.repeat
      AND NOT EXISTS (SELECT 1 FROM sent_money s WHERE s.record_key = m.key AND s.action <> 'cancelled')
  ), adopted AS (
    SELECT u.key AS own_key, f.record_key, f.purpose FROM unsent_money u JOIN free_keys f USING (case_id, currency, amount, month, n)
  ), keyed_money AS (
    SELECT m.kind, coalesce(a.record_key, m.key) AS key, m.sale_id, m.case_id, m.currency, m.amount, m.paid_on,
      CASE WHEN a.record_key IS NULL THEN m.purpose ELSE a.purpose END AS purpose, m.obligation_currency, m.repeat
    FROM money m LEFT JOIN adopted a ON m.kind = 'payment' AND a.own_key = m.key
  ), sole_sale AS (
    SELECT s.case_id FROM sales s WHERE s.case_id IS NOT NULL GROUP BY s.case_id HAVING count(*) = 1
  ), priced AS (
    -- Цена — как в «Долгах»: у дела со взносом и одной продажей берётся взнос, иначе цена из отчёта. Двум продажам одного
    -- дела взнос не достаётся: он посчитался бы дважды.
    SELECT s.*, o.case_id IS NOT NULL AS only_sale, coalesce(cc.currency, s.currency) AS contract_currency,
      coalesce(cc.cost_minor, s.cost_minor) AS contract_minor
    FROM sales s
    LEFT JOIN sole_sale o ON o.case_id = s.case_id
    LEFT JOIN case_cost cc ON cc.case_id = o.case_id
      AND (cc.currency = s.currency OR NOT EXISTS (SELECT 1 FROM case_cost y WHERE y.case_id = cc.case_id AND y.currency <> cc.currency))
  ), owner AS (
    -- Чей ключ договора сейчас: продажи из последней отправки (ушёл без продажи — свободен).
    SELECT DISTINCT ON (j.record_key) j.record_key, j.sale_id, j.seq FROM journal j
    WHERE j.record_type = 'contract' ORDER BY j.record_key, j.seq DESC
  ), own_contract AS (
    SELECT DISTINCT ON (o.sale_id) o.sale_id, o.record_key FROM owner o
    WHERE o.sale_id IS NOT NULL ORDER BY o.sale_id, o.seq DESC
  ), case_contract AS (
    -- Договор дела, уходивший без продажи.
    SELECT DISTINCT ON (j.case_id, j.payload->>'currency') j.case_id, j.payload->>'currency' AS currency, j.record_key FROM journal j
    WHERE j.record_type = 'contract' AND j.sale_id IS NULL ORDER BY j.case_id, j.payload->>'currency', j.seq DESC
  ), claims AS MATERIALIZED (
    -- Договор дела без продажи переходит к продаже, только если она у дела одна и ключ никому не достался.
    SELECT p.*, o.record_key AS own_key, k.record_key AS case_key
    FROM priced p
    -- Ключ дела остаётся за продажей, пока она относится к этому делу: иначе дело получило бы тот же ключ второй раз.
    LEFT JOIN own_contract o ON o.sale_id = p.sale_id
      AND (o.record_key = 'sale:' || p.sale_id::TEXT OR o.record_key LIKE 'case:' || p.case_id::TEXT || ':%')
    LEFT JOIN case_contract k ON p.only_sale AND k.case_id = p.case_id AND k.currency IS NOT DISTINCT FROM p.contract_currency
      AND EXISTS (SELECT 1 FROM owner x WHERE x.record_key = k.record_key AND x.sale_id IS NULL)
  ), case_only AS (
    SELECT cc.case_id, cc.currency, cc.cost_minor, coalesce(k.record_key, 'case:' || cc.case_id::TEXT || ':' || cc.currency) AS key
    FROM case_cost cc
    LEFT JOIN case_contract k ON k.case_id = cc.case_id AND k.currency IS NOT DISTINCT FROM cc.currency
    WHERE NOT EXISTS (SELECT 1 FROM sales s WHERE s.case_id = cc.case_id)
  ), contracts AS (
    SELECT coalesce(cl.own_key, cl.case_key, 'sale:' || cl.sale_id::TEXT) AS key, cl.sale_id, cl.case_id, cl.lead_id, cl.number,
      cl.signed_on AS date, coalesce(cl.signed_on, cl.created_on) AS since, cl.contract_currency AS currency,
      cl.contract_minor AS cost_minor, coalesce(cl.country, c.country) AS country, cl.withdrawn,
      cl.name, cl.phone, cl.parent_name, cl.parent_phone
    FROM claims cl LEFT JOIN cases c ON c.case_id = cl.case_id
    UNION ALL
    SELECT x.key, NULL, x.case_id, c.lead_id, NULL, c.opened_on, c.opened_on, x.currency, x.cost_minor, c.country, FALSE,
      c.name, c.phone, NULL, NULL
    FROM case_only x JOIN cases c ON c.case_id = x.case_id
  ), sale_person AS (
    SELECT DISTINCT ON (j.sale_id) j.sale_id, j.record_key FROM journal j
    WHERE j.record_type = 'counterparty' AND j.sale_id IS NOT NULL ORDER BY j.sale_id, j.seq DESC
  ), case_person AS (
    SELECT DISTINCT ON (j.case_id) j.case_id, j.record_key FROM journal j
    WHERE j.record_type = 'counterparty' AND j.sale_id IS NULL AND j.case_id IS NOT NULL ORDER BY j.case_id, j.seq DESC
  ), people AS MATERIALIZED (
    SELECT ct.*, coalesce(sp.record_key,
        -- От дела контрагент переходит только к своему: записанный без продажи и тому же лиду.
        CASE WHEN ct.sale_id IS NULL OR ct.lead_id = c.lead_id THEN cp.record_key END,
        'lead:' || ct.lead_id::TEXT,
        -- Лида у продажи нет: лид дела берётся только при том же имени (по телефону родителя связывается и брат).
        CASE WHEN ct.sale_id IS NULL OR lower(regexp_replace(ct.name, '\s+', ' ', 'g')) = lower(regexp_replace(c.name, '\s+', ' ', 'g'))
          THEN coalesce('lead:' || c.lead_id::TEXT, CASE WHEN ct.sale_id IS NULL THEN 'case:' || ct.case_id::TEXT END) END,
        'sale:' || ct.sale_id::TEXT) AS person_key,
      coalesce(NULLIF(ct.name, ''), ct.parent_name, 'Без имени') AS shown_name
    FROM contracts ct
    LEFT JOIN cases c ON c.case_id = ct.case_id
    LEFT JOIN sale_person sp ON sp.sale_id = ct.sale_id
    LEFT JOIN case_person cp ON cp.case_id = ct.case_id
  ), candidates AS (
    SELECT m.kind, m.key, p.key AS contract_key, p.currency IS NOT DISTINCT FROM coalesce(m.obligation_currency, m.currency) AS fits
    FROM keyed_money m JOIN people p ON p.sale_id = m.sale_id
    UNION ALL
    SELECT m.kind, m.key, p.key, p.currency IS NOT DISTINCT FROM coalesce(m.obligation_currency, m.currency)
    FROM keyed_money m JOIN people p ON p.case_id = m.case_id WHERE m.sale_id IS NULL
  ), chosen AS (
    SELECT DISTINCT ON (x.kind, x.key) x.kind, x.key, x.contract_key FROM candidates x
    ORDER BY x.kind, x.key, x.fits DESC, x.contract_key
  ), payments AS (
    -- Платёж без договора (например сбор по делу без продажи): контрагент всё равно назван — по делу.
    SELECT m.kind, m.key, m.paid_on, m.sale_id, m.case_id, m.currency, m.amount, m.purpose, m.repeat, x.contract_key,
      coalesce(p.person_key, cp.record_key, 'lead:' || c.lead_id::TEXT, 'case:' || m.case_id::TEXT) AS person_key,
      coalesce(p.shown_name, c.name) AS counterparty_name, p.number AS contract_number
    FROM keyed_money m
    LEFT JOIN chosen x ON x.kind = m.kind AND x.key = m.key
    LEFT JOIN people p ON p.key = x.contract_key
    LEFT JOIN cases c ON c.case_id = m.case_id
    LEFT JOIN case_person cp ON cp.case_id = m.case_id
  ), counterparties AS (
    SELECT DISTINCT ON (x.key) x.* FROM (
      SELECT p.person_key AS key, p.sale_id, p.case_id, p.shown_name AS name, p.phone, p.parent_name, p.parent_phone, p.since AS date,
        p.key AS contract_key
      FROM people p
      UNION ALL
      SELECT pm.person_key, NULL, pm.case_id, c.name, c.phone, NULL, NULL, c.opened_on, NULL
      FROM payments pm JOIN cases c ON c.case_id = pm.case_id WHERE pm.contract_key IS NULL
    ) x ORDER BY x.key, (x.contract_key IS NOT NULL) DESC, (x.sale_id IS NOT NULL) DESC, x.date DESC NULLS LAST, x.contract_key
  ), unlinked AS MATERIALIZED (
    -- Продажи, для которых дело не нашлось: тот же человек может быть записан и в деле (другой лид, латиница вместо кириллицы).
    SELECT s.sale_id, s.lead_id, s.name, s.phone9, coalesce(s.signed_on, s.created_on) AS signed_on, s.currency, s.cost_minor
    FROM sales s WHERE s.case_id IS NULL
  ), case_numbers AS MATERIALIZED (
    SELECT p.case_id, p.phone9 FROM own_phones p
    UNION SELECT c.case_id, right(regexp_replace(c.phone, '[^0-9]', '', 'g'), 9) FROM cases c
    WHERE length(regexp_replace(coalesce(c.phone, ''), '[^0-9]', '', 'g')) >= 9
  ), likely AS (
    -- Что может быть одним и тем же: лид, телефон ученика или клиента, та же оплата, та же цена договора в близкие дни.
    SELECT u.sale_id, c.case_id, 1 AS rank, 'lead'::TEXT AS reason FROM unlinked u JOIN cases c ON c.lead_id = u.lead_id
    UNION ALL
    SELECT u.sale_id, p.case_id, 2, 'phone' FROM unlinked u JOIN case_numbers p ON p.phone9 = u.phone9
    UNION ALL
    SELECT u.sale_id, ev.case_id, 3, 'amount' FROM unlinked u
    JOIN sale_money_raw sm ON sm.sale_id = u.sale_id
    JOIN case_money ev ON ev.currency = sm.currency AND ev.amount = sm.amount AND abs(ev.paid_on - sm.paid_on) <= sm.reach
    UNION ALL
    SELECT u.sale_id, ev.case_id, 3, 'amount' FROM unlinked u
    JOIN sale_money_raw sm ON sm.sale_id = u.sale_id
    JOIN case_money ev ON ev.currency = sm.other_currency AND ev.amount = sm.other_minor AND abs(ev.paid_on - sm.paid_on) <= sm.reach
    UNION ALL
    SELECT u.sale_id, x.case_id, 4, 'contract' FROM unlinked u
    JOIN case_only x ON x.currency = u.currency AND x.cost_minor = u.cost_minor
    JOIN cases c ON c.case_id = x.case_id AND abs(c.opened_on - u.signed_on) <= 14
  ), sent_cases AS (
    SELECT DISTINCT l.case_id FROM live l WHERE l.sale_id IS NULL AND l.record_type <> 'counterparty' AND l.case_id IS NOT NULL
  ), sent_sales AS (
    SELECT DISTINCT l.sale_id FROM live l WHERE l.record_type <> 'counterparty' AND l.sale_id IS NOT NULL
  ), flagged AS MATERIALIZED (
    -- Идёт одна сторона пары: продажа, а если дело уже в 1С — дело. Обе уже там — держать нечего.
    SELECT x.sale_id, x.case_id, x.reason,
      CASE WHEN sc.case_id IS NULL THEN 'case' WHEN ss.sale_id IS NULL THEN 'sale' END AS side
    FROM (SELECT DISTINCT ON (k.sale_id, k.case_id) k.sale_id, k.case_id, k.reason FROM likely k ORDER BY k.sale_id, k.case_id, k.rank) x
    LEFT JOIN sent_cases sc ON sc.case_id = x.case_id
    LEFT JOIN sent_sales ss ON ss.sale_id = x.sale_id
    WHERE NOT EXISTS (SELECT 1 FROM platform_private.onec_export_unrelated n
      WHERE n.organization_id = p_organization_id AND n.sale_id = x.sale_id AND n.case_id = x.case_id)
  ), held AS MATERIALIZED (
    SELECT f.side, f.sale_id, f.case_id, jsonb_build_object('sale_id', f.sale_id, 'case_id', f.case_id, 'side', f.side, 'reason', f.reason,
      'sale_name', u.name, 'case_name', c.name) AS pair
    FROM flagged f JOIN unlinked u ON u.sale_id = f.sale_id JOIN cases c ON c.case_id = f.case_id
    WHERE f.side IS NOT NULL
  ), held_cases AS (
    SELECT h.case_id, jsonb_agg(h.pair ORDER BY h.sale_id) AS hold FROM held h WHERE h.side = 'case' GROUP BY h.case_id
  ), held_sales AS (
    SELECT h.sale_id, jsonb_agg(h.pair ORDER BY h.case_id) AS hold FROM held h WHERE h.side = 'sale' GROUP BY h.sale_id
  )
  SELECT 'counterparty'::TEXT, cp.key, cp.date, cp.sale_id, cp.case_id,
    jsonb_strip_nulls(jsonb_build_object('name', cp.name, 'phone', cp.phone, 'parent_name', cp.parent_name, 'parent_phone', cp.parent_phone)),
    '{}'::JSONB, NULL::JSONB
  FROM counterparties cp
  UNION ALL
  SELECT 'contract', p.key, p.since, p.sale_id, p.case_id,
    jsonb_strip_nulls(jsonb_build_object('counterparty_key', p.person_key, 'number', p.number, 'date', p.date, 'currency', p.currency,
      'amount_minor', p.cost_minor, 'country', p.country, 'withdrawn', CASE WHEN p.withdrawn THEN TRUE END)),
    jsonb_strip_nulls(jsonb_build_object('counterparty_name', p.shown_name)),
    coalesce(hs.hold, hc.hold)
  FROM people p
  LEFT JOIN held_sales hs ON hs.sale_id = p.sale_id
  LEFT JOIN held_cases hc ON p.sale_id IS NULL AND hc.case_id = p.case_id
  UNION ALL
  SELECT pm.kind, pm.key, pm.paid_on, pm.sale_id, pm.case_id,
    jsonb_strip_nulls(jsonb_build_object('counterparty_key', pm.person_key, 'contract_key', pm.contract_key, 'date', pm.paid_on,
      'currency', pm.currency, 'amount_minor', pm.amount, 'purpose', pm.purpose)),
    jsonb_strip_nulls(jsonb_build_object('counterparty_name', pm.counterparty_name, 'contract_number', pm.contract_number)),
    coalesce(hs.hold, hc.hold, CASE WHEN pm.repeat THEN jsonb_build_array(jsonb_build_object('sale_id', pm.sale_id, 'case_id', pm.case_id,
      'side', 'sale', 'reason', 'repeat', 'sale_name', s.name, 'case_name', c.name)) END)
  FROM payments pm
  LEFT JOIN held_sales hs ON hs.sale_id = pm.sale_id
  LEFT JOIN held_cases hc ON pm.sale_id IS NULL AND hc.case_id = pm.case_id
  LEFT JOIN sales s ON pm.repeat AND s.sale_id = pm.sale_id
  LEFT JOIN cases c ON pm.repeat AND c.case_id = pm.case_id
$$;

-- ---------------------------------------------------------------------------
-- 3. Разница с тем, что уже ушло
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.onec_export_diff(p_organization_id UUID, p_from DATE, p_to DATE)
RETURNS TABLE(record_type TEXT, record_key TEXT, action TEXT, content_hash TEXT, sale_id UUID, case_id UUID, payload JSONB, display JSONB)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH source AS MATERIALIZED (
    SELECT * FROM platform_private.onec_export_source(p_organization_id)
  ), current_records AS MATERIALIZED (
    -- Ключ в пакете не повторяется: одна лишняя строка остановила бы выгрузку для всех. Задержанное до проверки связи не идёт.
    SELECT DISTINCT ON (s.record_type, s.record_key) s.*, md5(s.payload::TEXT) AS hash
    FROM source s WHERE s.hold IS NULL
    ORDER BY s.record_type, s.record_key, s.record_date DESC NULLS LAST, s.sale_id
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
  ), changed AS MATERIALIZED (
    SELECT c.* FROM current_records c JOIN sent s ON s.record_type = c.record_type AND s.record_key = c.record_key
    WHERE s.action <> 'cancelled' AND s.content_hash <> c.hash
  ), fresh_money AS (
    -- Новые деньги — с начала учёта по «по»; отменённые раньше и вернувшиеся тоже новые.
    SELECT c.* FROM current_records c, floor f
    WHERE c.record_type IN ('payment', 'refund') AND c.record_date >= f.day AND c.record_date <= p_to
      AND NOT EXISTS (SELECT 1 FROM sent s WHERE s.record_type = c.record_type AND s.record_key = c.record_key AND s.action <> 'cancelled')
  ), moved AS (
    -- Деньги этого пакета, новые и изменённые: их договоры и контрагенты уходят тем же файлом.
    SELECT m.payload FROM fresh_money m
    UNION ALL
    SELECT x.payload FROM changed x WHERE x.record_type IN ('payment', 'refund')
  ), fresh_contracts AS (
    SELECT c.* FROM current_records c, floor f
    WHERE c.record_type = 'contract'
      AND NOT EXISTS (SELECT 1 FROM sent s WHERE s.record_type = 'contract' AND s.record_key = c.record_key AND s.action <> 'cancelled')
      AND (c.record_key IN (SELECT m.payload->>'contract_key' FROM moved m)
        -- Отказ без денег в 1С не нужен.
        OR (c.record_date >= f.day AND c.record_date <= p_to AND NOT coalesce((c.payload->>'withdrawn')::BOOLEAN, FALSE)))
  ), fresh_people AS (
    SELECT c.* FROM current_records c
    WHERE c.record_type = 'counterparty'
      AND NOT EXISTS (SELECT 1 FROM sent s WHERE s.record_type = 'counterparty' AND s.record_key = c.record_key AND s.action <> 'cancelled')
      AND c.record_key IN (SELECT ct.payload->>'counterparty_key' FROM fresh_contracts ct
        UNION SELECT x.payload->>'counterparty_key' FROM changed x
        UNION SELECT m.payload->>'counterparty_key' FROM moved m)
  )
  SELECT n.record_type, n.record_key, 'new', n.hash, n.sale_id, n.case_id, n.payload, n.display
  FROM (SELECT * FROM fresh_people UNION ALL SELECT * FROM fresh_contracts UNION ALL SELECT * FROM fresh_money) n
  UNION ALL
  SELECT c.record_type, c.record_key, 'changed', c.hash, c.sale_id, c.case_id, c.payload, c.display
  FROM changed c
  UNION ALL
  SELECT s.record_type, s.record_key, 'cancelled', s.content_hash, s.sale_id, s.case_id, s.payload, s.display
  FROM sent s
  -- Контрагента в 1С не отменяем: у него там могут быть другие документы. Задержанное не отменяется: оно есть в source.
  WHERE s.action <> 'cancelled' AND s.record_type <> 'counterparty'
    AND NOT EXISTS (SELECT 1 FROM source c WHERE c.record_type = s.record_type AND c.record_key = s.record_key)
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
  v_known RECORD;
BEGIN
  v_membership := platform_private.onec_export_actor(p_organization_id);
  IF p_from IS NULL OR p_to IS NULL OR p_from > p_to OR p_from < DATE '2000-01-01' OR p_to > DATE '2100-12-31' OR p_request_id IS NULL THEN
    RAISE EXCEPTION 'onec_export_invalid' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('onec_export:' || p_organization_id::TEXT, 0));
  SELECT b.id, b.period_from, b.period_to INTO v_known FROM platform_private.onec_export_batches b
  WHERE b.organization_id = p_organization_id AND b.request_id = p_request_id;
  IF FOUND THEN
    -- Тот же запрос с другими датами — это не повтор: старый файл под ним не отдаётся.
    IF v_known.period_from <> p_from OR v_known.period_to <> p_to THEN
      RAISE EXCEPTION 'onec_export_request_conflict' USING ERRCODE = '22023';
    END IF;
    RETURN platform_private.onec_export_batch_payload(p_organization_id, v_known.id);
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

-- «Выгружено до…», что накопилось, что не вошло (проверьте связь) и прошлые файлы.
CREATE FUNCTION platform.onec_export_status_v1(p_organization_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_today DATE := (now() AT TIME ZONE 'Asia/Bishkek')::DATE;
  v_first DATE;
  v_until DATE;
  v_last RECORD;
  v_pending JSONB;
  v_held JSONB;
  v_held_count BIGINT;
  v_batches JSONB;
BEGIN
  PERFORM platform_private.onec_export_actor(p_organization_id);
  SELECT b.period_from INTO v_first FROM platform_private.onec_export_batches b
  WHERE b.organization_id = p_organization_id ORDER BY b.seq LIMIT 1;
  -- «Выгружено до» — самая поздняя «По» из всех файлов, а не из последнего.
  SELECT max(b.period_to) INTO v_until FROM platform_private.onec_export_batches b WHERE b.organization_id = p_organization_id;
  SELECT b.id, b.created_at, i.display_name INTO v_last
  FROM platform_private.onec_export_batches b
  LEFT JOIN LATERAL platform_private.staff_membership_identity(b.organization_id, b.created_by_membership_id) i ON TRUE
  WHERE b.organization_id = p_organization_id ORDER BY b.seq DESC LIMIT 1;
  IF v_first IS NOT NULL THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('type', d.record_type, 'action', d.action, 'count', d.n)
        ORDER BY d.record_type, d.action), '[]'::JSONB) INTO v_pending
    FROM (SELECT x.record_type, x.action, count(*) AS n FROM platform_private.onec_export_diff(p_organization_id, v_first, v_today) x
      GROUP BY x.record_type, x.action) d;
  END IF;
  -- Задержанное за период учёта (до первой выгрузки — за текущий месяц, как поле «С»), по паре «продажа — дело».
  WITH rows AS (
    SELECT h.pair->>'sale_id' AS sale_id, h.pair->>'case_id' AS case_id, h.pair->>'side' AS side, h.pair->>'reason' AS reason,
      h.pair->>'sale_name' AS sale_name, h.pair->>'case_name' AS case_name, s.record_type, s.record_date,
      s.payload->>'currency' AS currency, (s.payload->>'amount_minor')::BIGINT AS amount
    FROM platform_private.onec_export_source(p_organization_id) s
    CROSS JOIN LATERAL jsonb_array_elements(s.hold) h(pair)
    WHERE s.record_date >= coalesce(v_first, date_trunc('month', v_today)::DATE) AND s.record_date <= v_today
  ), sums AS (
    SELECT sale_id, case_id, side, reason, sale_name, case_name, record_type, currency, sum(amount)::BIGINT AS amount,
      count(*) AS n, max(record_date) AS day
    FROM rows GROUP BY sale_id, case_id, side, reason, sale_name, case_name, record_type, currency
  ), pairs AS (
    SELECT g.*, row_number() OVER (ORDER BY g.day DESC, g.sale_id, g.case_id) AS place
    FROM (SELECT sale_id, case_id, side, reason, sale_name, case_name, max(day) AS day,
        jsonb_agg(jsonb_build_object('type', record_type, 'currency', currency, 'amount_minor', amount, 'count', n)
          ORDER BY record_type, currency) AS records
      FROM sums GROUP BY sale_id, case_id, side, reason, sale_name, case_name) g
  )
  SELECT count(*), coalesce(jsonb_agg(jsonb_build_object('sale_id', p.sale_id, 'case_id', p.case_id, 'side', p.side, 'reason', p.reason,
      'sale_name', p.sale_name, 'case_name', p.case_name, 'date', p.day, 'records', p.records) ORDER BY p.place)
      FILTER (WHERE p.place <= 30), '[]'::JSONB)
  INTO v_held_count, v_held FROM pairs p;
  SELECT coalesce(jsonb_agg(jsonb_build_object('batch_id', x.id, 'period_from', x.period_from, 'period_to', x.period_to,
      'created_at', x.created_at, 'by', x.display_name, 'rows', x.n) ORDER BY x.seq DESC), '[]'::JSONB) INTO v_batches
  FROM (SELECT b.id, b.seq, b.period_from, b.period_to, b.created_at, i.display_name,
      (SELECT count(*) FROM platform_private.onec_export_items it WHERE it.batch_id = b.id) AS n
    FROM platform_private.onec_export_batches b
    LEFT JOIN LATERAL platform_private.staff_membership_identity(b.organization_id, b.created_by_membership_id) i ON TRUE
    WHERE b.organization_id = p_organization_id ORDER BY b.seq DESC LIMIT 12) x;
  RETURN jsonb_build_object('schema_version', 1, 'organization_id', p_organization_id, 'today', v_today, 'first_from', v_first,
    'last', CASE WHEN v_last.id IS NULL THEN NULL ELSE jsonb_build_object('batch_id', v_last.id, 'period_to', v_until,
      'created_at', v_last.created_at, 'by', v_last.display_name) END,
    'pending', v_pending, 'held', v_held, 'held_count', v_held_count, 'batches', v_batches);
END
$$;

-- «Разные люди»: продажа и дело из списка проверки — не одно и то же, в следующем файле идут обе.
CREATE FUNCTION platform.onec_export_unrelated_v1(p_organization_id UUID, p_sale_id UUID, p_case_id UUID)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_membership UUID;
BEGIN
  v_membership := platform_private.onec_export_actor(p_organization_id);
  IF NOT EXISTS (SELECT 1 FROM platform_private.sales_register r WHERE r.organization_id = p_organization_id AND r.id = p_sale_id)
    OR NOT EXISTS (SELECT 1 FROM platform.student_cases c WHERE c.organization_id = p_organization_id AND c.id = p_case_id)
  THEN
    RAISE EXCEPTION 'onec_export_invalid' USING ERRCODE = '22023';
  END IF;
  INSERT INTO platform_private.onec_export_unrelated (organization_id, sale_id, case_id, decided_by_membership_id)
  VALUES (p_organization_id, p_sale_id, p_case_id, v_membership)
  ON CONFLICT DO NOTHING;
  RETURN jsonb_build_object('schema_version', 1, 'organization_id', p_organization_id, 'ok', TRUE);
END
$$;

REVOKE ALL ON FUNCTION platform.onec_export_run_v1(UUID, DATE, DATE, UUID), platform.onec_export_batch_v1(UUID, UUID),
  platform.onec_export_status_v1(UUID), platform.onec_export_unrelated_v1(UUID, UUID, UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT EXECUTE ON FUNCTION platform.onec_export_run_v1(UUID, DATE, DATE, UUID), platform.onec_export_batch_v1(UUID, UUID),
  platform.onec_export_status_v1(UUID), platform.onec_export_unrelated_v1(UUID, UUID, UUID) TO authenticated;

COMMIT;
