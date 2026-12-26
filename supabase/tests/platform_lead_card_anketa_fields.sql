\set ON_ERROR_STOP on
-- Boundary suite for migration 473 (поля анкеты amoCRM на карточке лида). Proves: the `student` group stores only filled
-- values and the read returns them; a lead without them reads as before; another group and the legacy whole-row save keep
-- them; an emptied field is removed; unknown, missing or over-long values are refused; the sales agent's lead read does not
-- carry the parents' contact or the spare phones. Isolated synthetic SQL fixtures only.
BEGIN;

CREATE FUNCTION pg_temp.n473_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('47300000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.n473_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'N473: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.n473_state(sql TEXT) RETURNS TEXT LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE sql; RETURN 'ok';
EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE;
END
$$;
-- The whole `student` group with some values replaced.
CREATE FUNCTION pg_temp.n473_student(p_over JSONB DEFAULT '{}') RETURNS JSONB LANGUAGE SQL AS $$
  SELECT jsonb_build_object('student_name', 'N473 Айбек', 'student_age', '17', 'student_school', '', 'student_hsk', 'hsk2_3',
    'student_parents', 'N473 мама +996 555 473 002', 'student_phones', '+996 555 473 003', 'student_comment', '') || p_over
$$;
GRANT EXECUTE ON FUNCTION pg_temp.n473_id(INTEGER), pg_temp.n473_assert(BOOLEAN, TEXT), pg_temp.n473_state(TEXT),
  pg_temp.n473_student(JSONB) TO authenticated, service_role;

INSERT INTO platform.organizations(id, name) VALUES (pg_temp.n473_id(1), 'N473 Fictional organization');
INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES (pg_temp.n473_id(101), 'n473-admin@example.invalid', '{}'::JSONB);
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  VALUES (pg_temp.n473_id(201), pg_temp.n473_id(101), 'N473 Admin', 'active', 1);
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  VALUES (pg_temp.n473_id(301), pg_temp.n473_id(1), pg_temp.n473_id(201), 'active', 'admin',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1));
UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE id = pg_temp.n473_id(301);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.n473_id(401), pg_temp.n473_id(1), 'organization', pg_temp.n473_id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  VALUES (pg_temp.n473_id(1), pg_temp.n473_id(301), pg_temp.n473_id(401), 1, 1, TRUE, 'system', 'N473 synthetic scope',
    pg_temp.n473_id(601));
SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.n473_id(101),
  'claims', jsonb_build_object('sub', pg_temp.n473_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS n473_admin \gset

SET LOCAL request.jwt.claims TO :'n473_admin';
SET LOCAL ROLE authenticated;
-- A lead with no fields yet (a direct student without money).
SELECT platform.create_admissions_student_case_v1(pg_temp.n473_id(1), pg_temp.n473_id(5001), jsonb_build_object(
  'student', jsonb_build_object('name', 'N473 Student', 'phone', '+996 555 473 001'),
  'route', jsonb_build_object('country', 'MY'))) ->> 'lead_id' AS n473_lead \gset
SELECT platform.staff_lead_sale_conditions_v1(pg_temp.n473_id(1), :'n473_lead') AS n473_r0 \gset
SELECT pg_temp.n473_assert((:'n473_r0'::JSONB) ->> 'revision' = '0' AND NOT (:'n473_r0'::JSONB) ? 'student_name',
  'a lead without the questionnaire reads as before');

SELECT platform.save_lead_sale_conditions_group_v1(pg_temp.n473_id(1), pg_temp.n473_id(5002), :'n473_lead', 0, 'student',
  pg_temp.n473_student()) AS n473_s1 \gset
SELECT platform.staff_lead_sale_conditions_v1(pg_temp.n473_id(1), :'n473_lead') AS n473_r1 \gset
SELECT pg_temp.n473_assert((:'n473_r1'::JSONB) ->> 'student_name' = 'N473 Айбек' AND (:'n473_r1'::JSONB) ->> 'student_hsk' = 'hsk2_3'
  AND (:'n473_r1'::JSONB) ->> 'student_parents' = 'N473 мама +996 555 473 002' AND NOT (:'n473_r1'::JSONB) ? 'student_school'
  AND NOT (:'n473_r1'::JSONB) ? 'student_comment' AND (:'n473_r1'::JSONB) ->> 'revision' = '1',
  'filled values are stored and read back; empty ones are not stored');

SELECT platform.save_lead_sale_conditions_group_v1(pg_temp.n473_id(1), pg_temp.n473_id(5003), :'n473_lead', 1, 'education',
  jsonb_build_object('education_current', '11 классов', 'education_grade', '', 'education_marks', '',
    'education_english', 'A1-A2', 'education_certificates', '')) AS n473_s2 \gset
SELECT pg_temp.n473_assert((:'n473_s2'::JSONB) ->> 'student_name' = 'N473 Айбек', 'another group keeps the questionnaire');

SELECT platform.save_lead_sale_conditions_v1(pg_temp.n473_id(1), pg_temp.n473_id(5004), :'n473_lead', 2,
  jsonb_build_object('service_label', 'N473 пакет')) AS n473_s3 \gset
SELECT pg_temp.n473_assert((:'n473_s3'::JSONB) ->> 'service_label' = 'N473 пакет' AND (:'n473_s3'::JSONB) ->> 'education_current' = ''
  AND (:'n473_s3'::JSONB) ->> 'student_hsk' = 'hsk2_3' AND (:'n473_s3'::JSONB) ->> 'student_name' = 'N473 Айбек',
  'the legacy whole-row save replaces its own fields and keeps the questionnaire');

SELECT platform.save_lead_sale_conditions_group_v1(pg_temp.n473_id(1), pg_temp.n473_id(5005), :'n473_lead', 3, 'student',
  pg_temp.n473_student('{"student_hsk": ""}')) AS n473_s4 \gset
SELECT pg_temp.n473_assert(NOT (:'n473_s4'::JSONB) ? 'student_hsk' AND (:'n473_s4'::JSONB) ->> 'student_age' = '17',
  'an emptied field is removed');

SELECT pg_temp.n473_assert(
  pg_temp.n473_state(format('SELECT platform.save_lead_sale_conditions_group_v1(%L, %L, %L, 4, ''student'', %L::JSONB)',
    pg_temp.n473_id(1), pg_temp.n473_id(5006), :'n473_lead', pg_temp.n473_student('{"student_extra": "x"}'))) = '22023'
  AND pg_temp.n473_state(format('SELECT platform.save_lead_sale_conditions_group_v1(%L, %L, %L, 4, ''student'', %L::JSONB)',
    pg_temp.n473_id(1), pg_temp.n473_id(5007), :'n473_lead', pg_temp.n473_student() - 'student_age')) = '22023'
  AND pg_temp.n473_state(format('SELECT platform.save_lead_sale_conditions_group_v1(%L, %L, %L, 4, ''student'', %L::JSONB)',
    pg_temp.n473_id(1), pg_temp.n473_id(5008), :'n473_lead',
    pg_temp.n473_student(jsonb_build_object('student_age', repeat('1', 51))))) = '22023',
  'an unknown key, a missing key and an over-long value are refused');

-- The sales agent reads the lead without the parents' contact and the spare phones.
SELECT platform.ai_agents_list_v1(pg_temp.n473_id(1)) IS NOT NULL AS n473_agents \gset
SELECT platform.ai_agents_update_v1(pg_temp.n473_id(1), 'sales', 1, '{"enabled": true}'::JSONB, pg_temp.n473_id(5010))
  IS NOT NULL AS n473_enabled \gset
RESET ROLE;
SET LOCAL request.jwt.claims TO '{"role":"service_role"}';
SET LOCAL ROLE service_role;
SELECT platform.ai_agent_tool_get_lead_v1(pg_temp.n473_id(1), 'sales', jsonb_build_object('lead_id', :'n473_lead')) AS n473_agent \gset
RESET ROLE;
SELECT pg_temp.n473_assert((:'n473_agent'::JSONB) -> 'sale_conditions' ->> 'student_name' = 'N473 Айбек'
  AND NOT (:'n473_agent'::JSONB) -> 'sale_conditions' ? 'student_parents'
  AND NOT (:'n473_agent'::JSONB) -> 'sale_conditions' ? 'student_phones',
  'the agent read has the student''s name and no parents'' or spare phones');

SELECT 'A473_LEAD_CARD_ANKETA_FIELDS_SUITE_PASSED' AS n473_marker;
ROLLBACK;
