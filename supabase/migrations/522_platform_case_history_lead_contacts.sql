-- ============================================================
-- 522_platform_case_history_lead_contacts.sql
--
-- Проверка CRM 30.12.2026, п. 35: имя, телефон или почту меняют в карточке лида (457) или телефон в карточке лида в Inbox
-- (439), а у этого человека уже есть дело студента. Дело показывает новые контакты, а в его «Истории» строки не было:
-- событие писалось только на лид. Теперь такая правка пишет на каждое дело этого клиента то же событие, что правка из
-- карточки дела (`student.contact.update`), и «История» показывает «Изменены контакты» с автором. В событии только названия
-- полей: ни имени, ни почты, ни цифр номера. Правка одного направления лида строки в деле не даёт.
--
-- Кто может менять контакты и кто читает «Историю», не меняется. Тела двух функций правятся по фрагменту с проверкой md5;
-- подписи, права и владельцы не меняются. Прежние правки задним числом не добавляются.
-- Forward-only: повтор отказывает case_history_lead_contacts_already_applied.
-- ============================================================

BEGIN;

DO $case_history_lead_contacts_guard$
DECLARE
  anchor RECORD;
BEGIN
  IF to_regprocedure('platform_private.record_client_case_contact_change(uuid,uuid,uuid,uuid,text[],uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'case_history_lead_contacts_already_applied' USING ERRCODE = '55000';
  END IF;
  -- Строку «Изменены контакты» показывает «История» после 517.
  IF COALESCE((SELECT pg_catalog.strpos(p.prosrc, 'student.contact.update') FROM pg_catalog.pg_proc AS p
    WHERE p.oid = to_regprocedure('private.staff_student_case_activity(uuid,integer,timestamp with time zone,uuid)')), 0) = 0 THEN
    RAISE EXCEPTION 'case_history_lead_contacts_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
  FOR anchor IN SELECT * FROM (VALUES
    ('private.update_person_contact_v1(text,uuid,uuid,jsonb,jsonb)', 'f9433e62cb010f0d574a01476e47f505'),
    ('private.set_lead_phone_v1(uuid,uuid,text,text)', '838fb15dbdc07a9caa395e4772c50027')
  ) AS anchors(signature, body_md5)
  LOOP
    IF (SELECT pg_catalog.md5(p.prosrc) FROM pg_catalog.pg_proc AS p WHERE p.oid = to_regprocedure(anchor.signature))
      IS DISTINCT FROM anchor.body_md5 THEN
      RAISE EXCEPTION 'case_history_lead_contacts_anchor_drift: %', anchor.signature USING ERRCODE = '55000';
    END IF;
  END LOOP;
END
$case_history_lead_contacts_guard$;

-- По событию на каждое дело клиента: контакты клиента показывают все они. request_id в журнале уникален — он свой у дела.
CREATE FUNCTION platform_private.record_client_case_contact_change(
  p_organization_id UUID, p_client_id UUID, p_actor_profile_id UUID, p_auth_user_id UUID, p_fields TEXT[], p_request_id UUID
)
RETURNS VOID
LANGUAGE sql
VOLATILE
SET search_path = ''
AS $$
  INSERT INTO platform.audit_events(organization_id, actor_kind, actor_profile_id, actor_principal, action,
      resource_type, resource_id, before_state, after_state, reason, request_id)
  SELECT p_organization_id, 'user', p_actor_profile_id, 'auth:' || p_auth_user_id::TEXT, 'student.contact.update',
    'student_case', c.id, jsonb_build_object('fields', to_jsonb(p_fields)), jsonb_build_object('fields', to_jsonb(p_fields)),
    'Contact details corrected on the lead card', md5('case-contact:' || p_request_id::TEXT || ':' || c.id::TEXT)::UUID
  FROM platform.student_cases AS c
  WHERE c.organization_id = p_organization_id AND c.canonical_client_id = p_client_id
$$;
REVOKE ALL ON FUNCTION platform_private.record_client_case_contact_change(UUID, UUID, UUID, UUID, TEXT[], UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;

-- Якорь обязан встретиться ровно один раз.
CREATE FUNCTION pg_temp.case_contacts_replace(p_signature TEXT, p_old TEXT, p_new TEXT)
RETURNS VOID
LANGUAGE plpgsql
AS $$
DECLARE
  body TEXT := pg_catalog.pg_get_functiondef(p_signature::REGPROCEDURE);
BEGIN
  IF pg_catalog.length(body) - pg_catalog.length(pg_catalog.replace(body, p_old, '')) <> pg_catalog.length(p_old) THEN
    RAISE EXCEPTION 'case_history_lead_contacts_replace_drift: %', p_signature USING ERRCODE = '55000';
  END IF;
  EXECUTE pg_catalog.replace(body, p_old, p_new);
END
$$;

-- 1. «Изменить» в карточке лида. Правка из карточки дела свою строку уже пишет.
SELECT pg_temp.case_contacts_replace(
  'private.update_person_contact_v1(text,uuid,uuid,jsonb,jsonb)',
$was$  answer := jsonb_build_object('status', 'saved', 'request_id', p_request_id, 'changed', to_jsonb(changed),$was$,
$new$  -- 522: правка из карточки лида видна в «Истории» дел этого человека.
  IF p_subject = 'lead' AND changed && ARRAY['name','phone','email']::TEXT[] THEN
    PERFORM platform_private.record_client_case_contact_change(target.organization_id, target.client_id, target.profile_id,
      target.auth_user_id, array_remove(changed, 'direction'), p_request_id);
  END IF;

  answer := jsonb_build_object('status', 'saved', 'request_id', p_request_id, 'changed', to_jsonb(changed),$new$);

-- 2. Телефон из карточки лида в Inbox: только когда номер действительно изменился.
SELECT pg_temp.case_contacts_replace(
  'private.set_lead_phone_v1(uuid,uuid,text,text)',
$was$        'Phone corrected on the lead card', md5('lead-contact:phone:' || p_request_id::TEXT)::UUID);$was$,
$new$        'Phone corrected on the lead card', md5('lead-contact:phone:' || p_request_id::TEXT)::UUID);
    -- 522: и в «Истории» дел этого человека.
    PERFORM platform_private.record_client_case_contact_change(actor.organization_id, client_row.id, actor.profile_id,
      actor.auth_user_id, ARRAY['phone']::TEXT[], p_request_id);$new$);

COMMIT;
