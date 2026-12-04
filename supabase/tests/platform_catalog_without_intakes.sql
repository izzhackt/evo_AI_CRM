\set ON_ERROR_STOP on
-- Boundary suite for migration 395 «наборы уходят из каталога» (docs/PLAN_CHANGES.md 2026-12-04, срез 3). Run right after
-- 395, matched by name. Proves: a card whose programmes all have `intakes: []` is staged and published; a card with an
-- intake is refused at staging, and a draft staged before 395 with an intake cannot be published (it can be rejected); a
-- published version that still has intakes stays a valid row (history is untouched, so the CHECK keeps passing); the
-- «Номера наборов» command is gone; the new helper is callable by no client role. Synthetic fixtures, rolled back.
BEGIN;
CREATE FUNCTION pg_temp.n395_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$ SELECT ('39500000-0000-4000-8000-'||lpad(n::TEXT,12,'0'))::UUID $$;
CREATE FUNCTION pg_temp.n395_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'N395: %', message; END IF; END $$;
CREATE FUNCTION pg_temp.n395_error(statement TEXT) RETURNS TEXT LANGUAGE plpgsql AS $$
BEGIN EXECUTE statement; RETURN 'ok'; EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE || ':' || SQLERRM; END $$;
GRANT EXECUTE ON FUNCTION pg_temp.n395_id(INTEGER), pg_temp.n395_assert(BOOLEAN, TEXT), pg_temp.n395_error(TEXT)
  TO authenticated, anon, service_role;

SELECT 'N395_CATALOG_WITHOUT_INTAKES_SUITE_START' AS n395_marker;

-- One system Admin of an isolated organization (claims minted by the installed token hook, as in 392's suite).
INSERT INTO platform.organizations(id, name) VALUES (pg_temp.n395_id(1), 'N395 isolated organization');
INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES (pg_temp.n395_id(101), 'n395-admin@example.invalid', '{}'::JSONB);
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  VALUES (pg_temp.n395_id(201), pg_temp.n395_id(101), 'N395 Admin', 'active', 1);
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id)
  VALUES (pg_temp.n395_id(301), pg_temp.n395_id(1), pg_temp.n395_id(201), 'active', 'admin',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1));
UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE id = pg_temp.n395_id(301);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version)
  VALUES (pg_temp.n395_id(401), pg_temp.n395_id(1), 'organization', pg_temp.n395_id(1), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id)
  VALUES (pg_temp.n395_id(1), pg_temp.n395_id(301), pg_temp.n395_id(401), 1, 1, TRUE, 'system', 'N395 scope', pg_temp.n395_id(601));
SELECT (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.n395_id(101),
  'claims', jsonb_build_object('sub', pg_temp.n395_id(101), 'role', 'authenticated'))) -> 'claims')::TEXT AS n395_admin \gset

CREATE TEMP TABLE n395_content(label TEXT PRIMARY KEY, value JSONB);
INSERT INTO n395_content VALUES ('clean', '{"name":"N395 University","country":"CN","city":null,"overview":"Synthetic overview","websiteUrl":"https://university.edu","sourceUrl":"https://university.edu/admissions","verifiedOn":"2026-12-04","notes":"","photoKey":null,"programs":[{"id":"cs","title":"Synthetic computer science","level":"bachelor","duration":null,"language":null,"summary":"Synthetic programme","sourceUrl":"https://university.edu/cs","intakes":[]}]}');
INSERT INTO n395_content SELECT 'with_intake', jsonb_set(value, '{programs,0,intakes}', '[{"label":"September","startDate":null,"startMonth":"2027-09","applicationDeadline":null,"deadlineTime":null,"timezone":null,"status":"unknown","note":"","sourceUrl":"https://university.edu/admissions","verifiedOn":"2026-12-04"}]')
  FROM n395_content WHERE label = 'clean';
INSERT INTO n395_content SELECT 'other', jsonb_set(value, '{name}', '"N395 Other University"') FROM n395_content WHERE label = 'with_intake';
INSERT INTO n395_content SELECT 'other_clean', jsonb_set(value, '{name}', '"N395 Other University"') FROM n395_content WHERE label = 'clean';
GRANT SELECT ON n395_content TO authenticated;

SELECT pg_temp.n395_assert(platform_private.valid_university_content(value), 'the card shape itself is still valid with an intake (history stays valid)')
  FROM n395_content WHERE label = 'with_intake';
SELECT pg_temp.n395_assert(platform_private.university_content_without_intakes(c.value) AND NOT platform_private.university_content_without_intakes(w.value),
  'the helper accepts empty intakes and refuses an intake') FROM n395_content c, n395_content w WHERE c.label = 'clean' AND w.label = 'with_intake';



SET LOCAL request.jwt.claims TO :'n395_admin';
SET LOCAL ROLE authenticated;
SELECT pg_temp.n395_assert(pg_temp.n395_error(format('SELECT platform.stage_university_catalog_publication(%L,NULL,0,%L,%L,%L)',
    pg_temp.n395_id(1), value, 'N395 intake', pg_temp.n395_id(801))) = '22023:Invalid reviewed catalogue content',
  'staging a card with an intake is refused') FROM n395_content WHERE label = 'with_intake';
SELECT platform.stage_university_catalog_publication(pg_temp.n395_id(1), NULL, 0, value, 'N395 clean', pg_temp.n395_id(802))::TEXT
  AS n395_stage FROM n395_content WHERE label = 'clean' \gset
SELECT pg_temp.n395_assert(platform.review_university_catalog_publication(pg_temp.n395_id(1), (:'n395_stage'::JSONB ->> 'draftId')::UUID,
    'publish', pg_temp.n395_id(803)) IS NOT NULL, 'a card without intakes is published');
-- A draft that carries an intake, as staging allowed before 395: a clean draft is staged, then its content gets an intake
-- (replica only bypasses the draft's immutability trigger; the content CHECK still runs and accepts the intake shape).
SELECT platform.stage_university_catalog_publication(pg_temp.n395_id(1), NULL, 0, value, 'N395 legacy', pg_temp.n395_id(806))::TEXT
  AS n395_legacy FROM n395_content WHERE label = 'other_clean' \gset
RESET ROLE;
SET LOCAL session_replication_role = replica;
UPDATE platform_private.university_catalog_publications SET content = (SELECT value FROM n395_content WHERE label = 'other')
  WHERE id = (:'n395_legacy'::JSONB ->> 'draftId')::UUID;
SET LOCAL session_replication_role = origin;
SET LOCAL ROLE authenticated;
SELECT pg_temp.n395_assert(pg_temp.n395_error(format('SELECT platform.review_university_catalog_publication(%L,%L,''publish'',%L)',
    pg_temp.n395_id(1), :'n395_legacy'::JSONB ->> 'draftId', pg_temp.n395_id(804))) = '22023:Invalid reviewed catalogue content',
  'a pre-395 draft with an intake cannot be published');
SELECT pg_temp.n395_assert(pg_temp.n395_error(format('SELECT platform.review_university_catalog_publication(%L,%L,''reject'',%L)',
    pg_temp.n395_id(1), :'n395_legacy'::JSONB ->> 'draftId', pg_temp.n395_id(805))) = 'ok', 'it can still be rejected');
-- The republish path of scripts/catalog/strip-catalog-intakes-sql.mjs: a published version that still has an intake
-- (made directly, as before 395) gets a new version with `intakes: []` through the same Admin commands.
RESET ROLE;
SET LOCAL session_replication_role = replica;
UPDATE platform_private.university_catalog_publications SET content = (SELECT value FROM n395_content WHERE label = 'with_intake')
  WHERE id = (:'n395_stage'::JSONB ->> 'draftId')::UUID;
SET LOCAL session_replication_role = origin;
SELECT institution_id AS n395_institution FROM platform_private.university_catalog_publications
  WHERE id = (:'n395_stage'::JSONB ->> 'draftId')::UUID \gset
SET LOCAL ROLE authenticated;
SELECT platform.stage_university_catalog_publication(pg_temp.n395_id(1), :'n395_institution', 1, value, 'N395 strip', pg_temp.n395_id(807))::TEXT
  AS n395_strip FROM n395_content WHERE label = 'clean' \gset
SELECT pg_temp.n395_assert(platform.review_university_catalog_publication(pg_temp.n395_id(1), (:'n395_strip'::JSONB ->> 'draftId')::UUID,
    'publish', pg_temp.n395_id(808)) IS NOT NULL, 'a published card with an intake gets a new version without intakes');
RESET ROLE;
SELECT pg_temp.n395_assert((SELECT NOT platform_private.university_content_without_intakes(content) FROM platform_private.university_catalog_publications
    WHERE organization_id = pg_temp.n395_id(1) AND institution_id = :'n395_institution' AND version = 1)
  AND (SELECT platform_private.university_content_without_intakes(content) FROM platform_private.university_catalog_publications
    WHERE organization_id = pg_temp.n395_id(1) AND institution_id = :'n395_institution' AND version = 2),
  'version 1 keeps its intake in history; version 2 has none');

SELECT pg_temp.n395_assert((SELECT count(*) = 1 FROM platform_private.university_catalog_publications
  WHERE organization_id = pg_temp.n395_id(1) AND status = 'published'
    AND platform_private.university_content_without_intakes(content)), 'only version 2 of the card is a published version without intakes');
SELECT pg_temp.n395_assert(to_regproc('platform.stage_university_intake_identity_publication') IS NULL,
  'the «Номера наборов» command is gone');
SELECT pg_temp.n395_assert(bool_and(NOT has_function_privilege(r, 'platform_private.university_content_without_intakes(jsonb)', 'EXECUTE')),
  'the helper is callable by no client role') FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) AS r;
-- Every published version that still carries intakes remains a valid row of the CHECK (a dump restore keeps working).
SELECT pg_temp.n395_assert(NOT EXISTS (SELECT 1 FROM platform_private.university_catalog_publications
  WHERE NOT platform_private.valid_university_content(content)), 'every stored publication still passes the content CHECK');

SELECT 'A395_CATALOG_WITHOUT_INTAKES_SUITE_PASSED' AS n395_marker;
ROLLBACK;
