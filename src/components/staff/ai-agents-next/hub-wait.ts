import { DIRECTION_LABELS } from "@/components/staff/profile/admissions-view";
import type { AiAgentKey, AiAgentListItem, AiAgentsListResult } from "@/lib/ai-agents/contract";
import { aiAgentHref } from "@/lib/v3/ai-agents-view";

/**
 * «Ждут решения» хаба: куда ведёт ссылка и сколько в этой очереди. Чистые функции, без React. Общей очереди черновиков нет —
 * у каждого агента своя: ссылка открывает «На одобрение» того, у кого их больше всего, а остальное названо на самой вкладке.
 */
export type HubWaiting = Readonly<{
  /** Ждут решения у всех агентов роли. */
  total: number;
  /** «На одобрение» агента, у которого их больше всего. */
  href: string;
  /** Этот агент и сколько их у него: число `total` иначе обманывало бы (ссылка открывает не все). Агент роли один — `null`. */
  agent: Readonly<{ title: string; short: string; count: number }> | null;
}>;

/** Агент роли с ждущими черновиками, кроме открытого, — строка «Ещё N у других агентов» на «На одобрение» (как на `main`). */
export type HubElsewhere = Readonly<{ key: AiAgentKey; title: string; count: number }>;

/** «Продажи (Closer)» → «Продажи», «Директор / Аналитик» → «Директор», куратор — его направление. */
export function hubShortTitle(agent: Pick<AiAgentListItem, "groupKey" | "direction" | "title">): string {
  if (agent.groupKey === "curators" && agent.direction) return DIRECTION_LABELS[agent.direction];
  return agent.title.split(/\s+[(/]/u)[0] || agent.title;
}

/** У кого больше ждут решения — выше; дальше порядок каталога. */
export const byAttention = (a: AiAgentListItem, b: AiAgentListItem) => b.stats.draftsPending - a.stats.draftsPending || a.sortOrder - b.sortOrder;

export function hubWaiting(list: AiAgentsListResult): HubWaiting | null {
  const top = [...list.agents].sort(byAttention)[0];
  if (list.summary.draftsPending <= 0 || !top) return null;
  return {
    total: list.summary.draftsPending,
    href: aiAgentHref(top.key, { tab: "drafts" }),
    agent: list.agents.length > 1 ? { title: top.title, short: hubShortTitle(top), count: top.stats.draftsPending } : null,
  };
}

export function waitingElsewhere(list: AiAgentsListResult, key: AiAgentKey): readonly HubElsewhere[] {
  return list.agents
    .filter((agent) => agent.key !== key && agent.stats.draftsPending > 0)
    .sort(byAttention)
    .map((agent) => ({ key: agent.key, title: agent.title, count: agent.stats.draftsPending }));
}
