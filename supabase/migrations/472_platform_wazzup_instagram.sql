-- 472: Instagram Direct через тот же Wazzup (решение владельца 26.12.2026: «давай подключи через wazzup сделаем пробу 3 дня»).
-- Рядом с каналом WhatsApp появляется второй канал Wazzup. Чат Instagram — ключ «ig:<имя пользователя>» в
-- wazzup_chat_bindings.chat_digits; у клиента нет телефона, лид с источником «Instagram Direct», без ИИ (на это нужно
-- отдельное «да» владельца), файлы из CRM не отправляются. Комментарии под постами чатами не становятся.
-- Пока Instagram-канал не привязан, поведение WhatsApp и формы ответов не меняются.

DO $a472_guard$
BEGIN
  IF to_regprocedure('platform.wazzup_instagram_bind_v1(uuid,uuid,uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'a472_already_applied';
  END IF;
  IF to_regprocedure('platform_private.wazzup_project_core(uuid,uuid,uuid,uuid,boolean)') IS NULL
    OR to_regprocedure('platform_private.wazzup_auto_lead(uuid,uuid,uuid)') IS NULL
    OR to_regprocedure('platform.staff_sales_unsorted_v1()') IS NULL
    OR to_regprocedure('platform_private.ai_agent_lead_dossier_build(uuid,uuid,integer)') IS NULL THEN
    RAISE EXCEPTION 'a472_prerequisite_missing';
  END IF;
END
$a472_guard$;

-- Подстановка в живое определение: ровно p_count совпадений, иначе откат всей миграции (приём 424).
CREATE FUNCTION pg_temp.a472_replace(p_signature TEXT, p_old TEXT, p_new TEXT, p_count INTEGER DEFAULT 1)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE body TEXT; matches INTEGER;
BEGIN
  body := pg_get_functiondef(to_regprocedure(p_signature));
  matches := (length(body) - length(replace(body, p_old, ''))) / length(p_old);
  IF body IS NULL OR matches IS DISTINCT FROM p_count THEN
    RAISE EXCEPTION 'a472_replace_drift: % expected %, found %', p_signature, p_count, matches USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(body, p_old, p_new);
END $$;

-- ---------------------------------------------------------------------------
-- 1. Таблицы: второй канал, ключ чата Instagram, команда оператора.
-- ---------------------------------------------------------------------------
ALTER TABLE platform_private.wazzup_channels DROP CONSTRAINT wazzup_channels_pkey;
ALTER TABLE platform_private.wazzup_channels ADD CONSTRAINT wazzup_channels_pkey PRIMARY KEY (organization_id, channel_id);
ALTER TABLE platform_private.wazzup_channels DROP CONSTRAINT wazzup_channels_transport_check;
ALTER TABLE platform_private.wazzup_channels ADD CONSTRAINT wazzup_channels_transport_check
  CHECK (transport IN ('whatsapp', 'wapi', 'instagram'));
ALTER TABLE platform_private.wazzup_channels ALTER COLUMN phone_last4 DROP NOT NULL, ALTER COLUMN phone_sha256 DROP NOT NULL;
ALTER TABLE platform_private.wazzup_channels ADD CONSTRAINT wazzup_channels_phone_check
  CHECK ((transport = 'instagram') = (phone_last4 IS NULL) AND (transport = 'instagram') = (phone_sha256 IS NULL));
CREATE UNIQUE INDEX wazzup_channels_one_whatsapp ON platform_private.wazzup_channels (organization_id)
  WHERE transport IN ('whatsapp', 'wapi');
CREATE UNIQUE INDEX wazzup_channels_one_instagram ON platform_private.wazzup_channels (organization_id)
  WHERE transport = 'instagram';

ALTER TABLE platform_private.wazzup_chat_bindings DROP CONSTRAINT wazzup_chat_bindings_digits_check;
ALTER TABLE platform_private.wazzup_chat_bindings ADD CONSTRAINT wazzup_chat_bindings_digits_check
  CHECK (chat_digits ~ '^([1-9][0-9]{6,14}|ig:[a-z0-9._-]{1,100})$');
COMMENT ON COLUMN platform_private.wazzup_chat_bindings.chat_digits IS
  'WhatsApp: цифры номера. Instagram (472): ig:<имя пользователя в нижнем регистре>.';

ALTER TABLE platform_private.waha_media_object_bindings DROP CONSTRAINT waha_media_object_bindings_raw_chat_id_check;
ALTER TABLE platform_private.waha_media_object_bindings ADD CONSTRAINT waha_media_object_bindings_raw_chat_id_check
  CHECK (raw_chat_id ~ '^[0-9]+@c[.]us$'
    OR (waha_session_name = 'wazzup' AND raw_chat_id ~ '^([1-9][0-9]{6,14}|ig:[a-z0-9._-]{1,100})$'));

ALTER TABLE platform_private.wazzup_operator_events DROP CONSTRAINT wazzup_operator_events_action_check;
ALTER TABLE platform_private.wazzup_operator_events ADD CONSTRAINT wazzup_operator_events_action_check
  CHECK (action IN ('transport.configure', 'channel.bind', 'key.provision', 'send.configure', 'instagram.bind'));

-- ---------------------------------------------------------------------------
-- 2. Помощники и привязка канала Instagram (только service_role, команда оператора).
-- ---------------------------------------------------------------------------
-- Wazzup называет чат Instagram именем пользователя без «@»; регистр не различается. Другая форма — NULL.
CREATE FUNCTION platform_private.wazzup_instagram_key(p_chat_id TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE WHEN btrim(p_chat_id) ~ '^[A-Za-z0-9._-]{1,100}$' THEN 'ig:' || lower(btrim(p_chat_id)) END
$$;

-- Метка вложения в чате Instagram называет Instagram, а не «WhatsApp продаж». Меняется только сама метка в начале
-- текста: подпись клиента и слова менеджера не переписываются.
CREATE FUNCTION platform_private.wazzup_instagram_body(p_content JSONB)
RETURNS TEXT LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE WHEN COALESCE((p_content ->> 'has_media')::BOOLEAN, FALSE)
    THEN regexp_replace(p_content ->> 'body', '^(📎 [^' || chr(10) || ']* — откройте в )WhatsApp продаж', '\1Instagram')
    ELSE p_content ->> 'body' END
$$;

CREATE FUNCTION platform_private.wazzup_is_instagram_conversation(p_organization_id UUID, p_conversation_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM platform.communication_conversations c
    JOIN platform_private.wazzup_channels ch ON ch.organization_id = c.organization_id AND ch.channel_id = c.wazzup_channel_id
    WHERE c.organization_id = p_organization_id AND c.id = p_conversation_id AND ch.transport = 'instagram')
$$;

CREATE FUNCTION platform.wazzup_instagram_bind_v1(p_organization_id UUID, p_channel_id UUID, p_request_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_input TEXT; v_replay JSONB; v_row platform_private.wazzup_channels; v_result JSONB;
BEGIN
  PERFORM platform_private.require_p2g_service();
  IF p_organization_id IS NULL OR p_channel_id IS NULL OR p_request_id IS NULL THEN
    RAISE EXCEPTION 'wazzup_channel_invalid_request' USING ERRCODE = '22023';
  END IF;
  v_input := encode(sha256(convert_to(jsonb_build_object('org', p_organization_id, 'channel', p_channel_id,
    'transport', 'instagram')::TEXT, 'UTF8')), 'hex');
  PERFORM pg_advisory_xact_lock(hashtextextended('evo:wazzup:operator:' || p_organization_id::TEXT, 0));
  v_replay := platform_private.wazzup_operator_replay(p_organization_id, p_request_id, 'instagram.bind', v_input);
  IF v_replay IS NOT NULL THEN
    RETURN v_replay;
  END IF;
  -- Приём (пути, ключ, отправка) общий с WhatsApp: Instagram без него не привязывается.
  IF NOT EXISTS (SELECT 1 FROM platform_private.wazzup_channels c
    WHERE c.organization_id = p_organization_id AND c.transport IN ('whatsapp', 'wapi')) THEN
    RAISE EXCEPTION 'wazzup_channel_missing' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO v_row FROM platform_private.wazzup_channels c
  WHERE c.organization_id = p_organization_id AND c.transport = 'instagram' FOR UPDATE;
  IF FOUND THEN
    IF v_row.channel_id <> p_channel_id THEN
      RAISE EXCEPTION 'wazzup_channel_already_bound' USING ERRCODE = '55000';
    END IF;
  ELSE
    INSERT INTO platform_private.wazzup_channels (organization_id, channel_id, transport, request_id)
    VALUES (p_organization_id, p_channel_id, 'instagram', p_request_id);
  END IF;
  v_result := jsonb_build_object('channelId', p_channel_id, 'transport', 'instagram');
  INSERT INTO platform_private.wazzup_operator_events (organization_id, request_id, action, input_sha256, before_state, after_state)
  VALUES (p_organization_id, p_request_id, 'instagram.bind', v_input,
    CASE WHEN v_row.organization_id IS NULL THEN NULL ELSE v_result END, v_result);
  RETURN v_result || jsonb_build_object('replayed', FALSE);
END
$$;

-- ---------------------------------------------------------------------------
-- 3. Канал WhatsApp остаётся «своим» там, где раньше канал был один.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a472_replace('platform.wazzup_channel_bind_v1(uuid,uuid,text,text,text,uuid)',
  $old$SELECT * INTO v_row FROM platform_private.wazzup_channels c WHERE c.organization_id = p_organization_id FOR UPDATE;$old$,
  $new$SELECT * INTO v_row FROM platform_private.wazzup_channels c WHERE c.organization_id = p_organization_id
    AND c.transport IN ('whatsapp', 'wapi') FOR UPDATE;$new$);
SELECT pg_temp.a472_replace('platform.wazzup_channel_bind_v1(uuid,uuid,text,text,text,uuid)',
  $old$phone_sha256 = p_phone_sha256, request_id = p_request_id
    WHERE c.organization_id = p_organization_id;$old$,
  $new$phone_sha256 = p_phone_sha256, request_id = p_request_id
    WHERE c.organization_id = p_organization_id AND c.channel_id = p_channel_id;$new$);

SELECT pg_temp.a472_replace('platform.whatsapp_transport_read_v1(uuid)',
  $old$SELECT * INTO v_channel FROM platform_private.wazzup_channels c WHERE c.organization_id = p_organization_id;$old$,
  $new$SELECT * INTO v_channel FROM platform_private.wazzup_channels c WHERE c.organization_id = p_organization_id
    AND c.transport IN ('whatsapp', 'wapi');$new$);
-- Второй ключ появляется только после привязки Instagram: старый код между выкаткой базы и приложения его не видит.
SELECT pg_temp.a472_replace('platform.whatsapp_transport_read_v1(uuid)',
  $old$'state', v_channel.state, 'observedAt', v_channel.observed_at) END);$old$,
  $new$'state', v_channel.state, 'observedAt', v_channel.observed_at) END)
    || COALESCE((SELECT jsonb_build_object('instagramChannelId', c.channel_id) FROM platform_private.wazzup_channels c
      WHERE c.organization_id = p_organization_id AND c.transport = 'instagram'), '{}'::JSONB);$new$);

SELECT pg_temp.a472_replace('platform.staff_whatsapp_transport_v1(uuid)',
  $old$SELECT * INTO v_channel FROM platform_private.wazzup_channels c WHERE c.organization_id = p_organization_id;$old$,
  $new$SELECT * INTO v_channel FROM platform_private.wazzup_channels c WHERE c.organization_id = p_organization_id
    AND c.transport IN ('whatsapp', 'wapi');$new$);
SELECT pg_temp.a472_replace('platform.staff_whatsapp_transport_v1(uuid)',
  $old$AND e.raw_payload ->> 'isEcho' = 'false';$old$,
  $new$AND e.raw_payload ->> 'isEcho' = 'false' AND e.provider_account_ref = 'wazzup:' || v_channel.channel_id::TEXT;$new$);

SELECT pg_temp.a472_replace('platform.wazzup_daily_counts_v1(uuid,date)',
  $old$AND e.verification_status = 'verified' AND e.raw_payload ->> 'isEcho' = 'false'$old$,
  $new$AND e.verification_status = 'verified' AND e.raw_payload ->> 'isEcho' = 'false'
    AND NOT EXISTS (SELECT 1 FROM platform_private.wazzup_channels i WHERE i.organization_id = e.organization_id
      AND i.transport = 'instagram' AND e.provider_account_ref = 'wazzup:' || i.channel_id::TEXT)$new$);

-- Тревога «WhatsApp молчит» считает только WhatsApp: сообщения Instagram её не успокаивают.
SELECT pg_temp.a472_replace('platform.whatsapp_health_read_v1(uuid,text)',
  $old$AND e.raw_payload ->> 'isEcho' = 'false';$old$,
  $new$AND e.raw_payload ->> 'isEcho' = 'false'
      AND NOT EXISTS (SELECT 1 FROM platform_private.wazzup_channels i WHERE i.organization_id = e.organization_id
        AND i.transport = 'instagram' AND e.provider_account_ref = 'wazzup:' || i.channel_id::TEXT);$new$);

SELECT pg_temp.a472_replace('platform.whatsapp_transport_configure_v1(uuid,text,boolean,boolean,uuid)',
  $old$IF p_transport = 'wazzup' AND NOT EXISTS (SELECT 1 FROM platform_private.wazzup_channels c
    WHERE c.organization_id = p_organization_id) THEN$old$,
  $new$IF p_transport = 'wazzup' AND NOT EXISTS (SELECT 1 FROM platform_private.wazzup_channels c
    WHERE c.organization_id = p_organization_id AND c.transport IN ('whatsapp', 'wapi')) THEN$new$);

-- ---------------------------------------------------------------------------
-- 4. Приём: канал по сообщению, тип чата по каналу.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a472_replace('platform.wazzup_webhook_persist_v1(uuid,text,text,jsonb,jsonb)',
  $old$SELECT * INTO v_channel FROM platform_private.wazzup_channels c WHERE c.organization_id = p_organization_id;$old$,
  $new$SELECT * INTO v_channel FROM platform_private.wazzup_channels c WHERE c.organization_id = p_organization_id
    AND c.transport IN ('whatsapp', 'wapi');$new$);
SELECT pg_temp.a472_replace('platform.wazzup_webhook_persist_v1(uuid,text,text,jsonb,jsonb)',
  $old$v_one := platform_private.wazzup_persist_element(p_organization_id, v_channel.channel_id, p_batch_sha256, p_token_slot,$old$,
  $new$v_one := platform_private.wazzup_persist_element(p_organization_id,
        COALESCE((SELECT c.channel_id FROM platform_private.wazzup_channels c WHERE c.organization_id = p_organization_id
          AND c.channel_id::TEXT = lower(v_item -> 'element' ->> 'channelId')), v_channel.channel_id),
        p_batch_sha256, p_token_slot,$new$);

SELECT pg_temp.a472_replace('platform_private.wazzup_persist_element(uuid,uuid,text,text,text,jsonb)',
  $old$ELSIF p_kind = 'message' AND v_chat_type <> 'whatsapp' THEN$old$,
  $new$ELSIF p_kind = 'message' AND v_chat_type <> COALESCE((SELECT 'instagram'::TEXT FROM platform_private.wazzup_channels c
      WHERE c.organization_id = p_organization_id AND c.channel_id = p_bound_channel AND c.transport = 'instagram'), 'whatsapp') THEN$new$);

-- ---------------------------------------------------------------------------
-- 5. Проекция в беседы: свой канал события, ключ чата, комментарии, подпись вложения.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a472_replace('platform_private.wazzup_project_core(uuid,uuid,uuid,uuid,boolean)',
  $old$v_state TEXT; v_code TEXT; v_n INTEGER;
BEGIN$old$,
  $new$v_state TEXT; v_code TEXT; v_n INTEGER; v_instagram BOOLEAN;
BEGIN$new$);
SELECT pg_temp.a472_replace('platform_private.wazzup_project_core(uuid,uuid,uuid,uuid,boolean)',
  $old$SELECT * INTO ch FROM platform_private.wazzup_channels c WHERE c.organization_id = p_organization_id;$old$,
  $new$SELECT * INTO ch FROM platform_private.wazzup_channels c WHERE c.organization_id = p_organization_id
  ORDER BY ('wazzup:' || c.channel_id::TEXT = e.provider_account_ref) DESC, (c.transport <> 'instagram') DESC LIMIT 1;
  v_instagram := COALESCE(ch.transport = 'instagram', FALSE);
  -- 472: по сообщению Instagram агент не запускается: читать такой чат ему всё равно нельзя, а запуск платный.
  IF v_instagram THEN
    st.ai_trigger_enabled := FALSE;
  END IF;$new$);
SELECT pg_temp.a472_replace('platform_private.wazzup_project_core(uuid,uuid,uuid,uuid,boolean)',
  $old$IF v_digits ~ '^[1-9][0-9]{6,14}$'
      AND NOT platform_private.wazzup_chat_lock($old$,
  $new$IF v_instagram THEN
      v_digits := platform_private.wazzup_instagram_key(v_digits);
    END IF;
    IF v_digits ~ '^([1-9][0-9]{6,14}|ig:.+)$'
      AND NOT platform_private.wazzup_chat_lock($new$);
SELECT pg_temp.a472_replace('platform_private.wazzup_project_core(uuid,uuid,uuid,uuid,boolean)',
  $old$v_digits := el ->> 'chatId';
  IF v_digits IS NULL OR v_digits !~ '^[1-9][0-9]{6,14}$' THEN$old$,
  $new$-- 472: комментарий под постом — не личное сообщение: беседу и лид не создаёт, событие остаётся в журнале.
  IF v_instagram AND COALESCE(jsonb_typeof(el -> 'instPost'), 'null') <> 'null' THEN
    PERFORM platform_private.wazzup_projection_set(p_organization_id, p_event_id, 'ignored', 'instagram_comment', NULL, NULL);
    RETURN jsonb_build_object('outcome', 'ignored', 'code', 'instagram_comment', 'newInbound', FALSE,
      'aiTriggerEnabled', st.ai_trigger_enabled);
  END IF;
  v_digits := CASE WHEN v_instagram THEN platform_private.wazzup_instagram_key(el ->> 'chatId') ELSE el ->> 'chatId' END;
  IF v_digits IS NULL OR (NOT v_instagram AND v_digits !~ '^[1-9][0-9]{6,14}$') THEN$new$);
SELECT pg_temp.a472_replace('platform_private.wazzup_project_core(uuid,uuid,uuid,uuid,boolean)',
  $old$v_body := v_content ->> 'body';$old$,
  $new$v_body := v_content ->> 'body';
  IF v_instagram THEN
    v_body := platform_private.wazzup_instagram_body(v_content);
  END IF;$new$);

-- Без номера не с кем сверять по телефону: один клиент на одно имя пользователя.
SELECT pg_temp.a472_replace('platform_private.acquire_wazzup_canonical_identity(uuid,uuid,text,uuid,timestamptz,text)',
  $old$BEGIN
  SELECT * INTO d FROM platform_private.whatsapp_intake_direct_case_match(p_organization_id, p_digits);$old$,
  $new$BEGIN
  IF p_digits LIKE 'ig:%' THEN
    v_client := platform_private.create_or_link_client(p_organization_id,
      COALESCE(p_contact_name, '@' || substr(p_digits, 4)), NULL, NULL,
      'wazzup', 'direct_chat', 'wazzup:' || p_channel_id::TEXT || ':' || p_digits, 'webhook_verified', p_observed_at, NULL, v_ref);
    RETURN QUERY SELECT 'new_client'::TEXT, v_client, NULL::UUID;
    RETURN;
  END IF;
  SELECT * INTO d FROM platform_private.whatsapp_intake_direct_case_match(p_organization_id, p_digits);$new$);

SELECT pg_temp.a472_replace('platform_private.wazzup_create_conversation(uuid,uuid,text,uuid,uuid,text,uuid,uuid,uuid)',
  $old$'WhatsApp ••••' || right(p_digits, 4), NULL, p_channel_id,$old$,
  $new$CASE WHEN p_digits LIKE 'ig:%' THEN 'Instagram #' || left(v_conv::TEXT, 4) ELSE 'WhatsApp ••••' || right(p_digits, 4) END,
    NULL, p_channel_id,$new$);

SELECT pg_temp.a472_replace('platform_private.wazzup_backfill_deferred_echoes(uuid,uuid,text,uuid,uuid)',
  $old$AND e.raw_payload ->> 'chatId' = p_digits$old$,
  $new$AND CASE WHEN p_digits LIKE 'ig:%' THEN platform_private.wazzup_instagram_key(e.raw_payload ->> 'chatId')
          ELSE e.raw_payload ->> 'chatId' END = p_digits$new$);
SELECT pg_temp.a472_replace('platform_private.wazzup_backfill_deferred_echoes(uuid,uuid,text,uuid,uuid)',
  $old$p_sales_participant_id, TRUE, v_content ->> 'body');$old$,
  $new$p_sales_participant_id, TRUE, CASE WHEN p_digits LIKE 'ig:%'
          THEN platform_private.wazzup_instagram_body(v_content) ELSE v_content ->> 'body' END);$new$);

SELECT pg_temp.a472_replace('platform_private.require_private_wazzup_message_binding()',
  $old$AND source_event.raw_payload ->> 'chatId' = chat.chat_digits$old$,
  $new$AND CASE WHEN chat.chat_digits LIKE 'ig:%' THEN platform_private.wazzup_instagram_key(source_event.raw_payload ->> 'chatId')
          ELSE source_event.raw_payload ->> 'chatId' END = chat.chat_digits$new$);

SELECT pg_temp.a472_replace('platform_private.wazzup_media_enqueue(uuid,integer)',
  $old$e.raw_payload ->> 'chatId' AS chat_id,$old$,
  $new$CASE WHEN platform_private.wazzup_is_instagram_conversation(pr.organization_id, pr.conversation_id)
        THEN platform_private.wazzup_instagram_key(e.raw_payload ->> 'chatId') ELSE e.raw_payload ->> 'chatId' END AS chat_id,$new$);
SELECT pg_temp.a472_replace('platform_private.wazzup_media_enqueue(uuid,integer)',
  $old$AND jsonb_typeof(e.raw_payload -> 'chatId') = 'string' AND e.raw_payload ->> 'chatId' ~ '^[1-9][0-9]{6,14}$'$old$,
  $new$AND jsonb_typeof(e.raw_payload -> 'chatId') = 'string' AND (e.raw_payload ->> 'chatId' ~ '^[1-9][0-9]{6,14}$'
        OR (platform_private.wazzup_is_instagram_conversation(pr.organization_id, pr.conversation_id)
          AND platform_private.wazzup_instagram_key(e.raw_payload ->> 'chatId') IS NOT NULL))$new$);

-- ---------------------------------------------------------------------------
-- 6. Лид: источник «Instagram Direct», без телефонных ключей из цифр имени пользователя.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a472_replace('platform_private.wazzup_auto_lead(uuid,uuid,uuid)',
  $old$unnest(platform_private.person_phone_match_keys('+' || bind.chat_digits)) value$old$,
  $new$unnest(CASE WHEN bind.chat_digits LIKE 'ig:%' THEN ARRAY[]::TEXT[]
                 ELSE platform_private.person_phone_match_keys('+' || bind.chat_digits) END) value$new$);
SELECT pg_temp.a472_replace('platform_private.wazzup_auto_lead(uuid,uuid,uuid)',
  $old$v_owner, 'new', 'whatsapp',$old$,
  $new$v_owner, 'new', CASE WHEN bind.chat_digits LIKE 'ig:%' THEN 'instagram' ELSE 'whatsapp' END,$new$);

SELECT pg_temp.a472_replace('platform.open_conversation_lead_v1(uuid,uuid,uuid)',
  $old$platform_private.person_phone_match_keys(COALESCE('+' || b.chat_digits, cl.normalized_phone))$old$,
  $new$platform_private.person_phone_match_keys(CASE WHEN b.chat_digits LIKE 'ig:%' THEN cl.normalized_phone
    ELSE COALESCE('+' || b.chat_digits, cl.normalized_phone) END)$new$);
SELECT pg_temp.a472_replace('platform.open_conversation_lead_v1(uuid,uuid,uuid)',
  $old$actor.membership_id, 'new', 'whatsapp_manual',$old$,
  $new$actor.membership_id, 'new',
      CASE WHEN platform_private.wazzup_is_instagram_conversation(p_organization_id, p_conversation_id)
        THEN 'instagram' ELSE 'whatsapp_manual' END,$new$);

-- Вместо номера — «@имя»: экран показывает его как Instagram.
SELECT pg_temp.a472_replace('platform_private.wazzup_conversation_contact(uuid,uuid)',
  $old$contact_phone := platform_private.whatsapp_full_phone(v_digits);$old$,
  $new$contact_phone := CASE WHEN v_digits LIKE 'ig:%' THEN '@' || substr(v_digits, 4)
    ELSE platform_private.whatsapp_full_phone(v_digits) END;$new$);

-- ---------------------------------------------------------------------------
-- 7. Отправка: готовность своего канала, файлы в Instagram не уходят.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a472_replace('platform.request_manual_whatsapp_send_with_authorization(uuid,uuid,uuid,uuid,text,text,text,uuid)',
  $old$WHERE wazzup_channel.organization_id = p_organization_id
      AND wazzup_channel.state = 'active'$old$,
  $new$WHERE wazzup_channel.organization_id = p_organization_id
      AND wazzup_channel.channel_id = (SELECT x.wazzup_channel_id FROM platform.communication_conversations x
        WHERE x.organization_id = p_organization_id AND x.id = p_conversation_id)
      AND wazzup_channel.state = 'active'$new$);

SELECT pg_temp.a472_replace('platform.quick_reply_file_send_prepare_v1(uuid,uuid,uuid,uuid)',
  $old$v_blob := platform_private.quick_reply_sendable_blob(p_organization_id, p_node_id);$old$,
  $new$IF platform_private.wazzup_is_instagram_conversation(p_organization_id, p_conversation_id) THEN
    RAISE EXCEPTION 'receive_only: files are not sent to Instagram' USING ERRCODE = '55000';
  END IF;
  v_blob := platform_private.quick_reply_sendable_blob(p_organization_id, p_node_id);$new$);

-- Строка списка чатов (438) показывает вид вложения и подпись клиента и без метки Instagram.
SELECT pg_temp.a472_replace('private.staff_communication_last_messages(uuid,uuid[])',
  $old$* — откройте в WhatsApp продаж' ||$old$,
  $new$* — откройте в (?:WhatsApp продаж|Instagram)' ||$new$);

-- ---------------------------------------------------------------------------
-- 8. Без ИИ, пока владелец не скажет иначе.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a472_replace('platform_private.ai_agent_conversation_ai_allowed(uuid,uuid)',
  $old$SELECT NOT EXISTS (
    SELECT 1
    FROM platform.communication_conversations cv$old$,
  $new$SELECT NOT platform_private.wazzup_is_instagram_conversation(p_organization_id, p_conversation_id) AND NOT EXISTS (
    SELECT 1
    FROM platform.communication_conversations cv$new$);

SELECT pg_temp.a472_replace('platform_private.whatsapp_gemini_allowed(uuid,uuid)',
  $old$AND NOT platform_private.wazzup_conversation_unresolved(p_organization_id, p_conversation_id)$old$,
  $new$AND NOT platform_private.wazzup_conversation_unresolved(p_organization_id, p_conversation_id)
  AND NOT platform_private.wazzup_is_instagram_conversation(p_organization_id, p_conversation_id)$new$);

-- Догрузка по таймеру: будит агента только новое сообщение, по которому это разрешено.
SELECT pg_temp.a472_replace('platform.wazzup_projection_sweep_v1(uuid,uuid,integer)',
  $old$v_auto_echo BIGINT := 0;$old$,
  $new$v_auto_echo BIGINT := 0; v_ai_new BOOLEAN := FALSE;$new$);
SELECT pg_temp.a472_replace('platform.wazzup_projection_sweep_v1(uuid,uuid,integer)',
  $old$v_new := v_new + 1;$old$,
  $new$v_new := v_new + 1;
      v_ai_new := v_ai_new OR COALESCE((v_one ->> 'aiTriggerEnabled')::BOOLEAN, FALSE);$new$);
SELECT pg_temp.a472_replace('platform.wazzup_projection_sweep_v1(uuid,uuid,integer)',
  $old$'aiTriggerEnabled', v_state.ai_trigger_enabled);$old$,
  $new$'aiTriggerEnabled', v_state.ai_trigger_enabled AND (v_new = 0 OR v_ai_new));$new$);

-- ---------------------------------------------------------------------------
-- 9. «Неразобранное»: откуда пришёл человек.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a472_replace('platform.staff_sales_unsorted_v1()',
  $old$SELECT c.id FROM platform.communication_conversations AS c$old$,
  $new$SELECT c.id, b.chat_digits LIKE 'ig:%' AS instagram FROM platform.communication_conversations AS c$new$);
SELECT pg_temp.a472_replace('platform.staff_sales_unsorted_v1()',
  $old$chat.id AS conversation_id,$old$,
  $new$chat.id AS conversation_id, chat.instagram,$new$);
SELECT pg_temp.a472_replace('platform.staff_sales_unsorted_v1()',
  $old$'conversation_id', p.conversation_id,$old$,
  $new$'conversation_id', p.conversation_id, 'channel', CASE WHEN p.instagram THEN 'instagram' ELSE 'whatsapp' END,$new$);

-- Досье ИИ берёт один чат лида. Чат Instagram ИИ не читает, поэтому сначала беседа WhatsApp, если она у лида есть.
SELECT pg_temp.a472_replace('platform_private.ai_agent_lead_dossier_build(uuid,uuid,integer)',
  $old$ORDER BY COALESCE((SELECT max(m.created_at) FROM platform.communication_messages m$old$,
  $new$ORDER BY platform_private.wazzup_is_instagram_conversation(cv.organization_id, cv.id),
    COALESCE((SELECT max(m.created_at) FROM platform.communication_messages m$new$);

-- ---------------------------------------------------------------------------
-- 10. Права: помощники никому, привязка — только service_role; заменённые функции сохраняют прежние права.
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION platform_private.wazzup_instagram_key(TEXT),
  platform_private.wazzup_instagram_body(JSONB), platform_private.wazzup_is_instagram_conversation(UUID, UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
REVOKE ALL ON FUNCTION platform.wazzup_instagram_bind_v1(UUID, UUID, UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT EXECUTE ON FUNCTION platform.wazzup_instagram_bind_v1(UUID, UUID, UUID) TO service_role;

DO $a472_verify$
DECLARE f REGPROCEDURE;
BEGIN
  FOREACH f IN ARRAY ARRAY['platform_private.wazzup_instagram_key(text)'::REGPROCEDURE,
    'platform_private.wazzup_instagram_body(jsonb)'::REGPROCEDURE,
    'platform_private.wazzup_is_instagram_conversation(uuid,uuid)'::REGPROCEDURE] LOOP
    IF has_function_privilege('service_role', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE')
      OR has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('evo_ai_agent', f, 'EXECUTE') THEN
      RAISE EXCEPTION 'a472_verify_internal_function: %', f USING ERRCODE = '55000';
    END IF;
  END LOOP;
  f := 'platform.wazzup_instagram_bind_v1(uuid,uuid,uuid)'::REGPROCEDURE;
  IF NOT has_function_privilege('service_role', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE')
    OR has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('evo_ai_agent', f, 'EXECUTE') THEN
    RAISE EXCEPTION 'a472_verify_service_function: %', f USING ERRCODE = '55000';
  END IF;
END
$a472_verify$;

NOTIFY pgrst, 'reload schema';
