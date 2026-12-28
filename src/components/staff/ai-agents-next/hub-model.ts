import { DIRECTION_LABELS } from "@/components/staff/profile/admissions-view";
import {
  AI_AGENT_RUN_STATUS_LABELS, AI_AGENT_TRIGGER_LABELS, type AiAgentKey, type AiAgentListItem, type AiAgentRunStatus, type AiAgentsListResult,
  type AiAgentTriggerKind,
} from "@/lib/ai-agents/contract";
import { aiAgentHref, aiAgentIsRunnable, aiAgentRunIsActive, aiAgentStateChip, dayTimeRu, lowerFirst, nextScheduledRunRu, relativeTimeRu } from "@/lib/v3/ai-agents-view";

import type { NextAgentsHasDefault } from "./agent-defaults";
import { byAttention, hubWaiting, type HubWaiting } from "./hub-wait";

/**
 * Модель хаба «ИИ-агенты» (вид v2, 27.11.2026; с 29.11.2026 его строки — вид «Все агенты» хаба C): из прочитанного списка
 * агентов роли — строки, строка «правил пока нет» и «N ждут решения». Чистые функции, без React; слова — из словарей раздела.
 */
export type HubRunning = Readonly<Partial<Record<AiAgentKey, Readonly<{ triggerKind: AiAgentTriggerKind; startedAt: string }>>>>;
/** Значок плитки: пузырь чата — продажи, стрелка роста — аналитика, две буквы страны — куратор. */
export type HubGlyph = Readonly<{ kind: "chat" } | { kind: "assistant" } | { kind: "trend" } | { kind: "code"; code: string }>;
export type HubStatus = Readonly<{ word: string; tone: "working" | "danger" | "warn" | "neutral"; icon: "bars" | "alert" | "check" | "off" | null }>;
/** Знак в углу плитки старта: «!» — беда (красное и жёлтое слово состояния), точка — работает; остальным знака нет. */
export type HubSign = "problem" | "working";
/** Не синхронизированные с Claude агенты роли (03.12.2026, считает сервер): причина ошибки словами или null — не отправлено. */
export type HubUnsynced = Readonly<Partial<Record<AiAgentKey, Readonly<{ reason: string | null }>>>>;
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
  auto: boolean; enabled: boolean;
  /** «Не синхронизирован» у имени: причина ошибки словами или null (изменения ещё не отправлены); синхронизирован — null. */
  unsynced: Readonly<{ reason: string | null }> | null;
  status: HubStatus | null;
  /** Вторая строка на компьютере: что делает или когда работал; у упавшей синхронизации — её причина. */
  line: string;
  /** На телефоне — после слова состояния; у выключенного — нет («Выключен · вчера, 18:05» читалось бы как «выключили вчера»). */
  tail: string | null;
  waiting: number;
}>;
export type HubModel = Readonly<{
  rows: readonly HubRow[];
  /** Агенты без правил — одной строкой; `href` — «Написать правила» (только администратору). */
  rules: Readonly<{ label: string; count: number; href: string | null }> | null;
  waiting: HubWaiting | null;
}>;

const CODES: Readonly<Record<string, string>> = { CN: "CN", MY: "MY", EUROPE: "EU", AE: "AE", TR: "TR" };

export function hubGlyph(agent: Pick<AiAgentListItem, "groupKey" | "direction">): HubGlyph {
  if (agent.groupKey === "sales") return { kind: "chat" };
  if (agent.groupKey === "analytics") return { kind: "trend" };
  return { kind: "code", code: (agent.direction && CODES[agent.direction]) || "AI" };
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

/** Чем плох последний запуск, без времени: «не удался», «требует внимания», «остановлен по лимиту»; не беда — null. */
export function lastRunTrouble(status: AiAgentRunStatus | null): string | null {
  const last = status && status in LAST ? LAST[status as keyof typeof LAST] : null;
  return last && last.tone !== "neutral" ? last.line : null;
}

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

export type HubInput = Readonly<{ list: AiAgentsListResult; running: HubRunning; runtimeConfigured: boolean; preview: boolean; hasDefault: NextAgentsHasDefault; unsynced?: HubUnsynced }>;

/** Правила у агента есть: свои или по умолчанию из каталога. */
export const hubHasRules = (agent: AiAgentListItem, hasDefault: NextAgentsHasDefault): boolean => agent.hasInstructionsOverride || hasDefault[agent.key] === true;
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
    // Причина упавшей синхронизации важнее «когда работал»: строка компьютера и хвост телефона говорят её.
    const unsynced = input.unsynced?.[agent.key] ?? null;
    const reason = unsynced?.reason ?? null;
    return {
      key: agent.key, title: agent.title, glyph: hubGlyph(agent), href: aiAgentHref(agent.key, { tab: "overview" }),
      unsynced,
      askHref: ready(agent) && !preview && words.status?.tone !== "danger" ? aiAgentHref(agent.key, { fresh: true }) : null,
      errorHref: words.status?.tone === "danger" && agent.stats.lastRunStatus === "failed" ? aiAgentHref(agent.key, { tab: "runs" }) : null,
      auto: agent.autoSend && agent.enabled, enabled: agent.enabled, waiting: agent.stats.draftsPending, ...words,
      ...(reason ? { line: reason, tail: reason } : {}),
    };
  });
  const bare = list.agents.filter((agent) => !hasRules(agent)).sort((a, b) => a.sortOrder - b.sortOrder);
  const short = (agent: AiAgentListItem) => (agent.groupKey === "curators" && agent.direction ? DIRECTION_LABELS[agent.direction] : agent.title);
  return {
    rows,
    rules: bare.length === 0 ? null : {
      label: bare.length === 1 ? bare[0].title : bare.map(short).join(", "),
      count: bare.length,
      href: list.isAdmin && !preview ? aiAgentHref(bare[0].key, { tab: "instructions" }) : null,
    },
    waiting: hubWaiting(list),
  };
}
