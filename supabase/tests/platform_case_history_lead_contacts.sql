\set ON_ERROR_STOP on
-- Boundary suite for migration 522: a contact edit made on a lead shows in the «История» of that person's student case.
-- Runs on the real chain right after the migration inside one transaction that is rolled back. Synthetic data only: no
-- provider, no message, no real person or number.
--
-- Proves:
--  1. the phone from the Inbox lead pane and «Изменить» on the lead card each add one row to the case history, with the
--     author and without any value; another person's case gets nothing;
--  2. a direction-only edit, an unchanged phone, a replay and a refused edit add no row; a lead without a case writes only
--     its own event; an edit from the case card still adds exactly one row;
--  3. the posture of the new helper and of the two changed functions.
BEGIN;
SET LOCAL TIME ZONE 'UTC';

\echo A522_CASE_HISTORY_LEAD_CONTACTS_SUITE_START

DO $r$
BEGIN
  IF to_regprocedure('auth.role()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE SET search_path = '' AS
      'SELECT NULLIF(current_setting(''request.jwt.claims'', TRUE), '''')::JSONB ->> ''role'''$fn$;
  END IF;
END $r$;

CREATE FUNCTION pg_temp.id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('52200000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
GRANT EXECUTE ON FUNCTION pg_temp.id(INTEGER) TO authenticated;

CREATE FUNCTION pg_temp.ok(p_label TEXT, p_ok BOOLEAN, p_detail TEXT DEFAULT '') RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF p_ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A522 CHECK FAILED: % (%)', p_label, p_detail; END IF;
END $$;

-- One call as the System Admin: {"ok": result} or {"error": sqlstate, "message": text}.
CREATE FUNCTION pg_temp.as_admin(p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; v_state TEXT; v_message TEXT;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claims', (platform_private.custom_access_token_hook(jsonb_build_object(
      'user_id', pg_temp.id(101), 'claims', jsonb_build_object('sub', pg_temp.id(101), 'role', 'authenticated'))) -> 'claims')::TEXT, TRUE);
    SET LOCAL ROLE authenticated;
    EXECUTE 'SELECT to_jsonb((' || p_sql || '))' INTO result;
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', TRUE);
    RETURN jsonb_build_object('ok', result);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
    RETURN jsonb_build_object('error', v_state, 'message', v_message);
  END;
END $$;

CREATE FUNCTION pg_temp.contact(p_name TEXT, p_phone TEXT, p_email TEXT, p_direction TEXT DEFAULT NULL) RETURNS JSONB
LANGUAGE SQL IMMUTABLE AS $$
  SELECT jsonb_build_object('name', p_name, 'phone', p_phone, 'email', p_email, 'direction', p_direction)
$$;
CREATE FUNCTION pg_temp.edit(p_subject TEXT, p_id UUID, p_request INTEGER, p_expected JSONB, p_values JSONB)
RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.as_admin(format('platform.update_person_contact_v1(%L, %L::UUID, %L::UUID, %L::JSONB, %L::JSONB)',
    p_subject, p_id, pg_temp.id(p_request), p_expected, p_values))
$$;
CREATE FUNCTION pg_temp.pane_phone(p_lead INTEGER, p_request INTEGER, p_expected TEXT, p_phone TEXT)
RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.as_admin(format('platform.set_lead_phone_v1(%L::UUID, %L::UUID, %L, %L)',
    pg_temp.id(p_lead), pg_temp.id(p_request), p_expected, p_phone))
$$;
-- The «История» rows of a case as the CRM reads them: [[action, author], …].
CREATE FUNCTION pg_temp.history(p_case INTEGER) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE answer JSONB;
BEGIN
  answer := pg_temp.as_admin(format('platform.staff_student_case_activity(%L::UUID, 100)', pg_temp.id(p_case)));
  IF NOT answer ? 'ok' THEN RETURN answer; END IF;
  RETURN (SELECT COALESCE(jsonb_agg(jsonb_build_array(e ->> 'action', e -> 'author' ->> 'name')), '[]'::JSONB)
    FROM jsonb_array_elements(answer -> 'ok' -> 'events') AS e);
END $$;
-- N rows «Изменены контакты» by the admin and nothing else.
CREATE FUNCTION pg_temp.rows(n INTEGER) RETURNS JSONB LANGUAGE SQL IMMUTABLE AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_array('student.contact.update', 'A522 Admin')), '[]'::JSONB) FROM generate_series(1, n)
$$;

-- ---------------------------------------------------------------- fixture
INSERT INTO platform.organizations(id, name) VALUES (pg_temp.id(1), 'A522 Fictional organization');
INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES (pg_temp.id(101), 'a522-admin@example.invalid', '{}'::JSONB);
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  VALUES (pg_temp.id(201), pg_temp.id(101), 'A522 Admin', 'active', 1);
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  VALUES (pg_temp.id(301), pg_temp.id(1), pg_temp.id(201), 'active', 'admin',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1), TRUE);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.id(401), pg_temp.id(1), 'organization', pg_temp.id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version, assignment_version,
  granted, actor_kind, reason, request_id)
  VALUES (pg_temp.id(1), pg_temp.id(301), pg_temp.id(401), 1, 1, TRUE, 'system', 'A522 scope', pg_temp.id(601));

-- Replica mode skips triggers and foreign keys, keeps CHECKs. Leads 7001 and 7002 have a case, 7003 has none.
SET LOCAL session_replication_role = replica;
INSERT INTO platform.clients(id, organization_id, display_name, normalized_name, phone, normalized_phone)
  SELECT pg_temp.id(6000 + c.n), pg_temp.id(1), c.name, platform_private.normalize_person_name(c.name), c.phone, c.phone
  FROM (VALUES (1, 'Тест Первый', '+996555521001'), (2, 'Тест Второй', '+996555521002'), (3, 'Тест Третий', '+996555521003')) AS c(n, name, phone);
INSERT INTO platform.leads(id, organization_id, client_id, current_owner_membership_id, stage_key, source_key, lifecycle_state)
  SELECT pg_temp.id(7000 + n), pg_temp.id(1), pg_temp.id(6000 + n), pg_temp.id(301), 'new', 'office', 'open' FROM generate_series(1, 3) AS n;
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  SELECT pg_temp.id(4100 + n), pg_temp.id(1), 'student_case', pg_temp.id(4000 + n), 1 FROM generate_series(1, 2) AS n;
INSERT INTO platform.student_cases(id, organization_id, responsible_sales_membership_id, current_curator_membership_id,
  source_key, student_display_name, target_country, target_degree, program_direction, operational_stage, state, handoff_at,
  current_scope_id, current_scope_version, admissions_direction, pipeline_stage, canonical_client_id, canonical_lead_id,
  created_at, updated_at)
SELECT pg_temp.id(4000 + n), pg_temp.id(1), pg_temp.id(301), pg_temp.id(301), 'synthetic:a522:' || n,
  CASE n WHEN 1 THEN 'Тест Первый' ELSE 'Тест Второй' END, 'China', 'bachelor', 'CN', 'documents', 'active',
  statement_timestamp(), pg_temp.id(4100 + n), 1, 'CN', 'documents', pg_temp.id(6000 + n), pg_temp.id(7000 + n),
  statement_timestamp(), statement_timestamp()
FROM generate_series(1, 2) AS n;
SET LOCAL session_replication_role = origin;

SELECT pg_temp.ok('both cases start with an empty history', pg_temp.history(4001) = '[]'::JSONB AND pg_temp.history(4002) = '[]'::JSONB,
  pg_temp.history(4001)::TEXT);

-- ---------------------------------------------------------------- 1. The edits that must show
SELECT pg_temp.pane_phone(7001, 3001, '+996555521001', '0555 521 101') AS pane \gset
SELECT pg_temp.ok('the pane saves the phone', (:'pane'::JSONB) -> 'ok' ->> 'status' = 'saved', :'pane');
SELECT pg_temp.ok('the phone from the Inbox pane is a row of the case with its author',
  pg_temp.history(4001) = pg_temp.rows(1), pg_temp.history(4001)::TEXT);

SELECT pg_temp.edit('lead', pg_temp.id(7001), 3002, pg_temp.contact('Тест Первый', '+996555521101', NULL),
  pg_temp.contact('Тест Новый', '+996555521101', 'a522-new@example.invalid')) AS card \gset
SELECT pg_temp.ok('the lead card saves the name and the e-mail', (:'card'::JSONB) -> 'ok' -> 'changed' = '["name", "email"]'::JSONB, :'card');
SELECT pg_temp.ok('the edit from the lead card is a second row', pg_temp.history(4001) = pg_temp.rows(2), pg_temp.history(4001)::TEXT);
SELECT pg_temp.ok('another person''s case gets nothing', pg_temp.history(4002) = '[]'::JSONB, pg_temp.history(4002)::TEXT);
SELECT pg_temp.ok('the case events name the fields only: no name, e-mail or digits of a number',
  (SELECT count(*) = 2 AND bool_and((before_state::TEXT || after_state::TEXT) !~ '[0-9]|@|[А-Яа-я]')
     AND bool_and(actor_profile_id = pg_temp.id(201))
   FROM platform.audit_events WHERE organization_id = pg_temp.id(1) AND action = 'student.contact.update'));

-- ---------------------------------------------------------------- 2. What adds no row
SELECT pg_temp.ok('a replay of both edits adds nothing',
  pg_temp.pane_phone(7001, 3001, '+996555521001', '0555 521 101') ? 'ok'
  AND pg_temp.edit('lead', pg_temp.id(7001), 3002, pg_temp.contact('Тест Первый', '+996555521101', NULL),
    pg_temp.contact('Тест Новый', '+996555521101', 'a522-new@example.invalid')) ? 'ok'
  AND pg_temp.history(4001) = pg_temp.rows(2), pg_temp.history(4001)::TEXT);
SELECT pg_temp.ok('the same number again changes nothing and adds nothing',
  pg_temp.pane_phone(7001, 3003, '+996555521101', '+996555521101') -> 'ok' ->> 'changed' = 'false'
  AND pg_temp.history(4001) = pg_temp.rows(2), pg_temp.history(4001)::TEXT);
SELECT pg_temp.ok('a direction alone is not a contact',
  pg_temp.edit('lead', pg_temp.id(7001), 3004, pg_temp.contact('Тест Новый', '+996555521101', 'a522-new@example.invalid'),
    pg_temp.contact('Тест Новый', '+996555521101', 'a522-new@example.invalid', 'MY')) -> 'ok' -> 'changed' = '["direction"]'::JSONB
  AND pg_temp.history(4001) = pg_temp.rows(2), pg_temp.history(4001)::TEXT);
SELECT pg_temp.ok('a refused edit adds nothing',
  pg_temp.pane_phone(7001, 3005, '+996555521101', '+996555521002') ->> 'error' = '23505'
  AND pg_temp.history(4001) = pg_temp.rows(2), pg_temp.history(4001)::TEXT);
SELECT pg_temp.ok('a lead without a case writes only its own event',
  pg_temp.pane_phone(7003, 3006, '+996555521003', '+996555521103') -> 'ok' ->> 'changed' = 'true'
  AND (SELECT count(*) FROM platform.audit_events WHERE organization_id = pg_temp.id(1) AND action = 'student.contact.update') = 2);
SELECT pg_temp.ok('an edit from the case card is still exactly one row',
  pg_temp.edit('case', pg_temp.id(4002), 3007, pg_temp.contact('Тест Второй', '+996555521002', NULL),
    pg_temp.contact('Тест Второй', '+996555521102', NULL)) ? 'ok'
  AND pg_temp.history(4002) = pg_temp.rows(1), pg_temp.history(4002)::TEXT);

-- ---------------------------------------------------------------- 3. Posture
SELECT pg_temp.ok('the helper is closed to every API role; the changed functions keep their posture',
  (SELECT bool_and(NOT has_function_privilege(r, 'platform_private.record_client_case_contact_change(uuid,uuid,uuid,uuid,text[],uuid)', 'EXECUTE'))
     FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) AS r)
  AND (SELECT count(*) = 2 AND bool_and(p.prosecdef AND p.proconfig = ARRAY['search_path=""']
       AND has_function_privilege('authenticated', p.oid, 'EXECUTE') AND NOT has_function_privilege('anon', p.oid, 'EXECUTE'))
     FROM pg_proc p WHERE p.oid IN ('private.update_person_contact_v1(text,uuid,uuid,jsonb,jsonb)'::regprocedure,
       'private.set_lead_phone_v1(uuid,uuid,text,text)'::regprocedure)));

\echo A522_CASE_HISTORY_LEAD_CONTACTS_SUITE_PASSED
ROLLBACK;
