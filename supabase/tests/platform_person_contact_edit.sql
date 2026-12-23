\set ON_ERROR_STOP on
-- Boundary suite for migration 457 «исправить имя, телефон, почту в карточке лида и студента».
-- Runs on the real chain right after 457 inside one transaction that is rolled back. Synthetic people only.
--
-- Proves:
--  1. access: the Admin and the curator of the case (profile.manage) read and edit; staff without the permission, the Student,
--     anon and service_role are refused, an unknown record looks the same; a refused call changes nothing;
--  2. the name: the client, the case, the анкета name and the cabinet name follow when they held the same name; a client with
--     ANOTHER name (a parent) keeps it; a stale name is PT409, an empty one 22023;
--  3. the phone and the e-mail: canonical +country form, another active client's number or e-mail 23505, clearing the phone
--     refused, clearing the e-mail allowed while there is a phone; an unchanged legacy value never blocks a name fix;
--  4. all or nothing: a good name with a taken phone writes nothing;
--  5. the lead's direction follows the column CHECK; a case has no direction here;
--  6. idempotent replay, request-id conflict, one audit event without the name, the e-mail or the full number;
--  7. the posture of the new objects.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

\echo A457_PERSON_CONTACT_EDIT_SUITE_START

CREATE FUNCTION pg_temp.a457_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('45700000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
GRANT EXECUTE ON FUNCTION pg_temp.a457_id(INTEGER) TO authenticated, anon, service_role;
CREATE FUNCTION pg_temp.a457_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A457: %', message; END IF;
END
$$;
-- One call as a person: {"ok": result} or {"error": sqlstate, "message": text}.
CREATE FUNCTION pg_temp.a457_call(p_who INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; v_state TEXT; v_message TEXT;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claims', (platform_private.custom_access_token_hook(jsonb_build_object(
      'user_id', pg_temp.a457_id(p_who), 'claims', jsonb_build_object('sub', pg_temp.a457_id(p_who), 'role', 'authenticated',
        'email', 'a457-' || p_who || '@example.invalid'))) -> 'claims')::TEXT, TRUE);
    SET LOCAL ROLE authenticated;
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
CREATE FUNCTION pg_temp.a457_values(p_name TEXT, p_phone TEXT, p_email TEXT, p_direction TEXT DEFAULT NULL) RETURNS JSONB
LANGUAGE SQL IMMUTABLE AS $$
  SELECT jsonb_build_object('name', p_name, 'phone', p_phone, 'email', p_email, 'direction', p_direction)
$$;
CREATE FUNCTION pg_temp.a457_update(p_who INTEGER, p_subject TEXT, p_id UUID, p_request INTEGER, p_expected JSONB, p_values JSONB)
RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a457_call(p_who, format('platform.update_person_contact_v1(%L, %L::UUID, %L::UUID, %L::JSONB, %L::JSONB)',
    p_subject, p_id, pg_temp.a457_id(p_request), p_expected, p_values))
$$;
CREATE FUNCTION pg_temp.a457_read(p_who INTEGER, p_subject TEXT, p_id UUID) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a457_call(p_who, format('platform.read_person_contact_v1(%L, %L::UUID)', p_subject, p_id))
$$;

-- ---------------------------------------------------------------------------
-- Fixture. People: 1 System Admin, 2 curator of both cases (profile.manage), 3 staff who reads the China cases but may not edit
-- a profile, 5 the Student of case 401.
-- ---------------------------------------------------------------------------
INSERT INTO platform.organizations(id, name) VALUES (pg_temp.a457_id(1), 'A457 Fictional organization');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a457_id(100 + n), 'a457-' || (100 + n) || '@example.invalid', '{}'::JSONB FROM unnest(ARRAY[1, 2, 3, 5]) AS n;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a457_id(200 + n), pg_temp.a457_id(100 + n), CASE n WHEN 5 THEN 'Айбек Асано' ELSE 'A457 Person ' || n END, 'active', 1
  FROM unnest(ARRAY[1, 2, 3, 5]) AS n;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, is_system_admin)
  SELECT pg_temp.a457_id(300 + n), pg_temp.a457_id(1), pg_temp.a457_id(200 + n), 'active',
    CASE n WHEN 1 THEN 'admin'::platform.business_role WHEN 5 THEN 'student'::platform.business_role END,
    CASE n WHEN 1 THEN (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1)
      WHEN 5 THEN (SELECT id FROM platform.role_bundle_versions WHERE role = 'student' AND status = 'published' ORDER BY version DESC LIMIT 1) END,
    n = 1
  FROM unnest(ARRAY[1, 2, 3, 5]) AS n;
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.a457_id(501), pg_temp.a457_id(1), 'organization', pg_temp.a457_id(1), 1),
  (pg_temp.a457_id(1401), pg_temp.a457_id(1), 'student_case', pg_temp.a457_id(401), 1),
  (pg_temp.a457_id(1402), pg_temp.a457_id(1), 'student_case', pg_temp.a457_id(402), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id) VALUES
  (pg_temp.a457_id(1), pg_temp.a457_id(301), pg_temp.a457_id(501), 1, 1, TRUE, 'system', 'A457 synthetic organization scope', pg_temp.a457_id(601)),
  (pg_temp.a457_id(1), pg_temp.a457_id(305), pg_temp.a457_id(1401), 1, 1, TRUE, 'system', 'A457 synthetic case scope', pg_temp.a457_id(602));

-- Two leads through the real manual path: A is the student himself, B is a parent.
SELECT pg_temp.a457_call(101, format('platform.create_manual_sales_lead(%L::UUID, %L::UUID, %L, %L, %L, %L, %L::UUID, %L)',
  pg_temp.a457_id(1), pg_temp.a457_id(1001), 'Айбек Асано', '+996555457001', 'a457-first@example.invalid', 'office', pg_temp.a457_id(301), 'CN')) AS a457_new_a \gset
SELECT pg_temp.a457_call(101, format('platform.create_manual_sales_lead(%L::UUID, %L::UUID, %L, %L, NULL, %L, %L::UUID, NULL)',
  pg_temp.a457_id(1), pg_temp.a457_id(1002), 'Мама Бермет', '+996555457002', 'office', pg_temp.a457_id(301))) AS a457_new_b \gset
SELECT pg_temp.a457_assert((:'a457_new_a'::JSONB) ? 'ok' AND (:'a457_new_b'::JSONB) ? 'ok', 'two leads created: ' || :'a457_new_a' || :'a457_new_b');
SELECT (:'a457_new_a'::JSONB) -> 'ok' ->> 'lead_id' AS a457_lead_a, (:'a457_new_b'::JSONB) -> 'ok' ->> 'lead_id' AS a457_lead_b \gset
SELECT client_id AS a457_client_a FROM platform.leads WHERE id = :'a457_lead_a' \gset
SELECT client_id AS a457_client_b FROM platform.leads WHERE id = :'a457_lead_b' \gset

SET LOCAL session_replication_role = replica;
INSERT INTO platform.student_cases(id, organization_id, student_membership_id, responsible_sales_membership_id,
  current_curator_membership_id, source_key, student_display_name, target_country, target_degree, program_direction,
  operational_stage, state, handoff_at, current_scope_id, current_scope_version, admissions_direction, pipeline_stage,
  portal_activated_at, canonical_client_id, canonical_lead_id, created_at, updated_at)
SELECT pg_temp.a457_id(400 + n), pg_temp.a457_id(1), CASE n WHEN 1 THEN pg_temp.a457_id(305) END, pg_temp.a457_id(302), pg_temp.a457_id(302),
  'synthetic:a457:' || n, CASE n WHEN 1 THEN 'Айбек Асано' ELSE 'Бекзат Асанов' END, 'China', 'bachelor', 'CN', 'documents', 'active',
  statement_timestamp(), pg_temp.a457_id(1400 + n), 1, 'CN', 'documents', CASE n WHEN 1 THEN statement_timestamp() END,
  CASE n WHEN 1 THEN :'a457_client_a'::UUID ELSE :'a457_client_b'::UUID END,
  CASE n WHEN 1 THEN :'a457_lead_a'::UUID ELSE :'a457_lead_b'::UUID END, statement_timestamp(), statement_timestamp()
FROM generate_series(1, 2) AS n;
INSERT INTO platform.student_profiles(id, organization_id, student_case_id, revision, preferred_display_name,
  communication_language, citizenship_country, residency_country, current_education_summary, academic_summary, language_summary,
  budget_band, decision_participant_labels, consent_status, next_step, created_by_membership_id, updated_by_membership_id)
VALUES (pg_temp.a457_id(701), pg_temp.a457_id(1), pg_temp.a457_id(401), 1, 'Айбек Асано', 'ru', 'Kyrgyzstan', 'Kyrgyzstan', 'School',
  'School', 'English', 'Unknown', ARRAY[]::TEXT[], 'not_recorded', 'Next step', pg_temp.a457_id(302), pg_temp.a457_id(302));
SET LOCAL session_replication_role = origin;

CREATE TEMP TABLE a457_roles(role_id UUID, label TEXT, keys JSONB, request_base INTEGER);
INSERT INTO a457_roles VALUES
 (pg_temp.a457_id(1101), 'Curator', '["case.read.full","case.read.summary","profile.read.full","profile.manage"]', 1110),
 (pg_temp.a457_id(1106), 'Direction reader', '["case.read.full","case.read.summary","profile.read.full"]', 1160);
CREATE TEMP TABLE a457_grants(membership INTEGER, role_id UUID, scope JSONB);
INSERT INTO a457_grants VALUES
 (302, pg_temp.a457_id(1101), jsonb_build_object('kind', 'own', 'key', NULL, 'resourceKind', NULL)),
 (303, pg_temp.a457_id(1106), jsonb_build_object('kind', 'direction', 'key', 'CN', 'resourceKind', NULL));
CREATE TEMP TABLE a457_versions AS SELECT m.id AS membership_id, p.access_version
  FROM platform.organization_memberships m JOIN platform.profiles p ON p.id = m.profile_id
  WHERE m.organization_id = pg_temp.a457_id(1);
GRANT SELECT ON a457_roles, a457_grants, a457_versions TO authenticated;
SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a457_id(101),
  'claims', jsonb_build_object('sub', pg_temp.a457_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS a457_admin_setup \gset
SET LOCAL request.jwt.claims TO :'a457_admin_setup';
SET LOCAL ROLE authenticated;
DO $a457_roles$
DECLARE r RECORD; published JSONB; m INTEGER; items JSONB; bindings JSONB; bundles JSONB := '{}'::JSONB;
BEGIN
  FOR r IN SELECT * FROM a457_roles ORDER BY request_base LOOP
    PERFORM platform.staff_role_command(pg_temp.a457_id(1), r.role_id, 0, 'create',
      jsonb_build_object('label', 'A457 ' || r.label, 'description', 'Contact edit synthetic role',
        'permissionKeys', r.keys), 'A457 create role', pg_temp.a457_id(r.request_base + 1));
    published := platform.staff_role_publish(pg_temp.a457_id(1), r.role_id, 1,
      platform.staff_role_impact(pg_temp.a457_id(1), r.role_id, 1) ->> 'impactFingerprint',
      'A457 publish role', pg_temp.a457_id(r.request_base + 2));
    bundles := bundles || jsonb_build_object(r.role_id::TEXT, published ->> 'bundleId');
  END LOOP;
  FOR m IN SELECT DISTINCT membership FROM a457_grants ORDER BY 1 LOOP
    SELECT jsonb_agg(jsonb_build_object('roleId', g.role_id, 'scope', g.scope) ORDER BY g.role_id),
      jsonb_agg(jsonb_build_object('roleId', g.role_id, 'roleVersion', 2,
        'bundleId', (bundles ->> g.role_id::TEXT)::UUID, 'bundleVersion', 1) ORDER BY g.role_id)
      INTO items, bindings FROM a457_grants g WHERE g.membership = m;
    PERFORM platform.staff_role_assignments_save(pg_temp.a457_id(1), pg_temp.a457_id(m),
      (SELECT access_version FROM a457_versions WHERE membership_id = pg_temp.a457_id(m)), items, bindings,
      'A457 grant roles', pg_temp.a457_id(2000 + m));
  END LOOP;
END
$a457_roles$;
RESET ROLE;
SET LOCAL request.jwt.claims TO '';

-- ---------------------------------------------------------------------------
-- 1. Access.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a457_read(102, 'case', pg_temp.a457_id(401)) AS a457_seen \gset
SELECT pg_temp.a457_assert((:'a457_seen'::JSONB) -> 'ok' ->> 'name' = 'Айбек Асано'
  AND (:'a457_seen'::JSONB) -> 'ok' ->> 'phone' = '+996555457001'
  AND (:'a457_seen'::JSONB) -> 'ok' ->> 'email' = 'a457-first@example.invalid'
  AND ((:'a457_seen'::JSONB) -> 'ok' ->> 'contact')::BOOLEAN, 'the curator reads the current values: ' || :'a457_seen');
SELECT pg_temp.a457_assert(pg_temp.a457_read(101, 'lead', :'a457_lead_a') -> 'ok' ->> 'direction' = 'CN', 'the Admin reads the lead with its direction');
SELECT pg_temp.a457_assert(bool_and(answer ->> 'error' = '42501'), 'refused: ' || string_agg(answer::TEXT, ' ')) FROM (VALUES
  (pg_temp.a457_read(103, 'case', pg_temp.a457_id(401))), (pg_temp.a457_read(105, 'case', pg_temp.a457_id(401))),
  (pg_temp.a457_read(102, 'lead', :'a457_lead_a')), (pg_temp.a457_read(101, 'case', pg_temp.a457_id(9999))),
  (pg_temp.a457_read(101, 'client', :'a457_client_a')),
  (pg_temp.a457_update(103, 'case', pg_temp.a457_id(401), 3001, pg_temp.a457_values('Айбек Асано', NULL, NULL), pg_temp.a457_values('X', NULL, NULL))),
  (pg_temp.a457_update(105, 'case', pg_temp.a457_id(401), 3002, pg_temp.a457_values('Айбек Асано', NULL, NULL), pg_temp.a457_values('X', NULL, NULL)))
) AS refused(answer);
SELECT pg_temp.a457_assert((SELECT student_display_name FROM platform.student_cases WHERE id = pg_temp.a457_id(401)) = 'Айбек Асано'
  AND NOT EXISTS (SELECT 1 FROM platform_private.person_contact_edit_receipts), 'a refused call changes nothing');

-- ---------------------------------------------------------------------------
-- 2. Name.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a457_update(102, 'case', pg_temp.a457_id(401), 3010, pg_temp.a457_values('Айбек Асано', '+996555457001', 'a457-first@example.invalid'),
  pg_temp.a457_values('  Айбек   Асанов ', '+996555457001', 'a457-first@example.invalid')) AS a457_name \gset
SELECT pg_temp.a457_assert((:'a457_name'::JSONB) -> 'ok' ->> 'status' = 'saved' AND (:'a457_name'::JSONB) -> 'ok' -> 'changed' = '["name"]'::JSONB
  AND (:'a457_name'::JSONB) -> 'ok' -> 'contact' ->> 'name' = 'Айбек Асанов', 'the curator corrects the name: ' || :'a457_name');
SELECT pg_temp.a457_assert((SELECT student_display_name FROM platform.student_cases WHERE id = pg_temp.a457_id(401)) = 'Айбек Асанов'
  AND (SELECT display_name FROM platform.clients WHERE id = :'a457_client_a') = 'Айбек Асанов'
  AND (SELECT preferred_display_name = 'Айбек Асанов' AND revision = 2 FROM platform.student_profiles WHERE id = pg_temp.a457_id(701))
  AND (SELECT display_name FROM platform.profiles WHERE id = pg_temp.a457_id(205)) = 'Айбек Асанов',
  'the client, the case, the анкета name and the cabinet name follow');
-- A parent is the client: the student's name changes, the parent's does not, and the other way round.
SELECT pg_temp.a457_assert(pg_temp.a457_update(102, 'case', pg_temp.a457_id(402), 3011, pg_temp.a457_values('Бекзат Асанов', '+996555457002', NULL),
  pg_temp.a457_values('Бекзат Асанбеков', '+996555457002', NULL)) ? 'ok', 'the second student is renamed');
SELECT pg_temp.a457_assert((SELECT display_name FROM platform.clients WHERE id = :'a457_client_b') = 'Мама Бермет', 'the parent keeps the name');
SELECT pg_temp.a457_assert(pg_temp.a457_update(101, 'lead', :'a457_lead_b', 3012, pg_temp.a457_values('Мама Бермет', '+996555457002', NULL),
  pg_temp.a457_values('Бермет Асанбекова', '+996555457002', NULL)) ? 'ok', 'the parent is renamed');
SELECT pg_temp.a457_assert((SELECT student_display_name FROM platform.student_cases WHERE id = pg_temp.a457_id(402)) = 'Бекзат Асанбеков', 'the student keeps the name');
SELECT pg_temp.a457_assert(pg_temp.a457_update(102, 'case', pg_temp.a457_id(401), 3013, pg_temp.a457_values('Айбек Асано', NULL, NULL),
    pg_temp.a457_values('Другое имя', NULL, NULL)) ->> 'error' = 'PT409', 'a stale name is PT409');
SELECT pg_temp.a457_assert(pg_temp.a457_update(102, 'case', pg_temp.a457_id(401), 3014, pg_temp.a457_values('Айбек Асанов', NULL, NULL),
    pg_temp.a457_values('  ', NULL, NULL)) ->> 'message' = 'person_contact_name_invalid', 'an empty name is refused');

-- ---------------------------------------------------------------------------
-- 3. Phone and e-mail.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a457_update(102, 'case', pg_temp.a457_id(401), 3020, pg_temp.a457_values('Айбек Асанов', '+996555457001', 'a457-first@example.invalid'),
  pg_temp.a457_values('Айбек Асанов', '0 (555) 457-101', 'A457-New@example.invalid')) AS a457_contact \gset
SELECT pg_temp.a457_assert((:'a457_contact'::JSONB) -> 'ok' -> 'contact' ->> 'phone' = '+996555457101'
  AND (SELECT normalized_phone = '+996555457101' AND email = 'A457-New@example.invalid' AND normalized_email = 'a457-new@example.invalid'
    FROM platform.clients WHERE id = :'a457_client_a'), 'phone and e-mail are saved: ' || :'a457_contact');
SELECT pg_temp.a457_assert(pg_temp.a457_update(101, 'lead', :'a457_lead_b', 3021, pg_temp.a457_values('Бермет Асанбекова', '+996555457002', NULL),
    pg_temp.a457_values('Бермет Асанбекова', '0555 457 101', NULL)) ->> 'message' = 'person_contact_phone_taken', 'the number of another client is refused');
SELECT pg_temp.a457_assert(pg_temp.a457_update(101, 'lead', :'a457_lead_b', 3022, pg_temp.a457_values('Бермет Асанбекова', '+996555457002', NULL),
    pg_temp.a457_values('Бермет Асанбекова', '+996555457002', 'a457-NEW@example.invalid')) ->> 'message' = 'person_contact_email_taken', 'the e-mail of another client is refused');
SELECT pg_temp.a457_assert(pg_temp.a457_update(101, 'lead', :'a457_lead_b', 3023, pg_temp.a457_values('Бермет Асанбекова', '+996555457002', NULL),
    pg_temp.a457_values('Бермет Асанбекова', '', NULL)) ->> 'message' = 'person_contact_phone_invalid', 'a phone cannot be cleared');
SELECT pg_temp.a457_assert(pg_temp.a457_update(101, 'lead', :'a457_lead_b', 3024, pg_temp.a457_values('Бермет Асанбекова', '+996555457002', NULL),
    pg_temp.a457_values('Бермет Асанбекова', '+996555457002', 'не почта')) ->> 'message' = 'person_contact_email_invalid', 'text is not an e-mail');
SELECT pg_temp.a457_assert(pg_temp.a457_update(101, 'lead', :'a457_lead_a', 3025, pg_temp.a457_values('Айбек Асанов', '+996555457001', 'a457-new@example.invalid', 'CN'),
    pg_temp.a457_values('Айбек Асанов', '+996555457103', 'a457-new@example.invalid', 'CN')) ->> 'error' = 'PT409', 'a stale phone is PT409');
SELECT pg_temp.a457_assert(pg_temp.a457_update(102, 'case', pg_temp.a457_id(401), 3026, pg_temp.a457_values('Айбек Асанов', '+996555457101', 'a457-new@example.invalid'),
    pg_temp.a457_values('Айбек Асанов', '+996555457101', '')) ? 'ok', 'clearing the e-mail is accepted');
SELECT pg_temp.a457_assert((SELECT email IS NULL AND normalized_email IS NULL FROM platform.clients WHERE id = :'a457_client_a'), 'the e-mail can be cleared while there is a phone');
-- The анкета of the case follows: an empty field is filled when the client is the student, the same value is replaced, another one stays.
SELECT pg_temp.a457_assert((SELECT string_agg(f.field_key || '=' || COALESCE(f.value, '-') || '/' || f.review_state, ' ' ORDER BY f.field_key)
  FROM platform.student_profile_fields f WHERE f.student_case_id = pg_temp.a457_id(401)) = 'mobile_phone=+996555457101/confirmed student_email=-/confirmed',
  'the анкета holds the corrected number and the cleared e-mail');
SELECT pg_temp.a457_assert(pg_temp.a457_update(102, 'case', pg_temp.a457_id(401), 3050, pg_temp.a457_values('Айбек Асанов', '+996555457101', NULL),
    pg_temp.a457_values('Айбек Асанов', '+996555457109', NULL)) -> 'ok' -> 'contact' ->> 'other_phone' = 'false', 'the same number is replaced in both places');
SELECT pg_temp.a457_assert(pg_temp.a457_update(101, 'lead', :'a457_lead_a', 3051, pg_temp.a457_values('Айбек Асанов', '+996555457109', NULL, 'CN'),
    pg_temp.a457_values('Айбек Асанов', '+996555457101', NULL, 'CN')) ? 'ok', 'the lead card changes the client');
SELECT pg_temp.a457_assert((SELECT value FROM platform.student_profile_fields WHERE student_case_id = pg_temp.a457_id(401) AND field_key = 'mobile_phone') = '+996555457109'
  AND pg_temp.a457_read(102, 'case', pg_temp.a457_id(401)) -> 'ok' ->> 'other_phone' = 'true', 'a different number in the анкета is reported');
SELECT pg_temp.a457_assert(pg_temp.a457_update(102, 'case', pg_temp.a457_id(401), 3052, pg_temp.a457_values('Айбек Асанов', '+996555457101', NULL),
    pg_temp.a457_values('Айбек Асанов', '+996555457108', NULL)) ? 'ok', 'the client number is corrected next to a different one');
SELECT pg_temp.a457_assert((SELECT value FROM platform.student_profile_fields WHERE student_case_id = pg_temp.a457_id(401) AND field_key = 'mobile_phone') = '+996555457109'
  AND (SELECT normalized_phone FROM platform.clients WHERE id = :'a457_client_a') = '+996555457108', 'a different number in the анкета stays');
SELECT pg_temp.a457_assert(pg_temp.a457_update(102, 'case', pg_temp.a457_id(401), 3053, pg_temp.a457_values('Айбек Асанов', '+996555457108', NULL),
    pg_temp.a457_values('Айбек Асанов', '+996555457101', NULL)) ? 'ok', 'the number is put back for the next checks');
-- No client at all: the анкета itself is the contact of the card.
UPDATE platform.student_cases SET canonical_client_id = NULL, canonical_lead_id = NULL WHERE id = pg_temp.a457_id(401);
SELECT pg_temp.a457_assert(pg_temp.a457_read(102, 'case', pg_temp.a457_id(401)) -> 'ok' ->> 'phone' = '+996555457109', 'without a client the анкета number is read');
SELECT pg_temp.a457_assert(pg_temp.a457_update(102, 'case', pg_temp.a457_id(401), 3054, pg_temp.a457_values('Айбек Асанов', '+996555457109', NULL),
    pg_temp.a457_values('Айбек Асанов', '+996555457107', 'a457-own@example.invalid')) -> 'ok' -> 'contact' ->> 'phone' = '+996555457107', 'without a client the анкета is corrected');
SELECT pg_temp.a457_assert((SELECT normalized_phone FROM platform.clients WHERE id = :'a457_client_a') = '+996555457101', 'the former client is not touched');
UPDATE platform.student_cases SET canonical_client_id = :'a457_client_a', canonical_lead_id = :'a457_lead_a' WHERE id = pg_temp.a457_id(401);
-- A legacy spelling of an unchanged number does not block a name fix.
UPDATE platform.clients SET phone = '555 45 70', normalized_phone = '5554570' WHERE id = :'a457_client_b';
SELECT pg_temp.a457_assert(pg_temp.a457_update(101, 'lead', :'a457_lead_b', 3027, pg_temp.a457_values('Бермет Асанбекова', '555 45 70', NULL),
    pg_temp.a457_values('Бермет Асанбаева', '555 45 70', NULL)) -> 'ok' -> 'changed' = '["name"]'::JSONB, 'an unchanged legacy number does not block the name');

-- ---------------------------------------------------------------------------
-- 4. All or nothing.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a457_assert(pg_temp.a457_update(101, 'lead', :'a457_lead_b', 3030, pg_temp.a457_values('Бермет Асанбаева', '555 45 70', NULL),
    pg_temp.a457_values('Не то имя', '+996555457101', NULL)) ->> 'error' = '23505', 'a good name with a taken phone is refused');
SELECT pg_temp.a457_assert((SELECT display_name FROM platform.clients WHERE id = :'a457_client_b') = 'Бермет Асанбаева', 'a taken phone keeps the name too');

-- ---------------------------------------------------------------------------
-- 5. Direction.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a457_assert(pg_temp.a457_update(101, 'lead', :'a457_lead_a', 3040, pg_temp.a457_values('Айбек Асанов', '+996555457101', NULL, 'CN'),
    pg_temp.a457_values('Айбек Асанов', '+996555457101', NULL, 'MY')) -> 'ok' -> 'contact' ->> 'direction' = 'MY', 'the direction is accepted');
SELECT pg_temp.a457_assert((SELECT interest_direction FROM platform.leads WHERE id = :'a457_lead_a') = 'MY', 'the direction of the lead is saved');
SELECT pg_temp.a457_assert(pg_temp.a457_update(101, 'lead', :'a457_lead_a', 3041, pg_temp.a457_values('Айбек Асанов', '+996555457101', NULL, 'MY'),
    pg_temp.a457_values('Айбек Асанов', '+996555457101', NULL, 'XX')) ->> 'error' = '22023', 'an unknown direction is refused');
SELECT pg_temp.a457_assert(pg_temp.a457_update(102, 'case', pg_temp.a457_id(401), 3042, pg_temp.a457_values('Айбек Асанов', '+996555457101', NULL),
    pg_temp.a457_values('Айбек Асанов', '+996555457101', NULL, 'MY')) ->> 'error' = '22023', 'a case has no direction here');
SELECT pg_temp.a457_assert(pg_temp.a457_update(101, 'lead', :'a457_lead_a', 3043, '{"name":"Айбек Асанов"}'::JSONB,
    '{"name":"Айбек"}'::JSONB) ->> 'error' = '22023', 'a partial form is refused');

-- ---------------------------------------------------------------------------
-- 6. Replay and the audit event.
-- ---------------------------------------------------------------------------
SELECT count(*) AS a457_audit_before FROM platform.audit_events WHERE organization_id = pg_temp.a457_id(1)
  AND action IN ('lead.contact.update', 'student.contact.update') \gset
SELECT pg_temp.a457_assert(pg_temp.a457_update(102, 'case', pg_temp.a457_id(401), 3020, pg_temp.a457_values('Айбек Асанов', '+996555457001', 'a457-first@example.invalid'),
    pg_temp.a457_values('Айбек Асанов', '0 (555) 457-101', 'A457-New@example.invalid')) = :'a457_contact'::JSONB, 'a replay returns the stored answer');
SELECT pg_temp.a457_assert(pg_temp.a457_update(102, 'case', pg_temp.a457_id(401), 3020, pg_temp.a457_values('Айбек Асанов', '+996555457101', NULL),
    pg_temp.a457_values('Айбек', '+996555457101', NULL)) ->> 'message' = 'person_contact_request_conflict', 'another payload under the id is a conflict');
SELECT pg_temp.a457_assert((SELECT count(*) FROM platform.audit_events WHERE organization_id = pg_temp.a457_id(1)
    AND action IN ('lead.contact.update', 'student.contact.update')) = :a457_audit_before, 'a replay writes no second audit event');
SELECT pg_temp.a457_assert(:a457_audit_before = 12 AND NOT EXISTS (SELECT 1 FROM platform.audit_events
    WHERE organization_id = pg_temp.a457_id(1) AND action IN ('lead.contact.update', 'student.contact.update')
      AND (before_state::TEXT || after_state::TEXT) ~ '[0-9]{5,}|@|[А-Яа-я]'),
  'one event per saved edit, without the name, the e-mail or the full number: ' || :'a457_audit_before');

-- ---------------------------------------------------------------------------
-- 7. Posture.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a457_assert(
  has_function_privilege('authenticated', 'platform.read_person_contact_v1(text,uuid)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'platform.update_person_contact_v1(text,uuid,uuid,jsonb,jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'platform.read_person_contact_v1(text,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'platform.update_person_contact_v1(text,uuid,uuid,jsonb,jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'platform.update_person_contact_v1(text,uuid,uuid,jsonb,jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'private.person_contact_target(text,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'private.person_contact_profile_value(uuid,uuid,text)', 'EXECUTE')
  AND NOT has_table_privilege('authenticated', 'platform_private.person_contact_edit_receipts', 'SELECT')
  AND (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid = 'platform_private.person_contact_edit_receipts'::REGCLASS)
  AND (SELECT bool_and(proconfig = ARRAY['search_path=""']) FROM pg_proc WHERE proname IN ('person_contact_target', 'person_contact_shape', 'person_contact_profile_value',
    'read_person_contact_v1', 'update_person_contact_v1')),
  'closed to anon and service_role, receipts under forced RLS');

\echo A457_PERSON_CONTACT_EDIT_SUITE_PASSED

ROLLBACK;
