-- «Партнёры (B2B)»: подключение общего ящика Gmail (план исправления агентов, §6.2, п. 3).
-- Номер миграции временный: окончательный даёт ведущая сессия.
--
-- Что добавляет:
--   * подключение одного ящика (только evoadmissions@gmail.com): refresh-токен лежит шифротекстом, ключ есть только у
--     сервера приложения; браузеру и агенту токен не отдаётся;
--   * одноразовое состояние входа OAuth (state и PKCE) на 10 минут для того же администратора;
--   * запись писем из ящика: хранится только письмо, где отправитель или получатель дословно равен разрешённому адресу
--     партнёра, это проверяет и база; остальная почта ящика не сохраняется и не журналируется;
--   * отправку письма по нажатию человека: база перепроверяет подключение, получателя, «не пишите» и то, что человек
--     видел именно тот текст, который уйдёт. У агента этих функций нет.
-- Письма из ящика помечены imported = TRUE и mailbox = TRUE: агент видит о них только счётчики и даты, как о письмах из
-- архива (правило Google об ИИ и почте с 01.02.2027 ещё не решено владельцем). Пока ящик не подключён, ничего не
-- читается и не уходит. Правки прежних функций: самопроверяемой заменой над текущим определением. Forward-only.

BEGIN;

DO $b2b_gmail_guard$
BEGIN
  IF to_regclass('platform_private.b2b_gmail_accounts') IS NOT NULL THEN
    RAISE EXCEPTION 'b2b_gmail_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform_private.b2b_after_inbound(uuid,uuid,text)') IS NULL
    OR to_regprocedure('platform_private.b2b_approve_message(uuid,uuid,uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.b2b_refusal(uuid,uuid,text,text,uuid)') IS NULL
    OR to_regprocedure('platform_private.b2b_thread(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.b2b_import_partner(uuid,jsonb)') IS NULL
    OR to_regprocedure('platform.b2b_command_v1(uuid,text,jsonb,uuid)') IS NULL THEN
    RAISE EXCEPTION 'b2b_gmail_dependency_missing' USING ERRCODE = '55000';
  END IF;
  -- Список способов отправки заменяем своим: если его уже расширил сосед, нужен человек.
  IF (SELECT pg_get_constraintdef(c.oid) FROM pg_catalog.pg_constraint AS c
      WHERE c.conrelid = 'platform_private.b2b_messages'::regclass AND c.conname = 'b2b_messages_sent_via_check')
    IS DISTINCT FROM 'CHECK ((sent_via = ANY (ARRAY[''manual''::text, ''inbox''::text, ''auto''::text])))' THEN
    RAISE EXCEPTION 'b2b_gmail_anchor_drift: sent_via' USING ERRCODE = '55000';
  END IF;
END
$b2b_gmail_guard$;

-- Замена куска определения функции: кусок должен встретиться ровно один раз.
CREATE FUNCTION pg_temp.b2b_gmail_replace(p_signature TEXT, p_old TEXT, p_new TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE body TEXT := pg_get_functiondef(to_regprocedure(p_signature));
BEGIN
  IF body IS NULL OR (length(body) - length(replace(body, p_old, ''))) / length(p_old) IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'b2b_gmail_anchor_drift: % [%]', p_signature, left(p_old, 60) USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(body, p_old, p_new);
END
$$;

-- ---------------------------------------------------------------------------
-- Таблицы. Все закрыты: читают и пишут только функции ниже.
-- ---------------------------------------------------------------------------
CREATE TABLE platform_private.b2b_gmail_accounts (
  organization_id UUID PRIMARY KEY REFERENCES platform.organizations(id) ON DELETE RESTRICT,
  -- Ящик один и известен заранее (план §6.2); то же значение проверяет сервер приложения.
  address TEXT NOT NULL CHECK (address = 'evoadmissions@gmail.com'),
  -- refresh-токен, зашифрованный ключом сервера (AES-256-GCM); открытый токен в базе не бывает. «Отключить» его удаляет.
  token_ciphertext TEXT CHECK (char_length(token_ciphertext) BETWEEN 20 AND 4000),
  state TEXT NOT NULL DEFAULT 'connected' CHECK (state IN ('connected', 'reconnect', 'disconnected')),
  error_code TEXT CHECK (error_code ~ '^[a-z_]{1,60}$'),
  connected_by_membership_id UUID NOT NULL,
  -- Первое подключение. Переподключение и отключение его не меняют: «не пишите» из писем после него не теряется.
  connected_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  -- Позиция в журнале изменений ящика; пусто: нужна полная загрузка.
  history_id TEXT CHECK (history_id ~ '^[0-9]{1,30}$'),
  -- Адреса, история которых уже загружена: новый разрешённый адрес догружается отдельно.
  synced_addresses TEXT[] NOT NULL DEFAULT '{}' CHECK (cardinality(synced_addresses) <= 2000),
  -- Незаконченная полная загрузка: очередь адресов и место в ней.
  pending_load JSONB CHECK (jsonb_typeof(pending_load) = 'object' AND pg_column_size(pending_load) <= 262144),
  synced_at TIMESTAMPTZ,
  checked_at TIMESTAMPTZ,
  lease_token UUID,
  lease_until TIMESTAMPTZ,
  CHECK ((state = 'disconnected') = (token_ciphertext IS NULL)),
  FOREIGN KEY (organization_id, connected_by_membership_id)
    REFERENCES platform.organization_memberships(organization_id, id) ON DELETE RESTRICT
);

CREATE TABLE platform_private.b2b_gmail_oauth_states (
  state_sha256 TEXT PRIMARY KEY CHECK (state_sha256 ~ '^[0-9a-f]{64}$'),
  organization_id UUID NOT NULL REFERENCES platform.organizations(id) ON DELETE CASCADE,
  membership_id UUID NOT NULL,
  code_verifier TEXT NOT NULL CHECK (code_verifier ~ '^[A-Za-z0-9._~-]{43,128}$'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (organization_id, membership_id)
    REFERENCES platform.organization_memberships(organization_id, id) ON DELETE CASCADE
);

-- Письма, уходящие из CRM: одна строка на письмо. Не даёт отправить дважды и помнит неясный исход.
CREATE TABLE platform_private.b2b_gmail_outbox (
  message_id UUID PRIMARY KEY REFERENCES platform_private.b2b_messages(id) ON DELETE RESTRICT,
  organization_id UUID NOT NULL,
  partner_id UUID NOT NULL,
  to_address TEXT NOT NULL CHECK (char_length(to_address) BETWEEN 3 AND 320),
  subject TEXT NOT NULL CHECK (char_length(subject) BETWEEN 1 AND 200),
  -- Ровно тот текст, что ушёл: по нему и по метке попытки письмо находится в «Отправленных».
  body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 8000),
  state TEXT NOT NULL CHECK (state IN ('sending', 'sent', 'failed', 'unknown')),
  attempt_token UUID NOT NULL,
  requested_by_membership_id UUID NOT NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  finished_at TIMESTAMPTZ,
  FOREIGN KEY (organization_id, partner_id)
    REFERENCES platform_private.b2b_partners(organization_id, id) ON DELETE RESTRICT
);

ALTER TABLE platform_private.b2b_gmail_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.b2b_gmail_accounts FORCE ROW LEVEL SECURITY;
ALTER TABLE platform_private.b2b_gmail_oauth_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.b2b_gmail_oauth_states FORCE ROW LEVEL SECURITY;
ALTER TABLE platform_private.b2b_gmail_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.b2b_gmail_outbox FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE platform_private.b2b_gmail_accounts, platform_private.b2b_gmail_oauth_states,
  platform_private.b2b_gmail_outbox FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;

-- Письма из ящика: imported и mailbox. bulk: рассылка или автоответ.
ALTER TABLE platform_private.b2b_messages
  ADD COLUMN mailbox BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN bulk BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN gmail_message_id TEXT CHECK (gmail_message_id ~ '^[0-9a-f]{1,32}$'),
  ADD COLUMN gmail_thread_id TEXT CHECK (gmail_thread_id ~ '^[0-9a-f]{1,32}$'),
  -- Message-ID письма по стандарту почты: по нему тот же текст из ящика и из архива не задваивается.
  ADD COLUMN mail_message_id TEXT CHECK (char_length(mail_message_id) BETWEEN 1 AND 998),
  DROP CONSTRAINT b2b_messages_sent_via_check,
  ADD CONSTRAINT b2b_messages_sent_via_check CHECK (sent_via IN ('manual', 'inbox', 'auto', 'gmail'));
CREATE UNIQUE INDEX b2b_messages_gmail_key ON platform_private.b2b_messages (partner_id, gmail_message_id)
  WHERE gmail_message_id IS NOT NULL;
CREATE INDEX b2b_messages_mail_id_idx ON platform_private.b2b_messages (partner_id, mail_message_id)
  WHERE mail_message_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- Разрешённые адреса. Правило (кто партнёр) задаёт ветка B2B-агента; здесь простое правило, пока её нет.
-- ---------------------------------------------------------------------------
DO $b2b_gmail_allowed$
BEGIN
  IF to_regprocedure('platform_private.b2b_allowed_emails(uuid)') IS NULL THEN
    EXECUTE $sql$
      CREATE FUNCTION platform_private.b2b_allowed_emails(p_organization_id UUID)
      RETURNS TABLE(address TEXT, partner_id UUID)
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $f$
        -- Адреса, которые завёл человек или загрузка; добавленные агентом не открывают доступ.
        SELECT lower(btrim(c.value)), c.partner_id FROM platform_private.b2b_partner_contacts AS c
        WHERE c.organization_id = p_organization_id AND c.channel = 'email' AND NOT c.added_by_agent
      $f$
    $sql$;
  END IF;
END
$b2b_gmail_allowed$;

-- Свой ящик и домен EVO партнёрскими адресами не бывают: иначе сохранялась бы вся почта.
CREATE FUNCTION platform_private.b2b_gmail_own(p_address TEXT) RETURNS BOOLEAN
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN lower(split_part(btrim(p_address), '@', 2)) IN ('gmail.com', 'googlemail.com')
    -- Gmail не различает точки и «+метку»: это тот же ящик.
    THEN replace(split_part(split_part(lower(btrim(p_address)), '@', 1), '+', 1), '.', '') = 'evoadmissions'
    ELSE lower(btrim(p_address)) ~ '@([a-z0-9-]+\.)*evoadmissions\.com$' END
$$;

-- Темы и тексты для сравнения писем: без разницы в пробелах и регистре.
CREATE FUNCTION platform_private.b2b_gmail_key(p_text TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT lower(btrim(regexp_replace(COALESCE(p_text, ''), '[[:space:]]+', ' ', 'g')))
$$;

CREATE FUNCTION platform_private.b2b_gmail_targets(p_organization_id UUID)
RETURNS TABLE(address TEXT, partner_id UUID)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT DISTINCT lower(btrim(a.address)), a.partner_id
  FROM platform_private.b2b_allowed_emails(p_organization_id) AS a
  JOIN platform_private.b2b_partners AS p ON p.organization_id = p_organization_id AND p.id = a.partner_id
  WHERE platform_private.b2b_contact_keys('email', a.address) IS NOT NULL
    AND NOT platform_private.b2b_gmail_own(a.address)
$$;

-- ---------------------------------------------------------------------------
-- Правки прежних функций.
-- ---------------------------------------------------------------------------
-- Одобренный текст не меняется: правка снимает одобрение.
CREATE FUNCTION platform_private.b2b_message_reapproval() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF (NEW.subject, NEW.body, NEW.channel, NEW.partner_id) IS DISTINCT FROM (OLD.subject, OLD.body, OLD.channel, OLD.partner_id) THEN
    IF EXISTS (SELECT 1 FROM platform_private.b2b_messages AS d WHERE d.partner_id = NEW.partner_id AND d.status = 'draft'
      AND d.id <> NEW.id) THEN
      NEW.status := 'discarded';
      NEW.discard_reason := 'replaced';
    ELSE
      NEW.status := 'draft';
    END IF;
    NEW.decided_by_membership_id := NULL;
    NEW.decided_at := NULL;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER b2b_messages_reapproval BEFORE UPDATE ON platform_private.b2b_messages
FOR EACH ROW WHEN (OLD.status = 'approved' AND NEW.status = 'approved')
EXECUTE FUNCTION platform_private.b2b_message_reapproval();

-- «Письмо отправлено»: одна дорога для кнопки «Отметить отправленным», отправки из CRM и письма, найденного в ящике.
CREATE FUNCTION platform_private.b2b_mark_sent(p_organization_id UUID, p_message_id UUID, p_via TEXT, p_at TIMESTAMPTZ)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  message platform_private.b2b_messages%ROWTYPE;
  v_today DATE := (p_at AT TIME ZONE 'Asia/Bishkek')::DATE;
BEGIN
  -- Ушло из Gmail — значит отправлено, даже если черновик тем временем отклонили, заменили или пришло «не пишите».
  SELECT m.* INTO message FROM platform_private.b2b_messages AS m
  WHERE m.organization_id = p_organization_id AND m.id = p_message_id AND m.direction = 'out'
    AND (m.status = 'approved' OR (p_via = 'gmail' AND m.status IN ('draft', 'discarded'))) FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE platform_private.b2b_partners AS p SET cold_contacted_on = v_today
  WHERE p.id = message.partner_id AND p.cold_contacted_on IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM platform_private.b2b_messages AS m WHERE m.partner_id = p.id AND m.status = 'sent');
  UPDATE platform_private.b2b_messages AS m SET status = 'sent', sent_at = p_at, sent_via = p_via, discard_reason = NULL
  WHERE m.id = message.id;
  UPDATE platform_private.b2b_partners AS p SET
    stage = CASE WHEN p.stage IN ('found', 'qualified') THEN 'contacted' ELSE p.stage END,
    next_reminder_on = CASE WHEN p.do_not_contact OR message.channel <> 'email' THEN NULL
      WHEN (SELECT count(*) FROM platform_private.b2b_messages AS m WHERE m.partner_id = p.id AND m.kind = 'reminder'
        AND m.status = 'sent' AND m.sent_at > COALESCE((SELECT max(t.at) FROM platform_private.b2b_thread(p_organization_id, p.id)
          AS t WHERE t.direction = 'in'), '-infinity'::TIMESTAMPTZ)) >= 2 THEN NULL
      ELSE v_today + 4 END,
    updated_at = clock_timestamp()
  WHERE p.id = message.partner_id;
END
$$;

SELECT pg_temp.b2b_gmail_replace('platform.b2b_command_v1(uuid,text,jsonb,uuid)',
  $old$    ELSE
      UPDATE platform_private.b2b_partners AS p SET cold_contacted_on = v_today
      WHERE p.id = partner.id AND p.cold_contacted_on IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM platform_private.b2b_messages AS m WHERE m.partner_id = p.id AND m.status = 'sent');
      UPDATE platform_private.b2b_messages AS m SET status = 'sent', sent_at = clock_timestamp(),
        sent_via = p_payload ->> 'via' WHERE m.id = message.id;
      UPDATE platform_private.b2b_partners AS p SET
        stage = CASE WHEN p.stage IN ('found', 'qualified') THEN 'contacted' ELSE p.stage END,
        next_reminder_on = CASE WHEN p.do_not_contact OR message.channel <> 'email' THEN NULL
          WHEN (SELECT count(*) FROM platform_private.b2b_messages AS m WHERE m.partner_id = p.id AND m.kind = 'reminder'
            AND m.status = 'sent' AND m.sent_at > COALESCE((SELECT max(t.at) FROM platform_private.b2b_thread(p_organization_id, p.id)
              AS t WHERE t.direction = 'in'), '-infinity'::TIMESTAMPTZ)) >= 2 THEN NULL
          ELSE v_today + 4 END,
        updated_at = clock_timestamp()
      WHERE p.id = partner.id;
      v_result := jsonb_build_object('status', 'sent');$old$,
  $new$    ELSE
      PERFORM platform_private.b2b_mark_sent(p_organization_id, message.id, p_payload ->> 'via', clock_timestamp());
      v_result := jsonb_build_object('status', 'sent');$new$);

-- Рассылки и автоответы видны в переписке, но не двигают этап, напоминания и «Ждут вас».
SELECT pg_temp.b2b_gmail_replace('platform_private.b2b_thread(uuid,uuid)',
  $old$    AND (m.direction = 'in' OR (m.direction = 'out' AND m.status = 'sent' AND m.sent_via IS DISTINCT FROM 'inbox'))$old$,
  $new$    AND (m.direction = 'in' OR (m.direction = 'out' AND m.status = 'sent' AND m.sent_via IS DISTINCT FROM 'inbox'))
    AND NOT m.bulk$new$);

-- Автоответы и рассылки из нашего ящика — не наши письма: они не мешают ответить и предложить.
SELECT pg_temp.b2b_gmail_replace('platform_private.b2b_refusal(uuid,uuid,text,text,uuid)',
  $old$m.direction = 'out' AND m.status IN ('approved', 'sent')$old$,
  $new$m.direction = 'out' AND m.status IN ('approved', 'sent') AND NOT m.bulk$new$);
SELECT pg_temp.b2b_gmail_replace('platform_private.b2b_refusal(uuid,uuid,text,text,uuid)',
  $old$(m.kind = 'offer' OR (m.imported AND m.direction = 'out'))$old$,
  $new$(m.kind = 'offer' OR (m.imported AND m.direction = 'out' AND NOT m.bulk))$new$);

-- Повторная загрузка архива: письмо, уже пришедшее из ящика, не задваивается и не снимает «ждёт ответа».
SELECT pg_temp.b2b_gmail_replace('platform_private.b2b_import_partner(uuid,jsonb)',
  $old$    -- То же письмо второй раз: дата, направление, адреса, тема, текст и вложения совпадают.$old$,
  $new$    IF EXISTS (SELECT 1 FROM platform_private.b2b_messages AS x WHERE x.partner_id = v_id AND x.mailbox
      AND x.direction = v_direction AND abs(extract(epoch FROM x.created_at - v_at)) <= 120
      AND platform_private.b2b_gmail_key(x.subject) = platform_private.b2b_gmail_key(v_subject)) THEN
      v_skipped := v_skipped + 1;
      CONTINUE;
    END IF;
    -- То же письмо второй раз: дата, направление, адреса, тема, текст и вложения совпадают.$new$);
SELECT pg_temp.b2b_gmail_replace('platform_private.b2b_import_partner(uuid,jsonb)',
  $old$AS i WHERE i.id = t.message_id AND i.imported)$old$,
  $new$AS i WHERE i.id = t.message_id AND i.imported AND NOT i.mailbox)$new$);
SELECT pg_temp.b2b_gmail_replace('platform_private.b2b_import_partner(uuid,jsonb)',
  $old$WHERE m.partner_id = p.id AND m.imported AND m.direction = 'in'))$old$,
  $new$WHERE m.partner_id = p.id AND m.imported AND NOT m.mailbox AND m.direction = 'in'))$new$);

-- ---------------------------------------------------------------------------
-- Подключение. Вход администратора в Google: state и PKCE живут 10 минут и тратятся один раз.
-- ---------------------------------------------------------------------------
-- Подключать, отключать и смотреть настройки ящика может только администратор. `b2b_actor` — «кто работает с
-- партнёрами», и круг таких людей может расшириться (руководитель продаж), поэтому настройки им одним не закрыты.
CREATE FUNCTION platform_private.b2b_gmail_admin(p_organization_id UUID)
RETURNS TABLE(profile_id UUID, membership_id UUID, auth_user_id UUID)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  RETURN QUERY SELECT a.profile_id, a.membership_id, a.auth_user_id FROM platform.current_actor_authority() AS a
    WHERE a.organization_id = p_organization_id AND a.platform_role = 'admin';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'b2b_forbidden' USING ERRCODE = '42501';
  END IF;
END
$$;

-- Отправлять письмо могут те же, кто отвечает партнёрам. Сервер спрашивает это до того, как идти в Google.
CREATE FUNCTION platform.b2b_gmail_may_send_v1(p_organization_id UUID)
RETURNS BOOLEAN LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM 1 FROM platform_private.b2b_actor(p_organization_id);
  RETURN TRUE;
END
$$;

CREATE FUNCTION platform.b2b_gmail_status_v1(p_organization_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  account platform_private.b2b_gmail_accounts%ROWTYPE;
BEGIN
  PERFORM 1 FROM platform_private.b2b_gmail_admin(p_organization_id);
  SELECT a.* INTO account FROM platform_private.b2b_gmail_accounts AS a
  WHERE a.organization_id = p_organization_id AND a.state <> 'disconnected';
  RETURN jsonb_build_object(
    'state', COALESCE(account.state, 'none'), 'address', account.address, 'errorCode', account.error_code,
    'connectedAt', account.connected_at, 'syncedAt', account.synced_at, 'checkedAt', account.checked_at,
    'loading', account.organization_id IS NOT NULL AND (account.pending_load IS NOT NULL OR account.history_id IS NULL),
    'addresses', (SELECT count(DISTINCT t.address) FROM platform_private.b2b_gmail_targets(p_organization_id) AS t),
    -- Сколько писем удалит «Отключить»: загруженные из ящика.
    'letters', (SELECT count(*) FROM platform_private.b2b_messages AS m
      WHERE m.organization_id = p_organization_id AND m.mailbox));
END
$$;

CREATE FUNCTION platform.b2b_gmail_oauth_start_v1(p_organization_id UUID, p_state_sha256 TEXT, p_code_verifier TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor RECORD;
BEGIN
  SELECT * INTO actor FROM platform_private.b2b_gmail_admin(p_organization_id);
  IF p_state_sha256 IS NULL OR p_state_sha256 !~ '^[0-9a-f]{64}$'
    OR p_code_verifier IS NULL OR p_code_verifier !~ '^[A-Za-z0-9._~-]{43,128}$' THEN
    RAISE EXCEPTION 'b2b_gmail_invalid' USING ERRCODE = '22023';
  END IF;
  DELETE FROM platform_private.b2b_gmail_oauth_states AS s
  WHERE s.created_at < clock_timestamp() - INTERVAL '10 minutes'
    OR (s.organization_id = p_organization_id AND s.membership_id = actor.membership_id);
  INSERT INTO platform_private.b2b_gmail_oauth_states (state_sha256, organization_id, membership_id, code_verifier)
  VALUES (p_state_sha256, p_organization_id, actor.membership_id, p_code_verifier);
  RETURN jsonb_build_object('status', 'ok');
END
$$;

CREATE FUNCTION platform.b2b_gmail_oauth_take_v1(p_organization_id UUID, p_state_sha256 TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor RECORD;
  v_verifier TEXT;
BEGIN
  SELECT * INTO actor FROM platform_private.b2b_gmail_admin(p_organization_id);
  DELETE FROM platform_private.b2b_gmail_oauth_states AS s
  WHERE s.state_sha256 = p_state_sha256 AND s.organization_id = p_organization_id AND s.membership_id = actor.membership_id
    AND s.created_at >= clock_timestamp() - INTERVAL '10 minutes'
  RETURNING s.code_verifier INTO v_verifier;
  IF v_verifier IS NULL THEN RETURN jsonb_build_object('status', 'expired'); END IF;
  RETURN jsonb_build_object('status', 'ok', 'codeVerifier', v_verifier, 'membershipId', actor.membership_id);
END
$$;

-- Только сервер приложения (service_role): адрес он уже проверил через Google, здесь проверяется ещё раз.
CREATE FUNCTION platform.b2b_gmail_connect_v1(p_organization_id UUID, p_membership_id UUID, p_address TEXT,
  p_token_ciphertext TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  identity RECORD;
BEGIN
  IF p_address IS DISTINCT FROM 'evoadmissions@gmail.com' THEN
    RETURN jsonb_build_object('status', 'wrong_account');
  END IF;
  SELECT i.profile_id, i.membership_id INTO identity
  FROM platform_private.staff_membership_identity(p_organization_id, p_membership_id) AS i WHERE i.coarse_role = 'admin';
  IF NOT FOUND THEN RAISE EXCEPTION 'b2b_forbidden' USING ERRCODE = '42501'; END IF;
  IF p_token_ciphertext IS NULL OR char_length(p_token_ciphertext) NOT BETWEEN 20 AND 4000 THEN
    RAISE EXCEPTION 'b2b_gmail_invalid' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('evo:b2b:' || p_organization_id::TEXT, 0));
  -- Дата первого подключения остаётся всегда. Позиция и загруженные адреса остаются, если доступ просто пропал
  -- (догружаем только новое); после «Отключить» они пусты, и письма загружаются заново.
  INSERT INTO platform_private.b2b_gmail_accounts AS a (organization_id, address, token_ciphertext, connected_by_membership_id)
  VALUES (p_organization_id, p_address, p_token_ciphertext, p_membership_id)
  ON CONFLICT (organization_id) DO UPDATE SET token_ciphertext = excluded.token_ciphertext, state = 'connected',
    error_code = NULL, connected_by_membership_id = excluded.connected_by_membership_id, lease_token = NULL, lease_until = NULL;
  INSERT INTO platform.audit_events (organization_id, actor_kind, actor_profile_id, actor_principal, actor_membership_id,
    action, resource_type, resource_id, after_state, reason, request_id)
  VALUES (p_organization_id, 'user', identity.profile_id, 'staff', p_membership_id, 'b2b.gmail.connect', 'b2b_gmail',
    p_organization_id, jsonb_build_object('address', p_address), 'B2B Gmail connection', gen_random_uuid());
  RETURN jsonb_build_object('status', 'connected');
END
$$;

CREATE FUNCTION platform.b2b_gmail_token_v1(p_organization_id UUID)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE((SELECT jsonb_build_object('status', 'ok', 'tokenCiphertext', a.token_ciphertext, 'address', a.address)
    FROM platform_private.b2b_gmail_accounts AS a WHERE a.organization_id = p_organization_id AND a.state <> 'disconnected'),
    jsonb_build_object('status', 'not_connected'))
$$;

CREATE FUNCTION platform.b2b_gmail_disconnect_v1(p_organization_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor RECORD;
  v_letters INTEGER;
BEGIN
  SELECT * INTO actor FROM platform_private.b2b_gmail_admin(p_organization_id);
  PERFORM pg_advisory_xact_lock(hashtextextended('evo:b2b:' || p_organization_id::TEXT, 0));
  DELETE FROM platform_private.b2b_gmail_oauth_states AS s WHERE s.organization_id = p_organization_id;
  -- Токен удаляется, позиция сбрасывается (письма ниже удаляются, следующее подключение загрузит их заново). Дата
  -- первого подключения остаётся: «не пишите» из писем после неё не теряется.
  UPDATE platform_private.b2b_gmail_accounts AS a SET state = 'disconnected', token_ciphertext = NULL, error_code = NULL,
    history_id = NULL, synced_addresses = '{}', pending_load = NULL, synced_at = NULL, lease_token = NULL, lease_until = NULL
  WHERE a.organization_id = p_organization_id AND a.state <> 'disconnected';
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'not_connected'); END IF;
  UPDATE platform_private.b2b_gmail_outbox AS o SET state = 'unknown', finished_at = clock_timestamp()
  WHERE o.organization_id = p_organization_id AND o.state = 'sending';
  -- Загруженное из ящика после отключения не хранится (дополнение Google Workspace об ИИ). Остаются архив, письма,
  -- написанные в CRM, и «не пишите»; у писем архива убирается только то, что дописал Gmail.
  DELETE FROM platform_private.b2b_messages AS m WHERE m.organization_id = p_organization_id AND m.mailbox;
  GET DIAGNOSTICS v_letters = ROW_COUNT;
  UPDATE platform_private.b2b_messages AS m SET gmail_message_id = NULL, gmail_thread_id = NULL, mail_message_id = NULL
  WHERE m.organization_id = p_organization_id AND m.imported AND m.gmail_message_id IS NOT NULL;
  INSERT INTO platform.audit_events (organization_id, actor_kind, actor_profile_id, actor_principal, actor_membership_id,
    action, resource_type, resource_id, after_state, reason, request_id)
  VALUES (p_organization_id, 'user', actor.profile_id, 'staff', actor.membership_id, 'b2b.gmail.disconnect', 'b2b_gmail',
    p_organization_id, jsonb_build_object('lettersDeleted', v_letters), 'B2B Gmail connection', gen_random_uuid());
  RETURN jsonb_build_object('status', 'disconnected', 'letters', v_letters);
END
$$;

-- ---------------------------------------------------------------------------
-- Синхронизация (только сервер приложения): один проход за раз, замок на 10 минут.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.b2b_gmail_sync_claim_v1(p_organization_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  account platform_private.b2b_gmail_accounts%ROWTYPE;
  v_lease UUID := gen_random_uuid();
BEGIN
  SELECT a.* INTO account FROM platform_private.b2b_gmail_accounts AS a
  WHERE a.organization_id = p_organization_id FOR UPDATE;
  IF NOT FOUND OR account.state = 'disconnected' THEN RETURN jsonb_build_object('status', 'not_connected'); END IF;
  IF account.state = 'reconnect' THEN RETURN jsonb_build_object('status', 'reconnect'); END IF;
  IF account.lease_until > clock_timestamp() THEN RETURN jsonb_build_object('status', 'busy'); END IF;
  UPDATE platform_private.b2b_gmail_accounts AS a SET lease_token = v_lease,
    lease_until = clock_timestamp() + INTERVAL '10 minutes', checked_at = clock_timestamp()
  WHERE a.organization_id = p_organization_id;
  RETURN jsonb_build_object('status', 'claimed', 'lease', v_lease, 'tokenCiphertext', account.token_ciphertext,
    'address', account.address, 'historyId', account.history_id, 'syncedAddresses', to_jsonb(account.synced_addresses),
    'pendingLoad', account.pending_load,
    'addresses', COALESCE((SELECT jsonb_agg(x.address ORDER BY x.address) FROM (SELECT DISTINCT t.address
      FROM platform_private.b2b_gmail_targets(p_organization_id) AS t) AS x), '[]'::JSONB));
END
$$;

-- Письма из ящика. Письмо без разрешённого адреса партнёра не сохраняется и не журналируется.
CREATE FUNCTION platform.b2b_gmail_store_v1(p_organization_id UUID, p_lease UUID, p_letters JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  account platform_private.b2b_gmail_accounts%ROWTYPE;
  v_letter JSONB;
  v_at TIMESTAMPTZ;
  v_from TEXT;
  v_people TEXT[];
  v_gmail TEXT;
  v_thread TEXT;
  v_rfc TEXT;
  v_subject TEXT;
  v_body TEXT;
  v_sender TEXT;
  v_recipients TEXT;
  v_attachments TEXT[];
  v_bulk BOOLEAN;
  v_direction TEXT;
  v_fingerprint TEXT;
  v_partner RECORD;
  v_existing UUID;
  v_new UUID;
  v_addresses TEXT[];
  v_owners UUID[];
  v_attempt UUID;
  v_from_outbox BOOLEAN;
  v_own TEXT;
  v_stored INTEGER := 0;
  v_linked INTEGER := 0;
  v_skipped INTEGER := 0;
  v_refused INTEGER := 0;
BEGIN
  IF jsonb_typeof(p_letters) IS DISTINCT FROM 'array' OR jsonb_array_length(p_letters) > 100 THEN
    RAISE EXCEPTION 'b2b_gmail_invalid' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('evo:b2b:' || p_organization_id::TEXT, 0));
  SELECT a.* INTO account FROM platform_private.b2b_gmail_accounts AS a
  WHERE a.organization_id = p_organization_id FOR UPDATE;
  IF NOT FOUND OR p_lease IS NULL OR account.lease_token IS DISTINCT FROM p_lease
    OR account.lease_until < clock_timestamp() THEN
    RAISE EXCEPTION 'b2b_gmail_lease_lost' USING ERRCODE = '55000';
  END IF;
  -- Список адресов считается один раз на пачку писем.
  SELECT array_agg(t.address ORDER BY t.address), array_agg(t.partner_id ORDER BY t.address)
  INTO v_addresses, v_owners FROM platform_private.b2b_gmail_targets(p_organization_id) AS t;

  FOR v_letter IN SELECT e.value FROM jsonb_array_elements(p_letters) AS e ORDER BY (e.value ->> 'at')::TIMESTAMPTZ
  LOOP
    IF jsonb_typeof(v_letter) IS DISTINCT FROM 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(v_letter) AS k
      WHERE k <> ALL (ARRAY['gmailId', 'threadId', 'messageId', 'at', 'from', 'to', 'cc', 'bcc', 'subject', 'body',
        'ownText', 'sender', 'recipients', 'attachments', 'sent', 'bulk', 'attempt'])) THEN
      RAISE EXCEPTION 'b2b_gmail_invalid' USING ERRCODE = '22023';
    END IF;
    v_gmail := v_letter ->> 'gmailId';
    v_thread := v_letter ->> 'threadId';
    v_rfc := NULLIF(btrim(v_letter ->> 'messageId'), '');
    v_at := (v_letter ->> 'at')::TIMESTAMPTZ;
    v_from := lower(btrim(v_letter ->> 'from'));
    v_subject := COALESCE(v_letter ->> 'subject', '');
    v_body := v_letter ->> 'body';
    v_sender := COALESCE(NULLIF(v_letter ->> 'sender', ''), v_from);
    v_recipients := COALESCE(v_letter ->> 'recipients', '');
    v_bulk := COALESCE((v_letter ->> 'bulk')::BOOLEAN, FALSE);
    v_attempt := CASE WHEN v_letter ->> 'attempt' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      THEN (v_letter ->> 'attempt')::UUID END;
    -- Всё, что не прошло бы проверки таблицы, отклоняется здесь: текст ошибки таблицы печатает всю строку.
    IF v_gmail IS NULL OR v_gmail !~ '^[0-9a-f]{1,32}$' OR v_thread IS NULL OR v_thread !~ '^[0-9a-f]{1,32}$'
      OR v_at IS NULL OR v_from IS NULL OR v_body IS NULL
      OR jsonb_typeof(COALESCE(v_letter -> 'attachments', '[]'::JSONB)) IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'b2b_gmail_invalid' USING ERRCODE = '22023';
    END IF;
    IF btrim(v_body) = '' THEN v_body := '(письмо без текста)'; END IF;
    IF char_length(v_rfc) > 998 THEN v_rfc := NULL; END IF;
    v_attachments := ARRAY(SELECT left(x.value, 300) FROM jsonb_array_elements_text(COALESCE(v_letter -> 'attachments',
      '[]'::JSONB)) WITH ORDINALITY AS x ORDER BY x.ordinality LIMIT 50);
    v_people := ARRAY(SELECT DISTINCT lower(btrim(s.x)) FROM (
      SELECT v_from AS x
      UNION ALL SELECT jsonb_array_elements_text(COALESCE(v_letter -> 'to', '[]'::JSONB))
      UNION ALL SELECT jsonb_array_elements_text(COALESCE(v_letter -> 'cc', '[]'::JSONB))
      UNION ALL SELECT jsonb_array_elements_text(COALESCE(v_letter -> 'bcc', '[]'::JSONB))) AS s WHERE s.x <> '');
    v_direction := CASE WHEN COALESCE(platform_private.b2b_gmail_own(v_from), FALSE)
      OR COALESCE((v_letter ->> 'sent')::BOOLEAN, FALSE) THEN 'out' ELSE 'in' END;
    IF NOT COALESCE(v_people && v_addresses, FALSE) THEN
      v_refused := v_refused + 1;
      CONTINUE;
    END IF;
    -- Отпечаток тот же, что у загрузки архива: совпавшее письмо не задваивается.
    v_fingerprint := md5(jsonb_build_array(extract(epoch FROM v_at), v_direction, v_sender, v_recipients, v_subject,
      v_body, to_jsonb(v_attachments))::TEXT);

    FOR v_partner IN SELECT x.partner_id, array_agg(x.address) AS addresses
      FROM unnest(v_addresses, v_owners) AS x(address, partner_id) WHERE x.address = ANY (v_people)
      GROUP BY x.partner_id ORDER BY x.partner_id
    LOOP
      -- Уже записано: тот же id Gmail. У письма, отправленного из CRM, Message-ID знает только ящик: дописываем,
      -- иначе следующее письмо уйдёт без In-Reply-To и ляжет партнёру отдельной перепиской.
      UPDATE platform_private.b2b_messages AS m SET mail_message_id = COALESCE(m.mail_message_id, v_rfc)
      WHERE m.partner_id = v_partner.partner_id AND m.gmail_message_id = v_gmail;
      IF FOUND THEN v_skipped := v_skipped + 1; CONTINUE; END IF;
      -- То же письмо без id Gmail: по Message-ID, отпечатку или времени и теме (архив записан без id).
      SELECT m.id INTO v_existing FROM platform_private.b2b_messages AS m
      WHERE m.partner_id = v_partner.partner_id AND m.channel = 'email' AND m.direction = v_direction
        AND m.status IN ('sent', 'received')
        AND (m.mail_message_id = v_rfc OR (m.gmail_message_id IS NULL AND (m.import_fingerprint = v_fingerprint
          OR (m.imported AND abs(extract(epoch FROM COALESCE(m.sent_at, m.created_at) - v_at)) <= 120
            AND platform_private.b2b_gmail_key(m.subject) = platform_private.b2b_gmail_key(v_subject)))))
      ORDER BY (m.mail_message_id = v_rfc) DESC NULLS LAST, (m.import_fingerprint = v_fingerprint) DESC NULLS LAST,
        abs(extract(epoch FROM COALESCE(m.sent_at, m.created_at) - v_at)), m.id
      LIMIT 1 FOR UPDATE;
      IF FOUND THEN
        UPDATE platform_private.b2b_messages AS m SET gmail_message_id = v_gmail, gmail_thread_id = v_thread,
          mail_message_id = COALESCE(m.mail_message_id, v_rfc) WHERE m.id = v_existing AND m.gmail_message_id IS NULL;
        IF FOUND THEN v_linked := v_linked + 1; ELSE v_skipped := v_skipped + 1; END IF;
        CONTINUE;
      END IF;
      -- Письмо, ушедшее из CRM или отправленное по черновику из почты: это та же запись, она становится «отправлено».
      IF v_direction = 'out' THEN
        v_existing := NULL;
        -- По метке попытки из самого письма: ответ на отправку мог потеряться.
        SELECT o.message_id INTO v_existing FROM platform_private.b2b_gmail_outbox AS o
        JOIN platform_private.b2b_messages AS m ON m.id = o.message_id
        WHERE o.partner_id = v_partner.partner_id AND o.attempt_token = v_attempt AND m.gmail_message_id IS NULL;
        IF v_existing IS NULL THEN
          -- Без метки: тот же адрес, тема и текст. Другое письмо с той же темой черновик «отправленным» не делает.
          SELECT o.message_id INTO v_existing FROM platform_private.b2b_gmail_outbox AS o
          JOIN platform_private.b2b_messages AS m ON m.id = o.message_id
          WHERE o.partner_id = v_partner.partner_id AND o.state <> 'sent' AND m.gmail_message_id IS NULL
            AND m.status IN ('approved', 'draft', 'discarded') AND o.to_address = ANY (v_people)
            AND platform_private.b2b_gmail_key(o.subject) = platform_private.b2b_gmail_key(v_subject)
            AND (platform_private.b2b_gmail_key(v_body) = platform_private.b2b_gmail_key(o.body)
              OR (char_length(o.body) >= 40
                AND starts_with(platform_private.b2b_gmail_key(v_body), platform_private.b2b_gmail_key(o.body))))
            AND v_at BETWEEN o.started_at - INTERVAL '5 minutes' AND o.started_at + INTERVAL '1 day'
          ORDER BY o.started_at DESC LIMIT 1;
        END IF;
        v_from_outbox := v_existing IS NOT NULL;
        IF NOT v_from_outbox THEN
          SELECT m.id INTO v_existing FROM platform_private.b2b_messages AS m
          WHERE m.partner_id = v_partner.partner_id AND m.channel = 'email' AND m.direction = 'out' AND NOT m.imported
            AND m.gmail_message_id IS NULL AND (m.status = 'approved' OR (m.status = 'sent' AND m.sent_via = 'manual'))
            AND (COALESCE(m.subject, '') = ''
              OR platform_private.b2b_gmail_key(m.subject) = platform_private.b2b_gmail_key(v_subject))
            AND v_at >= m.created_at - INTERVAL '10 minutes'
            AND v_at <= COALESCE(m.sent_at, m.decided_at, m.created_at) + INTERVAL '3 days'
            AND (platform_private.b2b_gmail_key(v_body) = platform_private.b2b_gmail_key(m.body)
              OR (char_length(m.body) >= 40
                AND starts_with(platform_private.b2b_gmail_key(v_body), platform_private.b2b_gmail_key(m.body))))
          ORDER BY m.decided_at DESC NULLS LAST LIMIT 1;
        END IF;
        IF v_existing IS NOT NULL THEN
          PERFORM platform_private.b2b_mark_sent(p_organization_id, v_existing, 'gmail', v_at);
          -- Если черновик успели поправить, записываем то, что ушло на самом деле.
          UPDATE platform_private.b2b_messages AS m SET body = o.body FROM platform_private.b2b_gmail_outbox AS o
          WHERE v_from_outbox AND o.message_id = m.id AND m.id = v_existing AND m.status = 'sent';
          -- Тему из Gmail в запись из CRM не переносим: запись читает и агент, а темы писем из ящика ему нельзя.
          UPDATE platform_private.b2b_messages AS m SET sender = left(v_sender, 500),
            recipients = left(v_recipients, 5000), gmail_message_id = v_gmail, gmail_thread_id = v_thread,
            mail_message_id = v_rfc WHERE m.id = v_existing AND m.status = 'sent' AND m.gmail_message_id IS NULL;
          UPDATE platform_private.b2b_gmail_outbox AS o SET state = 'sent', finished_at = clock_timestamp()
          WHERE o.message_id = v_existing;
          v_linked := v_linked + 1;
          CONTINUE;
        END IF;
      END IF;

      INSERT INTO platform_private.b2b_messages (organization_id, partner_id, channel, direction, kind, status, subject,
        body, author, sent_at, sent_via, created_at, imported, mailbox, bulk, attachments, sender, recipients,
        import_fingerprint, gmail_message_id, gmail_thread_id, mail_message_id)
      VALUES (p_organization_id, v_partner.partner_id, 'email', v_direction, 'reply',
        CASE v_direction WHEN 'out' THEN 'sent' ELSE 'received' END, left(v_subject, 500), left(v_body, 30000),
        CASE v_direction WHEN 'out' THEN 'staff' ELSE 'partner' END, CASE WHEN v_direction = 'out' THEN v_at END,
        CASE WHEN v_direction = 'out' THEN 'gmail' END, v_at, TRUE, TRUE, v_bulk, v_attachments, left(v_sender, 500),
        left(v_recipients, 5000), v_fingerprint, v_gmail, v_thread, v_rfc)
      ON CONFLICT DO NOTHING RETURNING id INTO v_new;
      IF v_new IS NULL THEN v_skipped := v_skipped + 1; CONTINUE; END IF;
      v_stored := v_stored + 1;
      UPDATE platform_private.b2b_partners AS p SET updated_at = GREATEST(p.updated_at, v_at)
      WHERE p.id = v_partner.partner_id;
      -- Новое письмо партнёра после первого подключения. «Не пишите» понимаем только по его собственным словам, без
      -- цитат, и не раньше, чем администратор снял прошлое «не пишите».
      IF v_direction = 'in' AND NOT v_bulk AND v_from = ANY (v_partner.addresses) AND v_at > account.connected_at THEN
        v_own := COALESCE(v_letter ->> 'ownText', '');
        IF EXISTS (SELECT 1 FROM platform_private.b2b_partners AS p
          WHERE p.id = v_partner.partner_id AND p.stop_cleared_at >= v_at) THEN v_own := ''; END IF;
        -- «Ответил» и снятые напоминания — только если после письма мы не писали; «не пишите» — всегда.
        IF NOT EXISTS (SELECT 1 FROM platform_private.b2b_thread(p_organization_id, v_partner.partner_id) AS t
          WHERE t.direction = 'out' AND t.at >= v_at) THEN
          PERFORM platform_private.b2b_after_inbound(p_organization_id, v_partner.partner_id, v_own);
        ELSIF platform_private.b2b_is_stop_message(v_own) THEN
          PERFORM platform_private.b2b_apply_stop(p_organization_id, v_partner.partner_id, 'asked');
        END IF;
      END IF;
    END LOOP;
  END LOOP;

  UPDATE platform_private.b2b_gmail_accounts AS a SET lease_until = clock_timestamp() + INTERVAL '10 minutes'
  WHERE a.organization_id = p_organization_id;
  RETURN jsonb_build_object('stored', v_stored, 'linked', v_linked, 'skipped', v_skipped, 'refused', v_refused);
END
$$;

CREATE FUNCTION platform.b2b_gmail_sync_finish_v1(p_organization_id UUID, p_lease UUID, p_result JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  account platform_private.b2b_gmail_accounts%ROWTYPE;
  v_ok BOOLEAN;
BEGIN
  IF jsonb_typeof(p_result) IS DISTINCT FROM 'object' OR jsonb_typeof(p_result -> 'ok') IS DISTINCT FROM 'boolean'
    OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_result) AS k
      WHERE k <> ALL (ARRAY['ok', 'errorCode', 'reconnect', 'historyId', 'syncedAddresses', 'pendingLoad'])) THEN
    RAISE EXCEPTION 'b2b_gmail_invalid' USING ERRCODE = '22023';
  END IF;
  v_ok := (p_result ->> 'ok')::BOOLEAN;
  -- Неверное значение не доходит до таблицы: её ошибка напечатала бы всю строку вместе с шифротекстом токена.
  IF (p_result ->> 'historyId' IS NOT NULL AND p_result ->> 'historyId' !~ '^[0-9]{1,30}$')
    OR (p_result ? 'syncedAddresses' AND (CASE WHEN jsonb_typeof(p_result -> 'syncedAddresses') = 'array'
      THEN jsonb_array_length(p_result -> 'syncedAddresses') > 2000 ELSE TRUE END))
    OR (p_result ? 'pendingLoad' AND (jsonb_typeof(p_result -> 'pendingLoad') NOT IN ('object', 'null')
      OR octet_length(p_result ->> 'pendingLoad') > 200000)) THEN
    RAISE EXCEPTION 'b2b_gmail_invalid' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('evo:b2b:' || p_organization_id::TEXT, 0));
  SELECT a.* INTO account FROM platform_private.b2b_gmail_accounts AS a
  WHERE a.organization_id = p_organization_id FOR UPDATE;
  IF NOT FOUND OR p_lease IS NULL OR account.lease_token IS DISTINCT FROM p_lease THEN
    RETURN jsonb_build_object('status', 'lease_lost');
  END IF;
  UPDATE platform_private.b2b_gmail_accounts AS a SET
    history_id = CASE WHEN p_result ? 'historyId' THEN p_result ->> 'historyId' ELSE a.history_id END,
    synced_addresses = CASE WHEN p_result ? 'syncedAddresses'
      THEN ARRAY(SELECT jsonb_array_elements_text(p_result -> 'syncedAddresses')) ELSE a.synced_addresses END,
    pending_load = CASE WHEN p_result ? 'pendingLoad' THEN NULLIF(p_result -> 'pendingLoad', 'null'::JSONB)
      ELSE a.pending_load END,
    synced_at = CASE WHEN v_ok THEN clock_timestamp() ELSE a.synced_at END,
    error_code = CASE WHEN v_ok THEN NULL
      WHEN p_result ->> 'errorCode' ~ '^[a-z_]{1,60}$' THEN p_result ->> 'errorCode' ELSE 'failed' END,
    state = CASE WHEN COALESCE((p_result ->> 'reconnect')::BOOLEAN, FALSE) THEN 'reconnect' ELSE a.state END,
    lease_token = NULL, lease_until = NULL
  WHERE a.organization_id = p_organization_id RETURNING a.* INTO account;
  -- Отправка с неясным исходом: письма не нашлось и после следующего прохода по ящику, значит можно повторить. Только
  -- по адресу, который уже проверен целиком: письмо на только что добавленный адрес могло ещё не попасть в догрузку.
  IF v_ok AND account.pending_load IS NULL AND account.history_id IS NOT NULL THEN
    UPDATE platform_private.b2b_gmail_outbox AS o SET state = 'failed', finished_at = clock_timestamp()
    WHERE o.organization_id = p_organization_id AND o.state IN ('sending', 'unknown')
      AND o.to_address = ANY (account.synced_addresses)
      AND o.started_at < account.checked_at - INTERVAL '2 minutes';
  END IF;
  RETURN jsonb_build_object('status', 'ok');
END
$$;

-- ---------------------------------------------------------------------------
-- Отправка по нажатию человека.
-- ---------------------------------------------------------------------------
-- Тема, с которой уйдёт письмо: тема черновика, а у ответа без темы «Re: тема последнего письма партнёра».
CREATE FUNCTION platform_private.b2b_gmail_subject(p_message_id UUID) RETURNS TEXT
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT left(COALESCE(NULLIF(btrim(m.subject), ''), (SELECT CASE WHEN i.subject ~* '^\s*re\s*:' THEN btrim(i.subject)
      ELSE 'Re: ' || btrim(i.subject) END
    FROM platform_private.b2b_messages AS i
    WHERE i.partner_id = m.partner_id AND i.channel = 'email' AND i.direction = 'in' AND NOT i.bulk
      AND btrim(COALESCE(i.subject, '')) <> ''
    ORDER BY i.created_at DESC, i.id LIMIT 1)), 200)
  FROM platform_private.b2b_messages AS m WHERE m.id = p_message_id
$$;

CREATE FUNCTION platform.b2b_gmail_send_options_v1(p_organization_id UUID, p_partner_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  account platform_private.b2b_gmail_accounts%ROWTYPE;
  message platform_private.b2b_messages%ROWTYPE;
  v_addresses JSONB;
  v_default TEXT;
  v_unconfirmed JSONB;
BEGIN
  PERFORM 1 FROM platform_private.b2b_actor(p_organization_id);
  SELECT a.* INTO account FROM platform_private.b2b_gmail_accounts AS a WHERE a.organization_id = p_organization_id;
  SELECT COALESCE(jsonb_agg(t.address ORDER BY t.address), '[]'::JSONB) INTO v_addresses
  FROM platform_private.b2b_gmail_targets(p_organization_id) AS t WHERE t.partner_id = p_partner_id;
  -- Добавленные агентом: на них не шлём, пока человек не подтвердит адрес.
  SELECT COALESCE(jsonb_agg(lower(btrim(c.value)) ORDER BY c.value), '[]'::JSONB) INTO v_unconfirmed
  FROM platform_private.b2b_partner_contacts AS c
  WHERE c.organization_id = p_organization_id AND c.partner_id = p_partner_id AND c.channel = 'email'
    AND c.added_by_agent AND NOT platform_private.b2b_gmail_own(c.value);
  -- Кому по умолчанию: кто писал нам последним, иначе первый адрес.
  SELECT t.address INTO v_default FROM platform_private.b2b_gmail_targets(p_organization_id) AS t
  LEFT JOIN LATERAL (SELECT max(m.created_at) AS at FROM platform_private.b2b_messages AS m
    WHERE m.partner_id = p_partner_id AND m.channel = 'email' AND m.direction = 'in'
      AND position(t.address IN lower(COALESCE(m.sender, ''))) > 0) AS last ON TRUE
  WHERE t.partner_id = p_partner_id ORDER BY last.at DESC NULLS LAST, t.address LIMIT 1;
  SELECT m.* INTO message FROM platform_private.b2b_messages AS m
  WHERE m.organization_id = p_organization_id AND m.partner_id = p_partner_id AND m.channel = 'email'
    AND m.status IN ('draft', 'approved') ORDER BY m.status = 'approved' DESC LIMIT 1;
  RETURN jsonb_build_object(
    'connected', COALESCE(account.state = 'connected', FALSE),
    'addresses', v_addresses, 'defaultTo', v_default, 'unconfirmed', v_unconfirmed,
    'subject', platform_private.b2b_gmail_subject(message.id),
    'attempt', (SELECT CASE WHEN o.state = 'sending' AND o.started_at < clock_timestamp() - INTERVAL '5 minutes'
        THEN 'unknown' ELSE o.state END
      FROM platform_private.b2b_gmail_outbox AS o WHERE o.message_id = message.id),
    -- Куда уходило: при неизвестном исходе в «Отправленных» ищут письмо именно этому адресу.
    'attemptTo', (SELECT o.to_address FROM platform_private.b2b_gmail_outbox AS o WHERE o.message_id = message.id));
END
$$;

CREATE FUNCTION platform.b2b_gmail_send_begin_v1(p_organization_id UUID, p_message_id UUID, p_to TEXT,
  p_seen_subject TEXT, p_seen_body TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor RECORD;
  account platform_private.b2b_gmail_accounts%ROWTYPE;
  message platform_private.b2b_messages%ROWTYPE;
  attempt platform_private.b2b_gmail_outbox%ROWTYPE;
  v_to TEXT := lower(btrim(p_to));
  v_subject TEXT;
  v_reason TEXT;
  v_token UUID := gen_random_uuid();
  v_thread TEXT;
  v_parent TEXT;
BEGIN
  SELECT * INTO actor FROM platform_private.b2b_actor(p_organization_id);
  PERFORM pg_advisory_xact_lock(hashtextextended('evo:b2b:' || p_organization_id::TEXT, 0));
  SELECT a.* INTO account FROM platform_private.b2b_gmail_accounts AS a
  WHERE a.organization_id = p_organization_id FOR SHARE;
  IF NOT FOUND OR account.state <> 'connected' THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', 'gmail_not_connected');
  END IF;
  SELECT m.* INTO message FROM platform_private.b2b_messages AS m
  WHERE m.organization_id = p_organization_id AND m.id = p_message_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'b2b_not_found' USING ERRCODE = 'P0002'; END IF;
  PERFORM 1 FROM platform_private.b2b_partners AS p
  WHERE p.organization_id = p_organization_id AND p.id = message.partner_id FOR UPDATE;
  -- Под замком партнёра строка перечитывается: стоп мог прийти только что.
  SELECT m.* INTO message FROM platform_private.b2b_messages AS m WHERE m.id = p_message_id FOR UPDATE;
  IF message.channel <> 'email' OR message.direction <> 'out' OR message.imported
    OR message.status NOT IN ('draft', 'approved') THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', 'not_approved');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM platform_private.b2b_gmail_targets(p_organization_id) AS t
    WHERE t.partner_id = message.partner_id AND t.address = v_to) THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', 'no_address');
  END IF;
  v_subject := platform_private.b2b_gmail_subject(message.id);
  IF v_subject IS NULL THEN RETURN jsonb_build_object('status', 'refused', 'reason', 'no_subject'); END IF;
  -- Уходит ровно то, что человек видел на экране.
  IF p_seen_subject IS DISTINCT FROM v_subject OR p_seen_body IS DISTINCT FROM message.body THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', 'changed');
  END IF;
  SELECT o.* INTO attempt FROM platform_private.b2b_gmail_outbox AS o WHERE o.message_id = message.id FOR UPDATE;
  IF FOUND THEN
    IF attempt.state = 'sending' AND attempt.started_at > clock_timestamp() - INTERVAL '5 minutes' THEN
      RETURN jsonb_build_object('status', 'refused', 'reason', 'sending');
    END IF;
    IF attempt.state IN ('sending', 'unknown') THEN
      RETURN jsonb_build_object('status', 'refused', 'reason', 'unknown_outcome');
    END IF;
    IF attempt.state = 'sent' THEN RETURN jsonb_build_object('status', 'refused', 'reason', 'not_approved'); END IF;
  END IF;
  IF message.status = 'draft' THEN
    v_reason := platform_private.b2b_approve_message(p_organization_id, message.partner_id, message.id, actor.membership_id);
  ELSE
    v_reason := platform_private.b2b_refusal(p_organization_id, message.partner_id, 'email', message.kind, message.id);
  END IF;
  IF v_reason IS NOT NULL THEN RETURN jsonb_build_object('status', 'refused', 'reason', v_reason); END IF;

  -- Ответ идёт той же веткой, если тема совпадает с темой последнего письма ветки.
  SELECT m.gmail_thread_id, m.mail_message_id INTO v_thread, v_parent FROM platform_private.b2b_messages AS m
  WHERE m.partner_id = message.partner_id AND m.channel = 'email' AND m.gmail_thread_id IS NOT NULL AND NOT m.bulk
    AND platform_private.b2b_gmail_key(regexp_replace(m.subject, '^\s*((re|fwd?)\s*:\s*)+', '', 'i'))
      = platform_private.b2b_gmail_key(regexp_replace(v_subject, '^\s*((re|fwd?)\s*:\s*)+', '', 'i'))
  ORDER BY m.created_at DESC, m.id LIMIT 1;

  INSERT INTO platform_private.b2b_gmail_outbox AS o (message_id, organization_id, partner_id, to_address, subject, body,
    state, attempt_token, requested_by_membership_id)
  VALUES (message.id, p_organization_id, message.partner_id, v_to, v_subject, message.body, 'sending', v_token,
    actor.membership_id)
  ON CONFLICT (message_id) DO UPDATE SET to_address = excluded.to_address, subject = excluded.subject,
    body = excluded.body, state = 'sending',
    attempt_token = excluded.attempt_token, requested_by_membership_id = excluded.requested_by_membership_id,
    started_at = clock_timestamp(), finished_at = NULL;
  PERFORM platform_private.b2b_audit(p_organization_id, actor.profile_id, 'staff', actor.membership_id,
    'b2b.gmail.send', message.partner_id, jsonb_build_object('messageId', message.id), gen_random_uuid());
  RETURN jsonb_build_object('status', 'ok', 'attempt', v_token, 'to', v_to, 'subject', v_subject, 'body', message.body,
    'from', account.address, 'threadId', v_thread, 'inReplyTo', v_parent);
END
$$;

CREATE FUNCTION platform.b2b_gmail_send_finish_v1(p_organization_id UUID, p_message_id UUID, p_attempt UUID,
  p_outcome TEXT, p_gmail_id TEXT, p_thread_id TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  attempt platform_private.b2b_gmail_outbox%ROWTYPE;
BEGIN
  PERFORM 1 FROM platform_private.b2b_actor(p_organization_id);
  IF p_outcome IS NULL OR p_outcome NOT IN ('sent', 'failed', 'unknown')
    OR p_gmail_id !~ '^[0-9a-f]{1,32}$' OR p_thread_id !~ '^[0-9a-f]{1,32}$' THEN
    RAISE EXCEPTION 'b2b_gmail_invalid' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('evo:b2b:' || p_organization_id::TEXT, 0));
  SELECT o.* INTO attempt FROM platform_private.b2b_gmail_outbox AS o
  WHERE o.organization_id = p_organization_id AND o.message_id = p_message_id AND o.attempt_token = p_attempt FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'stale'); END IF;
  -- Синхронизация уже нашла это письмо в «Отправленных»: исход известен.
  IF attempt.state = 'sent' THEN RETURN jsonb_build_object('status', 'sent'); END IF;
  IF p_outcome = 'sent' THEN
    PERFORM platform_private.b2b_mark_sent(p_organization_id, p_message_id, 'gmail', clock_timestamp());
    -- Тему записи не трогаем: у ответа без темы ушедшая «Re: …» собрана из темы письма партнёра, а запись из CRM читает
    -- и агент. Что ушло на самом деле, хранит b2b_gmail_outbox.
    UPDATE platform_private.b2b_messages AS m SET body = attempt.body,
      recipients = attempt.to_address, sender = 'evoadmissions@gmail.com',
      gmail_message_id = COALESCE(m.gmail_message_id, p_gmail_id),
      gmail_thread_id = COALESCE(m.gmail_thread_id, p_thread_id)
    WHERE m.id = p_message_id AND m.status = 'sent'
      AND NOT EXISTS (SELECT 1 FROM platform_private.b2b_messages AS x WHERE x.partner_id = m.partner_id
        AND x.gmail_message_id = p_gmail_id AND x.id <> m.id);
  END IF;
  UPDATE platform_private.b2b_gmail_outbox AS o SET state = p_outcome, finished_at = clock_timestamp()
  WHERE o.message_id = p_message_id;
  RETURN jsonb_build_object('status', p_outcome);
END
$$;

-- ---------------------------------------------------------------------------
-- Права: человеку-администратору только его функции, серверу приложения только синхронизацию, агенту ничего.
-- ---------------------------------------------------------------------------
DO $b2b_gmail_grants$
DECLARE f RECORD;
BEGIN
  FOR f IN SELECT p.oid::regprocedure AS signature FROM pg_catalog.pg_proc p
    WHERE p.pronamespace IN ('platform'::regnamespace, 'platform_private'::regnamespace)
      AND (p.proname LIKE 'b2b\_gmail\_%' OR p.proname IN ('b2b_allowed_emails', 'b2b_mark_sent', 'b2b_message_reapproval'))
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent',
      f.signature);
  END LOOP;
END
$b2b_gmail_grants$;
GRANT EXECUTE ON FUNCTION platform.b2b_gmail_may_send_v1(UUID), platform.b2b_gmail_status_v1(UUID),
  platform.b2b_gmail_oauth_start_v1(UUID, TEXT, TEXT),
  platform.b2b_gmail_oauth_take_v1(UUID, TEXT), platform.b2b_gmail_disconnect_v1(UUID),
  platform.b2b_gmail_send_options_v1(UUID, UUID), platform.b2b_gmail_send_begin_v1(UUID, UUID, TEXT, TEXT, TEXT),
  platform.b2b_gmail_send_finish_v1(UUID, UUID, UUID, TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION platform.b2b_gmail_connect_v1(UUID, UUID, TEXT, TEXT), platform.b2b_gmail_token_v1(UUID),
  platform.b2b_gmail_sync_claim_v1(UUID), platform.b2b_gmail_store_v1(UUID, UUID, JSONB),
  platform.b2b_gmail_sync_finish_v1(UUID, UUID, JSONB) TO service_role;

DO $b2b_gmail_verify$
DECLARE f RECORD; t TEXT; v_server TEXT[] := ARRAY['b2b_gmail_connect_v1', 'b2b_gmail_token_v1', 'b2b_gmail_sync_claim_v1',
  'b2b_gmail_store_v1', 'b2b_gmail_sync_finish_v1'];
BEGIN
  FOR f IN SELECT p.oid, p.proname, p.pronamespace = 'platform'::regnamespace AS exposed, p.prosecdef, p.proconfig, p.proacl
    FROM pg_catalog.pg_proc p
    WHERE p.pronamespace IN ('platform'::regnamespace, 'platform_private'::regnamespace)
      AND (p.proname LIKE 'b2b\_gmail\_%' OR p.proname IN ('b2b_allowed_emails', 'b2b_mark_sent', 'b2b_message_reapproval'))
  LOOP
    IF NOT f.prosecdef OR f.proconfig IS DISTINCT FROM ARRAY['search_path=""']::TEXT[]
      OR has_function_privilege('anon', f.oid, 'EXECUTE') OR has_function_privilege('evo_ai_agent', f.oid, 'EXECUTE')
      OR EXISTS (SELECT 1 FROM aclexplode(f.proacl) a WHERE a.grantee = 0)
      OR has_function_privilege('authenticated', f.oid, 'EXECUTE') <> (f.exposed AND f.proname <> ALL (v_server))
      OR has_function_privilege('service_role', f.oid, 'EXECUTE') <> (f.exposed AND f.proname = ANY (v_server))
    THEN
      RAISE EXCEPTION 'b2b_gmail_verify_function: %', f.proname USING ERRCODE = '55000';
    END IF;
  END LOOP;
  FOREACH t IN ARRAY ARRAY['platform_private.b2b_gmail_accounts', 'platform_private.b2b_gmail_oauth_states',
    'platform_private.b2b_gmail_outbox']
  LOOP
    IF NOT (SELECT c.relrowsecurity AND c.relforcerowsecurity FROM pg_catalog.pg_class c WHERE c.oid = to_regclass(t))
      OR has_table_privilege('anon', t, 'SELECT, INSERT, UPDATE, DELETE')
      OR has_table_privilege('authenticated', t, 'SELECT, INSERT, UPDATE, DELETE')
      OR has_table_privilege('service_role', t, 'SELECT, INSERT, UPDATE, DELETE')
    THEN
      RAISE EXCEPTION 'b2b_gmail_verify_table: %', t USING ERRCODE = '55000';
    END IF;
  END LOOP;
END
$b2b_gmail_verify$;

NOTIFY pgrst, 'reload schema';

COMMIT;
