-- Выгрузка в 1С (задача 31.12.2026): файл за период, который бухгалтер загружает в 1С, и сверка «что уже выгружено, что
-- изменилось». Прямой связи с 1С нет.
--
-- Два правила (02.01.2027):
-- А. Отправленное неприкосновенно. «Изменить» и «Отменить» — только когда изменили, вернули или удалили саму эту запись
--    (строку отчёта, доплату, платёж дела, взносы договора). Новая связь, пара или дело отправленное не отменяют; сторона,
--    которая совпала с отправленным, не идёт. Связь отправленной продажи с делом закреплена, пока в самой строке не сменят
--    лид, имя или телефон так, что она перестанет быть похожа на это дело.
-- Б. Сомнение — в список, а не в файл. Сама программа сводит только точные пары: та же валюта и сумма (или сумма по
--    договору), близкая дата, ровно один кандидат. Всё остальное, что может быть теми же деньгами, ждёт в «Проверьте связь»,
--    пока человек не скажет «это разное».
--
-- * Деньги: оплата из «Отчёта продаж» (и доплата) и платёж дела. Точная пара идёт одной записью с ключом отчёта и датой
--   оплаты из отчёта (если в строке «Даты оплаты» нет — датой дела).
--   Две разные продажи одного дела идут обе (в «Получено за месяц», 445 и 499, берётся большая из них). Возвраты — из дел.
-- * Что может быть тем же и ждёт решения: несошедшееся по одному делу (другая сумма, валюта, частями, несколько кандидатов),
--   повтор строки отчёта, дело и строка без дела с тем же лидом, телефоном, именем, суммой или ценой, телефон родителя,
--   цена договора не как в деле. Идёт одна сторона: та, что уже в 1С, иначе отчёт (для дела без строк — продажа).
-- * Журнал: каждая выгрузка записывает, что ушло, и поля самой записи на этот момент. Повторная выгрузка — только новое,
--   изменённое и отменённое.
-- * Что при выгрузке ждало в списке, запоминается и само в файл не переходит: снимают ответ человека (на то, что в строке
--   списка, про деньги и про договоры отдельно), правка самой записи и удаление второй стороны.
-- * Учтённое отправленной записью само в файл не идёт, пока та в 1С: или это та же пара, или вопрос в списке.
-- * Ушедший договор продажи с ценой из взноса дела: взнос во второй валюте его не переписывает; когда в деле две продажи,
--   взнос между ними не делится — договор остаётся с ушедшей ценой, пока цену не изменят в самой строке.
-- * Строку отдали другому человеку (другой лид, другое имя) — прежний контрагент не переименовывается: ушедшие записи
--   переходят под нового.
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
-- 1. Журнал обмена, запомненные пары и решения людей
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
  -- То, что видит 1С; display — подписи для файла на момент выгрузки.
  payload JSONB NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  display JSONB NOT NULL CHECK (jsonb_typeof(display) = 'object'),
  -- Поля самой записи на момент отправки: «Изменить» — только когда изменились они.
  own JSONB NOT NULL CHECK (jsonb_typeof(own) = 'object'),
  sale_id UUID,
  case_id UUID,
  PRIMARY KEY (batch_id, record_type, record_key),
  FOREIGN KEY (organization_id, batch_id) REFERENCES platform_private.onec_export_batches (organization_id, id) ON DELETE RESTRICT
);
CREATE INDEX onec_export_items_key ON platform_private.onec_export_items (organization_id, record_type, record_key);
-- Учтённое отправленной записью (та же оплата с другой стороны; строка отчёта с ценой ушедшего договора дела): больше не
-- выгружается и не спрашивается.
CREATE TABLE platform_private.onec_export_covers (
  organization_id UUID NOT NULL REFERENCES platform.organizations(id),
  record_type TEXT NOT NULL CHECK (record_type IN ('payment', 'contract')),
  covered_key TEXT NOT NULL CHECK (length(covered_key) BETWEEN 1 AND 100),
  sent_key TEXT NOT NULL CHECK (length(sent_key) BETWEEN 1 AND 100),
  -- Поля самой строки на момент учёта (договор): пока их не меняли, она остаётся этим договором.
  print JSONB CHECK (print IS NULL OR jsonb_typeof(print) = 'object'),
  PRIMARY KEY (organization_id, record_type, covered_key)
);
-- Что при выгрузке ждало в «Проверьте связь», каждый вопрос отдельно; print — поля самой записи на тот момент. Память не
-- стирается: снят ли вопрос (ответ, правка записи, удалённая вторая сторона), проверяется при чтении.
CREATE TABLE platform_private.onec_export_holds (
  organization_id UUID NOT NULL REFERENCES platform.organizations(id),
  record_type TEXT NOT NULL CHECK (record_type IN ('contract', 'payment', 'refund')),
  record_key TEXT NOT NULL CHECK (length(record_key) BETWEEN 1 AND 100),
  ref TEXT NOT NULL CHECK (length(ref) BETWEEN 1 AND 100),
  other TEXT NOT NULL CHECK (length(other) BETWEEN 1 AND 100),
  reason TEXT NOT NULL CHECK (length(reason) BETWEEN 1 AND 20),
  rank INTEGER NOT NULL,
  print JSONB NOT NULL CHECK (jsonb_typeof(print) = 'object'),
  PRIMARY KEY (organization_id, record_type, record_key, ref, other)
);
-- Решение человека «это разное»: что ждало и на что это похоже, отдельно про договоры и про деньги — ответ на один вопрос
-- другой не снимает.
CREATE TABLE platform_private.onec_export_apart (
  organization_id UUID NOT NULL REFERENCES platform.organizations(id),
  held_ref TEXT NOT NULL CHECK (held_ref ~ '^(row|case|sale|extra|event):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  other_ref TEXT NOT NULL CHECK (other_ref ~ '^(row|case|sale|extra|event):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  scope TEXT NOT NULL CHECK (scope IN ('contract', 'money')),
  decided_by_membership_id UUID NOT NULL,
  decided_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (organization_id, held_ref, other_ref, scope),
  FOREIGN KEY (organization_id, decided_by_membership_id) REFERENCES platform.organization_memberships (organization_id, id)
);
ALTER TABLE platform_private.onec_export_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.onec_export_batches FORCE ROW LEVEL SECURITY;
ALTER TABLE platform_private.onec_export_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.onec_export_items FORCE ROW LEVEL SECURITY;
ALTER TABLE platform_private.onec_export_covers ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.onec_export_covers FORCE ROW LEVEL SECURITY;
ALTER TABLE platform_private.onec_export_apart ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.onec_export_apart FORCE ROW LEVEL SECURITY;
ALTER TABLE platform_private.onec_export_holds ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.onec_export_holds FORCE ROW LEVEL SECURITY;
REVOKE ALL ON platform_private.onec_export_batches, platform_private.onec_export_items, platform_private.onec_export_covers,
  platform_private.onec_export_apart, platform_private.onec_export_holds
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;

-- ---------------------------------------------------------------------------
-- 2. Что сейчас есть и что из этого сомнительно
-- ---------------------------------------------------------------------------
-- Отправленное переписывается только в тех полях, которые изменились в самой записи ('basis' и 'ref' — откуда они взяты,
-- 'who', 'row_currency' и 'row_cost' — какой тогда была строка: в файл они не идут).
CREATE FUNCTION platform_private.onec_export_patch(p_payload JSONB, p_was JSONB, p_now JSONB)
RETURNS JSONB LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT (p_payload - coalesce((SELECT array_agg(k) FROM jsonb_object_keys(p_was || p_now) k
      WHERE k NOT IN ('basis', 'ref', 'who', 'row_currency', 'row_cost') AND (p_was -> k) IS DISTINCT FROM (p_now -> k)), '{}'::TEXT[]))
    || coalesce((SELECT jsonb_object_agg(k, p_now -> k) FROM jsonb_object_keys(p_now) k
      WHERE k NOT IN ('basis', 'ref', 'who', 'row_currency', 'row_cost') AND (p_was -> k) IS DISTINCT FROM (p_now -> k)), '{}'::JSONB)
$$;
REVOKE ALL ON FUNCTION platform_private.onec_export_patch(JSONB, JSONB, JSONB) FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;

-- Строку отдали другому человеку: лид уже не тот, что в коде контрагента, или она перепривязана (не похожа на своё дело).
-- Код строки (sale:) ничей другой, его менять незачем.
CREATE FUNCTION platform_private.onec_export_moved(p_key TEXT, p_lead UUID, p_relinked BOOLEAN)
RETURNS BOOLEAN LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT coalesce(p_key LIKE 'lead:%' AND p_lead IS NOT NULL AND p_key <> 'lead:' || p_lead::TEXT, FALSE)
    OR coalesce(p_relinked AND p_key NOT LIKE 'sale:%', FALSE)
$$;
REVOKE ALL ON FUNCTION platform_private.onec_export_moved(TEXT, UUID, BOOLEAN)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;

-- Все записи на сейчас (контрагенты, договоры, оплаты, возвраты). У каждой: own — её собственные поля; hold — почему ждёт
-- решения (только у того, чего в 1С нет); covered_by — ключ записи, которой она уже учтена; questions — все вопросы того,
-- что ждёт, и поля записи (их запоминает выгрузка).
-- enable_nestloop: размер промежуточных наборов планировщик оценивает в одну строку и соединяет их перебором (секунды на
-- тысячах записей); соединения по равенству должны идти через хеш.
CREATE FUNCTION platform_private.onec_export_source(p_organization_id UUID, p_from DATE DEFAULT NULL)
RETURNS TABLE(record_type TEXT, record_key TEXT, record_date DATE, own_date DATE, sale_id UUID, case_id UUID, payload JSONB,
  display JSONB, own JSONB, hold JSONB, covered_by TEXT, questions JSONB)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' SET enable_nestloop = off AS $$
  WITH journal AS MATERIALIZED (
    SELECT i.record_type, i.record_key, i.action, i.sale_id, i.case_id, i.payload, i.own, b.seq
    FROM platform_private.onec_export_items i
    JOIN platform_private.onec_export_batches b ON b.id = i.batch_id
    WHERE i.organization_id = p_organization_id
  ), floor AS (
    -- Начало учёта: «С» первой выгрузки (до неё — та, что выбирают сейчас).
    SELECT coalesce((SELECT b.period_from FROM platform_private.onec_export_batches b
      WHERE b.organization_id = p_organization_id ORDER BY b.seq LIMIT 1), p_from) AS day
  ), live AS MATERIALIZED (
    -- Что сейчас числится в 1С: последняя отправка по ключу, если это не «Отменить».
    SELECT x.* FROM (SELECT DISTINCT ON (j.record_type, j.record_key) j.* FROM journal j
      ORDER BY j.record_type, j.record_key, j.seq DESC) x
    WHERE x.action <> 'cancelled'
  ), apart AS MATERIALIZED (
    -- «Это разное» действует в обе стороны; про деньги и про договоры отвечают отдельно.
    SELECT a.held_ref AS ref, a.other_ref AS other, a.scope FROM platform_private.onec_export_apart a WHERE a.organization_id = p_organization_id
    UNION
    SELECT a.other_ref, a.held_ref, a.scope FROM platform_private.onec_export_apart a WHERE a.organization_id = p_organization_id
  ), apart_money AS MATERIALIZED (
    SELECT a.ref, a.other FROM apart a WHERE a.scope = 'money'
  ), apart_contract AS MATERIALIZED (
    SELECT a.ref, a.other FROM apart a WHERE a.scope = 'contract'
  ), covers AS MATERIALIZED (
    SELECT c.sent_key, c.covered_key, c.print FROM platform_private.onec_export_covers c
    WHERE c.organization_id = p_organization_id AND c.record_type = 'payment'
  ), cases AS MATERIALIZED (
    SELECT sc.id AS case_id, sc.canonical_lead_id AS lead_id, left(btrim(sc.student_display_name), 200) AS name,
      lower(regexp_replace(btrim(sc.student_display_name), '\s+', ' ', 'g')) AS name_key,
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
  ), events AS MATERIALIZED (
    SELECT 'event:' || e.id::TEXT AS key, e.student_case_id AS case_id, e.event_type::TEXT AS kind,
      platform_private.kgs_code(e.currency) AS currency, e.amount_minor AS amount,
      (e.occurred_at AT TIME ZONE 'Asia/Bishkek')::DATE AS day, left(o.label, 500) AS purpose,
      platform_private.kgs_code(o.currency) AS obligation_currency
    FROM platform.payment_events e
    JOIN platform.payment_obligations o ON o.organization_id = e.organization_id AND o.id = e.payment_obligation_id
    WHERE e.organization_id = p_organization_id AND e.event_type IN ('payment', 'refund')
  ), report_owner AS MATERIALIZED (
    SELECT 'sale:' || r.id::TEXT AS key, r.id AS sale_id FROM platform_private.sales_register r WHERE r.organization_id = p_organization_id
    UNION ALL
    SELECT 'extra:' || x.id::TEXT, x.record_id FROM platform_private.sales_register_extra_payments x WHERE x.organization_id = p_organization_id
  ), tied AS MATERIALIZED (
    -- Связь отправленной продажи с делом закреплена: дело из первой её отправки, иначе то, чем она учтена. who — чьей строка
    -- тогда была (лид, имя, телефон).
    SELECT DISTINCT ON (t.sale_id) t.sale_id, t.case_id, t.who FROM (
      SELECT j.sale_id, j.case_id, j.own->'who' AS who, j.seq FROM journal j
      WHERE j.sale_id IS NOT NULL AND j.case_id IS NOT NULL AND j.own ? 'who'
      UNION ALL
      SELECT r.sale_id, e.case_id, c.print->'who', 9223372036854775807 FROM covers c
      JOIN report_owner r ON r.key = c.sent_key JOIN events e ON e.key = c.covered_key
      UNION ALL
      SELECT r.sale_id, e.case_id, c.print->'who', 9223372036854775807 FROM covers c
      JOIN report_owner r ON r.key = c.covered_key JOIN events e ON e.key = c.sent_key
      UNION ALL
      SELECT split_part(c.covered_key, ':', 2)::UUID, l.case_id,
        jsonb_strip_nulls(jsonb_build_object('lead', c.print->'lead', 'name', c.print->'name', 'phone', c.print->'phone')), 9223372036854775807
      FROM platform_private.onec_export_covers c JOIN live l ON l.record_type = 'contract' AND l.record_key = c.sent_key
      WHERE c.organization_id = p_organization_id AND c.record_type = 'contract'
    ) t ORDER BY t.sale_id, t.seq, t.case_id
  ), links AS MATERIALIZED (
    SELECT l.sale_id, l.case_id FROM platform_private.sales_register_case_links(p_organization_id) l
  ), sales AS MATERIALIZED (
    -- Связь только по телефону родителя (брат или сестра, другой лид и другое имя) — не связь, а вопрос человеку. Отправленная
    -- продажа держится своего дела, пока в самой строке не сменили лид на чужой или имя и телефон так, что она перестала быть
    -- похожа на него: переименованное дело или новый номер ученика её не отвязывают. Перепривязанная идёт по новой связи, а
    -- прежнее дело (tied_case_id) само к ней ничего не добавляет. firm — связь надёжнее одного совпадения имени.
    SELECT r.id AS sale_id,
      CASE WHEN w.relinked THEN w.natural_id ELSE coalesce(t.case_id, w.natural_id) END AS case_id,
      CASE WHEN w.relinked THEN t.case_id END AS tied_case_id, w.relinked, i.who,
      tp.case_id IS NOT NULL OR op.case_id IS NOT NULL AS firm,
      CASE WHEN t.case_id IS NULL AND v.parent_only THEN l.case_id END AS parent_case_id,
      right(regexp_replace(coalesce(r.fields->>'phone', ''), '[^0-9]', '', 'g'), 9) AS phone9,
      coalesce(r.linked_lead_id, r.lead_id) AS lead_id,
      left(btrim(coalesce(r.fields->>'applicant_name', '')), 200) AS name,
      lower(regexp_replace(btrim(coalesce(r.fields->>'applicant_name', '')), '\s+', ' ', 'g')) AS name_key,
      NULLIF(left(btrim(coalesce(r.fields->>'phone', '')), 100), '') AS phone,
      NULLIF(left(btrim(r.parent_name), 200), '') AS parent_name, NULLIF(left(btrim(r.parent_phone), 100), '') AS parent_phone,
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
    LEFT JOIN tied t ON t.sale_id = r.id
    LEFT JOIN cases tc ON tc.case_id = t.case_id
    LEFT JOIN own_phones tp ON tp.case_id = t.case_id AND tp.phone9 = right(regexp_replace(coalesce(r.fields->>'phone', ''), '[^0-9]', '', 'g'), 9)
    CROSS JOIN LATERAL (SELECT l.case_id IS NOT NULL AND NOT coalesce(coalesce(r.linked_lead_id, r.lead_id) = c.lead_id, FALSE)
      AND lower(regexp_replace(btrim(coalesce(r.fields->>'applicant_name', '')), '\s+', ' ', 'g')) IS DISTINCT FROM c.name_key
      AND op.case_id IS NULL AS parent_only) v
    CROSS JOIN LATERAL (SELECT jsonb_strip_nulls(jsonb_build_object('lead', coalesce(r.linked_lead_id, r.lead_id),
      'name', NULLIF(lower(regexp_replace(btrim(coalesce(r.fields->>'applicant_name', '')), '\s+', ' ', 'g')), ''),
      'phone', NULLIF(right(regexp_replace(coalesce(r.fields->>'phone', ''), '[^0-9]', '', 'g'), 9), ''))) AS who) i
    CROSS JOIN LATERAL (SELECT CASE WHEN NOT v.parent_only THEN l.case_id END AS natural_id,
      t.case_id IS NOT NULL AND i.who IS DISTINCT FROM t.who
        AND NOT coalesce(coalesce(r.linked_lead_id, r.lead_id) = tc.lead_id, FALSE)
        AND (coalesce(coalesce(r.linked_lead_id, r.lead_id)::TEXT <> coalesce(t.who->>'lead', ''), FALSE)
          OR (lower(regexp_replace(btrim(coalesce(r.fields->>'applicant_name', '')), '\s+', ' ', 'g')) IS DISTINCT FROM tc.name_key
            AND tp.case_id IS NULL)) AS relinked) w
    WHERE r.organization_id = p_organization_id AND NOT r.archived
  ), row_print AS MATERIALIZED (
    -- Поля самой строки отчёта: по ним видно, что изменили её, а не то, что появилось рядом.
    SELECT s.sale_id, jsonb_strip_nulls(jsonb_build_object('lead', s.lead_id, 'name', NULLIF(s.name_key, ''),
      'phone', NULLIF(s.phone9, ''), 'number', s.number, 'signed', s.signed_on, 'currency', s.currency, 'cost', s.cost_minor,
      'country', s.country, 'withdrawn', s.withdrawn)) AS print
    FROM sales s
  ), contract_memo AS MATERIALIZED (
    -- Строка, уже учтённая ушедшим договором дела: это он и остаётся, пока её не изменят, не отвяжут от дела или не скажут
    -- «это разное».
    SELECT c.covered_key AS key, l.case_id, l.record_key AS by, l.payload->>'counterparty_key' AS person_key
    FROM platform_private.onec_export_covers c
    JOIN live l ON l.record_type = 'contract' AND l.record_key = c.sent_key
    JOIN row_print p ON 'sale:' || p.sale_id::TEXT = c.covered_key AND p.print = c.print
    JOIN sales s ON s.sale_id = p.sale_id AND s.case_id = l.case_id
    WHERE c.organization_id = p_organization_id AND c.record_type = 'contract'
      AND NOT EXISTS (SELECT 1 FROM apart_contract a WHERE a.ref = 'row:' || p.sale_id::TEXT AND a.other = 'case:' || l.case_id::TEXT)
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
  ), report AS MATERIALIZED (
    -- Деньги отчёта: первая оплата строки и доплаты. reach — на сколько дней может отличаться дата платежа в деле.
    SELECT m.key, m.sale_id, s.case_id, m.currency, m.amount, coalesce(m.own_date, (l.own->>'date')::DATE) AS day, m.reach,
      m.dated AND m.own_date IS NOT NULL AS dated, m.other_currency, m.other_minor, l.record_key IS NOT NULL AS live,
      (l.own->>'date')::DATE AS sent_day
    FROM (
      SELECT 'sale:' || x.sale_id::TEXT AS key, x.sale_id, x.paid_currency AS currency, x.paid_minor AS amount, x.paid_on AS own_date,
        CASE WHEN x.dated THEN 7 ELSE 14 END AS reach, x.dated, x.other_currency, x.other_minor
      FROM sales x WHERE x.paid_currency IS NOT NULL AND x.paid_minor > 0
      UNION ALL
      SELECT 'extra:' || e.id::TEXT, e.record_id, platform_private.kgs_code(e.currency), e.amount_minor, e.paid_on, 7, TRUE, NULL, NULL
      FROM platform_private.sales_register_extra_payments e
      WHERE e.organization_id = p_organization_id AND e.removed_at IS NULL AND e.amount_minor > 0
    ) m
    JOIN sales s ON s.sale_id = m.sale_id
    LEFT JOIN live l ON l.record_type = 'payment' AND l.record_key = m.key
    WHERE coalesce(m.own_date, (l.own->>'date')::DATE) IS NOT NULL AND (m.currency IS NOT NULL OR l.record_key IS NOT NULL)
  ), incomplete AS MATERIALIZED (
    -- Первая оплата строки без даты или без валюты: в файл её не выписать, и пропасть молча она не должна. У доплаты дата и
    -- валюта обязательны в самой таблице.
    SELECT 'sale:' || x.sale_id::TEXT AS key, x.sale_id, x.case_id, x.paid_currency AS currency, x.paid_minor AS amount, x.paid_on AS day
    FROM sales x
    WHERE x.paid_minor > 0 AND (x.paid_on IS NULL OR x.paid_currency IS NULL)
      AND NOT EXISTS (SELECT 1 FROM report r WHERE r.key = 'sale:' || x.sale_id::TEXT)
  ), forms AS MATERIALIZED (
    -- Все написания одной оплаты: как платили и в валюте договора.
    SELECT r.key, r.currency, r.amount FROM report r
    UNION
    SELECT r.key, r.other_currency, r.other_minor FROM report r WHERE r.other_currency IS NOT NULL AND r.other_minor IS NOT NULL
  ), paid AS MATERIALIZED (
    SELECT e.key, e.case_id, e.currency, e.amount, e.day, l.record_key IS NOT NULL AS live, (l.own->>'date')::DATE AS sent_day
    FROM events e LEFT JOIN live l ON l.record_type = 'payment' AND l.record_key = e.key
    WHERE e.kind = 'payment'
  ), counted AS MATERIALIZED (
    -- Учтённое отправленным платежом само в файл не идёт, пока тот в 1С и есть в CRM: это та же пара или вопрос человеку.
    SELECT c.covered_key AS key, c.sent_key AS by
    FROM covers c JOIN live l ON l.record_type = 'payment' AND l.record_key = c.sent_key
    WHERE (EXISTS (SELECT 1 FROM report r WHERE r.key = c.sent_key) OR EXISTS (SELECT 1 FROM events e WHERE e.key = c.sent_key))
      AND NOT EXISTS (SELECT 1 FROM live x WHERE x.record_type = 'payment' AND x.record_key = c.covered_key)
      AND NOT EXISTS (SELECT 1 FROM apart_money a WHERE a.ref = c.covered_key AND a.other = c.sent_key)
  ), near AS MATERIALIZED (
    -- Что в деле может быть той же оплатой: то же дело, та же сумма (или сумма по договору), не дальше 31 дня. У
    -- отправленной записи считается и дата, с которой она ушла: дату могли поправить, а вторая сторона записана по старой.
    -- Такая пара не точная — решает человек.
    SELECT DISTINCT r.key AS report_key, e.key AS event_key,
      -- Оплата отчёта до начала учёта, а платёж дела после него: та ли это оплата, решает человек.
      abs(e.day - r.day) <= r.reach AND NOT coalesce(r.dated AND NOT r.live AND r.day < fl.day AND e.day >= fl.day, FALSE) AS exact,
      r.live AS report_live, e.live AS event_live
    FROM report r
    JOIN forms f ON f.key = r.key
    JOIN paid e ON e.case_id = r.case_id AND e.currency = f.currency AND e.amount = f.amount
    CROSS JOIN floor fl
    WHERE (abs(e.day - r.day) <= 31 OR abs(coalesce(e.sent_day, e.day) - coalesce(r.sent_day, r.day)) <= 31)
      AND NOT EXISTS (SELECT 1 FROM apart_money a WHERE a.ref = r.key AND a.other = e.key)
  ), rival AS MATERIALIZED (
    -- Тем же деньгам дела есть другое объяснение, значит кандидат не один: та же сумма есть в деле двумя частями, или в отчёте
    -- в те же дни есть оплата без своей пары (другая валюта без пересчёта, ещё не записанная в деле, исправленная сумма), или
    -- в строке того же дела ждёт та же сумма без даты.
    SELECT n.report_key, n.event_key FROM near n
    JOIN report r ON r.key = n.report_key
    JOIN paid e ON e.key = n.event_key
    JOIN paid a ON a.case_id = e.case_id AND a.currency = e.currency AND a.key <> e.key AND abs(a.day - r.day) <= 31
    JOIN paid b ON b.case_id = e.case_id AND b.currency = e.currency AND b.amount = e.amount - a.amount
      AND b.key > a.key AND b.key <> e.key AND abs(b.day - r.day) <= 31
    WHERE n.exact
    UNION
    SELECT n.report_key, n.event_key FROM near n
    JOIN paid e ON e.key = n.event_key
    JOIN report x ON x.case_id = e.case_id AND x.key <> n.report_key AND abs(e.day - x.day) <= x.reach
    WHERE n.exact
      AND NOT EXISTS (SELECT 1 FROM near m WHERE m.report_key = x.key AND m.exact)
      AND NOT EXISTS (SELECT 1 FROM apart_money a WHERE a.ref = x.key AND a.other = e.key)
    UNION
    SELECT n.report_key, n.event_key FROM near n
    JOIN paid e ON e.key = n.event_key
    JOIN incomplete i ON i.case_id = e.case_id AND i.amount = e.amount AND i.key <> n.report_key
      AND (i.currency IS NULL OR i.currency = e.currency) AND (i.day IS NULL OR abs(e.day - i.day) <= 31)
    WHERE n.exact
      AND NOT EXISTS (SELECT 1 FROM apart_money a WHERE a.ref = i.key AND a.other = e.key)
  ), kept_any AS (
    -- Сведённая раньше пара с отправленной записью держится, пока это те же деньги и вторая сторона в 1С не ушла.
    SELECT r.key AS report_key, e.key AS event_key, c.covered_key
    FROM covers c JOIN report r ON r.key = c.sent_key AND r.live JOIN paid e ON e.key = c.covered_key AND NOT e.live AND e.case_id = r.case_id
    JOIN forms f ON f.key = r.key AND f.currency = e.currency AND f.amount = e.amount
    WHERE NOT EXISTS (SELECT 1 FROM apart_money a WHERE a.ref = r.key AND a.other = e.key)
    UNION ALL
    SELECT r.key, e.key, c.covered_key
    FROM covers c JOIN paid e ON e.key = c.sent_key AND e.live JOIN report r ON r.key = c.covered_key AND NOT r.live AND r.case_id = e.case_id
    JOIN forms f ON f.key = r.key AND f.currency = e.currency AND f.amount = e.amount
    WHERE NOT EXISTS (SELECT 1 FROM apart_money a WHERE a.ref = r.key AND a.other = e.key)
  ), kept AS MATERIALIZED (
    SELECT DISTINCT ON (k.event_key) k.* FROM (SELECT DISTINCT ON (x.report_key) x.* FROM kept_any x ORDER BY x.report_key, x.event_key) k
    ORDER BY k.event_key, k.report_key
  ), a_cand AS (
    -- Отправленное ищет себе пару среди того, что ещё не ушло. Кандидаты считаются все, и неотправленные: отправка одной из
    -- сторон не делает неоднозначное однозначным.
    SELECT x.* FROM (SELECT n.report_key, n.event_key, n.report_live, n.event_live,
        count(*) OVER (PARTITION BY n.report_key) AS report_n, count(*) OVER (PARTITION BY n.event_key) AS event_n
      FROM near n
      WHERE n.exact
        AND NOT EXISTS (SELECT 1 FROM kept k WHERE k.report_key = n.report_key)
        AND NOT EXISTS (SELECT 1 FROM kept k WHERE k.event_key = n.event_key)
        AND NOT EXISTS (SELECT 1 FROM counted c WHERE c.key = n.report_key)
        AND NOT EXISTS (SELECT 1 FROM counted c WHERE c.key = n.event_key)) x
    WHERE x.report_live <> x.event_live
  ), taken AS MATERIALIZED (
    SELECT k.report_key, k.event_key, k.covered_key FROM kept k
    UNION ALL
    SELECT a.report_key, a.event_key, CASE WHEN a.report_live THEN a.event_key ELSE a.report_key END
    FROM a_cand a WHERE a.report_n = 1 AND a.event_n = 1
      AND NOT EXISTS (SELECT 1 FROM rival p WHERE p.report_key = a.report_key AND p.event_key = a.event_key)
  ), blocked AS MATERIALIZED (
    -- Похоже на то, что уже в 1С и ничем ещё не подтверждено: сама программа это не сводит.
    SELECT n.event_key AS key FROM near n WHERE n.report_live AND NOT n.event_live
      AND NOT EXISTS (SELECT 1 FROM taken t WHERE t.report_key = n.report_key)
    UNION
    SELECT n.report_key FROM near n WHERE n.event_live AND NOT n.report_live
      AND NOT EXISTS (SELECT 1 FROM taken t WHERE t.event_key = n.event_key)
  ), b_cand AS (
    SELECT n.report_key, n.event_key,
      count(*) OVER (PARTITION BY n.report_key) AS report_n, count(*) OVER (PARTITION BY n.event_key) AS event_n
    FROM near n
    WHERE n.exact AND NOT n.report_live AND NOT n.event_live
      AND NOT EXISTS (SELECT 1 FROM taken t WHERE t.report_key = n.report_key)
      AND NOT EXISTS (SELECT 1 FROM taken t WHERE t.event_key = n.event_key)
      AND NOT EXISTS (SELECT 1 FROM counted c WHERE c.key = n.report_key)
      AND NOT EXISTS (SELECT 1 FROM counted c WHERE c.key = n.event_key)
  ), pairs AS MATERIALIZED (
    SELECT t.report_key, t.event_key, t.covered_key FROM taken t
    UNION ALL
    -- Новая пара — только ровно один кандидат с обеих сторон: запись идёт под ключом отчёта, дело покрыто ею.
    SELECT b.report_key, b.event_key, b.event_key FROM b_cand b
    WHERE b.report_n = 1 AND b.event_n = 1
      AND NOT EXISTS (SELECT 1 FROM blocked x WHERE x.key = b.report_key) AND NOT EXISTS (SELECT 1 FROM blocked x WHERE x.key = b.event_key)
      AND NOT EXISTS (SELECT 1 FROM rival p WHERE p.report_key = b.report_key AND p.event_key = b.event_key)
  ), covered AS MATERIALIZED (
    SELECT p.covered_key AS key, CASE WHEN p.covered_key = p.event_key THEN p.report_key ELSE p.event_key END AS by FROM pairs p
  ), report_x AS MATERIALIZED (
    SELECT r.*, p.report_key IS NOT NULL AS confirmed FROM report r LEFT JOIN pairs p ON p.report_key = r.key
  ), paid_x AS MATERIALIZED (
    SELECT e.*, p.event_key IS NOT NULL AS confirmed FROM paid e LEFT JOIN pairs p ON p.event_key = e.key
  ), unlinked AS MATERIALIZED (
    SELECT s.* FROM sales s WHERE s.case_id IS NULL
  ), row_money AS MATERIALIZED (
    SELECT r.sale_id, f.currency, f.amount, r.day, r.reach FROM report r JOIN forms f ON f.key = r.key
    UNION
    SELECT r.sale_id, f.currency, f.amount, r.sent_day, r.reach FROM report r JOIN forms f ON f.key = r.key
    WHERE r.sent_day IS NOT NULL
  ), case_numbers AS MATERIALIZED (
    SELECT p.case_id, p.phone9 FROM own_phones p
    UNION SELECT c.case_id, right(regexp_replace(c.phone, '[^0-9]', '', 'g'), 9) FROM cases c
    WHERE length(regexp_replace(coalesce(c.phone, ''), '[^0-9]', '', 'g')) >= 9
  ), row_near AS MATERIALIZED (
    -- Строки отчёта с общей приметой человека: лид, телефон, имя или номер договора.
    SELECT a.sale_id AS x, b.sale_id AS y FROM sales a JOIN sales b ON b.lead_id = a.lead_id WHERE a.sale_id <> b.sale_id
    UNION SELECT a.sale_id, b.sale_id FROM sales a JOIN sales b ON b.phone9 = a.phone9 WHERE a.sale_id <> b.sale_id AND length(a.phone9) = 9
    UNION SELECT a.sale_id, b.sale_id FROM sales a JOIN sales b ON b.name_key = a.name_key WHERE a.sale_id <> b.sale_id AND a.name_key <> ''
    UNION SELECT a.sale_id, b.sale_id FROM sales a JOIN sales b ON b.number = a.number WHERE a.sale_id <> b.sale_id
  ), row_money_alike AS MATERIALIZED (
    SELECT DISTINCT m.sale_id AS x, n.sale_id AS y FROM row_near p
    JOIN row_money m ON m.sale_id = p.x JOIN row_money n ON n.sale_id = p.y AND n.currency = m.currency AND n.amount = m.amount
    WHERE abs(n.day - m.day) <= 31
  ), row_alike AS (
    -- Две строки об одной продаже. whole — про дело хотя бы одной ничего не известно: ждёт вся строка. По одному делу ждёт
    -- только повторный договор (оплаты решает сверка по делу).
    SELECT n.x, n.y, coalesce(a.case_id <> b.case_id, TRUE) AS whole
    FROM row_near n
    JOIN sales a ON a.sale_id = n.x
    JOIN sales b ON b.sale_id = n.y
    LEFT JOIN row_money_alike m ON m.x = n.x AND m.y = n.y
    -- По разным делам — те же деньги или номер договора; по одному делу и без дела — те же деньги или та же цена в те же недели:
    -- связь обеих строк с одним делом сомнение не снимает.
    WHERE CASE
        WHEN a.case_id <> b.case_id THEN m.x IS NOT NULL OR coalesce(a.number = b.number, FALSE)
        ELSE m.x IS NOT NULL OR ((a.cost_minor IS NULL OR b.cost_minor IS NULL OR (a.currency = b.currency AND a.cost_minor = b.cost_minor))
          AND abs(coalesce(a.signed_on, a.created_on) - coalesce(b.signed_on, b.created_on)) <= 31) END
    UNION
    -- Копия строки и без общих примет: та же первая оплата (как платили или по договору) в те же дни и та же цена; цена, не
    -- записанная в одной из строк, их не различает.
    SELECT a.sale_id, b.sale_id, TRUE FROM sales a
    JOIN forms fa ON fa.key = 'sale:' || a.sale_id::TEXT
    JOIN forms fb ON fb.currency = fa.currency AND fb.amount = fa.amount AND fb.key LIKE 'sale:%' AND fb.key <> fa.key
    JOIN sales b ON fb.key = 'sale:' || b.sale_id::TEXT
    WHERE abs(b.paid_on - a.paid_on) <= 1 AND (a.case_id IS NULL OR b.case_id IS NULL)
      AND (a.cost_minor IS NULL OR b.cost_minor IS NULL OR (a.currency = b.currency AND a.cost_minor = b.cost_minor))
  ), live_contracts AS MATERIALIZED (
    SELECT l.sale_id FROM live l WHERE l.record_type = 'contract' AND l.sale_id IS NOT NULL
    UNION SELECT split_part(m.key, ':', 2)::UUID FROM contract_memo m
  ), live_rows AS MATERIALIZED (
    SELECT DISTINCT l.sale_id FROM live l WHERE l.record_type <> 'counterparty' AND l.sale_id IS NOT NULL
  ), live_cases AS MATERIALIZED (
    SELECT DISTINCT l.case_id FROM live l WHERE l.record_type <> 'counterparty' AND l.case_id IS NOT NULL
  ), row_dups AS MATERIALIZED (
    -- Ждёт отстающая строка пары: та, чей договор не в 1С, без дела, подписана позже. Ушедший один платёж договор не отпускает.
    SELECT r.x, r.y, bool_or(r.whole) AS whole
    FROM row_alike r
    JOIN sales a ON a.sale_id = r.x
    JOIN sales b ON b.sale_id = r.y
    LEFT JOIN live_contracts la ON la.sale_id = r.x
    LEFT JOIN live_contracts lb ON lb.sale_id = r.y
    WHERE la.sale_id IS NULL
      AND ROW(lb.sale_id IS NOT NULL, b.case_id IS NOT NULL, coalesce(a.signed_on, a.created_on), a.sale_id)
        > ROW(FALSE, a.case_id IS NOT NULL, coalesce(b.signed_on, b.created_on), b.sale_id)
      AND NOT (EXISTS (SELECT 1 FROM apart_contract p WHERE p.ref = 'row:' || r.x::TEXT AND p.other = 'row:' || r.y::TEXT)
        AND EXISTS (SELECT 1 FROM apart_money p WHERE p.ref = 'row:' || r.x::TEXT AND p.other = 'row:' || r.y::TEXT))
    GROUP BY r.x, r.y
  ), sole_sale AS (
    SELECT s.case_id FROM sales s WHERE s.case_id IS NOT NULL GROUP BY s.case_id HAVING count(*) = 1
  ), sibling AS (
    -- Цены других строк того же человека, не привязанных к этому делу.
    SELECT DISTINCT n.x AS sale_id, y.currency, y.cost_minor FROM row_near n
    JOIN sales a ON a.sale_id = n.x
    JOIN sales y ON y.sale_id = n.y AND y.case_id IS DISTINCT FROM a.case_id
    WHERE y.cost_minor IS NOT NULL
  ), row_contract AS MATERIALIZED (
    -- Цена — как в «Долгах»: у дела со взносом и одной строкой берётся взнос, иначе цена из отчёта. Двум строкам одного
    -- дела взнос не достаётся: он посчитался бы дважды. Отправленный договор берёт цену оттуда же, откуда взял, и в той же
    -- валюте взноса: взнос во второй валюте её не стирает. Появилась в деле вторая продажа — взнос стал общим: отправленный
    -- договор остаётся с ушедшей ценой, пока цену не изменят в самой строке. То же, когда взнос вырос ровно на цену другой
    -- строки того же человека, к делу не привязанной: это её договор.
    SELECT 'sale:' || p.sale_id::TEXT AS key, p.sale_id, p.case_id, p.lead_id, p.firm, p.number, p.signed_on,
      coalesce(p.signed_on, p.created_on) AS since, coalesce(p.country, c.country) AS country, p.country AS own_country, p.withdrawn,
      p.name, p.phone,
      p.parent_name, p.parent_phone, l.record_key IS NOT NULL AS live, v.basis,
      CASE WHEN h.frozen THEN l.own->>'currency'
        WHEN v.basis = 'case' AND NOT s2.shared AND f.amount IS NOT NULL THEN f.currency
        WHEN v.basis = 'case' AND NOT s2.shared AND cc.cost_minor IS NOT NULL THEN cc.currency
        ELSE p.currency END AS currency,
      CASE WHEN h.frozen THEN (l.own->>'amount_minor')::BIGINT
        WHEN v.basis = 'case' AND NOT s2.shared AND f.amount IS NOT NULL THEN f.amount
        WHEN v.basis = 'case' AND NOT s2.shared AND cc.cost_minor IS NOT NULL THEN cc.cost_minor
        ELSE p.cost_minor END AS cost_minor,
      p.currency AS row_currency, p.cost_minor AS row_cost
    FROM sales p
    LEFT JOIN cases c ON c.case_id = p.case_id
    LEFT JOIN live l ON l.record_type = 'contract' AND l.record_key = 'sale:' || p.sale_id::TEXT
    LEFT JOIN case_cost cc ON cc.case_id = p.case_id
      AND (cc.currency = p.currency OR NOT EXISTS (SELECT 1 FROM case_cost y WHERE y.case_id = cc.case_id AND y.currency <> cc.currency))
    -- Взнос в той валюте, в которой договор ушёл.
    LEFT JOIN fee f ON f.case_id = p.case_id AND f.currency = l.own->>'currency' AND l.own->>'basis' = 'case'
    LEFT JOIN sole_sale o ON o.case_id = p.case_id
    LEFT JOIN sibling g ON g.sale_id = p.sale_id AND g.currency = l.own->>'currency'
      AND g.cost_minor = f.amount - (l.own->>'amount_minor')::BIGINT
    CROSS JOIN LATERAL (SELECT coalesce(l.own->>'basis',
      CASE WHEN o.case_id IS NOT NULL AND cc.cost_minor IS NOT NULL THEN 'case' ELSE 'report' END) AS basis) v
    CROSS JOIN LATERAL (SELECT v.basis = 'case' AND l.record_key IS NOT NULL AND p.case_id IS NOT NULL AND o.case_id IS NULL AS shared) s2
    CROSS JOIN LATERAL (SELECT (s2.shared OR (v.basis = 'case' AND g.sale_id IS NOT NULL))
      AND p.currency IS NOT DISTINCT FROM l.own->>'row_currency'
      AND p.cost_minor IS NOT DISTINCT FROM (l.own->>'row_cost')::BIGINT AS frozen) h
  ), case_sent AS MATERIALIZED (
    -- Договоры дел, уже ушедшие в 1С, у дел с взносами в этой валюте.
    SELECT l.case_id, l.record_key, f.currency, f.amount AS cost_minor, l.payload->>'currency' AS sent_currency,
      (l.payload->>'amount_minor')::BIGINT AS sent_minor, l.payload->>'counterparty_key' AS person_key, l.own->>'date' AS sent_date
    FROM live l JOIN fee f ON f.case_id = l.case_id AND l.record_key = 'case:' || l.case_id::TEXT || ':' || f.currency
    WHERE l.record_type = 'contract'
  ), counted_contract AS MATERIALIZED (
    -- Строка, учтённая ушедшим договором дела, отвязалась от него без смены лида (поправили телефон, имя): сама она не идёт,
    -- пока тот договор в 1С. Смену лида считаем правкой самой записи: это другой ученик, и договор идёт своим чередом.
    SELECT s.sale_id, k.case_id
    FROM platform_private.onec_export_covers c
    JOIN case_sent k ON k.record_key = c.sent_key
    JOIN sales s ON s.sale_id = split_part(c.covered_key, ':', 2)::UUID
    WHERE c.organization_id = p_organization_id AND c.record_type = 'contract'
      AND s.case_id IS DISTINCT FROM k.case_id AND c.print->>'lead' IS NOT DISTINCT FROM s.lead_id::TEXT
      AND NOT EXISTS (SELECT 1 FROM live x WHERE x.record_type = 'contract' AND x.record_key = c.covered_key)
      AND NOT EXISTS (SELECT 1 FROM apart_contract a WHERE a.ref = 'row:' || s.sale_id::TEXT AND a.other = 'case:' || k.case_id::TEXT)
  ), live_row_cases AS (
    SELECT DISTINCT x.case_id FROM row_contract x WHERE x.live AND x.case_id IS NOT NULL
  ), covering AS MATERIALIZED (
    -- Договор дела уже в 1С, а есть строка отчёта с той же ценой: это он и есть. Учтённая раньше строка им и остаётся,
    -- даже если рядом появилась другая.
    SELECT p.key, p.sale_id, m.case_id, m.by, m.person_key
    FROM contract_memo m JOIN row_contract p ON p.key = m.key WHERE NOT p.live
    UNION ALL
    (SELECT DISTINCT ON (k.record_key) p.key, p.sale_id, k.case_id, k.record_key, k.person_key
    FROM case_sent k JOIN row_contract p ON p.case_id = k.case_id
    LEFT JOIN live_row_cases x ON x.case_id = k.case_id
    WHERE NOT p.live AND x.case_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM contract_memo m WHERE m.by = k.record_key OR m.key = p.key)
      AND ((p.currency = k.sent_currency AND p.cost_minor IS NOT DISTINCT FROM k.sent_minor)
        OR (p.currency = k.currency AND p.cost_minor IS NOT DISTINCT FROM k.cost_minor))
      AND NOT EXISTS (SELECT 1 FROM apart_contract a WHERE a.ref = 'row:' || p.sale_id::TEXT AND a.other = 'case:' || k.case_id::TEXT)
    ORDER BY k.record_key, p.since, p.sale_id)
  ), price_doubts AS (
    -- Договор дела уже в 1С, а есть ещё одна строка этого дела, которая им не учтена: это тот же договор или второй?
    SELECT p.sale_id, k.case_id
    FROM case_sent k JOIN row_contract p ON p.case_id = k.case_id
    LEFT JOIN live_row_cases x ON x.case_id = k.case_id
    WHERE NOT p.live AND x.case_id IS NULL
  ), case_contract AS MATERIALIZED (
    SELECT DISTINCT ON (x.key) x.* FROM (
      SELECT 'case:' || cc.case_id::TEXT || ':' || cc.currency AS key, cc.case_id, cc.currency, cc.cost_minor, NULL::DATE AS sent_date
      FROM case_cost cc
      WHERE NOT EXISTS (SELECT 1 FROM sales s WHERE s.case_id = cc.case_id)
      UNION ALL
      -- Ушедший договор дела не отменяется появившейся строкой отчёта, и дата в нём остаётся той, что ушла.
      SELECT k.record_key, k.case_id, k.currency, k.cost_minor, k.sent_date::DATE FROM case_sent k
    ) x ORDER BY x.key, x.sent_date NULLS LAST
  ), dup_rows AS (
    SELECT DISTINCT d.x AS sale_id FROM row_dups d WHERE d.whole
  ), person AS (
    -- Строка без дела и дело, похожие на одного человека. Повтор другой строки не сверяется с чужими делами по сумме и цене.
    SELECT u.sale_id, u.parent_case_id AS case_id, 1 AS rank, 'parent'::TEXT AS reason FROM unlinked u WHERE u.parent_case_id IS NOT NULL
    UNION ALL
    SELECT u.sale_id, c.case_id, 2, 'lead' FROM unlinked u JOIN cases c ON c.lead_id = u.lead_id
    UNION ALL
    SELECT u.sale_id, p.case_id, 3, 'phone' FROM unlinked u JOIN case_numbers p ON p.phone9 = u.phone9 AND length(u.phone9) = 9
    UNION ALL
    SELECT u.sale_id, c.case_id, 4, 'name' FROM unlinked u JOIN cases c ON c.name_key = u.name_key AND u.name_key <> ''
    UNION ALL
    SELECT u.sale_id, e.case_id, 5, 'amount' FROM unlinked u
    JOIN row_money m ON m.sale_id = u.sale_id
    JOIN paid_x e ON e.currency = m.currency AND e.amount = m.amount AND NOT e.confirmed
    WHERE abs(e.day - m.day) <= m.reach AND NOT EXISTS (SELECT 1 FROM dup_rows d WHERE d.sale_id = u.sale_id)
    UNION ALL
    SELECT u.sale_id, x.case_id, 6, 'contract' FROM unlinked u
    JOIN case_contract x ON x.currency = u.currency AND x.cost_minor = u.cost_minor
    JOIN cases c ON c.case_id = x.case_id AND abs(c.opened_on - coalesce(u.signed_on, u.created_on)) <= 14
    -- Договор, ушедший от дела, остаётся похожим на строку и после того, как у дела появилась своя.
    WHERE (x.sent_date IS NOT NULL OR NOT EXISTS (SELECT 1 FROM sales s WHERE s.case_id = x.case_id))
      AND NOT EXISTS (SELECT 1 FROM dup_rows d WHERE d.sale_id = u.sale_id)
      -- Отказ без денег в 1С не идёт: повторять ему нечего.
      AND NOT (u.withdrawn AND NOT EXISTS (SELECT 1 FROM row_money m WHERE m.sale_id = u.sale_id))
  ), person_pair AS MATERIALIZED (
    SELECT DISTINCT ON (p.sale_id, p.case_id) p.sale_id, p.case_id, p.rank, p.reason FROM person p
    ORDER BY p.sale_id, p.case_id, p.rank
  ), dup_cases AS (
    SELECT DISTINCT d.x AS sale_id, s.case_id FROM row_dups d JOIN sales s ON s.sale_id = d.y WHERE d.whole AND s.case_id IS NOT NULL
  ), row_cases AS (
    SELECT DISTINCT s.case_id FROM sales s WHERE s.case_id IS NOT NULL
  ), person_side AS MATERIALIZED (
    -- Идёт та сторона, что уже в 1С; обе не в 1С — строка отчёта (ждёт дело). Повтор строки или телефон родителя ждёт сам.
    SELECT p.sale_id, p.case_id, p.rank, p.reason, CASE
        WHEN lr.sale_id IS NOT NULL AND lc.case_id IS NULL THEN 'case'
        WHEN lc.case_id IS NOT NULL AND lr.sale_id IS NULL THEN 'row'
        WHEN lr.sale_id IS NOT NULL THEN 'both'
        WHEN p.reason = 'parent' OR d.sale_id IS NOT NULL OR o.case_id IS NOT NULL THEN 'row' ELSE 'case' END AS side
    FROM person_pair p
    LEFT JOIN row_cases o ON o.case_id = p.case_id
    LEFT JOIN live_rows lr ON lr.sale_id = p.sale_id
    LEFT JOIN live_cases lc ON lc.case_id = p.case_id
    LEFT JOIN dup_cases d ON d.sale_id = p.sale_id AND d.case_id = p.case_id
  ), elsewhere AS MATERIALIZED (
    -- Другое дело того же человека (лид, свой телефон ученика или имя): то же самое оттуда не повторяется.
    SELECT DISTINCT ON (x.sale_id, x.case_id) x.* FROM (
      SELECT s.sale_id, c.case_id, 2 AS rank, 'lead'::TEXT AS reason FROM sales s JOIN cases c ON c.lead_id = s.lead_id WHERE c.case_id <> s.case_id
      UNION ALL
      SELECT s.sale_id, p.case_id, 3, 'phone' FROM sales s JOIN case_numbers p ON p.phone9 = s.phone9 AND length(s.phone9) = 9 WHERE p.case_id <> s.case_id
      UNION ALL
      SELECT s.sale_id, c.case_id, 4, 'name' FROM sales s JOIN cases c ON c.name_key = s.name_key AND s.name_key <> '' WHERE c.case_id <> s.case_id
    ) x
    ORDER BY x.sale_id, x.case_id, x.rank
  ), elsewhere_money AS (
    SELECT p.rank, p.reason, e.kind, e.key AS event_key, e.live AS event_live, r.key AS report_key, r.live AS report_live
    FROM elsewhere p
    JOIN report r ON r.sale_id = p.sale_id
    JOIN forms f ON f.key = r.key
    JOIN (SELECT x.*, 'payment'::TEXT AS kind FROM paid x) e ON e.case_id = p.case_id AND e.currency = f.currency AND e.amount = f.amount
    WHERE abs(e.day - r.day) <= 31 OR abs(coalesce(e.sent_day, e.day) - coalesce(r.sent_day, r.day)) <= 31
  ), elsewhere_contract AS (
    SELECT p.rank, p.reason, x.key AS case_key, w.key AS row_key, p.sale_id, p.case_id, x.sent AS case_live, w.live AS row_live
    FROM elsewhere p
    JOIN (SELECT k.*, l.record_key IS NOT NULL AS sent FROM case_contract k
      LEFT JOIN live l ON l.record_type = 'contract' AND l.record_key = k.key) x ON x.case_id = p.case_id
    JOIN row_contract w ON w.sale_id = p.sale_id AND w.currency = x.currency AND w.cost_minor = x.cost_minor
    JOIN cases c ON c.case_id = p.case_id AND abs(c.opened_on - w.since) <= 31
  ), repeats AS (
    -- Та же сумма по тому же делу двумя записями отчёта, и дело не подтверждает обе: одна ждёт.
    SELECT x.key AS record_key, y.key AS other
    FROM report_x x
    JOIN forms fx ON fx.key = x.key
    JOIN forms fy ON fy.currency = fx.currency AND fy.amount = fx.amount AND fy.key <> fx.key
    JOIN report_x y ON y.key = fy.key AND y.sale_id <> x.sale_id
      -- По одному делу — любые две строки; по разным и без дела — только с общей приметой человека.
      AND (y.case_id = x.case_id OR EXISTS (SELECT 1 FROM row_near n WHERE n.x = x.sale_id AND n.y = y.sale_id))
    WHERE NOT x.live AND (abs(x.day - y.day) <= 31 OR abs(x.day - y.sent_day) <= 31)
      AND NOT (x.confirmed AND y.confirmed)
      AND ROW(y.live, y.confirmed, x.day, x.key) > ROW(x.live, x.confirmed, y.day, y.key)
  ), money_pairs AS MATERIALIZED (
    -- Где отчёт и дело могут быть об одних и тех же деньгах: своё дело, другое дело того же человека без своей строки,
    -- строка и дело одного человека, уже ушедшие обе.
    SELECT r.key AS report_key, e.key AS event_key FROM report_x r JOIN paid_x e ON e.case_id = r.case_id
    UNION
    SELECT r.key, e.key FROM elsewhere p JOIN report_x r ON r.sale_id = p.sale_id JOIN paid_x e ON e.case_id = p.case_id
    WHERE NOT EXISTS (SELECT 1 FROM row_cases o WHERE o.case_id = p.case_id)
    UNION
    SELECT r.key, e.key FROM person_side p JOIN report_x r ON r.sale_id = p.sale_id JOIN paid_x e ON e.case_id = p.case_id
    WHERE p.side = 'both'
  ), cross_doubts AS (
    -- Несошедшееся с обеих сторон: другая сумма, валюта, части или несколько кандидатов. Идёт отчёт, а если платёж дела уже
    -- в 1С — ждёт отчёт. «Это разное» про строку и дело снимает несовпадающие суммы между ними, а совпавшие (same)
    -- спрашиваются всё равно: это могут быть те же деньги.
    SELECT x.record_key, x.other, x.same FROM (
      SELECT e.key AS record_key, r.key AS other, r.sale_id, e.case_id,
        EXISTS (SELECT 1 FROM forms f WHERE f.key = r.key AND f.currency = e.currency AND f.amount = e.amount) AS same
      FROM money_pairs m JOIN report_x r ON r.key = m.report_key JOIN paid_x e ON e.key = m.event_key
      WHERE (abs(e.day - r.day) <= 31 OR abs(e.day - r.sent_day) <= 31) AND NOT e.confirmed AND NOT r.confirmed AND NOT e.live
      UNION ALL
      SELECT r.key, e.key, r.sale_id, e.case_id,
        EXISTS (SELECT 1 FROM forms f WHERE f.key = r.key AND f.currency = e.currency AND f.amount = e.amount)
      FROM money_pairs m JOIN report_x r ON r.key = m.report_key JOIN paid_x e ON e.key = m.event_key
      WHERE (abs(e.day - r.day) <= 31 OR abs(e.sent_day - r.day) <= 31) AND NOT r.confirmed AND NOT e.confirmed AND e.live AND NOT r.live
    ) x
    WHERE x.same OR NOT EXISTS (SELECT 1 FROM apart_money a WHERE a.ref = 'row:' || x.sale_id::TEXT AND a.other = 'case:' || x.case_id::TEXT)
  ), money_rows AS MATERIALIZED (
    SELECT 'payment'::TEXT AS kind, r.key, CASE WHEN r.dated THEN r.day ELSE coalesce(e.day, r.day) END AS day, r.day AS own_date,
      r.sale_id, r.case_id, r.currency, r.amount,
      NULL::TEXT AS purpose, NULL::TEXT AS obligation_currency
    FROM report r LEFT JOIN pairs p ON p.report_key = r.key LEFT JOIN paid e ON e.key = p.event_key
    UNION ALL
    SELECT 'payment', i.key, i.day, i.day, i.sale_id, i.case_id, i.currency, i.amount, NULL, NULL FROM incomplete i
    UNION ALL
    SELECT e.kind, e.key, e.day, e.day, NULL, e.case_id, e.currency, e.amount, e.purpose, e.obligation_currency FROM events e
  ), contracts AS MATERIALIZED (
    SELECT x.key, x.sale_id, x.case_id, x.lead_id, x.firm, x.number, x.signed_on AS date, x.since, x.currency, x.cost_minor, x.country,
      x.own_country, x.withdrawn, x.name, x.phone, x.parent_name, x.parent_phone, x.basis, x.row_currency, x.row_cost
    FROM row_contract x
    UNION ALL
    SELECT x.key, NULL, x.case_id, c.lead_id, TRUE, NULL, coalesce(x.sent_date, c.opened_on), coalesce(x.sent_date, c.opened_on), x.currency,
      x.cost_minor, c.country, c.country, FALSE, c.name, c.phone, NULL, NULL, NULL, NULL, NULL
    FROM case_contract x JOIN cases c ON c.case_id = x.case_id
  ), doubts AS (
    SELECT 'contract'::TEXT AS record_type, x.key AS record_key, p.rank, p.reason, 'case:' || p.case_id::TEXT AS ref, 'row:' || p.sale_id::TEXT AS other
    FROM person_side p JOIN case_contract x ON x.case_id = p.case_id WHERE p.side = 'case'
    UNION ALL
    SELECT e.kind, e.key, p.rank, p.reason, 'case:' || p.case_id::TEXT, 'row:' || p.sale_id::TEXT
    FROM person_side p JOIN events e ON e.case_id = p.case_id WHERE p.side = 'case'
    UNION ALL
    SELECT 'contract', 'sale:' || p.sale_id::TEXT, p.rank, p.reason, 'row:' || p.sale_id::TEXT, 'case:' || p.case_id::TEXT
    FROM person_side p WHERE p.side = 'row'
    UNION ALL
    SELECT 'payment', r.key, p.rank, p.reason, 'row:' || p.sale_id::TEXT, 'case:' || p.case_id::TEXT
    FROM person_side p JOIN report r ON r.sale_id = p.sale_id WHERE p.side = 'row'
    UNION ALL
    -- Обе стороны уже в 1С: дальше ждёт только сумма, записанная с обеих. Идёт отчёт, а если платёж дела уже в 1С — ждёт отчёт.
    SELECT 'payment', e.key, p.rank, p.reason, 'case:' || p.case_id::TEXT, 'row:' || p.sale_id::TEXT
    FROM person_side p JOIN report r ON r.sale_id = p.sale_id JOIN forms f ON f.key = r.key
    JOIN paid e ON e.case_id = p.case_id AND e.currency = f.currency AND e.amount = f.amount
    WHERE p.side = 'both' AND abs(e.day - r.day) <= 31
    UNION ALL
    SELECT 'payment', r.key, p.rank, p.reason, 'row:' || p.sale_id::TEXT, 'case:' || p.case_id::TEXT
    FROM person_side p JOIN paid e ON e.case_id = p.case_id AND e.live JOIN report r ON r.sale_id = p.sale_id
    JOIN forms f ON f.key = r.key AND f.currency = e.currency AND f.amount = e.amount
    WHERE p.side = 'both' AND abs(e.day - r.day) <= 31
    UNION ALL
    SELECT 'contract', 'sale:' || d.x::TEXT, 7, 'repeat', 'row:' || d.x::TEXT, 'row:' || d.y::TEXT FROM row_dups d
    UNION ALL
    SELECT 'payment', r.key, 7, 'repeat', 'row:' || d.x::TEXT, 'row:' || d.y::TEXT FROM row_dups d JOIN report r ON r.sale_id = d.x WHERE d.whole
    UNION ALL
    SELECT 'payment', x.record_key, 8, 'repeat', x.record_key, x.other FROM repeats x
    UNION ALL
    SELECT 'payment', x.record_key, CASE WHEN x.same THEN 9 ELSE 10 END, CASE WHEN x.same THEN 'several' ELSE 'money' END, x.record_key, x.other
    FROM cross_doubts x
    UNION ALL
    SELECT 'contract', 'sale:' || p.sale_id::TEXT, 11, 'price', 'row:' || p.sale_id::TEXT, 'case:' || p.case_id::TEXT FROM price_doubts p
    UNION ALL
    SELECT 'contract', 'sale:' || c.sale_id::TEXT, 1, 'counted', 'row:' || c.sale_id::TEXT, 'case:' || c.case_id::TEXT FROM counted_contract c
    UNION ALL
    SELECT 'payment', c.key, 1, 'counted', c.key, c.by FROM counted c
    UNION ALL
    -- Строка без цены при деле, договор которого уже в 1С и остаётся там: пустой второй договор не идёт.
    SELECT 'contract', p.key, 11, 'price', 'row:' || p.sale_id::TEXT, 'case:' || p.case_id::TEXT FROM row_contract p
    WHERE p.cost_minor IS NULL
      AND EXISTS (SELECT 1 FROM live l WHERE l.record_type = 'contract' AND l.case_id = p.case_id AND l.record_key <> p.key
        AND (EXISTS (SELECT 1 FROM row_contract x WHERE x.key = l.record_key)
          OR EXISTS (SELECT 1 FROM case_contract x WHERE x.key = l.record_key)))
    UNION ALL
    -- Ещё один платёж дела на те же деньги, что уже в 1С: строкой отчёта или другим платежом, которым она учтена.
    SELECT 'payment', n.event_key, 9, 'several', n.event_key, n.report_key FROM near n
    WHERE n.exact AND NOT n.event_live AND (n.report_live OR EXISTS (SELECT 1 FROM pairs p
      JOIN live l ON l.record_type = 'payment' AND l.record_key = p.event_key
      WHERE p.report_key = n.report_key AND p.covered_key = p.report_key AND p.event_key <> n.event_key))
    UNION ALL
    -- Строку перепривязали: что в прежнем деле похоже на её деньги, само не переносится, а договор того дела ждёт ответа.
    SELECT 'payment', e.key, 5, 'relinked', e.key, r.key FROM sales s
    JOIN report r ON r.sale_id = s.sale_id AND r.live JOIN forms f ON f.key = r.key
    JOIN paid e ON e.case_id = s.tied_case_id AND e.currency = f.currency AND e.amount = f.amount AND NOT e.live
    WHERE abs(e.day - r.day) <= 31 OR abs(e.day - r.sent_day) <= 31
    UNION ALL
    SELECT 'payment', r.key, 5, 'relinked', r.key, e.key FROM sales s
    JOIN report r ON r.sale_id = s.sale_id AND NOT r.live JOIN forms f ON f.key = r.key
    JOIN paid e ON e.case_id = s.tied_case_id AND e.currency = f.currency AND e.amount = f.amount AND e.live
    WHERE abs(e.day - r.day) <= 31 OR abs(e.sent_day - r.day) <= 31
    UNION ALL
    SELECT 'contract', x.key, 5, 'relinked', 'case:' || x.case_id::TEXT, 'row:' || s.sale_id::TEXT
    FROM sales s JOIN case_contract x ON x.case_id = s.tied_case_id
    UNION ALL
    SELECT 'payment', i.key, 0, 'incomplete', i.key, 'row:' || i.sale_id::TEXT FROM incomplete i
    UNION ALL
    SELECT x.kind, x.event_key, x.rank, x.reason, x.event_key, x.report_key FROM elsewhere_money x WHERE NOT x.event_live
    UNION ALL
    SELECT 'payment', x.report_key, x.rank, x.reason, x.report_key, x.event_key FROM elsewhere_money x WHERE x.event_live AND NOT x.report_live
    UNION ALL
    SELECT 'contract', x.case_key, x.rank, x.reason, 'case:' || x.case_id::TEXT, 'row:' || x.sale_id::TEXT FROM elsewhere_contract x WHERE NOT x.case_live
    UNION ALL
    SELECT 'contract', x.row_key, x.rank, x.reason, 'row:' || x.sale_id::TEXT, 'case:' || x.case_id::TEXT FROM elsewhere_contract x
    WHERE x.case_live AND NOT x.row_live
  ), prints AS MATERIALIZED (
    -- Поля самой записи на момент вопроса. У строки отчёта — её собственные, не цена из дела: появившееся рядом не правка.
    SELECT m.kind AS record_type, m.key AS record_key, jsonb_strip_nulls(jsonb_build_object('currency', m.currency,
      'amount_minor', m.amount, 'date', m.own_date, 'lead', s.lead_id, 'name', s.name_key)) AS print
    FROM money_rows m LEFT JOIN sales s ON s.sale_id = m.sale_id
    UNION ALL
    SELECT 'contract', x.key, CASE WHEN x.sale_id IS NOT NULL THEN p.print ELSE jsonb_strip_nulls(jsonb_build_object(
      'currency', x.currency, 'cost', x.cost_minor, 'country', x.own_country, 'lead', x.lead_id)) END
    FROM contracts x LEFT JOIN row_print p ON p.sale_id = x.sale_id
  ), existing AS MATERIALIZED (
    -- Всё, на что может ссылаться вопрос.
    SELECT 'row:' || s.sale_id::TEXT AS ref FROM sales s
    UNION ALL SELECT 'case:' || c.case_id::TEXT FROM cases c
    UNION ALL SELECT r.key FROM report r
    UNION ALL SELECT i.key FROM incomplete i
    UNION ALL SELECT e.key FROM events e
  ), memo AS (
    -- Что ждало при прошлой выгрузке: саму запись с тех пор не меняли и обе стороны вопроса ещё есть.
    SELECT h.record_type, h.record_key, h.rank, h.reason, h.ref, h.other
    FROM platform_private.onec_export_holds h
    JOIN prints f ON f.record_type = h.record_type AND f.record_key = h.record_key AND f.print = h.print
    JOIN existing a ON a.ref = h.ref
    JOIN existing b ON b.ref = h.other
    WHERE h.organization_id = p_organization_id
  ), open_doubts AS MATERIALIZED (
    -- Вопросы без ответа. «Это разное» отвечает ровно на спрошенную пару: про деньги — на эти записи, про человека — на эту
    -- строку и это дело (см. cross_doubts: совпавшие деньги той же пары спрашиваются отдельно).
    SELECT d.* FROM (SELECT * FROM doubts UNION SELECT * FROM memo) d
    WHERE d.reason = 'incomplete' OR CASE WHEN d.record_type = 'contract'
      THEN NOT EXISTS (SELECT 1 FROM apart_contract x WHERE x.ref = d.ref AND x.other = d.other)
      ELSE NOT EXISTS (SELECT 1 FROM apart_money x WHERE x.ref = d.ref AND x.other = d.other) END
  ), own_open AS MATERIALIZED (
    -- Ждёт только то, чего в 1С нет и что ничем не учтено.
    SELECT d.* FROM open_doubts d
    WHERE NOT EXISTS (SELECT 1 FROM live l WHERE l.record_type = d.record_type AND l.record_key = d.record_key)
      AND NOT EXISTS (SELECT 1 FROM covered c WHERE d.record_type = 'payment' AND c.key = d.record_key)
      AND NOT EXISTS (SELECT 1 FROM covering v WHERE d.record_type = 'contract' AND v.key = d.record_key)
  ), held_open AS MATERIALIZED (
    SELECT * FROM own_open
    UNION
    -- Учтённое задержанной записью ждёт вместе с ней.
    SELECT 'payment', c.key, d.rank, d.reason, d.ref, d.other FROM covered c
    JOIN own_open d ON d.record_type = 'payment' AND d.record_key = c.by
  ), held AS MATERIALIZED (
    SELECT DISTINCT ON (d.record_type, d.record_key) d.* FROM held_open d
    ORDER BY d.record_type, d.record_key, d.rank, d.reason <> 'counted', d.other
  ), questions AS (
    SELECT q.record_type, q.record_key,
      jsonb_agg(jsonb_build_object('ref', q.ref, 'other', q.other, 'reason', q.reason, 'rank', q.rank) ORDER BY q.rank, q.other) AS list
    FROM (SELECT DISTINCT ON (d.record_type, d.record_key, d.ref, d.other) d.* FROM held_open d
      ORDER BY d.record_type, d.record_key, d.ref, d.other, d.rank) q
    GROUP BY q.record_type, q.record_key
  ), sale_person AS (
    SELECT DISTINCT ON (j.sale_id) j.sale_id, j.record_key FROM journal j
    WHERE j.record_type = 'counterparty' AND j.sale_id IS NOT NULL ORDER BY j.sale_id, j.seq DESC
  ), case_person AS (
    SELECT DISTINCT ON (j.case_id) j.case_id, j.record_key FROM journal j
    WHERE j.record_type = 'counterparty' AND j.sale_id IS NULL AND j.case_id IS NOT NULL ORDER BY j.case_id, j.seq DESC
  ), live_person AS (
    -- Код контрагента, под которым запись уже в 1С.
    SELECT l.record_type, l.record_key, l.payload->>'counterparty_key' AS person_key FROM live l WHERE l.record_type <> 'counterparty'
  ), people AS MATERIALIZED (
    SELECT ct.*, coalesce(v.person_key,
        -- Отправленное остаётся под своим контрагентом, пока строку не отдали другому человеку.
        CASE WHEN NOT platform_private.onec_export_moved(lp.person_key, ct.lead_id, s.relinked) THEN lp.person_key END,
        CASE WHEN NOT platform_private.onec_export_moved(sp.record_key, ct.lead_id, s.relinked) THEN sp.record_key END,
        -- От дела контрагент переходит только к своему: записанный без продажи и тому же лиду.
        CASE WHEN ct.sale_id IS NULL OR ct.lead_id = c.lead_id THEN cp.record_key END,
        'lead:' || ct.lead_id::TEXT,
        -- Лида у продажи нет: лид дела берётся только при своём телефоне ученика (одно имя бывает у двоих, по телефону
        -- родителя связывается и брат).
        CASE WHEN ct.sale_id IS NULL OR ct.firm
          THEN coalesce('lead:' || c.lead_id::TEXT, CASE WHEN ct.sale_id IS NULL THEN 'case:' || ct.case_id::TEXT END) END,
        'sale:' || ct.sale_id::TEXT) AS person_key,
      coalesce(NULLIF(ct.name, ''), ct.parent_name, 'Без имени') AS shown_name, s.who
    FROM contracts ct
    LEFT JOIN sales s ON s.sale_id = ct.sale_id
    LEFT JOIN live_person lp ON lp.record_type = 'contract' AND lp.record_key = ct.key
    LEFT JOIN cases c ON c.case_id = ct.case_id
    LEFT JOIN sale_person sp ON sp.sale_id = ct.sale_id
    LEFT JOIN case_person cp ON cp.case_id = ct.case_id
    LEFT JOIN covering v ON v.key = ct.key
  ), open_contracts AS (
    -- Задержанный и уже учтённый договор платёж не называет.
    SELECT p.key, p.sale_id, p.case_id, p.currency, p.person_key, p.shown_name, p.number FROM people p
    WHERE NOT EXISTS (SELECT 1 FROM held h WHERE h.record_type = 'contract' AND h.record_key = p.key)
      AND NOT EXISTS (SELECT 1 FROM covering v WHERE v.key = p.key)
  ), candidates AS (
    SELECT m.kind, m.key, x.key AS contract_key, 0 AS way, x.currency IS NOT DISTINCT FROM coalesce(m.obligation_currency, m.currency) AS fits
    FROM money_rows m JOIN open_contracts x ON x.sale_id = m.sale_id
    UNION ALL
    SELECT m.kind, m.key, x.key, 1, x.currency IS NOT DISTINCT FROM coalesce(m.obligation_currency, m.currency)
    FROM money_rows m JOIN open_contracts x ON x.case_id = m.case_id
  ), chosen AS (
    SELECT DISTINCT ON (x.kind, x.key) x.kind, x.key, x.contract_key FROM candidates x
    ORDER BY x.kind, x.key, x.way, x.fits DESC, x.contract_key
  ), payments AS (
    -- Платёж без договора (например сбор по делу без продажи): контрагент всё равно назван.
    SELECT m.kind, m.key, m.day, m.own_date, m.sale_id, m.case_id, m.currency, m.amount, m.purpose, x.contract_key, s.who,
      coalesce(CASE WHEN NOT platform_private.onec_export_moved(lp.person_key, s.lead_id, s.relinked) THEN lp.person_key END,
        p.person_key,
        CASE WHEN m.sale_id IS NULL OR s.firm OR s.lead_id = c.lead_id THEN coalesce(cp.record_key, 'lead:' || c.lead_id::TEXT) END,
        CASE WHEN m.sale_id IS NULL THEN 'case:' || m.case_id::TEXT END, 'lead:' || s.lead_id::TEXT,
        'sale:' || m.sale_id::TEXT) AS person_key,
      coalesce(p.shown_name, c.name, NULLIF(s.name, ''), s.parent_name, 'Без имени') AS counterparty_name, p.number AS contract_number
    FROM money_rows m
    LEFT JOIN chosen x ON x.kind = m.kind AND x.key = m.key
    LEFT JOIN people p ON p.key = x.contract_key
    LEFT JOIN cases c ON c.case_id = m.case_id
    LEFT JOIN case_person cp ON cp.case_id = m.case_id
    LEFT JOIN sales s ON s.sale_id = m.sale_id
    LEFT JOIN live_person lp ON lp.record_type = m.kind AND lp.record_key = m.key
  ), counterparties AS (
    SELECT DISTINCT ON (x.key) x.* FROM (
      SELECT p.person_key AS key, p.sale_id, p.case_id,
        CASE WHEN p.sale_id IS NULL THEN 'case:' || p.case_id::TEXT ELSE 'row:' || p.sale_id::TEXT END AS ref, p.since AS date, p.key AS contract_key
      FROM people p
      UNION ALL
      SELECT pm.person_key, pm.sale_id, pm.case_id,
        CASE WHEN pm.case_id IS NULL THEN 'row:' || pm.sale_id::TEXT ELSE 'case:' || pm.case_id::TEXT END, c.opened_on, NULL
      FROM payments pm LEFT JOIN cases c ON c.case_id = pm.case_id WHERE pm.contract_key IS NULL
    ) x ORDER BY x.key, (x.contract_key IS NOT NULL) DESC, (x.sale_id IS NOT NULL) DESC, x.date DESC NULLS LAST, x.contract_key
  ), person_refs AS (
    SELECT 'row:' || s.sale_id::TEXT AS ref, coalesce(NULLIF(s.name, ''), s.parent_name, 'Без имени') AS name, s.phone, s.parent_name,
      s.parent_phone, s.lead_id
    FROM sales s
    UNION ALL
    SELECT 'case:' || c.case_id::TEXT, c.name, c.phone, NULL, NULL, c.lead_id FROM cases c
  ), refs_now AS (
    SELECT 'row:' || p.sale_id::TEXT AS ref, p.person_key FROM people p WHERE p.sale_id IS NOT NULL
  ), counterparty_rows AS (
    -- Отправленный контрагент берётся оттуда же, откуда ушёл.
    SELECT coalesce(x.key, l.record_key) AS key, coalesce(x.sale_id, l.sale_id) AS sale_id, coalesce(x.case_id, l.case_id) AS case_id,
      x.date, coalesce(l.own->>'ref', x.ref) AS ref, l.payload AS sent, l.own AS was
    FROM counterparties x
    FULL JOIN (SELECT * FROM live WHERE record_type = 'counterparty') l ON l.record_key = x.key
  ), ref_info AS (
    SELECT 'row:' || s.sale_id::TEXT AS ref, 'report'::TEXT AS side, coalesce(NULLIF(s.name, ''), s.parent_name, 'Без имени') AS name,
      s.case_id, NULL::TEXT AS currency, NULL::BIGINT AS amount, NULL::DATE AS day FROM sales s
    UNION ALL
    SELECT 'case:' || c.case_id::TEXT, 'case', c.name, c.case_id, NULL, NULL, NULL FROM cases c
    UNION ALL
    SELECT r.key, 'report', coalesce(NULLIF(s.name, ''), s.parent_name, 'Без имени'), r.case_id, r.currency, r.amount, r.day
    FROM report r JOIN sales s ON s.sale_id = r.sale_id
    UNION ALL
    SELECT i.key, 'report', coalesce(NULLIF(s.name, ''), s.parent_name, 'Без имени'), i.case_id, i.currency, i.amount, i.day
    FROM incomplete i JOIN sales s ON s.sale_id = i.sale_id
    UNION ALL
    SELECT e.key, 'case', c.name, e.case_id, e.currency, e.amount, e.day FROM events e LEFT JOIN cases c ON c.case_id = e.case_id
  ), holds AS MATERIALIZED (
    SELECT d.record_type, d.record_key,
      jsonb_strip_nulls(jsonb_build_object('a', d.ref, 'b', d.other, 'reason', d.reason, 'side', a.side, 'name', a.name,
        'other_name', b.name, 'case_id', coalesce(CASE WHEN a.side = 'case' THEN a.case_id END, CASE WHEN b.side = 'case' THEN b.case_id END,
          a.case_id, b.case_id), 'other_currency', b.currency, 'other_minor', b.amount, 'other_date', b.day)) AS hold,
      jsonb_build_object('print', coalesce(f.print, '{}'::JSONB), 'list', q.list) AS questions
    FROM held d
    JOIN questions q ON q.record_type = d.record_type AND q.record_key = d.record_key
    LEFT JOIN prints f ON f.record_type = d.record_type AND f.record_key = d.record_key
    LEFT JOIN ref_info a ON a.ref = d.ref LEFT JOIN ref_info b ON b.ref = d.other
  )
  SELECT 'counterparty'::TEXT, k.key, k.date, k.date, k.sale_id, k.case_id,
    CASE WHEN k.was IS NULL THEN jsonb_strip_nulls(jsonb_build_object('name', r.name, 'phone', r.phone, 'parent_name', r.parent_name,
      'parent_phone', r.parent_phone)) ELSE k.sent END,
    '{}'::JSONB,
    -- Строку отдали другому человеку: отправленный контрагент прежнего её именем не переписывается.
    CASE WHEN r.ref IS NULL OR (k.was IS NOT NULL AND ((k.key LIKE 'lead:%' AND r.lead_id IS NOT NULL AND 'lead:' || r.lead_id::TEXT <> k.key)
        OR EXISTS (SELECT 1 FROM refs_now n WHERE n.ref = k.ref AND n.person_key <> k.key)))
      THEN k.was ELSE jsonb_strip_nulls(jsonb_build_object('ref', r.ref, 'name', r.name, 'phone', r.phone,
      'parent_name', r.parent_name, 'parent_phone', r.parent_phone)) END,
    NULL::JSONB, NULL::TEXT, NULL::JSONB
  FROM counterparty_rows k LEFT JOIN person_refs r ON r.ref = k.ref
  UNION ALL
  SELECT 'contract', p.key, p.since, p.since, p.sale_id, p.case_id,
    jsonb_strip_nulls(jsonb_build_object('counterparty_key', p.person_key, 'number', p.number, 'date', p.date, 'currency', p.currency,
      'amount_minor', p.cost_minor, 'country', p.country, 'withdrawn', CASE WHEN p.withdrawn THEN TRUE END)),
    jsonb_strip_nulls(jsonb_build_object('counterparty_name', p.shown_name)),
    jsonb_strip_nulls(jsonb_build_object('basis', p.basis, 'number', p.number, 'date', p.date, 'currency', p.currency,
      'amount_minor', p.cost_minor, 'country', p.own_country, 'withdrawn', CASE WHEN p.withdrawn THEN TRUE END,
      'counterparty_key', CASE WHEN p.sale_id IS NOT NULL THEN p.person_key END, 'who', p.who,
      'row_currency', p.row_currency, 'row_cost', p.row_cost)),
    h.hold, v.by, coalesce(h.questions, CASE WHEN v.by IS NOT NULL THEN jsonb_build_object('print', w.print) END)
  FROM people p
  LEFT JOIN holds h ON h.record_type = 'contract' AND h.record_key = p.key
  LEFT JOIN covering v ON v.key = p.key
  LEFT JOIN row_print w ON w.sale_id = p.sale_id
  UNION ALL
  SELECT pm.kind, pm.key, pm.day, pm.own_date, pm.sale_id, pm.case_id,
    jsonb_strip_nulls(jsonb_build_object('counterparty_key', pm.person_key, 'contract_key', pm.contract_key, 'date', pm.day,
      'currency', pm.currency, 'amount_minor', pm.amount, 'purpose', pm.purpose)),
    jsonb_strip_nulls(jsonb_build_object('counterparty_name', pm.counterparty_name, 'contract_number', pm.contract_number)),
    jsonb_strip_nulls(jsonb_build_object('currency', pm.currency, 'amount_minor', pm.amount, 'date', pm.own_date, 'purpose', pm.purpose,
      'counterparty_key', CASE WHEN pm.sale_id IS NOT NULL THEN pm.person_key END, 'who', pm.who)),
    h.hold, CASE WHEN h.hold IS NULL THEN v.by END,
    -- Учтённый платёж помнит, чьей тогда была строка отчёта из пары: по этому видно, что её отдали другому.
    coalesce(h.questions, CASE WHEN v.by IS NOT NULL THEN jsonb_build_object('print', jsonb_build_object('who', vs.who)) END)
  FROM payments pm
  LEFT JOIN holds h ON h.record_type = pm.kind AND h.record_key = pm.key
  LEFT JOIN covered v ON v.key = pm.key AND pm.kind = 'payment'
  LEFT JOIN report_owner ro ON ro.key = v.by
  LEFT JOIN sales vs ON vs.sale_id = coalesce(pm.sale_id, ro.sale_id)
$$;

-- ---------------------------------------------------------------------------
-- 3. Разница с тем, что уже ушло
-- ---------------------------------------------------------------------------
-- 'cover' и 'hold' — не строки файла, а то, что выгрузка запоминает: 'cover' — запись record_key уже учтена записью display.by;
-- 'hold' — ждёт решения (payload — что спрашивать, own — все вопросы и поля записи).
CREATE FUNCTION platform_private.onec_export_diff(p_organization_id UUID, p_from DATE, p_to DATE)
RETURNS TABLE(record_type TEXT, record_key TEXT, action TEXT, sale_id UUID, case_id UUID, payload JSONB, display JSONB, own JSONB)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH source AS MATERIALIZED (
    SELECT * FROM platform_private.onec_export_source(p_organization_id, p_from)
  ), current_records AS MATERIALIZED (
    -- Ключ в пакете не повторяется: одна лишняя строка остановила бы выгрузку для всех.
    SELECT DISTINCT ON (s.record_type, s.record_key) s.* FROM source s
    ORDER BY s.record_type, s.record_key, (s.hold IS NULL) DESC, s.record_date DESC NULLS LAST, s.sale_id
  ), sent AS MATERIALIZED (
    SELECT DISTINCT ON (i.record_type, i.record_key) i.record_type, i.record_key, i.action, i.sale_id, i.case_id,
      i.payload, i.display, i.own
    FROM platform_private.onec_export_items i
    JOIN platform_private.onec_export_batches b ON b.id = i.batch_id
    WHERE i.organization_id = p_organization_id
    ORDER BY i.record_type, i.record_key, b.seq DESC
  ), live AS MATERIALIZED (
    SELECT * FROM sent s WHERE s.action <> 'cancelled'
  ), floor AS (
    SELECT coalesce((SELECT b.period_from FROM platform_private.onec_export_batches b
      WHERE b.organization_id = p_organization_id ORDER BY b.seq LIMIT 1), p_from) AS day
  ), money_latest AS (
    -- Последние деньги по строке и по делу: задержанный договор старше начала учёта виден в списке, пока по нему платят.
    SELECT m.sale_id, m.case_id, max(m.record_date) AS day FROM current_records m WHERE m.record_type IN ('payment', 'refund')
    GROUP BY m.sale_id, m.case_id
  ), dropped AS MATERIALIZED (
    -- Договоры, чьей записи больше нет: они отменяются этим же файлом.
    SELECT l.record_key FROM live l WHERE l.record_type = 'contract'
      AND NOT EXISTS (SELECT 1 FROM source c WHERE c.record_type = 'contract' AND c.record_key = l.record_key)
  ), changed AS MATERIALIZED (
    -- Только то, что изменили в самой записи: связь, пара или дело отправленное не переписывают. У платежа, чей договор
    -- отменяется, меняется только договор: ссылаться на отменённый нельзя.
    SELECT c.record_type, c.record_key, l.sale_id, l.case_id,
      CASE WHEN d.record_key IS NULL THEN platform_private.onec_export_patch(l.payload, l.own, c.own)
        ELSE (platform_private.onec_export_patch(l.payload, l.own, c.own) - 'contract_key')
          || jsonb_strip_nulls(jsonb_build_object('contract_key', c.payload->>'contract_key')) END AS payload,
      CASE WHEN d.record_key IS NULL THEN l.display
        ELSE (l.display - 'contract_number') || jsonb_strip_nulls(jsonb_build_object('contract_number', c.display->>'contract_number')) END
        -- Запись перешла к другому контрагенту — в истории файлов имя нового.
        || CASE WHEN c.own->>'counterparty_key' IS DISTINCT FROM l.own->>'counterparty_key'
          THEN jsonb_strip_nulls(jsonb_build_object('counterparty_name', c.display->>'counterparty_name')) ELSE '{}'::JSONB END AS display,
      c.own
    FROM current_records c JOIN live l ON l.record_type = c.record_type AND l.record_key = c.record_key
    LEFT JOIN dropped d ON c.record_type IN ('payment', 'refund') AND d.record_key = l.payload->>'contract_key'
    WHERE (l.own - ARRAY['basis', 'ref', 'who', 'row_currency', 'row_cost'])
        IS DISTINCT FROM (c.own - ARRAY['basis', 'ref', 'who', 'row_currency', 'row_cost']) OR d.record_key IS NOT NULL
  ), fresh_money AS MATERIALIZED (
    -- Новые деньги — с начала учёта по «по»; отменённые раньше и вернувшиеся тоже новые. Дата пары — из дела; если она раньше
    -- начала учёта, остаётся дата из отчёта.
    SELECT c.record_type, c.record_key, c.sale_id, c.case_id,
      CASE WHEN c.record_date < f.day THEN c.payload || jsonb_build_object('date', c.own_date) ELSE c.payload END AS payload,
      c.display, c.own
    FROM current_records c, floor f
    WHERE c.record_type IN ('payment', 'refund') AND c.hold IS NULL AND c.covered_by IS NULL
      AND CASE WHEN c.record_date < f.day THEN c.own_date ELSE c.record_date END BETWEEN f.day AND p_to
      AND NOT EXISTS (SELECT 1 FROM live l WHERE l.record_type = c.record_type AND l.record_key = c.record_key)
  ), moved AS (
    -- Деньги этого пакета, новые и изменённые: их договоры и контрагенты уходят тем же файлом.
    SELECT m.payload FROM fresh_money m
    UNION ALL
    SELECT x.payload FROM changed x WHERE x.record_type IN ('payment', 'refund')
  ), fresh_contracts AS MATERIALIZED (
    SELECT c.* FROM current_records c, floor f
    WHERE c.record_type = 'contract' AND c.hold IS NULL AND c.covered_by IS NULL
      AND NOT EXISTS (SELECT 1 FROM live l WHERE l.record_type = 'contract' AND l.record_key = c.record_key)
      AND (c.record_key IN (SELECT m.payload->>'contract_key' FROM moved m)
        -- Отказ без денег в 1С не нужен.
        OR (c.record_date >= f.day AND c.record_date <= p_to AND NOT coalesce((c.payload->>'withdrawn')::BOOLEAN, FALSE)))
  ), fresh_people AS (
    SELECT c.* FROM current_records c
    WHERE c.record_type = 'counterparty'
      AND NOT EXISTS (SELECT 1 FROM live l WHERE l.record_type = 'counterparty' AND l.record_key = c.record_key)
      AND c.record_key IN (SELECT ct.payload->>'counterparty_key' FROM fresh_contracts ct
        UNION SELECT x.payload->>'counterparty_key' FROM changed x
        UNION SELECT m.payload->>'counterparty_key' FROM moved m)
  )
  SELECT p.record_type, p.record_key, 'new', p.sale_id, p.case_id, p.payload, p.display, p.own FROM fresh_people p
  UNION ALL
  SELECT t.record_type, t.record_key, 'new', t.sale_id, t.case_id, t.payload, t.display, t.own FROM fresh_contracts t
  UNION ALL
  SELECT m.record_type, m.record_key, 'new', m.sale_id, m.case_id, m.payload, m.display, m.own FROM fresh_money m
  UNION ALL
  SELECT x.record_type, x.record_key, 'changed', x.sale_id, x.case_id, x.payload, x.display, x.own FROM changed x
  UNION ALL
  -- «Отменить» — только если самой записи больше нет. Контрагента не отменяем: у него там могут быть другие документы.
  SELECT l.record_type, l.record_key, 'cancelled', l.sale_id, l.case_id, l.payload, l.display, l.own
  FROM live l
  WHERE l.record_type <> 'counterparty'
    AND NOT EXISTS (SELECT 1 FROM source c WHERE c.record_type = l.record_type AND c.record_key = l.record_key)
  UNION ALL
  SELECT 'cover', c.record_key, 'new', c.sale_id, c.case_id, '{}'::JSONB, jsonb_build_object('by', c.covered_by, 'type', c.record_type),
    coalesce(c.questions, '{}'::JSONB)
  FROM current_records c
  WHERE c.record_type IN ('payment', 'contract') AND c.covered_by IS NOT NULL
    AND (EXISTS (SELECT 1 FROM live l WHERE l.record_type = c.record_type AND l.record_key = c.covered_by)
      OR EXISTS (SELECT 1 FROM fresh_money m WHERE c.record_type = 'payment' AND m.record_key = c.covered_by))
  UNION ALL
  SELECT 'hold', c.record_key, 'new', c.sale_id, c.case_id, c.hold, jsonb_strip_nulls(jsonb_build_object('type', c.record_type,
      'day', greatest(c.record_date, c.own_date, CASE WHEN c.record_type = 'contract' THEN (SELECT max(m.day) FROM money_latest m
        WHERE m.sale_id = c.sale_id OR (c.sale_id IS NULL AND m.case_id = c.case_id)) END),
      'currency', c.payload->>'currency', 'amount_minor', (c.payload->>'amount_minor')::BIGINT)),
    c.questions
  FROM current_records c
  WHERE c.hold IS NOT NULL
$$;

REVOKE ALL ON FUNCTION platform_private.onec_export_source(UUID, DATE), platform_private.onec_export_diff(UUID, DATE, DATE)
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
    SELECT p_organization_id, p_from, p_to, p_request_id, v_membership
    WHERE EXISTS (SELECT 1 FROM diff WHERE diff.record_type NOT IN ('cover', 'hold'))
    RETURNING id
  ), items AS (
    INSERT INTO platform_private.onec_export_items (organization_id, batch_id, record_type, record_key, action, payload, display, own,
      sale_id, case_id)
    SELECT p_organization_id, batch.id, diff.record_type, diff.record_key, diff.action, diff.payload, diff.display, diff.own,
      diff.sale_id, diff.case_id
    FROM diff CROSS JOIN batch WHERE diff.record_type NOT IN ('cover', 'hold')
  ), remembered AS (
    INSERT INTO platform_private.onec_export_covers (organization_id, record_type, covered_key, sent_key, print)
    SELECT p_organization_id, diff.display->>'type', diff.record_key, diff.display->>'by', diff.own->'print'
    FROM diff WHERE diff.record_type = 'cover'
    ON CONFLICT (organization_id, record_type, covered_key) DO UPDATE SET sent_key = excluded.sent_key, print = excluded.print
  ), listed AS (
    INSERT INTO platform_private.onec_export_holds (organization_id, record_type, record_key, ref, other, reason, rank, print)
    SELECT p_organization_id, diff.display->>'type', diff.record_key, q.ref, q.other, q.reason, q.rank, diff.own->'print'
    FROM diff CROSS JOIN LATERAL jsonb_to_recordset(diff.own->'list') AS q(ref TEXT, other TEXT, reason TEXT, rank INTEGER)
    WHERE diff.record_type = 'hold'
    ON CONFLICT (organization_id, record_type, record_key, ref, other)
    DO UPDATE SET reason = excluded.reason, rank = excluded.rank, print = excluded.print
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

-- «Выгружено до…», что накопилось, что ждёт решения (проверьте связь) и прошлые файлы.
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
  -- Один расчёт на то, что накопилось, и на то, что ждёт. До первой выгрузки период любой: вопросы от него не зависят.
  WITH diff AS MATERIALIZED (
    SELECT * FROM platform_private.onec_export_diff(p_organization_id, coalesce(v_first, DATE '2000-01-01'), v_today)
  ), pending AS (
    SELECT d.record_type AS type, d.action, count(*) AS n FROM diff d WHERE d.record_type NOT IN ('cover', 'hold') GROUP BY 1, 2
  ), rows AS (
    -- Ждёт решения: всё с начала учёта (до первой выгрузки — всё), по паре «что ждёт — на что похоже».
    SELECT d.payload AS h, d.display->>'type' AS record_type, (d.display->>'day')::DATE AS day, d.display->>'currency' AS currency,
      (d.display->>'amount_minor')::BIGINT AS amount
    FROM diff d
    WHERE d.record_type = 'hold' AND (v_first IS NULL OR coalesce((d.display->>'day')::DATE, v_today) >= v_first)
  ), sums AS (
    SELECT r.h->>'a' AS a, r.h->>'b' AS b, r.record_type, r.currency, sum(r.amount)::BIGINT AS amount, count(*) AS n, max(r.day) AS day,
      (array_agg(r.h ORDER BY r.h->>'reason'))[1] AS h
    FROM rows r GROUP BY 1, 2, 3, 4
  ), groups AS (
    SELECT x.a, x.b, max(x.day) AS day, (array_agg(x.h ORDER BY x.h->>'reason'))[1] AS h,
      jsonb_agg(jsonb_build_object('type', x.record_type, 'currency', x.currency, 'amount_minor', x.amount, 'count', x.n)
        ORDER BY x.record_type, x.currency) AS records
    FROM sums x GROUP BY x.a, x.b
  ), placed AS (
    SELECT g.*, row_number() OVER (ORDER BY g.day DESC NULLS FIRST, g.a, g.b) AS place FROM groups g
  )
  SELECT (SELECT coalesce(jsonb_agg(jsonb_build_object('type', p.type, 'action', p.action, 'count', p.n) ORDER BY p.type, p.action),
      '[]'::JSONB) FROM pending p),
    count(*), coalesce(jsonb_agg(jsonb_build_object('a', p.h->'a', 'b', p.h->'b', 'reason', p.h->'reason', 'side', p.h->'side',
      'name', p.h->'name', 'other_name', p.h->'other_name', 'case_id', p.h->'case_id', 'other_currency', p.h->'other_currency',
      'other_amount_minor', p.h->'other_minor', 'other_date', p.h->'other_date', 'date', p.day, 'records', p.records) ORDER BY p.place)
      FILTER (WHERE p.place <= 500), '[]'::JSONB)
  INTO v_pending, v_held_count, v_held FROM placed p;
  IF v_first IS NULL THEN
    v_pending := NULL;
  END IF;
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

-- «Это разное»: задержанное и то, на что оно похоже, — не одно и то же. Ответ — на то, что спрошено этой парой сейчас: про
-- договоры, про деньги или про то и другое; другие вопросы остаются.
CREATE FUNCTION platform.onec_export_release_v1(p_organization_id UUID, p_held TEXT, p_other TEXT)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_membership UUID;
  v_found BIGINT;
BEGIN
  v_membership := platform_private.onec_export_actor(p_organization_id);
  SELECT count(*) INTO v_found FROM (VALUES (p_held), (p_other)) v(ref)
  WHERE EXISTS (SELECT 1 FROM platform_private.sales_register r
      WHERE r.organization_id = p_organization_id AND v.ref IN ('row:' || r.id::TEXT, 'sale:' || r.id::TEXT))
    OR EXISTS (SELECT 1 FROM platform_private.sales_register_extra_payments x
      WHERE x.organization_id = p_organization_id AND v.ref = 'extra:' || x.id::TEXT)
    OR EXISTS (SELECT 1 FROM platform.student_cases c WHERE c.organization_id = p_organization_id AND v.ref = 'case:' || c.id::TEXT)
    OR EXISTS (SELECT 1 FROM platform.payment_events e WHERE e.organization_id = p_organization_id AND v.ref = 'event:' || e.id::TEXT);
  IF v_found <> 2 OR p_held = p_other THEN
    RAISE EXCEPTION 'onec_export_invalid' USING ERRCODE = '22023';
  END IF;
  INSERT INTO platform_private.onec_export_apart (organization_id, held_ref, other_ref, scope, decided_by_membership_id)
  SELECT p_organization_id, p_held, p_other, q.scope, v_membership
  FROM (SELECT DISTINCT CASE WHEN s.record_type = 'contract' THEN 'contract' ELSE 'money' END AS scope
    FROM platform_private.onec_export_source(p_organization_id) s
    WHERE s.hold->>'a' = p_held AND s.hold->>'b' = p_other AND s.hold->>'reason' <> 'incomplete') q
  ON CONFLICT DO NOTHING;
  -- Пару уже не спрашивают (список устарел) — запоминать нечего.
  IF NOT EXISTS (SELECT 1 FROM platform_private.onec_export_apart a
    WHERE a.organization_id = p_organization_id AND a.held_ref = p_held AND a.other_ref = p_other) THEN
    RAISE EXCEPTION 'onec_export_invalid' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object('schema_version', 1, 'organization_id', p_organization_id, 'ok', TRUE);
END
$$;

REVOKE ALL ON FUNCTION platform.onec_export_run_v1(UUID, DATE, DATE, UUID), platform.onec_export_batch_v1(UUID, UUID),
  platform.onec_export_status_v1(UUID), platform.onec_export_release_v1(UUID, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT EXECUTE ON FUNCTION platform.onec_export_run_v1(UUID, DATE, DATE, UUID), platform.onec_export_batch_v1(UUID, UUID),
  platform.onec_export_status_v1(UUID), platform.onec_export_release_v1(UUID, TEXT, TEXT) TO authenticated;

COMMIT;
