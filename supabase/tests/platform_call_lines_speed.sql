\set ON_ERROR_STOP on
-- Boundary suite for migration 475 («Заявки» open faster: the lead's calls are found by id first). Runs right after 475
-- inside one transaction that is rolled back; every number and name is invented. The fixture is the 416 one, trimmed.
--
-- Proves:
--  1. every lead gets exactly its own calls plus the calls without a lead of its client and of the duplicates merged into
--     that client, newest first: never another lead's calls of the same client, never another client's calls, nothing for a
--     lead without calls; the limit and hasMore work;
--  2. the batch answer equals the single read `telephony_lead_calls_v1` (which 475 does not touch) lead by lead, for
--     several limits, and a member who may not read the leads still gets nothing;
--  3. the function stays SECURITY DEFINER, STABLE, empty search_path, executable by authenticated only.
BEGIN;

DO $f475_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$f475_auth_role$;

CREATE FUNCTION pg_temp.f475_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('47500000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.f475_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'F475: %', message; END IF;
END
$$;

-- ---------------------------------------------------------------------------
-- Fixture. 1: a system Admin; 2: a member without any permission.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE f475_actors(n INTEGER, coarse platform.business_role, claims TEXT);
INSERT INTO f475_actors(n, coarse) VALUES (1, 'admin'), (2, NULL);
INSERT INTO platform.organizations(id, name) VALUES (pg_temp.f475_id(1), 'F475 Fictional organization');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.f475_id(100 + n), 'f475-' || n || '@example.invalid', '{}'::JSONB FROM f475_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.f475_id(200 + n), pg_temp.f475_id(100 + n), 'F475 Actor ' || n, 'active', 1 FROM f475_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  SELECT pg_temp.f475_id(300 + a.n), pg_temp.f475_id(1), pg_temp.f475_id(200 + a.n), 'active', a.coarse,
    CASE WHEN a.coarse IS NULL THEN NULL ELSE (SELECT id FROM platform.role_bundle_versions
      WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1) END
  FROM f475_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE id = pg_temp.f475_id(301);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.f475_id(401), pg_temp.f475_id(1), 'organization', pg_temp.f475_id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id) VALUES
  (pg_temp.f475_id(1), pg_temp.f475_id(301), pg_temp.f475_id(401), 1, 1, TRUE, 'system',
    'F475 synthetic organization scope', pg_temp.f475_id(601));
UPDATE f475_actors a SET claims = (platform_private.custom_access_token_hook(jsonb_build_object(
  'user_id', pg_temp.f475_id(100 + a.n),
  'claims', jsonb_build_object('sub', pg_temp.f475_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT;

-- Clients: 4001 has two leads and the duplicate 4003 merged into it, 4002 has one lead, 4004 has a lead and no calls.
INSERT INTO platform.clients(id, organization_id, display_name, normalized_name, phone, normalized_phone, lifecycle_state)
  SELECT pg_temp.f475_id(k), pg_temp.f475_id(1), 'F475 Клиент ' || k, platform_private.normalize_person_name('F475 Клиент ' || k),
    '+99670012' || k, platform_private.normalize_person_phone('+99670012' || k), 'active'
  FROM unnest(ARRAY[4001, 4002, 4003, 4004]) AS k;
INSERT INTO platform.leads(id, organization_id, client_id, current_owner_membership_id, stage_key, source_key, lifecycle_state)
  SELECT pg_temp.f475_id(l), pg_temp.f475_id(1), pg_temp.f475_id(c), pg_temp.f475_id(301), 'new', 'website', 'open'
  FROM (VALUES (5001, 4001), (5002, 4001), (5003, 4002), (5004, 4004)) AS v(l, c);
-- The alias normally comes from the duplicate resolution flow; only the row the reader follows matters here.
SET LOCAL session_replication_role = replica;
INSERT INTO platform_private.client_aliases(superseded_client_id, organization_id, canonical_client_id, resolution_id)
  VALUES (pg_temp.f475_id(4003), pg_temp.f475_id(1), pg_temp.f475_id(4001), pg_temp.f475_id(4900));
SET LOCAL session_replication_role = origin;

INSERT INTO platform_private.telephony_settings(organization_id, ui_enabled) VALUES (pg_temp.f475_id(1), TRUE);
-- (number, lead or NULL, client, hours ago)
INSERT INTO platform_private.telephony_calls(id, organization_id, pbx_callid, direction, state, outcome, outcome_source,
  started_at, answered_at, ended_at, settled_at, talk_seconds, client_phone, client_id, lead_id, match_state, created_via)
SELECT pg_temp.f475_id(v.k), pg_temp.f475_id(1), 'f475-call-' || v.k, 'out', 'ended', 'answered', 'webhook',
  s.at, s.at + INTERVAL '5 seconds', s.at + INTERVAL '3 minutes', s.at + INTERVAL '4 minutes', 120, '+996700124664',
  pg_temp.f475_id(v.client), CASE WHEN v.lead IS NULL THEN NULL ELSE pg_temp.f475_id(v.lead) END, 'matched', 'webhook'
FROM (VALUES (7001, 5001, 4001, 2), (7002, 5001, 4001, 30), (7003, NULL, 4001, 3), (7004, NULL, 4003, 40),
             (7005, 5002, 4001, 1), (7006, NULL, 4002, 4)) AS v(k, lead, client, hours)
CROSS JOIN LATERAL (SELECT clock_timestamp() - make_interval(hours => v.hours) AS at) AS s;

CREATE FUNCTION pg_temp.f475_as(p_actor INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB;
BEGIN
  PERFORM set_config('request.jwt.claims', (SELECT claims FROM f475_actors WHERE n = p_actor), TRUE);
  SET LOCAL ROLE authenticated;
  BEGIN
    EXECUTE p_sql INTO result;
  EXCEPTION WHEN OTHERS THEN
    result := jsonb_build_object('error', SQLSTATE);
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', TRUE);
  RETURN result;
END
$$;
CREATE FUNCTION pg_temp.f475_leads() RETURNS TEXT LANGUAGE SQL AS $$
  SELECT 'ARRAY[' || string_agg(quote_literal(pg_temp.f475_id(k)::TEXT) || '::UUID', ',') || ']'
  FROM unnest(ARRAY[5001, 5002, 5003, 5004]) AS k
$$;
CREATE FUNCTION pg_temp.f475_batch(p_actor INTEGER, p_limit INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.f475_as(p_actor, format('SELECT platform.telephony_lead_calls_batch_v1(%L::UUID, %s, %s)',
    pg_temp.f475_id(1), pg_temp.f475_leads(), p_limit))
$$;
-- The call numbers of one lead in the order of the answer.
CREATE FUNCTION pg_temp.f475_calls(p_answer JSONB, p_lead INTEGER) RETURNS INTEGER[] LANGUAGE SQL AS $$
  SELECT COALESCE(array_agg(right(c.value ->> 'callId', 12)::INTEGER ORDER BY c.ord), ARRAY[]::INTEGER[])
  FROM jsonb_array_elements(p_answer -> pg_temp.f475_id(p_lead)::TEXT -> 'calls') WITH ORDINALITY AS c(value, ord)
$$;

-- ---------------------------------------------------------------------------
-- 1. Whose calls a lead gets.
-- ---------------------------------------------------------------------------
SELECT pg_temp.f475_batch(1, 100) AS all_calls \gset
SELECT pg_temp.f475_assert(pg_temp.f475_calls(:'all_calls'::JSONB, 5001) = ARRAY[7001, 7003, 7002, 7004],
  'lead 5001: own calls and the client''s calls without a lead (duplicates included), newest first: ' || :'all_calls');
SELECT pg_temp.f475_assert(pg_temp.f475_calls(:'all_calls'::JSONB, 5002) = ARRAY[7005, 7003, 7004],
  'lead 5002 of the same client: its own call and the calls without a lead, not the calls of lead 5001: ' || :'all_calls');
SELECT pg_temp.f475_assert(pg_temp.f475_calls(:'all_calls'::JSONB, 5003) = ARRAY[7006],
  'lead 5003: only its client''s call: ' || :'all_calls');
SELECT pg_temp.f475_assert(
  pg_temp.f475_calls(:'all_calls'::JSONB, 5004) = ARRAY[]::INTEGER[]
  AND (:'all_calls'::JSONB -> pg_temp.f475_id(5004)::TEXT ->> 'hasMore') = 'false',
  'a lead without calls has an empty list: ' || :'all_calls');

SELECT pg_temp.f475_batch(1, 1) AS newest \gset
SELECT pg_temp.f475_assert(
  pg_temp.f475_calls(:'newest'::JSONB, 5001) = ARRAY[7001]
  AND (:'newest'::JSONB -> pg_temp.f475_id(5001)::TEXT ->> 'hasMore') = 'true'
  AND pg_temp.f475_calls(:'newest'::JSONB, 5003) = ARRAY[7006]
  AND (:'newest'::JSONB -> pg_temp.f475_id(5003)::TEXT ->> 'hasMore') = 'false',
  'one call per lead: the newest one, hasMore only where more exist: ' || :'newest');

-- ---------------------------------------------------------------------------
-- 2. Batch equals the single read; a member without access gets nothing.
-- ---------------------------------------------------------------------------
DO $f475_same$
DECLARE lim INTEGER; lead_k INTEGER; batch JSONB; single JSONB;
BEGIN
  FOREACH lim IN ARRAY ARRAY[1, 2, 100] LOOP
    batch := pg_temp.f475_batch(1, lim);
    PERFORM pg_temp.f475_assert((SELECT count(*) FROM jsonb_object_keys(batch)) = 4, 'the batch answers all four leads: ' || batch::TEXT);
    FOREACH lead_k IN ARRAY ARRAY[5001, 5002, 5003, 5004] LOOP
      single := pg_temp.f475_as(1, format('SELECT platform.telephony_lead_calls_v1(%L::UUID, %L::UUID, %s, NULL, NULL)',
        pg_temp.f475_id(1), pg_temp.f475_id(lead_k), lim));
      PERFORM pg_temp.f475_assert(batch -> pg_temp.f475_id(lead_k)::TEXT = single,
        format('limit %s, lead %s: batch %s <> single %s', lim, lead_k, batch -> pg_temp.f475_id(lead_k)::TEXT, single));
    END LOOP;
  END LOOP;
END
$f475_same$;
SELECT pg_temp.f475_assert(pg_temp.f475_batch(2, 100) = '{}'::JSONB,
  'a member without lead.read gets no calls at all');

-- ---------------------------------------------------------------------------
-- 3. Posture.
-- ---------------------------------------------------------------------------
SELECT pg_temp.f475_assert((SELECT p.prosecdef AND p.provolatile = 's' AND p.proconfig = ARRAY['search_path=""']::TEXT[]
    AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
    AND NOT has_function_privilege('anon', p.oid, 'EXECUTE') AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE')
  FROM pg_proc p WHERE p.oid = 'platform.telephony_lead_calls_batch_v1(uuid,uuid[],integer)'::REGPROCEDURE),
  'the batch read stays definer, STABLE, empty search_path, for authenticated only');

SELECT 'A475_CALL_LINES_SPEED_SUITE_PASSED' AS f475_suite_result;

ROLLBACK;
