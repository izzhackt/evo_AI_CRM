-- ============================================================
-- 407_platform_document_slot_codes_write.sql
--
-- «Новый документ» — выбор из списка (задача владельца 07.12.2026: «почему тут не выборы?»). Миграция 406 дала пунктам
-- коды вида и группы; здесь команды пункта их записывают:
--   * platform.create_custom_document_slot и platform.change_document_slot_metadata получают p_kind_code и p_group_code
--     (оба необязательные, по умолчанию NULL). Код вида — только из platform_private.document_kinds, код группы — только из
--     document_groups и только вместе с названием этой группы; иначе 22023. Остальное поведение — как в 108, тела те же.
--   * изменение пункта записывает коды как пришли (новый веб всегда передаёт код группы; код вида NULL — «Другое…»);
--     вызов без обоих кодов (веб до 407) ведёт коды за названиями: прежний код остаётся, пока название не менялось, новое
--     название получает код только по точному совпадению с каталогом; «ничего не поменялось» учитывает и коды;
--   * защитный триггер пункта считает смену кодов изменением метаданных (как смену названия и группы).
-- Ответ команд прежний (те же ключи), поэтому уже выпущенный веб, который вызывает команды без кодов, работает и после 407.
-- Новому вебу эта миграция нужна раньше выпуска: он передаёт p_kind_code и p_group_code.
--
-- Сигнатура меняется: старые функции удаляются и создаются заново с теми же правами (EXECUTE только authenticated).
-- Тела 108 и 114 копируются, поэтому миграция сначала сверяет md5 текущих тел с 108/114 (a407_body_drift): если их
-- успели поменять, она отказывает, а не затирает чужую правку. Forward-only: повтор — a407_already_applied.
-- Хук набора в scripts/test-runners/test-postgres-authorization.sh привязан к имени файла.
-- ============================================================

BEGIN;

DO $a407_guard$
BEGIN
  IF to_regprocedure('platform.create_custom_document_slot(uuid,uuid,text,text,uuid,text,text)') IS NOT NULL THEN
    RAISE EXCEPTION 'a407_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regclass('platform_private.document_kinds') IS NULL THEN
    RAISE EXCEPTION 'a407_needs_406: the document kind catalog is missing' USING ERRCODE = '55000';
  END IF;
  IF (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc p
      WHERE p.oid = to_regprocedure('platform.create_custom_document_slot(uuid,uuid,text,text,uuid)'))
      IS DISTINCT FROM '1b0202061840353be92a9005623cfa9d'
    OR (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc p
      WHERE p.oid = to_regprocedure('platform.change_document_slot_metadata(uuid,uuid,uuid,text,text,bigint,text,uuid)'))
      IS DISTINCT FROM 'b0f597a396e7982b9c8e9639b6a997fe'
    OR (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc p
      WHERE p.oid = to_regprocedure('platform_private.guard_dynamic_document_slot_transition()'))
      IS DISTINCT FROM '4cf473dfc2f5ea86483b97519b1c326c'
  THEN
    RAISE EXCEPTION 'a407_body_drift: the slot commands or the slot guard are not the 108/114 bodies' USING ERRCODE = '55000';
  END IF;
END
$a407_guard$;

DROP FUNCTION platform.create_custom_document_slot(UUID, UUID, TEXT, TEXT, UUID);
DROP FUNCTION platform.change_document_slot_metadata(UUID, UUID, UUID, TEXT, TEXT, BIGINT, TEXT, UUID);

CREATE FUNCTION platform.create_custom_document_slot(
  p_organization_id UUID,
  p_student_case_id UUID,
  p_label TEXT,
  p_group_label TEXT,
  p_request_id UUID,
  p_kind_code TEXT DEFAULT NULL,
  p_group_code TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor RECORD;
  target_case platform.student_cases%ROWTYPE;
  replayed JSONB;
  replay_shape JSONB;
  created_slot_id UUID := gen_random_uuid();
  result JSONB;
  fixed_reason CONSTANT TEXT := 'Custom case document slot created';
BEGIN
  PERFORM platform_private.lock_p2e_request(p_request_id);

  IF p_student_case_id IS NULL
    OR p_label IS NULL
    OR char_length(btrim(p_label)) NOT BETWEEN 1 AND 500
    OR p_label ~ '[[:cntrl:]]'
    OR p_group_label IS NULL
    OR char_length(btrim(p_group_label)) NOT BETWEEN 1 AND 200
    OR p_group_label ~ '[[:cntrl:]]'
  THEN
    RAISE EXCEPTION 'Document slot label and group are required'
      USING ERRCODE = '22023';
  END IF;

  -- 407: код вида и код группы — только из каталога (406); код группы называет ту же группу, что и её название.
  IF (p_kind_code IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM platform_private.document_kinds AS kind WHERE kind.code = p_kind_code))
    OR (p_group_code IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM platform_private.document_groups AS document_group
        WHERE document_group.code = p_group_code AND document_group.label = btrim(p_group_label)))
  THEN
    RAISE EXCEPTION 'Document kind or group code is not in the catalog'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO actor
  FROM platform_private.require_case_operator(
    p_organization_id,
    p_student_case_id,
    'document.manage'
  );

  replay_shape := jsonb_build_object(
    'organization_id', p_organization_id,
    'student_case_id', p_student_case_id,
    'document_requirement_id', NULL,
    'requirement_label', btrim(p_label),
    'group_label', btrim(p_group_label),
    'intent_kind', 'custom',
    'slot_status', 'required',
    'version', '1',
    'request_id', p_request_id
  );

  SELECT * INTO target_case
  FROM platform.student_cases AS student_case
  WHERE student_case.organization_id = p_organization_id
    AND student_case.id = p_student_case_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Student case is unavailable'
      USING ERRCODE = '42501';
  END IF;

  IF target_case.state <> 'active' THEN
    RAISE EXCEPTION 'Student case is unavailable'
      USING ERRCODE = '42501';
  END IF;

  replayed := platform_private.replay_audit(
    p_request_id,
    'document.slot.custom.create',
    'document_slot',
    NULL,
    fixed_reason,
    replay_shape
  );
  IF replayed IS NOT NULL THEN
    RETURN replayed;
  END IF;

  INSERT INTO platform.document_slots (
    id,
    organization_id,
    student_case_id,
    requirement_id,
    intent_kind,
    display_label,
    group_label,
    kind_code,
    group_code,
    status,
    version,
    created_by_membership_id
  )
  VALUES (
    created_slot_id,
    p_organization_id,
    p_student_case_id,
    NULL,
    'custom',
    btrim(p_label),
    btrim(p_group_label),
    -- Веб до 407 кодов не передаёт: коды тогда — только по точному совпадению названий с каталогом (как разметка 406).
    CASE WHEN p_kind_code IS NULL AND p_group_code IS NULL THEN COALESCE(
        (SELECT kind.code FROM platform_private.document_kinds AS kind WHERE kind.label = btrim(p_label)),
        (SELECT alias.kind_code FROM platform_private.document_kind_aliases AS alias WHERE alias.label = btrim(p_label)))
      ELSE p_kind_code END,
    CASE WHEN p_kind_code IS NULL AND p_group_code IS NULL THEN
        (SELECT document_group.code FROM platform_private.document_groups AS document_group
          WHERE document_group.label = btrim(p_group_label))
      ELSE p_group_code END,
    'required',
    1,
    actor.actor_membership_id
  );

  result := replay_shape || jsonb_build_object(
    'document_slot_id', created_slot_id
  );

  INSERT INTO platform.audit_events (
    organization_id,
    actor_kind,
    actor_profile_id,
    actor_principal,
    action,
    resource_type,
    resource_id,
    before_state,
    after_state,
    reason,
    request_id
  )
  VALUES (
    p_organization_id,
    'user',
    actor.actor_profile_id,
    'auth:' || actor.actor_auth_user_id::TEXT,
    'document.slot.custom.create',
    'document_slot',
    created_slot_id,
    NULL,
    result,
    fixed_reason,
    p_request_id
  );

  RETURN result;
END
$$;

CREATE FUNCTION platform.change_document_slot_metadata(
  p_organization_id UUID,
  p_student_case_id UUID,
  p_document_slot_id UUID,
  p_label TEXT,
  p_group_label TEXT,
  p_expected_version BIGINT,
  p_reason TEXT,
  p_request_id UUID,
  p_kind_code TEXT DEFAULT NULL,
  p_group_code TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor RECORD;
  target_case platform.student_cases%ROWTYPE;
  slot_row platform.document_slots%ROWTYPE;
  requirement_row platform.document_requirements%ROWTYPE;
  replayed JSONB;
  replay_shape JSONB;
  result JSONB;
  next_display_label TEXT;
  next_group_label TEXT;
  next_kind_code TEXT;
  next_group_code TEXT;
  next_version BIGINT;
  changed_at TIMESTAMPTZ;
  fixed_reason CONSTANT TEXT := 'Case document slot metadata changed';
BEGIN
  PERFORM platform_private.lock_p2e_request(p_request_id);

  IF p_expected_version IS NULL OR p_expected_version < 1 THEN
    RAISE EXCEPTION 'document_slot_version_conflict'
      USING ERRCODE = 'PT409';
  END IF;

  IF p_document_slot_id IS NULL
    OR p_student_case_id IS NULL
    OR p_label IS NULL
    OR char_length(btrim(p_label)) NOT BETWEEN 1 AND 500
    OR p_label ~ '[[:cntrl:]]'
    OR p_group_label IS NULL
    OR char_length(btrim(p_group_label)) NOT BETWEEN 1 AND 200
    OR p_group_label ~ '[[:cntrl:]]'
    OR p_reason IS NULL
    OR char_length(btrim(p_reason)) NOT BETWEEN 1 AND 1000
    OR p_reason ~ '[[:cntrl:]]'
  THEN
    RAISE EXCEPTION 'Document slot metadata and reason are required'
      USING ERRCODE = '22023';
  END IF;

  -- 407: код вида и код группы — только из каталога (406); код группы называет ту же группу, что и её название.
  IF (p_kind_code IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM platform_private.document_kinds AS kind WHERE kind.code = p_kind_code))
    OR (p_group_code IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM platform_private.document_groups AS document_group
        WHERE document_group.code = p_group_code AND document_group.label = btrim(p_group_label)))
  THEN
    RAISE EXCEPTION 'Document kind or group code is not in the catalog'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO actor
  FROM platform_private.require_case_operator(
    p_organization_id,
    p_student_case_id,
    'document.manage'
  );

  replay_shape := jsonb_build_object(
    'organization_id', p_organization_id,
    'student_case_id', p_student_case_id,
    'document_slot_id', p_document_slot_id,
    'requirement_label', btrim(p_label),
    'group_label', btrim(p_group_label),
    'expected_version', p_expected_version::TEXT,
    'request_id', p_request_id
  );

  SELECT student_case.* INTO target_case
  FROM platform.student_cases AS student_case
  WHERE student_case.organization_id = p_organization_id
    AND student_case.id = p_student_case_id
  FOR UPDATE;

  IF NOT FOUND OR target_case.state <> 'active' THEN
    RAISE EXCEPTION 'Student case is unavailable'
      USING ERRCODE = '42501';
  END IF;

  replayed := platform_private.replay_audit(
    p_request_id,
    'document.slot.metadata.change',
    'document_slot',
    p_document_slot_id,
    btrim(p_reason),
    replay_shape
  );
  IF replayed IS NOT NULL THEN
    RETURN replayed;
  END IF;

  SELECT slot.* INTO slot_row
  FROM platform.document_slots AS slot
  WHERE slot.organization_id = p_organization_id
    AND slot.student_case_id = p_student_case_id
    AND slot.id = p_document_slot_id
    AND slot.removed_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Document slot is unavailable'
      USING ERRCODE = '42501';
  END IF;

  IF slot_row.requirement_id IS NOT NULL THEN
    SELECT requirement.* INTO requirement_row
    FROM platform.document_requirements AS requirement
    WHERE requirement.organization_id = p_organization_id
      AND requirement.id = slot_row.requirement_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Document slot is unavailable'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  SELECT * INTO actor
  FROM platform_private.require_case_operator(
    p_organization_id,
    p_student_case_id,
    'document.manage'
  );

  replayed := platform_private.replay_audit(
    p_request_id,
    'document.slot.metadata.change',
    'document_slot',
    p_document_slot_id,
    btrim(p_reason),
    replay_shape
  );
  IF replayed IS NOT NULL THEN
    RETURN replayed;
  END IF;

  IF slot_row.version <> p_expected_version
    OR slot_row.version = 9223372036854775807
  THEN
    RAISE EXCEPTION 'document_slot_version_conflict'
      USING ERRCODE = 'PT409';
  END IF;

  IF slot_row.intent_kind = 'baseline' THEN
    next_display_label := CASE
      WHEN btrim(p_label) = requirement_row.label THEN NULL
      ELSE btrim(p_label)
    END;
    next_group_label := CASE
      WHEN btrim(p_group_label) = requirement_row.group_label THEN NULL
      ELSE btrim(p_group_label)
    END;
  ELSE
    next_display_label := btrim(p_label);
    next_group_label := btrim(p_group_label);
  END IF;

  -- 407: новый веб всегда передаёт код группы и пишет коды как пришли. Веб до 407 кодов не передаёт: тогда коды идут
  -- за названиями — прежний код остаётся, пока название не менялось, а новое название получает код только по точному
  -- совпадению с каталогом (как разметка 406). Так правка из старого веба не стирает коды и не оставляет чужой код.
  IF p_kind_code IS NULL AND p_group_code IS NULL THEN
    next_kind_code := CASE
      WHEN COALESCE(slot_row.display_label, requirement_row.label) = btrim(p_label) THEN slot_row.kind_code
      ELSE COALESCE(
        (SELECT kind.code FROM platform_private.document_kinds AS kind WHERE kind.label = btrim(p_label)),
        (SELECT alias.kind_code FROM platform_private.document_kind_aliases AS alias WHERE alias.label = btrim(p_label)))
    END;
    next_group_code := (SELECT document_group.code FROM platform_private.document_groups AS document_group
      WHERE document_group.label = btrim(p_group_label));
  ELSE
    next_kind_code := p_kind_code;
    next_group_code := p_group_code;
  END IF;

  IF COALESCE(slot_row.display_label, requirement_row.label)
      = btrim(p_label)
    AND COALESCE(slot_row.group_label, requirement_row.group_label)
      = btrim(p_group_label)
    AND slot_row.kind_code IS NOT DISTINCT FROM next_kind_code
    AND slot_row.group_code IS NOT DISTINCT FROM next_group_code
  THEN
    RAISE EXCEPTION 'Document slot metadata must change'
      USING ERRCODE = '22023';
  END IF;

  UPDATE platform.document_slots AS slot
  SET
    display_label = next_display_label,
    group_label = next_group_label,
    kind_code = next_kind_code,
    group_code = next_group_code
  WHERE slot.organization_id = p_organization_id
    AND slot.student_case_id = p_student_case_id
    AND slot.id = p_document_slot_id
  RETURNING slot.version, slot.updated_at
  INTO next_version, changed_at;

  result := replay_shape || jsonb_build_object(
    'document_requirement_id', slot_row.requirement_id,
    'intent_kind', slot_row.intent_kind,
    'slot_status', slot_row.status,
    'version', next_version::TEXT,
    'changed_at', changed_at
  );

  INSERT INTO platform.audit_events (
    organization_id,
    actor_kind,
    actor_profile_id,
    actor_principal,
    action,
    resource_type,
    resource_id,
    before_state,
    after_state,
    reason,
    request_id
  )
  VALUES (
    p_organization_id,
    'user',
    actor.actor_profile_id,
    'auth:' || actor.actor_auth_user_id::TEXT,
    'document.slot.metadata.change',
    'document_slot',
    p_document_slot_id,
    jsonb_build_object(
      'requirement_label',
        COALESCE(slot_row.display_label, requirement_row.label),
      'group_label',
        COALESCE(slot_row.group_label, requirement_row.group_label),
      'intent_kind', slot_row.intent_kind,
      'slot_status', slot_row.status,
      'version', slot_row.version::TEXT
    ),
    result,
    btrim(p_reason),
    p_request_id
  );

  RETURN result;
END
$$;

-- Смена кодов — изменение метаданных пункта, как смена названия и группы.
CREATE OR REPLACE FUNCTION platform_private.guard_dynamic_document_slot_transition()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  status_transition BOOLEAN;
  metadata_changed BOOLEAN;
  case_link_transition BOOLEAN;
BEGIN
  IF OLD.removed_at IS NOT NULL THEN
    RAISE EXCEPTION 'Removed document slots are immutable'
      USING ERRCODE = '55000';
  END IF;

  IF NEW.intent_kind IS DISTINCT FROM OLD.intent_kind THEN
    RAISE EXCEPTION 'Document slot intent is immutable'
      USING ERRCODE = '55000';
  END IF;

  IF OLD.version = 9223372036854775807 THEN
    RAISE EXCEPTION 'document_slot_version_conflict'
      USING ERRCODE = 'PT409';
  END IF;

  status_transition := (
    (OLD.status = 'required' AND NEW.status = 'submitted')
    OR (
      OLD.status IN ('submitted', 'correction_required', 'rejected')
      AND NEW.status = 'submitted'
    )
    OR (
      OLD.status = 'submitted'
      AND NEW.status IN ('approved', 'correction_required', 'rejected')
    )
  );

  metadata_changed :=
    NEW.display_label IS DISTINCT FROM OLD.display_label
    OR NEW.group_label IS DISTINCT FROM OLD.group_label
    OR NEW.kind_code IS DISTINCT FROM OLD.kind_code
    OR NEW.group_code IS DISTINCT FROM OLD.group_code
    OR NEW.removed_at IS DISTINCT FROM OLD.removed_at
    OR NEW.removed_by_membership_id IS DISTINCT FROM
      OLD.removed_by_membership_id
    OR NEW.removal_reason IS DISTINCT FROM OLD.removal_reason;

  case_link_transition :=
    pg_catalog.current_setting(
      'platform_private.document_slot_case_link_context',
      TRUE
    ) IS NOT DISTINCT FROM
      OLD.organization_id::TEXT || ':' ||
      OLD.student_case_id::TEXT || ':' ||
      OLD.id::TEXT || ':' ||
      OLD.version::TEXT
    AND NEW.version = OLD.version + 1
    AND (
      pg_catalog.to_jsonb(NEW) - ARRAY['version', 'updated_at']::TEXT[]
    ) IS NOT DISTINCT FROM (
      pg_catalog.to_jsonb(OLD) - ARRAY['version', 'updated_at']::TEXT[]
    );

  IF metadata_changed THEN
    IF NEW.status IS DISTINCT FROM OLD.status
      OR NEW.current_version_id IS DISTINCT FROM OLD.current_version_id
      OR NEW.current_version_no IS DISTINCT FROM OLD.current_version_no
    THEN
      RAISE EXCEPTION 'Document slot metadata transition is not allowed'
        USING ERRCODE = '55000';
    END IF;
  ELSIF case_link_transition THEN
    NULL;
  ELSIF NOT status_transition THEN
    RAISE EXCEPTION 'Document slot transition is not allowed'
      USING ERRCODE = '55000';
  END IF;

  NEW.version := OLD.version + 1;
  RETURN NEW;
END
$$;

REVOKE ALL ON FUNCTION platform.create_custom_document_slot(UUID, UUID, TEXT, TEXT, UUID, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION platform.create_custom_document_slot(UUID, UUID, TEXT, TEXT, UUID, TEXT, TEXT)
  TO authenticated;
REVOKE ALL ON FUNCTION platform.change_document_slot_metadata(UUID, UUID, UUID, TEXT, TEXT, BIGINT, TEXT, UUID, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION platform.change_document_slot_metadata(UUID, UUID, UUID, TEXT, TEXT, BIGINT, TEXT, UUID, TEXT, TEXT)
  TO authenticated;
REVOKE ALL ON FUNCTION platform_private.guard_dynamic_document_slot_transition()
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;

COMMENT ON FUNCTION platform.create_custom_document_slot(UUID, UUID, TEXT, TEXT, UUID, TEXT, TEXT)
  IS 'Creates a custom case document slot; since 407 with an optional catalog kind code and group code.';
COMMENT ON FUNCTION platform.change_document_slot_metadata(UUID, UUID, UUID, TEXT, TEXT, BIGINT, TEXT, UUID, TEXT, TEXT)
  IS 'Changes the label, group and (since 407) the catalog kind and group codes of a live case document slot.';

COMMIT;
