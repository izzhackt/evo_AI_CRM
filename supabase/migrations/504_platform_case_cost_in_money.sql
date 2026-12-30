-- ============================================================
-- 504_platform_case_cost_in_money.sql
--
-- «Деньги» → «Оплата»: общую сумму договора меняют прямо в деле, а строка «Оплата по договору» подстраивается под неё.
-- Владелец 29.12.2026: «давай сделаем так чтобы они в разделе деньги могли менять вот эту общую сумму которую мы продаем
-- услуги», «или можешь сюда добавить ? чтобы могли изменть», «да, кураторы тоже могут менять», «и еще могли удалить
-- чтобы / почему тут они не могут просто этот 1300 euro удалить».
--
-- Что было. Дело получает одно бессрочное обязательство на всю стоимость (281, 307). Куратор добавлял части со сроками,
-- а большая строка не уменьшалась: график «3100 из 1800», долг посчитан дважды, и поправить нечем: сумма замораживалась
-- после первой оплаты (189).
--
-- Что добавляется.
--   * platform.save_case_service_cost_v1: стоимость договора. Хранится там же, где и была
--     (platform_private.lead_sale_conditions лида дела), с той же версией строки. Права — те же, что у платежей дела
--     (save_case_tranche_v1). platform.leads не трогается.
--   * platform.staff_case_service_cost_v1: что показать в окне (стоимость, версия, можно ли менять валюту).
--   * platform_private.rebalance_case_contract_row: строка договора (самая ранняя живая строка дела, если у неё нет срока)
--     = стоимость минус остальные живые платежи, не меньше уже оплаченного за вычетом возвратов. Трогается только открытая
--     строка (есть остаток) или совсем неоплаченная; закрытая (сумма = оплачено) — история и не растёт. И только если
--     до изменения график покрывал всю прежнюю стоимость (case_schedule_covers_cost): иначе первая строка без срока —
--     не «Оплата по договору», а, например, задаток, набранный вручную, и менять её нельзя. Когда остальные
--     платежи покрывают стоимость, неоплаченная строка архивируется. Вызывается из save_case_tranche_v1 и из команды
--     стоимости. Даты, оплаты и чеки не меняются.
--   * platform.close_case_tranche_remainder_v1: «Удалить» остаток частично оплаченного платежа: сумма строки = оплачено.
--   * guard_payment_obligation_update: сумму строки с оплатами можно менять, но не ниже оплаченного и не до нуля.
--   * student_portal_finance_v2: архивный платёж студенту не показывается (раньше показывался как долг).
--   * Журнал: case.cost.set, case.tranche.rebalance, case.tranche.close.
--
-- Данные не меняются: миграция не трогает ни одной строки. Forward-only. Повтор — a504_already_applied.
-- ============================================================

BEGIN;

DO $a504_guard$
BEGIN
  IF to_regprocedure('platform.save_case_service_cost_v1(uuid,uuid,uuid,bigint,bigint,text)') IS NOT NULL THEN
    RAISE EXCEPTION 'a504_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform.save_case_tranche_v1(uuid,uuid,uuid,uuid,bigint,text,date,text,boolean)') IS NULL
    OR to_regprocedure('platform.staff_case_agreement_v1(uuid)') IS NULL
    OR to_regprocedure('platform.student_portal_finance_v2()') IS NULL
    OR to_regprocedure('platform_private.lead_sale_condition_fields(jsonb)') IS NULL
    OR to_regprocedure('platform_private.p3c_request_child_id(uuid,text)') IS NULL
    OR to_regprocedure('platform_private.p7a_safe_audit_actions()') IS NULL
    OR to_regprocedure('platform_private.p7a_safe_audit_actions_pre_case_cost_in_money()') IS NOT NULL
    OR (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc p
      WHERE p.oid = 'platform_private.guard_payment_obligation_update()'::REGPROCEDURE) <> '57dc982774a136e9f361e0366a56d4a2'
    OR (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc p
      WHERE p.oid = 'platform.save_case_tranche_v1(uuid,uuid,uuid,uuid,bigint,text,date,text,boolean)'::REGPROCEDURE)
      <> '82c97f757fba9ebc2ac7d6a42de3abc3'
  THEN
    RAISE EXCEPTION 'a504_anchor_drift: the objects this migration builds on are not the expected ones' USING ERRCODE = '55000';
  END IF;
END
$a504_guard$;

-- ---------------------------------------------------------------------------
-- 1. Кто меняет деньги дела: тот же разбор, что в save_case_tranche_v1 (189).
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.case_money_can_write(p_organization_id UUID, p_membership_id UUID, p_student_case_id UUID)
RETURNS BOOLEAN LANGUAGE SQL STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(platform_private.staff_can_access(
      p_organization_id, p_membership_id, 'case.update.append', 'student_case', p_student_case_id), FALSE)
    OR EXISTS (
      SELECT 1 FROM platform.student_cases AS sales_window_case
      WHERE sales_window_case.organization_id = p_organization_id
        AND sales_window_case.id = p_student_case_id
        AND sales_window_case.state = 'pending'
        AND sales_window_case.responsible_sales_membership_id = p_membership_id)
$$;

-- Покрывает ли живой график стоимость сейчас. Спрашивают ДО изменения. Нет стоимости или есть платёж в другой
-- валюте — нет.
CREATE FUNCTION platform_private.case_schedule_covers_cost(p_organization_id UUID, p_student_case_id UUID)
RETURNS BOOLEAN LANGUAGE SQL STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE((
    SELECT COALESCE(SUM(o.amount_minor), 0) >= NULLIF(s.fields ->> 'service_cost_minor', '')::BIGINT
      AND COALESCE(bool_and(o.currency = NULLIF(s.fields ->> 'service_cost_currency', '')), TRUE)
    FROM platform.student_cases AS c
    JOIN platform_private.lead_sale_conditions AS s
      ON s.organization_id = c.organization_id AND s.lead_id = c.canonical_lead_id
    LEFT JOIN platform.payment_obligations AS o
      ON o.organization_id = c.organization_id AND o.student_case_id = c.id
      AND o.category = 'evo_service_fee' AND o.archived_at IS NULL
    WHERE c.organization_id = p_organization_id AND c.id = p_student_case_id
    GROUP BY s.fields
  ), FALSE)
$$;

-- ---------------------------------------------------------------------------
-- 2. Строка договора подстраивается под стоимость.
--    p_skip_obligation_id — строка, которую сам человек меняет в этом же вызове: если она и есть строка договора, ничего
--    не делается. p_actor_profile_id NULL — служебная правка (владелец разово исправляет старые дела).
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.rebalance_case_contract_row(
  p_organization_id UUID, p_student_case_id UUID, p_skip_obligation_id UUID,
  p_actor_profile_id UUID, p_actor_principal TEXT, p_request_id UUID,
  -- case_schedule_covers_cost до изменения (для служебной правки — прямо перед вызовом).
  p_schedule_covered BOOLEAN
) RETURNS VOID
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  lead_id_value UUID;
  cost_minor BIGINT;
  cost_currency TEXT;
  first_id UUID;
  contract_row platform.payment_obligations%ROWTYPE;
  net_paid BIGINT;
  has_money BOOLEAN;
  target BIGINT;
  archiving BOOLEAN := FALSE;
BEGIN
  IF p_schedule_covered IS NOT TRUE THEN RETURN; END IF;
  -- Порядок замков как у оплаты: дело, потом обязательства.
  SELECT c.canonical_lead_id INTO lead_id_value FROM platform.student_cases AS c
    WHERE c.organization_id = p_organization_id AND c.id = p_student_case_id
    FOR UPDATE;
  SELECT NULLIF(s.fields ->> 'service_cost_minor', '')::BIGINT, NULLIF(s.fields ->> 'service_cost_currency', '')
    INTO cost_minor, cost_currency
    FROM platform_private.lead_sale_conditions AS s
    WHERE s.organization_id = p_organization_id AND s.lead_id = lead_id_value;
  IF cost_minor IS NULL OR cost_currency IS NULL THEN RETURN; END IF;

  SELECT o.id INTO first_id FROM platform.payment_obligations AS o
    WHERE o.organization_id = p_organization_id AND o.student_case_id = p_student_case_id
      AND o.category = 'evo_service_fee'
      AND (o.archived_at IS NULL OR o.id = p_skip_obligation_id)
    ORDER BY o.created_at, o.id LIMIT 1;
  IF first_id IS NULL OR first_id IS NOT DISTINCT FROM p_skip_obligation_id THEN RETURN; END IF;
  SELECT * INTO contract_row FROM platform.payment_obligations AS o
    WHERE o.organization_id = p_organization_id AND o.id = first_id
    FOR UPDATE;
  IF contract_row.due_at IS NOT NULL THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM platform.payment_obligations AS o
    WHERE o.organization_id = p_organization_id AND o.student_case_id = p_student_case_id
      AND o.category = 'evo_service_fee' AND o.archived_at IS NULL AND o.currency <> cost_currency)
  THEN RETURN; END IF;

  net_paid := contract_row.total_paid_minor - contract_row.total_refunded_minor;
  has_money := contract_row.total_paid_minor <> 0 OR contract_row.total_refunded_minor <> 0;
  -- Закрытая строка (оплачена целиком или остаток убран) — история.
  IF has_money AND contract_row.amount_minor <= net_paid THEN RETURN; END IF;

  SELECT cost_minor - COALESCE(SUM(o.amount_minor), 0) INTO target FROM platform.payment_obligations AS o
    WHERE o.organization_id = p_organization_id AND o.student_case_id = p_student_case_id
      AND o.category = 'evo_service_fee' AND o.archived_at IS NULL AND o.id <> contract_row.id;
  IF target <= 0 AND NOT has_money THEN
    archiving := TRUE;
    target := contract_row.amount_minor;
  ELSE
    target := GREATEST(target, net_paid);
    -- Всё возвращено, а остальные платежи покрывают стоимость: нулевой суммы у такой строки быть не может, а
    -- архивировать строку с движением денег нельзя. Оставляем как есть: «В графике: X из Y» это покажет.
    IF target <= 0 OR target = contract_row.amount_minor THEN RETURN; END IF;
  END IF;

  IF archiving THEN
    UPDATE platform.payment_obligations SET archived_at = statement_timestamp()
      WHERE organization_id = p_organization_id AND id = contract_row.id;
  ELSE
    UPDATE platform.payment_obligations SET amount_minor = target, updated_at = statement_timestamp()
      WHERE organization_id = p_organization_id AND id = contract_row.id;
  END IF;

  INSERT INTO platform.audit_events(
    organization_id, actor_kind, actor_profile_id, actor_principal, action,
    resource_type, resource_id, before_state, after_state, reason, request_id
  ) VALUES (
    p_organization_id,
    CASE WHEN p_actor_profile_id IS NULL THEN 'system' ELSE 'user' END::platform.audit_actor_kind,
    p_actor_profile_id, p_actor_principal, 'case.tranche.rebalance',
    'payment_obligation', contract_row.id,
    jsonb_build_object('amount_minor', contract_row.amount_minor, 'archived', FALSE),
    jsonb_build_object('organization_id', p_organization_id, 'student_case_id', p_student_case_id,
      'payment_obligation_id', contract_row.id, 'amount_minor', target,
      'previous_amount_minor', contract_row.amount_minor, 'currency', contract_row.currency, 'archived', archiving),
    'Договор и оплата: строка договора пересчитана', platform_private.p3c_request_child_id(p_request_id, 'rebalance')
  );
END
$$;

-- ---------------------------------------------------------------------------
-- 3. Сумму строки с оплатами можно менять: не ниже оплаченного и не до нуля.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION platform_private.guard_payment_obligation_update()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.student_case_id IS DISTINCT FROM OLD.student_case_id
    OR NEW.category IS DISTINCT FROM OLD.category
    OR NEW.created_by_membership_id IS DISTINCT FROM OLD.created_by_membership_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  THEN
    RAISE EXCEPTION
      'platform.payment_obligations identity is immutable'
      USING ERRCODE = '55000';
  END IF;

  IF OLD.total_paid_minor <> 0 OR OLD.total_refunded_minor <> 0 THEN
    IF NEW.currency IS DISTINCT FROM OLD.currency THEN
      RAISE EXCEPTION
        'platform.payment_obligations currency is immutable once paid'
        USING ERRCODE = '55000';
    END IF;
    IF NEW.amount_minor IS DISTINCT FROM OLD.amount_minor
      AND (NEW.amount_minor <= 0 OR NEW.amount_minor < NEW.total_paid_minor - NEW.total_refunded_minor)
    THEN
      RAISE EXCEPTION
        'platform.payment_obligations amount cannot go below what is paid'
        USING ERRCODE = '55000';
    END IF;
  END IF;

  IF NEW.archived_at IS DISTINCT FROM OLD.archived_at THEN
    IF OLD.archived_at IS NOT NULL
      OR NEW.archived_at IS NULL
      OR OLD.total_paid_minor <> 0
      OR OLD.total_refunded_minor <> 0
    THEN
      RAISE EXCEPTION
        'platform.payment_obligations archive is one-way and unpaid-only'
        USING ERRCODE = '55000';
    END IF;
  END IF;

  IF NEW.total_paid_minor = OLD.total_paid_minor
    AND NEW.total_refunded_minor = OLD.total_refunded_minor
    AND NEW.label IS NOT DISTINCT FROM OLD.label
    AND NEW.amount_minor IS NOT DISTINCT FROM OLD.amount_minor
    AND NEW.currency IS NOT DISTINCT FROM OLD.currency
    AND NEW.due_at IS NOT DISTINCT FROM OLD.due_at
    AND NEW.next_action IS NOT DISTINCT FROM OLD.next_action
    AND NEW.archived_at IS NOT DISTINCT FROM OLD.archived_at
  THEN
    RAISE EXCEPTION
      'Payment obligation update requires a totals or tranche-field change'
      USING ERRCODE = '55000';
  END IF;

  RETURN NEW;
END
$$;

-- ---------------------------------------------------------------------------
-- 4. Правка платежа: в конце подстроить строку договора. Подпись и права прежние. И архивный платёж не показывать студенту.
-- ---------------------------------------------------------------------------
DO $a504_patches$
DECLARE
  patch RECORD;
  original TEXT;
BEGIN
  FOR patch IN SELECT * FROM (VALUES
    (
      'platform.save_case_tranche_v1(uuid,uuid,uuid,uuid,bigint,text,date,text,boolean)'::TEXT,
      $was$  tranche_seq BIGINT;
$was$::TEXT,
      $new$  tranche_seq BIGINT;
  schedule_covered BOOLEAN;
$new$::TEXT
    ),
    (
      'platform.save_case_tranche_v1(uuid,uuid,uuid,uuid,bigint,text,date,text,boolean)'::TEXT,
      -- После замка дела и до записи строки.
      $was$  effective_due_at := CASE WHEN p_due_on IS NULL THEN NULL
$was$::TEXT,
      $new$  schedule_covered := platform_private.case_schedule_covers_cost(p_organization_id, p_student_case_id);

  effective_due_at := CASE WHEN p_due_on IS NULL THEN NULL
$new$::TEXT
    ),
    (
      'platform.save_case_tranche_v1(uuid,uuid,uuid,uuid,bigint,text,date,text,boolean)'::TEXT,
      $was$  result := replay_shape || jsonb_build_object('payment_obligation_id', created_id);
$was$::TEXT,
      $new$  PERFORM platform_private.rebalance_case_contract_row(p_organization_id, p_student_case_id, created_id,
    actor.profile_id, 'auth:' || actor.auth_user_id::TEXT, p_request_id, schedule_covered);

  result := replay_shape || jsonb_build_object('payment_obligation_id', created_id);
$new$::TEXT
    ),
    (
      'platform.student_portal_finance_v2()'::TEXT,
      $was$    AND obligation.student_case_id = student_case.id
  WHERE $was$::TEXT,
      $new$    AND obligation.student_case_id = student_case.id
    AND obligation.archived_at IS NULL
  WHERE $new$::TEXT
    )
  ) AS patches(signature, was, becomes)
  LOOP
    original := pg_catalog.pg_get_functiondef(patch.signature::REGPROCEDURE);
    IF length(original) - length(replace(original, patch.was, '')) <> length(patch.was) THEN
      RAISE EXCEPTION 'a504_anchor_drift: %', patch.signature USING ERRCODE = '55000';
    END IF;
    EXECUTE replace(original, patch.was, patch.becomes);
  END LOOP;
END
$a504_patches$;

-- ---------------------------------------------------------------------------
-- 5. Чтение для окна «Данные студента». Только тем, у кого в блоке «Оплата» can_write.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.staff_case_service_cost_v1(p_student_case_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  agreement JSONB := platform.staff_case_agreement_v1(p_student_case_id);
  org_id UUID := (agreement ->> 'organization_id')::UUID;
  lead_id_value UUID;
  revision_value BIGINT;
  cost_minor BIGINT;
  cost_currency TEXT;
BEGIN
  IF (agreement ->> 'can_write')::BOOLEAN IS NOT TRUE THEN
    RAISE EXCEPTION 'case_agreement_forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT c.canonical_lead_id INTO lead_id_value FROM platform.student_cases AS c
    WHERE c.organization_id = org_id AND c.id = p_student_case_id;
  SELECT s.revision, NULLIF(s.fields ->> 'service_cost_minor', '')::BIGINT, NULLIF(s.fields ->> 'service_cost_currency', '')
    INTO revision_value, cost_minor, cost_currency
    FROM platform_private.lead_sale_conditions AS s
    WHERE s.organization_id = org_id AND s.lead_id = lead_id_value;
  RETURN jsonb_build_object(
    'organization_id', org_id,
    'student_case_id', p_student_case_id,
    'available', lead_id_value IS NOT NULL,
    'cost_minor', cost_minor::TEXT,
    'currency', cost_currency,
    'revision', COALESCE(revision_value, 0)::TEXT,
    -- Оплачено за вычетом возвратов по каждой валюте живых платежей: ниже этого стоимость не ставится.
    'paid', COALESCE((SELECT jsonb_object_agg(t.currency, t.net::TEXT) FROM (
        SELECT o.currency, SUM(o.total_paid_minor - o.total_refunded_minor) AS net
        FROM platform.payment_obligations AS o
        WHERE o.organization_id = org_id AND o.student_case_id = p_student_case_id
          AND o.category = 'evo_service_fee' AND o.archived_at IS NULL AND o.total_paid_minor > 0
        GROUP BY o.currency) AS t), '{}'::JSONB));
END
$$;

-- ---------------------------------------------------------------------------
-- 6. Стоимость договора.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.save_case_service_cost_v1(
  p_organization_id UUID, p_request_id UUID, p_student_case_id UUID,
  p_expected_revision BIGINT, p_cost_minor BIGINT, p_currency TEXT
) RETURNS JSONB
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor RECORD;
  target_case platform.student_cases%ROWTYPE;
  old platform_private.lead_sale_conditions%ROWTYPE;
  new_currency TEXT := upper(btrim(p_currency));
  old_cost BIGINT;
  old_currency TEXT;
  normalized JSONB;
  replay_shape JSONB;
  replayed JSONB;
  result JSONB;
  new_revision BIGINT;
  schedule_covered BOOLEAN;
  fixed_reason CONSTANT TEXT := 'Договор и оплата: стоимость договора изменена';
BEGIN
  PERFORM platform_private.lock_p2e_request(p_request_id);
  SELECT a.* INTO actor FROM platform.current_actor_authority() a
    WHERE a.organization_id = p_organization_id AND a.platform_role IS DISTINCT FROM 'student';
  IF NOT FOUND OR p_student_case_id IS NULL
    OR NOT platform_private.case_money_can_write(p_organization_id, actor.membership_id, p_student_case_id)
  THEN
    RAISE EXCEPTION 'case_agreement_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_expected_revision IS NULL OR p_expected_revision < 0
    OR p_cost_minor IS NULL OR p_cost_minor NOT BETWEEN 0 AND 1000000000000
    OR new_currency IS NULL OR new_currency NOT IN ('USD', 'EUR', 'KGS')
  THEN
    RAISE EXCEPTION 'case_agreement_invalid' USING ERRCODE = '22023';
  END IF;

  replay_shape := jsonb_build_object(
    'organization_id', p_organization_id, 'student_case_id', p_student_case_id,
    'expected_revision', p_expected_revision, 'cost_minor', p_cost_minor, 'currency', new_currency);
  replayed := platform_private.replay_audit(
    p_request_id, 'case.cost.set', 'student_case', p_student_case_id, fixed_reason, replay_shape);
  IF replayed IS NOT NULL THEN RETURN replayed; END IF;

  SELECT * INTO target_case FROM platform.student_cases AS c
    WHERE c.organization_id = p_organization_id AND c.id = p_student_case_id
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'case_agreement_forbidden' USING ERRCODE = '42501';
  END IF;
  IF target_case.canonical_lead_id IS NULL THEN
    RAISE EXCEPTION 'case_service_cost_unavailable' USING ERRCODE = '22023';
  END IF;
  -- Тот же замок, что у команд «Условия продажи» лида (181, 473).
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'lead-sale-conditions:' || p_organization_id::TEXT || ':' || target_case.canonical_lead_id::TEXT, 0));
  SELECT * INTO old FROM platform_private.lead_sale_conditions AS s
    WHERE s.organization_id = p_organization_id AND s.lead_id = target_case.canonical_lead_id
    FOR UPDATE;
  IF COALESCE(old.revision, 0) <> p_expected_revision THEN
    RAISE EXCEPTION 'case_service_cost_stale' USING ERRCODE = 'PT409';
  END IF;
  old_cost := NULLIF(old.fields ->> 'service_cost_minor', '')::BIGINT;
  old_currency := NULLIF(old.fields ->> 'service_cost_currency', '');

  -- Валюта не меняется после оплаты. Пока стоимости не было, можно выбрать только валюту, в которой уже платили.
  IF new_currency IS DISTINCT FROM old_currency AND EXISTS (
      SELECT 1 FROM platform.payment_obligations AS o
      WHERE o.organization_id = p_organization_id AND o.student_case_id = p_student_case_id
        AND o.category = 'evo_service_fee' AND o.archived_at IS NULL AND o.total_paid_minor > 0)
    AND (old_currency IS NOT NULL OR NOT EXISTS (
      SELECT 1 FROM platform.payment_obligations AS o
      WHERE o.organization_id = p_organization_id AND o.student_case_id = p_student_case_id
        AND o.category = 'evo_service_fee' AND o.archived_at IS NULL AND o.total_paid_minor > 0
        AND o.currency = new_currency))
  THEN
    RAISE EXCEPTION 'case_service_cost_currency_locked' USING ERRCODE = '22023';
  END IF;
  IF p_cost_minor < (SELECT COALESCE(SUM(o.total_paid_minor - o.total_refunded_minor), 0)
      FROM platform.payment_obligations AS o
      WHERE o.organization_id = p_organization_id AND o.student_case_id = p_student_case_id
        AND o.category = 'evo_service_fee' AND o.archived_at IS NULL AND o.currency = new_currency)
  THEN
    RAISE EXCEPTION 'case_service_cost_below_paid' USING ERRCODE = '22023';
  END IF;

  -- До записи: стоимость ещё прежняя.
  schedule_covered := platform_private.case_schedule_covers_cost(p_organization_id, p_student_case_id);
  normalized := platform_private.lead_sale_condition_fields(COALESCE(old.fields, '{}'::JSONB) || jsonb_build_object(
    'service_cost_minor', p_cost_minor::TEXT, 'service_cost_currency', new_currency,
    'service_cost_raw', btrim(to_char(p_cost_minor / 100.0, 'FM9999999999990.00'))));
  IF old.lead_id IS NULL THEN
    INSERT INTO platform_private.lead_sale_conditions(lead_id, organization_id, fields, revision, updated_by_membership_id)
      VALUES (target_case.canonical_lead_id, p_organization_id, normalized, 1, actor.membership_id)
      RETURNING revision INTO new_revision;
  ELSE
    UPDATE platform_private.lead_sale_conditions AS s SET fields = normalized, revision = s.revision + 1,
      updated_by_membership_id = actor.membership_id, updated_at = statement_timestamp()
      WHERE s.organization_id = p_organization_id AND s.lead_id = target_case.canonical_lead_id
      RETURNING s.revision INTO new_revision;
  END IF;

  result := replay_shape || jsonb_build_object('revision', new_revision::TEXT,
    'previous_cost_minor', old_cost, 'previous_currency', old_currency);
  INSERT INTO platform.audit_events(
    organization_id, actor_kind, actor_profile_id, actor_principal, action,
    resource_type, resource_id, before_state, after_state, reason, request_id
  ) VALUES (
    p_organization_id, 'user', actor.profile_id, 'auth:' || actor.auth_user_id::TEXT, 'case.cost.set',
    'student_case', p_student_case_id, jsonb_build_object('cost_minor', old_cost, 'currency', old_currency),
    result, fixed_reason, p_request_id
  );
  PERFORM platform_private.rebalance_case_contract_row(p_organization_id, p_student_case_id, NULL,
    actor.profile_id, 'auth:' || actor.auth_user_id::TEXT, p_request_id, schedule_covered);
  RETURN result;
END
$$;

-- ---------------------------------------------------------------------------
-- 7. «Удалить» остаток: сумма строки = оплачено за вычетом возвратов. Не архив: оплата и чек остаются на месте.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.close_case_tranche_remainder_v1(
  p_organization_id UUID, p_request_id UUID, p_student_case_id UUID,
  p_payment_obligation_id UUID, p_expected_outstanding_minor BIGINT
) RETURNS JSONB
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor RECORD;
  target platform.payment_obligations%ROWTYPE;
  net_paid BIGINT;
  replay_shape JSONB;
  replayed JSONB;
  result JSONB;
  fixed_reason CONSTANT TEXT := 'Договор и оплата: остаток платежа убран';
BEGIN
  PERFORM platform_private.lock_p2e_request(p_request_id);
  SELECT a.* INTO actor FROM platform.current_actor_authority() a
    WHERE a.organization_id = p_organization_id AND a.platform_role IS DISTINCT FROM 'student';
  IF NOT FOUND OR p_student_case_id IS NULL
    OR NOT platform_private.case_money_can_write(p_organization_id, actor.membership_id, p_student_case_id)
  THEN
    RAISE EXCEPTION 'case_agreement_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_payment_obligation_id IS NULL OR p_expected_outstanding_minor IS NULL THEN
    RAISE EXCEPTION 'case_agreement_invalid' USING ERRCODE = '22023';
  END IF;

  replay_shape := jsonb_build_object(
    'organization_id', p_organization_id, 'student_case_id', p_student_case_id,
    'payment_obligation_id', p_payment_obligation_id, 'expected_outstanding_minor', p_expected_outstanding_minor);
  replayed := platform_private.replay_audit(
    p_request_id, 'case.tranche.close', 'payment_obligation', p_payment_obligation_id, fixed_reason, replay_shape);
  IF replayed IS NOT NULL THEN RETURN replayed; END IF;

  PERFORM 1 FROM platform.student_cases AS c
    WHERE c.organization_id = p_organization_id AND c.id = p_student_case_id
    FOR UPDATE;
  SELECT * INTO target FROM platform.payment_obligations AS o
    WHERE o.organization_id = p_organization_id AND o.id = p_payment_obligation_id
      AND o.student_case_id = p_student_case_id AND o.category = 'evo_service_fee'
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'case_agreement_forbidden' USING ERRCODE = '42501';
  END IF;
  IF target.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'case_agreement_invalid' USING ERRCODE = '22023';
  END IF;
  net_paid := target.total_paid_minor - target.total_refunded_minor;
  IF target.amount_minor <= net_paid THEN
    RAISE EXCEPTION 'case_agreement_nothing_outstanding' USING ERRCODE = '22023';
  END IF;
  -- Совсем неоплаченный платёж убирают архивом; у полностью возвращённого нулевой суммы быть не может.
  IF net_paid <= 0 THEN
    RAISE EXCEPTION 'case_agreement_no_net_paid' USING ERRCODE = '22023';
  END IF;
  IF target.amount_minor - net_paid <> p_expected_outstanding_minor THEN
    RAISE EXCEPTION 'case_agreement_stale' USING ERRCODE = 'PT409';
  END IF;

  UPDATE platform.payment_obligations SET amount_minor = net_paid, updated_at = statement_timestamp()
    WHERE organization_id = p_organization_id AND id = target.id;

  result := replay_shape || jsonb_build_object('amount_minor', net_paid,
    'previous_amount_minor', target.amount_minor, 'currency', target.currency);
  INSERT INTO platform.audit_events(
    organization_id, actor_kind, actor_profile_id, actor_principal, action,
    resource_type, resource_id, before_state, after_state, reason, request_id
  ) VALUES (
    p_organization_id, 'user', actor.profile_id, 'auth:' || actor.auth_user_id::TEXT, 'case.tranche.close',
    'payment_obligation', target.id, jsonb_build_object('amount_minor', target.amount_minor),
    result, fixed_reason, p_request_id
  );
  RETURN result;
END
$$;

-- ---------------------------------------------------------------------------
-- 8. Журнал платформы: три действия (объекты student_case и payment_obligation уже в списке).
-- ---------------------------------------------------------------------------
ALTER FUNCTION platform_private.p7a_safe_audit_actions()
  RENAME TO p7a_safe_audit_actions_pre_case_cost_in_money;
CREATE FUNCTION platform_private.p7a_safe_audit_actions()
RETURNS TEXT[]
LANGUAGE SQL
IMMUTABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT pg_catalog.array_agg(DISTINCT allowed.action ORDER BY allowed.action)
  FROM pg_catalog.unnest(
    platform_private.p7a_safe_audit_actions_pre_case_cost_in_money()
      || ARRAY[
    'case.cost.set',
    'case.tranche.close',
    'case.tranche.rebalance'
      ]::TEXT[]
  ) AS allowed(action)
$$;

REVOKE ALL ON FUNCTION
  platform_private.case_money_can_write(UUID, UUID, UUID),
  platform_private.case_schedule_covers_cost(UUID, UUID),
  platform_private.rebalance_case_contract_row(UUID, UUID, UUID, UUID, TEXT, UUID, BOOLEAN),
  platform_private.guard_payment_obligation_update(),
  platform_private.p7a_safe_audit_actions_pre_case_cost_in_money(),
  platform_private.p7a_safe_audit_actions()
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
REVOKE ALL ON FUNCTION
  platform.staff_case_service_cost_v1(UUID),
  platform.save_case_service_cost_v1(UUID, UUID, UUID, BIGINT, BIGINT, TEXT),
  platform.close_case_tranche_remainder_v1(UUID, UUID, UUID, UUID, BIGINT)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT EXECUTE ON FUNCTION
  platform.staff_case_service_cost_v1(UUID),
  platform.save_case_service_cost_v1(UUID, UUID, UUID, BIGINT, BIGINT, TEXT),
  platform.close_case_tranche_remainder_v1(UUID, UUID, UUID, UUID, BIGINT)
  TO authenticated;

DO $a504_verify$
DECLARE
  signature TEXT;
BEGIN
  FOREACH signature IN ARRAY ARRAY[
    'platform.staff_case_service_cost_v1(uuid)',
    'platform.save_case_service_cost_v1(uuid,uuid,uuid,bigint,bigint,text)',
    'platform.close_case_tranche_remainder_v1(uuid,uuid,uuid,uuid,bigint)'
  ] LOOP
    IF NOT has_function_privilege('authenticated', signature, 'EXECUTE')
      OR has_function_privilege('anon', signature, 'EXECUTE')
      OR (SELECT NOT p.prosecdef OR p.proconfig IS DISTINCT FROM ARRAY['search_path=""'] FROM pg_catalog.pg_proc p
        WHERE p.oid = signature::REGPROCEDURE)
    THEN
      RAISE EXCEPTION 'a504_not_applied: %', signature;
    END IF;
  END LOOP;
  IF has_function_privilege('authenticated',
      'platform_private.rebalance_case_contract_row(uuid,uuid,uuid,uuid,text,uuid,boolean)', 'EXECUTE')
    OR NOT has_function_privilege('authenticated',
      'platform.save_case_tranche_v1(uuid,uuid,uuid,uuid,bigint,text,date,text,boolean)', 'EXECUTE')
    OR strpos(pg_catalog.pg_get_functiondef(
      'platform.save_case_tranche_v1(uuid,uuid,uuid,uuid,bigint,text,date,text,boolean)'::REGPROCEDURE),
      'rebalance_case_contract_row') = 0
    OR strpos(pg_catalog.pg_get_functiondef('platform.student_portal_finance_v2()'::REGPROCEDURE),
      'obligation.archived_at IS NULL') = 0
    OR NOT ('case.tranche.close' = ANY (platform_private.p7a_safe_audit_actions()))
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger t
      WHERE t.tgname = 'payment_obligations_update_guard' AND t.tgrelid = 'platform.payment_obligations'::REGCLASS)
  THEN
    RAISE EXCEPTION 'a504_not_applied';
  END IF;
END
$a504_verify$;

NOTIFY pgrst, 'reload schema';
COMMIT;
