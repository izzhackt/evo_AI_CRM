-- 474: комментарий «Китай» под постом или рилсом Instagram заводит карточку (владелец 26.12.2026: «Делай карточки»).
-- Такой комментарий клиента идёт тем же путём, что и Direct: чат «ig:<имя>», клиент, лид «Instagram Direct», при
-- выключенной раздаче он ждёт в «Неразобранном». Все остальные комментарии и ответы на них по-прежнему ничего не создают.
-- Комментарии, уже записанные как instagram_comment, заново не разбираются.

DO $a474_guard$
BEGIN
  IF to_regprocedure('platform_private.wazzup_instagram_comment_keyword(text)') IS NOT NULL THEN
    RAISE EXCEPTION 'a474_already_applied';
  END IF;
  IF to_regprocedure('platform.wazzup_instagram_bind_v1(uuid,uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'a474_prerequisite_missing';
  END IF;
END
$a474_guard$;

-- Слово «Китай» целиком, регистр не важен: «китайский» и «Китая» не считаются.
CREATE FUNCTION platform_private.wazzup_instagram_comment_keyword(p_text TEXT)
RETURNS BOOLEAN LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT COALESCE(lower(p_text) ~ '(^|[^[:alpha:]])китай($|[^[:alpha:]])', FALSE)
$$;
REVOKE ALL ON FUNCTION platform_private.wazzup_instagram_comment_keyword(TEXT)
  FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin, evo_ai_agent;

-- Подстановка в живое определение: ровно одно совпадение, иначе откат всей миграции (приём 472).
CREATE FUNCTION pg_temp.a474_replace(p_old TEXT, p_new TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE body TEXT; matches INTEGER;
BEGIN
  body := pg_get_functiondef('platform_private.wazzup_project_core(uuid,uuid,uuid,uuid,boolean)'::REGPROCEDURE);
  matches := (length(body) - length(replace(body, p_old, ''))) / length(p_old);
  IF matches IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'a474_replace_drift: expected 1, found %', matches USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(body, p_old, p_new);
END $$;

SELECT pg_temp.a474_replace(
  $old$IF v_instagram AND COALESCE(jsonb_typeof(el -> 'instPost'), 'null') <> 'null' THEN$old$,
  $new$IF v_instagram AND COALESCE(jsonb_typeof(el -> 'instPost'), 'null') <> 'null'
    AND NOT (COALESCE(el -> 'isEcho' = 'false'::JSONB, FALSE)
      AND platform_private.wazzup_instagram_comment_keyword(el ->> 'text')) THEN$new$);

-- В чате и в «Неразобранном» видно, что это комментарий, а не личное сообщение.
SELECT pg_temp.a474_replace(
  $old$v_body := platform_private.wazzup_instagram_body(v_content);$old$,
  $new$v_body := platform_private.wazzup_instagram_body(v_content);
    IF COALESCE(jsonb_typeof(el -> 'instPost'), 'null') <> 'null' AND NOT COALESCE((el ->> 'isEcho')::BOOLEAN, FALSE) THEN
      v_body := 'Комментарий под постом: ' || v_body;
    END IF;$new$);
