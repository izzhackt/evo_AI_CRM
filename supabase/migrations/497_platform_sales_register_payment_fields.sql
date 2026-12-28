-- 497: «Отчёт продаж» — поля из таблицы отдела продаж (владелец 28.12.2026): ФИО и телефон родителей, дата оплаты, чек,
-- доплаты с датой и чеком; продажи в рублях и курсы RUB, KZT, CNY строки курсов.
--
-- Что добавляется:
--   * колонки sales_register: parent_name, parent_phone, paid_date, receipt_note. Ключами в `fields` они не становятся:
--     прежнее чтение (v5) и прежняя правка (manage_sales_register_v2) разбирают и переписывают `fields` целиком;
--   * sales_register_extra_payments — доплаты (дата, сумма и валюта по желанию, пометка). Сумма входит в оплаченное:
--     в суммах отчёта, долгах, «Получено за месяц» и отчёте ИИ-агента;
--   * sales_register_receipts — файлы чеков первой оплаты и доплат в bucket platform-documents (проверка и антивирус —
--     в маршруте загрузки, как у чеков дела);
--   * рубли в условиях продажи и строке отчёта; курсы RUB, KZT, CNY;
--   * новая продажа из карточки лида получает родителей из полей «Родители» и «Доп. телефоны» лида;
--   * create_sales_report_handoff_v2, manage_sales_register_v3, read_sales_register_v6 и команды чеков.
--
-- Что не меняется: права (правит строку отчёта только менеджер отдела продаж; доплаты — тоже он), прежние функции
-- create_sales_report_handoff, manage_sales_register_v2 и read_sales_register_v5 остаются, поэтому прежняя версия
-- приложения работает, пока новая не выкачена.

BEGIN;

DO $guard$ BEGIN
  IF to_regclass('platform_private.sales_register_extra_payments') IS NOT NULL THEN
    RAISE EXCEPTION 'a497_already_applied';
  END IF;
END $guard$;

-- ---------------------------------------------------------------------------
-- a) Колонки, таблицы
-- ---------------------------------------------------------------------------
ALTER TABLE platform_private.sales_register
  ADD COLUMN parent_name TEXT NOT NULL DEFAULT '' CONSTRAINT sales_register_parent_name CHECK (length(parent_name) <= 500),
  ADD COLUMN parent_phone TEXT NOT NULL DEFAULT '' CONSTRAINT sales_register_parent_phone CHECK (length(parent_phone) <= 300),
  ADD COLUMN paid_date DATE CONSTRAINT sales_register_paid_date CHECK (paid_date BETWEEN DATE '2000-01-01' AND DATE '2100-12-31'),
  ADD COLUMN receipt_note TEXT NOT NULL DEFAULT '' CONSTRAINT sales_register_receipt_note CHECK (length(receipt_note) <= 200);

CREATE TABLE platform_private.sales_register_extra_payments (
  id UUID PRIMARY KEY,
  organization_id UUID NOT NULL,
  record_id UUID NOT NULL,
  paid_on DATE CHECK (paid_on BETWEEN DATE '2000-01-01' AND DATE '2100-12-31'),
  amount_minor BIGINT CHECK (amount_minor BETWEEN 1 AND 1000000000000),
  currency TEXT CHECK (currency IN ('USD', 'EUR', 'KGS', 'RUB')),
  note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 200),
  position INTEGER NOT NULL DEFAULT 0,
  created_by_membership_id UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  removed_at TIMESTAMPTZ,
  removed_by_membership_id UUID,
  UNIQUE (organization_id, id),
  CHECK ((amount_minor IS NULL) = (currency IS NULL)),
  -- Деньги без даты не попали бы ни в один «Получено за месяц».
  CHECK (amount_minor IS NULL OR paid_on IS NOT NULL),
  CHECK (paid_on IS NOT NULL OR amount_minor IS NOT NULL OR note <> ''),
  CHECK ((removed_at IS NULL) = (removed_by_membership_id IS NULL)),
  FOREIGN KEY (organization_id, record_id) REFERENCES platform_private.sales_register (organization_id, id),
  FOREIGN KEY (organization_id, created_by_membership_id) REFERENCES platform.organization_memberships (organization_id, id),
  FOREIGN KEY (organization_id, removed_by_membership_id) REFERENCES platform.organization_memberships (organization_id, id)
);
CREATE INDEX sales_register_extra_payments_record ON platform_private.sales_register_extra_payments (organization_id, record_id);

CREATE TABLE platform_private.sales_register_receipts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL,
  record_id UUID NOT NULL,
  extra_payment_id UUID,
  original_filename TEXT NOT NULL CHECK (length(original_filename) BETWEEN 1 AND 255),
  declared_mime_type TEXT NOT NULL CHECK (declared_mime_type IN ('application/pdf', 'image/jpeg', 'image/png')),
  byte_size BIGINT NOT NULL CHECK (byte_size BETWEEN 1 AND 26214400),
  sha256_hex TEXT NOT NULL CHECK (sha256_hex ~ '^[0-9a-f]{64}$'),
  storage_object_name TEXT NOT NULL UNIQUE CHECK (length(storage_object_name) BETWEEN 1 AND 500),
  uploaded_by_membership_id UUID NOT NULL,
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  removed_at TIMESTAMPTZ,
  removed_by_membership_id UUID,
  CHECK ((removed_at IS NULL) = (removed_by_membership_id IS NULL)),
  FOREIGN KEY (organization_id, record_id) REFERENCES platform_private.sales_register (organization_id, id),
  FOREIGN KEY (organization_id, extra_payment_id) REFERENCES platform_private.sales_register_extra_payments (organization_id, id),
  FOREIGN KEY (organization_id, uploaded_by_membership_id) REFERENCES platform.organization_memberships (organization_id, id),
  FOREIGN KEY (organization_id, removed_by_membership_id) REFERENCES platform.organization_memberships (organization_id, id)
);
CREATE INDEX sales_register_receipts_record ON platform_private.sales_register_receipts (organization_id, record_id);

ALTER TABLE platform_private.sales_register_extra_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.sales_register_extra_payments FORCE ROW LEVEL SECURITY;
ALTER TABLE platform_private.sales_register_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.sales_register_receipts FORCE ROW LEVEL SECURITY;
REVOKE ALL ON platform_private.sales_register_extra_payments, platform_private.sales_register_receipts
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;

-- ---------------------------------------------------------------------------
-- b) Рубли и курсы RUB, KZT, CNY
-- ---------------------------------------------------------------------------
ALTER TABLE platform_private.sales_register DROP CONSTRAINT sales_register_paid_contract_currency,
  ADD CONSTRAINT sales_register_paid_contract_currency
    CHECK (paid_contract_currency IS NULL OR paid_contract_currency IN ('USD', 'EUR', 'KGS', 'RUB'));
ALTER TABLE platform_private.sales_fx_rates DROP CONSTRAINT sales_fx_rates_currency_check,
  ADD CONSTRAINT sales_fx_rates_currency_check CHECK (currency IN ('USD', 'EUR', 'RUB', 'KZT', 'CNY'));

-- Самопроверяемые замены в текущих телах (как 377, 419, 489, 495): кусок должен найтись ровно один раз,
-- иначе миграция падает и ничего не меняет. Права функций и владелец не меняются.
DO $patch$
DECLARE patch RECORD; definition TEXT;
BEGIN
  FOR patch IN
    SELECT * FROM (VALUES
      ('platform_private.sales_register_fields(jsonb,boolean)',
        $x$currency NOT IN ('USD','EUR','KGS'))) THEN$x$,
        $x$currency NOT IN ('USD','EUR','KGS','RUB'))) THEN$x$),
      ('platform_private.lead_sale_condition_fields(jsonb)',
        $x$currency NOT IN ('USD','EUR','KGS'))) THEN$x$,
        $x$currency NOT IN ('USD','EUR','KGS','RUB'))) THEN$x$),
      ('platform.manage_sales_register_v2(uuid,text,uuid,bigint,jsonb,bigint,text,text,uuid)',
        $x$p_paid_contract_currency NOT IN ('USD','EUR','KGS')$x$,
        $x$p_paid_contract_currency NOT IN ('USD','EUR','KGS','RUB')$x$),
      ('platform.staff_set_sales_fx_rate_v1(uuid,text,numeric)',
        $x$p_currency NOT IN ('USD', 'EUR')$x$,
        $x$p_currency NOT IN ('USD', 'EUR', 'RUB', 'KZT', 'CNY')$x$),
      -- Долги: доплаты с суммой входят в оплаченное продажи тем же правилом курса, что первая оплата.
      ('platform.student_debts_v2(uuid)',
        $x$), sale_paid AS ($x$,
        $x$), sale_first AS ($x$),
      ('platform.student_debts_v2(uuid)',
        $x$), sale_by_case AS ($x$,
        $x$), sale_extra AS (
    SELECT s.sale_id,
      sum(CASE WHEN x.currency = s.currency THEN x.amount_minor::NUMERIC
            ELSE round(x.amount_minor * rf.kgs_per_unit / NULLIF(rt.kgs_per_unit, 0)) END) AS paid_minor,
      bool_or(x.currency IS DISTINCT FROM s.currency AND (rf.kgs_per_unit IS NULL OR rt.kgs_per_unit IS NULL)) AS unconverted
    -- У лида с двумя делами продажа приходит двумя строками: доплаты считаются по продаже один раз.
    FROM (SELECT DISTINCT sale_id, currency FROM sales_matched) s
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
  ), sale_by_case AS ($x$),
      -- «Получено за месяц»: первая оплата — по «Дате оплаты» (нет её — по дате продажи), доплаты — по их датам.
      ('platform.reports_month_received_v1(uuid,integer,integer)',
        $x$      AND CASE WHEN r.fields->>'signing_date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN (r.fields->>'signing_date')::DATE END >= v_month
      AND CASE WHEN r.fields->>'signing_date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN (r.fields->>'signing_date')::DATE END < (v_month + INTERVAL '1 month')::DATE$x$,
        $x$      AND coalesce(r.paid_date, CASE WHEN r.fields->>'signing_date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN (r.fields->>'signing_date')::DATE END) >= v_month
      AND coalesce(r.paid_date, CASE WHEN r.fields->>'signing_date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN (r.fields->>'signing_date')::DATE END) < (v_month + INTERVAL '1 month')::DATE$x$),
      ('platform.reports_month_received_v1(uuid,integer,integer)',
        $x$  ), sale_case AS (
    SELECT s.case_id, s.currency, max(s.amount) AS amount FROM sale_month s WHERE s.case_id IS NOT NULL GROUP BY 1, 2$x$,
        $x$  ), extra_month AS (
    SELECT r.id AS sale_id, l.case_id, x.currency, sum(x.amount_minor)::BIGINT AS amount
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
    SELECT s.case_id, s.currency, max(s.amount) AS amount FROM sale_side s WHERE s.case_id IS NOT NULL GROUP BY 1, 2$x$),
      ('platform.reports_month_received_v1(uuid,integer,integer)',
        $x$SELECT s.sale_id, s.currency, s.amount FROM sale_month s WHERE s.case_id IS NULL$x$,
        $x$SELECT s.sale_id, s.currency, s.amount FROM sale_side s WHERE s.case_id IS NULL$x$),
      -- Отчёт ИИ-агента: доплаты входят в оплаченное.
      ('platform.ai_agent_tool_sales_report_v1(uuid,text,jsonb)',
        $x$r.withdrawn_at IS NOT NULL AS withdrawn,$x$,
        $x$r.id AS record_id, r.withdrawn_at IS NOT NULL AS withdrawn,$x$),
      ('platform.ai_agent_tool_sales_report_v1(uuid,text,jsonb)',
        $x$FROM (SELECT grp, paid_cur, sum(paid_minor) AS s FROM base WHERE NOT withdrawn AND paid_cur IS NOT NULL GROUP BY grp, paid_cur) b$x$,
        $x$FROM (SELECT grp, paid_cur, sum(paid_minor) AS s FROM (
        SELECT grp, paid_cur, paid_minor FROM base WHERE NOT withdrawn AND paid_cur IS NOT NULL
        UNION ALL
        SELECT base.grp, x.currency, x.amount_minor FROM base
        JOIN platform_private.sales_register_extra_payments x ON x.organization_id = p_organization_id
          AND x.record_id = base.record_id AND x.removed_at IS NULL AND x.amount_minor IS NOT NULL
        WHERE NOT base.withdrawn) money GROUP BY grp, paid_cur) b$x$)
    ) AS patches(target, was, becomes)
  LOOP
    definition := pg_get_functiondef(patch.target::REGPROCEDURE);
    IF length(definition) - length(replace(definition, patch.was, '')) <> length(patch.was) THEN
      RAISE EXCEPTION 'a497_anchor_missing: % / %', patch.target, left(patch.was, 80);
    END IF;
    EXECUTE replace(definition, patch.was, patch.becomes);
  END LOOP;
END $patch$;

-- ---------------------------------------------------------------------------
-- c) Родители из карточки лида при новой продаже. Только «Родители»: «Доп. телефоны» — не обязательно телефон родителей,
--    номер вписывает менеджер.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.sales_register_prefill_parents()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.lead_id IS NOT NULL AND NEW.parent_name = '' THEN
    -- Карточка лида допускает переносы строк и табуляцию, поле отчёта — нет: иначе запись потом не исправить.
    SELECT left(btrim(regexp_replace(coalesce(c.fields ->> 'student_parents', ''), '[[:cntrl:]]+', ' ', 'g')), 500) INTO NEW.parent_name
    FROM platform_private.lead_sale_conditions c
    WHERE c.organization_id = NEW.organization_id AND c.lead_id = NEW.lead_id;
    NEW.parent_name := coalesce(NEW.parent_name, '');
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER sales_register_prefill_parents BEFORE INSERT ON platform_private.sales_register
  FOR EACH ROW EXECUTE FUNCTION platform_private.sales_register_prefill_parents();

-- ---------------------------------------------------------------------------
-- d) Запись: поля оплаты и доплаты
-- ---------------------------------------------------------------------------
-- Текст поля: NULL — ключа нет (значение не меняется).
CREATE FUNCTION platform_private.sales_register_detail_text(p_value JSONB, p_max INTEGER)
RETURNS TEXT LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE result TEXT;
BEGIN
  IF p_value IS NULL THEN RETURN NULL; END IF;
  IF jsonb_typeof(p_value) <> 'string' THEN
    RAISE EXCEPTION 'sales_register_invalid_details' USING ERRCODE = '22023'; END IF;
  result := btrim(p_value #>> '{}');
  IF length(result) > p_max OR result ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'sales_register_invalid_details' USING ERRCODE = '22023'; END IF;
  RETURN result;
END $$;

-- Дата «ГГГГ-ММ-ДД» не раньше 2000-01-01 и не позже p_latest; JSON null или пустая строка — нет даты.
CREATE FUNCTION platform_private.sales_register_detail_date(p_value JSONB, p_latest DATE)
RETURNS DATE LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE result DATE;
BEGIN
  IF p_value IS NULL OR jsonb_typeof(p_value) = 'null' OR p_value = '""'::JSONB THEN RETURN NULL; END IF;
  IF jsonb_typeof(p_value) <> 'string' OR (p_value #>> '{}') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
    RAISE EXCEPTION 'sales_register_invalid_details' USING ERRCODE = '22023'; END IF;
  BEGIN result := (p_value #>> '{}')::DATE;
  EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
    RAISE EXCEPTION 'sales_register_invalid_details' USING ERRCODE = '22023';
  END;
  IF result < DATE '2000-01-01' OR result > p_latest THEN
    RAISE EXCEPTION 'sales_register_invalid_details' USING ERRCODE = '22023'; END IF;
  RETURN result;
END $$;

-- Применяет уже разрешённую правку. Деньги — только за полученное: у суммы дата не в будущем.
CREATE FUNCTION platform_private.sales_register_apply_details(p_organization_id UUID, p_record_id UUID,
  p_actor_membership_id UUID, p_details JSONB, p_allow_extra_payments BOOLEAN)
RETURNS VOID LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  today CONSTANT DATE := (clock_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE;
  name_value TEXT; phone_value TEXT; receipt_value TEXT; paid_value DATE;
  item JSONB; item_id UUID; item_amount BIGINT; item_currency TEXT; item_date DATE; item_note TEXT;
  kept UUID[] := ARRAY[]::UUID[]; item_position INTEGER := 0;
BEGIN
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_details) AS k(key)
      WHERE k.key NOT IN ('parent_name', 'parent_phone', 'paid_date', 'receipt_note', 'extra_payments'))
    OR (p_details ? 'extra_payments' AND NOT p_allow_extra_payments) THEN
    RAISE EXCEPTION 'sales_register_invalid_details' USING ERRCODE = '22023'; END IF;
  name_value := platform_private.sales_register_detail_text(p_details -> 'parent_name', 500);
  phone_value := platform_private.sales_register_detail_text(p_details -> 'parent_phone', 300);
  receipt_value := platform_private.sales_register_detail_text(p_details -> 'receipt_note', 200);
  paid_value := platform_private.sales_register_detail_date(p_details -> 'paid_date', today);
  UPDATE platform_private.sales_register r SET
    parent_name = coalesce(name_value, r.parent_name),
    parent_phone = coalesce(phone_value, r.parent_phone),
    receipt_note = coalesce(receipt_value, r.receipt_note),
    paid_date = CASE WHEN p_details ? 'paid_date' THEN paid_value ELSE r.paid_date END,
    updated_at = now()
  WHERE r.organization_id = p_organization_id AND r.id = p_record_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'sales_register_forbidden' USING ERRCODE = '42501'; END IF;

  IF NOT p_details ? 'extra_payments' THEN RETURN; END IF;
  IF jsonb_typeof(p_details -> 'extra_payments') <> 'array' OR jsonb_array_length(p_details -> 'extra_payments') > 50 THEN
    RAISE EXCEPTION 'sales_register_invalid_details' USING ERRCODE = '22023'; END IF;
  FOR item IN SELECT e.value FROM jsonb_array_elements(p_details -> 'extra_payments') AS e(value) LOOP
    IF jsonb_typeof(item) <> 'object' OR NOT (item ?& ARRAY['id', 'paid_on', 'amount_minor', 'currency', 'note'])
      OR (SELECT count(*) FROM jsonb_object_keys(item)) <> 5 THEN
      RAISE EXCEPTION 'sales_register_invalid_details' USING ERRCODE = '22023'; END IF;
    IF jsonb_typeof(item -> 'id') <> 'string'
      OR (item ->> 'id') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION 'sales_register_invalid_details' USING ERRCODE = '22023'; END IF;
    item_id := (item ->> 'id')::UUID;
    IF item_id = ANY (kept) THEN RAISE EXCEPTION 'sales_register_invalid_details' USING ERRCODE = '22023'; END IF;
    item_amount := NULL; item_currency := NULL;
    IF jsonb_typeof(item -> 'amount_minor') <> 'null' THEN
      IF jsonb_typeof(item -> 'amount_minor') <> 'string' OR (item ->> 'amount_minor') !~ '^[0-9]{1,13}$' THEN
        RAISE EXCEPTION 'sales_register_invalid_details' USING ERRCODE = '22023'; END IF;
      item_amount := (item ->> 'amount_minor')::BIGINT;
      IF item_amount NOT BETWEEN 1 AND 1000000000000 THEN
        RAISE EXCEPTION 'sales_register_invalid_details' USING ERRCODE = '22023'; END IF;
    END IF;
    IF jsonb_typeof(item -> 'currency') <> 'null' THEN item_currency := item ->> 'currency'; END IF;
    IF (item_amount IS NULL) <> (item_currency IS NULL)
      OR (item_currency IS NOT NULL AND item_currency NOT IN ('USD', 'EUR', 'KGS', 'RUB')) THEN
      RAISE EXCEPTION 'sales_register_invalid_details' USING ERRCODE = '22023'; END IF;
    -- Без суммы дата может быть будущей: так записывают обещанную доплату. С суммой дата обязательна.
    item_date := platform_private.sales_register_detail_date(item -> 'paid_on',
      CASE WHEN item_amount IS NULL THEN DATE '2100-12-31' ELSE today END);
    IF item_amount IS NOT NULL AND item_date IS NULL THEN
      RAISE EXCEPTION 'sales_register_invalid_details' USING ERRCODE = '22023'; END IF;
    item_note := coalesce(platform_private.sales_register_detail_text(item -> 'note', 200), '');
    IF item_date IS NULL AND item_amount IS NULL AND item_note = '' THEN
      RAISE EXCEPTION 'sales_register_invalid_details' USING ERRCODE = '22023'; END IF;
    UPDATE platform_private.sales_register_extra_payments x SET paid_on = item_date, amount_minor = item_amount,
      currency = item_currency, note = item_note, position = item_position, updated_at = clock_timestamp()
    WHERE x.organization_id = p_organization_id AND x.record_id = p_record_id AND x.id = item_id AND x.removed_at IS NULL;
    IF NOT FOUND THEN
      -- Новый id придумывает клиент; чужой или удалённый id не переносится и не оживает.
      BEGIN
        INSERT INTO platform_private.sales_register_extra_payments (id, organization_id, record_id, paid_on, amount_minor,
          currency, note, position, created_by_membership_id)
        VALUES (item_id, p_organization_id, p_record_id, item_date, item_amount, item_currency, item_note, item_position,
          p_actor_membership_id);
      EXCEPTION WHEN unique_violation THEN
        RAISE EXCEPTION 'sales_register_invalid_details' USING ERRCODE = '22023';
      END;
    END IF;
    kept := kept || item_id;
    item_position := item_position + 1;
  END LOOP;
  UPDATE platform_private.sales_register_extra_payments x
    SET removed_at = clock_timestamp(), removed_by_membership_id = p_actor_membership_id
  WHERE x.organization_id = p_organization_id AND x.record_id = p_record_id AND x.removed_at IS NULL AND x.id <> ALL (kept);
END $$;

-- Один раз на request_id: повтор с теми же полями ничего не меняет, с другими — отказ.
CREATE FUNCTION platform_private.sales_register_details_command(p_organization_id UUID, p_record_id UUID, p_request_id UUID,
  p_details JSONB, p_allow_extra_payments BOOLEAN)
RETURNS VOID LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor RECORD; marker UUID; hash TEXT; seen TEXT;
BEGIN
  IF p_details IS NULL OR jsonb_typeof(p_details) <> 'object' THEN
    RAISE EXCEPTION 'sales_register_invalid_details' USING ERRCODE = '22023'; END IF;
  SELECT * INTO actor FROM platform_private.sales_register_actor(p_organization_id);
  marker := md5(p_request_id::TEXT || ':sales-register-details')::UUID;
  hash := md5(p_details::TEXT);
  SELECT r.fingerprint INTO seen FROM platform_private.sales_register_requests r
    WHERE r.organization_id = p_organization_id AND r.request_id = marker;
  IF FOUND THEN
    IF seen <> hash THEN RAISE EXCEPTION 'sales_register_request_id_conflict' USING ERRCODE = '22023'; END IF;
    RETURN;
  END IF;
  IF p_details = '{}'::JSONB THEN RETURN; END IF;
  PERFORM platform_private.sales_register_apply_details(p_organization_id, p_record_id, actor.membership_id,
    p_details, p_allow_extra_payments);
  INSERT INTO platform_private.sales_register_requests VALUES (p_organization_id, marker, actor.membership_id, hash,
    jsonb_build_object('record_id', p_record_id, 'request_id', p_request_id), 'Sales register details');
  INSERT INTO platform.audit_events (organization_id, actor_kind, actor_profile_id, actor_principal, actor_membership_id,
    action, resource_type, resource_id, before_state, after_state, reason, request_id)
  VALUES (p_organization_id, 'user', actor.profile_id, 'auth:' || actor.auth_user_id::TEXT, actor.membership_id,
    'sales.register.details', 'sales_register', p_record_id, NULL,
    jsonb_build_object('extra_payments', (SELECT count(*) FROM platform_private.sales_register_extra_payments x
      WHERE x.organization_id = p_organization_id AND x.record_id = p_record_id AND x.removed_at IS NULL)),
    'Sales register command', marker);
END $$;

-- «Добавить продажу» с полями оплаты. Права и все проверки — у create_sales_report_handoff.
CREATE FUNCTION platform.create_sales_report_handoff_v2(p_organization_id UUID, p_request_id UUID, p_lead_id UUID,
  p_curator_membership_id UUID, p_report_month DATE, p_details JSONB)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE receipt JSONB;
BEGIN
  receipt := platform.create_sales_report_handoff(p_organization_id, p_request_id, p_lead_id, p_curator_membership_id,
    p_report_month);
  PERFORM platform_private.sales_register_details_command(p_organization_id, (receipt ->> 'record_id')::UUID, p_request_id,
    p_details, FALSE);
  RETURN receipt;
END $$;

-- Правка строки с полями оплаты и доплатами. Права (менеджер отдела продаж) — у manage_sales_register_v2.
CREATE FUNCTION platform.manage_sales_register_v3(p_organization_id UUID, p_operation TEXT, p_record_id UUID,
  p_expected_version BIGINT, p_fields JSONB, p_paid_contract_minor BIGINT, p_paid_contract_currency TEXT, p_reason TEXT,
  p_request_id UUID, p_details JSONB)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE receipt JSONB;
BEGIN
  IF p_operation IS DISTINCT FROM 'update' AND p_details IS DISTINCT FROM '{}'::JSONB THEN
    RAISE EXCEPTION 'sales_register_invalid_details' USING ERRCODE = '22023'; END IF;
  receipt := platform.manage_sales_register_v2(p_organization_id, p_operation, p_record_id, p_expected_version, p_fields,
    p_paid_contract_minor, p_paid_contract_currency, p_reason, p_request_id);
  PERFORM platform_private.sales_register_details_command(p_organization_id, p_record_id, p_request_id, p_details, TRUE);
  RETURN receipt;
END $$;

-- ---------------------------------------------------------------------------
-- e) Чеки
-- ---------------------------------------------------------------------------
-- Чек прикрепляет тот же, кто добавляет и правит продажи отчёта: менеджер отдела продаж.
CREATE FUNCTION platform_private.sales_receipt_writable(p_organization_id UUID, p_membership_id UUID, p_record_id UUID,
  p_extra_payment_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(platform_private.staff_is_sales_manager(p_organization_id, p_membership_id), FALSE)
    AND coalesce(platform_private.staff_can_access(p_organization_id, p_membership_id, 'sales.register.manage',
      'sales_register', p_record_id), FALSE)
    AND EXISTS (SELECT 1 FROM platform_private.sales_register r
      WHERE r.organization_id = p_organization_id AND r.id = p_record_id AND NOT r.archived)
    AND (p_extra_payment_id IS NULL OR EXISTS (SELECT 1 FROM platform_private.sales_register_extra_payments x
      WHERE x.organization_id = p_organization_id AND x.record_id = p_record_id AND x.id = p_extra_payment_id
        AND x.removed_at IS NULL))
    AND (SELECT count(*) FROM platform_private.sales_register_receipts f
      WHERE f.organization_id = p_organization_id AND f.record_id = p_record_id AND f.removed_at IS NULL) < 20
$$;

CREATE FUNCTION platform.staff_sales_receipt_upload_target_v1(p_organization_id UUID, p_record_id UUID,
  p_extra_payment_id UUID DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor RECORD;
BEGIN
  SELECT * INTO actor FROM platform_private.sales_register_actor(p_organization_id);
  IF NOT platform_private.sales_receipt_writable(p_organization_id, actor.membership_id, p_record_id, p_extra_payment_id) THEN
    RAISE EXCEPTION 'sales_register_forbidden' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object('organization_id', p_organization_id, 'record_id', p_record_id,
    'extra_payment_id', p_extra_payment_id, 'membership_id', actor.membership_id);
END $$;

CREATE FUNCTION platform.record_sales_receipt_file_v1(p_organization_id UUID, p_record_id UUID, p_extra_payment_id UUID,
  p_uploaded_by_membership_id UUID, p_original_filename TEXT, p_declared_mime_type TEXT, p_byte_size BIGINT,
  p_sha256_hex TEXT, p_storage_object_name TEXT, p_request_id UUID)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE uploader RECORD; new_id UUID;
BEGIN
  SELECT m.profile_id INTO uploader FROM platform.organization_memberships m
    WHERE m.organization_id = p_organization_id AND m.id = p_uploaded_by_membership_id;
  IF NOT FOUND OR NOT platform_private.sales_receipt_writable(p_organization_id, p_uploaded_by_membership_id, p_record_id,
      p_extra_payment_id) THEN
    RAISE EXCEPTION 'sales_register_forbidden' USING ERRCODE = '42501'; END IF;
  IF p_request_id IS NULL OR p_storage_object_name IS NULL
    OR p_storage_object_name !~ ('^sales-receipts/' || p_organization_id::TEXT || '/' || p_record_id::TEXT || '/[0-9a-f-]{36}$') THEN
    RAISE EXCEPTION 'sales_register_invalid_details' USING ERRCODE = '22023'; END IF;
  INSERT INTO platform_private.sales_register_receipts (organization_id, record_id, extra_payment_id, original_filename,
    declared_mime_type, byte_size, sha256_hex, storage_object_name, uploaded_by_membership_id)
  VALUES (p_organization_id, p_record_id, p_extra_payment_id, p_original_filename, p_declared_mime_type, p_byte_size,
    p_sha256_hex, p_storage_object_name, p_uploaded_by_membership_id)
  RETURNING id INTO new_id;
  INSERT INTO platform.audit_events (organization_id, actor_kind, actor_profile_id, actor_principal, actor_membership_id,
    action, resource_type, resource_id, before_state, after_state, reason, request_id)
  VALUES (p_organization_id, 'user', uploader.profile_id, 'service:sales-receipt', p_uploaded_by_membership_id,
    'sales.register.receipt', 'sales_register', p_record_id, NULL, jsonb_build_object('receipt_id', new_id),
    'Sales register command', p_request_id);
  RETURN jsonb_build_object('receipt_id', new_id, 'record_id', p_record_id, 'extra_payment_id', p_extra_payment_id);
END $$;

-- Открыть чек может тот, кто видит строку отчёта.
CREATE FUNCTION platform.staff_sales_receipt_download_target_v1(p_organization_id UUID, p_record_id UUID, p_receipt_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor RECORD; found_file RECORD;
BEGIN
  SELECT * INTO actor FROM platform_private.sales_register_actor(p_organization_id);
  SELECT f.storage_object_name, f.original_filename INTO found_file FROM platform_private.sales_register_receipts f
    WHERE f.organization_id = p_organization_id AND f.record_id = p_record_id AND f.id = p_receipt_id AND f.removed_at IS NULL;
  IF NOT FOUND OR platform_private.staff_can_access(p_organization_id, actor.membership_id, 'sales.register.read',
      'sales_register', p_record_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'sales_register_forbidden' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object('receipt_id', p_receipt_id, 'storage_object_name', found_file.storage_object_name,
    'original_filename', found_file.original_filename);
END $$;

-- Убрать ошибочный чек может менеджер отдела продаж; сам файл остаётся в хранилище.
CREATE FUNCTION platform.remove_sales_receipt_v1(p_organization_id UUID, p_record_id UUID, p_receipt_id UUID, p_request_id UUID)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor RECORD;
BEGIN
  SELECT * INTO actor FROM platform_private.sales_register_actor(p_organization_id);
  IF p_request_id IS NULL
    OR platform_private.staff_is_sales_manager(p_organization_id, actor.membership_id) IS NOT TRUE
    OR platform_private.staff_can_access(p_organization_id, actor.membership_id, 'sales.register.manage',
      'sales_register', p_record_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'sales_register_forbidden' USING ERRCODE = '42501'; END IF;
  UPDATE platform_private.sales_register_receipts f SET removed_at = clock_timestamp(),
    removed_by_membership_id = actor.membership_id
  WHERE f.organization_id = p_organization_id AND f.record_id = p_record_id AND f.id = p_receipt_id AND f.removed_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'sales_register_stale' USING ERRCODE = 'PT409'; END IF;
  INSERT INTO platform.audit_events (organization_id, actor_kind, actor_profile_id, actor_principal, actor_membership_id,
    action, resource_type, resource_id, before_state, after_state, reason, request_id)
  VALUES (p_organization_id, 'user', actor.profile_id, 'auth:' || actor.auth_user_id::TEXT, actor.membership_id,
    'sales.register.receipt.remove', 'sales_register', p_record_id, jsonb_build_object('receipt_id', p_receipt_id),
    jsonb_build_object('receipt_id', p_receipt_id, 'removed', TRUE),
    'Sales register command', p_request_id);
  RETURN jsonb_build_object('receipt_id', p_receipt_id, 'record_id', p_record_id);
END $$;

-- ---------------------------------------------------------------------------
-- f) Чтение
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.sales_register_row_v4(p_row platform_private.sales_register)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT platform_private.sales_register_row_v3(p_row) || jsonb_build_object(
    'parent_name', p_row.parent_name,
    'parent_phone', p_row.parent_phone,
    'paid_date', p_row.paid_date,
    'receipt_note', p_row.receipt_note,
    'extra_payments', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'paid_on', x.paid_on,
          'amount_minor', x.amount_minor::TEXT, 'currency', x.currency, 'note', x.note) ORDER BY x.position, x.created_at, x.id),
        '[]'::JSONB)
      FROM platform_private.sales_register_extra_payments x
      WHERE x.organization_id = p_row.organization_id AND x.record_id = p_row.id AND x.removed_at IS NULL),
    'receipts', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'extra_payment_id', f.extra_payment_id,
          'filename', f.original_filename) ORDER BY f.uploaded_at, f.id), '[]'::JSONB)
      FROM platform_private.sales_register_receipts f
      WHERE f.organization_id = p_row.organization_id AND f.record_id = p_row.id AND f.removed_at IS NULL
        AND (f.extra_payment_id IS NULL OR EXISTS (SELECT 1 FROM platform_private.sales_register_extra_payments x
          WHERE x.organization_id = f.organization_id AND x.id = f.extra_payment_id AND x.removed_at IS NULL))))
$$;

CREATE FUNCTION platform.read_sales_register_v6(p_organization_id uuid, p_year integer, p_month integer DEFAULT NULL::integer, p_offset integer DEFAULT 0, p_record_id uuid DEFAULT NULL::uuid, p_archived boolean DEFAULT false, p_manager_key text DEFAULT NULL::text, p_direction text DEFAULT NULL::text, p_needs_review boolean DEFAULT NULL::boolean, p_query text DEFAULT NULL::text, p_sale_slice text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE actor RECORD; selected JSONB:=NULL; rows JSONB; total BIGINT; totals JSONB; targets JSONB; owners JSONB;
 managers JSONB; facets JSONB; withdrawn JSONB;
 unresolved_cost BIGINT; unresolved_paid BIGINT; first_month DATE; last_month DATE; period_end DATE;
 normalized_query TEXT := NULLIF(btrim(p_query),''); query_lower TEXT; query_digits TEXT;
 manager_key TEXT := CASE WHEN p_manager_key IS NULL THEN NULL ELSE platform_private.sales_manager_label_key(p_manager_key) END;
BEGIN
 SELECT * INTO actor FROM platform_private.sales_register_actor(p_organization_id);
 IF p_year IS NULL OR p_year NOT BETWEEN 1900 AND 2100 OR (p_month IS NOT NULL AND p_month NOT BETWEEN 1 AND 12)
   OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 1000000 OR p_archived IS NULL
   OR (p_manager_key IS NOT NULL AND (length(p_manager_key) NOT BETWEEN 1 AND 300 OR p_manager_key ~ '[[:cntrl:]]' OR manager_key = ''))
   OR (p_direction IS NOT NULL AND (length(p_direction) NOT BETWEEN 1 AND 500 OR p_direction ~ '[[:cntrl:]]'))
   OR (p_query IS NOT NULL AND (length(p_query)>200 OR p_query ~ '[[:cntrl:]]'))
   OR (p_sale_slice IS NOT NULL AND (p_sale_slice NOT IN ('undated','other_sale_date','filed_elsewhere') OR p_archived)) THEN
   RAISE EXCEPTION 'sales_register_invalid_filter' USING ERRCODE='22023'; END IF;
 query_lower:=lower(normalized_query);
 query_digits:=CASE WHEN normalized_query ~ '^[+0-9 ().-]+$'
   THEN NULLIF(regexp_replace(normalized_query,'[^0-9]','','g'),'') ELSE NULL END;
 first_month:=make_date(p_year,coalesce(p_month,1),1);
 last_month:=CASE WHEN p_month IS NULL THEN make_date(p_year,12,1) ELSE first_month END;
 period_end:=(last_month + INTERVAL '1 month' - INTERVAL '1 day')::DATE;
 IF p_record_id IS NOT NULL THEN
   SELECT platform_private.sales_register_row_v4(r) INTO selected FROM platform_private.sales_register r
     WHERE r.organization_id=p_organization_id AND r.id=p_record_id AND platform_private.staff_can_access(p_organization_id, actor.membership_id,
      'sales.register.read', 'sales_register', r.id);
   IF NOT FOUND THEN RAISE EXCEPTION 'sales_register_forbidden' USING ERRCODE='42501'; END IF;
 END IF;
 -- `base` is v3's selection without the manager filter: the manager options
 -- count what choosing each of them would show.
 WITH base AS MATERIALIZED (SELECT r.* FROM platform_private.sales_register r WHERE r.organization_id=p_organization_id
   AND r.id IN (SELECT v.id FROM platform_private.staff_visible_ids_v1(p_organization_id, actor.membership_id,
      'sales.register.read', 'sales_register') AS v(id)) AND r.archived=p_archived
   -- The slices explain the number «Продажи», which has no refusals (307).
   AND (p_sale_slice IS NULL OR r.withdrawal_kind IS NULL)
   AND CASE WHEN p_sale_slice = 'filed_elsewhere'
     THEN NULLIF(r.fields->>'signing_date','')::DATE BETWEEN first_month AND period_end
       AND r.report_month NOT BETWEEN first_month AND last_month
     WHEN p_sale_slice IS NOT NULL THEN r.report_month BETWEEN first_month AND last_month
     WHEN p_archived
       THEN coalesce(date_trunc('month', NULLIF(r.fields->>'signing_date','')::DATE)::DATE, r.report_month) BETWEEN first_month AND last_month
     -- 427: рабочие записи периода — по дате продажи, как число «Продажи»; без даты — только срез 'undated'.
     ELSE NULLIF(r.fields->>'signing_date','')::DATE BETWEEN first_month AND period_end END
   AND (p_sale_slice IS NULL OR p_sale_slice = 'filed_elsewhere'
     OR (p_sale_slice = 'undated' AND NULLIF(r.fields->>'signing_date','') IS NULL)
     OR (p_sale_slice = 'other_sale_date'
       AND NULLIF(r.fields->>'signing_date','')::DATE NOT BETWEEN first_month AND period_end))
   AND (p_direction IS NULL OR r.fields->>'direction'=p_direction)
   AND (p_needs_review IS NULL OR (r.fields->>'needs_review')::BOOLEAN=p_needs_review)
   AND (normalized_query IS NULL
     OR strpos(lower(coalesce(r.fields->>'applicant_name','')),query_lower)>0
     OR strpos(lower(coalesce(r.fields->>'contract_number','')),query_lower)>0
     OR (query_digits IS NOT NULL AND strpos(regexp_replace(coalesce(r.fields->>'phone',''),'[^0-9]','','g'),query_digits)>0))),
 filtered AS MATERIALIZED (SELECT b.* FROM base b
   WHERE manager_key IS NULL OR platform_private.sales_manager_label_key(b.fields->>'manager_label')=manager_key),
 -- Paid side of the totals: «Оплачено в валюте договора» for a record paid in
 -- another currency when that amount is in the cost currency; else as v3.
 paid AS (SELECT (f.withdrawal_kind IS NOT NULL) AS refused, CASE WHEN f.paid_contract_minor IS NOT NULL AND f.paid_contract_currency=f.fields->>'service_cost_currency'
       AND f.fields->>'paid_currency' IS DISTINCT FROM f.fields->>'service_cost_currency'
     THEN f.paid_contract_currency ELSE f.fields->>'paid_currency' END AS currency,
   CASE WHEN f.paid_contract_minor IS NOT NULL AND f.paid_contract_currency=f.fields->>'service_cost_currency'
       AND f.fields->>'paid_currency' IS DISTINCT FROM f.fields->>'service_cost_currency'
     THEN f.paid_contract_minor ELSE (f.fields->>'paid_minor')::BIGINT END AS minor
   FROM filtered f WHERE f.fields->>'paid_minor' IS NOT NULL
   -- Доплаты строки отчёта с суммой входят в оплаченное так же, как первая оплата.
   UNION ALL SELECT (f.withdrawal_kind IS NOT NULL), x.currency, x.amount_minor FROM filtered f
     JOIN platform_private.sales_register_extra_payments x ON x.organization_id = f.organization_id AND x.record_id = f.id
       AND x.removed_at IS NULL AND x.amount_minor IS NOT NULL)
 SELECT (SELECT count(*) FROM filtered),
   coalesce((SELECT jsonb_agg(platform_private.sales_register_row_v4(page::platform_private.sales_register) ORDER BY coalesce(NULLIF(page.fields->>'signing_date','')::DATE, page.report_month) DESC,page.id) FROM
      (SELECT * FROM filtered ORDER BY coalesce(NULLIF(fields->>'signing_date','')::DATE, report_month) DESC,id LIMIT 50 OFFSET p_offset) page),'[]'),
   (SELECT count(*) FROM filtered WHERE withdrawal_kind IS NULL AND fields->>'service_cost_minor' IS NULL),
   (SELECT count(*) FROM filtered WHERE withdrawal_kind IS NULL AND fields->>'paid_minor' IS NULL),
   coalesce((SELECT jsonb_agg(jsonb_build_object('currency',currency,'cost_minor',cost_minor::TEXT,'paid_minor',paid_minor::TEXT) ORDER BY currency)
     FROM (SELECT currency,sum(cost_minor) cost_minor,sum(paid_minor) paid_minor FROM (
       SELECT fields->>'service_cost_currency' currency,(fields->>'service_cost_minor')::BIGINT cost_minor,0::BIGINT paid_minor FROM filtered WHERE withdrawal_kind IS NULL AND fields->>'service_cost_minor' IS NOT NULL
       UNION ALL SELECT p.currency,0::BIGINT,p.minor FROM paid p WHERE NOT p.refused) amounts GROUP BY currency) sums),'[]'),
   coalesce((SELECT jsonb_object_agg(k.key, k.n) FROM (SELECT platform_private.sales_manager_label_key(b.fields->>'manager_label') AS key, count(*) AS n
     FROM base b GROUP BY 1) k WHERE k.key<>''),'{}'),
   -- Refusals stay in the table but not in the sums above; what was paid on them is named apart.
   jsonb_build_object('count',(SELECT count(*) FROM filtered WHERE withdrawal_kind IS NOT NULL),
     'paid',coalesce((SELECT jsonb_agg(jsonb_build_object('currency',w.currency,'paid_minor',w.minor::TEXT) ORDER BY w.currency)
       FROM (SELECT p.currency,sum(p.minor) minor FROM paid p WHERE p.refused GROUP BY p.currency) w),'[]'))
 INTO total,rows,unresolved_cost,unresolved_paid,totals,facets,withdrawn;
 IF p_archived THEN totals:='[]'; unresolved_cost:=0; unresolved_paid:=0; withdrawn:=jsonb_build_object('count',0,'paid','[]'::JSONB); END IF;
 -- Menu of managers: every key the actor can read (as v3's labels), named by
 -- the owner's mapping or, unmapped, by its most frequent tidy spelling.
 WITH spelled AS (SELECT platform_private.sales_manager_label_key(r.fields->>'manager_label') AS key,
     regexp_replace(btrim(r.fields->>'manager_label'),'[[:space:]]+',' ','g') AS tidy, count(*) AS n
   FROM platform_private.sales_register r WHERE r.organization_id=p_organization_id AND r.id IN (SELECT v.id
      FROM platform_private.staff_visible_ids_v1(p_organization_id, actor.membership_id,
      'sales.register.read', 'sales_register') AS v(id))
   AND r.fields->>'manager_label'<>'' GROUP BY 1,2),
 best AS (SELECT DISTINCT ON (s.key) s.key, s.tidy FROM spelled s WHERE s.key<>'' ORDER BY s.key, s.n DESC, s.tidy),
 named AS (SELECT b.key, left(coalesce(m.display_name, b.tidy),300) AS name FROM best b
   LEFT JOIN platform_private.sales_manager_labels m ON m.organization_id=p_organization_id AND m.label_key=b.key AND m.display_name IS NOT NULL
   ORDER BY 2, 1 LIMIT 1000)
 SELECT coalesce(jsonb_agg(jsonb_build_object('key',n.key,'name',n.name,'count',coalesce((facets->>n.key)::BIGINT,0)) ORDER BY n.name,n.key),'[]')
   INTO managers FROM named n;
 IF platform_private.staff_can_access(p_organization_id, actor.membership_id,
      'sales.register.target.manage', 'organization', p_organization_id) THEN
   SELECT coalesce(jsonb_agg(jsonb_build_object('id',t.id,'version',t.version::TEXT,'report_month',t.report_month,
     'manager_label',t.manager_label,'target_count',t.target_count) ORDER BY t.report_month,t.manager_label),'[]') INTO targets
     FROM platform_private.sales_register_targets t WHERE t.organization_id=p_organization_id AND t.report_month BETWEEN first_month AND last_month;
 ELSE targets:='[]'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',m.id,'label',left(btrim(regexp_replace(coalesce(p.display_name,''),'[[:cntrl:]]',' ','g')),300)) ORDER BY p.display_name,m.id),'[]') INTO owners
 FROM platform.organization_memberships m JOIN platform.profiles p ON p.id=m.profile_id
 WHERE m.organization_id=p_organization_id AND platform_private.staff_can_receive_assignment(p_organization_id, m.id, 'sales.register.read', 'sales_register', NULL)
   AND platform_private.staff_can_create_for_owner(p_organization_id, actor.membership_id,
     'sales.register.manage', 'sales_register', m.id);
 RETURN jsonb_build_object('query',normalized_query,'manager_key',manager_key,'organization_id',p_organization_id,'year',p_year,'month',p_month,'offset',p_offset,
   'total_count',total,'rows',rows,'selected',selected,'has_more',p_offset+50<total,'totals',totals,
   'unresolved_cost_count',unresolved_cost,'unresolved_paid_count',unresolved_paid,'targets',targets,'manager_options',managers,'owner_options',owners,
   'withdrawn',withdrawn);
END $function$;

-- ---------------------------------------------------------------------------
-- g) Права
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION
  platform_private.sales_register_prefill_parents(),
  platform_private.sales_register_detail_text(JSONB, INTEGER),
  platform_private.sales_register_detail_date(JSONB, DATE),
  platform_private.sales_register_apply_details(UUID, UUID, UUID, JSONB, BOOLEAN),
  platform_private.sales_register_details_command(UUID, UUID, UUID, JSONB, BOOLEAN),
  platform_private.sales_receipt_writable(UUID, UUID, UUID, UUID),
  platform_private.sales_register_row_v4(platform_private.sales_register),
  platform.create_sales_report_handoff_v2(UUID, UUID, UUID, UUID, DATE, JSONB),
  platform.manage_sales_register_v3(UUID, TEXT, UUID, BIGINT, JSONB, BIGINT, TEXT, TEXT, UUID, JSONB),
  platform.staff_sales_receipt_upload_target_v1(UUID, UUID, UUID),
  platform.record_sales_receipt_file_v1(UUID, UUID, UUID, UUID, TEXT, TEXT, BIGINT, TEXT, TEXT, UUID),
  platform.staff_sales_receipt_download_target_v1(UUID, UUID, UUID),
  platform.remove_sales_receipt_v1(UUID, UUID, UUID, UUID),
  platform.read_sales_register_v6(UUID, INTEGER, INTEGER, INTEGER, UUID, BOOLEAN, TEXT, TEXT, BOOLEAN, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION
  platform.create_sales_report_handoff_v2(UUID, UUID, UUID, UUID, DATE, JSONB),
  platform.manage_sales_register_v3(UUID, TEXT, UUID, BIGINT, JSONB, BIGINT, TEXT, TEXT, UUID, JSONB),
  platform.staff_sales_receipt_upload_target_v1(UUID, UUID, UUID),
  platform.staff_sales_receipt_download_target_v1(UUID, UUID, UUID),
  platform.remove_sales_receipt_v1(UUID, UUID, UUID, UUID),
  platform.read_sales_register_v6(UUID, INTEGER, INTEGER, INTEGER, UUID, BOOLEAN, TEXT, TEXT, BOOLEAN, TEXT, TEXT)
  TO authenticated;
GRANT EXECUTE ON FUNCTION platform.record_sales_receipt_file_v1(UUID, UUID, UUID, UUID, TEXT, TEXT, BIGINT, TEXT, TEXT, UUID)
  TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
