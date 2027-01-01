"use strict";

// CJS-скрипт с runtime require-hook'ом (Module._extensions): компиляция
// .ts/.tsx на лету возможна только через require, ESM-import здесь не
// применим по построению (тот же приём, что в tasks-static-render.cjs).
/* eslint-disable @typescript-eslint/no-require-imports */

/**
 * Статический рендер «Сегодня» (по людям, 27.12.2026) и раздела «Динамика по дням» «Отчёта продаж».
 *
 * «Сегодня» — НАСТОЯЩАЯ `main/page.tsx` с настоящими чтениями `readTodayQueue` (права по ролям, независимые источники,
 * пределы страниц): подменены только её границы — кто вошёл, читатели очереди, набор телефонии, имена клиентов у перезвонов и
 * часы. Данные СИНТЕТИЧЕСКИЕ: люди, задачи, лиды и переписки выдуманы для проверки вёрстки и не являются записями EVO. Живой
 * Supabase, права и данные этот рендер не проверяет.
 *
 *   node tests/e2e/today-static-render.cjs --page-json
 *     → stdout: JSON [{ name, props, html, groups }] — страница по сценариям: свойства, которые она отдаёт браузеру
 *       (сериализуемость проверяется), разметка, а у части — и она же с каждой открытой группой (для tests/ui-next-today.test.mjs).
 *   node tests/e2e/today-static-render.cjs --next-props
 *     → stdout: свойства страницы по сценариям (для tests/e2e/ui-next-today-client.cjs — тот же компонент в Chromium).
 *   node tests/e2e/today-static-render.cjs --next [outDir] [--only a,b]
 *     → снимки страниц с `AppShell` на 1440×900, 1280×800 и 390×844 и измерения.
 *   node tests/e2e/today-static-render.cjs --json
 *     → stdout: JSON [{ name, html }] — отчёт продаж без оболочки (для tests/v3-today-queue.test.mjs).
 *   node tests/e2e/today-static-render.cjs --screenshots [outDir]
 *     → отчёт продаж с AppShell, CSS страниц сотрудников (Tailwind v4 через @tailwindcss/postcss, как в сборке) и снимки
 *       Playwright Chromium: настоящий `SalesRegisterView` с синтетическими записями, раздел «Динамика по дням» открыт
 *       (выбран период; 1440, 1280, 390 во весь рост) и свёрнут по умолчанию под записями (1440 и 390 во весь рост).
 *       По умолчанию outDir — .impeccable/review (не коммитится).
 */

const { existsSync, mkdirSync, readFileSync, writeFileSync } = require("node:fs");
const Module = require("node:module");
require("./next-dynamic-alias.cjs");
const { renderSettled } = require("./render-settled.cjs");
const { assertFlightProps } = require("./flight-props.cjs");
const { join, resolve } = require("node:path");
const { pathToFileURL } = require("node:url");
const ts = require("typescript");

const ROOT = resolve(__dirname, "../..");

// --- require-hook: .ts/.tsx компилируются TypeScript'ом в CJS ---------------
const compile = (source) =>
  ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  }).outputText;

for (const extension of [".ts", ".tsx"]) {
  Module._extensions[extension] = (module, filename) => {
    module._compile(compile(readFileSync(filename, "utf8")), filename);
  };
}
// Статический импорт логотипа: next/image получает объект как от сборщика.
Module._extensions[".png"] = (module, filename) => {
  module.exports = { src: pathToFileURL(filename).href, width: 1843, height: 842 };
};

const originalResolve = Module._resolveFilename;
Module._resolveFilename = function patchedResolve(request, ...rest) {
  if (request === "server-only") {
    return originalResolve.call(this, join(ROOT, "node_modules/server-only/empty.js"), ...rest);
  }
  if (typeof request === "string" && request.startsWith("@/")) {
    const base = join(ROOT, "src", request.slice(2));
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

const { staffRoleKeys } = require("./staff-role-templates.cjs");

// --- синтетические данные ---------------------------------------------------
// «Сейчас» — суббота 26.09.2026, 10:00 по Бишкеку (04:00 UTC).
const NOW = new Date("2026-09-26T04:00:00.000Z");
const TODAY = "2026-09-26";
const ORG = "eeeeeeee-4444-4444-8444-000000000000";
const memberId = (n) => `aaaaaaaa-1111-4111-8111-${String(n).padStart(12, "0")}`;
/** Смотрящая: администратор или руководитель отдела; ведёт и своих лидов, и своих студентов. */
const ME = memberId(1);
/** Куратор, продажник с полным днём, продажник без срочного и тот, кто не ведёт ни лидов, ни студентов. */
const CURATOR = memberId(2);
const SELLER = memberId(3);
const QUIET = memberId(4);
const OFFICE = memberId(5);
/** Новенькие: ни лидов, ни студентов, ни задач у них ещё нет. */
const NEW_SELLER = memberId(6);
const NEW_CURATOR = memberId(7);
const NAMES = {
  [ME]: "Айна Тестова", [CURATOR]: "Бекболот Примеров", [SELLER]: "Марат Примеров", [QUIET]: "Динара Образцова", [OFFICE]: "Улан Черновиков",
  [NEW_SELLER]: "Эсен Новичков", [NEW_CURATOR]: "Салтанат Новичкова",
};
/** Кто работает и кому можно назначить лид или студента. Второй администратор может всё, но сотрудник отдела от этого не он. */
const PEOPLE = [
  ...Object.entries(NAMES).map(([membershipId, displayName]) => ({
    membershipId, displayName, role: null, sales: [ME, SELLER, QUIET, NEW_SELLER].includes(membershipId), admissions: [ME, CURATOR, NEW_CURATOR].includes(membershipId),
  })),
  { membershipId: memberId(8), displayName: "Азиз Главнов", role: "admin", sales: true, admissions: true },
];
const staffId = (n) => `bbbbbbbb-5555-4555-8555-${String(n).padStart(12, "0")}`;
const caseTaskId = (n) => `cccccccc-6666-4666-8666-${String(n).padStart(12, "0")}`;
const caseId = (n) => `dddddddd-2222-4222-8222-${String(n).padStart(12, "0")}`;
const leadId = (n) => `ffffffff-3333-4333-8333-${String(n).padStart(12, "0")}`;

function staffTask(n, fields) {
  const assignee = fields.assignee ?? ME;
  return {
    id: staffId(n), organizationId: ORG, creatorMembershipId: ME, creatorDisplayName: NAMES[ME],
    assigneeMembershipId: assignee, assigneeDisplayName: NAMES[assignee], title: fields.title, description: null,
    status: fields.status ?? "open", priority: "normal", dueOn: fields.dueOn ?? null, dueAt: fields.dueAt ?? null,
    version: "3", sourceMessageId: null, createdAt: "2026-09-20T05:00:00.000Z", updatedAt: "2026-09-24T05:00:00.000Z",
  };
}

function caseTask(n, fields) {
  const assignee = fields.assignee ?? ME;
  const dueOn = fields.dueOn ?? null;
  const dueAt = fields.dueAt ?? null;
  return {
    sortAt: dueAt ?? (dueOn ? `${dueOn}T00:00:00+06:00` : "9999-12-31T00:00:00+00:00"),
    organizationId: ORG, caseTaskId: caseTaskId(n), version: "5", studentCaseId: caseId(fields.caseNo ?? n), studentDisplayName: fields.student,
    caseState: "active", taskType: "follow_up", title: fields.title, status: fields.status ?? "open", priority: "normal",
    dueOn, dueAt, studentVisible: false, assigneeMembershipId: assignee, assigneeDisplayName: NAMES[assignee],
    createdAt: "2026-09-18T05:00:00.000Z", updatedAt: "2026-09-24T05:00:00.000Z",
  };
}

const BAND_OF = (step, due) => {
  if (!step) return "no_step";
  if (!due) return "undated";
  if (due < TODAY) return "overdue";
  if (due === TODAY) return "today";
  return due <= "2026-09-27" ? "this_week" : "later";
};

function caseRow(n, fields) {
  const curator = fields.curator === undefined ? ME : fields.curator;
  const step = fields.step ?? null;
  const due = step ? fields.due ?? null : null;
  const band = BAND_OF(step, due);
  const rank = step === null ? 2 : due === null ? 1 : 0;
  return {
    studentCaseId: caseId(n), studentDisplayName: fields.name, state: fields.state ?? "active",
    admissionsDirection: fields.direction ?? "CN", targetCountry: null, targetDegree: "Бакалавриат",
    pipelineStage: fields.stage ?? "documents", pipelineHidden: false, nextAction: step, nextActionDueOn: due, dueBand: band,
    admissionsVersion: "4", currentCuratorMembershipId: curator, currentCuratorDisplayName: curator ? NAMES[curator] : null,
    isMine: curator === ME, attentionFlags: fields.flags ?? [], overdueTaskCount: fields.overdueTasks ?? 0,
    documents: fields.docs ? { total: 8, submitted: fields.docs, correctionRequired: 0, rejected: 0, approved: 2, missing: 8 - fields.docs - 2, oldestSubmittedAt: fields.docsSince ?? null } : null,
    updatedAt: "2026-09-24T05:00:00.000000Z", cursor: `due|${rank}|${due ?? "infinity"}|${caseId(n)}`,
  };
}

function page(view, rows, nextCursor = null) {
  return { view, sort: "due", today: TODAY, rows, nextCursor };
}

function lead(n, fields) {
  const dueDate = fields.due ?? null;
  const due = dueDate === null ? "none" : dueDate < TODAY ? "overdue" : dueDate === TODAY ? "today" : "later";
  const owner = fields.owner === undefined ? ME : fields.owner;
  return {
    id: leadId(n), name: fields.name, stageKey: fields.stage ?? "no_answer", source: fields.source ?? "website",
    nextAction: fields.action ?? null, nextActionAt: dueDate ? `${dueDate.slice(8)}.${dueDate.slice(5, 7)}` : null, due,
    stageAgeDays: fields.stage === "handed_off" ? null : fields.age ?? 2, latestNote: null, href: `/profile?id=${leadId(n)}`,
    workflow: {
      leadId: leadId(n), currentOwnerMembershipId: owner, currentOwnerDisplayName: owner ? NAMES[owner] : null,
      stageKey: fields.stage === "handed_off" ? "qualified" : fields.stage ?? "no_answer",
      nextActionText: fields.action ?? null, nextActionDueDate: dueDate, workflowVersion: "7",
    },
  };
}

function chat(n, fields) {
  return {
    studentCaseId: caseId(n), studentDisplayName: fields.name, lastMessageSnippet: "Когда будет готов перевод?",
    lastMessageAt: fields.at, lastMessageAuthorMembershipId: "aaaaaaaa-9999-4999-8999-000000000009",
    awaitState: "needs_reply", unread: true,
  };
}

const STAFF_TASKS = [
  staffTask(1, { title: "Согласовать шаблон письма о визовом собеседовании", dueAt: "2026-09-26T09:00:00.000Z" }),
  staffTask(2, { title: "Отправить партнёру пакет по весеннему набору", dueOn: "2026-09-24" }),
  staffTask(3, { title: "Собрать отчёт по оплатам за сентябрь для руководителя", dueOn: "2026-09-29" }),
  staffTask(4, { title: "Подготовить вопросы к планёрке" }),
];
const CASE_TASKS = [
  caseTask(1, { title: "Записать на визу X1", student: "Нурай Образцова", dueOn: "2026-09-25", caseNo: 3 }),
  caseTask(2, { title: "Проверить перевод диплома", student: "Тимур Демонстров", dueOn: TODAY, caseNo: 4 }),
  caseTask(3, { title: "Проверить сроки подачи в Варшаве", student: "Камила Вымыслова", dueOn: TODAY, assignee: CURATOR, caseNo: 5 }),
  caseTask(4, { title: "Отправить анкету в UCSI", student: "Тимур Демонстров", dueOn: "2026-09-20", status: "done", caseNo: 4 }),
  caseTask(5, { title: "Уточнить дату прилёта и встречу в аэропорту", student: "Эмиль Пробный", dueAt: "2026-10-03T05:00:00.000Z", caseNo: 6 }),
  caseTask(6, { title: "Проверить перевод", student: "Кирилл Чужой", dueOn: "2026-09-20", assignee: CURATOR, caseNo: 13 }),
];
const MINE_ROWS = [
  caseRow(1, { name: "Алина Условная", step: "Собрать апостиль на аттестат", due: "2026-09-23" }),
  caseRow(2, { name: "Данияр Макетов", step: "Позвонить семье о бюджете на обучение", due: TODAY, direction: "MY" }),
  caseRow(3, { name: "Нурай Образцова", stage: "visa" }),
  caseRow(7, { name: "Руслан Черновиков", step: "Отправить пакет документов в UCSI", due: "2026-10-02", direction: "MY" }),
  caseRow(8, { name: "Софья Эскизова", step: "Уточнить у семьи список документов" }),
  caseRow(9, { name: "Арсен Шаблонов", step: "Встретить в аэропорту", due: "2026-10-20", stage: "predeparture" }),
  caseRow(10, { name: "Мадина Пробная", step: "Дождаться решения по заявке", due: "2026-09-30", flags: ["overdue"], stage: "awaiting_decision" }),
];
/** Дела куратора: ждущее принятия, документы на проверке, без следующего шага. «Ждёт принятия» база ставит только делу в работе (450). */
const CURATOR_ROWS = [
  caseRow(11, { name: "Ильяс Новиков", stage: "new", step: "Познакомиться с семьёй", curator: CURATOR, flags: ["awaiting_ack"] }),
  caseRow(13, { name: "Кирилл Чужой", step: "Проверить перевод", due: "2026-09-20", curator: CURATOR, flags: ["overdue"] }),
  caseRow(21, { name: "Жибек Документова", step: "Собрать пакет", docs: 3, docsSince: "2026-09-20T05:00:00.000Z", curator: CURATOR }),
  caseRow(22, { name: "Тилек Проверяев", step: "Сверить паспорт", due: TODAY, docs: 1, docsSince: "2026-09-25T05:00:00.000Z", curator: CURATOR }),
  caseRow(23, { name: "Медина Набросова", stage: "shortlist", curator: CURATOR }),
];
/** Дела без куратора: новое и то, которое уже в работе. */
const UNCURATED = [
  caseRow(12, { name: "Жанна Вводная", state: "pending", stage: "new", curator: null, flags: ["needs_curator"] }),
  caseRow(14, { name: "Лейла Тестовая", step: "Собрать пакет", due: "2026-10-05", curator: null, flags: ["needs_curator"] }),
];
const MY_LEADS = [
  lead(1, { name: "Асель Проектова", action: "Перезвонить после консультации", due: "2026-09-24" }),
  lead(2, { name: "Максат Пилотный", action: "Отправить договор и счёт", due: TODAY, stage: "qualified" }),
  lead(3, { name: "Гульнара Экспериментова", stage: "new" }),
  lead(4, { name: "Олжас Пробников", action: "Встреча в офисе", due: "2026-10-01", stage: "meeting_scheduled" }),
  lead(5, { name: "Нурлан Переданов", stage: "handed_off", action: null }),
];
const UNASSIGNED = [
  lead(6, { name: "Эльмира Формова", stage: "new", owner: null, source: "website", age: 0 }),
  lead(7, { name: "Амир Входящий", stage: "new", owner: null, source: "whatsapp", age: 3 }),
];
/** Лиды коллег: у продажника по одному в «Просрочено», «Сегодня» и «Без шага» и один вне 14 дней, у второго — ничего срочного. */
const TEAM_LEADS = [
  lead(31, { name: "Сезим Условнова", owner: SELLER, action: "Позвонить после вебинара", due: "2026-09-25", stage: "qualified" }),
  lead(32, { name: "Тилек Макетов", owner: SELLER, action: "Отправить список вузов", due: TODAY }),
  lead(33, { name: "Аяна Эскизова", owner: SELLER, stage: "potential", age: 12 }),
  lead(34, { name: "Бермет Вымыслова", owner: SELLER, action: "Встреча в офисе", due: "2026-10-28", stage: "meeting_scheduled" }),
  lead(35, { name: "Канат Неспешнов", owner: QUIET, action: "Вернуться к разговору", due: "2026-11-20", stage: "potential" }),
];
/** Ничьих заявок больше, чем страница берёт у одного списка (30): 34 ждут разбора и звонок с незнакомого номера. */
const ALL_UNASSIGNED = [
  ...UNASSIGNED,
  ...Array.from({ length: 32 }, (_, index) => lead(61 + index, { name: `Проба ${String(index + 1).padStart(2, "0")} Анкетова`, stage: "new", owner: null, age: 4 })),
  lead(60, { name: "Звонок +996 ••• 00 01 23", source: "phone_call", stage: "new", owner: null, age: 1 }),
];
const CHATS = [
  chat(3, { name: "Нурай Образцова", at: "2026-09-25T12:00:00.000Z" }),
  chat(13, { name: "Кирилл Чужой", at: "2026-09-24T09:00:00.000Z" }),
  // У дела нет куратора, ответить некому: переписка остаётся у того, кто видит отдел.
  chat(14, { name: "Лейла Тестовая", at: "2026-09-22T08:30:00.000Z" }),
];
/** Рабочие задачи коллег: два перезвона продажника и задача того, кто не ведёт ни лидов, ни студентов. */
const TEAM_TASKS = [
  staffTask(31, { title: "Перезвонить клиенту", assignee: SELLER, dueAt: "2026-09-26T09:30:00.000Z" }),
  staffTask(32, { title: "Перезвонить клиенту: недозвон", assignee: SELLER, dueOn: "2026-09-24" }),
  staffTask(33, { title: "Подготовить зал ко дню открытых дверей", assignee: OFFICE, dueOn: TODAY }),
];
/** Одни и те же записи для всех: чьи они и что из них видно, решают читатели и страница по смотрящему. */
const WORLD = {
  people: PEOPLE,
  staff: [...STAFF_TASKS, ...TEAM_TASKS],
  cases: CASE_TASKS,
  students: [...MINE_ROWS, ...CURATOR_ROWS, ...UNCURATED],
  leads: [...MY_LEADS, ...TEAM_LEADS, ...ALL_UNASSIGNED],
  chats: CHATS,
  /** Чей лид у перезвона (задача → лид); у «недозвона» 32 лид смотрящему не открыт, и база его не называет. */
  taskLeads: { [staffId(31)]: leadId(34) },
};

// --- кто смотрит ------------------------------------------------------------
const actor = (fields) => ({
  authUserId: "bbbbbbbb-7777-4777-8777-000000000001", profileId: "bbbbbbbb-7777-4777-8777-000000000002",
  membershipId: ME, organizationId: ORG, platformAccessVersion: 1, email: "synthetic@example.invalid", presentationRole: null,
  ...fields,
});
const own = (label) => [{ id: "99999999-1111-4111-8111-000000000001", roleId: "99999999-1111-4111-8111-000000000002", label, bundleId: "b", bundleVersion: 1, scope: { kind: "own", key: null, resourceKind: null } }];
// Права — шаблонов миграции 173 вместе с общими разделами, как у настоящих
// ролей: у Admissions есть и `lead.read`, но продаж она не ведёт.
const ACTORS = {
  admin: actor({ displayName: "Администратор (синтетический)", systemRole: "admin", assignments: [], permissionKeys: [] }),
  admissions: actor({
    displayName: "Куратор (синтетический)", systemRole: "staff", assignments: own("Admissions"), permissionKeys: staffRoleKeys("admissions"),
  }),
  sales: actor({
    displayName: "Менеджер продаж (синтетический)", systemRole: "staff", assignments: own("Sales Manager"), permissionKeys: staffRoleKeys("sales-manager"),
  }),
  seller: actor({ membershipId: SELLER, displayName: NAMES[SELLER], systemRole: "staff", assignments: own("Sales"), permissionKeys: staffRoleKeys("sales") }),
  curator: actor({ membershipId: CURATOR, displayName: NAMES[CURATOR], systemRole: "staff", assignments: own("Admissions"), permissionKeys: staffRoleKeys("admissions") }),
  // Руководителя продаж отличает не роль («Sales Manager» носят и продажники), а отчёт звонков по всем; руководитель ОЗО назначает кураторов.
  headSales: actor({
    displayName: NAMES[ME], systemRole: "staff", assignments: own("Sales Manager"), permissionKeys: [...staffRoleKeys("sales-manager"), "telephony.report.read.all"],
  }),
  office: actor({ membershipId: OFFICE, displayName: NAMES[OFFICE], systemRole: "staff", assignments: own("Marketing"), permissionKeys: ["staff.task.complete", "staff.task.create", "staff.task.edit", "staff.task.read"] }),
  headAdmissions: actor({ displayName: NAMES[ME], systemRole: "staff", assignments: own("Admissions Manager"), permissionKeys: staffRoleKeys("admissions-manager") }),
  previewSales: actor({ displayName: "Администратор (синтетический)", systemRole: "admin", assignments: [], permissionKeys: [], presentationRole: "sales" }),
  previewAdmissions: actor({ displayName: "Администратор (синтетический)", systemRole: "admin", assignments: [], permissionKeys: [], presentationRole: "admissions" }),
};

/** Виды очереди студентов — как `case_queue_in_view` (245): «шаг не задан» и «ждёт ответа» тоже требуют действия. */
const STUDENT_VIEWS = {
  mine: (row, viewer) => row.state === "active" && row.currentCuratorMembershipId === viewer,
  active: (row) => row.state === "active",
  needs_curator: (row) => row.attentionFlags.includes("needs_curator"),
  needs_action: (row, _viewer, chats) => row.attentionFlags.some((flag) => ["overdue", "awaiting_ack", "needs_curator"].includes(flag))
    || (row.state === "active" && !row.nextAction) || chats.some((thread) => thread.studentCaseId === row.studentCaseId),
};
const LEAD_ASSIGNMENTS = { mine: (owner, viewer) => owner === viewer, unassigned: (owner) => owner === null, all: () => true };

/**
 * Читатели как у сервера: отбор вида — по смотрящему, курсоры, граница срока у задач по студентам. `fail` — чтение упало,
 * `cut` — отдано не целиком; называют чтение (`tasks`, `leads`, `chats`, `teammates`) или вид очереди студентов (`needs_action`, `active`…).
 */
function readers(world, { fail = [], cut = [] }) {
  const check = (name) => { if (fail.includes(name)) throw new Error(`synthetic ${name} failure`); };
  return {
    async listStaffTaskPages(viewer, { view }) {
      check("tasks");
      const rows = world.staff.filter((task) => task.status !== "done" && (view === "all" || task.assigneeMembershipId === viewer.membershipId));
      return { rows, complete: !cut.includes("tasks") };
    },
    async listCaseTasks(_viewer, options) {
      check("tasks");
      return { rows: world.cases.filter((task) => (task.dueOn ?? task.dueAt?.slice(0, 10) ?? "9999") <= options.dueTo), nextCursor: null };
    },
    async readStudentCaseQueue(viewer, { view, cursor }) {
      check(view);
      const rows = world.students.filter((row) => STUDENT_VIEWS[view](row, viewer.membershipId, world.chats))
        .map((row) => ({ ...row, isMine: row.currentCuratorMembershipId === viewer.membershipId }));
      return page(view, cursor ? [] : rows, cut.includes(view) ? rows.at(-1).cursor : null);
    },
    async readLeads(viewer, assignment) {
      check("leads");
      return { leads: world.leads.filter((entry) => LEAD_ASSIGNMENTS[assignment](entry.workflow.currentOwnerMembershipId, viewer.membershipId)), truncated: cut.includes("leads") };
    },
    async readChats() {
      check("chats");
      return { rows: world.chats, truncated: cut.includes("chats") };
    },
    async readWaitingChats() {
      check("inbox");
      return { rows: world.waiting ?? [], truncated: cut.includes("inbox") };
    },
    async readTeammates(_viewer, team) {
      check("teammates");
      const { todayTeammates } = require(join(ROOT, "src/lib/v3/today-team.ts"));
      const assignable = (section) => new Set(world.people.filter((person) => team[section] && person[section]).map((person) => person.membershipId));
      return todayTeammates(world.people, assignable("sales"), assignable("admissions"));
    },
  };
}

/** Клиенты перезвонов — как `staff_task_lead_refs_v1` (367): не больше 50 разных задач; чего смотрящему не видно, того в ответе нет. */
function taskLeadRefs(world, ids) {
  if (ids.length > 50 || new Set(ids).size !== ids.length) throw new Error("synthetic staff_task_lead_refs_invalid");
  return ids.flatMap((taskId) => {
    const found = world.leads.find((entry) => entry.id === world.taskLeads[taskId]);
    return found ? [{ taskId, leadId: found.id, clientDisplayName: found.name, clientPhone: null }] : [];
  });
}

const CALLS_OPEN = { status: "ready", mapped: true };
/** Пустые дни: ни одной строки в 14 днях — задача без срока и лид в декабре; у куратора нет ничего. */
const NOTHING = { people: PEOPLE, staff: [], cases: [], students: [], leads: [], chats: [], taskLeads: {} };
const QUIET_DAY = {
  ...NOTHING,
  staff: [staffTask(9, { title: "Подготовить вопросы к планёрке", assignee: SELLER })],
  leads: [lead(36, { name: "Олжас Декабрёв", owner: SELLER, action: "Вернуться к разговору", due: "2026-12-01", stage: "potential" })],
};

/** Ответ чтения «Лиды и конверсия»: строки месяца по людям и источникам (числа выдуманы). Без него стенд отвечает «не ведёт продажи». */
const salesRow = (owner, source, leads, fields = {}) => ({ period: "month", owner, source, leads, qualified: 0, meeting: 0, met: 0, handed: 0, previous: 0, ...fields });
const SALES = (scope, actorMembershipId, rows) => ({ status: "available", actorMembershipId, data: { scope, today: TODAY, rows } });
const SELLER_ROWS = [
  salesRow(SELLER, "whatsapp", 14, { qualified: 6, meeting: 3, met: 2, handed: 1, previous: 9 }),
  salesRow(SELLER, "calls", 30, { qualified: 2 }),
];
const TEAM_ROWS = [
  ...SELLER_ROWS, salesRow(ME, "instagram", 3, { qualified: 1 }), salesRow(null, "other", 5), salesRow(QUIET, "amocrm", 40, { handed: 4 }),
  salesRow(SELLER, "whatsapp", 4, { period: "week", qualified: 2 }),
];

/** Кто смотрит, чей список (`who`) и какая группа (`group`) открыты и что с чтениями. Записи — общие (`WORLD`), если сценарий не дал своих. */
const SCENARIOS = {
  employee: { actor: "seller" },
  office: { actor: "office" },
  // Перезвон продаж, назначенный куратору, ему не показывается.
  curator: { actor: "curator", world: { ...WORLD, staff: [...WORLD.staff, staffTask(20, { title: "Перезвонить клиенту", assignee: CURATOR, dueOn: "2026-08-01" })] } },
  // Назначает ответственных, но отделом не руководит.
  "sales-manager": { actor: "sales" },
  "head-sales": { actor: "headSales" },
  "head-sales-person": { actor: "headSales", who: `sales-${SELLER}` },
  "head-sales-quiet": { actor: "headSales", who: `sales-${QUIET}` },
  "head-sales-nobody": { actor: "headSales", who: "sales-none" },
  "head-sales-own": { actor: "headSales", who: "own" },
  // Старая ссылка: этого человека в отделе уже нет, а такой группы не бывает.
  "head-sales-stale": { actor: "headSales", who: `sales-${memberId(9)}`, group: "later" },
  // В «Ждут» у него никого.
  "head-sales-person-waiting": { actor: "headSales", who: `sales-${SELLER}`, group: "waiting" },
  // Список сотрудников не прочитался: в отделе — все, чью работу отдал сервер.
  "head-sales-unlisted": { actor: "headSales", fail: ["teammates"] },
  "head-admissions": { actor: "headAdmissions" },
  "head-admissions-person": { actor: "headAdmissions", who: `admissions-${CURATOR}` },
  admin: { actor: "admin" },
  "admin-sales": { actor: "admin", who: "sales" },
  "admin-person": { actor: "admin", who: `sales-${SELLER}` },
  "admin-work": { actor: "admin", who: "work" },
  "admin-calls": { actor: "admin", group: "calls" },
  "admin-calls-dial": { actor: "admin", group: "calls", dial: CALLS_OPEN },
  // Ошибка переписок и неполное «Требуют действия»: остальное видно, числа гаснут только у групп, которые от них зависят.
  partial: { actor: "curator", cut: ["needs_action"], fail: ["chats"] },
  // Доска продаж отдана руководителю не целиком.
  "head-partial": { actor: "headSales", cut: ["leads"] },
  empty: { actor: "seller", world: QUIET_DAY },
  "empty-admissions": { actor: "curator", world: NOTHING },
  "preview-sales": { actor: "previewSales" },
  "preview-admissions": { actor: "previewAdmissions" },
  // «Лиды и конверсия»: отдел у руководителя, один человек на его вкладке, свои у продажника, чужой отдел у админа, сбой чтения.
  "sales-conversion-head": { actor: "headSales", sales: SALES("team", ME, TEAM_ROWS) },
  "sales-conversion-person": { actor: "headSales", who: `sales-${SELLER}`, sales: SALES("team", ME, TEAM_ROWS) },
  "sales-conversion-mine": { actor: "headSales", who: "own", sales: SALES("team", ME, TEAM_ROWS) },
  "sales-conversion-seller": { actor: "seller", sales: SALES("own", SELLER, SELLER_ROWS) },
  "sales-conversion-admissions-tab": { actor: "admin", who: `admissions-${CURATOR}`, sales: SALES("team", ME, TEAM_ROWS) },
  "sales-conversion-failed": { actor: "headSales", sales: { status: "unavailable" } },
  // Чтение цифр ещё не ответило: страница не ждёт его.
  "sales-conversion-slow": { actor: "headSales", sales: "never" },
};

// --- рендер ------------------------------------------------------------------
const routerStub = {
  back() {}, forward() {}, refresh() {}, hmrRefresh() {}, push() {}, replace() {}, prefetch() {},
};

function withContexts(node, search = "") {
  return createElement(
    AppRouterContext.Provider,
    { value: routerStub },
    createElement(
      PathnameContext.Provider,
      { value: "/main" },
      createElement(
        SearchParamsContext.Provider,
        { value: new URLSearchParams(search) },
        createElement(ImageConfigContext.Provider, { value: { ...imageConfigDefault, unoptimized: true } }, node),
      ),
    ),
  );
}

/** Часы страницы: «сейчас» она берёт сама. */
async function atNow(run) {
  const RealDate = Date;
  globalThis.Date = class extends RealDate {
    constructor(...args) { if (args.length) super(...args); else super(NOW.getTime()); }
    static now() { return NOW.getTime(); }
  };
  try { return await run(); } finally { globalThis.Date = RealDate; }
}

let realReadTodayQueue = null;

/**
 * «Сегодня» — настоящая `main/page.tsx`: подменены только её границы, поэтому своей копии сборки страницы у стенда нет. Подключается
 * здесь, а не вверху: рендеру отчёта (`stubModule`) нужны ещё не загруженные модули. Что страница отдаёт ленивому входу
 * (`TodayNextLazy`), обязано пройти границу сервер → клиент: функции и экземпляры классов — отказ.
 */
async function buildNextPage(name) {
  const { actor: role, who: list = null, group = null, world = WORLD, dial = { status: "off" }, ...answers } = SCENARIOS[name];
  const who = ACTORS[role];
  const guards = require(join(ROOT, "src/lib/platform-guards.ts"));
  const todaySource = require(join(ROOT, "src/lib/v3/today-source.ts"));
  const dialSource = require(join(ROOT, "src/lib/v3/telephony-dial-source.ts"));
  const salesSource = require(join(ROOT, "src/lib/v3/today-sales-source.ts"));
  const taskRepository = require(join(ROOT, "src/lib/server/platform-staff-task-repository.ts"));
  const { default: MainPart } = require(join(ROOT, "src/app/(staff)/main/page.tsx"));
  realReadTodayQueue ??= todaySource.readTodayQueue;
  guards.requireV3PageActor = async () => who;
  dialSource.readDialOptions = async () => dial;
  salesSource.readTodaySales = answers.sales === "never" ? () => new Promise(() => {}) : async () => answers.sales ?? { status: "hidden" };
  taskRepository.readStaffTaskLeadRefs = async (_viewer, ids) => taskLeadRefs(world, ids);
  todaySource.readTodayQueue = (viewer, options) => realReadTodayQueue(viewer, { ...options, readers: readers(world, answers) });
  const node = await atNow(() => MainPart({ searchParams: Promise.resolve({}) }));
  assertFlightProps(node.props, `${name}: TodayNextLazy`);
  // Цифры продаж приезжают промисом: его значение проходит ту же границу сервер → клиент.
  if (node.props.sales && answers.sales !== "never") assertFlightProps(await node.props.sales, `${name}: sales`);
  return { who, node, props: node.props, selection: { who: list, group } };
}

let realAddress = null;

/**
 * Страница такой, какой её показывает браузер по адресу этого списка и группы (`todayHref`). Выбор стоит после «#», серверу он не виден:
 * без выбора работает настоящий `useTodayAddress` (сервер отдаёт всё сразу), иначе стенд отвечает за браузер. Сам адрес — нажатия,
 * «Назад», меню — проверяет tests/e2e/ui-next-today-client.cjs.
 */
function renderSelected(node, { who = null, group = null } = {}) {
  const address = require(join(ROOT, "src/components/staff/today-next/useTodayAddress.ts"));
  const { todayHref } = require(join(ROOT, "src/lib/v3/today-view.ts"));
  realAddress ??= address.useTodayAddress;
  const { hash } = new URL(todayHref(who, group), "https://crm.test");
  address.useTodayAddress = hash ? () => hash : realAddress;
  return renderSettled(withContexts(node));
}

/**
 * «Отчёт продаж» с разделом «Динамика по дням» (графики и воронка ушли сюда
 * со стартовой страницы). Страница — настоящий `SalesRegisterView`: его
 * чтения подменены синтетическими записями (require.cache), раздел —
 * настоящий `SalesDynamics` с синтетической когортой (нарастающим итогом,
 * как у `funnel-source`) и воронкой по определению доски (`salesBoardFunnel`:
 * переданный лид — «Переданы»). `open` — выбран период: раздел открыт; без
 * периода он свёрнут под записями.
 */
function stubModule(path, exports) {
  const filename = join(ROOT, path);
  const stub = new Module(filename);
  stub.filename = filename;
  stub.loaded = true;
  stub.exports = exports;
  require.cache[filename] = stub;
}

const SALE = (n, fields) => ({
  id: `99999999-2222-4222-8222-${String(n).padStart(12, "0")}`, version: 1, reportMonth: "2026-09-01", signingDate: fields.signed,
  applicantName: fields.name, phone: "", country: fields.country, university: "", program: fields.program, direction: fields.country,
  intake: "", contractNumber: "", managerLabel: fields.manager, statusRaw: "", ownerMembershipId: null,
  serviceCostRaw: "", serviceCostMinor: fields.cost, serviceCostCurrency: "USD", paidRaw: "", paidMinor: fields.paid, paidCurrency: "USD",
  needsReview: fields.review ?? false, notes: "", archived: false, sourceKey: null, sourceKind: "manual", leadId: null, clientId: null,
  sourceSha256: null, sourceSheet: null, sourceRow: null, updatedAt: "2026-09-24T05:00:00.000Z",
  // Строка v2 (253): сумма в валюте договора, причины пометки ключами сервера, пометки переноса, ключ менеджера.
  paidContractMinor: null, paidContractCurrency: null, reviewReasons: [], importFlags: [],
  managerKey: fields.manager.trim().replace(/\s+/gu, " ").replace(/[.\s]+$/u, "").toLowerCase(),
  withdrawal: null, parentName: "", parentPhone: "", paidDate: null, receiptNote: "", extraPayments: [], receipts: [],
});
const SALES_ROWS = [
  SALE(1, { name: "Айдана Примерова", country: "Китай", program: "Бакалавриат, экономика", manager: "Менеджер А", signed: "2026-09-22", cost: 250000, paid: 125000 }),
  SALE(2, { name: "Нурбек Шаблонов", country: "Малайзия", program: "Foundation", manager: "Менеджер Б", signed: "2026-09-18", cost: 180000, paid: 180000 }),
  SALE(3, { name: "Алия Образцова", country: "Польша", program: "Магистратура, IT", manager: "Менеджер А", signed: "2026-09-09", cost: 300000, paid: 0, review: true }),
];

function stubSalesRegister() {
  stubModule("src/lib/v3/sales-register-source.ts", {
    async readSalesRegisterWriteAccess() { return "allowed"; },
    async readSalesRegisterDirections() { return ["Китай", "Малайзия", "Польша"]; },
    async readSalesRegisterManagement() { return { status: "denied" }; },
    async readSalesRegisterIntakeOptions() { return null; },
    async readSalesRegisterWorkspace() {
      return {
        year: 2026, month: 9, totalCount: SALES_ROWS.length, rows: SALES_ROWS, selected: null, offset: 0, hasMore: false,
        totals: [{ currency: "USD", costMinor: 730000, paidMinor: 305000 }], unresolvedCostCount: 0, unresolvedPaidCount: 0,
        targets: [], ownerOptions: [], query: null, managerKey: null, withdrawn: { count: 0, paid: [] },
        managerOptions: [{ key: "менеджер а", name: "Менеджер А", count: 2 }, { key: "менеджер б", name: "Менеджер Б", count: 1 }],
      };
    },
  });
  stubModule("src/lib/v3/finance-entry-source.ts", { async readMonthlyPaymentSummary() { return null; } });
  // «Продажи» по дате продажи (Э2, 247): три записи сентября, все с датой продажи.
  stubModule("src/lib/v3/sales-numbers-source.ts", {
    async readSalesCount(actor, period) {
      return { status: "available", count: { ...period, sales: 3, undated: 0, otherSaleDate: 0, filedElsewhere: 0 } };
    },
    async readLeadHandoffStrip() { return { status: "unavailable" }; },
  });
  // Формы и просмотр записи в виде списка не рисуются; их серверные действия рендеру не нужны.
  stubModule("src/components/staff/SalesRegisterForms.tsx", { SalesRegisterForm: () => null, SalesTargetForm: () => null });
  stubModule("src/components/staff/SalesRecordPreview.tsx", {
    SalesRecordPreview: () => null,
    // Шапка боковой панели записи (Э7): запись здесь не открывается, но отчёт импортирует функцию.
    salesRecordPanelHeader: () => ({ title: "Запись продажи", context: null, open: null }),
  });
}

async function buildReport(report) {
  const { open, leadsOnly } = report;
  stubSalesRegister();
  const { SalesDynamicsReport, SalesRegisterView } = require(join(ROOT, "src/components/staff/SalesRegisterView.tsx"));
  const { SalesDynamics } = require(join(ROOT, "src/components/staff/SalesDynamics.tsx"));
  const { salesBoardFunnel } = require(join(ROOT, "src/lib/v3/sales-board-funnel.ts"));
  const { salesDynamicsCarry, salesDynamicsHref } = require(join(ROOT, "src/lib/sales-register-navigation.ts"));
  const { FUNNEL_STEP, leadStage } = require(join(ROOT, "src/lib/v3/wording.ts"));
  const title = (key) => { const word = leadStage(key); return word.charAt(0).toUpperCase() + word.slice(1); };
  const stages = ["new", "no_answer", "qualified", "meeting_scheduled", "meeting_completed", "potential"]
    .map((key) => ({ key, title: title(key), gate: key === "qualified", terminal: false }))
    .concat([{ key: "handed_off", title: FUNNEL_STEP.handed, gate: false, terminal: true }]);
  const board = [...MY_LEADS, ...UNASSIGNED];
  // Без записей отчёта — только параметры раздела: выбрана неделя, как после нажатия «Неделя».
  const query = leadsOnly ? { view: "sales", period: "week" } : open ? { view: "sales", year: "2026", month: "9", period: "week" } : { view: "sales", year: "2026", month: "9" };
  const periods = [["today", "Сегодня"], ["yesterday", "Вчера"], ["week", "Неделя"], ["month", "Месяц"], ["custom", "Период"]];
  // Подписи и значения — как у `funnel-source`: «20 сен», серии нарастающим итогом.
  const days = ["20 сен", "21 сен", "22 сен", "23 сен", "24 сен", "25 сен", "26 сен"];
  const cumulative = (values) => { let total = 0; return values.map((value) => (total += value)); };
  const dynamics = createElement(SalesDynamics, {
    id: "sales-dynamics",
    open,
    choices: periods.map(([key, label]) => ({ key, title: label, href: salesDynamicsHref(query, { key }), active: key === (open ? "week" : "month") })),
    range: null,
    periodText: "20 сен — 26 сен",
    formAction: "/finance#sales-dynamics",
    carry: salesDynamicsCarry(query),
    retryHref: salesDynamicsHref(query, { key: "week" }),
    read: {
      dashboard: {
        figures: {
          counts: { leads: 12, qualified: 5, handed: 2 },
          metrics: [
            { label: FUNNEL_STEP.leads, value: 12, insteadOfDelta: null },
            { label: FUNNEL_STEP.qualified, value: 5, insteadOfDelta: null },
            { label: FUNNEL_STEP.handed, value: 2, insteadOfDelta: null },
          ],
          stages: [],
        },
        trend: {
          label: "20 сен — 26 сен",
          ticks: days,
          series: [
            { label: FUNNEL_STEP.leads, values: cumulative([1, 3, 0, 2, 4, 1, 1]), emphasis: "primary" },
            { label: FUNNEL_STEP.qualified, values: cumulative([0, 1, 0, 1, 2, 1, 0]), emphasis: "secondary" },
            { label: FUNNEL_STEP.handed, values: cumulative([0, 0, 0, 1, 0, 1, 0]), emphasis: "secondary" },
          ],
        },
      },
      funnel: salesBoardFunnel({ leads: board, truncated: false }, stages),
      sales: { status: "available", count: { from: "2026-09-20", to: "2026-09-26", sales: 2, undated: 0, otherSaleDate: 0, filedElsewhere: 0 } },
    },
  });
  // Роль с lead.read без записей отчёта (Admissions по 173): страница — только раздел, как у `main/page.tsx`.
  return leadsOnly ? SalesDynamicsReport({ dynamics }) : SalesRegisterView({ actor: ACTORS.sales, query, dynamics });
}

async function compileCss() {
  const postcss = require("postcss");
  const tailwind = require("@tailwindcss/postcss");
  const globalsPath = join(ROOT, "src/app/globals.css");
  const result = await postcss([tailwind({ base: ROOT, optimize: false })]).process(readFileSync(globalsPath, "utf8"), { from: globalsPath });
  const fonts = ["golos-text", "jetbrains-mono"].map((font) => {
    const dir = join(ROOT, "node_modules/@fontsource-variable", font);
    return readFileSync(join(dir, "wght.css"), "utf8").replaceAll("url(./files/", `url(${pathToFileURL(join(dir, "files")).href}/`);
  });
  return [...fonts, result.css, ...["staff.css", "reports-overview.css"].map((file) => readFileSync(join(ROOT, "src/app/(staff)", file), "utf8"))].join("\n");
}

async function renderFullPage(name) {
  const { AppShell } = require(join(ROOT, "src/components/staff/AppShell.tsx"));
  const report = REPORTS[name];
  const { who, node } = { who: report.leadsOnly ? ACTORS.admissions : ACTORS.sales, node: await buildReport(report) };
  const page = createElement(
    "div",
    { className: "v3-world", "data-surface": "staff" },
    createElement(AppShell, { actor: who, initialNotifications: null }, node),
  );
  // Отчёт — `/main?view=sales`: меню подсвечивает «Отчёт продаж», а не «Сегодня».
  return renderToStaticMarkup(withContexts(page, reportSearch(report)));
}

async function renderNextFullPage(name) {
  const { AppShell } = require(join(ROOT, "src/components/staff/AppShell.tsx"));
  const { who, node, selection } = await buildNextPage(name);
  const page = createElement(
    "div",
    { className: "v3-world", "data-surface": "staff", "data-ui": "next" },
    createElement(AppShell, { actor: who, initialNotifications: null }, node),
  );
  return renderSelected(page, selection);
}

/**
 * Отчёт продаж: раздел открыт (выбран период) или свёрнут по умолчанию под
 * записями; `leadsOnly` — роль с lead.read без записей (Admissions по 173):
 * страница из одного открытого раздела.
 */
const REPORTS = {
  "report-dynamics": { open: true, leadsOnly: false },
  "report-collapsed": { open: false, leadsOnly: false },
  "report-lead-read": { open: true, leadsOnly: true },
};
const reportSearch = (report) => report.open ? "tab=sales&period=week" : "tab=sales";

async function screenshots() {
  const outIndex = process.argv.indexOf("--screenshots") + 1;
  const outDir = resolve(process.argv[outIndex] && !process.argv[outIndex].startsWith("--") ? process.argv[outIndex] : join(ROOT, ".impeccable/review"));
  mkdirSync(outDir, { recursive: true });
  const DESKTOP = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 };
  const LAPTOP = { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 };
  const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
  const widths = [["1440", DESKTOP], ["1280", LAPTOP], ["390", PHONE]];
  const css = await compileCss();
  const { chromium } = require("playwright");
  const browser = await chromium.launch();
  try {
    for (const name of Object.keys(REPORTS)) {
      const html = await renderFullPage(name);
      const htmlPath = join(outDir, `today-${name}.html`);
      writeFileSync(htmlPath, [
        "<!DOCTYPE html>",
        '<html lang="ru" data-theme="light" class="h-full antialiased">',
        `<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>Сегодня — EVO CRM (синтетические данные)</title><style>${css}</style></head>`,
        `<body class="min-h-full">${html}</body></html>`,
      ].join(""));
      const shots = name === "report-dynamics" || name === "report-lead-read"
        ? [[`today-${name}-1440.png`, DESKTOP, true], [`today-${name}-1280.png`, LAPTOP, true], [`today-${name}-390.png`, PHONE, true]]
        : name === "report-collapsed"
          ? [[`today-${name}-1440.png`, DESKTOP, true], [`today-${name}-390.png`, PHONE, true]]
          : [...widths.map(([width, context]) => [`today-${name}-${width}.png`, context, false]),
          ...(name === "admin" ? [[`today-${name}-1440-full.png`, DESKTOP, true], [`today-${name}-390-full.png`, PHONE, true],
            // Reflow 320 CSS px (WCAG 1.4.10): без горизонтальной прокрутки.
            [`today-${name}-320.png`, { ...PHONE, viewport: { width: 320, height: 700 } }, false],
            // Фокус клавиатуры: строка «Сегодня» (лид) и строка задачи — рамка всей строки.
            [`today-focus-row-1440.png`, DESKTOP, false, '[data-today-source="leads"] [data-queue-open]'],
            [`today-focus-task-1440.png`, DESKTOP, false, '[data-kind="staff"] [data-queue-open]'],
            [`today-focus-row-390.png`, PHONE, false, '[data-today-source="leads"] [data-queue-open]'],
            [`today-focus-task-390.png`, PHONE, false, '[data-kind="staff"] [data-queue-open]']] : [])];
      for (const [file, context, fullPage, focus] of shots) {
        const browserContext = await browser.newContext(context);
        const tab = await browserContext.newPage();
        const errors = [];
        tab.on("pageerror", (error) => errors.push(error.message));
        await tab.goto(pathToFileURL(htmlPath).href, { waitUntil: "load" });
        await tab.evaluate(() => document.fonts.ready);
        // Логотип оболочки — картинка с диска: снимок после её загрузки. Оболочка держит
        // логотип и в скрытой на этой ширине строке; ленивая картинка там не грузится.
        await tab.waitForFunction(() => [...document.images].every((image) => image.complete || image.getClientRects().length === 0));
        if (errors.length) throw new Error(`${file}: browser errors:\n${errors.join("\n")}`);
        let focusFacts = "";
        if (focus) {
          await tab.keyboard.press("Tab");
          await tab.locator(focus).first().focus();
          focusFacts = await tab.evaluate(() => {
            const active = document.activeElement;
            active.scrollIntoView({ block: "center" });
            const row = active.closest("li");
            const style = getComputedStyle(row);
            return ` focusVisible=${active.matches(":focus-visible")} rowOutline=${style.outlineStyle}/${style.outlineWidth}/${style.outlineColor}`;
          });
        }
        const metrics = await tab.evaluate(() => {
          const main = document.querySelector('[data-testid="v3-operational-dashboard"]') ?? document.querySelector("main");
          const firstBand = main?.querySelector("section h2");
          const rows = [...document.querySelectorAll("[data-queue-row]")];
          const small = [...main.querySelectorAll("*")].filter((element) => {
            if (!element.childNodes.length || ![...element.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim())) return false;
            const style = getComputedStyle(element);
            const box = element.getBoundingClientRect();
            return box.width > 0 && style.visibility !== "hidden" && parseFloat(style.fontSize) < 12;
          }).length;
          const targets = [...main.querySelectorAll("a, button")].filter((element) => {
            const box = element.getBoundingClientRect();
            if (box.width === 0 || element.closest("[popover]")) return false;
            return box.height < 24 && box.width < 24;
          }).length;
          return {
            overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            h1: document.querySelectorAll("h1").length,
            firstBandTop: firstBand ? Math.round(firstBand.getBoundingClientRect().top) : null,
            rowsInViewport: rows.filter((row) => { const box = row.getBoundingClientRect(); return box.top >= 0 && box.bottom <= window.innerHeight; }).length,
            rowHeight: rows.length ? Math.round(Math.min(...rows.map((row) => row.getBoundingClientRect().height))) : null,
            textUnder12: small,
            tinyTargets: targets,
            // Отчёт: переключатель периода и график помещаются без прокрутки (0 — всё видно).
            periodOverflow: (() => { const nav = document.querySelector('nav[aria-label="Период"]'); return nav ? nav.scrollWidth - nav.clientWidth : null; })(),
            trendTicksOutside: (() => {
              const chart = document.querySelector("details[open] figure[aria-label]");
              if (!chart) return null;
              const box = chart.getBoundingClientRect();
              return [...chart.querySelectorAll("[data-trend-tick]")].filter((tick) => {
                const rect = tick.getBoundingClientRect();
                return rect.width > 0 && (rect.left < box.left - 1 || rect.right > box.right + 1);
              }).length;
            })(),
            trendTicksShown: (() => {
              const chart = document.querySelector("details[open] figure[aria-label]");
              return chart ? [...chart.querySelectorAll("[data-trend-tick]")].filter((tick) => tick.getBoundingClientRect().width > 0).length : null;
            })(),
            solidRed: [...document.querySelectorAll("main a, main button")].filter((element) => getComputedStyle(element).backgroundColor === "rgb(215, 2, 23)"
              && element.getBoundingClientRect().width > 0).length,
          };
        });
        await tab.screenshot({ path: join(outDir, file), fullPage });
        const facts = Object.entries(metrics).filter(([, value]) => value !== null).map(([key, value]) => `${key}=${value}`).join(" ");
        process.stdout.write(`${file}: ${facts}${focusFacts}\n`);
        await browserContext.close();
      }
    }
  } finally {
    await browser.close();
  }
}




// Вне запроса `cookies()` не работает; страница cookie не читает, поэтому заглушка пустая.
require("next/headers").cookies = async () => ({ get: () => undefined });

/** Страницы, которые отдаются ещё и с каждой открытой группой. */
const WITH_GROUPS = ["sales-manager", "employee", "curator", "head-sales", "head-admissions", "admin"];

async function pageJson() {
  const out = [];
  for (const name of Object.keys(SCENARIOS)) {
    const { node, props, selection } = await buildNextPage(name);
    const groups = {};
    for (const group of WITH_GROUPS.includes(name) ? props.board.bands : []) groups[group] = await renderSelected(node, { group });
    out.push({ name, props, html: await renderSelected(node, selection), groups });
  }
  process.stdout.write(JSON.stringify(out));
}

/** Свойства страницы по сценариям — для tests/e2e/ui-next-today-client.cjs (тот же компонент в Chromium). */
async function nextProps() {
  const out = {};
  for (const name of ["head-sales", "admin", "partial", "empty-admissions", "sales-conversion-head", "sales-conversion-failed"]) {
    const { props } = await buildNextPage(name);
    // Промис в JSON не уходит: отдаётся значение, стенд браузера снова делает из него промис.
    out[name] = props.sales ? { ...props, sales: await props.sales } : props;
  }
  process.stdout.write(JSON.stringify(out));
}

/**
 * «Сегодня»: снимки на 1440×900, 1280×800 и 390×844 (и во весь рост) и измерения — переполнение, высота страницы,
 * вкладки, числа, строки, цели нажатия.
 *   node tests/e2e/today-static-render.cjs --next [outDir] [--only a,b]
 */
async function nextScreenshots() {
  const outIndex = process.argv.indexOf("--next") + 1;
  const outDir = resolve(process.argv[outIndex] && !process.argv[outIndex].startsWith("--") ? process.argv[outIndex] : join(ROOT, ".impeccable/review"));
  mkdirSync(outDir, { recursive: true });
  const widths = [
    ["1440", { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 }],
    ["1280", { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 }],
    ["390", { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }],
  ];
  const css = await compileCss();
  const { chromium } = require("playwright");
  const browser = await chromium.launch();
  const wanted = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1].split(",") : Object.keys(SCENARIOS);
  // Боковая прокрутка страницы — отказ, а не строка в отчёте.
  const sideways = [];
  try {
    for (const name of wanted) {
      const html = await renderNextFullPage(name);
      const htmlPath = join(outDir, `tn-${name}.html`);
      writeFileSync(htmlPath, [
        "<!DOCTYPE html>",
        '<html lang="ru" data-theme="light" class="h-full antialiased">',
        `<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>Сегодня — EVO CRM (синтетические данные)</title><style>${css}</style></head>`,
        `<body class="min-h-full">${html}</body></html>`,
      ].join(""));
      for (const [width, context] of widths) {
        for (const fullPage of [false, true]) {
          const file = `tn-${name}-${width}${fullPage ? "-full" : ""}.png`;
          const browserContext = await browser.newContext(context);
          const tab = await browserContext.newPage();
          const errors = [];
          tab.on("pageerror", (error) => errors.push(error.message));
          await tab.goto(pathToFileURL(htmlPath).href, { waitUntil: "load" });
          await tab.evaluate(() => document.fonts.ready);
          await tab.waitForFunction(() => [...document.images].every((image) => image.complete || image.getClientRects().length === 0));
          if (errors.length) throw new Error(`${file}: browser errors:\n${errors.join("\n")}`);
          const metrics = await tab.evaluate(() => {
            const main = document.querySelector('[data-testid="v3-operational-dashboard"]') ?? document.querySelector("main");
            const visible = (element) => { const box = element.getBoundingClientRect(); const style = getComputedStyle(element); return box.width > 0 && box.height > 0 && style.visibility !== "hidden"; };
            const small = [...main.querySelectorAll("*")].filter((element) => [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim()) && visible(element) && parseFloat(getComputedStyle(element).fontSize) < 12).length;
            const targets = [...main.querySelectorAll("a, button")].filter((element) => visible(element) && !element.closest("[popover]") && element.getBoundingClientRect().height < 24 && element.getBoundingClientRect().width < 24 && !element.matches("[aria-label^=Пояснение]")).length;
            return {
              overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
              h1: document.querySelectorAll("h1").length,
              tabRows: main.querySelectorAll("[data-today-tabs] nav").length,
              numbers: main.querySelectorAll("[data-today-numbers] > [data-today-number]").length,
              tables: main.querySelectorAll("[data-today-table]").length,
              rows: [...main.querySelectorAll("[data-queue-row]")].filter(visible).length,
              rowHeights: [...new Set([...main.querySelectorAll("[data-queue-row]")].filter(visible).map((row) => Math.round(row.getBoundingClientRect().height)))].join("/") || null,
              textUnder12: small,
              tinyTargets: targets,
              pageHeight: document.documentElement.scrollHeight,
              mainHeight: Math.round(main.getBoundingClientRect().height),
              solidRed: [...main.querySelectorAll("a, button")].filter((element) => visible(element) && getComputedStyle(element).backgroundColor === "rgb(215, 2, 23)").length,
            };
          });
          await tab.screenshot({ path: join(outDir, file), fullPage });
          if (!fullPage) process.stdout.write(`${file}: ${Object.entries(metrics).filter(([, value]) => value !== null).map(([key, value]) => `${key}=${value}`).join(" ")}\n`);
          if (!fullPage && metrics.overflow > 0) sideways.push(`${file}: overflow=${metrics.overflow}`);
          await browserContext.close();
        }
      }
    }
  } finally {
    await browser.close();
  }
  if (sideways.length) throw new Error(`страница шире окна:\n${sideways.join("\n")}`);
}

async function json() {
  const out = [];
  for (const [name, report] of Object.entries(REPORTS)) {
    out.push({ name, html: renderToStaticMarkup(withContexts(await buildReport(report), reportSearch(report))) });
  }
  process.stdout.write(JSON.stringify(out));
}

if (process.argv.includes("--page-json")) {
  pageJson().catch((error) => { console.error(error); process.exit(1); });
} else if (process.argv.includes("--next-props")) {
  nextProps().catch((error) => { console.error(error); process.exit(1); });
} else if (process.argv.includes("--next")) {
  nextScreenshots().catch((error) => { console.error(error); process.exit(1); });
} else if (process.argv.includes("--json")) {
  json().catch((error) => {
    console.error(error);
    process.exit(1);
  });
} else if (process.argv.includes("--screenshots")) {
  screenshots().catch((error) => {
    console.error(error);
    process.exit(1);
  });
} else {
  console.error("usage: today-static-render.cjs --page-json | --next-props | --next [outDir] [--only a,b] | --json | --screenshots [outDir]");
  process.exit(2);
}
