-- 468_platform_ai_agent_claude: помощник в чате WhatsApp отвечает на Claude Haiku 5.5.
-- Владелец 26.12.2026: «там поставим haiku 5.5 claude api».
--
-- Ответ клиенту и быстрые шаги (поисковый запрос, проверки, память, обогащение документов) могут идти в модели
-- `claude-*`; чтение сканов, арбитр и эмбеддинги остаются Gemini. Настройки переводятся на claude-haiku-5-5, цена
-- записана. Согласие администратора сбрасывается: у текстов появляется новый получатель (Anthropic), и без нового
-- «да» ИИ-вызовы помощника отклоняются (PT412). Память и документы не удаляются.
-- Цена: запросы до 100K токенов, https://platform.claude.com/docs/en/about-claude/pricing (проверено 26.12.2026).
-- Forward-only: повтор - a468_already_applied. Набор supabase/tests/platform_ai_agent_claude.sql.

BEGIN;

DO $a468_guard$
BEGIN
  IF EXISTS (SELECT 1 FROM platform_private.ai_prices p WHERE p.model = 'claude-haiku-5-5') THEN
    RAISE EXCEPTION 'a468_already_applied' USING ERRCODE = '55000';
  END IF;
END
$a468_guard$;

-- ---------------------------------------------------------------------------
-- 1. Названия моделей в таблицах. Зрение, арбитр и эмбеддинги - только Gemini.
-- ---------------------------------------------------------------------------
ALTER TABLE platform_private.ai_settings DROP CONSTRAINT ai_settings_models_check;
ALTER TABLE platform_private.ai_settings ADD CONSTRAINT ai_settings_models_check CHECK (
  answer_model ~ '^(gemini|claude)-[a-z0-9][a-z0-9.-]{0,70}$'
  AND fast_model ~ '^(gemini|claude)-[a-z0-9][a-z0-9.-]{0,70}$'
  AND vision_model ~ '^gemini-[a-z0-9][a-z0-9.-]{0,70}$' AND arbiter_model ~ '^gemini-[a-z0-9][a-z0-9.-]{0,70}$'
  AND arbiter_fallback_model ~ '^gemini-[a-z0-9][a-z0-9.-]{0,70}$'
  AND embedding_model ~ '^gemini-[a-z0-9][a-z0-9.-]{0,70}$'
  AND concat_ws(' ', answer_model, fast_model, vision_model, arbiter_model, arbiter_fallback_model,
    embedding_model) NOT LIKE '%latest%');
ALTER TABLE platform_private.ai_settings ALTER COLUMN answer_model SET DEFAULT 'claude-haiku-5-5';
ALTER TABLE platform_private.ai_settings ALTER COLUMN fast_model SET DEFAULT 'claude-haiku-5-5';

ALTER TABLE platform_private.ai_prices DROP CONSTRAINT ai_prices_model_check;
ALTER TABLE platform_private.ai_prices ADD CONSTRAINT ai_prices_model_check
  CHECK (model ~ '^(gemini|claude)-[a-z0-9][a-z0-9.-]{0,70}$');
ALTER TABLE platform_private.ai_golden_examples DROP CONSTRAINT ai_golden_examples_answer_model_check;
ALTER TABLE platform_private.ai_golden_examples ADD CONSTRAINT ai_golden_examples_answer_model_check
  CHECK (answer_model ~ '^(gemini|claude)-[a-z0-9][a-z0-9.-]{0,70}$');
ALTER TABLE platform_private.ai_client_memory DROP CONSTRAINT ai_client_memory_model_check;
ALTER TABLE platform_private.ai_client_memory ADD CONSTRAINT ai_client_memory_model_check
  CHECK (model ~ '^(gemini|claude)-[a-z0-9][a-z0-9.-]{0,70}$');
ALTER TABLE platform_private.ai_autosend_log DROP CONSTRAINT ai_autosend_log_model_check;
ALTER TABLE platform_private.ai_autosend_log ADD CONSTRAINT ai_autosend_log_model_check
  CHECK (model ~ '^(gemini|claude)-[a-z0-9][a-z0-9.-]{0,70}$');

-- ---------------------------------------------------------------------------
-- 2. Функции: определение из базы, замена ровно одного вхождения (приём 456 / 459).
-- ---------------------------------------------------------------------------
DO $a468_functions$
DECLARE v_edit RECORD; v_definition TEXT;
BEGIN
  FOR v_edit IN SELECT * FROM (VALUES
    ('platform.ai_agent_settings_save_v1(uuid,bigint,jsonb,uuid)',
      $f$(p_patch ->> v_key) !~ '^gemini-[a-z0-9][a-z0-9.-]{0,70}$'$f$,
      $t$(p_patch ->> v_key) !~ CASE WHEN v_key IN ('answerModel', 'fastModel')
        THEN '^(gemini|claude)-[a-z0-9][a-z0-9.-]{0,70}$' ELSE '^gemini-[a-z0-9][a-z0-9.-]{0,70}$' END$t$),
    ('platform_ai_agent.answer_finish_v1(uuid,text,text,jsonb,text,numeric,jsonb,text)',
      $f$p_model !~ '^gemini-[a-z0-9][a-z0-9.-]{0,70}$'$f$,
      $t$p_model !~ '^(gemini|claude)-[a-z0-9][a-z0-9.-]{0,70}$'$t$),
    ('platform_ai_agent.usage_record_v1(uuid,uuid,text,text,bigint,bigint,bigint,bigint,boolean,boolean,uuid,uuid)',
      $f$p_model !~ '^gemini-[a-z0-9][a-z0-9.-]{0,70}$'$f$,
      $t$p_model !~ '^(gemini|claude)-[a-z0-9][a-z0-9.-]{0,70}$'$t$),
    ('platform_ai_agent.memory_put_v1(uuid,text,bigint,text,text,uuid,integer,uuid,text)',
      $f$p_model !~ '^gemini-[a-z0-9][a-z0-9.-]{0,70}$'$f$,
      $t$p_model !~ '^(gemini|claude)-[a-z0-9][a-z0-9.-]{0,70}$'$t$),
    ('platform_ai_agent.autosend_commit_v1(uuid,text,text,text,text,bigint[],text,jsonb,text)',
      $f$p_model !~ '^gemini-[a-z0-9][a-z0-9.-]{0,70}$'$f$,
      $t$p_model !~ '^(gemini|claude)-[a-z0-9][a-z0-9.-]{0,70}$'$t$),
    ('platform.ai_agent_consent_record_v1(uuid,text,text,uuid)',
      $f$записано согласие на передачу текстов в Gemini$f$,
      $t$записано согласие на передачу текстов провайдерам ИИ (Claude и Gemini)$t$),
    ('platform.ai_agent_consent_record_v1(uuid,text,text,uuid)',
      $f$согласие на передачу текстов в Gemini отозвано$f$,
      $t$согласие на передачу текстов провайдерам ИИ отозвано$t$),
    -- Подписи причин автоответчика: коды остаются, слова - без названия поставщика.
    ('platform_private.ai_autosend_reason_ru(text)',
      $f$'Нет согласия на передачу текстов в Gemini'$f$, $t$'Нет согласия на передачу текстов провайдерам ИИ'$t$),
    ('platform_private.ai_autosend_reason_ru(text)', $f$'Ошибка Gemini'$f$, $t$'Ошибка ИИ-модели'$t$),
    ('platform_private.ai_autosend_reason_ru(text)', $f$'Gemini: оплата или доступ'$f$, $t$'ИИ-модель: оплата или доступ'$t$),
    ('platform_private.ai_autosend_reason_ru(text)', $f$'Gemini отклонил запрос'$f$, $t$'ИИ-модель отклонила запрос'$t$)
  ) AS edit(signature, old_text, new_text)
  LOOP
    v_definition := pg_catalog.pg_get_functiondef(v_edit.signature::regprocedure);
    IF (length(v_definition) - length(replace(v_definition, v_edit.old_text, ''))) / length(v_edit.old_text) <> 1 THEN
      RAISE EXCEPTION 'a468_definition_changed: %', v_edit.signature USING ERRCODE = '55000';
    END IF;
    EXECUTE replace(v_definition, v_edit.old_text, v_edit.new_text);
  END LOOP;
END
$a468_functions$;

-- ---------------------------------------------------------------------------
-- 3. Цена и настройки.
-- ---------------------------------------------------------------------------
INSERT INTO platform_private.ai_prices (model, kind, usd_per_million, effective_from, source_url, checked_at, note)
SELECT 'claude-haiku-5-5', p.kind, p.usd, DATE '2026-12-26',
  'https://platform.claude.com/docs/en/about-claude/pricing', DATE '2026-12-26', 'Запросы до 100K токенов'
FROM (VALUES ('input', 0.10), ('output', 0.50), ('cached', 0.01)) AS p(kind, usd);

UPDATE platform_private.ai_settings SET answer_model = 'claude-haiku-5-5', fast_model = 'claude-haiku-5-5',
  gemini_consent_at = NULL, gemini_consent_by = NULL, gemini_consent_text_version = NULL,
  version = version + 1, updated_at = statement_timestamp(), updated_by = NULL;

COMMIT;
