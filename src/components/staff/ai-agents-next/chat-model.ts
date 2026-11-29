import type { AiAgentDraftRow, AiAgentKey, AiAgentsListResult } from "@/lib/ai-agents/contract";
import { aiAgentHref, type AiAgentConversationRow, type ChatBlock } from "@/lib/v3/ai-agents-view";

import type { NextAgentsHasDefault } from "./agent-defaults";
import { hubModel, type HubGlyph, type HubStatus } from "./hub-model";

/**
 * Модель полноэкранного чата агента (холст владельца «Чат C v2», 28.11.2026): переключатель агента, разговоры по дням и
 * черновики разговора в ленте. Чистые функции, без React; слова и состояния — из модели хаба и словарей раздела.
 */
export type ChatAgentOption = Readonly<{ key: AiAgentKey; title: string; glyph: HubGlyph; status: HubStatus | null; href: string }>;

/** Что чат получает от страницы сверх свойств агента: агенты роли для переключателя и черновики своих разговоров. */
export type NextChatData = Readonly<{ agents: readonly ChatAgentOption[]; drafts: readonly AiAgentDraftRow[] }>;

/**
 * Переключатель агента в чате: агенты роли (список уже отфильтрован `readAiAgents` правилом владельца 27.11.2026), у которых
 * есть правила, — в порядке каталога, со словом состояния, как строка хаба. Ссылка ведёт в чат агента.
 */
export function chatAgentOptions(
  list: AiAgentsListResult,
  input: Readonly<{ runtimeConfigured: boolean; preview: boolean; hasDefault: NextAgentsHasDefault }>,
): readonly ChatAgentOption[] {
  const { rows } = hubModel({ list, running: {}, ...input });
  const order = new Map(list.agents.map((agent) => [agent.key, agent.sortOrder]));
  return [...rows]
    .sort((a, b) => (order.get(a.key) ?? 0) - (order.get(b.key) ?? 0))
    .map((row) => ({ key: row.key, title: row.title, glyph: row.glyph, status: row.status, href: aiAgentHref(row.key) }));
}

export type ChatDayGroup = Readonly<{ label: "Сегодня" | "Вчера" | "Ранее"; rows: readonly AiAgentConversationRow[] }>;

const DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bishkek", year: "numeric", month: "2-digit", day: "2-digit" });

/** Номер дня по часам Бишкека (как «Сегодня» и «Вчера» во всём разделе); неразборчивое время — null. */
function dayIndex(iso: string): number | null {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return null;
  const [year, month, day] = DAY.format(new Date(time)).split("-").map(Number);
  return Date.UTC(year, month - 1, day) / 86_400_000;
}

/** «Сегодня», «Вчера», «Ранее» — по дню начала разговора; порядок строк внутри группы прежний (новые выше), пустых групп нет. */
export function conversationDayGroups(rows: readonly AiAgentConversationRow[], nowIso: string): readonly ChatDayGroup[] {
  const today = dayIndex(nowIso);
  const groups: Record<ChatDayGroup["label"], AiAgentConversationRow[]> = { Сегодня: [], Вчера: [], Ранее: [] };
  for (const row of rows) {
    const day = dayIndex(row.startedAt);
    const behind = today === null || day === null ? null : today - day;
    groups[behind !== null && behind <= 0 ? "Сегодня" : behind === 1 ? "Вчера" : "Ранее"].push(row);
  }
  return (["Сегодня", "Вчера", "Ранее"] as const).filter((label) => groups[label].length > 0).map((label) => ({ label, rows: groups[label] }));
}

/**
 * Черновики, которые чат показывает в ленте: только привязанные к разговорам сотрудника (и к разговору, открытому по ссылке),
 * старые выше. Список агента приходит последними 50 — черновик старее остаётся во вкладке «На одобрение».
 */
export function chatDraftsFor(
  listed: readonly AiAgentDraftRow[],
  opened: readonly AiAgentDraftRow[],
  runIds: ReadonlySet<string>,
): readonly AiAgentDraftRow[] {
  const byId = new Map<string, AiAgentDraftRow>();
  for (const draft of [...listed, ...opened]) if (draft.runId && runIds.has(draft.runId)) byId.set(draft.id, draft);
  return [...byId.values()].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
}

/** Ключ места в ленте для черновиков после последнего блока (ответа агента ещё нет). */
export const DRAFTS_AT_END = -1;

/**
 * Где в ленте стоят черновики разговора: после первого ответа агента, написанного не раньше черновика (ответ того хода, в
 * котором агент их готовил); черновик новее всех ответов — после последнего ответа, а пока ответа нет — в конце ленты.
 */
export function draftSlots(blocks: readonly ChatBlock[], drafts: readonly AiAgentDraftRow[]): ReadonlyMap<number, readonly AiAgentDraftRow[]> {
  const answers = blocks.flatMap((block, index) => (block.kind === "agent" ? [{ index, at: Date.parse(block.at) }] : []));
  const slots = new Map<number, AiAgentDraftRow[]>();
  for (const draft of drafts) {
    const created = Date.parse(draft.createdAt);
    const answer = answers.find((one) => Number.isFinite(one.at) && one.at >= created) ?? answers[answers.length - 1];
    const slot = answer ? answer.index : DRAFTS_AT_END;
    slots.set(slot, [...(slots.get(slot) ?? []), draft]);
  }
  return slots;
}
