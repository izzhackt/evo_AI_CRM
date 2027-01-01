/**
 * «Авторежим» кураторов (миграция авторежима): раз в день база разбирает дела направления и делает безопасное сама —
 * напоминание студенту, задача куратору, предложение этапа. Этот модуль без сервера и React: имена RPC, разбор ответов,
 * подписи и поручение запуску агента, которому нужно суждение (разобрать документы, подобрать вуз).
 */

export const AI_AGENT_AUTOPILOT_KEYS = ["curator-cn", "curator-my", "curator-eu", "curator-ae", "curator-tr"] as const;
export type AiAgentAutopilotKey = (typeof AI_AGENT_AUTOPILOT_KEYS)[number];
export const isAutopilotKey = (key: string): key is AiAgentAutopilotKey => (AI_AGENT_AUTOPILOT_KEYS as readonly string[]).includes(key);

export const AI_AGENT_AUTOPILOT_RPC = {
  run: "ai_agent_autopilot_run_v1",
  view: "ai_agent_autopilot_v1",
  set: "ai_agent_autopilot_set_v1",
} as const;

export const AI_AGENT_AUTOPILOT_MODES = ["off", "dry_run", "on"] as const;
export type AiAgentAutopilotMode = (typeof AI_AGENT_AUTOPILOT_MODES)[number];
export const AI_AGENT_AUTOPILOT_MODE_LABELS: Readonly<Record<AiAgentAutopilotMode, string>> = {
  off: "Выключен",
  dry_run: "Вхолостую",
  on: "Включён",
};

export const AI_AGENT_AUTOPILOT_REASONS = ["documents", "review", "reply", "university", "decision", "ready", "silent"] as const;
export type AiAgentAutopilotReason = (typeof AI_AGENT_AUTOPILOT_REASONS)[number];
export const AI_AGENT_AUTOPILOT_REASON_LABELS: Readonly<Record<AiAgentAutopilotReason, string>> = {
  documents: "Нет документов",
  review: "Документы ждут проверки",
  reply: "Студент ждёт ответа",
  university: "Вуз не выбран",
  decision: "Нет решения по заявке",
  ready: "Документы приняты",
  silent: "Дело без движения",
};

export const AI_AGENT_AUTOPILOT_ACTIONS = ["message", "task", "proposal"] as const;
export type AiAgentAutopilotAction = (typeof AI_AGENT_AUTOPILOT_ACTIONS)[number];
export const AI_AGENT_AUTOPILOT_ACTION_LABELS: Readonly<Record<AiAgentAutopilotAction, string>> = {
  message: "Напоминание студенту",
  task: "Задача куратору",
  proposal: "Предложить этап",
};

/** Почему действие пропущено. Незнакомый код на экран не выходит: тогда просто «Пропущено». */
export const AI_AGENT_AUTOPILOT_SKIP_LABELS: Readonly<Record<string, string>> = {
  pending_draft: "черновик уже ждёт одобрения",
  recently_reminded: "напоминали меньше 3 дней назад",
  recent_chat: "в чате была переписка за 2 дня",
  awaiting_reply: "студент ждёт ответа",
  task_exists: "задача уже есть",
  pending_proposal: "предложение уже ждёт",
  daily_cap: "дневной предел",
  no_assignee: "некому поставить",
  failed: "не получилось",
};

/**
 * Суточный лимит трат одного агента: авторежим не запускает Claude, когда расход агента за сутки (все его запуски) дошёл
 * до этой суммы, и сам запуск получает не больше остатка. $3 в сутки на куратора.
 */
export const AI_AGENT_AUTOPILOT_DAILY_BUDGET_CENTS = 300;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const count = (value: unknown): number => (typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0);
const oneOf = <T extends string>(list: readonly T[], value: unknown): T | null =>
  typeof value === "string" && (list as readonly string[]).includes(value) ? (value as T) : null;

export type AutopilotJudgement = Readonly<{ caseId: string; reason: "review" | "university" }>;
export type AutopilotLaunch = Readonly<{
  key: AiAgentAutopilotKey; title: string; model: string | null; claudeAgentId: string; agentVersion: number | null;
  environmentId: string; vaultId: string; runBudgetUsd: number;
}>;
export type AutopilotRun = Readonly<{
  status: "ok" | "off" | "disabled" | "quiet" | "done_today";
  day: string | null; messages: number; tasks: number; proposals: number; skipped: number;
  judgement: readonly AutopilotJudgement[]; launch: AutopilotLaunch | null;
}>;

function parseLaunch(value: unknown): AutopilotLaunch | null {
  if (!isObject(value)) return null;
  const { key, title, model, claudeAgentId, agentVersion, environmentId, vaultId, runBudgetUsd } = value;
  if (typeof key !== "string" || !isAutopilotKey(key) || typeof claudeAgentId !== "string" || !claudeAgentId
    || typeof environmentId !== "string" || !environmentId || typeof vaultId !== "string" || !vaultId) return null;
  return {
    key, claudeAgentId, environmentId, vaultId,
    title: typeof title === "string" && title ? title : key,
    model: typeof model === "string" && model ? model : null,
    agentVersion: typeof agentVersion === "number" && agentVersion > 0 ? Math.floor(agentVersion) : null,
    runBudgetUsd: Number.isFinite(Number(runBudgetUsd)) ? Math.max(0, Number(runBudgetUsd)) : 0,
  };
}

/** Ответ прохода. Незнакомые поля не мешают; статус не из списка — null. */
export function parseAutopilotRun(value: unknown): AutopilotRun | null {
  if (!isObject(value)) return null;
  const status = oneOf(["ok", "off", "disabled", "quiet", "done_today"] as const, value.status);
  if (!status) return null;
  const judgement = (Array.isArray(value.judgement) ? value.judgement : []).flatMap((item) => {
    if (!isObject(item)) return [];
    const caseId = typeof item.caseId === "string" && UUID.test(item.caseId) ? item.caseId.toLowerCase() : null;
    const reason = oneOf(["review", "university"] as const, item.reason);
    return caseId && reason ? [{ caseId, reason }] : [];
  });
  return {
    status, day: typeof value.day === "string" ? value.day : null,
    messages: count(value.messages), tasks: count(value.tasks), proposals: count(value.proposals), skipped: count(value.skipped),
    judgement, launch: parseLaunch(value.launch),
  };
}

/* ------------------------------------------------------------ то, что видит сотрудник */

export type AutopilotRow = Readonly<{
  caseId: string; name: string; reason: AiAgentAutopilotReason; action: AiAgentAutopilotAction;
  outcome: "done" | "planned" | "skipped" | null; skip: string | null; text: string | null;
}>;
export type AutopilotView = Readonly<{
  mode: AiAgentAutopilotMode; changedByName: string | null; changedAt: string | null; lastRunOn: string | null;
  today: Readonly<{ messages: number; tasks: number; proposals: number; skipped: number }>;
  waiting: Readonly<{ drafts: number; proposals: number; tasks: number }>;
  log: readonly AutopilotRow[]; next: readonly AutopilotRow[];
}>;

const text = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null);
function parseRows(value: unknown): AutopilotRow[] {
  return (Array.isArray(value) ? value : []).flatMap((item) => {
    if (!isObject(item)) return [];
    const caseId = typeof item.caseId === "string" && UUID.test(item.caseId) ? item.caseId.toLowerCase() : null;
    const name = text(item.name);
    const reason = oneOf(AI_AGENT_AUTOPILOT_REASONS, item.reason);
    const action = oneOf(AI_AGENT_AUTOPILOT_ACTIONS, item.action);
    if (!caseId || !name || !reason || !action) return [];
    return [{
      caseId, name, reason, action, outcome: oneOf(["done", "planned", "skipped"] as const, item.outcome),
      skip: text(item.skip), text: text(item.text),
    }];
  });
}

/** Ответ `ai_agent_autopilot_v1`. Незнакомые поля не мешают; без режима — null. */
export function parseAutopilotView(value: unknown): AutopilotView | null {
  if (!isObject(value)) return null;
  const mode = oneOf(AI_AGENT_AUTOPILOT_MODES, value.mode);
  if (!mode) return null;
  const today = isObject(value.today) ? value.today : {};
  const waiting = isObject(value.waiting) ? value.waiting : {};
  return {
    mode, changedByName: text(value.changedByName), changedAt: text(value.changedAt), lastRunOn: text(value.lastRunOn),
    today: { messages: count(today.messages), tasks: count(today.tasks), proposals: count(today.proposals), skipped: count(today.skipped) },
    waiting: { drafts: count(waiting.drafts), proposals: count(waiting.proposals), tasks: count(waiting.tasks) },
    log: parseRows(value.log), next: parseRows(value.next),
  };
}

/** Подпись пропуска для экрана: незнакомый код не показываем как есть. */
export const autopilotSkipLabel = (code: string): string => AI_AGENT_AUTOPILOT_SKIP_LABELS[code] ?? "пропущено";

/** Поручение запуску, которому нужно суждение: только перечисленные дела, только предложения и заметки. */
export function autopilotRunPrompt(items: readonly AutopilotJudgement[]): string {
  const lines = items.map((item) => `- case_id=${item.caseId}: ${item.reason === "review"
    ? "проверь присланные документы (get_case_dossier, get_document_file) и предложи propose_document_review по каждому"
    : "подбери вуз и программу под студента (get_case_dossier, search_catalog) и предложи propose_university"}`);
  return [
    "Авторежим: раз в день разбери эти дела своего направления.",
    ...lines,
    "Только предложения и заметки: сообщения студентам из этого запуска не уходят, этапы и сроки предлагай через propose_*.",
    "Если чего-то не хватает, напиши заметку в деле. Другие дела в этом запуске недоступны.",
  ].join("\n");
}
