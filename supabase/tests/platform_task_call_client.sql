\set ON_ERROR_STOP on
-- Boundary suite for the migration «клиент у задачи-звонка без лида» (platform_task_call_client). Its own synthetic
-- organizations; every number and name is invented.
--
-- Proves:
--  1. a telephony task without a lead link names the client: the client's open lead when there is one, otherwise name and phone;
--  2. an explicit lead link still decides alone: a closed door stays closed, the telephony record does not go around it;
--  3. no new access: without client.read or lead.read there is no name and no phone; the task itself still opens;
--  4. the old answer is intact: refs hold only tasks with a lead, so the code already released keeps working.
BEGIN;

DO $tcc_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$tcc_auth_role$;

CREATE FUNCTION pg_temp.tcc_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('50800000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.tcc_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'TCC: %', message; END IF;
END
$$;
-- Answer (or 'ERR <sqlstate>') of one statement under the given claims and database role.
CREATE FUNCTION pg_temp.tcc_run(p_claims TEXT, p_role TEXT, p_sql TEXT) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE answer TEXT;
BEGIN
  PERFORM set_config('request.jwt.claims', p_claims, TRUE);
  EXECUTE format('SET LOCAL ROLE %I', p_role);
  BEGIN
    EXECUTE p_sql INTO answer;
  EXCEPTION WHEN OTHERS THEN answer := 'ERR ' || SQLSTATE;
  END;
  RESET ROLE;
  RETURN answer;
END
$$;
GRANT EXECUTE ON FUNCTION pg_temp.tcc_id(INTEGER) TO authenticated;


-- ---------------------------------------------------------------------------
-- Fixture. Organization 1: 1 Admin (system), 2 no permission at all, 3 a salesperson (tasks, leads and clients of the whole
-- organization), 4 a member who may read tasks only, 6 a salesperson with own records only. Organization 2: 5 Admin.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE tcc_actors(n INTEGER, org INTEGER, coarse platform.business_role, claims TEXT);
INSERT INTO tcc_actors(n, org, coarse) VALUES (1, 1, 'admin'), (2, 1, NULL), (3, 1, NULL), (4, 1, NULL), (5, 2, 'admin'), (6, 1, NULL);
INSERT INTO platform.organizations(id, name) VALUES (pg_temp.tcc_id(1), 'TCC Fictional organization'),
  (pg_temp.tcc_id(2), 'TCC Other fictional organization');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.tcc_id(100 + n), 'tcc-' || n || '@example.invalid', '{}'::JSONB FROM tcc_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.tcc_id(200 + n), pg_temp.tcc_id(100 + n), 'TCC Actor ' || n, 'active', 1 FROM tcc_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  SELECT pg_temp.tcc_id(300 + a.n), pg_temp.tcc_id(a.org), pg_temp.tcc_id(200 + a.n), 'active', a.coarse,
    CASE WHEN a.coarse IS NULL THEN NULL ELSE (SELECT id FROM platform.role_bundle_versions
      WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1) END
  FROM tcc_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE
  WHERE id IN (pg_temp.tcc_id(301), pg_temp.tcc_id(305));
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.tcc_id(401), pg_temp.tcc_id(1), 'organization', pg_temp.tcc_id(1), 1),
  (pg_temp.tcc_id(402), pg_temp.tcc_id(2), 'organization', pg_temp.tcc_id(2), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id) VALUES
  (pg_temp.tcc_id(1), pg_temp.tcc_id(301), pg_temp.tcc_id(401), 1, 1, TRUE, 'system',
    'TCC synthetic organization scope', pg_temp.tcc_id(601)),
  (pg_temp.tcc_id(2), pg_temp.tcc_id(305), pg_temp.tcc_id(402), 1, 1, TRUE, 'system',
    'TCC synthetic other-organization scope', pg_temp.tcc_id(602));

SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.tcc_id(101),
  'claims', jsonb_build_object('sub', pg_temp.tcc_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS tcc_admin_setup \gset
CREATE TEMP TABLE tcc_roles(role_id UUID, member INTEGER, keys JSONB, request_base INTEGER);
INSERT INTO tcc_roles VALUES
  (pg_temp.tcc_id(1101), 3, '["client.read","lead.read","staff.task.complete","staff.task.read"]', 1110),
  (pg_temp.tcc_id(1102), 4, '["staff.task.complete","staff.task.read"]', 1120),
  (pg_temp.tcc_id(1103), 6, '["client.read","lead.read","staff.task.complete","staff.task.read"]', 1130);
CREATE TEMP TABLE tcc_versions AS SELECT m.id AS membership_id, p.access_version
  FROM platform.organization_memberships m JOIN platform.profiles p ON p.id = m.profile_id WHERE m.organization_id = pg_temp.tcc_id(1);
GRANT SELECT ON tcc_roles, tcc_versions TO authenticated;
SET LOCAL request.jwt.claims TO :'tcc_admin_setup';
SET LOCAL ROLE authenticated;
DO $tcc_roles$
DECLARE r RECORD; published JSONB;
BEGIN
  FOR r IN SELECT * FROM tcc_roles ORDER BY request_base LOOP
    PERFORM platform.staff_role_command(pg_temp.tcc_id(1), r.role_id, 0, 'create',
      jsonb_build_object('label', 'TCC role ' || r.member, 'description', 'TCC synthetic role', 'permissionKeys', r.keys),
      'TCC create role', pg_temp.tcc_id(r.request_base + 1));
    published := platform.staff_role_publish(pg_temp.tcc_id(1), r.role_id, 1,
      platform.staff_role_impact(pg_temp.tcc_id(1), r.role_id, 1) ->> 'impactFingerprint', 'TCC publish role', pg_temp.tcc_id(r.request_base + 2));
    PERFORM platform.staff_role_assignments_save(pg_temp.tcc_id(1), pg_temp.tcc_id(300 + r.member),
      (SELECT access_version FROM tcc_versions WHERE membership_id = pg_temp.tcc_id(300 + r.member)),
      jsonb_build_array(jsonb_build_object('roleId', r.role_id,
        'scope', CASE WHEN r.member = 6 THEN jsonb_build_object('kind', 'own', 'key', NULL, 'resourceKind', NULL)
          ELSE jsonb_build_object('kind', 'organization', 'key', pg_temp.tcc_id(1), 'resourceKind', NULL) END)),
      jsonb_build_array(jsonb_build_object('roleId', r.role_id, 'roleVersion', 2, 'bundleId', (published ->> 'bundleId')::UUID, 'bundleVersion', 1)),
      'TCC grant role', pg_temp.tcc_id(2000 + r.member));
  END LOOP;
END
$tcc_roles$;
RESET ROLE;

UPDATE tcc_actors a SET claims = (platform_private.custom_access_token_hook(jsonb_build_object(
  'user_id', pg_temp.tcc_id(100 + a.n),
  'claims', jsonb_build_object('sub', pg_temp.tcc_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT;
SELECT claims AS tcc_admin FROM tcc_actors WHERE n = 1 \gset
SELECT claims AS tcc_keyless FROM tcc_actors WHERE n = 2 \gset
SELECT claims AS tcc_sales FROM tcc_actors WHERE n = 3 \gset
SELECT claims AS tcc_tasks_only FROM tcc_actors WHERE n = 4 \gset
SELECT claims AS tcc_other_admin FROM tcc_actors WHERE n = 5 \gset

-- Clients: 4001 no lead at all; 4002 an open lead that appeared after the call; 4003 only a closed lead; 4004 no lead and no phone.
-- Tasks 420x follow the client's number; 4205 is a telephony task of client 4005 WITH a lead link to 4102; 4206 has neither.
-- 43xx: the same tasks with clients 401x for the member who may read tasks only.
SET LOCAL session_replication_role = replica;
INSERT INTO platform.clients(id, organization_id, display_name, normalized_name, phone, normalized_phone, lifecycle_state)
SELECT pg_temp.tcc_id(f.id), pg_temp.tcc_id(1), f.name, platform_private.normalize_person_name(f.name), f.phone,
  platform_private.normalize_person_phone(f.phone), 'active'
FROM (VALUES (4001, 'TCC Без лида', '+996700124664'), (4002, 'TCC Лид позже', '+996700124665'),
  (4003, 'TCC Лид закрыт', '+996700124666'), (4004, 'TCC Без номера', NULL), (4005, 'TCC Со связью', '+996700124667'),
  (4011, 'TCC Чужой 1', '+996700124671'), (4012, 'TCC Чужой 2', '+996700124672'), (4013, 'TCC Чужой 3', '+996700124673'),
  (4014, 'TCC Чужой 4', NULL), (4015, 'TCC Чужой 5', '+996700124675'), (4016, 'TCC Два лида', '+996700124676')) AS f(id, name, phone);
INSERT INTO platform.leads(id, organization_id, client_id, current_owner_membership_id, stage_key, source_key, lifecycle_state) VALUES
  (pg_temp.tcc_id(4102), pg_temp.tcc_id(1), pg_temp.tcc_id(4002), pg_temp.tcc_id(303), 'new', 'phone_call', 'open'),
  (pg_temp.tcc_id(4103), pg_temp.tcc_id(1), pg_temp.tcc_id(4003), pg_temp.tcc_id(303), 'new', 'other', 'disqualified');
INSERT INTO platform.leads(id, organization_id, client_id, current_owner_membership_id, stage_key, source_key, lifecycle_state, updated_at) VALUES
  (pg_temp.tcc_id(4116), pg_temp.tcc_id(1), pg_temp.tcc_id(4016), pg_temp.tcc_id(306), 'new', 'other', 'open', now() - INTERVAL '2 days'),
  (pg_temp.tcc_id(4117), pg_temp.tcc_id(1), pg_temp.tcc_id(4016), pg_temp.tcc_id(303), 'new', 'other', 'open', now() - INTERVAL '1 day');
INSERT INTO platform.staff_tasks(id, organization_id, creator_membership_id, assignee_membership_id, title)
  VALUES (pg_temp.tcc_id(4401), pg_temp.tcc_id(1), pg_temp.tcc_id(306), pg_temp.tcc_id(306), 'Перезвонить клиенту');
INSERT INTO platform.staff_tasks(id, organization_id, creator_membership_id, assignee_membership_id, title)
  SELECT pg_temp.tcc_id(base + k), pg_temp.tcc_id(1), pg_temp.tcc_id(m), pg_temp.tcc_id(m), 'Перезвонить клиенту'
  FROM (VALUES (4200, 303), (4300, 304)) AS o(base, m), generate_series(1, 6) AS k;
INSERT INTO platform_private.telephony_calls(id, organization_id, pbx_callid, direction, started_at, client_phone, created_via)
  SELECT pg_temp.tcc_id(5000 + base + k), pg_temp.tcc_id(1), 'tcc-' || base + k, 'out', now(), '+996700124664', 'webhook'
  FROM (VALUES (4200), (4300)) AS o(base), generate_series(1, 5) AS k;
INSERT INTO platform_private.telephony_task_links(organization_id, kind, task_id, call_id, client_id, scope_id)
  SELECT pg_temp.tcc_id(1), 'no_answer_callback', pg_temp.tcc_id(base + k), pg_temp.tcc_id(5000 + base + k),
    pg_temp.tcc_id(clients + k), pg_temp.tcc_id(clients + k)
  FROM (VALUES (4200, 4000), (4300, 4010)) AS o(base, clients), generate_series(1, 5) AS k;
INSERT INTO platform_private.telephony_calls(id, organization_id, pbx_callid, direction, started_at, client_phone, created_via)
  VALUES (pg_temp.tcc_id(9401), pg_temp.tcc_id(1), 'tcc-4401', 'out', now(), '+996700124676', 'webhook');
INSERT INTO platform_private.telephony_task_links(organization_id, kind, task_id, call_id, client_id, scope_id)
  VALUES (pg_temp.tcc_id(1), 'no_answer_callback', pg_temp.tcc_id(4401), pg_temp.tcc_id(9401), pg_temp.tcc_id(4016), pg_temp.tcc_id(4016));
INSERT INTO platform_private.staff_lead_task_links(request_id, organization_id, actor_membership_id, staff_task_id, lead_id, input, result)
  SELECT pg_temp.tcc_id(7000 + base), pg_temp.tcc_id(1), pg_temp.tcc_id(m), pg_temp.tcc_id(base + 5), pg_temp.tcc_id(4102), '{}'::JSONB, '{}'::JSONB
  FROM (VALUES (4200, 303), (4300, 304)) AS o(base, m);
SET LOCAL session_replication_role = origin;

CREATE FUNCTION pg_temp.tcc_context(p_claims TEXT, p_task INTEGER) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE answer TEXT := pg_temp.tcc_run(p_claims, 'authenticated', format('SELECT platform.staff_task_context(%L, %L)::TEXT', pg_temp.tcc_id(1), pg_temp.tcc_id(p_task)));
BEGIN
  RETURN CASE WHEN answer LIKE 'ERR %' THEN to_jsonb(answer) ELSE answer::JSONB END;
END
$$;
CREATE FUNCTION pg_temp.tcc_refs(p_claims TEXT, p_org INTEGER, p_base INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.tcc_run(p_claims, 'authenticated', format('SELECT platform.staff_task_lead_refs_v1(%L, %L)::TEXT', pg_temp.tcc_id(p_org),
    (SELECT array_agg(pg_temp.tcc_id(p_base + k)) FROM generate_series(1, 6) AS k)))::JSONB
$$;

-- ---------------------------------------------------------------------------
-- 1. The salesperson and the Admin see whom to call.
-- ---------------------------------------------------------------------------
DO $tcc_named$
DECLARE who TEXT; c JSONB; r JSONB;
BEGIN
  FOR who IN SELECT claims FROM tcc_actors WHERE n IN (1, 3) LOOP
    c := pg_temp.tcc_context(who, 4201);
    PERFORM pg_temp.tcc_assert(c -> 'lead_id' = 'null'::JSONB AND c -> 'client' = '{"name":"TCC Без лида","phone":"+996700124664"}'::JSONB,
      'no lead: the client''s name and phone: ' || c::TEXT);
    c := pg_temp.tcc_context(who, 4202);
    PERFORM pg_temp.tcc_assert(c ->> 'lead_id' = pg_temp.tcc_id(4102)::TEXT AND c -> 'lead_linked' = 'false'::JSONB AND c -> 'client' = 'null'::JSONB, 'the lead opened later is named: ' || c::TEXT);
    c := pg_temp.tcc_context(who, 4203);
    PERFORM pg_temp.tcc_assert(c -> 'lead_id' = 'null'::JSONB AND c -> 'client' ->> 'phone' = '+996700124666', 'a closed lead is not offered, the client is: ' || c::TEXT);
    c := pg_temp.tcc_context(who, 4204);
    PERFORM pg_temp.tcc_assert(c -> 'client' = '{"name":"TCC Без номера","phone":null}'::JSONB, 'no phone is null, not a placeholder: ' || c::TEXT);
    c := pg_temp.tcc_context(who, 4205);
    PERFORM pg_temp.tcc_assert(c ->> 'lead_id' = pg_temp.tcc_id(4102)::TEXT AND c -> 'lead_linked' = 'true'::JSONB AND c -> 'client' = 'null'::JSONB, 'an explicit lead link wins over the call: ' || c::TEXT);
    c := pg_temp.tcc_context(who, 4206);
    PERFORM pg_temp.tcc_assert(c -> 'lead_id' = 'null'::JSONB AND c -> 'client' = 'null'::JSONB AND c ? 'outcomes' AND c ? 'outcomes_truncated',
      'a task about nobody stays as it was: ' || c::TEXT);
    r := pg_temp.tcc_refs(who, 1, 4200);
    PERFORM pg_temp.tcc_assert(
      (SELECT array_agg(x ->> 'task_id' ORDER BY x ->> 'task_id') FROM jsonb_array_elements(r -> 'refs') x) = ARRAY[pg_temp.tcc_id(4202)::TEXT, pg_temp.tcc_id(4205)::TEXT]
      AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'refs') x WHERE x ->> 'lead_id' IS NULL)
      AND (SELECT array_agg(x ->> 'task_id' ORDER BY x ->> 'task_id') FROM jsonb_array_elements(r -> 'clients') x)
        = ARRAY[pg_temp.tcc_id(4201)::TEXT, pg_temp.tcc_id(4203)::TEXT, pg_temp.tcc_id(4204)::TEXT]
      AND r -> 'clients' @> jsonb_build_array(jsonb_build_object('task_id', pg_temp.tcc_id(4201), 'client_name', 'TCC Без лида', 'client_phone', '+996700124664')),
      'the batch: leads in refs, clients without a lead apart: ' || r::TEXT);
  END LOOP;
END
$tcc_named$;

-- ---------------------------------------------------------------------------
-- 2-3. No new access. The member who may read tasks only opens the task and learns nobody's name or phone, also when the task has a
-- lead link he may not follow.
-- ---------------------------------------------------------------------------
DO $tcc_closed$
DECLARE who TEXT := (SELECT claims FROM tcc_actors WHERE n = 4); c JSONB; k INTEGER;
BEGIN
  FOR k IN 1..6 LOOP
    c := pg_temp.tcc_context(who, 4300 + k);
    PERFORM pg_temp.tcc_assert(c ? 'outcomes' AND c -> 'lead_id' = 'null'::JSONB AND c -> 'client' = 'null'::JSONB,
      'tasks only: the task opens without a client, task ' || k || ': ' || c::TEXT);
  END LOOP;
  PERFORM pg_temp.tcc_assert(pg_temp.tcc_refs(who, 1, 4300) = '{"refs":[],"clients":[]}'::JSONB, 'tasks only: the batch names nobody');
END
$tcc_closed$;
SELECT pg_temp.tcc_assert(pg_temp.tcc_context(:'tcc_keyless', 4201) = '"ERR 42501"'::JSONB
  AND pg_temp.tcc_context(:'tcc_other_admin', 4201) = '"ERR 42501"'::JSONB
  AND pg_temp.tcc_refs(:'tcc_keyless', 1, 4200) = '{"refs":[],"clients":[]}'::JSONB
  AND pg_temp.tcc_refs(:'tcc_other_admin', 1, 4200) = '{"refs":[],"clients":[]}'::JSONB
  AND pg_temp.tcc_refs(:'tcc_other_admin', 2, 4200) = '{"refs":[],"clients":[]}'::JSONB
  AND pg_temp.tcc_run('{"role":"anon"}', 'anon', format('SELECT platform.staff_task_context(%L, %L)::TEXT', pg_temp.tcc_id(1), pg_temp.tcc_id(4201))) = 'ERR 42501',
  'a member without permissions, an Admin of another organization and an anonymous caller get nothing');

-- An explicit link to a lead the reader may not open: he may read the call's client, and still gets no name.
SET LOCAL session_replication_role = replica;
UPDATE platform_private.staff_lead_task_links SET lead_id = pg_temp.tcc_id(4199) WHERE staff_task_id = pg_temp.tcc_id(4205);
SET LOCAL session_replication_role = origin;
DO $tcc_link$
DECLARE c JSONB := pg_temp.tcc_context((SELECT claims FROM tcc_actors WHERE n = 3), 4205);
BEGIN
  PERFORM pg_temp.tcc_assert(c -> 'lead_id' = 'null'::JSONB AND c -> 'client' = 'null'::JSONB, 'a refused lead link is not bypassed through the call: ' || c::TEXT);
END
$tcc_link$;

-- Two open leads of one client: the newer one belongs to a colleague. The member who works with own records only gets his own lead,
-- the salesperson of the whole organization the newest.
DO $tcc_own$
DECLARE own JSONB := pg_temp.tcc_context((SELECT claims FROM tcc_actors WHERE n = 6), 4401);
  sales JSONB := pg_temp.tcc_context((SELECT claims FROM tcc_actors WHERE n = 3), 4401);
BEGIN
  PERFORM pg_temp.tcc_assert(own ->> 'lead_id' = pg_temp.tcc_id(4116)::TEXT, 'own records only: his own open lead: ' || own::TEXT);
  PERFORM pg_temp.tcc_assert(sales ->> 'lead_id' = pg_temp.tcc_id(4117)::TEXT, 'whole organization: the newest open lead: ' || sales::TEXT);
END
$tcc_own$;

SELECT 'TASK_CALL_CLIENT_SUITE_PASSED' AS tcc_suite_result;

ROLLBACK;
