import type { AiAgentKey, AiAgentListItem, AiAgentsListResult } from "@/lib/ai-agents/contract";
import { aiAgentHref, dayTimeRu, formatUsdCents, pluralRu, successShare } from "@/lib/v3/ai-agents-view";

import { hubGlyph, type HubGlyph } from "./hub-model";
import { hubByPlace, hubShortTitle } from "./hub-start";

/**
 * Модель страницы «Работа агентов за 7 дней» (`/ai-agents?view=week`, решение Айвара 29.11.2026: числа недели ушли со старта
 * хаба на свою страницу): три итога и строка на каждого агента роли, который работал. Ничего нового не читает — те же `stats`
 * списка, что отдаёт сервер (`readAiAgents`, правило роли — `agent-access.ts`). Чистые функции, без React.
 */
export type HubWeekTotal = Readonly<{ label: string; value: string }>;
export type HubWeekRow = Readonly<{
  key: AiAgentKey;
  title: string;
  glyph: HubGlyph;
  /** Вся строка ведёт на «Обзор» агента: там те же 7 дней по дням. */
  href: string;
  /** «17 запусков». */
  runs: string;
  /** «2 с ошибкой» или «без ошибок». */
  errors: string;
  /** «4,12 $». */
  spend: string;
  /** «Последний запуск сегодня, 13:10». */
  last: string;
}>;
export type HubWeek = Readonly<{
  /** Запусков, без ошибок, расход — по агентам роли; запусков за 7 дней не было — null, страница так и говорит. */
  totals: readonly HubWeekTotal[] | null;
  /** Агенты, которые работали за 7 дней, в постоянном порядке старта. */
  rows: readonly HubWeekRow[];
  /** Агенты роли без запусков за 7 дней — одной строкой: один — полным именем, несколько — коротко («Европа, ОАЭ, Турция»). */
  quiet: string | null;
}>;

/** Ошибок не больше, чем запусков: оба числа — за одни 7 дней (`ai_agents_list_v1`), иначе итог и строки разошлись бы. */
const failedOf = (agent: AiAgentListItem) => Math.max(0, Math.min(agent.stats.failed7d, agent.stats.runs7d));

export function hubWeek(list: AiAgentsListResult): HubWeek {
  const sum = (pick: (agent: AiAgentListItem) => number) => list.agents.reduce((total, agent) => total + pick(agent), 0);
  const runs = sum((agent) => Math.max(0, agent.stats.runs7d));
  const worked = list.agents.filter((agent) => agent.stats.runs7d > 0).sort(hubByPlace);
  const idle = list.agents.filter((agent) => agent.stats.runs7d <= 0).sort(hubByPlace);
  return {
    totals: runs > 0 ? [
      { label: "Запусков", value: String(runs) },
      { label: "Без ошибок", value: `${successShare({ runs7d: runs, failed7d: sum(failedOf) }) ?? 0}%` },
      { label: "Расход", value: formatUsdCents(sum((agent) => agent.stats.costCents7d)) },
    ] : null,
    rows: worked.map((agent): HubWeekRow => {
      const { runs7d, costCents7d, lastRunAt } = agent.stats;
      const failed = failedOf(agent);
      return {
        key: agent.key,
        title: agent.title,
        glyph: hubGlyph(agent),
        href: aiAgentHref(agent.key, { tab: "overview" }),
        runs: `${runs7d} ${pluralRu(runs7d, ["запуск", "запуска", "запусков"])}`,
        errors: failed > 0 ? `${failed} с ошибкой` : "без ошибок",
        spend: formatUsdCents(costCents7d),
        last: lastRunAt ? `Последний запуск ${dayTimeRu(lastRunAt, list.now)}` : "Ещё не запускался",
      };
    }),
    quiet: idle.length === 0 ? null : idle.length === 1 ? idle[0].title : idle.map(hubShortTitle).join(", "),
  };
}
