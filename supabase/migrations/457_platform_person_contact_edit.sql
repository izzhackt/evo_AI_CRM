-- Migration 457: исправить имя, телефон, почту (и направление лида) прямо в карточке лида или студента.
--
-- Просьба 23.12.2026 (голосовое сотрудника, переслал владелец; пересказ): нужна кнопка правки, чтобы исправить имя и другие
-- данные, если их внесли с ошибкой. До этого телефон и направление лида менялись только в боковой панели чата WhatsApp (439),
-- а имя и почту в CRM не мог исправить никто: их писало только создание лида (143, 281) и служебный импорт (287).
--
-- Что добавляется (данные; экран — тот же PR):
--  * platform.read_person_contact_v1(вид, id): текущие значения для формы;
--  * platform.update_person_contact_v1(вид, id, запрос, что видел редактор, что записать): одна запись целиком или отказ.
--  Обе — SECURITY INVOKER обёртки над SECURITY DEFINER функциями в `private` (образец 439).
--
-- Права проверяются ВНУТРИ, на самой записи: лид — lead.sales.workflow.manage (как 439), дело — profile.manage (как анкета, 160).
-- Студент не проходит никогда. Один отказ 42501 на «нет такой записи» и «нет доступа».
--
-- Имя одного человека лежит в нескольких местах: клиент, дело, анкета (preferred_display_name), кабинет (profiles.display_name).
-- Правка меняет имя карточки и те копии, где записано ТО ЖЕ имя (сравнение normalize_person_name). Другое имя не трогаем: клиентом
-- может быть записан родитель. Фамилия и имя как в паспорте (поля анкеты) — отдельная проверяемая анкета, их эта правка не меняет.
--
-- Телефон и почта — у клиента. Правила те же, что у 439 и 287: номер в виде «+код…»; номер или почта другого АКТИВНОГО клиента
-- не записываются (23505); те же advisory-замки контактов, что у создания лида. Номер можно заменить, но не стереть; почту
-- можно стереть, когда есть номер. Привязки переписок не меняются (почему — в 439).
-- У дела те же номер и почта записаны ещё и в анкете (mobile_phone, student_email), и карточка без открытого лида показывает
-- именно их. Поэтому правка из карточки студента меняет и анкету: где записано ТО ЖЕ значение, где пусто, а клиент — сам
-- студент, или когда клиента нет вовсе. Пишет прежняя команда проверки поля (160). Другое значение в анкете не трогаем: там
-- номер студента, а клиентом записан родитель; форме об этом говорят other_phone и other_email.
--
-- Проверяются и сверяются только изменённые поля: старое значение другого вида не мешает исправить имя, а «уже изменили»
-- (PT409) — только про то поле, которое пишем. Повтор того же request_id возвращает прежний ответ. В аудит идут названия
-- полей и последние 4 цифры номера, без имени и почты.
-- Forward-only. Повторный запуск: a457_already_applied (55000).
BEGIN;

DO $a457_guard$
BEGIN
  IF to_regprocedure('platform_private.staff_can_access(uuid,uuid,text,text,uuid)') IS NULL
    OR to_regprocedure('platform_private.admissions_direct_phone(text)') IS NULL
    OR to_regprocedure('platform_private.person_phone_match_keys(text)') IS NULL
    OR to_regprocedure('platform_private.normalize_person_name(text)') IS NULL
    OR to_regprocedure('platform_private.normalize_person_email(text)') IS NULL
    OR to_regprocedure('platform.review_student_profile_field(uuid,uuid,text,text,text,uuid,uuid,integer,bigint,text,uuid)') IS NULL
    OR to_regprocedure('platform.set_lead_phone_v1(uuid,uuid,text,text)') IS NULL THEN
    RAISE EXCEPTION 'a457_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
  IF to_regclass('platform_private.person_contact_edit_receipts') IS NOT NULL THEN
    RAISE EXCEPTION 'a457_already_applied' USING ERRCODE = '55000';
  END IF;
END
$a457_guard$;

CREATE TABLE platform_private.person_contact_edit_receipts (
  request_id UUID PRIMARY KEY,
  organization_id UUID NOT NULL REFERENCES platform.organizations(id) ON DELETE RESTRICT,
  actor_membership_id UUID NOT NULL,
  -- Что видел редактор и что записал: по ним правку можно вернуть. Клиентским ролям таблица не видна.
  payload JSONB NOT NULL,
  result JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp()
);
ALTER TABLE platform_private.person_contact_edit_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.person_contact_edit_receipts FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE platform_private.person_contact_edit_receipts FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;

-- ---------------------------------------------------------------------------
-- 1) Кто и что правит: действующий сотрудник с правом на эту запись, её клиент.
-- ---------------------------------------------------------------------------
CREATE FUNCTION private.person_contact_target(p_subject TEXT, p_subject_id UUID)
RETURNS TABLE (organization_id UUID, membership_id UUID, profile_id UUID, auth_user_id UUID, client_id UUID)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE target_organization UUID; target_client UUID;
BEGIN
  IF p_subject = 'lead' THEN
    SELECT l.organization_id, l.client_id INTO target_organization, target_client FROM platform.leads l WHERE l.id = p_subject_id;
  ELSIF p_subject = 'case' THEN
    SELECT c.organization_id, c.canonical_client_id INTO target_organization, target_client
      FROM platform.student_cases c WHERE c.id = p_subject_id;
  END IF;
  RETURN QUERY
  SELECT a.organization_id, a.membership_id, a.profile_id, a.auth_user_id, target_client
  FROM platform.current_actor_authority() a
  WHERE a.organization_id = target_organization AND a.membership_id IS NOT NULL
    AND a.platform_role IS DISTINCT FROM 'student'
    AND platform_private.staff_can_access(a.organization_id, a.membership_id,
      CASE p_subject WHEN 'lead' THEN 'lead.sales.workflow.manage' ELSE 'profile.manage' END,
      CASE p_subject WHEN 'lead' THEN 'lead' ELSE 'student_case' END, p_subject_id);
  IF NOT FOUND THEN RAISE EXCEPTION 'person_contact_forbidden' USING ERRCODE = '42501'; END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 2) Значения для формы.
-- ---------------------------------------------------------------------------
CREATE FUNCTION private.person_contact_profile_value(p_organization_id UUID, p_student_case_id UUID, p_field_key TEXT)
RETURNS TEXT LANGUAGE SQL STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT f.value FROM platform.student_profile_fields f
  WHERE f.organization_id = p_organization_id AND f.student_case_id = p_student_case_id AND f.field_key = p_field_key
$$;

CREATE FUNCTION private.read_person_contact_v1(p_subject TEXT, p_subject_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  target RECORD; client_row platform.clients%ROWTYPE; person_name TEXT; lead_direction TEXT;
  has_client BOOLEAN; has_profile BOOLEAN := FALSE; profile_phone TEXT; profile_email TEXT;
BEGIN
  SELECT * INTO target FROM private.person_contact_target(p_subject, p_subject_id);
  SELECT * INTO client_row FROM platform.clients c
    WHERE c.organization_id = target.organization_id AND c.id = target.client_id AND c.lifecycle_state = 'active';
  has_client := FOUND;
  IF p_subject = 'lead' THEN
    IF NOT has_client THEN RAISE EXCEPTION 'person_contact_no_client' USING ERRCODE = '55000'; END IF;
    person_name := client_row.display_name;
    SELECT l.interest_direction INTO lead_direction FROM platform.leads l
      WHERE l.organization_id = target.organization_id AND l.id = p_subject_id;
  ELSE
    SELECT c.student_display_name INTO person_name FROM platform.student_cases c
      WHERE c.organization_id = target.organization_id AND c.id = p_subject_id;
    has_profile := EXISTS (SELECT 1 FROM platform.student_profiles p
      WHERE p.organization_id = target.organization_id AND p.student_case_id = p_subject_id);
    profile_phone := private.person_contact_profile_value(target.organization_id, p_subject_id, 'mobile_phone');
    profile_email := private.person_contact_profile_value(target.organization_id, p_subject_id, 'student_email');
  END IF;
  RETURN jsonb_build_object('subject', p_subject, 'subject_id', p_subject_id, 'name', person_name,
    'phone', CASE WHEN has_client THEN client_row.phone ELSE profile_phone END,
    'email', CASE WHEN has_client THEN client_row.email ELSE profile_email END,
    'direction', lead_direction, 'contact', has_client OR has_profile,
    'other_phone', COALESCE(has_client AND platform_private.normalize_person_phone(profile_phone) <> client_row.normalized_phone, FALSE),
    'other_email', COALESCE(has_client AND platform_private.normalize_person_email(profile_email) <> client_row.normalized_email, FALSE));
END $$;

-- ---------------------------------------------------------------------------
-- 3) Запись.
-- ---------------------------------------------------------------------------
-- Ровно четыре ключа, каждый — строка или null.
CREATE FUNCTION private.person_contact_shape(p_value JSONB)
RETURNS BOOLEAN LANGUAGE SQL IMMUTABLE SET search_path = '' AS $$
  SELECT CASE WHEN jsonb_typeof(p_value) = 'object' THEN
    (SELECT count(*) = 4 AND bool_and(e.key IN ('name', 'phone', 'email', 'direction')
        AND jsonb_typeof(e.value) IN ('string', 'null') AND length(COALESCE(e.value #>> '{}', '')) <= 320)
      FROM jsonb_each(p_value) e)
    ELSE FALSE END
$$;

CREATE FUNCTION private.update_person_contact_v1(p_subject TEXT, p_subject_id UUID, p_request_id UUID, p_expected JSONB, p_values JSONB)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  target RECORD; field RECORD; client_row platform.clients%ROWTYPE; profile_id UUID; receipt platform_private.person_contact_edit_receipts%ROWTYPE;
  payload JSONB; answer JSONB; changed TEXT[] := ARRAY[]::TEXT[]; keys TEXT[]; lock_key TEXT;
  old_name TEXT; old_norm TEXT; new_name TEXT; old_phone TEXT; new_phone TEXT; old_email TEXT; new_email TEXT; old_direction TEXT;
  case_ids UUID[] := ARRAY[]::UUID[]; has_client BOOLEAN; own_client BOOLEAN; renames_client BOOLEAN;
  name_changed BOOLEAN; phone_changed BOOLEAN; email_changed BOOLEAN; direction_changed BOOLEAN;
BEGIN
  SELECT * INTO target FROM private.person_contact_target(p_subject, p_subject_id);
  IF p_request_id IS NULL OR private.person_contact_shape(p_expected) IS NOT TRUE OR private.person_contact_shape(p_values) IS NOT TRUE
  THEN RAISE EXCEPTION 'person_contact_invalid' USING ERRCODE = '22023'; END IF;
  payload := jsonb_build_object('subject', p_subject, 'subject_id', p_subject_id, 'expected', p_expected, 'values', p_values);

  PERFORM pg_advisory_xact_lock(hashtextextended('person-contact-request:' || p_request_id::TEXT, 0));
  SELECT * INTO receipt FROM platform_private.person_contact_edit_receipts r WHERE r.request_id = p_request_id;
  IF FOUND THEN
    IF receipt.organization_id <> target.organization_id OR receipt.actor_membership_id <> target.membership_id
      OR receipt.payload <> payload
    THEN RAISE EXCEPTION 'person_contact_request_conflict' USING ERRCODE = '22023'; END IF;
    RETURN receipt.result;
  END IF;

  name_changed := btrim(COALESCE(p_values ->> 'name', '')) IS DISTINCT FROM btrim(COALESCE(p_expected ->> 'name', ''));
  phone_changed := btrim(COALESCE(p_values ->> 'phone', '')) IS DISTINCT FROM btrim(COALESCE(p_expected ->> 'phone', ''));
  email_changed := btrim(COALESCE(p_values ->> 'email', '')) IS DISTINCT FROM btrim(COALESCE(p_expected ->> 'email', ''));
  direction_changed := NULLIF(p_values ->> 'direction', '') IS DISTINCT FROM NULLIF(p_expected ->> 'direction', '');

  -- Форма новых значений: только у того, что меняется.
  IF name_changed THEN
    new_name := btrim(regexp_replace(p_values ->> 'name', '[[:space:]]+', ' ', 'g'));
    IF new_name IS NULL OR length(new_name) NOT BETWEEN 1 AND 160 OR new_name ~ '[[:cntrl:]]'
    THEN RAISE EXCEPTION 'person_contact_name_invalid' USING ERRCODE = '22023'; END IF;
  END IF;
  IF phone_changed THEN
    new_phone := platform_private.admissions_direct_phone(NULLIF(btrim(p_values ->> 'phone'), ''));
    IF new_phone IS NULL THEN RAISE EXCEPTION 'person_contact_phone_invalid' USING ERRCODE = '22023'; END IF;
    keys := platform_private.person_phone_match_keys(new_phone);
  END IF;
  IF email_changed THEN
    new_email := NULLIF(btrim(p_values ->> 'email'), '');
    IF new_email IS NOT NULL
      AND platform_private.normalize_person_email(new_email) !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    THEN RAISE EXCEPTION 'person_contact_email_invalid' USING ERRCODE = '22023'; END IF;
  END IF;
  -- У дела направление меняет своя команда (292).
  IF direction_changed AND p_subject <> 'lead' THEN RAISE EXCEPTION 'person_contact_invalid' USING ERRCODE = '22023'; END IF;

  -- Замки контактов создания лида (143), импорта (281, 287) и правки номера (439), в том же порядке.
  FOR lock_key IN SELECT DISTINCT v FROM unnest(keys || platform_private.normalize_person_email(new_email)) v
    WHERE v IS NOT NULL ORDER BY v LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('manual-lead-contact:' || target.organization_id::TEXT || ':' || lock_key, 0));
  END LOOP;

  -- Порядок строк — как у 287: дела, анкета, клиент.
  PERFORM 1 FROM platform.student_cases c
    WHERE c.organization_id = target.organization_id
      AND (c.canonical_client_id = target.client_id OR (p_subject = 'case' AND c.id = p_subject_id))
    ORDER BY c.id FOR UPDATE;
  SELECT * INTO client_row FROM platform.clients c
    WHERE c.organization_id = target.organization_id AND c.id = target.client_id AND c.lifecycle_state = 'active' FOR UPDATE;
  has_client := FOUND;
  IF p_subject = 'case' THEN SELECT p.id INTO profile_id FROM platform.student_profiles p
    WHERE p.organization_id = target.organization_id AND p.student_case_id = p_subject_id; END IF;
  IF NOT has_client AND (p_subject = 'lead' OR ((phone_changed OR email_changed) AND profile_id IS NULL))
  THEN RAISE EXCEPTION 'person_contact_no_client' USING ERRCODE = '55000'; END IF;

  -- Имя.
  IF p_subject = 'lead' THEN old_name := client_row.display_name;
  ELSE SELECT c.student_display_name INTO old_name FROM platform.student_cases c
    WHERE c.organization_id = target.organization_id AND c.id = p_subject_id; END IF;
  old_norm := platform_private.normalize_person_name(old_name);
  own_client := has_client AND client_row.normalized_name = old_norm;
  IF name_changed THEN
    IF btrim(old_name) IS DISTINCT FROM btrim(p_expected ->> 'name') THEN RAISE EXCEPTION 'person_contact_stale' USING ERRCODE = 'PT409'; END IF;
    renames_client := own_client;
    SELECT COALESCE(array_agg(c.id), ARRAY[]::UUID[]) INTO case_ids FROM platform.student_cases c
      WHERE c.organization_id = target.organization_id
        AND ((p_subject = 'case' AND c.id = p_subject_id)
          OR (renames_client AND c.canonical_client_id = client_row.id
            AND platform_private.normalize_person_name(c.student_display_name) = old_norm));
    IF renames_client THEN
      UPDATE platform.clients c SET display_name = new_name, normalized_name = platform_private.normalize_person_name(new_name)
        WHERE c.organization_id = target.organization_id AND c.id = client_row.id;
    END IF;
    UPDATE platform.student_cases c SET student_display_name = new_name
      WHERE c.organization_id = target.organization_id AND c.id = ANY (case_ids);
    UPDATE platform.student_profiles p SET preferred_display_name = new_name, revision = p.revision + 1,
        updated_by_membership_id = target.membership_id,
        updated_at = GREATEST(clock_timestamp(), p.updated_at + INTERVAL '1 microsecond')
      WHERE p.organization_id = target.organization_id AND p.student_case_id = ANY (case_ids)
        AND platform_private.normalize_person_name(p.preferred_display_name) = platform_private.normalize_person_name(left(old_name, 160));
    UPDATE platform.profiles p SET display_name = new_name
      FROM platform.student_cases c
      JOIN platform.organization_memberships m ON m.organization_id = c.organization_id AND m.id = c.student_membership_id
        AND m."current_role" = 'student'
      WHERE c.organization_id = target.organization_id AND c.id = ANY (case_ids) AND p.id = m.profile_id
        AND platform_private.normalize_person_name(p.display_name) = old_norm;
    changed := changed || 'name'::TEXT;
  END IF;

  -- Телефон.
  IF phone_changed THEN
    old_phone := CASE WHEN has_client THEN client_row.normalized_phone ELSE platform_private.normalize_person_phone(
      private.person_contact_profile_value(target.organization_id, p_subject_id, 'mobile_phone')) END;
    IF old_phone IS DISTINCT FROM platform_private.normalize_person_phone(NULLIF(btrim(p_expected ->> 'phone'), ''))
    THEN RAISE EXCEPTION 'person_contact_stale' USING ERRCODE = 'PT409'; END IF;
    IF has_client AND EXISTS (SELECT 1 FROM platform.clients o
      WHERE o.organization_id = target.organization_id AND o.lifecycle_state = 'active' AND o.id <> client_row.id
        AND o.normalized_phone = ANY (keys))
    THEN RAISE EXCEPTION 'person_contact_phone_taken' USING ERRCODE = '23505'; END IF;
    UPDATE platform.clients c SET phone = new_phone, normalized_phone = new_phone
      WHERE c.organization_id = target.organization_id AND c.id = client_row.id;
    changed := changed || 'phone'::TEXT;
  END IF;

  -- Почта.
  IF email_changed THEN
    old_email := CASE WHEN has_client THEN client_row.normalized_email ELSE platform_private.normalize_person_email(
      private.person_contact_profile_value(target.organization_id, p_subject_id, 'student_email')) END;
    IF old_email IS DISTINCT FROM platform_private.normalize_person_email(NULLIF(btrim(p_expected ->> 'email'), ''))
    THEN RAISE EXCEPTION 'person_contact_stale' USING ERRCODE = 'PT409'; END IF;
    IF has_client AND new_email IS NULL AND COALESCE(new_phone, client_row.normalized_phone) IS NULL
    THEN RAISE EXCEPTION 'person_contact_email_invalid' USING ERRCODE = '22023'; END IF;
    IF has_client AND new_email IS NOT NULL AND EXISTS (SELECT 1 FROM platform.clients o
      WHERE o.organization_id = target.organization_id AND o.lifecycle_state = 'active' AND o.id <> client_row.id
        AND o.normalized_email = platform_private.normalize_person_email(new_email))
    THEN RAISE EXCEPTION 'person_contact_email_taken' USING ERRCODE = '23505'; END IF;
    UPDATE platform.clients c SET email = new_email, normalized_email = platform_private.normalize_person_email(new_email)
      WHERE c.organization_id = target.organization_id AND c.id = client_row.id;
    changed := changed || 'email'::TEXT;
  END IF;

  -- Та же пара значений в анкете этого дела (правило — в шапке файла).
  FOR field IN SELECT f.* FROM (VALUES
      ('mobile_phone', phone_changed, old_phone, new_phone, 'person_contact_phone_invalid',
        platform_private.normalize_person_phone(private.person_contact_profile_value(target.organization_id, p_subject_id, 'mobile_phone'))),
      ('student_email', email_changed, old_email, new_email, 'person_contact_email_invalid',
        platform_private.normalize_person_email(private.person_contact_profile_value(target.organization_id, p_subject_id, 'student_email')))
    ) AS f(key, is_changed, old_value, new_value, refusal, stored)
    WHERE profile_id IS NOT NULL AND f.is_changed AND (NOT has_client OR f.stored = f.old_value OR (f.stored IS NULL AND own_client))
  LOOP
    BEGIN
      PERFORM platform.review_student_profile_field(target.organization_id, p_subject_id, field.key,
        CASE WHEN field.new_value IS NULL THEN 'clear' ELSE 'confirm' END, field.new_value, NULL, NULL, NULL,
        (SELECT p.revision FROM platform.student_profiles p WHERE p.organization_id = target.organization_id AND p.id = profile_id),
        'Контакт исправлен в карточке студента', md5('person-contact:' || field.key || ':' || p_request_id::TEXT)::UUID);
    EXCEPTION WHEN invalid_parameter_value THEN
      RAISE EXCEPTION USING MESSAGE = field.refusal, ERRCODE = '22023';
    END;
  END LOOP;

  -- Направление лида: список кодов один — CHECK колонки (143).
  IF direction_changed THEN
    SELECT l.interest_direction INTO old_direction FROM platform.leads l
      WHERE l.organization_id = target.organization_id AND l.id = p_subject_id FOR UPDATE;
    IF old_direction IS DISTINCT FROM NULLIF(p_expected ->> 'direction', '')
    THEN RAISE EXCEPTION 'person_contact_stale' USING ERRCODE = 'PT409'; END IF;
    BEGIN
      UPDATE platform.leads l SET interest_direction = NULLIF(p_values ->> 'direction', '')
        WHERE l.organization_id = target.organization_id AND l.id = p_subject_id;
    EXCEPTION WHEN check_violation THEN
      RAISE EXCEPTION 'person_contact_invalid' USING ERRCODE = '22023';
    END;
    changed := changed || 'direction'::TEXT;
  END IF;

  IF cardinality(changed) > 0 THEN
    INSERT INTO platform.audit_events(organization_id, actor_kind, actor_profile_id, actor_principal, action,
        resource_type, resource_id, before_state, after_state, reason, request_id)
      VALUES (target.organization_id, 'user', target.profile_id, 'auth:' || target.auth_user_id::TEXT,
        CASE p_subject WHEN 'lead' THEN 'lead.contact.update' ELSE 'student.contact.update' END,
        CASE p_subject WHEN 'lead' THEN 'lead' ELSE 'student_case' END, p_subject_id,
        jsonb_strip_nulls(jsonb_build_object('fields', to_jsonb(changed),
          'phone_last4', CASE WHEN phone_changed THEN right(regexp_replace(COALESCE(old_phone, ''), '[^0-9]', '', 'g'), 4) END,
          'interest_direction', CASE WHEN direction_changed THEN old_direction END)),
        jsonb_strip_nulls(jsonb_build_object('fields', to_jsonb(changed),
          'phone_last4', CASE WHEN phone_changed THEN right(new_phone, 4) END,
          'interest_direction', CASE WHEN direction_changed THEN NULLIF(p_values ->> 'direction', '') END)),
        'Contact details corrected on the card', md5('person-contact:' || p_request_id::TEXT)::UUID);
  END IF;

  answer := jsonb_build_object('status', 'saved', 'request_id', p_request_id, 'changed', to_jsonb(changed),
    'contact', private.read_person_contact_v1(p_subject, p_subject_id));
  INSERT INTO platform_private.person_contact_edit_receipts(request_id, organization_id, actor_membership_id, payload, result)
    VALUES (p_request_id, target.organization_id, target.membership_id, payload, answer);
  RETURN answer;
END $$;

-- ---------------------------------------------------------------------------
-- 4) Входы для CRM.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.read_person_contact_v1(p_subject TEXT, p_subject_id UUID)
RETURNS JSONB LANGUAGE SQL STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT private.read_person_contact_v1(p_subject, p_subject_id)
$$;
CREATE FUNCTION platform.update_person_contact_v1(p_subject TEXT, p_subject_id UUID, p_request_id UUID, p_expected JSONB, p_values JSONB)
RETURNS JSONB LANGUAGE SQL VOLATILE SECURITY INVOKER SET search_path = '' AS $$
  SELECT private.update_person_contact_v1(p_subject, p_subject_id, p_request_id, p_expected, p_values)
$$;
COMMENT ON FUNCTION platform.read_person_contact_v1(TEXT, UUID) IS
  '457: the name, phone, e-mail (and the lead''s direction) of a lead or a student case for the edit form. No access or no such record: 42501.';
COMMENT ON FUNCTION platform.update_person_contact_v1(TEXT, UUID, UUID, JSONB, JSONB) IS
  '457: correct the name, phone, e-mail (and the lead''s direction) from the card, all or nothing. Copies of the same name on the client, the case, the profile and the cabinet follow; from a case, so do the same number and e-mail in the profile. Another active client''s number or e-mail 23505, stale value PT409, no access 42501; idempotent by request id.';

REVOKE ALL ON FUNCTION private.person_contact_target(TEXT, UUID), private.person_contact_profile_value(UUID, UUID, TEXT), private.person_contact_shape(JSONB),
  private.read_person_contact_v1(TEXT, UUID), private.update_person_contact_v1(TEXT, UUID, UUID, JSONB, JSONB),
  platform.read_person_contact_v1(TEXT, UUID), platform.update_person_contact_v1(TEXT, UUID, UUID, JSONB, JSONB)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION
  private.read_person_contact_v1(TEXT, UUID), private.update_person_contact_v1(TEXT, UUID, UUID, JSONB, JSONB),
  platform.read_person_contact_v1(TEXT, UUID), platform.update_person_contact_v1(TEXT, UUID, UUID, JSONB, JSONB)
  TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
