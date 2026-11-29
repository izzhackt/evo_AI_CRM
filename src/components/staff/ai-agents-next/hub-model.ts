import { DIRECTION_LABELS } from "@/components/staff/profile/admissions-view";
import { AI_AGENT_RUN_STATUS_LABELS, AI_AGENT_TRIGGER_LABELS, type AiAgentKey, type AiAgentListItem, type AiAgentsListResult, type AiAgentTriggerKind } from "@/lib/ai-agents/contract";
import {
  aiAgentHref, aiAgentIsRunnable, aiAgentRunIsActive, aiAgentStateChip, dayTimeRu, formatUsdCents, lowerFirst, nextScheduledRunRu, pluralRu,
  relativeTimeRu, successShare,
} from "@/lib/v3/ai-agents-view";

import type { NextAgentsHasDefault } from "./agent-defaults";

/**
 * Модель хаба «ИИ-агенты» (вид v2, 27.11.2026; с 29.11.2026 его строки — вид «Все агенты» хаба C): из прочитанного списка
 * агентов роли — строки, строка «правил пока нет» и «N ждут решения». Чистые функции, без React; слова — из словарей раздела.
 */
export type HubRunning = Readonly<Partial<Record<AiAgentKey, Readonly<{ triggerKind: AiAgentTriggerKind; startedAt: string }>>>>;
/** Значок плитки: пузырь чата — продажи, стрелка роста — аналитика, две буквы страны — куратор. */
export type HubGlyph = Readonly<{ kind: "chat" } | { kind: "trend" } | { kind: "code"; code: string }>;
export type HubStatus = Readonly<{ word: string; tone: "working" | "danger" | "warn" | "neutral"; icon: "bars" | "alert" | "check" | "off" | null }>;
export type HubRow = Readonly<{
  key: AiAgentKey;
  title: string;
  glyph: HubGlyph;
  /** Вся строка ведёт на «Обзор» агента. */
  href: string;
  /** «Поручить» — новый разговор; null — поручить нельзя (нет ключа, просмотр роли, агент не готов). */
  askHref: string | null;
  /** «Посмотреть» у последнего запуска с ошибкой — «История работы». */
  errorHref: string | null;
  auto: boolean;
  status: HubStatus | null;
  /** Вторая строка на компьютере: что делает или когда работал. */
  line: string;
  /** На телефоне — после слова состояния; у выключенного — нет («Выключен · вчера, 18:05» читалось бы как «выключили вчера»). */
  tail: string | null;
  waiting: number;
}>;
export type HubModel = Readonly<{
  rows: readonly HubRow[];
  /** Агенты без правил — одной строкой; `href` — «Написать правила» (только администратору). */
  rules: Readonly<{ label: string; count: number; href: string | null }> | null;
  /** «N ждут решения»: куда ведёт «Разобрать» — к агенту, у которого их больше всего. */
  waiting: Readonly<{ total: number; href: string }> | null;
}>;

const CODES: Readonly<Record<string, string>> = { CN: "CN", MY: "MY", EUROPE: "EU", AE: "AE", TR: "TR" };

export function hubGlyph(agent: Pick<AiAgentListItem, "groupKey" | "direction">): HubGlyph {
  if (agent.groupKey === "sales") return { kind: "chat" };
  if (agent.groupKey === "analytics") return { kind: "trend" };
  return { kind: "code", code: (agent.direction && CODES[agent.direction]) || "AI" };
}

/** «За 7 дней: 64 запуска · 94% без ошибок · 17,90 $» по агентам роли; запусков не было — так и сказано. */
export function hubWeekLine(list: AiAgentsListResult): string | null {
  if (list.agents.length === 0) return null;
  const runs = list.summary.runs7d;
  if (runs <= 0) return "За 7 дней запусков не было";
  const failed = list.agents.reduce((total, agent) => total + agent.stats.failed7d, 0);
  const share = successShare({ runs7d: runs, failed7d: failed });
  return `За 7 дней: ${runs} ${pluralRu(runs, ["запуск", "запуска", "запусков"])} · ${share ?? 0}% без ошибок · ${formatUsdCents(list.summary.costCents7d)}`;
}

/** «в 14:18», «вчера в 23:10», «27 ноя в 09:00». */
const startedWords = (iso: string, now: string) => {
  const at = dayTimeRu(iso, now);
  return at.startsWith("сегодня, ") ? `в ${at.slice(9)}` : at.replace(", ", " в ");
};

const LAST = {
  failed: { tone: "danger", icon: "alert", line: "не удался" },
  needs_attention: { tone: "warn", icon: "alert", line: "требует внимания" },
  budget_reached: { tone: "warn", icon: "alert", line: "остановлен по лимиту" },
  interrupted: { tone: "neutral", icon: null, line: "прерван" },
} as const;

export function rowWords(agent: AiAgentListItem, now: string, running: HubRunning): Pick<HubRow, "status" | "line" | "tail"> {
  const { stats } = agent;
  if (stats.runsRunning > 0) {
    const run = running[agent.key];
    const since = run?.startedAt ?? (stats.lastRunStatus && aiAgentRunIsActive(stats.lastRunStatus) ? stats.lastRunAt : null);
    const when = since ? startedWords(since, now) : null;
    const what = run ? AI_AGENT_TRIGGER_LABELS[run.triggerKind] : null;
    return {
      status: { word: AI_AGENT_RUN_STATUS_LABELS.running, tone: "working", icon: "bars" },
      line: what ? `${what}${when ? ` · начал ${when}` : ""}` : when ? `Начал ${when}` : "Выполняет поручение",
      tail: when ? (when.startsWith("в ") ? `с ${when.slice(2)}` : `начал ${when}`) : null,
    };
  }
  const lastWhen = stats.lastRunAt ? dayTimeRu(stats.lastRunAt, now) : null;
  const lastLine = lastWhen ? `Последний запуск ${lastWhen}` : "Ещё не запускался";
  if (!agent.enabled) return { status: { word: "Выключен", tone: "neutral", icon: "off" }, line: lastLine, tail: null };
  if (!aiAgentIsRunnable(agent.sync)) {
    const state = aiAgentStateChip({ enabled: true, hasInstructions: true, syncStatus: agent.sync.status, needsSync: false });
    const broken = state.tone === "danger";
    return { status: { word: broken ? "Ошибка" : "Не готов", tone: broken ? "danger" : "neutral", icon: broken ? "alert" : null }, line: state.label, tail: lowerFirst(state.label) };
  }
  const status = stats.lastRunStatus;
  if (status && status in LAST && stats.lastRunAt) {
    const last = LAST[status as keyof typeof LAST];
    const ago = relativeTimeRu(stats.lastRunAt, now);
    return { status: { word: AI_AGENT_RUN_STATUS_LABELS[status], tone: last.tone, icon: last.icon }, line: `Запуск ${ago} ${last.line}`, tail: ago };
  }
  const next = nextScheduledRunRu(agent.scheduleCron, agent.scheduleTz, now);
  const line = next ? `Следующий запуск: ${next}` : lastLine;
  if (status === "completed") return { status: { word: AI_AGENT_RUN_STATUS_LABELS.completed, tone: "neutral", icon: "check" }, line, tail: lastWhen };
  return { status: status ? { word: AI_AGENT_RUN_STATUS_LABELS[status], tone: "neutral", icon: null } : null, line, tail: status ? lastWhen : null };
}

/** У кого больше ждут решения — выше; дальше порядок каталога. */
const byAttention = (a: AiAgentListItem, b: AiAgentListItem) => b.stats.draftsPending - a.stats.draftsPending || a.sortOrder - b.sortOrder;

export type HubInput = Readonly<{ list: AiAgentsListResult; running: HubRunning; runtimeConfigured: boolean; preview: boolean; hasDefault: NextAgentsHasDefault }>;

/** Правила у агента есть: свои или по умолчанию из каталога. */
export const hubHasRules = (agent: AiAgentListItem, hasDefault: NextAgentsHasDefault): boolean => agent.hasInstructionsOverride || hasDefault[agent.key];
/** Сам агент берёт поручение: включён и синхронизирован; Директору — только администратор (ключ Claude и правила — отдельно). */
export const hubAgentUsable = (agent: AiAgentListItem, isAdmin: boolean): boolean =>
  agent.enabled && aiAgentIsRunnable(agent.sync) && !(agent.key === "director" && !isAdmin);

export function hubModel(input: HubInput): HubModel {
  const { list, running, runtimeConfigured, preview, hasDefault } = input;
  const hasRules = (agent: AiAgentListItem) => hubHasRules(agent, hasDefault);
  // Готов принять поручение: ключ Claude задан, правила есть, агент включён и синхронизирован; Директору — только администратор.
  const ready = (agent: AiAgentListItem) => runtimeConfigured && hasRules(agent) && hubAgentUsable(agent, list.isAdmin);
  const ruled = list.agents.filter(hasRules).sort(byAttention);
  const rows = ruled.map((agent): HubRow => {
    const words = rowWords(agent, list.now, running);
    return {
      key: agent.key, title: agent.title, glyph: hubGlyph(agent), href: aiAgentHref(agent.key, { tab: "overview" }),
      askHref: ready(agent) && !preview && words.status?.tone !== "danger" ? aiAgentHref(agent.key, { fresh: true }) : null,
      errorHref: words.status?.tone === "danger" && agent.stats.lastRunStatus === "failed" ? aiAgentHref(agent.key, { tab: "runs" }) : null,
      auto: agent.autoSend && agent.enabled, waiting: agent.stats.draftsPending, ...words,
    };
  });
  const bare = list.agents.filter((agent) => !hasRules(agent)).sort((a, b) => a.sortOrder - b.sortOrder);
  const short = (agent: AiAgentListItem) => (agent.groupKey === "curators" && agent.direction ? DIRECTION_LABELS[agent.direction] : agent.title);
  const top = [...list.agents].sort(byAttention)[0];
  return {
    rows,
    rules: bare.length === 0 ? null : {
      label: bare.length === 1 ? bare[0].title : bare.map(short).join(", "),
      count: bare.length,
      href: list.isAdmin && !preview ? aiAgentHref(bare[0].key, { tab: "instructions" }) : null,
    },
    waiting: list.summary.draftsPending > 0 && top ? { total: list.summary.draftsPending, href: aiAgentHref(top.key, { tab: "drafts" }) } : null,
  };
}
