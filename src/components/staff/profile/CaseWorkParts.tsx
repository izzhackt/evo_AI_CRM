import Link from "next/link";
import type { ReactNode } from "react";

import { Icon } from "@/components/icons";
import { isStaffPreview, staffHasPermission, staffPresentationCan } from "@/lib/platform-access";
import type { ActivePlatformActor } from "@/lib/platform-auth";
import type { CaseClosure } from "@/lib/platform-closure-contract";
import type { StudentCaseCabinet } from "@/lib/student-account-contract";
import { cabinetWords } from "@/lib/v3/cabinet-wording";
import { caseDocumentsAwaitCurator } from "@/lib/v3/case-access-contract";

import { ApplicationDecision } from "../admissions/StudentApplications";
import { studentsHandoffPending, type NextStepAccess } from "../students/students-queue-view";
import { TaskComposerDialog } from "../tasks/TaskComposerDialog";
import { TaskComposerContextMark } from "../tasks/task-composer-context";
import { DIRECTION_LABELS } from "./admissions-view";
import { CaseAcceptDrawer } from "./CaseAcceptDrawer";
import { CaseCabinetAccount } from "./CaseCabinetAccount";
import { CASE_CABINET_ID, cabinetCardView } from "./cabinet-card-view";
import { CaseHeader, type CaseHeaderInput } from "./CaseHeader";
import { CaseMoreMenu } from "./CaseMoreMenu";
import { CaseOverview, type CaseOverviewInput } from "./CaseOverview";
import { CaseSaleData, CaseSaleUnavailable } from "./CaseSaleData";
import { LeadNoteComposer } from "./LeadNoteComposer";
import {
  caseApplicationLines,
  caseChecklistCounts,
  caseContacts,
  caseMomentLabel,
  casePrimaryAction,
  caseSaleBlocks,
  caseSaleSummary,
  type CaseWorkRead,
} from "./case-work-view";
import { CuratorChangeSheet } from "./CuratorChangeSheet";
import { caseHistory, type CaseHistoryCursors, type CaseHistoryJournal, type CaseHistoryNote } from "./case-history-view";
import { CaseHistoryNext } from "./next/tabs/CaseHistoryNext";
import type { StudentsCoverage } from "./students-coverage-view";
import { SalesOverview } from "./tabs";
import { tabsFor, type PersonProfile, type ProfileDraft, type ProfileNotesSnapshot, type ProfileSalesRequestIds, type ProfileSalesSnapshot } from "./types";

/** Переход, который выглядит как спокойная кнопка: 44 px, рамка контрола, без красного (как у Lead 360). */
const ACTION_LINK = "inline-flex min-h-11 items-center gap-1.5 rounded-ctl border border-control-edge bg-surface px-3 t-label text-fg-2 hover:bg-surface-2 hover:text-fg";
/** Вторичное действие у заголовка: на телефоне — значок 44 px (имя остаётся для чтения с экрана), от `sm` — со словом. */
const ICON_ACTION = `${ACTION_LINK} min-w-11 justify-center`;
export type CaseWorkPartsInput = Readonly<{
  actor: ActivePlatformActor;
  profile: PersonProfile;
  draft: ProfileDraft;
  sales: ProfileSalesSnapshot | null;
  work: CaseWorkRead;
  stepAccess: NextStepAccess;
  requestIds: ProfileSalesRequestIds & Readonly<{ step: string; assignCurator: string; note: string; direction?: string }>;
  notes: ProfileNotesSnapshot;
  /**
   * Вкладка «История» (`tab=history`): страница заметок с id (только для курсора), страница журнала дела, с каких
   * курсоров читали и адрес страницы по курсорам (null — первая страница); null — открыта другая вкладка.
   */
  history?: Readonly<{
    notes: readonly CaseHistoryNote[];
    notesMore: boolean;
    journal: CaseHistoryJournal;
    cursors: CaseHistoryCursors;
    pageHref: (cursors: CaseHistoryCursors | null) => string;
  }> | null;
  curators: readonly Readonly<{ membershipId: string; displayName: string }>[];
  curatorsAvailable: boolean;
  /** «Кабинет студента» (343, 388): кабинет у дела и данные формы; читают Admin и куратор этого дела вне просмотра роли, null — не прочитано. */
  cabinet?: (StudentCaseCabinet & Readonly<{
    requestId: string; resetRequestId: string; firstName: string; lastName: string; portalOrigin: string;
  }>) | null;
  /** Закрытие дела (246) для шапки и «⋯»; null — не прочитано. */
  closure?: CaseClosure | null;
  hrefFor: (tab: string) => string;
  /** `?panel=sales`: раскрыть «Данные продажи» (переход из «Договор и оплата»). */
  salesDataOpen: boolean;
  /** `?panel=curator`: открыта панель «Сменить куратора» — прочитанное замещение по делу; null — панель закрыта. */
  curatorChange?: Readonly<{ coverage: StudentsCoverage; requestId: string }> | null;
}>;

/**
 * То, из чего «Новый вид» собирает карточку дела: те же входы шапки и «Обзора» и отметка контекста задач, что
 * получает прежний вид. Чтений и прав здесь нет - данные одни, меняется только разметка (`CaseNext`).
 */
export type CaseNextSource = Readonly<{
  name: string;
  /** `TaskComposerContextMark`: «Создать задачу» меню и Ctrl+K на странице дела - с этим делом. */
  mark: ReactNode;
  header: CaseHeaderInput;
  overview: CaseOverviewInput;
  /** «История» дела (`CaseHistoryNext`); null — вкладка «История» не открыта. */
  history: ReactNode;
}>;

/**
 * Student 360 (`?case=`, Э4, 27.09.2026) по образцу Lead 360 (#1078) из уже
 * прочитанных данных — три части страницы:
 *
 * - `actions` — у заголовка: одно главное действие по состоянию
 *   (`casePrimaryAction`: «Принять дело» с панелью ответа на передачу),
 *   «Написать», «Задача по делу» и «⋯» («Завершить дело»);
 * - `header` — над вкладками: этап (дорожка этапа), «Что дальше»,
 *   состояние, значок «Кабинет», назначение куратора делу, которое его ждёт;
 * - `overview` — «Обзор»: работа слева, карточка «Кабинет студента» и «Сведения» справа;
 * - `history` — «История»: новая заметка и одна хронология заметок, журнала и переписки.
 *
 * Права — подсказки интерфейса, те же, что у прежних блоков этих команд;
 * каждую запись проверяет сервер. Сборка без запросов: её вызывают страница и
 * статический рендер с синтетикой.
 */
export function caseWorkParts(input: CaseWorkPartsInput): Readonly<{ header: ReactNode; overview: ReactNode; actions: ReactNode; next: CaseNextSource | null }> {
  const { actor, profile, draft, sales, work } = input;
  const admissions = draft.admissions;
  if (!admissions) return { header: null, overview: null, actions: null, next: null };
  const caseId = admissions.studentCaseId;
  const preview = isStaffPreview(actor);
  // Читатель «Ждут куратора» (248/281): назначает куратора, а задачи и заметки дела база ему не даст.
  const assignOnly = draft.assignOnly === true;
  const admin = actor.systemRole === "admin" && !preview;
  const tabs = tabsFor(profile.student, {
    ...draft.access,
    finance: draft.access.finance || (!preview && !!sales?.handoff.caseId && staffHasPermission(actor, "finance.event.confirm")),
  }, true).map((tab) => tab.key);
  const salesVisible = sales !== null && staffPresentationCan(actor, "sales.read");
  const messagesHref = `/messages?case=${encodeURIComponent(caseId)}`;

  // «Кабинет студента» (03.12.2026): состояние считает `cabinetCardView` из прочитанного — кабинет из базы (343, дата входа
  // с 388; он приходит тем, кому база его отдала: админу и куратору этого дела, 363/374, вне просмотра роли) и регистрация
  // студента. Нет чтения и нет регистрации, которая ждёт решения, — нет и карточки. Действие — один клиентский блок на
  // одном месте: показанный пароль виден один раз и переживает обновление карточки. Письма-приглашения из карточки убраны.
  const application = draft.studentApplication;
  const cabinetCard = cabinetCardView({
    caseState: admissions.caseState,
    cabinet: preview ? null : input.cabinet ?? null,
    application: application ? { status: application.status, decisionReason: application.decisionReason } : null,
    canDecide: !preview && sales !== null,
    today: work.today,
  });
  const cabinetAction = cabinetCard === null ? null
    : cabinetCard.action === "decide" && application ? (
      <ApplicationDecision application={application} requestId={input.requestIds.platformAccess} quiet flat registration />
    ) : (cabinetCard.action === "open" || cabinetCard.action === "reset") && input.cabinet ? (
      <CaseCabinetAccount studentCaseId={caseId} requestId={input.cabinet.requestId} firstName={input.cabinet.firstName}
        lastName={input.cabinet.lastName} portalOrigin={input.cabinet.portalOrigin} mode={cabinetCard.action}
        reset={{
          requestId: input.cabinet.resetRequestId, login: input.cabinet.login, email: input.cabinet.email,
          label: cabinetCard.resetLabel ?? cabinetWords.reset.forSignedIn,
        }} />
    ) : null;
  const cabinet = cabinetCard ? { view: cabinetCard, action: cabinetAction } : null;

  // --- Действия у заголовка ------------------------------------------------
  const handoff = draft.handoffAcknowledgement;
  const primary = casePrimaryAction({ handoffPending: handoff !== null && studentsHandoffPending(handoff), preview });
  // «Создать задачу» меню и Ctrl+K на странице дела — с этим делом (Э7).
  const caseAssignees = work.tasks.kind === "ready" ? work.tasks.assignees : [];
  const taskAllowed = !preview && !assignOnly && staffHasPermission(actor, "task.create");
  const closable = input.closure?.state === "active" && input.closure.canChange;
  // Направление дела словом - из снимка дела (290: он отдаёт `admissions_direction`); не выбрано - null.
  const direction = admissions.direction ? DIRECTION_LABELS[admissions.direction] : null;
  // «Задать направление» / «Сменить» (292): тому, кто назначает кураторов (Admin и руководитель поступления,
  // `case.curator.assign`), у дела не закрытого и с версией из строки очереди (без неё записать нечем -
  // версия не выдумывается); просмотр роли ничего не пишет. Читатель «Ждут куратора» (`assignOnly`, 248/281)
  // дело читает ради назначения куратора, права `case.read.full` на само дело у него нет, а команда начинается с
  // этого права: ему действие не показывается (сервер ответил бы отказом). Регламент, право и версию проверяет сервер.
  const directionAction = !preview && !assignOnly && staffHasPermission(actor, "case.curator.assign") && input.requestIds.direction
    && work.row !== null && admissions.caseState !== "closed"
    ? { current: admissions.direction ?? null, expectedVersion: work.row.admissionsVersion, requestId: input.requestIds.direction }
    : null;
  // Контекст панели «Принять дело» — из уже прочитанного (передача, направление, шаг, продажа).
  const acceptContext = {
    handedOffBy: draft.handedOffBy ? { ...draft.handedOffBy, label: caseMomentLabel(draft.handedOffBy.at, work.today) } : null,
    direction,
    step: work.row ? work.row.nextAction : profile.nextAction,
    sale: salesVisible && sales ? { manager: sales.lead.currentOwnerDisplayName, nextAction: sales.lead.nextActionText } : null,
  };
  const actions = (
    <div className="flex flex-wrap items-center gap-2" data-testid="v3-case-actions">
      {primary === "accept" && handoff ? <CaseAcceptDrawer name={profile.person} snapshot={handoff} context={acceptContext} /> : null}
      {work.chat.kind !== "forbidden" ? (
        <Link href={messagesHref} className={ICON_ACTION} title="Написать">
          <Icon name="message-circle" size={18} className="shrink-0" />
          <span className="sr-only sm:not-sr-only">Написать</span>
        </Link>
      ) : null}
      {taskAllowed ? (
        // Не «Создать задачу»: так называется общее действие меню в том же экране.
        <TaskComposerDialog
          participants={[]} actorMembershipId={actor.membershipId} actor={actor} day={work.today}
          staffAllowed={false} caseAllowed
          initialCase={{ id: caseId, name: profile.person }}
          initialCaseAssignees={caseAssignees}
          triggerClassName={ICON_ACTION} triggerTitle="Задача по делу" triggerTestId="v3-case-task"
          triggerChildren={<>
            <Icon name="check-square" size={18} className="shrink-0" />
            <span className="sr-only sm:not-sr-only">Задача по делу</span>
          </>}
        />
      ) : null}
      <CaseMoreMenu
        studentCaseId={caseId}
        name={profile.person}
        expectedVersion={closable && input.closure ? input.closure.admissionsVersion : ""}
        closable={closable}
        // Задачи прочитаны на любой вкладке; сбой чтения — числа нет, окно скажет правило без числа.
        openTasks={work.tasks.kind === "ready" ? work.tasks.tasks.length : null}
      />
    </div>
  );

  const mark = (
    <TaskComposerContextMark value={{
      case: { id: caseId, name: profile.person },
      caseAssignees: caseAssignees.map(({ membershipId, displayName }) => ({ membershipId, displayName })),
    }} />
  );
  const headerInput: CaseHeaderInput = {
    studentCaseId: caseId,
    state: admissions.caseState,
    fallbackStep: profile.nextAction,
    financeStop: profile.financeStop,
    work,
    stepAccess: input.stepAccess,
    stepRequestId: input.requestIds.step,
    coverage: !preview && staffHasPermission(actor, "case.curator.assign"),
    curators: input.curators,
    assignCuratorRequestId: input.requestIds.assignCurator,
    closure: input.closure ?? null,
    acceptShown: primary === "accept" && handoff !== null,
    // Значок «Кабинет» ведёт к карточке на «Обзоре»: с других вкладок — переходом, на «Обзоре» — якорем.
    cabinet: cabinetCard ? { word: cabinetCard.word, tone: cabinetCard.tone, href: `${input.hrefFor("overview")}#${CASE_CABINET_ID}` } : null,
  };
  const header = (<>
    {mark}
    <CaseHeader {...headerInput} />
  </>);

  // --- История -------------------------------------------------------------
  const tabHref = (tab: (typeof tabs)[number]) => tabs.includes(tab) ? input.hrefFor(tab) : null;
  const applicationLines = caseApplicationLines(admissions.applications);
  // Та же заметка, что у Lead 360 (Э4): то же действие, субъект и предел; просмотр роли не пишет,
  // читатель «Ждут куратора» тоже (`create_case_note` ему отвечает 42501).
  const noteComposer = preview || assignOnly ? null : (
    <LeadNoteComposer key={`${input.notes.subject.leadId ?? ""}:${input.notes.subject.studentCaseId ?? ""}`}
      subject={input.notes.subject} requestId={input.requestIds.note} />
  );
  const historySource = input.history ?? null;
  const historyView = historySource ? caseHistory({
    notes: { rows: historySource.notes, more: historySource.notesMore },
    journal: historySource.journal,
    cursors: historySource.cursors,
    chat: work.chat,
    // Строка ведёт к своему объекту: те же адреса вкладок с возвратом, что у «Сведений».
    links: { overview: input.hrefFor("overview"), route: tabHref("route"), money: tabHref("money"), documents: tabHref("documents"), messages: messagesHref },
    applications: applicationLines,
    // Убранные пункты (бывшая «История удалённых пунктов» на «Документах»): только у того, кто читает документы дела.
    removedDocuments: draft.access.documents
      ? draft.documents.flatMap((group) => group.kind === "removed" ? group.items : []) : [],
  }) : null;
  const history = historySource && historyView ? (
    <CaseHistoryNext profile={profile} history={historyView} composer={noteComposer} today={work.today}
      olderHref={historyView.older ? historySource.pageHref(historyView.older) : null}
      latestHref={historySource.cursors.notes || historySource.cursors.activity ? historySource.pageHref(null) : null} />
  ) : null;

  // «Данные продажи»: у дела с лидом продаж - прежние формы; у дела прямого студента лид для чтения закрыт
  // (`converted`), условия приходят отдельным чтением дела (290) и видны только чтением, пустое не рисуется.
  const saleBlocks = salesVisible && sales ? [] : draft.saleConditions ? caseSaleBlocks(draft.saleConditions) : [];
  const salesData = salesVisible && sales
    ? <SalesOverview profile={profile} sales={sales} draft={draft} actor={actor} requestIds={input.requestIds} quiet groups />
    : saleBlocks.length > 0 ? <CaseSaleData blocks={saleBlocks} />
      : draft.saleConditionsUnavailable === true ? <CaseSaleUnavailable /> : null;
  const salesDataSummary = salesVisible && sales
    ? sales.lead.currentOwnerDisplayName ?? "менеджер не назначен"
    : saleBlocks.length > 0 ? caseSaleSummary(saleBlocks) : "не прочитаны";

  const overviewInput: CaseOverviewInput = {
    studentCaseId: caseId,
    work,
    handoff,
    taskPermissions: {
      actorMembershipId: actor.membershipId, admin, preview,
      staffComplete: staffHasPermission(actor, "staff.task.complete"), staffEdit: staffHasPermission(actor, "staff.task.edit"),
      caseManage: staffHasPermission(actor, "task.manage"), caseAssign: staffHasPermission(actor, "task.assign"),
    },
    documents: draft.access.documents ? caseChecklistCounts(draft.documents) : null,
    documentsAwaitCurator: caseDocumentsAwaitCurator(admissions.caseState),
    applications: applicationLines,
    payment: draft.access.finance ? { percent: draft.paidPercent, remaining: draft.remaining, financeStop: profile.financeStop } : null,
    // Клиент лида, если лид прочитан; дело прямого студента лида для чтения не имеет — тогда поля анкеты.
    contacts: caseContacts({ phone: profile.phone, email: profile.email }, draft.profileFields),
    direction,
    directionAction,
    curator: {
      name: draft.responsible,
      membershipId: work.row?.currentCuratorMembershipId ?? null,
      coverage: !preview && staffHasPermission(actor, "case.curator.assign"),
      // Панель замещения — только у активного дела; у остальных ссылка ведёт в «Нагрузку кураторов», как раньше.
      change: admissions.caseState === "active" ? curatorChangeLink(input, work.row?.currentCuratorMembershipId ?? null, work.today) : null,
    },
    handedOffBy: draft.handedOffBy ?? null,
    cabinet,
    sales: salesVisible && sales ? { manager: sales.lead.currentOwnerDisplayName, nextAction: sales.lead.nextActionText } : null,
    salesData,
    salesDataSummary,
    salesDataOpen: input.salesDataOpen,
    handoffEditable: !preview && !assignOnly && input.stepAccess.kind === "edit",
    hrefs: {
      documents: tabHref("documents"),
      route: tabHref("route"),
      money: tabHref("money"),
      messages: messagesHref,
    },
  };
  const overview = <CaseOverview {...overviewInput} />;
  return { header, overview, actions, next: { name: profile.person, mark, header: headerInput, overview: overviewInput, history } };
}

/**
 * «Сменить куратора» в карточке: адрес этой же карточки на «Обзоре» с панелью (`panel=curator`) и сама панель, когда
 * адрес её открыл. Нет куратора — нечего менять (ссылка ведёт в «Нагрузку»).
 */
function curatorChangeLink(input: CaseWorkPartsInput, curatorId: string | null, today: string) {
  if (!curatorId) return null;
  const [base] = input.hrefFor("overview").split("#");
  const closeHref = base ?? input.hrefFor("overview");
  // Куратора страница берёт из самого дела: в адресе только то, что панель открыта.
  const href = `${closeHref}${closeHref.includes("?") ? "&" : "?"}panel=curator`;
  const sheet = input.curatorChange
    ? <CuratorChangeSheet coverage={input.curatorChange.coverage} requestId={input.curatorChange.requestId} today={today} closeHref={closeHref} />
    : null;
  return { href, sheet };
}
