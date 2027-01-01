import "server-only";

import type { ActivePlatformActor } from "../platform-auth.ts";
import { aiAgentPreviewKeys } from "../server/ai-agents/agent-access.ts";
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
import { AI_AGENT_BRAIN_RPC, parseAiAgentBrain, type AiAgentBrain } from "../ai-agents/brain.ts";
import { AI_AGENT_AUTOPILOT_RPC, parseAutopilotView, type AutopilotView } from "../ai-agents/autopilot.ts";
import { AI_AGENTS_POWER_RPC, parseAiAgentsPower, type AiAgentsPower } from "../ai-agents/power.ts";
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

/** Авторежим куратора: режим, сделанное за сутки, что ждёт человека и что он сделал бы сейчас. */
export function readAiAgentAutopilot(actor: ActivePlatformActor, key: AiAgentKey): Promise<AiAgentsRead<AutopilotView>> {
  const preview = aiAgentPreviewKeys(actor);
  if (preview && !preview.includes(key)) return Promise.resolve({ status: "denied" });
  return read(AI_AGENT_AUTOPILOT_RPC.view, { p_organization_id: actor.organizationId, p_agent_key: key }, (value) => {
    const view = parseAutopilotView(value);
    if (!view) throw new Error("ai_agent_autopilot_shape");
    return view;
  });
}

/** Выключены ли все агенты (496). Не прочиталось (нет миграции или права) — `null`: экран про это ничего не говорит. */
export async function readAiAgentsPower(actor: ActivePlatformActor): Promise<AiAgentsPower | null> {
  const result = await read(AI_AGENTS_POWER_RPC.get, { p_organization_id: actor.organizationId }, parseAiAgentsPower);
  return result.status === "available" ? result.data : null;
}

/**
 * Хаб: агенты сотрудника — их отбирает база (правило владельца 27.11.2026: каждый видит только своих). Просмотр роли база видит
 * администратором, поэтому там лишних убирает приложение (`aiAgentPreviewKeys`), и сводка за 7 дней пересчитана по оставшимся.
 */
export async function readAiAgents(actor: ActivePlatformActor): Promise<AiAgentsRead<AiAgentsListResult>> {
  const list = await read(AI_AGENT_STAFF_RPC.list, { p_organization_id: actor.organizationId }, parseAiAgentsList);
  const preview = aiAgentPreviewKeys(actor);
  return preview && list.status === "available" ? { status: "available", data: aiAgentsListOnly(list.data, preview) } : list;
}

/** Страница агента; чужой агент — `denied`: отказ базы, а в просмотре роли — приложения. */
export async function readAiAgent(actor: ActivePlatformActor, key: AiAgentKey): Promise<AiAgentsRead<AiAgentDetail>> {
  const preview = aiAgentPreviewKeys(actor);
  if (preview && !preview.includes(key)) return { status: "denied" };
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

/** Папка «Мозга агента» («Настройки», только администратор), пустая строка — сам ряд папок. Право и охват решает база (493); папки нет — `missing`. */
export function readAiAgentBrain(actor: ActivePlatformActor, key: AiAgentKey, folder: string): Promise<AiAgentsRead<AiAgentBrain>> {
  return read(AI_AGENT_BRAIN_RPC.read, { p_organization_id: actor.organizationId, p_agent_key: key, p_folder: folder }, parseAiAgentBrain);
}

/** Что хаб показывает сверх списка агентов: чем занят работающий агент. */
export type AiAgentsHubNow = Readonly<{
  /** Агент, чей последний запуск ещё идёт: повод этого запуска и когда он начат. */
  running: Readonly<Partial<Record<AiAgentKey, Readonly<{ triggerKind: AiAgentTriggerKind; startedAt: string }>>>>;
}>;

/**
 * Дочитывает хаб по списку агентов (`readAiAgents`): одно чтение последнего запуска у агента, который сейчас работает.
 * Черновики хаб не дочитывает: «N ждут решения» говорит число словами, без инициалов адресатов (решение владельца 07.12.2026).
 * В списке уже только агенты сотрудника. Сбой любого чтения не роняет хаб: строка агента говорит то, что знает список.
 */
export async function readAiAgentsHubNow(
  actor: ActivePlatformActor,
  list: AiAgentsListResult,
): Promise<AiAgentsHubNow> {
  const runningKeys = list.agents
    .filter((agent) => agent.stats.runsRunning > 0 && agent.stats.lastRunStatus !== null && aiAgentRunIsActive(agent.stats.lastRunStatus))
    .map((agent) => agent.key);
  const runs = await Promise.all(runningKeys.map((key) => readAiAgentRuns(actor, key, { limit: 1 })));
  const running: Partial<Record<AiAgentKey, Readonly<{ triggerKind: AiAgentTriggerKind; startedAt: string }>>> = {};
  runningKeys.forEach((key, index) => {
    const answer = runs[index];
    const run = answer.status === "available" ? answer.data.runs[0] : undefined;
    if (run && run.agentKey === key && aiAgentRunIsActive(run.status)) running[key] = { triggerKind: run.triggerKind, startedAt: run.startedAt };
  });
  return { running };
}
