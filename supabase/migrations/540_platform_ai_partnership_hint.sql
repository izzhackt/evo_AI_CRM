-- «Похоже на сотрудничество» in the chat window: whether to show the mark for a chat, which lead the button
-- «Перевести в Сотрудничество» moves, and «Не сотрудничество» — hidden in that chat from then on. The mark itself is
-- the assistant's answer; nothing here moves a lead (that is the usual stage change, `mutate_sales_lead_workflow`).
BEGIN;

DO $partnership_hint_guard$
BEGIN
  IF to_regprocedure('platform.ai_partnership_hint_v1(uuid,uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'partnership_hint_already_applied';
  END IF;
  IF to_regprocedure('platform_private.ai_assistant_actor(uuid,text)') IS NULL
    OR to_regprocedure('platform_private.ai_conversation_allowed(uuid,uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.b2b_partner_chat(uuid,uuid)') IS NULL
    OR to_regclass('platform_private.b2b_partner_conversations') IS NULL THEN
    RAISE EXCEPTION 'partnership_hint_prerequisite_missing';
  END IF;
END
$partnership_hint_guard$;

CREATE TABLE platform_private.ai_partnership_dismissals (
  organization_id UUID NOT NULL,
  conversation_id UUID NOT NULL,
  reason TEXT NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 200),
  dismissed_by_membership_id UUID NOT NULL,
  dismissed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, conversation_id),
  FOREIGN KEY (organization_id, conversation_id)
    REFERENCES platform.communication_conversations (organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, dismissed_by_membership_id)
    REFERENCES platform.organization_memberships (organization_id, id)
);
ALTER TABLE platform_private.ai_partnership_dismissals ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.ai_partnership_dismissals FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE platform_private.ai_partnership_dismissals FROM PUBLIC, anon, authenticated, service_role;

-- {show, leadId, unsorted, moved}: show = not dismissed and the chat is not a partner already; leadId = the open lead of the
-- chat that the button moves, null when there is nothing to move; unsorted = that lead sits in «Неразобранное» (first stage,
-- nobody responsible): its stage is not changed until somebody takes it (owner, 28.12.2026); moved = it is already at
-- «Сотрудничество».
CREATE FUNCTION platform.ai_partnership_hint_v1(p_organization_id UUID, p_conversation_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE v_actor RECORD; v_lead RECORD; v_show BOOLEAN; v_unsorted BOOLEAN; v_moved BOOLEAN;
BEGIN
  SELECT * INTO v_actor FROM platform_private.ai_assistant_actor(p_organization_id, 'ai.agent.use');
  IF NOT platform_private.ai_conversation_allowed(p_organization_id, v_actor.membership_id, p_conversation_id) THEN
    RAISE EXCEPTION 'ai_conversation_unavailable' USING ERRCODE = '42501';
  END IF;
  SELECT l.id, l.stage_key, l.current_owner_membership_id INTO v_lead
  FROM platform.communication_conversations c
  JOIN platform.leads l ON l.organization_id = c.organization_id AND l.id = c.canonical_lead_id AND l.lifecycle_state = 'open'
  WHERE c.organization_id = p_organization_id AND c.id = p_conversation_id;
  v_moved := v_lead.stage_key IS NOT DISTINCT FROM 'partnership';
  v_unsorted := v_lead.stage_key IS NOT DISTINCT FROM 'new' AND v_lead.current_owner_membership_id IS NULL;
  v_show := NOT v_moved
    AND NOT EXISTS (SELECT 1 FROM platform_private.ai_partnership_dismissals d
      WHERE d.organization_id = p_organization_id AND d.conversation_id = p_conversation_id)
    AND NOT EXISTS (SELECT 1 FROM platform_private.b2b_partner_conversations b
      WHERE b.organization_id = p_organization_id AND b.conversation_id = p_conversation_id
        AND platform_private.b2b_partner_chat(p_organization_id, p_conversation_id));
  RETURN jsonb_build_object('show', v_show, 'leadId', CASE WHEN v_show AND NOT v_unsorted THEN v_lead.id END,
    'unsorted', v_show AND v_unsorted, 'moved', v_moved);
END
$function$;

CREATE FUNCTION platform.ai_partnership_dismiss_v1(p_organization_id UUID, p_conversation_id UUID, p_reason TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE v_actor RECORD; v_reason TEXT := left(btrim(COALESCE(p_reason, '')), 200);
BEGIN
  SELECT * INTO v_actor FROM platform_private.ai_assistant_actor(p_organization_id, 'ai.agent.use');
  IF NOT platform_private.ai_conversation_allowed(p_organization_id, v_actor.membership_id, p_conversation_id) THEN
    RAISE EXCEPTION 'ai_conversation_unavailable' USING ERRCODE = '42501';
  END IF;
  IF v_reason = '' THEN RAISE EXCEPTION 'partnership_reason_required' USING ERRCODE = '22023'; END IF;
  INSERT INTO platform_private.ai_partnership_dismissals AS d
    (organization_id, conversation_id, reason, dismissed_by_membership_id)
  VALUES (p_organization_id, p_conversation_id, v_reason, v_actor.membership_id)
  ON CONFLICT (organization_id, conversation_id) DO UPDATE SET reason = EXCLUDED.reason,
    dismissed_by_membership_id = EXCLUDED.dismissed_by_membership_id, dismissed_at = now();
  RETURN jsonb_build_object('dismissed', TRUE);
END
$function$;

REVOKE ALL ON FUNCTION platform.ai_partnership_hint_v1(UUID, UUID), platform.ai_partnership_dismiss_v1(UUID, UUID, TEXT)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION platform.ai_partnership_hint_v1(UUID, UUID),
  platform.ai_partnership_dismiss_v1(UUID, UUID, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
