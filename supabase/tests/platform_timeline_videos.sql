\set ON_ERROR_STOP on
-- Boundary suite for migration 390 «Видео в шагах пути». Runs on the real chain right after 390 inside one transaction that
-- is rolled back. Synthetic data only; no provider, no real person, no real video.
--
-- Proves:
--  1. posture: the public bucket portal-videos (50 MiB, video/mp4) with its RESTRICTIVE server-only policy; the table has
--     forced RLS, no policies, no API grants; the staff functions are open to authenticated only, the published read to
--     authenticated and service_role, nothing to anon (anon still has no USAGE on schema platform); helpers to nobody;
--  2. only the system administrator of the organization lists, records and retires: plain staff, an administrator role
--     without system administration, a student and the administrator of another organization get 42501;
--  3. a file is published only when its object is already in the bucket with the same size and type; bad keys, paths of
--     another key, http and user-info links and malformed YouTube ids are refused with 22023;
--  4. a repeated request_id returns the first result and writes neither a second row nor a second journal row; the same
--     request_id for another key is a conflict; a replacement names the previous object; «keep» changes only the titles;
--  5. the key, the organization and the creator never change (direct UPDATE is refused);
--  6. retire clears the source and names the released object; retiring again changes nothing and writes nothing;
--  7. the published read returns only published videos of the organization: service_role with the organization, staff for
--     their own organization; service_role without an organization, anon and another organization's staff are refused;
--  8. the journal: action timeline.video.change and object timeline_video (+1 each), one row per real change, no titles;
--  9. a published row without its source is refused by the CHECK even when the source columns are NULL.
BEGIN;
SET LOCAL TIME ZONE 'UTC';

\echo A390_TIMELINE_VIDEOS_SUITE_START

CREATE FUNCTION pg_temp.a390_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('39000000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
GRANT EXECUTE ON FUNCTION pg_temp.a390_id(INTEGER) TO authenticated, service_role, anon;
CREATE FUNCTION pg_temp.a390_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'A390: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.a390_call(p_role TEXT, p_claims TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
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
CREATE TEMP TABLE a390_claims(actor INTEGER PRIMARY KEY, claims TEXT);
GRANT SELECT ON a390_claims TO authenticated;
CREATE FUNCTION pg_temp.a390_staff(p_actor INTEGER, p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a390_call('authenticated', (SELECT claims FROM a390_claims WHERE actor = p_actor), p_sql)
$$;
CREATE FUNCTION pg_temp.a390_svc(p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a390_call('service_role', '{"role":"service_role"}', p_sql)
$$;
CREATE FUNCTION pg_temp.a390_anon(p_sql TEXT) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a390_call('anon', '{"role":"anon"}', p_sql)
$$;
-- record as actor: key, titles, kind, object path, size, url, youtube id, request number
CREATE FUNCTION pg_temp.a390_record(p_actor INTEGER, p_org INTEGER, p_key TEXT, p_kind TEXT, p_path TEXT, p_size BIGINT,
  p_url TEXT, p_youtube TEXT, p_request INTEGER, p_title TEXT DEFAULT 'A390 Видео') RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a390_staff(p_actor, format(
    'SELECT platform.record_timeline_video_v1(%L::uuid, %L, %L, %L, %L, %L, %L::bigint, %L, %L, %L::uuid)',
    pg_temp.a390_id(p_org), p_key, p_title, p_title || ' ky', p_kind, p_path, p_size, p_url, p_youtube, pg_temp.a390_id(p_request)))
$$;
CREATE FUNCTION pg_temp.a390_retire(p_actor INTEGER, p_org INTEGER, p_key TEXT, p_request INTEGER) RETURNS JSONB LANGUAGE SQL AS $$
  SELECT pg_temp.a390_staff(p_actor, format('SELECT platform.retire_timeline_video_v1(%L::uuid, %L, %L::uuid)',
    pg_temp.a390_id(p_org), p_key, pg_temp.a390_id(p_request)))
$$;
CREATE FUNCTION pg_temp.a390_object(p_path TEXT, p_size BIGINT, p_mime TEXT DEFAULT 'video/mp4') RETURNS VOID LANGUAGE SQL AS $$
  INSERT INTO storage.objects(bucket_id, name, metadata) VALUES ('portal-videos', p_path, jsonb_build_object('size', p_size, 'mimetype', p_mime));
$$;

-- ---------------------------------------------------------------------------
-- 1. Posture.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a390_assert(
  EXISTS (SELECT 1 FROM storage.buckets b WHERE b.id = 'portal-videos' AND b.public AND b.file_size_limit = 52428800
    AND b.allowed_mime_types = ARRAY['video/mp4'])
  AND EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'storage' AND p.tablename = 'objects'
    AND p.policyname = 'portal_videos_server_only' AND p.permissive = 'RESTRICTIVE' AND p.cmd = 'ALL'
    AND p.roles @> ARRAY['anon', 'authenticated']::NAME[]),
  'bucket portal-videos is public, 50 MiB, video/mp4 only, closed to browser writes');
SELECT pg_temp.a390_assert(
  (SELECT c.relrowsecurity AND c.relforcerowsecurity FROM pg_class c WHERE c.oid = 'platform.timeline_videos'::REGCLASS)
  AND NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'platform' AND p.tablename = 'timeline_videos')
  AND NOT has_table_privilege('anon', 'platform.timeline_videos', 'SELECT')
  AND NOT has_table_privilege('authenticated', 'platform.timeline_videos', 'SELECT')
  AND NOT has_table_privilege('authenticated', 'platform.timeline_videos', 'UPDATE')
  AND NOT has_table_privilege('service_role', 'platform.timeline_videos', 'SELECT')
  AND NOT has_table_privilege('service_role', 'platform.timeline_videos', 'INSERT'),
  'table: forced RLS, no policies, no API grants');
SELECT pg_temp.a390_assert(
  has_function_privilege('authenticated', 'platform.staff_timeline_videos_v1(uuid)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'platform.record_timeline_video_v1(uuid,text,text,text,text,text,bigint,text,text,uuid)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'platform.retire_timeline_video_v1(uuid,text,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'platform.record_timeline_video_v1(uuid,text,text,text,text,text,bigint,text,text,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'platform.record_timeline_video_v1(uuid,text,text,text,text,text,bigint,text,text,uuid)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'platform.portal_timeline_videos_v1(uuid)', 'EXECUTE')
  AND has_function_privilege('service_role', 'platform.portal_timeline_videos_v1(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'platform.portal_timeline_videos_v1(uuid)', 'EXECUTE')
  AND NOT has_schema_privilege('anon', 'platform', 'USAGE')
  AND NOT has_function_privilege('authenticated', 'platform_private.timeline_video_admin(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'platform_private.timeline_video_admin(uuid)', 'EXECUTE'),
  'grants: staff functions to authenticated, the published read to authenticated and service_role, nothing to anon');
SELECT pg_temp.a390_assert(
  (SELECT bool_and(p.prosecdef AND p.proconfig = ARRAY['search_path=""']) FROM pg_proc p
    WHERE p.pronamespace = 'platform'::REGNAMESPACE AND p.proname IN ('staff_timeline_videos_v1', 'record_timeline_video_v1',
      'retire_timeline_video_v1', 'portal_timeline_videos_v1')),
  'functions: SECURITY DEFINER with an empty search_path');
SELECT pg_temp.a390_assert(
  'timeline.video.change' = ANY (platform_private.p7a_safe_audit_actions())
  AND NOT ('timeline.video.change' = ANY (platform_private.p7a_safe_audit_actions_pre_timeline_videos()))
  AND cardinality(platform_private.p7a_safe_audit_actions()) = cardinality(platform_private.p7a_safe_audit_actions_pre_timeline_videos()) + 1
  AND 'timeline_video' = ANY (platform_private.p7a_safe_audit_resource_types())
  AND cardinality(platform_private.p7a_safe_audit_resource_types())
    = cardinality(platform_private.p7a_safe_audit_resource_types_pre_timeline_videos()) + 1,
  'journal allowlist: +1 action, +1 object type');

-- ---------------------------------------------------------------------------
-- Fixture. Organizations 1 and 2.
--   1 org 1 system administrator        2 org 1 staff without a role
--   3 org 1 administrator role, NOT system administrator        4 org 1 student
--   5 org 2 system administrator
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE a390_actors(n INTEGER PRIMARY KEY, org INTEGER, coarse platform.business_role, sysadmin BOOLEAN);
INSERT INTO a390_actors VALUES (1, 1, 'admin', TRUE), (2, 1, NULL, FALSE), (3, 1, 'admin', FALSE), (4, 1, 'student', FALSE),
  (5, 2, 'admin', TRUE);
INSERT INTO platform.organizations(id, name, status) VALUES
  (pg_temp.a390_id(1), 'A390 Fictional organization', 'active'),
  (pg_temp.a390_id(2), 'A390 Other fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data)
  SELECT pg_temp.a390_id(100 + n), 'a390-' || n || '@example.invalid', '{}'::JSONB FROM a390_actors;
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  SELECT pg_temp.a390_id(200 + n), pg_temp.a390_id(100 + n), 'A390 Actor ' || n, 'active', 1 FROM a390_actors;
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, created_at)
  SELECT pg_temp.a390_id(300 + a.n), pg_temp.a390_id(a.org), pg_temp.a390_id(200 + a.n), 'active', a.coarse,
    CASE WHEN a.coarse IS NULL THEN NULL ELSE (SELECT id FROM platform.role_bundle_versions
      WHERE role = a.coarse AND status = 'published' ORDER BY version DESC LIMIT 1) END,
    TIMESTAMPTZ '2026-01-01 00:00:00+00' + a.n * INTERVAL '1 day'
  FROM a390_actors a;
UPDATE platform.organization_memberships SET is_system_admin = TRUE
  WHERE id IN (SELECT pg_temp.a390_id(300 + n) FROM a390_actors WHERE sysadmin);
INSERT INTO platform.record_scopes(id, organization_id, scope_kind, scope_key, scope_version) VALUES
  (pg_temp.a390_id(401), pg_temp.a390_id(1), 'organization', pg_temp.a390_id(1), 1),
  (pg_temp.a390_id(402), pg_temp.a390_id(2), 'organization', pg_temp.a390_id(2), 1);
INSERT INTO platform.membership_scope_assignments(organization_id, membership_id, scope_id, scope_version,
  assignment_version, granted, actor_kind, reason, request_id) VALUES
  (pg_temp.a390_id(1), pg_temp.a390_id(301), pg_temp.a390_id(401), 1, 1, TRUE, 'system', 'A390 synthetic scope', pg_temp.a390_id(601)),
  (pg_temp.a390_id(2), pg_temp.a390_id(305), pg_temp.a390_id(402), 1, 1, TRUE, 'system', 'A390 synthetic scope', pg_temp.a390_id(602)),
  (pg_temp.a390_id(1), pg_temp.a390_id(302), pg_temp.a390_id(401), 1, 1, TRUE, 'system', 'A390 synthetic scope', pg_temp.a390_id(603)),
  (pg_temp.a390_id(1), pg_temp.a390_id(303), pg_temp.a390_id(401), 1, 1, TRUE, 'system', 'A390 synthetic scope', pg_temp.a390_id(604));
INSERT INTO a390_claims(actor, claims)
  SELECT a.n, (platform_private.custom_access_token_hook(jsonb_build_object('user_id', pg_temp.a390_id(100 + a.n),
    'claims', jsonb_build_object('sub', pg_temp.a390_id(100 + a.n), 'role', 'authenticated'))) -> 'claims')::TEXT
  FROM a390_actors a;

CREATE TEMP TABLE a390_paths(n INTEGER PRIMARY KEY, path TEXT);
INSERT INTO a390_paths VALUES
  (1, 'timeline/cn-insurance-buy/' || pg_temp.a390_id(901)::TEXT || '.mp4'),
  (2, 'timeline/cn-insurance-buy/' || pg_temp.a390_id(902)::TEXT || '.mp4'),
  (3, 'timeline/cn-insurance-treatment/' || pg_temp.a390_id(903)::TEXT || '.mp4'),
  (4, 'timeline/cn-insurance-buy/' || pg_temp.a390_id(904)::TEXT || '.mp4');
CREATE FUNCTION pg_temp.a390_path(n INTEGER) RETURNS TEXT LANGUAGE SQL STABLE AS $$ SELECT path FROM a390_paths WHERE n = $1 $$;
SELECT pg_temp.a390_object(pg_temp.a390_path(1), 1000);
SELECT pg_temp.a390_object(pg_temp.a390_path(3), 3000);
SELECT pg_temp.a390_object(pg_temp.a390_path(4), 4000, 'image/png');

-- ---------------------------------------------------------------------------
-- 2. Only the system administrator of the organization.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a390_assert(
  (pg_temp.a390_staff(n, format('SELECT platform.staff_timeline_videos_v1(%L::uuid)', pg_temp.a390_id(1))) ->> 'error') = '42501',
  'list refused (42501) for actor ' || n) FROM generate_series(2, 5) AS n;
SELECT pg_temp.a390_assert(
  (pg_temp.a390_record(n, 1, 'cn-insurance-buy', 'youtube', NULL, NULL, NULL, 'dQw4w9WgXcQ', 700 + n) ->> 'error') = '42501',
  'record refused (42501) for actor ' || n) FROM generate_series(2, 5) AS n;
SELECT pg_temp.a390_assert((pg_temp.a390_retire(n, 1, 'cn-insurance-buy', 710 + n) ->> 'error') = '42501',
  'retire refused (42501) for actor ' || n) FROM generate_series(2, 5) AS n;
SELECT pg_temp.a390_assert(
  (pg_temp.a390_staff(1, format('SELECT platform.staff_timeline_videos_v1(%L::uuid)', pg_temp.a390_id(1))) -> 'videos') = '[]'::JSONB,
  'the administrator lists an empty organization');

-- ---------------------------------------------------------------------------
-- 3. Validation and the object in the bucket.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a390_assert((pg_temp.a390_record(1, 1, k, 'youtube', NULL, NULL, NULL, 'dQw4w9WgXcQ', 720) ->> 'error') = '22023',
  'bad key refused: ' || k) FROM unnest(ARRAY['Cn-video', '1video', 'cn_video', 'cn-video-that-is-way-too-long-for-a-key']) AS k;
SELECT pg_temp.a390_assert((pg_temp.a390_record(1, 1, 'cn-insurance-buy', 'file', pg_temp.a390_path(2), 2000, NULL, NULL, 721)
  ->> 'message') = 'timeline_video_object_missing', 'a file without its object is not published');
SELECT pg_temp.a390_assert((pg_temp.a390_record(1, 1, 'cn-insurance-buy', 'file', pg_temp.a390_path(1), 999, NULL, NULL, 722)
  ->> 'message') = 'timeline_video_object_missing', 'a file whose object has another size is not published');
SELECT pg_temp.a390_assert((pg_temp.a390_record(1, 1, 'cn-insurance-buy', 'file', pg_temp.a390_path(4), 4000, NULL, NULL, 723)
  ->> 'message') = 'timeline_video_object_missing', 'a file whose object is not video/mp4 is not published');
SELECT pg_temp.a390_assert((pg_temp.a390_record(1, 1, 'cn-insurance-buy', 'file', pg_temp.a390_path(3), 3000, NULL, NULL, 724)
  ->> 'message') = 'timeline_video_invalid', 'the object of another key is refused');
SELECT pg_temp.a390_assert((pg_temp.a390_record(1, 1, 'cn-insurance-buy', 'file', pg_temp.a390_path(1), 52428801, NULL, NULL, 725)
  ->> 'error') = '22023', 'over 50 MiB is refused');
SELECT pg_temp.a390_assert((pg_temp.a390_record(1, 1, 'cn-insurance-buy', 'mp4_url', NULL, NULL, u, NULL, 726) ->> 'error') = '22023',
  'bad link refused: ' || u)
FROM unnest(ARRAY['http://cdn.example.invalid/a.mp4', 'https://user:pw@cdn.example.invalid/a.mp4', 'https://cdn.example.invalid/a.mov',
  'https://cdn.example.invalid/a b.mp4', 'https://localhost/a.mp4']) AS u;
SELECT pg_temp.a390_assert((pg_temp.a390_record(1, 1, 'cn-insurance-buy', 'youtube', NULL, NULL, NULL, y, 727) ->> 'error') = '22023',
  'bad YouTube id refused: ' || y)
FROM unnest(ARRAY['short', 'https://youtu.be/dQw4w9WgXcQ', 'dQw4w9WgXc!']) AS y;
SELECT pg_temp.a390_assert((pg_temp.a390_record(1, 1, 'cn-insurance-buy', 'keep', NULL, NULL, NULL, NULL, 728)
  ->> 'message') = 'timeline_video_nothing_to_keep', '«keep» needs a published video');
SELECT pg_temp.a390_assert(NOT EXISTS (SELECT 1 FROM platform.timeline_videos) AND NOT EXISTS (
  SELECT 1 FROM platform.audit_events WHERE action = 'timeline.video.change'), 'refusals wrote nothing');

-- ---------------------------------------------------------------------------
-- 4. Publish, replay, conflict, replace, keep.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE a390_r(step TEXT PRIMARY KEY, r JSONB);
INSERT INTO a390_r VALUES ('first', pg_temp.a390_record(1, 1, 'cn-insurance-buy', 'file', pg_temp.a390_path(1), 1000, NULL, NULL, 801));
INSERT INTO a390_r VALUES ('replay', pg_temp.a390_record(1, 1, 'cn-insurance-buy', 'file', pg_temp.a390_path(1), 1000, NULL, NULL, 801));
INSERT INTO a390_r VALUES ('conflict', pg_temp.a390_record(1, 1, 'cn-insurance-treatment', 'youtube', NULL, NULL, NULL, 'dQw4w9WgXcQ', 801));
SELECT pg_temp.a390_assert((SELECT r ->> 'state' = 'published' AND r ->> 'source_kind' = 'file' AND r ->> 'replayed' = 'false'
  AND r ->> 'object_path' = pg_temp.a390_path(1) AND r -> 'replaced_object_path' = 'null'::JSONB FROM a390_r WHERE step = 'first'),
  'a file is published once its object is in the bucket');
SELECT pg_temp.a390_assert((SELECT r ->> 'replayed' = 'true' AND r ->> 'object_path' = pg_temp.a390_path(1) FROM a390_r WHERE step = 'replay')
  AND (SELECT count(*) = 1 FROM platform.timeline_videos)
  AND (SELECT count(*) = 1 FROM platform.audit_events WHERE action = 'timeline.video.change'),
  'a repeated request_id returns the first result and writes nothing');
SELECT pg_temp.a390_assert((SELECT r ->> 'message' = 'timeline_video_request_conflict' FROM a390_r WHERE step = 'conflict'),
  'the same request_id for another key is a conflict');
INSERT INTO a390_r VALUES ('youtube', pg_temp.a390_record(1, 1, 'cn-insurance-buy', 'youtube', NULL, NULL, NULL, 'dQw4w9WgXcQ', 802));
SELECT pg_temp.a390_assert((SELECT r ->> 'source_kind' = 'youtube' AND r ->> 'replaced_object_path' = pg_temp.a390_path(1)
  FROM a390_r WHERE step = 'youtube')
  AND (SELECT youtube_id = 'dQw4w9WgXcQ' AND object_path IS NULL AND byte_size IS NULL FROM platform.timeline_videos
    WHERE video_key = 'cn-insurance-buy'),
  'a replacement names the previous object for the server to delete');
INSERT INTO a390_r VALUES ('keep', pg_temp.a390_record(1, 1, 'cn-insurance-buy', 'keep', NULL, NULL, NULL, NULL, 803, 'A390 Новое название'));
SELECT pg_temp.a390_assert((SELECT r ->> 'source_kind' = 'youtube' AND r -> 'replaced_object_path' = 'null'::JSONB FROM a390_r WHERE step = 'keep')
  AND (SELECT title_ru = 'A390 Новое название' AND youtube_id = 'dQw4w9WgXcQ' FROM platform.timeline_videos WHERE video_key = 'cn-insurance-buy'),
  '«keep» changes only the titles');
INSERT INTO a390_r VALUES ('url', pg_temp.a390_record(1, 1, 'cn-insurance-treatment', 'mp4_url', NULL, NULL,
  'https://cdn.example.invalid/videos/treatment.mp4?v=2', NULL, 804));
SELECT pg_temp.a390_assert((SELECT r ->> 'source_kind' = 'mp4_url' FROM a390_r WHERE step = 'url'), 'a direct https mp4 link is published');
INSERT INTO a390_r VALUES ('file2', pg_temp.a390_record(1, 1, 'cn-insurance-treatment', 'file', pg_temp.a390_path(3), 3000, NULL, NULL, 805));
SELECT pg_temp.a390_assert((SELECT r ->> 'source_kind' = 'file' AND r -> 'replaced_object_path' = 'null'::JSONB FROM a390_r WHERE step = 'file2')
  AND (SELECT external_url IS NULL AND mime_type = 'video/mp4' FROM platform.timeline_videos WHERE video_key = 'cn-insurance-treatment'),
  'a link replaced by a file leaves no link behind');

-- ---------------------------------------------------------------------------
-- 5. The key, the organization and the creator never change.
-- ---------------------------------------------------------------------------
DO $key$
DECLARE v_state TEXT;
BEGIN
  BEGIN
    UPDATE platform.timeline_videos SET video_key = 'cn-other' WHERE video_key = 'cn-insurance-buy';
    v_state := 'ok';
  EXCEPTION WHEN OTHERS THEN v_state := SQLERRM;
  END;
  PERFORM pg_temp.a390_assert(v_state = 'timeline_video_key_immutable', 'the key is immutable (got ' || v_state || ')');
END
$key$;

-- ---------------------------------------------------------------------------
-- 6. Retire.
-- ---------------------------------------------------------------------------
INSERT INTO a390_r VALUES ('retire', pg_temp.a390_retire(1, 1, 'cn-insurance-treatment', 806));
INSERT INTO a390_r VALUES ('retire-replay', pg_temp.a390_retire(1, 1, 'cn-insurance-treatment', 806));
INSERT INTO a390_r VALUES ('retire-again', pg_temp.a390_retire(1, 1, 'cn-insurance-treatment', 807));
SELECT pg_temp.a390_assert((SELECT r ->> 'state' = 'retired' AND r ->> 'released_object_path' = pg_temp.a390_path(3)
    AND r ->> 'changed' = 'true' FROM a390_r WHERE step = 'retire')
  AND (SELECT r ->> 'replayed' = 'true' FROM a390_r WHERE step = 'retire-replay')
  AND (SELECT r ->> 'changed' = 'false' FROM a390_r WHERE step = 'retire-again')
  AND (SELECT state = 'retired' AND source_kind IS NULL AND object_path IS NULL FROM platform.timeline_videos
    WHERE video_key = 'cn-insurance-treatment'),
  'retire clears the source and names the released object; again changes nothing');

-- ---------------------------------------------------------------------------
-- 7. The published read.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a390_assert(
  (SELECT jsonb_agg(v ->> 'video_key') FROM jsonb_array_elements(pg_temp.a390_svc(format(
    'SELECT platform.portal_timeline_videos_v1(%L::uuid)', pg_temp.a390_id(1)))) v) = '["cn-insurance-buy"]'::JSONB
  AND pg_temp.a390_svc(format('SELECT platform.portal_timeline_videos_v1(%L::uuid)', pg_temp.a390_id(1))) -> 0
    = jsonb_build_object('video_key', 'cn-insurance-buy', 'title_ru', 'A390 Новое название', 'title_ky', 'A390 Новое название ky',
      'source_kind', 'youtube', 'object_path', NULL, 'external_url', NULL, 'youtube_id', 'dQw4w9WgXcQ'),
  'service_role reads only the published videos of the organization, without authors');
SELECT pg_temp.a390_assert(
  pg_temp.a390_svc(format('SELECT platform.portal_timeline_videos_v1(%L::uuid)', pg_temp.a390_id(2))) = '[]'::JSONB
  AND pg_temp.a390_svc('SELECT platform.portal_timeline_videos_v1()') ->> 'error' = '22023',
  'service_role: another organization is empty, no organization is refused');
SELECT pg_temp.a390_assert(
  (SELECT jsonb_agg(v ->> 'video_key') FROM jsonb_array_elements(pg_temp.a390_staff(3, 'SELECT platform.portal_timeline_videos_v1()')) v)
    = '["cn-insurance-buy"]'::JSONB
  AND (pg_temp.a390_staff(5, format('SELECT platform.portal_timeline_videos_v1(%L::uuid)', pg_temp.a390_id(1))) ->> 'error') = '42501'
  AND (pg_temp.a390_anon(format('SELECT platform.portal_timeline_videos_v1(%L::uuid)', pg_temp.a390_id(1))) ->> 'error') = '42501',
  'staff (not a system administrator) read their own organization; another organization and anon are refused');

-- ---------------------------------------------------------------------------
-- 8. The journal.
-- ---------------------------------------------------------------------------
SELECT pg_temp.a390_assert(
  (SELECT count(*) = 6 FROM platform.audit_events WHERE organization_id = pg_temp.a390_id(1) AND action = 'timeline.video.change'
    AND resource_type = 'timeline_video' AND actor_membership_id = pg_temp.a390_id(301))
  AND NOT EXISTS (SELECT 1 FROM platform.audit_events WHERE action = 'timeline.video.change'
    AND (after_state::TEXT LIKE '%A390%' OR before_state::TEXT LIKE '%A390%')),
  'one journal row per real change (5 records, 1 retire), no titles in it');

-- ---------------------------------------------------------------------------
-- 9. The source CHECK: a published video without its source is refused even when the source columns are NULL.
-- ---------------------------------------------------------------------------
DO $a390_source$
DECLARE v_kind TEXT; v_state TEXT;
BEGIN
  FOREACH v_kind IN ARRAY ARRAY[NULL, 'file', 'mp4_url', 'youtube'] LOOP
    BEGIN
      UPDATE platform.timeline_videos SET source_kind = v_kind, object_path = NULL, byte_size = NULL, mime_type = NULL,
        external_url = NULL, youtube_id = NULL
        WHERE organization_id = pg_temp.a390_id(1) AND video_key = 'cn-insurance-buy' AND state = 'published';
      IF NOT FOUND THEN RAISE EXCEPTION 'A390: no published row for the source CHECK case'; END IF;
      v_state := 'accepted';
    EXCEPTION WHEN check_violation THEN
      v_state := 'check';
    END;
    PERFORM pg_temp.a390_assert(v_state = 'check', format('published with source_kind %s and no source: %s', COALESCE(v_kind, 'NULL'), v_state));
  END LOOP;
END
$a390_source$;

\echo A390_TIMELINE_VIDEOS_SUITE_PASSED

ROLLBACK;
