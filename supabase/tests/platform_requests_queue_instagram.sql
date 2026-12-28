\set ON_ERROR_STOP on
-- Suite of «platform_requests_queue_instagram»: «Заявки» — Instagram leads, the queue is read by the Admin only (28.12.2026).
-- Runs right after its migration on the real chain inside one rolled-back transaction. Proven: an Instagram lead with no
-- owner is in its tab, in «Все» and in the counts; a taken one is only in «Включая разобранные»; a closed one is nowhere;
-- a cursor of the new source pages both ways and stays bound to leads; the Admin takes the lead with the same command as a
-- WhatsApp lead and it leaves «Ждут разбора»; a Sales Manager who reads every lead (and still reads v4) is refused by v5, and
-- so are staff without roles, a Student, a caller without a membership and anon; v4 answers as before. Synthetic data only.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

DO $rqi_auth_role$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END
$rqi_auth_role$;

CREATE FUNCTION pg_temp.rqi_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('48600000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.rqi_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'RQI: %', message; END IF;
END
$$;
-- One expression as a signed-in person (100 + n), or as anon: {ok: value} or {error, message}.
CREATE FUNCTION pg_temp.rqi_call(p_who INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; v_state TEXT; v_message TEXT;
BEGIN
  BEGIN
    IF p_who = 0 THEN
      PERFORM set_config('request.jwt.claims', '{"role":"anon"}', TRUE);
      SET LOCAL ROLE anon;
    ELSE
      PERFORM set_config('request.jwt.claims', (platform_private.custom_access_token_hook(jsonb_build_object(
        'user_id', pg_temp.rqi_id(100 + p_who),
        'claims', jsonb_build_object('sub', pg_temp.rqi_id(100 + p_who), 'role', 'authenticated'))) -> 'claims')::TEXT, TRUE);
      SET LOCAL ROLE authenticated;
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
CREATE FUNCTION pg_temp.rqi_queue(p_version INTEGER, p_who INTEGER, p_source TEXT, p_status TEXT, p_limit INTEGER DEFAULT 50,
  p_cursor JSONB DEFAULT NULL) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.rqi_call(p_who, format('platform.staff_requests_queue_v%s(%L::UUID, %L, %L, %s, %L::JSONB, 0)',
    p_version, pg_temp.rqi_id(1), p_source, p_status, p_limit, p_cursor))
$$;
-- The lead numbers of a page, in the order of the page.
CREATE FUNCTION pg_temp.rqi_leads(p_page JSONB) RETURNS INTEGER[] LANGUAGE SQL IMMUTABLE AS $$
  SELECT COALESCE(array_agg(right(r ->> 'id', 12)::INTEGER ORDER BY i), ARRAY[]::INTEGER[])
  FROM jsonb_array_elements(p_page #> '{ok,rows}') WITH ORDINALITY AS x(r, i) WHERE r ->> 'kind' = 'lead'
$$;

SELECT 'REQUESTS_QUEUE_INSTAGRAM_SUITE_START' AS rqi_suite_marker;

-- ---------------------------------------------------------------------------
-- Fixture: 1 Admin (system), 2 Sales Manager over the whole organization, 3 staff without roles (both invited: coarse role
-- NULL, as in production), 5 Student, 9 a signed-in user without a membership.
-- ---------------------------------------------------------------------------
INSERT INTO platform.organizations(id, name) VALUES (pg_temp.rqi_id(1), 'RQI Fictional organization');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.rqi_id(100 + n), 'rqi-' || n || '@example.invalid', '{}'::JSONB FROM unnest(ARRAY[1, 2, 3, 5, 9]) AS n;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.rqi_id(200 + n), pg_temp.rqi_id(100 + n), 'RQI Actor ' || n, 'active', 1 FROM unnest(ARRAY[1, 2, 3, 5]) AS n;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  SELECT pg_temp.rqi_id(300 + a.n), pg_temp.rqi_id(1), pg_temp.rqi_id(200 + a.n), 'active', a.coarse::platform.business_role,
    (SELECT id FROM platform.role_bundle_versions WHERE role = a.coarse::platform.business_role
       AND status = 'published' ORDER BY version DESC LIMIT 1), a.n = 1
  FROM (VALUES (1, 'admin'), (2, NULL), (3, NULL), (5, 'student')) AS a(n, coarse);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.rqi_id(401), pg_temp.rqi_id(1), 'organization', pg_temp.rqi_id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  SELECT pg_temp.rqi_id(1), pg_temp.rqi_id(300 + n), pg_temp.rqi_id(401), 1, 1, TRUE, 'system', 'RQI synthetic scope',
    pg_temp.rqi_id(600 + n) FROM unnest(ARRAY[1, 5]) AS n;

-- Leads (created_at orders the queue): 711 Instagram, no owner; 712 WhatsApp, no owner; 713 Instagram, taken by the Sales
-- Manager; 714 website, no owner; 715 Instagram, closed; 716 a chat lead made by hand (never a request).
SET LOCAL session_replication_role = replica;
INSERT INTO platform.clients(id, organization_id, display_name, normalized_name, email)
  SELECT pg_temp.rqi_id(1000 + k), pg_temp.rqi_id(1), 'RQI Client ' || k, platform_private.normalize_person_name('RQI Client ' || k),
    'rqi-client-' || k || '@example.invalid' FROM generate_series(711, 716) AS k;
INSERT INTO platform.leads(id, organization_id, client_id, current_owner_membership_id, stage_key, source_key,
  lifecycle_state, created_at, updated_at)
  SELECT pg_temp.rqi_id(f.k), pg_temp.rqi_id(1), pg_temp.rqi_id(1000 + f.k),
    CASE WHEN f.owner IS NULL THEN NULL ELSE pg_temp.rqi_id(f.owner) END, 'new', f.source,
    f.lifecycle::platform.lead_lifecycle_state, f.created::TIMESTAMPTZ, f.created::TIMESTAMPTZ
  FROM (VALUES
    (711, NULL, 'instagram', 'open', '2026-12-20 09:00+06'),
    (712, NULL, 'whatsapp', 'open', '2026-12-21 09:00+06'),
    (713, 302, 'instagram', 'open', '2026-12-22 09:00+06'),
    (714, NULL, 'website', 'open', '2026-12-23 09:00+06'),
    (715, NULL, 'instagram', 'disqualified', '2026-12-24 09:00+06'),
    (716, NULL, 'whatsapp_manual', 'open', '2026-12-25 09:00+06')) AS f(k, owner, source, lifecycle, created);
SET LOCAL session_replication_role = origin;

-- The Sales Manager's role with the production permission keys (as in the suite of 250), over the whole organization.
SELECT (pg_temp.rqi_call(1, format('platform.staff_role_command(%L::UUID, %L::UUID, 0, ''create'', %L::JSONB, ''RQI create'', %L::UUID)',
  pg_temp.rqi_id(1), pg_temp.rqi_id(1103), jsonb_build_object('label', 'RQI Sales Manager', 'description', 'RQI synthetic role',
    'permissionKeys', '["ai.draft.request","ai.draft.review","case.read.summary","case.workflow.read","client.read","communication.manual.send","communication.read.full","communication.read.summary","contract.draft.manage","contract.evidence.confirm","document.read.sales","finance.event.confirm","finance.first.payment.confirm","finance.read.summary","lead.read","lead.sales.owner.assign","lead.sales.workflow.manage","sales.register.manage","sales.register.read","staff.task.complete","staff.task.edit","staff.task.read","task.create"]'::JSONB),
  pg_temp.rqi_id(1131))) ? 'ok') AS rqi_role_created \gset
SELECT pg_temp.rqi_assert(:'rqi_role_created'::BOOLEAN, 'setup: the Sales Manager role was not created');
SELECT pg_temp.rqi_call(1, format('platform.staff_role_impact(%L::UUID, %L::UUID, 1)', pg_temp.rqi_id(1), pg_temp.rqi_id(1103)))
  #>> '{ok,impactFingerprint}' AS rqi_impact \gset
SELECT pg_temp.rqi_call(1, format('platform.staff_role_publish(%L::UUID, %L::UUID, 1, %L, ''RQI publish'', %L::UUID)',
  pg_temp.rqi_id(1), pg_temp.rqi_id(1103), :'rqi_impact', pg_temp.rqi_id(1132))) #>> '{ok,bundleId}' AS rqi_bundle \gset
SELECT pg_temp.rqi_call(1, format('platform.staff_role_assignments_save(%L::UUID, %L::UUID, %s, %L::JSONB, %L::JSONB, ''RQI grant'', %L::UUID)',
  pg_temp.rqi_id(1), pg_temp.rqi_id(302), (SELECT access_version FROM platform.profiles WHERE id = pg_temp.rqi_id(202)),
  jsonb_build_array(jsonb_build_object('roleId', pg_temp.rqi_id(1103),
    'scope', jsonb_build_object('kind', 'organization', 'key', pg_temp.rqi_id(1), 'resourceKind', NULL))),
  jsonb_build_array(jsonb_build_object('roleId', pg_temp.rqi_id(1103), 'roleVersion', 2, 'bundleId', :'rqi_bundle', 'bundleVersion', 1)),
  pg_temp.rqi_id(1133))) AS rqi_grant \gset
SELECT pg_temp.rqi_assert(:'rqi_grant'::JSONB ? 'ok', 'setup: the Sales Manager role was not granted: ' || :'rqi_grant');

-- ---------------------------------------------------------------------------
-- 1. The Instagram tab, «Все» and the counts.
-- ---------------------------------------------------------------------------
SELECT pg_temp.rqi_queue(5, 1, 'instagram', 'waiting') AS rqi_tab \gset
SELECT pg_temp.rqi_assert(:'rqi_tab'::JSONB #>> '{ok,version}' = '5' AND pg_temp.rqi_leads(:'rqi_tab'::JSONB) = ARRAY[711]
    AND :'rqi_tab'::JSONB #>> '{ok,rows,0,source}' = 'instagram' AND :'rqi_tab'::JSONB #>> '{ok,counts,instagram}' = '1'
    AND :'rqi_tab'::JSONB #>> '{ok,latestAt}' = '2026-12-22T03:00:00.000000Z',
  '«Ждут разбора» of the Instagram tab is not the one lead with no owner: ' || :'rqi_tab');
SELECT pg_temp.rqi_queue(5, 1, 'instagram', 'all') AS rqi_tab_all \gset
SELECT pg_temp.rqi_assert(pg_temp.rqi_leads(:'rqi_tab_all'::JSONB) = ARRAY[713, 711]
    AND :'rqi_tab_all'::JSONB #>> '{ok,counts,instagram}' = '2'
    AND :'rqi_tab_all'::JSONB #>> '{ok,rows,0,owner,name}' = 'RQI Actor 2' AND :'rqi_tab_all'::JSONB #> '{ok,rows,0,take}' = 'null'::JSONB,
  '«Включая разобранные» does not add the taken lead with its owner: ' || :'rqi_tab_all');
SELECT pg_temp.rqi_queue(5, 1, 'all', 'waiting') AS rqi_all \gset
SELECT pg_temp.rqi_assert(pg_temp.rqi_leads(:'rqi_all'::JSONB) = ARRAY[714, 712, 711]
    AND :'rqi_all'::JSONB #>> '{ok,counts,website}' = '1' AND :'rqi_all'::JSONB #>> '{ok,counts,whatsapp}' = '1'
    AND :'rqi_all'::JSONB #>> '{ok,counts,instagram}' = '1' AND :'rqi_all'::JSONB #>> '{ok,counts,chinese_lesson}' = '0'
    AND :'rqi_all'::JSONB #> '{ok,counts,phone_call}' = 'null'::JSONB,
  '«Все» is not the three leads with no owner, each counted in its own tab: ' || :'rqi_all');
SELECT pg_temp.rqi_assert(pg_temp.rqi_leads(pg_temp.rqi_queue(5, 1, 'whatsapp', 'all')) = ARRAY[712]
    AND pg_temp.rqi_leads(pg_temp.rqi_queue(5, 1, 'website', 'all')) = ARRAY[714], 'an Instagram lead leaked into another tab');

-- ---------------------------------------------------------------------------
-- 2. Paging of the new source, and what is still refused.
-- ---------------------------------------------------------------------------
SELECT pg_temp.rqi_queue(5, 1, 'instagram', 'all', 1) AS rqi_first \gset
SELECT pg_temp.rqi_queue(5, 1, 'instagram', 'all', 1, :'rqi_first'::JSONB #> '{ok,nextCursor}') AS rqi_second \gset
SELECT pg_temp.rqi_assert(pg_temp.rqi_leads(:'rqi_first'::JSONB) = ARRAY[713] AND pg_temp.rqi_leads(:'rqi_second'::JSONB) = ARRAY[711]
    AND :'rqi_second'::JSONB #>> '{ok,offset}' = '1' AND :'rqi_second'::JSONB #> '{ok,nextCursor}' = 'null'::JSONB
    AND pg_temp.rqi_leads(pg_temp.rqi_queue(5, 1, 'instagram', 'all', 1, :'rqi_second'::JSONB #> '{ok,previousCursor}')) = ARRAY[713],
  'the Instagram tab does not page forward and back: ' || :'rqi_second');
SELECT pg_temp.rqi_assert(pg_temp.rqi_queue(5, 1, 'instagram', 'all', 1,
    jsonb_set(:'rqi_first'::JSONB #> '{ok,nextCursor}', '{kind}', '"application"')) ->> 'message' = 'requests_queue_invalid_cursor_kind',
  'an Instagram cursor accepted a row that is not a lead');
SELECT pg_temp.rqi_assert(pg_temp.rqi_queue(5, 1, 'telegram', 'waiting') ->> 'message' = 'requests_queue_invalid_filter',
  'an unknown source was not refused');

-- ---------------------------------------------------------------------------
-- 3. Only the Admin reads v5; v4 answers the previous release as before.
-- ---------------------------------------------------------------------------
SELECT pg_temp.rqi_queue(4, 2, 'all', 'all') AS rqi_manager_v4 \gset
SELECT pg_temp.rqi_assert(pg_temp.rqi_leads(:'rqi_manager_v4'::JSONB) = ARRAY[714, 712]
    AND :'rqi_manager_v4'::JSONB #>> '{ok,version}' = '4' AND NOT (:'rqi_manager_v4'::JSONB #> '{ok,counts}') ? 'instagram',
  'v4 changed for the previous release: ' || :'rqi_manager_v4');
SELECT pg_temp.rqi_assert(pg_temp.rqi_queue(4, 1, 'instagram', 'all') ->> 'message' = 'requests_queue_invalid_filter',
  'v4 learned the new source');
SELECT pg_temp.rqi_assert(bool_and(pg_temp.rqi_queue(5, w.who, s.source, 'waiting') ->> 'error' = '42501'),
    'v5 answered someone who is not the Admin: ' || string_agg(w.who || ' ' || s.source, ', '))
  FROM (VALUES (2), (3), (5), (9), (0)) AS w(who), (VALUES ('all'), ('instagram'), ('whatsapp')) AS s(source);
SELECT pg_temp.rqi_assert(pg_temp.rqi_queue(5, 2, 'all', 'waiting') ->> 'message' = 'requests_queue_forbidden',
  'the Sales Manager was refused for another reason: ' || pg_temp.rqi_queue(5, 2, 'all', 'waiting')::TEXT);

-- ---------------------------------------------------------------------------
-- 4. «Взять себе»: the same command as for a WhatsApp lead, with the fields the row carries.
-- ---------------------------------------------------------------------------
SELECT pg_temp.rqi_call(1, format('platform.mutate_sales_lead_workflow(%L::UUID, %s, %L::UUID, %L, %L::UUID, NULL, NULL, TRUE, NULL)',
  pg_temp.rqi_id(711), :'rqi_tab'::JSONB #>> '{ok,rows,0,take,workflowVersion}', pg_temp.rqi_id(3001),
  :'rqi_tab'::JSONB #>> '{ok,rows,0,take,stageKey}', pg_temp.rqi_id(301))) AS rqi_taken \gset
SELECT pg_temp.rqi_assert(:'rqi_taken'::JSONB ? 'ok', 'the Admin could not take the Instagram lead: ' || :'rqi_taken');
SELECT pg_temp.rqi_assert(pg_temp.rqi_queue(5, 1, 'instagram', 'waiting') #>> '{ok,counts,instagram}' = '0'
    AND pg_temp.rqi_queue(5, 1, 'instagram', 'all') #>> '{ok,rows,1,owner,membershipId}' = pg_temp.rqi_id(301)::TEXT,
  'the taken Instagram lead did not leave «Ждут разбора»');

SELECT 'REQUESTS_QUEUE_INSTAGRAM_SUITE_PASSED' AS rqi_suite_marker;

ROLLBACK;
