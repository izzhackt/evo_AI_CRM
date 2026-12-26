-- ============================================================
-- 465_platform_lead_card_one_lead.sql
--
-- Карточка лида открывалась около 1,4 с (26.12.2026, слова владельца: «когда открываю карточку лида он немножко лагает»).
-- Замер на проде: 0,9 с из них — `staff_canonical_lead_detail`: он брал `visible_canonical_leads()`, то есть проверял
-- видимость и считал дела и чаты ВСЕХ лидов, и только потом оставлял одного. Тот же запрос по одному лиду — около 1,5 мс.
--
-- `visible_canonical_lead(uuid)` — та же выборка с тем же правилом видимости, но для одного лида. Ответ карточки не меняется.
-- Список лидов (`visible_canonical_leads()`) остаётся как был.
--
-- Forward-only: повтор отказывает a465_already_applied.
-- ============================================================

BEGIN;

DO $a465_guard$
BEGIN
  IF to_regprocedure('platform_private.visible_canonical_lead(uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'a465_already_applied';
  END IF;
  IF to_regprocedure('platform_private.visible_canonical_leads()') IS NULL
    OR to_regprocedure('platform.staff_canonical_lead_detail(uuid)') IS NULL THEN
    RAISE EXCEPTION 'a465_prerequisite_missing';
  END IF;
END
$a465_guard$;

CREATE FUNCTION platform_private.visible_canonical_lead(p_lead_id uuid)
 RETURNS TABLE(sort_at timestamp with time zone, organization_id uuid, lead_id uuid, client_id uuid, client_display_name text, client_email text, client_phone text, current_owner_membership_id uuid, current_owner_display_name text, stage_key text, source_key text, lifecycle_state platform.lead_lifecycle_state, open_duplicate_candidate_count bigint, linked_student_case_count bigint, linked_conversation_count bigint, created_at timestamp with time zone, updated_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT
    lead.updated_at,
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
    CASE
      WHEN client.id IS NULL THEN 0::BIGINT
      ELSE (
        SELECT count(*)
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
      SELECT count(*)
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
      SELECT count(*)
      FROM platform.communication_conversations AS conversation
      WHERE conversation.organization_id = lead.organization_id
        AND (
          conversation.canonical_lead_id = lead.id
          OR (
            lead.client_id IS NOT NULL
            AND conversation.canonical_client_id = lead.client_id
          )
        )
        AND private.platform_can_read_communication_full(
          conversation.organization_id,
          conversation.id
        )
    ),
    lead.created_at,
    lead.updated_at
  FROM platform.current_actor_authority() AS actor
  JOIN platform.leads AS lead
    ON lead.organization_id = actor.organization_id
  LEFT JOIN platform.clients AS client
    ON client.organization_id = lead.organization_id
    AND client.id = lead.client_id
  LEFT JOIN platform.organization_memberships AS owner_membership
    ON owner_membership.organization_id = lead.organization_id
    AND owner_membership.id = lead.current_owner_membership_id
  LEFT JOIN platform.profiles AS owner_profile
    ON owner_profile.id = owner_membership.profile_id
  WHERE lead.id = p_lead_id
    AND private.platform_can_read_canonical_lead(lead.organization_id, lead.id)
$function$
;

REVOKE ALL ON FUNCTION platform_private.visible_canonical_lead(UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;

CREATE OR REPLACE FUNCTION platform.staff_canonical_lead_detail(p_lead_id uuid)
 RETURNS TABLE(organization_id uuid, lead_id uuid, client_id uuid, client_display_name text, client_email text, client_phone text, current_owner_membership_id uuid, current_owner_display_name text, stage_key text, source_key text, lifecycle_state platform.lead_lifecycle_state, open_duplicate_candidate_count bigint, linked_student_case_count bigint, linked_conversation_count bigint, created_at timestamp with time zone, updated_at timestamp with time zone, external_identifiers jsonb, provenance jsonb, linked_student_cases jsonb, linked_conversations jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT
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
    visible.open_duplicate_candidate_count,
    visible.linked_student_case_count,
    visible.linked_conversation_count,
    visible.created_at,
    visible.updated_at,
    COALESCE((
      SELECT jsonb_agg(
        external_projection.item
        ORDER BY external_projection.observed_at DESC,
          external_projection.id DESC
      )
      FROM (
        SELECT
          external.id,
          external.observed_at,
          jsonb_build_object(
            'id', external.id,
            'source_system', external.source_system,
            'external_object_type', external.external_object_type,
            'external_identifier', external.external_identifier,
            'observed_at', external.observed_at,
            'imported_at', external.imported_at,
            'source_ref', external.source_ref
          ) AS item
        FROM platform.external_identifiers AS external
        WHERE external.organization_id = visible.organization_id
          AND external.lead_id = visible.lead_id
          AND external.source_system NOT IN ('waha', 'wazzup')
        ORDER BY external.observed_at DESC, external.id DESC
        LIMIT 25
      ) AS external_projection
    ), '[]'::JSONB),
    COALESCE((
      SELECT jsonb_agg(
        provenance_projection.item
        ORDER BY provenance_projection.observed_at DESC,
          provenance_projection.id DESC
      )
      FROM (
        SELECT
          evidence.id,
          evidence.observed_at,
          jsonb_build_object(
            'id', evidence.id,
            'source_system', evidence.source_system,
            'evidence_type', evidence.evidence_type,
            'observed_at', evidence.observed_at,
            'imported_at', evidence.imported_at,
            'source_ref', evidence.source_ref,
            'recorded_at', evidence.recorded_at
          ) AS item
        FROM platform.subject_provenance AS evidence
        WHERE evidence.organization_id = visible.organization_id
          AND evidence.lead_id = visible.lead_id
          AND evidence.source_system NOT IN ('waha', 'wazzup')
        ORDER BY evidence.observed_at DESC, evidence.id DESC
        LIMIT 25
      ) AS provenance_projection
    ), '[]'::JSONB),
    COALESCE((
      SELECT jsonb_agg(
        case_projection.item
        ORDER BY case_projection.updated_at DESC,
          case_projection.id DESC
      )
      FROM (
        SELECT
          student_case.id,
          student_case.updated_at,
          jsonb_build_object(
            'student_case_id', student_case.id,
            'student_display_name', student_case.student_display_name,
            'operational_stage', student_case.operational_stage,
            'state', student_case.state,
            'updated_at', student_case.updated_at
          ) AS item
        FROM platform.student_cases AS student_case
        WHERE student_case.organization_id = visible.organization_id
          AND (
            student_case.canonical_lead_id = visible.lead_id
            OR (
              visible.client_id IS NOT NULL
              AND student_case.canonical_client_id = visible.client_id
            )
          )
          AND private.platform_can_read_student_case(
            student_case.organization_id,
            student_case.id
          )
        ORDER BY student_case.updated_at DESC, student_case.id DESC
        LIMIT 25
      ) AS case_projection
    ), '[]'::JSONB),
    COALESCE((
      SELECT jsonb_agg(
        conversation_projection.item
        ORDER BY conversation_projection.updated_at DESC,
          conversation_projection.id DESC
      )
      FROM (
        SELECT
          conversation.id,
          conversation.updated_at,
          jsonb_build_object(
            'conversation_id', conversation.id,
            'subject', conversation.subject,
            'queue', conversation.queue,
            'status', conversation.status,
            'updated_at', conversation.updated_at
          ) AS item
        FROM platform.communication_conversations AS conversation
        WHERE conversation.organization_id = visible.organization_id
          AND (
            conversation.canonical_lead_id = visible.lead_id
            OR (
              visible.client_id IS NOT NULL
              AND conversation.canonical_client_id = visible.client_id
            )
          )
          AND private.platform_can_read_communication_full(
            conversation.organization_id,
            conversation.id
          )
        ORDER BY conversation.updated_at DESC, conversation.id DESC
        LIMIT 25
      ) AS conversation_projection
    ), '[]'::JSONB)
  FROM platform_private.visible_canonical_lead(p_lead_id) AS visible
  LIMIT 1
$function$
;

COMMIT;
