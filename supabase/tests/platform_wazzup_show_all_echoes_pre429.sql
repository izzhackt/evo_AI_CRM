\set ON_ERROR_STOP on
-- Seed for migration 429, run by the chain right BEFORE it and committed: a synthetic organization whose Wazzup chat holds
-- what the first day of production held: one incoming message, then replies of our side that 325 hid as `ignored_auto_echo`
-- (typed on the sales phone, sent from amoCRM with a file), one it kept (a Wazzup staff reply with `authorId`), and a hidden
-- reply into a chat that has no conversation yet. The 429 suite then proves the migration reopened and projected them.
-- No Wazzup, no WhatsApp, no network, no real person, number or file.
BEGIN;

SET LOCAL TIME ZONE 'UTC';

CREATE FUNCTION pg_temp.p429_id(n INTEGER) RETURNS UUID LANGUAGE SQL IMMUTABLE AS $$
  SELECT ('42900000-0000-4000-8000-' || lpad(n::TEXT, 12, '0'))::UUID
$$;
CREATE FUNCTION pg_temp.p429_assert(ok BOOLEAN, message TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'P429: %', message; END IF;
END
$$;
CREATE FUNCTION pg_temp.p429_svc(p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE result JSONB; v_state TEXT; v_message TEXT;
BEGIN
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', TRUE);
  SET LOCAL ROLE service_role;
  BEGIN
    EXECUTE p_sql INTO result;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
    result := jsonb_build_object('error', v_state, 'message', v_message);
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', TRUE);
  RETURN COALESCE(result, 'null'::JSONB);
END
$$;
GRANT EXECUTE ON FUNCTION pg_temp.p429_id(INTEGER) TO service_role;

INSERT INTO platform.organizations(id, name, status) VALUES (pg_temp.p429_id(1), 'A429 Fictional organization', 'active');
INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES (pg_temp.p429_id(101), 'a429-1@example.invalid', '{}'::JSONB);
INSERT INTO platform.profiles(id, auth_user_id, display_name, status, access_version)
  VALUES (pg_temp.p429_id(201), pg_temp.p429_id(101), 'A429 Actor 1', 'active', 1);
INSERT INTO platform.organization_memberships(id, organization_id, profile_id, status, "current_role", current_bundle_id, created_at)
  VALUES (pg_temp.p429_id(301), pg_temp.p429_id(1), pg_temp.p429_id(201), 'active', 'admin',
    (SELECT id FROM platform.role_bundle_versions WHERE role = 'admin' AND status = 'published' ORDER BY version DESC LIMIT 1),
    TIMESTAMPTZ '2026-01-02 00:00:00+00');
UPDATE platform.organization_memberships SET is_system_admin = TRUE WHERE id = pg_temp.p429_id(301);

CREATE FUNCTION pg_temp.p429_msg(p_id TEXT, p_chat TEXT, p_n INTEGER, p_echo BOOLEAN, p_type TEXT, p_extra JSONB)
RETURNS JSONB LANGUAGE SQL STABLE AS $$
  SELECT jsonb_build_object('messageId', p_id, 'channelId', pg_temp.p429_id(9001)::TEXT, 'chatType', 'whatsapp',
    'chatId', p_chat, 'dateTime', to_char(date_trunc('second', clock_timestamp() - INTERVAL '3 hours') + p_n * INTERVAL '1 minute',
      'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'type', p_type, 'isEcho', p_echo, 'status', CASE WHEN p_echo THEN 'delivered' ELSE 'inbound' END)
    || CASE WHEN p_type = 'text' THEN jsonb_build_object('text', 'A429 synthetic ' || p_id)
       ELSE jsonb_build_object('contentUri', 'https://store.wazzup24.com/a429/' || p_id) END
    || p_extra
$$;

SELECT pg_temp.p429_svc(format('SELECT platform.wazzup_channel_bind_v1(%L, %L, ''whatsapp'', ''0429'', %L, %L)',
  pg_temp.p429_id(1), pg_temp.p429_id(9001), repeat('c', 64), pg_temp.p429_id(7102))) AS p429_bind \gset
SELECT pg_temp.p429_svc(format('SELECT platform.whatsapp_transport_configure_v1(%L, ''wazzup'', NULL, NULL, %L)',
  pg_temp.p429_id(1), pg_temp.p429_id(7103))) AS p429_cfg \gset
SELECT pg_temp.p429_assert(:'p429_bind'::JSONB ->> 'error' IS NULL AND :'p429_cfg'::JSONB ->> 'error' IS NULL,
  'fixture: channel bound and transport wazzup: ' || :'p429_bind' || :'p429_cfg');

SELECT pg_temp.p429_svc(format('SELECT platform.wazzup_webhook_persist_v1(%L, %L, ''current'', %L::jsonb, ''{}''::jsonb)',
  pg_temp.p429_id(1), repeat('d', 64), jsonb_build_array(
    jsonb_build_object('kind', 'message', 'element', pg_temp.p429_msg('m429-in', '996000000429', 1, FALSE, 'text', '{}')),
    jsonb_build_object('kind', 'message', 'element', pg_temp.p429_msg('m429-phone', '996000000429', 2, TRUE, 'text',
      '{"authorName":"Phone"}')),
    jsonb_build_object('kind', 'message', 'element', pg_temp.p429_msg('m429-amo-file', '996000000429', 3, TRUE, 'document',
      '{"authorName":"Admin"}')),
    jsonb_build_object('kind', 'message', 'element', pg_temp.p429_msg('m429-staff', '996000000429', 4, TRUE, 'text',
      '{"authorName":"Staff","authorId":"a429-staff"}')),
    jsonb_build_object('kind', 'message', 'element', pg_temp.p429_msg('m429-nochat', '996000000430', 5, TRUE, 'text',
      '{"authorName":"Admin"}')))::TEXT)) AS p429_persist \gset
SELECT pg_temp.p429_svc(format('SELECT platform.wazzup_projection_sweep_v1(%L, %L, 100)',
  pg_temp.p429_id(1), pg_temp.p429_id(301))) AS p429_sweep \gset

-- What 325 left: the incoming message and the tagged staff reply projected, the three untagged replies hidden.
SELECT pg_temp.p429_assert((SELECT array_agg(e.payload_id || '=' || p.state ORDER BY e.payload_id)
    FROM platform_private.wazzup_event_projections p
    JOIN platform_private.provider_webhook_events e ON e.organization_id = p.organization_id AND e.id = p.event_id
    WHERE p.organization_id = pg_temp.p429_id(1))
  = ARRAY['m429-amo-file=ignored_auto_echo', 'm429-in=projected', 'm429-nochat=ignored_auto_echo',
    'm429-phone=ignored_auto_echo', 'm429-staff=projected'],
  'fixture: 325 hides the untagged replies: ' || :'p429_persist' || :'p429_sweep');

COMMIT;
