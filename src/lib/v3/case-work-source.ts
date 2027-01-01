import "server-only";

import { randomUUID } from "node:crypto";

import type { CaseWorkAgent, CaseWorkChat, CaseWorkRead, CaseWorkRow, CaseWorkTasks } from "@/components/staff/profile/case-work-view";
import { caseChatWork, caseOpenTasks } from "@/components/staff/profile/case-work-view";

import { aiAgentsOffFor } from "../ai-agents/power";
import { readAgentCaseProposals } from "../platform-agent-proposals";
import { readAgentSuggestion } from "../platform-agent-suggestions";
import { hasOpenAccountDeletionRequestForCase } from "../platform-account-deletion";
import { readAiAgentsPower } from "./ai-agents-source";
import { readCaseAiConsent } from "./ai-consent-source";
import { readCaseAttentionFlags } from "../platform-admissions";
import type { AdmissionsAttention } from "../platform-admissions-playbook-contract";
import { getPlatformAdmissionsTaskWorkspace } from "../platform-admissions-workspace";
import { isStaffPreview, staffCan, staffHasPermission } from "../platform-access";
import type { ActivePlatformActor } from "../platform-auth";
import { readStudentCaseQueue, STUDENT_CASE_QUEUE_PAGE_SIZE_MAX, STUDENT_CASE_QUEUE_QUERY_MAX_LENGTH } from "../platform-student-case-queue";
import { dayInOrganizationTimezone } from "../platform-task-deadline";
import { agentProposalView } from "./agent-proposal-view";
import { CaseChatReadError, readCaseChatPage } from "./case-chat-source";

export type CaseWorkTarget = Readonly<{
  studentCaseId: string;
  studentDisplayName: string;
  state: "pending" | "active" | "closed";
}>;

/**
 * Строка этого дела в очереди 241 — то же чтение, что у «Студентов» и
 * «Быстрого просмотра» (этап, срок шага, версия для редактора, флаги).
 * Отдельного чтения одного дела у 241 нет, поэтому очередь читается видом по
 * состоянию дела и поиском по имени, а строка выбирается по id. Не нашлась
 * (отказ 241, больше 100 совпадений по имени) — null: этапа и редактора шага
 * нет, а не выдуманы. Тем же чтением шапка переписки (Э5) называет
 * направление и этап дела.
 */
export async function readCaseQueueRow(actor: ActivePlatformActor, target: CaseWorkTarget): Promise<CaseWorkRow> {
  const query = target.studentDisplayName.trim();
  if (!query || Array.from(query).length > STUDENT_CASE_QUEUE_QUERY_MAX_LENGTH) return null;
  try {
    const page = await readStudentCaseQueue(actor, {
      view: target.state, sort: "due", pageSize: STUDENT_CASE_QUEUE_PAGE_SIZE_MAX, query,
    });
    return page.rows.find((row) => row.studentCaseId === target.studentCaseId) ?? null;
  } catch {
    return null;
  }
}

/** Открытые задачи дела — существующее чтение `staff_student_case_task_workspace`. */
async function readCaseTasks(actor: ActivePlatformActor, target: CaseWorkTarget): Promise<CaseWorkTasks> {
  try {
    const workspace = await getPlatformAdmissionsTaskWorkspace(actor, target.studentCaseId);
    return Object.freeze({
      kind: "ready",
      tasks: caseOpenTasks(workspace.tasks, target.studentDisplayName, target.state),
      assignees: Object.freeze(workspace.assignees.map(({ membershipId, displayName }) => Object.freeze({ membershipId, displayName }))),
    });
  } catch {
    return Object.freeze({ kind: "unavailable" });
  }
}

/**
 * Последнее сообщение переписки — `case_chat_read_page_v1` (STABLE, ничего не
 * пишет: отметку о прочтении ставит только открытая переписка). Отказ права
 * — «нет доступа», сбой — «недоступно».
 */
async function readCaseChat(actor: ActivePlatformActor, target: CaseWorkTarget): Promise<CaseWorkChat> {
  try {
    return caseChatWork(await readCaseChatPage(actor, target.studentCaseId, "latest"), actor.membershipId);
  } catch (error) {
    return Object.freeze({ kind: error instanceof CaseChatReadError && error.status === "forbidden" ? "forbidden" : "unavailable" });
  }
}

/**
 * Предложения агента по делу (шапка, любая вкладка): шаг и «Предложения агента» (документ, сроки, вуз, этап). Права решает
 * база тем же правом чтения дела: отказ или сбой не роняют страницу — предложения просто нет.
 */
async function readCaseAgent(actor: ActivePlatformActor, target: CaseWorkTarget): Promise<CaseWorkAgent> {
  const [suggestion, proposals] = await Promise.all([
    readAgentSuggestion(actor, target.studentCaseId),
    readAgentCaseProposals(actor, target.studentCaseId),
  ]);
  return Object.freeze({
    suggestion: suggestion.kind === "ready" ? suggestion.value : null,
    suggestionRead: suggestion.kind,
    nextStepRequestId: randomUUID(),
    proposals: proposals.kind === "ready" ? proposals.proposals.map(agentProposalView) : [],
    proposalsRead: proposals.kind,
    proposalsEditable: !isStaffPreview(actor) && !actor.viewOnly
      && (staffCan(actor, "admissions.write") || staffCan(actor, "documents.write")),
  });
}

/** Пока все агенты выключены (496), строки агента в деле нет ни у кого, кроме администратора. */
async function readCaseAgentUnlessOff(actor: ActivePlatformActor, target: CaseWorkTarget): Promise<CaseWorkAgent | null> {
  const [power, agent] = await Promise.all([readAiAgentsPower(actor), readCaseAgent(actor, target)]);
  return aiAgentsOffFor(power) ? null : agent;
}

const NOT_READ = Object.freeze({ kind: "unavailable" } as const);
const FORBIDDEN = Object.freeze({ kind: "forbidden" } as const);

/**
 * Всё, что вид дела читает сверх профиля, одним параллельным заходом. Каждое
 * чтение падает отдельно и называет своё «недоступно»; права проверяет
 * сервер — здесь только подсказки, какие чтения вообще имеют смысл. Шапку
 * видно на каждой вкладке, и без шага дела она называет ближайшую открытую
 * задачу, поэтому задачи читаются всегда; переписку показывают «Обзор» («Сведения»)
 * и «История» (последнее сообщение, `chat`), на других вкладках она не читается.
 * Журнал дела читает только «История» (`readProfileTarget`). Читателю «Ждут куратора»
 * без права на само дело (`assignOnly`, 248/281) задачи и переписка не читаются: их
 * чтения требуют этого права, ответ — «нет доступа», а не «недоступно».
 */
export async function readCaseWork(
  actor: ActivePlatformActor,
  target: CaseWorkTarget,
  options: Readonly<{ overview: boolean; chat?: boolean; assignOnly?: boolean }>,
): Promise<CaseWorkRead> {
  const now = new Date();
  const assignOnly = options.assignOnly === true;
  const [row, tasks, chat, deletionRequested, aiConsent, agent] = await Promise.all([
    readCaseQueueRow(actor, target),
    // Задачи читаются на любой вкладке: пока шага дела нет, «Что дальше» шапки называет ближайшую открытую задачу.
    assignOnly ? FORBIDDEN : readCaseTasks(actor, target),
    assignOnly ? FORBIDDEN : options.overview || options.chat ? readCaseChat(actor, target) : NOT_READ,
    hasOpenAccountDeletionRequestForCase(actor, target.studentCaseId),
    // Чип «ИИ: ...» шапки (миграция 320): тому же читателю, что видит дело целиком; без права - без чипа.
    assignOnly ? null : readCaseAiConsent(actor, target.studentCaseId),
    // «Предложить шаг» (миграция 383).
    assignOnly ? null : readCaseAgentUnlessOff(actor, target),
  ]);
  // «Нужен куратор» — флаг строки очереди (как в списке); без строки тот, кто назначает
  // кураторов (Admin и `case.curator.assign`, миграция 248), читает его отдельно (182).
  const needsCurator = row ? row.attentionFlags.includes("needs_curator")
    : !isStaffPreview(actor) && staffHasPermission(actor, "case.curator.assign")
      ? (await readCaseAttentionFlags(actor, target.studentCaseId).catch((): readonly AdmissionsAttention[] => [])).includes("needs_curator")
      : false;
  const awaitingAck = row ? row.attentionFlags.includes("awaiting_ack") : null;
  return Object.freeze({
    row, tasks, chat, needsCurator, awaitingAck, deletionRequested, aiConsent, agent,
    today: dayInOrganizationTimezone(now),
    nowIso: now.toISOString(),
  });
}
