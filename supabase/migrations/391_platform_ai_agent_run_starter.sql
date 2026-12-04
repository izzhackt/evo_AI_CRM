-- 391: строка запуска ИИ-агента называет, кто дал поручение, постоянным id (`startedByMembershipId`), а не только именем.
--
-- Зачем. Экран решал «Вы» и свои действия над запуском («Открыть в чате», «Повторить», «Остановить» своего поручения), а
-- «Поручить» — какой разговор продолжить, по совпадению отображаемого имени (`startedByName` = имя сотрудника). Два сотрудника
-- с одним именем оба видели чужое поручение как своё. Сравнивать надо членство в организации, а его в ответе не было.
--
-- Что меняется. `platform_private.ai_agent_run_json` отдаёт ещё один ключ: `startedByMembershipId` — UUID членства того, кто
-- дал поручение, или null (расписание, заявка с сайта, WhatsApp). Остальные ключи и их значения те же. Функцию читают
-- `ai_agents_runs_list_v1`, `ai_agents_run_get_v1` и `ai_agent_runtime_run_get_v1`; их права не меняются: кто видел строку
-- запуска с именем, видит и id того же человека. Читатели веба и приложения терпимы к лишним ключам, поэтому выпущенный код
-- новый ключ просто не читает, а новый код без этой миграции получает null и «Вы» не показывает.
--
-- Тело заменяется целиком (CREATE OR REPLACE), но только если действующее тело ровно то, на которое написана миграция (md5
-- исходника из 317, как в 389): иначе миграция падает, а не затирает чужую правку. Повторное применение тоже падает.
-- Сигнатура, владелец, SECURITY DEFINER, search_path и права не меняются.

BEGIN;

DO $a391_anchor$
BEGIN
  IF to_regprocedure('platform_private.ai_agent_run_json(platform_private.ai_agent_runs)') IS NULL THEN
    RAISE EXCEPTION 'a391_missing';
  END IF;
  IF (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc AS p
      WHERE p.oid = 'platform_private.ai_agent_run_json(platform_private.ai_agent_runs)'::regprocedure)
      IS DISTINCT FROM 'd062cba0453fd404ebfcd605e0f9a6d1' THEN
    RAISE EXCEPTION 'a391_run_json_anchor_drift: the run row is not the definition 391 was written against';
  END IF;
END
$a391_anchor$;

CREATE OR REPLACE FUNCTION platform_private.ai_agent_run_json(r platform_private.ai_agent_runs)
RETURNS JSONB LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object('id', r.id, 'agentKey', r.agent_key, 'status', r.status, 'triggerKind', r.trigger_kind,
    'startedAt', r.started_at, 'endedAt', r.ended_at,
    'durationSeconds', CASE WHEN r.active_seconds IS NOT NULL THEN round(r.active_seconds)::INTEGER
      WHEN r.ended_at IS NOT NULL THEN round(extract(epoch FROM r.ended_at - r.started_at))::INTEGER END,
    'promptPreview', r.prompt_preview, 'summary', r.summary, 'errorCode', r.error_code,
    'errorMessage', r.error_message, 'model', r.model, 'agentVersion', r.agent_version,
    'sessionId', r.claude_session_id, 'inputTokens', r.input_tokens, 'outputTokens', r.output_tokens,
    'cacheReadTokens', r.cache_read_tokens, 'costCents', r.cost_cents, 'sendAuthority', r.send_authority,
    'startedByName', platform_private.ai_agent_member_name(r.organization_id, r.started_by_membership_id),
    'startedByMembershipId', r.started_by_membership_id,
    'actionsCount', (SELECT count(*) FROM platform_private.ai_agent_actions x WHERE x.run_id = r.id),
    'draftsCount', (SELECT count(*) FROM platform_private.ai_agent_drafts d WHERE d.run_id = r.id))
$$;

COMMIT;
