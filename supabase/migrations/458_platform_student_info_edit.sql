-- Migration 458: исправить «Другие сведения дела» в карточке студента.
--
-- Просьба владельца 23.12.2026 (пересказ): в карточке студента должны меняться и остальные сведения, не только имя и контакты
-- (457). Анкету по полям уже правят командой 160, и она остаётся как есть. А образование, успеваемость, языки, бюджет, язык
-- общения, участников решения, страну, ступень, программу и набор в CRM исправить было нельзя вовсе.
--
-- platform.save_student_info_v1(дело, запрос, версия анкеты, {ключ: значение | null}): раздел целиком или отказ.
--  * Сведения пишутся в свои прежние столбцы student_profiles (053) и student_cases (042), второй копии нет.
--  * Дата рождения, гражданство и страна проживания показаны в том же разделе, но хранятся в анкете: их пишет прежняя
--    review_student_profile_field (160) со своей проверкой значения и историей. Остальные поля анкеты команда не принимает.
--  * Анкеты ещё нет (версия 0) — она создаётся той же start_student_profile (159).
--
-- Права — внутри, на самом деле: анкета и сведения о человеке — profile.manage; страна, ступень, программа и набор —
-- ещё и case.route.manage (как 042 и 287). Дело, которое ведёт приёмная схема (137), маршрут здесь не меняет, как в 292.
-- Отказ по значению называет поле в DETAIL. Устаревшая версия — PT409. Повтор того же request_id возвращает прежний ответ
-- (журнал, bw3_replay_jsonb). В журнал идут названия полей, без значений анкеты.
-- Forward-only. Повторный запуск: a458_already_applied (55000).
BEGIN;

DO $a458_guard$
BEGIN
  IF to_regprocedure('platform.review_student_profile_field(uuid,uuid,text,text,text,uuid,uuid,integer,bigint,text,uuid)') IS NULL
    OR to_regprocedure('platform.start_student_profile(uuid,uuid,bigint,text,uuid)') IS NULL
    OR to_regprocedure('platform_private.student_profile_field_registry()') IS NULL
    OR to_regprocedure('platform_private.require_case_operator(uuid,uuid,text)') IS NULL
    OR to_regprocedure('platform_private.study_country_codes()') IS NULL
    OR to_regprocedure('platform.update_person_contact_v1(text,uuid,uuid,jsonb,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'a458_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform.save_student_info_v1(uuid,uuid,bigint,jsonb)') IS NOT NULL THEN
    RAISE EXCEPTION 'a458_already_applied' USING ERRCODE = '55000';
  END IF;
END
$a458_guard$;

-- Сведения дела вне 61 поля анкеты: ключ, предел длины (как CHECK столбцов 053; у маршрута — как читает CRM) и чьё это право.
CREATE FUNCTION private.student_info_fact_registry()
RETURNS TABLE (fact_key TEXT, max_length INTEGER, is_route BOOLEAN) LANGUAGE SQL IMMUTABLE SET search_path = '' AS $$
  SELECT * FROM (VALUES
    ('communication_language', 2, FALSE), ('decision_participants', 1500, FALSE), ('current_education_summary', 2000, FALSE),
    ('academic_summary', 2000, FALSE), ('language_summary', 2000, FALSE), ('budget_band', 120, FALSE),
    ('target_country', 2, TRUE), ('target_degree', 160, TRUE), ('program_direction', 200, TRUE), ('intake', 200, TRUE)
  ) AS fact(fact_key, max_length, is_route)
$$;

CREATE FUNCTION private.save_student_info_v1(p_student_case_id UUID, p_request_id UUID, p_expected_revision BIGINT, p_changes JSONB)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  save_reason CONSTANT TEXT := 'Сведения студента исправлены сотрудником';
  org_id UUID;
  actor RECORD;
  case_row platform.student_cases%ROWTYPE;
  next_case platform.student_cases%ROWTYPE;
  profile_row platform.student_profiles%ROWTYPE;
  next_profile platform.student_profiles%ROWTYPE;
  item RECORD;
  typed TEXT;
  labels TEXT[];
  changed TEXT[] := ARRAY[]::TEXT[];
  route_changed TEXT[] := ARRAY[]::TEXT[];
  current_revision BIGINT;
  digest TEXT;
  answer JSONB;
BEGIN
  IF p_student_case_id IS NULL OR p_request_id IS NULL OR p_expected_revision IS NULL OR p_expected_revision < 0
    OR jsonb_typeof(p_changes) IS DISTINCT FROM 'object' OR p_changes = '{}'::JSONB
    OR EXISTS (SELECT 1 FROM jsonb_each(p_changes) AS c
      WHERE jsonb_typeof(c.value) NOT IN ('string', 'null') OR char_length(c.value #>> '{}') > 4096
        OR NOT (c.key IN ('date_of_birth', 'nationality', 'country_of_residence')
          OR EXISTS (SELECT 1 FROM private.student_info_fact_registry() f WHERE f.fact_key = c.key)))
  THEN RAISE EXCEPTION 'student_info_invalid' USING ERRCODE = '22023'; END IF;

  SELECT c.organization_id INTO org_id FROM platform.student_cases c WHERE c.id = p_student_case_id;
  IF org_id IS NULL THEN RAISE EXCEPTION 'student_info_forbidden' USING ERRCODE = '42501'; END IF;
  SELECT * INTO actor FROM platform_private.require_case_operator(org_id, p_student_case_id, 'profile.manage');
  PERFORM platform_private.lock_bw3_request(p_request_id);
  digest := platform_private.bw1_input_sha256(jsonb_build_object('student_case_id', p_student_case_id,
    'actor_membership_id', actor.actor_membership_id, 'expected_revision', p_expected_revision, 'changes', p_changes));
  answer := platform_private.bw3_replay_jsonb(p_request_id, 'student.profile.upsert', 'student_profile', save_reason, digest);
  IF answer IS NOT NULL THEN RETURN answer; END IF;

  -- Порядок замков как у остальных команд анкеты: запрос -> дело -> анкета. Право сверяется ещё раз под замком.
  SELECT * INTO case_row FROM platform.student_cases c WHERE c.organization_id = org_id AND c.id = p_student_case_id FOR UPDATE;
  SELECT * INTO actor FROM platform_private.require_case_operator(org_id, p_student_case_id, 'profile.manage');
  SELECT * INTO profile_row FROM platform.student_profiles p
    WHERE p.organization_id = org_id AND p.student_case_id = p_student_case_id FOR UPDATE;
  IF COALESCE(profile_row.revision, 0) <> p_expected_revision THEN
    RAISE EXCEPTION 'student_info_stale' USING ERRCODE = 'PT409';
  END IF;
  IF profile_row.id IS NULL THEN
    PERFORM platform.start_student_profile(org_id, p_student_case_id, 0, save_reason, public.uuid_generate_v5(p_request_id, 'student-info:start'));
  END IF;
  current_revision := GREATEST(p_expected_revision, 1);

  -- 1) Три поля анкеты: каждое — прежней командой, с её проверкой значения и записью в историю проверок.
  FOR item IN SELECT r.field_key FROM platform_private.student_profile_field_registry() r
    WHERE p_changes ? r.field_key ORDER BY r.ordinal LOOP
    typed := NULLIF(btrim(p_changes ->> item.field_key), '');
    BEGIN
      PERFORM platform.review_student_profile_field(org_id, p_student_case_id, item.field_key,
        CASE WHEN typed IS NULL THEN 'clear' ELSE 'confirm' END, typed, NULL, NULL, NULL, current_revision, save_reason,
        public.uuid_generate_v5(p_request_id, 'student-info:' || item.field_key));
    EXCEPTION WHEN invalid_parameter_value THEN
      RAISE EXCEPTION 'student_info_value_invalid' USING ERRCODE = '22023', DETAIL = item.field_key;
    END;
    current_revision := current_revision + 1;
    changed := changed || item.field_key;
  END LOOP;

  -- 2) Сведения дела: прежние столбцы анкеты и дела.
  SELECT * INTO profile_row FROM platform.student_profiles p WHERE p.organization_id = org_id AND p.student_case_id = p_student_case_id;
  next_profile := profile_row;
  next_case := case_row;
  FOR item IN SELECT f.fact_key, f.max_length, f.is_route FROM private.student_info_fact_registry() f WHERE p_changes ? f.fact_key LOOP
    typed := NULLIF(btrim(regexp_replace(regexp_replace(normalize(p_changes ->> item.fact_key, NFKC), '[[:cntrl:]]', ' ', 'g'),
      '[[:space:]]+', ' ', 'g')), '');
    labels := ARRAY[]::TEXT[];
    IF item.fact_key = 'decision_participants' AND typed IS NOT NULL THEN
      SELECT COALESCE(array_agg(p.label ORDER BY p.place), labels) INTO labels FROM (
        SELECT btrim(part.label) AS label, min(part.place) AS place FROM regexp_split_to_table(typed, ',') WITH ORDINALITY AS part(label, place)
        WHERE btrim(part.label) <> '' GROUP BY btrim(part.label)) AS p;
    END IF;
    IF char_length(typed) > item.max_length OR NOT platform_private.student_profile_labels_are_bounded(labels)
      OR (item.fact_key = 'communication_language' AND typed NOT IN ('ru', 'en'))
      OR (item.fact_key = 'target_country' AND (typed IS NULL OR typed <> ALL (platform_private.study_country_codes())))
      OR (item.fact_key = 'target_degree' AND typed IS NULL)
    THEN RAISE EXCEPTION 'student_info_value_invalid' USING ERRCODE = '22023', DETAIL = item.fact_key; END IF;
    CASE item.fact_key
      WHEN 'communication_language' THEN next_profile.communication_language := typed;
      WHEN 'decision_participants' THEN next_profile.decision_participant_labels := labels;
      WHEN 'current_education_summary' THEN next_profile.current_education_summary := typed;
      WHEN 'academic_summary' THEN next_profile.academic_summary := typed;
      WHEN 'language_summary' THEN next_profile.language_summary := typed;
      WHEN 'budget_band' THEN next_profile.budget_band := typed;
      WHEN 'target_country' THEN next_case.target_country := typed;
      WHEN 'target_degree' THEN next_case.target_degree := typed;
      WHEN 'program_direction' THEN next_case.program_direction := typed;
      WHEN 'intake' THEN next_case.intake := typed;
    END CASE;
    IF item.is_route THEN route_changed := route_changed || item.fact_key; ELSE changed := changed || item.fact_key; END IF;
  END LOOP;

  IF next_profile IS DISTINCT FROM profile_row THEN
    current_revision := current_revision + 1;
    UPDATE platform.student_profiles p SET communication_language = next_profile.communication_language,
      decision_participant_labels = next_profile.decision_participant_labels,
      current_education_summary = next_profile.current_education_summary, academic_summary = next_profile.academic_summary,
      language_summary = next_profile.language_summary, budget_band = next_profile.budget_band,
      revision = current_revision, updated_by_membership_id = actor.actor_membership_id,
      updated_at = GREATEST(statement_timestamp(), profile_row.updated_at + INTERVAL '1 microsecond')
    WHERE p.organization_id = org_id AND p.id = profile_row.id;
  END IF;

  IF cardinality(route_changed) > 0 THEN
    PERFORM platform_private.require_case_operator(org_id, p_student_case_id, 'case.route.manage');
    IF case_row.admissions_playbook_version_id IS NOT NULL THEN
      RAISE EXCEPTION 'student_info_route_locked' USING ERRCODE = '22023';
    END IF;
    UPDATE platform.student_cases c SET target_country = next_case.target_country, target_degree = next_case.target_degree,
      program_direction = next_case.program_direction, intake = next_case.intake
    WHERE c.organization_id = org_id AND c.id = p_student_case_id;
    INSERT INTO platform.audit_events(organization_id, actor_kind, actor_profile_id, actor_principal, action,
      resource_type, resource_id, before_state, after_state, reason, request_id)
    VALUES (org_id, 'user', actor.actor_profile_id, 'auth:' || actor.actor_auth_user_id::TEXT, 'case.route.change',
      'student_case', p_student_case_id,
      jsonb_build_object('target_country', case_row.target_country, 'target_degree', case_row.target_degree,
        'program_direction', case_row.program_direction, 'intake', case_row.intake),
      jsonb_build_object('target_country', next_case.target_country, 'target_degree', next_case.target_degree,
        'program_direction', next_case.program_direction, 'intake', next_case.intake),
      save_reason, public.uuid_generate_v5(p_request_id, 'student-info:route'));
  END IF;

  answer := jsonb_build_object('student_case_id', p_student_case_id, 'student_profile_id', profile_row.id,
    'profile_revision', current_revision, 'updated_field_names', to_jsonb(changed || route_changed),
    'request_id', p_request_id, 'input_sha256', digest);
  INSERT INTO platform.audit_events(organization_id, actor_kind, actor_profile_id, actor_principal, action,
    resource_type, resource_id, before_state, after_state, reason, request_id)
  VALUES (org_id, 'user', actor.actor_profile_id, 'auth:' || actor.actor_auth_user_id::TEXT, 'student.profile.upsert',
    'student_profile', profile_row.id, jsonb_build_object('id', profile_row.id, 'revision', p_expected_revision),
    answer, save_reason, p_request_id);
  RETURN answer;
END $$;

CREATE FUNCTION platform.save_student_info_v1(p_student_case_id UUID, p_request_id UUID, p_expected_revision BIGINT, p_changes JSONB)
RETURNS JSONB LANGUAGE SQL VOLATILE SECURITY INVOKER SET search_path = '' AS $$
  SELECT private.save_student_info_v1(p_student_case_id, p_request_id, p_expected_revision, p_changes)
$$;
COMMENT ON FUNCTION platform.save_student_info_v1(UUID, UUID, BIGINT, JSONB) IS
  '458: correct several facts of one student at once, all or nothing: the case facts, plus birth date, citizenship and residence through review_student_profile_field. Route facts also need case.route.manage. A refused value names its key in DETAIL; stale revision PT409, no access 42501; idempotent by request id.';

REVOKE ALL ON FUNCTION private.student_info_fact_registry(), private.save_student_info_v1(UUID, UUID, BIGINT, JSONB),
  platform.save_student_info_v1(UUID, UUID, BIGINT, JSONB)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION private.save_student_info_v1(UUID, UUID, BIGINT, JSONB), platform.save_student_info_v1(UUID, UUID, BIGINT, JSONB)
  TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
