-- ============================================================
-- 505_platform_case_payment_restore.sql
--
-- «Деньги» → «Оплата»: «Удалить» на каждой строке, в том числе на оплаченной, и «Вернуть» из «Удалённых».
-- Владелец 29.12.2026: «Удалить» должно быть у каждой строки, и у куратора тоже; «в истории должен быть все
-- чтобы они могли вернуть».
--
-- Три вида удаления (platform.case_payment_removals.row_kind):
--   * unpaid_plan — неоплаченный платёж графика: архив строки (как в 189);
--   * remainder   — остаток частично оплаченного платежа: сумма строки = оплачено (как в 504);
--   * payment     — записанная оплата или возврат (platform.payment_events): платёж графика снова «Ожидается».
--
-- Где хранится удаление. Ничего не стирается. Журнал денег остаётся append-only: таблицы переименованы в
-- platform.payment_event_records и platform.payment_receipt_file_records, а под прежними именами стоят
-- представления без удалённых строк. Поэтому все нынешние и будущие чтения (карточка, «Долги», отчёты, портал,
-- приложение, ИИ, скачивание чека) ведут себя так, будто оплаты не было, без правки каждого из них. Итоги строки
-- (total_paid_minor, total_refunded_minor) меняются вместе с удалением и возвратом. Кому нужна история, читает
-- *_records. ВНИМАНИЕ будущим миграциям: колонку добавляют в *_records и пересоздают представление.
--
-- Отказы удаления (case_payment_delete_blocked, DETAIL): has_refund — у оплаты есть возврат, сначала удалить его;
-- resolved_stop_factor — этой оплатой снят финансовый стоп; active_stop_factor — на неоплаченном платеже висит
-- стоп, архив скрыл бы его; over_row_amount — без возврата оплачено стало бы больше суммы строки.
-- Отказы возврата (case_payment_restore_blocked, DETAIL = код blocked_reason в списке «Удалённых»).
--
-- «Удалить» и «Вернуть» строку договора не пересчитывают (rebalance 504 не вызывается). Архив, который делает сам
-- пересчёт 504, удалением человека не считается. Архивы до 505 записей здесь не имеют.
-- Данные не меняются. Forward-only. Повтор — a505_already_applied.
-- ============================================================

BEGIN;

DO $a505_guard$
BEGIN
  IF to_regclass('platform.case_payment_removals') IS NOT NULL THEN
    RAISE EXCEPTION 'a505_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform.close_case_tranche_remainder_v1(uuid,uuid,uuid,uuid,bigint)') IS NULL
    OR to_regprocedure('platform_private.case_money_can_write(uuid,uuid,uuid)') IS NULL
    OR to_regprocedure('private.staff_student_case_activity(uuid,integer,timestamp with time zone,uuid)') IS NULL
    OR to_regprocedure('platform_private.p7a_safe_audit_actions_pre_case_payment_restore()') IS NOT NULL
    OR to_regclass('platform.payment_event_records') IS NOT NULL
    OR to_regclass('platform.payment_receipt_file_records') IS NOT NULL
    OR (SELECT c.relkind FROM pg_catalog.pg_class c WHERE c.oid = 'platform.payment_events'::REGCLASS) <> 'r'
    OR (SELECT c.relkind FROM pg_catalog.pg_class c WHERE c.oid = 'platform.payment_receipt_files'::REGCLASS) <> 'r'
  THEN
    RAISE EXCEPTION 'a505_anchor_drift: the objects this migration builds on are not the expected ones' USING ERRCODE = '55000';
  END IF;
END
$a505_guard$;

-- ---------------------------------------------------------------------------
-- 1. «Удалённые»: что убрал человек, когда и что вернули.
-- ---------------------------------------------------------------------------
CREATE TABLE platform.case_payment_removals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL,
  student_case_id UUID NOT NULL,
  row_kind TEXT NOT NULL CHECK (row_kind IN ('unpaid_plan', 'remainder', 'payment')),
  payment_obligation_id UUID NOT NULL,
  payment_event_id UUID,
  -- Что увидел человек: вся сумма платежа, открытый остаток или сумма оплаты.
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  -- Сумма строки до удаления остатка (только remainder).
  previous_amount_minor BIGINT,
  currency TEXT NOT NULL,
  label TEXT NOT NULL,
  date_on DATE,
  deleted_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
  deleted_by_membership_id UUID NOT NULL,
  delete_request_id UUID NOT NULL,
  restored_at TIMESTAMPTZ,
  restored_by_membership_id UUID,
  restored_xact XID8,
  restore_request_id UUID,
  CONSTRAINT case_payment_removals_shape CHECK (
    (row_kind = 'payment') = (payment_event_id IS NOT NULL)
    AND (row_kind = 'remainder') = (previous_amount_minor IS NOT NULL)
    AND (restored_at IS NULL) = (restored_by_membership_id IS NULL)
  ),
  CONSTRAINT case_payment_removals_obligation_fkey FOREIGN KEY (organization_id, payment_obligation_id, student_case_id)
    REFERENCES platform.payment_obligations(organization_id, id, student_case_id) ON DELETE RESTRICT,
  CONSTRAINT case_payment_removals_event_fkey
    FOREIGN KEY (organization_id, payment_event_id, student_case_id, payment_obligation_id)
    REFERENCES platform.payment_events(organization_id, id, student_case_id, payment_obligation_id) ON DELETE RESTRICT,
  CONSTRAINT case_payment_removals_deleted_by_fkey FOREIGN KEY (organization_id, deleted_by_membership_id)
    REFERENCES platform.organization_memberships(organization_id, id) ON DELETE RESTRICT,
  CONSTRAINT case_payment_removals_restored_by_fkey FOREIGN KEY (organization_id, restored_by_membership_id)
    REFERENCES platform.organization_memberships(organization_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX case_payment_removals_live_event ON platform.case_payment_removals (payment_event_id)
  WHERE restored_at IS NULL AND row_kind = 'payment';
CREATE UNIQUE INDEX case_payment_removals_live_plan ON platform.case_payment_removals (payment_obligation_id)
  WHERE restored_at IS NULL AND row_kind = 'unpaid_plan';
CREATE INDEX case_payment_removals_case ON platform.case_payment_removals (organization_id, student_case_id, deleted_at DESC);
CREATE INDEX case_payment_removals_obligation ON platform.case_payment_removals (payment_obligation_id);

ALTER TABLE platform.case_payment_removals ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform.case_payment_removals FORCE ROW LEVEL SECURITY;
-- То же правило чтения, что у самих платежей (043): иначе удалённая оплата снова стала бы видна.
CREATE POLICY case_payment_removals_full_read ON platform.case_payment_removals
  FOR SELECT TO authenticated
  USING (private.platform_staff_can_access(organization_id, 'finance.read.full'::TEXT, 'student_case'::TEXT, student_case_id));
REVOKE ALL ON platform.case_payment_removals FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT SELECT ON platform.case_payment_removals TO authenticated;

-- Запись об удалении не переписывается и не стирается: её можно только один раз отметить возвращённой.
CREATE FUNCTION platform_private.guard_case_payment_removal()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'platform.case_payment_removals is append-only' USING ERRCODE = '55000';
  END IF;
  IF OLD.restored_at IS NOT NULL OR NEW.restored_at IS NULL
    OR (to_jsonb(NEW) - ARRAY['restored_at', 'restored_by_membership_id', 'restored_xact', 'restore_request_id'])
      IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['restored_at', 'restored_by_membership_id', 'restored_xact', 'restore_request_id'])
  THEN
    RAISE EXCEPTION 'platform.case_payment_removals is append-only' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER case_payment_removals_guard BEFORE UPDATE OR DELETE ON platform.case_payment_removals
  FOR EACH ROW EXECUTE FUNCTION platform_private.guard_case_payment_removal();
CREATE TRIGGER case_payment_removals_no_truncate BEFORE TRUNCATE ON platform.case_payment_removals
  FOR EACH STATEMENT EXECUTE FUNCTION platform_private.block_append_only_mutation();

-- ---------------------------------------------------------------------------
-- 2. Прежние имена — без удалённых строк. Сами таблицы, их триггеры, ключи и политики не меняются.
--    security_invoker: прямое чтение идёт под политиками читающего; внутри SECURITY DEFINER всё как раньше.
-- ---------------------------------------------------------------------------
ALTER TABLE platform.payment_events RENAME TO payment_event_records;
CREATE VIEW platform.payment_events WITH (security_invoker = true) AS
  SELECT event.* FROM platform.payment_event_records AS event
  WHERE NOT EXISTS (
    SELECT 1 FROM platform.case_payment_removals AS removal
    WHERE removal.payment_event_id = event.id AND removal.row_kind = 'payment' AND removal.restored_at IS NULL);
REVOKE ALL ON platform.payment_events FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT SELECT ON platform.payment_events TO authenticated;

ALTER TABLE platform.payment_receipt_files RENAME TO payment_receipt_file_records;
CREATE VIEW platform.payment_receipt_files WITH (security_invoker = true) AS
  SELECT receipt.* FROM platform.payment_receipt_file_records AS receipt
  WHERE NOT EXISTS (
    SELECT 1 FROM platform.case_payment_removals AS removal
    WHERE removal.payment_event_id = receipt.payment_event_id AND removal.row_kind = 'payment' AND removal.restored_at IS NULL);
REVOKE ALL ON platform.payment_receipt_files FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;

-- ---------------------------------------------------------------------------
-- 3. Архивная строка заморожена; из архива выходит только через «Вернуть». Остальное — как в 504.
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

  IF OLD.archived_at IS NOT NULL THEN
    IF NEW.archived_at IS NOT NULL
      OR (to_jsonb(NEW) - ARRAY['archived_at', 'updated_at']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['archived_at', 'updated_at'])
      OR NOT EXISTS (
        SELECT 1 FROM platform.case_payment_removals AS removal
        WHERE removal.payment_obligation_id = OLD.id AND removal.row_kind = 'unpaid_plan'
          -- та же команда «Вернуть»: та же транзакция и тот же запрос.
          AND removal.restored_xact = pg_current_xact_id() AND removal.restored_at = statement_timestamp())
    THEN
      RAISE EXCEPTION
        'platform.payment_obligations archive is one-way and unpaid-only'
        USING ERRCODE = '55000';
    END IF;
  ELSIF NEW.archived_at IS NOT NULL AND (OLD.total_paid_minor <> 0 OR OLD.total_refunded_minor <> 0) THEN
    RAISE EXCEPTION
      'platform.payment_obligations archive is one-way and unpaid-only'
      USING ERRCODE = '55000';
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
-- 4. Запись об удалении. Общая для новой команды и для прежних «архивировать» (189) и «убрать остаток» (504).
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.record_case_payment_removal(
  p_organization_id UUID, p_payment_obligation_id UUID, p_row_kind TEXT, p_payment_event_id UUID,
  p_amount_minor BIGINT, p_previous_amount_minor BIGINT, p_membership_id UUID, p_request_id UUID
) RETURNS UUID
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  created_id UUID := gen_random_uuid();
BEGIN
  INSERT INTO platform.case_payment_removals(
    id, organization_id, student_case_id, row_kind, payment_obligation_id, payment_event_id,
    amount_minor, previous_amount_minor, currency, label, date_on, deleted_by_membership_id, delete_request_id
  )
  SELECT created_id, o.organization_id, o.student_case_id, p_row_kind, o.id, p_payment_event_id,
    p_amount_minor, p_previous_amount_minor, o.currency, o.label,
    (COALESCE(e.occurred_at, o.due_at) AT TIME ZONE 'Asia/Bishkek')::DATE, p_membership_id, p_request_id
  FROM platform.payment_obligations AS o
  LEFT JOIN platform.payment_event_records AS e
    ON e.organization_id = o.organization_id AND e.id = p_payment_event_id
  WHERE o.organization_id = p_organization_id AND o.id = p_payment_obligation_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'case_agreement_invalid' USING ERRCODE = '22023';
  END IF;
  RETURN created_id;
END
$$;

-- Почему запись нельзя вернуть сейчас; NULL — можно.
CREATE FUNCTION platform_private.case_payment_restore_blocker(p_removal_id UUID)
RETURNS TEXT LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  removal platform.case_payment_removals%ROWTYPE;
  obligation platform.payment_obligations%ROWTYPE;
  event platform.payment_event_records%ROWTYPE;
  referenced platform.payment_event_records%ROWTYPE;
  net_paid BIGINT;
BEGIN
  SELECT * INTO removal FROM platform.case_payment_removals AS r WHERE r.id = p_removal_id;
  SELECT * INTO obligation FROM platform.payment_obligations AS o
    WHERE o.organization_id = removal.organization_id AND o.id = removal.payment_obligation_id;
  net_paid := obligation.total_paid_minor - obligation.total_refunded_minor;

  IF removal.row_kind = 'unpaid_plan' THEN
    RETURN CASE WHEN obligation.archived_at IS NULL THEN 'row_changed' END;
  END IF;
  IF obligation.archived_at IS NOT NULL THEN RETURN 'row_deleted'; END IF;
  IF removal.row_kind = 'remainder' THEN
    -- Только пока сумма строки та, что осталась после удаления остатка.
    IF obligation.amount_minor <> removal.previous_amount_minor - removal.amount_minor THEN RETURN 'row_changed'; END IF;
    RETURN CASE WHEN removal.previous_amount_minor < net_paid THEN 'over_row_amount' END;
  END IF;

  IF obligation.currency <> removal.currency THEN RETURN 'currency_changed'; END IF;
  SELECT * INTO event FROM platform.payment_event_records AS e
    WHERE e.organization_id = removal.organization_id AND e.id = removal.payment_event_id;
  IF event.event_type = 'payment' THEN
    RETURN CASE WHEN net_paid + event.amount_minor > obligation.amount_minor THEN 'over_row_amount' END;
  END IF;
  -- Возврат: его оплата должна быть на месте, и возвращено не больше, чем ею внесено.
  SELECT * INTO referenced FROM platform.payment_events AS e
    WHERE e.organization_id = removal.organization_id AND e.id = event.referenced_payment_event_id;
  IF referenced.id IS NULL THEN RETURN 'payment_deleted'; END IF;
  IF obligation.total_refunded_minor + event.amount_minor > obligation.total_paid_minor
    OR (SELECT COALESCE(SUM(r.amount_minor), 0) FROM platform.payment_events AS r
      WHERE r.organization_id = removal.organization_id AND r.referenced_payment_event_id = referenced.id
        AND r.event_type = 'refund') + event.amount_minor > referenced.amount_minor
  THEN RETURN 'refund_exceeds_payment'; END IF;
  RETURN NULL;
END
$$;

-- ---------------------------------------------------------------------------
-- 5. «Удалить».
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.delete_case_payment_row_v1(
  p_organization_id UUID, p_request_id UUID, p_student_case_id UUID,
  p_row_kind TEXT, p_row_id UUID, p_expected_amount_minor BIGINT
) RETURNS JSONB
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor RECORD;
  obligation_id UUID;
  target platform.payment_obligations%ROWTYPE;
  changed platform.payment_obligations%ROWTYPE;
  event platform.payment_events%ROWTYPE;
  resource_type_value TEXT;
  detail_kind TEXT;
  net_paid BIGINT;
  next_paid BIGINT;
  next_refunded BIGINT;
  removal_id_value UUID;
  replay_shape JSONB;
  replayed JSONB;
  result JSONB;
  fixed_reason CONSTANT TEXT := 'Договор и оплата: строка убрана в «Удалённые»';
BEGIN
  PERFORM platform_private.lock_p2e_request(p_request_id);
  SELECT a.* INTO actor FROM platform.current_actor_authority() a
    WHERE a.organization_id = p_organization_id AND a.platform_role IS DISTINCT FROM 'student';
  IF NOT FOUND OR p_student_case_id IS NULL
    OR NOT platform_private.case_money_can_write(p_organization_id, actor.membership_id, p_student_case_id)
  THEN
    RAISE EXCEPTION 'case_agreement_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_row_kind IS NULL OR p_row_kind NOT IN ('unpaid_plan', 'remainder', 'payment')
    OR p_row_id IS NULL OR p_expected_amount_minor IS NULL
  THEN
    RAISE EXCEPTION 'case_agreement_invalid' USING ERRCODE = '22023';
  END IF;
  resource_type_value := CASE WHEN p_row_kind = 'payment' THEN 'payment_event' ELSE 'payment_obligation' END;

  replay_shape := jsonb_build_object(
    'organization_id', p_organization_id, 'student_case_id', p_student_case_id,
    'row_kind', p_row_kind, 'row_id', p_row_id, 'expected_amount_minor', p_expected_amount_minor);
  replayed := platform_private.replay_audit(
    p_request_id, 'case.payment.row.delete', resource_type_value, p_row_id, fixed_reason, replay_shape);
  IF replayed IS NOT NULL THEN
    RETURN jsonb_build_object('removal_id', replayed -> 'removal_id', 'row_kind', p_row_kind, 'row_id', p_row_id,
      'amount_minor', replayed -> 'amount_minor');
  END IF;

  -- Порядок замков как у оплаты: дело, потом обязательство. Строка перечитывается уже под замком.
  PERFORM 1 FROM platform.student_cases AS c
    WHERE c.organization_id = p_organization_id AND c.id = p_student_case_id
    FOR UPDATE;
  IF p_row_kind = 'payment' THEN
    SELECT e.payment_obligation_id INTO obligation_id FROM platform.payment_event_records AS e
      WHERE e.organization_id = p_organization_id AND e.id = p_row_id AND e.student_case_id = p_student_case_id;
  ELSE
    obligation_id := p_row_id;
  END IF;
  SELECT * INTO target FROM platform.payment_obligations AS o
    WHERE o.organization_id = p_organization_id AND o.id = obligation_id
      AND o.student_case_id = p_student_case_id AND o.category = 'evo_service_fee'
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'case_agreement_forbidden' USING ERRCODE = '42501';
  END IF;
  IF target.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'case_payment_row_changed' USING ERRCODE = 'PT409';
  END IF;
  net_paid := target.total_paid_minor - target.total_refunded_minor;

  IF p_row_kind = 'unpaid_plan' THEN
    IF target.total_paid_minor <> 0 OR target.total_refunded_minor <> 0 OR target.amount_minor <> p_expected_amount_minor THEN
      RAISE EXCEPTION 'case_payment_row_changed' USING ERRCODE = 'PT409';
    END IF;
    IF EXISTS (SELECT 1 FROM platform.stop_factors AS s
      WHERE s.organization_id = p_organization_id AND s.payment_obligation_id = target.id AND s.status = 'active')
    THEN
      RAISE EXCEPTION 'case_payment_delete_blocked' USING ERRCODE = '22023', DETAIL = 'active_stop_factor';
    END IF;
    detail_kind := 'unpaid_plan';
    removal_id_value := platform_private.record_case_payment_removal(p_organization_id, target.id, 'unpaid_plan', NULL,
      target.amount_minor, NULL, actor.membership_id, p_request_id);
    UPDATE platform.payment_obligations SET archived_at = statement_timestamp()
      WHERE organization_id = p_organization_id AND id = target.id
      RETURNING * INTO changed;
  ELSIF p_row_kind = 'remainder' THEN
    IF net_paid <= 0 OR target.amount_minor - net_paid <= 0 OR target.amount_minor - net_paid <> p_expected_amount_minor THEN
      RAISE EXCEPTION 'case_payment_row_changed' USING ERRCODE = 'PT409';
    END IF;
    detail_kind := 'remainder';
    removal_id_value := platform_private.record_case_payment_removal(p_organization_id, target.id, 'remainder', NULL,
      p_expected_amount_minor, target.amount_minor, actor.membership_id, p_request_id);
    UPDATE platform.payment_obligations SET amount_minor = net_paid, updated_at = statement_timestamp()
      WHERE organization_id = p_organization_id AND id = target.id
      RETURNING * INTO changed;
  ELSE
    -- Уже удалённую оплату представление не отдаёт.
    SELECT * INTO event FROM platform.payment_events AS e
      WHERE e.organization_id = p_organization_id AND e.id = p_row_id AND e.payment_obligation_id = target.id;
    IF NOT FOUND OR event.amount_minor <> p_expected_amount_minor THEN
      RAISE EXCEPTION 'case_payment_row_changed' USING ERRCODE = 'PT409';
    END IF;
    IF EXISTS (SELECT 1 FROM platform.payment_events AS r
      WHERE r.organization_id = p_organization_id AND r.referenced_payment_event_id = event.id)
    THEN
      RAISE EXCEPTION 'case_payment_delete_blocked' USING ERRCODE = '22023', DETAIL = 'has_refund';
    END IF;
    IF EXISTS (SELECT 1 FROM platform.stop_factors AS s
      WHERE s.organization_id = p_organization_id AND s.resolution_payment_event_id = event.id)
    THEN
      RAISE EXCEPTION 'case_payment_delete_blocked' USING ERRCODE = '22023', DETAIL = 'resolved_stop_factor';
    END IF;
    next_paid := target.total_paid_minor - CASE WHEN event.event_type = 'payment' THEN event.amount_minor ELSE 0 END;
    next_refunded := target.total_refunded_minor - CASE WHEN event.event_type = 'refund' THEN event.amount_minor ELSE 0 END;
    IF next_paid - next_refunded > target.amount_minor THEN
      RAISE EXCEPTION 'case_payment_delete_blocked' USING ERRCODE = '22023', DETAIL = 'over_row_amount';
    END IF;
    detail_kind := event.event_type::TEXT;
    removal_id_value := platform_private.record_case_payment_removal(p_organization_id, target.id, 'payment', event.id,
      event.amount_minor, NULL, actor.membership_id, p_request_id);
    UPDATE platform.payment_obligations
      SET total_paid_minor = next_paid, total_refunded_minor = next_refunded
      WHERE organization_id = p_organization_id AND id = target.id
      RETURNING * INTO changed;
  END IF;

  result := replay_shape || jsonb_build_object(
    'removal_id', removal_id_value, 'payment_obligation_id', target.id, 'amount_minor', p_expected_amount_minor::TEXT,
    'currency', target.currency, 'detail_kind', detail_kind, 'label', target.label,
    'row_amount_minor', changed.amount_minor, 'total_paid_minor', changed.total_paid_minor,
    'total_refunded_minor', changed.total_refunded_minor, 'archived', changed.archived_at IS NOT NULL);
  INSERT INTO platform.audit_events(
    organization_id, actor_kind, actor_profile_id, actor_membership_id, actor_principal, action,
    resource_type, resource_id, before_state, after_state, reason, request_id
  ) VALUES (
    p_organization_id, 'user', actor.profile_id, actor.membership_id, 'auth:' || actor.auth_user_id::TEXT,
    'case.payment.row.delete', resource_type_value, p_row_id,
    jsonb_build_object('row_amount_minor', target.amount_minor, 'total_paid_minor', target.total_paid_minor,
      'total_refunded_minor', target.total_refunded_minor, 'archived', FALSE),
    result, fixed_reason, p_request_id
  );
  RETURN jsonb_build_object('removal_id', removal_id_value, 'row_kind', p_row_kind, 'row_id', p_row_id,
    'amount_minor', p_expected_amount_minor::TEXT);
END
$$;

-- ---------------------------------------------------------------------------
-- 6. «Вернуть»: ровно прежнее состояние, без пересчёта строки договора.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.restore_case_payment_row_v1(
  p_organization_id UUID, p_request_id UUID, p_student_case_id UUID, p_removal_id UUID
) RETURNS JSONB
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor RECORD;
  removal platform.case_payment_removals%ROWTYPE;
  target platform.payment_obligations%ROWTYPE;
  changed platform.payment_obligations%ROWTYPE;
  event platform.payment_event_records%ROWTYPE;
  resource_type_value TEXT;
  row_id_value UUID;
  blocker TEXT;
  replay_shape JSONB;
  replayed JSONB;
  result JSONB;
  fixed_reason CONSTANT TEXT := 'Договор и оплата: строка возвращена из «Удалённых»';
BEGIN
  PERFORM platform_private.lock_p2e_request(p_request_id);
  SELECT a.* INTO actor FROM platform.current_actor_authority() a
    WHERE a.organization_id = p_organization_id AND a.platform_role IS DISTINCT FROM 'student';
  IF NOT FOUND OR p_student_case_id IS NULL
    OR NOT platform_private.case_money_can_write(p_organization_id, actor.membership_id, p_student_case_id)
  THEN
    RAISE EXCEPTION 'case_agreement_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_removal_id IS NULL THEN
    RAISE EXCEPTION 'case_agreement_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO removal FROM platform.case_payment_removals AS r
    WHERE r.organization_id = p_organization_id AND r.id = p_removal_id AND r.student_case_id = p_student_case_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'case_agreement_forbidden' USING ERRCODE = '42501';
  END IF;
  resource_type_value := CASE WHEN removal.row_kind = 'payment' THEN 'payment_event' ELSE 'payment_obligation' END;
  row_id_value := COALESCE(removal.payment_event_id, removal.payment_obligation_id);

  replay_shape := jsonb_build_object(
    'organization_id', p_organization_id, 'student_case_id', p_student_case_id, 'removal_id', p_removal_id);
  replayed := platform_private.replay_audit(
    p_request_id, 'case.payment.row.restore', resource_type_value, row_id_value, fixed_reason, replay_shape);
  IF replayed IS NOT NULL THEN
    RETURN jsonb_build_object('removal_id', p_removal_id, 'row_kind', removal.row_kind, 'row_id', row_id_value,
      'amount_minor', removal.amount_minor::TEXT);
  END IF;

  PERFORM 1 FROM platform.student_cases AS c
    WHERE c.organization_id = p_organization_id AND c.id = p_student_case_id
    FOR UPDATE;
  SELECT * INTO target FROM platform.payment_obligations AS o
    WHERE o.organization_id = p_organization_id AND o.id = removal.payment_obligation_id
    FOR UPDATE;
  SELECT * INTO removal FROM platform.case_payment_removals AS r WHERE r.id = p_removal_id FOR UPDATE;
  IF removal.restored_at IS NOT NULL THEN
    RAISE EXCEPTION 'case_payment_row_changed' USING ERRCODE = 'PT409';
  END IF;
  blocker := platform_private.case_payment_restore_blocker(p_removal_id);
  IF blocker IS NOT NULL THEN
    RAISE EXCEPTION 'case_payment_restore_blocked' USING ERRCODE = '22023', DETAIL = blocker;
  END IF;

  UPDATE platform.case_payment_removals SET restored_at = statement_timestamp(),
    restored_by_membership_id = actor.membership_id, restored_xact = pg_current_xact_id(), restore_request_id = p_request_id
    WHERE id = p_removal_id;
  IF removal.row_kind = 'unpaid_plan' THEN
    UPDATE platform.payment_obligations SET archived_at = NULL
      WHERE organization_id = p_organization_id AND id = target.id
      RETURNING * INTO changed;
  ELSIF removal.row_kind = 'remainder' THEN
    UPDATE platform.payment_obligations SET amount_minor = removal.previous_amount_minor, updated_at = statement_timestamp()
      WHERE organization_id = p_organization_id AND id = target.id
      RETURNING * INTO changed;
  ELSE
    SELECT * INTO event FROM platform.payment_event_records AS e
      WHERE e.organization_id = p_organization_id AND e.id = removal.payment_event_id;
    UPDATE platform.payment_obligations SET
      total_paid_minor = total_paid_minor + CASE WHEN event.event_type = 'payment' THEN event.amount_minor ELSE 0 END,
      total_refunded_minor = total_refunded_minor + CASE WHEN event.event_type = 'refund' THEN event.amount_minor ELSE 0 END
      WHERE organization_id = p_organization_id AND id = target.id
      RETURNING * INTO changed;
  END IF;

  result := replay_shape || jsonb_build_object(
    'row_kind', removal.row_kind, 'row_id', row_id_value, 'payment_obligation_id', target.id,
    'amount_minor', removal.amount_minor::TEXT, 'currency', removal.currency,
    'detail_kind', CASE WHEN removal.row_kind = 'payment' THEN event.event_type::TEXT ELSE removal.row_kind END,
    'label', removal.label, 'row_amount_minor', changed.amount_minor, 'total_paid_minor', changed.total_paid_minor,
    'total_refunded_minor', changed.total_refunded_minor, 'archived', changed.archived_at IS NOT NULL);
  INSERT INTO platform.audit_events(
    organization_id, actor_kind, actor_profile_id, actor_membership_id, actor_principal, action,
    resource_type, resource_id, before_state, after_state, reason, request_id
  ) VALUES (
    p_organization_id, 'user', actor.profile_id, actor.membership_id, 'auth:' || actor.auth_user_id::TEXT,
    'case.payment.row.restore', resource_type_value, row_id_value,
    jsonb_build_object('row_amount_minor', target.amount_minor, 'total_paid_minor', target.total_paid_minor,
      'total_refunded_minor', target.total_refunded_minor, 'archived', target.archived_at IS NOT NULL),
    result, fixed_reason, p_request_id
  );
  RETURN jsonb_build_object('removal_id', p_removal_id, 'row_kind', removal.row_kind, 'row_id', row_id_value,
    'amount_minor', removal.amount_minor::TEXT);
END
$$;

-- ---------------------------------------------------------------------------
-- 7. Список «Удалённых». Читает тот же, кто читает блок «Оплата» (staff_case_agreement_v1).
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.staff_case_payment_removals_v1(p_student_case_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  agreement JSONB := platform.staff_case_agreement_v1(p_student_case_id);
  org_id UUID := (agreement ->> 'organization_id')::UUID;
  can_write_value BOOLEAN := COALESCE((agreement ->> 'can_write')::BOOLEAN, FALSE);
  items JSONB;
BEGIN
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'removal_id', r.id, 'row_kind', r.row_kind, 'label', r.label, 'amount_minor', r.amount_minor::TEXT,
    -- Оплата или возврат: у платежа из графика и остатка записи денег нет.
    'event_type', (SELECT e.event_type FROM platform.payment_event_records AS e
      WHERE e.organization_id = r.organization_id AND e.id = r.payment_event_id),
    'currency', r.currency, 'date_on', r.date_on, 'deleted_at', r.deleted_at,
    'deleted_by_display_name', identity.display_name,
    'receipt_count', (SELECT count(*) FROM platform.payment_receipt_file_records AS f
      WHERE f.organization_id = r.organization_id AND f.payment_event_id = r.payment_event_id),
    'can_restore', can_write_value AND blocked.reason IS NULL,
    'blocked_reason', CASE WHEN can_write_value THEN blocked.reason END
  ) ORDER BY r.deleted_at DESC, r.id DESC), '[]'::JSONB) INTO items
  FROM platform.case_payment_removals AS r
  CROSS JOIN LATERAL (SELECT platform_private.case_payment_restore_blocker(r.id) AS reason) AS blocked
  LEFT JOIN LATERAL platform_private.staff_membership_identity(org_id, r.deleted_by_membership_id) AS identity ON TRUE
  WHERE r.organization_id = org_id AND r.student_case_id = p_student_case_id AND r.restored_at IS NULL;
  RETURN jsonb_build_object('organization_id', org_id, 'student_case_id', p_student_case_id,
    'can_write', can_write_value, 'removals', items);
END
$$;

-- ---------------------------------------------------------------------------
-- 8. Точечные правки прежних функций по фрагменту: якорь обязан встретиться ровно один раз.
--    Прежние «архивировать» и «убрать остаток» тоже пишут в «Удалённые»; чтения обязательств не показывают архив;
--    «История» дела читает все оплаты, в том числе удалённые.
-- ---------------------------------------------------------------------------
DO $a505_patches$
DECLARE
  patch RECORD;
  original TEXT;
BEGIN
  FOR patch IN SELECT * FROM (VALUES
    (
      'platform.save_case_tranche_v1(uuid,uuid,uuid,uuid,bigint,text,date,text,boolean)'::TEXT,
      $was$        AND archived_at IS NULL;
    ELSE
$was$::TEXT,
      $new$        AND archived_at IS NULL;
      IF FOUND THEN
        PERFORM platform_private.record_case_payment_removal(p_organization_id, existing.id, 'unpaid_plan', NULL,
          existing.amount_minor, NULL, actor.membership_id, p_request_id);
      END IF;
    ELSE
$new$::TEXT
    ),
    (
      'platform.close_case_tranche_remainder_v1(uuid,uuid,uuid,uuid,bigint)',
      $was$  result := replay_shape || jsonb_build_object('amount_minor', net_paid,
$was$,
      $new$  PERFORM platform_private.record_case_payment_removal(p_organization_id, target.id, 'remainder', NULL,
    target.amount_minor - net_paid, target.amount_minor, actor.membership_id, p_request_id);

  result := replay_shape || jsonb_build_object('amount_minor', net_paid,
$new$
    ),
    (
      'platform.case_finance_summaries()',
      $was$  WHERE profile.auth_user_id = (SELECT auth.uid()) AND $was$,
      $new$  WHERE obligation.archived_at IS NULL AND profile.auth_user_id = (SELECT auth.uid()) AND $new$
    ),
    (
      'platform.staff_case_finance(uuid)',
      $was$  WHERE obligation.student_case_id = p_student_case_id
    AND ($was$,
      $new$  WHERE obligation.student_case_id = p_student_case_id
    AND obligation.archived_at IS NULL
    AND ($new$
    ),
    (
      'platform.staff_case_finance_control(uuid,integer)',
      $was$  WHERE obligation.organization_id = target_organization_id
    AND obligation.student_case_id = p_student_case_id;$was$,
      $new$  WHERE obligation.organization_id = target_organization_id
    AND obligation.student_case_id = p_student_case_id
    AND obligation.archived_at IS NULL;$new$
    ),
    (
      'platform.staff_finance_entry_workspace(uuid)',
      $was$    INTO obligations FROM platform.payment_obligations o WHERE o.student_case_id=p_student_case_id $was$,
      $new$    INTO obligations FROM platform.payment_obligations o WHERE o.archived_at IS NULL AND o.student_case_id=p_student_case_id $new$
    ),
    (
      'platform.staff_student_case_page(integer,timestamp with time zone,uuid,platform.student_case_state,text,uuid,text,uuid,text)',
      $was$        AND obligation.student_case_id = page.student_case_id
        AND obligation.due_at < statement_timestamp()$was$,
      $new$        AND obligation.student_case_id = page.student_case_id
        AND obligation.archived_at IS NULL
        AND obligation.due_at < statement_timestamp()$new$
    ),
    (
      'platform.student_portal_finance()',
      $was$  WHERE private.platform_can_read_student_portal_case($was$,
      $new$  WHERE obligation.archived_at IS NULL AND private.platform_can_read_student_portal_case($new$
    ),
    -- Уведомление «платёж просрочен»: не по архивной строке и не по строке, где сотрудник после срока убрал оплату
    -- и не вернул её (владелец: студент нового уведомления из-за удаления не получает).
    (
      'platform.process_student_portal_overdue_notifications_v1(uuid,text)',
      $was$    WHERE (
      obligation.due_at < clock_value
      AND obligation.amount_minor - obligation.total_paid_minor
        + obligation.total_refunded_minor > 0
      AND COALESCE(state.is_overdue, FALSE) = FALSE
    ) OR (
      state.is_overdue
$was$,
      $new$    WHERE (
      obligation.archived_at IS NULL
      AND obligation.due_at < clock_value
      AND obligation.amount_minor - obligation.total_paid_minor
        + obligation.total_refunded_minor > 0
      AND COALESCE(state.is_overdue, FALSE) = FALSE
      AND NOT EXISTS (SELECT 1 FROM platform.case_payment_removals AS removal
        WHERE removal.payment_obligation_id = obligation.id AND removal.row_kind = 'payment'
          AND removal.restored_at IS NULL AND removal.deleted_at >= obligation.due_at)
    ) OR (
      obligation.archived_at IS NULL
      AND state.is_overdue
$new$
    ),
    -- Досье ИИ: удалённый человеком платёж не считается даже «архивным».
    (
      'platform_private.ai_agent_case_dossier_build(uuid,uuid,integer)',
      $was$count(*) FILTER (WHERE o.archived_at IS NOT NULL)$was$,
      $new$count(*) FILTER (WHERE o.archived_at IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM platform.case_payment_removals AS removal
      WHERE removal.payment_obligation_id = o.id AND removal.row_kind = 'unpaid_plan' AND removal.restored_at IS NULL))$new$
    ),
    (
      'private.staff_student_case_activity(uuid,integer,timestamp with time zone,uuid)',
      $was$      SELECT 'money', payment.id FROM platform.payment_events AS payment
      WHERE event.resource_type = 'payment_event' AND event.resource_id = payment.id
        AND payment.organization_id = actor.organization_id AND payment.student_case_id = p_student_case_id
        AND finance_summary_ok
        AND event.action = 'finance.payment.record'
$was$,
      $new$      SELECT 'money', payment.id FROM platform.payment_event_records AS payment
      WHERE event.resource_type = 'payment_event' AND event.resource_id = payment.id
        AND payment.organization_id = actor.organization_id AND payment.student_case_id = p_student_case_id
        AND finance_summary_ok
        AND event.action = ANY(ARRAY['finance.payment.record','case.payment.row.delete','case.payment.row.restore']::TEXT[])
      UNION ALL
      SELECT 'money', obligation.id FROM platform.payment_obligations AS obligation
      WHERE event.resource_type = 'payment_obligation' AND event.resource_id = obligation.id
        AND obligation.organization_id = actor.organization_id AND obligation.student_case_id = p_student_case_id
        AND finance_summary_ok
        AND event.action = ANY(ARRAY['case.payment.row.delete','case.payment.row.restore']::TEXT[])
$new$
    ),
    (
      'private.staff_student_case_activity(uuid,integer,timestamp with time zone,uuid)',
      $was$         FROM platform.payment_events AS payment
         LEFT JOIN platform.payment_obligations AS obligation$was$,
      $new$         FROM platform.payment_event_records AS payment
         LEFT JOIN platform.payment_obligations AS obligation$new$
    ),
    (
      'private.staff_student_case_activity(uuid,integer,timestamp with time zone,uuid)',
      $was$      -- 389: author and document line;$was$,
      $new$      || CASE WHEN action IN ('case.payment.row.delete', 'case.payment.row.restore') AND kind = 'money'
        THEN jsonb_build_object('payment_detail',
          (SELECT jsonb_build_object(
             'amount_minor', removal_event.after_state ->> 'amount_minor',
             'currency', removal_event.after_state ->> 'currency',
             'kind', removal_event.after_state ->> 'detail_kind',
             'label', CASE WHEN char_length(removal_event.after_state ->> 'label') <= 500
               AND removal_event.after_state ->> 'label' !~ '[[:cntrl:]]' THEN removal_event.after_state ->> 'label' END)
           FROM platform.audit_events AS removal_event
           WHERE removal_event.organization_id = actor.organization_id AND removal_event.id = numbered.id))
        ELSE '{}'::JSONB END
      -- 389: author and document line;$new$
    )
  ) AS patches(signature, was, becomes)
  LOOP
    original := pg_catalog.pg_get_functiondef(patch.signature::REGPROCEDURE);
    IF length(original) - length(replace(original, patch.was, '')) <> length(patch.was) THEN
      RAISE EXCEPTION 'a505_anchor_drift: % (%)', patch.signature, left(patch.was, 60) USING ERRCODE = '55000';
    END IF;
    EXECUTE replace(original, patch.was, patch.becomes);
  END LOOP;
END
$a505_patches$;

-- ---------------------------------------------------------------------------
-- 9. Журнал платформы: два действия (payment_obligation и payment_event уже в списке объектов).
-- ---------------------------------------------------------------------------
ALTER FUNCTION platform_private.p7a_safe_audit_actions()
  RENAME TO p7a_safe_audit_actions_pre_case_payment_restore;
CREATE FUNCTION platform_private.p7a_safe_audit_actions()
RETURNS TEXT[]
LANGUAGE SQL
IMMUTABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT pg_catalog.array_agg(DISTINCT allowed.action ORDER BY allowed.action)
  FROM pg_catalog.unnest(
    platform_private.p7a_safe_audit_actions_pre_case_payment_restore()
      || ARRAY[
    'case.payment.row.delete',
    'case.payment.row.restore'
      ]::TEXT[]
  ) AS allowed(action)
$$;

REVOKE ALL ON FUNCTION
  platform_private.guard_case_payment_removal(),
  platform_private.guard_payment_obligation_update(),
  platform_private.record_case_payment_removal(UUID, UUID, TEXT, UUID, BIGINT, BIGINT, UUID, UUID),
  platform_private.case_payment_restore_blocker(UUID),
  platform_private.p7a_safe_audit_actions_pre_case_payment_restore(),
  platform_private.p7a_safe_audit_actions()
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
REVOKE ALL ON FUNCTION
  platform.delete_case_payment_row_v1(UUID, UUID, UUID, TEXT, UUID, BIGINT),
  platform.restore_case_payment_row_v1(UUID, UUID, UUID, UUID),
  platform.staff_case_payment_removals_v1(UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT EXECUTE ON FUNCTION
  platform.delete_case_payment_row_v1(UUID, UUID, UUID, TEXT, UUID, BIGINT),
  platform.restore_case_payment_row_v1(UUID, UUID, UUID, UUID),
  platform.staff_case_payment_removals_v1(UUID)
  TO authenticated;

DO $a505_verify$
DECLARE
  signature TEXT;
BEGIN
  FOREACH signature IN ARRAY ARRAY[
    'platform.delete_case_payment_row_v1(uuid,uuid,uuid,text,uuid,bigint)',
    'platform.restore_case_payment_row_v1(uuid,uuid,uuid,uuid)',
    'platform.staff_case_payment_removals_v1(uuid)'
  ] LOOP
    IF NOT has_function_privilege('authenticated', signature, 'EXECUTE')
      OR has_function_privilege('anon', signature, 'EXECUTE')
      OR (SELECT NOT p.prosecdef OR p.proconfig IS DISTINCT FROM ARRAY['search_path=""'] FROM pg_catalog.pg_proc p
        WHERE p.oid = signature::REGPROCEDURE)
    THEN
      RAISE EXCEPTION 'a505_not_applied: %', signature;
    END IF;
  END LOOP;
  IF (SELECT c.relkind FROM pg_catalog.pg_class c WHERE c.oid = 'platform.payment_events'::REGCLASS) <> 'v'
    OR (SELECT NOT ('security_invoker=true' = ANY (c.reloptions)) FROM pg_catalog.pg_class c
      WHERE c.oid = 'platform.payment_events'::REGCLASS)
    OR NOT has_table_privilege('authenticated', 'platform.payment_events', 'SELECT')
    OR has_table_privilege('authenticated', 'platform.payment_events', 'INSERT')
    OR has_table_privilege('authenticated', 'platform.payment_receipt_files', 'SELECT')
    OR has_table_privilege('anon', 'platform.case_payment_removals', 'SELECT')
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger t
      WHERE t.tgname = 'payment_events_append_only' AND t.tgrelid = 'platform.payment_event_records'::REGCLASS)
    OR NOT ('case.payment.row.restore' = ANY (platform_private.p7a_safe_audit_actions()))
  THEN
    RAISE EXCEPTION 'a505_not_applied';
  END IF;
END
$a505_verify$;

NOTIFY pgrst, 'reload schema';
COMMIT;
