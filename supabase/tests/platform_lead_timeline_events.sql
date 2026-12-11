\set ON_ERROR_STOP on
-- Boundary suite for migration 431 «События CRM в ленте чата» (владелец 11.12.2026). The runner invokes it right after 431,
-- matched by name so a renumbering keeps the hook. Isolated synthetic fixtures only, rolled back. Proven here:
--   (a) the Admin reads the six event kinds (incl. the lead -> admissions handoff) of one lead: stage change (only when the stage differs), responsible change (only when
--       the owner differs), a task created from the lead and its completion, saved sale conditions; oldest first, with the actor name;
--       a workflow change that changes neither stage nor owner and a task of another lead add nothing;
--   (b) the window [from, to] cuts by the time of the record; the answer is capped at 200 (the newest ones);
--   (c) no leak: an Admin of another organization, a caller without a membership, an unknown lead and NULL arguments get [];
--       passing the other organization's id with this lead gets [] too; anon and service_role cannot execute;
--   (d) posture: definer in `private` with an empty search_path, the platform wrapper is INVOKER, grants to authenticated only.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

ALTER TABLE auth.users
  ADD COLUMN IF NOT EXISTS email_confirmed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS banned_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS is_anonymous BOOLEAN NOT NULL DEFAULT FALSE;

CREATE FUNCTION pg_temp.p431_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('43100000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.p431_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'P431: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.p431_call(p_who TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; v_state TEXT; v_message TEXT;
BEGIN
  BEGIN
    IF p_who IN ('anon', 'service_role') THEN
      PERFORM set_config('request.jwt.claims', jsonb_build_object('role', p_who)::TEXT, TRUE);
      EXECUTE format('SET LOCAL ROLE %I', p_who);
    ELSE
      PERFORM set_config('request.jwt.claims', (platform_private.custom_access_token_hook(jsonb_build_object(
        'user_id', p_who::UUID, 'claims', jsonb_build_object('sub', p_who::UUID, 'role', 'authenticated'))) -> 'claims')::TEXT, TRUE);
      SET LOCAL ROLE authenticated;
    END IF;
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

-- Two organizations, each with one system Admin and an organization scope (as in the 290 suite).
CREATE FUNCTION pg_temp.p431_org(p_org INTEGER, p_user INTEGER, p_name TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO platform.organizations (id, name) VALUES (pg_temp.p431_id(p_org), 'P431 organization ' || p_org);
  INSERT INTO platform.record_scopes (id, organization_id, scope_kind, scope_key, scope_version)
    VALUES (pg_temp.p431_id(p_org + 1), pg_temp.p431_id(p_org), 'organization', pg_temp.p431_id(p_org), 1);
  INSERT INTO auth.users (id, email, raw_user_meta_data)
    VALUES (pg_temp.p431_id(p_user), 'p431-' || p_user || '@example.invalid', '{}');
  INSERT INTO platform.profiles (id, auth_user_id, display_name, status, access_version)
    VALUES (pg_temp.p431_id(p_user + 1), pg_temp.p431_id(p_user), p_name, 'active', 1);
  INSERT INTO platform.organization_memberships (id, organization_id, profile_id, status, "current_role", current_bundle_id)
    VALUES (pg_temp.p431_id(p_user + 2), pg_temp.p431_id(p_org), pg_temp.p431_id(p_user + 1), 'active', 'admin',
      (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1));
  UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE id = pg_temp.p431_id(p_user + 2);
  INSERT INTO platform.membership_scope_assignments (id, organization_id, membership_id, scope_id, scope_version,
      assignment_version, granted, actor_kind, actor_profile_id, reason, request_id)
    VALUES (pg_temp.p431_id(p_user + 3), pg_temp.p431_id(p_org), pg_temp.p431_id(p_user + 2), pg_temp.p431_id(p_org + 1),
      1, 1, TRUE, 'system', NULL, 'P431 Admin authority fixture', pg_temp.p431_id(p_user + 4));
END
$$;
SELECT pg_temp.p431_org(10, 100, 'Бермет Синтетическая');
SELECT pg_temp.p431_org(20, 200, 'Чужой Администратор');
-- A second member of organization 10 who becomes the new responsible.
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES (pg_temp.p431_id(300), 'p431-300@example.invalid', '{}');
INSERT INTO platform.profiles (id, auth_user_id, display_name, status, access_version)
  VALUES (pg_temp.p431_id(301), pg_temp.p431_id(300), 'Айгерим Синтетическая', 'active', 1);
INSERT INTO platform.organization_memberships (id, organization_id, profile_id, status, "current_role", current_bundle_id)
  VALUES (pg_temp.p431_id(302), pg_temp.p431_id(10), pg_temp.p431_id(301), 'active', 'admin', (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1));
-- A caller who is a person but has no membership anywhere.
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES (pg_temp.p431_id(400), 'p431-400@example.invalid', '{}');

-- Two leads in organization 10.
INSERT INTO platform.clients (id, organization_id, display_name, normalized_name)
  VALUES (pg_temp.p431_id(50), pg_temp.p431_id(10), 'P431 client', platform_private.normalize_person_name('P431 client')),
         (pg_temp.p431_id(51), pg_temp.p431_id(10), 'P431 other client', platform_private.normalize_person_name('P431 other client'));
INSERT INTO platform.leads (id, organization_id, client_id, stage_key, source_key)
  VALUES (pg_temp.p431_id(60), pg_temp.p431_id(10), pg_temp.p431_id(50), 'qualified', 'manual'),
         (pg_temp.p431_id(61), pg_temp.p431_id(10), pg_temp.p431_id(51), 'new', 'manual');

CREATE FUNCTION pg_temp.p431_audit(p_n INTEGER, p_action TEXT, p_lead INTEGER, p_at TEXT, p_before JSONB, p_after JSONB,
  p_type TEXT DEFAULT 'lead')
RETURNS VOID LANGUAGE SQL AS $$
  INSERT INTO platform.audit_events (organization_id, actor_kind, actor_profile_id, actor_principal, action, resource_type,
      resource_id, before_state, after_state, reason, request_id, created_at, actor_membership_id)
  VALUES (pg_temp.p431_id(10), 'user', pg_temp.p431_id(101), 'auth:' || pg_temp.p431_id(100)::TEXT, p_action, p_type,
      pg_temp.p431_id(p_lead), p_before, p_after, 'P431 fixture', pg_temp.p431_id(1000 + p_n), p_at::TIMESTAMPTZ, pg_temp.p431_id(102))
$$;
-- 1: stage new -> qualified; 2: same stage, owner changes to Айгерим; 3: neither changes (next action only);
-- 4: sale conditions saved; 5: another lead's stage change.
SELECT pg_temp.p431_audit(1, 'lead.sales.workflow.changed', 60, '2026-10-06 04:00:00+00',
  jsonb_build_object('stage_key', 'new', 'current_owner_membership_id', pg_temp.p431_id(102)),
  jsonb_build_object('stage_key', 'qualified', 'current_owner_membership_id', pg_temp.p431_id(102)));
SELECT pg_temp.p431_audit(2, 'lead.sales.workflow.changed', 60, '2026-10-06 05:00:00+00',
  jsonb_build_object('stage_key', 'qualified', 'current_owner_membership_id', pg_temp.p431_id(102)),
  jsonb_build_object('stage_key', 'qualified', 'current_owner_membership_id', pg_temp.p431_id(302)));
SELECT pg_temp.p431_audit(3, 'lead.sales.workflow.changed', 60, '2026-10-06 05:30:00+00',
  jsonb_build_object('stage_key', 'qualified', 'current_owner_membership_id', pg_temp.p431_id(302), 'next_action_text', NULL),
  jsonb_build_object('stage_key', 'qualified', 'current_owner_membership_id', pg_temp.p431_id(302), 'next_action_text', 'x'));
SELECT pg_temp.p431_audit(4, 'lead.sale.conditions.save', 60, '2026-10-06 07:00:00+00', NULL, jsonb_build_object('revision', '2'));
SELECT pg_temp.p431_audit(5, 'lead.sales.workflow.changed', 61, '2026-10-06 04:10:00+00',
  jsonb_build_object('stage_key', 'new'), jsonb_build_object('stage_key', 'contacting'));

-- 6: the handoff of lead 60 (resource is the student case, the lead is in after_state); 7: the handoff of lead 61 (must not show on 60).
SELECT pg_temp.p431_audit(6, 'lead.admissions.handoff.completed', 70, '2026-10-06 09:00:00+00', NULL,
  jsonb_build_object('lead_id', pg_temp.p431_id(60), 'student_case_id', pg_temp.p431_id(70)), 'student_case');
SELECT pg_temp.p431_audit(7, 'lead.admissions.handoff.completed', 71, '2026-10-06 09:30:00+00', NULL,
  jsonb_build_object('lead_id', pg_temp.p431_id(61), 'student_case_id', pg_temp.p431_id(71)), 'student_case');

-- A task created from lead 60 and completed; a task of lead 61.
INSERT INTO platform.staff_tasks (id, organization_id, creator_membership_id, assignee_membership_id, title, status, version, created_at, updated_at)
  VALUES (pg_temp.p431_id(70), pg_temp.p431_id(10), pg_temp.p431_id(102), pg_temp.p431_id(102), 'Позвонить завтра', 'done', 2,
    '2026-10-06 06:00:00+00', '2026-10-06 08:00:00+00'),
         (pg_temp.p431_id(71), pg_temp.p431_id(10), pg_temp.p431_id(102), pg_temp.p431_id(102), 'Чужая задача', 'open', 1,
    '2026-10-06 06:10:00+00', '2026-10-06 06:10:00+00');
INSERT INTO platform.staff_task_events (organization_id, staff_task_id, actor_membership_id, actor_profile_id, action, version,
    before_state, after_state, request_id, created_at)
  VALUES
  (pg_temp.p431_id(10), pg_temp.p431_id(70), pg_temp.p431_id(102), pg_temp.p431_id(101), 'create', 1, NULL,
    jsonb_build_object('title', 'Позвонить завтра', 'status', 'open'), pg_temp.p431_id(2001), '2026-10-06 06:00:00+00'),
  (pg_temp.p431_id(10), pg_temp.p431_id(70), pg_temp.p431_id(102), pg_temp.p431_id(101), 'status', 2,
    jsonb_build_object('title', 'Позвонить завтра', 'status', 'open'),
    jsonb_build_object('title', 'Позвонить завтра', 'status', 'done'), pg_temp.p431_id(2002), '2026-10-06 08:00:00+00'),
  (pg_temp.p431_id(10), pg_temp.p431_id(71), pg_temp.p431_id(102), pg_temp.p431_id(101), 'create', 1, NULL,
    jsonb_build_object('title', 'Чужая задача', 'status', 'open'), pg_temp.p431_id(2003), '2026-10-06 06:10:00+00');
INSERT INTO platform_private.staff_lead_task_links (request_id, organization_id, actor_membership_id, staff_task_id, lead_id, input, result)
  VALUES (pg_temp.p431_id(3001), pg_temp.p431_id(10), pg_temp.p431_id(102), pg_temp.p431_id(70), pg_temp.p431_id(60), '{}', '{}'),
         (pg_temp.p431_id(3002), pg_temp.p431_id(10), pg_temp.p431_id(102), pg_temp.p431_id(71), pg_temp.p431_id(61), '{}', '{}');

CREATE FUNCTION pg_temp.p431_read(p_user INTEGER, p_org INTEGER, p_lead INTEGER, p_from TEXT DEFAULT NULL, p_to TEXT DEFAULT NULL)
RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.p431_call(pg_temp.p431_id(p_user)::TEXT, format(
    'platform.staff_lead_timeline_events_v1(%L::UUID, %L::UUID, %L::TIMESTAMPTZ, %L::TIMESTAMPTZ)',
    pg_temp.p431_id(p_org), pg_temp.p431_id(p_lead), p_from, p_to))
$$;

DO $suite$
DECLARE r JSONB; codes TEXT;
BEGIN
  -- (a) the five kinds, oldest first
  r := pg_temp.p431_read(100, 10, 60);
  PERFORM pg_temp.p431_assert(r ? 'ok', 'Admin read failed: ' || r::TEXT);
  SELECT string_agg(e->>'code', ',' ORDER BY ord) INTO codes FROM jsonb_array_elements(r->'ok') WITH ORDINALITY AS t(e, ord);
  PERFORM pg_temp.p431_assert(codes = 'stage_changed,owner_changed,task_created,sale_conditions_saved,task_done,handoff_completed', 'kinds/order: ' || codes);
  PERFORM pg_temp.p431_assert(r->'ok'->0->'payload'->>'stageKey' = 'qualified', 'stage payload');
  PERFORM pg_temp.p431_assert(r->'ok'->0->>'actorName' = 'Бермет Синтетическая', 'actor name');
  PERFORM pg_temp.p431_assert(r->'ok'->1->'payload'->>'ownerName' = 'Айгерим Синтетическая', 'new owner name');
  PERFORM pg_temp.p431_assert(r->'ok'->2->'payload'->>'title' = 'Позвонить завтра', 'task title');
  PERFORM pg_temp.p431_assert(r->'ok'->0->>'occurredAt' = '2026-10-06T04:00:00.000000Z', 'time format: ' || (r->'ok'->0->>'occurredAt'));
  -- the other lead sees only its own stage change and its own task
  r := pg_temp.p431_read(100, 10, 61);
  SELECT string_agg(e->>'code', ',' ORDER BY ord) INTO codes FROM jsonb_array_elements(r->'ok') WITH ORDINALITY AS t(e, ord);
  PERFORM pg_temp.p431_assert(codes = 'stage_changed,task_created,handoff_completed', 'other lead: ' || codes);

  -- (b) window and cap
  r := pg_temp.p431_read(100, 10, 60, '2026-10-06 05:00:00+00', '2026-10-06 06:30:00+00');
  SELECT string_agg(e->>'code', ',' ORDER BY ord) INTO codes FROM jsonb_array_elements(r->'ok') WITH ORDINALITY AS t(e, ord);
  PERFORM pg_temp.p431_assert(codes = 'owner_changed,task_created', 'window: ' || codes);
  INSERT INTO platform.audit_events (organization_id, actor_kind, actor_profile_id, actor_principal, action, resource_type, resource_id,
      before_state, after_state, reason, request_id, created_at, actor_membership_id)
    SELECT pg_temp.p431_id(10), 'user', pg_temp.p431_id(101), 'auth:' || pg_temp.p431_id(100)::TEXT, 'lead.sale.conditions.save', 'lead', pg_temp.p431_id(60), NULL,
      jsonb_build_object('revision', g::TEXT), 'P431 bulk', gen_random_uuid(), '2026-11-01 00:00:00+00'::TIMESTAMPTZ + g * INTERVAL '1 minute',
      pg_temp.p431_id(102)
    FROM generate_series(1, 250) AS g;
  r := pg_temp.p431_read(100, 10, 60);
  PERFORM pg_temp.p431_assert(jsonb_array_length(r->'ok') = 200, 'cap 200: ' || jsonb_array_length(r->'ok'));
  PERFORM pg_temp.p431_assert((r->'ok'->199->>'occurredAt') > (r->'ok'->0->>'occurredAt'), 'newest 200 kept, oldest first');
  PERFORM pg_temp.p431_assert(r->'ok'->0->>'code' = 'sale_conditions_saved', 'the cap drops the oldest, not the newest');

  -- (c) no leak
  PERFORM pg_temp.p431_assert(pg_temp.p431_read(200, 10, 60) = '{"ok": []}'::JSONB, 'another organization Admin gets []: ' || pg_temp.p431_read(200, 10, 60)::TEXT);
  PERFORM pg_temp.p431_assert(pg_temp.p431_read(200, 20, 60) = '{"ok": []}'::JSONB, 'own org id + foreign lead gets []');
  PERFORM pg_temp.p431_assert(pg_temp.p431_read(400, 10, 60) = '{"ok": []}'::JSONB, 'no membership gets []');
  PERFORM pg_temp.p431_assert(pg_temp.p431_read(100, 10, 999) = '{"ok": []}'::JSONB, 'unknown lead gets []');
  PERFORM pg_temp.p431_assert(pg_temp.p431_call(pg_temp.p431_id(100)::TEXT,
    'platform.staff_lead_timeline_events_v1(NULL::UUID, NULL::UUID, NULL::TIMESTAMPTZ, NULL::TIMESTAMPTZ)') = '{"ok": []}'::JSONB, 'NULL arguments get []');
  FOREACH codes IN ARRAY ARRAY['anon', 'service_role'] LOOP
    r := pg_temp.p431_call(codes, format('platform.staff_lead_timeline_events_v1(%L::UUID, %L::UUID, NULL, NULL)', pg_temp.p431_id(10), pg_temp.p431_id(60)));
    PERFORM pg_temp.p431_assert(r->>'error' = '42501', codes || ' must not execute: ' || r::TEXT);
  END LOOP;

  -- (d) posture
  PERFORM pg_temp.p431_assert((SELECT prosecdef AND proconfig @> ARRAY['search_path=""'] FROM pg_proc
    WHERE oid = 'private.lead_timeline_events(uuid,uuid,timestamptz,timestamptz)'::regprocedure), 'private function is definer with an empty search_path');
  PERFORM pg_temp.p431_assert((SELECT NOT prosecdef FROM pg_proc
    WHERE oid = 'platform.staff_lead_timeline_events_v1(uuid,uuid,timestamptz,timestamptz)'::regprocedure), 'wrapper is invoker');
  PERFORM pg_temp.p431_assert(has_function_privilege('authenticated', 'platform.staff_lead_timeline_events_v1(uuid,uuid,timestamptz,timestamptz)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'platform.staff_lead_timeline_events_v1(uuid,uuid,timestamptz,timestamptz)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'private.lead_timeline_events(uuid,uuid,timestamptz,timestamptz)', 'EXECUTE')
    AND NOT has_function_privilege('service_role', 'private.lead_timeline_events(uuid,uuid,timestamptz,timestamptz)', 'EXECUTE'), 'grants');
END
$suite$;

SELECT 'A431_LEAD_TIMELINE_EVENTS_SUITE_PASSED' AS result;
ROLLBACK;
