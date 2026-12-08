-- ============================================================
-- 415_platform_whatsapp_full_phone.sql
--
-- «Продажи → WhatsApp»: полный номер клиента в списке чатов и в шапке чата (решение владельца 09.12.2026: «Да, полный
-- номер»). С 278 читатель platform.staff_whatsapp_contacts отдавал номер, скрытый до кода страны и последних шести цифр
-- («+996 ••• 12 46 64»). Теперь сотрудник, которому можно читать клиента этого чата (тот же
-- private.platform_can_read_canonical_client, что уже открывает ему набранное имя клиента и карточку лида с полным
-- номером), получает номер целиком: «+996 555 12 46 64». Остальные, кто читает чат без права на клиента (261), видят
-- прежнюю маску.
--
-- Меняется только ветка WAHA внутри platform_private.waha_conversation_contact (тело — ровно живое определение 325,
-- кроме строки номера). Ветка Wazzup (wazzup_conversation_contact), сигнатуры, права и маска 278 не тронуты.
--
-- Защита: если тело функции разошлось с тем, под которое написана миграция, она падает и ничего не меняет.
-- Forward-only: повтор — a415_already_applied. Хук набора в scripts/test-runners/test-postgres-authorization.sh привязан
-- к имени файла.
-- ============================================================

BEGIN;

DO $a415_guard$
BEGIN
  IF to_regprocedure('platform_private.whatsapp_full_phone(text)') IS NOT NULL THEN
    RAISE EXCEPTION 'a415_already_applied' USING ERRCODE = '55000';
  END IF;
  IF (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc AS p
      WHERE p.oid = 'platform_private.waha_conversation_contact(uuid,uuid)'::regprocedure)
     IS DISTINCT FROM '055f316e6d30ef57342d1f4818f5ba6f' THEN
    RAISE EXCEPTION 'a415_body_drift: platform_private.waha_conversation_contact is not the 325 definition'
      USING ERRCODE = '55000';
  END IF;
END
$a415_guard$;

-- «+996 555 12 46 64»: код страны (как в маске 278), остаток, последние шесть цифр парами справа.
CREATE FUNCTION platform_private.whatsapp_full_phone(
  p_digits TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
STRICT
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  country_length INTEGER;
  national TEXT;
  head TEXT;
  tail TEXT;
  grouped TEXT := '';
BEGIN
  IF p_digits !~ '^[1-9][0-9]{6,14}$' THEN
    RETURN NULL;
  END IF;

  country_length := CASE
    WHEN left(p_digits, 1) IN ('1', '7') THEN 1
    WHEN left(p_digits, 2) IN (
      '20', '27', '30', '31', '32', '33', '34', '36', '39', '40', '41', '43',
      '44', '45', '46', '47', '48', '49', '51', '52', '53', '54', '55', '56',
      '57', '58', '60', '61', '62', '63', '64', '65', '66', '81', '82', '84',
      '86', '90', '91', '92', '93', '94', '95', '98'
    ) THEN 2
    ELSE 3
  END;
  national := substr(p_digits, country_length + 1);
  tail := right(national, LEAST(6, length(national)));
  head := left(national, length(national) - length(tail));

  WHILE length(tail) > 2 LOOP
    grouped := ' ' || right(tail, 2) || grouped;
    tail := left(tail, length(tail) - 2);
  END LOOP;

  RETURN '+' || left(p_digits, country_length)
    || CASE WHEN head = '' THEN '' ELSE ' ' || head END
    || ' ' || tail || grouped;
END
$$;

CREATE OR REPLACE FUNCTION platform_private.waha_conversation_contact(p_organization_id uuid, p_conversation_id uuid)
 RETURNS TABLE(contact_name text, contact_phone text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  conversation platform.communication_conversations%ROWTYPE;
  client_name TEXT;
  client_digits TEXT;
  digits TEXT;
BEGIN
  SELECT candidate.*
  INTO conversation
  FROM platform.communication_conversations AS candidate
  WHERE candidate.organization_id = p_organization_id
    AND candidate.id = p_conversation_id;

  -- 325: беседа Wazzup: номер из привязки чата, имя из профиля Wazzup.
  IF conversation.id IS NOT NULL AND conversation.wazzup_channel_id IS NOT NULL THEN
    RETURN QUERY SELECT w.contact_name, w.contact_phone
    FROM platform_private.wazzup_conversation_contact(p_organization_id, p_conversation_id) AS w;
    RETURN;
  END IF;

  IF conversation.id IS NULL
    OR conversation.waha_session_name IS NULL
    OR NOT platform_private.waha_generated_conversation_subject(
      conversation.subject,
      conversation.id
    )
  THEN
    RETURN;
  END IF;

  digits := platform_private.waha_conversation_phone_digits(
    p_organization_id,
    p_conversation_id
  );
  IF digits IS NULL
    OR (
      conversation.subject ~ '^WhatsApp ••••[0-9]{4}$'
      AND right(digits, 4) <> right(conversation.subject, 4)
    )
  THEN
    RETURN;
  END IF;

  SELECT btrim(client.display_name),
    NULLIF(regexp_replace(COALESCE(client.normalized_phone, ''), '[^0-9]', '', 'g'), '')
  INTO client_name, client_digits
  FROM platform.clients AS client
  WHERE client.organization_id = p_organization_id
    AND client.id = conversation.canonical_client_id;

  -- A typed or captured client name only for a member who may read that
  -- client; everyone else who reads the chat sees the profile name.
  IF client_name IS NOT NULL
    AND NOT platform_private.waha_generated_client_name(
      client_name,
      COALESCE(client_digits, digits),
      conversation.subject,
      conversation.id
    )
    AND COALESCE(
      private.platform_can_read_canonical_client(
        p_organization_id,
        conversation.canonical_client_id
      ),
      FALSE
    )
  THEN
    contact_name := client_name;
  ELSE
    contact_name := platform_private.waha_conversation_push_name(
      p_organization_id,
      p_conversation_id
    );
  END IF;
  -- 415: the whole number for a member who may read the chat's client, the 278 mask for everyone else.
  IF conversation.canonical_client_id IS NOT NULL
    AND COALESCE(
      private.platform_can_read_canonical_client(
        p_organization_id,
        conversation.canonical_client_id
      ),
      FALSE
    )
  THEN
    contact_phone := platform_private.whatsapp_full_phone(digits);
  ELSE
    contact_phone := platform_private.whatsapp_masked_phone(digits);
  END IF;
  RETURN NEXT;
END
$function$;

REVOKE ALL ON FUNCTION
  platform_private.whatsapp_full_phone(TEXT),
  platform_private.waha_conversation_contact(UUID, UUID)
FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;

COMMENT ON FUNCTION platform_private.whatsapp_full_phone(TEXT) IS
  'Migration 415: the whole number «+996 555 12 46 64» (country code as in the 278 mask, the rest, the last six digits in pairs).';

COMMIT;
