import "server-only";

import type { AiAgentKey } from "../../ai-agents/contract.ts";
import { aiAgentSyncErrorReason } from "../../v3/ai-agents-view.ts";
import { currentAiAgentConfigHash, readAiAgentSyncStates } from "./auto-sync.ts";
import { resolveAiAgentsMcpUrl } from "./config-hash.ts";
import { resolveDeps, type AiAgentsRuntimeDeps } from "./deps.ts";

/** Значок «Не синхронизирован» строки хаба: причина последней ошибки словами или null (изменения просто ещё не отправлены). */
export type AiAgentSyncBadge = Readonly<{ reason: string | null }>;
export type AiAgentSyncBadges = Readonly<Partial<Record<AiAgentKey, AiAgentSyncBadge>>>;

/**
 * Какие из агентов роли не синхронизированы с Claude (хаб «ИИ-агенты», 03.12.2026): включённый агент, у которого последняя
 * синхронизация упала или отпечаток настройки отличается от отправленного. Чтение сервисное (тексты правил нужны для
 * отпечатка), наружу уходят только ключи названных агентов и причина словами. Не бросает: не прочиталось — значков нет.
 */
export async function readAiAgentSyncBadges(
  organizationId: string,
  keys: readonly AiAgentKey[],
  overrides?: Partial<AiAgentsRuntimeDeps>,
): Promise<AiAgentSyncBadges> {
  if (keys.length === 0) return {};
  try {
    const deps = resolveDeps(overrides);
    const mcpUrl = resolveAiAgentsMcpUrl(deps.env());
    const read = await readAiAgentSyncStates(await deps.serviceClient(), organizationId);
    if (read.status !== "ok") return {};
    const wanted = new Set(keys);
    const badges: Partial<Record<AiAgentKey, AiAgentSyncBadge>> = {};
    for (const state of read.states) {
      if (!wanted.has(state.key) || !state.enabled) continue;
      if (state.syncStatus === "error") {
        badges[state.key] = { reason: aiAgentSyncErrorReason(state.syncError) };
        continue;
      }
      // Синхронизация оборвалась (pending без замка — процесс убит): изменения не отправлены.
      if (state.syncStatus === "pending" && !state.locked) {
        badges[state.key] = { reason: null };
        continue;
      }
      // Как на странице агента: сравниваем только с отпечатком удачной синхронизации; не посчитать — не гадаем.
      const current = state.syncStatus === "ok" && state.configHash ? currentAiAgentConfigHash(state, mcpUrl) : null;
      if (current && current !== state.configHash) badges[state.key] = { reason: null };
    }
    return badges;
  } catch {
    return {};
  }
}
