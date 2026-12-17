\set ON_ERROR_STOP on
-- Boundary suite for migration 452 «Австрия и Германия в едином списке стран» (просьба руководителя, 17.12.2026). The runner
-- invokes it once, right after 452 on the real migration chain, matched by name, and insists on the PASSED marker. It proves:
--  (a) the database list equals src/lib/study-countries.json (codes, order, website values, names);
--  (b) the legacy website values no longer hold Austria and Germany and do not overlap the current ones;
--  (c) free text: Austria and Germany spellings map to AT and DE, the earlier countries keep theirs;
--  (d) the seven-country literals and the CHECK now carry AT and DE, the approval maps them to Russian names;
--  (e) the helpers stay closed to client roles with an empty search_path.
BEGIN;

CREATE FUNCTION pg_temp.a452_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A452: %', message; END IF;
END
$$;

-- (a) One source
\set a452_json `cat /workspace/src/lib/study-countries.json`
SELECT pg_temp.a452_assert(
  platform_private.study_country_codes() = ARRAY(SELECT c ->> 'code' FROM jsonb_array_elements(:'a452_json'::JSONB -> 'countries') WITH ORDINALITY AS x(c, i) ORDER BY i)
    AND platform_private.study_country_codes() = ARRAY['CN', 'MY', 'AE', 'TR', 'IT', 'CZ', 'PL', 'AT', 'DE']::TEXT[],
  'platform_private.study_country_codes() is not the list of study-countries.json');
SELECT pg_temp.a452_assert(
  platform_private.website_enquiry_country_values() =
    ARRAY(SELECT c ->> 'website' FROM jsonb_array_elements(:'a452_json'::JSONB -> 'countries') WITH ORDINALITY AS x(c, i) ORDER BY i)
      || (:'a452_json'::JSONB #>> '{undecided,website}'),
  'the website values are not the website values of study-countries.json');
SELECT pg_temp.a452_assert(
  (SELECT array_agg(c ->> 'code' || '|' || (c ->> 'ru') || '|' || (c ->> 'ky') || '|' || (c ->> 'website') ORDER BY i)
     FROM jsonb_array_elements(:'a452_json'::JSONB -> 'countries') WITH ORDINALITY AS x(c, i))
  = (SELECT array_agg(s.country_code || '|' || s.name_ru || '|' || s.name_ky || '|' || s.name_en ORDER BY s.sort_order) FROM platform.study_countries s),
  'platform.study_countries differs from study-countries.json (codes, order, RU, KY, English names)');

-- (b) Legacy website values
SELECT pg_temp.a452_assert(
  NOT (platform_private.website_enquiry_legacy_country_values() && platform_private.website_enquiry_country_values())
    AND platform_private.website_enquiry_legacy_country_values() = ARRAY['Europe', 'United Kingdom', 'Netherlands', 'France', 'Cyprus']::TEXT[],
  'the legacy website values overlap the current ones or still hold Austria or Germany');

-- (c) Free text
SELECT pg_temp.a452_assert(
  platform_private.study_country_from_text(' Австрия ') = 'AT' AND platform_private.study_country_from_text('ÖSTERREICH') = 'AT'
    AND platform_private.study_country_from_text('austria') = 'AT' AND platform_private.study_country_from_text('AT') = 'AT'
    AND platform_private.study_country_from_text('Германия') = 'DE' AND platform_private.study_country_from_text('Deutschland') = 'DE'
    AND platform_private.study_country_from_text('Federal Republic of Germany') = 'DE' AND platform_private.study_country_from_text('de') = 'DE'
    AND platform_private.study_country_from_text('Польша') = 'PL' AND platform_private.study_country_from_text('Чехия') = 'CZ'
    AND platform_private.study_country_from_text('Китай') = 'CN' AND platform_private.study_country_from_text('France') IS NULL,
  'study_country_from_text does not know Austria and Germany or lost an earlier country');

-- (d) Literals, CHECK and approval names
SELECT pg_temp.a452_assert(
  strpos(pg_get_constraintdef(c.oid), $s$'PL'::text, 'AT'::text, 'DE'::text]$s$) > 0,
  'university_applications_country_check does not allow AT and DE')
FROM pg_catalog.pg_constraint c
WHERE c.conrelid = 'platform.university_applications'::REGCLASS AND c.conname = 'university_applications_country_check';
SELECT pg_temp.a452_assert(
  (length(prosrc) - length(replace(prosrc, $s$WHEN 'AT' THEN 'Австрия' WHEN 'DE' THEN 'Германия'$s$, '')))
    / length($s$WHEN 'AT' THEN 'Австрия' WHEN 'DE' THEN 'Германия'$s$) = 2,
  'decide_student_application_v1 does not name Austria and Germany')
FROM pg_catalog.pg_proc WHERE oid = 'platform.decide_student_application_v1(uuid,bigint,text,text,uuid)'::REGPROCEDURE;

-- (e) Posture
SELECT pg_temp.a452_assert(bool_and(p.proconfig = ARRAY['search_path=""']
    AND NOT has_function_privilege('anon', p.oid, 'EXECUTE') AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
    AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE')),
  'a country list helper is callable by a client role or lost its search_path')
FROM pg_proc p WHERE p.oid IN ('platform_private.study_country_codes()'::regprocedure,
  'platform_private.website_enquiry_country_values()'::regprocedure,
  'platform_private.website_enquiry_legacy_country_values()'::regprocedure,
  'platform_private.study_country_from_text(text)'::regprocedure);

SELECT 'A452_AUSTRIA_GERMANY_COUNTRIES_SUITE_PASSED' AS a452_suite_marker;

ROLLBACK;
