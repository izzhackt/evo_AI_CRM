\set ON_ERROR_STOP on
-- Suite of «platform_website_lead_unassigned»: a website request opens a lead nobody owns (28.12.2026).
-- Runs right after its migration on the real chain inside one rolled-back transaction. Proven: a new request opens one
-- website lead with no owner, and the Admin finds it in «Ждут разбора» of «Заявки» and may take it; a retry of the same
-- request changes nothing; a second request from the same phone joins the open lead, and a lead somebody took keeps its owner;
-- the configured membership is still checked (an unknown one, or none, is 'unavailable' without a write); a signed-in caller
-- is refused. Synthetic data only: no real person, phone or website request.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

DO $wlu_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$wlu_auth_role$;

CREATE FUNCTION pg_temp.wlu_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('48610000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.wlu_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'WLU: %', message; END IF;
END
$$;
-- One expression as the service role (p_admin FALSE) or as the signed-in Admin: {ok: value} or {error, message}.
CREATE FUNCTION pg_temp.wlu_call(p_admin BOOLEAN, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; v_state TEXT; v_message TEXT;
BEGIN
  BEGIN
    IF p_admin THEN
      PERFORM set_config('request.jwt.claims', (platform_private.custom_access_token_hook(jsonb_build_object(
        'user_id', pg_temp.wlu_id(101), 'claims', jsonb_build_object('sub', pg_temp.wlu_id(101), 'role', 'authenticated')))
        -> 'claims')::TEXT, TRUE);
      SET LOCAL ROLE authenticated;
    ELSE
      PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', TRUE);
      SET LOCAL ROLE service_role;
    END IF;
    EXECUTE 'SELECT to_jsonb((' || p_sql || '))' INTO result;
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', TRUE);
    RETURN jsonb_build_object('ok', result);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
    RETURN jsonb_build_object('error', v_state, 'message', v_message);
  END;
END
$$;
-- The route's call: request n with a fictional name and phone; the configured membership is the Admin unless said otherwise.
CREATE FUNCTION pg_temp.wlu_receive(p_request INTEGER, p_phone TEXT, p_owner UUID DEFAULT pg_temp.wlu_id(301),
  p_admin BOOLEAN DEFAULT FALSE) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.wlu_call(p_admin, format('platform.receive_website_lead(%L::UUID, %L::UUID, %L::UUID, %L, %L, 19, %L, %L, TRUE, %L)',
    pg_temp.wlu_id(1), p_owner, pg_temp.wlu_id(p_request), 'WLU Fictional Applicant', p_phone, 'WLU City', 'China', repeat('a', 64)))
$$;
CREATE FUNCTION pg_temp.wlu_leads() RETURNS BIGINT LANGUAGE SQL STABLE AS $$
  SELECT count(*) FROM platform.leads WHERE organization_id = pg_temp.wlu_id(1)
$$;

SELECT 'WEBSITE_LEAD_UNASSIGNED_SUITE_START' AS wlu_suite_marker;

-- Fixture: the Admin (system) is the configured membership of the intake, as in production.
INSERT INTO platform.organizations(id, name) VALUES (pg_temp.wlu_id(1), 'WLU Fictional organization');
INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES (pg_temp.wlu_id(101), 'wlu-1@example.invalid', '{}'::JSONB);
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  VALUES (pg_temp.wlu_id(201), pg_temp.wlu_id(101), 'WLU Admin', 'active', 1);
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  VALUES (pg_temp.wlu_id(301), pg_temp.wlu_id(1), pg_temp.wlu_id(201), 'active', 'admin',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1), TRUE);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.wlu_id(401), pg_temp.wlu_id(1), 'organization', pg_temp.wlu_id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  VALUES (pg_temp.wlu_id(1), pg_temp.wlu_id(301), pg_temp.wlu_id(401), 1, 1, TRUE, 'system', 'WLU synthetic scope', pg_temp.wlu_id(601));

-- 1. A new request: one website lead with no owner, waiting in «Заявки», and the Admin may take it.
SELECT pg_temp.wlu_receive(701, '+99900000101') AS wlu_new \gset
SELECT pg_temp.wlu_assert(:'wlu_new'::JSONB #>> '{ok,status}' = 'accepted' AND pg_temp.wlu_leads() = 1,
  'the request was not accepted as one lead: ' || :'wlu_new');
SELECT id AS wlu_lead FROM platform.leads WHERE organization_id = pg_temp.wlu_id(1) \gset
SELECT pg_temp.wlu_assert((SELECT l.current_owner_membership_id IS NULL AND l.source_key = 'website' AND l.stage_key = 'new'
    AND l.lifecycle_state = 'open' AND l.interest_direction = 'CN' FROM platform.leads l WHERE l.id = :'wlu_lead'::UUID)
  AND EXISTS (SELECT 1 FROM platform_private.website_lead_receipts r WHERE r.request_id = pg_temp.wlu_id(701) AND r.lead_id = :'wlu_lead'::UUID),
  'the website lead is not an open new lead without an owner, or has no receipt');
SELECT pg_temp.wlu_call(TRUE, format('platform.staff_requests_queue_v4(%L::UUID, ''website'', ''waiting'', 50, NULL, 0)',
  pg_temp.wlu_id(1))) AS wlu_queue \gset
SELECT pg_temp.wlu_assert(:'wlu_queue'::JSONB #>> '{ok,counts,website}' = '1' AND :'wlu_queue'::JSONB #>> '{ok,rows,0,id}' = :'wlu_lead'
    AND :'wlu_queue'::JSONB #> '{ok,rows,0,owner}' = 'null'::JSONB AND :'wlu_queue'::JSONB #>> '{ok,rows,0,take,stageKey}' = 'new',
  'the website request does not wait in «Заявки» of the Admin: ' || :'wlu_queue');

-- 2. A retry of the same request changes nothing; a second request from the same phone joins the waiting lead.
SELECT pg_temp.wlu_receive(701, '+99900000101') AS wlu_retry \gset
SELECT pg_temp.wlu_receive(702, '+99900000101') AS wlu_again \gset
SELECT pg_temp.wlu_assert(:'wlu_retry'::JSONB = :'wlu_new'::JSONB AND :'wlu_again'::JSONB #>> '{ok,status}' = 'accepted'
    AND pg_temp.wlu_leads() = 1
    AND (SELECT current_owner_membership_id IS NULL FROM platform.leads WHERE id = :'wlu_lead'::UUID)
    AND (SELECT count(*) = 2 FROM platform_private.website_lead_receipts WHERE lead_id = :'wlu_lead'::UUID),
  'a repeat opened a second lead or gave the lead an owner: ' || :'wlu_retry' || :'wlu_again');

-- 3. A lead somebody took keeps its owner when the same person writes again.
SELECT pg_temp.wlu_call(TRUE, format('platform.mutate_sales_lead_workflow(%L::UUID, %s, %L::UUID, ''new'', %L::UUID, NULL, NULL, TRUE, NULL)',
  :'wlu_lead', :'wlu_queue'::JSONB #>> '{ok,rows,0,take,workflowVersion}', pg_temp.wlu_id(3001), pg_temp.wlu_id(301))) AS wlu_taken \gset
SELECT pg_temp.wlu_receive(703, '+99900000101') AS wlu_after \gset
SELECT pg_temp.wlu_assert(:'wlu_taken'::JSONB ? 'ok' AND :'wlu_after'::JSONB #>> '{ok,status}' = 'accepted' AND pg_temp.wlu_leads() = 1
    AND (SELECT current_owner_membership_id = pg_temp.wlu_id(301) FROM platform.leads WHERE id = :'wlu_lead'::UUID),
  'a repeat changed the owner of a taken lead: ' || :'wlu_taken' || :'wlu_after');

-- 4. The gate of the configured membership and the caller are as before; nothing is written.
SELECT pg_temp.wlu_receive(704, '+99900000102', pg_temp.wlu_id(999)) AS wlu_unknown \gset
SELECT pg_temp.wlu_receive(705, '+99900000102', NULL) AS wlu_none \gset
SELECT pg_temp.wlu_receive(706, '+99900000102', pg_temp.wlu_id(301), TRUE) AS wlu_signed_in \gset
SELECT pg_temp.wlu_assert(:'wlu_unknown'::JSONB #>> '{ok,status}' = 'unavailable' AND :'wlu_none'::JSONB #>> '{ok,status}' = 'unavailable'
    AND :'wlu_signed_in'::JSONB ->> 'error' = '42501' AND pg_temp.wlu_leads() = 1,
  'the intake gate changed: ' || :'wlu_unknown' || :'wlu_none' || :'wlu_signed_in');

SELECT 'WEBSITE_LEAD_UNASSIGNED_SUITE_PASSED' AS wlu_suite_marker;

ROLLBACK;
