import "server-only";

import { createHash } from "node:crypto";

import { effectiveAiAgentInstructions } from "../../../content/ai-agents/index.ts";
import { AI_AGENT_RUNTIME_RPC, isAiAgentKey, isAiAgentModelId, type AiAgentKey, type AiAgentModelId } from "../../ai-agents/contract.ts";
import type { AnthropicClient } from "./anthropic.ts";
import { computeAiAgentConfigHash, resolveAiAgentsMcpUrl } from "./config-hash.ts";
import { callRpc, isRecord, numberOr, stringOrNull, type AiAgentsRuntimeDeps, type ServiceClient } from "./deps.ts";
import { readAnthropicApiKey } from "./env.ts";
import { claimAiAgentSyncLock, releaseAiAgentSyncLock, runAiAgentSync } from "./sync.ts";

/*
 * Автосинхронизация ИИ-агентов с Claude (03.12.2026): шаг сервисного прогона `maintenance.ts` (раз в 5 минут) вместо ручной
 * кнопки «Синхронизировать с Claude». Инструкции живут в Git и меняются выпуском, настройки — в CRM; отпечаток того, что
 * ушло бы в Claude (`computeAiAgentConfigHash`), сравнивается с отпечатком, который синхронизация записала в БД.
 *
 * Правила:
 *  - только включённые агенты с правилами; выключенных не трогаем;
 *  - один раз на изменение: удачная синхронизация записывает отпечаток, и агент больше не «должен»;
 *  - замок строки агента в БД (миграция 386) общий с ручной кнопкой: занятый агент пропускается до следующего прохода;
 *  - неудача ставит паузу на эту попытку (настройка + ключ Claude): 10 мин, 30 мин, 1 ч, 3 ч, дальше раз в 6 ч. Новая
 *    настройка или новый ключ — новая попытка без паузы;
 *  - Claude отклонил ключ (401/403) — остальных агентов в этом проходе не пробуем: ключ у всех один;
 *  - без миграции 386 (PGRST202) автосинхронизации нет вовсе: без общего замка она не синхронизирует.
 */

/** Пауза после n-й подряд неудачи одной попытки, секунды. */
const RETRY_STEPS_SECONDS = [10 * 60, 30 * 60, 60 * 60, 3 * 60 * 60, 6 * 60 * 60] as const;

export function autoSyncRetryAfterSeconds(failures: number): number {
  const index = Math.min(Math.max(1, Math.floor(failures)), RETRY_STEPS_SECONDS.length) - 1;
  return RETRY_STEPS_SECONDS[index];
}

const sha256Hex = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");

/** Хеш попытки: отпечаток настройки + отпечаток ключа Claude. В БД уходит только он, ни ключа, ни хеша ключа там нет. */
export function autoSyncAttemptHash(configHash: string, apiKey: string): string {
  return sha256Hex(`${configHash}:${sha256Hex(apiKey)}`);
}

export type AiAgentSyncState = Readonly<{
  key: AiAgentKey;
  title: string;
  model: AiAgentModelId;
  enabled: boolean;
  instructionsOverride: string | null;
  scheduleCron: string | null;
  scheduleTz: string;
  schedulePromptOverride: string | null;
  syncStatus: "never" | "pending" | "ok" | "error";
  syncError: string | null;
  configHash: string | null;
  locked: boolean;
  autoSync: Readonly<{ attemptHash: string | null; failures: number; nextAt: string | null }>;
}>;

const SYNC_STATUSES = new Set(["never", "pending", "ok", "error"]);

/** Ответ `ai_agent_runtime_sync_states_v1`; строки, которые не разобрать, пропускаются. */
export function parseAiAgentSyncStates(data: unknown): readonly AiAgentSyncState[] {
  const rows = isRecord(data) && Array.isArray(data.agents) ? data.agents : [];
  const states: AiAgentSyncState[] = [];
  for (const row of rows) {
    if (!isRecord(row) || !isAiAgentKey(row.key) || !isAiAgentModelId(row.model)) continue;
    const title = stringOrNull(row.title);
    const status = typeof row.syncStatus === "string" && SYNC_STATUSES.has(row.syncStatus) ? row.syncStatus as AiAgentSyncState["syncStatus"] : null;
    if (!title || !status) continue;
    const auto = isRecord(row.autoSync) ? row.autoSync : {};
    states.push({
      key: row.key,
      title,
      model: row.model,
      enabled: row.enabled === true,
      instructionsOverride: stringOrNull(row.instructionsOverride),
      scheduleCron: stringOrNull(row.scheduleCron),
      scheduleTz: stringOrNull(row.scheduleTz) ?? "Asia/Bishkek",
      schedulePromptOverride: stringOrNull(row.schedulePromptOverride),
      syncStatus: status,
      syncError: stringOrNull(row.syncError),
      configHash: stringOrNull(row.configHash),
      locked: row.locked === true,
      autoSync: { attemptHash: stringOrNull(auto.attemptHash), failures: Math.max(0, Math.floor(numberOr(auto.failures, 0))), nextAt: stringOrNull(auto.nextAt) },
    });
  }
  return states;
}

/** Отпечаток настройки агента сейчас (то, что ушло бы в Claude); не посчитать — null. */
export function currentAiAgentConfigHash(state: AiAgentSyncState, mcpUrl: string): string | null {
  try {
    return computeAiAgentConfigHash({
      key: state.key, title: state.title, model: state.model, instructionsOverride: state.instructionsOverride,
      scheduleCron: state.scheduleCron, scheduleTz: state.scheduleTz, schedulePromptOverride: state.schedulePromptOverride,
      enabled: state.enabled, mcpUrl,
    });
  } catch {
    return null;
  }
}

const isMissing = (code: string): boolean => code === "PGRST202" || code === "42883";

/** Прочитать состояния синхронизации всех агентов: `missing` — миграции 386 нет. */
export async function readAiAgentSyncStates(client: ServiceClient, organizationId: string):
Promise<Readonly<{ status: "ok"; states: readonly AiAgentSyncState[] }> | Readonly<{ status: "missing" | "failed" }>> {
  const outcome = await callRpc(client, AI_AGENT_RUNTIME_RPC.syncStates, { p_organization_id: organizationId });
  if (!outcome.ok) return { status: isMissing(outcome.code) ? "missing" : "failed" };
  return { status: "ok", states: parseAiAgentSyncStates(outcome.data) };
}

export type AiAgentsAutoSyncSummary = Readonly<{
  /** `unavailable` — нет миграции 386 или адреса MCP; `failed` — не прочитались состояния. */
  status: "ok" | "unavailable" | "failed";
  reason: string | null;
  /** Агентов, которым нужна синхронизация (до паузы и замка). */
  due: number;
  synced: number;
  failed: number;
  /** Ждут конца паузы после неудачи. */
  backoff: number;
  /** Синхронизацию уже ведёт другой (ручная кнопка). */
  busy: number;
  /** Включён, но правил нет: синхронизировать нечего. */
  noInstructions: number;
  /** Claude отклонил ключ: остальных в этом проходе не пробовали. */
  authStopped: boolean;
  requestFailed: number;
}>;

/**
 * Один проход автосинхронизации. Не бросает. `shouldStop` — бюджет времени прохода: новые синхронизации после него не начинаются.
 */
export async function runAiAgentsAutoSync(args: Readonly<{
  client: ServiceClient;
  anthropic: AnthropicClient;
  deps: AiAgentsRuntimeDeps;
  organizationId: string;
  shouldStop: () => boolean;
}>): Promise<AiAgentsAutoSyncSummary> {
  const { client, anthropic, deps, organizationId, shouldStop } = args;
  const counts = { due: 0, synced: 0, failed: 0, backoff: 0, busy: 0, noInstructions: 0, requestFailed: 0 };
  let authStopped = false;
  const summary = (status: AiAgentsAutoSyncSummary["status"], reason: string | null): AiAgentsAutoSyncSummary =>
    ({ status, reason, ...counts, authStopped });

  const env = deps.env();
  const apiKey = readAnthropicApiKey(env);
  if (!apiKey) return summary("unavailable", "api_key_missing");
  let mcpUrl: string;
  try {
    mcpUrl = resolveAiAgentsMcpUrl(env);
  } catch {
    return summary("unavailable", "mcp_url_invalid");
  }
  const read = await readAiAgentSyncStates(client, organizationId);
  if (read.status !== "ok") return read.status === "missing" ? summary("unavailable", "migration_missing") : summary("failed", "states_unreadable");

  const nowMs = deps.now();
  for (const state of read.states) {
    if (!state.enabled) continue;
    const configHash = currentAiAgentConfigHash(state, mcpUrl);
    if (!configHash) continue;
    if (state.syncStatus === "ok" && state.configHash === configHash) continue;
    if (!effectiveAiAgentInstructions(state.key, state.instructionsOverride).trim()) {
      counts.noInstructions += 1;
      continue;
    }
    counts.due += 1;
    const attemptHash = autoSyncAttemptHash(configHash, apiKey);
    const nextAt = state.autoSync.nextAt ? Date.parse(state.autoSync.nextAt) : NaN;
    // Пауза видна уже в прочитанном: без лишнего вызова базы (замок проверит ещё раз).
    if (state.autoSync.attemptHash === attemptHash && Number.isFinite(nextAt) && nextAt > nowMs) {
      counts.backoff += 1;
      continue;
    }
    if (state.locked) {
      counts.busy += 1;
      continue;
    }
    if (authStopped || shouldStop()) continue;

    // Неудача записывается уже при взятии замка (пауза по числу прежних неудач этой попытки): процесс, убитый посреди
    // синхронизации, оставит паузу, а не повтор каждые 10 минут.
    const prior = state.autoSync.attemptHash === attemptHash ? state.autoSync.failures : 0;
    const lock = await claimAiAgentSyncLock(client, organizationId, state.key, {
      configHash, attemptHash, pauseSeconds: autoSyncRetryAfterSeconds(prior + 1),
    });
    if (lock.status === "unsupported") return summary("unavailable", "migration_missing");
    if (lock.status === "failed") {
      counts.requestFailed += 1;
      continue;
    }
    if (lock.status === "busy") {
      counts.busy += 1;
      continue;
    }
    if (lock.status === "skipped") {
      if (lock.reason === "backoff") counts.backoff += 1;
      else counts.due -= 1; // отправил кто-то другой или агента выключили между чтением и замком
      continue;
    }

    let ok = false;
    // Бросить синхронизация не должна; если бросит — та же пауза, что у неудачи.
    let retryAfterSeconds = autoSyncRetryAfterSeconds(lock.failures + 1);
    try {
      const outcome = await runAiAgentSync(
        { organizationId, actorMembershipId: null, trigger: "auto" }, { key: state.key }, deps, anthropic, mcpUrl, client,
      );
      ok = outcome.result.ok;
      if (ok) {
        counts.synced += 1;
        retryAfterSeconds = 0;
      } else {
        counts.failed += 1;
        const failures = lock.failures + 1;
        const keyRejected = outcome.httpStatus === 401 || outcome.httpStatus === 403;
        if (keyRejected) authStopped = true;
        deps.log({
          op: "auto_sync", status: "error", agent: state.key,
          code: outcome.result.ok ? null : outcome.result.code, http: outcome.httpStatus,
          reason: keyRejected ? "claude_key_rejected" : "sync_failed", failures, retry_in_s: retryAfterSeconds,
        });
      }
    } finally {
      await releaseAiAgentSyncLock(client, organizationId, state.key, lock.token, { attemptHash, ok, retryAfterSeconds });
    }
  }
  return summary("ok", null);
}
