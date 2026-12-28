\set ON_ERROR_STOP on
-- Boundary suite for «Взять себе» of «Неразобранное» with a receipt (28.12.2026). Runs right after its migration, matched by
-- name, in one transaction that is rolled back; synthetic organization, members and numbers, no message to anyone.
-- Needs -v migration_file=<the migration>: the repair of leads taken by the old command is run from its own text.
-- Proves: after a take the sales board and «Заявки» still read for the taker and the admin (before, one take closed both for
-- everyone who reads the lead); the lead can be edited, returned to the pool and taken again; a repeat and a late manager
-- change nothing; a lead taken by the old command closes the board, and the repair opens it, once.
BEGIN;
SET LOCAL TIME ZONE 'UTC';
\echo UNSORTED_TAKE_RECEIPT_SUITE_START

CREATE FUNCTION pg_temp.utr_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('48700000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.utr_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'UTR: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.utr_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; saved TEXT := current_setting('request.jwt.claims', TRUE); v_state TEXT; v_message TEXT;
BEGIN
  PERFORM set_config('request.jwt.claims', COALESCE(p_claims, ''), TRUE);
  EXECUTE format('SET LOCAL ROLE %I', p_role);
  BEGIN
    EXECUTE p_sql INTO result;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
    result := jsonb_build_object('error', v_state, 'message', v_message);
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', COALESCE(saved, ''), TRUE);
  RETURN COALESCE(result, 'null'::JSONB);
END
$$;
CREATE FUNCTION pg_temp.utr_svc(p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.utr_call('service_role', '{"role":"service_role"}', p_sql)
$$;
GRANT EXECUTE ON FUNCTION pg_temp.utr_id(INTEGER), pg_temp.utr_assert(BOOLEAN, TEXT) TO authenticated, anon, service_role;

-- Fixture: 1 system admin (takes the intake), 2 and 3 sales managers of one department.
CREATE TEMP TABLE utr_actors(n INTEGER, coarse platform.business_role, claims TEXT);
INSERT INTO utr_actors(n, coarse) VALUES (1, 'admin'), (2, NULL), (3, NULL);
INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.utr_id(1), 'UTR Fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.utr_id(100 + n), 'utr-' || n || '@example.invalid', '{}'::JSONB FROM utr_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.utr_id(200 + n), pg_temp.utr_id(100 + n), 'UTR Actor ' || n, 'active', 1 FROM utr_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  SELECT pg_temp.utr_id(300 + a.n), pg_temp.utr_id(1), pg_temp.utr_id(200 + a.n), 'active', a.coarse,
    CASE WHEN a.coarse IS NULL THEN NULL ELSE (SELECT id FROM platform.role_bundle_versions
      WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1) END
  FROM utr_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE id = pg_temp.utr_id(301);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.utr_id(401), pg_temp.utr_id(1), 'organization', pg_temp.utr_id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  VALUES (pg_temp.utr_id(1), pg_temp.utr_id(301), pg_temp.utr_id(401), 1, 1, TRUE, 'system', 'UTR synthetic scope',
    pg_temp.utr_id(601));
INSERT INTO platform.staff_departments(id, organization_id, name) VALUES
  (pg_temp.utr_id(901), pg_temp.utr_id(1), 'UTR Sales');
INSERT INTO platform.staff_organizational_details(organization_id, membership_id, department_id) VALUES
  (pg_temp.utr_id(1), pg_temp.utr_id(302), pg_temp.utr_id(901)),
  (pg_temp.utr_id(1), pg_temp.utr_id(303), pg_temp.utr_id(901));

CREATE TEMP TABLE utr_roles(role_id UUID, label TEXT, keys JSONB, request_base INTEGER);
INSERT INTO utr_roles VALUES
 (pg_temp.utr_id(1103), 'Sales Manager', '["client.read","communication.manual.send","communication.read.full","communication.read.summary","lead.read","lead.sales.owner.assign","lead.sales.workflow.manage","staff.task.read"]', 1130);
CREATE TEMP TABLE utr_grants(membership INTEGER, role_id UUID, scope JSONB);
INSERT INTO utr_grants VALUES
 (302, pg_temp.utr_id(1103), jsonb_build_object('kind', 'department', 'key', pg_temp.utr_id(901), 'resourceKind', NULL)),
 (303, pg_temp.utr_id(1103), jsonb_build_object('kind', 'department', 'key', pg_temp.utr_id(901), 'resourceKind', NULL));
CREATE TEMP TABLE utr_versions AS SELECT m.id AS membership_id, p.access_version
  FROM platform.organization_memberships m JOIN platform.profiles p ON p.id = m.profile_id
  WHERE m.organization_id = pg_temp.utr_id(1);
GRANT SELECT ON utr_roles, utr_grants, utr_versions TO authenticated;

SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.utr_id(101),
  'claims', jsonb_build_object('sub', pg_temp.utr_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS utr_admin_setup \gset
SET LOCAL request.jwt.claims TO :'utr_admin_setup';
SET LOCAL ROLE authenticated;
DO $utr_roles$
DECLARE r RECORD; published JSONB; m INTEGER; items JSONB; bindings JSONB; bundles JSONB := '{}'::JSONB;
BEGIN
  FOR r IN SELECT * FROM utr_roles ORDER BY request_base LOOP
    PERFORM platform.staff_role_command(pg_temp.utr_id(1), r.role_id, 0, 'create',
      jsonb_build_object('label', 'UTR ' || r.label, 'description', 'Synthetic role',
        'permissionKeys', r.keys), 'UTR create role', pg_temp.utr_id(r.request_base + 1));
    published := platform.staff_role_publish(pg_temp.utr_id(1), r.role_id, 1,
      platform.staff_role_impact(pg_temp.utr_id(1), r.role_id, 1) ->> 'impactFingerprint',
      'UTR publish role', pg_temp.utr_id(r.request_base + 2));
    bundles := bundles || jsonb_build_object(r.role_id::TEXT, published ->> 'bundleId');
  END LOOP;
  FOR m IN SELECT DISTINCT membership FROM utr_grants ORDER BY 1 LOOP
    SELECT jsonb_agg(jsonb_build_object('roleId', g.role_id, 'scope', g.scope) ORDER BY g.role_id),
      jsonb_agg(jsonb_build_object('roleId', g.role_id, 'roleVersion', 2,
        'bundleId', (bundles ->> g.role_id::TEXT)::UUID, 'bundleVersion', 1) ORDER BY g.role_id)
      INTO items, bindings FROM utr_grants g WHERE g.membership = m;
    PERFORM platform.staff_role_assignments_save(pg_temp.utr_id(1), pg_temp.utr_id(m),
      (SELECT access_version FROM utr_versions WHERE membership_id = pg_temp.utr_id(m)), items, bindings,
      'UTR grant roles', pg_temp.utr_id(2000 + m));
  END LOOP;
END
$utr_roles$;
RESET ROLE;
UPDATE utr_actors a SET claims = (platform_private.custom_access_token_hook(jsonb_build_object(
  'user_id', pg_temp.utr_id(100 + a.n),
  'claims', jsonb_build_object('sub', pg_temp.utr_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT;
SELECT claims AS utr_m2 FROM utr_actors WHERE n = 2 \gset
SELECT claims AS utr_m3 FROM utr_actors WHERE n = 3 \gset
SELECT claims AS utr_m1 FROM utr_actors WHERE n = 1 \gset

CREATE TEMP TABLE utr_clock(t0 TIMESTAMPTZ NOT NULL);
INSERT INTO utr_clock VALUES (date_trunc('second', clock_timestamp() - INTERVAL '2 hours'));
CREATE FUNCTION pg_temp.utr_channel() RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$ SELECT pg_temp.utr_id(9001) $$;
CREATE FUNCTION pg_temp.utr_msg(p_id TEXT, p_chat TEXT, p_n INTEGER, p_text TEXT) RETURNS JSONB LANGUAGE SQL STABLE AS $$
  SELECT jsonb_build_object('messageId', p_id, 'channelId', pg_temp.utr_channel()::TEXT, 'chatType', 'whatsapp',
    'chatId', p_chat, 'dateTime', to_char((SELECT t0 FROM utr_clock) + p_n * INTERVAL '1 second', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'type', 'text', 'isEcho', FALSE, 'text', p_text, 'status', 'inbound')
$$;
CREATE FUNCTION pg_temp.utr_ingest(p_message JSONB) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE r JSONB; v_event UUID; v_elements JSONB := jsonb_build_array(jsonb_build_object('kind', 'message', 'element', p_message));
BEGIN
  r := pg_temp.utr_svc(format('SELECT platform.wazzup_webhook_persist_v1(%L, %L, ''current'', %L::jsonb, ''{}''::jsonb)',
    pg_temp.utr_id(1), encode(sha256(convert_to(v_elements::TEXT, 'UTF8')), 'hex'), v_elements));
  IF r ? 'error' THEN RAISE EXCEPTION 'UTR ingest: %', r; END IF;
  SELECT e.id INTO v_event FROM platform_private.provider_webhook_events e
  WHERE e.organization_id = pg_temp.utr_id(1) AND e.provider = 'wazzup' AND e.payload_id = p_message ->> 'messageId';
  RETURN pg_temp.utr_svc(format('SELECT platform.wazzup_project_event_v1(%L, %L, %L, %L)', pg_temp.utr_id(1), v_event,
    pg_temp.utr_id(301), gen_random_uuid()));
END
$$;
CREATE FUNCTION pg_temp.utr_conv(p_digits TEXT) RETURNS UUID LANGUAGE SQL STABLE AS $$
  SELECT b.conversation_id FROM platform_private.wazzup_chat_bindings b
  WHERE b.organization_id = pg_temp.utr_id(1) AND b.chat_digits = p_digits
$$;
CREATE FUNCTION pg_temp.utr_lead(p_digits TEXT) RETURNS UUID LANGUAGE SQL STABLE AS $$
  SELECT c.canonical_lead_id FROM platform.communication_conversations c WHERE c.id = pg_temp.utr_conv(p_digits)
$$;
CREATE FUNCTION pg_temp.utr_pool(p_claims TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.utr_call('authenticated', p_claims, 'SELECT platform.staff_sales_unsorted_v1()')
$$;
CREATE FUNCTION pg_temp.utr_take(p_claims TEXT, p_lead UUID, p_request UUID) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.utr_call('authenticated', p_claims,
    format('SELECT platform.staff_sales_unsorted_take_v1(%L, %L)', p_lead, p_request))
$$;

SELECT pg_temp.utr_svc(format('SELECT platform.wazzup_channel_bind_v1(%L, %L, ''whatsapp'', ''0087'', %L, %L)',
  pg_temp.utr_id(1), pg_temp.utr_channel(), repeat('e', 64), pg_temp.utr_id(801))) AS utr_bind \gset
SELECT pg_temp.utr_svc(format('SELECT platform.wazzup_channel_observe_v1(%L, %L, ''active'', %L)',
  pg_temp.utr_id(1), pg_temp.utr_channel(), clock_timestamp())) AS utr_obs \gset
SELECT pg_temp.utr_svc(format('SELECT platform.whatsapp_transport_configure_v1(%L, ''wazzup'', NULL, NULL, %L)',
  pg_temp.utr_id(1), pg_temp.utr_id(802))) AS utr_cfg \gset
SELECT pg_temp.utr_assert((:'utr_cfg'::JSONB ->> 'transport') = 'wazzup', 'fixture: transport wazzup: ' || :'utr_cfg');

CREATE FUNCTION pg_temp.utr_board(p_claims TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.utr_call('authenticated', p_claims, 'SELECT platform.staff_sales_lead_pages_v1(50, 4)')
$$;
CREATE FUNCTION pg_temp.utr_requests(p_claims TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.utr_call('authenticated', p_claims,
    format('SELECT platform.staff_requests_queue_v4(%L::UUID, ''all'', ''all'', 50, NULL, 0)', pg_temp.utr_id(1)))
$$;
-- Строка лида на доске: ответственный, версия и что этап считается с прихода; ошибка чтения — сама ошибка.
CREATE FUNCTION pg_temp.utr_row(p_board JSONB, p_lead UUID) RETURNS TEXT LANGUAGE SQL STABLE AS $$
  SELECT COALESCE(p_board ->> 'message', (SELECT format('%s v%s %s', right(r ->> 'current_owner_membership_id', 3), r ->> 'workflow_version',
      CASE WHEN (r ->> 'stage_entered_at')::TIMESTAMPTZ = (r ->> 'created_at')::TIMESTAMPTZ THEN 'since arrival' ELSE 'since a change' END)
    FROM jsonb_array_elements(p_board -> 'rows') AS r WHERE r ->> 'lead_id' = p_lead::TEXT), 'no row')
$$;
CREATE FUNCTION pg_temp.utr_edit(p_claims TEXT, p_lead UUID, p_version INTEGER, p_stage TEXT, p_owner UUID, p_reason TEXT)
RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.utr_call('authenticated', p_claims, format(
    'SELECT platform.mutate_sales_lead_workflow(%L::UUID, %s, gen_random_uuid(), %L, %L::UUID, NULL, NULL, TRUE, %L)',
    p_lead, p_version, p_stage, p_owner, p_reason))
$$;

-- 1. A manager takes a new chat: the board and «Заявки» read as before, for them and for the admin.
SELECT pg_temp.utr_ingest(pg_temp.utr_msg('t-1', '996000008701', 1, 'Здравствуйте, интересует Китай')) AS utr_in \gset
SELECT pg_temp.utr_lead('996000008701') AS utr_lead \gset
SELECT pg_temp.utr_take(:'utr_m3', :'utr_lead', pg_temp.utr_id(851)) AS utr_taken \gset
SELECT pg_temp.utr_assert(:'utr_taken'::JSONB = jsonb_build_object('lead_id', :'utr_lead', 'workflow_version', 2),
  'the manager takes the lead: ' || :'utr_taken');
SELECT pg_temp.utr_row(pg_temp.utr_board(:'utr_m3'), :'utr_lead') AS utr_own, pg_temp.utr_row(pg_temp.utr_board(:'utr_m1'), :'utr_lead') AS utr_admin,
  pg_temp.utr_requests(:'utr_m1') AS utr_queue \gset
SELECT pg_temp.utr_assert(:'utr_own' = '303 v2 since arrival' AND :'utr_admin' = '303 v2 since arrival',
  'the board reads after a take: ' || :'utr_own' || ' / ' || :'utr_admin');
SELECT pg_temp.utr_assert(NOT :'utr_queue'::JSONB ? 'error', '«Заявки» read after a take: ' || left(:'utr_queue', 200));

-- 2. A repeat answers the same and writes nothing more; the other manager is too late.
SELECT pg_temp.utr_assert(pg_temp.utr_take(:'utr_m3', :'utr_lead', pg_temp.utr_id(851)) = :'utr_taken'::JSONB
  AND pg_temp.utr_take(:'utr_m2', :'utr_lead', gen_random_uuid()) ->> 'error' = 'PT409'
  AND (SELECT count(*) FROM platform_private.sales_lead_workflow_receipts AS r WHERE r.lead_id = :'utr_lead') = 1
  AND (SELECT count(*) FROM platform.audit_events AS e WHERE e.resource_id = :'utr_lead' AND e.actor_kind = 'user') = 1,
  'a repeat and a late manager change nothing');

-- 3. The taker works on, the admin returns the lead to the pool, the other manager takes it: a lead with history.
SELECT pg_temp.utr_edit(:'utr_m3', :'utr_lead', 2, 'no_answer', pg_temp.utr_id(303), NULL) AS utr_work \gset
SELECT pg_temp.utr_edit(:'utr_m1', :'utr_lead', 3, 'new', NULL, 'Вернуть в общий список') AS utr_back \gset
SELECT pg_temp.utr_assert(NOT :'utr_work'::JSONB ? 'error' AND NOT :'utr_back'::JSONB ? 'error'
  AND (pg_temp.utr_pool(:'utr_m2') ->> 'total')::INTEGER = 1, 'worked on and returned: ' || :'utr_work' || ' ' || :'utr_back');
SELECT pg_temp.utr_take(:'utr_m2', :'utr_lead', gen_random_uuid()) AS utr_again \gset
SELECT pg_temp.utr_row(pg_temp.utr_board(:'utr_m1'), :'utr_lead') AS utr_admin \gset
SELECT pg_temp.utr_assert(:'utr_again'::JSONB ->> 'workflow_version' = '5' AND :'utr_admin' = '302 v5 since a change',
  'taken again after the return: ' || :'utr_again' || ' ' || :'utr_admin');

-- 4. The old command left no receipt: that closes the whole board. The repair of the migration opens it, once.
SELECT pg_temp.utr_ingest(pg_temp.utr_msg('t-2', '996000008702', 2, 'Добрый день')) AS utr_in \gset
SELECT pg_temp.utr_lead('996000008702') AS utr_old \gset
UPDATE platform.leads SET current_owner_membership_id = pg_temp.utr_id(303), workflow_version = 2 WHERE id = :'utr_old';
INSERT INTO platform.audit_events(organization_id, actor_kind, actor_profile_id, actor_principal, actor_membership_id, action,
  resource_type, resource_id, before_state, after_state, reason, request_id, resulting_version)
VALUES (pg_temp.utr_id(1), 'user', pg_temp.utr_id(203), 'auth:' || pg_temp.utr_id(103), pg_temp.utr_id(303), 'lead.sales.unsorted.taken',
  'lead', :'utr_old', '{"workflow_version": 1, "current_owner_membership_id": null}',
  jsonb_build_object('workflow_version', 2, 'current_owner_membership_id', pg_temp.utr_id(303)), 'Взят из «Неразобранного»',
  pg_temp.utr_id(852), 2);
SELECT pg_temp.utr_row(pg_temp.utr_board(:'utr_m1'), :'utr_lead') AS utr_closed \gset
SELECT pg_temp.utr_assert(:'utr_closed' = 'sales_stage_entry_evidence_inconsistent', 'the premise: one such lead closes the board: ' || :'utr_closed');
\set utr_repair `sed -n '/^DO \$repair\$/,/^\$repair\$;/p' :'migration_file'`
SELECT pg_temp.utr_assert(length(:'utr_repair') > 0, 'the repair is in the migration');
:utr_repair
:utr_repair
SELECT pg_temp.utr_row(pg_temp.utr_board(:'utr_m1'), :'utr_old') AS utr_admin, pg_temp.utr_row(pg_temp.utr_board(:'utr_m3'), :'utr_old') AS utr_own \gset
SELECT pg_temp.utr_assert(:'utr_admin' = '303 v2 since arrival' AND :'utr_own' = '303 v2 since arrival'
  AND (SELECT count(*) FROM platform_private.sales_lead_workflow_receipts AS r WHERE r.lead_id = :'utr_old'
    AND r.actor_membership_id = pg_temp.utr_id(303)) = 1
  AND EXISTS (SELECT 1 FROM platform.audit_events AS e WHERE e.request_id = pg_temp.utr_id(852)),
  'the repair opens the board once and keeps the old event: ' || :'utr_admin' || ' / ' || :'utr_own');

SELECT 'UNSORTED_TAKE_RECEIPT_SUITE_PASSED' AS utr_suite_marker;
ROLLBACK;
