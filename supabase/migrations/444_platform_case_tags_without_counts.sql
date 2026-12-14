-- ============================================================
-- 444: the tag list of «Воронка поступления» no longer counts cases (owner, 14.12.2026: «Да, делай 1 и 2»)
--
-- Migration 397 returned every tag of the organization with `cases`, the number of active cases with the tag that the
-- reader may open. It checked the reader's access case by case (`platform_can_read_student_case`, 4–9 ms each), so on
-- production the list took 0.75 s on average and held up every open of the board and every switch of its tabs. No screen
-- shows the number: the board's «Тег» menu and the case's tag picker use only the id and the name.
--
-- What changes: `platform.case_tags_v1(uuid)` returns the same tags in the same order, without `cases`. The reader rule is
-- unchanged (`case_tags_reader`: staff with `case.read.full`), and the list was already the whole organization's (tags
-- with no readable case were listed with 0), so nobody sees a tag they did not see before. The reader in the app treats a
-- missing `cases` as before (tolerant read), so the release order does not matter.
--
-- Replaced under an md5 anchor (pattern 303/316/320/325/424/429); a second run stops with `a444_already_applied`.
-- ============================================================

BEGIN;

DO $a444_anchor$
DECLARE
  v_src TEXT;
BEGIN
  IF to_regprocedure('platform.case_tags_v1(uuid)') IS NULL
    OR to_regprocedure('platform_private.case_tags_reader(uuid)') IS NULL THEN
    RAISE EXCEPTION 'a444_anchor_drift: migration 397 (case tags) is not applied' USING ERRCODE = '55000';
  END IF;
  SELECT p.prosrc INTO v_src FROM pg_catalog.pg_proc p WHERE p.oid = 'platform.case_tags_v1(uuid)'::REGPROCEDURE;
  IF position('a444' IN v_src) > 0 THEN
    RAISE EXCEPTION 'a444_already_applied' USING ERRCODE = '55000';
  END IF;
  IF md5(v_src) IS DISTINCT FROM '2187cb93aebea8edc88bb12e712f1cb2' THEN
    RAISE EXCEPTION 'a444_anchor_drift: case_tags_v1 is not the 397 definition' USING ERRCODE = '55000';
  END IF;
END
$a444_anchor$;

CREATE TEMP TABLE a444_before ON COMMIT DROP AS
  SELECT p.prosecdef, p.provolatile, p.proconfig, p.proacl::TEXT AS acl, p.proowner
  FROM pg_catalog.pg_proc p WHERE p.oid = 'platform.case_tags_v1(uuid)'::REGPROCEDURE;

CREATE OR REPLACE FUNCTION platform.case_tags_v1(p_organization_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE reader RECORD;
BEGIN
  -- a444: tags of the organization for the board's «Тег» menu and the case's picker; no per-case count.
  SELECT * INTO reader FROM platform_private.case_tags_reader(p_organization_id);
  RETURN jsonb_build_object('schemaVersion', 1, 'tags', COALESCE((
    SELECT jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) ORDER BY lower(t.name), t.id)
    FROM platform.case_tags t WHERE t.organization_id = p_organization_id), '[]'::JSONB));
END
$$;

-- CREATE OR REPLACE keeps owner, grants and settings; prove it.
DO $a444_posture$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM a444_before b JOIN pg_catalog.pg_proc p
      ON p.oid = 'platform.case_tags_v1(uuid)'::REGPROCEDURE
    WHERE p.prosecdef = b.prosecdef AND p.provolatile = b.provolatile AND p.proconfig IS NOT DISTINCT FROM b.proconfig
      AND p.proacl::TEXT IS NOT DISTINCT FROM b.acl AND p.proowner = b.proowner) THEN
    RAISE EXCEPTION 'a444_posture_drift: case_tags_v1 changed posture' USING ERRCODE = '55000';
  END IF;
END
$a444_posture$;

NOTIFY pgrst, 'reload schema';
COMMIT;
