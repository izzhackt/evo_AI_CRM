import { DIRECTION_LABELS } from "@/components/staff/profile/admissions-view";
import type { AiAgentKey, AiAgentListItem } from "@/lib/ai-agents/contract";
import { AI_AGENTS_HUB_HREF, aiAgentHref, aiAgentIsRunnable, aiAgentStateChip } from "@/lib/v3/ai-agents-view";

import { hubAgentUsable, hubGlyph, hubHasRules, hubModel, rowWords, type HubGlyph, type HubInput, type HubModel, type HubStatus } from "./hub-model";

/**
 * Модель старта хаба C «Старт как ChatGPT» (выбор владельца 29.11.2026): плитки агентов роли над полем поручения, строка
 * поля у выбранного агента и «N ждут решения». Чистые функции, без React; слова — из словарей раздела и модели строк хаба.
 */
export const HUB_ALL_HREF = `${AI_AGENTS_HUB_HREF}?view=all`;

/**
 * Плитка агента: кому поручить. Только агенты роли с правилами (список уже отфильтрован сервером). Порядок постоянный, как на
 * холсте: продажи, аналитика, кураторы (внутри — каталог); плитки не переезжают от числа ждущих решения.
 */
export type HubPick = Readonly<{
  key: AiAgentKey;
  title: string;
  /** Имя под плиткой на телефоне: «Продажи», «Директор», «Китай». */
  short: string;
  glyph: HubGlyph;
  /** Слово под плиткой — только когда оно что-то меняет: работает, ошибка, внимание, выключен, не готов. «Готово» — без слова. */
  status: HubStatus | null;
  /** Пишет клиентам сам: «Авто» в поле поручения. */
  auto: boolean;
  /** Строка поля: что с последним запуском или почему агент сейчас не берёт поручение; «Посмотреть» ведёт туда, где видно. */
  note: Readonly<{ words: string; href: string; target: string }> | null;
  /** Берёт поручение: ключ Claude задан, агент включён и синхронизирован; Директору — только администратор. */
  ready: boolean;
}>;

export type HubStart = Readonly<{
  picks: readonly HubPick[];
  /** «+» агентов без правил — только администратору вне просмотра роли (`href` у модели строк есть только у него). */
  rules: Readonly<{ label: string; count: number; href: string }> | null;
  waiting: HubModel["waiting"];
}>;

const GROUP_ORDER: Readonly<Record<string, number>> = { sales: 0, analytics: 1, curators: 2 };
const byPlace = (a: AiAgentListItem, b: AiAgentListItem) => (GROUP_ORDER[a.groupKey] ?? 3) - (GROUP_ORDER[b.groupKey] ?? 3) || a.sortOrder - b.sortOrder;

/** «Продажи (Closer)» → «Продажи», «Директор / Аналитик» → «Директор», куратор — его направление. */
function shortTitle(agent: AiAgentListItem): string {
  if (agent.groupKey === "curators" && agent.direction) return DIRECTION_LABELS[agent.direction];
  return agent.title.split(/\s+[(/]/u)[0] || agent.title;
}

/** Почему агент сейчас не берёт поручение: выключен, не синхронизирован; Директору — только администратор. */
function whyNot(agent: AiAgentListItem): string {
  if (!agent.enabled) return "Агент выключен";
  if (!aiAgentIsRunnable(agent.sync)) return aiAgentStateChip({ enabled: true, hasInstructions: true, syncStatus: agent.sync.status, needsSync: false }).label;
  return "Поручает только администратор";
}

function pickOf(agent: AiAgentListItem, input: HubInput): HubPick {
  const { list, running, runtimeConfigured } = input;
  const words = rowWords(agent, list.now, running);
  const usable = hubAgentUsable(agent, list.isAdmin);
  const status = words.status && (words.status.tone !== "neutral" || !agent.enabled || !aiAgentIsRunnable(agent.sync)) ? words.status : null;
  const problem = usable && (words.status?.tone === "danger" || words.status?.tone === "warn");
  return {
    key: agent.key,
    title: agent.title,
    short: shortTitle(agent),
    glyph: hubGlyph(agent),
    status,
    auto: agent.autoSend && agent.enabled,
    note: !usable
      ? { words: whyNot(agent), href: aiAgentHref(agent.key, { tab: "overview" }), target: `агента: ${agent.title}` }
      : problem
        ? { words: words.line, href: aiAgentHref(agent.key, { tab: "runs" }), target: `${agent.stats.lastRunStatus === "failed" ? "ошибку" : "запуск"}: ${agent.title}` }
        : null,
    ready: runtimeConfigured && usable,
  };
}

export function hubStart(input: HubInput): HubStart {
  const model = hubModel(input);
  const picks = input.list.agents
    .filter((agent) => hubHasRules(agent, input.hasDefault))
    .sort(byPlace)
    .map((agent) => pickOf(agent, input));
  const href = model.rules?.href;
  return { picks, rules: model.rules && href ? { ...model.rules, href } : null, waiting: model.waiting };
}
