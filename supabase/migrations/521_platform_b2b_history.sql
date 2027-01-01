-- «Партнёры (B2B)»: прежняя переписка из почты (владелец 01.01.2027: «we already had some history on b2b deals. i want all in
-- our platform»). Номер миграции временный: окончательный даёт ведущая сессия.
--
-- Что добавляет:
--   * виды «Вуз», «Платформа», «Госорган», «Маркетинг» и страну организации;
--   * письма из почты: настоящая дата, отправитель, получатели, имена вложений; текст до 30 000 знаков;
--   * сводку для агента отдельно от сводки для сотрудников: агент не получает ни писем из импорта, ни сводки сотрудников;
--   * «Ответ не нужен»: входящее не позже отметки не ставит партнёра в «Ждут вас»;
--   * карточку с лентой по страницам: открываются последние письма, ранние — по кнопке;
--   * загрузку одного партнёра с перепиской — функция без прав, её запускает владелец базы; повтор ничего не удваивает и
--     не переписывает того, что сотрудники поменяли после первой загрузки.
--
-- Письма из импорта не запускают правило «не пишите», не ставят напоминаний и не занимают суточный лимит новых контактов.
-- Правки прежних функций — самопроверяемой заменой над текущим определением. Forward-only.

BEGIN;

DO $b2b_history_guard$
BEGIN
  -- Сначала «уже применена»: миграция меняет подпись b2b_partner_v1, и проверка зависимостей сработала бы раньше.
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'platform_private'
    AND table_name = 'b2b_partners' AND column_name = 'import_key') THEN
    RAISE EXCEPTION 'b2b_history_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regprocedure('platform_private.b2b_save_partner(uuid,uuid,jsonb,text,uuid)') IS NULL
    OR to_regprocedure('platform.ai_agent_tool_get_partner_v1(uuid,text,jsonb)') IS NULL
    OR to_regprocedure('platform.b2b_partner_v1(uuid,uuid)') IS NULL
    OR to_regclass('platform_private.b2b_messages') IS NULL THEN
    RAISE EXCEPTION 'b2b_history_dependency_missing' USING ERRCODE = '55000';
  END IF;
END
$b2b_history_guard$;

-- Замена куска определения функции: кусок должен встретиться ровно один раз.
CREATE FUNCTION pg_temp.b2b_history_replace(p_signature TEXT, p_old TEXT, p_new TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE body TEXT := pg_get_functiondef(to_regprocedure(p_signature));
BEGIN
  IF body IS NULL OR (length(body) - length(replace(body, p_old, ''))) / length(p_old) IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'b2b_history_anchor_drift: % [%]', p_signature, left(p_old, 60) USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(body, p_old, p_new);
END
$$;

-- ---------------------------------------------------------------------------
-- 1. Таблицы.
-- ---------------------------------------------------------------------------
ALTER TABLE platform_private.b2b_partners DROP CONSTRAINT b2b_partners_kind_check;
ALTER TABLE platform_private.b2b_partners ADD CONSTRAINT b2b_partners_kind_check CHECK (kind IN
  ('school', 'learning_center', 'language_school', 'university', 'agency', 'platform', 'marketing', 'government', 'employer', 'other'));
ALTER TABLE platform_private.b2b_partners DROP CONSTRAINT b2b_partners_summary_check;
ALTER TABLE platform_private.b2b_partners ADD CONSTRAINT b2b_partners_summary_check CHECK (char_length(summary) <= 20000);
ALTER TABLE platform_private.b2b_partners
  ADD COLUMN country TEXT CONSTRAINT b2b_partners_country_check CHECK (char_length(country) BETWEEN 1 AND 80),
  -- Всё, что агент знает о партнёре словами. Сводку сотрудников (summary) он не читает.
  ADD COLUMN agent_summary TEXT CONSTRAINT b2b_partners_agent_summary_check CHECK (char_length(agent_summary) <= 2000),
  ADD COLUMN answered_through TIMESTAMPTZ,
  ADD COLUMN import_key TEXT CONSTRAINT b2b_partners_import_key_check CHECK (char_length(import_key) BETWEEN 1 AND 200),
  -- Что дала прошлая загрузка: повтор меняет только то, что с тех пор никто не трогал.
  ADD COLUMN import_snapshot JSONB;
CREATE UNIQUE INDEX b2b_partners_import_key ON platform_private.b2b_partners (organization_id, import_key)
  WHERE import_key IS NOT NULL;
-- Сводку, которую агент записал сам до этой миграции и которую люди не сохраняли, он видит и дальше.
UPDATE platform_private.b2b_partners AS p SET agent_summary = p.summary
WHERE p.source = 'agent_search' AND p.summary IS NOT NULL AND NOT EXISTS (SELECT 1 FROM platform.audit_events AS a
  WHERE a.organization_id = p.organization_id AND a.resource_type = 'b2b_partner' AND a.resource_id = p.id
    AND a.action = 'b2b.partner.save' AND a.actor_profile_id IS NOT NULL);

ALTER TABLE platform_private.b2b_messages
  ADD COLUMN imported BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN attachments TEXT[] NOT NULL DEFAULT '{}'::TEXT[]
    CONSTRAINT b2b_messages_attachments_check CHECK (cardinality(attachments) <= 50),
  ADD COLUMN thread_key TEXT CONSTRAINT b2b_messages_thread_key_check CHECK (char_length(thread_key) <= 200),
  ADD COLUMN sender TEXT CONSTRAINT b2b_messages_sender_check CHECK (char_length(sender) <= 500),
  ADD COLUMN recipients TEXT CONSTRAINT b2b_messages_recipients_check CHECK (char_length(recipients) <= 5000),
  ADD COLUMN import_fingerprint TEXT;
ALTER TABLE platform_private.b2b_messages DROP CONSTRAINT b2b_messages_body_check;
ALTER TABLE platform_private.b2b_messages ADD CONSTRAINT b2b_messages_body_check
  CHECK (char_length(body) BETWEEN 1 AND CASE WHEN imported THEN 30000 ELSE 8000 END);
ALTER TABLE platform_private.b2b_messages DROP CONSTRAINT b2b_messages_subject_check;
ALTER TABLE platform_private.b2b_messages ADD CONSTRAINT b2b_messages_subject_check
  CHECK (char_length(subject) <= CASE WHEN imported THEN 500 ELSE 200 END);
ALTER TABLE platform_private.b2b_messages ADD CONSTRAINT b2b_messages_imported_check
  CHECK (NOT imported OR (channel = 'email' AND status IN ('sent', 'received')));
CREATE UNIQUE INDEX b2b_messages_import_key ON platform_private.b2b_messages (partner_id, import_fingerprint)
  WHERE import_fingerprint IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 2. Правила исходящих. «Не пишите» из писем импорта не считается: это старая переписка, а не новый ответ.
-- ---------------------------------------------------------------------------
SELECT pg_temp.b2b_history_replace('platform_private.b2b_refusal(uuid,uuid,text,text,uuid)',
  $old$AND platform_private.b2b_is_stop_message(t.body)) THEN$old$,
  $new$AND platform_private.b2b_is_stop_message(t.body)
      AND NOT EXISTS (SELECT 1 FROM platform_private.b2b_messages AS i WHERE i.id = t.message_id AND i.imported)) THEN$new$);
-- С кем уже переписывались, тому «первое предложение» не готовят.
SELECT pg_temp.b2b_history_replace('platform_private.b2b_refusal(uuid,uuid,text,text,uuid)',
  $old$m.kind = 'offer'$old$, $new$(m.kind = 'offer' OR (m.imported AND m.direction = 'out'))$new$);

-- ---------------------------------------------------------------------------
-- 3. Страна при сохранении. Сайт, общий с другим партнёром (бывает у загруженных), не мешает править остальное: дубль по
-- домену проверяется, только когда сайт меняют.
-- ---------------------------------------------------------------------------
SELECT pg_temp.b2b_history_replace('platform_private.b2b_save_partner(uuid,uuid,jsonb,text,uuid)',
  $old$'stage', 'contacts'))$old$, $new$'stage', 'contacts', 'country'))$new$);
SELECT pg_temp.b2b_history_replace('platform_private.b2b_save_partner(uuid,uuid,jsonb,text,uuid)',
  $old$v_city TEXT;$old$, $new$v_city TEXT;
  v_country TEXT;$new$);
SELECT pg_temp.b2b_history_replace('platform_private.b2b_save_partner(uuid,uuid,jsonb,text,uuid)',
  $old$ELSE existing.website END), '');$old$,
  $new$ELSE existing.website END), '');
  v_country := NULLIF(btrim(CASE WHEN p_payload ? 'country' THEN p_payload ->> 'country' ELSE existing.country END), '');$new$);
SELECT pg_temp.b2b_history_replace('platform_private.b2b_save_partner(uuid,uuid,jsonb,text,uuid)',
  $old$OR (v_domain IS NOT NULL AND p.domain_key = v_domain))$old$,
  $new$OR (v_domain IS NOT NULL AND p.domain_key = v_domain AND (p_partner_id IS NULL OR v_website IS DISTINCT FROM existing.website)))$new$);
SELECT pg_temp.b2b_history_replace('platform_private.b2b_save_partner(uuid,uuid,jsonb,text,uuid)',
  $old$source_url, owner_membership_id)$old$, $new$source_url, owner_membership_id, country)$new$);
SELECT pg_temp.b2b_history_replace('platform_private.b2b_save_partner(uuid,uuid,jsonb,text,uuid)',
  $old$p_owner_membership_id);$old$, $new$p_owner_membership_id, v_country);$new$);
SELECT pg_temp.b2b_history_replace('platform_private.b2b_save_partner(uuid,uuid,jsonb,text,uuid)',
  $old$website = v_website, domain_key = v_domain,$old$,
  $new$website = v_website, country = v_country,
      domain_key = CASE WHEN v_website IS NOT DISTINCT FROM p.website THEN p.domain_key ELSE v_domain END,$new$);

-- ---------------------------------------------------------------------------
-- 4. Команды: страна в карточке и «Ответ не нужен». `through` — время входящего, которое человек видел: написанное позже
-- остаётся в «Ждут вас».
-- ---------------------------------------------------------------------------
SELECT pg_temp.b2b_history_replace('platform.b2b_command_v1(uuid,text,jsonb,uuid)',
  $old$'stage', 'contacts']$old$, $new$'stage', 'contacts', 'country']$new$);
SELECT pg_temp.b2b_history_replace('platform.b2b_command_v1(uuid,text,jsonb,uuid)',
  $old$WHEN 'chat.claim' THEN ARRAY['partnerId', 'conversationId']$old$,
  $new$WHEN 'chat.claim' THEN ARRAY['partnerId', 'conversationId']
    WHEN 'reply.not_needed' THEN ARRAY['partnerId', 'through']$new$);
SELECT pg_temp.b2b_history_replace('platform.b2b_command_v1(uuid,text,jsonb,uuid)',
  $old$v_closed BOOLEAN := FALSE;$old$,
  $new$v_closed BOOLEAN := FALSE;
  v_in_at TIMESTAMPTZ;$new$);
SELECT pg_temp.b2b_history_replace('platform.b2b_command_v1(uuid,text,jsonb,uuid)',
  $old$  WHEN 'stop.set' THEN
    PERFORM$old$,
  $new$  WHEN 'reply.not_needed' THEN
    IF p_payload ? 'through' AND (p_payload ->> 'through') IS NOT NULL AND p_payload ->> 'through'
      !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}(:?\d{2})?)$' THEN
      RAISE EXCEPTION 'b2b_invalid' USING ERRCODE = '22023';
    END IF;
    SELECT max(t.at) INTO v_in_at FROM platform_private.b2b_thread(p_organization_id, partner.id) AS t
    WHERE t.direction = 'in';
    IF v_in_at IS NULL THEN
      v_result := jsonb_build_object('status', 'refused', 'reason', 'nothing_to_answer');
    ELSE
      v_in_at := LEAST(COALESCE((p_payload ->> 'through')::TIMESTAMPTZ, v_in_at), v_in_at);
      UPDATE platform_private.b2b_partners AS p SET answered_through = GREATEST(p.answered_through, v_in_at),
        updated_at = clock_timestamp() WHERE p.id = partner.id;
      v_result := jsonb_build_object('status', 'saved');
    END IF;
  WHEN 'stop.set' THEN
    PERFORM$new$);

-- В названии действия журнала подчёркиваний не бывает: «b2b.reply.not.needed».
SELECT pg_temp.b2b_history_replace('platform.b2b_command_v1(uuid,text,jsonb,uuid)',
  $old$'b2b.' || p_operation, v_partner$old$, $new$'b2b.' || replace(p_operation, '_', '.'), v_partner$new$);

-- ---------------------------------------------------------------------------
-- 5. Чтение: страна и адреса в списке, «Ждут вас» с учётом отметки, лента по страницам.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION platform.b2b_board_v1(p_organization_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_today DATE := (statement_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE;
BEGIN
  PERFORM 1 FROM platform_private.b2b_actor(p_organization_id);
  RETURN jsonb_build_object(
    'newToday', platform_private.b2b_new_contacts(p_organization_id),
    'newLimit', COALESCE((SELECT s.daily_new_contact_limit FROM platform_private.b2b_settings AS s
      WHERE s.organization_id = p_organization_id), 10),
    'partners', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.name, 'kind', p.kind, 'city', p.city, 'country', p.country, 'stage', p.stage,
        'priority', p.priority, 'doNotContact', p.do_not_contact,
        -- Адреса и номера — для поиска по списку.
        'addresses', COALESCE((SELECT jsonb_agg(c.value ORDER BY c.created_at, c.id)
          FROM platform_private.b2b_partner_contacts AS c
          WHERE c.organization_id = p_organization_id AND c.partner_id = p.id), '[]'::JSONB),
        'pending', (SELECT m.status FROM platform_private.b2b_messages AS m
          WHERE m.partner_id = p.id AND m.status IN ('draft', 'approved') ORDER BY m.status = 'approved' DESC LIMIT 1),
        'awaitingUs', t.in_at IS NOT NULL AND (t.out_at IS NULL OR t.in_at > t.out_at)
          AND (p.answered_through IS NULL OR t.in_at > p.answered_through),
        'reminderDue', p.next_reminder_on IS NOT NULL AND p.next_reminder_on <= v_today AND NOT p.do_not_contact
          AND p.stage NOT IN ('partner', 'declined') AND (t.in_at IS NULL OR t.in_at < t.out_at),
        -- Начало последнего сообщения и его время: строка списка читается как в мессенджере.
        'lastAt', GREATEST(t.in_at, t.out_at), 'lastFromUs', COALESCE(t.out_at > t.in_at, t.out_at IS NOT NULL),
        'lastText', left(regexp_replace(t.last_text, '\s+', ' ', 'g'), 160))
      ORDER BY array_position(ARRAY['high', 'normal', 'low'], p.priority), p.updated_at DESC, p.id)
      FROM (SELECT x.* FROM platform_private.b2b_partners AS x WHERE x.organization_id = p_organization_id
        ORDER BY x.updated_at DESC, x.id LIMIT 500) AS p
      CROSS JOIN LATERAL (SELECT max(h.at) FILTER (WHERE h.direction = 'in') AS in_at,
        max(h.at) FILTER (WHERE h.direction = 'out') AS out_at,
        (array_agg(h.body ORDER BY h.at DESC, h.message_id))[1] AS last_text
        FROM platform_private.b2b_thread(p_organization_id, p.id) AS h) AS t), '[]'::JSONB));
END
$$;

-- Карточка: последние p_feed_limit записей ленты и сколько их всего.
DROP FUNCTION platform.b2b_partner_v1(UUID, UUID);
CREATE FUNCTION platform.b2b_partner_v1(p_organization_id UUID, p_partner_id UUID, p_feed_limit INTEGER DEFAULT 30)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  partner platform_private.b2b_partners%ROWTYPE;
  v_phone TEXT[];
  v_ig TEXT[];
  v_limit INTEGER := LEAST(GREATEST(COALESCE(p_feed_limit, 30), 1), 5000);
  v_feed JSONB;
  v_total INTEGER;
  v_in_at TIMESTAMPTZ;
  v_out_at TIMESTAMPTZ;
BEGIN
  PERFORM 1 FROM platform_private.b2b_actor(p_organization_id);
  SELECT p.* INTO partner FROM platform_private.b2b_partners AS p
  WHERE p.organization_id = p_organization_id AND p.id = p_partner_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'b2b_not_found' USING ERRCODE = 'P0002'; END IF;
  SELECT array_agg(k) FILTER (WHERE c.channel IN ('phone', 'whatsapp')), array_agg(k) FILTER (WHERE c.channel = 'instagram')
  INTO v_phone, v_ig
  FROM platform_private.b2b_partner_contacts AS c CROSS JOIN LATERAL unnest(c.match_keys) AS k
  WHERE c.organization_id = p_organization_id AND c.partner_id = p_partner_id;
  SELECT max(t.at) FILTER (WHERE t.direction = 'in'), max(t.at) FILTER (WHERE t.direction = 'out')
  INTO v_in_at, v_out_at FROM platform_private.b2b_thread(p_organization_id, p_partner_id) AS t;
  WITH entries AS (
    SELECT m.id, COALESCE(m.sent_at, m.created_at) AS at, m.channel, m.direction, m.kind, m.status, m.subject, m.body,
      m.author, NULL::UUID AS "conversationId", NULL::TEXT AS "chatLabel", m.sender, m.recipients, m.attachments
    FROM platform_private.b2b_messages AS m
    WHERE m.organization_id = p_organization_id AND m.partner_id = p_partner_id
      AND m.status IN ('sent', 'received', 'noted') AND m.sent_via IS DISTINCT FROM 'inbox'
    UNION ALL
    SELECT t.message_id, t.at, t.channel, t.direction, NULL, NULL, NULL, t.body,
      CASE t.direction WHEN 'in' THEN 'partner' ELSE 'staff' END, t.conversation_id,
      platform_private.b2b_chat_label(p_organization_id, t.conversation_id), NULL, NULL, '{}'::TEXT[]
    FROM platform_private.b2b_thread(p_organization_id, p_partner_id) AS t WHERE t.conversation_id IS NOT NULL
  )
  SELECT (SELECT count(*) FROM entries),
    (SELECT jsonb_agg(to_jsonb(f) ORDER BY f.at, f.id)
     FROM (SELECT * FROM entries AS e ORDER BY e.at DESC, e.id DESC LIMIT v_limit) AS f)
  INTO v_total, v_feed;
  RETURN jsonb_build_object(
    'partner', jsonb_build_object('id', partner.id, 'name', partner.name, 'kind', partner.kind, 'city', partner.city,
      'country', partner.country, 'website', partner.website, 'summary', partner.summary,
      'source', partner.source, 'sourceUrl', partner.source_url,
      'stage', partner.stage, 'priority', partner.priority, 'doNotContact', partner.do_not_contact,
      'doNotContactReason', partner.do_not_contact_reason, 'nextReminderOn', partner.next_reminder_on,
      'ownerName', (SELECT pr.display_name FROM platform.organization_memberships AS m
        JOIN platform.profiles AS pr ON pr.id = m.profile_id
        WHERE m.organization_id = p_organization_id AND m.id = partner.owner_membership_id)),
    'contacts', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'channel', c.channel, 'value', c.value,
        'personName', c.person_name, 'roleTitle', c.role_title, 'sourceUrl', c.source_url) ORDER BY c.created_at, c.id)
      FROM platform_private.b2b_partner_contacts AS c
      WHERE c.organization_id = p_organization_id AND c.partner_id = p_partner_id), '[]'::JSONB),
    'feed', COALESCE(v_feed, '[]'::JSONB),
    'feedTotal', v_total,
    -- Входящее, на которое ещё не ответили и не отметили «Ответ не нужен».
    'awaitingSince', CASE WHEN v_in_at IS NOT NULL AND (v_out_at IS NULL OR v_in_at > v_out_at)
      AND (partner.answered_through IS NULL OR v_in_at > partner.answered_through) THEN v_in_at END,
    'pending', (SELECT jsonb_build_object('id', m.id, 'channel', m.channel, 'kind', m.kind, 'status', m.status,
        'subject', m.subject, 'body', m.body, 'author', m.author,
        'refusal', platform_private.b2b_refusal(p_organization_id, p_partner_id, m.channel, m.kind, m.id))
      FROM platform_private.b2b_messages AS m
      WHERE m.organization_id = p_organization_id AND m.partner_id = p_partner_id AND m.status IN ('draft', 'approved')
      ORDER BY m.status = 'approved' DESC LIMIT 1),
    'chats', COALESCE((SELECT jsonb_agg(jsonb_build_object('conversationId', c.id,
        'channel', CASE WHEN platform_private.wazzup_is_instagram_conversation(p_organization_id, c.id)
          THEN 'instagram' ELSE 'whatsapp' END,
        'label', platform_private.b2b_chat_label(p_organization_id, c.id),
        'linked', pc.partner_id IS NOT NULL, 'hasSalesLead', l.id IS NOT NULL, 'leadStage', l.stage_key,
        -- Привязан, но стал клиентским: его сообщений в ленте нет (b2b_partner_chat).
        'excluded', pc.partner_id IS NOT NULL AND NOT platform_private.b2b_partner_chat(p_organization_id, c.id),
        'lastInboundMessageId', last_in.id) ORDER BY (pc.partner_id IS NOT NULL) DESC, last_in.created_at DESC NULLS LAST, c.id)
      FROM platform_private.wazzup_chat_bindings AS b
      JOIN platform.communication_conversations AS c ON c.organization_id = b.organization_id AND c.id = b.conversation_id
      LEFT JOIN platform_private.b2b_partner_conversations AS pc
        ON pc.organization_id = b.organization_id AND pc.conversation_id = b.conversation_id
      LEFT JOIN platform.leads AS l ON l.organization_id = c.organization_id AND l.id = c.canonical_lead_id
        AND l.lifecycle_state = 'open'
      LEFT JOIN LATERAL (SELECT m.id, m.created_at FROM platform.communication_messages AS m
        WHERE m.organization_id = p_organization_id AND m.conversation_id = c.id AND m.direction = 'inbound'
        ORDER BY m.created_at DESC, m.id DESC LIMIT 1) AS last_in ON TRUE
      WHERE b.organization_id = p_organization_id AND (pc.partner_id = p_partner_id OR (pc.partner_id IS NULL
        AND (b.chat_digits = ANY (COALESCE(v_ig, ARRAY[]::TEXT[]))
          OR ('+' || b.chat_digits) = ANY (COALESCE(v_phone, ARRAY[]::TEXT[])))
        AND NOT platform_private.b2b_client_chat(b.organization_id, b.conversation_id)))), '[]'::JSONB),
    'log', COALESCE((SELECT jsonb_agg(to_jsonb(e) ORDER BY e.at DESC) FROM (
      SELECT a.action, a.created_at AS at, pr.display_name AS "actorName"
      FROM platform.audit_events AS a
      LEFT JOIN platform.profiles AS pr ON pr.id = a.actor_profile_id
      WHERE a.organization_id = p_organization_id AND a.resource_type = 'b2b_partner' AND a.resource_id = p_partner_id
      ORDER BY a.created_at DESC, a.id DESC LIMIT 30) AS e), '[]'::JSONB));
END
$$;

-- ---------------------------------------------------------------------------
-- 6. Агент. Из импорта он получает только свою сводку и счётчики с датами: письма, темы, вложения и сводку сотрудников —
-- никогда. Свою сводку он пишет в agent_summary; сводку сотрудников заполняет, только пока её не меняли.
-- ---------------------------------------------------------------------------
SELECT pg_temp.b2b_history_replace('platform.ai_agent_tool_get_partner_v1(uuid,text,jsonb)',
  $old$'kind', partner.kind, 'city', partner.city,$old$,
  $new$'kind', partner.kind, 'city', partner.city, 'country', partner.country,$new$);
SELECT pg_temp.b2b_history_replace('platform.ai_agent_tool_get_partner_v1(uuid,text,jsonb)',
  $old$'summary', partner.summary,$old$, $new$'summary', partner.agent_summary,$new$);
SELECT pg_temp.b2b_history_replace('platform.ai_agent_tool_get_partner_v1(uuid,text,jsonb)',
  $old$    -- Почта и телефоны замаскированы$old$,
  $new$    -- Прежняя переписка из почты: только сколько и когда.
    'imported_history', (SELECT jsonb_build_object('letters_from_us', count(*) FILTER (WHERE m.direction = 'out'),
        'letters_from_them', count(*) FILTER (WHERE m.direction = 'in'), 'first_at', min(m.created_at),
        'last_at', max(m.created_at))
      FROM platform_private.b2b_messages AS m WHERE m.partner_id = partner.id AND m.imported HAVING count(*) > 0),
    -- Почта и телефоны замаскированы$new$);
SELECT pg_temp.b2b_history_replace('platform.ai_agent_tool_get_partner_v1(uuid,text,jsonb)',
  $old$AND m.status IN ('sent', 'received', 'noted') AND m.sent_via IS DISTINCT FROM 'inbox'$old$,
  $new$AND m.status IN ('sent', 'received', 'noted') AND m.sent_via IS DISTINCT FROM 'inbox' AND NOT m.imported$new$);

SELECT pg_temp.b2b_history_replace('platform.ai_agent_tool_list_partners_v1(uuid,text,jsonb)',
  $old$SELECT p.id, p.name, p.kind, p.city, p.stage,$old$, $new$SELECT p.id, p.name, p.kind, p.city, p.country, p.stage,$new$);
-- Агенту «ждёт ответа» — только то, что он может прочитать: письма импорта ему не видны, отвечать вслепую он не должен.
SELECT pg_temp.b2b_history_replace('platform.ai_agent_tool_list_partners_v1(uuid,text,jsonb)',
  $old$max(h.at) FILTER (WHERE h.direction = 'out') AS out_at$old$,
  $new$max(h.at) FILTER (WHERE h.direction = 'out') AS out_at,
      max(h.at) FILTER (WHERE h.direction = 'in' AND NOT EXISTS (SELECT 1 FROM platform_private.b2b_messages AS i
        WHERE i.id = h.message_id AND i.imported)) AS read_at$new$);
SELECT pg_temp.b2b_history_replace('platform.ai_agent_tool_list_partners_v1(uuid,text,jsonb)',
  $old$(t.in_at IS NOT NULL AND (t.out_at IS NULL OR t.in_at > t.out_at)) AS awaiting_us,$old$,
  $new$(t.read_at IS NOT NULL AND (t.out_at IS NULL OR t.read_at > t.out_at)
        AND (p.answered_through IS NULL OR t.read_at > p.answered_through)) AS awaiting_us,$new$);
SELECT pg_temp.b2b_history_replace('platform.ai_agent_tool_list_partners_v1(uuid,text,jsonb)',
  $old$'kind', f.kind, 'city', f.city,$old$, $new$'kind', f.kind, 'city', f.city, 'country', f.country,$new$);

SELECT pg_temp.b2b_history_replace('platform.ai_agent_tool_add_partner_v1(uuid,text,jsonb)',
  $old$'city', p_args ->> 'city', $old$, $new$'city', p_args ->> 'city', 'country', p_args ->> 'country', $new$);
SELECT pg_temp.b2b_history_replace('platform.ai_agent_tool_add_partner_v1(uuid,text,jsonb)',
  $old$  IF v_result ->> 'status' = 'created' THEN$old$,
  $new$  IF v_result ->> 'status' = 'created' THEN
    UPDATE platform_private.b2b_partners AS p SET agent_summary = NULLIF(btrim(p_args ->> 'summary'), '')
    WHERE p.id = (v_result ->> 'partnerId')::UUID;$new$);

SELECT pg_temp.b2b_history_replace('platform.ai_agent_tool_update_partner_v1(uuid,text,jsonb)',
  $old$'city', p_args ->> 'city', $old$, $new$'city', p_args ->> 'city', 'country', p_args ->> 'country', $new$);
SELECT pg_temp.b2b_history_replace('platform.ai_agent_tool_update_partner_v1(uuid,text,jsonb)',
  $old$'summary', p_args ->> 'summary', $old$, $new$$new$);
SELECT pg_temp.b2b_history_replace('platform.ai_agent_tool_update_partner_v1(uuid,text,jsonb)',
  $old$  IF v_result ->> 'status' = 'saved' THEN$old$,
  $new$  IF v_result ->> 'status' = 'saved' THEN
    IF p_args ? 'summary' THEN
      UPDATE platform_private.b2b_partners AS p SET
        summary = CASE WHEN p.summary IS NULL OR p.summary = p.agent_summary
          THEN NULLIF(btrim(p_args ->> 'summary'), '') ELSE p.summary END,
        agent_summary = NULLIF(btrim(p_args ->> 'summary'), '')
      WHERE p.id = partner.id;
    END IF;$new$);

UPDATE platform_private.ai_agent_tool_schemas SET input_schema = $j${"type":"object","properties":{"name":{"type":"string","minLength":1,"maxLength":200,"description":"Organisation name as written on its own page."},"kind":{"type":"string","enum":["school","learning_center","language_school","university","agency","platform","marketing","government","employer","other"],"description":"Type."},"city":{"type":"string","minLength":1,"maxLength":80,"description":"City."},"country":{"type":"string","minLength":1,"maxLength":80,"description":"Country, in Russian."},"website":{"type":"string","minLength":1,"maxLength":500,"description":"Organisation website."},"summary":{"type":"string","minLength":1,"maxLength":2000,"description":"What they do and why EVO is useful to them, 1-3 sentences."},"source_url":{"type":"string","minLength":1,"maxLength":1000,"description":"Page where these facts are written (http or https)."},"priority":{"type":"string","enum":["high","normal","low"],"default":"normal","description":"Priority."},"contacts":{"type":"array","maxItems":10,"description":"Public contacts of the organisation.","items":{"type":"object","properties":{"channel":{"type":"string","enum":["email","phone","whatsapp","instagram"],"description":"Contact kind."},"value":{"type":"string","minLength":1,"maxLength":200,"description":"Address, number or handle."},"person_name":{"type":"string","minLength":1,"maxLength":120,"description":"Contact person, only in their work role."},"role_title":{"type":"string","minLength":1,"maxLength":120,"description":"Their role."},"source_url":{"type":"string","minLength":1,"maxLength":1000,"description":"Page where this contact is published."}},"required":["channel","value"],"additionalProperties":false}}},"required":["name","kind","source_url"],"additionalProperties":false}$j$::jsonb
  WHERE tool = 'add_partner';
UPDATE platform_private.ai_agent_tool_schemas SET input_schema = $j${"type":"object","properties":{"partner_id":{"type":"string","pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$","description":"Partner id."},"name":{"type":"string","minLength":1,"maxLength":200,"description":"Organisation name."},"kind":{"type":"string","enum":["school","learning_center","language_school","university","agency","platform","marketing","government","employer","other"],"description":"Type."},"city":{"type":"string","minLength":1,"maxLength":80,"description":"City."},"country":{"type":"string","minLength":1,"maxLength":80,"description":"Country, in Russian."},"website":{"type":"string","minLength":1,"maxLength":500,"description":"Organisation website."},"summary":{"type":"string","minLength":1,"maxLength":2000,"description":"Short summary."},"priority":{"type":"string","enum":["high","normal","low"],"description":"Priority."},"stage":{"type":"string","enum":["found","qualified","declined"],"description":"Sorting stage."}},"required":["partner_id"],"additionalProperties":false}$j$::jsonb
  WHERE tool = 'update_partner';

-- ---------------------------------------------------------------------------
-- 7. Загрузка партнёра с перепиской. Права на функцию — ни у кого: её запускает владелец базы. Ошибка называет поле и
-- никогда не значение. Один вызов — всё или ничего.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.b2b_import_keys(p_value JSONB, p_path TEXT, p_allowed TEXT[])
RETURNS VOID LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF jsonb_typeof(p_value) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'b2b_import_invalid: %', p_path USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_value) AS key WHERE key <> ALL (p_allowed)) THEN
    RAISE EXCEPTION 'b2b_import_invalid: % has an unknown field', p_path USING ERRCODE = '22023';
  END IF;
END
$$;

-- Строка или ничего (null и пустая — ничего); не строка, длиннее предела или нет обязательной — отказ.
CREATE FUNCTION platform_private.b2b_import_text(p_value JSONB, p_path TEXT, p_max INTEGER, p_required BOOLEAN DEFAULT FALSE)
RETURNS TEXT LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_text TEXT;
BEGIN
  IF jsonb_typeof(p_value) = 'string' THEN
    v_text := NULLIF(btrim(p_value #>> '{}', E' \t\r\n'), '');
  ELSIF jsonb_typeof(p_value) IS DISTINCT FROM 'null' AND p_value IS NOT NULL THEN
    RAISE EXCEPTION 'b2b_import_invalid: %', p_path USING ERRCODE = '22023';
  END IF;
  IF (p_required AND v_text IS NULL) OR char_length(v_text) > p_max THEN
    RAISE EXCEPTION 'b2b_import_invalid: %', p_path USING ERRCODE = '22023';
  END IF;
  RETURN v_text;
END
$$;

CREATE FUNCTION platform_private.b2b_import_partner(p_organization_id UUID, p_payload JSONB)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  existing platform_private.b2b_partners%ROWTYPE;
  v_import_key TEXT; v_name TEXT; v_name_key TEXT; v_kind TEXT; v_country TEXT; v_website TEXT; v_domain TEXT;
  v_summary TEXT; v_agent TEXT; v_stage TEXT; v_priority TEXT;
  v_contacts JSONB; v_messages JSONB; v_snapshot JSONB := '{}'::JSONB; v_applied JSONB;
  v_person TEXT; v_role TEXT; v_source TEXT;
  v_id UUID; v_status TEXT; v_shared BOOLEAN := FALSE; v_matches INTEGER;
  v_item JSONB; v_index INTEGER; v_path TEXT;
  v_channel TEXT; v_value TEXT; v_keys TEXT[]; v_marks TEXT[]; v_other UUID; v_known BOOLEAN;
  v_previous JSONB; v_imported_keys JSONB;
  v_contacts_added INTEGER := 0; v_skipped_contacts JSONB := '[]'::JSONB;
  v_at_text TEXT; v_at TIMESTAMPTZ; v_direction TEXT; v_subject TEXT; v_body TEXT; v_from TEXT; v_to TEXT;
  v_thread TEXT; v_attachments TEXT[];
  v_added INTEGER := 0; v_skipped INTEGER := 0;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM platform.organizations AS o WHERE o.id = p_organization_id) THEN
    RAISE EXCEPTION 'b2b_import_invalid: organization' USING ERRCODE = '22023';
  END IF;
  PERFORM platform_private.b2b_import_keys(p_payload, 'payload', ARRAY['importKey', 'name', 'kind', 'country', 'website',
    'summary', 'agentSummary', 'stage', 'priority', 'contacts', 'answered', 'messages']);
  v_import_key := platform_private.b2b_import_text(p_payload -> 'importKey', 'importKey', 200, TRUE);
  v_name := btrim(regexp_replace(platform_private.b2b_import_text(p_payload -> 'name', 'name', 200, TRUE), '\s+', ' ', 'g'));
  v_name_key := platform_private.b2b_name_key(v_name);
  v_kind := platform_private.b2b_import_text(p_payload -> 'kind', 'kind', 20, TRUE);
  v_country := platform_private.b2b_import_text(p_payload -> 'country', 'country', 80);
  v_website := platform_private.b2b_import_text(p_payload -> 'website', 'website', 500);
  v_summary := platform_private.b2b_import_text(p_payload -> 'summary', 'summary', 20000);
  v_agent := platform_private.b2b_import_text(p_payload -> 'agentSummary', 'agentSummary', 2000);
  v_stage := platform_private.b2b_import_text(p_payload -> 'stage', 'stage', 20, TRUE);
  v_priority := platform_private.b2b_import_text(p_payload -> 'priority', 'priority', 10);
  v_contacts := COALESCE(NULLIF(p_payload -> 'contacts', 'null'::JSONB), '[]'::JSONB);
  v_messages := COALESCE(NULLIF(p_payload -> 'messages', 'null'::JSONB), '[]'::JSONB);
  IF v_name_key = '' THEN RAISE EXCEPTION 'b2b_import_invalid: name' USING ERRCODE = '22023'; END IF;
  IF v_kind NOT IN ('school', 'learning_center', 'language_school', 'agency', 'employer', 'other', 'university', 'platform',
    'government', 'marketing') THEN RAISE EXCEPTION 'b2b_import_invalid: kind' USING ERRCODE = '22023'; END IF;
  IF v_stage NOT IN ('found', 'qualified', 'contacted', 'replied', 'talks', 'partner', 'declined') THEN
    RAISE EXCEPTION 'b2b_import_invalid: stage' USING ERRCODE = '22023';
  END IF;
  IF v_priority NOT IN ('high', 'normal', 'low') THEN
    RAISE EXCEPTION 'b2b_import_invalid: priority' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_payload -> 'answered') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'b2b_import_invalid: answered' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(v_contacts) <> 'array' OR jsonb_array_length(v_contacts) > 50 THEN
    RAISE EXCEPTION 'b2b_import_invalid: contacts' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(v_messages) <> 'array' OR jsonb_array_length(v_messages) > 1000 THEN
    RAISE EXCEPTION 'b2b_import_invalid: messages' USING ERRCODE = '22023';
  END IF;
  IF v_website IS NOT NULL AND v_website !~* '^https?://' THEN v_website := 'https://' || v_website; END IF;
  IF v_website !~* '^https?://[^[:space:]]+$' OR char_length(v_website) > 500 THEN
    RAISE EXCEPTION 'b2b_import_invalid: website' USING ERRCODE = '22023';
  END IF;
  v_domain := platform_private.b2b_domain_key(v_website);

  PERFORM pg_advisory_xact_lock(hashtextextended('evo:b2b:' || p_organization_id::TEXT, 0));
  SELECT p.* INTO existing FROM platform_private.b2b_partners AS p
  WHERE p.organization_id = p_organization_id AND p.import_key = v_import_key FOR UPDATE;
  IF NOT FOUND THEN
    -- Заведённый руками партнёр с тем же названием принимается; тёзка из другой загрузки или несколько тёзок — нет.
    SELECT count(*) INTO v_matches FROM platform_private.b2b_partners AS p
    WHERE p.organization_id = p_organization_id AND p.name_key = v_name_key;
    IF v_matches > 0 THEN
      SELECT p.* INTO existing FROM platform_private.b2b_partners AS p
      WHERE p.organization_id = p_organization_id AND p.name_key = v_name_key
      ORDER BY (p.import_key IS NULL) DESC, p.created_at, p.id LIMIT 1 FOR UPDATE;
      IF v_matches > 1 OR existing.import_key IS NOT NULL THEN
        RETURN jsonb_build_object('status', 'duplicate', 'partnerId', existing.id, 'messagesAdded', 0,
          'messagesSkipped', 0, 'contactsAdded', 0, 'skippedContacts', '[]'::JSONB, 'domainShared', FALSE);
      END IF;
    END IF;
  END IF;
  IF v_domain IS NOT NULL AND EXISTS (SELECT 1 FROM platform_private.b2b_partners AS p
    WHERE p.organization_id = p_organization_id AND p.domain_key = v_domain AND p.id IS DISTINCT FROM existing.id) THEN
    v_shared := TRUE;
    v_domain := NULL;
  END IF;

  IF existing.id IS NULL THEN
    v_status := 'created';
    v_applied := jsonb_strip_nulls(jsonb_build_object('kind', v_kind, 'country', v_country, 'website', v_website,
      'summary', v_summary, 'agentSummary', v_agent, 'stage', v_stage, 'priority', COALESCE(v_priority, 'normal')));
    INSERT INTO platform_private.b2b_partners (organization_id, name, name_key, kind, country, website, domain_key,
      summary, agent_summary, stage, priority, source, import_key)
    VALUES (p_organization_id, v_name, v_name_key, v_kind, v_country, v_website, v_domain, v_summary, v_agent, v_stage,
      COALESCE(v_priority, 'normal'), 'manual', v_import_key)
    RETURNING id INTO v_id;
  ELSE
    v_status := 'updated';
    v_id := existing.id;
    v_snapshot := COALESCE(existing.import_snapshot, '{}'::JSONB);
    -- Загрузка пишет поле, только пока в нём то, что дала прошлая; пустое — пока она его не давала (стёртое сотрудником
    -- не возвращается). Вид, этап и важность пустыми не бывают: заведённому руками она их не меняет. Название не меняется.
    v_applied := jsonb_strip_nulls(jsonb_build_object(
      'kind', CASE WHEN existing.kind IS NOT DISTINCT FROM v_snapshot ->> 'kind' THEN v_kind END,
      'stage', CASE WHEN existing.stage IS NOT DISTINCT FROM v_snapshot ->> 'stage' THEN v_stage END,
      'priority', CASE WHEN existing.priority IS NOT DISTINCT FROM v_snapshot ->> 'priority' THEN v_priority END,
      'country', CASE WHEN existing.country IS NOT DISTINCT FROM v_snapshot ->> 'country' THEN v_country END,
      'website', CASE WHEN existing.website IS NOT DISTINCT FROM v_snapshot ->> 'website' THEN v_website END,
      'summary', CASE WHEN existing.summary IS NOT DISTINCT FROM v_snapshot ->> 'summary' THEN v_summary END,
      'agentSummary', CASE WHEN existing.agent_summary IS NOT DISTINCT FROM v_snapshot ->> 'agentSummary' THEN v_agent END));
    UPDATE platform_private.b2b_partners AS p SET import_key = v_import_key,
      kind = COALESCE(v_applied ->> 'kind', p.kind), stage = COALESCE(v_applied ->> 'stage', p.stage),
      priority = COALESCE(v_applied ->> 'priority', p.priority), country = COALESCE(v_applied ->> 'country', p.country),
      website = COALESCE(v_applied ->> 'website', p.website),
      domain_key = CASE WHEN v_applied ? 'website' THEN v_domain ELSE p.domain_key END,
      summary = COALESCE(v_applied ->> 'summary', p.summary),
      agent_summary = COALESCE(v_applied ->> 'agentSummary', p.agent_summary)
    WHERE p.id = v_id;
  END IF;

  -- «канал:ключ» контактов прошлой загрузки.
  v_previous := COALESCE(v_snapshot -> 'contacts', '[]'::JSONB);
  v_imported_keys := v_previous;
  FOR v_item, v_index IN SELECT e.value, (e.ordinality - 1)::INTEGER FROM jsonb_array_elements(v_contacts) WITH ORDINALITY AS e
  LOOP
    v_path := 'contacts[' || v_index || ']';
    PERFORM platform_private.b2b_import_keys(v_item, v_path, ARRAY['channel', 'value', 'personName', 'roleTitle', 'sourceUrl']);
    v_channel := platform_private.b2b_import_text(v_item -> 'channel', v_path || '.channel', 20, TRUE);
    v_value := platform_private.b2b_import_text(v_item -> 'value', v_path || '.value', 200, TRUE);
    -- Дальше идут очищенные значения: сырое с переводом строки упёрлось бы в проверку таблицы, а та печатает строку.
    v_person := platform_private.b2b_import_text(v_item -> 'personName', v_path || '.personName', 120);
    v_role := platform_private.b2b_import_text(v_item -> 'roleTitle', v_path || '.roleTitle', 120);
    v_source := platform_private.b2b_import_text(v_item -> 'sourceUrl', v_path || '.sourceUrl', 1000);
    IF v_source !~* '^https?://' THEN
      RAISE EXCEPTION 'b2b_import_invalid: %.sourceUrl', v_path USING ERRCODE = '22023';
    END IF;
    IF v_channel NOT IN ('email', 'phone', 'whatsapp', 'instagram') THEN
      RAISE EXCEPTION 'b2b_import_invalid: %.channel', v_path USING ERRCODE = '22023';
    END IF;
    v_keys := platform_private.b2b_contact_keys(v_channel, v_value);
    IF v_keys IS NULL OR cardinality(v_keys) = 0 THEN
      RAISE EXCEPTION 'b2b_import_invalid: %.value', v_path USING ERRCODE = '22023';
    END IF;
    v_marks := ARRAY(SELECT v_channel || ':' || k FROM unnest(v_keys) AS k);
    v_known := EXISTS (SELECT 1 FROM platform_private.b2b_partner_contacts AS c WHERE c.organization_id = p_organization_id
      AND c.partner_id = v_id AND c.channel = v_channel AND c.match_keys && v_keys);
    -- Контакт прошлой загрузки, который с тех пор убрали, не возвращается.
    CONTINUE WHEN NOT v_known AND v_previous ?| v_marks;
    v_other := platform_private.b2b_add_contact(p_organization_id, v_id, jsonb_strip_nulls(jsonb_build_object(
      'channel', v_channel, 'value', v_value, 'personName', v_person, 'roleTitle', v_role, 'sourceUrl', v_source)));
    IF v_other IS NOT NULL THEN
      v_skipped_contacts := v_skipped_contacts || jsonb_build_object('index', v_index, 'partnerId', v_other);
    ELSE
      IF NOT v_known THEN v_contacts_added := v_contacts_added + 1; END IF;
      v_imported_keys := v_imported_keys || to_jsonb(v_marks);
    END IF;
  END LOOP;

  FOR v_item, v_index IN SELECT e.value, (e.ordinality - 1)::INTEGER FROM jsonb_array_elements(v_messages) WITH ORDINALITY AS e
  LOOP
    v_path := 'messages[' || v_index || ']';
    PERFORM platform_private.b2b_import_keys(v_item, v_path,
      ARRAY['at', 'direction', 'subject', 'body', 'from', 'to', 'attachments', 'threadKey']);
    v_at_text := platform_private.b2b_import_text(v_item -> 'at', v_path || '.at', 40, TRUE);
    -- Без смещения время прочлось бы в поясе сервера и уехало бы на шесть часов.
    IF v_at_text !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:?\d{2})$' THEN
      RAISE EXCEPTION 'b2b_import_invalid: %.at', v_path USING ERRCODE = '22023';
    END IF;
    BEGIN
      v_at := v_at_text::TIMESTAMPTZ;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'b2b_import_invalid: %.at', v_path USING ERRCODE = '22023';
    END;
    v_direction := platform_private.b2b_import_text(v_item -> 'direction', v_path || '.direction', 3, TRUE);
    IF v_direction NOT IN ('out', 'in') THEN
      RAISE EXCEPTION 'b2b_import_invalid: %.direction', v_path USING ERRCODE = '22023';
    END IF;
    v_subject := platform_private.b2b_import_text(v_item -> 'subject', v_path || '.subject', 500);
    v_body := platform_private.b2b_import_text(v_item -> 'body', v_path || '.body', 30000, TRUE);
    v_from := platform_private.b2b_import_text(v_item -> 'from', v_path || '.from', 500);
    v_to := platform_private.b2b_import_text(v_item -> 'to', v_path || '.to', 5000);
    v_thread := platform_private.b2b_import_text(v_item -> 'threadKey', v_path || '.threadKey', 200);
    v_attachments := '{}'::TEXT[];
    IF jsonb_typeof(v_item -> 'attachments') = 'array' THEN
      IF jsonb_array_length(v_item -> 'attachments') > 50 THEN
        RAISE EXCEPTION 'b2b_import_invalid: %.attachments', v_path USING ERRCODE = '22023';
      END IF;
      SELECT COALESCE(array_agg(platform_private.b2b_import_text(a.value, v_path || '.attachments', 300, TRUE)
        ORDER BY a.ordinality), '{}'::TEXT[])
      INTO v_attachments FROM jsonb_array_elements(v_item -> 'attachments') WITH ORDINALITY AS a;
    ELSIF jsonb_typeof(v_item -> 'attachments') IS DISTINCT FROM 'null' AND v_item ? 'attachments' THEN
      RAISE EXCEPTION 'b2b_import_invalid: %.attachments', v_path USING ERRCODE = '22023';
    END IF;
    -- То же письмо второй раз: дата, направление, адреса, тема, текст и вложения совпадают.
    INSERT INTO platform_private.b2b_messages (organization_id, partner_id, channel, direction, kind, status, subject, body,
      author, sent_at, created_at, imported, attachments, thread_key, sender, recipients, import_fingerprint)
    VALUES (p_organization_id, v_id, 'email', v_direction, 'reply',
      CASE v_direction WHEN 'out' THEN 'sent' ELSE 'received' END, v_subject, v_body,
      CASE v_direction WHEN 'out' THEN 'staff' ELSE 'partner' END, CASE WHEN v_direction = 'out' THEN v_at END, v_at,
      TRUE, v_attachments, v_thread, v_from, v_to,
      md5(jsonb_build_array(extract(epoch FROM v_at), v_direction, v_from, v_to, v_subject, v_body,
        to_jsonb(v_attachments))::TEXT))
    ON CONFLICT (partner_id, import_fingerprint) WHERE import_fingerprint IS NOT NULL DO NOTHING;
    IF FOUND THEN v_added := v_added + 1; ELSE v_skipped := v_skipped + 1; END IF;
  END LOOP;

  UPDATE platform_private.b2b_partners AS p SET
    -- «Отвечать не нужно»: ничего из загруженного не попадает в «Ждут вас». Отметка одна на партнёра, поэтому не ставится,
    -- пока без ответа есть записанное в CRM или пришедшее в чат: она сняла бы и его.
    answered_through = CASE WHEN (p_payload ->> 'answered')::BOOLEAN AND NOT EXISTS (
        SELECT 1 FROM platform_private.b2b_thread(p_organization_id, p.id) AS t
        WHERE t.direction = 'in' AND t.at > COALESCE(p.answered_through, '-infinity')
          AND NOT EXISTS (SELECT 1 FROM platform_private.b2b_messages AS i WHERE i.id = t.message_id AND i.imported)
          AND t.at > COALESCE((SELECT max(o.at) FROM platform_private.b2b_thread(p_organization_id, p.id) AS o
            WHERE o.direction = 'out'), '-infinity'))
      THEN GREATEST(p.answered_through, (SELECT max(m.created_at) FROM platform_private.b2b_messages AS m
        WHERE m.partner_id = p.id AND m.imported AND m.direction = 'in'))
      ELSE p.answered_through END,
    -- Порядок списка — по последнему письму, а не по минуте загрузки.
    updated_at = CASE
      WHEN v_status = 'created' THEN COALESCE((SELECT max(m.created_at) FROM platform_private.b2b_messages AS m
        WHERE m.partner_id = p.id), p.updated_at)
      WHEN v_added > 0 THEN GREATEST(p.updated_at, (SELECT max(m.created_at) FROM platform_private.b2b_messages AS m
        WHERE m.partner_id = p.id AND m.imported))
      ELSE p.updated_at END,
    -- В снимке — только то, что загрузка действительно записала.
    import_snapshot = v_snapshot || v_applied || jsonb_build_object('contacts',
      (SELECT COALESCE(jsonb_agg(DISTINCT k.value), '[]'::JSONB) FROM jsonb_array_elements(v_imported_keys) AS k))
  WHERE p.id = v_id;
  PERFORM platform_private.b2b_audit(p_organization_id, NULL, 'import:b2b', NULL, 'b2b.import', v_id,
    jsonb_build_object('status', v_status, 'messagesAdded', v_added, 'contactsAdded', v_contacts_added), gen_random_uuid());
  RETURN jsonb_build_object('status', v_status, 'partnerId', v_id, 'messagesAdded', v_added, 'messagesSkipped', v_skipped,
    'contactsAdded', v_contacts_added, 'skippedContacts', v_skipped_contacts, 'domainShared', v_shared);
END
$$;

-- ---------------------------------------------------------------------------
-- 8. Права и самопроверка.
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION platform.b2b_partner_v1(UUID, UUID, INTEGER), platform_private.b2b_import_keys(JSONB, TEXT, TEXT[]),
  platform_private.b2b_import_text(JSONB, TEXT, INTEGER, BOOLEAN), platform_private.b2b_import_partner(UUID, JSONB)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT EXECUTE ON FUNCTION platform.b2b_partner_v1(UUID, UUID, INTEGER) TO authenticated;

DO $b2b_history_verify$
DECLARE f RECORD; signature TEXT;
BEGIN
  FOR f IN SELECT p.oid, p.proname, p.pronamespace = 'platform'::regnamespace AS exposed, p.prosecdef, p.proconfig, p.proacl
    FROM pg_catalog.pg_proc p
    WHERE p.pronamespace IN ('platform'::regnamespace, 'platform_private'::regnamespace) AND p.proname LIKE 'b2b\_%'
  LOOP
    IF NOT f.prosecdef OR f.proconfig IS DISTINCT FROM ARRAY['search_path=""']::TEXT[]
      OR has_function_privilege('anon', f.oid, 'EXECUTE')
      OR has_function_privilege('service_role', f.oid, 'EXECUTE')
      OR EXISTS (SELECT 1 FROM aclexplode(f.proacl) a WHERE a.grantee = 0)
      OR has_function_privilege('authenticated', f.oid, 'EXECUTE') <> f.exposed
    THEN
      RAISE EXCEPTION 'b2b_history_verify_function: %', f.proname USING ERRCODE = '55000';
    END IF;
  END LOOP;
  FOREACH signature IN ARRAY ARRAY['platform.ai_agent_tool_list_partners_v1(uuid,text,jsonb)',
    'platform.ai_agent_tool_get_partner_v1(uuid,text,jsonb)', 'platform.ai_agent_tool_add_partner_v1(uuid,text,jsonb)',
    'platform.ai_agent_tool_update_partner_v1(uuid,text,jsonb)'] LOOP
    IF has_function_privilege('anon', signature, 'EXECUTE') OR has_function_privilege('authenticated', signature, 'EXECUTE')
      OR NOT has_function_privilege('service_role', signature, 'EXECUTE') THEN
      RAISE EXCEPTION 'b2b_history_verify_tool: %', signature USING ERRCODE = '55000';
    END IF;
  END LOOP;
END
$b2b_history_verify$;

NOTIFY pgrst, 'reload schema';

COMMIT;
