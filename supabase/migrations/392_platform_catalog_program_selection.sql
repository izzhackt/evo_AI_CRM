-- 392: выбор «вуз + программа» без набора (решение владельца 04.12.2026; план — docs/PLAN_CHANGES.md,
-- запись «2026-12-04 · Выбор «вуз + программа» без набора»).
--
-- Зачем. Выбор программы из каталога (214) требует постоянный `id` набора внутри карточки вуза. На проде (04.12) ни у
-- одного из 3 278 наборов `id` нет, поэтому привязок `catalog_preparation_bindings` 0 и заявок из каталога 0. Владелец
-- решил: студент и куратор выбирают вуз и программу; набор пишется свободным текстом в поле дела «Набор»
-- (`student_cases.intake`), с выбором он не связан.
--
-- Что делает:
--   1. `platform_private.catalog_preparation_bindings`: `intake_id` и `deadline_state_at_selection` необязательны (оба
--      пусты или оба заданы; первым это проверяет триггер, CHECK — страховка). Столбцы не удаляются: на них опираются старые команды и чтения (214), которые ещё вызывает
--      выпущенное приложение; таблица append-only. Частичный уникальный индекс — одна программная привязка на
--      (организация, дело, вуз, программа).
--   2. Триггер проверки вставки (214) заменяется целиком (md5 прежнего тела сверяется): программная привязка проверяется
--      так же, как привязка набора (опубликованная карточка, программа в этой версии, заявка в `preparation`, версия 1,
--      не основная, шесть стран, те же название, страна и степень), но без набора и с пустым `university_deadline_on`.
--   3. Команды `platform.student_select_catalog_program_v1` и `platform.staff_select_catalog_program_v1`: ворота 214 без
--      ворот набора, тот же порядок блокировок, тот же журнал `application.catalog.select` (свой текст причины, поэтому
--      `request_id` от выбора набора здесь — конфликт, а не повтор). Повторный выбор той же программы — в том числе
--      прежней привязки с набором — возвращает прежнюю заявку без новых проверок, как в 214.
--   4. Чтения `platform.student_catalog_preparations_v2` и `platform.staff_case_catalog_preparations_v2`: все привязки
--      дела в форме «вуз + программа» (без ключей набора) + статус и версия заявки + снимок опубликованной карточки.
--   5. Совместимость выпущенного приложения (разборщики строгие до OTA с терпимым чтением): прежние чтения
--      `*_catalog_preparations_v1` и `preparations` в `student_university_detail_v1` (через `catalog_preparations_for_case`)
--      отдают только привязки с набором — ровно прежнюю форму; программные привязки видны только в v2. Старые команды
--      выбора набора не меняются.
--   6. Редактор требований сотрудника (`requirements_editor_context`, 226) и снимок программы пакета
--      (`application_package_program`, 232) принимают программную привязку; ключей набора у неё нет (а не null). Без этого
--      редактор отвечал бы `application_requirements_invariant_conflict`, а отправка пакета падала бы на NOT NULL снимка.
--      Правка 226 — проверяемая замена фрагмента тела (ровно одно вхождение), как в 211; 232 — полная замена под md5.
--   7. «Лёгкий опрос» кабинета (`student_portal_poll_v1`, 309): версия раздела «Поступление» считается по v2 (замена
--      фрагмента), чтобы выбор программы обновлял экран; ответ опроса прежний, версия у всех один раз сменится.
--   8. Старая команда выбора набора отказывает (`catalog_preparation_intake_unavailable`), если та же программа уже выбрана
--      без набора, — вторая заявка на одну программу не появляется (на проде недостижимо: у наборов нет `id`).
--   9. Досье дела для ИИ-агента (382): у программного выбора подпись набора — «Набор» заявки (10), иначе поле дела «Набор»;
--      `intake_identity` 'missing'; у выбора набора — как прежде.
--  10. Уточнение владельца 04.12.2026: у заявки необязательные «Набор» (`university_applications.intake_label`, свободный
--      текст, «сентябрь 2027») и срок вуза (`university_deadline_on`, уже есть). Их заполняет и правит куратор в подготовке и
--      позже: команда `platform.update_university_application_intake_v1` (строгая запись, повтор по `request_id`, журнал
--      `application.details.update`). Триггер 214 больше не запрещает менять срок вуза у заявки из каталога (раньше срок
--      копировался из набора и был частью выбора). Чтение для карточки дела — `platform.staff_case_application_intakes_v1`;
--      в чтениях v2 у каждого выбора есть `intakeLabel` и `universityDeadlineOn` заявки (студент видит их только для чтения).
--      Подсказок из каталога нет: каталог наборов больше не содержит (срез 3).
--
-- Безопасно для production: привязок на проде 0; новые объекты и проверяемые замены; права прежние. Применение — отдельный
-- gate владельца. Повторный запуск отказывает: a392_already_applied (55000).
BEGIN;

DO $a392_guard$
BEGIN
  IF to_regprocedure('platform.student_select_catalog_program_v1(uuid,uuid,text,bigint,uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'a392_already_applied' USING ERRCODE = '55000';
  END IF;
  -- Полная замена пишется против тел 214; если их уже меняли, миграцию надо пересмотреть.
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'platform_private.guard_catalog_preparation_insert()'::REGPROCEDURE)
      IS DISTINCT FROM '7a368d6ea3c70c4f527d2cda55b8c575'
    OR (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'platform_private.guard_catalog_preparation_application()'::REGPROCEDURE)
      IS DISTINCT FROM '413d43aba226fa71f05f9ceea0075d5c'
    OR (SELECT md5(prosrc) FROM pg_proc
      WHERE oid = 'platform_private.catalog_preparations_for_case(uuid,uuid,boolean)'::REGPROCEDURE)
      IS DISTINCT FROM '96b5b25a1b2d605bc7b5ee20c58ed5e0'
    OR (SELECT md5(prosrc) FROM pg_proc
      WHERE oid = 'platform_private.application_package_program(uuid,uuid)'::REGPROCEDURE)
      IS DISTINCT FROM '1e40e5b52be495f474905a7f30ffd2b9'
  THEN RAISE EXCEPTION 'a392_anchor_drift' USING ERRCODE = '55000'; END IF;
END
$a392_guard$;

-- 1. Привязка без набора.
ALTER TABLE platform_private.catalog_preparation_bindings
  ALTER COLUMN intake_id DROP NOT NULL,
  ALTER COLUMN deadline_state_at_selection DROP NOT NULL,
  ADD CONSTRAINT catalog_preparation_binding_intake_pair_check
    CHECK ((intake_id IS NULL) = (deadline_state_at_selection IS NULL));
CREATE UNIQUE INDEX catalog_preparation_program_binding_uidx
  ON platform_private.catalog_preparation_bindings(organization_id, student_case_id, institution_id, program_id)
  WHERE intake_id IS NULL;

-- 2. Проверка вставки: набор проверяется только у привязки с набором.
CREATE OR REPLACE FUNCTION platform_private.guard_catalog_preparation_insert()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE p platform_private.university_catalog_publications%ROWTYPE;
  a platform.university_applications%ROWTYPE; program JSONB; intake JSONB;
BEGIN
  SELECT * INTO p FROM platform_private.university_catalog_publications
    WHERE id = NEW.publication_id AND organization_id = NEW.organization_id
      AND institution_id = NEW.institution_id AND status = 'published';
  SELECT * INTO a FROM platform.university_applications
    WHERE id = NEW.application_id AND organization_id = NEW.organization_id
      AND student_case_id = NEW.student_case_id;
  SELECT item INTO program FROM jsonb_array_elements(p.content->'programs') item
    WHERE item->>'id' = NEW.program_id;
  IF NEW.intake_id IS NOT NULL THEN
    SELECT item INTO intake FROM jsonb_array_elements(program->'intakes') item
      WHERE item->>'id' = NEW.intake_id::TEXT;
  END IF;
  IF p.id IS NULL OR a.id IS NULL OR program IS NULL
    OR (NEW.intake_id IS NULL) IS DISTINCT FROM (NEW.deadline_state_at_selection IS NULL)
    OR (NEW.intake_id IS NOT NULL AND intake IS NULL)
    OR ROW(a.catalog_institution_id, a.institution_name, a.program_name, a.country, a.degree, a.university_deadline_on)
       IS DISTINCT FROM ROW(NEW.institution_id, p.content->>'name', program->>'title', p.content->>'country',
         CASE program->>'level' WHEN 'doctorate' THEN 'phd' ELSE program->>'level' END,
         CASE WHEN NEW.deadline_state_at_selection = 'confirmed'
           THEN (intake->>'applicationDeadline')::DATE ELSE NULL::DATE END)
    OR a.status <> 'preparation' OR a.version <> 1 OR a.is_primary
    OR (p.content->>'country') NOT IN ('CN','MY','AE','TR','IT','CZ')
  THEN RAISE EXCEPTION 'catalog_preparation_binding_immutable' USING ERRCODE = '55000'; END IF;
  RETURN NEW;
END $$;

-- 5. Прежние чтения v1 (и `preparations` карточки вуза) — только привязки с набором, прежняя форма.
CREATE OR REPLACE FUNCTION platform_private.catalog_preparations_for_case(
  p_organization_id UUID, p_student_case_id UUID, p_student BOOLEAN
) RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE result JSONB;
BEGIN
  PERFORM 1 FROM platform_private.catalog_preparation_actor(p_organization_id, p_student_case_id, p_student, FALSE);
  SELECT COALESCE(jsonb_agg(platform_private.catalog_preparation_binding_json(b.application_id)
    || jsonb_build_object('applicationStatus', a.status, 'applicationVersion', a.version::TEXT, 'content', p.content)
    ORDER BY b.selected_at, b.application_id), '[]'::JSONB)
  INTO result
  FROM platform_private.catalog_preparation_bindings b
  JOIN platform.university_applications a ON a.id = b.application_id
    AND a.organization_id = b.organization_id AND a.student_case_id = b.student_case_id
  JOIN platform_private.university_catalog_publications p ON p.id = b.publication_id
    AND p.organization_id = b.organization_id AND p.institution_id = b.institution_id
  -- 392: программные привязки (без набора) — только в v2; строгие разборщики выпущенного приложения их не знают.
  WHERE b.organization_id = p_organization_id AND b.student_case_id = p_student_case_id AND b.intake_id IS NOT NULL;
  RETURN result; -- empty is legitimate; no silent limit or partial page
END $$;

-- 3–4. Выбор программы и чтение v2.
CREATE FUNCTION platform_private.catalog_program_binding_json(p_application_id UUID)
RETURNS JSONB LANGUAGE SQL STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'applicationId', b.application_id, 'studentCaseId', b.student_case_id,
    'institutionId', b.institution_id, 'programId', b.program_id,
    'publicationId', b.publication_id, 'publicationVersion', p.version,
    'catalogLevel', program.value->>'level',
    'applicationDegree', CASE program.value->>'level' WHEN 'doctorate' THEN 'phd' ELSE program.value->>'level' END,
    'selectedAt', b.selected_at)
  FROM platform_private.catalog_preparation_bindings b
  JOIN platform_private.university_catalog_publications p ON p.id = b.publication_id
    AND p.organization_id = b.organization_id AND p.institution_id = b.institution_id
  CROSS JOIN LATERAL jsonb_array_elements(p.content->'programs') program(value)
  WHERE b.application_id = p_application_id AND program.value->>'id' = b.program_id
$$;

CREATE FUNCTION platform_private.select_catalog_program(
  p_organization_id UUID, p_student_case_id UUID, p_catalog_institution_id UUID,
  p_program_id TEXT, p_publication_version BIGINT, p_request_id UUID, p_student BOOLEAN
) RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE a RECORD; c platform.student_cases%ROWTYPE;
  p platform_private.university_catalog_publications%ROWTYPE;
  b platform_private.catalog_preparation_bindings%ROWTYPE;
  program JSONB; intent JSONB; expected_after JSONB; replayed JSONB;
  receipt JSONB; application_id UUID;
  fixed_reason CONSTANT TEXT := 'Catalogue programme preparation selected';
BEGIN
  IF p_organization_id IS NULL OR p_student_case_id IS NULL OR p_catalog_institution_id IS NULL
    OR p_program_id IS NULL OR length(p_program_id) NOT BETWEEN 1 AND 64
    OR p_program_id !~ '^[a-z0-9][a-z0-9-]*$'
    OR p_publication_version IS NULL OR p_publication_version NOT BETWEEN 1 AND 9007199254740990
    OR p_request_id IS NULL OR p_student IS NULL
  THEN RAISE EXCEPTION 'catalog_preparation_invalid_intent' USING ERRCODE = '22023'; END IF;
  SELECT * INTO a FROM platform_private.catalog_preparation_actor(
    p_organization_id, p_student_case_id, p_student, TRUE);

  -- Порядок 214: запрос -> организация/профиль/членство -> блокировка публикаций каталога организации -> дело.
  -- После ожидания все проверки повторяются (READ COMMITTED, свежий снимок).
  PERFORM platform_private.lock_p2d_request(p_request_id);
  IF p_student THEN
    PERFORM 1 FROM platform_private.require_domain_actor(p_organization_id, 'portal.read.self');
  ELSE
    PERFORM 1 FROM platform_private.require_case_operator(p_organization_id, p_student_case_id, 'application.manage');
  END IF;
  PERFORM platform_private.lock_university_intake_identities(p_organization_id);
  SELECT * INTO c FROM platform.student_cases
    WHERE organization_id = p_organization_id AND id = p_student_case_id FOR UPDATE;
  SELECT * INTO a FROM platform_private.catalog_preparation_actor(
    p_organization_id, p_student_case_id, p_student, TRUE);

  intent := jsonb_build_object('organizationId', p_organization_id,
    'actorMembershipId', a.actor_membership_id, 'actorKind', CASE WHEN p_student THEN 'student' ELSE 'staff' END,
    'studentCaseId', p_student_case_id, 'institutionId', p_catalog_institution_id,
    'programId', p_program_id, 'publicationVersion', p_publication_version, 'requestId', p_request_id);
  expected_after := jsonb_build_object('intent', intent);
  BEGIN
    replayed := platform_private.replay_audit(p_request_id, 'application.catalog.select',
      'university_application', NULL, fixed_reason, expected_after);
  EXCEPTION WHEN SQLSTATE '22023' THEN
    RAISE EXCEPTION 'catalog_preparation_request_conflict' USING ERRCODE = '22023';
  END;
  IF replayed IS NOT NULL THEN RETURN replayed->'receipt'; END IF;

  -- Уже выбранная программа (программная привязка, иначе самая ранняя привязка набора) открывается без новых проверок:
  -- сохранённая версия и итоговый статус заявки не меняются (как в 214).
  SELECT * INTO b FROM platform_private.catalog_preparation_bindings
    WHERE organization_id = p_organization_id AND student_case_id = p_student_case_id
      AND institution_id = p_catalog_institution_id AND program_id = p_program_id
    ORDER BY (intake_id IS NOT NULL), selected_at, application_id
    LIMIT 1;
  IF FOUND THEN
    application_id := b.application_id;
  ELSE
    IF c.id IS NULL OR c.state IS DISTINCT FROM 'active' OR c.portal_activated_at IS NULL
    THEN RAISE EXCEPTION 'catalog_preparation_case_ineligible' USING ERRCODE = 'PT409'; END IF;
    SELECT publication.* INTO p FROM platform_private.university_catalog_publications publication
      JOIN platform.catalog_institutions institution
        ON institution.organization_id = publication.organization_id AND institution.id = publication.institution_id
      WHERE publication.organization_id = p_organization_id AND publication.institution_id = p_catalog_institution_id
        AND publication.status = 'published' AND institution.institution_kind = 'university'
      ORDER BY publication.version DESC LIMIT 1;
    IF p.id IS NULL OR p.version IS DISTINCT FROM p_publication_version
    THEN RAISE EXCEPTION 'catalog_preparation_stale_publication' USING ERRCODE = 'PT409'; END IF;
    IF (p.content->>'country') IS NULL OR (p.content->>'country') NOT IN ('CN','MY','AE','TR','IT','CZ')
    THEN RAISE EXCEPTION 'catalog_preparation_unsupported_country' USING ERRCODE = 'PT409'; END IF;
    SELECT item INTO program FROM jsonb_array_elements(p.content->'programs') item WHERE item->>'id' = p_program_id;
    IF program IS NULL THEN RAISE EXCEPTION 'catalog_preparation_program_unavailable' USING ERRCODE = 'PT409'; END IF;

    application_id := gen_random_uuid();
    -- Срок вуза из каталога не переносится: набор и сроки больше не часть выбора (решение владельца 04.12.2026).
    INSERT INTO platform.university_applications (
      id, organization_id, student_case_id, catalog_institution_id, institution_name,
      program_name, status, created_by_membership_id, version, is_primary,
      university_deadline_on, country, degree
    ) VALUES (application_id, p_organization_id, p_student_case_id, p_catalog_institution_id,
      p.content->>'name', program->>'title', 'preparation', a.actor_membership_id, 1, FALSE,
      NULL::DATE, p.content->>'country',
      CASE program->>'level' WHEN 'doctorate' THEN 'phd' ELSE program->>'level' END);
    INSERT INTO platform_private.catalog_preparation_bindings (
      organization_id, student_case_id, application_id, institution_id, publication_id,
      program_id, intake_id, selected_at, deadline_state_at_selection
    ) VALUES (p_organization_id, p_student_case_id, application_id, p_catalog_institution_id,
      p.id, p_program_id, NULL, clock_timestamp(), NULL);
    INSERT INTO platform.university_application_events (
      organization_id, application_id, student_case_id, previous_status, new_status,
      evidence_reference, note, actor_membership_id, request_id
    ) VALUES (p_organization_id, application_id, p_student_case_id, NULL, 'preparation', NULL,
      'Подготовка выбранной программы; требования документов ещё не настроены', a.actor_membership_id, p_request_id);
  END IF;
  receipt := platform_private.catalog_program_binding_json(application_id)
    || jsonb_build_object('requestId', p_request_id);
  IF receipt IS NULL THEN RAISE EXCEPTION 'catalog_preparation_unavailable' USING ERRCODE = '42501'; END IF;
  INSERT INTO platform.audit_events (
    organization_id, actor_kind, actor_profile_id, actor_principal, action,
    resource_type, resource_id, before_state, after_state, reason, request_id
  ) VALUES (p_organization_id, 'user', a.actor_profile_id, 'auth:' || a.actor_auth_user_id::TEXT,
    'application.catalog.select', 'university_application', application_id, NULL,
    expected_after || jsonb_build_object('receipt', receipt), fixed_reason, p_request_id);
  RETURN receipt;
END $$;

CREATE FUNCTION platform.student_select_catalog_program_v1(
  p_student_case_id UUID, p_catalog_institution_id UUID, p_program_id TEXT,
  p_publication_version BIGINT, p_request_id UUID
) RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE org UUID;
BEGIN
  SELECT organization_id INTO org FROM platform.current_actor_authority() WHERE platform_role = 'student';
  IF org IS NULL THEN RAISE EXCEPTION 'catalog_preparation_unavailable' USING ERRCODE = '42501'; END IF;
  RETURN platform_private.select_catalog_program(org, p_student_case_id, p_catalog_institution_id,
    p_program_id, p_publication_version, p_request_id, TRUE);
END $$;
CREATE FUNCTION platform.staff_select_catalog_program_v1(
  p_organization_id UUID, p_student_case_id UUID, p_catalog_institution_id UUID,
  p_program_id TEXT, p_publication_version BIGINT, p_request_id UUID
) RETURNS JSONB LANGUAGE SQL VOLATILE SECURITY DEFINER SET search_path = '' AS $$
  SELECT platform_private.select_catalog_program(p_organization_id, p_student_case_id,
    p_catalog_institution_id, p_program_id, p_publication_version, p_request_id, FALSE)
$$;

CREATE FUNCTION platform_private.catalog_program_preparations_for_case(
  p_organization_id UUID, p_student_case_id UUID, p_student BOOLEAN
) RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE result JSONB;
BEGIN
  PERFORM 1 FROM platform_private.catalog_preparation_actor(p_organization_id, p_student_case_id, p_student, FALSE);
  SELECT COALESCE(jsonb_agg(platform_private.catalog_program_binding_json(b.application_id)
    || jsonb_build_object('applicationStatus', a.status, 'applicationVersion', a.version::TEXT, 'content', p.content,
      'intakeLabel', a.intake_label, 'universityDeadlineOn', a.university_deadline_on)
    ORDER BY b.selected_at, b.application_id), '[]'::JSONB)
  INTO result
  FROM platform_private.catalog_preparation_bindings b
  JOIN platform.university_applications a ON a.id = b.application_id
    AND a.organization_id = b.organization_id AND a.student_case_id = b.student_case_id
  JOIN platform_private.university_catalog_publications p ON p.id = b.publication_id
    AND p.organization_id = b.organization_id AND p.institution_id = b.institution_id
  WHERE b.organization_id = p_organization_id AND b.student_case_id = p_student_case_id;
  RETURN result; -- пустой список законен; без скрытого предела и частичной страницы
END $$;
CREATE FUNCTION platform.student_catalog_preparations_v2(p_student_case_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE org UUID;
BEGIN
  SELECT organization_id INTO org FROM platform.current_actor_authority() WHERE platform_role = 'student';
  IF org IS NULL THEN RAISE EXCEPTION 'catalog_preparation_unavailable' USING ERRCODE = '42501'; END IF;
  RETURN platform_private.catalog_program_preparations_for_case(org, p_student_case_id, TRUE);
END $$;
CREATE FUNCTION platform.staff_case_catalog_preparations_v2(p_student_case_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE org UUID;
BEGIN
  SELECT organization_id INTO org FROM platform.current_actor_authority() WHERE platform_role IS DISTINCT FROM 'student';
  IF org IS NULL THEN RAISE EXCEPTION 'catalog_preparation_unavailable' USING ERRCODE = '42501'; END IF;
  RETURN platform_private.catalog_program_preparations_for_case(org, p_student_case_id, FALSE);
END $$;

-- 6. Снимок программы пакета: у программной привязки нет ключей набора; у привязки набора — прежний ответ.
CREATE OR REPLACE FUNCTION platform_private.application_package_program(p_org UUID,p_application UUID)
RETURNS JSONB LANGUAGE SQL STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT jsonb_build_object('institutionId',b.institution_id,'publicationId',b.publication_id,'programId',b.program_id,
    'universityTitle',p.content->>'name','programTitle',program.value->>'title')
    || CASE WHEN b.intake_id IS NULL THEN '{}'::JSONB
      ELSE jsonb_build_object('intakeId',b.intake_id,'intakeLabel',intake.value->>'label') END
  FROM platform_private.catalog_preparation_bindings b
  JOIN platform_private.university_catalog_publications p ON p.organization_id=b.organization_id AND p.id=b.publication_id
  CROSS JOIN LATERAL jsonb_array_elements(p.content->'programs') program(value)
  LEFT JOIN LATERAL (SELECT entry.value FROM jsonb_array_elements(program.value->'intakes') entry(value)
    WHERE entry.value->>'id'=b.intake_id::TEXT LIMIT 1) intake ON TRUE
  WHERE b.organization_id=p_org AND b.application_id=p_application AND program.value->>'id'=b.program_id
    AND (b.intake_id IS NULL OR intake.value IS NOT NULL)
$$;

-- 6. Редактор требований (226): программная привязка без набора; ключи набора в `binding` только у привязки набора.
DO $a392_editor$
DECLARE definition TEXT; old_fragment TEXT; new_fragment TEXT;
BEGIN
  SELECT pg_get_functiondef('platform_private.requirements_editor_context(uuid,uuid,uuid,boolean)'::REGPROCEDURE)
    INTO definition;
  old_fragment := $old$IF publication.id IS NULL OR program IS NULL OR intake IS NULL THEN$old$;
  new_fragment := $new$IF publication.id IS NULL OR program IS NULL OR (bound.intake_id IS NOT NULL AND intake IS NULL) THEN$new$;
  IF (length(definition) - length(replace(definition, old_fragment, ''))) / length(old_fragment) <> 1 THEN
    RAISE EXCEPTION 'a392_editor_anchor_drift' USING ERRCODE = '55000';
  END IF;
  definition := replace(definition, old_fragment, new_fragment);
  old_fragment := $old$'selectedAt',bound.selected_at,'deadlineStateAtSelection',bound.deadline_state_at_selection),$old$;
  new_fragment := $new$'selectedAt',bound.selected_at,'deadlineStateAtSelection',bound.deadline_state_at_selection)
      - CASE WHEN bound.intake_id IS NULL THEN ARRAY['intakeId','intakeLabel','deadlineStateAtSelection']
        ELSE ARRAY[]::TEXT[] END,$new$;
  IF (length(definition) - length(replace(definition, old_fragment, ''))) / length(old_fragment) <> 1 THEN
    RAISE EXCEPTION 'a392_editor_anchor_drift' USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(definition, old_fragment, new_fragment);
END
$a392_editor$;

-- 8. Старая команда набора (214) не создаёт вторую заявку рядом с программным выбором той же программы: отказ
--    `catalog_preparation_intake_unavailable` (на проде недостижимо — у наборов нет `id`; страховка до среза 3).
DO $a392_intake_command$
DECLARE definition TEXT; old_fragment TEXT; new_fragment TEXT;
BEGIN
  SELECT pg_get_functiondef(
    'platform_private.select_catalog_intake(uuid,uuid,uuid,text,uuid,bigint,uuid,boolean)'::REGPROCEDURE) INTO definition;
  old_fragment := $old$    IF c.id IS NULL OR c.state IS DISTINCT FROM 'active' OR c.portal_activated_at IS NULL
    THEN RAISE EXCEPTION 'catalog_preparation_case_ineligible' USING ERRCODE = 'PT409'; END IF;$old$;
  new_fragment := $new$    IF EXISTS (SELECT 1 FROM platform_private.catalog_preparation_bindings programme
      WHERE programme.organization_id = p_organization_id AND programme.student_case_id = p_student_case_id
        AND programme.institution_id = p_catalog_institution_id AND programme.program_id = p_program_id
        AND programme.intake_id IS NULL)
    THEN RAISE EXCEPTION 'catalog_preparation_intake_unavailable' USING ERRCODE = 'PT409'; END IF;
$new$ || old_fragment;
  IF (length(definition) - length(replace(definition, old_fragment, ''))) / length(old_fragment) <> 1 THEN
    RAISE EXCEPTION 'a392_intake_command_anchor_drift' USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(definition, old_fragment, new_fragment);
END
$a392_intake_command$;

-- 9. Досье дела для ИИ-агента (382): у программного выбора нет набора каталога — подпись набора берётся из поля дела
--    «Набор» (как у ручной заявки), `intake_identity` = 'missing'. Привязка набора — как прежде.
DO $a392_dossier$
DECLARE definition TEXT; old_fragment TEXT; new_fragment TEXT;
BEGIN
  SELECT pg_get_functiondef('platform_private.ai_agent_case_dossier_build(uuid,uuid,integer)'::REGPROCEDURE) INTO definition;
  old_fragment := $old$u.created_at, b.application_id IS NOT NULL AS has_binding,
      CASE WHEN b.application_id IS NOT NULL$old$;
  new_fragment := $new$u.created_at, b.intake_id IS NOT NULL AS has_binding,
      CASE WHEN b.intake_id IS NOT NULL$new$;
  IF (length(definition) - length(replace(definition, old_fragment, ''))) / length(old_fragment) <> 1 THEN
    RAISE EXCEPTION 'a392_dossier_anchor_drift' USING ERRCODE = '55000';
  END IF;
  definition := replace(definition, old_fragment, new_fragment);
  old_fragment := $old$ELSE NULLIF(platform_private.ai_agent_dossier_cut(btrim(COALESCE(s.intake, '')), 60), '') END AS intake_label$old$;
  new_fragment := $new$ELSE COALESCE(NULLIF(platform_private.ai_agent_dossier_cut(btrim(COALESCE(u.intake_label, '')), 60), ''),
          NULLIF(platform_private.ai_agent_dossier_cut(btrim(COALESCE(s.intake, '')), 60), '')) END AS intake_label$new$;
  IF (length(definition) - length(replace(definition, old_fragment, ''))) / length(old_fragment) <> 1 THEN
    RAISE EXCEPTION 'a392_dossier_anchor_drift' USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(definition, old_fragment, new_fragment);
END
$a392_dossier$;

-- 10. «Набор» и срок вуза у заявки — необязательные, заполняет куратор.
ALTER TABLE platform.university_applications
  ADD COLUMN intake_label TEXT NULL
    CONSTRAINT university_applications_intake_label_check
    CHECK (intake_label IS NULL OR (char_length(intake_label) BETWEEN 1 AND 120
      AND intake_label = btrim(intake_label) AND intake_label !~ '[[:cntrl:]]'));

-- Триггер 214: выбор программы по-прежнему неизменен (вуз, название, программа, страна, степень, итоговый статус), а срок
-- вуза теперь правит куратор — он больше не часть выбора.
CREATE OR REPLACE FUNCTION platform_private.guard_catalog_preparation_application()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM platform_private.catalog_preparation_bindings b
    WHERE b.application_id = OLD.id AND b.organization_id = OLD.organization_id) THEN
    IF ROW(NEW.catalog_institution_id, NEW.institution_name, NEW.program_name, NEW.country, NEW.degree)
       IS DISTINCT FROM ROW(OLD.catalog_institution_id, OLD.institution_name, OLD.program_name, OLD.country, OLD.degree)
    THEN RAISE EXCEPTION 'catalog_preparation_binding_immutable' USING ERRCODE = '55000'; END IF;
    IF OLD.status IN ('rejected','enrolled','withdrawn','closed')
      AND NEW.status NOT IN ('rejected','enrolled','withdrawn','closed')
    THEN RAISE EXCEPTION 'catalog_preparation_terminal' USING ERRCODE = 'PT409'; END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION platform.update_university_application_intake_v1(
  p_organization_id UUID, p_university_application_id UUID, p_intake_label TEXT,
  p_university_deadline_on DATE, p_expected_version BIGINT, p_request_id UUID
) RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor RECORD; target_case_id UUID; application_row platform.university_applications%ROWTYPE;
  label TEXT := NULLIF(btrim(p_intake_label), ''); replay_shape JSONB; replayed JSONB; result JSONB;
  next_version BIGINT; changed_at TIMESTAMPTZ;
  fixed_reason CONSTANT TEXT := 'University application intake and deadline updated';
BEGIN
  -- Строгая запись: пустая строка — «нет набора»; длинный текст, управляющие символы и бесконечная дата — отказ.
  IF p_organization_id IS NULL OR p_university_application_id IS NULL OR p_request_id IS NULL
    OR p_expected_version IS NULL OR p_expected_version < 1
    OR (p_intake_label IS NOT NULL AND (p_intake_label ~ '[[:cntrl:]]' OR char_length(p_intake_label) > 120))
    OR (p_university_deadline_on IS NOT NULL AND (NOT pg_catalog.isfinite(p_university_deadline_on)
      OR p_university_deadline_on NOT BETWEEN DATE '2000-01-01' AND DATE '2100-12-31'))
  THEN RAISE EXCEPTION 'application_intake_invalid' USING ERRCODE = '22023'; END IF;
  PERFORM platform_private.lock_p2d_request(p_request_id);
  PERFORM 1 FROM platform_private.require_domain_actor(p_organization_id, 'application.manage');
  SELECT application.student_case_id INTO target_case_id FROM platform.university_applications application
    WHERE application.organization_id = p_organization_id AND application.id = p_university_application_id;
  IF target_case_id IS NULL THEN RAISE EXCEPTION 'University application is unavailable' USING ERRCODE = '42501'; END IF;
  SELECT * INTO actor FROM platform_private.require_case_operator(p_organization_id, target_case_id, 'application.manage');
  replay_shape := jsonb_build_object('organization_id', p_organization_id,
    'university_application_id', p_university_application_id, 'intake_label', label,
    'university_deadline_on', p_university_deadline_on, 'expected_version', p_expected_version::TEXT,
    'request_id', p_request_id, 'actor_membership_id', actor.actor_membership_id);
  replayed := platform_private.replay_audit(p_request_id, 'application.details.update', 'university_application',
    p_university_application_id, fixed_reason, replay_shape);
  IF replayed IS NOT NULL THEN RETURN replayed; END IF;
  -- Порядок блокировок, как у правки заявки (118): дело, затем строки заявок дела; права проверяются снова после ожидания.
  PERFORM 1 FROM platform.student_cases c WHERE c.organization_id = p_organization_id AND c.id = target_case_id FOR UPDATE;
  PERFORM application.id FROM platform.university_applications application
    WHERE application.organization_id = p_organization_id AND application.student_case_id = target_case_id
    ORDER BY application.id FOR UPDATE;
  SELECT * INTO application_row FROM platform.university_applications application
    WHERE application.organization_id = p_organization_id AND application.id = p_university_application_id;
  IF application_row.id IS NULL OR application_row.student_case_id IS DISTINCT FROM target_case_id
  THEN RAISE EXCEPTION 'University application is unavailable' USING ERRCODE = '42501'; END IF;
  SELECT * INTO actor FROM platform_private.require_case_operator(p_organization_id, target_case_id, 'application.manage');
  IF application_row.version <> p_expected_version OR application_row.version = 9223372036854775807
  THEN RAISE EXCEPTION 'admissions_version_conflict' USING ERRCODE = 'PT409'; END IF;
  IF application_row.intake_label IS NOT DISTINCT FROM label
    AND application_row.university_deadline_on IS NOT DISTINCT FROM p_university_deadline_on
  THEN RAISE EXCEPTION 'application_intake_unchanged' USING ERRCODE = '22023'; END IF;
  UPDATE platform.university_applications application
    SET intake_label = label, university_deadline_on = p_university_deadline_on, version = application_row.version + 1
    WHERE application.organization_id = p_organization_id AND application.id = p_university_application_id
    RETURNING application.version, application.updated_at INTO next_version, changed_at;
  result := replay_shape || jsonb_build_object('student_case_id', target_case_id, 'version', next_version::TEXT,
    'changed_at', changed_at);
  INSERT INTO platform.audit_events (organization_id, actor_kind, actor_profile_id, actor_principal, action,
    resource_type, resource_id, before_state, after_state, reason, request_id)
  VALUES (p_organization_id, 'user', actor.actor_profile_id, 'auth:' || actor.actor_auth_user_id::TEXT,
    'application.details.update', 'university_application', p_university_application_id,
    jsonb_build_object('intake_label', application_row.intake_label,
      'university_deadline_on', application_row.university_deadline_on, 'version', application_row.version::TEXT),
    result, fixed_reason, p_request_id);
  RETURN result;
END $$;

-- «Набор» заявок дела для карточки сотрудника (тот же круг, что читает заявки дела: case.read.full на дело).
CREATE FUNCTION platform.staff_case_application_intakes_v1(p_student_case_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE a RECORD; result JSONB;
BEGIN
  SELECT * INTO a FROM platform.current_actor_authority();
  IF a.membership_id IS NULL OR a.platform_role = 'student' OR p_student_case_id IS NULL
    OR NOT platform_private.staff_can_access_for_actor(a.organization_id, 'case.read.full', 'student_case', p_student_case_id)
  THEN RAISE EXCEPTION 'application_intake_unavailable' USING ERRCODE = '42501'; END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('applicationId', u.id, 'intakeLabel', u.intake_label) ORDER BY u.id), '[]'::JSONB)
    INTO result FROM platform.university_applications u
    WHERE u.organization_id = a.organization_id AND u.student_case_id = p_student_case_id;
  RETURN result;
END $$;

-- 7. «Лёгкий опрос» кабинета (309): версия раздела «Поступление» считается по v2, иначе выбор программы не обновит экран.
DO $a392_poll$
DECLARE definition TEXT; old_fragment TEXT; new_fragment TEXT;
BEGIN
  SELECT pg_get_functiondef('platform.student_portal_poll_v1(text)'::REGPROCEDURE) INTO definition;
  old_fragment := $old$'preparations:' || COALESCE(platform.student_catalog_preparations_v1(portal_case_id)::TEXT, '')$old$;
  new_fragment := $new$'preparations:' || COALESCE(platform.student_catalog_preparations_v2(portal_case_id)::TEXT, '')$new$;
  IF (length(definition) - length(replace(definition, old_fragment, ''))) / length(old_fragment) <> 1 THEN
    RAISE EXCEPTION 'a392_poll_anchor_drift' USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(definition, old_fragment, new_fragment);
END
$a392_poll$;

REVOKE ALL ON FUNCTION
  platform_private.catalog_program_binding_json(UUID),
  platform_private.select_catalog_program(UUID,UUID,UUID,TEXT,BIGINT,UUID,BOOLEAN),
  platform_private.catalog_program_preparations_for_case(UUID,UUID,BOOLEAN),
  platform.student_select_catalog_program_v1(UUID,UUID,TEXT,BIGINT,UUID),
  platform.staff_select_catalog_program_v1(UUID,UUID,UUID,TEXT,BIGINT,UUID),
  platform.student_catalog_preparations_v2(UUID),
  platform.staff_case_catalog_preparations_v2(UUID),
  platform.update_university_application_intake_v1(UUID,UUID,TEXT,DATE,BIGINT,UUID),
  platform.staff_case_application_intakes_v1(UUID)
FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION
  platform.student_select_catalog_program_v1(UUID,UUID,TEXT,BIGINT,UUID),
  platform.staff_select_catalog_program_v1(UUID,UUID,UUID,TEXT,BIGINT,UUID),
  platform.student_catalog_preparations_v2(UUID),
  platform.staff_case_catalog_preparations_v2(UUID),
  platform.update_university_application_intake_v1(UUID,UUID,TEXT,DATE,BIGINT,UUID),
  platform.staff_case_application_intakes_v1(UUID)
TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
