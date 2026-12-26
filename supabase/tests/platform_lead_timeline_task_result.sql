\set ON_ERROR_STOP on
-- Boundary suite for migration 470 «Результат выполненной задачи в ленте лида» (владелец 26.12.2026). The runner invokes it
-- right after 470, matched by name. Isolated synthetic fixtures only, rolled back. Proven here:
--   (a) a result recorded by the real completion command reaches the `task_done` row of the lead timeline;
--   (b) a task completed without a result, and the `task_created` rows, carry no result;
--   (c) another organization's Admin still reads nothing.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

ALTER TABLE auth.users
  ADD COLUMN IF NOT EXISTS email_confirmed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS banned_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS is_anonymous BOOLEAN NOT NULL DEFAULT FALSE;

CREATE FUNCTION pg_temp.p470_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('47000000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.p470_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'P470: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.p470_call(p_who TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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
CREATE FUNCTION pg_temp.p470_org(p_org INTEGER, p_user INTEGER, p_name TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO platform.organizations (id, name) VALUES (pg_temp.p470_id(p_org), 'P470 organization ' || p_org);
  INSERT INTO platform.record_scopes (id, organization_id, scope_kind, scope_key, scope_version)
    VALUES (pg_temp.p470_id(p_org + 1), pg_temp.p470_id(p_org), 'organization', pg_temp.p470_id(p_org), 1);
  INSERT INTO auth.users (id, email, raw_user_meta_data)
    VALUES (pg_temp.p470_id(p_user), 'p470-' || p_user || '@example.invalid', '{}');
  INSERT INTO platform.profiles (id, auth_user_id, display_name, status, access_version)
    VALUES (pg_temp.p470_id(p_user + 1), pg_temp.p470_id(p_user), p_name, 'active', 1);
  INSERT INTO platform.organization_memberships (id, organization_id, profile_id, status, "current_role", current_bundle_id)
    VALUES (pg_temp.p470_id(p_user + 2), pg_temp.p470_id(p_org), pg_temp.p470_id(p_user + 1), 'active', 'admin',
      (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1));
  UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE id = pg_temp.p470_id(p_user + 2);
  INSERT INTO platform.membership_scope_assignments (id, organization_id, membership_id, scope_id, scope_version,
      assignment_version, granted, actor_kind, actor_profile_id, reason, request_id)
    VALUES (pg_temp.p470_id(p_user + 3), pg_temp.p470_id(p_org), pg_temp.p470_id(p_user + 2), pg_temp.p470_id(p_org + 1),
      1, 1, TRUE, 'system', NULL, 'P470 Admin authority fixture', pg_temp.p470_id(p_user + 4));
END
$$;
SELECT pg_temp.p470_org(10, 100, 'Бермет Синтетическая');
SELECT pg_temp.p470_org(20, 200, 'Чужой Администратор');
-- A second member of organization 10 who becomes the new responsible.
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES (pg_temp.p470_id(300), 'p470-300@example.invalid', '{}');
INSERT INTO platform.profiles (id, auth_user_id, display_name, status, access_version)
  VALUES (pg_temp.p470_id(301), pg_temp.p470_id(300), 'Айгерим Синтетическая', 'active', 1);
INSERT INTO platform.organization_memberships (id, organization_id, profile_id, status, "current_role", current_bundle_id)
  VALUES (pg_temp.p470_id(302), pg_temp.p470_id(10), pg_temp.p470_id(301), 'active', 'admin', (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1));
-- A caller who is a person but has no membership anywhere.
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES (pg_temp.p470_id(400), 'p470-400@example.invalid', '{}');

-- Two leads in organization 10.
INSERT INTO platform.clients (id, organization_id, display_name, normalized_name)
  VALUES (pg_temp.p470_id(50), pg_temp.p470_id(10), 'P470 client', platform_private.normalize_person_name('P470 client')),
         (pg_temp.p470_id(51), pg_temp.p470_id(10), 'P470 other client', platform_private.normalize_person_name('P470 other client'));
INSERT INTO platform.leads (id, organization_id, client_id, stage_key, source_key)
  VALUES (pg_temp.p470_id(60), pg_temp.p470_id(10), pg_temp.p470_id(50), 'qualified', 'manual'),
         (pg_temp.p470_id(61), pg_temp.p470_id(10), pg_temp.p470_id(51), 'new', 'manual');

CREATE FUNCTION pg_temp.p470_audit(p_n INTEGER, p_action TEXT, p_lead INTEGER, p_at TEXT, p_before JSONB, p_after JSONB,
  p_type TEXT DEFAULT 'lead')
RETURNS VOID LANGUAGE SQL AS $$
  INSERT INTO platform.audit_events (organization_id, actor_kind, actor_profile_id, actor_principal, action, resource_type,
      resource_id, before_state, after_state, reason, request_id, created_at, actor_membership_id)
  VALUES (pg_temp.p470_id(10), 'user', pg_temp.p470_id(101), 'auth:' || pg_temp.p470_id(100)::TEXT, p_action, p_type,
      pg_temp.p470_id(p_lead), p_before, p_after, 'P470 fixture', pg_temp.p470_id(1000 + p_n), p_at::TIMESTAMPTZ, pg_temp.p470_id(102))
$$;
-- 1: stage new -> qualified; 2: same stage, owner changes to Айгерим; 3: neither changes (next action only);
-- 4: sale conditions saved; 5: another lead's stage change.
SELECT pg_temp.p470_audit(1, 'lead.sales.workflow.changed', 60, '2026-10-06 04:00:00+00',
  jsonb_build_object('stage_key', 'new', 'current_owner_membership_id', pg_temp.p470_id(102)),
  jsonb_build_object('stage_key', 'qualified', 'current_owner_membership_id', pg_temp.p470_id(102)));
SELECT pg_temp.p470_audit(2, 'lead.sales.workflow.changed', 60, '2026-10-06 05:00:00+00',
  jsonb_build_object('stage_key', 'qualified', 'current_owner_membership_id', pg_temp.p470_id(102)),
  jsonb_build_object('stage_key', 'qualified', 'current_owner_membership_id', pg_temp.p470_id(302)));
SELECT pg_temp.p470_audit(3, 'lead.sales.workflow.changed', 60, '2026-10-06 05:30:00+00',
  jsonb_build_object('stage_key', 'qualified', 'current_owner_membership_id', pg_temp.p470_id(302), 'next_action_text', NULL),
  jsonb_build_object('stage_key', 'qualified', 'current_owner_membership_id', pg_temp.p470_id(302), 'next_action_text', 'x'));
SELECT pg_temp.p470_audit(4, 'lead.sale.conditions.save', 60, '2026-10-06 07:00:00+00', NULL, jsonb_build_object('revision', '2'));
SELECT pg_temp.p470_audit(5, 'lead.sales.workflow.changed', 61, '2026-10-06 04:10:00+00',
  jsonb_build_object('stage_key', 'new'), jsonb_build_object('stage_key', 'contacting'));

-- 6: the handoff of lead 60 (resource is the student case, the lead is in after_state); 7: the handoff of lead 61 (must not show on 60).
SELECT pg_temp.p470_audit(6, 'lead.admissions.handoff.completed', 70, '2026-10-06 09:00:00+00', NULL,
  jsonb_build_object('lead_id', pg_temp.p470_id(60), 'student_case_id', pg_temp.p470_id(70)), 'student_case');
SELECT pg_temp.p470_audit(7, 'lead.admissions.handoff.completed', 71, '2026-10-06 09:30:00+00', NULL,
  jsonb_build_object('lead_id', pg_temp.p470_id(61), 'student_case_id', pg_temp.p470_id(71)), 'student_case');

-- Two open tasks of lead 60: one is completed with a result through the real command (147), one without.
INSERT INTO platform.staff_tasks (id, organization_id, creator_membership_id, assignee_membership_id, title, status, version, created_at, updated_at)
  VALUES (pg_temp.p470_id(70), pg_temp.p470_id(10), pg_temp.p470_id(102), pg_temp.p470_id(102), 'Позвонить завтра', 'open', 1,
    '2026-10-06 06:00:00+00', '2026-10-06 06:00:00+00'),
         (pg_temp.p470_id(72), pg_temp.p470_id(10), pg_temp.p470_id(102), pg_temp.p470_id(102), 'Отправить подборку', 'open', 1,
    '2026-10-06 06:05:00+00', '2026-10-06 06:05:00+00');
INSERT INTO platform.staff_task_events (organization_id, staff_task_id, actor_membership_id, actor_profile_id, action, version,
    before_state, after_state, request_id, created_at)
  VALUES
  (pg_temp.p470_id(10), pg_temp.p470_id(70), pg_temp.p470_id(102), pg_temp.p470_id(101), 'create', 1, NULL,
    jsonb_build_object('title', 'Позвонить завтра', 'status', 'open'), pg_temp.p470_id(2001), '2026-10-06 06:00:00+00'),
  (pg_temp.p470_id(10), pg_temp.p470_id(72), pg_temp.p470_id(102), pg_temp.p470_id(101), 'create', 1, NULL,
    jsonb_build_object('title', 'Отправить подборку', 'status', 'open'), pg_temp.p470_id(2004), '2026-10-06 06:05:00+00');
INSERT INTO platform_private.staff_lead_task_links (request_id, organization_id, actor_membership_id, staff_task_id, lead_id, input, result)
  VALUES (pg_temp.p470_id(3001), pg_temp.p470_id(10), pg_temp.p470_id(102), pg_temp.p470_id(70), pg_temp.p470_id(60), '{}', '{}'),
         (pg_temp.p470_id(3002), pg_temp.p470_id(10), pg_temp.p470_id(102), pg_temp.p470_id(72), pg_temp.p470_id(60), '{}', '{}');

CREATE FUNCTION pg_temp.p470_read(p_user INTEGER, p_org INTEGER, p_lead INTEGER, p_from TEXT DEFAULT NULL, p_to TEXT DEFAULT NULL)
RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.p470_call(pg_temp.p470_id(p_user)::TEXT, format(
    'platform.staff_lead_timeline_events_v1(%L::UUID, %L::UUID, %L::TIMESTAMPTZ, %L::TIMESTAMPTZ)',
    pg_temp.p470_id(p_org), pg_temp.p470_id(p_lead), p_from, p_to))
$$;

DO $suite$
DECLARE r JSONB;
BEGIN
  r := pg_temp.p470_call(pg_temp.p470_id(100)::TEXT, format(
    'platform.complete_staff_task_with_result(%L::UUID, %L::UUID, %L::UUID, 1, %L)',
    pg_temp.p470_id(10), pg_temp.p470_id(2002), pg_temp.p470_id(70), 'Пока не берёт, перезвонить вечером'));
  PERFORM pg_temp.p470_assert(r ? 'ok', 'completion with a result failed: ' || r::TEXT);
  r := pg_temp.p470_call(pg_temp.p470_id(100)::TEXT, format(
    'platform.mutate_staff_task(%L::UUID, ''status'', %L::UUID, 1, %L::UUID, NULL, NULL, NULL, ''done'', NULL, NULL, NULL)',
    pg_temp.p470_id(10), pg_temp.p470_id(2005), pg_temp.p470_id(72)));
  PERFORM pg_temp.p470_assert(r ? 'ok', 'completion without a result failed: ' || r::TEXT);

  r := pg_temp.p470_read(100, 10, 60);
  PERFORM pg_temp.p470_assert(r ? 'ok', 'Admin read failed: ' || r::TEXT);
  PERFORM pg_temp.p470_assert((SELECT e->'payload'->>'result' FROM jsonb_array_elements(r->'ok') e
    WHERE e->>'code' = 'task_done' AND e->'payload'->>'title' = 'Позвонить завтра') = 'Пока не берёт, перезвонить вечером',
    'the result reaches the completion row: ' || r::TEXT);
  PERFORM pg_temp.p470_assert((SELECT count(*) FROM jsonb_array_elements(r->'ok') e
    WHERE e->>'code' = 'task_done' AND e->'payload'->>'title' = 'Отправить подборку' AND e->'payload'->>'result' IS NULL) = 1,
    'a completion without a result carries none');
  PERFORM pg_temp.p470_assert((SELECT count(*) FROM jsonb_array_elements(r->'ok') e
    WHERE e->>'code' = 'task_created' AND e->'payload'->>'result' IS NULL) = 2, 'creation rows carry no result');

  r := pg_temp.p470_read(200, 10, 60);
  PERFORM pg_temp.p470_assert(r->'ok' = '[]'::JSONB, 'another organization reads nothing: ' || r::TEXT);
END
$suite$;

SELECT 'A470_LEAD_TIMELINE_TASK_RESULT_SUITE_PASSED' AS result;
ROLLBACK;
