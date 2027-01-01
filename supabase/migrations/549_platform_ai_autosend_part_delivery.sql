-- Пакеты быстрых ответов в ночном режиме (план правок агентов 01.01.2027, §4.2 п. 5), часть 2: доставка частей. Номер
-- временный: окончательный даёт ведущая сессия при слиянии.
--
-- Каждая часть пакета после отправленного ответа идёт той же цепочкой, что ручной ответ сотрудника: авторизация базы →
-- claim → один вызов Wazzup → finish; у каждой своя авторизация с ключом из id решения и номера части. Перед авторизацией и
-- перед захватом база заново проверяет выключатели, канал, чат, партнёров, разрешения, ответ сотрудника, новое сообщение
-- клиента, разрешение пакета и сам файл. Не прошла проверку или часть не ушла — дальше не отправляется ничего;
-- «unknown» не повторяется. Текст остальных агентов и ручной отправки не меняется. Forward-only.

BEGIN;

DO $a549_guard$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'platform'
    AND table_name = 'manual_send_authorizations' AND column_name = 'ai_autosend_part_index') THEN
    RAISE EXCEPTION 'a549_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regclass('platform_private.ai_autosend_parts') IS NULL
    OR to_regprocedure('platform_private.ai_autosend_package_content(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.ai_autosend_claim_blocked(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.guard_ai_autosend_authorization()') IS NULL
    OR to_regprocedure('platform_private.ai_autosend_staff_signal(uuid,uuid,timestamp with time zone,uuid)') IS NULL
    OR to_regprocedure('platform_private.ai_autosend_unresolved_text(uuid,uuid,uuid,text)') IS NULL THEN
    RAISE EXCEPTION 'a549_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
END
$a549_guard$;

CREATE FUNCTION pg_temp.a549_replace(p_signature TEXT, p_old TEXT, p_new TEXT, p_count INTEGER DEFAULT 1)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE body TEXT; matches INTEGER;
BEGIN
  body := pg_get_functiondef(to_regprocedure(p_signature));
  matches := (length(body) - length(replace(body, p_old, ''))) / length(p_old);
  IF body IS NULL OR matches IS DISTINCT FROM p_count THEN
    RAISE EXCEPTION 'a549_replace_drift: % expected %, found %', p_signature, p_count, matches USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(body, p_old, p_new);
END $$;

-- ---------------------------------------------------------------------------
-- 1. Авторизация части: номер части и свой ключ уникальности.
-- ---------------------------------------------------------------------------
ALTER TABLE platform.manual_send_authorizations ADD COLUMN ai_autosend_part_index SMALLINT;
ALTER TABLE platform.manual_send_authorizations ADD CONSTRAINT manual_send_authorizations_ai_part_check
  CHECK (ai_autosend_part_index IS NULL OR (kind = 'ai_autosend' AND ai_autosend_part_index BETWEEN 1 AND 21));
DROP INDEX platform.manual_send_authorizations_ai_decision_key;
-- Как прежде: одна авторизация ответа на решение; плюс по одной на каждую часть.
CREATE UNIQUE INDEX manual_send_authorizations_ai_decision_key ON platform.manual_send_authorizations
  (organization_id, ai_autosend_decision_id, (COALESCE(ai_autosend_part_index, 0)))
  WHERE ai_autosend_decision_id IS NOT NULL;

SELECT pg_temp.a549_replace('platform_private.guard_ai_autosend_authorization()',
  $old$  IF COALESCE(current_setting('evo.ai_autosend_authorize', TRUE), '') <> 'on'
    OR NOT EXISTS (SELECT 1 FROM platform_private.ai_autosend_log l$old$,
  $new$  IF NEW.ai_autosend_part_index IS NOT NULL THEN
    -- Часть пакета: только после отправленного ответа, ровно её сохранённый текст; у ссылки — подпись части и адрес файла.
    IF COALESCE(current_setting('evo.ai_autosend_authorize', TRUE), '') <> 'on'
      OR NOT EXISTS (SELECT 1 FROM platform_private.ai_autosend_parts p
        JOIN platform_private.ai_autosend_log l ON l.organization_id = p.organization_id AND l.id = p.decision_id
        JOIN platform_private.ai_autosend_settings s ON s.organization_id = l.organization_id
        WHERE p.organization_id = NEW.organization_id AND p.decision_id = NEW.ai_autosend_decision_id
          AND p.part_index = NEW.ai_autosend_part_index AND p.status = 'pending' AND l.status = 'sent'
          AND l.conversation_id = NEW.conversation_id AND l.client_message_id = NEW.source_message_id
          AND NEW.final_text_sha256 = encode(sha256(convert_to(NEW.final_text, 'UTF8')), 'hex')
          AND CASE WHEN p.kind = 'link' THEN starts_with(NEW.final_text, p.body || ': ')
              AND right(NEW.final_text, length(p.link_token) + 3) = '/f/' || p.link_token
            ELSE NEW.final_text = p.body END
          AND s.responsible_membership_id = NEW.authorized_by_membership_id) THEN
      RAISE EXCEPTION 'ai_autosend_authorization_forbidden' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF COALESCE(current_setting('evo.ai_autosend_authorize', TRUE), '') <> 'on'
    OR NOT EXISTS (SELECT 1 FROM platform_private.ai_autosend_log l$new$);

-- ---------------------------------------------------------------------------
-- 2. Проверка перед каждой частью и остановка пакета.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.ai_autosend_part_check(p_log platform_private.ai_autosend_log,
  p_part platform_private.ai_autosend_parts, p_exclude_authorization UUID)
RETURNS TEXT LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_settings platform_private.ai_autosend_settings; v_conv platform.communication_conversations;
  v_msg platform.communication_messages; v_reason TEXT; v_content JSONB; v_window JSONB;
  v_now TIMESTAMPTZ := clock_timestamp();
BEGIN
  v_settings := platform_private.ai_autosend_settings_row(p_log.organization_id);
  IF NOT v_settings.enabled OR NOT EXISTS (SELECT 1 FROM platform.organizations o
    WHERE o.id = p_log.organization_id AND o.status = 'active') THEN
    RETURN 'disabled';
  END IF;
  IF platform_private.ai_agents_off(p_log.organization_id) THEN
    RETURN 'agents_off';
  END IF;
  IF NOT platform_private.ai_channel_enabled(p_log.organization_id, p_log.conversation_id) THEN
    RETURN 'channel_off';
  END IF;
  IF platform_private.ai_autosend_partner_chat(p_log.organization_id, p_log.conversation_id) THEN
    RETURN 'b2b_chat';
  END IF;
  IF (platform_private.ai_settings_row(p_log.organization_id)).gemini_consent_at IS NULL THEN
    RETURN 'no_consent';
  END IF;
  IF v_settings.pause_code IS NOT NULL THEN
    RETURN 'paused';
  END IF;
  IF NOT platform_private.ai_assistant_transport_allowed(p_log.organization_id, p_log.conversation_id) THEN
    RETURN 'wazzup_ai_off';
  END IF;
  v_reason := platform_private.ai_autosend_transport_reason(p_log.organization_id, p_log.conversation_id);
  IF v_reason IS NOT NULL THEN
    RETURN v_reason;
  END IF;
  IF NOT platform_private.ai_assistant_consent_allowed(p_log.organization_id, p_log.conversation_id) THEN
    RETURN 'ai_consent_missing';
  END IF;
  IF v_settings.shadow_mode AND platform_private.ai_autosend_mode(v_settings, p_log.conversation_id) <> 'live_test' THEN
    RETURN 'shadow_mode';
  END IF;
  SELECT * INTO v_conv FROM platform.communication_conversations c
  WHERE c.organization_id = p_log.organization_id AND c.id = p_log.conversation_id;
  IF NOT FOUND OR v_conv.queue <> 'sales' THEN
    RETURN 'not_sales';
  END IF;
  -- Общий разбор входящих (539): пока часть ждала, человек мог стать клиентом.
  CASE platform_private.inbound_route_v1(p_log.organization_id, p_log.conversation_id) ->> 'route'
    WHEN 'sales' THEN
      -- Родитель со своего номера: телефон в анкете действующего студента.
      IF platform_private.ai_autosend_parent_chat(p_log.organization_id, p_log.conversation_id) THEN
        RETURN 'student_chat';
      END IF;
    WHEN 'student' THEN RETURN 'student_chat';
    WHEN 'partner' THEN RETURN 'b2b_chat';
    ELSE RETURN 'not_sales';
  END CASE;
  IF v_conv.status <> 'open' THEN
    RETURN 'conversation_closed';
  END IF;
  IF NOT platform_private.ai_autosend_direct_chat(v_conv.organization_id, v_conv.id) THEN
    RETURN 'not_direct';
  END IF;
  IF EXISTS (SELECT 1 FROM platform_private.ai_autosend_exclusions x
    WHERE x.organization_id = p_log.organization_id AND x.conversation_id = p_log.conversation_id) THEN
    RETURN 'excluded';
  END IF;
  SELECT * INTO v_msg FROM platform.communication_messages m
  WHERE m.organization_id = p_log.organization_id AND m.id = p_log.client_message_id;
  -- Клиент написал ещё раз: остаток пакета не идёт, ответит человек или следующее решение.
  IF platform_private.ai_latest_inbound(p_log.organization_id, p_log.conversation_id) IS DISTINCT FROM v_msg.id THEN
    RETURN 'client_wrote_again';
  END IF;
  IF platform_private.ai_autosend_staff_signal(p_log.organization_id, p_log.conversation_id,
    least(v_msg.created_at, v_now - INTERVAL '15 minutes'), p_exclude_authorization) THEN
    RETURN 'staff_active';
  END IF;
  -- Ночь кончилась — днём ничего не уходит само, в том числе остаток пакета.
  v_window := platform_private.ai_autosend_window(v_settings, v_now);
  IF NOT (v_window ->> 'inside')::BOOLEAN
    OR (v_window ->> 'intervalStart')::TIMESTAMPTZ IS DISTINCT FROM p_log.interval_start THEN
    RETURN 'outside_interval';
  END IF;
  IF p_log.finished_at IS NULL OR v_now - p_log.finished_at > INTERVAL '10 minutes' THEN
    RETURN 'send_expired';
  END IF;
  v_content := platform_private.ai_autosend_package_content(p_log.organization_id, p_part.package_id);
  IF NOT EXISTS (SELECT 1 FROM platform_private.ai_autosend_packages a
      WHERE a.organization_id = p_log.organization_id AND a.node_id = p_part.package_id
        AND a.content_sha256 = platform_private.ai_autosend_content_sha(v_content)
        AND a.content_sha256 = p_part.content_sha256)
    OR (p_part.kind <> 'text' AND NOT EXISTS (SELECT 1 FROM platform_private.kb_blobs b
      WHERE b.organization_id = p_log.organization_id AND b.id = p_part.blob_id AND b.state = 'ready'
        AND b.scan_status = 'clean')) THEN
    RETURN 'package_unavailable';
  END IF;
  RETURN NULL;
END
$$;

-- Снять с отправки эту часть (если её ещё никто не взял) и все следующие.
CREATE FUNCTION platform_private.ai_autosend_part_stop(p_organization_id UUID, p_decision_id UUID,
  p_part_index SMALLINT, p_reason TEXT)
RETURNS VOID LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_part platform_private.ai_autosend_parts; v_retired BOOLEAN := FALSE;
BEGIN
  SELECT * INTO v_part FROM platform_private.ai_autosend_parts p
  WHERE p.organization_id = p_organization_id AND p.decision_id = p_decision_id AND p.part_index = p_part_index
  FOR UPDATE;
  IF FOUND AND v_part.status = 'authorized' THEN
    v_retired := platform_private.ai_autosend_retire_work(p_organization_id, p_decision_id, v_part.work_item_id, p_reason);
  END IF;
  UPDATE platform_private.ai_autosend_parts p SET status = 'skipped', reason_code = p_reason,
    finished_at = clock_timestamp()
  WHERE p.organization_id = p_organization_id AND p.decision_id = p_decision_id AND p.part_index >= p_part_index
    AND (p.status = 'pending' OR (p.part_index = p_part_index AND v_retired));
END
$$;

-- Захват (claim) части: тот же порядок, что у ответа, но по состоянию части.
SELECT pg_temp.a549_replace('platform_private.ai_autosend_claim_blocked(uuid,uuid)',
  $old$DECLARE v_row platform_private.ai_autosend_log; v_reason TEXT;$old$,
  $new$DECLARE v_row platform_private.ai_autosend_log; v_reason TEXT; v_part platform_private.ai_autosend_parts;
  v_authorization UUID; v_index SMALLINT;$new$);
SELECT pg_temp.a549_replace('platform_private.ai_autosend_claim_blocked(uuid,uuid)',
  $old$  SELECT l.* INTO v_row FROM platform_private.ai_autosend_log l WHERE l.id = v_row.id;
  IF v_row.status <> 'authorized' THEN
    RETURN TRUE;
  END IF;$old$,
  $new$  SELECT l.* INTO v_row FROM platform_private.ai_autosend_log l WHERE l.id = v_row.id;
  SELECT a.id, a.ai_autosend_part_index INTO v_authorization, v_index
  FROM platform_private.durable_work_items i
  JOIN platform.manual_send_authorizations a ON a.organization_id = i.organization_id AND a.id = i.manual_send_authorization_id
  WHERE i.organization_id = p_organization_id AND i.id = p_work_item_id;
  IF v_index IS NOT NULL THEN
    SELECT * INTO v_part FROM platform_private.ai_autosend_parts p
    WHERE p.organization_id = p_organization_id AND p.decision_id = v_row.id AND p.part_index = v_index FOR UPDATE;
    IF NOT FOUND OR v_part.status <> 'authorized' OR v_row.status <> 'sent' THEN
      RETURN TRUE;
    END IF;
    v_reason := platform_private.ai_autosend_part_check(v_row, v_part, v_authorization);
    IF v_reason IS NULL THEN
      RETURN FALSE;
    END IF;
    PERFORM platform_private.ai_autosend_part_stop(p_organization_id, v_row.id, v_index, v_reason);
    RETURN TRUE;
  END IF;
  IF v_row.status <> 'authorized' THEN
    RETURN TRUE;
  END IF;$new$);

-- ---------------------------------------------------------------------------
-- 3. CRM: очередь частей, авторизация, файл и исход части.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform.ai_autosend_parts_v1(p_organization_id UUID, p_decision_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM platform_private.require_p2g_service();
  RETURN jsonb_build_object('parts', COALESCE((SELECT jsonb_agg(jsonb_build_object('index', p.part_index,
      'kind', p.kind, 'status', p.status) ORDER BY p.part_index)
    FROM platform_private.ai_autosend_parts p
    WHERE p.organization_id = p_organization_id AND p.decision_id = p_decision_id), '[]'::JSONB));
END
$$;

CREATE FUNCTION platform.ai_autosend_part_authorize_v1(p_organization_id UUID, p_decision_id UUID, p_part_index INTEGER,
  p_provider_status TEXT, p_link_origin TEXT, p_request_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_now TIMESTAMPTZ := clock_timestamp(); v_conversation UUID; v_row platform_private.ai_autosend_log;
  v_part platform_private.ai_autosend_parts; v_settings platform_private.ai_autosend_settings; v_reason TEXT;
  v_member RECORD; v_authz platform.manual_send_authorizations; v_item RECORD; v_authz_id UUID; v_text TEXT;
  v_sha TEXT; v_key TEXT; v_enqueue JSONB; v_index SMALLINT;
BEGIN
  PERFORM platform_private.require_p2g_service();
  IF p_organization_id IS NULL OR p_decision_id IS NULL OR p_request_id IS NULL
    OR p_part_index IS NULL OR p_part_index NOT BETWEEN 1 AND 21
    OR p_provider_status IS NULL OR p_provider_status !~ '^[A-Z][A-Z_]{0,39}$'
    OR p_link_origin IS NULL OR p_link_origin !~ '^(https://[a-z0-9][a-z0-9.-]{0,200}|http://localhost)(:[0-9]{1,5})?$' THEN
    RAISE EXCEPTION 'ai_autosend_authorize_invalid' USING ERRCODE = '22023';
  END IF;
  v_index := p_part_index;
  SELECT l.conversation_id INTO v_conversation FROM platform_private.ai_autosend_log l
  WHERE l.organization_id = p_organization_id AND l.id = p_decision_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ai_autosend_decision_unknown' USING ERRCODE = 'P0002';
  END IF;
  PERFORM platform_private.ai_autosend_claim_lock(p_organization_id);
  PERFORM pg_advisory_xact_lock(hashtextextended('ai_autosend:' || v_conversation::TEXT, 275));
  SELECT * INTO v_row FROM platform_private.ai_autosend_log l
  WHERE l.organization_id = p_organization_id AND l.id = p_decision_id FOR UPDATE;
  SELECT * INTO v_part FROM platform_private.ai_autosend_parts p
  WHERE p.organization_id = p_organization_id AND p.decision_id = p_decision_id AND p.part_index = v_index FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('authorized', FALSE, 'reason', 'not_pending', 'decisionId', p_decision_id, 'status', NULL);
  END IF;

  IF v_part.manual_send_authorization_id IS NOT NULL THEN
    SELECT * INTO v_authz FROM platform.manual_send_authorizations a
    WHERE a.organization_id = p_organization_id AND a.id = v_part.manual_send_authorization_id;
    SELECT i.id, i.state, i.attempt_count, i.queue_message_id, i.business_key_sha256 INTO v_item
    FROM platform_private.durable_work_items i
    WHERE i.organization_id = p_organization_id AND i.id = v_part.work_item_id FOR UPDATE;
    IF v_part.status = 'authorized' AND v_item.state = 'queued' AND v_item.attempt_count = 0 THEN
      IF v_now - v_part.authorized_at > INTERVAL '60 seconds' THEN
        v_reason := 'send_expired';
      ELSIF NOT platform_private.ai_autosend_provider_ready(p_organization_id, p_provider_status) THEN
        v_reason := 'provider_down';
      ELSE
        v_reason := platform_private.ai_autosend_part_check(v_row, v_part, v_authz.id);
      END IF;
      IF v_reason IS NOT NULL THEN
        PERFORM platform_private.ai_autosend_part_stop(p_organization_id, p_decision_id, v_index, v_reason);
        RETURN jsonb_build_object('authorized', FALSE, 'reason', v_reason,
          'reasonRu', platform_private.ai_autosend_reason_ru(v_reason), 'decisionId', p_decision_id, 'status', 'skipped');
      END IF;
    ELSIF v_part.status = 'authorized' AND v_item.state = 'succeeded' AND (
      EXISTS (SELECT 1 FROM platform_private.wazzup_send_bindings w
        WHERE w.organization_id = p_organization_id AND w.durable_work_item_id = v_part.work_item_id)
      OR EXISTS (SELECT 1 FROM platform_private.manual_send_provider_bindings b
        WHERE b.organization_id = p_organization_id AND b.durable_work_item_id = v_part.work_item_id)) THEN
      -- Часть уже ушла, а итог не записался (CRM упал между вызовом и записью): отдаём повтор с
      -- work_state = succeeded, CRM записывает «sent» без второй отправки и досылает остаток.
      NULL;
    ELSE
      RETURN jsonb_build_object('authorized', FALSE,
        'reason', CASE WHEN v_part.status = 'skipped' THEN 'not_pending' ELSE 'already_claimed' END,
        'decisionId', p_decision_id, 'status', v_part.status);
    END IF;
    RETURN jsonb_build_object('authorized', TRUE, 'replayed', TRUE, 'ai_autosend_decision_id', v_row.id,
      'organization_id', v_authz.organization_id, 'manual_send_authorization_id', v_authz.id,
      'communication_conversation_id', v_authz.conversation_id, 'source_message_id', v_authz.source_message_id,
      'ai_draft_id', NULL, 'final_text', v_authz.final_text, 'final_text_sha256', v_authz.final_text_sha256,
      'authorized_by_membership_id', v_authz.authorized_by_membership_id, 'state', 'manual_send_authorized',
      'requested_by_membership_id', v_authz.authorized_by_membership_id, 'work_item_id', v_item.id,
      'work_state', v_item.state, 'queue_message_id', v_item.queue_message_id,
      'business_key_sha256', v_item.business_key_sha256, 'waha_readiness', 'ready',
      'waha_readiness_evidence_kind', 'provider_observed', 'waha_readiness_fresh', TRUE,
      'waha_readiness_observed_at', v_part.authorized_at,
      -- Состояние самой части: решение уже `sent`, а повтор части, которую ещё не взяли, должен дойти до отправки.
      'decision_status', v_part.status);
  END IF;
  IF v_part.status <> 'pending' OR v_row.status <> 'sent' THEN
    RETURN jsonb_build_object('authorized', FALSE,
      'reason', CASE WHEN v_part.status <> 'pending' THEN 'not_pending' ELSE 'decision_not_sent' END,
      'decisionId', p_decision_id, 'status', v_part.status);
  END IF;
  -- Части идут строго по порядку: предыдущая должна уйти.
  IF EXISTS (SELECT 1 FROM platform_private.ai_autosend_parts p WHERE p.organization_id = p_organization_id
    AND p.decision_id = p_decision_id AND p.part_index < v_index AND p.status <> 'sent') THEN
    RETURN jsonb_build_object('authorized', FALSE, 'reason', 'previous_part', 'decisionId', p_decision_id,
      'status', v_part.status);
  END IF;
  IF NOT platform_private.ai_autosend_provider_ready(p_organization_id, p_provider_status) THEN
    PERFORM platform_private.ai_autosend_part_stop(p_organization_id, p_decision_id, v_index, 'provider_down');
    PERFORM platform_private.ai_autosend_pause(p_organization_id, 'provider_down', 'service', NULL, NULL,
      'service_role', NULL);
    RETURN jsonb_build_object('authorized', FALSE, 'reason', 'provider_down',
      'reasonRu', platform_private.ai_autosend_reason_ru('provider_down'), 'decisionId', p_decision_id, 'status', 'skipped');
  END IF;
  v_reason := platform_private.ai_autosend_part_check(v_row, v_part, NULL);
  IF v_reason IS NULL THEN
    v_settings := platform_private.ai_autosend_settings_row(v_row.organization_id);
    SELECT m.id, m.profile_id, p.auth_user_id INTO v_member FROM platform.organization_memberships m
    JOIN platform.profiles p ON p.id = m.profile_id
    JOIN platform.organizations o ON o.id = m.organization_id
    WHERE m.organization_id = v_row.organization_id AND m.id = v_settings.responsible_membership_id
      AND m.status = 'active' AND p.status = 'active' AND o.status = 'active'
      AND m."current_role" IS DISTINCT FROM 'student'
      AND platform_private.staff_can_access(m.organization_id, m.id, 'communication.manual.send', 'conversation',
        v_row.conversation_id);
    IF NOT FOUND THEN
      v_reason := 'responsible_unavailable';
    END IF;
  END IF;
  IF v_reason IS NOT NULL THEN
    PERFORM platform_private.ai_autosend_part_stop(p_organization_id, p_decision_id, v_index, v_reason);
    RETURN jsonb_build_object('authorized', FALSE, 'reason', v_reason,
      'reasonRu', platform_private.ai_autosend_reason_ru(v_reason), 'decisionId', p_decision_id, 'status', 'skipped');
  END IF;

  v_text := CASE WHEN v_part.kind = 'link' THEN v_part.body || ': ' || p_link_origin || '/f/' || v_part.link_token
    ELSE v_part.body END;
  -- Та же часть в этот чат уже в пути или с неизвестным итогом (прошлой ночью, сотрудником): второй раз не шлётся.
  IF platform_private.ai_autosend_unresolved_text(v_row.organization_id, v_row.conversation_id, v_row.id, v_text) THEN
    PERFORM platform_private.ai_autosend_part_stop(p_organization_id, p_decision_id, v_index, 'duplicate_of_unresolved');
    RETURN jsonb_build_object('authorized', FALSE, 'reason', 'duplicate_of_unresolved',
      'reasonRu', platform_private.ai_autosend_reason_ru('duplicate_of_unresolved'), 'decisionId', p_decision_id,
      'status', 'skipped');
  END IF;
  v_sha := encode(sha256(convert_to(v_text, 'UTF8')), 'hex');
  v_authz_id := gen_random_uuid();
  PERFORM set_config('evo.ai_autosend_authorize', 'on', TRUE);
  INSERT INTO platform.manual_send_authorizations (id, organization_id, conversation_id, source_message_id, ai_draft_id,
    final_text, final_text_sha256, authorized_by_profile_id, authorized_by_membership_id, reason, request_id, kind,
    ai_autosend_decision_id, ai_autosend_part_index)
  VALUES (v_authz_id, v_row.organization_id, v_row.conversation_id, v_row.client_message_id, NULL, v_text, v_sha,
    v_member.profile_id, v_member.id, 'ai_autosend',
    platform_private.p3c_request_child_id(v_row.id, 'ai-autosend-part-authorize-' || v_index), 'ai_autosend', v_row.id,
    v_index);
  PERFORM set_config('evo.ai_autosend_authorize', '', TRUE);
  v_key := encode(sha256(convert_to(array_to_json(ARRAY['evo-platform-work-v1', 'ai_autosend_part',
    v_row.organization_id::TEXT, v_row.conversation_id::TEXT, v_row.client_message_id::TEXT, v_row.id::TEXT,
    v_index::TEXT])::TEXT, 'UTF8')), 'hex');
  v_enqueue := platform_private.p3c_enqueue_authenticated_work(v_row.organization_id, 'manual_whatsapp_send', NULL,
    v_authz_id, v_key, 1, platform_private.p3c_request_child_id(v_row.id, 'ai-autosend-part-enqueue-' || v_index),
    'enqueue_manual_whatsapp_send', v_member.profile_id, v_member.auth_user_id,
    'Enqueue one autoresponder package part for the exact current inbound cycle');
  UPDATE platform_private.ai_autosend_parts p SET status = 'authorized', manual_send_authorization_id = v_authz_id,
    work_item_id = (v_enqueue ->> 'work_item_id')::UUID, authorized_at = v_now
  WHERE p.decision_id = v_row.id AND p.part_index = v_index;
  INSERT INTO platform.audit_events (organization_id, actor_kind, actor_profile_id, actor_principal, action,
    resource_type, resource_id, before_state, after_state, reason, request_id)
  VALUES (v_row.organization_id, 'service', NULL, 'service_role', 'ai.agent.autosend.authorize',
    'manual_send_authorization', v_authz_id, jsonb_build_object('partStatus', 'pending'),
    jsonb_build_object('decisionId', v_row.id, 'partIndex', v_index, 'kind', v_part.kind,
      'packageId', v_part.package_id, 'workItemId', v_enqueue -> 'work_item_id',
      'authorizedByMembershipId', v_member.id, 'textSha256', v_sha, 'providerStatus', p_provider_status),
    'ИИ-агент: часть пакета авторизована', p_request_id);
  RETURN jsonb_build_object('authorized', TRUE, 'replayed', FALSE, 'ai_autosend_decision_id', v_row.id,
    'organization_id', v_row.organization_id, 'manual_send_authorization_id', v_authz_id,
    'communication_conversation_id', v_row.conversation_id, 'source_message_id', v_row.client_message_id,
    'ai_draft_id', NULL, 'final_text', v_text, 'final_text_sha256', v_sha,
    'authorized_by_membership_id', v_member.id, 'state', 'manual_send_authorized',
    'requested_by_membership_id', v_member.id, 'work_item_id', v_enqueue -> 'work_item_id',
    'work_state', v_enqueue -> 'state', 'queue_message_id', v_enqueue -> 'queue_message_id',
    'business_key_sha256', v_key, 'waha_readiness', 'ready', 'waha_readiness_evidence_kind', 'provider_observed',
    'waha_readiness_fresh', TRUE, 'waha_readiness_observed_at', v_now);
END
$$;

-- Файл части (kind «file») для ссылки Wazzup; у текста и ссылки — NULL: они уходят текстом.
CREATE FUNCTION platform.ai_autosend_part_file_v1(p_organization_id UUID, p_authorization_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_part platform_private.ai_autosend_parts; b platform_private.kb_blobs;
BEGIN
  PERFORM platform_private.require_p2g_service();
  SELECT p.* INTO v_part FROM platform_private.ai_autosend_parts p
  WHERE p.organization_id = p_organization_id AND p.manual_send_authorization_id = p_authorization_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'quick_replies_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_part.kind <> 'file' THEN
    RETURN NULL;
  END IF;
  SELECT * INTO b FROM platform_private.kb_blobs x
  WHERE x.id = v_part.blob_id AND x.organization_id = p_organization_id AND x.state = 'ready' AND x.scan_status = 'clean';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'quick_replies_not_found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('fileName', v_part.file_name, 'mime', v_part.mime_type, 'blob',
    to_jsonb(b) || jsonb_build_object('parts', (SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.part_index), '[]'::JSONB)
      FROM platform_private.kb_blob_parts x WHERE x.blob_id = b.id)));
END
$$;

CREATE FUNCTION platform.ai_autosend_part_record_v1(p_organization_id UUID, p_decision_id UUID, p_part_index INTEGER,
  p_outcome TEXT, p_code TEXT, p_request_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_part platform_private.ai_autosend_parts; v_settings platform_private.ai_autosend_settings; v_pause JSONB;
BEGIN
  PERFORM platform_private.require_p2g_service();
  IF p_organization_id IS NULL OR p_decision_id IS NULL OR p_request_id IS NULL OR p_part_index IS NULL
    OR p_outcome IS NULL OR p_outcome NOT IN ('sent', 'failed', 'unknown')
    OR (p_outcome = 'sent' AND p_code IS NOT NULL)
    OR (p_outcome <> 'sent' AND (p_code IS NULL OR p_code !~ '^[a-z][a-z0-9_]{0,63}$')) THEN
    RAISE EXCEPTION 'ai_autosend_record_invalid' USING ERRCODE = '22023';
  END IF;
  PERFORM platform_private.ai_autosend_claim_lock(p_organization_id);
  SELECT * INTO v_part FROM platform_private.ai_autosend_parts p
  WHERE p.organization_id = p_organization_id AND p.decision_id = p_decision_id AND p.part_index = p_part_index FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ai_autosend_decision_unknown' USING ERRCODE = 'P0002';
  END IF;
  IF v_part.status = p_outcome AND (p_outcome = 'sent' OR v_part.reason_code = p_code) THEN
    RETURN jsonb_build_object('decisionId', p_decision_id, 'partIndex', p_part_index, 'status', v_part.status,
      'replayed', TRUE);
  END IF;
  IF NOT (v_part.status = 'authorized' OR (v_part.status = 'unknown' AND p_outcome = 'sent')) THEN
    RAISE EXCEPTION 'ai_autosend_record_conflict' USING ERRCODE = 'PT409';
  END IF;
  IF p_outcome = 'sent' AND NOT EXISTS (SELECT 1 FROM platform_private.manual_send_provider_bindings b
      WHERE b.organization_id = p_organization_id AND b.durable_work_item_id = v_part.work_item_id)
    AND NOT EXISTS (SELECT 1 FROM platform_private.wazzup_send_bindings w
      WHERE w.organization_id = p_organization_id AND w.durable_work_item_id = v_part.work_item_id) THEN
    RAISE EXCEPTION 'ai_autosend_not_sent' USING ERRCODE = '55000';
  END IF;
  UPDATE platform_private.ai_autosend_parts p SET status = p_outcome, reason_code = p_code, finished_at = clock_timestamp()
  WHERE p.decision_id = p_decision_id AND p.part_index = p_part_index;
  IF p_outcome <> 'sent' THEN
    UPDATE platform_private.ai_autosend_parts p SET status = 'skipped', reason_code = 'previous_part',
      finished_at = clock_timestamp()
    WHERE p.decision_id = p_decision_id AND p.part_index > p_part_index AND p.status = 'pending';
  END IF;
  PERFORM platform_private.ai_autosend_settings_row(p_organization_id);
  UPDATE platform_private.ai_autosend_settings s SET
    send_error_streak = CASE WHEN p_outcome = 'sent' THEN 0 ELSE s.send_error_streak + 1 END,
    updated_at = clock_timestamp()
  WHERE s.organization_id = p_organization_id RETURNING * INTO v_settings;
  IF p_code = 'provider_restricted' THEN
    v_pause := platform_private.ai_autosend_pause(p_organization_id, 'provider_restricted', 'service', NULL, NULL,
      'service_role', NULL);
  ELSIF p_outcome <> 'sent' AND v_settings.send_error_streak >= 3 THEN
    v_pause := platform_private.ai_autosend_pause(p_organization_id, 'send_errors', 'service', NULL, NULL,
      'service_role', NULL);
  END IF;
  INSERT INTO platform.audit_events (organization_id, actor_kind, actor_profile_id, actor_principal, action,
    resource_type, resource_id, before_state, after_state, reason, request_id)
  VALUES (p_organization_id, 'service', NULL, 'service_role', 'ai.agent.autosend.record',
    'manual_send_authorization', v_part.manual_send_authorization_id, jsonb_build_object('partStatus', v_part.status),
    jsonb_build_object('decisionId', p_decision_id, 'partIndex', p_part_index, 'status', p_outcome, 'outcomeCode', p_code,
      'workItemId', v_part.work_item_id, 'sendErrorStreak', v_settings.send_error_streak,
      'pauseCode', v_pause ->> 'pauseCode'),
    'ИИ-агент: исход части пакета записан', p_request_id);
  RETURN jsonb_build_object('decisionId', p_decision_id, 'partIndex', p_part_index, 'status', p_outcome,
    'paused', v_pause IS NOT NULL, 'pauseCode', v_pause ->> 'pauseCode', 'replayed', FALSE);
END
$$;

-- ---------------------------------------------------------------------------
-- 4. Уборка: брошенные части не уходят позже и не держат чат «занятым отправкой».
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.ai_autosend_parts_maintenance()
RETURNS VOID LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_org UUID; r RECORD; v_outcome TEXT; v_code TEXT;
BEGIN
  FOR v_org IN SELECT DISTINCT p.organization_id FROM platform_private.ai_autosend_parts p
    WHERE p.status IN ('pending', 'authorized') ORDER BY 1 LOOP
    PERFORM platform_private.ai_autosend_claim_lock(v_org);
    FOR r IN SELECT p.decision_id, p.part_index, p.work_item_id, p.authorized_at, i.state::TEXT AS work_state,
        i.attempt_count, i.completed_at, i.leased_until,
        EXISTS (SELECT 1 FROM platform_private.wazzup_send_bindings w
          WHERE w.organization_id = v_org AND w.durable_work_item_id = p.work_item_id)
        OR EXISTS (SELECT 1 FROM platform_private.manual_send_provider_bindings b
          WHERE b.organization_id = v_org AND b.durable_work_item_id = p.work_item_id) AS bound
      FROM platform_private.ai_autosend_parts p
      LEFT JOIN platform_private.durable_work_items i ON i.organization_id = p.organization_id AND i.id = p.work_item_id
      WHERE p.organization_id = v_org AND p.status = 'authorized'
      ORDER BY p.authorized_at, p.decision_id, p.part_index LIMIT 500 LOOP
      IF r.work_state = 'queued' AND r.attempt_count = 0 THEN
        IF r.authorized_at < clock_timestamp() - INTERVAL '2 minutes' THEN
          PERFORM platform_private.ai_autosend_part_stop(v_org, r.decision_id, r.part_index, 'send_expired');
        END IF;
        CONTINUE;
      END IF;
      CONTINUE WHEN NOT ((r.work_state IN ('succeeded', 'dead_lettered', 'unknown_manual_review', 'conflict_manual_review')
          AND r.completed_at < clock_timestamp() - INTERVAL '10 minutes')
        OR (r.work_state = 'leased' AND r.leased_until < clock_timestamp() - INTERVAL '10 minutes'));
      v_outcome := CASE WHEN r.work_state = 'succeeded' AND r.bound THEN 'sent'
        WHEN r.work_state = 'dead_lettered' THEN 'failed' ELSE 'unknown' END;
      v_code := CASE v_outcome WHEN 'sent' THEN NULL WHEN 'failed' THEN 'send_failed'
        ELSE CASE WHEN r.work_state = 'leased' THEN 'lease_expired' ELSE 'send_unknown' END END;
      UPDATE platform_private.ai_autosend_parts p SET status = v_outcome, reason_code = v_code,
        finished_at = clock_timestamp()
      WHERE p.decision_id = r.decision_id AND p.part_index = r.part_index AND p.status = 'authorized';
      IF v_outcome <> 'sent' THEN
        UPDATE platform_private.ai_autosend_parts p SET status = 'skipped', reason_code = 'previous_part',
          finished_at = clock_timestamp()
        WHERE p.decision_id = r.decision_id AND p.part_index > r.part_index AND p.status = 'pending';
      END IF;
    END LOOP;
    -- Ответ ушёл, а части так и не начали отправлять (CRM упал): позже они уже не уйдут.
    UPDATE platform_private.ai_autosend_parts p SET status = 'skipped', reason_code = 'send_expired',
      finished_at = clock_timestamp()
    FROM platform_private.ai_autosend_log l
    WHERE p.organization_id = v_org AND p.status = 'pending' AND l.organization_id = p.organization_id
      AND l.id = p.decision_id AND l.status = 'sent' AND l.finished_at < clock_timestamp() - INTERVAL '10 minutes';
  END LOOP;
END
$$;

SELECT pg_temp.a549_replace('platform_ai_agent.maintenance_v1()',
  $old$  DELETE FROM platform_private.ai_autosend_summaries s WHERE s.id IN (SELECT o.id$old$,
  $new$  PERFORM platform_private.ai_autosend_parts_maintenance();
  DELETE FROM platform_private.ai_autosend_summaries s WHERE s.id IN (SELECT o.id$new$);

-- ---------------------------------------------------------------------------
-- 4a. Повтор указателя агента: пока остаток пакета может уйти, снова «send».
-- ---------------------------------------------------------------------------
-- CRM отвечает 503 parts_pending, а агент не повторяет POST: он возвращается к своему указателю и сначала зовёт
-- autosend_context_v1. Для отправленного ответа тот говорил «none», работа закрывалась, и клиент получал часть пакета.
CREATE FUNCTION platform_private.ai_autosend_parts_waiting(p_log platform_private.ai_autosend_log)
RETURNS BOOLEAN LANGUAGE sql VOLATILE SET search_path = '' AS $$
  SELECT COALESCE(clock_timestamp() - p_log.finished_at <= INTERVAL '10 minutes', FALSE)
    AND EXISTS (SELECT 1 FROM platform_private.ai_autosend_parts p
      LEFT JOIN platform_private.durable_work_items i
        ON i.organization_id = p.organization_id AND i.id = p.work_item_id
      WHERE p.organization_id = p_log.organization_id AND p.decision_id = p_log.id
        -- ещё не начатые и разрешённые, но никем не взятые; взятую часть ведёт другой запрос
        AND (p.status = 'pending' OR (p.status = 'authorized' AND i.state = 'queued' AND i.attempt_count = 0)))
$$;
SELECT pg_temp.a549_replace('platform_ai_agent.autosend_context_v1(uuid,text,integer)',
  $old$  IF v_row.status <> 'considering' THEN$old$,
  $new$  IF v_row.status = 'sent' AND platform_private.ai_autosend_parts_waiting(v_row) THEN
    RETURN jsonb_build_object('action', 'send', 'decisionId', v_row.id, 'organizationId', v_row.organization_id,
      'conversationId', v_row.conversation_id, 'status', v_row.status, 'sendAt', v_row.send_at);
  END IF;
  IF v_row.status <> 'considering' THEN$new$);

-- ---------------------------------------------------------------------------
-- 5. Утренняя сводка: отправленные пакеты и ошибки частей.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a549_replace('platform_ai_agent.autosend_summary_due_v1()',
  $old$    INSERT INTO platform_private.ai_autosend_summaries (organization_id, interval_start, interval_end, shadow_night,$old$,
  $new$    SELECT v_counts || jsonb_build_object(
        'packages', count(DISTINCT p.decision_id) FILTER (WHERE p.status = 'sent'),
        'packageErrors', count(*) FILTER (WHERE p.status IN ('failed', 'unknown')))
      INTO v_counts
    FROM platform_private.ai_autosend_parts p
    JOIN platform_private.ai_autosend_log l ON l.organization_id = p.organization_id AND l.id = p.decision_id
    WHERE l.organization_id = v_interval.organization_id AND l.interval_start = v_interval.interval_start;
    INSERT INTO platform_private.ai_autosend_summaries (organization_id, interval_start, interval_end, shadow_night,$new$);

-- ---------------------------------------------------------------------------
-- 6. Причины словами и права.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a549_replace('platform_private.ai_autosend_reason_ru(text)',
  $old$    ELSE 'Пропущено агентом'$old$,
  $new$    WHEN 'client_wrote_again' THEN 'Клиент написал ещё раз'
    ELSE 'Пропущено агентом'$new$);

REVOKE ALL ON FUNCTION
  platform_private.ai_autosend_part_check(platform_private.ai_autosend_log, platform_private.ai_autosend_parts, UUID),
  platform_private.ai_autosend_part_stop(UUID, UUID, SMALLINT, TEXT),
  platform_private.ai_autosend_parts_maintenance(),
  platform_private.ai_autosend_parts_waiting(platform_private.ai_autosend_log),
  platform.ai_autosend_parts_v1(UUID, UUID),
  platform.ai_autosend_part_authorize_v1(UUID, UUID, INTEGER, TEXT, TEXT, UUID),
  platform.ai_autosend_part_file_v1(UUID, UUID),
  platform.ai_autosend_part_record_v1(UUID, UUID, INTEGER, TEXT, TEXT, UUID)
FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;
GRANT EXECUTE ON FUNCTION platform.ai_autosend_parts_v1(UUID, UUID),
  platform.ai_autosend_part_authorize_v1(UUID, UUID, INTEGER, TEXT, TEXT, UUID),
  platform.ai_autosend_part_file_v1(UUID, UUID),
  platform.ai_autosend_part_record_v1(UUID, UUID, INTEGER, TEXT, TEXT, UUID)
  TO service_role;

DO $a549_verify$
BEGIN
  IF (SELECT count(*) FROM platform.manual_send_authorizations WHERE ai_autosend_part_index IS NOT NULL) <> 0 THEN
    RAISE EXCEPTION 'a549_part_authorization_present';
  END IF;
END
$a549_verify$;

COMMIT;
