import { KNOWLEDGE_UUID } from "../knowledge-library-contract.ts";

/**
 * Отметка страницы «Базы знаний» для помощника в чате (миграция 533): кому можно пересказать текст и дошла ли до помощника последняя
 * правка. Правка страницы уходит к помощнику сама, нажимать ничего не нужно.
 */
export const ASSISTANT_AUDIENCES = ["client", "internal", "none"] as const;
export type AssistantAudience = (typeof ASSISTANT_AUDIENCES)[number];
export type AssistantSync = "off" | "ready" | "pending" | "stale";
export type AssistantPage = Readonly<{ nodeId: string; audience: AssistantAudience; sync: AssistantSync }>;

export const isAssistantAudience = (value: unknown): value is AssistantAudience =>
  (ASSISTANT_AUDIENCES as readonly unknown[]).includes(value);

/** Строка `ai_kb_page_json`; чужая форма — `null`. Лишние ключи пропускаются. */
export function parseAssistantPage(value: unknown): AssistantPage | null {
  if (typeof value !== "object" || value === null) return null;
  const { nodeId, audience, sync } = value as Record<string, unknown>;
  if (typeof nodeId !== "string" || !KNOWLEDGE_UUID.test(nodeId) || !isAssistantAudience(audience)
    || (sync !== "off" && sync !== "ready" && sync !== "pending" && sync !== "stale")) return null;
  return { nodeId, audience, sync };
}

export const ASSISTANT_AUDIENCE_LABEL: Readonly<Record<AssistantAudience, string>> = {
  client: "Можно говорить клиенту", internal: "Только сотрудникам", none: "Не использовать",
};
/** Пока на странице открыт вопрос «На уточнении», ни один поиск ИИ её не берёт (миграция knowledge_review_filter). */
export const ASSISTANT_UNDER_REVIEW_LABEL = "Пропускает эту страницу, пока вопрос не решён";
export const ASSISTANT_SYNC_LABEL: Readonly<Record<AssistantSync, string | null>> = {
  off: null, ready: "Помощник знает этот текст", pending: "Помощник читает новую версию", stale: "Новая версия ещё не дошла до помощника",
};
