\set ON_ERROR_STOP on
-- Boundary suite for migration 393 «наборы уходят из каталога» (docs/PLAN_CHANGES.md 2026-12-04, срез 3). Run right after
-- 393, matched by name. Proves: a card whose programmes all have `intakes: []` is staged and published; a card with an
-- intake is refused at staging, and a draft staged before 393 with an intake cannot be published (it can be rejected); a
-- published version that still has intakes stays a valid row (history is untouched, so the CHECK keeps passing); the
-- «Номера наборов» command is gone; the new helper is callable by no client role. Synthetic fixtures, rolled back.
BEGIN;
CREATE FUNCTION pg_temp.n393_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$ SELECT ('39300000-0000-4000-8000-'||lpad(n::TEXT,12,'0'))::UUID $$;
CREATE FUNCTION pg_temp.n393_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'N393: %', message; END IF; END $$;
CREATE FUNCTION pg_temp.n393_error(statement TEXT) RETURNS TEXT LANGUAGE plpgsql AS $$
BEGIN EXECUTE statement; RETURN 'ok'; EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE || ':' || SQLERRM; END $$;
GRANT EXECUTE ON FUNCTION pg_temp.n393_id(INTEGER), pg_temp.n393_assert(BOOLEAN, TEXT), pg_temp.n393_error(TEXT)
  TO authenticated, anon, service_role;

SELECT 'N393_CATALOG_WITHOUT_INTAKES_SUITE_START' AS n393_marker;

-- One system Admin of an isolated organization (claims minted by the installed token hook, as in 392's suite).
INSERT INTO platform.organizations(id, name) VALUES (pg_temp.n393_id(1), 'N393 isolated organization');
INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES (pg_temp.n393_id(101), 'n393-admin@example.invalid', '{}'::JSONB);
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  VALUES (pg_temp.n393_id(201), pg_temp.n393_id(101), 'N393 Admin', 'active', 1);
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  VALUES (pg_temp.n393_id(301), pg_temp.n393_id(1), pg_temp.n393_id(201), 'active', 'admin',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1));
UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE id = pg_temp.n393_id(301);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.n393_id(401), pg_temp.n393_id(1), 'organization', pg_temp.n393_id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  VALUES (pg_temp.n393_id(1), pg_temp.n393_id(301), pg_temp.n393_id(401), 1, 1, TRUE, 'system', 'N393 scope', pg_temp.n393_id(601));
SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.n393_id(101),
  'claims', jsonb_build_object('sub', pg_temp.n393_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS n393_admin \gset

CREATE TEMP TABLE n393_content(label TEXT PRIMARY KEY, value JSONB);
INSERT INTO n393_content VALUES ('clean', '{"name":"N393 University","country":"CN","city":null,"overview":"Synthetic overview","websiteUrl":"https://university.edu","sourceUrl":"https://university.edu/admissions","verifiedOn":"2026-12-04","notes":"","photoKey":null,"programs":[{"id":"cs","title":"Synthetic computer science","level":"bachelor","duration":null,"language":null,"summary":"Synthetic programme","sourceUrl":"https://university.edu/cs","intakes":[]}]}');
INSERT INTO n393_content SELECT 'with_intake', jsonb_set(value, '{programs,0,intakes}', '[{"label":"September","startDate":null,"startMonth":"2027-09","applicationDeadline":null,"deadlineTime":null,"timezone":null,"status":"unknown","note":"","sourceUrl":"https://university.edu/admissions","verifiedOn":"2026-12-04"}]')
  FROM n393_content WHERE label = 'clean';
INSERT INTO n393_content SELECT 'other', jsonb_set(value, '{name}', '"N393 Other University"') FROM n393_content WHERE label = 'with_intake';
INSERT INTO n393_content SELECT 'other_clean', jsonb_set(value, '{name}', '"N393 Other University"') FROM n393_content WHERE label = 'clean';
GRANT SELECT ON n393_content TO authenticated;

SELECT pg_temp.n393_assert(platform_private.valid_university_content(value), 'the card shape itself is still valid with an intake (history stays valid)')
  FROM n393_content WHERE label = 'with_intake';
SELECT pg_temp.n393_assert(platform_private.university_content_without_intakes(c.value) AND NOT platform_private.university_content_without_intakes(w.value),
  'the helper accepts empty intakes and refuses an intake') FROM n393_content c, n393_content w WHERE c.label = 'clean' AND w.label = 'with_intake';



SET LOCAL request.jwt.claims TO :'n393_admin';
SET LOCAL ROLE authenticated;
SELECT pg_temp.n393_assert(pg_temp.n393_error(format('SELECT platform.stage_university_catalog_publication(%L,NULL,0,%L,%L,%L)',
    pg_temp.n393_id(1), value, 'N393 intake', pg_temp.n393_id(801))) = '22023:Invalid reviewed catalogue content',
  'staging a card with an intake is refused') FROM n393_content WHERE label = 'with_intake';
SELECT platform.stage_university_catalog_publication(pg_temp.n393_id(1), NULL, 0, value, 'N393 clean', pg_temp.n393_id(802))::TEXT
  AS n393_stage FROM n393_content WHERE label = 'clean' \gset
SELECT pg_temp.n393_assert(platform.review_university_catalog_publication(pg_temp.n393_id(1), (:'n393_stage'::JSONB ->> 'draftId')::UUID,
    'publish', pg_temp.n393_id(803)) IS NOT NULL, 'a card without intakes is published');
-- A draft that carries an intake, as staging allowed before 393: a clean draft is staged, then its content gets an intake
-- (replica only bypasses the draft's immutability trigger; the content CHECK still runs and accepts the intake shape).
SELECT platform.stage_university_catalog_publication(pg_temp.n393_id(1), NULL, 0, value, 'N393 legacy', pg_temp.n393_id(806))::TEXT
  AS n393_legacy FROM n393_content WHERE label = 'other_clean' \gset
RESET ROLE;
SET LOCAL session_replication_role = replica;
UPDATE platform_private.university_catalog_publications SET content = (SELECT value FROM n393_content WHERE label = 'other')
  WHERE id = (:'n393_legacy'::JSONB ->> 'draftId')::UUID;
SET LOCAL session_replication_role = origin;
SET LOCAL ROLE authenticated;
SELECT pg_temp.n393_assert(pg_temp.n393_error(format('SELECT platform.review_university_catalog_publication(%L,%L,''publish'',%L)',
    pg_temp.n393_id(1), :'n393_legacy'::JSONB ->> 'draftId', pg_temp.n393_id(804))) = '22023:Invalid reviewed catalogue content',
  'a pre-393 draft with an intake cannot be published');
SELECT pg_temp.n393_assert(pg_temp.n393_error(format('SELECT platform.review_university_catalog_publication(%L,%L,''reject'',%L)',
    pg_temp.n393_id(1), :'n393_legacy'::JSONB ->> 'draftId', pg_temp.n393_id(805))) = 'ok', 'it can still be rejected');
RESET ROLE;

SELECT pg_temp.n393_assert((SELECT count(*) = 1 FROM platform_private.university_catalog_publications
  WHERE organization_id = pg_temp.n393_id(1) AND status = 'published'
    AND platform_private.university_content_without_intakes(content)), 'exactly the clean card is published');
SELECT pg_temp.n393_assert(to_regproc('platform.stage_university_intake_identity_publication') IS NULL,
  'the «Номера наборов» command is gone');
SELECT pg_temp.n393_assert(bool_and(NOT has_function_privilege(r, 'platform_private.university_content_without_intakes(jsonb)', 'EXECUTE')),
  'the helper is callable by no client role') FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) AS r;
-- Every published version that still carries intakes remains a valid row of the CHECK (a dump restore keeps working).
SELECT pg_temp.n393_assert(NOT EXISTS (SELECT 1 FROM platform_private.university_catalog_publications
  WHERE NOT platform_private.valid_university_content(content)), 'every stored publication still passes the content CHECK');

SELECT 'A393_CATALOG_WITHOUT_INTAKES_SUITE_PASSED' AS n393_marker;
ROLLBACK;
