import "server-only";

import type { ActivePlatformActor } from "../platform-auth.ts";
import { aiAgentKeysFor } from "../server/ai-agents/agent-access.ts";
import { createSupabaseServerClient } from "../supabase/server.ts";
import {
  AI_AGENT_STAFF_RPC,
  type AiAgentDetail,
  type AiAgentDigestsListResult,
  type AiAgentDraftStatus,
  type AiAgentDraftsListResult,
  type AiAgentKey,
  type AiAgentRunGetResult,
  type AiAgentRunsListResult,
  type AiAgentsListResult,
  type AiAgentTriggerKind,
} from "../ai-agents/contract.ts";
import {
  aiAgentRunIsActive,
  aiAgentsListOnly,
  mapAiAgentsDbError,
  parseAiAgentDetail,
  parseAiAgentDigests,
  parseAiAgentDrafts,
  parseAiAgentRun,
  parseAiAgentRuns,
  parseAiAgentsList,
} from "./ai-agents-view.ts";

/**
 * Раздел «ИИ-агенты» (контракт §D.2): чтения прямо в RPC сотрудника
 * `platform.ai_agents_*_v1` от его имени (клиент вошедшего сотрудника, не
 * service). Права, видимость и счёт решает база; форма ответа проверяется
 * строго, кривой ответ — «данные недоступны», а не падение страницы.
 *
 *  - `not_ready` — функции нет в базе (миграция 317 ещё не применена): страница
 *    показывает «Раздел готовится», а не ошибку;
 *  - `denied` — база отказала сотруднику (42501);
 *  - `missing` — нет такого агента или запуска (P0002).
 */
export type AiAgentsRead<T> =
  | Readonly<{ status: "available"; data: T }>
  | Readonly<{ status: "not_ready" | "denied" | "missing" | "unavailable" }>;

async function read<T>(name: string, args: Record<string, unknown>, parse: (value: unknown) => T): Promise<AiAgentsRead<T>> {
  try {
    const client = await createSupabaseServerClient();
    const { data, error } = await client.schema("platform").rpc(name, args);
    if (error) {
      const code = mapAiAgentsDbError(error as { code?: string; message?: string });
      return code === "not_ready" ? { status: "not_ready" }
        : code === "forbidden" ? { status: "denied" }
          : code === "not_found" ? { status: "missing" }
            : { status: "unavailable" };
    }
    return { status: "available", data: parse(data) };
  } catch {
    return { status: "unavailable" };
  }
}

/**
 * Хаб: агенты роли сотрудника (`aiAgentKeysFor`, правило владельца 27.11.2026) — база отдаёт всех семь каждому с правом
 * `ai.agent.use`, а дальше сервера уходят только разрешённые; сводка за 7 дней пересчитана по ним же.
 */
export async function readAiAgents(actor: ActivePlatformActor): Promise<AiAgentsRead<AiAgentsListResult>> {
  const list = await read(AI_AGENT_STAFF_RPC.list, { p_organization_id: actor.organizationId }, parseAiAgentsList);
  return list.status === "available" ? { status: "available", data: aiAgentsListOnly(list.data, aiAgentKeysFor(actor)) } : list;
}

export function readAiAgent(actor: ActivePlatformActor, key: AiAgentKey): Promise<AiAgentsRead<AiAgentDetail>> {
  return read(AI_AGENT_STAFF_RPC.get, { p_organization_id: actor.organizationId, p_key: key }, parseAiAgentDetail);
}

export function readAiAgentRuns(
  actor: ActivePlatformActor,
  key: AiAgentKey,
  options: Readonly<{ limit: number; before?: string | null }>,
): Promise<AiAgentsRead<AiAgentRunsListResult>> {
  return read(AI_AGENT_STAFF_RPC.runsList, {
    p_organization_id: actor.organizationId, p_key: key, p_limit: options.limit, p_before: options.before ?? null,
  }, parseAiAgentRuns);
}

export function readAiAgentRun(actor: ActivePlatformActor, runId: string): Promise<AiAgentsRead<AiAgentRunGetResult>> {
  return read(AI_AGENT_STAFF_RPC.runGet, { p_organization_id: actor.organizationId, p_run_id: runId }, parseAiAgentRun);
}

export function readAiAgentDrafts(
  actor: ActivePlatformActor,
  options: Readonly<{ key: AiAgentKey | null; status: AiAgentDraftStatus | null; limit: number }>,
): Promise<AiAgentsRead<AiAgentDraftsListResult>> {
  return read(AI_AGENT_STAFF_RPC.draftsList, {
    p_organization_id: actor.organizationId, p_key: options.key, p_status: options.status, p_limit: options.limit,
  }, parseAiAgentDrafts);
}

export function readAiAgentDigests(
  actor: ActivePlatformActor,
  options: Readonly<{ key: AiAgentKey | null; limit: number }>,
): Promise<AiAgentsRead<AiAgentDigestsListResult>> {
  return read(AI_AGENT_STAFF_RPC.digestsList, {
    p_organization_id: actor.organizationId, p_key: options.key, p_limit: options.limit,
  }, parseAiAgentDigests);
}

/** Что хаб показывает сверх списка агентов: чем занят работающий агент и кому адресованы свежие черновики. */
export type AiAgentsHubNow = Readonly<{
  /** Агент, чей последний запуск ещё идёт: повод этого запуска и когда он начат. */
  running: Readonly<Partial<Record<AiAgentKey, Readonly<{ triggerKind: AiAgentTriggerKind; startedAt: string }>>>>;
  /** Адресаты самых свежих черновиков, ждущих решения у агентов роли (до трёх): только имена — для инициалов строки «Всех агентов». */
  waitingTargets: readonly string[];
}>;

const HUB_FACES = 3;

/**
 * Дочитывает хаб по списку агентов (`readAiAgents`): одно чтение последнего запуска у агента, который сейчас работает, и —
 * только когда нужны инициалы (`faces`, «Все агенты») — свежие ждущие черновики у агентов, где они есть. Старт и «Работа за 7
 * дней» инициалов не рисуют: черновики для них не читаются (до семи чтений на отрисовку и чужие инициалы в браузере зря).
 * Фильтр роли — свой, `aiAgentKeysFor(actor)`: читаются только агенты роли, как бы ни собран пришедший список. Сбой любого
 * чтения не роняет хаб: строка агента говорит то, что знает список, а строка «N ждут решения» остаётся без инициалов.
 */
export async function readAiAgentsHubNow(
  actor: ActivePlatformActor,
  list: AiAgentsListResult,
  options: Readonly<{ faces?: boolean }> = {},
): Promise<AiAgentsHubNow> {
  const allowed = new Set<AiAgentKey>(aiAgentKeysFor(actor));
  const own = list.agents.filter((agent) => allowed.has(agent.key));
  const runningKeys = own
    .filter((agent) => agent.stats.runsRunning > 0 && agent.stats.lastRunStatus !== null && aiAgentRunIsActive(agent.stats.lastRunStatus))
    .map((agent) => agent.key);
  const waitingKeys = options.faces ? own.filter((agent) => agent.stats.draftsPending > 0).map((agent) => agent.key) : [];
  const [runs, drafts] = await Promise.all([
    Promise.all(runningKeys.map((key) => readAiAgentRuns(actor, key, { limit: 1 }))),
    Promise.all(waitingKeys.map((key) => readAiAgentDrafts(actor, { key, status: "pending", limit: HUB_FACES }))),
  ]);
  const running: Partial<Record<AiAgentKey, Readonly<{ triggerKind: AiAgentTriggerKind; startedAt: string }>>> = {};
  runningKeys.forEach((key, index) => {
    const answer = runs[index];
    const run = answer.status === "available" ? answer.data.runs[0] : undefined;
    if (run && run.agentKey === key && aiAgentRunIsActive(run.status)) running[key] = { triggerKind: run.triggerKind, startedAt: run.startedAt };
  });
  const waitingTargets = drafts
    .flatMap((answer) => (answer.status === "available" ? answer.data.drafts : []))
    .filter((draft) => draft.status === "pending" && waitingKeys.includes(draft.agentKey) && draft.targetLabel?.trim())
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, HUB_FACES)
    .map((draft) => (draft.targetLabel ?? "").trim());
  return { running, waitingTargets };
}
