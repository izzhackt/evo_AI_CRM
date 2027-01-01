-- 527_platform_company_expenses — журнал расходов компании, «Финансы → Расходы». Номер временный.
--
-- Основание: план исправлений агентов 5.2 п. 4: один журнал расходов, право finance.expenses.manage, отмена без удаления,
-- курс EVO фиксируется при внесении, расход на рекламу «Маркетинга» живёт здесь же и не считается дважды.
--
-- 1. Таблицы company_expense_categories и company_expenses: прямого доступа нет (RLS принудительно, без политик), только
--    SECURITY DEFINER. Строки не удаляются; меняется только отметка отмены расхода и архив категории.
-- 2. finance.expenses.manage (на всю организацию, не системное): system admin имеет его сам, остальным даёт роль из
--    «Настроек». Читают admin, finance.expenses.manage и finance.read.full на всю организацию; продавцы и кураторы — нет.
--    Категории добавляет и архивирует только admin. В «Смотреть как» запись невозможна (транзакция только для чтения).
-- 3. Суммы расхода за несколько дней делятся по дням периода (company_expense_share): доли соседних периодов складываются
--    в сумму без копейки разницы. Так считают экран «Расходы» и отчёты. «Маркетинг» по-прежнему берёт в итог только расход
--    целиком внутри периода (правило 265).
-- 4. Расходы миграции 265 переезжают сюда с теми же id в категорию «Маркетинг и реклама»; marketing_spend_add_v1 и
--    marketing_spend_cancel_v1 пишут в журнал и отвечают как прежде; marketing_overview_v1 читает расход из журнала.
--    Старая таблица остаётся только для чтения (исходные записи), вставка в неё запрещена.
BEGIN;

DO $ce_guard$
BEGIN
  IF to_regclass('platform_private.company_expenses') IS NOT NULL THEN
    RAISE EXCEPTION 'company_expenses_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform_private.kgs_code(text)') IS NULL
    OR (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc p
        WHERE p.oid = 'platform.marketing_spend_add_v1(uuid,date,date,bigint,text,text,text)'::REGPROCEDURE)
      IS DISTINCT FROM '15c5f71e7c2b9482e5f27fb921762b22'
    OR (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc p
        WHERE p.oid = 'platform.marketing_spend_cancel_v1(uuid,uuid)'::REGPROCEDURE)
      IS DISTINCT FROM 'ee9e9fa9b4b2db4118692b03084d1f39' THEN
    RAISE EXCEPTION 'company_expenses_prerequisite_drift' USING ERRCODE = '55000';
  END IF;
END
$ce_guard$;

CREATE FUNCTION pg_temp.ce_once(p_body TEXT, p_was TEXT, p_new TEXT, p_label TEXT) RETURNS TEXT LANGUAGE plpgsql AS $f$
BEGIN
  IF (length(p_body) - length(replace(p_body, p_was, ''))) <> length(p_was) THEN
    RAISE EXCEPTION 'company_expenses_anchor_drift: %', p_label USING ERRCODE = '55000';
  END IF;
  RETURN replace(p_body, p_was, p_new);
END
$f$;

INSERT INTO platform.permission_definitions
  (permission_key, description, staff_label, staff_group, staff_resource_kinds, staff_scope_kinds, staff_sensitive, staff_system_only)
VALUES ('finance.expenses.manage', 'Record and cancel company expenses', 'Расходы компании: вносить и отменять', 'Финансы',
  ARRAY['organization'], ARRAY['organization'], FALSE, FALSE);

-- ---------------------------------------------------------------------------
-- 1. Таблицы
-- ---------------------------------------------------------------------------
CREATE TABLE platform_private.company_expense_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES platform.organizations(id),
  code TEXT NOT NULL CHECK (code ~ '^[a-z][a-z0-9_]{1,39}$'),
  label TEXT NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 80 AND label !~ '[[:cntrl:]]'),
  sort_order INTEGER NOT NULL DEFAULT 90,
  created_by UUID REFERENCES platform.organization_memberships(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
  archived_at TIMESTAMPTZ,
  archived_by UUID REFERENCES platform.organization_memberships(id),
  UNIQUE (organization_id, code),
  UNIQUE (organization_id, id),
  CHECK ((archived_at IS NULL) = (archived_by IS NULL))
);
CREATE UNIQUE INDEX company_expense_categories_label_idx
  ON platform_private.company_expense_categories (organization_id, lower(btrim(label))) WHERE archived_at IS NULL;

CREATE TABLE platform_private.company_expenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES platform.organizations(id),
  request_id UUID NOT NULL UNIQUE,
  category_id UUID NOT NULL,
  -- Дата оплаты по Бишкеку и период, за который расход (без периода — один день оплаты).
  paid_on DATE NOT NULL CHECK (paid_on BETWEEN DATE '2000-01-01' AND DATE '2100-12-31'),
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  amount_minor BIGINT NOT NULL CHECK (amount_minor BETWEEN 1 AND 1000000000000),
  currency TEXT NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  -- «Курс EVO» в день внесения; нет курса — сумма в сомах пустая и не придумывается.
  fx_rate_to_kgs NUMERIC(12, 4),
  amount_kgs_minor BIGINT,
  counterparty TEXT CHECK (counterparty IS NULL OR (length(counterparty) BETWEEN 1 AND 200 AND counterparty !~ '[[:cntrl:]]')),
  description TEXT CHECK (description IS NULL OR (length(description) BETWEEN 1 AND 500 AND description !~ '[[:cntrl:]]')),
  direction TEXT CHECK (direction IS NULL OR (length(direction) BETWEEN 1 AND 100 AND direction !~ '[[:cntrl:]]')),
  campaign TEXT CHECK (campaign IS NULL OR (length(campaign) BETWEEN 1 AND 100 AND campaign !~ '[[:cntrl:]]')),
  source TEXT NOT NULL CHECK (source IN ('manual', 'marketing', 'import')),
  external_id TEXT CHECK (external_id IS NULL OR length(external_id) BETWEEN 1 AND 200),
  created_by UUID NOT NULL REFERENCES platform.organization_memberships(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
  cancel_id UUID UNIQUE,
  cancel_request_id UUID UNIQUE,
  cancelled_at TIMESTAMPTZ,
  cancelled_by UUID REFERENCES platform.organization_memberships(id),
  cancel_reason TEXT CHECK (cancel_reason IS NULL OR (length(cancel_reason) BETWEEN 1 AND 500 AND cancel_reason !~ '[[:cntrl:]]')),
  FOREIGN KEY (organization_id, category_id) REFERENCES platform_private.company_expense_categories (organization_id, id),
  CHECK (period_start <= period_end AND period_end - period_start <= 366
    AND period_start >= DATE '2000-01-01' AND period_end <= DATE '2100-12-31'),
  CHECK ((fx_rate_to_kgs IS NULL) = (amount_kgs_minor IS NULL)),
  CHECK ((cancelled_at IS NULL) = (cancel_id IS NULL) AND (cancelled_at IS NULL) = (cancel_request_id IS NULL)
    AND (cancelled_at IS NULL) = (cancelled_by IS NULL) AND (cancel_reason IS NULL OR cancelled_at IS NOT NULL))
);
CREATE INDEX company_expenses_period_idx ON platform_private.company_expenses (organization_id, period_end, period_start);
CREATE INDEX company_expenses_category_idx ON platform_private.company_expenses (organization_id, category_id);
CREATE UNIQUE INDEX company_expenses_external_idx ON platform_private.company_expenses (organization_id, source, external_id)
  WHERE external_id IS NOT NULL;

ALTER TABLE platform_private.company_expense_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.company_expense_categories FORCE ROW LEVEL SECURITY;
ALTER TABLE platform_private.company_expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.company_expenses FORCE ROW LEVEL SECURITY;
REVOKE ALL ON platform_private.company_expense_categories, platform_private.company_expenses
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;

-- Меняется только отметка отмены (один раз) у расхода и архив у категории; удалить нельзя.
CREATE FUNCTION platform_private.company_expense_rows_guard() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  keys TEXT[] := CASE TG_TABLE_NAME WHEN 'company_expenses'
    THEN ARRAY['cancel_id', 'cancel_request_id', 'cancelled_at', 'cancelled_by', 'cancel_reason']
    ELSE ARRAY['archived_at', 'archived_by'] END;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (to_jsonb(NEW) - keys) = (to_jsonb(OLD) - keys) AND to_jsonb(OLD) ->> 'cancelled_at' IS NULL THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'company_expense_rows_are_append_only' USING ERRCODE = '55000';
END
$$;
CREATE TRIGGER company_expenses_append_only BEFORE UPDATE OR DELETE ON platform_private.company_expenses
  FOR EACH ROW EXECUTE FUNCTION platform_private.company_expense_rows_guard();
CREATE TRIGGER company_expenses_no_truncate BEFORE TRUNCATE ON platform_private.company_expenses
  FOR EACH STATEMENT EXECUTE FUNCTION platform_private.block_append_only_mutation();
CREATE TRIGGER company_expense_categories_append_only BEFORE UPDATE OR DELETE ON platform_private.company_expense_categories
  FOR EACH ROW EXECUTE FUNCTION platform_private.company_expense_rows_guard();
CREATE TRIGGER company_expense_categories_no_truncate BEFORE TRUNCATE ON platform_private.company_expense_categories
  FOR EACH STATEMENT EXECUTE FUNCTION platform_private.block_append_only_mutation();

-- Коды категорий постоянные, подписи можно менять.
CREATE FUNCTION platform_private.company_expense_categories_seed(p_organization_id UUID) RETURNS VOID
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO platform_private.company_expense_categories (organization_id, code, label, sort_order)
  SELECT p_organization_id, v.code, v.label, v.sort_order
  FROM (VALUES ('marketing', 'Маркетинг и реклама', 10), ('services', 'Подписки и сервисы', 20),
    ('payroll', 'Зарплаты и бонусы', 30), ('rent', 'Аренда и коммунальные', 40),
    ('taxes_fees', 'Налоги и банковские комиссии', 50), ('partner_payouts', 'Комиссии партнёрам и выплаты вузам', 60),
    ('events', 'Мероприятия', 70), ('other', 'Прочее', 80)) AS v(code, label, sort_order)
  WHERE NOT EXISTS (SELECT 1 FROM platform_private.company_expense_categories c
    WHERE c.organization_id = p_organization_id AND c.code = v.code)
  ON CONFLICT DO NOTHING
$$;

-- ---------------------------------------------------------------------------
-- 2. Расчёты (права не проверяют; закрыты для всех ролей)
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.company_expense_rate(p_organization_id UUID, p_currency TEXT) RETURNS NUMERIC
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN p_currency = 'KGS' THEN 1::NUMERIC ELSE (SELECT r.kgs_per_unit FROM platform_private.sales_fx_rates r
    WHERE r.organization_id = p_organization_id AND r.currency = p_currency) END
$$;

-- Доля суммы за дни [p_from, p_to] внутри периода расхода: накопленное по конец минус накопленное до начала.
CREATE FUNCTION platform_private.company_expense_share(p_amount BIGINT, p_start DATE, p_end DATE, p_from DATE, p_to DATE)
RETURNS BIGINT LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE
    WHEN p_amount IS NULL THEN NULL
    WHEN p_to < p_start OR p_from > p_end THEN 0
    ELSE (floor(p_amount::NUMERIC * (LEAST(p_end, p_to) - p_start + 1) / (p_end - p_start + 1))
      - floor(p_amount::NUMERIC * (GREATEST(p_start, p_from) - p_start) / (p_end - p_start + 1)))::BIGINT
  END
$$;

CREATE FUNCTION platform_private.company_expenses_matching(p_organization_id UUID, p_from DATE, p_to DATE, p_category_id UUID,
  p_currency TEXT, p_counterparty TEXT)
RETURNS TABLE(id UUID, share_minor BIGINT, share_kgs_minor BIGINT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT e.id, platform_private.company_expense_share(e.amount_minor, e.period_start, e.period_end, p_from, p_to),
    platform_private.company_expense_share(e.amount_kgs_minor, e.period_start, e.period_end, p_from, p_to)
  FROM platform_private.company_expenses e
  WHERE e.organization_id = p_organization_id AND e.period_end >= p_from AND e.period_start <= p_to
    AND (p_category_id IS NULL OR e.category_id = p_category_id)
    AND (p_currency IS NULL OR e.currency = p_currency)
    AND (p_counterparty IS NULL OR strpos(lower(coalesce(e.counterparty, '')), lower(p_counterparty)) > 0)
$$;

-- Итоги действующих расходов: одна функция для экрана и отчётов. Валюты не складываются; в сомах — по курсу внесения.
CREATE FUNCTION platform_private.company_expenses_summary_core_v1(p_organization_id UUID, p_from DATE, p_to DATE,
  p_category_id UUID DEFAULT NULL, p_currency TEXT DEFAULT NULL, p_counterparty TEXT DEFAULT NULL)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH live AS (
    SELECT e.category_id, e.currency, m.share_minor, m.share_kgs_minor
    FROM platform_private.company_expenses_matching(p_organization_id, p_from, p_to, p_category_id, p_currency, p_counterparty) m
    JOIN platform_private.company_expenses e ON e.id = m.id
    WHERE e.cancelled_at IS NULL
  )
  SELECT jsonb_build_object(
    'by_category', coalesce((SELECT jsonb_agg(jsonb_build_object('category_id', c.id, 'code', c.code, 'label', c.label,
        'currency', g.currency, 'amount_minor', g.amount::TEXT, 'entries', g.entries) ORDER BY c.sort_order, c.label, g.currency)
      FROM (SELECT l.category_id, l.currency, sum(l.share_minor) AS amount, count(*) AS entries FROM live l
        GROUP BY l.category_id, l.currency) g
      JOIN platform_private.company_expense_categories c ON c.id = g.category_id), '[]'::JSONB),
    'totals', coalesce((SELECT jsonb_agg(jsonb_build_object('currency', g.currency, 'amount_minor', g.amount::TEXT,
        'entries', g.entries) ORDER BY g.currency)
      FROM (SELECT l.currency, sum(l.share_minor) AS amount, count(*) AS entries FROM live l GROUP BY l.currency) g), '[]'::JSONB),
    'total_kgs_minor', coalesce((SELECT sum(l.share_kgs_minor) FROM live l), 0)::TEXT,
    'currencies_without_rate', coalesce((SELECT jsonb_agg(DISTINCT l.currency ORDER BY l.currency) FROM live l
      WHERE l.share_kgs_minor IS NULL), '[]'::JSONB),
    'entries', (SELECT count(*) FROM live))
$$;

-- Действующие расходы «Маркетинга», задевающие период: для экрана «Маркетинг» и его отчёта. Доля по дням — для тех, кто
-- делит; сам экран берёт только расход целиком внутри периода.
-- Длина так, как её считает приложение (UTF-16): знак вне основной плоскости занимает два места. Иначе заметка, принятая
-- базой, не прочитается на экране «Маркетинг».
CREATE FUNCTION platform_private.company_expense_text_length(p_text TEXT) RETURNS INTEGER
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT coalesce(length(p_text) + length(regexp_replace(p_text, '[^\U00010000-\U0010FFFF]', '', 'g')), 0)
$$;

CREATE FUNCTION platform_private.company_expenses_marketing_rows_v1(p_organization_id UUID, p_from DATE, p_to DATE)
RETURNS TABLE(id UUID, period_start DATE, period_end DATE, amount_minor BIGINT, currency TEXT, campaign TEXT, note TEXT,
  created_at TIMESTAMPTZ, amount_in_period_minor BIGINT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT e.id, e.period_start, e.period_end, e.amount_minor, e.currency, e.campaign, e.description, e.created_at,
    platform_private.company_expense_share(e.amount_minor, e.period_start, e.period_end, p_from, p_to)
  FROM platform_private.company_expenses e
  JOIN platform_private.company_expense_categories c ON c.id = e.category_id AND c.code = 'marketing'
  WHERE e.organization_id = p_organization_id AND e.cancelled_at IS NULL AND e.period_end >= p_from AND e.period_start <= p_to
$$;

-- ---------------------------------------------------------------------------
-- 3. Кто и с какими правами
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.company_expenses_actor(p_organization_id UUID)
RETURNS TABLE(membership_id UUID, profile_id UUID, auth_user_id UUID, is_admin BOOLEAN, can_manage BOOLEAN, can_read BOOLEAN)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT a.membership_id, a.profile_id, a.auth_user_id,
    a.platform_role IS NOT DISTINCT FROM 'admin'::platform.business_role,
    m.can_manage,
    m.can_manage OR platform_private.report_link_finance_org_access(a.organization_id, a.membership_id)
  FROM platform.current_actor_authority() a
  CROSS JOIN LATERAL (SELECT platform_private.staff_can_access(a.organization_id, a.membership_id, 'finance.expenses.manage',
    'organization', a.organization_id) AS can_manage) m
  WHERE a.organization_id = p_organization_id AND a.membership_id IS NOT NULL
    AND a.platform_role IS DISTINCT FROM 'student'::platform.business_role
$$;

CREATE FUNCTION platform_private.company_expense_audit(p_organization_id UUID, p_profile_id UUID, p_membership_id UUID,
  p_auth_user_id UUID, p_action TEXT, p_resource_type TEXT, p_resource_id UUID, p_before JSONB, p_after JSONB, p_reason TEXT,
  p_request_id UUID)
RETURNS VOID LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO platform.audit_events (organization_id, actor_kind, actor_profile_id, actor_membership_id, actor_principal,
    action, resource_type, resource_id, before_state, after_state, reason, request_id)
  VALUES (p_organization_id, 'user', p_profile_id, p_membership_id, 'auth:' || p_auth_user_id::TEXT, p_action,
    p_resource_type, p_resource_id, p_before, p_after, p_reason, p_request_id)
$$;

REVOKE ALL ON FUNCTION
  platform_private.company_expense_rows_guard(),
  platform_private.company_expense_categories_seed(UUID),
  platform_private.company_expense_rate(UUID, TEXT),
  platform_private.company_expense_share(BIGINT, DATE, DATE, DATE, DATE),
  platform_private.company_expenses_matching(UUID, DATE, DATE, UUID, TEXT, TEXT),
  platform_private.company_expenses_summary_core_v1(UUID, DATE, DATE, UUID, TEXT, TEXT),
  platform_private.company_expenses_marketing_rows_v1(UUID, DATE, DATE),
  platform_private.company_expense_text_length(TEXT),
  platform_private.company_expenses_actor(UUID),
  platform_private.company_expense_audit(UUID, UUID, UUID, UUID, TEXT, TEXT, UUID, JSONB, JSONB, TEXT, UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;

-- ---------------------------------------------------------------------------
-- 4. Чтение и запись журнала
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.company_expenses_journal_v1(p_organization_id UUID, p_from DATE, p_to DATE,
  p_category_id UUID DEFAULT NULL, p_currency TEXT DEFAULT NULL, p_counterparty TEXT DEFAULT NULL,
  p_limit INTEGER DEFAULT 500)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor RECORD;
  v_counterparty TEXT := NULLIF(btrim(p_counterparty), '');
  v_currency TEXT := NULLIF(platform_private.kgs_code(upper(btrim(p_currency))), '');
  v_result JSONB;
BEGIN
  SELECT * INTO actor FROM platform_private.company_expenses_actor(p_organization_id);
  IF NOT FOUND OR NOT actor.can_read THEN
    RAISE EXCEPTION 'company_expenses_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_from > p_to OR p_to - p_from > 366 OR p_from < DATE '2000-01-01'
    OR p_to > DATE '2100-12-31' OR coalesce(length(v_counterparty), 0) > 200 OR p_limit IS NULL OR p_limit < 1 OR p_limit > 5000 THEN
    RAISE EXCEPTION 'company_expenses_invalid' USING ERRCODE = '22023';
  END IF;

  WITH matched AS MATERIALIZED (
    SELECT * FROM platform_private.company_expenses_matching(p_organization_id, p_from, p_to, p_category_id, v_currency,
      v_counterparty)
  ), listed AS (
    SELECT e.*, m.share_minor, m.share_kgs_minor FROM matched m JOIN platform_private.company_expenses e ON e.id = m.id
    ORDER BY e.paid_on DESC, e.created_at DESC, e.id LIMIT p_limit
  )
  SELECT jsonb_build_object(
    'organization_id', p_organization_id, 'from', p_from, 'to', p_to,
    'can_manage', actor.can_manage, 'can_edit_categories', actor.is_admin,
    'categories', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'code', c.code, 'label', c.label,
        'archived', c.archived_at IS NOT NULL) ORDER BY c.sort_order, c.label)
      FROM platform_private.company_expense_categories c WHERE c.organization_id = p_organization_id), '[]'::JSONB),
    'rates', platform_private.sales_fx_rates_payload(p_organization_id),
    'summary', platform_private.company_expenses_summary_core_v1(p_organization_id, p_from, p_to, p_category_id, v_currency,
      v_counterparty),
    'entries', coalesce((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'category_id', l.category_id, 'paid_on', l.paid_on,
        'period_start', l.period_start, 'period_end', l.period_end, 'amount_minor', l.amount_minor::TEXT, 'currency', l.currency,
        'amount_kgs_minor', l.amount_kgs_minor::TEXT, 'share_minor', l.share_minor::TEXT,
        'share_kgs_minor', l.share_kgs_minor::TEXT, 'counterparty', l.counterparty,
        'description', l.description, 'direction', l.direction, 'campaign', l.campaign, 'source', l.source,
        'created_at', l.created_at,
        'created_by_name', (SELECT p.display_name FROM platform.organization_memberships om JOIN platform.profiles p
          ON p.id = om.profile_id WHERE om.id = l.created_by),
        'cancelled_at', l.cancelled_at,
        'cancelled_by_name', (SELECT p.display_name FROM platform.organization_memberships om JOIN platform.profiles p
          ON p.id = om.profile_id WHERE om.id = l.cancelled_by),
        'cancel_reason', l.cancel_reason) ORDER BY l.paid_on DESC, l.created_at DESC, l.id) FROM listed l), '[]'::JSONB),
    'entries_matched', (SELECT count(*) FROM matched))
  INTO v_result;
  RETURN v_result;
END
$$;

CREATE FUNCTION platform.company_expense_add_v1(p_organization_id UUID, p_request_id UUID, p_category_id UUID, p_paid_on DATE,
  p_amount_minor BIGINT, p_currency TEXT, p_period_start DATE DEFAULT NULL, p_period_end DATE DEFAULT NULL,
  p_counterparty TEXT DEFAULT NULL, p_description TEXT DEFAULT NULL, p_direction TEXT DEFAULT NULL,
  p_campaign TEXT DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor RECORD;
  saved platform_private.company_expenses%ROWTYPE;
  category platform_private.company_expense_categories%ROWTYPE;
  v_currency TEXT := platform_private.kgs_code(upper(btrim(p_currency)));
  v_start DATE := coalesce(p_period_start, p_paid_on);
  v_end DATE := coalesce(p_period_end, p_paid_on);
  v_counterparty TEXT := NULLIF(btrim(p_counterparty), '');
  v_description TEXT := NULLIF(btrim(p_description), '');
  v_direction TEXT := NULLIF(btrim(p_direction), '');
  v_campaign TEXT := NULLIF(btrim(p_campaign), '');
  v_rate NUMERIC;
BEGIN
  SELECT * INTO actor FROM platform_private.company_expenses_actor(p_organization_id);
  IF NOT FOUND OR NOT actor.can_manage THEN
    RAISE EXCEPTION 'company_expenses_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_request_id IS NULL OR p_category_id IS NULL OR p_paid_on IS NULL OR p_paid_on < DATE '2000-01-01'
    OR p_paid_on > (statement_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE
    OR (p_period_start IS NULL) IS DISTINCT FROM (p_period_end IS NULL)
    OR v_start > v_end OR v_end - v_start > 366 OR v_start < DATE '2000-01-01' OR v_end > DATE '2100-12-31'
    OR p_amount_minor IS NULL OR p_amount_minor NOT BETWEEN 1 AND 1000000000000
    OR v_currency IS NULL OR v_currency !~ '^[A-Z]{3}$'
    OR coalesce(length(v_counterparty), 0) > 200 OR platform_private.company_expense_text_length(v_description) > 500
    OR coalesce(length(v_direction), 0) > 100 OR platform_private.company_expense_text_length(v_campaign) > 100
    OR concat_ws(' ', v_counterparty, v_description, v_direction, v_campaign) ~ '[[:cntrl:]]'
  THEN
    RAISE EXCEPTION 'company_expense_invalid' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('company-expense-request:' || p_request_id::TEXT, 0));
  SELECT * INTO saved FROM platform_private.company_expenses e WHERE e.request_id = p_request_id;
  IF FOUND THEN
    IF saved.organization_id <> p_organization_id OR saved.created_by <> actor.membership_id OR saved.source <> 'manual'
      OR ROW(saved.category_id, saved.paid_on, saved.period_start, saved.period_end, saved.amount_minor, saved.currency,
          saved.counterparty, saved.description, saved.direction, saved.campaign)
        IS DISTINCT FROM ROW(p_category_id, p_paid_on, v_start, v_end, p_amount_minor, v_currency,
          v_counterparty, v_description, v_direction, v_campaign)
    THEN
      RAISE EXCEPTION 'company_expense_request_conflict' USING ERRCODE = '22023';
    END IF;
  ELSE
    IF EXISTS (SELECT 1 FROM platform_private.company_expenses e WHERE e.cancel_request_id = p_request_id) THEN
      RAISE EXCEPTION 'company_expense_request_conflict' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO category FROM platform_private.company_expense_categories c
      WHERE c.id = p_category_id AND c.organization_id = p_organization_id AND c.archived_at IS NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'company_expense_category_unavailable' USING ERRCODE = '22023';
    END IF;
    v_rate := platform_private.company_expense_rate(p_organization_id, v_currency);
    INSERT INTO platform_private.company_expenses (organization_id, request_id, category_id, paid_on, period_start, period_end,
      amount_minor, currency, fx_rate_to_kgs, amount_kgs_minor, counterparty, description, direction, campaign, source,
      created_by)
    VALUES (p_organization_id, p_request_id, p_category_id, p_paid_on, v_start, v_end, p_amount_minor, v_currency, v_rate,
      round(p_amount_minor * v_rate)::BIGINT, v_counterparty, v_description, v_direction, v_campaign, 'manual',
      actor.membership_id)
    RETURNING * INTO saved;
    PERFORM platform_private.company_expense_audit(p_organization_id, actor.profile_id, actor.membership_id,
      actor.auth_user_id, 'finance.expense.create', 'company_expense', saved.id, NULL,
      jsonb_build_object('amount_minor', saved.amount_minor::TEXT, 'currency', saved.currency, 'category', category.code,
        'paid_on', saved.paid_on), 'Расход внесён в журнал', p_request_id);
  END IF;
  RETURN jsonb_build_object('status', 'saved', 'expense_id', saved.id, 'request_id', saved.request_id,
    'amount_kgs_minor', saved.amount_kgs_minor::TEXT);
END
$$;

CREATE FUNCTION platform.company_expense_cancel_v1(p_organization_id UUID, p_request_id UUID, p_expense_id UUID, p_reason TEXT)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor RECORD;
  target platform_private.company_expenses%ROWTYPE;
  v_reason TEXT := NULLIF(btrim(p_reason), '');
BEGIN
  SELECT * INTO actor FROM platform_private.company_expenses_actor(p_organization_id);
  IF NOT FOUND OR NOT actor.can_manage THEN
    RAISE EXCEPTION 'company_expenses_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_request_id IS NULL OR p_expense_id IS NULL OR v_reason IS NULL OR length(v_reason) > 500 OR v_reason ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'company_expense_invalid' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('company-expense-request:' || p_request_id::TEXT, 0));
  SELECT * INTO target FROM platform_private.company_expenses e WHERE e.cancel_request_id = p_request_id;
  IF FOUND THEN
    IF target.organization_id <> p_organization_id OR target.cancelled_by <> actor.membership_id OR target.id <> p_expense_id
      OR target.cancel_reason IS DISTINCT FROM v_reason THEN
      RAISE EXCEPTION 'company_expense_request_conflict' USING ERRCODE = '22023';
    END IF;
  ELSE
    IF EXISTS (SELECT 1 FROM platform_private.company_expenses e WHERE e.request_id = p_request_id) THEN
      RAISE EXCEPTION 'company_expense_request_conflict' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO target FROM platform_private.company_expenses e
      WHERE e.id = p_expense_id AND e.organization_id = p_organization_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'company_expense_not_found' USING ERRCODE = 'P0002';
    END IF;
    IF target.cancelled_at IS NOT NULL THEN
      RAISE EXCEPTION 'company_expense_already_cancelled' USING ERRCODE = 'PT409';
    END IF;
    UPDATE platform_private.company_expenses e SET cancel_id = gen_random_uuid(), cancel_request_id = p_request_id,
      cancelled_at = statement_timestamp(), cancelled_by = actor.membership_id, cancel_reason = v_reason
      WHERE e.id = target.id RETURNING * INTO target;
    PERFORM platform_private.company_expense_audit(p_organization_id, actor.profile_id, actor.membership_id,
      actor.auth_user_id, 'finance.expense.cancel', 'company_expense', target.id,
      jsonb_build_object('amount_minor', target.amount_minor::TEXT, 'currency', target.currency),
      jsonb_build_object('cancelled', TRUE), v_reason, p_request_id);
  END IF;
  RETURN jsonb_build_object('status', 'cancelled', 'expense_id', target.id, 'cancel_id', target.cancel_id,
    'request_id', p_request_id);
END
$$;

CREATE FUNCTION platform.company_expense_category_add_v1(p_organization_id UUID, p_label TEXT)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor RECORD;
  saved platform_private.company_expense_categories%ROWTYPE;
  v_label TEXT := NULLIF(btrim(regexp_replace(p_label, '\s+', ' ', 'g')), '');
BEGIN
  SELECT * INTO actor FROM platform_private.company_expenses_actor(p_organization_id);
  IF NOT FOUND OR NOT actor.is_admin THEN
    RAISE EXCEPTION 'company_expenses_forbidden' USING ERRCODE = '42501';
  END IF;
  IF v_label IS NULL OR length(v_label) > 80 OR v_label ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'company_expense_invalid' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('company-expense-categories:' || p_organization_id::TEXT, 0));
  PERFORM platform_private.company_expense_categories_seed(p_organization_id);
  IF EXISTS (SELECT 1 FROM platform_private.company_expense_categories c WHERE c.organization_id = p_organization_id
      AND c.archived_at IS NULL AND lower(btrim(c.label)) = lower(v_label)) THEN
    RAISE EXCEPTION 'company_expense_category_exists' USING ERRCODE = 'PT409';
  END IF;
  INSERT INTO platform_private.company_expense_categories (organization_id, code, label, created_by)
  VALUES (p_organization_id, 'custom_' || left(replace(gen_random_uuid()::TEXT, '-', ''), 12), v_label, actor.membership_id)
  RETURNING * INTO saved;
  PERFORM platform_private.company_expense_audit(p_organization_id, actor.profile_id, actor.membership_id, actor.auth_user_id,
    'finance.expense.category.create', 'company_expense_category', saved.id, NULL, jsonb_build_object('label', saved.label),
    'Категория расходов добавлена', gen_random_uuid());
  RETURN jsonb_build_object('status', 'saved', 'category_id', saved.id);
END
$$;

CREATE FUNCTION platform.company_expense_category_archive_v1(p_organization_id UUID, p_category_id UUID, p_archived BOOLEAN)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor RECORD;
  target platform_private.company_expense_categories%ROWTYPE;
BEGIN
  SELECT * INTO actor FROM platform_private.company_expenses_actor(p_organization_id);
  IF NOT FOUND OR NOT actor.is_admin THEN
    RAISE EXCEPTION 'company_expenses_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_category_id IS NULL OR p_archived IS NULL THEN
    RAISE EXCEPTION 'company_expense_invalid' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('company-expense-categories:' || p_organization_id::TEXT, 0));
  SELECT * INTO target FROM platform_private.company_expense_categories c
    WHERE c.id = p_category_id AND c.organization_id = p_organization_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'company_expense_category_not_found' USING ERRCODE = 'P0002';
  END IF;
  -- «Маркетинг и реклама» нужна быстрой форме «Маркетинга».
  IF p_archived AND target.code = 'marketing' THEN
    RAISE EXCEPTION 'company_expense_category_required' USING ERRCODE = '22023';
  END IF;
  IF p_archived IS DISTINCT FROM (target.archived_at IS NOT NULL) THEN
    IF NOT p_archived AND EXISTS (SELECT 1 FROM platform_private.company_expense_categories c
        WHERE c.organization_id = p_organization_id AND c.archived_at IS NULL
          AND lower(btrim(c.label)) = lower(btrim(target.label))) THEN
      RAISE EXCEPTION 'company_expense_category_exists' USING ERRCODE = 'PT409';
    END IF;
    UPDATE platform_private.company_expense_categories c SET
      archived_at = CASE WHEN p_archived THEN statement_timestamp() END,
      archived_by = CASE WHEN p_archived THEN actor.membership_id END
      WHERE c.id = target.id;
    PERFORM platform_private.company_expense_audit(p_organization_id, actor.profile_id, actor.membership_id,
      actor.auth_user_id, CASE WHEN p_archived THEN 'finance.expense.category.archive' ELSE 'finance.expense.category.restore' END,
      'company_expense_category', target.id, jsonb_build_object('archived', target.archived_at IS NOT NULL),
      jsonb_build_object('archived', p_archived), 'Архив категории расходов изменён', gen_random_uuid());
  END IF;
  RETURN jsonb_build_object('status', 'saved', 'category_id', target.id, 'archived', p_archived);
END
$$;

REVOKE ALL ON FUNCTION
  platform.company_expenses_journal_v1(UUID, DATE, DATE, UUID, TEXT, TEXT, INTEGER),
  platform.company_expense_add_v1(UUID, UUID, UUID, DATE, BIGINT, TEXT, DATE, DATE, TEXT, TEXT, TEXT, TEXT),
  platform.company_expense_cancel_v1(UUID, UUID, UUID, TEXT),
  platform.company_expense_category_add_v1(UUID, TEXT),
  platform.company_expense_category_archive_v1(UUID, UUID, BOOLEAN)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT EXECUTE ON FUNCTION
  platform.company_expenses_journal_v1(UUID, DATE, DATE, UUID, TEXT, TEXT, INTEGER),
  platform.company_expense_add_v1(UUID, UUID, UUID, DATE, BIGINT, TEXT, DATE, DATE, TEXT, TEXT, TEXT, TEXT),
  platform.company_expense_cancel_v1(UUID, UUID, UUID, TEXT),
  platform.company_expense_category_add_v1(UUID, TEXT),
  platform.company_expense_category_archive_v1(UUID, UUID, BOOLEAN)
  TO authenticated;

-- ---------------------------------------------------------------------------
-- 5. Расход на рекламу «Маркетинга» — в том же журнале
-- ---------------------------------------------------------------------------
LOCK TABLE platform_private.marketing_manual_spend IN ACCESS EXCLUSIVE MODE;

SELECT platform_private.company_expense_categories_seed(o.id) FROM platform.organizations o;

-- Действующие и отменённые записи с теми же id; отмена строкой становится отметкой. Оплатой считаем начало периода,
-- но не позже дня внесения. Курс — действующий сейчас (при внесении тогда курс не записывался).
INSERT INTO platform_private.company_expenses (id, organization_id, request_id, category_id, paid_on, period_start,
  period_end, amount_minor, currency, fx_rate_to_kgs, amount_kgs_minor, description, campaign, source, created_by,
  created_at, cancel_id, cancel_request_id, cancelled_at, cancelled_by)
SELECT s.id, s.organization_id, s.request_id, c.id,
  LEAST(s.period_start, (s.created_at AT TIME ZONE 'Asia/Bishkek')::DATE), s.period_start, s.period_end, s.amount_minor,
  platform_private.kgs_code(s.currency), r.rate, round(s.amount_minor * r.rate)::BIGINT, btrim(s.note), btrim(s.campaign),
  'marketing', s.created_by, s.created_at, x.id, x.request_id, x.created_at, x.created_by
FROM platform_private.marketing_manual_spend s
JOIN platform_private.company_expense_categories c ON c.organization_id = s.organization_id AND c.code = 'marketing'
CROSS JOIN LATERAL (SELECT platform_private.company_expense_rate(s.organization_id, platform_private.kgs_code(s.currency)) AS rate) r
LEFT JOIN platform_private.marketing_manual_spend x ON x.cancels_spend_id = s.id
WHERE s.cancels_spend_id IS NULL;

CREATE FUNCTION platform_private.marketing_manual_spend_moved() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'marketing_spend_moved_to_company_expenses' USING ERRCODE = '55000';
END
$$;
REVOKE ALL ON FUNCTION platform_private.marketing_manual_spend_moved()
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
CREATE TRIGGER marketing_manual_spend_frozen BEFORE INSERT ON platform_private.marketing_manual_spend
  FOR EACH ROW EXECUTE FUNCTION platform_private.marketing_manual_spend_moved();
COMMENT ON TABLE platform_private.marketing_manual_spend IS
  'Только чтение: исходные записи расхода на рекламу. Действующий журнал — platform_private.company_expenses (те же id).';

CREATE OR REPLACE FUNCTION platform.marketing_spend_add_v1(p_request_id UUID,p_period_start DATE,p_period_end DATE,
  p_amount_minor BIGINT,p_currency TEXT,p_campaign TEXT DEFAULT NULL,p_note TEXT DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE actor RECORD; saved platform_private.company_expenses%ROWTYPE; v_category UUID; v_rate NUMERIC;
  v_currency TEXT:=platform_private.kgs_code(p_currency);
  campaign_value TEXT:=NULLIF(btrim(p_campaign),''); note_value TEXT:=NULLIF(btrim(p_note),'');
BEGIN
  SELECT * INTO actor FROM platform_private.marketing_admin_actor();
  IF p_request_id IS NULL OR p_period_start IS NULL OR p_period_end IS NULL OR p_period_start>p_period_end
    OR p_period_end-p_period_start>366 OR p_period_start<DATE '2000-01-01' OR p_period_end>DATE '2100-12-31'
    OR p_amount_minor IS NULL OR p_amount_minor NOT BETWEEN 1 AND 1000000000000
    OR p_currency IS NULL OR p_currency !~ '^[A-Z]{3}$'
    OR (campaign_value IS NOT NULL AND (platform_private.company_expense_text_length(campaign_value)>100 OR campaign_value ~ '[[:cntrl:]]'))
    OR (note_value IS NOT NULL AND (platform_private.company_expense_text_length(note_value)>500 OR note_value ~ '[[:cntrl:]]'))
  THEN RAISE EXCEPTION 'marketing_spend_invalid' USING ERRCODE='22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('company-expense-request:'||p_request_id::TEXT,0));
  SELECT * INTO saved FROM platform_private.company_expenses e WHERE e.request_id=p_request_id;
  IF FOUND THEN
    IF saved.organization_id<>actor.organization_id OR saved.created_by<>actor.membership_id OR saved.source<>'marketing'
      OR saved.period_start<>p_period_start OR saved.period_end<>p_period_end OR saved.amount_minor<>p_amount_minor
      OR saved.currency<>v_currency OR saved.campaign IS DISTINCT FROM campaign_value
      OR saved.description IS DISTINCT FROM note_value
    THEN RAISE EXCEPTION 'marketing_spend_request_conflict' USING ERRCODE='22023'; END IF;
  ELSE
    IF EXISTS (SELECT 1 FROM platform_private.company_expenses e WHERE e.cancel_request_id=p_request_id)
    THEN RAISE EXCEPTION 'marketing_spend_request_conflict' USING ERRCODE='22023'; END IF;
    PERFORM platform_private.company_expense_categories_seed(actor.organization_id);
    SELECT c.id INTO v_category FROM platform_private.company_expense_categories c
      WHERE c.organization_id=actor.organization_id AND c.code='marketing';
    v_rate:=platform_private.company_expense_rate(actor.organization_id,v_currency);
    INSERT INTO platform_private.company_expenses(organization_id,request_id,category_id,paid_on,period_start,period_end,
      amount_minor,currency,fx_rate_to_kgs,amount_kgs_minor,description,campaign,source,created_by)
    VALUES(actor.organization_id,p_request_id,v_category,
      LEAST(p_period_start,(statement_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE),p_period_start,p_period_end,
      p_amount_minor,v_currency,v_rate,round(p_amount_minor*v_rate)::BIGINT,note_value,campaign_value,'marketing',
      actor.membership_id) RETURNING * INTO saved;
    PERFORM platform_private.company_expense_audit(actor.organization_id,actor.profile_id,actor.membership_id,auth.uid(),
      'finance.expense.create','company_expense',saved.id,NULL,
      jsonb_build_object('amount_minor',saved.amount_minor::TEXT,'currency',saved.currency,'category','marketing',
        'paid_on',saved.paid_on),'Расход на рекламу внесён в «Маркетинге»',p_request_id);
  END IF;
  RETURN jsonb_build_object('status','saved','spend_id',saved.id,'request_id',saved.request_id,
    'period_start',saved.period_start,'period_end',saved.period_end,'amount_minor',saved.amount_minor::TEXT,
    'currency',saved.currency,'campaign',saved.campaign,'note',saved.description,'created_at',saved.created_at);
END $$;

CREATE OR REPLACE FUNCTION platform.marketing_spend_cancel_v1(p_request_id UUID,p_spend_id UUID)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE actor RECORD; target platform_private.company_expenses%ROWTYPE;
BEGIN
  SELECT * INTO actor FROM platform_private.marketing_admin_actor();
  IF p_request_id IS NULL OR p_spend_id IS NULL THEN RAISE EXCEPTION 'marketing_spend_invalid' USING ERRCODE='22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('company-expense-request:'||p_request_id::TEXT,0));
  SELECT * INTO target FROM platform_private.company_expenses e WHERE e.cancel_request_id=p_request_id;
  IF FOUND THEN
    IF target.organization_id<>actor.organization_id OR target.cancelled_by<>actor.membership_id OR target.id<>p_spend_id
    THEN RAISE EXCEPTION 'marketing_spend_request_conflict' USING ERRCODE='22023'; END IF;
  ELSE
    IF EXISTS (SELECT 1 FROM platform_private.company_expenses e WHERE e.request_id=p_request_id)
    THEN RAISE EXCEPTION 'marketing_spend_request_conflict' USING ERRCODE='22023'; END IF;
    SELECT e.* INTO target FROM platform_private.company_expenses e
      JOIN platform_private.company_expense_categories c ON c.id=e.category_id AND c.code='marketing'
      WHERE e.id=p_spend_id AND e.organization_id=actor.organization_id FOR UPDATE OF e;
    IF NOT FOUND THEN RAISE EXCEPTION 'marketing_spend_not_found' USING ERRCODE='P0002'; END IF;
    IF target.cancelled_at IS NOT NULL THEN RAISE EXCEPTION 'marketing_spend_already_cancelled' USING ERRCODE='PT409'; END IF;
    UPDATE platform_private.company_expenses e SET cancel_id=gen_random_uuid(), cancel_request_id=p_request_id,
      cancelled_at=statement_timestamp(), cancelled_by=actor.membership_id WHERE e.id=target.id RETURNING * INTO target;
    PERFORM platform_private.company_expense_audit(actor.organization_id,actor.profile_id,actor.membership_id,auth.uid(),
      'finance.expense.cancel','company_expense',target.id,
      jsonb_build_object('amount_minor',target.amount_minor::TEXT,'currency',target.currency),
      jsonb_build_object('cancelled',TRUE),'Расход отменён в «Маркетинге»',p_request_id);
  END IF;
  RETURN jsonb_build_object('status','cancelled','spend_id',target.id,'cancel_id',target.cancel_id,
    'request_id',p_request_id,'created_at',target.cancelled_at);
END $$;

-- «Маркетинг» читает расход из журнала (вид ответа прежний). Чтение расхода лежит в функции экрана или, если её уже
-- разделили, в закрытом ядре отчётов: меняется то тело, где этот кусок есть.
DO $ce_overview$
DECLARE body TEXT;
BEGIN
  body := pg_get_functiondef(coalesce(to_regprocedure('platform_private.marketing_overview_core_v1(uuid,date,date,bigint)'),
    'platform.marketing_overview_v1(date,date)'::REGPROCEDURE));
  body := pg_temp.ce_once(body, E'  ), spend_active AS (\n    SELECT s.* FROM platform_private.marketing_manual_spend s\n'
    || E'    WHERE s.organization_id=actor.organization_id AND s.cancels_spend_id IS NULL\n'
    || E'      AND NOT EXISTS(SELECT 1 FROM platform_private.marketing_manual_spend x WHERE x.cancels_spend_id=s.id)\n'
    || E'      AND s.period_end>=p_from AND s.period_start<=p_to\n  ), spend_json AS (\n',
    E'  ), spend_active AS (\n    SELECT s.id,s.period_start,s.period_end,s.amount_minor,s.currency,s.campaign,s.note,s.created_at\n'
    || E'    FROM platform_private.company_expenses_marketing_rows_v1(actor.organization_id,p_from,p_to) s\n'
    || E'  ), spend_json AS (\n', 'overview.spend');
  EXECUTE body;
END
$ce_overview$;

-- ---------------------------------------------------------------------------
-- Проверка в конце: перенос без потерь, права и определители.
-- ---------------------------------------------------------------------------
DO $ce_verify$
DECLARE f REGPROCEDURE;
BEGIN
  IF (SELECT count(*) FROM platform_private.marketing_manual_spend s WHERE s.cancels_spend_id IS NULL)
      <> (SELECT count(*) FROM platform_private.company_expenses e WHERE e.source = 'marketing')
    OR (SELECT count(*) FROM platform_private.marketing_manual_spend s WHERE s.cancels_spend_id IS NOT NULL)
      <> (SELECT count(*) FROM platform_private.company_expenses e WHERE e.cancelled_at IS NOT NULL) THEN
    RAISE EXCEPTION 'company_expenses_move_mismatch' USING ERRCODE = '55000';
  END IF;
  FOREACH f IN ARRAY ARRAY[
    'platform.company_expenses_journal_v1(uuid,date,date,uuid,text,text,integer)'::REGPROCEDURE,
    'platform.company_expense_add_v1(uuid,uuid,uuid,date,bigint,text,date,date,text,text,text,text)'::REGPROCEDURE,
    'platform.company_expense_cancel_v1(uuid,uuid,uuid,text)'::REGPROCEDURE,
    'platform.company_expense_category_add_v1(uuid,text)'::REGPROCEDURE,
    'platform.company_expense_category_archive_v1(uuid,uuid,boolean)'::REGPROCEDURE,
    'platform.marketing_spend_add_v1(uuid,date,date,bigint,text,text,text)'::REGPROCEDURE,
    'platform.marketing_spend_cancel_v1(uuid,uuid)'::REGPROCEDURE,
    'platform.marketing_overview_v1(date,date)'::REGPROCEDURE] LOOP
    IF (SELECT p.proconfig IS DISTINCT FROM ARRAY['search_path=""']::TEXT[] OR NOT p.prosecdef
          FROM pg_catalog.pg_proc p WHERE p.oid = f)
      OR NOT has_function_privilege('authenticated', f::OID, 'EXECUTE') OR has_function_privilege('anon', f::OID, 'EXECUTE')
      OR has_function_privilege('service_role', f::OID, 'EXECUTE') OR has_function_privilege('evo_ai_agent', f::OID, 'EXECUTE')
    THEN
      RAISE EXCEPTION 'company_expenses_verify_function: %', f USING ERRCODE = '55000';
    END IF;
  END LOOP;
  IF has_table_privilege('authenticated', 'platform_private.company_expenses', 'SELECT')
    OR has_table_privilege('service_role', 'platform_private.company_expenses', 'SELECT')
    OR has_function_privilege('authenticated', 'platform_private.company_expenses_summary_core_v1(uuid,date,date,uuid,text,text)'::REGPROCEDURE::OID, 'EXECUTE')
    OR has_function_privilege('authenticated', 'platform_private.company_expenses_marketing_rows_v1(uuid,date,date)'::REGPROCEDURE::OID, 'EXECUTE')
  THEN
    RAISE EXCEPTION 'company_expenses_verify_private' USING ERRCODE = '55000';
  END IF;
END
$ce_verify$;

NOTIFY pgrst, 'reload schema';

COMMIT;
