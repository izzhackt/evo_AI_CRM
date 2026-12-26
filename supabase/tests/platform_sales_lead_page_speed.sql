\set ON_ERROR_STOP on
-- Boundary suite for migration 477 «Воронка продаж открывается быстрее» (владелец 27.12.2026): private.staff_sales_lead_page
-- reads the WhatsApp chat links and the open duplicate candidates once per page instead of once per lead. Runs right after
-- 477, matched by name, in one transaction that is rolled back; synthetic data only. Proves, for the admin, a sales member
-- reading by department, a member who may read leads but not chats and a member without lead.read: every page, filter and
-- cursor equals the body as it stood before (private.s477_old_sales_lead_page, md5 pinned), errors included; and the three
-- rewritten values are what the fixture says (bound and history-imported chats count, unbound, outgoing, API, unverified,
-- provider-linked, another client's or a client-less lead's chats do not; only open duplicate pairs count, on both sides).
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo A477_SALES_LEAD_PAGE_SPEED_SUITE_START

\ir platform_sales_lead_page_speed_old_body.sql

CREATE FUNCTION pg_temp.a477_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('47700000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.a477_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A477: %', message; END IF;
END
$$;
SELECT pg_temp.a477_assert((SELECT md5(prosrc) FROM pg_catalog.pg_proc WHERE oid =
    'private.s477_old_sales_lead_page(integer,timestamp with time zone,uuid,text,text,text,uuid,text,text)'::REGPROCEDURE)
  = 'a3e8e5967c24735cc63b009d0d278386', 'the old body is the one that was released');

-- Members: 1 system admin; 2 reads leads and chats by department A; 6 reads leads (whole organization) but no chats;
-- 8 has no role. 7 only owns leads and chats (department B).
INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.a477_id(1), 'A477 Fictional organization', 'active');
CREATE TEMP TABLE a477_actors(n INTEGER PRIMARY KEY, claims TEXT);
INSERT INTO a477_actors(n) VALUES (1), (2), (6), (7), (8);
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a477_id(100 + n), 'a477-' || n || '@example.invalid', '{}'::JSONB FROM a477_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a477_id(200 + n), pg_temp.a477_id(100 + n), 'A477 Actor ' || n, 'active', 1 FROM a477_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  SELECT pg_temp.a477_id(300 + n), pg_temp.a477_id(1), pg_temp.a477_id(200 + n), 'active',
    CASE WHEN n = 1 THEN 'admin'::platform.business_role END,
    CASE WHEN n = 1 THEN (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published'
      ORDER BY version DESC LIMIT 1) END
  FROM a477_actors;
UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE id = pg_temp.a477_id(301);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.a477_id(401), pg_temp.a477_id(1), 'organization', pg_temp.a477_id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  VALUES (pg_temp.a477_id(1), pg_temp.a477_id(301), pg_temp.a477_id(401), 1, 1, TRUE, 'system',
    'A477 synthetic organization scope', pg_temp.a477_id(601));
INSERT INTO platform.staff_departments(id, organization_id, name) VALUES
  (pg_temp.a477_id(901), pg_temp.a477_id(1), 'A477 Sales A'), (pg_temp.a477_id(903), pg_temp.a477_id(1), 'A477 Sales B');
INSERT INTO platform.staff_organizational_details(organization_id, membership_id, department_id) VALUES
  (pg_temp.a477_id(1), pg_temp.a477_id(302), pg_temp.a477_id(901)),
  (pg_temp.a477_id(1), pg_temp.a477_id(307), pg_temp.a477_id(903));

-- Roles and grants through the product commands, as the admin.
SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a477_id(101),
  'claims', jsonb_build_object('sub', pg_temp.a477_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS a477_admin \gset
SET LOCAL request.jwt.claims TO :'a477_admin';
CREATE TEMP TABLE a477_versions AS SELECT m.id AS membership_id, p.access_version
  FROM platform.organization_memberships m JOIN platform.profiles p ON p.id = m.profile_id
  WHERE m.organization_id = pg_temp.a477_id(1);
GRANT SELECT ON a477_versions TO authenticated;
GRANT EXECUTE ON FUNCTION pg_temp.a477_id(INTEGER) TO authenticated;
SET LOCAL ROLE authenticated;
DO $a477_roles$
DECLARE r RECORD; published JSONB;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    (2, 1101, 'A477 Lead and chat reader', '["lead.read","communication.read.full"]'::JSONB,
      jsonb_build_object('kind', 'department', 'key', pg_temp.a477_id(901), 'resourceKind', NULL)),
    (6, 1102, 'A477 Lead reader', '["lead.read"]'::JSONB,
      jsonb_build_object('kind', 'organization', 'key', pg_temp.a477_id(1), 'resourceKind', NULL))
  ) AS v(member, role_n, label, keys, scope) LOOP
    PERFORM platform.staff_role_command(pg_temp.a477_id(1), pg_temp.a477_id(r.role_n), 0, 'create',
      jsonb_build_object('label', r.label, 'description', 'Migration 477 synthetic role', 'permissionKeys', r.keys),
      'A477 create role', pg_temp.a477_id(r.role_n + 10));
    published := platform.staff_role_publish(pg_temp.a477_id(1), pg_temp.a477_id(r.role_n), 1,
      platform.staff_role_impact(pg_temp.a477_id(1), pg_temp.a477_id(r.role_n), 1) ->> 'impactFingerprint',
      'A477 publish role', pg_temp.a477_id(r.role_n + 20));
    PERFORM platform.staff_role_assignments_save(pg_temp.a477_id(1), pg_temp.a477_id(300 + r.member),
      (SELECT access_version FROM a477_versions WHERE membership_id = pg_temp.a477_id(300 + r.member)),
      jsonb_build_array(jsonb_build_object('roleId', pg_temp.a477_id(r.role_n), 'scope', r.scope)),
      jsonb_build_array(jsonb_build_object('roleId', pg_temp.a477_id(r.role_n), 'roleVersion', 2,
        'bundleId', (published ->> 'bundleId')::UUID, 'bundleVersion', 1)),
      'A477 grant role', pg_temp.a477_id(2000 + r.member));
  END LOOP;
END
$a477_roles$;
RESET ROLE;
UPDATE a477_actors a SET claims = (platform_private.custom_access_token_hook(jsonb_build_object(
  'user_id', pg_temp.a477_id(100 + a.n),
  'claims', jsonb_build_object('sub', pg_temp.a477_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT;

-- Leads 1-7 (client of lead n is client n; lead 7 has none; client 8 is somebody else). Owners: 1, 2, 6 member 2's
-- department; 4 the admin; 5 and 7 department B; 3 nobody. Newer lead first on the page.
SET LOCAL session_replication_role = replica;
INSERT INTO platform.clients(id, organization_id, display_name, normalized_name)
  SELECT pg_temp.a477_id(1000 + k), pg_temp.a477_id(1), 'A477 Client ' || k,
    platform_private.normalize_person_name('A477 Client ' || k)
  FROM generate_series(1, 8) AS k;
INSERT INTO platform.leads(id, organization_id, client_id, current_owner_membership_id, stage_key, source_key,
  lifecycle_state, created_at, updated_at)
SELECT pg_temp.a477_id(2000 + f.k), pg_temp.a477_id(1),
  CASE WHEN f.k <> 7 THEN pg_temp.a477_id(1000 + f.k) END,
  CASE WHEN f.owner IS NOT NULL THEN pg_temp.a477_id(300 + f.owner) END, 'new', 'website', 'open',
  TIMESTAMPTZ '2026-09-01 00:00:00+00' + f.k * INTERVAL '1 hour',
  TIMESTAMPTZ '2026-09-01 00:00:00+00' + f.k * INTERVAL '1 hour'
FROM (VALUES (1, 2), (2, 2), (3, NULL::INTEGER), (4, 1), (5, 7), (6, 2), (7, 7)) AS f(k, owner);

-- One row per chat: lead, client of the chat, responsible member, how it is bound and what proves it.
CREATE TEMP TABLE a477_chats(chat INTEGER PRIMARY KEY, lead INTEGER, client INTEGER, member INTEGER, proof TEXT);
INSERT INTO a477_chats VALUES
  (11, 1, 1, 2, 'inbound'), (12, 1, 1, 2, 'inbound'), (13, 1, 1, 2, 'history'),
  (21, 2, 2, 7, 'inbound'),
  (31, 3, 3, 7, 'unbound'),
  (41, 4, 8, 7, 'inbound'),
  (51, 5, 5, 7, 'outgoing'), (52, 5, 5, 7, 'api'), (53, 5, 5, 7, 'unverified'),
  (61, 6, 6, 2, 'linked'),
  (71, 7, NULL, 7, 'inbound');
INSERT INTO platform_private.provider_webhook_events(id, organization_id, provider, provider_account_ref,
  provider_request_id, payload_id, event_type, provider_occurred_at, verification_status, raw_payload,
  verification_headers, verification_evidence_ref, payload_sha256, request_id, waha_session_name)
SELECT pg_temp.a477_id(8000 + c.chat), pg_temp.a477_id(1), 'waha',
  CASE WHEN c.proof = 'history' THEN 'waha:crm_primary' ELSE 'waha:a477-session' END,
  'a477-req-' || c.chat, 'a477-payload-' || c.chat,
  CASE WHEN c.proof = 'history' THEN 'history.message' ELSE 'message.any' END,
  TIMESTAMPTZ '2026-09-02 00:00:00+00',
  (CASE WHEN c.proof IN ('history', 'unverified') THEN 'missing' ELSE 'verified' END)::platform.webhook_verification_status,
  jsonb_build_object('payload', jsonb_build_object('fromMe', c.proof = 'outgoing',
    'source', CASE WHEN c.proof = 'api' THEN ' API ' ELSE 'app' END)),
  CASE WHEN c.proof = 'history'
    THEN '{"provenance":"api_history","webhook_verified":false,"read_only":true}'::JSONB
    ELSE '{"hmac_verified":true}'::JSONB END,
  'a477:ev:' || c.chat, repeat('c', 64), pg_temp.a477_id(8500 + c.chat),
  CASE WHEN c.proof = 'history' THEN 'crm_primary' ELSE 'a477-session' END
FROM a477_chats c;
INSERT INTO platform.communication_conversations(id, organization_id, responsible_sales_membership_id, queue, status,
  subject, waha_session_name, current_scope_id, current_scope_version, created_from_webhook_event_id,
  sales_authority_source, canonical_client_id, canonical_lead_id, amocrm_account_id, amocrm_lead_id, amocrm_contact_id,
  created_at, updated_at)
SELECT pg_temp.a477_id(5000 + c.chat), pg_temp.a477_id(1), pg_temp.a477_id(300 + c.member), 'sales', 'open',
  'A477 chat ' || c.chat, CASE WHEN c.proof = 'history' THEN 'crm_primary' ELSE 'a477-session' END,
  pg_temp.a477_id(401), 1, pg_temp.a477_id(8000 + c.chat),
  CASE WHEN c.proof = 'linked' THEN 'provider_linked' ELSE 'platform_intake' END,
  CASE WHEN c.client IS NOT NULL THEN pg_temp.a477_id(1000 + c.client) END, pg_temp.a477_id(2000 + c.lead),
  CASE WHEN c.proof = 'linked' THEN 1 END, CASE WHEN c.proof = 'linked' THEN 9800 END,
  CASE WHEN c.proof = 'linked' THEN 9900 END,
  TIMESTAMPTZ '2026-09-02 00:00:00+00', TIMESTAMPTZ '2026-09-02 00:00:00+00'
FROM a477_chats c;
INSERT INTO platform_private.waha_direct_chat_bindings(organization_id, waha_session_name, normalized_chat_id,
  conversation_id, source_webhook_event_id)
SELECT pg_temp.a477_id(1), CASE WHEN c.proof = 'history' THEN 'crm_primary' ELSE 'a477-session' END,
  '1555000' || c.chat || '@c.us', pg_temp.a477_id(5000 + c.chat), pg_temp.a477_id(8000 + c.chat)
FROM a477_chats c WHERE c.proof <> 'unbound';
-- Duplicate pairs: 1-8, 2-3 and 2-4 open; 5-6 already resolved.
INSERT INTO platform_private.client_duplicate_candidates(organization_id, left_client_id, right_client_id, match_basis,
  status, resolved_at)
SELECT pg_temp.a477_id(1), pg_temp.a477_id(1000 + f.a), pg_temp.a477_id(1000 + f.b), 'name', f.status,
  CASE WHEN f.status <> 'open' THEN TIMESTAMPTZ '2026-09-03 00:00:00+00' END
FROM (VALUES (1, 8, 'open'), (2, 3, 'open'), (2, 4, 'open'), (5, 6, 'resolved')) AS f(a, b, status);
SET LOCAL session_replication_role = origin;

-- Answer (or error) of one of the two bodies for a member, every column and in page order.
CREATE FUNCTION pg_temp.a477_page(p_function TEXT, p_actor INTEGER, p_args TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; saved TEXT := current_setting('request.jwt.claims', TRUE); v_state TEXT; v_message TEXT;
BEGIN
  PERFORM set_config('request.jwt.claims', (SELECT claims FROM a477_actors WHERE n = p_actor), TRUE);
  SET LOCAL ROLE authenticated;
  BEGIN
    EXECUTE format('SELECT COALESCE(jsonb_agg(to_jsonb(r) - ''ordinality'' ORDER BY r.ordinality), ''[]''::JSONB)
      FROM private.%I(%s) WITH ORDINALITY AS r', p_function, p_args) INTO result;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
    result := jsonb_build_object('error', v_state, 'message', v_message);
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', COALESCE(saved, ''), TRUE);
  RETURN result;
END
$$;
GRANT SELECT ON a477_actors TO authenticated;

-- 1. New equals old for every member, connection filter, assignment, limit and cursor.
DO $a477_same$
DECLARE who INTEGER; args TEXT; fresh JSONB; before JSONB; compared INTEGER := 0;
BEGIN
  FOREACH who IN ARRAY ARRAY[1, 2, 6, 8] LOOP
    FOR args IN
      SELECT format('%s, %s, %s, %L, ''all'', %L, NULL, ''all'', %L', l.page_limit, c.at, c.id, f.connection, m.assignment, q.query)
      FROM (VALUES (1), (3), (4001)) AS l(page_limit),
        (VALUES ('NULL', 'NULL'), (quote_literal('2026-09-01 04:00:00+00') || '::timestamptz',
          quote_literal(pg_temp.a477_id(2004)) || '::uuid')) AS c(at, id),
        (VALUES ('all'), ('connected'), ('unconnected')) AS f(connection),
        (VALUES ('all'), ('mine'), ('unassigned')) AS m(assignment),
        (VALUES (NULL::TEXT), ('client 2')) AS q(query)
    LOOP
      fresh := pg_temp.a477_page('staff_sales_lead_page', who, args);
      before := pg_temp.a477_page('s477_old_sales_lead_page', who, args);
      IF fresh IS DISTINCT FROM before THEN
        RAISE EXCEPTION 'A477: member % differs for (%): % / %', who, args, left(fresh::TEXT, 600), left(before::TEXT, 600);
      END IF;
      compared := compared + 1;
    END LOOP;
  END LOOP;
  PERFORM pg_temp.a477_assert(compared = 432, format('compared %s pages', compared));
END
$a477_same$;

-- 2. The values themselves: «lead:connected:chats:duplicates», newest lead first.
CREATE FUNCTION pg_temp.a477_facts(p_actor INTEGER, p_connection TEXT) RETURNS TEXT LANGUAGE SQL AS $$
  SELECT COALESCE(string_agg(format('%s:%s:%s:%s', right(r.value ->> 'lead_id', 1), (r.value ->> 'is_connected')::BOOLEAN,
      r.value ->> 'linked_conversation_count', r.value ->> 'open_duplicate_candidate_count'), ' ' ORDER BY r.n), '')
  FROM jsonb_array_elements(pg_temp.a477_page('staff_sales_lead_page', p_actor,
    format('4001, NULL, NULL, %L', p_connection))) WITH ORDINALITY AS r(value, n)
$$;
SELECT pg_temp.a477_assert(pg_temp.a477_facts(1, 'all') = '7:f:0:0 6:f:0:0 5:f:0:0 4:f:0:1 3:f:0:1 2:t:1:2 1:t:3:1',
  'admin: ' || pg_temp.a477_facts(1, 'all'));
SELECT pg_temp.a477_assert(pg_temp.a477_facts(2, 'all') = '6:f:0:0 2:t:1:2 1:t:3:1',
  'department member: ' || pg_temp.a477_facts(2, 'all'));
SELECT pg_temp.a477_assert(pg_temp.a477_facts(6, 'all') = '7:f:0:0 6:f:0:0 5:f:0:0 4:f:0:1 3:f:0:1 2:f:0:2 1:f:0:1',
  'member without chat access sees no link: ' || pg_temp.a477_facts(6, 'all'));
SELECT pg_temp.a477_assert(pg_temp.a477_facts(1, 'connected') = '2:t:1:2 1:t:3:1' AND pg_temp.a477_facts(6, 'connected') = '',
  'the connection filter follows the same values');
SELECT pg_temp.a477_assert(pg_temp.a477_page('staff_sales_lead_page', 8, '10') ->> 'error' = '42501',
  'no lead.read, no page');

-- 3. Posture unchanged.
SELECT pg_temp.a477_assert((SELECT p.prosecdef AND p.provolatile = 's' AND p.proconfig = ARRAY['search_path=""']
    AND (SELECT string_agg(a.grantee::regrole::TEXT, ',' ORDER BY a.grantee::regrole::TEXT) FROM aclexplode(p.proacl) a)
      = 'authenticated,postgres'
  FROM pg_catalog.pg_proc p WHERE p.oid =
    'private.staff_sales_lead_page(integer,timestamp with time zone,uuid,text,text,text,uuid,text,text)'::REGPROCEDURE),
  'definer, STABLE, empty search_path, EXECUTE for authenticated only');

SELECT 'A477_SALES_LEAD_PAGE_SPEED_SUITE_PASSED' AS a477_suite_marker;
ROLLBACK;
