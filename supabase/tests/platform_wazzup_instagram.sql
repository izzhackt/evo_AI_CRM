\set ON_ERROR_STOP on
-- Boundary suite for migration 472 «Instagram Direct через Wazzup» (владелец 26.12.2026). Runs right after 472, matched by
-- name, in one transaction that is rolled back; synthetic organization, members, usernames and numbers, nothing is sent.
-- Proves: the Instagram channel binds only next to WhatsApp and only for the service; a chat is keyed by the username, has
-- no phone and gives an «Instagram Direct» lead; foreign chat types and post comments create nothing (474: except a comment with «Китай»); attachments queue;
-- the contact shows «@name»; «Неразобранное» names the channel; no AI; replies go out; WhatsApp keeps working.
BEGIN;
SET LOCAL TIME ZONE 'UTC';
\echo A472_WAZZUP_INSTAGRAM_SUITE_START

CREATE FUNCTION pg_temp.a472_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('47200000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a472_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A472: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.a472_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; saved TEXT := current_setting('request.jwt.claims', TRUE); v_state TEXT; v_message TEXT;
BEGIN
  PERFORM set_config('request.jwt.claims', COALESCE(p_claims, ''), TRUE);
  EXECUTE format('SET LOCAL ROLE %I', p_role);
  BEGIN
    EXECUTE p_sql INTO result;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
    result := jsonb_build_object('error', v_state, 'message', v_message);
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', COALESCE(saved, ''), TRUE);
  RETURN COALESCE(result, 'null'::JSONB);
END
$$;
CREATE FUNCTION pg_temp.a472_svc(p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a472_call('service_role', '{"role":"service_role"}', p_sql)
$$;
CREATE TEMP SEQUENCE a472_req START 8000;
CREATE FUNCTION pg_temp.a472_rq() RETURNS UUID LANGUAGE SQL AS $$ SELECT pg_temp.a472_id(nextval('a472_req')::INTEGER) $$;
GRANT EXECUTE ON FUNCTION pg_temp.a472_id(INTEGER) TO authenticated, service_role;

-- Fixture: one system admin takes the intake, reads the chats and replies.
INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.a472_id(1), 'A472 Fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES (pg_temp.a472_id(101), 'a472@example.invalid', '{}'::JSONB);
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  VALUES (pg_temp.a472_id(201), pg_temp.a472_id(101), 'A472 Actor', 'active', 1);
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, created_at)
  VALUES (pg_temp.a472_id(301), pg_temp.a472_id(1), pg_temp.a472_id(201), 'active', 'admin',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1),
    TIMESTAMPTZ '2026-01-02 00:00:00+00');
UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE organization_id = pg_temp.a472_id(1);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.a472_id(401), pg_temp.a472_id(1), 'organization', pg_temp.a472_id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  VALUES (pg_temp.a472_id(1), pg_temp.a472_id(301), pg_temp.a472_id(401), 1, 1, TRUE, 'system', 'A472 synthetic scope',
    pg_temp.a472_id(601));
SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a472_id(101),
  'claims', jsonb_build_object('sub', pg_temp.a472_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS a472_claims \gset
CREATE FUNCTION pg_temp.a472_as(p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a472_call('authenticated', p_claims, p_sql)
$$;

CREATE TEMP TABLE a472_clock(t0 TIMESTAMPTZ NOT NULL);
INSERT INTO a472_clock VALUES (date_trunc('second', clock_timestamp() - INTERVAL '2 hours'));
CREATE FUNCTION pg_temp.a472_wa() RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$ SELECT pg_temp.a472_id(9001) $$;
CREATE FUNCTION pg_temp.a472_ig() RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$ SELECT pg_temp.a472_id(9002) $$;
CREATE FUNCTION pg_temp.a472_ts(n INTEGER) RETURNS TEXT LANGUAGE SQL STABLE AS $$
  SELECT to_char((SELECT t0 FROM a472_clock) + n * INTERVAL '1 second', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
$$;
-- An Instagram element: username in chatId, the profile name in contact.
CREATE FUNCTION pg_temp.a472_msg(p_id TEXT, p_chat TEXT, p_n INTEGER, p_extra JSONB DEFAULT '{}'::JSONB) RETURNS JSONB
LANGUAGE SQL STABLE AS $$
  SELECT jsonb_build_object('messageId', p_id, 'channelId', pg_temp.a472_ig()::TEXT, 'chatType', 'instagram',
    'chatId', p_chat, 'dateTime', pg_temp.a472_ts(p_n), 'type', 'text', 'isEcho', FALSE, 'text', 'Здравствуйте',
    'status', 'inbound', 'contact', jsonb_build_object('name', 'Айдана Тестова')) || p_extra
$$;
CREATE FUNCTION pg_temp.a472_persist(p_message JSONB) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE v_elements JSONB := jsonb_build_array(jsonb_build_object('kind', 'message', 'element', p_message));
BEGIN
  RETURN pg_temp.a472_svc(format('SELECT platform.wazzup_webhook_persist_v1(%L, %L, ''current'', %L::jsonb, ''{}''::jsonb)',
    pg_temp.a472_id(1), encode(sha256(convert_to(v_elements::TEXT, 'UTF8')), 'hex'), v_elements));
END
$$;
CREATE FUNCTION pg_temp.a472_ingest(p_message JSONB) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE r JSONB; v_event UUID;
BEGIN
  r := pg_temp.a472_persist(p_message);
  IF r ? 'error' THEN RAISE EXCEPTION 'A472 ingest: %', r; END IF;
  SELECT e.id INTO v_event FROM platform_private.provider_webhook_events e
  WHERE e.organization_id = pg_temp.a472_id(1) AND e.provider = 'wazzup' AND e.payload_id = p_message ->> 'messageId';
  RETURN pg_temp.a472_svc(format('SELECT platform.wazzup_project_event_v1(%L, %L, %L, %L)', pg_temp.a472_id(1), v_event,
    pg_temp.a472_id(301), gen_random_uuid()));
END
$$;
CREATE FUNCTION pg_temp.a472_conv(p_key TEXT) RETURNS UUID LANGUAGE SQL STABLE AS $$
  SELECT b.conversation_id FROM platform_private.wazzup_chat_bindings b
  WHERE b.organization_id = pg_temp.a472_id(1) AND b.chat_digits = p_key
$$;
CREATE FUNCTION pg_temp.a472_leads() RETURNS BIGINT LANGUAGE SQL STABLE AS $$
  SELECT count(*) FROM platform.leads WHERE organization_id = pg_temp.a472_id(1)
$$;

-- 1. The Instagram channel binds only next to WhatsApp, only for the service, once.
SELECT pg_temp.a472_svc(format('SELECT platform.wazzup_instagram_bind_v1(%L, %L, %L)',
  pg_temp.a472_id(1), pg_temp.a472_ig(), pg_temp.a472_rq())) AS a472_early \gset
SELECT pg_temp.a472_assert(:'a472_early'::JSONB ->> 'message' = 'wazzup_channel_missing', 'no Instagram without WhatsApp: ' || :'a472_early');
SELECT pg_temp.a472_svc(format('SELECT platform.wazzup_channel_bind_v1(%L, %L, ''whatsapp'', ''0071'', %L, %L)',
  pg_temp.a472_id(1), pg_temp.a472_wa(), repeat('b', 64), pg_temp.a472_rq())) AS a472_bind \gset
SELECT pg_temp.a472_svc(format('SELECT platform.wazzup_channel_observe_v1(%L, %L, ''active'', %L)',
  pg_temp.a472_id(1), pg_temp.a472_wa(), clock_timestamp())) AS a472_obs \gset
SELECT pg_temp.a472_svc(format('SELECT platform.whatsapp_transport_configure_v1(%L, ''wazzup'', TRUE, TRUE, %L)',
  pg_temp.a472_id(1), pg_temp.a472_rq())) AS a472_cfg \gset
SELECT pg_temp.a472_assert(:'a472_cfg'::JSONB ->> 'transport' = 'wazzup', 'fixture: transport: ' || :'a472_cfg');
SELECT pg_temp.a472_svc(format('SELECT platform.wazzup_instagram_bind_v1(%L, %L, %L)',
  pg_temp.a472_id(1), pg_temp.a472_ig(), pg_temp.a472_id(701))) AS a472_i1 \gset
SELECT pg_temp.a472_svc(format('SELECT platform.wazzup_instagram_bind_v1(%L, %L, %L)',
  pg_temp.a472_id(1), pg_temp.a472_ig(), pg_temp.a472_id(701))) AS a472_i2 \gset
SELECT pg_temp.a472_svc(format('SELECT platform.wazzup_instagram_bind_v1(%L, %L, %L)',
  pg_temp.a472_id(1), pg_temp.a472_id(9003), pg_temp.a472_rq())) AS a472_i3 \gset
SELECT pg_temp.a472_as(:'a472_claims', format('SELECT platform.wazzup_instagram_bind_v1(%L, %L, %L)',
  pg_temp.a472_id(1), pg_temp.a472_ig(), pg_temp.a472_rq())) AS a472_i4 \gset
SELECT pg_temp.a472_assert(:'a472_i1'::JSONB ->> 'transport' = 'instagram' AND :'a472_i1'::JSONB ->> 'replayed' = 'false'
  AND :'a472_i2'::JSONB ->> 'replayed' = 'true' AND :'a472_i3'::JSONB ->> 'message' = 'wazzup_channel_already_bound'
  AND :'a472_i4'::JSONB ->> 'error' = '42501', 'bind: ' || :'a472_i1' || :'a472_i2' || :'a472_i3' || :'a472_i4');
SELECT pg_temp.a472_svc(format('SELECT platform.wazzup_channel_observe_v1(%L, %L, ''active'', %L)',
  pg_temp.a472_id(1), pg_temp.a472_ig(), clock_timestamp())) AS a472_obs_ig \gset
-- A WhatsApp rebind keeps both channels as they were.
SELECT pg_temp.a472_svc(format('SELECT platform.wazzup_channel_bind_v1(%L, %L, ''whatsapp'', ''0071'', %L, %L)',
  pg_temp.a472_id(1), pg_temp.a472_wa(), repeat('b', 64), pg_temp.a472_rq())) AS a472_rebind \gset
SELECT pg_temp.a472_assert((SELECT count(*) = 2 FROM platform_private.wazzup_channels WHERE organization_id = pg_temp.a472_id(1))
  AND (SELECT phone_last4 IS NULL AND phone_sha256 IS NULL FROM platform_private.wazzup_channels
       WHERE organization_id = pg_temp.a472_id(1) AND channel_id = pg_temp.a472_ig()), 'two channels, Instagram has no phone');
SELECT pg_temp.a472_svc(format('SELECT platform.whatsapp_transport_read_v1(%L)', pg_temp.a472_id(1))) AS a472_read \gset
SELECT pg_temp.a472_assert(:'a472_read'::JSONB ->> 'instagramChannelId' = pg_temp.a472_ig()::TEXT
  AND :'a472_read'::JSONB #>> '{channel,channelId}' = pg_temp.a472_wa()::TEXT, 'the timer sees both channels: ' || :'a472_read');

-- 2. A first Direct message: a chat keyed by the username, a client without a phone, an «Instagram Direct» lead that waits.
SELECT pg_temp.a472_ingest(pg_temp.a472_msg('ig-1', 'Aidana.Test_01', 1)) AS a472_m1 \gset
SELECT pg_temp.a472_conv('ig:aidana.test_01') AS a472_c \gset
SELECT pg_temp.a472_assert(:'a472_m1'::JSONB ->> 'outcome' = 'projected' AND pg_temp.a472_conv('ig:aidana.test_01') IS NOT NULL,
  'Direct message projected: ' || :'a472_m1');
SELECT pg_temp.a472_assert(
  c.wazzup_channel_id = pg_temp.a472_ig() AND c.subject ~ '^Instagram #[0-9a-f]{4}$' AND cl.normalized_phone IS NULL
  AND cl.display_name = 'Айдана Тестова' AND l.source_key = 'instagram' AND l.stage_key = 'new'
  AND l.current_owner_membership_id IS NULL, 'chat, client and lead: ' || row_to_json(c)::TEXT || row_to_json(l)::TEXT)
FROM platform.communication_conversations c
JOIN platform.clients cl ON cl.id = c.canonical_client_id
JOIN platform.leads l ON l.id = c.canonical_lead_id
WHERE c.id = :'a472_c'::UUID;
SELECT pg_temp.a472_assert((SELECT s.last_inbound IS NULL FROM (SELECT pg_temp.a472_as(:'a472_claims', format(
  'SELECT platform.staff_whatsapp_transport_v1(%L)', pg_temp.a472_id(1))) ->> 'lastInboundAt' AS last_inbound) s),
  'Instagram does not count as WhatsApp inbound');
SELECT pg_temp.a472_svc(format('SELECT platform.whatsapp_health_read_v1(%L, ''wazzup'')', pg_temp.a472_id(1))) AS a472_health \gset
SELECT pg_temp.a472_assert(:'a472_health'::JSONB ? 'lastInboundAt' AND :'a472_health'::JSONB ->> 'lastInboundAt' IS NULL,
  'Instagram does not quiet the WhatsApp silence alert: ' || :'a472_health');

-- 3. The same user (any letter case) continues the same chat; an answer from the phone is shown in it.
SELECT pg_temp.a472_ingest(pg_temp.a472_msg('ig-2', 'AIDANA.TEST_01', 2)) AS a472_m2 \gset
SELECT pg_temp.a472_ingest(pg_temp.a472_msg('ig-3', 'aidana.test_01', 3,
  '{"isEcho": true, "status": "sent", "text": "Добрый день!", "authorId": "a472-staff"}'::JSONB)) AS a472_m3 \gset
SELECT pg_temp.a472_assert(pg_temp.a472_leads() = 1
  AND (SELECT count(*) FILTER (WHERE direction = 'inbound') = 2 AND count(*) FILTER (WHERE direction = 'outbound') = 1
       FROM platform.communication_messages WHERE conversation_id = :'a472_c'::UUID), 'one chat: ' || :'a472_m2' || :'a472_m3');

-- 4. A chat type that does not belong to the channel is only counted; a post comment creates nothing.
SELECT pg_temp.a472_persist(pg_temp.a472_msg('ig-4', 'other_user', 4, '{"chatType": "whatsapp"}'::JSONB)) AS a472_f1 \gset
SELECT pg_temp.a472_persist(pg_temp.a472_msg('ig-5', '996000004719', 5,
  jsonb_build_object('channelId', pg_temp.a472_wa()::TEXT))) AS a472_f2 \gset
SELECT pg_temp.a472_ingest(pg_temp.a472_msg('ig-6', 'commenter_1', 6,
  '{"instPost": {"id": "a472-post", "description": "fictional"}}'::JSONB)) AS a472_m6 \gset
SELECT pg_temp.a472_assert(:'a472_f1'::JSONB #>> '{results,0,code}' = 'filtered_inbound_chat_type'
  AND :'a472_f2'::JSONB #>> '{results,0,code}' = 'filtered_inbound_chat_type'
  AND :'a472_m6'::JSONB ->> 'code' = 'instagram_comment' AND pg_temp.a472_conv('ig:commenter_1') IS NULL
  AND pg_temp.a472_leads() = 1, 'foreign types and comments: ' || :'a472_f1' || :'a472_f2' || :'a472_m6');

-- 5. An attachment is labelled for Instagram and queued for the same download as WhatsApp files.
SELECT pg_temp.a472_ingest(pg_temp.a472_msg('ig-7', 'aidana.test_01', 7,
  '{"type": "image", "text": null, "contentUri": "https://store.wazzup24.com/a472/photo.jpg"}'::JSONB)) AS a472_m7 \gset
-- The list names the kind from the label while the file is not queued yet (after that it says «file», as on WhatsApp).
SELECT pg_temp.a472_as(:'a472_claims', format(
  'SELECT to_jsonb(x) FROM platform.staff_communication_last_messages(%L, ARRAY[%L]::UUID[]) x', pg_temp.a472_id(1),
  :'a472_c')) AS a472_preview \gset
SELECT pg_temp.a472_assert(:'a472_preview'::JSONB ->> 'media_kind' = 'image' AND :'a472_preview'::JSONB ->> 'excerpt' IS NULL,
  'the list shows the photo without the label: ' || :'a472_preview');
SELECT pg_temp.a472_svc(format('SELECT platform.claim_wazzup_media_fetch_v1(%L, ''a472'', 60)', pg_temp.a472_id(1))) AS a472_media \gset
SELECT pg_temp.a472_assert(
  EXISTS (SELECT 1 FROM platform.communication_messages m WHERE m.conversation_id = :'a472_c'::UUID
    AND m.body_text LIKE '📎 Фото — откройте в Instagram%')
  AND EXISTS (SELECT 1 FROM platform_private.waha_media_object_bindings b
    WHERE b.organization_id = pg_temp.a472_id(1) AND b.waha_session_name = 'wazzup' AND b.raw_chat_id = 'ig:aidana.test_01'),
  'Instagram photo queued: ' || :'a472_media');

-- 6. The team sees the name and «@username»; «Неразобранное» says it came from Instagram.
SELECT pg_temp.a472_as(:'a472_claims', format(
  'SELECT to_jsonb(w) FROM platform.staff_whatsapp_contacts(%L, ARRAY[%L]::UUID[]) w', pg_temp.a472_id(1), :'a472_c')) AS a472_contact \gset
SELECT pg_temp.a472_assert(:'a472_contact'::JSONB ->> 'contact_name' = 'Айдана Тестова'
  AND :'a472_contact'::JSONB ->> 'contact_phone' = '@aidana.test_01', 'contact: ' || :'a472_contact');
SELECT pg_temp.a472_as(:'a472_claims', 'SELECT platform.staff_sales_unsorted_v1()') AS a472_unsorted \gset
SELECT pg_temp.a472_assert(:'a472_unsorted'::JSONB #>> '{rows,0,channel}' = 'instagram'
  AND :'a472_unsorted'::JSONB #>> '{rows,0,conversation_id}' = :'a472_c', 'unsorted: ' || :'a472_unsorted');

-- Only the attachment label is renamed: people's own words stay, in a caption and in a plain text.
SELECT pg_temp.a472_ingest(pg_temp.a472_msg('ig-cap', 'aidana.test_01', 7,
  '{"type": "image", "text": "Это ваш WhatsApp продаж?", "contentUri": "https://store.wazzup24.com/a472/photo2.jpg"}'::JSONB)) AS a472_cap \gset
SELECT pg_temp.a472_ingest(pg_temp.a472_msg('ig-txt', 'aidana.test_01', 7,
  '{"text": "Напишу в ваш WhatsApp продаж"}'::JSONB)) AS a472_txt \gset
SELECT pg_temp.a472_assert(
  EXISTS (SELECT 1 FROM platform.communication_messages m WHERE m.conversation_id = :'a472_c'::UUID
    AND m.body_text = '📎 Фото — откройте в Instagram' || chr(10) || 'Это ваш WhatsApp продаж?')
  AND EXISTS (SELECT 1 FROM platform.communication_messages m WHERE m.conversation_id = :'a472_c'::UUID
    AND m.body_text = 'Напишу в ваш WhatsApp продаж'), 'the words of people stay: ' || :'a472_cap' || :'a472_txt');

-- 7. No AI on Instagram chats; WhatsApp AI is as before.
SELECT pg_temp.a472_ingest(pg_temp.a472_msg('wa-1', '996000004711', 8,
  jsonb_build_object('channelId', pg_temp.a472_wa()::TEXT, 'chatType', 'whatsapp'))) AS a472_w1 \gset
SELECT pg_temp.a472_conv('996000004711') AS a472_w \gset
SELECT pg_temp.a472_assert(
  NOT platform_private.ai_agent_conversation_ai_allowed(pg_temp.a472_id(1), :'a472_c'::UUID)
  AND NOT platform_private.whatsapp_gemini_allowed(pg_temp.a472_id(1), :'a472_c'::UUID)
  AND platform_private.ai_agent_conversation_ai_allowed(pg_temp.a472_id(1), :'a472_w'::UUID)
  AND platform_private.whatsapp_gemini_allowed(pg_temp.a472_id(1), :'a472_w'::UUID), 'AI only on WhatsApp');
-- No agent is started for an Instagram message: neither by the webhook nor by the timer sweep.
SELECT pg_temp.a472_assert(:'a472_m1'::JSONB ->> 'aiTriggerEnabled' = 'false' AND :'a472_w1'::JSONB ->> 'aiTriggerEnabled' = 'true',
  'agent trigger: ' || :'a472_m1' || :'a472_w1');
SELECT pg_temp.a472_persist(pg_temp.a472_msg('ig-8', 'aidana.test_01', 8)) AS a472_p8 \gset
SELECT pg_temp.a472_svc(format('SELECT platform.wazzup_projection_sweep_v1(%L, %L, 10)', pg_temp.a472_id(1),
  pg_temp.a472_id(301))) AS a472_s1 \gset
SELECT pg_temp.a472_persist(pg_temp.a472_msg('wa-2', '996000004711', 8,
  jsonb_build_object('channelId', pg_temp.a472_wa()::TEXT, 'chatType', 'whatsapp'))) AS a472_p9 \gset
SELECT pg_temp.a472_svc(format('SELECT platform.wazzup_projection_sweep_v1(%L, %L, 10)', pg_temp.a472_id(1),
  pg_temp.a472_id(301))) AS a472_s2 \gset
SELECT pg_temp.a472_assert(:'a472_s1'::JSONB ->> 'newInbound' = '1' AND :'a472_s1'::JSONB ->> 'aiTriggerEnabled' = 'false'
  AND :'a472_s2'::JSONB ->> 'newInbound' = '1' AND :'a472_s2'::JSONB ->> 'aiTriggerEnabled' = 'true',
  'sweep trigger: ' || :'a472_s1' || :'a472_s2');
SELECT pg_temp.a472_assert((SELECT l.source_key = 'whatsapp' FROM platform.communication_conversations c
  JOIN platform.leads l ON l.id = c.canonical_lead_id WHERE c.id = :'a472_w'::UUID) AND pg_temp.a472_leads() = 2,
  'WhatsApp keeps its own lead source: ' || :'a472_w1');

-- 8. A staff reply goes to the Instagram channel; files do not.
SELECT pg_temp.a472_svc(format('SELECT platform.whatsapp_transport_send_v1(%L, TRUE, %L)', pg_temp.a472_id(1), pg_temp.a472_rq())) AS a472_on \gset
CREATE FUNCTION pg_temp.a472_manual(p_claims TEXT, p_conv UUID, p_text TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE v_source UUID := platform_private.ai_latest_inbound(pg_temp.a472_id(1), p_conv); v_req UUID := pg_temp.a472_rq();
BEGIN
  RETURN pg_temp.a472_as(p_claims, format($q$SELECT platform.request_manual_whatsapp_send_with_authorization(%L, %L, %L, NULL, %L, 'staff_chat_reply', %L, %L)$q$,
    pg_temp.a472_id(1), p_conv, v_source, p_text,
    encode(sha256(convert_to(array_to_json(ARRAY['evo-platform-work-v2', 'manual_whatsapp_send', pg_temp.a472_id(1)::TEXT, p_conv::TEXT, v_source::TEXT,
      'staff-authored', v_req::TEXT])::TEXT, 'UTF8')), 'hex'), v_req));
END
$$;
SELECT pg_temp.a472_manual(:'a472_claims', :'a472_c'::UUID, 'Здравствуйте! Чем помочь?') AS a472_request \gset
SELECT pg_temp.a472_assert(NOT (:'a472_request'::JSONB ? 'error') AND :'a472_request'::JSONB ->> 'work_item_id' IS NOT NULL,
  'reply authorized: ' || :'a472_request');
SELECT pg_temp.a472_svc(format('SELECT platform.claim_manual_whatsapp_send_item(%L, %L, 60, ''a472-worker'', %L)',
  pg_temp.a472_id(1), :'a472_request'::JSONB ->> 'work_item_id', pg_temp.a472_rq())) AS a472_claim \gset
SELECT pg_temp.a472_assert(:'a472_claim'::JSONB ->> 'transport' = 'wazzup'
  AND :'a472_claim'::JSONB ->> 'raw_chat_id' = 'ig:aidana.test_01'
  AND :'a472_claim'::JSONB ->> 'wazzup_channel_id' = pg_temp.a472_ig()::TEXT, 'claim: ' || :'a472_claim');
SELECT pg_temp.a472_svc(format('SELECT platform.finish_manual_wazzup_send_v1(%L, %L, %L, %L, ''succeeded'', NULL, ''a472-sent'', %L, %L)',
  pg_temp.a472_id(1), :'a472_claim'::JSONB ->> 'work_item_id', :'a472_claim'::JSONB ->> 'attempt_id',
  :'a472_claim'::JSONB ->> 'manual_send_authorization_id', clock_timestamp()::TEXT, pg_temp.a472_rq())) AS a472_finish \gset
SELECT pg_temp.a472_ingest(pg_temp.a472_msg('a472-sent', 'aidana.test_01', 9,
  '{"isEcho": true, "status": "sent", "text": "Здравствуйте! Чем помочь?"}'::JSONB)) AS a472_echo \gset
SELECT pg_temp.a472_assert(NOT (:'a472_finish'::JSONB ? 'error')
  AND (SELECT count(*) = 1 FROM platform.communication_messages WHERE conversation_id = :'a472_c'::UUID
       AND body_text = 'Здравствуйте! Чем помочь?'), 'sent once, echo not doubled: ' || :'a472_finish' || :'a472_echo');
SELECT pg_temp.a472_as(:'a472_claims', format('SELECT platform.quick_reply_file_send_prepare_v1(%L, %L, %L, %L)',
  pg_temp.a472_id(1), :'a472_c', pg_temp.a472_id(777), pg_temp.a472_rq())) AS a472_file \gset
SELECT pg_temp.a472_assert(:'a472_file'::JSONB ->> 'message' = 'receive_only: files are not sent to Instagram',
  'no PDF to Instagram: ' || :'a472_file');

-- 9. «Написать»/«Открыть лид» on the chat links the same lead, with no phone to match.
SET LOCAL session_replication_role = replica;
UPDATE platform.communication_conversations SET canonical_lead_id = NULL WHERE id = :'a472_c'::UUID;
SET LOCAL session_replication_role = origin;
SELECT pg_temp.a472_as(:'a472_claims', format('SELECT platform.open_conversation_lead_v1(%L, %L, %L)',
  pg_temp.a472_id(1), :'a472_c', pg_temp.a472_rq())) AS a472_open \gset
SELECT pg_temp.a472_assert(:'a472_open'::JSONB ->> 'status' = 'linked' AND pg_temp.a472_leads() = 2, 'open lead: ' || :'a472_open');

-- 10. The AI dossier of a lead with both chats reads the WhatsApp one, even when the Instagram chat is fresher.
SELECT c.canonical_lead_id AS a472_wl, c.canonical_client_id AS a472_wc FROM platform.communication_conversations c
WHERE c.id = :'a472_w'::UUID \gset
SET LOCAL session_replication_role = replica;
UPDATE platform.communication_conversations SET canonical_lead_id = :'a472_wl'::UUID, canonical_client_id = :'a472_wc'::UUID
WHERE id = :'a472_c'::UUID;
SET LOCAL session_replication_role = origin;
SELECT platform_private.ai_agent_lead_dossier_build(pg_temp.a472_id(1), :'a472_wl'::UUID, 0) -> 'conversation' AS a472_dossier \gset
SELECT pg_temp.a472_assert(:'a472_dossier'::JSONB ->> 'conversation_id' = :'a472_w'
  AND :'a472_dossier'::JSONB ->> 'available' = 'true', 'the dossier reads WhatsApp: ' || :'a472_dossier');

-- 11. Migration 474: a comment with the word «Китай» is a card too; other comments and our answers under a post are not.
SELECT to_regprocedure('platform_private.wazzup_instagram_comment_keyword(text)') IS NOT NULL AS a474 \gset
\if :a474
SELECT pg_temp.a472_leads() AS a474_before \gset
SELECT pg_temp.a472_ingest(pg_temp.a472_msg('ig-c1', 'commenter_2', 101,
  '{"instPost": {"id": "a474-post"}, "text": "Китайский язык нужен?"}'::JSONB)) AS a474_c1 \gset
SELECT pg_temp.a472_ingest(pg_temp.a472_msg('ig-c2', 'commenter_2', 102,
  '{"instPost": {"id": "a474-post"}, "text": "Китай", "isEcho": true, "status": "sent"}'::JSONB)) AS a474_c2 \gset
SELECT pg_temp.a472_assert(:'a474_c1'::JSONB ->> 'code' = 'instagram_comment' AND :'a474_c2'::JSONB ->> 'code' = 'instagram_comment'
  AND pg_temp.a472_conv('ig:commenter_2') IS NULL AND pg_temp.a472_leads() = :a474_before,
  'other comments stay out: ' || :'a474_c1' || :'a474_c2');
SELECT pg_temp.a472_ingest(pg_temp.a472_msg('ig-c3', 'Commenter_2', 103,
  '{"instPost": {"id": "a474-post"}, "text": "КИТАЙ!"}'::JSONB)) AS a474_c3 \gset
SELECT pg_temp.a472_ingest(pg_temp.a472_msg('ig-c4', 'commenter_2', 104,
  '{"instPost": {"id": "a474-post"}, "text": "хочу в китай"}'::JSONB)) AS a474_c4 \gset
SELECT pg_temp.a472_assert(:'a474_c3'::JSONB ->> 'outcome' = 'projected' AND :'a474_c4'::JSONB ->> 'outcome' = 'projected'
  AND pg_temp.a472_leads() = :a474_before + 1
  AND (SELECT array_agg(m.body_text ORDER BY m.created_at) = ARRAY['Комментарий под постом: КИТАЙ!',
         'Комментарий под постом: хочу в китай']
       FROM platform.communication_messages m WHERE m.conversation_id = pg_temp.a472_conv('ig:commenter_2')),
  'keyword comment gives one card: ' || :'a474_c3' || :'a474_c4');
SELECT pg_temp.a472_assert((SELECT l.source_key = 'instagram' AND l.current_owner_membership_id IS NULL
  FROM platform.communication_conversations c JOIN platform.leads l ON l.id = c.canonical_lead_id
  WHERE c.id = pg_temp.a472_conv('ig:commenter_2')), 'the card waits as an Instagram lead');
\endif

-- 12. Migration 476: the chat assistant works in an Instagram chat as in WhatsApp; the night autoresponder, the agents and
-- the dossier still do not (they use the shared gates, asserted above). A student who declined AI keeps it refused.
SELECT to_regprocedure('platform_private.ai_assistant_consent_allowed(uuid,uuid)') IS NOT NULL AS a476 \gset
\if :a476
SET LOCAL session_replication_role = replica;
INSERT INTO platform_private.ai_settings (organization_id) VALUES (pg_temp.a472_id(1)) ON CONFLICT (organization_id) DO NOTHING;
UPDATE platform_private.ai_settings SET gemini_consent_at = now(), gemini_consent_by = pg_temp.a472_id(301),
  gemini_consent_text_version = 'a476' WHERE organization_id = pg_temp.a472_id(1);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.a472_assert(
  NOT platform_private.ai_agent_conversation_ai_allowed(pg_temp.a472_id(1), :'a472_c'::UUID)
  AND NOT platform_private.whatsapp_gemini_allowed(pg_temp.a472_id(1), :'a472_c'::UUID)
  AND platform_private.ai_assistant_consent_allowed(pg_temp.a472_id(1), :'a472_c'::UUID)
  AND platform_private.ai_assistant_transport_allowed(pg_temp.a472_id(1), :'a472_c'::UUID), 'only the assistant');
SELECT pg_temp.a472_as(:'a472_claims', format('SELECT platform.ai_agent_ticket_v1(%L, ''answer'', %L)',
  pg_temp.a472_id(1), :'a472_c')) AS a476_ticket \gset
SELECT pg_temp.a472_assert(:'a476_ticket'::JSONB ->> 'conversationId' = :'a472_c', 'ticket: ' || :'a476_ticket');
SELECT platform_ai_agent.redeem_ticket_v1(:'a476_ticket'::JSONB ->> 'ticket', 'answer') AS a476_redeem \gset
SELECT platform_ai_agent.conversation_context_v1((:'a476_redeem'::JSONB ->> 'redemptionId')::UUID) AS a476_context \gset
SELECT pg_temp.a472_assert(:'a476_context'::JSONB ->> 'conversationId' = :'a472_c'
  AND jsonb_array_length(:'a476_context'::JSONB -> 'messages') > 0, 'the assistant reads the chat: ' || :'a476_context');
SELECT pg_temp.a472_as(:'a472_claims', format('SELECT platform.ai_agent_memory_v1(%L, %L)', pg_temp.a472_id(1), :'a472_c'))
  AS a476_memory \gset
SELECT pg_temp.a472_assert(:'a476_memory'::JSONB ->> 'studentAiAllowed' = 'true', 'memory: ' || :'a476_memory');
SELECT pg_temp.a472_as(:'a472_claims', format('SELECT platform.ai_agent_answer_current_v1(%L, %L, ''reply'')',
  pg_temp.a472_id(1), :'a472_c')) AS a476_answer \gset
SELECT pg_temp.a472_assert(NOT (COALESCE(:'a476_answer'::JSONB, '{}'::JSONB) ? 'error'), 'saved answer: ' || :'a476_answer');
-- WhatsApp is as before, and the owner's switch for passing texts to AI refuses the Instagram chat too.
SELECT pg_temp.a472_as(:'a472_claims', format('SELECT platform.ai_agent_ticket_v1(%L, ''answer'', %L)',
  pg_temp.a472_id(1), :'a472_w')) AS a476_wa_ticket \gset
SELECT pg_temp.a472_assert(:'a476_wa_ticket'::JSONB ->> 'conversationId' = :'a472_w', 'WhatsApp ticket: ' || :'a476_wa_ticket');
SET LOCAL session_replication_role = replica;
UPDATE platform_private.whatsapp_transport_state SET gemini_enabled = FALSE WHERE organization_id = pg_temp.a472_id(1);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.a472_as(:'a472_claims', format('SELECT platform.ai_agent_ticket_v1(%L, ''answer'', %L)',
  pg_temp.a472_id(1), :'a472_c')) AS a476_off \gset
SELECT pg_temp.a472_assert(:'a476_off'::JSONB ->> 'message' = 'wazzup_ai_off', 'switch off: ' || :'a476_off');
SET LOCAL session_replication_role = replica;
UPDATE platform_private.whatsapp_transport_state SET gemini_enabled = TRUE WHERE organization_id = pg_temp.a472_id(1);
SET LOCAL session_replication_role = origin;
-- The night autoresponder switched on: an Instagram message is refused before its log, a WhatsApp one gets a decision.
SELECT id AS a476_ig_msg FROM platform.communication_messages WHERE conversation_id = :'a472_c' AND direction = 'inbound'
ORDER BY created_at DESC LIMIT 1 \gset
SELECT id AS a476_wa_msg FROM platform.communication_messages WHERE conversation_id = :'a472_w' AND direction = 'inbound'
ORDER BY created_at DESC LIMIT 1 \gset
SELECT platform_private.ai_message_view(jsonb_populate_record(m,
  '{"body_text": "📎 Голосовое сообщение — откройте в Instagram"}'::JSONB)) AS a476_voice
FROM platform.communication_messages m WHERE m.id = :'a476_ig_msg' \gset
SELECT pg_temp.a472_assert(:'a476_voice'::JSONB ->> 'text' IS NULL AND :'a476_voice'::JSONB #>> '{media,0,kind}' = 'voice',
  'an Instagram voice note is a media, not the client''s words: ' || :'a476_voice');
SELECT platform_private.ai_autosend_settings_row(pg_temp.a472_id(1)) IS NOT NULL AS a476_row \gset
SET LOCAL session_replication_role = replica;
UPDATE platform_private.ai_autosend_settings SET enabled = TRUE, shadow_mode = TRUE, enabled_at = clock_timestamp(),
  responsible_membership_id = pg_temp.a472_id(301),
  date_overrides = jsonb_build_array(jsonb_build_object('mode', 'on',
    'from', to_char((clock_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE - 2, 'YYYY-MM-DD'),
    'to', to_char((clock_timestamp() AT TIME ZONE 'Asia/Bishkek')::DATE + 2, 'YYYY-MM-DD')))
WHERE organization_id = pg_temp.a472_id(1);
SET LOCAL session_replication_role = origin;
SELECT platform_ai_agent.autosend_due_v1(jsonb_build_array(
  jsonb_build_object('conversationId', :'a472_c', 'messageId', :'a476_ig_msg'),
  jsonb_build_object('conversationId', :'a472_w', 'messageId', :'a476_wa_msg'))) AS a476_due \gset
SELECT pg_temp.a472_assert(
  jsonb_path_exists(:'a476_due'::JSONB, '$.items[*] ? (@.conversationId == $c && @.reasonCode == "instagram")',
    jsonb_build_object('c', :'a472_c'))
  AND NOT EXISTS (SELECT 1 FROM platform_private.ai_autosend_log WHERE conversation_id = :'a472_c')
  AND EXISTS (SELECT 1 FROM platform_private.ai_autosend_log WHERE conversation_id = :'a472_w'),
  'autoresponder: ' || :'a476_due');
-- The new-message poll (chat memory) sees the Instagram chat. The cursor sits just before its message, so leftovers of
-- other suites cannot push it off the page.
SELECT created_at - INTERVAL '1 millisecond' AS a476_before FROM platform.communication_messages
WHERE id = :'a476_ig_msg' \gset
SELECT platform_ai_agent.inbound_since_v1(:'a476_before'::TIMESTAMPTZ, '00000000-0000-0000-0000-000000000000', 500)
  AS a476_since \gset
SELECT pg_temp.a472_assert(jsonb_path_exists(:'a476_since'::JSONB, '$.items[*] ? (@.messageId == $m)',
  jsonb_build_object('m', :'a476_ig_msg')), 'memory poll: ' || :'a476_since');
-- The lead of this chat has a student who declined AI: the assistant is refused, like in WhatsApp.
SET LOCAL session_replication_role = replica;
INSERT INTO platform.student_cases (organization_id, source_key, student_display_name, current_scope_id, current_scope_version,
  canonical_lead_id, responsible_sales_membership_id)
VALUES (pg_temp.a472_id(1), 'a476-fictional', 'A476 Fictional student', pg_temp.a472_id(401), 1, :'a472_wl'::UUID,
  pg_temp.a472_id(301));
SET LOCAL session_replication_role = origin;
CREATE OR REPLACE FUNCTION platform_private.ai_agent_student_ai_allowed(p_organization_id UUID, p_student_case_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS 'SELECT FALSE';
SELECT pg_temp.a472_as(:'a472_claims', format('SELECT platform.ai_agent_ticket_v1(%L, ''answer'', %L)',
  pg_temp.a472_id(1), :'a472_c')) AS a476_refused \gset
SELECT pg_temp.a472_assert(:'a476_refused'::JSONB ->> 'message' = 'ai_consent_missing', 'declined: ' || :'a476_refused');
\echo A476_INSTAGRAM_ASSISTANT_SECTION_PASSED
\endif

SELECT 'A472_WAZZUP_INSTAGRAM_SUITE_PASSED' AS a472_suite_marker;
ROLLBACK;
