import { isStaffPreview, staffCanAccessRoute, staffHasPermission } from "@/lib/platform-access";
import { notFound } from "next/navigation";
import { queueHref } from "@/components/staff/queue/queue-url";
import { TasksNextFailureLazy, TasksNextLazy } from "@/components/staff/tasks/next/TasksNextLazy";
import { caseSheetData, staffSheetData } from "@/components/staff/tasks/next/task-sheet-data";
import { requireV3PageActor } from "@/lib/platform-guards";
import { staffTaskUuid } from "@/lib/platform-staff-task-contract";
import { dayInOrganizationTimezone } from "@/lib/platform-task-deadline";
import { readStaffTaskWorkspace, taskQueueAccess } from "@/lib/v3/staff-task-source";
import { buildTaskBoard, pileFromAddress } from "@/lib/v3/task-piles";
import { parseTaskQueueFilters, taskIsOpen, taskQueueParams } from "@/lib/v3/task-queue";
import { readCalendarTaskTarget } from "@/lib/v3/calendar-source";
import { readCaseTaskResult } from "@/lib/v3/case-task-result-source";
import { isTeamChatChannel, staffCanAccessChatChannel, type TeamChatMessage } from "@/lib/platform-team-chat";
import { readTeamChatPage, TeamChatReadError } from "@/lib/server/platform-team-chat-repository";
import { readStaffTaskChatSource, readStaffTaskContext, readStaffTaskLeadContext, readLeadTaskLinks, type StaffTaskContext } from "@/lib/server/platform-staff-task-repository";
import { readDialOptions } from "@/lib/v3/telephony-dial-source";
import { callClientRef, readLeadRef, readQueueTaskLeads } from "@/lib/v3/telephony-task-leads-source";

export const dynamic = "force-dynamic";
export const metadata = { title: "Задачи" };
type Params = Record<string, string | string[] | undefined>;
function single(params: Params, key: string) { const value = params[key]; if (Array.isArray(value)) notFound(); return value; }
function optionalUuid(params: Params, key: string) { const value = single(params, key); if (value === undefined) return null; return staffTaskUuid(value) ?? notFound(); }

export default async function TasksPage({ searchParams }: { searchParams: Promise<Params> }) {
  const [params, actor] = await Promise.all([searchParams, requireV3PageActor("/tasks")]);
  // «Новый вид» — единственный вид (#1327).
  const failure = (text: string, retryHref: string) => <TasksNextFailureLazy text={text} retryHref={retryHref} />;
  const access = taskQueueAccess(actor);
  const preview = isStaffPreview(actor);
  const canUseStaffTasks = staffHasPermission(actor, "staff.task.read") || staffHasPermission(actor, "staff.task.create");
  const filters = parseTaskQueueFilters((key) => single(params, key), { teamView: access.teamView });
  const initialPile = pileFromAddress((key) => single(params, key));
  const taskId = optionalUuid(params, "task");
  const taskKind = single(params, "kind") === "case" ? "case" : "staff";
  const selectedCaseId = optionalUuid(params, "case");
  const sourceMessageId = optionalUuid(params, "message");
  const sourceLeadId = optionalUuid(params, "lead");
  const sourceChannel = single(params, "channel");
  const openIntent = optionalUuid(params, "open");
  const staffOnlySource = single(params, "type") === "case" || !canUseStaffTasks;
  if (taskId && taskKind === "case" && !selectedCaseId) notFound();
  if (sourceMessageId && (!isTeamChatChannel(sourceChannel) || taskId || selectedCaseId
    || sourceLeadId || staffOnlySource || single(params, "create") !== "staff")) notFound();
  if (sourceLeadId && (taskId || selectedCaseId || staffOnlySource)) notFound();
  let sourceLead: Awaited<ReturnType<typeof readStaffTaskLeadContext>> | null = null;
  let leadTasks: Awaited<ReturnType<typeof readLeadTaskLinks>> | null = null;
  if (sourceLeadId) {
    try {
      [sourceLead, leadTasks] = await Promise.all([readStaffTaskLeadContext(actor, sourceLeadId), readLeadTaskLinks(actor, sourceLeadId)]);
    } catch {
      return failure("Не удалось проверить доступ к лиду и связанным задачам.", `/tasks?lead=${sourceLeadId}&create=staff`);
    }
    if (!sourceLead) notFound();
  }
  let sourceMessage: TeamChatMessage | undefined;
  if (sourceMessageId && isTeamChatChannel(sourceChannel)) {
    if (!staffCanAccessChatChannel(actor, sourceChannel)) notFound();
    try {
      const page = await readTeamChatPage(actor, { channel: sourceChannel, mode: "message", messageId: sourceMessageId });
      sourceMessage = page.messages.find((message) => message.id === sourceMessageId && !message.deletedAt);
    } catch (error) {
      if (error instanceof TeamChatReadError && ["forbidden", "not_found"].includes(error.status)) notFound();
      return failure("Не удалось проверить исходное сообщение; задача не создана.", `/tasks?${new URLSearchParams({ message: sourceMessageId, channel: sourceChannel, create: "staff" })}`);
    }
    if (!sourceMessage) notFound();
  }

  const now = new Date();
  const day = dayInOrganizationTimezone(now);
  const retryHref = queueHref("/tasks", taskQueueParams(filters));
  // Ссылка на удалённую или чужую задачу не роняет список: панели нет, над списком — одна строка. Задачу по студенту
  // читаем до списка: по чужому делу сам список читаться не должен.
  const caseTaskTarget = taskId && taskKind === "case" && selectedCaseId
    ? await readCalendarTaskTarget(actor, selectedCaseId, taskId).catch(() => null) : null;
  const caseTaskMissing = Boolean(taskId) && taskKind === "case" && !caseTaskTarget;
  let workspace;
  try {
    workspace = await readStaffTaskWorkspace(actor, {
      view: filters.view, list: !sourceLead, finished: initialPile === "done", today: day, window: filters.window,
      taskId: taskKind === "staff" ? taskId : null, selectedCaseId: caseTaskMissing ? null : selectedCaseId,
    });
  } catch {
    return failure("Не удалось загрузить задачи и доступных сотрудников.", retryHref);
  }
  const staffTaskMissing = Boolean(taskId) && taskKind === "staff" && !workspace.selectedTask;
  if (selectedCaseId && !taskId && !workspace.selectedCase) notFound();
  const selected = workspace.selectedTask;
  let taskContext: StaffTaskContext | null = null;
  let contextUnavailable = false;
  if (selected) {
    try { taskContext = await readStaffTaskContext(actor, selected.id); }
    catch { contextUnavailable = true; }
  }
  let selectedSourceHref: string | null = null;
  let sourceUnavailable = false;
  if (selected?.sourceMessageId) {
    try { selectedSourceHref = await readStaffTaskChatSource(actor, selected.id); }
    catch { sourceUnavailable = true; }
  }

  let board: ReturnType<typeof buildTaskBoard>;
  try {
    board = buildTaskBoard({ ...workspace.queue, view: filters.view, actorMembershipId: actor.membershipId });
  } catch {
    // Повтор одной задачи в двух страницах чтения — данные не сходятся: не показываем их.
    return failure("Список задач прочитан с расхождением. Повторите загрузку.", retryHref);
  }
  // Строка и панель называют клиента всегда, когда его даёт база; «Позвонить» — только пока база открыла набор этому сотруднику.
  // Чтение не удалось — задача остаётся без клиента.
  // Результат и «Вернуть» у закрытой задачи по студенту — только когда база это умеет (миграция 516): спрашиваем о задаче
  // панели, а без неё — о первой закрытой в списке.
  const closedTarget = caseTaskTarget && !taskIsOpen(caseTaskTarget.task.state) ? caseTaskTarget.task : null;
  const closedCase = closedTarget ?? board.finished?.find((task) => task.kind === "case");
  const [{ clients, complete: clientsRead }, dial, panelLead, caseRead] = await Promise.all([
    readQueueTaskLeads(actor, [...board.open, ...(board.finished ?? [])]),
    workspace.canReadStaffTasks && !sourceLead ? readDialOptions(actor) : null,
    selected && taskContext?.leadId ? readLeadRef(actor, taskContext.leadId) : taskContext?.client ? callClientRef(taskContext.client) : null,
    closedCase?.studentCaseId ? readCaseTaskResult(actor, closedCase.studentCaseId, closedCase.id).catch(() => undefined) : null,
  ]);
  const caseReopen = caseRead !== "unsupported";
  // Результат показываем только у выполненной; `undefined` — прочитать не удалось.
  const caseResult = closedTarget?.state === "done" && caseRead !== "unsupported" ? caseRead : null;
  const taskLead = panelLead ? { ...panelLead, mapped: dial?.status === "ready" ? dial.mapped : null } : null;
  const staffAllowed = !preview && staffHasPermission(actor, "staff.task.create") && !sourceLeadId;
  const composerProps = {
    participants: staffTaskMissing ? null : workspace.assignees, actorMembershipId: actor.membershipId, actor, day, staffAllowed,
    caseAllowed: !isStaffPreview(actor) && workspace.canReadCases && staffHasPermission(actor, "task.create"),
    initialCase: workspace.selectedCase ? { id: workspace.selectedCase.id, name: workspace.selectedCase.name } : null,
    initialCaseAssignees: workspace.caseAssignees,
    sourceMessageId: sourceMessage?.id, sourceMessageVersion: sourceMessage?.version,
    sourceLeadId: sourceLead?.leadId, sourceLeadVersion: sourceLead?.workflowVersion,
  };
  const canCreate = !preview && (composerProps.staffAllowed || composerProps.caseAllowed);
  const moveOpen = single(params, "move") === "1";
  const permissions = {
    actorMembershipId: actor.membershipId, admin: actor.systemRole === "admin" && !preview, preview,
    staffComplete: staffHasPermission(actor, "staff.task.complete"), staffEdit: staffHasPermission(actor, "staff.task.edit"),
    caseManage: staffHasPermission(actor, "task.manage"), caseAssign: staffHasPermission(actor, "task.assign"),
  };
  const sheet = selected ? staffSheetData({
    task: selected, participants: workspace.assignees, day, nowIso: now.toISOString(), leadId: taskContext?.leadLinked === false ? null : taskContext?.leadId ?? null, lead: taskLead,
    sourceHref: selectedSourceHref, sourceUnavailable, outcomes: contextUnavailable ? null : taskContext?.outcomes ?? [],
  }) : caseTaskTarget ? caseSheetData({
    task: caseTaskTarget.task, caseId: selectedCaseId!, assignees: caseTaskTarget.assignees, capabilities: caseTaskTarget.capabilities,
    day, nowIso: now.toISOString(), result: caseResult, resultUnavailable: caseResult === undefined, reopenable: caseReopen,
  }) : null;
  return <TasksNextLazy
    board={board} clients={clients} clientsRead={clientsRead} dial={dial} teamView={access.teamView} day={day} nowIso={now.toISOString()}
    access={{ staffTasks: workspace.canReadStaffTasks, caseTasks: workspace.canReadCaseTasks, sales: staffCanAccessRoute(actor, "/pipeline") }}
    initialPile={initialPile} initialQuery={filters.query} window={filters.window} composer={composerProps} composerKey={sourceMessage?.id ?? "standalone"}
    canCreate={canCreate} urlIntent={openIntent ?? single(params, "create") ?? null} permissions={{ ...permissions, caseReopen }}
    sheet={sheet} moveOpen={moveOpen} taskUnavailable={staffTaskMissing || caseTaskMissing}
    sourceMessage={sourceMessage ? { id: sourceMessage.id, channelKey: sourceMessage.channelKey, authorName: sourceMessage.authorName, body: sourceMessage.body } : null}
    sourceLead={sourceLead} leadTasks={leadTasks}
  />;
}
