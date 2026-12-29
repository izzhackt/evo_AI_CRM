\set ON_ERROR_STOP on
-- Boundary suite of «телефон сотрудника в CRM» (platform_telephony_call_panel): live calls of the employee, a typed number,
-- the call list and attaching a call to a new lead. Real chain, one transaction rolled back, invented people and numbers;
-- calls arrive through the real PBX intake (telephony_receive_v1).
BEGIN;

SET LOCAL TIME ZONE 'UTC';

DO $t500_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$t500_auth_role$;

\echo T500_TELEPHONY_DIAL_SUITE_START

CREATE FUNCTION pg_temp.t500_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('50000000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.t500_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'T500: %', message; END IF;
END
$$;
-- The JSONB result of a statement run as a role with the given JWT claims, or {"error": "SQLSTATE:message"}.
CREATE FUNCTION pg_temp.t500_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; saved TEXT := current_setting('request.jwt.claims', TRUE);
BEGIN
  PERFORM set_config('request.jwt.claims', p_claims, TRUE);
  EXECUTE format('SET LOCAL ROLE %I', p_role);
  BEGIN
    EXECUTE p_sql INTO result;
  EXCEPTION WHEN OTHERS THEN
    result := jsonb_build_object('error', SQLSTATE || ':' || SQLERRM);
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', COALESCE(saved, ''), TRUE);
  RETURN COALESCE(result, 'null'::JSONB);
END
$$;
CREATE FUNCTION pg_temp.t500_code(p_answer JSONB) RETURNS TEXT LANGUAGE SQL IMMUTABLE AS $$
  SELECT CASE WHEN p_answer ? 'error' THEN split_part(p_answer ->> 'error', ':', 1) ELSE 'ok' END
$$;

-- ---------------------------------------------------------------------------
-- Fixture. Organization 1 (active), organization 2 (another tenant).
--   actor 1  org 1 Admin (system admin), not mapped
--   actor 2  org 1 manager A  — «Телефония — менеджер» + lead.read for department A; PBX user u9902
--   actor 3  org 1 manager A2 — the same, department A; NOT mapped at first
--   actor 4  org 1 manager B  — «Телефония — менеджер» + lead.read for department B; PBX user u9904
--   actor 5  org 1 supervisor — «Телефония — руководитель» + lead.read for the organization; PBX user u9905
--   actor 6  org 1 plain lead reader — lead.read for the organization, no telephony right
--   actor 7  org 1 Student
--   actor 8  org 1 staff without any role
--   actor 9  org 2 Admin (system admin)
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE t500_actors(n INTEGER PRIMARY KEY, org INTEGER, coarse platform.business_role, sysadmin BOOLEAN);
INSERT INTO t500_actors VALUES (1, 1, 'admin', TRUE), (2, 1, NULL, FALSE), (3, 1, NULL, FALSE), (4, 1, NULL, FALSE),
  (5, 1, NULL, FALSE), (6, 1, NULL, FALSE), (7, 1, 'student', FALSE), (8, 1, NULL, FALSE), (9, 2, 'admin', TRUE);
INSERT INTO platform.organizations(id, name, status) VALUES
  (pg_temp.t500_id(1), 'T500 Fictional organization', 'active'),
  (pg_temp.t500_id(2), 'T500 Other fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.t500_id(100 + n), 't500-' || n || '@example.invalid', '{}'::JSONB FROM t500_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.t500_id(200 + n), pg_temp.t500_id(100 + n), 'T500 Actor ' || n, 'active', 1 FROM t500_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  SELECT pg_temp.t500_id(300 + a.n), pg_temp.t500_id(a.org), pg_temp.t500_id(200 + a.n), 'active', a.coarse,
    CASE WHEN a.coarse IS NULL THEN NULL ELSE (SELECT id FROM platform.role_bundle_versions
      WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1) END
  FROM t500_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE
  WHERE id IN (SELECT pg_temp.t500_id(300 + n) FROM t500_actors WHERE sysadmin);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.t500_id(401), pg_temp.t500_id(1), 'organization', pg_temp.t500_id(1), 1),
  (pg_temp.t500_id(402), pg_temp.t500_id(2), 'organization', pg_temp.t500_id(2), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id) VALUES
  (pg_temp.t500_id(1), pg_temp.t500_id(301), pg_temp.t500_id(401), 1, 1, TRUE, 'system', 'T500 synthetic scope', pg_temp.t500_id(601)),
  (pg_temp.t500_id(2), pg_temp.t500_id(309), pg_temp.t500_id(402), 1, 1, TRUE, 'system', 'T500 synthetic scope', pg_temp.t500_id(602));
INSERT INTO platform.staff_departments(id, organization_id, name) VALUES
  (pg_temp.t500_id(901), pg_temp.t500_id(1), 'T500 Sales A'),
  (pg_temp.t500_id(903), pg_temp.t500_id(1), 'T500 Sales B');
INSERT INTO platform.staff_organizational_details(organization_id, membership_id, department_id) VALUES
  (pg_temp.t500_id(1), pg_temp.t500_id(302), pg_temp.t500_id(901)),
  (pg_temp.t500_id(1), pg_temp.t500_id(303), pg_temp.t500_id(901)),
  (pg_temp.t500_id(1), pg_temp.t500_id(304), pg_temp.t500_id(903));

SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.t500_id(101),
  'claims', jsonb_build_object('sub', pg_temp.t500_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS t500_admin_setup \gset

-- The real T2 provisioning creates the two telephony roles in every active organization.
SELECT platform_private.telephony_rights_provision('T500 provision') IS NOT NULL AS t500_provisioned \gset
SELECT pg_temp.t500_assert(:'t500_provisioned'::BOOLEAN, 'the T2 provisioning ran');

SELECT pg_temp.t500_assert(
  pg_temp.t500_call('authenticated', :'t500_admin_setup', format(
    $q$SELECT platform.staff_role_command(%L::UUID, %L::UUID, 0, 'create', %L::JSONB, 'T500 create role', %L::UUID)$q$,
    pg_temp.t500_id(1), pg_temp.t500_id(1101),
    jsonb_build_object('label', 'T500 lead access', 'description', 'T500 synthetic lead.read role',
      'permissionKeys', '["lead.read"]'::JSONB),
    pg_temp.t500_id(1111))) ->> 'status' = 'applied',
  'the Admin creates the lead.read role through the real RPC');
SELECT pg_temp.t500_call('authenticated', :'t500_admin_setup', format(
    $q$SELECT platform.staff_role_publish(%L::UUID, %L::UUID, 1, platform.staff_role_impact(%L::UUID, %L::UUID, 1) ->> 'impactFingerprint', 'T500 publish role', %L::UUID)$q$,
    pg_temp.t500_id(1), pg_temp.t500_id(1101), pg_temp.t500_id(1), pg_temp.t500_id(1101), pg_temp.t500_id(1112))) ->> 'status' AS t500_published \gset
SELECT pg_temp.t500_assert(:'t500_published' = 'applied', 'the Admin publishes the lead.read role');

CREATE FUNCTION pg_temp.t500_telrole(p_label TEXT) RETURNS UUID LANGUAGE SQL AS $$
  SELECT id FROM platform.staff_role_definitions WHERE organization_id = pg_temp.t500_id(1) AND label = p_label
$$;
CREATE FUNCTION pg_temp.t500_assign(p_actor INTEGER, p_req INTEGER, p_items JSONB) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE items JSONB; bindings JSONB; v_version BIGINT; v_claims TEXT;
BEGIN
  SELECT p.access_version INTO v_version FROM platform.profiles p WHERE p.id = pg_temp.t500_id(200 + p_actor);
  SELECT jsonb_agg(jsonb_build_object('roleId', r.id, 'scope', jsonb_build_object('kind', i.kind, 'key', i.scope_key,
      'resourceKind', NULL)) ORDER BY r.id),
    jsonb_agg(jsonb_build_object('roleId', r.id, 'roleVersion', r.version, 'bundleId', r.current_bundle_id,
      'bundleVersion', b.bundle_version) ORDER BY r.id)
  INTO items, bindings
  FROM jsonb_to_recordset(p_items) AS i(role_id UUID, kind TEXT, scope_key UUID)
  JOIN platform.staff_role_definitions r ON r.id = i.role_id
  JOIN platform.staff_role_bundle_bindings b ON b.organization_id = r.organization_id AND b.role_id = r.id
    AND b.bundle_id = r.current_bundle_id;
  v_claims := (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.t500_id(101),
    'claims', jsonb_build_object('sub', pg_temp.t500_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT;
  RETURN pg_temp.t500_call('authenticated', v_claims, format(
    'SELECT platform.staff_role_assignments_save(%L::UUID, %L::UUID, %s, %L::JSONB, %L::JSONB, %L, %L::UUID)',
    pg_temp.t500_id(1), pg_temp.t500_id(300 + p_actor), v_version, items, bindings, 'T500 assign',
    pg_temp.t500_id(5000 + p_req)));
END
$$;
SELECT pg_temp.t500_assert(
  pg_temp.t500_assign(2, 1, jsonb_build_array(
    jsonb_build_object('role_id', pg_temp.t500_telrole('Телефония — менеджер'), 'kind', 'organization', 'scope_key', pg_temp.t500_id(1)),
    jsonb_build_object('role_id', pg_temp.t500_id(1101), 'kind', 'department', 'scope_key', pg_temp.t500_id(901)))) ->> 'status' = 'applied'
  AND pg_temp.t500_assign(3, 2, jsonb_build_array(
    jsonb_build_object('role_id', pg_temp.t500_telrole('Телефония — менеджер'), 'kind', 'organization', 'scope_key', pg_temp.t500_id(1)),
    jsonb_build_object('role_id', pg_temp.t500_id(1101), 'kind', 'department', 'scope_key', pg_temp.t500_id(901)))) ->> 'status' = 'applied'
  AND pg_temp.t500_assign(4, 3, jsonb_build_array(
    jsonb_build_object('role_id', pg_temp.t500_telrole('Телефония — менеджер'), 'kind', 'organization', 'scope_key', pg_temp.t500_id(1)),
    jsonb_build_object('role_id', pg_temp.t500_id(1101), 'kind', 'department', 'scope_key', pg_temp.t500_id(903)))) ->> 'status' = 'applied'
  AND pg_temp.t500_assign(5, 4, jsonb_build_array(
    jsonb_build_object('role_id', pg_temp.t500_telrole('Телефония — руководитель'), 'kind', 'organization', 'scope_key', pg_temp.t500_id(1)),
    jsonb_build_object('role_id', pg_temp.t500_id(1101), 'kind', 'organization', 'scope_key', pg_temp.t500_id(1)))) ->> 'status' = 'applied'
  AND pg_temp.t500_assign(6, 5, jsonb_build_array(
    jsonb_build_object('role_id', pg_temp.t500_id(1101), 'kind', 'organization', 'scope_key', pg_temp.t500_id(1)))) ->> 'status' = 'applied',
  'the Admin assigns the telephony and lead.read roles through staff_role_assignments_save');

CREATE TEMP TABLE t500_claims(n INTEGER PRIMARY KEY, claims TEXT NOT NULL);
INSERT INTO t500_claims
  SELECT n, (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.t500_id(100 + n),
    'claims', jsonb_build_object('sub', pg_temp.t500_id(100 + n), 'role', 'authenticated'))) -> 'claims')::TEXT
  FROM generate_series(1, 9) n;
CREATE FUNCTION pg_temp.t500_as(p_actor INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.t500_call('authenticated', (SELECT c.claims FROM t500_claims c WHERE c.n = p_actor), p_sql)
$$;
CREATE FUNCTION pg_temp.t500_svc(p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.t500_call('service_role', '{"role":"service_role"}', p_sql)
$$;
CREATE FUNCTION pg_temp.t500_dial(p_actor INTEGER, p_lead INTEGER, p_req INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.t500_as(p_actor, format('SELECT platform.telephony_dial_begin_v1(%L::UUID, %L::UUID, %L::UUID)',
    pg_temp.t500_id(1), pg_temp.t500_id(5000 + p_lead), pg_temp.t500_id(9000 + p_req)))
$$;
CREATE FUNCTION pg_temp.t500_num(p_actor INTEGER, p_phone TEXT, p_req INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.t500_as(p_actor, format('SELECT platform.telephony_dial_number_v1(%L::UUID, %L, %L::UUID)',
    pg_temp.t500_id(1), p_phone, pg_temp.t500_id(9000 + p_req)))
$$;
CREATE FUNCTION pg_temp.t500_state(p_actor INTEGER, p_org INTEGER DEFAULT 1) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.t500_as(p_actor, format('SELECT platform.telephony_phone_state_v1(%L::UUID)', pg_temp.t500_id(p_org)))
$$;
CREATE FUNCTION pg_temp.t500_mine(p_actor INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.t500_as(p_actor, format('SELECT platform.telephony_my_calls_v1(%L::UUID, 30)', pg_temp.t500_id(1)))
$$;
-- A PBX message through the real intake (projection on): event or history.
CREATE FUNCTION pg_temp.t500_pbx(p_fields JSONB) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE r JSONB; saved TEXT := current_setting('request.jwt.claims', TRUE);
BEGIN
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', TRUE);
  r := platform.telephony_receive_v1(pg_temp.t500_id(1), gen_random_uuid(), p_fields ->> 'cmd', 'current',
    encode(sha256(gen_random_uuid()::TEXT::BYTEA), 'hex'), jsonb_strip_nulls(p_fields), NULL, NULL);
  PERFORM set_config('request.jwt.claims', COALESCE(saved, ''), TRUE);
  PERFORM pg_temp.t500_assert(r ->> 'projection' = 'projected', 'the PBX message was projected: ' || r::TEXT);
END
$$;
CREATE FUNCTION pg_temp.t500_ev(p_type TEXT, p_callid TEXT, p_user TEXT, p_phone TEXT, p_dir TEXT DEFAULT 'in') RETURNS VOID LANGUAGE SQL AS $$
  SELECT pg_temp.t500_pbx(jsonb_build_object('cmd', 'event', 'type', p_type, 'callid', p_callid, 'user', p_user, 'phone', p_phone,
    'direction', p_dir, 'telnum_name', 'T500 line'))
$$;
CREATE FUNCTION pg_temp.t500_hist(p_callid TEXT, p_user TEXT, p_phone TEXT, p_dir TEXT, p_status TEXT, p_dur INTEGER) RETURNS VOID LANGUAGE SQL AS $$
  SELECT pg_temp.t500_pbx(jsonb_build_object('cmd', 'history', 'type', p_dir, 'callid', p_callid, 'user', p_user, 'phone', p_phone,
    'status', p_status, 'start', to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYYMMDD"T"HH24MISS"Z"'), 'duration', p_dur, 'wait', 1))
$$;
CREATE FUNCTION pg_temp.t500_callid(p_callid TEXT) RETURNS UUID LANGUAGE SQL AS $$
  SELECT id FROM platform_private.telephony_calls WHERE organization_id = pg_temp.t500_id(1) AND pbx_callid = p_callid
$$;
-- One call of the phone state by its PBX id (the PBX history rounds the start to a second, so the order is not a proof).
CREATE FUNCTION pg_temp.t500_win(p_actor INTEGER, p_callid TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT c FROM jsonb_array_elements(pg_temp.t500_state(p_actor) -> 'calls') c WHERE c ->> 'callId' = pg_temp.t500_callid(p_callid)::TEXT
$$;
-- Passes time for the dial windows.
CREATE FUNCTION pg_temp.t500_age(p_by INTERVAL) RETURNS VOID LANGUAGE SQL AS $$
  UPDATE platform_private.telephony_dial_requests SET created_at = created_at - p_by, updated_at = updated_at - p_by
$$;

-- ---------------------------------------------------------------------------
-- Clients and leads. The phone of the client is what the dial uses.
--   lead 1  client 1  +996 700 000 001   owner manager A (department A)   — the lead under test
--   lead 2  client 2  +996 700 000 002   owner manager B (department B)
--   lead 3  client 3  no phone           owner A
--   lead 4  client 4  bare 555 281 777   owner A (a national number without a country: ambiguous)
--   lead 5  client 5  +7 701 123 45 67   owner A (a country outside the default prefixes)
--   lead 6  client 6  +996 900 123 456   owner A (premium range)
--   lead 7  client 7  +996 800 123 456   owner A (service range)
--   lead 8  client 8  +1 900 555 0100    owner A (premium range of a country that may be allowed)
--   lead 9  client 9  +996 700 000 009   owner A (a plain valid number for the limits)
--   lead 10 client 10 +996 700 000 010   org 2
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE t500_cl(n INTEGER PRIMARY KEY, org INTEGER, phone TEXT, owner INTEGER);
INSERT INTO t500_cl VALUES
  (1, 1, '+996 700 000 001', 302), (2, 1, '+996 700 000 002', 304), (3, 1, NULL, 302), (4, 1, '555 281 777', 302),
  (5, 1, '+7 701 123 45 67', 302), (6, 1, '+996 900 123 456', 302), (7, 1, '+996 800 123 456', 302),
  (8, 1, '+1 900 555 0100', 302), (9, 1, '+996 700 000 009', 302), (10, 2, '+996 700 000 010', 309);
INSERT INTO platform.clients(id, organization_id, display_name, normalized_name, phone, normalized_phone, lifecycle_state)
  SELECT pg_temp.t500_id(4000 + n), pg_temp.t500_id(org), 'T500 Client ' || n,
    platform_private.normalize_person_name('T500 Client ' || n), phone,
    CASE WHEN phone IS NULL THEN NULL ELSE platform_private.normalize_person_phone(phone) END, 'active'
  FROM t500_cl;
INSERT INTO platform.leads(id, organization_id, client_id, current_owner_membership_id, stage_key, source_key, lifecycle_state)
  SELECT pg_temp.t500_id(5000 + n), pg_temp.t500_id(org), pg_temp.t500_id(4000 + n), pg_temp.t500_id(owner), 'new', 'website', 'open'
  FROM t500_cl;

-- PBX users (§6.3): manager A, manager B and the supervisor are mapped; A2 and the Admin are not.
INSERT INTO platform_private.telephony_extensions(organization_id, pbx_user, extension, pbx_display_name, membership_id, active) VALUES
  (pg_temp.t500_id(1), 'u9902', '902', 'T500 PBX A', pg_temp.t500_id(302), TRUE),
  (pg_temp.t500_id(1), 'u9904', '904', 'T500 PBX B', pg_temp.t500_id(304), TRUE),
  (pg_temp.t500_id(1), 'u9905', '905', 'T500 PBX S', pg_temp.t500_id(305), TRUE),
  (pg_temp.t500_id(1), 'u9903', '903', 'T500 PBX A2 (not mapped)', NULL, TRUE),
  (pg_temp.t500_id(1), 'u9906', '906', 'T500 PBX old A2', pg_temp.t500_id(303), FALSE);

-- ---------------------------------------------------------------------------
-- 1. The switches and the rights.
-- ---------------------------------------------------------------------------
SELECT pg_temp.t500_assert(pg_temp.t500_state(2) = jsonb_build_object('enabled', FALSE, 'mapped', FALSE, 'canDial', FALSE,
    'missed', 0, 'dial', NULL, 'calls', '[]'::JSONB)
  AND pg_temp.t500_code(pg_temp.t500_num(2, '+996 700 123 456', 1)) = '55000'
  AND pg_temp.t500_code(pg_temp.t500_mine(2)) = '55000',
  'without a settings row there is no phone, no typed dial and no call list');
INSERT INTO platform_private.telephony_settings(organization_id, ui_enabled, dial_enabled, projection_enabled)
  VALUES (pg_temp.t500_id(1), TRUE, TRUE, TRUE);
SELECT pg_temp.t500_assert((pg_temp.t500_state(2) ->> 'mapped')::BOOLEAN AND (pg_temp.t500_state(2) ->> 'canDial')::BOOLEAN
  AND (pg_temp.t500_state(3) ->> 'enabled')::BOOLEAN AND NOT (pg_temp.t500_state(3) ->> 'mapped')::BOOLEAN,
  'a mapped employee has a phone; an employee without an extension sees that he has none');
SELECT pg_temp.t500_assert(NOT (pg_temp.t500_state(6) ->> 'enabled')::BOOLEAN
  AND pg_temp.t500_code(pg_temp.t500_num(6, '+996 700 123 456', 1)) = '42501'
  AND pg_temp.t500_code(pg_temp.t500_mine(6)) = '42501'
  AND pg_temp.t500_code(pg_temp.t500_state(7)) = '42501'
  AND pg_temp.t500_code(pg_temp.t500_num(7, '+996 700 123 456', 1)) = '42501'
  AND pg_temp.t500_code(pg_temp.t500_state(9)) = '42501'
  AND pg_temp.t500_code(pg_temp.t500_num(9, '+996 700 123 456', 1)) = '42501',
  'a reader without the telephony right, a Student and another organization get nothing');

-- ---------------------------------------------------------------------------
-- 2. A typed number: checks, whose client, idempotency, limits shared with the card dial, journal.
-- ---------------------------------------------------------------------------
SELECT pg_temp.t500_num(2, '0700 555 001', 10) AS t500_a \gset
SELECT pg_temp.t500_assert(:'t500_a'::JSONB ->> 'status' = 'accepted'
  AND (SELECT d.manual AND d.client_phone = '+996700555001' AND d.client_id IS NULL AND d.lead_id IS NULL AND d.pbx_user = 'u9902'
    FROM platform_private.telephony_dial_requests d WHERE d.id = (:'t500_a'::JSONB ->> 'dialRequestId')::UUID),
  'a national number is normalised and dialled without a client');
SELECT pg_temp.t500_assert(pg_temp.t500_num(2, '+996 (700) 555-001', 10) ->> 'status' = 'replayed'
  AND pg_temp.t500_code(pg_temp.t500_num(2, '+996700555002', 10)) = 'PT409'
  AND pg_temp.t500_code(pg_temp.t500_dial(2, 1, 10)) = 'PT409',
  'the same request replays; another number or a card dial under the same id is a conflict');
SELECT pg_temp.t500_assert(pg_temp.t500_num(2, '+996700555002', 11) ->> 'code' = 'rate_gap'
  AND pg_temp.t500_dial(2, 1, 12) ->> 'code' = 'rate_gap', 'the pause between dials is one for typed and card numbers');
SELECT pg_temp.t500_age(INTERVAL '10 minutes');
SELECT pg_temp.t500_assert(pg_temp.t500_num(2, 'abc', 13) ->> 'code' = 'number_invalid'
  AND pg_temp.t500_num(2, '112', 14) ->> 'code' = 'number_invalid'
  AND pg_temp.t500_num(2, '+77011234567', 15) ->> 'code' = 'prefix_not_allowed'
  AND pg_temp.t500_num(2, '+996900123456', 16) ->> 'code' = 'number_blocked'
  AND pg_temp.t500_num(3, '+996700555003', 17) ->> 'code' = 'not_mapped'
  AND pg_temp.t500_num(2, 'abc', 13) ->> 'status' = 'replayed'
  AND pg_temp.t500_code(pg_temp.t500_num(2, repeat('1', 41), 18)) = '22023'
  AND pg_temp.t500_code(pg_temp.t500_num(2, ' ', 18)) = '22023',
  'a bad, short, foreign or premium number and an employee without an extension are refused with a code');
SELECT pg_temp.t500_num(2, '+996700000001', 20) AS t500_b \gset
SELECT pg_temp.t500_age(INTERVAL '10 minutes');
SELECT pg_temp.t500_num(2, '+996700000002', 21) AS t500_c \gset
SELECT pg_temp.t500_assert(
  (SELECT d.lead_id = pg_temp.t500_id(5001) AND d.client_id = pg_temp.t500_id(4001) FROM platform_private.telephony_dial_requests d
    WHERE d.id = (:'t500_b'::JSONB ->> 'dialRequestId')::UUID)
  AND (SELECT d.lead_id IS NULL AND d.client_id IS NULL FROM platform_private.telephony_dial_requests d
    WHERE d.id = (:'t500_c'::JSONB ->> 'dialRequestId')::UUID)
  AND (SELECT count(*) FROM jsonb_object_keys(:'t500_c'::JSONB)) = 2,
  'a typed number of an own lead is bound to it; a foreign client is neither bound nor revealed');
SELECT pg_temp.t500_age(INTERVAL '10 minutes');
UPDATE platform_private.telephony_settings SET limit_user_day = 3 WHERE organization_id = pg_temp.t500_id(1);
SELECT pg_temp.t500_assert(pg_temp.t500_num(2, '+996700555004', 22) ->> 'code' = 'limit_user_day'
  AND pg_temp.t500_dial(2, 1, 23) ->> 'code' = 'limit_user_day', 'the day limit counts typed and card dials together');
UPDATE platform_private.telephony_settings SET limit_user_day = 150, outbound_paused = TRUE WHERE organization_id = pg_temp.t500_id(1);
SELECT pg_temp.t500_assert(pg_temp.t500_code(pg_temp.t500_num(2, '+996700555004', 24)) = '55000'
  AND (pg_temp.t500_state(2) ->> 'enabled')::BOOLEAN AND NOT (pg_temp.t500_state(2) ->> 'canDial')::BOOLEAN,
  'a pause of outgoing calls refuses the dial, the phone still shows incoming calls');
UPDATE platform_private.telephony_settings SET outbound_paused = FALSE WHERE organization_id = pg_temp.t500_id(1);
SELECT pg_temp.t500_assert((SELECT count(*) > 0 AND count(*) FILTER (WHERE a.after_state::TEXT LIKE '%7005550%' OR a.after_state::TEXT LIKE '%u9902%') = 0
  FROM platform.audit_events a WHERE a.action = 'telephony.dial' AND a.organization_id = pg_temp.t500_id(1)),
  'typed dials are journalled without the number and the PBX login');
SELECT pg_temp.t500_assert((SELECT count(*) FROM generate_series(1, 25) n
    WHERE pg_temp.t500_code(pg_temp.t500_num(4, 'abc', 100 + n)) = 'PT429') = 5, 'at most twenty recorded refusals per minute');
SELECT pg_temp.t500_assert(pg_temp.t500_dial(2, 1, 30) ->> 'status' = 'accepted'
  AND pg_temp.t500_code(pg_temp.t500_dial(2, 2, 31)) = 'P0002'
  AND pg_temp.t500_dial(2, 3, 32) ->> 'code' = 'lead_no_phone', 'the card dial answers as before');

-- ---------------------------------------------------------------------------
-- 3. Dial in progress: before any PBX event, then the call itself.
-- ---------------------------------------------------------------------------
SELECT pg_temp.t500_state(2) AS t500_d \gset
SELECT pg_temp.t500_assert(:'t500_d'::JSONB -> 'dial' ->> 'phone' = '+996 700 00 00 01'
  AND :'t500_d'::JSONB -> 'dial' -> 'contact' ->> 'name' = 'T500 Client 1' AND :'t500_d'::JSONB -> 'calls' = '[]'::JSONB
  AND pg_temp.t500_state(4) -> 'dial' = 'null'::JSONB, 'the dial without a PBX event is visible to its author only');
SELECT pg_temp.t500_ev('OUTGOING', 'o-1', 'u9902', '996700000001', 'out');
SELECT pg_temp.t500_state(2) AS t500_e \gset
SELECT pg_temp.t500_assert(:'t500_e'::JSONB -> 'dial' = 'null'::JSONB AND :'t500_e'::JSONB -> 'calls' -> 0 ->> 'phase' = 'dialing'
  AND :'t500_e'::JSONB -> 'calls' -> 0 ->> 'direction' = 'out', 'the PBX event replaces the dial');
SELECT pg_temp.t500_ev('COMPLETED', 'o-1', 'u9902', '996700000001', 'out');
SELECT pg_temp.t500_assert((SELECT c ->> 'phase' = 'ended' AND c -> 'outcome' = 'null'::JSONB
  FROM (SELECT pg_temp.t500_win(2, 'o-1') AS c) x), 'the outcome is unknown until the PBX history arrives');
SELECT pg_temp.t500_hist('o-1', 'u9902', '996700000001', 'out', 'NoAnswer', 0);
SELECT pg_temp.t500_assert((SELECT c ->> 'phase' = 'ended' AND c ->> 'outcome' = 'missed' AND NOT (c ->> 'resultEditable')::BOOLEAN
  FROM (SELECT pg_temp.t500_win(2, 'o-1') AS c) x), 'an unanswered outgoing call says so and takes no result');

-- ---------------------------------------------------------------------------
-- 4. Incoming: a known caller. Only the employee whose extension rings sees it.
-- ---------------------------------------------------------------------------
SELECT pg_temp.t500_ev('INCOMING', 'i-1', 'u9902', '996700000009');
SELECT pg_temp.t500_win(2, 'i-1') AS t500_f \gset
SELECT pg_temp.t500_assert(:'t500_f'::JSONB ->> 'phase' = 'ringing' AND :'t500_f'::JSONB ->> 'phone' = '+996 700 00 00 09'
  AND :'t500_f'::JSONB ->> 'line' = 'T500 line'
  AND :'t500_f'::JSONB -> 'contact' = jsonb_build_object('kind', 'known', 'name', 'T500 Client 9', 'leadId', pg_temp.t500_id(5009),
    'stage', 'new', 'ownerName', 'T500 Actor 2'), 'the ringing employee sees the caller, the lead, the stage and the owner');
SELECT pg_temp.t500_assert((SELECT bool_and(pg_temp.t500_state(n) -> 'calls' = '[]'::JSONB) FROM unnest(ARRAY[1, 3, 4, 5]) n),
  'nobody else sees the ringing call, the Admin and the supervisor included');
SELECT pg_temp.t500_ev('ACCEPTED', 'i-1', 'u9902', '996700000009');
SELECT pg_temp.t500_assert((SELECT c ->> 'phase' = 'talking' AND c ->> 'acceptedAt' IS NOT NULL
  FROM (SELECT pg_temp.t500_win(2, 'i-1') AS c) x), 'the taken call is a conversation with its start');
SELECT pg_temp.t500_ev('COMPLETED', 'i-1', 'u9902', '996700000009');
SELECT pg_temp.t500_hist('i-1', 'u9902', '996700000009', 'in', 'Success', 30);
SELECT pg_temp.t500_assert((SELECT c ->> 'phase' = 'ended' AND c ->> 'outcome' = 'answered' AND (c ->> 'resultEditable')::BOOLEAN
  FROM (SELECT pg_temp.t500_win(2, 'i-1') AS c) x), 'an ended conversation asks for its result');
SELECT pg_temp.t500_assert(pg_temp.t500_as(2, format('SELECT platform.telephony_set_result_v1(%L::UUID, %L::UUID, %L, NULL)',
    pg_temp.t500_id(1), pg_temp.t500_callid('i-1'), 'reached')) ->> 'status' = 'saved'
  AND pg_temp.t500_win(2, 'i-1') ->> 'resultCode' = 'reached', 'the result is saved and shown');

-- ---------------------------------------------------------------------------
-- 5. A client whose lead the employee may not read; a lost final event.
-- ---------------------------------------------------------------------------
SELECT pg_temp.t500_ev('INCOMING', 'i-2', 'u9902', '996700000002');
SELECT pg_temp.t500_assert((SELECT c -> 'contact' = jsonb_build_object('kind', 'hidden', 'name', NULL, 'leadId', NULL, 'stage', NULL, 'ownerName', NULL)
    AND NOT (c ->> 'linkable')::BOOLEAN FROM (SELECT pg_temp.t500_win(2, 'i-2') AS c) x), 'a hidden client is a number without a name');
UPDATE platform_private.telephony_calls SET last_message_at = clock_timestamp() - INTERVAL '3 minutes' WHERE pbx_callid = 'i-2';
UPDATE platform_private.telephony_call_legs SET leg_started_at = clock_timestamp() - INTERVAL '3 minutes' WHERE call_id = pg_temp.t500_callid('i-2');
SELECT pg_temp.t500_assert((SELECT count(*) FROM jsonb_array_elements(pg_temp.t500_state(2) -> 'calls') c WHERE c ->> 'phase' = 'ringing') = 0,
  'a call whose end the PBX never told stops ringing after two minutes');

-- ---------------------------------------------------------------------------
-- 6. An unknown caller: missed, counted until somebody calls back; linked after the lead is created.
-- ---------------------------------------------------------------------------
SELECT pg_temp.t500_ev('INCOMING', 'i-3', 'u9902', '996700777001');
SELECT pg_temp.t500_assert((SELECT c -> 'contact' ->> 'kind' = 'unknown' AND (c ->> 'linkable')::BOOLEAN
  FROM (SELECT pg_temp.t500_win(2, 'i-3') AS c) x), 'an unknown caller is unknown');
SELECT pg_temp.t500_assert(pg_temp.t500_as(2, format('SELECT platform.telephony_link_call_v1(%L::UUID, %L::UUID)', pg_temp.t500_id(1),
    pg_temp.t500_callid('i-3'))) ->> 'status' = 'unmatched'
  AND pg_temp.t500_code(pg_temp.t500_as(4, format('SELECT platform.telephony_link_call_v1(%L::UUID, %L::UUID)', pg_temp.t500_id(1),
    pg_temp.t500_callid('i-3')))) = 'P0002'
  AND pg_temp.t500_code(pg_temp.t500_as(6, format('SELECT platform.telephony_link_call_v1(%L::UUID, %L::UUID)', pg_temp.t500_id(1),
    pg_temp.t500_callid('i-3')))) = '42501', 'only the participant links, and only to a client that exists');
SELECT pg_temp.t500_ev('CANCELLED', 'i-3', 'u9902', '996700777001');
SELECT pg_temp.t500_hist('i-3', 'u9902', '996700777001', 'in', 'missed', 12);
SELECT pg_temp.t500_assert((pg_temp.t500_state(2) ->> 'missed')::INTEGER = 1 AND (pg_temp.t500_state(4) ->> 'missed')::INTEGER = 0
  AND (SELECT count(*) FROM jsonb_array_elements(pg_temp.t500_state(2) -> 'calls') c WHERE c ->> 'callId' = pg_temp.t500_callid('i-3')::TEXT) = 0
  AND (SELECT m ->> 'kind' = 'missed' AND (m ->> 'open')::BOOLEAN FROM jsonb_array_elements(pg_temp.t500_mine(2)) m
    WHERE m ->> 'callId' = pg_temp.t500_callid('i-3')::TEXT), 'a missed call leaves the window and waits for a call back');
INSERT INTO platform.clients(id, organization_id, display_name, normalized_name, phone, normalized_phone, lifecycle_state) VALUES
  (pg_temp.t500_id(4077), pg_temp.t500_id(1), 'T500 New caller', platform_private.normalize_person_name('T500 New caller'), '0700777001',
    platform_private.normalize_person_phone('0700777001'), 'active');
INSERT INTO platform.leads(id, organization_id, client_id, current_owner_membership_id, stage_key, source_key, lifecycle_state) VALUES
  (pg_temp.t500_id(5077), pg_temp.t500_id(1), pg_temp.t500_id(4077), pg_temp.t500_id(302), 'new', 'phone_call', 'open');
SELECT pg_temp.t500_assert(pg_temp.t500_as(2, format('SELECT platform.telephony_link_call_v1(%L::UUID, %L::UUID)', pg_temp.t500_id(1),
    pg_temp.t500_callid('i-3'))) ->> 'status' = 'linked', 'the new lead takes its call');
SELECT pg_temp.t500_assert((SELECT c.client_id = pg_temp.t500_id(4077) AND c.lead_id = pg_temp.t500_id(5077) AND c.match_state = 'matched'
    FROM platform_private.telephony_calls c WHERE c.id = pg_temp.t500_callid('i-3'))
  AND pg_temp.t500_as(2, format('SELECT platform.telephony_link_call_v1(%L::UUID, %L::UUID)', pg_temp.t500_id(1),
    pg_temp.t500_callid('i-3'))) ->> 'status' = 'unchanged', 'after the lead is created its call is attached once');
SELECT pg_temp.t500_ev('OUTGOING', 'o-2', 'u9902', '996700777001', 'out');
SELECT pg_temp.t500_assert((pg_temp.t500_state(2) ->> 'missed')::INTEGER = 0, 'a call back clears the missed caller');

-- ---------------------------------------------------------------------------
-- 7. A colleague took a group call: it stops ringing here and is not a missed call.
-- ---------------------------------------------------------------------------
SELECT pg_temp.t500_ev('INCOMING', 'g-1', 'u9902', '996700888001');
SELECT pg_temp.t500_ev('INCOMING', 'g-1', 'u9904', '996700888001');
SELECT pg_temp.t500_assert(pg_temp.t500_win(2, 'g-1') ->> 'phase' = 'ringing' AND pg_temp.t500_win(4, 'g-1') ->> 'phase' = 'ringing',
  'a group call rings for every ringing employee');
SELECT pg_temp.t500_ev('ACCEPTED', 'g-1', 'u9904', '996700888001');
SELECT pg_temp.t500_assert((SELECT count(*) FROM jsonb_array_elements(pg_temp.t500_state(2) -> 'calls') c WHERE c ->> 'phase' = 'ringing') = 0
  AND pg_temp.t500_win(4, 'g-1') ->> 'phase' = 'talking', 'the taken call stops ringing for the others');

-- ---------------------------------------------------------------------------
-- 8. No answer carries a PBX login, a PBX call id or a raw link; reads work in a read-only transaction («Смотреть как»).
-- ---------------------------------------------------------------------------
SELECT pg_temp.t500_assert((pg_temp.t500_state(2)::TEXT || pg_temp.t500_mine(2)::TEXT) !~ 'u990|"o-1"|"i-1"|https?:', 'nothing technical leaks');
SELECT pg_temp.t500_assert((SELECT bool_and(p.provolatile = 's') FROM pg_proc p
  WHERE p.oid IN ('platform.telephony_phone_state_v1(uuid)'::REGPROCEDURE, 'platform.telephony_my_calls_v1(uuid,integer)'::REGPROCEDURE)),
  'the two reads are STABLE');

\echo TELEPHONY_PHONE_SUITE_PASSED
ROLLBACK;
