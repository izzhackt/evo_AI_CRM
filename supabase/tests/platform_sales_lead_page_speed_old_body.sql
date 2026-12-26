-- private.staff_sales_lead_page as it stood on production before migration 477 (prosrc md5 a3e8e5967c24735cc63b009d0d278386,
-- pinned by the suite). Only the name differs. Included by platform_sales_lead_page_speed.sql; rolled back with it.
CREATE FUNCTION private.s477_old_sales_lead_page(p_limit integer, p_cursor_updated_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_cursor_id uuid DEFAULT NULL::uuid, p_connection_filter text DEFAULT 'all'::text, p_stage_filter text DEFAULT NULL::text, p_assignment_filter text DEFAULT 'all'::text, p_owner_membership_id uuid DEFAULT NULL::uuid, p_due_filter text DEFAULT 'all'::text, p_query text DEFAULT NULL::text)
 RETURNS TABLE(sort_at timestamp with time zone, organization_id uuid, lead_id uuid, client_id uuid, client_display_name text, client_email text, client_phone text, current_owner_membership_id uuid, current_owner_display_name text, stage_key text, source_key text, lifecycle_state platform.lead_lifecycle_state, next_action_text text, next_action_due_date date, workflow_version bigint, is_connected boolean, open_duplicate_candidate_count bigint, linked_student_case_count bigint, linked_conversation_count bigint, created_at timestamp with time zone, updated_at timestamp with time zone, stage_entered_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  actor RECORD;
  normalized_connection_filter TEXT;
  normalized_stage_filter TEXT;
  normalized_assignment_filter TEXT;
  normalized_due_filter TEXT;
  normalized_query TEXT;
  bishkek_today DATE;
  inconsistent_request_id UUID;
BEGIN
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 4001 THEN
    RAISE EXCEPTION 'sales_workflow_invalid_limit'
      USING ERRCODE = '22023';
  END IF;

  IF (p_cursor_updated_at IS NULL) <> (p_cursor_id IS NULL) THEN
    RAISE EXCEPTION 'sales_workflow_incomplete_cursor'
      USING ERRCODE = '22023';
  END IF;

  IF p_query IS NOT NULL AND pg_catalog.length(pg_catalog.btrim(p_query)) > 200
  THEN
    RAISE EXCEPTION 'sales_workflow_query_too_long'
      USING ERRCODE = '22023';
  END IF;

  normalized_connection_filter := COALESCE(
    NULLIF(pg_catalog.lower(pg_catalog.btrim(p_connection_filter)), ''),
    'all'
  );
  normalized_stage_filter := COALESCE(
    NULLIF(pg_catalog.btrim(p_stage_filter), ''),
    'all'
  );
  normalized_assignment_filter := COALESCE(
    NULLIF(pg_catalog.lower(pg_catalog.btrim(p_assignment_filter)), ''),
    'all'
  );
  normalized_due_filter := COALESCE(
    NULLIF(pg_catalog.lower(pg_catalog.btrim(p_due_filter)), ''),
    'all'
  );
  normalized_query := NULLIF(
    pg_catalog.lower(pg_catalog.btrim(p_query)),
    ''
  );

  IF normalized_connection_filter NOT IN (
    'all', 'connected', 'unconnected'
  ) THEN
    RAISE EXCEPTION 'sales_workflow_invalid_connection_filter'
      USING ERRCODE = '22023';
  END IF;

  IF normalized_stage_filter <> 'all'
    AND normalized_stage_filter NOT IN (
      'new', 'no_answer', 'qualified', 'region', 'meeting_scheduled', 'meeting_completed', 'meeting_no_show', 'potential', 'partnership'
    )
  THEN
    RAISE EXCEPTION 'sales_workflow_invalid_stage_filter'
      USING ERRCODE = '22023';
  END IF;

  IF normalized_assignment_filter NOT IN ('all', 'mine', 'unassigned') THEN
    RAISE EXCEPTION 'sales_workflow_invalid_assignment_filter'
      USING ERRCODE = '22023';
  END IF;

  IF normalized_due_filter NOT IN (
    'all', 'scheduled', 'unscheduled', 'due_today', 'overdue'
  ) THEN
    RAISE EXCEPTION 'sales_workflow_invalid_due_filter'
      USING ERRCODE = '22023';
  END IF;

  SELECT authority.*
  INTO actor
  FROM platform.current_actor_authority() AS authority
  WHERE platform_private.staff_has_permission(authority.organization_id,authority.membership_id,'lead.read');

  IF NOT FOUND THEN
    RAISE EXCEPTION 'sales_workflow_forbidden'
      USING ERRCODE = '42501';
  END IF;

  IF p_owner_membership_id IS NOT NULL
    AND (
      NOT platform_private.is_eligible_sales_owner(
        actor.organization_id,
        p_owner_membership_id
      )
    )
  THEN
    RAISE EXCEPTION 'sales_workflow_invalid_owner_filter'
      USING ERRCODE = '22023';
  END IF;

  -- The current-stage timestamp is allowed to depend on the U4 receipt/audit
  -- ledger only after the complete caller-visible ledger has passed the exact
  -- migration-111 integrity contract. A damaged pair must fail the queue
  -- closed instead of silently changing a lead's apparent stage age. A lead
  -- with no receipt is valid only as the version-1 creation baseline or as
  -- migration 086's exact audited vocabulary normalization to version 2.
  WITH actor_visible_leads AS MATERIALIZED (
    SELECT v.id FROM platform_private.staff_visible_ids_v1(actor.organization_id, actor.membership_id, 'lead.read', 'lead') AS v(id)
  ),
  visible_lead_scope AS MATERIALIZED (
    SELECT lead.organization_id, lead.id AS lead_id
    FROM platform.leads AS lead
    WHERE lead.organization_id = actor.organization_id
      AND lead.lifecycle_state = 'open'
      AND lead.id IN (SELECT visible_lead.id FROM actor_visible_leads AS visible_lead)
  ),
  receipt_mismatches AS (
    SELECT receipt.request_id
    FROM visible_lead_scope AS scope
    JOIN platform_private.sales_lead_workflow_receipts AS receipt
      ON receipt.organization_id = scope.organization_id
     AND receipt.lead_id = scope.lead_id
    LEFT JOIN platform.audit_events AS audit_event
      ON audit_event.request_id = receipt.request_id
    LEFT JOIN platform.profiles AS actor_profile
      ON actor_profile.id = receipt.actor_profile_id
    LEFT JOIN platform.organization_memberships AS actor_membership
      ON actor_membership.organization_id = receipt.organization_id
     AND actor_membership.id = receipt.actor_membership_id
     AND actor_membership.profile_id = receipt.actor_profile_id
    WHERE audit_event.id IS NULL
      OR actor_profile.id IS NULL
      OR actor_membership.id IS NULL
      OR audit_event.organization_id IS DISTINCT FROM
        receipt.organization_id
      OR audit_event.request_id IS DISTINCT FROM receipt.request_id
      OR audit_event.resource_type IS DISTINCT FROM 'lead'
      OR audit_event.resource_id IS DISTINCT FROM receipt.lead_id
      OR audit_event.actor_kind IS DISTINCT FROM 'user'
      OR audit_event.actor_profile_id IS DISTINCT FROM
        receipt.actor_profile_id
      OR audit_event.actor_membership_id IS DISTINCT FROM
        receipt.actor_membership_id
      OR audit_event.actor_principal IS DISTINCT FROM
        'auth:' || actor_profile.auth_user_id::TEXT
      OR audit_event.action IS DISTINCT FROM
        'lead.sales.workflow.changed'
      OR audit_event.created_at IS DISTINCT FROM receipt.created_at
      OR audit_event.resulting_version IS DISTINCT FROM
        receipt.resulting_workflow_version
      OR receipt.resulting_workflow_version IS DISTINCT FROM
        receipt.expected_workflow_version + 1
      OR audit_event.reason IS DISTINCT FROM COALESCE(
        receipt.requested_reason,
        'sales_workflow_update'
      )
      OR audit_event.before_state IS NULL
      OR audit_event.before_state ->> 'stage_key' IS NULL
      OR NOT (
        audit_event.before_state @> pg_catalog.jsonb_build_object(
          'workflow_version', receipt.expected_workflow_version
        )
      )
      OR NOT (
        audit_event.after_state @> pg_catalog.jsonb_build_object(
          'stage_key', receipt.desired_stage_key,
          'current_owner_membership_id',
            receipt.desired_owner_membership_id,
          'next_action_text', receipt.desired_next_action_text,
          'next_action_due_date', receipt.desired_next_action_due_date,
          'workflow_version', receipt.resulting_workflow_version
        )
      )
      OR NOT (
        receipt.result @> pg_catalog.jsonb_build_object(
          'request_id', receipt.request_id,
          'organization_id', receipt.organization_id,
          'lead_id', receipt.lead_id,
          'stage_key', receipt.desired_stage_key,
          'current_owner_membership_id',
            receipt.desired_owner_membership_id,
          'next_action_text', receipt.desired_next_action_text,
          'next_action_due_date', receipt.desired_next_action_due_date,
          'workflow_version', receipt.resulting_workflow_version
        )
      )
      OR CASE
        WHEN pg_catalog.jsonb_typeof(receipt.result -> 'changed_at')
          IS DISTINCT FROM 'string'
        THEN TRUE
        WHEN NOT pg_catalog.pg_input_is_valid(
          receipt.result ->> 'changed_at',
          'timestamp with time zone'
        )
        THEN TRUE
        ELSE (receipt.result ->> 'changed_at')::TIMESTAMPTZ
          IS DISTINCT FROM receipt.created_at
      END
  ),
  audit_without_receipts AS (
    SELECT audit_event.request_id
    FROM visible_lead_scope AS scope
    JOIN platform.audit_events AS audit_event
      ON audit_event.organization_id = scope.organization_id
     AND audit_event.resource_type = 'lead'
     AND audit_event.resource_id = scope.lead_id
     AND audit_event.action = 'lead.sales.workflow.changed'
    LEFT JOIN platform_private.sales_lead_workflow_receipts AS receipt
      ON receipt.request_id = audit_event.request_id
    WHERE receipt.request_id IS NULL
      OR receipt.organization_id IS DISTINCT FROM
        audit_event.organization_id
      OR receipt.lead_id IS DISTINCT FROM audit_event.resource_id
  ),
  normalization_events AS (
    SELECT
      scope.organization_id,
      scope.lead_id,
      (
        audit_event.actor_kind = 'system'
        AND audit_event.actor_profile_id IS NULL
        AND audit_event.actor_membership_id IS NULL
        AND audit_event.actor_principal =
          'migration:086_platform_sales_workflow'
        AND audit_event.before_state IS NOT DISTINCT FROM
          pg_catalog.jsonb_build_object(
            'stage_key', 'new_inbound',
            'workflow_version', 1
          )
        AND audit_event.after_state IS NOT DISTINCT FROM
          pg_catalog.jsonb_build_object(
            'stage_key', 'new',
            'workflow_version', 2
          )
        AND audit_event.reason =
          'U4 normalizes the sole U3 legacy Sales stage'
        AND audit_event.resulting_version = 2
      ) AS is_exact
    FROM visible_lead_scope AS scope
    JOIN platform.audit_events AS audit_event
      ON audit_event.organization_id = scope.organization_id
     AND audit_event.resource_type = 'lead'
     AND audit_event.resource_id = scope.lead_id
     AND audit_event.action = 'lead.sales.stage.normalized'
  ),
  legacy_normalization_evidence AS (
    SELECT
      normalization.organization_id,
      normalization.lead_id,
      pg_catalog.count(*) AS event_count,
      pg_catalog.count(*) FILTER (
        WHERE normalization.is_exact
      ) AS exact_event_count
    FROM normalization_events AS normalization
    GROUP BY normalization.organization_id, normalization.lead_id
  ),
  current_state_mismatches AS (
    SELECT COALESCE(latest_receipt.request_id, lead.id) AS request_id
    FROM visible_lead_scope AS scope
    JOIN platform.leads AS lead
      ON lead.organization_id = scope.organization_id
     AND lead.id = scope.lead_id
    LEFT JOIN LATERAL (
      SELECT receipt.*
      FROM platform_private.sales_lead_workflow_receipts AS receipt
      WHERE receipt.organization_id = scope.organization_id
        AND receipt.lead_id = scope.lead_id
      ORDER BY
        receipt.resulting_workflow_version DESC,
        receipt.request_id DESC
      LIMIT 1
    ) AS latest_receipt ON TRUE
    LEFT JOIN legacy_normalization_evidence AS normalization
      ON normalization.organization_id = scope.organization_id
     AND normalization.lead_id = scope.lead_id
    WHERE (
        latest_receipt.request_id IS NULL
        AND NOT (
          (
            lead.workflow_version = 1
            AND lead.next_action_text IS NULL
            AND lead.next_action_due_date IS NULL
            AND normalization.lead_id IS NULL
          )
          OR (
            lead.workflow_version = 2
            AND lead.stage_key = 'new'
            AND lead.next_action_text IS NULL
            AND lead.next_action_due_date IS NULL
            AND COALESCE(normalization.event_count, 0) = 1
            AND COALESCE(normalization.exact_event_count, 0) = 1
          )
        )
      )
      OR (
        latest_receipt.request_id IS NOT NULL
        AND (
          latest_receipt.resulting_workflow_version IS DISTINCT FROM
            lead.workflow_version
          OR latest_receipt.desired_stage_key IS DISTINCT FROM lead.stage_key
          OR latest_receipt.desired_owner_membership_id IS DISTINCT FROM
            lead.current_owner_membership_id
          OR latest_receipt.desired_next_action_text IS DISTINCT FROM
            lead.next_action_text
          OR latest_receipt.desired_next_action_due_date IS DISTINCT FROM
            lead.next_action_due_date
        )
      )
  ),
  inconsistencies AS (
    SELECT mismatch.request_id
    FROM receipt_mismatches AS mismatch
    UNION ALL
    SELECT missing.request_id
    FROM audit_without_receipts AS missing
    UNION ALL
    SELECT current_state.request_id
    FROM current_state_mismatches AS current_state
  )
  SELECT inconsistency.request_id
  INTO inconsistent_request_id
  FROM inconsistencies AS inconsistency
  ORDER BY inconsistency.request_id
  LIMIT 1;

  IF inconsistent_request_id IS NOT NULL THEN
    RAISE EXCEPTION 'sales_stage_entry_evidence_inconsistent'
      USING ERRCODE = '23514';
  END IF;

  bishkek_today := pg_catalog.timezone(
    'Asia/Bishkek',
    pg_catalog.statement_timestamp()
  )::DATE;

  RETURN QUERY
  WITH actor_visible_leads AS MATERIALIZED (
    SELECT v.id FROM platform_private.staff_visible_ids_v1(actor.organization_id, actor.membership_id, 'lead.read', 'lead') AS v(id)
  ),
  actor_visible_conversations AS MATERIALIZED (
    SELECT v.id
    FROM platform_private.staff_visible_ids_for_actor_v1(
      actor.organization_id, 'communication.read.full', 'conversation') AS v(id)
  ),
  actor_readable_cases AS MATERIALIZED (
    SELECT v.id
    FROM platform_private.staff_readable_case_ids_for_actor_v1(actor.organization_id) AS v(id)
  ),
  visible AS MATERIALIZED (
    SELECT
      lead.updated_at AS sort_at,
      lead.organization_id,
      lead.id AS lead_id,
      client.id AS client_id,
      client.display_name AS client_display_name,
      client.email AS client_email,
      client.phone AS client_phone,
      lead.current_owner_membership_id,
      owner_profile.display_name AS current_owner_display_name,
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
          AND direct_conversation.sales_authority_source = 'platform_intake'
          AND direct_conversation.queue = 'sales'
          AND direct_conversation.canonical_client_id = lead.client_id
          AND EXISTS (
            SELECT 1
            FROM platform_private.waha_direct_chat_bindings AS binding
            JOIN platform_private.provider_webhook_events AS source_event
              ON source_event.organization_id = binding.organization_id
             AND source_event.id = binding.source_webhook_event_id
            WHERE binding.organization_id = direct_conversation.organization_id
              AND binding.conversation_id = direct_conversation.id
              AND binding.waha_session_name = direct_conversation.waha_session_name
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
          )
          AND lead.id IN (SELECT visible_lead.id FROM actor_visible_leads AS visible_lead)
          AND direct_conversation.id IN (SELECT visible_conversation.id FROM actor_visible_conversations AS visible_conversation)
      ) AS is_connected,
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
      END AS open_duplicate_candidate_count,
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
          AND student_case.id IN (SELECT readable_case.id FROM actor_readable_cases AS readable_case)
      ) AS linked_student_case_count,
      (
        SELECT pg_catalog.count(*)
        FROM platform.communication_conversations AS conversation
        WHERE conversation.organization_id = lead.organization_id
          AND conversation.canonical_lead_id = lead.id
          AND conversation.sales_authority_source = 'platform_intake'
          AND conversation.queue = 'sales'
          AND conversation.canonical_client_id = lead.client_id
          AND EXISTS (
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
          )
          AND lead.id IN (SELECT visible_lead.id FROM actor_visible_leads AS visible_lead)
          AND conversation.id IN (SELECT visible_conversation.id FROM actor_visible_conversations AS visible_conversation)
      ) AS linked_conversation_count,
      lead.created_at,
      lead.updated_at,
      -- The last proven entry into the lead's CURRENT stage is selected by
      -- authoritative workflow version, not mutable lead.updated_at or event
      -- wall-clock order. Owner/action-only commands cannot reset it; a lead
      -- with no U4 business transition uses its immutable creation timestamp;
      -- migration 086's audited vocabulary normalization remains that baseline.
      COALESCE((
        SELECT receipt.created_at
        FROM platform_private.sales_lead_workflow_receipts AS receipt
        JOIN platform.audit_events AS audit_event
          ON audit_event.request_id = receipt.request_id
        WHERE receipt.organization_id = lead.organization_id
          AND receipt.lead_id = lead.id
          AND receipt.desired_stage_key = lead.stage_key
          AND audit_event.organization_id = receipt.organization_id
          AND audit_event.resource_type = 'lead'
          AND audit_event.resource_id = receipt.lead_id
          AND audit_event.action = 'lead.sales.workflow.changed'
          AND audit_event.before_state ->> 'stage_key'
            <> audit_event.after_state ->> 'stage_key'
          AND audit_event.after_state ->> 'stage_key' = lead.stage_key
        ORDER BY
          receipt.resulting_workflow_version DESC,
          receipt.request_id DESC
        LIMIT 1
      ), lead.created_at) AS stage_entered_at
    FROM platform.leads AS lead
    LEFT JOIN platform.clients AS client
      ON client.organization_id = lead.organization_id
      AND client.id = lead.client_id
    LEFT JOIN platform.organization_memberships AS owner_membership
      ON owner_membership.organization_id = lead.organization_id
      AND owner_membership.id = lead.current_owner_membership_id
    LEFT JOIN platform.profiles AS owner_profile
      ON owner_profile.id = owner_membership.profile_id
    WHERE lead.organization_id = actor.organization_id
      AND lead.lifecycle_state = 'open'
      AND lead.id IN (SELECT visible_lead.id FROM actor_visible_leads AS visible_lead)
      AND (
        normalized_stage_filter = 'all'
        OR lead.stage_key = normalized_stage_filter
      )
      AND (
        normalized_assignment_filter = 'all'
        OR (
          normalized_assignment_filter = 'mine'
          AND lead.current_owner_membership_id = actor.membership_id
        )
        OR (
          normalized_assignment_filter = 'unassigned'
          AND lead.current_owner_membership_id IS NULL
        )
      )
      AND (
        p_owner_membership_id IS NULL
        OR lead.current_owner_membership_id = p_owner_membership_id
      )
      AND (
        normalized_due_filter = 'all'
        OR (
          normalized_due_filter = 'scheduled'
          AND lead.next_action_due_date IS NOT NULL
        )
        OR (
          normalized_due_filter = 'unscheduled'
          AND lead.next_action_due_date IS NULL
        )
        OR (
          normalized_due_filter = 'due_today'
          AND lead.next_action_due_date = bishkek_today
        )
        OR (
          normalized_due_filter = 'overdue'
          AND lead.next_action_due_date < bishkek_today
        )
      )
      AND (
        normalized_query IS NULL
        OR pg_catalog.strpos(
          pg_catalog.lower(
            pg_catalog.concat_ws(
              ' ',
              client.display_name,
              client.email,
              client.phone,
              owner_profile.display_name,
              lead.id::TEXT,
              lead.stage_key,
              lead.source_key,
              lead.next_action_text
            )
          ),
          normalized_query
        ) > 0
      )
  )
  SELECT
    visible.sort_at,
    visible.organization_id,
    visible.lead_id,
    visible.client_id,
    visible.client_display_name,
    visible.client_email,
    visible.client_phone,
    visible.current_owner_membership_id,
    visible.current_owner_display_name,
    visible.stage_key,
    visible.source_key,
    visible.lifecycle_state,
    visible.next_action_text,
    visible.next_action_due_date,
    visible.workflow_version,
    visible.is_connected,
    visible.open_duplicate_candidate_count,
    visible.linked_student_case_count,
    visible.linked_conversation_count,
    visible.created_at,
    visible.updated_at,
    visible.stage_entered_at
  FROM visible
  WHERE (
      normalized_connection_filter = 'all'
      OR (
        normalized_connection_filter = 'connected'
        AND visible.is_connected
      )
      OR (
        normalized_connection_filter = 'unconnected'
        AND NOT visible.is_connected
      )
    )
    AND (
      p_cursor_updated_at IS NULL
      OR (visible.sort_at, visible.lead_id)
        < (p_cursor_updated_at, p_cursor_id)
    )
  ORDER BY visible.sort_at DESC, visible.lead_id DESC
  LIMIT p_limit;
END
$function$;
REVOKE ALL ON FUNCTION private.s477_old_sales_lead_page(integer,timestamp with time zone,uuid,text,text,text,uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.s477_old_sales_lead_page(integer,timestamp with time zone,uuid,text,text,text,uuid,text,text) TO authenticated;
