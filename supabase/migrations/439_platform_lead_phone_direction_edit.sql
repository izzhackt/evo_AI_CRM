-- 439: edit a lead's phone and interest direction after creation (owner 11.12.2026:
-- «Да, сразу с правкой» - the new side panel of the WhatsApp chat; the panel is a later PR).
--
-- Today both are written only at creation (create_manual_sales_lead 143, the sales-report handoff 174).
-- This migration adds two narrow commands, data only, no screen:
--   platform.set_lead_phone_v1(lead, request, expected phone, new phone)
--   platform.set_lead_direction_v1(lead, request, expected direction, new direction or NULL)
-- Each is a SECURITY INVOKER wrapper (the pattern of 134) over a SECURITY DEFINER function in `private`.
--
-- What depends on a client's phone, and how this migration treats it (found in the migration chain 084-426):
--  * WhatsApp intake without a chat binding (Wazzup 325: acquire_wazzup_canonical_identity ->
--    whatsapp_intake_phone_match, WAHA 259/281) finds the client by the sender's number through
--    person_phone_match_keys. A number two active clients share makes the match «ambiguous». So a number that
--    already belongs to another ACTIVE client of the organization is refused (the rule of 287: phone_taken),
--    compared through the same match keys, under the same contact advisory locks as the manual lead (143), the
--    direct student (281) and the update (287), so the intake and this command serialize.
--  * An existing conversation keeps its client: conversation links (communication_conversations.canonical_client_id,
--    the Wazzup chat binding) are NOT touched here. Only the first message of a chat with no binding is matched by
--    number, so after a change the old number's chat stays attached, and a first message from the new number finds
--    this client.
--  * Telephony (289/300) matches the caller by the same keys and the dial number is read from the client on the
--    server: both follow the new number automatically.
--  * The sales-report handoff (174) copies the phone at report time; earlier reports are not rewritten.
--  * Duplicate review (client_duplicate_candidates, parent-phone lookalikes 306) reads the phone live; already
--    open candidates are not re-evaluated here.
--  * Wording: the number is stored in the canonical form the direct-student path uses
--    (platform_private.admissions_direct_phone: «+» and 7-15 digits with the country code, a Kyrgyz «0…» or
--    «996…» spelling read as +996), the clients_phone_shape_check CHECK stays the last guard.
--
-- Permission is checked INSIDE: an active staff member (not a student) who passes staff_can_access(
-- 'lead.sales.workflow.manage', 'lead', id) on that lead - the gate record_lead_touch (264) and the lead
-- sale conditions (181) use. The role-preview mode is invisible to the database; the server action refuses it.
-- Optimistic concurrency is a compare-and-set on the value the editor saw (the lead's workflow_version is not
-- bumped: a contact edit is not a workflow change and must not stale an open stage form). Idempotent by
-- request_id (a payload-bound receipt; a replay returns the same answer, another payload under the id is a conflict).
-- The audit event carries only the last four digits of a number.
-- The allowed directions have one SQL source: the CHECK of leads.interest_direction (143); a value outside it is
-- refused by that CHECK, it is not listed again here. tests/lead-contact-edit-contract.test.mjs pins it against
-- the TypeScript LEAD_DIRECTIONS.
BEGIN;

CREATE TABLE platform_private.lead_contact_edit_receipts (
  request_id UUID PRIMARY KEY,
  organization_id UUID NOT NULL REFERENCES platform.organizations(id) ON DELETE RESTRICT,
  lead_id UUID NOT NULL,
  actor_membership_id UUID NOT NULL,
  field TEXT NOT NULL CHECK (field IN ('phone', 'direction')),
  payload JSONB NOT NULL,
  result JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
  CONSTRAINT lead_contact_edit_receipts_lead_fkey
    FOREIGN KEY (organization_id, lead_id) REFERENCES platform.leads(organization_id, id) ON DELETE RESTRICT
);
ALTER TABLE platform_private.lead_contact_edit_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.lead_contact_edit_receipts FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE platform_private.lead_contact_edit_receipts FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;

-- The shared front of both commands: the actor and the lead's organization, or the refusal.
-- One refusal for «no such lead» and «no access», as record_lead_touch does.
CREATE FUNCTION private.lead_contact_actor(p_lead_id UUID)
RETURNS TABLE (organization_id UUID, membership_id UUID, profile_id UUID, auth_user_id UUID)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE target_organization UUID;
BEGIN
  SELECT l.organization_id INTO target_organization FROM platform.leads l WHERE p_lead_id IS NOT NULL AND l.id = p_lead_id;
  RETURN QUERY
  SELECT a.organization_id, a.membership_id, a.profile_id, a.auth_user_id
  FROM platform.current_actor_authority() a
  WHERE a.organization_id = target_organization AND a.membership_id IS NOT NULL
    AND a.platform_role IS DISTINCT FROM 'student'
    AND platform_private.staff_can_access(a.organization_id, a.membership_id, 'lead.sales.workflow.manage', 'lead', p_lead_id);
  IF NOT FOUND THEN RAISE EXCEPTION 'lead_contact_forbidden' USING ERRCODE = '42501'; END IF;
END $$;

CREATE FUNCTION private.set_lead_phone_v1(p_lead_id UUID, p_request_id UUID, p_expected_phone TEXT, p_phone TEXT)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor RECORD; lead_row platform.leads%ROWTYPE; client_row platform.clients%ROWTYPE; receipt platform_private.lead_contact_edit_receipts%ROWTYPE;
  new_phone TEXT; expected_phone TEXT; keys TEXT[]; lock_key TEXT; payload JSONB; answer JSONB;
BEGIN
  SELECT * INTO actor FROM private.lead_contact_actor(p_lead_id);
  new_phone := platform_private.admissions_direct_phone(NULLIF(btrim(p_phone), ''));
  IF p_request_id IS NULL OR new_phone IS NULL OR length(p_phone) > 64 OR length(coalesce(p_expected_phone, '')) > 64
    OR (p_expected_phone IS NOT NULL AND btrim(p_expected_phone) <> ''
      AND platform_private.normalize_person_phone(p_expected_phone) IS NULL)
  THEN RAISE EXCEPTION 'lead_contact_invalid' USING ERRCODE = '22023'; END IF;
  expected_phone := platform_private.normalize_person_phone(NULLIF(btrim(p_expected_phone), ''));
  payload := jsonb_build_object('lead', p_lead_id, 'expected', expected_phone, 'phone', new_phone);

  PERFORM pg_advisory_xact_lock(hashtextextended('lead-contact-request:' || p_request_id::TEXT, 0));
  SELECT * INTO receipt FROM platform_private.lead_contact_edit_receipts r WHERE r.request_id = p_request_id;
  IF FOUND THEN
    IF receipt.organization_id <> actor.organization_id OR receipt.actor_membership_id <> actor.membership_id
      OR receipt.field <> 'phone' OR receipt.payload <> payload
    THEN RAISE EXCEPTION 'lead_contact_request_conflict' USING ERRCODE = '22023'; END IF;
    RETURN receipt.result;
  END IF;

  -- The contact locks of the manual lead (143), the direct student (281) and its update (287), in the same
  -- sorted order, so an intake of the same number waits for this command and the other way round.
  keys := platform_private.person_phone_match_keys(new_phone);
  FOR lock_key IN SELECT DISTINCT v FROM unnest(keys) v ORDER BY v LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('manual-lead-contact:' || actor.organization_id::TEXT || ':' || lock_key, 0));
  END LOOP;

  SELECT * INTO lead_row FROM platform.leads l WHERE l.organization_id = actor.organization_id AND l.id = p_lead_id;
  IF lead_row.client_id IS NULL THEN RAISE EXCEPTION 'lead_contact_no_client' USING ERRCODE = '55000'; END IF;
  SELECT * INTO client_row FROM platform.clients c
    WHERE c.organization_id = actor.organization_id AND c.id = lead_row.client_id FOR UPDATE;
  IF NOT FOUND OR client_row.lifecycle_state <> 'active' THEN
    RAISE EXCEPTION 'lead_contact_no_client' USING ERRCODE = '55000'; END IF;

  IF client_row.normalized_phone IS DISTINCT FROM expected_phone THEN
    RAISE EXCEPTION 'lead_contact_stale' USING ERRCODE = 'PT409'; END IF;

  IF client_row.normalized_phone IS DISTINCT FROM new_phone THEN
    IF EXISTS (SELECT 1 FROM platform.clients o
      WHERE o.organization_id = actor.organization_id AND o.lifecycle_state = 'active' AND o.id <> client_row.id
        AND o.normalized_phone = ANY (keys))
    THEN RAISE EXCEPTION 'lead_contact_phone_taken' USING ERRCODE = '23505'; END IF;
    UPDATE platform.clients c SET phone = new_phone, normalized_phone = new_phone, updated_at = statement_timestamp()
      WHERE c.organization_id = actor.organization_id AND c.id = client_row.id;
    INSERT INTO platform.audit_events(organization_id, actor_kind, actor_profile_id, actor_principal, action,
        resource_type, resource_id, before_state, after_state, reason, request_id)
      VALUES (actor.organization_id, 'user', actor.profile_id, 'auth:' || actor.auth_user_id::TEXT, 'lead.contact.update',
        'lead', p_lead_id,
        jsonb_build_object('field', 'phone', 'phone_last4', right(regexp_replace(coalesce(client_row.normalized_phone, ''), '[^0-9]', '', 'g'), 4)),
        jsonb_build_object('field', 'phone', 'phone_last4', right(new_phone, 4)),
        'Phone corrected on the lead card', md5('lead-contact:phone:' || p_request_id::TEXT)::UUID);
  END IF;

  answer := jsonb_build_object('status', 'saved', 'lead_id', p_lead_id, 'request_id', p_request_id, 'field', 'phone',
    'phone', new_phone, 'changed', client_row.normalized_phone IS DISTINCT FROM new_phone);
  INSERT INTO platform_private.lead_contact_edit_receipts(request_id, organization_id, lead_id, actor_membership_id, field, payload, result)
    VALUES (p_request_id, actor.organization_id, p_lead_id, actor.membership_id, 'phone', payload, answer);
  RETURN answer;
END $$;

CREATE FUNCTION private.set_lead_direction_v1(p_lead_id UUID, p_request_id UUID, p_expected_direction TEXT, p_direction TEXT)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor RECORD; lead_row platform.leads%ROWTYPE; receipt platform_private.lead_contact_edit_receipts%ROWTYPE;
  payload JSONB; answer JSONB;
BEGIN
  SELECT * INTO actor FROM private.lead_contact_actor(p_lead_id);
  IF p_request_id IS NULL OR length(coalesce(p_direction, '')) > 8 OR length(coalesce(p_expected_direction, '')) > 8
  THEN RAISE EXCEPTION 'lead_contact_invalid' USING ERRCODE = '22023'; END IF;
  payload := jsonb_build_object('lead', p_lead_id, 'expected', p_expected_direction, 'direction', p_direction);

  PERFORM pg_advisory_xact_lock(hashtextextended('lead-contact-request:' || p_request_id::TEXT, 0));
  SELECT * INTO receipt FROM platform_private.lead_contact_edit_receipts r WHERE r.request_id = p_request_id;
  IF FOUND THEN
    IF receipt.organization_id <> actor.organization_id OR receipt.actor_membership_id <> actor.membership_id
      OR receipt.field <> 'direction' OR receipt.payload <> payload
    THEN RAISE EXCEPTION 'lead_contact_request_conflict' USING ERRCODE = '22023'; END IF;
    RETURN receipt.result;
  END IF;

  SELECT * INTO lead_row FROM platform.leads l
    WHERE l.organization_id = actor.organization_id AND l.id = p_lead_id FOR UPDATE;
  IF lead_row.interest_direction IS DISTINCT FROM p_expected_direction THEN
    RAISE EXCEPTION 'lead_contact_stale' USING ERRCODE = 'PT409'; END IF;

  IF lead_row.interest_direction IS DISTINCT FROM p_direction THEN
    BEGIN
      UPDATE platform.leads l SET interest_direction = p_direction
        WHERE l.organization_id = actor.organization_id AND l.id = p_lead_id;
    EXCEPTION WHEN check_violation THEN
      -- The CHECK of leads.interest_direction (143) is the one list of directions.
      RAISE EXCEPTION 'lead_contact_invalid' USING ERRCODE = '22023';
    END;
    INSERT INTO platform.audit_events(organization_id, actor_kind, actor_profile_id, actor_principal, action,
        resource_type, resource_id, before_state, after_state, reason, request_id)
      VALUES (actor.organization_id, 'user', actor.profile_id, 'auth:' || actor.auth_user_id::TEXT, 'lead.contact.update',
        'lead', p_lead_id,
        jsonb_build_object('field', 'direction', 'interest_direction', lead_row.interest_direction),
        jsonb_build_object('field', 'direction', 'interest_direction', p_direction),
        'Direction corrected on the lead card', md5('lead-contact:direction:' || p_request_id::TEXT)::UUID);
  END IF;

  answer := jsonb_build_object('status', 'saved', 'lead_id', p_lead_id, 'request_id', p_request_id, 'field', 'direction',
    'direction', p_direction, 'changed', lead_row.interest_direction IS DISTINCT FROM p_direction);
  INSERT INTO platform_private.lead_contact_edit_receipts(request_id, organization_id, lead_id, actor_membership_id, field, payload, result)
    VALUES (p_request_id, actor.organization_id, p_lead_id, actor.membership_id, 'direction', payload, answer);
  RETURN answer;
END $$;

CREATE FUNCTION platform.set_lead_phone_v1(p_lead_id UUID, p_request_id UUID, p_expected_phone TEXT, p_phone TEXT)
RETURNS JSONB LANGUAGE SQL VOLATILE SECURITY INVOKER SET search_path = '' AS $$
  SELECT private.set_lead_phone_v1(p_lead_id, p_request_id, p_expected_phone, p_phone)
$$;
CREATE FUNCTION platform.set_lead_direction_v1(p_lead_id UUID, p_request_id UUID, p_expected_direction TEXT, p_direction TEXT)
RETURNS JSONB LANGUAGE SQL VOLATILE SECURITY INVOKER SET search_path = '' AS $$
  SELECT private.set_lead_direction_v1(p_lead_id, p_request_id, p_expected_direction, p_direction)
$$;

COMMENT ON FUNCTION platform.set_lead_phone_v1(UUID, UUID, TEXT, TEXT) IS
  '439: correct the phone of the lead''s client (canonical +country form). Refuses a number of another active client (23505 lead_contact_phone_taken), a stale expected phone (PT409), no access (42501); idempotent by request id. Conversation links are not touched.';
COMMENT ON FUNCTION platform.set_lead_direction_v1(UUID, UUID, TEXT, TEXT) IS
  '439: set or clear (NULL) the lead''s interest direction (CN, MY, EU, AE, TR by the column CHECK). Stale expected value PT409, no access 42501; idempotent by request id.';

REVOKE ALL ON FUNCTION private.lead_contact_actor(UUID),
  private.set_lead_phone_v1(UUID, UUID, TEXT, TEXT), private.set_lead_direction_v1(UUID, UUID, TEXT, TEXT),
  platform.set_lead_phone_v1(UUID, UUID, TEXT, TEXT), platform.set_lead_direction_v1(UUID, UUID, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION
  private.set_lead_phone_v1(UUID, UUID, TEXT, TEXT), private.set_lead_direction_v1(UUID, UUID, TEXT, TEXT),
  platform.set_lead_phone_v1(UUID, UUID, TEXT, TEXT), platform.set_lead_direction_v1(UUID, UUID, TEXT, TEXT)
  TO authenticated;

DO $a439_verify$
DECLARE routine RECORD;
BEGIN
  FOR routine IN SELECT p.oid::REGPROCEDURE AS signature, p.prosecdef, p.proconfig FROM pg_catalog.pg_proc p
    WHERE p.oid IN ('private.lead_contact_actor(uuid)'::regprocedure,
      'private.set_lead_phone_v1(uuid,uuid,text,text)'::regprocedure, 'private.set_lead_direction_v1(uuid,uuid,text,text)'::regprocedure,
      'platform.set_lead_phone_v1(uuid,uuid,text,text)'::regprocedure, 'platform.set_lead_direction_v1(uuid,uuid,text,text)'::regprocedure)
  LOOP
    IF routine.proconfig IS DISTINCT FROM ARRAY['search_path=""']
      OR has_function_privilege('anon', routine.signature, 'EXECUTE')
      OR has_function_privilege('service_role', routine.signature, 'EXECUTE')
      OR has_function_privilege('authenticated', routine.signature, 'EXECUTE') IS DISTINCT FROM (routine.signature::TEXT NOT LIKE 'private.lead_contact_actor%')
      OR (routine.signature::TEXT LIKE 'platform.%' AND routine.prosecdef)
      OR (routine.signature::TEXT LIKE 'private.%' AND NOT routine.prosecdef)
    THEN RAISE EXCEPTION 'a439_lead_contact_edit_verification_failed: %', routine.signature; END IF;
  END LOOP;
  IF to_regprocedure('platform_private.admissions_direct_phone(text)') IS NULL
    OR to_regprocedure('platform_private.person_phone_match_keys(text)') IS NULL
    OR to_regprocedure('platform_private.staff_can_access(uuid,uuid,text,text,uuid)') IS NULL
  THEN RAISE EXCEPTION 'a439_lead_contact_edit_verification_failed: anchor drift'; END IF;
END
$a439_verify$;

NOTIFY pgrst, 'reload schema';
COMMIT;
