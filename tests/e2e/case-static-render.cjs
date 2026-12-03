"use strict";

// CJS-скрипт с runtime require-hook'ом (Module._extensions): компиляция
// .ts/.tsx на лету возможна только через require, ESM-import здесь не
// применим по построению (тот же приём, что в students-static-render.cjs).
/* eslint-disable @typescript-eslint/no-require-imports */

/**
 * Статический рендер дела студента (`/profile?case=…`, решение владельца
 * 26.09.2026 «сначала работа»).
 *
 * Рендерит НАСТОЯЩУЮ сборку страницы дела — `caseWorkParts` (строка фактов
 * под именем и «Обзор»), `Profile` с вкладками, `PartShell` с возвратом и
 * `AppShell` — с СИНТЕТИЧЕСКИМИ данными: имена, числа и дела выдуманы для
 * проверки вёрстки и не являются записями EVO. Живой Supabase, права и
 * данные этот рендер не проверяет.
 *
 *   node tests/e2e/case-static-render.cjs --json
 *     → stdout: JSON [{ name, html }] — разметка сценариев без оболочки
 *       (для tests/v3-case-work.test.mjs).
 *   node tests/e2e/case-static-render.cjs --screenshots [outDir] [--compare-root=<dir>]
 *     → страницы с AppShell, CSS из globals.css + staff.css (Tailwind v4 через
 *       @tailwindcss/postcss, как в сборке) и снимки Playwright Chromium
 *       1440×900, 1280×800 и 390×844 в outDir (по умолчанию .impeccable/review,
 *       не коммитится), файлы `case-*.png`. Страница не гидратируется: окно шага и
 *       раскрытия работают на атрибутах браузера (popover, details).
 *
 *     Снимок делается после загрузки картинок (логотип next/image — lazy) и
 *     шрифтов. Во весь рост меню разделов на время снимка статично: иначе
 *     липкая колонка высотой в экран обрывается на 900 px. Раскрытые разделы
 *     («Настроить», «Данные продажи») снимаются экраном, прокрученным к
 *     разделу, и во весь рост.
 *
 *     Вид лида (`?id=…`, Э4 — позже) рендерится тем же `Profile` без частей
 *     дела (без «Заявок с сайта» — это отдельное чтение): `case-lead-1440.png`.
 *     С `--compare-root=<dir>` (дерево другой ревизии со ссылкой node_modules,
 *     например `git archive origin/main src public/brand`) тот же вид лида
 *     рендерится и из него — `case-lead-main-1440.png`; разметка и пиксели
 *     сравниваются побайтно, отличия разметки названы в выводе.
 */

const { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } = require("node:fs");
const Module = require("node:module");
const { join, resolve } = require("node:path");
const { pathToFileURL } = require("node:url");
const ts = require("typescript");

const ROOT = resolve(__dirname, "../..");
const compareArg = process.argv.find((arg) => arg.startsWith("--compare-root="));
const COMPARE_ROOT = compareArg ? realpathSync(resolve(compareArg.slice("--compare-root=".length))) : null;

// --- require-hook: .ts/.tsx компилируются TypeScript'ом в CJS ---------------
// Имя файла обязательно: иначе обобщённая стрелка `<T,>(…)` в .ts читается как JSX.
const compile = (source, fileName) =>
  ts.transpileModule(source, {
    fileName,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  }).outputText;

for (const extension of [".ts", ".tsx"]) {
  Module._extensions[extension] = (module, filename) => {
    module._compile(compile(readFileSync(filename, "utf8"), filename), filename);
  };
}
Module._extensions[".png"] = (module, filename) => {
  module.exports = { src: pathToFileURL(filename).href, width: 1843, height: 842 };
};
// CSS-модули: имя класса — сам ключ (стили страницы приходят из globals.css и staff.css).
Module._extensions[".css"] = (module) => {
  module.exports = new Proxy({}, { get: (_target, key) => (typeof key === "string" ? key : undefined) });
};

const originalResolve = Module._resolveFilename;
Module._resolveFilename = function patchedResolve(request, ...rest) {
  if (request === "server-only") {
    return originalResolve.call(this, join(ROOT, "node_modules/server-only/empty.js"), ...rest);
  }
  if (typeof request === "string" && request.startsWith("@/")) {
    // Модули дерева сравнения берут `@/` из своего дерева, а не из этой ветки.
    const parent = rest[0];
    const root = COMPARE_ROOT && parent?.filename?.startsWith(`${COMPARE_ROOT}/`) ? COMPARE_ROOT : ROOT;
    const base = join(root, "src", request.slice(2));
    for (const candidate of [base, `${base}.ts`, `${base}.tsx`]) {
      if (existsSync(candidate)) return originalResolve.call(this, candidate, ...rest);
    }
    return originalResolve.call(this, base, ...rest);
  }
  return originalResolve.call(this, request, ...rest);
};

const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { AppRouterContext } = require("next/dist/shared/lib/app-router-context.shared-runtime");
const { PathnameContext, SearchParamsContext } = require("next/dist/shared/lib/hooks-client-context.shared-runtime");
const { ImageConfigContext } = require("next/dist/shared/lib/image-config-context.shared-runtime");
const { imageConfigDefault } = require("next/dist/shared/lib/image-config");

const { caseWorkParts } = require(join(ROOT, "src/components/staff/profile/CaseWorkParts.tsx"));
const { Profile } = require(join(ROOT, "src/components/staff/profile/Profile.tsx"));
const { buildV3ProfileHref } = require(join(ROOT, "src/components/staff/profile/types.ts"));
const workView = require(join(ROOT, "src/components/staff/profile/case-work-view.ts"));
const queueView = require(join(ROOT, "src/components/staff/students/students-queue-view.ts"));
const closureUi = require(join(ROOT, "src/components/staff/closure/Closure.tsx"));
const { placeMenu } = require(join(ROOT, "src/components/staff/board/menu-position.ts"));

// --- синтетические данные ---------------------------------------------------
// «Сегодня» — среда 23.09.2026 по Бишкеку (как в статическом рендере «Студентов»).
const TODAY = "2026-09-23";
const NOW = queueView.bishkekNoon(TODAY);
const ORG = "eeeeeeee-4444-4444-8444-000000000000";
const ME = "aaaaaaaa-1111-4111-8111-000000000001";
const OTHER = "aaaaaaaa-1111-4111-8111-000000000002";
const CASE_ID = "cccccccc-2222-4222-8222-000000000001";
const LEAD_ID = "dddddddd-3333-4333-8333-000000000001";
const NAME = "Айдана Сыдыкова";
const uuid = (prefix, n) => `${prefix}-5555-4555-8555-${String(n).padStart(12, "0")}`;
const RETURN_TO = "/profile?view=mine";

const ADMIN = {
  authUserId: "bbbbbbbb-7777-4777-8777-000000000001", profileId: "bbbbbbbb-7777-4777-8777-000000000002",
  membershipId: ME, organizationId: ORG, displayName: "Администратор (синтетический)", systemRole: "admin",
  platformAccessVersion: 1, assignments: [], permissionKeys: [], email: "synthetic@example.invalid", presentationRole: null,
};
const CURATOR = {
  ...ADMIN,
  displayName: "Куратор (синтетический)", systemRole: "staff",
  assignments: [{ label: "Сотрудник поступления", scope: { kind: "own" } }],
  permissionKeys: ["case.read.full", "profile.read.full", "case.route.manage", "case.update.append", "document.read.full",
    "task.create", "task.manage", "staff.task.read", "staff.task.create", "team.chat.admissions"],
};

function task(n, fields) {
  return {
    organizationId: ORG, caseTaskId: uuid("99999999", n), version: "2", studentCaseId: CASE_ID, taskType: "general",
    title: fields.title, status: fields.status ?? "todo", priority: "normal", dueOn: fields.dueOn ?? null, dueAt: fields.dueAt ?? null,
    studentVisible: false, assigneeMembershipId: fields.assignee ?? ME,
    assigneeDisplayName: fields.assignee === OTHER ? "Эрмек Токтосунов" : "Айгүл Осмонова",
    creatorMembershipId: ME, creatorDisplayName: "Айгүл Осмонова", createdAt: "2026-09-15T04:00:00.000Z", updatedAt: "2026-09-20T04:00:00.000Z",
  };
}

const TASKS = [
  task(1, { title: "Проверить перевод аттестата у нотариуса", dueOn: "2026-09-21" }),
  task(2, { title: "Позвонить семье: список программ в Шанхае и Ханчжоу", dueAt: "2026-09-22T09:00:00+06:00" }),
  task(3, { title: "Отправить мотивационное письмо на вычитку", dueOn: TODAY }),
  task(4, { title: "Заказать справку о несудимости", dueOn: "2026-09-25", assignee: OTHER }),
  task(5, { title: "Собрать медицинскую справку по форме вуза", dueOn: "2026-09-30", status: "blocked" }),
  task(6, { title: "Подготовить заявку на стипендию CSC", dueOn: "2026-10-10" }),
  task(7, { title: "Сверить паспортные данные в анкете", dueOn: null }),
  task(8, { title: "Уточнить у партнёра сроки приёма документов", dueOn: null }),
];

// Пункты чек-листа (синтетические названия требований). Решение проверки — у принятых и
// «нужно исправить»: из них лента Student 360 (Э4) берёт события документов с датой проверки.
const DOC_NAMES = ["Паспорт", "Аттестат", "Перевод аттестата", "Фото 3×4", "Свидетельство о рождении", "Сертификат IELTS",
  "Рекомендательное письмо", "Мотивационное письмо", "Медицинская справка", "План обучения", "Справка о несудимости", "Выписка из банка"];
const REVIEWED_AT = { 1: "2026-09-05T05:20:00.000Z", 2: "2026-09-08T08:40:00.000Z", 3: "2026-09-10T06:00:00.000Z", 4: "2026-09-10T06:05:00.000Z",
  5: "2026-09-15T10:30:00.000Z", 6: "2026-09-17T04:15:00.000Z", 7: "2026-09-19T09:00:00.000Z", 10: "2026-09-20T07:45:00.000Z" };
function docItem(n, status) {
  const reviewed = status === "approved" || status === "correction_required";
  return {
    id: uuid("88888888", n), name: DOC_NAMES[n - 1], groupLabel: "Документы", intentKind: "baseline", version: 1, status,
    uploadRequestId: null, metadataRequestId: null, removalRequestId: null, caseLinkTargets: [],
    presence: status === "required" ? "absent" : "present", currentVersionId: status === "required" ? null : uuid("77777777", n),
    downloadReady: false, currentVersionNumber: 1, currentFilename: `document-${n}.pdf`, reviewRequestId: null,
    latestReview: reviewed ? { decision: status, reason: status === "correction_required" ? "Нужна страница с печатью." : null,
      reviewerMembershipId: ME, reviewerDisplayName: "Айгүл Осмонова", reviewedAt: REVIEWED_AT[n] } : null,
  };
}
const DOCUMENTS = [{ kind: "active", title: "Документы", items: [
  ...[1, 2, 3, 4, 5, 6, 7].map((n) => docItem(n, "approved")), docItem(8, "submitted"), docItem(9, "submitted"),
  docItem(10, "correction_required"), docItem(11, "required"), docItem(12, "required"),
] }];

const HANDED_OFF_BY = { name: "Эрмек Токтосунов", at: "2026-08-30T06:00:00.000Z" };

function application(n, fields) {
  return {
    organizationId: ORG, universityApplicationId: uuid("66666666", n), version: "1", studentCaseId: CASE_ID, studentDisplayName: NAME,
    targetCountry: "CN", targetDegree: "bachelor", programDirection: null, intake: "2027", institutionName: fields.institution,
    programName: fields.program ?? null, isPrimary: fields.primary ?? false, universityDeadlineOn: fields.deadline ?? null, country: "CN",
    degree: "bachelor", status: fields.status ?? "preparation", latestEvidenceReference: null, createdAt: "2026-09-10T04:00:00.000Z",
    updatedAt: "2026-09-10T04:00:00.000Z", responsibleSalesDisplayName: null, currentCuratorDisplayName: "Айгүл Осмонова",
    documentCount: 0, openDocumentCount: 0, taskCount: 0, openTaskCount: 0, paymentObligationCount: 0,
    outstandingPaymentObligationCount: 0, createdByMembershipId: ME, createdByDisplayName: "Айгүл Осмонова",
  };
}
const APPLICATIONS = [
  application(1, { institution: "Шанхайский университет", program: "Международная торговля", primary: true, deadline: "2026-11-30", status: "preparation" }),
  application(2, { institution: "Чжэцзянский университет", program: "Компьютерные науки", deadline: "2027-01-15", status: "ready" }),
];

function queueRow(fields = {}) {
  const nextAction = fields.step === undefined ? "Собрать апостиль на аттестат" : fields.step;
  const dueOn = nextAction ? fields.due === undefined ? "2026-09-20" : fields.due : null;
  return {
    studentCaseId: CASE_ID, studentDisplayName: NAME, state: fields.state ?? "active", admissionsDirection: fields.direction === undefined ? "CN" : fields.direction,
    targetCountry: "CN", targetDegree: "Бакалавриат", pipelineStage: fields.stage ?? "documents", pipelineHidden: false,
    nextAction, nextActionDueOn: dueOn, dueBand: queueView.caseNextActionBand(nextAction, dueOn, NOW), admissionsVersion: "7",
    currentCuratorMembershipId: ME, currentCuratorDisplayName: "Айгүл Осмонова", isMine: true,
    attentionFlags: fields.flags ?? ["overdue"], overdueTaskCount: 2, documents: null,
    updatedAt: "2026-09-22T04:00:00.000000Z", cursor: `due|0|2026-09-20|${CASE_ID}`,
  };
}

const HANDOFF_PENDING = {
  organizationId: ORG, studentCaseId: CASE_ID, assignmentEventId: uuid("55555555", 1), canRespond: true, current: null,
  requestId: uuid("44444444", 1),
};
const HANDOFF_ACCEPTED = {
  ...HANDOFF_PENDING, canRespond: false,
  current: { acknowledgementId: uuid("33333333", 1), decision: "accepted", clarification: null, agreedContactDate: "2026-09-24", createdAt: "2026-09-21T04:00:00.000Z" },
};
// Куратор отклонил назначение с причиной; отвечать может только он — Admin видит ответ целиком.
const HANDOFF_DECLINED = {
  ...HANDOFF_PENDING, canRespond: false,
  current: { acknowledgementId: uuid("33333333", 2), decision: "declined", clarification: "Нагрузка выше нормы до конца октября, прошу назначить другого куратора.",
    agreedContactDate: null, createdAt: "2026-09-21T04:00:00.000Z" },
};

// Куратор попросил уточнить у Sales, дело всё ещё ждёт приёма: ответ — в «Сведениях», «Принять дело» — у заголовка.
const HANDOFF_CLARIFIED = {
  ...HANDOFF_PENDING,
  current: { acknowledgementId: uuid("33333333", 3), decision: "clarification_requested", clarification: "Уточните, оплачен ли перевод аттестата.",
    agreedContactDate: null, createdAt: "2026-09-22T04:00:00.000Z" },
};

const CHAT = {
  needsReply: { kind: "ready", awaitState: "needs_reply", last: { authorName: NAME, mine: false, text: "Здравствуйте! Нотариус просит оригинал аттестата, можно принести в пятницу?", createdAt: "2026-09-22T08:14:00.000Z" } },
  awaiting: { kind: "ready", awaitState: "awaiting_student", last: { authorName: "Айгүл Осмонова", mine: true, text: "Да, в пятницу подойдёт. Возьмите также копию паспорта.", createdAt: "2026-09-22T09:02:00.000Z" } },
};

function profile(fields = {}) {
  return {
    leadId: fields.leadId ?? null, person: NAME, email: fields.email ?? null, phone: fields.phone ?? null, student: true, stage: null,
    caseStatus: fields.state ?? "active", source: null, qualification: null, arrived: "01.09.2026", nextAction: "Собрать апостиль на аттестат",
    nextActionAt: null, handoff: null, applications: [], visa: [], financeStop: fields.financeStop ?? null, timeline: [],
  };
}

function draft(fields = {}) {
  return {
    access: { documents: fields.documents ?? true, finance: fields.finance ?? false, studentProfile: true, contract: fields.contract ?? false },
    routeTarget: { leadId: null, studentCaseId: CASE_ID }, responsible: "Айгүл Осмонова", provider: null, person: [], study: [],
    profileFields: fields.profileFields ?? null, studentApplication: fields.studentApplication ?? null, profileFieldSources: [],
    documents: fields.documents === false ? [] : fields.documentGroups ?? DOCUMENTS,
    otherFiles: [], budget: null, currency: null, payments: [], paid: fields.paid ?? null, remaining: fields.remaining ?? null,
    paidPercent: fields.paidPercent ?? null,
    admissions: {
      studentCaseId: CASE_ID, caseState: fields.state ?? "active", isCabinetCase: false, direction: fields.direction === undefined ? "CN" : fields.direction,
      applications: APPLICATIONS,
      visa: null, finance: null,
      requestIds: { createApplication: uuid("22222222", 1), applications: {}, applicationDetails: {}, createStops: {}, resolveStops: {}, partnerDetails: {}, changeStatus: {} },
    },
    contract: null, handoffAcknowledgement: fields.handoff ?? HANDOFF_ACCEPTED, salesHandoffAcknowledgement: null,
    saleConditions: fields.saleConditions ?? null, ...(fields.saleConditionsUnavailable ? { saleConditionsUnavailable: true } : {}),
    leadCabinetCase: null, contractSignedAt: null,
    handedOffBy: fields.handedOffBy === undefined ? HANDED_OFF_BY : fields.handedOffBy,
  };
}

const SALE_CONDITIONS = {
  leadId: LEAD_ID, organizationId: ORG, revision: 3, serviceLabel: "Поступление в Китай «под ключ»", signingDate: "2026-08-28",
  serviceCostRaw: "1500", serviceCostMinor: 150000, serviceCostCurrency: "USD", paidRaw: "600", paidMinor: 60000, paidCurrency: "USD",
  paymentNote: "Вторая часть — после оффера.", wishesCountries: "Китай", wishesStudyFields: "Экономика, IT", wishesEducationLevel: "Бакалавриат",
  wishesIntakeYear: "2027", wishesIntakeSeason: "Осень", wishesUniversities: "Шанхайский университет", educationCurrent: "11 класс",
  educationGrade: "4,6", educationMarks: "", educationEnglish: "IELTS 6.0", educationCertificates: "", conditionsBudgetRaw: "8000",
  conditionsBudgetMinor: 800000, conditionsBudgetCurrency: "USD", conditionsBudgetPeriod: "year", conditionsScholarship: "Нужна частичная",
  conditionsNote: "", updatedByMembershipId: OTHER, updatedAt: "2026-08-28T05:00:00.000Z", linkedSalesRegister: null,
};
// Условия дела прямого студента (290): то, что вернул бы staff_student_case_sale_conditions_v1 - при создании
// дела внесены сумма договора и день продажи, остальное пусто (оплаты - события, не условия).
const DIRECT_SALE_CONDITIONS = {
  ...SALE_CONDITIONS, revision: 1, serviceLabel: "", signingDate: "2026-09-01", serviceCostRaw: "", paidRaw: "", paidMinor: null,
  paidCurrency: null, paymentNote: "", wishesCountries: "", wishesStudyFields: "", wishesEducationLevel: "", wishesIntakeYear: "",
  wishesIntakeSeason: "", wishesUniversities: "", educationCurrent: "", educationGrade: "", educationMarks: "", educationEnglish: "",
  educationCertificates: "", conditionsBudgetRaw: "", conditionsBudgetMinor: null, conditionsBudgetCurrency: null,
  conditionsBudgetPeriod: null, conditionsScholarship: "", conditionsNote: "",
};
const SALES = {
  lead: { leadId: LEAD_ID, currentOwnerMembershipId: OTHER, currentOwnerDisplayName: "Эрмек Токтосунов", stageKey: "won",
    nextActionText: "Передано в поступление", nextActionDueDate: null, workflowVersion: "5" },
  gate: {
    organizationId: ORG, leadId: LEAD_ID, contractConfirmed: true, contractConfirmedByMembershipId: OTHER, contractConfirmedAt: "2026-08-28T05:00:00.000Z",
    contractEvidenceReference: "Договор № 0000 (синтетический)", firstPaymentAmount: 600, firstPaymentCurrency: "USD", firstPaymentDueDate: "2026-09-01",
    firstPaymentReceivedDate: "2026-08-30", firstPaymentConfirmedByMembershipId: OTHER, firstPaymentConfirmedAt: "2026-08-30T05:00:00.000Z",
    firstPaymentEvidenceReference: "Платёж 0000 (синтетический)", overrideReason: null, overriddenByMembershipId: null, overriddenAt: null,
    gateState: "passed", normalHandoffAllowed: true, exceptionalHandoffAllowed: false, canConfirmContract: false, canConfirmFirstPayment: false,
    canOverrideGate: false, gateVersion: "4", updatedAt: "2026-08-30T05:00:00.000Z",
  },
  handoff: { caseId: CASE_ID, canOpenCase: true },
  // Полоса «Передача» (Э2, 254): то, что вернуло бы staff_lead_handoff_strip_v2 для этого лида.
  strip: { status: "available", strip: {
    leadId: LEAD_ID, stage: "handed_off",
    handoff: { completedAt: "2026-08-30T06:00:00.000Z", evidence: "handoff", acceptanceRecordable: true },
    contract: { confirmed: true, confirmedAt: "2026-08-28T05:00:00.000Z" }, firstPayment: { receivedDate: "2026-08-30" },
    report: { status: "available", record: { id: uuid("12341234", 1), reportMonth: "2026-08-01", saleDate: "2026-08-28", archived: false,
      hasContractNumber: true, paid: { minor: 60000, currency: "USD" }, link: "sale" } },
    curator: { displayName: "Айгүл Осмонова", assignedAt: "2026-08-30T06:05:00.000Z" },
    acceptance: { decision: "accepted", at: "2026-09-21T04:00:00.000Z" },
  } },
  linkedConversations: [],
};

const NOTES = {
  subject: { leadId: null, studentCaseId: CASE_ID },
  rows: [
    { body: "Семья просит держать в курсе по стипендии: решение о бюджете после ответа CSC.", authorDisplayName: "Айгүл Осмонова", createdAt: "2026-09-19T06:30:00.000Z" },
    { body: "Аттестат на руках, апостиль делаем через партнёра.", authorDisplayName: "Эрмек Токтосунов", createdAt: "2026-09-12T10:10:00.000Z" },
  ],
};

function work(fields = {}) {
  return {
    row: fields.row === undefined ? queueRow() : fields.row,
    tasks: fields.tasks ?? { kind: "ready", tasks: workView.caseOpenTasks(TASKS, NAME, "active"), assignees: [{ membershipId: ME, displayName: "Айгүл Осмонова" }] },
    chat: fields.chat ?? CHAT.needsReply,
    needsCurator: false, deletionRequested: fields.deletionRequested ?? false, today: TODAY, nowIso: NOW.toISOString(),
    ...(fields.aiConsent === undefined ? {} : { aiConsent: fields.aiConsent }),
    ...(fields.agent === undefined ? {} : { agent: fields.agent }),
  };
}

// «Предложить шаг» и «Передача» (миграция 383): синтетические предложение агента и страница передачи.
const AGENT_IDS = { nextStepRequestId: uuid("77777777", 1), handoffRequestId: uuid("77777777", 2) };
const AGENT_SUGGESTION = {
  id: uuid("77777777", 3), studentCaseId: CASE_ID, text: "Запросить у студента скан загранпаспорта и аттестата", dueOn: "2026-09-25",
  assigneeMembershipId: ME, assigneeName: "Айгүл Осмонова", reason: "В деле нет скана паспорта, а срок подачи через три недели",
  agentKey: "curator-cn", agentTitle: "Куратор Китай", createdAt: "2026-09-23T04:00:00.000000+00:00", expiresAt: "2026-09-30T04:00:00.000000+00:00",
};
const HANDOFF_NOTE = {
  noteId: uuid("77777777", 4), createdAt: "2026-09-23T05:00:00.000000+00:00", agentTitle: "Куратор Китай",
  lines: [
    { label: "Студент", text: "Синтетический Студент, Китай, бакалавриат, этап «Документы», куратор Айгүл Осмонова", sub: false },
    { label: "Что обещали", text: "не сказано", sub: false },
    { label: "Деньги", text: "", sub: false },
    { label: "Условия продажи (до договора, не долг)", text: "план 1 200 USD, пожелание клиента 1 000 USD", sub: true },
    { label: "По договору", text: "обязательств нет", sub: true },
    { label: "Каталог вузов", text: "справочные цены, не долг клиента", sub: true },
    { label: "Документы", text: "получено 3 из 16, на проверке 1", sub: false },
    { label: "Следующий шаг", text: "Собрать апостиль на аттестат до 20.09.2026, делает куратор", sub: false },
    { label: "Открытые вопросы", text: "Кто платит за обучение, не сказано", sub: false },
    { label: "Несовершеннолетний / решает родитель", text: "да — по словам студента в анкете", sub: false },
  ],
};


// Дело прямого студента (форма «Добавить студента», импорт): лид `converted`, его лидовые чтения не отдают,
// поэтому у дела нет ни продажи, ни клиента лида. Контакты лежат в полях анкеты (`needs_review`), приёма дела нет.
function profileField(key, value, state) {
  return { key, value, state, reviewedAt: null, sourceDocumentVersionId: null, sourcePage: null, proposals: [] };
}
function profileFields(fields) {
  return { studentCaseId: CASE_ID, profile: { id: uuid("11111111", 9), revision: 1 }, canInitialize: false, canReview: false, canExport: false, fields };
}
const NO_HANDOFF = { organizationId: ORG, studentCaseId: CASE_ID, assignmentEventId: null, canRespond: false, current: null, requestId: uuid("44444444", 9) };
const DIRECT_FIELDS = profileFields([
  profileField("mobile_phone", "+996 000 000 002", "needs_review"),
  profileField("student_email", "student-2@example.invalid", "needs_review"),
]);

/** Состояние кабинета, как его отдаёт `readStudentCaseCabinet` (343, 388), и то, что страница добавляет для действий. */
function cabinet(fields = {}) {
  return {
    state: "open", refusal: "case_has_cabinet", login: "aidai.chynarova", email: null,
    requestId: uuid("12121212", 20), resetRequestId: uuid("12121212", 21), portalOrigin: "https://app.example.invalid",
    firstName: "Айдай", lastName: "Чынарова", ...fields,
  };
}

const SCENARIOS = {
  // Куратор открывает переданное ему дело: «Принять дело» — единственная красная кнопка.
  "curator-accept": { actor: CURATOR, profile: profile(), draft: draft({ handoff: HANDOFF_PENDING }), sales: null,
    work: work({ row: queueRow({ flags: ["overdue", "awaiting_ack"] }) }) },
  // Куратор уже ответил «Нужно уточнить»: дело по-прежнему ждёт приёма, ответ виден на странице.
  "curator-clarified": { actor: CURATOR, profile: profile(), draft: draft({ handoff: HANDOFF_CLARIFIED }), sales: null,
    work: work({ row: queueRow({ flags: ["overdue", "awaiting_ack"] }) }) },
  // Куратор в своём деле после принятия: шаг просрочен, задачи, переписка ждёт ответа.
  // «⋯» у заголовка — «Завершить дело» (246): сервер подсказал право.
  "curator": { actor: CURATOR, profile: profile(), draft: draft({ handoff: { ...HANDOFF_ACCEPTED, canRespond: true } }), sales: null, work: work(),
    closure: { studentCaseId: CASE_ID, state: "active", admissionsVersion: "4", closedAt: null, outcome: null, note: null, closedByName: null, canChange: true } },
  // Кабинет студента (03.12.2026): состояние кабинета из базы читают Admin и куратор этого дела (363, 374); пять состояний
  // карточки «Кабинет студента» и запасное. Открывает кабинет и выдаёт новый пароль тот же человек.
  "curator-cabinet": { actor: CURATOR, profile: profile(), draft: draft({ handoff: { ...HANDOFF_ACCEPTED, canRespond: true } }), sales: null,
    work: work(), cabinet: cabinet({ state: "none", refusal: null, login: null, lastSignInAt: null }) },
  // Кабинет открыт, а даты входа в ответе базы нет (база без 388 или значение не прочиталось): ни «Не входил», ни «Входил».
  "curator-cabinet-open": { actor: CURATOR, profile: profile(), draft: draft({ handoff: { ...HANDOFF_ACCEPTED, canRespond: true } }), sales: null,
    work: work(), cabinet: cabinet() },
  // Кабинет открыт, студент ни разу не входил (388: дата входа пустая).
  "cabinet-never": { actor: CURATOR, profile: profile(), draft: draft({ handoff: { ...HANDOFF_ACCEPTED, canRespond: true } }), sales: null,
    work: work(), cabinet: cabinet({ lastSignInAt: null }) },
  // Студент входил: значок «Входил 21.09» и «Сбросить пароль».
  "cabinet-signed-in": { actor: CURATOR, profile: profile(), draft: draft({ handoff: { ...HANDOFF_ACCEPTED, canRespond: true } }), sales: null,
    work: work(), cabinet: cabinet({ lastSignInAt: "2026-09-21T09:30:00.000Z" }) },
  // Студента база не читает (профиль заблокирован, членство не активно): дата, логин и почта пусты разом (388) — ни
  // «Не входил», ни кнопки пароля, который база откажется выдать.
  "cabinet-blocked": { actor: CURATOR, profile: profile(), draft: draft({ handoff: { ...HANDOFF_ACCEPTED, canRespond: true } }), sales: null,
    work: work(), cabinet: cabinet({ login: null, email: null, lastSignInAt: null }) },
  // Просмотр роли ничего не пишет и кабинета не читает: даже если ответ базы пришёл, карточки и значка нет.
  "cabinet-preview": { actor: { ...ADMIN, presentationRole: "admissions" }, profile: profile(), draft: draft({ handoff: HANDOFF_PENDING }), sales: null,
    work: work({ row: queueRow({ flags: ["awaiting_ack"] }) }), cabinet: cabinet({ lastSignInAt: null }) },
  // Дело закрыто, кабинет у студента был: «Закрыт», последний вход виден, действий нет.
  "cabinet-closed": { actor: CURATOR, profile: profile({ state: "closed" }), draft: draft({ state: "closed" }), sales: null,
    work: work({ row: queueRow({ state: "closed", flags: [] }), tasks: { kind: "ready", tasks: [], assignees: [] }, chat: { kind: "ready", awaitState: "none", last: null } }),
    cabinet: cabinet({ lastSignInAt: "2026-09-21T09:30:00.000Z" }) },
  // Дело закрыто, кабинета не было: «Кабинета нет» без кнопки.
  "cabinet-closed-none": { actor: CURATOR, profile: profile({ state: "closed" }), draft: draft({ state: "closed" }), sales: null,
    work: work({ row: queueRow({ state: "closed", flags: [] }), tasks: { kind: "ready", tasks: [], assignees: [] }, chat: { kind: "ready", awaitState: "none", last: null } }),
    cabinet: cabinet({ state: "none", refusal: "case_closed", login: null, lastSignInAt: null }) },
  // База отказывает открыть кабинет (дело ждёт продажи): причина вместо формы.
  "cabinet-refused": { actor: CURATOR, profile: profile(), draft: draft({ handoff: { ...HANDOFF_ACCEPTED, canRespond: true } }), sales: null,
    work: work(), cabinet: cabinet({ state: "none", refusal: "case_unsupported", login: null, lastSignInAt: null }) },
  // Студент сам прислал регистрацию: «Ждёт решения», «Одобрить» и «Отклонить» (Admin с доступом к продажам).
  "cabinet-pending": { actor: ADMIN, profile: profile({ leadId: LEAD_ID }), sales: SALES, work: work(),
    draft: draft({ saleConditions: SALE_CONDITIONS, studentApplication: { id: uuid("11111111", 2), status: "pending", revision: 1,
      email: "student@example.invalid", questionnaire: {}, submittedAt: "2026-09-22T04:00:00.000Z", decidedAt: null, decisionReason: null,
      studentCaseId: null, admissionsDirection: null, canonicalLeadId: LEAD_ID } }),
    cabinet: cabinet({ state: "none", refusal: null, login: null, lastSignInAt: null }) },
  // Чип «ИИ: ...» шапки (миграция 320): разрешено, не разрешено, не спрашивали (с кабинетом и без него).
  "ai-consent-granted": { actor: CURATOR, profile: profile(), draft: draft({ handoff: { ...HANDOFF_ACCEPTED, canRespond: true } }), sales: null,
    work: work({ aiConsent: { status: "granted", decidedAt: "2026-10-25T05:00:00.000000+00:00", aiAllowed: true } }) },
  "ai-consent-declined": { actor: CURATOR, profile: profile(), draft: draft({ handoff: { ...HANDOFF_ACCEPTED, canRespond: true } }), sales: null,
    work: work({ aiConsent: { status: "declined", decidedAt: "2026-10-25T06:30:00.000000+00:00", aiAllowed: false } }) },
  "ai-consent-none": { actor: CURATOR, profile: profile(), draft: draft({ handoff: { ...HANDOFF_ACCEPTED, canRespond: true } }), sales: null,
    work: work({ aiConsent: { status: null, decidedAt: null, aiAllowed: false } }) },
  "ai-consent-none-no-portal": { actor: CURATOR, profile: profile(), draft: draft({ handoff: { ...HANDOFF_ACCEPTED, canRespond: true } }), sales: null,
    work: work({ aiConsent: { status: null, decidedAt: null, aiAllowed: true } }) },
  // Admin по делу, связанному с лидом: контакты, доступ к порталу, продажа, оплата, «Данные продажи».
  "admin": { actor: ADMIN, profile: profile({ leadId: LEAD_ID, email: "student@example.invalid", phone: "+996 000 000 001" }),
    draft: draft({ finance: true, contract: true, paidPercent: 40, paid: "600 USD", remaining: "900 USD", saleConditions: SALE_CONDITIONS,
      studentApplication: { id: uuid("11111111", 1), status: "approved", revision: 1, email: "student@example.invalid", questionnaire: {},
        submittedAt: "2026-08-20T04:00:00.000Z", decidedAt: "2026-08-21T04:00:00.000Z", decisionReason: null, studentCaseId: CASE_ID,
        admissionsDirection: "CN", canonicalLeadId: LEAD_ID } }),
    // Журнал длиннее страницы: на месте среза — строка со ссылкой на «Историю».
    sales: SALES, work: work({ chat: CHAT.awaiting }),
    // «⋯» Admin: «Завершить дело…» (сервер подсказал право).
    closure: { studentCaseId: CASE_ID, state: "active", admissionsVersion: "4", closedAt: null, outcome: null, note: null, closedByName: null, canChange: true } },
  // Admin после отказа куратора: в «Сведениях» — решение и причина отказа (ответить может только куратор).
  "admin-declined": { actor: ADMIN, profile: profile(), draft: draft({ handoff: HANDOFF_DECLINED }), sales: null,
    work: work() },
  // Дело ждёт куратора: у того, кто назначает кураторов, «Назначить куратора» — прежняя форма в шапке.
  "needs-curator": { actor: ADMIN, profile: profile(), draft: { ...draft({ handoff: null }), responsible: null }, sales: null,
    work: { ...work({ row: queueRow({ flags: ["needs_curator"] }) }), needsCurator: true } },
  // Admin открыл дело «Ждёт куратора» (17.10.2026): снимок разделов обещает ему документы, а рабочего места
  // документов у дела `pending` в базе нет — `loadFullCase` сужает доступ по состоянию дела. Вкладки «Документы»
  // нет, строка «Сведений» называет причину (не «нет доступа»); остальные разделы Admin читаются как прежде.
  "pending-admin": { actor: ADMIN, profile: profile({ state: "pending" }), sales: null,
    draft: { ...draft({ state: "pending", documents: false, handoff: null, handedOffBy: null }), responsible: null },
    work: { ...work({ row: queueRow({ state: "pending", flags: ["needs_curator"] }) }), needsCurator: true } },
  // Руководитель поступления открыл дело из «Ждут куратора» (248/281): назначает куратора, а права на само
  // дело нет. Ни «Задачи по делу», ни заметки; задачи, обращения и журнал — «нет доступа», без «Обновите страницу».
  "assign-only": { actor: { ...CURATOR, displayName: "Руководитель поступления (синтетический)",
      assignments: [{ label: "Руководитель поступления", scope: { kind: "department" } }],
      permissionKeys: [...CURATOR.permissionKeys, "case.curator.assign", "task.assign"] },
    profile: profile({ state: "pending" }),
    draft: { ...draft({ state: "pending", documents: false, handoff: null, handedOffBy: null }), responsible: null,
      access: { documents: false, finance: false, studentProfile: false, contract: false }, assignOnly: true,
      // Как loadFullCase для такого читателя: приёма дела нет, отвечать не на что.
      handoffAcknowledgement: { organizationId: ORG, studentCaseId: CASE_ID, assignmentEventId: null, canRespond: false, current: null,
        requestId: uuid("12121212", 16) } },
    sales: null, notes: { ...NOTES, rows: [] },
    work: { ...work({ row: queueRow({ state: "pending", flags: ["needs_curator"] }), tasks: { kind: "forbidden" },
      chat: { kind: "forbidden" } }), needsCurator: true } },
  // Дело прямого студента, лида для чтения нет: «Контакты» из полей анкеты с одной подписью «не подтверждено»,
  // «Направление» - из снимка дела (290); в строке очереди другое значение, и оно не берётся. «Данные продажи» -
  // условия лида только чтением: сумма и день продажи, внесённые при создании дела.
  "direct-case": { actor: ADMIN, profile: profile(), sales: null,
    draft: draft({ handoff: NO_HANDOFF, handedOffBy: null, direction: "MY", profileFields: DIRECT_FIELDS, saleConditions: DIRECT_SALE_CONDITIONS }),
    work: work({ row: queueRow({ direction: "CN", flags: [] }) }) },
  // Поля анкеты после импорта - свободный текст: два номера и «не почта» ссылками не становятся, подпись одна;
  // два номера через пробел и почта с темой письма тоже остаются текстом.
  "direct-case-free-text": { actor: ADMIN, profile: profile(), sales: null,
    draft: draft({ handoff: NO_HANDOFF, handedOffBy: null, direction: null,
      profileFields: profileFields([profileField("mobile_phone", "+996 000 000 005, +996 000 000 006", "needs_review"), profileField("student_email", "см. анкету", "needs_review")]) }),
    work: work({ row: null }) },
  "direct-case-two-numbers": { actor: ADMIN, profile: profile(), sales: null,
    draft: draft({ handoff: NO_HANDOFF, handedOffBy: null, direction: null,
      profileFields: profileFields([profileField("mobile_phone", "0000 000 005 0000 000 006", "needs_review"), profileField("student_email", "a@example.invalid?subject=x", "needs_review")]) }),
    work: work({ row: null }) },
  // Направления в снимке нет: «Не выбрано», даже если строка очереди или страна цели что-то говорят (запасных путей нет);
  // телефон подтверждён (без подписи), почта нет (своя подпись). Условий продажи у дела нет - группы нет.
  "direct-case-no-row": { actor: ADMIN, profile: profile(), sales: null,
    draft: draft({ handoff: NO_HANDOFF, handedOffBy: null, direction: null,
      profileFields: profileFields([profileField("mobile_phone", "+996 000 000 002", "confirmed"), profileField("student_email", "student-2@example.invalid", "conflict")]) }),
    work: work({ row: queueRow({ direction: "CN", flags: [] }) }) },
  // Права на анкету нет: ни «Контактов», ни выдуманного направления; у читателя без финансового раздела сервер отдал
  // условия без денег - в группе только день продажи.
  "direct-case-closed-fields": { actor: CURATOR, profile: profile(), sales: null,
    draft: draft({ handoff: NO_HANDOFF, handedOffBy: null, direction: null, profileFields: null,
      saleConditions: { ...DIRECT_SALE_CONDITIONS, serviceCostMinor: null, serviceCostCurrency: null } }),
    work: work({ row: null }) },
  // Дело прямого студента с заполненными блоками: четыре блока, подзаголовки, период бюджета словом, без форм.
  "direct-case-sale-full": { actor: ADMIN, profile: profile(), sales: null,
    draft: draft({ handoff: NO_HANDOFF, handedOffBy: null, direction: "CN", profileFields: DIRECT_FIELDS,
      saleConditions: { ...SALE_CONDITIONS, leadId: LEAD_ID, paidMinor: null, paidCurrency: null, paidRaw: "" } }),
    work: work({ row: null }) },
  // Чтение условий не удалось: группа называет это, страница работает.
  "direct-case-sale-unavailable": { actor: ADMIN, profile: profile(), sales: null,
    draft: draft({ handoff: NO_HANDOFF, handedOffBy: null, direction: "MY", profileFields: DIRECT_FIELDS, saleConditionsUnavailable: true }),
    work: work({ row: null }) },
  // Просмотр роли Admin: ничего не пишет — ни «Принять дело», ни задачи, ни заметки, даже если снимок ждёт ответа.
  "preview-awaiting": { actor: { ...ADMIN, presentationRole: "admissions" }, profile: profile(), draft: draft({ handoff: HANDOFF_PENDING }), sales: null,
    work: work({ row: queueRow({ flags: ["awaiting_ack"] }) }) },
  // Строка очереди не прочитана, задачи недоступны, переписка закрыта правами — всё названо, ничего не выдумано.
  // Журнал дела не прочитан: лента — заметки и строка о пробеле; дело не из продаж — «Передал» нет.
  "unread": { actor: CURATOR, profile: profile(), draft: draft({ documents: false, handedOffBy: null }), sales: null,
    work: work({ row: null, tasks: { kind: "unavailable" }, chat: { kind: "forbidden" } }) },
  // Только что принятое дело без записей: журнал прочитан и пуст, заметок нет, в чек-листе ничего не проверено,
  // переписки нет — лента говорит «Заметок и событий пока нет.», а не рисует пустой список.
  "fresh": { actor: CURATOR, profile: profile(), draft: draft({ documentGroups: [{ kind: "active", title: "Документы", items: [docItem(1, "required"), docItem(2, "required")] }] }),
    sales: null, notes: { ...NOTES, rows: [] },
    work: work({ row: queueRow({ stage: "new", flags: [], due: null }), tasks: { kind: "ready", tasks: [], assignees: [] },
      chat: { kind: "ready", awaitState: "none", last: null } }) },
  // «Предложить шаг» (383): шага нет, предложения нет — кнопка; страницы передачи нет — «Собрать передачу».
  "agent-empty": { actor: CURATOR, profile: profile(), draft: draft({ handoff: HANDOFF_ACCEPTED }), sales: null,
    work: work({ row: queueRow({ step: null, flags: [] }), agent: { ...AGENT_IDS, suggestion: null, handoff: { kind: "ready", note: null } } }) },
  // Шага нет, агент предложил: строка предложения с «Принять» и «Не то»; страница передачи собрана.
  "agent-suggestion": { actor: CURATOR, profile: profile(), draft: draft({ handoff: HANDOFF_ACCEPTED }), sales: null,
    work: work({ row: queueRow({ step: null, flags: [] }), agent: { ...AGENT_IDS, suggestion: AGENT_SUGGESTION, handoff: { kind: "ready", note: HANDOFF_NOTE } } }) },
  // Шаг уже задан: предложение не показывается, даже если оно лежит в базе; страница передачи не прочитана.
  "agent-step-set": { actor: CURATOR, profile: profile(), draft: draft({ handoff: HANDOFF_ACCEPTED }), sales: null,
    work: work({ row: queueRow({ flags: [] }), agent: { ...AGENT_IDS, suggestion: AGENT_SUGGESTION, handoff: { kind: "unavailable" } } }) },
  // Закрытое дело: шаг не меняется, задач нет.
  "closed": { actor: CURATOR, profile: profile({ state: "closed" }), draft: draft({ state: "closed" }), sales: null,
    work: work({ row: queueRow({ state: "closed", flags: [] }), tasks: { kind: "ready", tasks: [], assignees: [] }, chat: { kind: "ready", awaitState: "none", last: null } }) },
  // Закрытое дело у Admin: право назначать кураторов есть, но направление закрытого дела не меняется (292) - строка без действия.
  "closed-admin": { actor: ADMIN, profile: profile({ state: "closed" }), draft: draft({ state: "closed" }), sales: null,
    work: work({ row: queueRow({ state: "closed", flags: [] }), tasks: { kind: "ready", tasks: [], assignees: [] }, chat: { kind: "ready", awaitState: "none", last: null } }) },
  // Дело завершено с исходом (246): в строке фактов «Закрыто · Поступил · дата · Вернуть в работу».
  "closed-outcome": { actor: CURATOR, profile: profile({ state: "closed" }), draft: draft({ state: "closed" }), sales: null,
    work: work({ row: queueRow({ state: "closed", flags: [] }), tasks: { kind: "ready", tasks: [], assignees: [] }, chat: { kind: "ready", awaitState: "none", last: null } }),
    closure: { studentCaseId: CASE_ID, state: "closed", admissionsVersion: "6", closedAt: "2026-09-22T06:30:00.000Z", outcome: "enrolled", note: null,
      closedByName: "Айгүл Осмонова", canChange: true } },
};

function buildParts(name) {
  const item = SCENARIOS[name];
  const hrefFor = (tab) => `${buildV3ProfileHref({ leadId: null, studentCaseId: CASE_ID }, tab)}&returnTo=${encodeURIComponent(RETURN_TO)}`;
  // Как `nextStepEditor` страницы: просмотр роли — Admin с ролью просмотра, он шаг не правит.
  const preview = item.actor.systemRole === "admin" && item.actor.presentationRole !== null;
  const editor = { admin: item.actor.systemRole === "admin" && !preview, preview, routeManage: item.actor.permissionKeys.includes("case.route.manage"), broadScope: false };
  const parts = caseWorkParts({
    actor: item.actor, profile: item.profile, draft: item.draft, sales: item.sales, work: item.work,
    stepAccess: item.work.row ? queueView.nextStepAccess(editor, item.work.row, []) : { kind: "read_only", reason: null },
    requestIds: {
      contract: uuid("12121212", 1), firstPayment: uuid("12121212", 2), override: uuid("12121212", 3), handoff: uuid("12121212", 4),
      platformAccess: uuid("12121212", 5), saleConditions: uuid("12121212", 6), prepareLeadCabinet: uuid("12121212", 7),
      wishesCard: uuid("12121212", 8), educationCard: uuid("12121212", 9), conditionsCard: uuid("12121212", 10),
      step: uuid("12121212", 11), assignCurator: uuid("12121212", 12), portal: uuid("12121212", 13), note: uuid("12121212", 14),
      direction: uuid("12121212", 17),
    },
    notes: item.notes ?? NOTES, history: item.history ?? null, curators: [], curatorsAvailable: true, hrefFor,
    salesDataOpen: false, closure: item.closure ?? null, cabinet: item.cabinet ?? null,
  });
  return { item, parts, hrefFor };
}

/** Тело страницы дела (`Profile` с шапкой и «Обзором») и действия у заголовка — как в page.tsx. */
function caseBody(name, tab = "overview") {
  const { item, parts, hrefFor } = buildParts(name);
  return { actions: parts.actions, body: createElement(Profile, {
    profile: item.profile, draft: item.draft, sales: item.sales, actor: item.actor, organizationId: ORG,
    studentPortalCurators: [], studentPortalCuratorsAvailable: true,
    requestIds: { contract: "", firstPayment: "", override: "", handoff: "", platformAccess: "", saleConditions: "", prepareLeadCabinet: "", wishesCard: "", educationCard: "", conditionsCard: "" },
    noteRequestId: uuid("12121212", 15), notes: NOTES, notesOlderHref: null, notesLatestHref: null,
    tab, hrefFor, caseHeader: parts.header, caseOverview: parts.overview,
  }) };
}

// --- рендер ------------------------------------------------------------------
const routerStub = { back() {}, forward() {}, refresh() {}, hmrRefresh() {}, push() {}, replace() {}, prefetch() {} };
const SEARCH = `case=${CASE_ID}&tab=overview&returnTo=${encodeURIComponent(RETURN_TO)}`;

function withContexts(node) {
  return createElement(AppRouterContext.Provider, { value: routerStub },
    createElement(PathnameContext.Provider, { value: "/profile" },
      createElement(SearchParamsContext.Provider, { value: new URLSearchParams(SEARCH) },
        createElement(ImageConfigContext.Provider, { value: { ...imageConfigDefault, unoptimized: true } }, node))));
}

// Разметка сценария: действия у заголовка (`data-testid="v3-case-actions"`), затем тело страницы.
function renderWorkspace(name, tab) {
  const { actions, body } = caseBody(name, tab);
  return renderToStaticMarkup(withContexts(createElement("div", null, actions, body)));
}

function renderPage(name, { closeDialog = false } = {}) {
  const { AppShell } = require(join(ROOT, "src/components/staff/AppShell.tsx"));
  const { PartShell } = require(join(ROOT, "src/components/staff/PartShell.tsx"));
  const { Icon } = require(join(ROOT, "src/components/icons.tsx"));
  const back = createElement("a", { href: RETURN_TO, className: "inline-flex min-h-11 items-center gap-1.5 t-label text-fg-2 hover:text-fg hover:underline hover:underline-offset-4" },
    createElement(Icon, { name: "arrow-left", size: 16 }), "Студенты");
  // Действия у заголовка — как в page.tsx: `caseWorkParts(...).actions` (главное действие, «Написать»,
  // «Задача по делу», «⋯» с «Доступом к порталу» и «Завершить дело»).
  const { actions, body } = caseBody(name);
  // Открытые задачи «Обзора» — число для окна «Завершить дело», как в page.tsx.
  const tasks = SCENARIOS[name].work.tasks;
  const openTasks = tasks.kind === "ready" ? tasks.tasks.length : null;
  // Окно «Завершить дело» — то же, что открывает пункт меню; страница не гидратируется, снимок поднимает его `showModal()`.
  const dialog = closeDialog
    ? createElement(closureUi.ClosureDialog, { kind: "case", subjectId: CASE_ID, subjectName: NAME, expectedVersion: "4", openTasks, onClose() {}, onDone() {} })
    : null;
  const page = createElement("div", { className: "v3-world", "data-surface": "staff" },
    createElement(AppShell, { actor: SCENARIOS[name].actor, initialNotifications: null },
      createElement(PartShell, { title: NAME, count: null, dense: true, back, action: actions }, createElement("div", { className: "space-y-6" }, body))), dialog);
  return renderToStaticMarkup(withContexts(page));
}

// --- вид лида (`?id=…`): тот же Profile без частей дела ----------------------
// Лид после продажи с передачей в поступление: «Продажи», проверка договора,
// условия продажи — та же часть SalesOverview, что на деле уходит в «Данные продажи».
const LEAD = {
  actor: ADMIN,
  profile: { ...profile({ leadId: LEAD_ID, email: "student@example.invalid", phone: "+996 000 000 001" }),
    student: false, stage: "won", caseStatus: null, source: "Сайт", nextAction: "Передано в поступление" },
  draft: { ...draft({ documents: false, saleConditions: SALE_CONDITIONS }), routeTarget: { leadId: LEAD_ID, studentCaseId: null },
    admissions: null, handoffAcknowledgement: null },
  sales: SALES,
};

// Разметка страницы лида как в page.tsx: «Профиль», ссылка к списку, Profile без caseHeader/caseOverview.
function renderLeadPage(root) {
  const { AppShell } = require(join(root, "src/components/staff/AppShell.tsx"));
  const { PartShell } = require(join(root, "src/components/staff/PartShell.tsx"));
  const { Profile: RootProfile } = require(join(root, "src/components/staff/profile/Profile.tsx"));
  const { buildV3ProfileHref: rootHref } = require(join(root, "src/components/staff/profile/types.ts"));
  const hrefFor = (tab) => rootHref({ leadId: LEAD_ID, studentCaseId: null }, tab);
  const body = createElement("div", { className: "space-y-6" },
    createElement("a", { href: "/profile", className: "inline-flex min-h-11 items-center text-sm font-semibold text-accent hover:underline" }, "К списку студентов"),
    createElement(RootProfile, {
      profile: LEAD.profile, draft: LEAD.draft, sales: LEAD.sales, actor: LEAD.actor, organizationId: ORG,
      studentPortalCurators: [], studentPortalCuratorsAvailable: true,
      requestIds: { contract: uuid("13131313", 1), firstPayment: uuid("13131313", 2), override: uuid("13131313", 3), handoff: uuid("13131313", 4),
        platformAccess: uuid("13131313", 5), saleConditions: uuid("13131313", 6), prepareLeadCabinet: uuid("13131313", 7),
        wishesCard: uuid("13131313", 8), educationCard: uuid("13131313", 9), conditionsCard: uuid("13131313", 10) },
      noteRequestId: uuid("13131313", 11), notes: { ...NOTES, subject: { leadId: LEAD_ID, studentCaseId: null } },
      notesOlderHref: null, notesLatestHref: null, tab: "overview", hrefFor,
      // «⋯» лида (246), как в page.tsx; дерево сравнения без него (`headerMenu` там не существует).
      headerMenu: root === ROOT ? createElement(closureUi.CloseRecordMenu, { kind: "lead", subjectId: LEAD_ID, subjectName: LEAD.profile.person,
        expectedVersion: LEAD.sales.lead.workflowVersion, blockedReason: null }) : undefined,
    }));
  const page = createElement("div", { className: "v3-world", "data-surface": "staff" },
    createElement(AppShell, { actor: LEAD.actor, initialNotifications: null },
      createElement(PartShell, { title: "Профиль", count: null }, body)));
  return renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: routerStub },
    createElement(PathnameContext.Provider, { value: "/profile" },
      createElement(SearchParamsContext.Provider, { value: new URLSearchParams(`id=${LEAD_ID}&tab=overview`) },
        createElement(ImageConfigContext.Provider, { value: { ...imageConfigDefault, unoptimized: true } }, page)))));
}

async function compileCss(root = ROOT) {
  const postcss = require("postcss");
  const tailwind = require("@tailwindcss/postcss");
  const globalsPath = join(root, "src/app/globals.css");
  const result = await postcss([tailwind({ base: root, optimize: false })]).process(readFileSync(globalsPath, "utf8"), { from: globalsPath });
  const fonts = ["golos-text", "jetbrains-mono"].map((font) => {
    const dir = join(ROOT, "node_modules/@fontsource-variable", font);
    return readFileSync(join(dir, "wght.css"), "utf8").replaceAll("url(./files/", `url(${pathToFileURL(join(dir, "files")).href}/`);
  });
  return [...fonts, result.css, readFileSync(join(root, "src/app/(staff)/staff.css"), "utf8")].join("\n");
}

function writeHtml(path, title, css, markup) {
  writeFileSync(path, [
    "<!DOCTYPE html>",
    '<html lang="ru" data-theme="light" class="h-full antialiased">',
    `<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>${title} — EVO CRM (синтетические данные)</title><style>${css}</style></head>`,
    `<body class="min-h-full">${markup}</body></html>`,
  ].join(""));
}

// Снимок только после того, как видно всё: шрифты и картинки (логотип next/image грузится lazy
// и событие load не ждёт его). Картинка без пикселей — ошибка снимка, а не пустое место.
async function settle(page) {
  await page.waitForLoadState("networkidle");
  const broken = await page.evaluate(async () => {
    await document.fonts.ready;
    // Только видимые: скрытая копия логотипа (lazy) в оболочке не грузится, и её decode() не завершится.
    const images = [...document.images].filter((image) => image.checkVisibility());
    await Promise.all(images.map((image) => image.decode().catch(() => null)));
    return images.filter((image) => !(image.complete && image.naturalWidth > 0)).map((image) => image.alt || image.src);
  });
  if (broken.length) throw new Error(`images not loaded: ${broken.join(", ")}`);
}

// Только на время снимка во весь рост: меню разделов (липкое, высотой в экран) — обычная колонка во всю высоту.
const STATIC_NAV = 'nav[aria-label="Разделы"] { position: static !important; height: auto !important; }';

async function scrollToTop(page, selector) {
  await page.evaluate((target) => {
    const element = document.querySelector(target);
    if (!element) throw new Error(`no ${target}`);
    window.scrollTo({ top: Math.max(0, element.getBoundingClientRect().top + window.scrollY - 16), behavior: "instant" });
  }, selector);
}

// Клавиатурный фокус: Tab делает последний ввод клавиатурным, фокус на цели — с видимой рамкой (:focus-visible).
async function keyboardFocus(page, selector) {
  await page.keyboard.press("Tab");
  await page.focus(selector);
  const visible = await page.evaluate(() => document.activeElement?.matches(":focus-visible") ?? false);
  if (!visible) throw new Error(`focus ring not visible on ${selector}`);
}

/**
 * Отличия разметки этой ветки от дерева сравнения: вставки (`+…`) и место,
 * где совпадение не восстановилось. Пусто — разметка побайтно та же.
 */
function markupDifferences(ours, theirs) {
  const out = [];
  let i = 0;
  let j = 0;
  while ((i < ours.length || j < theirs.length) && out.length < 5) {
    if (ours[i] === theirs[j]) { i += 1; j += 1; continue; }
    const resume = ours.indexOf(theirs.slice(j, j + 40), i);
    if (j >= theirs.length || resume < 0) {
      out.push(`at ${i}: ours ${JSON.stringify(ours.slice(i, i + 60))} theirs ${JSON.stringify(theirs.slice(j, j + 60))}`);
      break;
    }
    out.push(`+${JSON.stringify(ours.slice(i, resume))}`);
    i = resume;
  }
  return out;
}

async function screenshots() {
  const outIndex = process.argv.indexOf("--screenshots") + 1;
  const outDir = resolve(process.argv[outIndex] && !process.argv[outIndex].startsWith("--") ? process.argv[outIndex] : join(ROOT, ".impeccable/review"));
  mkdirSync(outDir, { recursive: true });
  const filePrefix = "case";
  const DESKTOP = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 };
  const LAPTOP = { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 };
  const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
  const REFLOW = { viewport: { width: 320, height: 720 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
  const SIZES = { 1440: DESKTOP, 1280: LAPTOP, 390: PHONE, 320: REFLOW };
  // Снимок: `ширина[-full]` — экран или во весь рост; `do` — действие до снимка; `at` — прокрутить экран к разделу.
  const shot = (suffix, extra = {}) => {
    const [width, full] = suffix.replace(/^[a-z-]+-(?=\d)/u, "").split("-");
    return { suffix, context: SIZES[width], full: full === "full", ...extra };
  };
  const SALES = { do: "sales", at: '[data-testid="v3-case-sales-data"]' };
  const CASE_PAGES = [
    ["curator-accept", ["1440", "1440-full", "1280", "390", "390-full"].map((suffix) => shot(suffix))],
    ["curator", [
      ...["1440", "1440-full", "1280", "390", "320-full"].map((suffix) => shot(suffix)),
      ...["step-1440", "step-1280", "step-390"].map((suffix) => shot(suffix, { do: "step" })),
      shot("focus-1440", { do: "focus", focus: '[data-testid="v3-case-next-step"] button' }),
      shot("focus-task-1440", { do: "focus", focus: '[data-testid="v3-case-tasks"] button[aria-label^="Завершить"]' }),
      shot("focus-tab-1440", { do: "focus", focus: 'nav[aria-label="Разделы профиля"] a[aria-current="page"]' }),
    ]],
    ["admin", [
      ...["1440", "1440-full", "1280", "390-full"].map((suffix) => shot(suffix)),
      ...["sales-1440", "sales-1440-full", "sales-1280", "sales-1280-full", "sales-390", "sales-390-full"].map((suffix) => shot(suffix, SALES)),
    ]],
    ["admin-declined", ["1440", "390-full"].map((suffix) => shot(suffix))],
    ["unread", ["1440", "1280", "390", "390-full"].map((suffix) => shot(suffix))],
    ["closed", ["1440", "1280", "390", "390-full"].map((suffix) => shot(suffix))],
  ];
  const css = await compileCss();
  // `--f3` — Student 360 (Э4): состояния дела, файлы `f3-<состояние>-<ширина>.png`;
  // «accept» — открытая панель «Принять дело».
  if (process.argv.includes("--f3")) {
    const F3 = [
      ["awaiting", "curator-accept", [...["1440", "1440-full", "1280", "1280-full", "390", "390-full"].map((suffix) => shot(suffix)),
        ...["accept-1440", "accept-390"].map((suffix) => shot(suffix, { do: "accept" }))]],
      // Review 27.09 (голова 5e0d0e95): ответ «Нужно уточнить» сохранён, дело всё ещё ждёт приёма.
      ["clarified", "curator-clarified", ["1440", "390-full"].map((suffix) => shot(suffix))],
      ["active", "curator", ["1440", "1440-full", "1280", "1280-full", "390", "390-full"].map((suffix) => shot(suffix))],
      ["closed", "closed-outcome", ["1440", "1440-full", "1280", "390", "390-full"].map((suffix) => shot(suffix))],
      // Review 27.09: Admin со всеми фактами (контакты, оплата, продажа), открытые «⋯» и группы правки;
      // лента — строка о непрочитанном журнале, пустая, раскрытое «Показать ещё»; просмотр роли.
      ["admin", "admin", [...["1440", "1440-full", "1280-full", "390-full"].map((suffix) => shot(suffix)),
        shot("menu-1440", { do: "menu" }), shot("menu-390", { do: "menu" }),
        shot("sales-1440-full", SALES)]],
      ["unread", "unread", ["1440", "390-full"].map((suffix) => shot(suffix))],
      ["fresh", "fresh", ["1440", "390-full"].map((suffix) => shot(suffix))],
      ["preview", "preview-awaiting", ["1440", "1440-full", "390"].map((suffix) => shot(suffix))],
    ];
    const f3Pages = F3.map(([state, scenario, shots]) => {
      const htmlPath = join(outDir, `f3-${state}.html`);
      writeHtml(htmlPath, "Дело студента", css, renderPage(scenario));
      return { name: `f3-${state}`, prefix: null, htmlPath, shots };
    });
    return capture(f3Pages, outDir, filePrefix, null, null);
  }
  const pages = CASE_PAGES.map(([name, shots]) => {
    const htmlPath = join(outDir, `${filePrefix}-${name}.html`);
    writeHtml(htmlPath, "Дело студента", css, renderPage(name));
    return { name, htmlPath, shots };
  });
  // Вид лида этой ветки и, если дано, дерева сравнения — те же данные, тот же снимок.
  const leadShots = ["1440", "1440-full"].map((suffix) => shot(suffix));
  const leadMarkup = renderLeadPage(ROOT);
  pages.push({ name: "lead", htmlPath: join(outDir, `${filePrefix}-lead.html`), shots: leadShots });
  writeHtml(pages.at(-1).htmlPath, "Профиль", css, leadMarkup);
  // Закрытие (246): окно «Завершить дело», дело с исходом, закрытый Lead 360 — файлы `close-*.png`.
  {
    const close = "close";
    const dialogPage = { name: `${close}-case-360`, prefix: null, htmlPath: join(outDir, `${close}-case-360.html`),
      shots: [shot("1440"), shot("dialog-1440", { do: "close-dialog" }), shot("dialog-390", { do: "close-dialog" })] };
    writeHtml(dialogPage.htmlPath, "Дело студента", css, renderPage("curator", { closeDialog: true }));
    const closedPage = { name: `${close}-case-360-closed`, prefix: null, htmlPath: join(outDir, `${close}-case-360-closed.html`),
      shots: [shot("1440"), shot("390"), shot("focus-1440", { do: "focus", focus: '[data-testid="v3-case-closed-line"] button' })] };
    writeHtml(closedPage.htmlPath, "Дело студента", css, renderPage("closed-outcome"));
    const leadPage = { name: `${close}-lead-360`, prefix: null, htmlPath: join(outDir, `${close}-lead-360.html`), shots: [shot("1440"), shot("390")] };
    writeHtml(leadPage.htmlPath, "Профиль", css, leadMarkup);
    pages.push(dialogPage, closedPage, leadPage);
  }
  let compareMarkup = null;
  if (COMPARE_ROOT) {
    compareMarkup = renderLeadPage(COMPARE_ROOT);
    pages.push({ name: "lead-main", htmlPath: join(outDir, `${filePrefix}-lead-main.html`), shots: leadShots });
    writeHtml(pages.at(-1).htmlPath, "Профиль", await compileCss(COMPARE_ROOT), compareMarkup);
  }
  return capture(pages, outDir, filePrefix, compareMarkup, leadMarkup);
}

async function capture(pages, outDir, filePrefix, compareMarkup, leadMarkup) {
  const { chromium } = require("playwright");
  const browser = await chromium.launch();
  const captured = new Map();
  try {
    // `--only=имя,имя` — снять только эти страницы (например, `--only=close-case-360,close-lead-360`).
    const only = process.argv.find((arg) => arg.startsWith("--only="))?.slice("--only=".length).split(",") ?? null;
    for (const { name, htmlPath, shots, prefix = filePrefix } of pages.filter((one) => only === null || only.includes(one.name))) {
      for (const { suffix, context, full, do: action, at, focus } of shots) {
        const file = prefix === null ? `${name}-${suffix}.png` : `${prefix}-${name}-${suffix}.png`;
        const browserContext = await browser.newContext(context);
        const page = await browserContext.newPage();
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));
        await page.goto(pathToFileURL(htmlPath).href, { waitUntil: "load" });
        await settle(page);
        if (action === "step") await page.click('[data-testid="v3-case-next-step"] button');
        if (action === "sales") await page.click('[data-testid="v3-case-sales-data"] > summary');
        // Панель «Принять дело» (Э4): модальный <dialog> верхнего слоя — как после щелчка по главному действию.
        if (action === "accept") {
          await page.evaluate(() => {
            const dialog = document.querySelector('[data-testid="v3-case-accept-drawer"]');
            dialog.showModal();
            dialog.querySelector('[aria-pressed="true"]')?.focus();
          });
        }
        // «⋯» у заголовка: встроенный popover открывается щелчком и без гидратации; место — те же правила
        // `placeMenu`, что у TopLayerMenu (снизу, по правому краю кнопки).
        if (action === "menu") {
          await page.click('[data-testid="v3-case-actions"] button[popovertarget]');
          const boxes = await page.evaluate(() => {
            const menu = document.querySelector('[data-testid="v3-case-actions-menu"]');
            const rect = document.querySelector('[data-testid="v3-case-actions"] button[popovertarget]').getBoundingClientRect();
            return { trigger: { top: rect.top, left: rect.left, right: rect.right, bottom: rect.bottom },
              menu: { width: menu.offsetWidth, height: menu.scrollHeight }, viewport: { width: window.innerWidth, height: window.innerHeight } };
          });
          const position = placeMenu(boxes.trigger, boxes.menu, boxes.viewport, "bottom-end");
          await page.evaluate((at) => {
            const menu = document.querySelector('[data-testid="v3-case-actions-menu"]');
            Object.assign(menu.style, { top: `${at.top}px`, left: `${at.left}px`, maxHeight: `${at.maxHeight}px` });
          }, position);
        }
        if (action === "close-dialog") {
          // Окно в верхнем слое, исход «Поступил» выбран — как после щелчка по «Завершить дело…».
          await page.evaluate(() => {
            const dialog = document.querySelector('[data-testid="v3-close-case-dialog"]');
            dialog.showModal();
            dialog.querySelector('input[value="enrolled"]').checked = true;
          });
        }
        if (action === "focus") await keyboardFocus(page, focus);
        if (full) {
          await page.addStyleTag({ content: STATIC_NAV });
          await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
        } else if (at) {
          await scrollToTop(page, at);
        }
        if (action) await page.waitForTimeout(300);
        await settle(page);
        if (errors.length) throw new Error(`${file}: browser errors:\n${errors.join("\n")}`);
        const metrics = await page.evaluate(() => {
          const top = (selector) => {
            const element = document.querySelector(selector);
            return element ? Math.round(element.getBoundingClientRect().top + window.scrollY) : null;
          };
          const overview = document.querySelector('[data-testid="v3-case-overview"]');
          const firstTask = document.querySelector('[data-testid="v3-case-tasks"] [data-queue-row]');
          const nav = document.querySelector('nav[aria-label="Разделы"]');
          const popover = [...document.querySelectorAll("[popover]")].find((element) => element.matches(":popover-open"));
          const facts = document.querySelector('[data-testid="v3-case-facts"]');
          const box = (element) => {
            if (!element) return null;
            const rect = element.getBoundingClientRect();
            return `${Math.round(rect.left)},${Math.round(rect.top + window.scrollY)}→${Math.round(rect.right)},${Math.round(rect.bottom + window.scrollY)}`;
          };
          return {
            pageHeight: document.documentElement.scrollHeight,
            scrollY: Math.round(window.scrollY),
            navHeight: nav ? Math.round(nav.getBoundingClientRect().height) : null,
            overviewHeight: overview ? Math.round(overview.getBoundingClientRect().height) : null,
            h1: top("main h1"),
            facts: top('[data-testid="v3-case-header"] dl'),
            step: top('[data-testid="v3-case-next-step"]'),
            tasksHeading: top("#case-tasks-title"),
            modalOpen: [...document.querySelectorAll("dialog")].some((dialog) => dialog.matches(":modal")),
            factsColumn: box(facts),
            firstTaskBottom: firstTask ? Math.round(firstTask.getBoundingClientRect().bottom + window.scrollY) : null,
            overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            // Видимые элементы шире окна вне своих горизонтальных прокруток (полоса вкладок прокручивается сама).
            wideElements: [...document.querySelectorAll("body *")].filter((element) => element.checkVisibility()
              && !element.closest(".overflow-x-auto") && element.getBoundingClientRect().right > document.documentElement.clientWidth + 0.5).length,
            // Видно на странице: содержимое свёрнутого <details> и закрытого окна не считается.
            solidRed: [...document.querySelectorAll("a, button")].filter((element) => element.checkVisibility()
              && getComputedStyle(element).backgroundColor === "rgb(215, 2, 23)").length,
            solidRedNames: [...document.querySelectorAll("a, button")].filter((element) => element.checkVisibility()
              && getComputedStyle(element).backgroundColor === "rgb(215, 2, 23)").map((element) => element.textContent.trim().slice(0, 24)).join("|"),
            // Любая видимая сплошная красная заливка, не только кнопки: слово срока «сегодня» (DueWord) тоже.
            solidRedFills: [...document.querySelectorAll("body *")].filter((element) => element.checkVisibility()
              && getComputedStyle(element).backgroundColor === "rgb(215, 2, 23)").map((element) => `${element.tagName.toLowerCase()}:${element.textContent.trim().slice(0, 16)}`).join("|"),
            smallText: [...document.querySelectorAll("main *")].filter((element) => element.checkVisibility()
              && [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim())
              && parseFloat(getComputedStyle(element).fontSize) < 12).length,
            smallTargets: [...document.querySelectorAll("main a, main button, main summary")].filter((element) => {
              const rect = element.getBoundingClientRect();
              return element.checkVisibility() && rect.height < 24;
            }).length,
            popoverOpen: Boolean(popover),
            popoverTopLayer: popover ? popover.matches(":popover-open") && getComputedStyle(popover).position === "fixed" : null,
            popoverBox: box(popover),
            // «Вернуть в работу» закрытого дела: рамка фокуса (outline наружу) не ложится на строку закрытия над кнопкой.
            closedRingGap: (() => {
              const button = document.activeElement;
              const run = button?.closest('[data-testid="v3-case-closed-line"]')?.querySelector("p");
              if (!run || button === document.body) return null;
              const style = getComputedStyle(button);
              return Math.round(button.getBoundingClientRect().top - parseFloat(style.outlineOffset) - parseFloat(style.outlineWidth) - run.getBoundingClientRect().bottom);
            })(),
            focused: document.activeElement && document.activeElement !== document.body
              ? `${document.activeElement.tagName.toLowerCase()}:${(document.activeElement.getAttribute("aria-label") ?? document.activeElement.textContent).trim().slice(0, 40)}` : null,
          };
        });
        const buffer = await page.screenshot({ path: join(outDir, file), fullPage: full });
        captured.set(`${name}-${suffix}`, buffer);
        // Переполнение, которое снимок застал при первой вёрстке, пересчитывается после одной новой вёрстки
        // (тело скрыто и возвращено) — review 27.09: при 320 px эмуляция телефона Chromium с полосой
        // прокрутки 10 px (globals.css) и `body { min-width: 320px }` первой вёрсткой даёт 331 px.
        if (metrics.overflow !== 0) {
          metrics.overflowAfterRelayout = await page.evaluate(() => {
            const root = document.documentElement;
            const previous = document.body.style.display;
            document.body.style.display = "none";
            void root.offsetWidth;
            document.body.style.display = previous;
            void root.offsetWidth;
            return root.scrollWidth - root.clientWidth;
          });
        }
        const facts = Object.entries(metrics).filter(([, value]) => value !== null).map(([key, value]) => `${key}=${value}`).join(" ");
        process.stdout.write(`${file}: ${facts}\n`);
        await browserContext.close();
      }
    }
  } finally {
    await browser.close();
  }
  if (compareMarkup !== null) {
    const same = (suffix) => captured.get(`lead-${suffix}`)?.equals(captured.get(`lead-main-${suffix}`) ?? Buffer.alloc(0)) ?? false;
    // Путь к файлу логотипа у деревьев разный; сравнивается остальная разметка. Отличия названы.
    const differences = markupDifferences(leadMarkup, compareMarkup.replaceAll(pathToFileURL(COMPARE_ROOT).href, pathToFileURL(ROOT).href));
    process.stdout.write(`lead view vs ${COMPARE_ROOT}: markup ${differences.length ? `differs: ${differences.join(" ")}` : "identical"}; `
      + `pixels 1440 ${same("1440") ? "identical" : "DIFFERENT"}, 1440-full ${same("1440-full") ? "identical" : "DIFFERENT"}\n`);
  }
}

// --- `--drawer`: панель «Принять дело» (Э4) в браузере с настоящим React -------------
// Бандл esbuild с настоящими `CaseAcceptDrawer` и `ProfileHandoffAcknowledgement`
// (как стенд Э7); серверное действие ответа — заглушка в браузере, она записывает
// поля формы, отвечает «сохранено» с новым ключом запроса и, как перечитанная
// страница, кладёт в снимок то, что вернёт чтение 130 после команды 182/249:
// - «Нужно уточнить» — дело в работе у того же куратора, ответ — в снимке;
// - «Принять дело» — ответ в снимке, ждать ответа дело перестаёт;
// - «Отклонить» — назначение снято, дело снова ждёт куратора: у снимка нет
//   назначения и текущего ответа, ответить больше нельзя (`assignmentEventId`
//   и `current` — null, `canRespond` — false).
// Кнопку с панелью страница рисует по тому же `studentsHandoffPending`, что и
// `caseWorkParts`. Проверки печатаются; нарушение — код выхода 1.
const DRAWER_ENTRY = `
const React = require("react");
const { createRoot } = require("react-dom/client");
const { AppRouterContext } = require("next/dist/shared/lib/app-router-context.shared-runtime");
const { CaseAcceptDrawer } = require("@/components/staff/profile/CaseAcceptDrawer");
const { CaseTaskList } = require("@/components/staff/profile/CaseTaskList");
const { FeedMore } = require("@/components/staff/profile/FeedMore");
const { FeedEvent, FeedNote } = require("@/components/staff/profile/FeedRow");
const { studentsHandoffPending } = require("@/components/staff/students/students-queue-view");
const h = React.createElement;
window.__s360 = { calls: [], refreshes: 0 };
const router = { refresh() { window.__s360.refreshes += 1; }, push() {}, replace() {}, back() {}, forward() {}, prefetch() {}, hmrRefresh() {} };
const fixture = JSON.parse(document.getElementById("s360-fixture").textContent);
const snapshot = fixture.snapshot;
function Page() {
  const [current, setCurrent] = React.useState(snapshot);
  window.__s360.answered = (fields, acknowledgementId) => {
    setCurrent((previous) => fields.decision === "declined"
      ? { ...previous, assignmentEventId: null, canRespond: false, current: null }
      : { ...previous, current: { acknowledgementId, decision: fields.decision,
        clarification: fields.clarification || null, agreedContactDate: fields.agreed_contact_date || null, createdAt: "2026-09-27T06:00:00.000Z" } });
  };
  const pending = studentsHandoffPending(current);
  return h("main", { className: "p-6 space-y-6" },
    h("h2", { id: "case-tasks-title", tabIndex: -1, "data-queue-heading": "", className: "t-section" }, "Задачи"),
    pending ? h(CaseAcceptDrawer, { name: "Синтетический студент", snapshot: current, context: fixture.context })
      : h("p", { "data-testid": "s360-after" }, current.assignmentEventId === null ? "Дело ждёт куратора" : "Дело принято"),
    // «Показать ещё» задач и ленты (review Э4): фокус переходит на первую открытую строку.
    h("section", { "data-testid": "s360-tasks" }, h(CaseTaskList, { tasks: fixture.tasks, permissions: fixture.permissions, nowIso: fixture.nowIso })),
    h("section", { "data-testid": "s360-feed" },
      h("ol", null, h(FeedEvent, { text: "Следующий шаг изменён", at: "2026-09-22T05:10:00.000Z", label: "22.09 11:10", href: "#case-header" })),
      h(FeedMore, { count: 2, start: 2, testId: "s360-feed-more" },
        h(FeedNote, { body: "Синтетическая заметка", author: "Сотрудник", at: "2026-09-12T10:10:00.000Z", label: "12.09 16:10", focusTarget: true }),
        h(FeedEvent, { text: "Дело заведено", at: "2026-08-30T05:59:00.000Z", label: "30.08 11:59" }))));
}
createRoot(document.getElementById("root")).render(h(AppRouterContext.Provider, { value: router }, h("div", { className: "v3-world" }, h(Page))));
`;

// Id ответа и новый ключ запроса заглушки: префикс + номер вызова (синтетика).
const DRAWER_ACK = "33333333-5555-4555-8555-00000000000";
const DRAWER_REQUEST = "44444444-5555-4555-8555-00000000000";

async function drawerCheck() {
  const esbuild = require("esbuild");
  const outIndex = process.argv.indexOf("--drawer") + 1;
  const outDir = resolve(process.argv[outIndex] && !process.argv[outIndex].startsWith("--") ? process.argv[outIndex] : join(ROOT, ".impeccable/review"));
  mkdirSync(outDir, { recursive: true });
  const plugin = {
    name: "s360-harness",
    setup(build) {
      build.onResolve({ filter: /^server-only$/ }, () => ({ path: "server-only", namespace: "empty" }));
      build.onLoad({ filter: /.*/, namespace: "empty" }, () => ({ contents: "", loader: "js" }));
      build.onLoad({ filter: /\.css$/ }, () => ({ contents: "", loader: "js" }));
      // Серверные действия — заглушки: ответ на передачу записывает поля и отвечает «сохранено»
      // с новым ключом запроса (как `respondToHandoffAction`) и id ответа по номеру вызова.
      build.onLoad({ filter: /[\\/]src[\\/].+\.tsx?$/ }, (args) => {
        const source = readFileSync(args.path, "utf8");
        if (!/^(?:\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*["']use server["']/u.test(source)) return undefined;
        const names = [...source.matchAll(/export\s+(?:async\s+)?(?:function|const|let)\s+([A-Za-z0-9_$]+)/gu)].map((match) => match[1]);
        return {
          contents: names.map((name) => name === "respondToHandoffAction"
            ? `export async function ${name}(previous, form) { const fields = Object.fromEntries(form.entries()); const n = window.__s360.calls.push(fields); `
              + `const acknowledgementId = "${DRAWER_ACK}" + n; window.__s360.answered(fields, acknowledgementId); `
              + `return { status: "saved", requestId: "${DRAWER_REQUEST}" + n, acknowledgementId, submittedContext: null }; }`
            : `export async function ${name}() { throw new Error("s360 harness: ${name} is not available"); }`).join("\n"),
          loader: "ts",
        };
      });
    },
  };
  const bundle = join(outDir, "f3-drawer-client.js");
  await esbuild.build({
    stdin: { contents: DRAWER_ENTRY, resolveDir: ROOT, sourcefile: "s360-drawer-entry.js", loader: "js" },
    bundle: true, outfile: bundle, format: "iife", platform: "browser", target: "chrome120", jsx: "automatic",
    tsconfig: join(ROOT, "tsconfig.json"), define: { "process.env.NODE_ENV": JSON.stringify("production") },
    banner: { js: "var process = globalThis.process || { env: {} };" }, plugins: [plugin], logLevel: "error",
  });
  const htmlPath = join(outDir, "f3-drawer.html");
  writeFileSync(htmlPath, [
    "<!DOCTYPE html>",
    '<html lang="ru" data-theme="light" class="h-full antialiased">',
    `<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>Принять дело — синтетические данные</title><style>${await compileCss()}</style></head>`,
    `<body class="min-h-full"><div id="root"></div><script type="application/json" id="s360-fixture">${JSON.stringify({
      snapshot: HANDOFF_PENDING,
      // Контекст панели — как его собирает caseWorkParts из уже прочитанного (синтетика).
      context: { handedOffBy: { ...HANDED_OFF_BY, label: workView.caseMomentLabel(HANDED_OFF_BY.at, TODAY) }, direction: "Китай",
        step: "Собрать апостиль на аттестат", sale: null },
      tasks: workView.caseOpenTasks(TASKS, NAME, "active"), nowIso: NOW.toISOString(),
      permissions: { actorMembershipId: ME, admin: false, preview: false, staffComplete: false, staffEdit: false, caseManage: true, caseAssign: false },
    })}</script><script src="f3-drawer-client.js"></script></body></html>`,
  ].join(""));
  const { chromium } = require("playwright");
  const browser = await chromium.launch();
  const failures = [];
  const check = (ok, what) => { process.stdout.write(`${ok ? "ok" : "FAIL"} — ${what}\n`); if (!ok) failures.push(what); };
  try {
    for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
      const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(pathToFileURL(htmlPath).href, { waitUntil: "load" });
      const trigger = page.getByTestId("v3-case-primary");
      await trigger.waitFor();
      const state = () => page.evaluate(() => {
        const dialog = document.querySelector('[data-testid="v3-case-accept-drawer"]');
        const active = document.activeElement;
        return { modal: dialog ? dialog.matches(":modal") : null, focused: active === document.body ? "body" : active ? `${active.tagName.toLowerCase()}:${active.textContent.trim()}` : null,
          pressed: [...document.querySelectorAll('[aria-pressed="true"]')].map((element) => element.textContent.trim()) };
      });
      const w = viewport.width;
      await trigger.click();
      let now = await state();
      check(now.modal === true && now.focused === "button:Принять дело" && now.pressed.join() === "Принять дело", `${w}: «Принять дело» opens the modal panel, focus on the chosen decision`);
      const contextText = await page.getByTestId("v3-case-accept-context").innerText();
      check(/Передал\s+Эрмек Токтосунов · 30\.08 12:00\s+Направление\s+Китай\s+Что дальше\s+Собрать апостиль на аттестат\s+Текущий ответ\s+Ожидает ответа куратора/u.test(contextText)
        && await page.getByTestId("v3-case-accept-context").evaluate((element) => element.compareDocumentPosition(document.querySelector('[role="group"][aria-label="Решение"]')) & Node.DOCUMENT_POSITION_FOLLOWING),
        `${w}: the panel shows the handoff context above the choices (who handed off and when, direction, step, current answer)`);
      await page.screenshot({ path: join(outDir, `f3-drawer-open-${w}.png`) });
      await page.keyboard.press("Escape");
      now = await state();
      check(now.modal === false && now.focused === "button:Принять дело", `${w}: Esc closes the panel and returns focus to the button`);
      await trigger.click();
      await page.getByRole("button", { name: "Нужно уточнить" }).click();
      now = await state();
      check(now.pressed.join() === "Нужно уточнить" && await page.getByLabel("Что нужно уточнить у продаж").isVisible(), `${w}: switching the decision keeps the panel and shows its field`);
      await page.getByRole("button", { name: "Отмена" }).click();
      now = await state();
      check(now.modal === false && now.focused === "button:Принять дело", `${w}: «Отмена» closes the panel and returns focus`);
      // Review 27.09 (голова 5e0d0e95): «Нужно уточнить» дело не принимает, оно в работе у того же куратора.
      // Панель остаётся открытой: «Ответ сохранён.» видно, подтверждение — «Уже сохранено», «Текущий ответ» —
      // новый, фокус — на выбранном решении в панели; Esc закрывает, фокус — на «Принять дело».
      const clarify = async (index) => {
        await trigger.click();
        await page.getByRole("button", { name: "Нужно уточнить", exact: true }).click();
        await page.getByLabel("Что нужно уточнить у продаж").fill("Уточните, оплачен ли перевод аттестата.");
        await page.getByRole("button", { name: "Сохранить уточнение", exact: true }).click();
        // Ждём вызова заглушки, не «Уже сохранено»: закрытая панель должна дать названную ошибку, а не тайм-аут.
        await page.waitForFunction((count) => window.__s360.calls.length === count, index + 1, { timeout: 5000 });
        await page.waitForTimeout(150);
        const after = await page.evaluate(() => {
          const dialog = document.querySelector('[data-testid="v3-case-accept-drawer"]');
          const status = dialog?.querySelector('[role="status"]');
          const submitButton = dialog?.querySelector('button[type="submit"]');
          return { trigger: document.querySelector('[data-testid="v3-case-primary"]') !== null, inside: dialog?.contains(document.activeElement) ?? false,
            status: status && status.checkVisibility() ? status.textContent.trim() : null,
            submit: submitButton ? `${submitButton.textContent.trim()}:${submitButton.disabled ? "disabled" : "enabled"}` : null };
        });
        now = await state();
        check(now.modal === true && after.trigger && after.status === "Ответ сохранён." && after.submit === "Уже сохранено:disabled",
          `${w}: saving «Нужно уточнить» keeps the panel open with a visible «Ответ сохранён.» and «Уже сохранено» (${after.status}; ${after.submit})`);
        check(after.inside && now.focused === "button:Нужно уточнить" && now.pressed.join() === "Нужно уточнить",
          `${w}: after «Нужно уточнить» focus stays in the panel, on the chosen decision (${now.focused})`);
        const answerText = await page.getByTestId("v3-case-accept-context").innerText();
        check(answerText.replace(/\s+/gu, " ").includes("Текущий ответ Нужно уточнение от Sales Уточните, оплачен ли перевод аттестата."),
          `${w}: the panel's «Текущий ответ» is the saved clarification`);
        const calls = await page.evaluate(() => window.__s360.calls);
        const call = calls[index] ?? {};
        check(calls.length === index + 1 && call.decision === "clarification_requested" && call.clarification === "Уточните, оплачен ли перевод аттестата."
          && call.student_case_id === HANDOFF_PENDING.studentCaseId && call.assignment_event_id === HANDOFF_PENDING.assignmentEventId
          && call.request_id === HANDOFF_PENDING.requestId && call.expected_acknowledgement_id === "",
        `${w}: «Сохранить уточнение» sends the answer command once with the snapshot's ids and request id`);
        await page.screenshot({ path: join(outDir, `f3-drawer-clarified-${w}.png`) });
        await page.keyboard.press("Escape");
        now = await state();
        check(now.modal === false && now.focused === "button:Принять дело", `${w}: the case still awaits acceptance — Esc returns focus to «Принять дело»`);
      };
      await clarify(0);
      // После уточнения — приём: тот же вызов с новым ключом запроса и id ответа-уточнения.
      await trigger.click();
      await page.getByRole("button", { name: "Принять дело" }).last().click();
      await page.getByRole("button", { name: "Подтвердить приём" }).click();
      await page.getByText("Дело принято").waitFor();
      await page.waitForTimeout(100);
      let calls = await page.evaluate(() => window.__s360.calls);
      let call = calls[1] ?? {};
      check(calls.length === 2 && call.decision === "accepted" && call.student_case_id === HANDOFF_PENDING.studentCaseId && call.assignment_event_id === HANDOFF_PENDING.assignmentEventId
        && call.request_id === `${DRAWER_REQUEST}1` && call.expected_acknowledgement_id === `${DRAWER_ACK}1`,
      `${w}: confirm sends the same answer command once with the snapshot's ids, the fresh request id and the previous answer id`);
      now = await state();
      check(now.modal === null && now.focused === "h2:Задачи", `${w}: after «Принять дело» the panel is gone and focus lands on «Задачи», not the page (${now.focused})`);
      // Review 27.09 (голова 82d023c9): «Отклонить» снимает назначение (182/249): дело снова ждёт куратора,
      // чтение 130 больше не даёт ответить. Перечитанная страница убирает кнопку вместе с открытой
      // панелью, и фокус переходит на заголовок «Задачи», а не падает на страницу.
      await page.reload({ waitUntil: "load" });
      await trigger.waitFor();
      await trigger.click();
      await page.getByRole("button", { name: "Отклонить", exact: true }).click();
      await page.getByLabel("Причина отклонения").fill("Нагрузка выше нормы до конца октября.");
      await page.waitForTimeout(250); // переход цвета выбранного решения — 150 мс
      await page.screenshot({ path: join(outDir, `f3-drawer-decline-${w}.png`) });
      await page.getByRole("button", { name: "Отклонить назначение", exact: true }).click();
      await page.waitForFunction(() => window.__s360.calls.length === 1, null, { timeout: 5000 });
      await page.waitForTimeout(150);
      calls = await page.evaluate(() => window.__s360.calls);
      call = calls[0] ?? {};
      check(calls.length === 1 && call.decision === "declined" && call.clarification === "Нагрузка выше нормы до конца октября."
        && call.student_case_id === HANDOFF_PENDING.studentCaseId && call.assignment_event_id === HANDOFF_PENDING.assignmentEventId
        && call.request_id === HANDOFF_PENDING.requestId && call.expected_acknowledgement_id === "",
      `${w}: «Отклонить назначение» sends the answer command once with the snapshot's ids and request id`);
      const declined = await page.evaluate(() => ({ trigger: document.querySelector('[data-testid="v3-case-primary"]') !== null,
        after: document.querySelector('[data-testid="s360-after"]')?.textContent ?? null }));
      now = await state();
      check(now.modal === null && !declined.trigger && declined.after === "Дело ждёт куратора",
        `${w}: after «Отклонить» the case awaits a curator — the button and its open panel are gone (${declined.after})`);
      check(now.focused === "h2:Задачи", `${w}: after «Отклонить» focus lands on the «Задачи» heading, not the page (${now.focused})`);
      // «Показать ещё» с клавиатуры: кнопка уходит, фокус — на первой открытой строке, а не на странице.
      const focusAfter = async (section) => {
        await page.getByTestId(section).getByRole("button", { name: /^Показать ещё/u }).focus();
        await page.keyboard.press("Enter");
        await page.waitForTimeout(50);
        return page.evaluate((id) => {
          const active = document.activeElement;
          return { gone: !document.querySelector(`[data-testid="${id}"] button`)?.textContent.startsWith("Показать ещё"),
            where: active === document.body ? "body" : `${active.tagName.toLowerCase()}:${active.getAttribute("data-feed") ?? active.textContent.trim().slice(0, 40)}`,
            ring: active.matches(":focus-visible") };
        }, section);
      };
      const tasksMore = await focusAfter("s360-tasks");
      check(tasksMore.where === "a:Сверить паспортные данные в анкете" && tasksMore.ring, `${w}: tasks «Показать ещё» moves focus to the first revealed task (${tasksMore.where})`);
      const feedMore = await focusAfter("s360-feed");
      const revealed = await page.getByTestId("s360-feed-more").locator("ol > li").count();
      check(feedMore.gone && feedMore.where === "li:note" && feedMore.ring && revealed === 2 && await page.getByText("Синтетическая заметка").isVisible(),
        `${w}: feed «Показать ещё» reveals the rows and moves focus to the first one (${feedMore.where})`);
      check(errors.length === 0, `${w}: no browser errors${errors.length ? `: ${errors.join("; ")}` : ""}`);
      await context.close();
    }
  } finally {
    await browser.close();
  }
  if (failures.length) process.exit(1);
}

// --- «Кабинет студента»: щелчки по действиям карточки в настоящем браузере (03.12.2026) --------------------------------
// `--cabinet [outDir]`: клиентский блок действия (`CaseCabinetAccount`: «Открыть кабинет» и «Выдать новый пароль» /
// «Сбросить пароль») собирается esbuild в браузерный пакет, серверные действия — заглушки с теми же ответами, что у настоящих
// (`created` с временным паролем, `reset` с новым). Проверяется то, чего статический рендер не видит: форма и логин,
// пароль виден один раз и переживает обновление карточки (состояние «Кабинета нет» → «Не входил»), подтверждение перед
// сбросом, фокус, готовое сообщение для WhatsApp. Живые Auth и база здесь не участвуют: их проверяют наборы 343/344/374.
const CABINET_ENTRY = `
const React = require("react");
const { createRoot } = require("react-dom/client");
const { AppRouterContext } = require("next/dist/shared/lib/app-router-context.shared-runtime");
const { CaseCabinetAccount } = require("@/components/staff/profile/CaseCabinetAccount");
const h = React.createElement;
window.__cab = { calls: [], refreshes: 0, flips: 0 };
const fixture = JSON.parse(document.getElementById("cabinet-fixture").textContent);
const query = new URLSearchParams(location.search);
function Page() {
  // Ответ сервера после обновления карточки: кабинет создан, студент не входил — действие стало «Выдать новый пароль».
  const [phase, setPhase] = React.useState({ mode: query.get("mode") === "reset" ? "reset" : "open", label: query.get("label") ?? "Выдать новый пароль" });
  const router = React.useMemo(() => ({
    refresh() { window.__cab.refreshes += 1; setTimeout(() => { window.__cab.flips += 1; setPhase({ mode: "reset", label: "Выдать новый пароль" }); }, 0); },
    push() {}, replace() {}, back() {}, forward() {}, prefetch() {}, hmrRefresh() {},
  }), []);
  return h(AppRouterContext.Provider, { value: router },
    h("main", { className: "p-6" },
      h("section", { "data-testid": "cabinet-slot", className: "max-w-xl space-y-3" },
        h("p", { "data-testid": "cabinet-phase" }, phase.mode === "open" ? "Кабинета нет" : "Кабинет открыт"),
        h(CaseCabinetAccount, {
          studentCaseId: fixture.caseId, requestId: fixture.requestId, firstName: "Айдай", lastName: "Чынарова",
          portalOrigin: "https://app.example.invalid", mode: phase.mode,
          reset: { requestId: fixture.resetRequestId, login: "aidai.chynarova", email: null, label: phase.label },
        }))));
}
createRoot(document.getElementById("root")).render(h("div", { className: "v3-world" }, h(Page)));
`;

async function cabinetCheck() {
  const esbuild = require("esbuild");
  const outIndex = process.argv.indexOf("--cabinet") + 1;
  const outDir = resolve(process.argv[outIndex] && !process.argv[outIndex].startsWith("--") ? process.argv[outIndex] : join(ROOT, ".impeccable/review"));
  mkdirSync(outDir, { recursive: true });
  const STUBS = {
    createStudentCaseAccountAction: "export async function createStudentCaseAccountAction(previous, form) { const fields = Object.fromEntries(form.entries()); "
      + "window.__cab.calls.push({ action: 'create', fields }); "
      + "if (new URLSearchParams(location.search).get('create') === 'already') return { status: 'already_created', requestId: 'next-create', login: 'aidai.chynarova' }; "
      + "return { status: 'created', requestId: 'next-create', account: "
      + "{ firstName: fields.first_name, lastName: fields.last_name, login: 'aidai.chynarova', password: '482915' } }; }",
    resetStudentPasswordAction: "export async function resetStudentPasswordAction(previous, form) { const fields = Object.fromEntries(form.entries()); "
      + "window.__cab.calls.push({ action: 'reset', fields }); return { status: 'reset', requestId: 'next-reset', password: '739104' }; }",
  };
  const plugin = {
    name: "cabinet-harness",
    setup(build) {
      build.onResolve({ filter: /^server-only$/ }, () => ({ path: "server-only", namespace: "empty" }));
      build.onLoad({ filter: /.*/, namespace: "empty" }, () => ({ contents: "", loader: "js" }));
      build.onLoad({ filter: /\.css$/ }, () => ({ contents: "", loader: "js" }));
      build.onLoad({ filter: /[\\/]src[\\/].+\.tsx?$/ }, (args) => {
        const source = readFileSync(args.path, "utf8");
        if (!/^(?:\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*["']use server["']/u.test(source)) return undefined;
        const names = [...source.matchAll(/export\s+(?:async\s+)?(?:function|const|let)\s+([A-Za-z0-9_$]+)/gu)].map((match) => match[1]);
        return {
          contents: names.map((name) => STUBS[name] ?? `export async function ${name}() { throw new Error("cabinet harness: ${name} is not available"); }`).join("\n"),
          loader: "js",
        };
      });
    },
  };
  const bundle = join(outDir, "cabinet-client.js");
  await esbuild.build({
    stdin: { contents: CABINET_ENTRY, resolveDir: ROOT, sourcefile: "cabinet-entry.js", loader: "js" },
    bundle: true, outfile: bundle, format: "iife", platform: "browser", target: "chrome120", jsx: "automatic",
    tsconfig: join(ROOT, "tsconfig.json"), define: { "process.env.NODE_ENV": JSON.stringify("production") },
    banner: { js: "var process = globalThis.process || { env: {} };" }, plugins: [plugin], logLevel: "error",
  });
  const htmlPath = join(outDir, "cabinet.html");
  writeFileSync(htmlPath, [
    "<!DOCTYPE html>",
    '<html lang="ru" data-theme="light" class="h-full antialiased">',
    `<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>Кабинет студента — синтетические данные</title><style>${await compileCss()}</style></head>`,
    `<body class="min-h-full"><div id="root"></div><script type="application/json" id="cabinet-fixture">${JSON.stringify({
      caseId: CASE_ID, requestId: uuid("12121212", 20), resetRequestId: uuid("12121212", 21),
    })}</script><script src="cabinet-client.js"></script></body></html>`,
  ].join(""));
  const { chromium } = require("playwright");
  const browser = await chromium.launch();
  const failures = [];
  const check = (ok, what) => { process.stdout.write(`${ok ? "ok" : "FAIL"} — ${what}\n`); if (!ok) failures.push(what); };
  const OPEN_MESSAGE = "Здравствуйте, Айдай! Ваш кабинет EVO: https://app.example.invalid/login\nЛогин: aidai.chynarova\nВременный пароль: 482915\nПри первом входе придумайте свой пароль.";
  const RESET_MESSAGE = "Здравствуйте! Пароль от вашего кабинета EVO сброшен: https://app.example.invalid/login\nЛогин: aidai.chynarova\nВременный пароль: 739104\nПри входе придумайте свой пароль.";
  try {
    for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
      const w = viewport.width;
      const open = async (query) => {
        const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
        // Буфер обмена — запись в массив: файловый адрес разрешений на буфер не получает.
        await context.addInitScript(() => {
          window.__clip = [];
          Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text) => { window.__clip.push(text); } }, configurable: true });
        });
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));
        await page.goto(`${pathToFileURL(htmlPath).href}${query}`, { waitUntil: "load" });
        await page.getByTestId("cabinet-slot").waitFor();
        return { context, page, errors };
      };
      const focused = (page) => page.evaluate(() => {
        const active = document.activeElement;
        return active === document.body ? "body" : `${active.tagName.toLowerCase()}:${active.getAttribute("data-testid") ?? active.textContent.trim()}`;
      });
      const heights = (page) => page.evaluate(() => [...document.querySelectorAll("button, input:not([type=hidden])")]
        .filter((element) => element.getBoundingClientRect().height > 0).map((element) => ({ text: (element.textContent || element.name).trim(), h: Math.round(element.getBoundingClientRect().height) })));

      // 1. «Кабинета нет»: форма с именем из анкеты, логин виден до открытия, кабинет открывается, пароль виден один раз.
      {
        const { context, page, errors } = await open("");
        check(await page.getByLabel("Имя").inputValue() === "Айдай" && await page.getByLabel("Фамилия").inputValue() === "Чынарова", `${w}: the form starts with the name from the анкета`);
        const login = () => page.locator("form[data-testid=case-cabinet-account] p.t-meta").innerText();
        const before = await login();
        await page.getByLabel("Фамилия").fill("Бекова");
        const after = await login();
        check(/^Логин: [a-z.]+$/u.test(before) && /^Логин: [a-z.]+$/u.test(after) && before !== after, `${w}: the login that will be made is shown before opening and follows the name (${before} → ${after})`);
        await page.getByLabel("Фамилия").fill("Чынарова");
        await page.screenshot({ path: join(outDir, `cabinet-form-${w}.png`) });
        const small = (await heights(page)).filter((box) => box.h < 44);
        check(small.length === 0, `${w}: the form's buttons and fields are 44 px (${JSON.stringify(small)})`);
        await page.getByRole("button", { name: "Открыть кабинет", exact: true }).click();
        const created = page.getByTestId("case-cabinet-created");
        await created.waitFor();
        const createdText = await created.innerText();
        check(createdText.includes("Пароль виден только сейчас: отправьте его студенту.") && createdText.includes("Логин: aidai.chynarova") && createdText.includes("Временный пароль: 482915"),
          `${w}: «Открыть кабинет» shows the login and the temporary password once, with the warning`);
        await page.waitForFunction(() => document.activeElement?.getAttribute("data-testid") === "case-cabinet-created");
        check(await focused(page) === "div:case-cabinet-created", `${w}: focus moves to the new password, which the staff member dictates or copies`);
        let calls = await page.evaluate(() => window.__cab.calls);
        check(calls.length === 1 && calls[0].action === "create" && calls[0].fields.first_name === "Айдай" && calls[0].fields.last_name === "Чынарова"
          && calls[0].fields.request_id === `${uuid("12121212", 20)}` && calls[0].fields.student_case_id === CASE_ID,
        `${w}: the action gets the case, the names and the card's own request id once`);
        // Карточка обновилась: сервер ответил «кабинет открыт, не входил» — действие стало «Выдать новый пароль», а пароль остался.
        await page.waitForFunction(() => window.__cab.flips === 1, null, { timeout: 5000 });
        const phase = await page.getByTestId("cabinet-phase").innerText();
        check(phase === "Кабинет открыт" && await created.isVisible() && (await created.innerText()).includes("Временный пароль: 482915"),
          `${w}: after the card refreshes («Кабинета нет» → «Кабинет открыт») the password shown once is still on screen`);
        check(await page.getByRole("button", { name: "Выдать новый пароль" }).count() === 0, `${w}: the new-password button does not replace the shown password`);
        await page.screenshot({ path: join(outDir, `cabinet-created-${w}.png`) });
        await page.getByRole("button", { name: "Скопировать сообщение для WhatsApp" }).click();
        const clip = await page.evaluate(() => window.__clip);
        check(clip.length === 1 && clip[0] === OPEN_MESSAGE, `${w}: «Скопировать сообщение для WhatsApp» puts the ready message with the login and password on the clipboard`);
        check((await created.innerText()).includes("Сообщение скопировано."), `${w}: the copy is confirmed in words`);
        check(errors.length === 0, `${w}: no browser errors (open)${errors.length ? `: ${errors.join("; ")}` : ""}`);
        await context.close();
      }

      // 1b. Повтор запроса, ответ которого потерялся: кабинет уже есть. Об этом сказано словами, карточка обновилась и показывает
      // новый пароль вместо формы, а не остаётся с устаревшим «Кабинета нет».
      {
        const { context, page, errors } = await open("?create=already");
        await page.getByRole("button", { name: "Открыть кабинет", exact: true }).click();
        await page.getByText("Этот кабинет уже открыт: логин aidai.chynarova. Пароль показывался один раз.").waitFor();
        await page.waitForFunction(() => window.__cab.flips === 1, null, { timeout: 5000 });
        check(await page.evaluate(() => window.__cab.refreshes) === 1, `${w}: «уже открыт» refreshes the card once`);
        await page.getByRole("button", { name: "Выдать новый пароль", exact: true }).waitFor();
        check(await page.getByTestId("cabinet-phase").innerText() === "Кабинет открыт" && await page.getByLabel("Имя").count() === 0,
          `${w}: after «уже открыт» the card shows the open cabinet and its new-password action, not the stale form`);
        check(errors.length === 0, `${w}: no browser errors («уже открыт»)${errors.length ? `: ${errors.join("; ")}` : ""}`);
        await context.close();
      }

      // 2. «Не входил» / «Входил»: одна кнопка, подтверждение, новый пароль виден один раз.
      for (const label of ["Выдать новый пароль", "Сбросить пароль"]) {
        const { context, page, errors } = await open(`?mode=reset&label=${encodeURIComponent(label)}`);
        const opener = page.getByRole("button", { name: label, exact: true });
        await opener.waitFor();
        check(await page.locator('button[type="submit"]').count() === 0, `${w}: «${label}» is not a submit: nothing is sent before the confirmation`);
        check(await page.getByLabel("Имя").count() === 0, `${w}: «${label}»: there is no form to open a cabinet`);
        await opener.click();
        const confirm = page.getByTestId("case-cabinet-reset-confirm");
        await confirm.waitFor();
        check((await confirm.innerText()).includes("Старый пароль студента перестанет работать. Продолжить?"), `${w}: «${label}» asks first: the old password will stop working`);
        await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "Продолжить");
        check(await focused(page) === "button:Продолжить", `${w}: focus is on the confirming button`);
        check((await page.evaluate(() => window.__cab.calls.length)) === 0, `${w}: «${label}» sent nothing yet`);
        await page.screenshot({ path: join(outDir, `cabinet-confirm-${w}-${label === "Сбросить пароль" ? "signed" : "never"}.png`) });
        await page.getByRole("button", { name: "Отмена", exact: true }).click();
        await page.waitForFunction((text) => document.activeElement?.textContent?.trim() === text, label);
        check(await confirm.count() === 0 && await focused(page) === `button:${label}`, `${w}: «Отмена» closes the question and returns focus to «${label}»`);
        await opener.click();
        await page.getByRole("button", { name: "Продолжить", exact: true }).click();
        const done = page.getByTestId("case-cabinet-reset-done");
        await done.waitFor();
        const doneText = await done.innerText();
        check(doneText.includes("Пароль виден только сейчас: отправьте его студенту.") && doneText.includes("Логин: aidai.chynarova") && doneText.includes("Временный пароль: 739104"),
          `${w}: «${label}» shows the new temporary password once, with the login and the warning`);
        const calls = await page.evaluate(() => window.__cab.calls);
        check(calls.length === 1 && calls[0].action === "reset" && calls[0].fields.student_case_id === CASE_ID && calls[0].fields.request_id === `${uuid("12121212", 21)}`
          && Object.keys(calls[0].fields).sort().join() === "request_id,student_case_id", `${w}: the reset sends exactly the case and its own request id, once`);
        check(await focused(page) === "div:case-cabinet-reset-done", `${w}: focus moves to the new password, which the staff member dictates or copies`);
        await page.getByRole("button", { name: "Скопировать сообщение для WhatsApp" }).click();
        const clip = await page.evaluate(() => window.__clip);
        check(clip.length === 1 && clip[0] === RESET_MESSAGE, `${w}: «${label}»: the copied message names the login and the new password`);
        await page.screenshot({ path: join(outDir, `cabinet-reset-done-${w}-${label === "Сбросить пароль" ? "signed" : "never"}.png`) });
        check(errors.length === 0, `${w}: no browser errors («${label}»)${errors.length ? `: ${errors.join("; ")}` : ""}`);
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
  if (failures.length) process.exit(1);
}

// Как модуль (`require`) harness отдаёт синтетические сценарии дела и их сборку — для проверки «Нового вида»
// (`card-next-static-render.cjs`); как скрипт — работает по ключам ниже.
if (require.main !== module) {
  module.exports = { SCENARIOS, buildParts, withContexts, compileCss, writeHtml, settle, STATIC_NAV, ROOT, ADMIN, CURATOR, NAME, CASE_ID, LEAD_ID, ORG, uuid, RETURN_TO, NOTES };
} else if (process.argv.includes("--json")) {
  process.stdout.write(JSON.stringify(Object.keys(SCENARIOS).map((name) => ({ name, html: renderWorkspace(name) }))));
} else if (process.argv.includes("--drawer")) {
  drawerCheck().catch((error) => {
    console.error(error);
    process.exit(1);
  });
} else if (process.argv.includes("--cabinet")) {
  cabinetCheck().catch((error) => {
    console.error(error);
    process.exit(1);
  });
} else if (process.argv.includes("--screenshots")) {
  screenshots().catch((error) => {
    console.error(error);
    process.exit(1);
  });
} else {
  console.error("usage: case-static-render.cjs --json | --screenshots [outDir] [--only=page,…] [--f3] | --drawer [outDir] | --cabinet [outDir]");
  process.exit(2);
}
