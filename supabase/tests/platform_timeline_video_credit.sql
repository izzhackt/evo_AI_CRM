\set ON_ERROR_STOP on
-- Boundary suite for migration 404 «автор ролика». Runs on the real chain right after 404 inside one transaction that is
-- rolled back. Synthetic data only; no provider, no real person, no real video.
--
-- Proves:
--  1. posture: the optional column `credit` with its CHECK; record_timeline_video_v2 is SECURITY DEFINER with an empty
--     search_path, open to authenticated only (not anon, not service_role);
--  2. only the system administrator of the organization records through v2: plain staff and another organization's
--     administrator get 42501 and nothing is written;
--  3. v2 stores the trimmed author with the video; the staff list and the published read (service_role) return it;
--  4. a replay by request_id keeps the first outcome: the author of the replayed call is not applied;
--  5. «keep» with an empty author clears it and keeps the titles and the source;
--  6. an author over 120 characters or with a control character is refused with 22023 and changes nothing;
--  7. v1 still records and leaves the author as it is (the image running during the rollout);
--  8. the CHECK refuses an empty or untrimmed author written directly.
BEGIN;
SET LOCAL TIME ZONE 'UTC';

\echo A404_TIMELINE_VIDEO_CREDIT_SUITE_START

CREATE FUNCTION pg_temp.a404_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('40400000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
GRANT EXECUTE ON FUNCTION pg_temp.a404_id(INTEGER) TO authenticated, service_role, anon;
CREATE FUNCTION pg_temp.a404_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A404: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.a404_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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
CREATE TEMP TABLE a404_claims(actor INTEGER PRIMARY KEY, claims TEXT);
GRANT SELECT ON a404_claims TO authenticated;
CREATE FUNCTION pg_temp.a404_staff(p_actor INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a404_call('authenticated', (SELECT claims FROM a404_claims WHERE actor = p_actor), p_sql)
$$;
CREATE FUNCTION pg_temp.a404_svc(p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a404_call('service_role', '{"role":"service_role"}', p_sql)
$$;
-- v2 as actor: key, author, kind, youtube id, request number, title
CREATE FUNCTION pg_temp.a404_record(p_actor INTEGER, p_key TEXT, p_credit TEXT, p_kind TEXT, p_youtube TEXT, p_request INTEGER,
  p_title TEXT DEFAULT 'A404 Видео') RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a404_staff(p_actor, format(
    'SELECT platform.record_timeline_video_v2(%L::uuid, %L, %L, %L, %L, %L, NULL, NULL, NULL, %L, %L::uuid)',
    pg_temp.a404_id(1), p_key, p_title, p_title || ' ky', p_credit, p_kind, p_youtube, pg_temp.a404_id(p_request)))
$$;
-- A write and its check are separate statements: a STABLE read in the same statement sees the snapshot before the write.
CREATE TEMP TABLE a404_out(n INTEGER PRIMARY KEY, r JSONB);
CREATE FUNCTION pg_temp.a404_credit(p_key TEXT) RETURNS TEXT LANGUAGE SQL STABLE AS $$
  SELECT credit FROM platform.timeline_videos WHERE organization_id = pg_temp.a404_id(1) AND video_key = p_key
$$;

-- ---------------------------------------------------------------------------
-- 1. Posture.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a404_assert(
  EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'platform' AND table_name = 'timeline_videos'
    AND column_name = 'credit' AND is_nullable = 'YES' AND data_type = 'text')
  AND EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid = 'platform.timeline_videos'::REGCLASS
    AND k.conname = 'timeline_videos_credit_check'),
  'credit: optional text column with its CHECK');
SELECT pg_temp.a404_assert(
  has_function_privilege('authenticated', 'platform.record_timeline_video_v2(uuid,text,text,text,text,text,text,bigint,text,text,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'platform.record_timeline_video_v2(uuid,text,text,text,text,text,text,bigint,text,text,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'platform.record_timeline_video_v2(uuid,text,text,text,text,text,text,bigint,text,text,uuid)', 'EXECUTE')
  AND (SELECT p.prosecdef AND p.proconfig = ARRAY['search_path=""'] FROM pg_proc p
    WHERE p.oid = 'platform.record_timeline_video_v2(uuid,text,text,text,text,text,text,bigint,text,text,uuid)'::REGPROCEDURE)
  AND NOT has_function_privilege('authenticated', 'platform_private.timeline_video_public_json(platform.timeline_videos)', 'EXECUTE'),
  'v2: definer, empty search_path, authenticated only; the row helper stays closed');

-- ---------------------------------------------------------------------------
-- Fixture. Organizations 1 and 2.
--   1 org 1 system administrator        2 org 1 staff without a role        5 org 2 system administrator
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE a404_actors(n INTEGER PRIMARY KEY, org INTEGER, coarse platform.business_role, sysadmin BOOLEAN);
INSERT INTO a404_actors VALUES (1, 1, 'admin', TRUE), (2, 1, NULL, FALSE), (5, 2, 'admin', TRUE);
INSERT INTO platform.organizations(id, name, status) VALUES
  (pg_temp.a404_id(1), 'A404 Fictional organization', 'active'),
  (pg_temp.a404_id(2), 'A404 Other fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a404_id(100 + n), 'a404-' || n || '@example.invalid', '{}'::JSONB FROM a404_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a404_id(200 + n), pg_temp.a404_id(100 + n), 'A404 Actor ' || n, 'active', 1 FROM a404_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, created_at)
  SELECT pg_temp.a404_id(300 + a.n), pg_temp.a404_id(a.org), pg_temp.a404_id(200 + a.n), 'active', a.coarse,
    CASE WHEN a.coarse IS NULL THEN NULL ELSE (SELECT id FROM platform.role_bundle_versions
      WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1) END,
    TIMESTAMPTZ '2026-01-01 00:00:00+00' + a.n * INTERVAL '1 day'
  FROM a404_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE
  WHERE id IN (SELECT pg_temp.a404_id(300 + n) FROM a404_actors WHERE sysadmin);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.a404_id(401), pg_temp.a404_id(1), 'organization', pg_temp.a404_id(1), 1),
  (pg_temp.a404_id(402), pg_temp.a404_id(2), 'organization', pg_temp.a404_id(2), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id) VALUES
  (pg_temp.a404_id(1), pg_temp.a404_id(301), pg_temp.a404_id(401), 1, 1, TRUE, 'system', 'A404 synthetic scope', pg_temp.a404_id(601)),
  (pg_temp.a404_id(2), pg_temp.a404_id(305), pg_temp.a404_id(402), 1, 1, TRUE, 'system', 'A404 synthetic scope', pg_temp.a404_id(602)),
  (pg_temp.a404_id(1), pg_temp.a404_id(302), pg_temp.a404_id(401), 1, 1, TRUE, 'system', 'A404 synthetic scope', pg_temp.a404_id(603));
INSERT INTO a404_claims(actor, claims)
  SELECT a.n, (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a404_id(100 + a.n),
    'claims', jsonb_build_object('sub', pg_temp.a404_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT
  FROM a404_actors a;

-- ---------------------------------------------------------------------------
-- 2. Only the system administrator of the organization.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a404_assert(
  (pg_temp.a404_record(n, 'cn-alipay', 'A404 Автор', 'youtube', 'dQw4w9WgXcQ', 700 + n) ->> 'error') = '42501',
  'v2 refused (42501) for actor ' || n) FROM unnest(ARRAY[2, 5]) AS n;
SELECT pg_temp.a404_assert(NOT EXISTS (SELECT 1 FROM platform.timeline_videos WHERE organization_id = pg_temp.a404_id(1)),
  'a refused call writes nothing');

-- ---------------------------------------------------------------------------
-- 3. The author is stored with the video and read back.
-- ---------------------------------------------------------------------------
INSERT INTO a404_out SELECT 801, pg_temp.a404_record(1, 'cn-alipay', '  A404 Автор, @a404_author  ', 'youtube', 'dQw4w9WgXcQ', 801);
SELECT pg_temp.a404_assert((SELECT r ->> 'replayed' FROM a404_out WHERE n = 801) = 'false', 'the administrator records through v2');
SELECT pg_temp.a404_assert(pg_temp.a404_credit('cn-alipay') = 'A404 Автор, @a404_author', 'the author is stored trimmed');
SELECT pg_temp.a404_assert(
  (SELECT v ->> 'credit' FROM jsonb_array_elements(pg_temp.a404_staff(1, format('SELECT platform.staff_timeline_videos_v1(%L::uuid)',
    pg_temp.a404_id(1))) -> 'videos') v WHERE v ->> 'video_key' = 'cn-alipay') = 'A404 Автор, @a404_author',
  'the staff list returns the author');
SELECT pg_temp.a404_assert(
  (SELECT v ->> 'credit' FROM jsonb_array_elements(pg_temp.a404_svc(format('SELECT platform.portal_timeline_videos_v1(%L::uuid)',
    pg_temp.a404_id(1)))) v WHERE v ->> 'video_key' = 'cn-alipay') = 'A404 Автор, @a404_author',
  'the published read (player page) returns the author');
INSERT INTO a404_out SELECT 802, pg_temp.a404_record(1, 'cn-esim', NULL, 'youtube', 'dQw4w9WgXcQ', 802);
SELECT pg_temp.a404_assert((SELECT r ->> 'replayed' FROM a404_out WHERE n = 802) = 'false'
  AND EXISTS (SELECT 1 FROM platform.timeline_videos WHERE organization_id = pg_temp.a404_id(1) AND video_key = 'cn-esim')
  AND pg_temp.a404_credit('cn-esim') IS NULL, 'no author: NULL');

-- ---------------------------------------------------------------------------
-- 4. A replay keeps the first outcome.
-- ---------------------------------------------------------------------------
INSERT INTO a404_out SELECT 1801, pg_temp.a404_record(1, 'cn-alipay', 'A404 Другой автор', 'youtube', 'dQw4w9WgXcQ', 801);
SELECT pg_temp.a404_assert((SELECT r ->> 'replayed' FROM a404_out WHERE n = 1801) = 'true'
  AND pg_temp.a404_credit('cn-alipay') = 'A404 Автор, @a404_author',
  'a replayed request does not apply its author');

-- ---------------------------------------------------------------------------
-- 5. «keep» with an empty author clears it; titles and source stay.
-- ---------------------------------------------------------------------------
INSERT INTO a404_out SELECT 803, pg_temp.a404_record(1, 'cn-alipay', '   ', 'keep', NULL, 803, 'A404 Новое название');
SELECT pg_temp.a404_assert((SELECT r ->> 'replayed' FROM a404_out WHERE n = 803) = 'false' AND
  (SELECT credit IS NULL AND title_ru = 'A404 Новое название' AND source_kind = 'youtube' AND youtube_id = 'dQw4w9WgXcQ'
    FROM platform.timeline_videos WHERE organization_id = pg_temp.a404_id(1) AND video_key = 'cn-alipay'),
  'keep + empty author: author cleared, titles changed, source kept');

-- ---------------------------------------------------------------------------
-- 6. Bad authors are refused and change nothing.
-- ---------------------------------------------------------------------------
INSERT INTO a404_out SELECT 804, pg_temp.a404_record(1, 'cn-alipay', 'A404 Автор', 'keep', NULL, 804);
SELECT pg_temp.a404_assert(pg_temp.a404_credit('cn-alipay') = 'A404 Автор', 'keep sets the author');
INSERT INTO a404_out SELECT 805, pg_temp.a404_record(1, 'cn-alipay', repeat('x', 121), 'keep', NULL, 805);
INSERT INTO a404_out SELECT 806, pg_temp.a404_record(1, 'cn-alipay', 'A404' || chr(10) || 'Автор', 'keep', NULL, 806);
SELECT pg_temp.a404_assert(
  (SELECT r ->> 'error' FROM a404_out WHERE n = 805) = '22023' AND (SELECT r ->> 'error' FROM a404_out WHERE n = 806) = '22023'
  AND pg_temp.a404_credit('cn-alipay') = 'A404 Автор',
  'an author over 120 characters or with a control character is 22023');
INSERT INTO a404_out SELECT 807, pg_temp.a404_record(1, 'cn-alipay', repeat('я', 120), 'keep', NULL, 807);
SELECT pg_temp.a404_assert((SELECT r ->> 'replayed' FROM a404_out WHERE n = 807) = 'false'
  AND pg_temp.a404_credit('cn-alipay') = repeat('я', 120),
  'exactly 120 characters is accepted');

-- ---------------------------------------------------------------------------
-- 7. v1 still records and leaves the author alone.
-- ---------------------------------------------------------------------------
INSERT INTO a404_out SELECT 808, pg_temp.a404_staff(1, format(
  'SELECT platform.record_timeline_video_v1(%L::uuid, %L, %L, %L, %L, NULL, NULL, NULL, NULL, %L::uuid)',
  pg_temp.a404_id(1), 'cn-alipay', 'A404 v1', 'A404 v1 ky', 'keep', pg_temp.a404_id(808)));
SELECT pg_temp.a404_assert((SELECT r ->> 'replayed' FROM a404_out WHERE n = 808) = 'false'
  AND (SELECT title_ru FROM platform.timeline_videos WHERE organization_id = pg_temp.a404_id(1) AND video_key = 'cn-alipay') = 'A404 v1'
  AND pg_temp.a404_credit('cn-alipay') = repeat('я', 120),
  'v1 keeps working and does not touch the author');

-- ---------------------------------------------------------------------------
-- 8. The CHECK refuses an empty or untrimmed author written directly.
-- ---------------------------------------------------------------------------
DO $a404_check$
DECLARE v TEXT; v_state TEXT;
BEGIN
  FOREACH v IN ARRAY ARRAY['', ' A404', 'A404 ', 'A404' || chr(9)] LOOP
    BEGIN
      UPDATE platform.timeline_videos SET credit = v WHERE organization_id = pg_temp.a404_id(1) AND video_key = 'cn-esim';
      v_state := 'accepted';
    EXCEPTION WHEN check_violation THEN
      v_state := 'check';
    END;
    PERFORM pg_temp.a404_assert(v_state = 'check', format('credit %L: %s', v, v_state));
  END LOOP;
END
$a404_check$;

\echo A404_TIMELINE_VIDEO_CREDIT_SUITE_PASSED

ROLLBACK;
