-- 506_platform_quick_reply_packages: «Быстрые ответы» становятся пакетами (владелец 29.12.2026): название, текст по желанию и файлы.
--
-- Как. Общий пакет — та же страница папки «Базы знаний» с кодом inbox.quick_replies (433), теперь текст может быть пустым, а
-- файлы лежат в quick_reply_attachments. Прежний PDF-узел папки читается пакетом с одним файлом, пока его не сохранят: тогда он
-- становится страницей с вложением, а сам уходит в архив. Свой пакет — строка quick_reply_own_items с вложениями.
--   * Своя версия больше не копия всей общей (498). Человек видит свои живые строки и каждый общий пакет, у которого нет его
--     строки (живой или убранной) с этим origin_node_id: правка или «Убрать» общего касается только этого пакета, новые общие
--     приходят всем. «Вернуть общий» удаляет свою строку.
--   * Общее правит только администратор (quick_replies_owner IS NULL): прежние команды общей папки отказывают продажам.
--   * Файл до 30 МБ; до 10 МБ уходит вложением в WhatsApp (предел Wazzup), больший — ссылкой по коду вложения.
--   * Код ссылки живёт вместе с файлом: копия вложения (своя версия общего, перенос прежнего PDF) несёт тот же код, поэтому
--     отправленная ссылка переживает «Вернуть общий» и открывается, пока такой файл есть хоть в одном живом пакете. Своя строка
--     сотрудника, который больше не работает, ссылку не держит.
--   * Новым файлом в пакет попадает только то, что этот сотрудник сам загрузил (quick_reply_uploads).
--   * «Убрать» нетронутый общий оставляет пометку «скрыт» (hide_only); убранную изменённую копию «Вернуть» возвращает с её
--     текстом и файлами.
--   * Подпись файла в переписке называет пакет: «📎 Пакет · имя файла».
-- Прежние функции и формы их ответов остаются для уже выпущенного экрана и отката.
-- Forward-only: повтор — quick_reply_packages_already_applied. Хук набора привязан к имени файла.
BEGIN;

DO $quick_reply_packages_guard$
DECLARE r RECORD;
BEGIN
  IF to_regclass('platform_private.quick_reply_attachments') IS NOT NULL THEN
    RAISE EXCEPTION 'quick_reply_packages_already_applied' USING ERRCODE = '55000';
  END IF;
  IF to_regclass('platform_private.quick_reply_own_items') IS NULL
    OR to_regprocedure('platform_private.quick_replies_owner(uuid,uuid)') IS NULL
    OR to_regprocedure('platform_private.quick_replies_assert_room(uuid,uuid,boolean)') IS NULL
    OR to_regprocedure('platform_private.require_p2g_service()') IS NULL
    OR NOT EXISTS (SELECT 1 FROM storage.buckets b WHERE b.id = 'platform-quick-reply-outbound') THEN
    RAISE EXCEPTION 'quick_reply_packages_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
  -- Меняются только тела, на которые написана миграция: чужую правку она не затирает.
  FOR r IN SELECT * FROM (VALUES
('platform_private.quick_reply_items(uuid,uuid)', '89400eb52ca751620b74a93e8091d60f'),
('platform_private.quick_replies_own_write(uuid,uuid,uuid,jsonb,uuid)', '1bf5043ef12c77e0b32ce549548fa400'),
('platform_private.quick_reply_sendable_file(uuid,uuid,uuid)', 'a01e7addd0d62e47c4357c21f9ab4206'),
('platform_private.quick_reply_menu_texts(uuid,uuid)', 'd2b631a5d14679d42a95fdbbbc522b43'),
('platform.quick_reply_files_v1(uuid)', '1464856fe51ecd0c52d8644cc552850f'),
('platform.quick_replies_file_v1(uuid,uuid)', '2702fd7d6cd52beec2185c1e6a3d030c'),
('platform.quick_replies_own_v1(uuid)', 'f0b0e488e0c1b5152a7d408fda157f90'),
('platform.quick_replies_manage_v1(uuid)', '60422284b8bdaad6c2921d587d34256a'),
('platform.quick_replies_command_v1(uuid,uuid,jsonb)', '554adb98b0dd3b812f514cfeac5db30e'),
('platform.quick_replies_file_save_v1(uuid,uuid,uuid,jsonb)', '3d05a7fe3e49b6c0fd41f5c9ad6e821c'),
('platform.quick_replies_blob_reserve_v1(uuid,uuid,text,bigint)', '2a779577b58b582a125b72de825bafd8'),
('platform.quick_reply_file_send_prepare_v1(uuid,uuid,uuid,uuid)', '94f592915312656a09181bfaf3674d57'),
('platform.quick_reply_file_send_v1(uuid,uuid)', 'b285e3ce24bc3ea57f548a4ec9fa5a05')
  ) AS expected(signature, body_md5) LOOP
    IF (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc p WHERE p.oid = to_regprocedure(r.signature)) IS DISTINCT FROM r.body_md5 THEN
      RAISE EXCEPTION 'quick_reply_packages_body_drift: %', r.signature USING ERRCODE = '55000';
    END IF;
  END LOOP;
END
$quick_reply_packages_guard$;

-- ---------------------------------------------------------------------------
-- 1. Пределы и имена файлов. Пределы сверяются с TypeScript (src/lib/v3/quick-reply-packages.ts);
--    quick_reply_pdf_max_bytes() (461) остаётся пределом вложения WhatsApp.
-- ---------------------------------------------------------------------------
CREATE FUNCTION platform_private.quick_reply_file_max_bytes()
RETURNS BIGINT LANGUAGE sql IMMUTABLE SET search_path = '' AS $$ SELECT 30000000::BIGINT $$;
CREATE FUNCTION platform_private.quick_reply_package_max_bytes()
RETURNS BIGINT LANGUAGE sql IMMUTABLE SET search_path = '' AS $$ SELECT 100000000::BIGINT $$;
CREATE FUNCTION platform_private.quick_reply_package_max_files()
RETURNS INTEGER LANGUAGE sql IMMUTABLE SET search_path = '' AS $$ SELECT 20 $$;

-- Имя, которое увидит клиент: без пути и управляющих знаков, с расширением по типу.
CREATE FUNCTION platform_private.quick_reply_file_name_ok(p_name TEXT, p_mime TEXT)
RETURNS BOOLEAN LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT coalesce(length(p_name) BETWEEN 1 AND 100 AND p_name = btrim(p_name) AND p_name !~ '[\x00-\x1F\x7F/\\]'
    AND p_name ~* CASE p_mime WHEN 'application/pdf' THEN '.\.pdf$' WHEN 'image/jpeg' THEN '.\.jpe?g$'
      WHEN 'image/png' THEN '.\.png$' WHEN 'video/mp4' THEN '.\.mp4$' END, FALSE)
$$;

-- Имя файла прежнего PDF (у него есть только название): без «.pdf» и без знаков, недопустимых в имени файла.
CREATE FUNCTION platform_private.quick_reply_pdf_name(p_title TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT coalesce(nullif(btrim(left(btrim(regexp_replace(regexp_replace(p_title, '\.pdf$', '', 'i'),
    '[/\\:*?"<>|[:space:][:cntrl:]]+', ' ', 'g')), 96)), ''), 'document') || '.pdf'
$$;

-- ---------------------------------------------------------------------------
-- 2. Файлы пакета. Ровно один родитель: общая страница или своя строка. Код ссылки живёт вместе с файлом: копии несут его с собой.
-- ---------------------------------------------------------------------------
CREATE TABLE platform_private.quick_reply_attachments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES platform.organizations(id),
  node_id UUID REFERENCES platform_private.kb_nodes(id),
  own_item_id UUID REFERENCES platform_private.quick_reply_own_items(id) ON DELETE CASCADE,
  position SMALLINT NOT NULL CHECK (position BETWEEN 1 AND platform_private.quick_reply_package_max_files()),
  blob_id UUID NOT NULL REFERENCES platform_private.kb_blobs(id),
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL CHECK (mime_type IN ('application/pdf', 'image/jpeg', 'image/png', 'video/mp4')),
  link_token TEXT NOT NULL DEFAULT replace(gen_random_uuid()::TEXT, '-', ''),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(node_id, own_item_id) = 1),
  CHECK (platform_private.quick_reply_file_name_ok(file_name, mime_type)),
  UNIQUE (node_id, position) DEFERRABLE INITIALLY IMMEDIATE,
  UNIQUE (own_item_id, position) DEFERRABLE INITIALLY IMMEDIATE
);
ALTER TABLE platform_private.quick_reply_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.quick_reply_attachments FORCE ROW LEVEL SECURITY;
REVOKE ALL ON platform_private.quick_reply_attachments FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
-- Поиск по хешу кода ссылки (quick_reply_link_target_v1). Код из букв и цифр: decode(..., 'escape') даёт те же байты.
CREATE INDEX quick_reply_attachments_code_sha256
  ON platform_private.quick_reply_attachments (encode(sha256(decode(link_token, 'escape')), 'hex'));

-- Кто что загрузил (quick_replies_blob_reserve_v1, и когда такой файл уже был): новым файлом в пакет кладётся только это.
CREATE TABLE platform_private.quick_reply_uploads (
  organization_id UUID NOT NULL REFERENCES platform.organizations(id),
  membership_id UUID NOT NULL REFERENCES platform.organization_memberships(id),
  blob_id UUID NOT NULL REFERENCES platform_private.kb_blobs(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, membership_id, blob_id)
);
ALTER TABLE platform_private.quick_reply_uploads ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.quick_reply_uploads FORCE ROW LEVEL SECURITY;
REVOKE ALL ON platform_private.quick_reply_uploads FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;

-- Прежняя своя версия копировала всю общую. Нетронутые копии убираются, даже если общий с тех пор изменили или убрали: общий
-- виден сам. Нетронутую не называла ни одна команда (квитанции kb_requests); по времени её не отличить — правка того же
-- запроса, что снял копию, тоже с updated_at = created_at. Убираются и точные копии живых общих. Изменённое, убранное и своё
-- остаётся.
DELETE FROM platform_private.quick_reply_own_items o
WHERE o.updated_at = o.created_at AND o.archived_at IS NULL AND o.origin_node_id IS NOT NULL
  AND (NOT EXISTS (SELECT 1 FROM platform_private.kb_requests r
      WHERE r.organization_id = o.organization_id AND r.receipt ->> 'id' = o.id::TEXT)
    OR EXISTS (SELECT 1 FROM platform_private.kb_nodes k
      WHERE k.id = o.origin_node_id AND k.organization_id = o.organization_id
        AND k.parent_id = platform_private.quick_replies_folder(o.organization_id) AND k.area = 'internal'
        AND k.archived_at IS NULL AND k.deleted_at IS NULL AND o.title = k.title AND o.body = k.body
        AND ((o.kind = 'text' AND k.kind = 'page' AND length(k.body) <= 3000)
          OR (o.kind = 'pdf' AND k.kind = 'file' AND platform_private.quick_reply_is_pdf(k.mime_type, k.title)
            AND o.blob_id IS NOT DISTINCT FROM k.blob_id))));

-- «Убрать» нетронутый общий — пометка «скрыт»: «Вернуть» отдаёт общий. Убранную изменённую копию «Вернуть» возвращает саму.
ALTER TABLE platform_private.quick_reply_own_items
  ADD COLUMN hide_only BOOLEAN NOT NULL DEFAULT FALSE,
  ADD CONSTRAINT quick_reply_own_items_hide_only CHECK (NOT hide_only OR (archived_at IS NOT NULL AND origin_node_id IS NOT NULL));
-- Убранное до этой миграции (498) без правок (единственная команда — сама уборка) или совпадающее с общим — пометки;
-- изменённое считается копией и не теряется.
UPDATE platform_private.quick_reply_own_items o SET hide_only = TRUE
WHERE o.archived_at IS NOT NULL AND o.origin_node_id IS NOT NULL
  AND ((SELECT count(*) FROM platform_private.kb_requests r
      WHERE r.organization_id = o.organization_id AND r.receipt ->> 'id' = o.id::TEXT) = 1
    OR EXISTS (SELECT 1 FROM platform_private.kb_nodes k
      WHERE k.id = o.origin_node_id AND k.organization_id = o.organization_id AND o.title = k.title AND o.body = k.body
        AND ((o.kind = 'text' AND k.kind = 'page') OR (o.kind = 'pdf' AND k.kind = 'file' AND o.blob_id IS NOT DISTINCT FROM k.blob_id))));

-- ---------------------------------------------------------------------------
-- 3. Что видит человек.
-- ---------------------------------------------------------------------------
-- Свои живые строки и общие пакеты без своей строки (p_owner NULL — только общие). У общего origin_id — он сам.
CREATE OR REPLACE FUNCTION platform_private.quick_reply_items(p_organization_id UUID, p_owner UUID)
RETURNS TABLE (id UUID, origin_id UUID, kind TEXT, title TEXT, body TEXT, version INTEGER, blob_id UUID)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT o.id, o.origin_node_id, o.kind, o.title, o.body, o.version, o.blob_id
  FROM platform_private.quick_reply_own_items o
  WHERE o.organization_id = p_organization_id AND o.membership_id = p_owner AND o.archived_at IS NULL
  UNION ALL
  SELECT k.id, k.id, CASE WHEN k.kind = 'page' THEN 'text' ELSE 'pdf' END, k.title, k.body, k.version,
    CASE WHEN k.kind = 'file' THEN k.blob_id END
  FROM platform_private.kb_nodes k
  WHERE k.organization_id = p_organization_id AND k.parent_id = platform_private.quick_replies_folder(p_organization_id)
    AND k.area = 'internal' AND k.deleted_at IS NULL AND k.archived_at IS NULL
    AND ((k.kind = 'page' AND length(k.body) <= 3000)
      OR (k.kind = 'file' AND platform_private.quick_reply_is_pdf(k.mime_type, k.title)))
    -- Своя строка этого общего, живая или убранная, заменяет только его.
    AND NOT EXISTS (SELECT 1 FROM platform_private.quick_reply_own_items o
      WHERE o.organization_id = p_organization_id AND o.membership_id = p_owner AND o.origin_node_id = k.id)
$$;

-- Живой общий пакет по id: прямой ребёнок папки — короткая страница или прежний PDF.
CREATE FUNCTION platform_private.quick_reply_shared_node(p_organization_id UUID, p_node_id UUID)
RETURNS SETOF platform_private.kb_nodes LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT k.* FROM platform_private.kb_nodes k
  WHERE k.organization_id = p_organization_id AND k.id = p_node_id
    AND k.parent_id = platform_private.quick_replies_folder(p_organization_id)
    AND k.area = 'internal' AND k.deleted_at IS NULL AND k.archived_at IS NULL
    AND ((k.kind = 'page' AND length(k.body) <= 3000)
      OR (k.kind = 'file' AND platform_private.quick_reply_is_pdf(k.mime_type, k.title)))
$$;

-- Файлы пакета по его строке: вложения, а у прежнего PDF (общего или своего) — он сам под своим id и без ссылки.
CREATE FUNCTION platform_private.quick_reply_package_files(p_organization_id UUID, p_item_id UUID)
RETURNS TABLE (id UUID, "position" INTEGER, file_name TEXT, mime_type TEXT, blob_id UUID, link_token TEXT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT a.id, a.position::INTEGER, a.file_name, a.mime_type, a.blob_id, a.link_token
  FROM platform_private.quick_reply_attachments a
  WHERE a.organization_id = p_organization_id AND (a.node_id = p_item_id OR a.own_item_id = p_item_id)
  UNION ALL
  SELECT k.id, 1, platform_private.quick_reply_pdf_name(k.title), 'application/pdf', k.blob_id, NULL
  FROM platform_private.kb_nodes k
  WHERE k.organization_id = p_organization_id AND k.id = p_item_id AND k.kind = 'file' AND k.archived_at IS NULL
    AND k.blob_id IS NOT NULL
  UNION ALL
  SELECT o.id, 1, platform_private.quick_reply_pdf_name(o.title), 'application/pdf', o.blob_id, NULL
  FROM platform_private.quick_reply_own_items o
  WHERE o.organization_id = p_organization_id AND o.id = p_item_id AND o.kind = 'pdf' AND o.blob_id IS NOT NULL
$$;

-- ---------------------------------------------------------------------------
-- 4. Отправка: прежний PDF или вложение пакета своей версии. Остальная цепочка (424, 462, 472) не меняется.
-- ---------------------------------------------------------------------------
DROP FUNCTION platform_private.quick_reply_sendable_file(UUID, UUID, UUID);
-- Файл, который этот сотрудник может отправить вложением сейчас: проверенный и не больше предела WhatsApp; не больше строки.
-- package_title — название пакета для подписи. У прежнего PDF file_name — тоже название (имя строит prepare, как раньше).
CREATE FUNCTION platform_private.quick_reply_sendable_file(p_organization_id UUID, p_membership_id UUID, p_node_id UUID)
RETURNS TABLE (blob_id UUID, file_name TEXT, mime_type TEXT, package_title TEXT) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH mine AS (
    SELECT i.id, i.origin_id, i.kind, i.title, i.blob_id
    FROM platform_private.quick_reply_items(p_organization_id, platform_private.quick_replies_owner(p_organization_id, p_membership_id)) i
  ), candidate AS (
    SELECT m.blob_id, m.title AS file_name, 'application/pdf'::TEXT AS mime_type, m.title AS package_title
    FROM mine m WHERE m.kind = 'pdf' AND p_node_id IN (m.id, m.origin_id)
    UNION ALL
    SELECT a.blob_id, a.file_name, a.mime_type, m.title
    FROM mine m
    JOIN platform_private.quick_reply_attachments a
      ON a.organization_id = p_organization_id AND (a.node_id = m.id OR a.own_item_id = m.id)
    WHERE a.id = p_node_id
  )
  SELECT c.blob_id, c.file_name, c.mime_type, c.package_title
  FROM candidate c
  JOIN platform_private.kb_blobs b ON b.id = c.blob_id AND b.organization_id = p_organization_id
  WHERE b.state = 'ready' AND b.scan_status = 'clean' AND b.byte_size <= platform_private.quick_reply_pdf_max_bytes()
  LIMIT 1
$$;

CREATE FUNCTION pg_temp.quick_reply_packages_replace(p_signature TEXT, p_old TEXT, p_new TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_definition TEXT := pg_get_functiondef(to_regprocedure(p_signature));
BEGIN
  IF (length(v_definition) - length(replace(v_definition, p_old, ''))) / length(p_old) IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'quick_reply_packages_replace_drift: %', p_signature USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(v_definition, p_old, p_new);
END
$$;

-- Имя вложения сохраняет своё расширение; прежний PDF называется, как раньше («название.pdf»).
SELECT pg_temp.quick_reply_packages_replace('platform.quick_reply_file_send_prepare_v1(uuid,uuid,uuid,uuid)',
  $old$v_blob UUID; v_name TEXT;$old$,
  $new$v_blob UUID; v_name TEXT; v_mime TEXT; v_ext TEXT; v_pack TEXT; v_caption TEXT;$new$);
SELECT pg_temp.quick_reply_packages_replace('platform.quick_reply_file_send_prepare_v1(uuid,uuid,uuid,uuid)',
  $old$SELECT f.blob_id, f.title INTO v_blob, v_name$old$,
  $new$SELECT f.blob_id, f.file_name, f.mime_type, f.package_title INTO v_blob, v_name, v_mime, v_pack$new$);
SELECT pg_temp.quick_reply_packages_replace('platform.quick_reply_file_send_prepare_v1(uuid,uuid,uuid,uuid)',
  $old$-- Имя, которое увидит клиент: название без «.pdf» и без знаков, недопустимых в имени файла.
  v_name := btrim(regexp_replace(regexp_replace(v_name, '\.pdf$', '', 'i'), '[/\\:*?"<>|[:space:][:cntrl:]]+', ' ', 'g'));
  v_name := coalesce(nullif(btrim(left(v_name, 120)), ''), 'document') || '.pdf';$old$,
  $new$-- Имя, которое увидит клиент: без знаков, недопустимых в имени файла; расширение файла остаётся своим, у PDF — «.pdf».
  v_ext := coalesce(substring(v_name FROM CASE v_mime WHEN 'image/jpeg' THEN '(?i)\.jpe?g$' WHEN 'image/png' THEN '(?i)\.png$'
    WHEN 'video/mp4' THEN '(?i)\.mp4$' ELSE '(?i)\.pdf$' END), '');
  v_name := btrim(regexp_replace(left(v_name, length(v_name) - length(v_ext)), '[/\\:*?"<>|[:space:][:cntrl:]]+', ' ', 'g'));
  v_name := coalesce(nullif(btrim(left(v_name, 120)), ''), 'document') || CASE v_mime WHEN 'application/pdf' THEN '.pdf' ELSE v_ext END;
  -- Подпись называет пакет: иначе одинаковые имена (photo_01) разных пакетов — «повтор того же» (266). Имя, начинающееся с
  -- названия, пакет уже называет.
  v_caption := '📎 ' || CASE WHEN starts_with(lower(v_name), lower(v_pack)) THEN v_name ELSE left(v_pack, 80) || ' · ' || v_name END;$new$);
SELECT pg_temp.quick_reply_packages_replace('platform.quick_reply_file_send_prepare_v1(uuid,uuid,uuid,uuid)',
  $old$v_blob, v_name, '📎 ' || v_name);$old$,
  $new$v_blob, v_name, v_caption);$new$);
SELECT pg_temp.quick_reply_packages_replace('platform.quick_reply_file_send_prepare_v1(uuid,uuid,uuid,uuid)',
  $old$RETURN jsonb_build_object('finalText', '📎 ' || v_name);$old$,
  $new$RETURN jsonb_build_object('finalText', v_caption);$new$);
SELECT pg_temp.quick_reply_packages_replace('platform.quick_reply_file_send_v1(uuid,uuid)',
  $old$RETURN jsonb_build_object('fileName', s.file_name, 'blob', $old$,
  $new$RETURN jsonb_build_object('fileName', s.file_name, 'mime',
    (SELECT f.mime_type FROM platform_private.quick_reply_sendable_file(p_organization_id, s.membership_id, s.node_id) f), 'blob', $new$);

-- ---------------------------------------------------------------------------
-- 5. Прежние функции: те же формы ответов для выпущенного экрана и отката.
-- ---------------------------------------------------------------------------
-- Общее меняет только администратор.
SELECT pg_temp.quick_reply_packages_replace('platform.quick_replies_command_v1(uuid,uuid,jsonb)',
  $old$actor := platform_private.quick_replies_editor(p_organization_id);$old$,
  $new$actor := platform_private.quick_replies_editor(p_organization_id);
  IF platform_private.quick_replies_owner(p_organization_id, actor) IS NOT NULL THEN
    RAISE EXCEPTION 'quick_replies_forbidden' USING ERRCODE = '42501';
  END IF;$new$);
SELECT pg_temp.quick_reply_packages_replace('platform.quick_replies_file_save_v1(uuid,uuid,uuid,jsonb)',
  $old$IF p_request_id IS NULL OR jsonb_typeof(p_command) IS DISTINCT FROM 'object' OR EXISTS ($old$,
  $new$IF platform_private.quick_replies_owner(p_organization_id, p_membership_id) IS NOT NULL THEN
    RAISE EXCEPTION 'quick_replies_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_request_id IS NULL OR jsonb_typeof(p_command) IS DISTINCT FROM 'object' OR EXISTS ($new$);
-- Место под файл пакета — до предела файла; замену прежнего PDF по-прежнему держит предел 10 МБ.
SELECT pg_temp.quick_reply_packages_replace('platform.quick_replies_blob_reserve_v1(uuid,uuid,text,bigint)',
  $old$p_byte_size NOT BETWEEN 1 AND platform_private.quick_reply_pdf_max_bytes()$old$,
  $new$p_byte_size NOT BETWEEN 1 AND platform_private.quick_reply_file_max_bytes()$new$);
-- Загрузка запоминается за сотрудником — и когда такой файл уже был (блоб общий по sha256).
SELECT pg_temp.quick_reply_packages_replace('platform.quick_replies_blob_reserve_v1(uuid,uuid,text,bigint)',
  $old$RETURN to_jsonb(b) || jsonb_build_object('parts', ($old$,
  $new$INSERT INTO platform_private.quick_reply_uploads(organization_id, membership_id, blob_id)
  VALUES (p_organization_id, p_membership_id, b.id) ON CONFLICT DO NOTHING;
  RETURN to_jsonb(b) || jsonb_build_object('parts', ($new$);
-- Пакет без текста прежний экран показать не может.
SELECT pg_temp.quick_reply_packages_replace('platform.quick_replies_manage_v1(uuid)',
  $old$AND ((k.kind = 'page' AND length(k.body) <= 3000)$old$,
  $new$AND (k.kind <> 'page' OR k.body ~ '[^[:space:]]')
        AND ((k.kind = 'page' AND length(k.body) <= 3000)$new$);

-- Тексты «/» (498): пакетов бывает до 200, значит и текстов в меню — до 200.
CREATE OR REPLACE FUNCTION platform_private.quick_reply_menu_texts(p_organization_id UUID, p_membership_id UUID)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title, 'body', p.body) ORDER BY p.title, p.id), '[]'::JSONB)
  FROM (
    SELECT i.id, i.title, i.body
    FROM platform_private.quick_reply_items(p_organization_id, platform_private.quick_replies_owner(p_organization_id, p_membership_id)) i
    WHERE i.kind = 'text' AND btrim(i.body) <> ''
    ORDER BY i.title, i.id LIMIT 200
  ) p
$$;

CREATE OR REPLACE FUNCTION platform.quick_replies_own_v1(p_organization_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE owner UUID;
BEGIN
  owner := platform_private.quick_replies_owner(p_organization_id, platform_private.quick_replies_editor(p_organization_id));
  IF owner IS NULL THEN RETURN NULL; END IF;
  RETURN jsonb_build_object(
    'started', EXISTS (SELECT 1 FROM platform_private.quick_reply_own_items o
      WHERE o.organization_id = p_organization_id AND o.membership_id = owner),
    'items', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', l.id, 'kind', l.kind, 'title', l.title, 'body', l.body, 'version', l.version,
        'byteSize', l.byte_size, 'sendable', l.sendable) ORDER BY l.title, l.id)
      FROM (
        SELECT i.id, i.kind, i.title, i.body, i.version, b.byte_size,
          coalesce(b.state = 'ready' AND b.scan_status = 'clean'
            AND b.byte_size <= platform_private.quick_reply_pdf_max_bytes(), FALSE) AS sendable
        FROM platform_private.quick_reply_items(p_organization_id, owner) i
        LEFT JOIN platform_private.kb_blobs b ON b.id = i.blob_id AND b.organization_id = p_organization_id
        WHERE i.kind <> 'text' OR i.body ~ '[^[:space:]]'
        ORDER BY i.title, i.id LIMIT 200
      ) l
    ), '[]'::JSONB));
END;
$$;

-- Меню «/»: прежние PDF и презентации — пакеты без текста с одним PDF (их id — id вложения).
CREATE OR REPLACE FUNCTION platform.quick_reply_files_v1(p_organization_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE a RECORD;
BEGIN
  SELECT x.membership_id INTO a FROM platform.current_actor_authority() x
  WHERE p_organization_id IS NOT NULL AND x.organization_id = p_organization_id AND x.membership_id IS NOT NULL;
  IF NOT FOUND OR NOT platform_private.staff_has_permission(p_organization_id, a.membership_id, 'communication.manual.send') THEN
    RAISE EXCEPTION 'quick_replies_forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((
    WITH mine AS (
      SELECT i.id, i.kind, i.title, i.body, i.blob_id
      FROM platform_private.quick_reply_items(p_organization_id, platform_private.quick_replies_owner(p_organization_id, a.membership_id)) i
    )
    SELECT jsonb_agg(jsonb_build_object('id', f.id, 'title', f.title) ORDER BY f.title, f.id)
    FROM (
      SELECT x.id, x.title
      FROM (
        SELECT m.id, m.title, m.blob_id FROM mine m WHERE m.kind = 'pdf'
        UNION ALL
        SELECT t.id, m.title, t.blob_id
        FROM mine m
        JOIN platform_private.quick_reply_attachments t
          ON t.organization_id = p_organization_id AND (t.node_id = m.id OR t.own_item_id = m.id)
        WHERE m.body !~ '[^[:space:]]' AND t.mime_type = 'application/pdf'
          AND NOT EXISTS (SELECT 1 FROM platform_private.quick_reply_attachments u
            WHERE u.id <> t.id AND (u.node_id = m.id OR u.own_item_id = m.id))
      ) x
      JOIN platform_private.kb_blobs b ON b.id = x.blob_id AND b.organization_id = p_organization_id
      WHERE b.state = 'ready' AND b.scan_status = 'clean' AND b.byte_size <= platform_private.quick_reply_pdf_max_bytes()
      ORDER BY x.title, x.id LIMIT 200
    ) f
  ), '[]'::JSONB);
END;
$$;

-- Просмотр файла из своей версии или из общей: прежний PDF, как раньше, или файл пакета с его именем и типом.
CREATE OR REPLACE FUNCTION platform.quick_replies_file_v1(p_organization_id UUID, p_node_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor UUID; n RECORD; b platform_private.kb_blobs;
BEGIN
  actor := platform_private.quick_replies_editor(p_organization_id);
  WITH listed AS (
    SELECT * FROM platform_private.quick_reply_items(p_organization_id, platform_private.quick_replies_owner(p_organization_id, actor))
    UNION ALL
    SELECT * FROM platform_private.quick_reply_items(p_organization_id, NULL)
  )
  SELECT f.title, f.blob_id, f.file_name, f.mime_type INTO n
  FROM (
    SELECT l.title, l.blob_id, NULL::TEXT AS file_name, NULL::TEXT AS mime_type FROM listed l WHERE l.id = p_node_id AND l.kind = 'pdf'
    UNION ALL
    SELECT l.title, t.blob_id, t.file_name, t.mime_type
    FROM listed l
    JOIN platform_private.quick_reply_attachments t
      ON t.organization_id = p_organization_id AND (t.node_id = l.id OR t.own_item_id = l.id)
    WHERE t.id = p_node_id
  ) f LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'quick_replies_not_found' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO b FROM platform_private.kb_blobs x WHERE x.id = n.blob_id AND x.organization_id = p_organization_id AND x.state = 'ready';
  IF NOT FOUND THEN RAISE EXCEPTION 'quick_replies_not_found' USING ERRCODE = 'P0002'; END IF;
  RETURN jsonb_build_object('title', n.title, 'blob', to_jsonb(b) || jsonb_build_object('parts', (
      SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.part_index), '[]'::JSONB)
      FROM platform_private.kb_blob_parts x WHERE x.blob_id = b.id)))
    || CASE WHEN n.file_name IS NULL THEN '{}'::JSONB ELSE jsonb_build_object('name', n.file_name, 'mime', n.mime_type) END;
END;
$$;

-- Прежняя команда своей версии: первая правка общего копирует только его (той же версии) вместе с вложениями.
CREATE OR REPLACE FUNCTION platform_private.quick_replies_own_write(p_organization_id UUID, p_owner UUID, p_request_id UUID, p_command JSONB, p_blob UUID)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  n platform_private.quick_reply_own_items; k platform_private.kb_nodes; prior platform_private.kb_requests;
  v_title TEXT := btrim(coalesce(p_command ->> 'title', '')); v_body TEXT := p_command ->> 'body';
  v_archive BOOLEAN := p_command ->> 'op' IS NOT DISTINCT FROM 'archive'; v_kind TEXT;
  fingerprint TEXT := md5('quick_replies_own:' || p_command::TEXT); result JSONB; texts BIGINT; total BIGINT;
BEGIN
  IF p_owner IS NULL THEN RAISE EXCEPTION 'quick_replies_forbidden' USING ERRCODE = '42501'; END IF;
  -- Тот же замок, что у команд общей папки: копия снимается не посреди чужой правки.
  PERFORM pg_advisory_xact_lock(hashtextextended('knowledge:' || p_organization_id::TEXT, 0));
  SELECT * INTO prior FROM platform_private.kb_requests r WHERE r.organization_id = p_organization_id AND r.request_id = p_request_id;
  IF FOUND THEN
    IF prior.actor_membership_id <> p_owner OR prior.fingerprint <> fingerprint THEN
      RAISE EXCEPTION 'quick_replies_request_conflict' USING ERRCODE = 'PT409';
    END IF;
    RETURN prior.receipt;
  END IF;
  IF NOT v_archive AND (length(v_title) NOT BETWEEN 1 AND 240 OR v_title ~ '[\x00-\x1F\x7F]') THEN
    RAISE EXCEPTION 'quick_replies_invalid_title' USING ERRCODE = '22023';
  END IF;
  INSERT INTO platform_private.quick_reply_own_sets(organization_id, membership_id) VALUES (p_organization_id, p_owner)
  ON CONFLICT DO NOTHING;

  IF p_command ? 'id' THEN
    SELECT * INTO n FROM platform_private.quick_reply_own_items o
    WHERE o.organization_id = p_organization_id AND o.membership_id = p_owner AND o.archived_at IS NULL
      AND (p_command ->> 'id')::UUID IN (o.id, o.origin_node_id)
    FOR UPDATE;
    IF NOT FOUND THEN
      SELECT * INTO k FROM platform_private.quick_reply_shared_node(p_organization_id, (p_command ->> 'id')::UUID);
      IF k.id IS NULL OR EXISTS (SELECT 1 FROM platform_private.quick_reply_own_items o
          WHERE o.organization_id = p_organization_id AND o.membership_id = p_owner AND o.origin_node_id = k.id) THEN
        RAISE EXCEPTION 'quick_replies_not_found' USING ERRCODE = 'P0002';
      END IF;
      -- «Убрать» нетронутый общий — пометка без файлов; правка копирует его вместе с файлами и их кодами ссылок.
      INSERT INTO platform_private.quick_reply_own_items(organization_id, membership_id, origin_node_id, kind, title, body, version, blob_id,
        archived_at, hide_only)
      VALUES (p_organization_id, p_owner, k.id, CASE WHEN k.kind = 'page' THEN 'text' ELSE 'pdf' END, k.title, k.body, k.version,
        CASE WHEN k.kind = 'file' THEN k.blob_id END, CASE WHEN v_archive THEN now() END, v_archive)
      RETURNING * INTO n;
      INSERT INTO platform_private.quick_reply_attachments(organization_id, own_item_id, position, blob_id, file_name, mime_type, link_token)
      SELECT p_organization_id, n.id, t.position, t.blob_id, t.file_name, t.mime_type, t.link_token
      FROM platform_private.quick_reply_attachments t
      WHERE t.organization_id = p_organization_id AND t.node_id = k.id AND NOT v_archive;
    END IF;
    IF n.version IS DISTINCT FROM (p_command ->> 'expectedVersion')::INTEGER THEN
      RAISE EXCEPTION 'quick_replies_version_conflict' USING ERRCODE = 'PT409';
    END IF;
    v_kind := n.kind;
  ELSE
    v_kind := CASE WHEN p_blob IS NULL THEN 'text' ELSE 'pdf' END;
  END IF;
  IF p_blob IS NOT NULL AND v_kind <> 'pdf' THEN RAISE EXCEPTION 'quick_replies_not_found' USING ERRCODE = 'P0002'; END IF;
  IF NOT v_archive THEN
    IF v_kind = 'pdf' AND v_body IS NOT NULL THEN RAISE EXCEPTION 'quick_replies_invalid' USING ERRCODE = '22023'; END IF;
    IF v_kind = 'text' AND (v_body IS NULL OR btrim(v_body) = '' OR length(v_body) > 3000) THEN
      RAISE EXCEPTION 'quick_replies_invalid_body' USING ERRCODE = '22023';
    END IF;
  END IF;

  IF v_archive THEN
    UPDATE platform_private.quick_reply_own_items o SET archived_at = now(), version = o.version + 1, updated_at = now()
    WHERE o.id = n.id RETURNING * INTO n;
  ELSIF n.id IS NOT NULL THEN
    UPDATE platform_private.quick_reply_own_items o SET title = v_title, body = coalesce(v_body, ''),
      blob_id = coalesce(p_blob, o.blob_id), version = o.version + 1, updated_at = now()
    WHERE o.id = n.id RETURNING * INTO n;
  ELSE
    -- Не больше, чем показывают читатели: 100 текстов в «/», 200 ответов на экране (как у общей, 461).
    SELECT count(*) FILTER (WHERE i.kind = 'text' AND btrim(i.body) <> ''), count(*) INTO texts, total
    FROM platform_private.quick_reply_items(p_organization_id, p_owner) i;
    IF total >= 200 OR (v_kind = 'text' AND texts >= 100) THEN
      RAISE EXCEPTION 'quick_replies_limit' USING ERRCODE = '54000';
    END IF;
    INSERT INTO platform_private.quick_reply_own_items(organization_id, membership_id, kind, title, body, blob_id)
    VALUES (p_organization_id, p_owner, v_kind, v_title, coalesce(v_body, ''), p_blob) RETURNING * INTO n;
  END IF;

  result := jsonb_build_object('id', n.id, 'version', n.version);
  INSERT INTO platform_private.kb_requests(organization_id, request_id, actor_membership_id, fingerprint, receipt)
  VALUES (p_organization_id, p_request_id, p_owner, fingerprint, result);
  RETURN result;
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. Пакеты: чтение, сохранение, «Убрать» и «Вернуть общий», файл по коду ссылки.
-- ---------------------------------------------------------------------------
-- Чтение ничего не пишет («Смотреть как»). Ссылка — только у файла больше предела вложения и тому, кто отправляет или правит.
CREATE FUNCTION platform.quick_reply_packages_v1(p_organization_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE a RECORD; owner UUID; can_edit BOOLEAN; can_send BOOLEAN;
BEGIN
  SELECT x.membership_id INTO a FROM platform.current_actor_authority() x
  WHERE p_organization_id IS NOT NULL AND x.organization_id = p_organization_id AND x.membership_id IS NOT NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'quick_replies_forbidden' USING ERRCODE = '42501'; END IF;
  can_edit := platform_private.staff_has_permission(p_organization_id, a.membership_id, 'lead.sales.workflow.manage');
  can_send := platform_private.staff_has_permission(p_organization_id, a.membership_id, 'communication.manual.send');
  IF NOT (can_edit OR can_send OR platform_private.staff_has_permission(p_organization_id, a.membership_id, 'communication.read.full')) THEN
    RAISE EXCEPTION 'quick_replies_forbidden' USING ERRCODE = '42501';
  END IF;
  owner := platform_private.quick_replies_owner(p_organization_id, a.membership_id);
  RETURN jsonb_build_object(
    'canEdit', can_edit,
    'canEditShared', can_edit AND owner IS NULL,
    'packages', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', p.id, 'source', p.source, 'title', p.title, 'body', p.body, 'version', p.version,
        'files', coalesce((
          SELECT jsonb_agg(jsonb_build_object('id', f.id, 'name', f.file_name, 'mime', f.mime_type, 'byteSize', b.byte_size,
            'sendable', s.sendable, 'link', CASE WHEN s.sendable AND b.byte_size > platform_private.quick_reply_pdf_max_bytes()
              AND (can_edit OR can_send) THEN f.link_token END) ORDER BY f.position, f.id)
          FROM platform_private.quick_reply_package_files(p_organization_id, p.id) f
          JOIN platform_private.kb_blobs b ON b.id = f.blob_id AND b.organization_id = p_organization_id
          -- Без кода ссылки (прежний PDF) отправить можно только вложением.
          CROSS JOIN LATERAL (SELECT b.state = 'ready' AND b.scan_status = 'clean' AND b.byte_size <= CASE WHEN f.link_token IS NULL
            THEN platform_private.quick_reply_pdf_max_bytes() ELSE platform_private.quick_reply_file_max_bytes() END AS sendable) s
        ), '[]'::JSONB)) ORDER BY p.title, p.id)
      FROM (
        SELECT i.id, i.title, i.body, i.version,
          CASE WHEN i.origin_id = i.id THEN 'shared'
            WHEN EXISTS (SELECT 1 FROM platform_private.quick_reply_shared_node(p_organization_id, i.origin_id)) THEN 'changed'
            ELSE 'own' END AS source
        FROM platform_private.quick_reply_items(p_organization_id, owner) i
        ORDER BY i.title, i.id LIMIT 200
      ) p
    ), '[]'::JSONB),
    'hidden', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', h.id, 'title', h.title, 'version', h.version) ORDER BY h.title, h.id)
      FROM (
        -- Изменённая копия называется по-своему и возвращается, даже если общего уже нет; пометка — только при живом общем.
        SELECT o.id, CASE WHEN o.hide_only THEN k.title ELSE o.title END AS title, o.version
        FROM platform_private.quick_reply_own_items o
        LEFT JOIN LATERAL platform_private.quick_reply_shared_node(p_organization_id, o.origin_node_id) k ON TRUE
        WHERE o.organization_id = p_organization_id AND o.membership_id = owner AND o.archived_at IS NOT NULL
          AND o.origin_node_id IS NOT NULL AND (NOT o.hide_only OR k.id IS NOT NULL)
        ORDER BY 2, o.id LIMIT 200
      ) h
    ), '[]'::JSONB));
END;
$$;

-- Сервер приложения: новый пакет или правка. Администратор пишет общий, продажи — только свой (правка общего копирует его).
-- Файлы — по порядку: {"id"} прежнего или {"blobId", "name", "mime"} только что проверенного. Повтор requestId отвечает тем же.
CREATE FUNCTION platform.quick_reply_package_save_v1(p_organization_id UUID, p_membership_id UUID, p_request_id UUID, p_command JSONB)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  owner UUID; folder UUID; prior platform_private.kb_requests; n platform_private.kb_nodes; o platform_private.quick_reply_own_items;
  v_id UUID; v_title TEXT; v_body TEXT; v_source UUID; v_node UUID; v_item UUID; v_files JSONB;
  fingerprint TEXT; result JSONB;
BEGIN
  PERFORM platform_private.require_p2g_service();
  IF NOT platform_private.staff_has_permission(p_organization_id, p_membership_id, 'lead.sales.workflow.manage') THEN
    RAISE EXCEPTION 'quick_replies_forbidden' USING ERRCODE = '42501';
  END IF;
  -- Строгая запись: неизвестные и кривые поля не принимаются.
  IF p_request_id IS NULL OR jsonb_typeof(p_command) IS DISTINCT FROM 'object' OR octet_length(p_command::TEXT) > 65536 THEN
    RAISE EXCEPTION 'quick_replies_invalid' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_command) AS k(key)
      WHERE k.key <> ALL (ARRAY['id', 'expectedVersion', 'title', 'body', 'files']))
    OR jsonb_typeof(p_command -> 'title') IS DISTINCT FROM 'string' OR jsonb_typeof(p_command -> 'body') IS DISTINCT FROM 'string'
    OR jsonb_typeof(p_command -> 'files') IS DISTINCT FROM 'array' OR (p_command ? 'id') IS DISTINCT FROM (p_command ? 'expectedVersion')
    OR (p_command ? 'id' AND (jsonb_typeof(p_command -> 'id') IS DISTINCT FROM 'string'
      OR jsonb_typeof(p_command -> 'expectedVersion') IS DISTINCT FROM 'number')) THEN
    RAISE EXCEPTION 'quick_replies_invalid' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_command -> 'files') > platform_private.quick_reply_package_max_files() THEN
    RAISE EXCEPTION 'quick_replies_limit' USING ERRCODE = '54000';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_command -> 'files') AS e(entry)
    WHERE NOT CASE WHEN jsonb_typeof(e.entry) <> 'object' THEN FALSE ELSE coalesce(
      (jsonb_typeof(e.entry -> 'id') = 'string' AND e.entry - 'id' = '{}'::JSONB)
      OR (jsonb_typeof(e.entry -> 'blobId') = 'string' AND jsonb_typeof(e.entry -> 'name') = 'string'
        AND jsonb_typeof(e.entry -> 'mime') = 'string' AND e.entry - ARRAY['blobId', 'name', 'mime'] = '{}'::JSONB), FALSE) END) THEN
    RAISE EXCEPTION 'quick_replies_invalid' USING ERRCODE = '22023';
  END IF;
  IF (SELECT count(e.entry ->> 'id') <> count(DISTINCT (e.entry ->> 'id')::UUID)
      FROM jsonb_array_elements(p_command -> 'files') AS e(entry)) THEN
    RAISE EXCEPTION 'quick_replies_invalid' USING ERRCODE = '22023';
  END IF;
  v_title := btrim(p_command ->> 'title');
  IF length(v_title) NOT BETWEEN 1 AND 240 OR v_title ~ '[\x00-\x1F\x7F]' THEN
    RAISE EXCEPTION 'quick_replies_invalid_title' USING ERRCODE = '22023';
  END IF;
  v_body := p_command ->> 'body';
  IF length(v_body) > 3000 THEN RAISE EXCEPTION 'quick_replies_invalid_body' USING ERRCODE = '22023'; END IF;
  IF v_body !~ '[^[:space:]]' THEN v_body := ''; END IF;
  IF v_body = '' AND jsonb_array_length(p_command -> 'files') = 0 THEN
    RAISE EXCEPTION 'quick_replies_empty_package' USING ERRCODE = '22023';
  END IF;
  v_id := (p_command ->> 'id')::UUID;

  -- Тот же замок, что у команд «Базы знаний».
  PERFORM pg_advisory_xact_lock(hashtextextended('knowledge:' || p_organization_id::TEXT, 0));
  fingerprint := md5('quick_reply_package:' || p_command::TEXT);
  SELECT * INTO prior FROM platform_private.kb_requests r WHERE r.organization_id = p_organization_id AND r.request_id = p_request_id;
  IF FOUND THEN
    IF prior.actor_membership_id <> p_membership_id OR prior.fingerprint <> fingerprint THEN
      RAISE EXCEPTION 'quick_replies_request_conflict' USING ERRCODE = 'PT409';
    END IF;
    RETURN prior.receipt;
  END IF;

  owner := platform_private.quick_replies_owner(p_organization_id, p_membership_id);
  IF owner IS NULL THEN
    folder := platform_private.quick_replies_folder(p_organization_id);
    IF folder IS NULL THEN RAISE EXCEPTION 'quick_replies_folder_missing' USING ERRCODE = '55000'; END IF;
  END IF;
  -- Что правится: своя строка o или живой общий пакет n (у продаж — тот, с которого сейчас снимается копия).
  IF v_id IS NOT NULL THEN
    IF owner IS NOT NULL THEN
      SELECT * INTO o FROM platform_private.quick_reply_own_items x
      WHERE x.organization_id = p_organization_id AND x.membership_id = owner AND x.id = v_id AND x.archived_at IS NULL;
    END IF;
    IF o.id IS NULL THEN
      SELECT * INTO n FROM platform_private.quick_reply_shared_node(p_organization_id, v_id);
      IF n.id IS NULL THEN RAISE EXCEPTION 'quick_replies_not_found' USING ERRCODE = 'P0002'; END IF;
      -- Своя копия уже есть или пакет убран: страница, с которой пришла правка, устарела.
      IF owner IS NOT NULL AND EXISTS (SELECT 1 FROM platform_private.quick_reply_own_items x
          WHERE x.organization_id = p_organization_id AND x.membership_id = owner AND x.origin_node_id = n.id) THEN
        RAISE EXCEPTION 'quick_replies_version_conflict' USING ERRCODE = 'PT409';
      END IF;
    END IF;
    IF coalesce(o.version, n.version) IS DISTINCT FROM (p_command ->> 'expectedVersion')::INTEGER THEN
      RAISE EXCEPTION 'quick_replies_version_conflict' USING ERRCODE = 'PT409';
    END IF;
    v_source := coalesce(o.id, n.id);
  END IF;

  -- Прежние файлы (с их кодами ссылок) берутся из того, что правится; новые — только загруженные этим сотрудником и проверенные.
  SELECT coalesce(jsonb_agg(jsonb_build_object('ord', e.ord, 'keptId', e.entry ->> 'id',
      'blobId', coalesce(f.blob_id, (e.entry ->> 'blobId')::UUID), 'name', coalesce(f.file_name, e.entry ->> 'name'),
      'mime', coalesce(f.mime_type, e.entry ->> 'mime'), 'linkToken', f.link_token) ORDER BY e.ord), '[]'::JSONB)
    INTO v_files
  FROM jsonb_array_elements(p_command -> 'files') WITH ORDINALITY AS e(entry, ord)
  LEFT JOIN platform_private.quick_reply_package_files(p_organization_id, v_source) f ON f.id = (e.entry ->> 'id')::UUID;
  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(v_files) AS f("keptId" UUID, "blobId" UUID)
      WHERE f."keptId" IS NOT NULL AND f."blobId" IS NULL) THEN
    RAISE EXCEPTION 'quick_replies_invalid_file' USING ERRCODE = '22023';
  END IF;
  -- Иначе сохранением пакета можно было бы достать любой проверенный файл организации, например из закрытой страницы.
  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(v_files) AS f("keptId" UUID, "blobId" UUID)
      WHERE f."keptId" IS NULL AND NOT EXISTS (SELECT 1 FROM platform_private.quick_reply_uploads u
        WHERE u.organization_id = p_organization_id AND u.membership_id = p_membership_id AND u.blob_id = f."blobId")) THEN
    RAISE EXCEPTION 'quick_replies_blob_forbidden' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(v_files) AS f("keptId" UUID, "blobId" UUID)
      WHERE f."keptId" IS NULL AND NOT EXISTS (SELECT 1 FROM platform_private.kb_blobs b
        WHERE b.id = f."blobId" AND b.organization_id = p_organization_id AND b.area = 'internal' AND b.state = 'ready'
          AND b.scan_status = 'clean' AND b.byte_size <= platform_private.quick_reply_file_max_bytes())) THEN
    RAISE EXCEPTION 'quick_replies_blob_not_ready' USING ERRCODE = 'PT409';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(v_files) AS f(name TEXT, mime TEXT)
      WHERE NOT platform_private.quick_reply_file_name_ok(f.name, f.mime))
    OR (SELECT count(*) <> count(DISTINCT lower(f.name)) FROM jsonb_to_recordset(v_files) AS f(name TEXT)) THEN
    RAISE EXCEPTION 'quick_replies_invalid_file' USING ERRCODE = '22023';
  END IF;
  IF (SELECT coalesce(sum(b.byte_size), 0) FROM jsonb_to_recordset(v_files) AS f("blobId" UUID)
      JOIN platform_private.kb_blobs b ON b.id = f."blobId") > platform_private.quick_reply_package_max_bytes() THEN
    RAISE EXCEPTION 'quick_replies_limit' USING ERRCODE = '54000';
  END IF;

  IF owner IS NULL THEN
    IF v_id IS NULL THEN
      PERFORM platform_private.quick_replies_assert_room(p_organization_id, folder, FALSE);
      INSERT INTO platform_private.kb_nodes(organization_id, area, parent_id, kind, title, body, updated_by)
      VALUES (p_organization_id, 'internal', folder, 'page', v_title, v_body, p_membership_id) RETURNING * INTO n;
    ELSIF n.kind = 'page' THEN
      UPDATE platform_private.kb_nodes k SET title = v_title, body = v_body, version = k.version + 1, updated_at = now(),
        updated_by = p_membership_id WHERE k.id = n.id RETURNING * INTO n;
    ELSE
      -- Прежний PDF становится страницей с вложением: файловый узел уходит в архив, копии сотрудников идут за пакетом.
      UPDATE platform_private.kb_nodes k SET archived_at = now(), archive_batch = p_request_id, version = k.version + 1,
        updated_at = now(), updated_by = p_membership_id WHERE k.id = v_source;
      INSERT INTO platform_private.kb_nodes(organization_id, area, parent_id, kind, title, body, updated_by)
      VALUES (p_organization_id, 'internal', folder, 'page', v_title, v_body, p_membership_id) RETURNING * INTO n;
      UPDATE platform_private.quick_reply_own_items x SET origin_node_id = n.id
      WHERE x.organization_id = p_organization_id AND x.origin_node_id = v_source;
    END IF;
    v_node := n.id;
  ELSIF o.id IS NOT NULL THEN
    UPDATE platform_private.quick_reply_own_items x SET title = v_title, body = v_body, kind = 'text', blob_id = NULL,
      version = x.version + 1, updated_at = now() WHERE x.id = o.id RETURNING * INTO o;
    v_item := o.id;
  ELSE
    -- Копия общего заменяет его, поэтому предел проверяется только для нового пакета.
    IF v_id IS NULL AND (SELECT count(*) FROM platform_private.quick_reply_items(p_organization_id, owner)) >= 200 THEN
      RAISE EXCEPTION 'quick_replies_limit' USING ERRCODE = '54000';
    END IF;
    INSERT INTO platform_private.quick_reply_own_sets(organization_id, membership_id) VALUES (p_organization_id, owner)
    ON CONFLICT DO NOTHING;
    INSERT INTO platform_private.quick_reply_own_items(organization_id, membership_id, origin_node_id, kind, title, body, version)
    VALUES (p_organization_id, owner, n.id, 'text', v_title, v_body, coalesce(n.version + 1, 1)) RETURNING * INTO o;
    v_item := o.id;
  END IF;

  -- Убранные вложения удаляются, оставленные меняют только место; копия несёт код источника, новый файл получает новый.
  DELETE FROM platform_private.quick_reply_attachments t
  WHERE t.organization_id = p_organization_id AND (t.node_id = v_node OR t.own_item_id = v_item)
    AND NOT EXISTS (SELECT 1 FROM jsonb_to_recordset(v_files) AS f("keptId" UUID) WHERE f."keptId" = t.id);
  UPDATE platform_private.quick_reply_attachments t SET position = f.ord
  FROM jsonb_to_recordset(v_files) AS f(ord INTEGER, "keptId" UUID)
  WHERE t.id = f."keptId" AND t.organization_id = p_organization_id AND (t.node_id = v_node OR t.own_item_id = v_item);
  INSERT INTO platform_private.quick_reply_attachments(organization_id, node_id, own_item_id, position, blob_id, file_name, mime_type,
    link_token)
  SELECT p_organization_id, v_node, v_item, f.ord, f."blobId", f.name, f.mime, coalesce(f."linkToken", replace(gen_random_uuid()::TEXT, '-', ''))
  FROM jsonb_to_recordset(v_files) AS f(ord INTEGER, "keptId" UUID, "blobId" UUID, name TEXT, mime TEXT, "linkToken" TEXT)
  WHERE NOT EXISTS (SELECT 1 FROM platform_private.quick_reply_attachments t
    WHERE t.id = f."keptId" AND (t.node_id = v_node OR t.own_item_id = v_item));

  result := jsonb_build_object('id', coalesce(v_node, v_item), 'version', CASE WHEN owner IS NULL THEN n.version ELSE o.version END);
  INSERT INTO platform_private.kb_requests(organization_id, request_id, actor_membership_id, fingerprint, receipt)
  VALUES (p_organization_id, p_request_id, p_membership_id, fingerprint, result);
  RETURN result;
END;
$$;

-- «Убрать»: администратор архивирует общий, продажи — только у себя. «Вернуть»: убранная изменённая копия возвращается, а
-- пометка «скрыт» и живая копия («Вернуть общий») удаляются, и виден общий.
CREATE FUNCTION platform.quick_reply_package_command_v1(p_organization_id UUID, p_request_id UUID, p_command JSONB)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor UUID; owner UUID; op TEXT; v_id UUID; fingerprint TEXT; result JSONB;
  prior platform_private.kb_requests; n platform_private.kb_nodes; o platform_private.quick_reply_own_items;
BEGIN
  actor := platform_private.quick_replies_editor(p_organization_id);
  IF p_request_id IS NULL OR jsonb_typeof(p_command) IS DISTINCT FROM 'object' OR octet_length(p_command::TEXT) > 1024 THEN
    RAISE EXCEPTION 'quick_replies_invalid' USING ERRCODE = '22023';
  END IF;
  op := p_command ->> 'op';
  IF op IS NULL OR op NOT IN ('remove', 'restore') OR jsonb_typeof(p_command -> 'id') IS DISTINCT FROM 'string'
    OR jsonb_typeof(p_command -> 'expectedVersion') IS DISTINCT FROM 'number'
    OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_command) AS k(key) WHERE k.key <> ALL (ARRAY['op', 'id', 'expectedVersion'])) THEN
    RAISE EXCEPTION 'quick_replies_invalid' USING ERRCODE = '22023';
  END IF;
  v_id := (p_command ->> 'id')::UUID;
  PERFORM pg_advisory_xact_lock(hashtextextended('knowledge:' || p_organization_id::TEXT, 0));
  fingerprint := md5('quick_reply_package_command:' || p_command::TEXT);
  SELECT * INTO prior FROM platform_private.kb_requests r WHERE r.organization_id = p_organization_id AND r.request_id = p_request_id;
  IF FOUND THEN
    IF prior.actor_membership_id <> actor OR prior.fingerprint <> fingerprint THEN
      RAISE EXCEPTION 'quick_replies_request_conflict' USING ERRCODE = 'PT409';
    END IF;
    RETURN prior.receipt;
  END IF;
  owner := platform_private.quick_replies_owner(p_organization_id, actor);

  IF op = 'restore' THEN
    IF owner IS NULL THEN RAISE EXCEPTION 'quick_replies_forbidden' USING ERRCODE = '42501'; END IF;
    SELECT * INTO o FROM platform_private.quick_reply_own_items x
    WHERE x.organization_id = p_organization_id AND x.membership_id = owner AND x.id = v_id;
    -- По устаревшей странице (повтор из другой вкладки, потерянный ответ) «Вернуть» не должно удалить уже возвращённую копию.
    IF o.id IS NOT NULL AND o.version IS DISTINCT FROM (p_command ->> 'expectedVersion')::INTEGER THEN
      RAISE EXCEPTION 'quick_replies_version_conflict' USING ERRCODE = 'PT409';
    END IF;
    IF o.archived_at IS NOT NULL AND NOT o.hide_only AND o.origin_node_id IS NOT NULL THEN
      UPDATE platform_private.quick_reply_own_items x SET archived_at = NULL, version = x.version + 1, updated_at = now()
      WHERE x.id = o.id RETURNING * INTO o;
      result := jsonb_build_object('id', o.id, 'version', o.version);
    ELSE
      -- Удаляется только строка живого общего: свой пакет без общего этим не теряется.
      SELECT * INTO n FROM platform_private.quick_reply_shared_node(p_organization_id, o.origin_node_id);
      IF n.id IS NULL THEN RAISE EXCEPTION 'quick_replies_not_found' USING ERRCODE = 'P0002'; END IF;
      DELETE FROM platform_private.quick_reply_own_items x WHERE x.id = o.id;
      result := jsonb_build_object('id', n.id, 'version', n.version);
    END IF;
  ELSE
    IF owner IS NOT NULL THEN
      SELECT * INTO o FROM platform_private.quick_reply_own_items x
      WHERE x.organization_id = p_organization_id AND x.membership_id = owner AND x.id = v_id AND x.archived_at IS NULL;
    END IF;
    IF o.id IS NULL THEN
      SELECT * INTO n FROM platform_private.quick_reply_shared_node(p_organization_id, v_id);
      IF n.id IS NULL THEN RAISE EXCEPTION 'quick_replies_not_found' USING ERRCODE = 'P0002'; END IF;
      IF owner IS NOT NULL AND EXISTS (SELECT 1 FROM platform_private.quick_reply_own_items x
          WHERE x.organization_id = p_organization_id AND x.membership_id = owner AND x.origin_node_id = n.id) THEN
        RAISE EXCEPTION 'quick_replies_version_conflict' USING ERRCODE = 'PT409';
      END IF;
    END IF;
    IF coalesce(o.version, n.version) IS DISTINCT FROM (p_command ->> 'expectedVersion')::INTEGER THEN
      RAISE EXCEPTION 'quick_replies_version_conflict' USING ERRCODE = 'PT409';
    END IF;
    IF o.id IS NOT NULL THEN
      UPDATE platform_private.quick_reply_own_items x SET archived_at = now(), version = x.version + 1, updated_at = now()
      WHERE x.id = o.id RETURNING * INTO o;
      result := jsonb_build_object('id', o.id, 'version', o.version);
    ELSIF owner IS NULL THEN
      UPDATE platform_private.kb_nodes k SET archived_at = now(), archive_batch = p_request_id, version = k.version + 1,
        updated_at = now(), updated_by = actor WHERE k.id = n.id RETURNING * INTO n;
      result := jsonb_build_object('id', n.id, 'version', n.version);
    ELSE
      -- Общий не меняется: у этого сотрудника появляется пометка «скрыт» с тем же origin, без файлов.
      INSERT INTO platform_private.quick_reply_own_sets(organization_id, membership_id) VALUES (p_organization_id, owner)
      ON CONFLICT DO NOTHING;
      INSERT INTO platform_private.quick_reply_own_items(organization_id, membership_id, origin_node_id, kind, title, body, blob_id,
        version, archived_at, hide_only)
      VALUES (p_organization_id, owner, n.id, CASE WHEN n.kind = 'page' THEN 'text' ELSE 'pdf' END, n.title, n.body,
        CASE WHEN n.kind = 'file' THEN n.blob_id END, n.version + 1, now(), TRUE)
      RETURNING * INTO o;
      result := jsonb_build_object('id', o.id, 'version', o.version);
    END IF;
  END IF;
  INSERT INTO platform_private.kb_requests(organization_id, request_id, actor_membership_id, fingerprint, receipt)
  VALUES (p_organization_id, p_request_id, actor, fingerprint, result);
  RETURN result;
END;
$$;

-- Сервер приложения, открывающий ссылку клиента: файл с этим кодом в живом пакете — не убранном общем или не убранной своей
-- строке работающего сотрудника, общий раньше своего. Называется только SHA-256 кода (сам код в журналы базы не попадает).
-- Неизвестный, убранный и непроверенный — NULL, без ошибки.
CREATE FUNCTION platform.quick_reply_link_target_v1(p_code_sha256 TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE t platform_private.quick_reply_attachments; b platform_private.kb_blobs;
BEGIN
  PERFORM platform_private.require_p2g_service();
  IF p_code_sha256 IS NULL OR p_code_sha256 !~ '^[0-9a-f]{64}$' THEN RETURN NULL; END IF;
  SELECT x.* INTO t FROM platform_private.quick_reply_attachments x
  WHERE encode(sha256(decode(x.link_token, 'escape')), 'hex') = p_code_sha256
    AND (EXISTS (SELECT 1 FROM platform_private.kb_nodes k
        WHERE k.id = x.node_id AND k.organization_id = x.organization_id AND k.area = 'internal' AND k.kind = 'page'
          AND k.parent_id = platform_private.quick_replies_folder(x.organization_id) AND k.archived_at IS NULL AND k.deleted_at IS NULL)
      OR EXISTS (SELECT 1 FROM platform_private.quick_reply_own_items o
        CROSS JOIN LATERAL platform_private.staff_membership_identity(o.organization_id, o.membership_id) i
        WHERE o.id = x.own_item_id AND o.organization_id = x.organization_id AND o.archived_at IS NULL))
    AND EXISTS (SELECT 1 FROM platform_private.kb_blobs y WHERE y.id = x.blob_id AND y.organization_id = x.organization_id
      AND y.area = 'internal' AND y.state = 'ready' AND y.scan_status = 'clean')
  ORDER BY x.node_id IS NULL, x.created_at, x.id
  LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO b FROM platform_private.kb_blobs x WHERE x.id = t.blob_id;
  RETURN jsonb_build_object('organizationId', t.organization_id, 'blobId', b.id, 'fileName', t.file_name, 'mime', t.mime_type,
    'byteSize', b.byte_size, 'blob', to_jsonb(b) || jsonb_build_object('parts', (
      SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.part_index), '[]'::JSONB)
      FROM platform_private.kb_blob_parts x WHERE x.blob_id = b.id)));
END;
$$;

-- Копия для Wazzup: те же четыре типа; сама отправка вложением по-прежнему до 10 МБ.
UPDATE storage.buckets SET file_size_limit = 30000000,
  allowed_mime_types = ARRAY['application/pdf', 'image/jpeg', 'image/png', 'video/mp4']
WHERE id = 'platform-quick-reply-outbound';

REVOKE ALL ON FUNCTION platform_private.quick_reply_file_max_bytes(), platform_private.quick_reply_package_max_bytes(),
  platform_private.quick_reply_package_max_files(), platform_private.quick_reply_file_name_ok(TEXT, TEXT),
  platform_private.quick_reply_pdf_name(TEXT), platform_private.quick_reply_shared_node(UUID, UUID),
  platform_private.quick_reply_package_files(UUID, UUID), platform_private.quick_reply_sendable_file(UUID, UUID, UUID)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
REVOKE ALL ON FUNCTION platform.quick_reply_packages_v1(UUID), platform.quick_reply_package_save_v1(UUID, UUID, UUID, JSONB),
  platform.quick_reply_package_command_v1(UUID, UUID, JSONB), platform.quick_reply_link_target_v1(TEXT)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION platform.quick_reply_packages_v1(UUID), platform.quick_reply_package_command_v1(UUID, UUID, JSONB)
  TO authenticated;
GRANT EXECUTE ON FUNCTION platform.quick_reply_package_save_v1(UUID, UUID, UUID, JSONB), platform.quick_reply_link_target_v1(TEXT)
  TO service_role;

COMMIT;
