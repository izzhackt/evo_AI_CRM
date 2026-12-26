-- 467: новые чаты WhatsApp сами становятся лидами и раздаются по очереди; карточка лида знает чаты Wazzup.
-- Владелец 26.12.2026 («ок делай» на это предложение), после переноса продаж из amoCRM.
--  1. Чат, впервые созданный входящим сообщением, получает лид: открытый лид того же клиента привязывается, иначе создаётся
--     новый («Новый», источник «WhatsApp») и достаётся следующему по очереди из sales_lead_rotation. Студентам и неясным
--     номерам лид не заводится. Пустая очередь = раздача выключена. Сбой раздачи не теряет сообщение.
--  2. staff_sales_lead_detail показывает связанный чат Wazzup («Написать» на карточке), а не только чаты прежнего WAHA.
BEGIN;
DO $a467_guard$
BEGIN
  IF to_regclass('platform_private.sales_lead_rotation') IS NOT NULL THEN
    RAISE EXCEPTION 'a467_already_applied';
  END IF;
  IF to_regprocedure('platform_private.wazzup_project_one(uuid,uuid,uuid,uuid,boolean)') IS NULL
    OR to_regprocedure('platform_private.create_or_link_lead(uuid,uuid,uuid,text,text,text,text,text,text,timestamptz,timestamptz,text)') IS NULL
    OR to_regprocedure('platform_private.person_phone_match_keys(text)') IS NULL
    OR to_regprocedure('platform_private.staff_can_receive_assignment(uuid,uuid,text,text,uuid)') IS NULL
    OR to_regprocedure('platform.staff_sales_lead_detail(uuid)') IS NULL
    OR to_regclass('platform_private.wazzup_chat_bindings') IS NULL THEN
    RAISE EXCEPTION 'a467_prerequisite_missing';
  END IF;
END
$a467_guard$;

-- Кто получает новые лиды из WhatsApp по очереди: заполняется один раз после выкладки; пусто — раздача выключена.
CREATE TABLE platform_private.sales_lead_rotation (
  organization_id UUID NOT NULL REFERENCES platform.organizations(id) ON DELETE RESTRICT,
  membership_id UUID NOT NULL,
  position SMALLINT NOT NULL,
  last_assigned_at TIMESTAMPTZ,
  CONSTRAINT sales_lead_rotation_pkey PRIMARY KEY (organization_id, membership_id),
  CONSTRAINT sales_lead_rotation_position_check CHECK (position >= 1),
  CONSTRAINT sales_lead_rotation_membership_fkey FOREIGN KEY (organization_id, membership_id)
    REFERENCES platform.organization_memberships(organization_id, id) ON DELETE RESTRICT
);
ALTER TABLE platform_private.sales_lead_rotation ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.sales_lead_rotation FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE platform_private.sales_lead_rotation FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;

CREATE FUNCTION platform_private.wazzup_auto_lead(p_organization_id UUID, p_conversation_id UUID, p_event_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  bind platform_private.wazzup_chat_bindings%ROWTYPE;
  conv platform.communication_conversations%ROWTYPE;
  v_key TEXT;
  v_lead UUID;
  v_owner UUID;
  v_observed TIMESTAMPTZ;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM platform_private.sales_lead_rotation r WHERE r.organization_id = p_organization_id) THEN
    RETURN;
  END IF;
  SELECT b.* INTO bind FROM platform_private.wazzup_chat_bindings b
  WHERE b.organization_id = p_organization_id AND b.conversation_id = p_conversation_id;
  -- matched_case - это студент; ambiguous ждёт, пока человек скажет, кто это.
  IF NOT FOUND OR bind.identity_state NOT IN ('new_client', 'matched_phone') THEN
    RETURN;
  END IF;
  -- Тот же замок по номеру, что у ручного лида и кнопки в чате (464). Не ждём: занявший замок сам заведёт этого человека.
  FOR v_key IN SELECT value FROM unnest(platform_private.person_phone_match_keys('+' || bind.chat_digits)) value
               WHERE value IS NOT NULL ORDER BY value LOOP
    IF NOT pg_try_advisory_xact_lock(hashtextextended('manual-lead-contact:' || p_organization_id::TEXT || ':' || v_key, 0)) THEN
      RETURN;
    END IF;
  END LOOP;
  SELECT c.* INTO conv FROM platform.communication_conversations c
  WHERE c.organization_id = p_organization_id AND c.id = p_conversation_id FOR UPDATE;
  IF conv.canonical_lead_id IS NOT NULL OR conv.canonical_client_id IS NULL OR conv.queue <> 'sales' THEN
    RETURN;
  END IF;
  -- Студент (открытое дело или уже проданный лид) - не новое обращение.
  IF EXISTS (SELECT 1 FROM platform.student_cases s WHERE s.organization_id = p_organization_id
               AND s.canonical_client_id = conv.canonical_client_id AND s.state <> 'closed')
    OR EXISTS (SELECT 1 FROM platform.leads l WHERE l.organization_id = p_organization_id
               AND l.client_id = conv.canonical_client_id AND l.lifecycle_state = 'converted') THEN
    RETURN;
  END IF;
  SELECT l.id INTO v_lead FROM platform.leads l
  WHERE l.organization_id = p_organization_id AND l.client_id = conv.canonical_client_id AND l.lifecycle_state = 'open'
  ORDER BY l.updated_at DESC, l.id LIMIT 1;
  IF v_lead IS NULL THEN
    -- Следующий по очереди: давно не получавший. Занятый параллельным чатом пропускается, а не получает второй.
    SELECT r.membership_id INTO v_owner FROM platform_private.sales_lead_rotation r
    JOIN platform.organization_memberships m ON m.organization_id = r.organization_id AND m.id = r.membership_id
    JOIN platform.profiles p ON p.id = m.profile_id
    WHERE r.organization_id = p_organization_id AND m.status = 'active' AND p.status = 'active'
      AND platform_private.is_eligible_staff_responsibility(p_organization_id, r.membership_id, 'sales')
      AND platform_private.staff_can_receive_assignment(p_organization_id, r.membership_id, 'lead.sales.workflow.manage', 'lead', NULL)
    ORDER BY r.last_assigned_at NULLS FIRST, r.position
    LIMIT 1 FOR UPDATE OF r SKIP LOCKED;
    IF v_owner IS NULL THEN
      RETURN;
    END IF;
    SELECT e.provider_occurred_at INTO v_observed FROM platform_private.provider_webhook_events e
    WHERE e.organization_id = p_organization_id AND e.id = p_event_id;
    v_lead := platform_private.create_or_link_lead(p_organization_id, conv.canonical_client_id, v_owner, 'new', 'whatsapp',
      'wazzup', 'direct_chat_lead', 'wazzup:' || bind.channel_id::TEXT || ':' || bind.chat_digits, 'webhook_verified',
      COALESCE(v_observed, statement_timestamp()), NULL, 'wazzup-event:' || p_event_id::TEXT);
    UPDATE platform_private.sales_lead_rotation r SET last_assigned_at = clock_timestamp()
    WHERE r.organization_id = p_organization_id AND r.membership_id = v_owner;
  END IF;
  UPDATE platform.communication_conversations c SET canonical_lead_id = v_lead
  WHERE c.organization_id = p_organization_id AND c.id = p_conversation_id;
  INSERT INTO platform.audit_events(organization_id, actor_kind, actor_principal, action, resource_type, resource_id,
    after_state, reason, request_id)
  VALUES (p_organization_id, 'service', 'service:wazzup-auto-lead', 'conversation.lead.auto', 'lead', v_lead,
    jsonb_build_object('lead_id', v_lead, 'conversation_id', p_conversation_id, 'owner_membership_id', v_owner,
      'status', CASE WHEN v_owner IS NULL THEN 'linked' ELSE 'created' END),
    'New WhatsApp chat given a lead', gen_random_uuid());
END $$;
REVOKE ALL ON FUNCTION platform_private.wazzup_auto_lead(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;

-- Как прежде (325), плюс лид для чата, созданного этим событием.
CREATE OR REPLACE FUNCTION platform_private.wazzup_project_one(p_organization_id uuid, p_event_id uuid, p_owner uuid, p_request_id uuid, p_background boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_state TEXT; v_message TEXT; v_code TEXT; v_recorded BOOLEAN := TRUE; v_result JSONB;
BEGIN
  BEGIN
    v_result := platform_private.wazzup_project_core(p_organization_id, p_event_id, p_owner, p_request_id, p_background);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
  END;
  IF v_state IS NULL THEN
    -- Сбой раздачи не должен стоить сообщения: без лида останется только этот чат.
    IF (v_result ->> 'conversationCreated')::BOOLEAN THEN
      BEGIN
        PERFORM platform_private.wazzup_auto_lead(p_organization_id, (v_result ->> 'conversationId')::UUID, p_event_id);
      EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'wazzup_auto_lead_failed sqlstate=%', SQLSTATE;
      END;
    END IF;
    RETURN v_result;
  END IF;
  IF v_message = 'wazzup_chat_busy' THEN
    RETURN jsonb_build_object('outcome', 'busy', 'code', 'chat_busy', 'newInbound', FALSE);
  END IF;
  v_code := CASE WHEN v_message ~ '^wazzup_[a-z_]{1,50}$' THEN v_message ELSE v_state END;
  BEGIN
    PERFORM platform_private.wazzup_projection_fail(p_organization_id, p_event_id, v_code);
  EXCEPTION WHEN OTHERS THEN
    v_recorded := FALSE;
  END;
  RETURN jsonb_build_object('outcome', 'failed', 'code', v_code, 'newInbound', FALSE)
    || CASE WHEN v_recorded THEN '{}'::JSONB ELSE jsonb_build_object('recorded', FALSE) END;
END
$function$;

CREATE OR REPLACE FUNCTION platform.staff_sales_lead_detail(p_lead_id uuid)
 RETURNS TABLE(organization_id uuid, lead_id uuid, client_id uuid, client_display_name text, client_email text, client_phone text, current_owner_membership_id uuid, current_owner_display_name text, stage_key text, source_key text, lifecycle_state platform.lead_lifecycle_state, next_action_text text, next_action_due_date date, workflow_version bigint, is_connected boolean, open_duplicate_candidate_count bigint, linked_student_case_count bigint, linked_conversation_count bigint, created_at timestamp with time zone, updated_at timestamp with time zone, external_identifiers jsonb, provenance jsonb, linked_student_cases jsonb, linked_conversations jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  actor RECORD;
BEGIN
  SELECT authority.*
  INTO actor
  FROM platform.current_actor_authority() AS authority
  WHERE platform_private.staff_can_access(authority.organization_id,authority.membership_id,
      'lead.read','lead',p_lead_id);

  IF NOT FOUND THEN
    RAISE EXCEPTION 'sales_workflow_forbidden'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    lead.organization_id,
    lead.id,
    client.id,
    client.display_name,
    client.email,
    client.phone,
    lead.current_owner_membership_id,
    owner_profile.display_name,
    lead.stage_key,
    lead.source_key,
    lead.lifecycle_state,
    lead.next_action_text,
    lead.next_action_due_date,
    lead.workflow_version,
    EXISTS (
      SELECT 1
      FROM platform.communication_conversations AS direct_conversation
      WHERE direct_conversation.organization_id = lead.organization_id
        AND direct_conversation.canonical_lead_id = lead.id
    ),
    CASE
      WHEN client.id IS NULL THEN 0::BIGINT
      ELSE (
        SELECT pg_catalog.count(*)
        FROM platform_private.client_duplicate_candidates AS candidate
        WHERE candidate.organization_id = lead.organization_id
          AND candidate.status = 'open'
          AND client.id IN (
            candidate.left_client_id,
            candidate.right_client_id
          )
      )
    END,
    (
      SELECT pg_catalog.count(*)
      FROM platform.student_cases AS student_case
      WHERE student_case.organization_id = lead.organization_id
        AND (
          student_case.canonical_lead_id = lead.id
          OR (
            lead.client_id IS NOT NULL
            AND student_case.canonical_client_id = lead.client_id
          )
        )
        AND private.platform_can_read_student_case(
          student_case.organization_id,
          student_case.id
        )
    ),
    (
      SELECT pg_catalog.count(*)
      FROM platform.communication_conversations AS conversation
      WHERE conversation.organization_id = lead.organization_id
        AND conversation.canonical_lead_id = lead.id
        AND conversation.sales_authority_source = 'platform_intake'
        AND conversation.queue = 'sales'
        AND conversation.canonical_client_id = lead.client_id
        AND (EXISTS (
          SELECT 1
          FROM platform_private.waha_direct_chat_bindings AS binding
          JOIN platform_private.provider_webhook_events AS source_event
            ON source_event.organization_id = binding.organization_id
           AND source_event.id = binding.source_webhook_event_id
          WHERE binding.organization_id = conversation.organization_id
            AND binding.conversation_id = conversation.id
            AND binding.waha_session_name = conversation.waha_session_name
            AND source_event.provider = 'waha'
            AND (source_event.verification_status = 'verified'
            AND source_event.event_type IN ('message', 'message.any')
            AND source_event.raw_payload -> 'payload' -> 'fromMe'
              = 'false'::JSONB
            AND pg_catalog.lower(
              COALESCE(
                pg_catalog.btrim(
                  source_event.raw_payload -> 'payload' ->> 'source'
                ),
                ''
              )
            ) <> 'api' OR platform_private.waha_history_binding_source_ok(source_event.organization_id, source_event.id))
        ) OR EXISTS (
          SELECT 1
          FROM platform_private.wazzup_chat_bindings AS wazzup
          WHERE wazzup.organization_id = conversation.organization_id
            AND wazzup.conversation_id = conversation.id
            AND wazzup.channel_id = conversation.wazzup_channel_id
        ))
        AND private.platform_can_read_canonical_lead(
          lead.organization_id,
          lead.id
        )
        AND private.platform_can_read_communication_full(
          conversation.organization_id,
          conversation.id
        )
    ),
    lead.created_at,
    lead.updated_at,
    COALESCE(safe_context.external_identifiers, '[]'::JSONB),
    COALESCE(safe_context.provenance, '[]'::JSONB),
    COALESCE(safe_context.linked_student_cases, '[]'::JSONB),
    COALESCE((
      SELECT pg_catalog.jsonb_agg(
        conversation_projection.item
        ORDER BY conversation_projection.updated_at DESC,
          conversation_projection.id DESC
      )
      FROM (
        SELECT
          conversation.id,
          conversation.updated_at,
          pg_catalog.jsonb_build_object(
            'conversation_id', conversation.id,
            'subject', conversation.subject,
            'queue', conversation.queue,
            'status', conversation.status,
            'updated_at', conversation.updated_at
          ) AS item
        FROM platform.communication_conversations AS conversation
        WHERE conversation.organization_id = lead.organization_id
          AND conversation.canonical_lead_id = lead.id
          AND conversation.sales_authority_source = 'platform_intake'
          AND conversation.queue = 'sales'
          AND conversation.canonical_client_id = lead.client_id
          AND (EXISTS (
            SELECT 1
            FROM platform_private.waha_direct_chat_bindings AS binding
            JOIN platform_private.provider_webhook_events AS source_event
              ON source_event.organization_id = binding.organization_id
             AND source_event.id = binding.source_webhook_event_id
            WHERE binding.organization_id = conversation.organization_id
              AND binding.conversation_id = conversation.id
              AND binding.waha_session_name = conversation.waha_session_name
              AND source_event.provider = 'waha'
              AND (source_event.verification_status = 'verified'
              AND source_event.event_type IN ('message', 'message.any')
              AND source_event.raw_payload -> 'payload' -> 'fromMe'
                = 'false'::JSONB
              AND pg_catalog.lower(
                COALESCE(
                  pg_catalog.btrim(
                    source_event.raw_payload -> 'payload' ->> 'source'
                  ),
                  ''
                )
              ) <> 'api' OR platform_private.waha_history_binding_source_ok(source_event.organization_id, source_event.id))
          ) OR EXISTS (
            SELECT 1
            FROM platform_private.wazzup_chat_bindings AS wazzup
            WHERE wazzup.organization_id = conversation.organization_id
              AND wazzup.conversation_id = conversation.id
              AND wazzup.channel_id = conversation.wazzup_channel_id
          ))
          AND private.platform_can_read_canonical_lead(
            lead.organization_id,
            lead.id
          )
          AND private.platform_can_read_communication_full(
            conversation.organization_id,
            conversation.id
          )
        ORDER BY conversation.updated_at DESC, conversation.id DESC
        LIMIT 25
      ) AS conversation_projection
    ), '[]'::JSONB)
  FROM platform.leads AS lead
  LEFT JOIN platform.clients AS client
    ON client.organization_id = lead.organization_id
    AND client.id = lead.client_id
  LEFT JOIN platform.organization_memberships AS owner_membership
    ON owner_membership.organization_id = lead.organization_id
    AND owner_membership.id = lead.current_owner_membership_id
  LEFT JOIN platform.profiles AS owner_profile
    ON owner_profile.id = owner_membership.profile_id
  LEFT JOIN LATERAL (
    SELECT
      detail.external_identifiers,
      detail.provenance,
      detail.linked_student_cases
    FROM platform.staff_canonical_lead_detail(lead.id) AS detail
    LIMIT 1
  ) AS safe_context ON TRUE
  WHERE lead.organization_id = actor.organization_id
    AND lead.id = p_lead_id
    AND lead.lifecycle_state = 'open'
    AND platform_private.staff_can_access(lead.organization_id,actor.membership_id,
      'lead.read','lead',lead.id)
  LIMIT 1;
END
$function$;

COMMIT;
