\set ON_ERROR_STOP on
-- Boundary suite for migration 518 «Причина передачи лида в ленте» (проверка CRM 31.12.2026, п. 16). The runner invokes it
-- right after 518, matched by name. Isolated synthetic fixtures only, rolled back. Proven here:
--   (a) the reason typed with the real workflow command reaches the `owner_changed` row of the lead timeline;
--   (b) an assignment without a reason carries none: the command's default code is never shown as words;
--   (c) a reason longer than 500 characters is cut; the stage rows carry no reason;
--   (d) another organization's Admin still reads nothing, and the posture of the function is unchanged.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

ALTER TABLE auth.users
  ADD COLUMN IF NOT EXISTS email_confirmed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS banned_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS is_anonymous BOOLEAN NOT NULL DEFAULT FALSE;

CREATE FUNCTION pg_temp.p516_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('51400000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.p516_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'P516: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.p516_call(p_user INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; v_state TEXT; v_message TEXT;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claims', (platform_private.custom_access_token_hook(jsonb_build_object(
      'user_id', pg_temp.p516_id(p_user), 'claims', jsonb_build_object('sub', pg_temp.p516_id(p_user), 'role', 'authenticated')))
      -> 'claims')::TEXT, TRUE);
    SET LOCAL ROLE authenticated;
    EXECUTE 'SELECT to_jsonb((' || p_sql || '))' INTO result;
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', TRUE);
    RETURN jsonb_build_object('ok', result);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
    RESET ROLE;
    RETURN jsonb_build_object('error', v_state, 'message', v_message);
  END;
END
$$;

-- A system Admin with the organization scope (as in the 432 suite), in the organization of `p_org`.
CREATE FUNCTION pg_temp.p516_admin(p_org INTEGER, p_user INTEGER, p_name TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO auth.users (id, email, raw_user_meta_data)
    VALUES (pg_temp.p516_id(p_user), 'p516-' || p_user || '@example.invalid', '{}');
  INSERT INTO platform.profiles (id, auth_user_id, display_name, status, access_version)
    VALUES (pg_temp.p516_id(p_user + 1), pg_temp.p516_id(p_user), p_name, 'active', 1);
  INSERT INTO platform.organization_memberships (id, organization_id, profile_id, status, "current_role", current_bundle_id)
    VALUES (pg_temp.p516_id(p_user + 2), pg_temp.p516_id(p_org), pg_temp.p516_id(p_user + 1), 'active', 'admin',
      (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1));
  UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE id = pg_temp.p516_id(p_user + 2);
  INSERT INTO platform.membership_scope_assignments (id, organization_id, membership_id, scope_id, scope_version,
      assignment_version, granted, actor_kind, actor_profile_id, reason, request_id)
    VALUES (pg_temp.p516_id(p_user + 3), pg_temp.p516_id(p_org), pg_temp.p516_id(p_user + 2), pg_temp.p516_id(p_org + 1),
      1, 1, TRUE, 'system', NULL, 'P516 Admin authority fixture', pg_temp.p516_id(p_user + 4));
END
$$;
INSERT INTO platform.organizations (id, name) VALUES
  (pg_temp.p516_id(10), 'P516 organization'), (pg_temp.p516_id(20), 'P516 other organization');
INSERT INTO platform.record_scopes (id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.p516_id(11), pg_temp.p516_id(10), 'organization', pg_temp.p516_id(10), 1),
  (pg_temp.p516_id(21), pg_temp.p516_id(20), 'organization', pg_temp.p516_id(20), 1);
SELECT pg_temp.p516_admin(10, 100, 'Бермет Синтетическая');
SELECT pg_temp.p516_admin(10, 300, 'Айгерим Синтетическая');
SELECT pg_temp.p516_admin(20, 200, 'Чужой Администратор');

-- Lead 60 is owned by Бермет; lead 61 has no owner yet.
INSERT INTO platform.clients (id, organization_id, display_name, normalized_name) VALUES
  (pg_temp.p516_id(50), pg_temp.p516_id(10), 'P516 client', platform_private.normalize_person_name('P516 client')),
  (pg_temp.p516_id(51), pg_temp.p516_id(10), 'P516 other client', platform_private.normalize_person_name('P516 other client'));
INSERT INTO platform.leads (id, organization_id, client_id, stage_key, source_key, current_owner_membership_id) VALUES
  (pg_temp.p516_id(60), pg_temp.p516_id(10), pg_temp.p516_id(50), 'new', 'manual', pg_temp.p516_id(102)),
  (pg_temp.p516_id(61), pg_temp.p516_id(10), pg_temp.p516_id(51), 'new', 'manual', NULL);

CREATE FUNCTION pg_temp.p516_hand_over(p_lead INTEGER, p_owner INTEGER, p_request INTEGER, p_reason TEXT)
RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.p516_call(100, format(
    'platform.mutate_sales_lead_workflow(%L::UUID, %s, %L::UUID, ''new'', %L::UUID, NULL, NULL, TRUE, %L)',
    pg_temp.p516_id(p_lead), (SELECT workflow_version FROM platform.leads WHERE id = pg_temp.p516_id(p_lead)),
    pg_temp.p516_id(p_request), pg_temp.p516_id(p_owner), p_reason))
$$;
-- The `owner_changed` rows of one lead, as the caller reads them; oldest first.
CREATE FUNCTION pg_temp.p516_owner_rows(p_user INTEGER, p_org INTEGER, p_lead INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT COALESCE(jsonb_agg(e ORDER BY ord), '[]'::JSONB)
  FROM jsonb_array_elements(pg_temp.p516_call(p_user, format(
      'platform.staff_lead_timeline_events_v1(%L::UUID, %L::UUID, NULL, NULL)', pg_temp.p516_id(p_org), pg_temp.p516_id(p_lead)))
    -> 'ok') WITH ORDINALITY AS t(e, ord)
  WHERE e->>'code' = 'owner_changed'
$$;

DO $suite$
DECLARE r JSONB; rows JSONB;
BEGIN
  -- (a) the reason typed with the real command
  r := pg_temp.p516_hand_over(60, 302, 701, 'Отпуск с понедельника');
  PERFORM pg_temp.p516_assert(r ? 'ok', 'hand over failed: ' || r::TEXT);
  rows := pg_temp.p516_owner_rows(100, 10, 60);
  PERFORM pg_temp.p516_assert(jsonb_array_length(rows) = 1, 'one owner row: ' || rows::TEXT);
  PERFORM pg_temp.p516_assert(rows->0->'payload'->>'reason' = 'Отпуск с понедельника', 'reason: ' || rows::TEXT);
  PERFORM pg_temp.p516_assert(rows->0->'payload'->>'ownerName' = 'Айгерим Синтетическая', 'owner name unchanged');

  -- (b) no reason: the command stores its default code, the timeline carries none
  r := pg_temp.p516_hand_over(61, 102, 702, NULL);
  PERFORM pg_temp.p516_assert(r ? 'ok', 'assignment without a reason failed: ' || r::TEXT);
  PERFORM pg_temp.p516_assert((SELECT count(*) = 1 FROM platform.audit_events
    WHERE resource_id = pg_temp.p516_id(61) AND action = 'lead.sales.workflow.changed' AND reason = 'sales_workflow_update'),
    'the default reason code is what the command stores');
  rows := pg_temp.p516_owner_rows(100, 10, 61);
  PERFORM pg_temp.p516_assert(jsonb_array_length(rows) = 1 AND rows->0->'payload'->>'reason' IS NULL, 'default code hidden: ' || rows::TEXT);

  -- (c) a long reason is cut; the stage rows have no reason
  INSERT INTO platform.audit_events (organization_id, actor_kind, actor_profile_id, actor_principal, action, resource_type,
      resource_id, before_state, after_state, reason, request_id, actor_membership_id)
    VALUES (pg_temp.p516_id(10), 'user', pg_temp.p516_id(101), 'auth:' || pg_temp.p516_id(100)::TEXT, 'lead.sales.workflow.changed',
      'lead', pg_temp.p516_id(61), jsonb_build_object('stage_key', 'new', 'current_owner_membership_id', pg_temp.p516_id(102)),
      jsonb_build_object('stage_key', 'contacting', 'current_owner_membership_id', pg_temp.p516_id(302)), repeat('д', 600),
      pg_temp.p516_id(703), pg_temp.p516_id(102));
  rows := pg_temp.p516_owner_rows(100, 10, 61);
  -- Both hand-overs happen in this transaction and share the time, so their order in the feed is not fixed.
  PERFORM pg_temp.p516_assert(jsonb_array_length(rows) = 2 AND (SELECT count(*) = 1 AND bool_and(char_length(e->'payload'->>'reason') = 500)
    FROM jsonb_array_elements(rows) AS t(e) WHERE e->'payload'->>'reason' IS NOT NULL), 'cut to 500: ' || rows::TEXT);
  r := pg_temp.p516_call(100, format('platform.staff_lead_timeline_events_v1(%L::UUID, %L::UUID, NULL, NULL)',
    pg_temp.p516_id(10), pg_temp.p516_id(61)));
  PERFORM pg_temp.p516_assert((SELECT count(*) = 1 AND bool_and(NOT (e->'payload') ? 'reason')
    FROM jsonb_array_elements(r->'ok') AS t(e) WHERE e->>'code' = 'stage_changed'), 'stage rows carry no reason: ' || r::TEXT);

  -- (e) removing the owner is a row too, with its reason
  r := pg_temp.p516_hand_over(60, NULL, 704, 'Лид не наш');
  PERFORM pg_temp.p516_assert(r ? 'ok', 'removing the owner failed: ' || r::TEXT);
  PERFORM pg_temp.p516_assert((SELECT count(*) = 1 FROM jsonb_array_elements(pg_temp.p516_owner_rows(100, 10, 60)) AS t(e)
    WHERE e->'payload'->>'ownerRemoved' = 'true' AND e->'payload'->>'ownerName' IS NULL AND e->'payload'->>'reason' = 'Лид не наш'),
    'the removal with its reason: ' || pg_temp.p516_owner_rows(100, 10, 60)::TEXT);

  -- (d) no leak, posture unchanged
  PERFORM pg_temp.p516_assert(pg_temp.p516_owner_rows(200, 10, 60) = '[]'::JSONB, 'another organization reads nothing');
  PERFORM pg_temp.p516_assert(pg_temp.p516_owner_rows(200, 20, 60) = '[]'::JSONB, 'own organization id with a foreign lead reads nothing');
  PERFORM pg_temp.p516_assert((SELECT prosecdef AND proconfig @> ARRAY['search_path=""'] FROM pg_proc
    WHERE oid = 'private.lead_timeline_events(uuid,uuid,timestamptz,timestamptz)'::regprocedure), 'definer with an empty search_path');
  PERFORM pg_temp.p516_assert(NOT has_function_privilege('anon', 'private.lead_timeline_events(uuid,uuid,timestamptz,timestamptz)', 'EXECUTE')
    AND NOT has_function_privilege('service_role', 'private.lead_timeline_events(uuid,uuid,timestamptz,timestamptz)', 'EXECUTE'), 'grants');
END
$suite$;

SELECT 'A518_LEAD_TIMELINE_OWNER_REASON_SUITE_PASSED' AS result;
ROLLBACK;
