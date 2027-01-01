import { parseRequestsReturnTo } from "@/lib/requests-queue-contract";
import { isStaffPreview, staffCanAccessRoute, staffHasPermission, staffPresentationCan } from "@/lib/platform-access";
import { randomUUID } from "node:crypto";
import { Suspense } from "react";

import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { Icon } from "@/components/icons";
import { PartShell } from "@/components/staff/PartShell";
import { Profile } from "@/components/staff/profile/Profile";
import { caseWorkParts } from "@/components/staff/profile/CaseWorkParts";
import { Skeleton } from "@/components/ui/skeleton";
import { leadWorkParts } from "@/components/staff/profile/LeadWorkParts";
import { LeadChatFeed } from "@/components/staff/profile/LeadChatFeed";
import { caseNextParts } from "@/components/staff/profile/next/CaseNext";
import { leadNextParts } from "@/components/staff/profile/next/LeadNext";
import { ProfileNextShell } from "@/components/staff/profile/next/ProfileNextShell";
import { LeadChannelFact } from "@/components/staff/profile/LeadChannelFact";
import { LeadInterestFact } from "@/components/staff/profile/LeadInterestFact";
import { WebsiteLeadSubmissions } from "@/components/staff/profile/WebsiteLeadSubmissions";
import { ParentPhoneLookalikes } from "@/components/staff/profile/ParentPhoneLookalikes";
import type { ParentPhoneSubject } from "@/lib/parent-phone-lookalikes-contract";
import { ClosedLeadNext } from "@/components/staff/profile/next/tabs/ClosedLeadNext";
import { EmptyState } from "@/components/kit/EmptyState";
import { type StudentsQueueScreenInput } from "@/components/staff/students/StudentsQueueScreen";
import { StudentsNextLazy } from "@/components/staff/students-next/StudentsNextLazy";
import { StudentsDirectoryFallback } from "@/components/staff/students/StudentsDirectoryFallback";
import { nextStepAccess, parseStudentsQueueParams, parseStudentsReturnTo, type NextStepAccessInput } from "@/components/staff/students/students-queue-view";
import { UniversityProgramsTab } from "@/components/staff/profile/UniversityProgramsTab";
import { toProfileNotesSnapshot } from "@/components/staff/profile/profile-notes-view";
import {
  buildV3ProfileHref,
  leadAnketaHasContent,
  profileTabAccess,
  resolveTab,
  type ProfileContractRetry,
  type ProfileRouteTarget,
} from "@/components/staff/profile/types";
import { hasHandoffGateForms } from "@/components/staff/profile/lead-work-view";
import {
  PLATFORM_CONTRACT_MUTATION_OUTCOMES,
  PLATFORM_CONTRACT_RETRY_OPERATIONS,
  parsePlatformContractUuid,
  type PlatformContractMutationOutcome,
} from "@/lib/platform-contract-workflow";
import {
  parsePlatformCaseNoteCursor,
  type PlatformCaseNoteCursor,
} from "@/lib/platform-case-notes";
import { parsePlatformRouteUuid } from "@/lib/platform-communications";
import { requireV3PageActor } from "@/lib/platform-guards";
import type { ActivePlatformActor } from "@/lib/platform-auth";
import { dayInOrganizationTimezone } from "@/lib/platform-task-deadline";
import { v3SectionTitle } from "@/lib/v3/navigation";
import { PIPELINE_PATH, isClosedLeadsReturn, pipelineReturnFor } from "@/lib/v3/pipeline-return";
import { parseAdmissionsBoardReturnTo } from "@/lib/v3/admissions-board-return";
import { parseProfileActivityCursor } from "@/lib/v3/profile-activity-source";
import { readLeadCalls } from "@/lib/v3/telephony-lead-calls-source";
import { readLeadTaskLinks } from "@/lib/server/platform-staff-task-repository";
import { readDialOptions } from "@/lib/v3/telephony-dial-source";
import { leadCallsWindow } from "@/lib/v3/telephony-lead-calls";
import { readLeadTimelineEvents } from "@/lib/v3/lead-timeline-source";
import {
  listStudentPortalActiveCurators,
  type StudentPortalCuratorOption,
} from "@/lib/server/student-portal-curator-options";
import {
  parseV3ProfileCaseDirectoryParams,
  readProfileTarget,
  readV3ProfileCaseDirectory,
} from "@/lib/v3/profile-source";
import {
  loadV3ProfileRoute,
  type V3ProfileRouteLoadMode,
} from "@/lib/v3/profile-route-load";
import { readCaseAgreement } from "@/lib/v3/case-agreement-source";
import { readCaseWork } from "@/lib/v3/case-work-source";
import { decisionStages } from "@/components/staff/pipeline-next/pipeline-next-model";
import { readPipelineOwnerOptions, readPipelineStages } from "@/lib/v3/pipeline-source";
import { readCaseClosure, readClosedLeads, type CaseClosure, type ClosedLeadRow } from "@/lib/platform-closure";
import { readTestLeadIds } from "@/lib/platform-lead-test";
import { closureWords, leadDisplayName } from "@/lib/v3/wording";
import { studentPortalOrigin } from "@/lib/server/student-registration-link";
import { caseAccountNamePrefill } from "@/lib/student-account-contract";
import { readStudentCaseCabinet } from "@/lib/v3/lead-cabinet-source";
import { readCaseHistoryResults } from "@/lib/v3/case-task-result-source";
import { readCaseTagsForCase } from "@/lib/v3/case-tags-source";
import { loadStudentsCoverage } from "@/lib/v3/students-coverage-source";
import { readStudentsHandoff, readStudentsOpenTasks, readStudentsQueue } from "@/lib/v3/students-queue-source";

export const dynamic = "force-dynamic";

/**
 * Вкладка называет подсвеченный пункт меню: «Студенты» (включая профиль и
 * прежние адреса `?section=summary` и `?section=docs`); дело студента —
 * «Дело студента».
 */
export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<ProfileSearchParams>;
}): Promise<Metadata> {
  // Дело студента (решение владельца 26.09): имя человека в заголовок вкладки браузера не попадает.
  const { case: caseParam, id: leadParam } = await searchParams;
  if (typeof caseParam === "string" && leadParam === undefined) return { title: "Дело студента" };
  return { title: v3SectionTitle("/profile", await searchParams) };
}

type ProfileSearchParams = Readonly<
  Record<string, string | readonly string[] | undefined>
>;

function singleSearchParam(
  value: string | readonly string[] | undefined,
): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function parseContractResult(
  searchParams: ProfileSearchParams,
): PlatformContractMutationOutcome | undefined {
  const candidate = singleSearchParam(searchParams.bw6_result);
  return PLATFORM_CONTRACT_MUTATION_OUTCOMES.find(
    (outcome) => outcome === candidate,
  );
}

function parseContractRetry(
  searchParams: ProfileSearchParams,
  result: PlatformContractMutationOutcome | undefined,
): ProfileContractRetry | undefined {
  if (result !== "invalid" && result !== "unavailable") return undefined;
  const requestId = parsePlatformContractUuid(
    singleSearchParam(searchParams.bw6_retry_request_id),
  );
  const operationCandidate = singleSearchParam(
    searchParams.bw6_retry_operation,
  );
  const operation = PLATFORM_CONTRACT_RETRY_OPERATIONS.find(
    (value) => value === operationCandidate,
  );
  const subjectCandidate = singleSearchParam(searchParams.bw6_subject_id);
  const subjectId = subjectCandidate
    ? parsePlatformContractUuid(subjectCandidate)
    : undefined;

  if (!requestId || !operation || (subjectCandidate && !subjectId)) {
    return undefined;
  }
  return subjectId
    ? { requestId, operation, subjectId }
    : { requestId, operation };
}

function buildProfileNotesHref(
  target: ProfileRouteTarget,
  cursor: PlatformCaseNoteCursor | null = null,
): string {
  const query = new URLSearchParams();
  if (target.leadId) query.set("id", target.leadId);
  if (target.studentCaseId) query.set("case", target.studentCaseId);
  query.set("tab", "overview");
  if (cursor) {
    query.set("note_before_at", cursor.createdAt);
    query.set("note_before_id", cursor.id);
  }
  return `/profile?${query.toString()}`;
}


/**
 * Кто открывает очередь: Admin в своём интерфейсе и тот, кто назначает и
 * замещает кураторов (`case.curator.assign` — то же условие, что у чтения
 * нагрузки и команды замещения). Просмотр роли — ни то, ни другое.
 */
function studentsQueueActor(actor: ActivePlatformActor) {
  const preview = isStaffPreview(actor);
  return { admin: actor.systemRole === "admin" && !preview, coverage: !preview && staffHasPermission(actor, "case.curator.assign") };
}

/**
 * Права редактора «Следующего шага» — одни для «Быстрого просмотра» очереди и
 * для дела студента (#1059): подсказка интерфейса, запись проверяет
 * `set_case_next_action_v1`.
 */
function nextStepEditor(actor: ActivePlatformActor): Readonly<{ input: NextStepAccessInput; recordScopes: readonly string[] }> {
  const scopes = actor.assignments.map((assignment) => assignment.scope);
  return {
    input: {
      admin: actor.systemRole === "admin" && !isStaffPreview(actor),
      preview: isStaffPreview(actor),
      routeManage: staffHasPermission(actor, "case.route.manage"),
      broadScope: scopes.some((scope) => scope.kind === "organization" || scope.kind === "department" || scope.kind === "direction"),
    },
    recordScopes: scopes.filter((scope) => scope.kind === "record" && scope.resourceKind === "student_case" && scope.key).map((scope) => scope.key!),
  };
}

/** Просмотр роли не пишет: подсказка права закрытия у него всегда «нет». */
function previewClosure(actor: ActivePlatformActor, closure: CaseClosure | null): CaseClosure | null {
  return closure && isStaffPreview(actor) ? { ...closure, canChange: false } : closure;
}

/**
 * «Студенты» как рабочая очередь (миграция 241, PLAN_CHANGES «Студенты» PR 2):
 * страница читает очередь, числа, задачи открытого дела и нагрузку кураторов,
 * а экран собирает `StudentsNextLazy` («Новый вид», единственный вид, #1327).
 */
async function studentsQueueInput(
  actor: ActivePlatformActor,
  parse: Exclude<ReturnType<typeof parseStudentsQueueParams>, Readonly<{ kind: "redirect" }>>,
  query: ProfileSearchParams,
  curatorsRead: Promise<readonly StudentPortalCuratorOption[]>,
): Promise<StudentsQueueScreenInput> {
  const params = parse.params;
  const [reads, curators] = await Promise.all([
    parse.kind === "invalid" ? null : Promise.all([
      readStudentsQueue(actor, params),
      params.open ? readStudentsOpenTasks(actor, params.open) : Promise.resolve(null),
      params.view === "curators" ? loadStudentsCoverage(actor, { ...query, ...params.coverage }, undefined) : Promise.resolve(null),
      // Просмотр роли не отвечает на передачу (действие его отклоняет) — блок не читаем.
      params.open && !isStaffPreview(actor) ? readStudentsHandoff(actor, params.open) : Promise.resolve(null),
      // «Завершить дело» / строка закрытого дела в панели (246); сбой — без действия.
      params.open ? readCaseClosure(actor, params.open).catch(() => null) : Promise.resolve(null),
    ]),
    curatorsRead,
  ]);
  const editor = nextStepEditor(actor);
  const now = new Date();
  return {
    params,
    invalid: parse.kind === "invalid",
    read: reads?.[0] ?? { page: null, counts: null, forbidden: false },
    actor: studentsQueueActor(actor),
    openTasks: reads?.[1] ?? null,
    coverage: reads?.[2] ?? null,
    handoff: reads?.[3] ?? null,
    closure: previewClosure(actor, reads?.[4] ?? null),
    today: dayInOrganizationTimezone(now),
    nowIso: now.toISOString(),
    curatorNames: curators.map(({ membershipId, displayName }) => ({ membershipId, displayName })),
    editor: editor.input,
    recordScopes: editor.recordScopes,
    createTask: !isStaffPreview(actor) && staffHasPermission(actor, "task.create"),
    requestIds: { nextStep: randomUUID(), coverage: randomUUID() },
  };
}

export default async function ProfilePart({
  searchParams,
}: {
  searchParams: Promise<ProfileSearchParams>;
}) {
  const actor = await requireV3PageActor("/profile");
  const params = await searchParams;
  const directoryParams = parseV3ProfileCaseDirectoryParams(params);
  // «Заявки» открывает только администратор (28.12.2026): присланная им ссылка на карточку не вернёт другого сотрудника в «Нет доступа».
  const requestsReturnTo = staffCanAccessRoute(actor, "/requests") ? parseRequestsReturnTo(singleSearchParam(params.returnTo)) : null;
  // «К списку студентов» возвращает тот же вид очереди, фильтры, страницу и строку.
  const studentsReturnTo = requestsReturnTo ? null : parseStudentsReturnTo(singleSearchParam(params.returnTo));
  // Карточка лида, открытая с доски, возвращает на неё в то же состояние.
  const pipelineReturnTo = requestsReturnTo || studentsReturnTo ? null : pipelineReturnFor(actor, singleSearchParam(params.returnTo));
  // Дело с «Воронки поступления» (06.11.2026): «Назад» возвращает на доску с её фильтрами.
  const boardReturnTo = requestsReturnTo || studentsReturnTo || pipelineReturnTo ? null : parseAdmissionsBoardReturnTo(singleSearchParam(params.returnTo));
  const listReturnTo = requestsReturnTo ?? studentsReturnTo ?? pipelineReturnTo ?? boardReturnTo;
  const directoryHref = studentsReturnTo ?? "/profile";
  const withRequestsReturn = (href: string) => listReturnTo
    ? `${href}${href.includes("?") ? "&" : "?"}returnTo=${encodeURIComponent(listReturnTo)}` : href;

  // Lead and Student Case are different canonical identities. A requested
  // value is never substituted with the first picker row, and the two query
  // parameters are never interpreted as each other.
  const leadParam = singleSearchParam(params.id);
  const caseParam = singleSearchParam(params.case);
  const hasLeadParam = params.id !== undefined;
  const hasCaseParam = params.case !== undefined;
  // Лид (не дело) без адреса возврата — назад на доску, где лиды и живут; в
  // меню подсвечена та же «Воронка продаж» (navigation.ts).
  const pipelineBackHref = pipelineReturnTo
    ?? (listReturnTo === null && leadParam && !hasCaseParam && staffCanAccessRoute(actor, PIPELINE_PATH)
      ? PIPELINE_PATH : null);
  const hasNoteBeforeAt = params.note_before_at !== undefined;
  const hasNoteBeforeId = params.note_before_id !== undefined;
  const noteBeforeAt = singleSearchParam(params.note_before_at);
  const noteBeforeId = singleSearchParam(params.note_before_id);
  const noteCursor = noteBeforeAt && noteBeforeId
    ? parsePlatformCaseNoteCursor(noteBeforeAt, noteBeforeId)
    : null;
  const invalidNoteCursor =
    hasNoteBeforeAt !== hasNoteBeforeId ||
    ((hasNoteBeforeAt || hasNoteBeforeId) &&
      (noteCursor === null || (!hasLeadParam && !hasCaseParam)));
  const hasActivityAt = params.activity_before_at !== undefined;
  const hasActivityId = params.activity_before_id !== undefined;
  const activityAt = singleSearchParam(params.activity_before_at);
  const activityId = singleSearchParam(params.activity_before_id);
  const activityCursor = activityAt && activityId
    ? parseProfileActivityCursor(activityAt, activityId) : null;
  const invalidActivityCursor = hasActivityAt !== hasActivityId ||
    ((hasActivityAt || hasActivityId) && (!activityCursor || (!hasLeadParam && !hasCaseParam)
      || singleSearchParam(params.tab) !== "history" || actor.presentationRole === "sales"));
  const invalidIdentityShape =
    (hasLeadParam && hasCaseParam) ||
    (hasLeadParam && !leadParam) ||
    (hasCaseParam && !caseParam) ||
    ((hasLeadParam || hasCaseParam) && directoryParams.active) ||
    invalidNoteCursor || invalidActivityCursor;
  // Обрезанный или чужой номер (`?case=abc`) читать нечем: это тот же «Профиль не найден», а не сбой чтения.
  const brokenId = [leadParam, caseParam].some((value) => value && parsePlatformRouteUuid(value) === null);
  const explicitTarget: ProfileRouteTarget | null = !invalidIdentityShape && !brokenId && leadParam
    ? { leadId: leadParam, studentCaseId: null }
    : !invalidIdentityShape && !brokenId && caseParam
      ? { leadId: null, studentCaseId: caseParam }
      : null;
  const hasExplicitTarget = hasLeadParam || hasCaseParam;
  const routeMode: V3ProfileRouteLoadMode<
    typeof directoryParams,
    ProfileRouteTarget
  > = invalidIdentityShape || brokenId
    ? { kind: "invalid" }
    : explicitTarget
      ? { kind: "target", target: explicitTarget }
      : { kind: "directory", params: directoryParams };
  // «Студенты» (25.09.2026): очередь дел миграции 241 для Admin и куратора с
  // полным чтением дел; Sales и просмотр роли «Продажи» (241 их не пускает)
  // остаются на прежнем чтении с ограниченным итогом передачи.
  const directoryMode = routeMode.kind === "directory";
  const queueMode = staffPresentationCan(actor, "admissions.read") && staffHasPermission(actor, "case.read.full");
  const queueParse = directoryMode && queueMode
    ? parseStudentsQueueParams(params, studentsQueueActor(actor))
    : null;
  // Прежние адреса (фасеты, сводка) и поиск по номеру дела — на новый адрес.
  if (queueParse?.kind === "redirect") redirect(queueParse.href);
  const { directory, view } = await loadV3ProfileRoute(routeMode, {
    readDirectory: (nextParams) => queueMode ? Promise.resolve(null) : readV3ProfileCaseDirectory(actor, nextParams),
    readTarget: (target) => readProfileTarget(actor, target, noteCursor,
      singleSearchParam(params.tab) === "history" ? { cursor: activityCursor } : undefined),
  });
  const missing = hasExplicitTarget && !view;
  // Вкладка приходит адресом, поэтому её нельзя брать на веру: чужое слово и
  // вкладка, которой у этого человека нет (`?tab=documents` у лида), открывают
  // обзор.
  // «Договор и оплата» есть и у того, кто подтверждает сделку лида вручную
  // (формы — наверху этой вкладки, Э8.4); та же сборка — в `Profile`.
  const tabAccess = view ? profileTabAccess(view.details.access, {
    financeConfirm: !isStaffPreview(actor) && !!view.sales?.handoff.caseId && staffHasPermission(actor, "finance.event.confirm"),
    gateForms: Boolean(view.sales && view.details.routeTarget.leadId && hasHandoffGateForms(view.sales.gate, isStaffPreview(actor))),
  }) : { documents: false, finance: false, studentProfile: false, contract: false };
  const requestedTab = resolveTab(
    singleSearchParam(params.tab),
    Boolean(view?.profile.student),
    tabAccess,
    Boolean(view?.details.admissions),
    view ? leadAnketaHasContent(view.profile, view.details) : true,
  );
  // Дело студента (06.11.2026): «Анкета» - раздел «Обзора». Прежний адрес `?tab=anketa` (уведомления, ссылки проверки
  // документов) читает «Обзор»; якорь `#case-anketa` ведёт к карточке «Анкета». Права те же, что у бывшей
  // вкладки: `resolveTab` их уже проверил.
  const tab = requestedTab === "anketa" && Boolean(view?.details.routeTarget.studentCaseId && view.details.admissions)
    ? "overview" : requestedTab;
  const anketaSection = Boolean(view?.details.routeTarget.studentCaseId && view.details.admissions);
  const hrefFor = (next: string) => view
    ? `${withRequestsReturn(buildV3ProfileHref(view.details.routeTarget, next))}${next === "anketa" && anketaSection ? "#case-anketa" : ""}`
    : directoryHref;
  const requestIds = {
    contract: randomUUID(),
    firstPayment: randomUUID(),
    override: randomUUID(),
    handoff: randomUUID(),
    platformAccess: randomUUID(),
    saleConditions: randomUUID(),
    wishesCard: randomUUID(),
    educationCard: randomUUID(),
    conditionsCard: randomUUID(),
  };
  const contractResult = parseContractResult(params);
  const contractRetry = parseContractRetry(params, contractResult);
  const notesOlderHref = view?.notes.page.nextCursor
    ? buildProfileNotesHref(view.details.routeTarget, view.notes.page.nextCursor)
    : null;
  const notesLatestHref = view && noteCursor
    ? buildProfileNotesHref(view.details.routeTarget)
    : null;
  // Имена кураторов нужны и делу, и меню «Куратор ▾» очереди: очередь
  // читается параллельно с ними. Читает тот, кто назначает кураторов (Admin и
  // `case.curator.assign`, миграция 248), — то же условие, что у вида очереди.
  const curatorsRead: Promise<Readonly<{ curators: readonly StudentPortalCuratorOption[]; available: boolean }>> =
    studentsQueueActor(actor).coverage &&
    (directoryMode || (view?.details.routeTarget.studentCaseId && view.details.admissions?.caseState === "pending"))
      ? listStudentPortalActiveCurators(actor).then((curators) => ({ curators, available: true }), () => ({ curators: [], available: false }))
      : Promise.resolve({ curators: [], available: true });
  // Дело студента (`?case=`, решение владельца 26.09.2026): строка очереди,
  // задачи, переписка — одним параллельным заходом с именами кураторов.
  const caseTarget = view?.details.routeTarget.studentCaseId && view.details.admissions
    ? { studentCaseId: view.details.admissions.studentCaseId, studentDisplayName: view.profile.person, state: view.details.admissions.caseState }
    : null;
  // Lead 360 (Э4, 27.09.2026): лид, а не дело. «Что дальше» правится прежней
  // формой решения доски — ей нужны этапы и, тому, кто назначает
  // ответственного, список сотрудников (то же чтение, что у доски).
  const leadSales = view && !caseTarget && view.details.routeTarget.leadId ? view.sales : null;
  const readsOwners = leadSales !== null && !isStaffPreview(actor)
    && staffHasPermission(actor, "lead.sales.workflow.manage") && staffHasPermission(actor, "lead.sales.owner.assign");
  // «Передача» (Э8.4) учитывает договор и платежи дела лида — то же чтение
  // 188 того же дела, что вкладка «Договор и оплата», и тому же, кому вкладка
  // их показывает (финансы дела); права проверяет само чтение.
  const leadAgreementCaseId = leadSales && tab === "overview" && tabAccess.finance
    ? view?.details.admissions?.studentCaseId ?? leadSales.handoff.caseId : null;
  // Звонки лида («Телефония Beeline KG», T5) — в окне этой страницы заметок; база сама решает, открыта ли
  // телефония в интерфейсе (`ui_enabled`, по умолчанию нет) и видит ли сотрудник этот лид.
  const leadCallsRead = leadSales && tab === "overview" && view && view.details.routeTarget.leadId
    ? readLeadCalls(actor, view.details.routeTarget.leadId, leadCallsWindow(view.notes.page, noteCursor)) : null;
  // Этап, ответственный и задачи в ленте — те же события, что в ленте чата (432), тем же окном; сбой — лента без них.
  const timelineWindow = view ? leadCallsWindow(view.notes.page, noteCursor) : null;
  const leadTimelineRead = leadSales && tab === "overview" && view?.details.routeTarget.leadId && timelineWindow
    ? readLeadTimelineEvents(actor, view.details.routeTarget.leadId, timelineWindow.since, timelineWindow.until) : null;
  // «Позвонить» («Телефония Beeline KG», T7): база сама решает, открыт ли набор этому сотруднику
  // (флаги, право, пауза) и сопоставлен ли он в ВАТС; нет права или сбой — кнопки нет, лид читается.
  const leadDialRead = leadSales && view && view.details.routeTarget.leadId ? readDialOptions(actor) : null;
  // Открытая задача по лиду (например «Перезвонить клиенту» после звонка): пока шага воронки нет, «Что дальше» называет
  // её, а не «Шаг не задан». Тот же `lead_staff_task_links`, что у «Задач по лиду»; сбой — как раньше, без неё.
  // Шапка «Что дальше» стоит над всеми вкладками, поэтому задачу читаем на любой, а не только на «Обзоре».
  const leadTasksRead = leadSales && view && view.details.routeTarget.leadId && !leadSales.lead.nextActionText
    && !isStaffPreview(actor) && staffHasPermission(actor, "staff.task.read")
    ? readLeadTaskLinks(actor, view.details.routeTarget.leadId).then((links) => links.rows, () => null) : null;
  const [curatorOptions, queueInput, caseWork, caseClosureRead, leadOwners, leadAgreement, leadCalls, leadDial, leadTasks, caseCabinet, caseTags, historyResults, leadTimeline] = await Promise.all([
    curatorsRead,
    queueParse ? studentsQueueInput(actor, queueParse, params, curatorsRead.then((read) => read.curators)) : null,
    // «История» дела (03.12.2026): журнал читает `readProfileTarget` той же вкладки, здесь — последнее сообщение переписки.
    // Читатель «Ждут куратора» без права на само дело (248/281) задач и переписки не читает.
    caseTarget ? readCaseWork(actor, caseTarget, {
      overview: tab === "overview", chat: tab === "history", assignOnly: view?.details.assignOnly === true,
    }) : null,
    // «Завершить дело» и строка закрытого дела (246); сбой чтения — прежнее «Дело закрыто» без действия.
    caseTarget ? readCaseClosure(actor, caseTarget.studentCaseId).catch(() => null) : null,
    // Сбой списка — форма остаётся с текущим ответственным (как у доски без списка).
    readsOwners ? readPipelineOwnerOptions(actor).catch(() => null) : null,
    // Сбой — полоса остаётся на подтверждении вручную и записи отчёта, ничего не угадывая.
    leadAgreementCaseId ? readCaseAgreement(actor, leadAgreementCaseId).catch(() => ({ status: "unavailable" as const })) : null,
    leadCallsRead,
    leadDialRead,
    leadTasksRead,
    // «Кабинет студента» (343, 388): состояние кабинета дела и дата последнего входа. Открывает кабинет и выдаёт новый
    // пароль Admin или любой куратор, который видит дело целиком (363, 374, 453), вне просмотра роли; кому именно можно, решает база (остальным она
    // отказывает, и карточки нет). Сбой — без карточки. Читается на любой вкладке: значок состояния стоит в шапке дела
    // над всеми вкладками (03.12.2026).
    caseTarget && !isStaffPreview(actor)
      && (actor.systemRole === "admin" || staffHasPermission(actor, "case.read.full"))
      ? readStudentCaseCabinet(actor, caseTarget.studentCaseId).catch(() => null) : null,
    // «Теги» дела (397): теги и список организации для «Сведений»; читатель — с `case.read.full`. Сбой — строки «Теги» нет.
    caseTarget && staffHasPermission(actor, "case.read.full")
      ? readCaseTagsForCase(actor, caseTarget.studentCaseId).catch(() => null) : null,
    // «История»: у строки о завершении задачи по студенту — её результат (только тому, кому открыта сама задача).
    caseTarget && tab === "history" && view?.activity
      ? readCaseHistoryResults(actor, caseTarget.studentCaseId, view.activity.page.events) : null,
    leadTimelineRead,
  ]);
  const caseClosure = previewClosure(actor, caseClosureRead);
  // Открыт ли Портал студента: «Документы» и «Вуз из каталога» говорят причину заранее. null — не прочитано.
  const portalOpen = caseCabinet ? caseCabinet.state === "open" : null;
  const caseCurators = curatorOptions.curators;
  const caseCuratorsAvailable = curatorOptions.available;
  // «Новый вид» (единственный вид, #1327): очередь «Студентов» из набора виджетов; экран сам
  // отдаёт `StudentsNextLazy` и ничего больше (дел и карточек в очереди нет).
  if (queueInput) return <StudentsNextLazy input={queueInput} />;

  // «Назначить замещение» в карточке (`panel=curator`): то же чтение замещения, что у «Нагрузки кураторов», по этому делу.
  // Куратор — из прочитанного дела, а не из адреса; замещать можно только в активном деле (иначе база откажет).
  const curatorPanelFor = singleSearchParam(params.panel) === "curator" && view?.details.admissions?.caseState === "active"
    ? caseWork?.row?.currentCuratorMembershipId ?? undefined : undefined;
  const curatorChange = caseTarget && curatorPanelFor && studentsQueueActor(actor).coverage ? {
    coverage: await loadStudentsCoverage(actor, { coverage_curator: curatorPanelFor, coverage_case: caseTarget.studentCaseId }, undefined),
    requestId: randomUUID(),
  } : null;
  const caseParts = view && caseTarget && caseWork ? (() => {
    const editor = nextStepEditor(actor);
    return caseWorkParts({
      actor,
      profile: view.profile,
      draft: view.details,
      sales: view.sales,
      work: caseWork,
      stepAccess: caseWork.row ? nextStepAccess(editor.input, caseWork.row, editor.recordScopes) : { kind: "read_only", reason: null },
      requestIds: {
        ...requestIds,
        step: randomUUID(),
        assignCurator: randomUUID(),
        direction: randomUUID(),
        note: randomUUID(),
      },
      notes: toProfileNotesSnapshot(view.notes.subject, view.notes.page),
      // «История» дела: заметки этой страницы (id — только для курсора) и журнал, прочитанный для этой вкладки. Журнала
      // нет — читателю он закрыт («Ждут куратора» без права на дело): «История» говорит это словами.
      history: tab === "history" ? {
        notes: view.notes.page.rows.map(({ caseNoteId, body, authorDisplayName, createdAt }) => ({ id: caseNoteId, body, authorDisplayName, createdAt })),
        notesMore: view.notes.page.nextCursor !== null,
        journal: view.activity
          ? { kind: "ready" as const, events: view.activity.page.events, next: view.activity.page.nextCursor, results: historyResults ?? undefined }
          : { kind: "forbidden" as const },
        cursors: { notes: noteCursor, activity: activityCursor },
        pageHref: (cursors) => {
          const query = new URLSearchParams();
          if (cursors?.notes) { query.set("note_before_at", cursors.notes.createdAt); query.set("note_before_id", cursors.notes.id); }
          if (cursors?.activity) { query.set("activity_before_at", cursors.activity.at); query.set("activity_before_id", cursors.activity.id); }
          const base = withRequestsReturn(buildV3ProfileHref(view.details.routeTarget, "history"));
          return query.size > 0 ? `${base}&${query}` : base;
        },
      } : null,
      curators: caseCurators,
      curatorsAvailable: caseCuratorsAvailable,
      cabinet: caseCabinet ? {
        ...caseCabinet, requestId: randomUUID(), resetRequestId: randomUUID(), portalOrigin: studentPortalOrigin(),
        ...caseAccountNamePrefill(view.profile.person, view.details.profileFields?.fields),
      } : null,
      closure: caseClosure,
      tags: caseTags ? { ...caseTags, requestIds: { add: randomUUID(), remove: randomUUID() } } : null,
      hrefFor,
      curatorChange,
    });
  })() : null;
  // Lead 360 (Э4, Э8.4): шапка «Этап · Что дальше», действия у заголовка
  // («⋯» — «Закрыть лид», 246) и «Обзор» в две колонки, как у дела.
  // «Тестовый лид» (385): пометка читается отдельно и только вне просмотра роли; не прочиталась — переключателя и метки нет.
  const profileLeadId = view && leadSales ? view.details.routeTarget.leadId : null;
  const leadIsTest = profileLeadId && !isStaffPreview(actor) ? ((await readTestLeadIds(actor, [profileLeadId]))?.has(profileLeadId) ?? null) : null;
  const leadParts = view && leadSales && view.details.routeTarget.leadId ? leadWorkParts({
    actor,
    profile: view.profile,
    draft: view.details,
    sales: leadSales,
    notes: toProfileNotesSnapshot(view.notes.subject, view.notes.page),
    notesOlderHref,
    notesLatestHref,
    requestIds: {
      ...requestIds,
      step: randomUUID(),
      note: randomUUID(),
      testFlag: randomUUID(),
    },
    isTest: leadIsTest,
    stages: decisionStages(readPipelineStages()),
    ownerOptions: leadOwners?.rows ?? [],
    ownerOptionsHaveMore: leadOwners?.hasNext ?? false,
    agreement: leadAgreement,
    calls: leadCalls,
    dial: leadDial,
    openTasks: leadTasks,
    timeline: leadTimeline,
    // Есть чат и право на переписку — колонка справа показывает его вместе со звонками, заметками и задачами.
    chat: staffPresentationCan(actor, "messaging.read") && leadSales.linkedConversations[0] ? (fallback, task) => (
      <Suspense fallback={<Skeleton className="h-96 w-full rounded-card @4xl:min-h-0 @4xl:flex-1" />}>
        <LeadChatFeed
          actor={actor}
          conversationId={leadSales.linkedConversations[0].conversationId}
          person={view.profile.person}
          extras={!isStaffPreview(actor) ? (
            <Suspense fallback={null}>
              <WebsiteLeadSubmissions actor={actor} leadId={profileLeadId!} scrollList />
            </Suspense>
          ) : null}
          task={task}
          fallback={fallback}
        />
      </Suspense>
    ) : null,
    channel: (
      <Suspense fallback={<span role="status" className="text-fg-2">Загружаем…</span>}>
        <LeadChannelFact actor={actor} leadId={view.details.routeTarget.leadId} requestId={randomUUID()} />
      </Suspense>
    ),
    // Лид без дела: направление, которое указали при создании, стоит в «Сведениях» — вкладки «Анкета» у такого лида нет.
    interest: !view.profile.student ? (
      <Suspense fallback={null}>
        <LeadInterestFact leadId={view.details.routeTarget.leadId} />
      </Suspense>
    ) : null,
    submissions: !isStaffPreview(actor) ? (
      <Suspense fallback={<p role="status" className="t-body-compact text-fg-2">Загружаем заявки с сайта…</p>}>
        <WebsiteLeadSubmissions actor={actor} leadId={view.details.routeTarget.leadId} scrollList />
      </Suspense>
    ) : null,
    hrefFor,
    now: new Date(),
  }) : null;
  // «Новый вид»: части `caseWorkParts` / `leadWorkParts` в новой раскладке.
  const caseNext = caseParts?.next ? caseNextParts(caseParts.next, caseParts.actions, tab) : null;
  const nextParts = caseNext ?? (leadParts ? leadNextParts(leadParts.next) : null);
  // «Похоже на» (#1198, пункт 2): номер лида или дела записан как телефон родителя в анкете другого студента.
  // Только подсказка, ничего не объединяется; что показать именно этому сотруднику, решает база (миграция 306):
  // читаемые дела со ссылкой, а для дела, которого он не читает (менеджер продаж), только факт совпадения.
  const lookalikeSubject: ParentPhoneSubject | null = caseParts && caseTarget ? { studentCaseId: caseTarget.studentCaseId }
    : leadParts && view?.details.routeTarget.leadId ? { leadId: view.details.routeTarget.leadId } : null;
  // Закрытый лид детальное чтение 093 не отдаёт: Lead 360 читает его из
  // «Закрытых» (246) и показывает строку «Закрыт · причина · дата».
  const closedLead: ClosedLeadRow | null = missing && explicitTarget?.leadId && staffPresentationCan(actor, "sales.read")
    ? await readClosedLeads(actor, { leadId: explicitTarget.leadId, limit: 1 }).then((page) => page.rows[0] ?? null, () => null)
    : null;

  // Возврат из дела — тот же вид списка (`returnTo` #1059): «Студенты» или «Заявки».
  const caseBack = caseParts ? (
    <Link href={requestsReturnTo ?? boardReturnTo ?? directoryHref} className="inline-flex min-h-11 items-center gap-1.5 t-label text-fg-2 hover:text-fg hover:underline hover:underline-offset-4">
      <Icon name="arrow-left" size={16} />
      {requestsReturnTo ? "Заявки" : boardReturnTo ? "Воронка поступления" : "Студенты"}
    </Link>
  ) : undefined;
  // Закрытый лид: тот же возврат над заголовком, что у дела (не красная ссылка
  // в теле). Пришли из «Закрытых лидов» — туда и называем.
  // Lead 360: возврат над заголовком, как у дела (не красная ссылка в теле).
  const leadBack = leadParts ? (
    <Link href={requestsReturnTo ?? pipelineBackHref ?? directoryHref} className="inline-flex min-h-11 items-center gap-1.5 t-label text-fg-2 hover:text-fg hover:underline hover:underline-offset-4">
      <Icon name="arrow-left" size={16} />
      {requestsReturnTo ? "Заявки" : pipelineBackHref ? "Воронка продаж" : "Студенты"}
    </Link>
  ) : undefined;
  const closedLeadBack = closedLead ? (
    <Link href={requestsReturnTo ?? pipelineBackHref ?? directoryHref} className="inline-flex min-h-11 items-center gap-1.5 t-label text-fg-2 hover:text-fg hover:underline hover:underline-offset-4">
      <Icon name="arrow-left" size={16} />
      {requestsReturnTo ? "К списку заявок"
        : pipelineReturnTo && isClosedLeadsReturn(pipelineReturnTo) ? closureWords.lead.backToClosed
          : pipelineBackHref ? closureWords.lead.backToBoard : "К списку студентов"}
    </Link>
  ) : undefined;

  const title = view ? leadDisplayName(view.profile.source, view.profile.person, view.profile.phone)
    : closedLead ? closedLead.name ?? "Лид без имени" : "Студенты";
  // «Новый вид» рисует и закрытый лид, и «не найден» вокруг карточки (явный адрес лида или дела), не только живую карточку.
  const nextCard = nextParts !== null || closedLead !== null || invalidIdentityShape || missing;
  const content = (
    <div className={nextCard ? "space-y-4" : "space-y-6"}>
      {directory ? (
        <StudentsDirectoryFallback directory={directory} params={directoryParams} />
      ) : null}
      {view ? (
        <>
          {caseParts || leadParts ? null : <Link
            className="inline-flex min-h-11 items-center t-label text-fg-2 underline underline-offset-4 hover:text-fg"
            href={requestsReturnTo ?? pipelineBackHref ?? directoryHref}
          >
            {requestsReturnTo ? "К списку заявок" : pipelineBackHref ? "К воронке продаж" : "К списку студентов"}
          </Link>}
          {!leadParts && view.details.routeTarget.leadId && !isStaffPreview(actor) ? <Suspense fallback={<p role="status" className="text-sm text-fg-2">Загружаем заявки с сайта…</p>}>
            <WebsiteLeadSubmissions actor={actor} leadId={view.details.routeTarget.leadId} />
          </Suspense> : null}
          {lookalikeSubject && !isStaffPreview(actor) ? <Suspense fallback={null}>
            <ParentPhoneLookalikes actor={actor} subject={lookalikeSubject} />
          </Suspense> : null}
          <Profile
            key={[actor.organizationId, actor.authUserId, actor.systemRole, actor.presentationRole,
              view.details.routeTarget.studentCaseId ? `case:${view.details.routeTarget.studentCaseId}` : `lead:${view.details.routeTarget.leadId}`].join(":")}
            profile={view.profile}
            universityProgramsTab={tab === "route" ? <UniversityProgramsTab actor={actor} draft={view.details} routeHref={hrefFor("route")}
              packetsInitiallyOpen={singleSearchParam(params.panel) === "packets"}
              packetApplicationId={singleSearchParam(params.packet_application) ?? null} portalOpen={portalOpen} nextUi={nextParts !== null} /> : undefined}
            caseHeader={nextParts?.header ?? caseParts?.header ?? leadParts?.header ?? undefined}
            caseOverview={nextParts?.overview ?? caseParts?.overview ?? leadParts?.overview ?? undefined}
            caseOverviewWith={nextParts?.overviewWith}
            caseHistory={caseNext?.history ?? undefined}
            nextUi={nextParts !== null}
            portalOpen={portalOpen}
            draft={view.details}
            sales={view.sales}
            actor={actor}
            organizationId={actor.organizationId}
            requestIds={requestIds}
            noteRequestId={randomUUID()}
            notes={toProfileNotesSnapshot(view.notes.subject, view.notes.page)}
            notesOlderHref={notesOlderHref}
            notesLatestHref={notesLatestHref}
            contractResult={contractResult}
            contractRetry={contractRetry}
            tab={requestedTab}
            hrefFor={hrefFor}
          />
        </>
      ) : closedLead ? (
        <ClosedLeadNext row={closedLead} readOnly={isStaffPreview(actor)} />
      ) : invalidIdentityShape || missing ? (
        <EmptyState
          tone="danger"
          title={invalidIdentityShape ? "Ссылка на профиль некорректна." : "Профиль не найден или недоступен вам."}
          action={<Link href={requestsReturnTo ?? boardReturnTo ?? directoryHref} className="inline-flex min-h-11 items-center t-label text-fg-2 underline underline-offset-4 hover:text-fg">
            {requestsReturnTo ? "К списку заявок" : boardReturnTo ? "К воронке поступления" : "К списку"}
          </Link>}
        />
      ) : null}
    </div>
  );
  return nextCard ? (
    <ProfileNextShell title={title} actions={nextParts?.actions} back={caseBack ?? leadBack ?? closedLeadBack}>{content}</ProfileNextShell>
  ) : (
    <PartShell title={title}
      action={caseParts?.actions ?? leadParts?.actions} dense={caseParts !== null || leadParts !== null}
      back={caseBack ?? leadBack ?? closedLeadBack}>
      {content}
    </PartShell>
  );
}
