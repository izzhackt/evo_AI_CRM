-- ============================================================
-- 416_platform_full_phone_everywhere.sql
--
-- Полный номер клиента везде, где сотрудник и так читает строку (решение владельца 09.12.2026: «никаких ••••7654 и
-- +996 ••• 12 46 64»). Правило одно: кто может прочитать строку (чат, звонок, лид), видит номер целиком; нового доступа
-- миграция никому не даёт, проверки доступа внутри функций не тронуты.
--
-- Меняются пять читателей (в каждом заменена только строка номера; формат — platform_private.whatsapp_full_phone, 415):
--   1. platform_private.waha_conversation_contact (415): номер целиком каждому, кто читает чат (platform.staff_whatsapp_contacts
--      уже отбирает чаты проверкой communication.read.full). Раньше тем, кому нельзя читать клиента чата (261), оставалась
--      маска 278; эта ветка уходит. Имя клиента по-прежнему только тому, кому можно читать клиента;
--   2. platform_private.wazzup_conversation_contact (325): то же для чатов Wazzup;
--   3. platform.telephony_lead_calls_v1 (295) и platform.telephony_lead_calls_batch_v1 (368): номер звонка в «Ленте» лида
--      и в строке «Заявок» (видимость строки — lead.read, как была);
--   4. platform.telephony_report_v1 (301): номер в списке пропущенных «Отчёта продаж» (право telephony.report.read.*).
--
-- Не меняется (так решено): маска для ИИ-агента (platform_private.ai_agent_mask_phone, phone_masked в 317/319/382) — этот
-- текст уходит модели и на экран не попадает; имена, которые уже записала база («Звонок +996 ••• 12 46 64», «WhatsApp
-- ••••7654»), — на экране их заменяет код по номеру клиента строки, сами записи не переписываются; тексты уже созданных
-- задач; номер своего канала Wazzup («••••1234» в заголовке канала — номер нашей линии, не клиента).
--
-- Защита: тела всех пяти функций сверяются по md5 с живыми определениями (415, 325, 295+316, 368, 301+304); если хоть одна
-- разошлась, миграция падает и ничего не меняет. Подстановка идёт по pg_get_functiondef с точным числом совпадений.
-- Forward-only: повтор — a416_already_applied. Хук набора в scripts/test-runners/test-postgres-authorization.sh привязан
-- к имени файла.
-- ============================================================

BEGIN;

DO $a416_guard$
BEGIN
  IF obj_description('platform_private.waha_conversation_contact(uuid,uuid)'::regprocedure, 'pg_proc') LIKE 'Migration 416:%' THEN
    RAISE EXCEPTION 'a416_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform_private.whatsapp_full_phone(text)') IS NULL THEN
    RAISE EXCEPTION 'a416_anchor_missing: platform_private.whatsapp_full_phone (415)' USING ERRCODE = '55000';
  END IF;
  IF (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc AS p
      WHERE p.oid = 'platform_private.waha_conversation_contact(uuid,uuid)'::regprocedure)
     IS DISTINCT FROM '898715fb69908b5785c2800824789155' THEN
    RAISE EXCEPTION 'a416_body_drift: platform_private.waha_conversation_contact is not the 415 definition'
      USING ERRCODE = '55000';
  END IF;
  IF (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc AS p
      WHERE p.oid = 'platform_private.wazzup_conversation_contact(uuid,uuid)'::regprocedure)
     IS DISTINCT FROM 'dffcd6bb54b0de2fbab0aa2e1a747bea' THEN
    RAISE EXCEPTION 'a416_body_drift: platform_private.wazzup_conversation_contact is not the 325 definition'
      USING ERRCODE = '55000';
  END IF;
  IF (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc AS p
      WHERE p.oid = 'platform.telephony_lead_calls_v1(uuid,uuid,integer,timestamptz,timestamptz)'::regprocedure)
     IS DISTINCT FROM 'a2a1a9bc5a217b51daab217ca83dba0b' THEN
    RAISE EXCEPTION 'a416_body_drift: platform.telephony_lead_calls_v1 is not the 316 definition'
      USING ERRCODE = '55000';
  END IF;
  IF (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc AS p
      WHERE p.oid = 'platform.telephony_lead_calls_batch_v1(uuid,uuid[],integer)'::regprocedure)
     IS DISTINCT FROM 'a056cdb226b10b9f66f2c104af82de87' THEN
    RAISE EXCEPTION 'a416_body_drift: platform.telephony_lead_calls_batch_v1 is not the 368 definition'
      USING ERRCODE = '55000';
  END IF;
  IF (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc AS p
      WHERE p.oid = 'platform.telephony_report_v1(uuid,date,date)'::regprocedure)
     IS DISTINCT FROM '37c861e6255adc99c9482e084d43e869' THEN
    RAISE EXCEPTION 'a416_body_drift: platform.telephony_report_v1 is not the 304 definition'
      USING ERRCODE = '55000';
  END IF;
END
$a416_guard$;

-- Подстановка в живое определение функции: ровно p_count совпадений, иначе откат (как a325_replace).
CREATE FUNCTION pg_temp.a416_replace(p_signature TEXT, p_old TEXT, p_new TEXT, p_count INTEGER)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE body TEXT; matches INTEGER;
BEGIN
  body := pg_get_functiondef(to_regprocedure(p_signature));
  matches := (length(body) - length(replace(body, p_old, ''))) / length(p_old);
  IF body IS NULL OR matches IS DISTINCT FROM p_count THEN
    RAISE EXCEPTION 'a416_replace_drift: % expected %, found %', p_signature, p_count, matches USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(body, p_old, p_new);
END $$;

-- 1. WAHA: номер целиком каждому, кто читает чат.
SELECT pg_temp.a416_replace('platform_private.waha_conversation_contact(uuid,uuid)',
  $old$  -- 415: the whole number for a member who may read the chat's client, the 278 mask for everyone else.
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
$old$,
  $new$  -- 416: the whole number for everyone who reads the chat (staff_whatsapp_contacts has already checked communication.read.full).
  contact_phone := platform_private.whatsapp_full_phone(digits);
$new$, 1);

-- 2. Wazzup: то же.
SELECT pg_temp.a416_replace('platform_private.wazzup_conversation_contact(uuid,uuid)',
  $old$  contact_phone := platform_private.whatsapp_masked_phone(v_digits);$old$,
  $new$  contact_phone := platform_private.whatsapp_full_phone(v_digits);$new$, 1);

-- 3. Звонки лида и строка звонка в «Заявках».
SELECT pg_temp.a416_replace('platform.telephony_lead_calls_v1(uuid,uuid,integer,timestamptz,timestamptz)',
  $old$platform_private.whatsapp_masked_phone(ltrim(c.client_phone, '+'))$old$,
  $new$platform_private.whatsapp_full_phone(ltrim(c.client_phone, '+'))$new$, 1);
SELECT pg_temp.a416_replace('platform.telephony_lead_calls_batch_v1(uuid,uuid[],integer)',
  $old$platform_private.whatsapp_masked_phone(ltrim(c.client_phone, '+'))$old$,
  $new$platform_private.whatsapp_full_phone(ltrim(c.client_phone, '+'))$new$, 1);

-- 4. Список пропущенных в «Отчёте продаж».
SELECT pg_temp.a416_replace('platform.telephony_report_v1(uuid,date,date)',
  $old$platform_private.whatsapp_masked_phone(ltrim(x.client_phone, '+'))$old$,
  $new$platform_private.whatsapp_full_phone(ltrim(x.client_phone, '+'))$new$, 1);

-- Права прежние (CREATE OR REPLACE их хранит); для закрытых помощников повторено явно, как в 415.
REVOKE ALL ON FUNCTION
  platform_private.waha_conversation_contact(UUID, UUID),
  platform_private.wazzup_conversation_contact(UUID, UUID)
FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;

COMMENT ON FUNCTION platform_private.waha_conversation_contact(UUID, UUID) IS
  'Migration 416: name and the whole number «+996 555 12 46 64» of a WhatsApp chat for every member who reads the chat.';

COMMIT;
