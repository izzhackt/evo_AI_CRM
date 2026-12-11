-- ============================================================
-- 429: every outgoing WhatsApp message of the sales number shows in the CRM chat (owner, 11.12.2026: «yeah do it»)
--
-- Migration 325 projected an echo (`isEcho = true`, a message our side sent) only if Wazzup marked it as a staff reply
-- (`authorId` or `sentFromApp`). Replies typed on the sales phone (`authorName` «Phone») and sent from amoCRM («Admin»,
-- both the Salesbot and the managers) carry neither, so the first day of intake hid 410 of them as `ignored_auto_echo`:
-- the chats looked one-sided, answered chats stayed «Ждёт ответа», and our files (presentations, voice notes) were missing.
-- The owner decided: show every outgoing message as ours and count any of them as an answer.
--
-- What changes:
--   1) `platform_private.wazzup_echo_is_staff_reply(jsonb)` answers TRUE for every echo. The 325 path then stores each echo
--      as an outgoing message of the chat (or defers it until the chat has a conversation), and the 424 send binding still
--      reuses the message a CRM send already wrote, so a reply from the CRM is not doubled. AI agents and the autoresponder
--      are untouched (the AI trigger looks only at new incoming messages).
--   2) The events already parked as `ignored_auto_echo` are reopened and projected once, in message order, through the
--      same `wazzup_project_one` the timer uses. «Ждёт ответа» is computed from the messages (279), so it follows by itself;
--      their files are picked up by the 423 media queue (it takes events updated in the last two days).
--      Whatever cannot be projected now (transport not Wazzup, a busy chat, an error) stays `pending` / `failed` for the
--      timer; nothing is lost.
--
-- Replaced under an md5 anchor (pattern 303/316/320/325/326/424/425); a second run stops with `a429_already_applied`.
-- ============================================================

BEGIN;

DO $a429_anchor$
DECLARE
  v_md5 TEXT;
BEGIN
  IF to_regprocedure('platform_private.wazzup_echo_is_staff_reply(jsonb)') IS NULL
    OR to_regprocedure('platform_private.wazzup_project_one(uuid,uuid,uuid,uuid,boolean)') IS NULL THEN
    RAISE EXCEPTION 'a429_anchor_drift: migration 325 (Wazzup intake) is not applied' USING ERRCODE = '55000';
  END IF;
  SELECT md5(p.prosrc) INTO v_md5 FROM pg_catalog.pg_proc p
  WHERE p.oid = 'platform_private.wazzup_echo_is_staff_reply(jsonb)'::REGPROCEDURE;
  IF btrim(regexp_replace((SELECT p.prosrc FROM pg_catalog.pg_proc p
      WHERE p.oid = 'platform_private.wazzup_echo_is_staff_reply(jsonb)'::REGPROCEDURE), '\s+', ' ', 'g'))
    = 'SELECT TRUE' THEN
    RAISE EXCEPTION 'a429_already_applied' USING ERRCODE = '55000';
  END IF;
  IF v_md5 IS DISTINCT FROM '06823b1b732e39c63f023e58e3667a75' THEN
    RAISE EXCEPTION 'a429_anchor_drift: wazzup_echo_is_staff_reply is not the 325 definition' USING ERRCODE = '55000';
  END IF;
END
$a429_anchor$;

CREATE TEMP TABLE a429_before ON COMMIT DROP AS
  SELECT p.prosecdef, p.provolatile, p.proconfig, p.proacl::TEXT AS acl, p.proowner
  FROM pg_catalog.pg_proc p WHERE p.oid = 'platform_private.wazzup_echo_is_staff_reply(jsonb)'::REGPROCEDURE;

-- Every echo is ours: a reply from the CRM, the Wazzup app, the sales phone, amoCRM or its Salesbot.
CREATE OR REPLACE FUNCTION platform_private.wazzup_echo_is_staff_reply(p_element JSONB)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $fn$
  SELECT TRUE
$fn$;

COMMENT ON FUNCTION platform_private.wazzup_echo_is_staff_reply(JSONB) IS
  '429: every Wazzup echo is an outgoing message of our side (owner 11.12.2026); 325 kept only authorId / sentFromApp.';

-- CREATE OR REPLACE keeps owner, grants and settings; prove it.
DO $a429_posture$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM a429_before b JOIN pg_catalog.pg_proc p
      ON p.oid = 'platform_private.wazzup_echo_is_staff_reply(jsonb)'::REGPROCEDURE
    WHERE p.prosecdef = b.prosecdef AND p.provolatile = b.provolatile AND p.proconfig IS NOT DISTINCT FROM b.proconfig
      AND p.proacl::TEXT IS NOT DISTINCT FROM b.acl AND p.proowner = b.proowner) THEN
    RAISE EXCEPTION 'a429_posture_drift: wazzup_echo_is_staff_reply changed posture' USING ERRCODE = '55000';
  END IF;
END
$a429_posture$;

-- Reopen the hidden echoes and project them once, oldest message first (the order the timer uses).
DO $a429_reproject$
DECLARE
  r RECORD;
  v_one JSONB;
  v_reopened INTEGER;
  v_outcomes JSONB := '{}'::JSONB;
  v_outcome TEXT;
BEGIN
  UPDATE platform_private.wazzup_event_projections p
  SET state = 'pending', attempts = 0, last_code = 'a429_reopened', updated_at = clock_timestamp()
  WHERE p.state = 'ignored_auto_echo';
  GET DIAGNOSTICS v_reopened = ROW_COUNT;

  FOR r IN
    SELECT p.organization_id, p.event_id
    FROM platform_private.wazzup_event_projections p
    JOIN platform_private.provider_webhook_events e ON e.organization_id = p.organization_id AND e.id = p.event_id
    WHERE p.state = 'pending' AND p.last_code = 'a429_reopened'
    ORDER BY p.organization_id, e.provider_occurred_at, e.received_at, e.id
  LOOP
    -- No intake owner: an echo never creates a conversation (it waits as `deferred` for the first incoming message).
    v_one := platform_private.wazzup_project_one(r.organization_id, r.event_id, NULL, gen_random_uuid(), TRUE);
    v_outcome := COALESCE(v_one ->> 'outcome', 'unknown');
    v_outcomes := jsonb_set(v_outcomes, ARRAY[v_outcome], to_jsonb(COALESCE((v_outcomes ->> v_outcome)::INTEGER, 0) + 1));
  END LOOP;

  RAISE NOTICE 'a429: reopened % hidden echoes, outcomes %', v_reopened, v_outcomes;
END
$a429_reproject$;

COMMIT;
