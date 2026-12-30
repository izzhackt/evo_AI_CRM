"use strict";

/* eslint-disable @typescript-eslint/no-require-imports */

/**
 * «Задачи» (`/tasks`, стопки — выбор владельца 28.12.2026) — клиентская сборка НАСТОЯЩИХ компонентов (`TasksNext`: стопки, строки, обзвон,
 * панель задачи, «Отменить», массовый выбор) на СИНТЕТИЧЕСКИХ данных: имена, задачи и даты выдуманы и не являются записями EVO. Доску
 * собирает тот же `buildTaskBoard`, что и страница. Страница открыта на выдуманном сайте `https://crm.test/tasks`, поэтому адрес, «#стопка» и
 * «Назад» браузера настоящие. Серверные действия подменены: команда меняет строку в памяти стенда, следующее чтение её и отдаёт, как это
 * делает сервер. Supabase, права и данные этот стенд не проверяет — проверяются вёрстка, токены, клавиатура, фокус, доступность и
 * путь «стопка → строка → действие».
 *
 *   node tests/e2e/tasks-next-static-render.cjs --screenshots [outDir]
 *     → снимки Playwright Chromium и проверки (JSON-строки; при нарушении код 1). CRM работает на ноутбуке (решение владельца
 *       26.12.2026): размеры 1440×900 и 1280×720; на 390 px — только «ничего не вылезло за край».
 *       По умолчанию outDir — .impeccable/review (не коммитится).
 */

const { mkdirSync, readFileSync, writeFileSync } = require("node:fs");
const { join, resolve } = require("node:path");
const { rowA11yProblems } = require("./row-a11y-probe.cjs");
const { lazySettled } = require("./lazy-settled.cjs");

const ROOT = resolve(__dirname, "../..");
const FONTS = join(ROOT, "node_modules/@fontsource-variable");
const SITE = "https://crm.test";
const BUNDLE = "tasks-next-bundle.js";
const VIEWPORTS = {
  d1440: { viewport: { width: 1440, height: 900 } },
  d1280: { viewport: { width: 1280, height: 720 } },
  m390: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true },
};

// --- синтетические данные ---------------------------------------------------------------------------------------
// «Сейчас» — четверг 24.09.2026, 10:00 по Бишкеку (04:00 UTC).
const NOW = "2026-09-24T04:00:00.000Z";
const TODAY = "2026-09-24";
const ORG = "eeeeeeee-4444-4444-8444-000000000000";
const ME = "aaaaaaaa-1111-4111-8111-000000000001";
const COLLEAGUE = "aaaaaaaa-1111-4111-8111-000000000002";
const COLLEAGUE_2 = "aaaaaaaa-1111-4111-8111-000000000003";
const NAMES = { [ME]: "Айгүл Осмонова", [COLLEAGUE]: "Эрмек Токтосунов", [COLLEAGUE_2]: "Гульнара Асанова" };
const staffId = (n) => `bbbbbbbb-5555-4555-8555-${String(n).padStart(12, "0")}`;
const caseTaskId = (n) => `cccccccc-6666-4666-8666-${String(n).padStart(12, "0")}`;
const caseId = (n) => `dddddddd-2222-4222-8222-${String(n).padStart(12, "0")}`;
const leadId = (n) => `ffffffff-7777-4777-8777-${String(n).padStart(12, "0")}`;

function staff(n, fields) {
  const assignee = fields.assignee ?? ME;
  const creator = fields.creator ?? ME;
  return {
    id: staffId(n), organizationId: ORG, creatorMembershipId: creator, creatorDisplayName: NAMES[creator],
    assigneeMembershipId: assignee, assigneeDisplayName: NAMES[assignee], title: fields.title,
    description: fields.description ?? null, status: fields.status ?? "open", priority: fields.priority ?? "normal",
    dueOn: fields.dueOn ?? null, dueAt: fields.dueAt ?? null, version: "3", sourceMessageId: fields.fromChat ? staffId(90 + n) : null,
    createdAt: "2026-09-20T05:00:00.000Z", updatedAt: fields.updatedAt ?? `2026-09-2${n % 4}T0${n % 9}:00:00.000Z`,
  };
}

function caseRow(n, fields) {
  const assignee = fields.assignee ?? ME;
  const dueAt = fields.dueAt ?? null;
  const dueOn = fields.dueOn ?? null;
  return {
    sortAt: dueAt ?? (dueOn ? `${dueOn}T00:00:00+06:00` : "9999-12-31T00:00:00+00:00"),
    organizationId: ORG, caseTaskId: caseTaskId(n), version: "5", studentCaseId: caseId(n), studentDisplayName: fields.student,
    caseState: fields.caseState ?? "active", taskType: "follow_up", title: fields.title, status: fields.status ?? "open",
    priority: "normal", dueOn, dueAt, studentVisible: false, assigneeMembershipId: assignee, assigneeDisplayName: NAMES[assignee],
    createdAt: "2026-09-18T05:00:00.000Z", updatedAt: fields.updatedAt ?? `2026-09-2${n % 4}T1${n % 9}:00:00.000Z`,
  };
}

const OUTCOMES = [
  { requestId: "99999999-5555-4555-8555-000000000001", note: "Первый вариант отправлен руководителю, вернули с правками по срокам.", author: NAMES[COLLEAGUE], createdAt: "2026-09-22T09:15:00.000Z" },
  { requestId: "99999999-5555-4555-8555-000000000002", note: "Список документов сверен с памяткой посольства.", author: NAMES[ME], createdAt: "2026-09-23T11:40:00.000Z" },
];
const LONG = "Обновить памятку по нострификации для команды поступления и продаж — длинное название, чтобы проверить, что строка его обрезает, а кнопки остаются на месте";
const missed = (day, clock) => `Пропущенный входящий звонок ${day} в ${clock}. Откройте карточку клиента и перезвоните. Пропущено звонков: 1.`;
const STAFF = [
  staff(1, { title: "Отправить партнёру пакет по весеннему набору", dueOn: "2026-09-22", fromChat: true }),
  { ...staff(2, { title: "Согласовать шаблон письма о визовом собеседовании", dueAt: "2026-09-24T09:00:00.000Z", description: "Проверить формулировки про сроки и список документов." }), outcomes: OUTCOMES },
  staff(3, { title: "Собрать отчёт по оплатам за сентябрь для руководителя", dueOn: "2026-09-25" }),
  staff(4, { title: LONG, dueOn: "2026-09-24", status: "blocked" }),
  staff(5, { title: "Разобрать входящие заявки с сайта за выходные", dueOn: "2026-10-02", assignee: COLLEAGUE }),
  staff(6, { title: "Подготовить вопросы к планёрке" }),
  staff(7, { title: "Проверить договор с агентом в Малайзии", dueOn: "2026-09-21", assignee: COLLEAGUE }),
  staff(8, { title: "Закрыть заявки без ответа за август", status: "done", dueOn: "2026-09-19", updatedAt: "2026-09-23T12:00:00.000Z" }),
  staff(9, { title: "Проверить договор на 2028 год", dueOn: "2028-02-01" }),
  staff(10, { title: "Согласовать скидку", dueAt: "2026-09-24T12:30:00.000Z", creator: COLLEAGUE, priority: "urgent" }),
  staff(11, { title: "[ИИ «Закрыватель»] Клиент просит посчитать рассрочку", dueOn: "2026-09-24", description: "Клиент готов платить частями." }),
  staff(21, { title: "Перезвонить клиенту", description: missed("24.09", "09:20"), dueAt: "2026-09-24T03:50:00.000Z", priority: "high" }),
  staff(22, { title: "Перезвонить клиенту: недозвон", description: "Звонок 23.09 в 16:10 остался без ответа клиента. Попробуйте ещё раз. Недозвонов подряд: 2.", dueAt: "2026-09-23T10:40:00.000Z" }),
  staff(23, { title: "Перезвонить клиенту", description: missed("22.09", "12:15"), dueAt: "2026-09-22T06:45:00.000Z", priority: "high" }),
];
const CASES = [
  caseRow(1, { title: "Подтвердить подачу в UCSI", student: "Тимур Абдылдаев", dueOn: "2026-09-20" }),
  caseRow(2, { title: "Записать на визу X1", student: "Мээрим Жолдошева", dueAt: "2026-09-24T08:30:00.000Z" }),
  caseRow(3, { title: "Перевести паспорт и заверить у нотариуса", student: "Санжар Алиев", dueOn: "2026-09-24" }),
  caseRow(4, { title: "Собрать апостиль на аттестат", student: "Айдана Сыдыкова", dueOn: "2026-09-25", assignee: COLLEAGUE }),
  caseRow(5, { title: "Согласовать с семьёй список программ в Польше и Чехии", student: "Нурсултан Бекмурзаевич Джумабаев-Осмоналиев", dueOn: "2026-09-26" }),
  caseRow(6, { title: "Дождаться решения Bilkent", student: "Азамат Исаков", dueOn: "2026-10-15" }),
  caseRow(7, { title: "Уточнить дату прилёта и встречу в аэропорту", student: "Руслан Турдубаев", dueAt: "2026-10-01T05:00:00.000Z", status: "in_progress" }),
  caseRow(8, { title: "Первичная консультация с семьёй", student: "Данияр Мамытов" }),
  caseRow(9, { title: "Проверить перевод диплома", student: "Камила Усенова", dueOn: "2026-09-23", assignee: COLLEAGUE_2 }),
  caseRow(10, { title: "Выдать итоговые документы", student: "Алина Ким", caseState: "closed", status: "done", dueOn: "2026-09-10", updatedAt: "2026-09-22T09:00:00.000Z" }),
  caseRow(11, { title: "Забрать подлинники документов", student: "Алина Ким", caseState: "closed", dueOn: "2026-09-23" }),
];
// 30 открытых рабочих задач на сегодня: первые 20 строк и «Показать ещё».
const MANY = Array.from({ length: 30 }, (_, index) => staff(100 + index, { title: `Синтетическая задача ${String(index + 1).padStart(2, "0")}`, dueOn: TODAY }));
const PARTICIPANTS = [ME, COLLEAGUE, COLLEAGUE_2].map((membershipId) => ({ membershipId, displayName: NAMES[membershipId], role: "admissions" }));
const lead = (n, name, phone) => [`staff:${staffId(n)}`, { leadId: leadId(n), name, href: `/profile?id=${leadId(n)}`, phone }];
const LEADS = Object.fromEntries([
  lead(10, "Нурбек Примерный", "+996 000 10 07 10"), lead(11, "Салтанат Образцова", "+996 000 10 07 11"),
  lead(21, "Айдар Условный", "+996 000 10 07 21"), lead(22, "Номер ••••4521", null), lead(23, "Чолпон Тестова", "+996 000 10 07 23"),
]);
const ADMIN = {
  authUserId: "bbbbbbbb-7777-4777-8777-000000000001", profileId: "bbbbbbbb-7777-4777-8777-000000000002",
  membershipId: ME, organizationId: ORG, platformAccessVersion: 1, email: "synthetic@example.invalid", assignments: [], permissionKeys: [],
  displayName: "Администратор Синтетический", systemRole: "admin", presentationRole: null,
};
const PERMISSIONS = { actorMembershipId: ME, admin: true, preview: false, staffComplete: true, staffEdit: true, caseManage: true, caseAssign: true };
const BASE_OPTIONS = {
  cutOff: [], dial: { status: "ready", mapped: true }, leads: LEADS, access: { staffTasks: true, caseTasks: true, sales: true }, teamView: true,
  canCreate: true, permissions: PERMISSIONS, lead: null, leadTasks: null, message: null, urlIntent: null, failure: null, clientsRead: true, phone: null,
};
const fixture = (options = {}, data = {}) => ({
  now: NOW, today: TODAY, actor: ADMIN, staff: STAFF, cases: CASES, participants: PARTICIPANTS, me: ME, options: { ...BASE_OPTIONS, ...options }, ...data,
});
const isOpen = (task) => task.status !== "done" && task.status !== "cancelled";
/** Сколько открытых задач у вкладки: столько же должно лежать в стопках по времени. */
const OPEN_COUNT = {
  list: [...STAFF, ...CASES].filter((task) => isOpen(task) && task.assigneeMembershipId === ME).length,
  team: [...STAFF, ...CASES].filter(isOpen).length,
};
/** Состояния страницы: адрес и данные. */
const PAGES = {
  list: ["", fixture()],
  team: ["?view=all", fixture()],
  created: ["?view=created", fixture()],
  done: ["?status=done", fixture()],
  overdue: ["?due=overdue", fixture()],
  query: ["?q=Тимур", fixture()],
  empty: ["?due=today", fixture({}, { staff: [], cases: [] })],
  many: ["", fixture({}, { staff: MANY, cases: [] })],
  incomplete: ["", fixture({ cutOff: ["staff"] })],
  unnamed: ["", fixture({ clientsRead: false })],
  // Клиент звонка без открытого лида: имя и номер есть, набрать и открыть карточку нечем.
  caller: ["", fixture({ leads: { ...LEADS, [`staff:${staffId(23)}`]: { leadId: null, name: "Чолпон Тестова", href: null, phone: "+996 000 10 07 23" } } })],
  phone: ["", fixture({ phone: { mapped: true, canDial: true, missed: 0, dial: null, calls: [] } })],
  none: ["", fixture({ access: { staffTasks: false, caseTasks: false, sales: false }, teamView: false })],
  lead: [`?lead=${leadId(21)}`, fixture({
    lead: { leadId: leadId(21), clientDisplayName: "Айдар Условный", nextActionText: "Позвонить после выходных", nextActionDueDate: "2026-09-28", canOpenPipeline: true },
    leadTasks: { rows: [{ id: staffId(21), title: "Перезвонить клиенту", status: "open" }, { id: staffId(22), title: "Перезвонить клиенту: недозвон", status: "blocked" }], truncated: false },
  })],
  message: ["?message=11111111-2222-4222-8222-000000000001&channel=sales&create=staff", fixture({
    message: { id: "11111111-2222-4222-8222-000000000001", channelKey: "sales", authorName: "Эрмек Токтосунов", body: "Нужно до пятницы собрать у семьи копии аттестата и перевод — напомните, кто делает." },
    urlIntent: "staff",
  })],
  failure: ["", fixture({ failure: { text: "Не удалось загрузить задачи и доступных сотрудников.", retryHref: "/tasks" } })],
};

// --- браузерная сборка ------------------------------------------------------------------------------------------
const LINK_SHIM = `
const React = require("react");
const { AppRouterContext } = require("next/dist/shared/lib/app-router-context.shared-runtime");
const ONLY = new Set(["prefetch", "scroll", "replace", "shallow", "locale", "passHref", "legacyBehavior", "onNavigate", "as", "unstable_dynamicOnHover"]);
function Link(props) {
  const router = React.useContext(AppRouterContext);
  const rest = {};
  for (const [key, value] of Object.entries(props)) if (!ONLY.has(key) && key !== "href" && key !== "onClick") rest[key] = value;
  const href = String(props.href);
  return React.createElement("a", { ...rest, href, onClick(event) {
    if (props.onClick) props.onClick(event);
    if (event.defaultPrevented || props.target === "_blank") return;
    event.preventDefault();
    router.push(href);
  } });
}
module.exports = Link; module.exports.default = Link; module.exports.__esModule = true;
`;

const CLIENT_ENTRY = `
const React = require("react");
const { createRoot } = require("react-dom/client");
const { AppRouterContext } = require("next/dist/shared/lib/app-router-context.shared-runtime");
const { PathnameContext, SearchParamsContext } = require("next/dist/shared/lib/hooks-client-context.shared-runtime");
const { ImageConfigContext } = require("next/dist/shared/lib/image-config-context.shared-runtime");
const { imageConfigDefault } = require("next/dist/shared/lib/image-config");
const { AppShell } = require("@/components/staff/AppShell");
const { PhoneProvider } = require("@/components/staff/phone/PhoneProvider");
const { PhoneWindow } = require("@/components/staff/phone/PhoneWindow");
const { TasksNext } = require("@/components/staff/tasks/next/TasksNext");
const { TasksNextFailure } = require("@/components/staff/tasks/next/TasksNextFailure");
const { buildTaskBoard, pileFromAddress } = require("@/lib/v3/task-piles");
const { parseTaskQueueFilters, taskIsOpen } = require("@/lib/v3/task-queue");
const { staffSheetData, caseSheetData } = require("@/components/staff/tasks/next/task-sheet-data");
const h = React.createElement;
const fx = JSON.parse(document.getElementById("fixture").textContent);
const o = fx.options;

// «База» стенда: сохранённая команда меняет строку, и следующее чтение отдаёт её уже такой.
function apply(row, fields) {
  row.version = String(Number(row.version) + 1);
  row.status = fields.status;
  if (fields.deadline_kind) {
    row.dueOn = fields.due_on || null;
    row.dueAt = fields.due_at ? new Date(fields.due_at.length > 16 ? fields.due_at : fields.due_at + ":00+06:00").toISOString() : null;
    row.assigneeMembershipId = fields.assignee_membership_id;
  }
  return { status: "saved", requestId: fields.request_id, taskId: null, caseTaskId: null, version: row.version, changedAt: null };
}
window.__harness = {
  pushes: [], calls: [], refreshes: 0,
  // { wait, list }, мс — как настоящий сервер: ответ не сразу, а за рабочей задачей следом приходит перечитанный список (revalidatePath).
  slow: null,
  save(name, fields) {
    this.calls.push([name, fields]);
    const work = name === "mutateStaffTaskAction";
    const write = () => (work ? apply(fx.staff.find((row) => row.id === fields.task_id), fields) : apply(fx.cases.find((row) => row.caseTaskId === fields.case_task_id), fields));
    if (!this.slow) return write();
    const { wait, list } = this.slow;
    return new Promise((done) => setTimeout(() => { done(write()); if (work) setTimeout(() => window.__harness.reread(), list); }, wait));
  },
};

// «Сервер»: те же разбор адреса, доска и панель, что у страницы, но по данным стенда.
function serve(search) {
  const params = new URLSearchParams(search);
  const read = (key) => params.get(key) ?? undefined;
  const filters = parseTaskQueueFilters(read, { teamView: o.teamView });
  const initialPile = pileFromAddress(read);
  const board = buildTaskBoard({
    view: filters.view, actorMembershipId: fx.me, cutOff: o.cutOff, finishedComplete: true, cases: fx.cases.map((row) => ({ ...row })),
    staff: fx.staff.filter((row) => taskIsOpen(row.status)).map((row) => ({ ...row })),
    finishedStaff: initialPile === "done" ? fx.staff.filter((row) => !taskIsOpen(row.status)).map((row) => ({ ...row })) : null,
  });
  const taskId = params.get("task");
  let sheet = null;
  if (taskId && params.get("kind") !== "case") {
    const task = fx.staff.find((row) => row.id === taskId);
    const lead = o.leads["staff:" + taskId];
    if (task) sheet = staffSheetData({ task: { ...task }, participants: fx.participants, day: fx.today, nowIso: fx.now, leadId: lead ? lead.leadId : null,
      lead: lead ? { ...lead, mapped: true } : null, sourceHref: null, sourceUnavailable: false, outcomes: task.outcomes ?? [] });
  } else if (taskId) {
    const row = fx.cases.find((item) => item.caseTaskId === taskId);
    if (row) sheet = caseSheetData({
      task: { kind: "case", key: "case:" + row.caseTaskId, id: row.caseTaskId, studentCaseId: row.studentCaseId, taskType: "follow_up", title: row.title,
        details: "Семья выбирает между двумя странами: нужен общий список программ со сроками подачи и стоимостью.", dueOn: row.dueOn, dueAt: row.dueAt,
        day: row.dueOn, minutes: null, overdue: false, state: row.status, cancelReason: null, person: row.studentDisplayName, priority: "normal",
        studentVisible: false, assigneeMembershipId: row.assigneeMembershipId, assigneeDisplayName: row.assigneeDisplayName, caseState: row.caseState, version: row.version },
      caseId: row.studentCaseId, assignees: fx.participants.map((p) => ({ membershipId: p.membershipId, displayName: p.displayName })),
      capabilities: { taskId: row.caseTaskId, studentCaseId: row.studentCaseId, canAssign: true, canChangeVisibility: true, canReadCase: true },
      day: fx.today, nowIso: fx.now });
  }
  return {
    board, clients: o.access.staffTasks ? o.leads : {}, clientsRead: o.clientsRead, dial: o.dial, access: o.access, teamView: o.teamView, initialPile, initialQuery: filters.query,
    window: filters.window, day: fx.today, nowIso: fx.now,
    composer: { participants: fx.participants, actorMembershipId: fx.me, actor: fx.actor, day: fx.today, staffAllowed: true, caseAllowed: true, initialCase: null, initialCaseAssignees: [] },
    composerKey: o.message ? o.message.id : "standalone", canCreate: o.canCreate, urlIntent: o.urlIntent, permissions: o.permissions,
    sheet, moveOpen: params.get("move") === "1", sourceMessage: o.message, sourceLead: o.lead, leadTasks: o.leadTasks,
  };
}

// Выдача сервера по адресу: «Назад» браузера возвращает прежнюю (тот же объект), «перечитать» — новую.
const answers = new Map();
const answer = (search, round) => {
  const key = round + "?" + search;
  if (!answers.has(key)) answers.set(key, serve(search));
  return answers.get(key);
};
const here = () => window.location.search.slice(1);

function App() {
  const [at, setAt] = React.useState({ search: here(), round: 0, pushed: null });
  const router = React.useMemo(() => ({
    // Ответ сервера приходит не мгновенно: панель открывается после обращения, а не в тот же такт, что нажатие.
    push(href) {
      window.__harness.pushes.push(href);
      setTimeout(() => setAt((now) => ({ ...now, search: new URL(href, window.location.href).search.slice(1), pushed: { href } })), 60);
    },
    refresh() { window.__harness.refreshes += 1; setTimeout(() => setAt((now) => ({ ...now, round: now.round + 1 })), 60); },
    back() { window.history.back(); }, replace() {}, forward() {}, prefetch() {}, hmrRefresh() {},
  }), []);
  React.useEffect(() => {
    const moved = () => setAt((now) => ({ ...now, search: here() }));
    window.__harness.reread = () => setAt((now) => ({ ...now, round: now.round + 1 }));
    window.addEventListener("popstate", moved);
    return () => window.removeEventListener("popstate", moved);
  }, []);
  // Как у Next: новая страница рисуется ещё под прежним адресом, а сам адрес меняется вместе с ней (HistoryUpdater).
  React.useInsertionEffect(() => { if (at.pushed) window.history.pushState(null, "", at.pushed.href); }, [at.pushed]);
  const body = o.failure ? h(TasksNextFailure, o.failure) : h(TasksNext, answer(at.search, at.round));
  return h(AppRouterContext.Provider, { value: router },
    h(PathnameContext.Provider, { value: "/tasks" },
      h(SearchParamsContext.Provider, { value: new URLSearchParams(at.search) },
        h(ImageConfigContext.Provider, { value: { ...imageConfigDefault, unoptimized: true } },
          h(PhoneProvider, { initial: o.phone, canCreateLead: true, ownMembershipId: fx.me },
            h("div", { className: "v3-world", "data-surface": "staff", "data-ui": "next" },
              h(AppShell, { actor: fx.actor, initialNotifications: null }, body), h(PhoneWindow)))))));
}
createRoot(document.getElementById("root")).render(h(App));
requestAnimationFrame(() => requestAnimationFrame(() => { document.documentElement.dataset.ready = "true"; }));
`;

async function compileCss() {
  const postcss = require("postcss");
  const tailwind = require("@tailwindcss/postcss");
  const globalsPath = join(ROOT, "src/app/globals.css");
  const result = await postcss([tailwind({ base: ROOT, optimize: false })]).process(readFileSync(globalsPath, "utf8"), { from: globalsPath });
  const fonts = ["golos-text", "jetbrains-mono"].map((font) => readFileSync(join(FONTS, font, "wght.css"), "utf8").replaceAll("url(./files/", `url(/fonts/${font}/files/`));
  return [...fonts, result.css, ...["staff.css", "reports-overview.css"].map((file) => readFileSync(join(ROOT, "src/app/(staff)", file), "utf8"))].join("\n");
}

async function buildBundle(outFile) {
  const esbuild = require("esbuild");
  const plugin = {
    name: "tasks-next-harness",
    setup(build) {
      build.onResolve({ filter: /^server-only$/ }, () => ({ path: "server-only", namespace: "empty" }));
      build.onLoad({ filter: /.*/, namespace: "empty" }, () => ({ contents: "", loader: "js" }));
      build.onResolve({ filter: /^next\/link$/ }, () => ({ path: "next-link", namespace: "link" }));
      build.onLoad({ filter: /.*/, namespace: "link" }, () => ({ contents: LINK_SHIM, resolveDir: ROOT, loader: "js" }));
      build.onResolve({ filter: /\.png$/ }, (args) => ({ path: resolve(args.resolveDir, args.path), namespace: "png" }));
      build.onLoad({ filter: /.*/, namespace: "png" }, () => ({ contents: 'module.exports = { src: "/brand/evo-logo.png", width: 1843, height: 842 };', loader: "js" }));
      build.onLoad({ filter: /\.module\.css$/ }, () => ({ contents: "export default new Proxy({}, { get: (_t, key) => (typeof key === 'string' ? key : undefined) });", loader: "js" }));
      build.onLoad({ filter: /\.css$/ }, () => ({ contents: "", loader: "js" }));
      // Серверные действия: команды задач сохраняет «база» стенда, остальные честно отказывают.
      build.onLoad({ filter: /[\\/]src[\\/].+\.tsx?$/ }, (args) => {
        const source = readFileSync(args.path, "utf8");
        if (!/^(?:\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*["']use server["']/u.test(source)) return undefined;
        const names = [...source.matchAll(/export\s+(?:async\s+)?(?:function|const|let)\s+([A-Za-z0-9_$]+)/gu)].map((match) => match[1]);
        const saved = new Set(["mutateStaffTaskAction", "changePlatformAdmissionsTaskAction"]);
        return {
          contents: names.map((name) => saved.has(name)
            ? `export async function ${name}(state, form) { return window.__harness.save(${JSON.stringify(name)}, Object.fromEntries(form.entries())); }`
            : `export async function ${name}() { throw new Error("tasks-next harness: server action ${name} is not available"); }`).join("\n"),
          loader: "ts",
        };
      });
    },
  };
  await esbuild.build({
    stdin: { contents: CLIENT_ENTRY, resolveDir: ROOT, sourcefile: "tasks-next-entry.js", loader: "js" },
    bundle: true, outfile: outFile, format: "iife", platform: "browser", target: "chrome120", jsx: "automatic",
    tsconfig: join(ROOT, "tsconfig.json"), define: { "process.env.NODE_ENV": JSON.stringify("development") },
    banner: { js: "var process = globalThis.process || { env: { NODE_ENV: \"development\" } }; var __dirname = \"/\";" }, plugins: [plugin], logLevel: "error",
  });
}

const document_ = (css, data) => `<!DOCTYPE html><html lang="ru" data-theme="light" class="h-full antialiased"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>Задачи, стопки (синтетические данные)</title><style>${css}</style></head><body class="min-h-full"><div id="root"></div><script type="application/json" id="fixture">${JSON.stringify(data).replaceAll("<", "\\u003c")}</script><script src="/${BUNDLE}"></script></body></html>`;

/** Выдуманный сайт: страница, её код, шрифты и логотип отдаются с диска; остального (счётчик уведомлений) у стенда нет. */
const answerFrom = (outDir, html) => (route) => {
  const { pathname } = new URL(route.request().url());
  if (pathname === "/tasks") return route.fulfill({ contentType: "text/html", body: html });
  if (pathname.startsWith("/fonts/")) return route.fulfill({ path: join(FONTS, pathname.slice("/fonts/".length)) });
  if (pathname.startsWith("/brand/")) return route.fulfill({ path: join(ROOT, "public", pathname) });
  if (pathname === `/${BUNDLE}`) return route.fulfill({ path: join(outDir, BUNDLE) });
  return route.fulfill({ status: 204 });
};

async function main() {
  const args = process.argv.slice(2);
  if (!args.includes("--screenshots")) throw new Error("usage: node tests/e2e/tasks-next-static-render.cjs --screenshots [outDir]");
  const next = args[args.indexOf("--screenshots") + 1];
  const outDir = resolve(next && !next.startsWith("--") ? next : join(ROOT, ".impeccable/review"));
  mkdirSync(outDir, { recursive: true });
  const [css] = await Promise.all([compileCss(), buildBundle(join(outDir, BUNDLE))]);
  const { chromium } = require("playwright");
  const AxeBuilder = require("@axe-core/playwright").default;
  const browser = await chromium.launch();
  const results = [];
  const report = (check, ok, detail) => {
    results.push({ check, ok, detail });
    console.log(JSON.stringify(ok ? { check, ok } : { check, ok, detail }));
  };
  async function open(name, key, { hash = "", reducedMotion = "reduce", slow = null } = {}) {
    const [search, data] = PAGES[name];
    const context = await browser.newContext({ ...VIEWPORTS[key], reducedMotion });
    await context.route(`${SITE}/**`, answerFrom(outDir, document_(css, data)));
    // Часы браузера стоят на «сейчас» данных и идут дальше: «завтра» у строки считается от них.
    await context.clock.install({ time: new Date(NOW) });
    const page = await context.newPage();
    page.setDefaultTimeout(8_000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
    page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
    await page.goto(`${SITE}/tasks${search}${hash}`, { waitUntil: "load" });
    await page.waitForSelector("html[data-ready=true]", { state: "attached", timeout: 15_000 });
    await lazySettled(page);
    await page.evaluate((times) => { window.__harness.slow = times; return document.fonts.ready; }, slow);
    return { page, errors, close: () => context.close() };
  }
  const shot = (page, name, options = {}) => page.screenshot({ path: join(outDir, `tasks-next-${name}.png`), ...options });
  const axe = async (page, label) => {
    const { violations } = await new AxeBuilder({ page }).include("[data-testid=v3-tasks-next]").analyze();
    report(`${label}: axe`, violations.length === 0, violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`));
  };
  const overlay = async (page, name, selector) => {
    const result = await page.evaluate((query) => {
      const element = document.querySelector(query);
      if (!element) return { found: false };
      const background = getComputedStyle(element).backgroundColor;
      return { found: true, insideWorld: Boolean(element.closest('.v3-world[data-ui="next"]')), opaque: !/rgba\(0, 0, 0, 0\)|transparent/u.test(background) };
    }, selector);
    report(`${name}: inside world and opaque`, result.found && result.insideWorld && result.opaque, result);
  };
  const rowOf = (page, text) => page.locator("[data-queue-row]").filter({ hasText: text }).first();
  const key = (page, text) => rowOf(page, text).getAttribute("data-queue-row");
  const title = (page) => page.locator("#task-pile-title").innerText();
  const pile = (page, name) => page.locator(`a:has([data-task-pile=${name}])`);
  const numbers = (page) => page.evaluate(() => Object.fromEntries([...document.querySelectorAll("[data-task-pile]")].map((item) => [item.dataset.taskPile, item.querySelector("text")?.textContent ?? "✓"])));
  // Нажатие по уже открытой стопке ничего не меняет, в том числе адрес.
  const goTo = async (page, name) => {
    if ((await pile(page, name).getAttribute("aria-current")) === "page") return;
    await pile(page, name).click();
    await page.waitForFunction((hash) => location.hash === hash, `#${name}`);
  };
  const settle = (page, name, value) => page.waitForFunction(([item, text]) => document.querySelector(`[data-task-pile=${item}] text`)?.textContent === text, [name, value]);
  const rowKeys = (page) => page.locator("[data-queue-row]").evaluateAll((rows) => rows.map((row) => row.dataset.queueRow));
  const address = (page) => page.evaluate(() => location.pathname + location.search + location.hash);
  const pushes = (page) => page.evaluate(() => window.__harness.pushes);
  const calls = (page) => page.evaluate(() => window.__harness.calls);
  const focused = (page) => page.evaluate(() => ({ row: document.activeElement?.closest("[data-queue-row]")?.dataset.queueRow ?? null, open: Boolean(document.activeElement?.matches("[data-queue-open]")), text: (document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent ?? "").trim().slice(0, 60), slot: document.activeElement?.getAttribute("data-slot") ?? null }));
  const gone = (page) => page.getByRole("dialog").waitFor({ state: "detached" });
  const toast = (page) => page.waitForSelector('[data-testid="v3-undo-toasts"]:popover-open [data-undo-row]');
  /** Печатаем латиницей: её Playwright нажимает клавишами, а кириллицу вставляет сразу в поле — и потерянный фокус был бы не виден. */
  const PLAIN = "visa i perevod 12";
  const middle = async (locator) => { const box = await locator.boundingBox(); return [box.x + box.width / 2, box.y + box.height / 2]; };
  /** Двойной щелчок человека, с паузой: второй приходится на то, что стоит под мышкой после первого. */
  const twoClicks = async (page, [x, y]) => {
    await page.mouse.move(x, y);
    for (const clickCount of [1, 2]) {
      await page.mouse.down({ clickCount });
      await page.mouse.up({ clickCount });
      await page.waitForTimeout(150);
    }
  };
  const clean = (label, errors) => report(`${label}: console clean`, errors.length === 0, errors);
  const wide = (page) => page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);

  // 1. Вид: ничего не вылезает за край, строка — одна линия, цели ≥ 44 px, axe, шапка по правилам оболочки, красная кнопка одна.
  const look = (name, size) => async () => {
    const label = `${name} ${size}`;
    const { page, errors, close } = await open(name, size);
    await shot(page, `${name}-${size}`);
    const [scroll, width] = await wide(page);
    report(`${label}: no horizontal scroll`, scroll <= width + 1, [scroll, width]);
    await axe(page, label);
    // Стопки — один ряд, и подпись каждой умещается в строку: список задач начинается на первом экране.
    const row = await page.locator("nav[aria-label='Стопки задач'] li").evaluateAll((items) => items.map((item) => ({ top: Math.round(item.getBoundingClientRect().top), height: Math.round(item.getBoundingClientRect().height), text: item.innerText.replace(/\s+/gu, " ") })));
    report(`${label}: piles stand in one row and their words do not wrap`, new Set(row.map((item) => `${item.top}/${item.height}`)).size === 1 && row[0].height < 170, row);
    const small = await page.evaluate(() => [...document.querySelectorAll("[data-testid=v3-tasks-next] :is(a, button, input:not([type=checkbox]))")]
      .filter((element) => element.getClientRects().length > 0 && !element.matches("[aria-label^=Пояснение]"))
      .map((element) => ({ text: (element.textContent || element.getAttribute("aria-label") || element.tagName).trim().slice(0, 30), h: Math.round(element.getBoundingClientRect().height) })).filter((box) => box.h < 44));
    report(`${label}: targets >= 44px`, small.length === 0, small);
    const reds = await page.evaluate(() => [...document.querySelectorAll("[data-testid=v3-tasks-next] :is(a, button)")].filter((element) => getComputedStyle(element).backgroundColor === "rgb(215, 2, 23)" && element.getClientRects().length > 0).map((element) => element.textContent.trim()));
    report(`${label}: one red button (Новая задача)`, reds.length === 1 && reds[0] === "Новая задача", reds);
    const header = await page.evaluate(() => {
      const main = document.querySelector("[data-testid=v3-tasks-next]");
      const probe = document.createElement("div");
      probe.style.paddingTop = "var(--shell-page-top)";
      main.append(probe);
      const expected = getComputedStyle(probe).paddingTop;
      probe.remove();
      return { paddingTop: getComputedStyle(main).paddingTop, expected, h1: [...document.querySelectorAll("h1")].map((item) => item.textContent.trim()) };
    });
    report(`${label}: one h1 and the shell page top`, header.paddingTop === header.expected && header.h1.length === 1 && header.h1[0].startsWith("Задачи"), header);
    // Самые длинные строки — в «На сегодня» и «Позже»: имя, дело, срок и кнопки стоят в одну линию и не наезжают друг на друга.
    for (const name_ of ["today", "later"]) {
      await goTo(page, name_);
      const rows = await page.locator("[data-queue-row]").evaluateAll((items) => items.map((row) => {
        const boxes = [...row.children].filter((child) => child.getClientRects().length > 0).map((child) => child.getBoundingClientRect()).sort((a, b) => a.left - b.left);
        return { text: row.textContent.trim().slice(0, 40), height: Math.round(row.getBoundingClientRect().height), overlap: boxes.some((box, index) => index > 0 && box.left < boxes[index - 1].right - 1), out: boxes.some((box) => box.right > row.getBoundingClientRect().right + 1) };
      }));
      report(`${label}: rows of «${await title(page)}» are one line without overlaps`, rows.length > 0 && rows.every((row) => row.height <= 58 && !row.overlap && !row.out), rows.filter((row) => row.height > 58 || row.overlap || row.out));
      await shot(page, `${name}-${name_}-${size}`);
    }
    clean(label, errors);
    await close();
  };

  // 2. Стопки: число на стопке — это её строки; каждая открытая задача лежит ровно в одной стопке по времени; адрес держит стопку.
  const piles = (name) => async () => {
    const { page, errors, close } = await open(name, "d1280");
    const shown = await numbers(page);
    const seen = [];
    for (const [item, number] of Object.entries(shown)) {
      if (item === "done") continue;
      await goTo(page, item);
      const keys = await rowKeys(page);
      report(`${name}: «${await title(page)}» shows ${number} tasks and is marked as open`, String(keys.length) === number && (await pile(page, item).getAttribute("aria-current")) === "page", { number, rows: keys.length });
      if (["calls", "overdue", "today", "later"].includes(item)) seen.push(...keys);
    }
    report(`${name}: every open task lies in exactly one time pile`, seen.length === new Set(seen).size && seen.length === OPEN_COUNT[name], { seen: seen.length, open: OPEN_COUNT[name] });
    report(`${name}: switching piles asks nothing from the server`, (await pushes(page)).length === 0, await pushes(page));
    if (name === "team") {
      const people = await page.locator("[data-queue-row] [title^='Исполнитель: ']").count();
      report("team: every row names the person who has the task", people === (await rowKeys(page)).length, people);
    } else {
      await goTo(page, "later");
      const text = (await page.getByTestId("task-list").innerText()).replace(/\s+/gu, " ");
      report("list: a task of a closed student case and a task of another year are named", /Проверить договор на 2028 год/u.test(text) && /01\.02\.28/u.test(text), text.slice(0, 300));
      await goTo(page, "cases");
      report("list: a closed student case is marked", /дело закрыто/u.test(await rowOf(page, "Забрать подлинники").innerText()), null);
      await page.evaluate(() => window.history.back());
      await page.waitForFunction(() => document.querySelector("#task-pile-title")?.textContent === "Позже");
      report("list: browser Back returns to the previous pile", (await address(page)) === "/tasks#later", await address(page));
    }
    clean(`${name} piles`, errors);
    await close();
  };

  // 3. Панель рабочей задачи: строка → панель → Esc; завершение из панели; «Назад» открывает её снова.
  const panel = async () => {
    const { page, errors, close } = await open("list", "d1280", { hash: "#today" });
    const row = "Согласовать шаблон письма";
    const rowKey = await key(page, row);
    // Свободное место строки (срок), не ссылка и не кнопка.
    await rowOf(page, row).locator("time").click();
    await page.getByRole("dialog").waitFor();
    report("panel: free space of the row opens it by address and keeps the pile", (await pushes(page)).at(-1) === `/tasks?task=${staffId(2)}#today`, await pushes(page));
    await overlay(page, "panel", "[data-slot=sheet-content]");
    await shot(page, "sheet-staff");
    const facts = await page.getByTestId("v3-task-detail-panel").innerText();
    report("panel: due, people, result form, description and outcomes", ["Срок", "Исполнитель", "Кто поставил", "Результат", "Проверить формулировки", "сверен с памяткой"].every((word) => facts.includes(word)), facts.slice(0, 300));
    report("panel: focus on its title", (await focused(page)).slot === "sheet-title", await focused(page));
    await page.keyboard.press("Escape");
    await gone(page);
    await page.waitForFunction(() => !new URLSearchParams(location.search).has("task"));
    report("panel: Esc returns to the same pile and to the row", (await address(page)) === "/tasks#today" && (await focused(page)).row === rowKey, [await address(page), await focused(page)]);
    await page.evaluate(() => window.history.back());
    await page.getByRole("dialog").waitFor();
    report("panel: browser Back opens it again", (await address(page)).includes(`task=${staffId(2)}`), await address(page));
    const reds = await page.evaluate(() => [...document.querySelectorAll("button, a")].filter((element) => getComputedStyle(element).backgroundColor === "rgb(215, 2, 23)" && element.getClientRects().length > 0).map((element) => element.textContent.trim()));
    report("panel: the page keeps one red button", reds.length === 1 && reds[0] === "Новая задача", reds);
    const today = Number((await numbers(page)).today);
    await page.getByRole("dialog").getByRole("textbox", { name: "Результат", exact: true }).fill("Согласовано с руководителем");
    await page.getByRole("dialog").getByRole("button", { name: "Завершить", exact: true }).click();
    await page.getByText("Задача завершена.").waitFor();
    const [action, fields] = (await calls(page)).at(-1);
    report("panel: completes with the same action, version and note", action === "mutateStaffTaskAction" && fields.operation === "status" && fields.status === "done" && fields.completion_note === "Согласовано с руководителем" && fields.expected_version === "3", fields);
    await page.keyboard.press("Escape");
    await gone(page);
    await settle(page, "today", String(today - 1));
    report("panel: the finished task leaves the list and the number", !(await rowKeys(page)).includes(rowKey), await numbers(page));
    // Клавиши списка включаются, когда адрес снова без задачи.
    await page.waitForFunction(() => !new URLSearchParams(location.search).has("task"));
    await page.waitForTimeout(60);
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press("j");
    report("panel: list keys work after it is closed", (await focused(page)).open, await focused(page));
    clean("panel", errors);
    await close();
  };

  // 4. Клавиатура и читалка: у каждой остановки в строке есть роль и имя, строка сама не остановка; название панели, возврат фокуса, «/».
  const keyboard = async () => {
    const { page, errors, close } = await open("list", "d1280", { hash: "#today" });
    const { problems, rows, controls } = await rowA11yProblems(page, "listitem");
    report("keyboard: rows are not tab stops and every control in them has a role and a name", problems.length === 0 && rows > 1 && controls > rows, { problems, rows, controls });
    await page.evaluate(() => document.activeElement?.blur());
    const all = await rowKeys(page);
    await page.keyboard.press("j");
    const first = await focused(page);
    await page.keyboard.press("j");
    const second = await focused(page);
    report("keyboard: j goes down the visible rows", first.row === all[0] && second.row === all[1], [first, second]);
    await page.keyboard.press("Enter");
    await page.getByRole("dialog").waitFor();
    report("keyboard: Enter opens the panel on its title", (await focused(page)).slot === "sheet-title", await focused(page));
    await page.keyboard.press("Escape");
    await gone(page);
    await page.waitForTimeout(80);
    report("keyboard: Esc returns to the same name", (await focused(page)).row === all[1] && (await focused(page)).open, await focused(page));
    await page.keyboard.press("/");
    report("keyboard: «/» goes to the search", await page.evaluate(() => document.activeElement?.hasAttribute("data-queue-search") === true), await focused(page));
    clean("keyboard", errors);
    await close();
  };

  // 5. Задача по студенту: «Готово» спрашивает результат у самой кнопки; без него ничего не отправляется.
  const student = async () => {
    const { page, errors, close } = await open("list", "d1280", { hash: "#cases" });
    const row = "Записать на визу X1";
    const before = Number((await numbers(page)).cases);
    await rowOf(page, row).getByRole("button", { name: `Готово: ${row}`, exact: true }).click();
    const box = page.locator("[popover]:popover-open").filter({ hasText: "Результат" });
    await box.waitFor();
    await shot(page, "case-result");
    await box.getByRole("button", { name: "Завершить", exact: true }).click();
    report("student task: nothing is sent without a result", (await calls(page)).length === 0 && /Напишите результат/u.test(await box.innerText()), await calls(page));
    await box.getByRole("textbox").fill("Записали на 12 октября");
    await box.getByRole("button", { name: "Завершить", exact: true }).click();
    await settle(page, "cases", String(before - 1));
    const [action, fields] = (await calls(page)).at(-1);
    report("student task: completes with the result as reason", action === "changePlatformAdmissionsTaskAction" && fields.status === "done" && fields.reason === "Записали на 12 октября", fields);
    clean("student task", errors);
    await close();
  };

  // 6. «⋯»: перенос на завтра сразу, «Передать…» — панель с раскрытым разделом, карточка клиента рядом.
  const menu = async () => {
    const { page, errors, close } = await open("list", "d1280", { hash: "#today" });
    const row = "Клиент просит посчитать рассрочку";
    const act = () => rowOf(page, row).getByRole("button", { name: /^Действия/u }).click();
    const later = Number((await numbers(page)).later);
    const [rowKey, before] = [await key(page, row), await rowKeys(page)];
    await act();
    await page.getByRole("menu").waitFor();
    await overlay(page, "row menu", "[data-slot=dropdown-menu-content]");
    await shot(page, "row-menu");
    const items = await page.getByRole("menuitem").allInnerTexts();
    report("row menu: postpone, transfer, open and the client card", ["Перенести на завтра", "Передать…", "Открыть задачу", "Карточка клиента"].every((item) => items.includes(item)), items);
    await page.getByRole("menuitem", { name: "Перенести на завтра" }).click();
    await settle(page, "later", String(later + 1));
    const [, fields] = (await calls(page)).at(-1);
    await page.waitForTimeout(60);
    const next = before[before.indexOf(rowKey) + 1] ?? before[before.indexOf(rowKey) - 1];
    report("row menu: the row has left and the keyboard goes on from the next one", (await focused(page)).row === next && (await focused(page)).open, [next, await focused(page)]);
    report("row menu: postpone sends tomorrow", fields.operation === "edit" && fields.deadline_kind === "all_day" && fields.due_on === "2026-09-25", fields);
    await goTo(page, "later");
    const tomorrow = await page.locator("section[aria-label^='Завтра']").innerText();
    report("row menu: the task stands under «Завтра»", tomorrow.includes(row), tomorrow.slice(0, 200));
    await act();
    await page.getByRole("menuitem", { name: "Передать…" }).click();
    await page.getByRole("dialog").waitFor();
    report("row menu: transfer opens the panel section", (await page.locator("details[open] summary").filter({ hasText: "Перенести или передать" }).count()) === 1, null);
    await page.getByRole("combobox", { name: "Исполнитель" }).click();
    await page.getByRole("listbox").waitFor();
    await overlay(page, "assignee select", "[data-slot=select-content]");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Закрыть" }).first().click();
    await gone(page);
    await page.waitForTimeout(80);
    report("row menu: focus returns to the row after the close button", (await focused(page)).row !== null, await focused(page));
    clean("row menu", errors);
    await close();
  };

  // 6а. Меню закрывается от первого щелчка, и второй щелчок двойного приходится на кнопку строки под ним: чужая задача и чужой клиент не тронуты.
  const menuTwice = async () => {
    for (const [hash, row, button] of [["#today", "Обновить памятку", "[data-task-complete]"], ["#calls", "Айдар Условный", "[data-testid=v3-dial-button]"]]) {
      const { page, errors, close } = await open("list", "d1280", { hash, slow: { wait: 500, list: 100 } });
      let dials = 0;
      page.on("request", (request) => { if (request.url().endsWith("/telephony/dial")) dials += 1; });
      await rowOf(page, row).getByRole("button", { name: /^Действия/u }).click();
      const item = page.getByRole("menuitem", { name: "Перенести на завтра" });
      await item.waitFor();
      const under = await page.evaluate(({ area, selector }) => {
        for (const element of document.querySelectorAll(`[data-queue-row] ${selector}`)) {
          const rect = element.getBoundingClientRect();
          const [left, right] = [Math.max(rect.left, area.x), Math.min(rect.right, area.x + area.width)];
          const [top, bottom] = [Math.max(rect.top, area.y), Math.min(rect.bottom, area.y + area.height)];
          if (right - left > 4 && bottom - top > 4) return [(left + right) / 2, (top + bottom) / 2];
        }
        return null;
      }, { area: await item.boundingBox(), selector: button });
      if (under) await twoClicks(page, under);
      await page.waitForTimeout(200);
      report(`row menu ${hash}: the second click of a double click does not press the row below`, under !== null && (await calls(page)).length === 1 && dials === 0, [under, await calls(page), dials]);
      clean(`row menu twice ${hash}`, errors);
      await close();
    }
  };

  // 7. «Готово» на месте и «Отменить»: прежнее состояние возвращается, фокус ждёт строку от сервера и встаёт на её кнопку.
  const undo = async () => {
    const { page, errors, close } = await open("list", "d1280", { hash: "#today" });
    const row = "Обновить памятку";
    const rowKey = await key(page, row);
    const before = (await numbers(page)).today;
    await rowOf(page, row).getByRole("button", { name: /^Готово: / }).click();
    await page.waitForSelector('[data-testid="v3-undo-toasts"]:popover-open [data-undo-row]');
    report("undo: the row stays in place as finished and the number drops", /Завершено/u.test(await rowOf(page, row).innerText()) && (await numbers(page)).today === String(Number(before) - 1), await numbers(page));
    report("undo: focus is on «Отменить»", (await focused(page)).text === "Отменить", await focused(page));
    await shot(page, "undo");
    await page.getByRole("button", { name: "Отменить" }).click();
    await page.waitForFunction((item) => document.activeElement?.closest("[data-queue-row]")?.dataset.queueRow === item, rowKey).catch(() => {});
    const [, fields] = (await calls(page)).at(-1);
    report("undo: sends the previous status", fields.status === "blocked", fields);
    report("undo: the task is back and the keyboard stands on its button", (await numbers(page)).today === before && (await focused(page)).row === rowKey && (await focused(page)).text.startsWith("Готово: "), [await numbers(page), await focused(page)]);
    clean("undo", errors);
    await close();
  };

  // 7а. Двойной щелчок по «Готово»: задача завершена один раз, панель под вторым щелчком не открывается.
  const twice = async () => {
    const { page, errors, close } = await open("list", "d1280", { hash: "#today" });
    await rowOf(page, "Обновить памятку").getByRole("button", { name: /^Готово: / }).dblclick();
    await page.waitForSelector('[data-testid="v3-undo-toasts"]:popover-open [data-undo-row]');
    await page.waitForTimeout(120);
    report("double click on «Готово»: one command and no panel", (await calls(page)).length === 1 && (await pushes(page)).length === 0, [await calls(page), await pushes(page)]);
    clean("double click", errors);
    await close();
  };

  // 7б. Ответ и перечитанный список приходят не сразу: клавиатура возвращается на ту же задачу и едет вместе с перенесённой.
  const late = async () => {
    const { page, errors, close } = await open("list", "d1280", { hash: "#today", slow: { wait: 100, list: 120 } });
    const row = "Обновить памятку";
    const rowKey = await key(page, row);
    await rowOf(page, row).getByRole("button", { name: /^Готово: / }).focus();
    await page.keyboard.press("Enter");
    await toast(page);
    await page.waitForTimeout(250);
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => !document.querySelector('[data-testid="v3-undo-toasts"]:popover-open'));
    await page.waitForTimeout(400);
    const back = await focused(page);
    report("undo: when the list is read again the keyboard is on the returned task, not on its neighbour", back.row === rowKey && back.text.startsWith("Готово: "), back);
    await goTo(page, "later");
    const moved = "Подготовить вопросы к планёрке";
    const movedKey = await key(page, moved);
    await rowOf(page, moved).getByRole("button", { name: /^Действия/u }).click();
    await page.getByRole("menuitem", { name: "Перенести на завтра" }).click();
    await page.locator("section[aria-label^='Завтра']").getByText(moved).waitFor();
    await page.waitForTimeout(300);
    report("later: a task moved to another day keeps the keyboard", (await focused(page)).row === movedKey, await focused(page));
    clean("late answers", errors);
    await close();
  };

  // 7в. Человек уже печатает другое, когда задача сохранилась: «Отменить» фокус не забирает — пробел в тексте вернул бы задачу.
  const typing = async () => {
    const { page, errors, close } = await open("list", "d1280", { hash: "#today", slow: { wait: 400, list: 100 } });
    await rowOf(page, "Обновить памятку").getByRole("button", { name: /^Готово: / }).click();
    await page.getByRole("searchbox").click();
    await page.keyboard.type(PLAIN, { delay: 60 });
    await toast(page);
    await page.waitForTimeout(150);
    report("typing: the text stays whole and nothing is undone", (await page.getByRole("searchbox").inputValue()) === PLAIN && (await calls(page)).length === 1, [await page.getByRole("searchbox").inputValue(), await calls(page)]);
    clean("typing", errors);
    await close();
  };

  // 7г. Открытая задача, найденная из «Сделано», завершена: перечитанный список уже считает её сделанной, а строка всё равно одна.
  const doneOnce = async () => {
    const { page, errors, close } = await open("done", "d1280", { slow: { wait: 60, list: 60 } });
    await page.getByRole("searchbox").fill("договор");
    await rowOf(page, "Проверить договор на 2028").getByRole("button", { name: /^Готово: / }).click();
    await toast(page);
    await page.waitForTimeout(250);
    report("done: a task finished from the search stands there once", (await title(page)) === "Найдено: 1" && (await rowKeys(page)).length === 1, [await title(page), await rowKeys(page)]);
    clean("done once", errors);
    await close();
  };

  // 7д. Прежний адрес: его стопка остаётся и под открытой панелью, и после неё. «Показать ещё» — конец списка, а не его начало.
  const places = async () => {
    const { page, errors, close } = await open("overdue", "d1280");
    await rowOf(page, "Отправить партнёру пакет").locator("time").click();
    await page.getByRole("dialog").waitFor();
    const under = await title(page);
    await page.keyboard.press("Escape");
    await gone(page);
    await page.waitForTimeout(100);
    report("old address: its pile stays under the panel and after it", under === "Просрочено" && (await title(page)) === "Просрочено" && (await address(page)).endsWith("#overdue"), [under, await title(page), await address(page)]);
    clean("old address", errors);
    await close();
    // Набранное там же в поиске остаётся и после найденной задачи.
    const searched = await open("overdue", "d1280");
    await searched.page.getByRole("searchbox").fill("пакет");
    await rowOf(searched.page, "Отправить партнёру пакет").locator("time").click();
    await searched.page.getByRole("dialog").waitFor();
    await searched.page.keyboard.press("Escape");
    await gone(searched.page);
    await searched.page.waitForTimeout(100);
    report("old address: the search stays after the found task is closed", (await title(searched.page)) === "Найдено: 1" && (await searched.page.getByRole("searchbox").inputValue()) === "пакет", [await title(searched.page), await searched.page.getByRole("searchbox").inputValue()]);
    await searched.close();
    const many = await open("many", "d1280");
    const keys = await rowKeys(many.page);
    await many.page.locator("[data-task-more]").focus();
    await many.page.keyboard.press("k");
    report("more: list keys go on from the last row on the screen", (await focused(many.page)).row === keys[18], await focused(many.page));
    await many.close();
  };

  // 8. Поиск: сразу по всем стопкам — студент, клиент, сотрудник; пусто — путь в сделанные; нажатая стопка поиск закрывает.
  const search = async () => {
    const { page, errors, close } = await open("list", "d1280");
    const box = page.getByRole("searchbox");
    for (const [query, text] of [["Тимур", "Подтвердить подачу в UCSI"], ["Айдар Условный", "пропущенный звонок, сегодня 09:20"], ["нострификации", "Обновить памятку"]]) {
      await box.fill(query);
      report(`search: «${query}» finds the task in any pile`, (await title(page)) === "Найдено: 1" && (await page.getByTestId("task-list").innerText()).includes(text), await title(page));
    }
    await shot(page, "search");
    await box.fill("йцукен");
    const link = page.getByRole("link", { name: "Искать в сделанных" });
    report("search: nothing found offers the finished tasks", (await page.getByText("Ничего не нашлось.").count()) === 1 && /status=done/u.test(await link.getAttribute("href")), await link.getAttribute("href"));
    await goTo(page, "today");
    report("search: a pressed pile closes the search", (await box.inputValue()) === "" && (await title(page)) === "На сегодня", await title(page));
    // «Сделано» читает сервер: поиск туда едет в адресе, а любое нажатое место его закрывает — и открытая стопка, и сама «Сделано», и меню.
    const settled = (want) => page.waitForFunction((text) => document.querySelector("#task-pile-title")?.textContent === text, want).then(() => true, () => false);
    const pressed = async (label, press, want) => {
      await press();
      report(`search: ${label} closes the search`, (await settled(want)) && (await box.inputValue()) === "", [await title(page), await address(page), await box.inputValue()]);
    };
    await box.fill("без ответа");
    await page.getByRole("link", { name: "Искать в сделанных" }).click();
    report("search: goes on in the finished tasks", (await settled("Найдено: 1")) && (await box.inputValue()) === "без ответа", [await title(page), await box.inputValue()]);
    await pressed("«Сделано» pressed on itself", () => pile(page, "done").click(), "Сделано");
    await box.fill("без ответа");
    await pressed("an open pile pressed from «Сделано»", () => pile(page, "overdue").click(), "Просрочено");
    await box.fill("Тимур");
    await pressed("«Сделано» pressed from an open pile", () => pile(page, "done").click(), "Сделано");
    await pile(page, "later").click();
    await settled("Позже");
    await box.fill("Тимур");
    await pressed("«Задачи» in the menu", () => page.getByRole("link", { name: "Задачи", exact: true }).first().click(), "Перезвонить");
    clean("search", errors);
    await close();
  };

  // 9. «Выбрать»: отметки только у строк на экране; скрытая поиском задача из выбора уходит и не завершается.
  const bulk = async () => {
    const { page, errors, close } = await open("list", "d1280", { hash: "#overdue" });
    const bar = page.getByTestId("queue-bulk-bar");
    const pick = page.getByTestId("queue-bulk-pick");
    await pick.click();
    const boxes = page.getByRole("checkbox");
    report("bulk: «Выбрать» shows a mark in every row", (await boxes.count()) === (await rowKeys(page)).length, await boxes.count());
    await rowOf(page, "Отправить партнёру пакет").getByRole("checkbox").check();
    await bar.waitFor();
    await shot(page, "bulk");
    report("bulk: complete and reschedule", (await bar.getByRole("button", { name: /^Завершить/u }).count()) === 1 && (await bar.getByRole("button", { name: /^Перенести срок/u }).count()) === 1, await bar.innerText());
    await page.getByRole("searchbox").fill("Тимур");
    await rowOf(page, "Тимур").getByRole("checkbox").check();
    report("bulk: a task hidden by the search leaves the selection", /Выбрано\s*1\s+задача/u.test(await bar.innerText()), await bar.innerText());
    await page.getByTestId("task-bulk-complete-trigger").click();
    const dialog = page.getByTestId("task-bulk-complete");
    await dialog.getByRole("textbox", { name: "Результат" }).fill("Подано");
    await dialog.getByRole("button", { name: "Завершить", exact: true }).click();
    await dialog.getByRole("button", { name: "Готово" }).waitFor();
    const sent = JSON.stringify(await calls(page));
    report("bulk: only the visible task is completed", (await calls(page)).length === 1 && sent.includes(caseTaskId(1)) && !sent.includes(staffId(1)), sent);
    clean("bulk", errors);
    await close();
    // Списком закрыта вся стопка: окно с итогом стоит, пока его не закроют, и клавиатура остаётся на странице.
    const whole = await open("list", "d1280", { hash: "#overdue" });
    const total = (await rowKeys(whole.page)).length;
    await whole.page.getByTestId("queue-bulk-pick").click();
    await whole.page.getByRole("checkbox").first().check();
    await whole.page.locator("[data-bulk-select-all]").click();
    await whole.page.getByTestId("task-bulk-complete-trigger").click();
    const all = whole.page.getByTestId("task-bulk-complete");
    await all.getByRole("textbox", { name: "Результат" }).fill("Закрыто списком");
    await all.getByRole("button", { name: "Завершить", exact: true }).click();
    await settle(whole.page, "overdue", "0");
    await whole.page.waitForTimeout(120);
    report("bulk: the result of a whole pile stays until it is closed", total > 1 && (await all.getByRole("status").count()) === 1 && (await focused(whole.page)).text === "Готово", [total, await numbers(whole.page), await focused(whole.page)]);
    await all.getByRole("button", { name: "Готово" }).click().catch(() => {});
    report("bulk: closing it leaves the keyboard on the page", await whole.page.evaluate(() => document.activeElement !== document.body && Boolean(document.activeElement?.isConnected)), await focused(whole.page));
    clean("bulk whole pile", whole.errors);
    await whole.close();
    // Больше одного экрана: «все на странице» — это показанные 20 строк, а не 30.
    const many = await open("many", "d1280");
    await many.page.getByTestId("queue-bulk-pick").click();
    await many.page.getByRole("checkbox").first().check();
    await many.page.locator("[data-bulk-select-all]").click();
    report("bulk: select-all takes the 20 rows on the screen", /Выбрано\s*20/u.test(await many.page.getByTestId("queue-bulk-bar").innerText()), await many.page.getByTestId("queue-bulk-bar").innerText());
    await many.page.getByRole("button", { name: "Показать ещё 10" }).click();
    await many.page.waitForFunction(() => document.querySelectorAll("[data-queue-row]").length === 30);
    await many.page.waitForTimeout(60);
    const keys = await rowKeys(many.page);
    report("more: the rest opens in place and the keyboard goes on from the first new row", (await focused(many.page)).row === keys[20], await focused(many.page));
    clean("many", many.errors);
    await many.close();
  };

  // 10. «Начать обзвон»: клиенты по одному, «Готово» и «Отменить» внутри окна, пропуск и перенос, итог, возврат на страницу.
  const run = async () => {
    const { page, errors, close } = await open("list", "d1280");
    report("calls: the page opens on calls", (await title(page)) === "Перезвонить", await title(page));
    const start = page.getByRole("button", { name: "Начать обзвон" });
    await start.click();
    const dialog = page.getByTestId("call-run");
    await dialog.waitFor();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    await page.waitForTimeout(60);
    report("calls: Esc returns the keyboard to «Начать обзвон»", (await focused(page)).text === "Начать обзвон", await focused(page));
    await start.click();
    await dialog.waitFor();
    await overlay(page, "call window", "[data-testid=call-run]");
    const state = async () => (await dialog.innerText()).replace(/\s+/gu, " ");
    const at = (text) => page.waitForFunction((want) => document.querySelector("[data-testid=call-run] [data-slot=dialog-description]")?.textContent === want, text);
    await at("1 из 3");
    report("calls: the newest call first, with the number and the reason", /Айдар Условный \+996 000 10 07 21 пропущенный звонок, сегодня 09:20/u.test(await state()), await state());
    report("calls: focus on the client's name", (await focused(page)).text === "Айдар Условный", await focused(page));
    await shot(page, "calls");
    const { violations } = await new AxeBuilder({ page }).include("[data-testid=call-run]").analyze();
    report("calls: axe", violations.length === 0, violations.map((v) => v.id));
    // Второй щелчок двойного приходится уже на следующего клиента: его задача остаётся открытой.
    await dialog.getByRole("button", { name: "Готово, дальше" }).dblclick();
    await at("2 из 3");
    await page.waitForTimeout(120);
    report("calls: a double click finishes one client, not two", (await calls(page)).length === 1 && (await state()).includes("2 из 3"), [(await calls(page)).length, await state()]);
    report("calls: done opens the next client", /Номер ••••4521/u.test(await state()) && /Айдар Условный: готово\. Отменить/u.test(await state()), await state());
    await dialog.getByRole("button", { name: "Отменить" }).click();
    await at("1 из 3");
    report("calls: undo returns the client", /Айдар Условный/u.test(await state()) && (await calls(page)).at(-1)[1].status === "open", await state());
    await dialog.getByRole("button", { name: "Пропустить" }).dblclick();
    await at("2 из 3");
    await page.waitForTimeout(120);
    report("calls: a double click skips one client, not two", (await state()).includes("2 из 3"), await state());
    await dialog.getByRole("button", { name: "На завтра" }).click();
    await at("3 из 3");
    await dialog.getByRole("button", { name: "Готово, дальше" }).click();
    await at("Список закончился");
    report("calls: the summary counts what was done", /Готово: 1\. Перенесено на завтра: 1\. Пропущено: 1\./u.test(await state()), await state());
    await shot(page, "calls-summary");
    await dialog.getByRole("button", { name: "Закрыть", exact: true }).first().click();
    await dialog.waitFor({ state: "detached" });
    await page.waitForTimeout(60);
    report("calls: after the end the keyboard is on the title of the pile", await page.evaluate(() => document.activeElement?.id === "task-pile-title"), await focused(page));
    clean("calls", errors);
    await close();
    // Обзвонили всех: кнопки больше нет, клавиатура — на названии стопки.
    const whole = await open("list", "d1280");
    await whole.page.getByRole("button", { name: "Начать обзвон" }).click();
    const all = whole.page.getByTestId("call-run");
    for (const text of ["2 из 3", "3 из 3", "Список закончился"]) {
      await all.getByRole("button", { name: "Готово, дальше" }).click();
      await all.getByText(text, { exact: true }).waitFor();
    }
    await whole.page.keyboard.press("Escape");
    await all.waitFor({ state: "detached" });
    await whole.page.waitForTimeout(60);
    report("calls: nobody is left — the keyboard is on the title of the pile", await whole.page.evaluate(() => document.activeElement?.id === "task-pile-title"), await focused(whole.page));
    clean("calls whole", whole.errors);
    await whole.close();
  };

  // 10а. Двойной щелчок открывает обзвон, а не открывает и закрывает; у последнего клиента — оставляет итог. Закрыли итог раньше, чем пришёл
  //      список без звонков, — клавиатура не пропадает вместе с «Начать обзвон».
  const runEdges = async () => {
    const { page, errors, close } = await open("list", "d1280", { slow: { wait: 40, list: 600 } });
    const dialog = page.getByTestId("call-run");
    const at = (text) => dialog.getByText(text, { exact: true }).waitFor();
    await twoClicks(page, await middle(page.getByRole("button", { name: "Начать обзвон" })));
    report("calls: a double click on «Начать обзвон» leaves the window open", (await dialog.count()) === 1, null);
    await dialog.getByRole("button", { name: "Пропустить" }).click();
    await at("2 из 3");
    await page.waitForTimeout(520);
    await dialog.getByRole("button", { name: "Пропустить" }).click();
    await at("3 из 3");
    await page.waitForTimeout(520);
    await twoClicks(page, await middle(dialog.getByRole("button", { name: "Пропустить" })));
    report("calls: a double click at the last client leaves the summary", (await dialog.count()) === 1 && /Список закончился/u.test(await dialog.innerText()), (await dialog.count()) ? await dialog.innerText() : "closed");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    await page.getByRole("button", { name: "Начать обзвон" }).click();
    for (const text of ["2 из 3", "3 из 3"]) {
      await dialog.getByRole("button", { name: "Готово, дальше" }).click();
      await at(text);
    }
    await dialog.getByRole("button", { name: "На завтра" }).click();
    await at("Список закончился");
    await page.keyboard.press("Enter");
    await dialog.waitFor({ state: "detached" });
    await page.getByRole("button", { name: "Начать обзвон" }).waitFor({ state: "detached" });
    report("calls: the button has gone after the window — the keyboard stays on the page", await page.evaluate(() => document.activeElement?.id === "task-pile-title"), await focused(page));
    clean("calls edges", errors);
    await close();
  };

  // 10аа. Двойной щелчок по «Отменить» возвращает одного клиента: следующая «Отменить» на том же месте — уже про другого.
  const runUndo = async () => {
    const { page, errors, close } = await open("list", "d1280", { slow: { wait: 60, list: 300 } });
    await page.getByRole("button", { name: "Начать обзвон" }).click();
    const dialog = page.getByTestId("call-run");
    for (const text of ["2 из 3", "3 из 3"]) {
      await dialog.getByRole("button", { name: "Готово, дальше" }).click();
      await dialog.getByText(text, { exact: true }).waitFor();
    }
    await twoClicks(page, await middle(dialog.getByRole("button", { name: "Отменить" })));
    await dialog.getByText("2 из 3", { exact: true }).waitFor();
    await page.waitForTimeout(500);
    const statuses = (await calls(page)).map(([, fields]) => fields.status);
    const text = (await dialog.innerText()).replace(/\s+/gu, " ");
    report("calls: a double click on «Отменить» returns one client, not two", statuses.join() === "done,done,open" && text.includes("2 из 3") && text.includes("Номер ••••4521"), [statuses, text]);
    await dialog.getByRole("button", { name: "Отменить" }).focus();
    await page.keyboard.press("Enter");
    await dialog.getByText("1 из 3", { exact: true }).waitFor();
    await page.waitForTimeout(100);
    report("calls: after «Отменить» the keyboard is on the returned client", (await focused(page)).text === "Айдар Условный", await focused(page));
    clean("calls undo", errors);
    await close();
  };

  // 10б. Окно звонка стоит поверх обзвона: сообщение о звонке не закрывает кнопки, заметка пишется целиком, пробел в ней не набирает
  //      клиента второй раз, а новый клиент её не прерывает.
  const note = async () => {
    const { page, errors, close } = await open("phone", "d1440");
    const server = { dials: 0, lead: null };
    await page.route("**/api/v3/telephony/dial", (route) => {
      server.dials += 1;
      server.lead = JSON.parse(route.request().postData()).leadId;
      return route.fulfill({ json: { status: "sent" } });
    });
    await page.route("**/api/v3/telephony/phone", (route) => route.fulfill({ json: { release: null, now: NOW, phone: { enabled: true, mapped: true, canDial: true, missed: 0, dial: null,
      calls: server.lead ? [{ callId: "12121212-3434-4434-8434-000000000001", direction: "out", phase: "talking", phone: "+996 000 10 07 21", line: null, startedAt: NOW, acceptedAt: NOW, endedAt: null,
        outcome: null, resultCode: null, callbackOn: null, resultEditable: false, linkable: false, contact: { kind: "known", name: "Айдар Условный", leadId: server.lead, stage: null, ownerName: null } }] : [] } } }));
    await page.getByRole("button", { name: "Начать обзвон" }).click();
    const dialog = page.getByTestId("call-run");
    await dialog.getByTestId("v3-dial-button").click();
    await page.getByTestId("v3-dial-toast").waitFor();
    const covered = await dialog.getByRole("button").evaluateAll((buttons) => buttons.filter((button) => {
      const box = button.getBoundingClientRect();
      return !button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)) && !button.closest("[data-testid=v3-dial-toast]");
    }).map((button) => button.textContent));
    report("call message: no button of the client is under it", covered.length === 0, covered);
    await shot(page, "calls-dialled");
    const field = page.getByTestId("v3-phone-window").getByRole("textbox");
    await page.clock.fastForward(8_000);
    await field.waitFor();
    // Пауза между наборами вышла: «Позвонить» снова нажимается.
    await page.waitForFunction(() => !document.querySelector("[data-testid=call-run] [data-testid=v3-dial-button]").disabled);
    await field.click();
    await page.keyboard.type(PLAIN, { delay: 15 });
    report("call note: written over the window, the client is not dialled again", (await field.inputValue()) === PLAIN && server.dials === 1, [await field.inputValue(), server.dials]);
    await page.evaluate(() => { window.__harness.slow = { wait: 400, list: 100 }; });
    await dialog.getByRole("button", { name: "Готово, дальше" }).click();
    await field.click();
    await page.keyboard.press("End");
    await page.keyboard.type(PLAIN, { delay: 40 });
    await dialog.getByText("2 из 3", { exact: true }).waitFor();
    report("call note: the next client does not interrupt it", (await field.inputValue()) === PLAIN + PLAIN && server.dials === 1, [await field.inputValue(), server.dials]);
    // Esc в заметке выводит из поля: ни «Обзвон», ни сам звонок с заметкой не пропадают; следующая Esc закрывает «Обзвон».
    await field.click();
    await page.keyboard.press("Escape");
    await page.waitForTimeout(80);
    const kept = [await dialog.count(), await field.isVisible(), await field.inputValue()];
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    report("call note: Esc leaves the field first, the window under it closes next", kept[0] === 1 && kept[1] && kept[2] === PLAIN + PLAIN && (await field.isVisible()), kept);
    clean("call note", errors);
    await close();
  };

  // 11. Состояния страницы: сделанное, старая ссылка, поиск из адреса, пусто, неполное чтение, нет права, лид, сообщение, ошибка.
  const states = [
    ["done", async (page) => (await title(page)) === "Сделано" && (await page.getByRole("button", { name: /^Вернуть: / }).count()) === 1],
    ["created", async (page) => (await page.locator("[data-queue-row] [title^='Исполнитель: ']").count()) > 0],
    ["overdue", async (page) => (await title(page)) === "Просрочено"],
    ["query", async (page) => (await title(page)) === "Найдено: 1"],
    ["empty", async (page) => (await title(page)) === "На сегодня" && (await page.locator("section [role=status]").count()) === 1],
    ["incomplete", async (page) => (await page.getByText("Показаны не все задачи.").count()) === 1 && (await numbers(page)).calls === "3+"],
    ["none", async (page) => (await page.getByText("В вашей роли нет права на просмотр задач.").count()) === 1],
    ["lead", async (page) => (await page.getByRole("heading", { name: "Связанные рабочие задачи" }).count()) === 1],
    ["message", async (page) => (await page.getByRole("heading", { name: /^Задача из сообщения/u }).count()) === 1],
    ["failure", async (page) => (await page.getByRole("alert").getByText("Не удалось загрузить задачи").count()) === 1],
  ].map(([name, probe]) => [`state ${name}`, async () => {
    const { page, errors, close } = await open(name, "d1280");
    if (name === "message") await page.getByRole("dialog").waitFor();
    await shot(page, `state-${name}`);
    report(`state ${name}: expected content`, await probe(page), (await page.locator("main").innerText()).slice(0, 300));
    if (name !== "message") await axe(page, `state ${name}`);
    const [scroll, width] = await wide(page);
    report(`state ${name}: no horizontal scroll`, scroll <= width + 1, [scroll, width]);
    clean(`state ${name}`, errors);
    await close();
  }]);

  // 12. Закрытая задача: «Вернуть» снова ставит её в работу.
  const reopen = async () => {
    const { page, errors, close } = await open("done", "d1280");
    const row = "Закрыть заявки без ответа";
    await rowOf(page, row).getByRole("button", { name: /^Вернуть: / }).click();
    await rowOf(page, row).waitFor({ state: "detached" });
    await page.waitForTimeout(60);
    report("done: the keyboard goes on from the next finished task", (await focused(page)).row !== null, await focused(page));
    report("done: «Вернуть» sends the open status and the row leaves", (await calls(page)).at(-1)[1].status === "open", await calls(page));
    clean("done", errors);
    await close();
  };

  // 12а. Клиентов удалось прочитать не у всех задач: сказано словами, число неполное, «Обновить» перечитывает страницу.
  const unnamed = async () => {
    const { page, errors, close } = await open("unnamed", "d1280", { hash: "#leads" });
    report("clients: an incomplete read is said and the number is partial", (await numbers(page)).leads === "2+" && (await page.getByText("Клиентов удалось прочитать не у всех задач.").count()) === 1, await numbers(page));
    await axe(page, "clients");
    await page.getByRole("button", { name: "Обновить" }).click();
    report("clients: «Обновить» reads the page again", (await page.evaluate(() => window.__harness.refreshes)) === 1, null);
    clean("clients", errors);
    await close();
  };

  // 12б. Клиент звонка без открытого лида: имя и номер в строке, в обзвоне и в панели; звонить и открывать карточку нечем.
  const caller = async () => {
    const { page, errors, close } = await open("caller", "d1280");
    const row = rowOf(page, "Чолпон Тестова");
    const text = (await row.innerText()).replace(/\s+/gu, " ");
    report("caller: the row names the client and the number", /Чолпон Тестова \+996 000 10 07 23/u.test(text), text);
    report("caller: the row has no «Позвонить»", (await row.getByText("Позвонить", { exact: true }).count()) === 0 && (await row.getByRole("button", { name: /^Готово/u }).count()) === 1, text);
    await axe(page, "caller");
    await shot(page, "caller");
    await page.getByRole("button", { name: "Начать обзвон" }).click();
    const run = page.getByTestId("call-run");
    await run.waitFor();
    const last = (await page.evaluate(() => document.querySelector("[data-testid=call-run] [data-slot=dialog-description]").textContent)).split(" из ")[1];
    for (let step = 1; step < Number(last); step += 1) {
      await run.getByRole("button", { name: "Пропустить" }).click();
      await page.waitForFunction((want) => document.querySelector("[data-testid=call-run] [data-slot=dialog-description]")?.textContent === want, `${step + 1} из ${last}`);
    }
    const seen = (await run.innerText()).replace(/\s+/gu, " ");
    report("caller: the call run shows the number and opens the task", /Чолпон Тестова \+996 000 10 07 23/u.test(seen) && !/Позвонить/u.test(seen) && /Открыть задачу/u.test(seen), seen);
    await shot(page, "caller-run");
    await page.keyboard.press("Escape");
    await run.waitFor({ state: "detached" });
    await row.getByText("пропущенный звонок").click();
    const panel = page.getByRole("dialog");
    await panel.waitFor();
    const facts = (await panel.innerText()).replace(/\s+/gu, " ");
    report("caller: the panel shows the number and no lead card", /Клиент: Чолпон Тестова \+996 000 10 07 23/u.test(facts) && !/карточку лида|Позвонить/u.test(facts), facts);
    await shot(page, "caller-panel");
    clean("caller", errors);
    await close();
  };

  // 13. Закрытие панели: заголовок и данные не мигают пустыми (200 мс на анимацию).
  const closing = async () => {
    const { page, close } = await open("list", "d1280", { hash: "#today", reducedMotion: "no-preference" });
    await rowOf(page, "Согласовать шаблон письма").locator("time").click();
    await page.getByRole("dialog").waitFor();
    const samples = await page.evaluate(async () => {
      const taken = [];
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      for (let i = 0; i < 12; i += 1) {
        const sheet = document.querySelector("[data-slot=sheet-content]");
        if (sheet) taken.push([sheet.querySelector("[data-slot=sheet-title]").textContent, Boolean(sheet.querySelector("[data-slot=key-facts]")), sheet.getAttribute("data-state")]);
        await new Promise((done) => setTimeout(done, 25));
      }
      return taken;
    });
    const seen = samples.filter((sample) => sample[2] === "closed");
    report("panel: keeps the task while closing", seen.length > 0 && seen.every(([text, facts]) => text.startsWith("Согласовать шаблон письма") && facts), samples);
    await close();
  };

  // 14. Телефон не цель, но страница не разъезжается.
  const phone = async () => {
    const { page, close } = await open("list", "m390");
    const [scroll, width] = await wide(page);
    report("list m390: no horizontal scroll", scroll <= width + 1, [scroll, width]);
    await close();
  };

  const jobs = [["list d1440", look("list", "d1440")], ["list d1280", look("list", "d1280")], ["team d1280", look("team", "d1280")], ["list piles", piles("list")], ["team piles", piles("team")],
    ...Object.entries({ panel, keyboard, student, menu, menuTwice, undo, twice, late, typing, doneOnce, places, search, bulk, run, runEdges, runUndo, note }), ...states, ...Object.entries({ reopen, unnamed, caller, closing, phone })];
  const worker = async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      const [name, check] = job;
      await check().catch((error) => report(`${name} did not finish`, false, error.message.split("\n").slice(0, 4)));
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  await browser.close();
  writeFileSync(join(outDir, "tasks-next-checks.json"), JSON.stringify(results, null, 2));
  const failed = results.filter((item) => !item.ok).length;
  console.log(JSON.stringify({ total: results.length, passed: results.length - failed, failed }));
  if (failed) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
