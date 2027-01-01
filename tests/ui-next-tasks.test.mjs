// Экран «Задачи»: цветные стопки и список открытой стопки (вид выбран 28.12.2026), обзвон, панель задачи.
// Данные — синтетические. Как стопки раскладывают задачи и какие слова говорит строка — чистые модели в tests/v3-task-piles.test.mjs;
// здесь — СТРАНИЦА `/tasks` целиком (настоящий файл и компоненты, подменены границы сервера и браузера): что видно, что открывается и
// какие чтения страница просит. Клавиатуру, фокус и доступность в настоящем Chromium меряет tests/e2e/tasks-next-static-render.cjs.
// Правила таблицы (строки, меню фильтров, колонки) — для её виджетов: страница их больше не рисует, они уйдут отдельной чисткой.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path/posix";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

import { buildTaskBoard } from "../src/lib/v3/task-piles.ts";
import { buildTaskQueue, parseTaskQueueFilters } from "../src/lib/v3/task-queue.ts";
import { isRendered } from "../src/components/staff/queue/queue-navigation.ts";
import { caseSheetData, staffSheetData } from "../src/components/staff/tasks/next/task-sheet-data.ts";
import { taskFilterBar } from "../src/components/staff/tasks/next/task-filter-menus.ts";
import { exceptionWord, sameTaskRows, taskRows } from "../src/components/staff/tasks/next/task-table-model.ts";

const require = createRequire(import.meta.url);
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const NEXT_DIR = "src/components/staff/tasks/next";

/** Границы сервера и браузера подменяются по ИМЕНИ ФАЙЛА (а не по тому, как его назвали при импорте); остальное — настоящий код. */
function loader(stubs = {}) {
  const cache = new Map();
  const files = (base) => [`${base}.ts`, `${base}.tsx`, base, `${base}/index.ts`, `${base}/index.tsx`];
  const resolveFile = (base) => files(base).find((file) => existsSync(new URL(`../${file}`, import.meta.url)) && /\.tsx?$/.test(file));
  function load(path) {
    if (path in stubs) return stubs[path];
    if (cache.has(path)) return cache.get(path).exports;
    const code = ts.transpileModule(read(path), { fileName: path, compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
    } }).outputText;
    const compiled = { exports: {} };
    cache.set(path, compiled);
    new Function("require", "module", "exports", code)((id) => {
      if (id in stubs) return stubs[id];
      if (id === "server-only") return {};
      if (id.endsWith(".css")) return {};
      if (id.endsWith(".json") && id.startsWith(".")) return JSON.parse(read(join(dirname(path), id)));
      const file = id.startsWith("@/") ? resolveFile(join("src", id.slice(2))) : id.startsWith(".") ? resolveFile(join(dirname(path), id)) : null;
      if (file) return file in stubs ? stubs[file] : load(file);
      if (id.startsWith("@/") || id.startsWith(".")) assert.fail(`${path}: ${id}`);
      return require(id);
    }, compiled, compiled.exports);
    return compiled.exports;
  }
  return load;
}

const link = { __esModule: true, default: ({ href, children, ...props }) => {
  for (const key of ["scroll", "prefetch", "replace", "onNavigate"]) delete props[key];
  return createElement("a", { href, ...props }, children);
} };
const router = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const navigation = { useRouter: () => router, usePathname: () => "/tasks", useSearchParams: () => new URLSearchParams(), notFound: () => { throw new Error("NEXT_NOT_FOUND"); } };
const serverActions = new Proxy({}, { get: (_target, name) => (name === "__esModule" ? false : async () => ({ status: "unavailable" })) });
// `next/dynamic` вне сборки Next — версия для pages router (рисует пустоту); сборка подставляет версию для App Router, её и берём.
const browserStubs = { "next/link": link, "next/navigation": navigation, "next/image": { __esModule: true, default: () => null }, "next/dynamic": require("next/dist/shared/lib/app-dynamic") };
const ACTIONS = { "src/lib/platform-staff-task-actions.ts": serverActions, "src/lib/platform-admissions-task-actions.ts": serverActions,
  "src/lib/v3/task-case-actions.ts": serverActions, "src/lib/v3/task-composer-actions.ts": serverActions };
const { renderSettled } = require("./e2e/render-settled.cjs");
const { assertFlightProps } = require("./e2e/flight-props.cjs");

/* ---------------------------------------------------------------- данные */

const NOW = new Date("2026-09-24T04:00:00.000Z");
const DAY = "2026-09-24";
const ORG = "10000000-0000-4000-8000-000000000001";
const ME = "aaaaaaaa-1111-4111-8111-000000000001";
const OTHER = "aaaaaaaa-1111-4111-8111-000000000002";
const NAMES = { [ME]: "Айгүл Осмонова", [OTHER]: "Эрмек Токтосунов" };
const sid = (n) => `bbbbbbbb-5555-4555-8555-${String(n).padStart(12, "0")}`;
const cid = (n) => `cccccccc-6666-4666-8666-${String(n).padStart(12, "0")}`;

const staffTask = (n, fields = {}) => ({
  id: sid(n), organizationId: ORG, creatorMembershipId: fields.creator ?? ME, creatorDisplayName: NAMES[fields.creator ?? ME],
  assigneeMembershipId: fields.assignee ?? ME, assigneeDisplayName: NAMES[fields.assignee ?? ME], title: fields.title ?? `Рабочая задача ${n}`,
  description: fields.description ?? null, status: fields.status ?? "open", priority: fields.priority ?? "normal", dueOn: fields.dueOn ?? null, dueAt: fields.dueAt ?? null, version: "3",
  sourceMessageId: fields.fromChat ? sid(90 + n) : null, createdAt: "2026-09-20T05:00:00.000Z", updatedAt: "2026-09-23T05:00:00.000Z",
});
const caseRow = (n, fields = {}) => ({
  sortAt: "9999-12-31T00:00:00+00:00", organizationId: ORG, caseTaskId: cid(n), version: "5", studentCaseId: `dddddddd-2222-4222-8222-${String(n).padStart(12, "0")}`,
  studentDisplayName: fields.student ?? `Студент Синтетический ${n}`, caseState: fields.caseState ?? "active", taskType: "follow_up", title: fields.title ?? `Задача по студенту ${n}`,
  status: fields.status ?? "open", priority: "normal", dueOn: fields.dueOn ?? null, dueAt: null, studentVisible: false,
  assigneeMembershipId: fields.assignee ?? ME, assigneeDisplayName: NAMES[fields.assignee ?? ME], createdAt: "2026-09-18T05:00:00.000Z", updatedAt: "2026-09-22T05:00:00.000Z",
});

const STAFF = [
  staffTask(1, { title: "Отправить пакет партнёру", dueOn: "2026-09-22", fromChat: true }),
  staffTask(2, { title: "Согласовать шаблон письма", dueAt: "2026-09-24T09:00:00.000Z" }),
  staffTask(3, { title: "Проверить договор", dueOn: "2026-09-21", assignee: OTHER }),
  staffTask(4, { title: "Памятка по нострификации", dueOn: "2026-09-27", status: "blocked" }),
  staffTask(5, { title: "Без срока" }),
  staffTask(6, { title: "Закрытая задача", status: "done", dueOn: "2026-09-19" }),
];
const CASES = [
  caseRow(1, { title: "Подтвердить подачу", student: "Тимур Абдылдаев", dueOn: "2026-09-20" }),
  caseRow(2, { title: "Перевести паспорт", student: "Санжар Алиев", dueOn: "2026-09-24" }),
  caseRow(3, { title: "Дело закрыто", student: "Алина Ким", caseState: "closed", dueOn: "2026-09-25" }),
];
const queueFor = (search, { complete = true } = {}) => {
  const params = new URLSearchParams(search);
  const filters = parseTaskQueueFilters((key) => params.get(key) ?? undefined, { teamView: true });
  return { filters, queue: buildTaskQueue({ staff: STAFF, cases: CASES, filters, actorMembershipId: ME, now: NOW, complete }) };
};

/* ---------------------------------------------------------------- чистые модели */

test("строки таблицы: те же задачи и порядок, что у очереди; срок для сортировки; поиск по названию, студенту, клиенту и исполнителю", () => {
  const { queue } = queueFor("view=all");
  const bands = queue.bands.map((band) => ({ key: band.bucket, label: band.bucket, count: band.rows.length, danger: band.bucket === "overdue", rows: band.rows }));
  const lead = { leadId: "ffffffff-7777-4777-8777-000000000001", name: "Айдар Условный", href: "/profile?id=x" };
  const rows = taskRows(bands, { [`staff:${sid(2)}`]: lead });
  assert.deepEqual(rows.map((row) => row.key), queue.bands.flatMap((band) => band.rows.map((task) => task.key)), "порядок очереди не меняется");
  assert.equal(rows.length, queue.rows.length);
  const callback = rows.find((row) => row.key === `staff:${sid(2)}`);
  assert.equal(callback.lead, lead);
  assert.match(callback.search, /Согласовать шаблон письма.*Айдар Условный.*Айгүл Осмонова/u);
  const student = rows.find((row) => row.key === `case:${cid(1)}`);
  assert.match(student.search, /Подтвердить подачу.*Тимур Абдылдаев/u);
  const sorted = [...rows].sort((a, b) => a.dueSort - b.dueSort).map((row) => row.key);
  assert.equal(sorted.at(-1), `staff:${sid(5)}`, "без срока — в конце");
  assert.ok(rows.find((row) => row.key === `case:${cid(1)}`).dueSort < rows.find((row) => row.key === `case:${cid(2)}`).dueSort);
  assert.equal(taskRows([], null).length, 0);
});

test("sameTaskRows: тот же набор (ключ, версия, клиент) — тот же массив для таблицы, иначе страница сбросилась бы при каждом обновлении", () => {
  const { queue } = queueFor("");
  const bands = [{ key: "all", label: "x", count: null, danger: false, rows: queue.rows }];
  const first = taskRows(bands, null);
  assert.equal(sameTaskRows(first, taskRows(bands, null)), true);
  assert.equal(sameTaskRows(first, first.slice(1)), false, "строка ушла");
  assert.equal(sameTaskRows(first, [...first].reverse()), false, "порядок изменился");
  const bumped = taskRows([{ ...bands[0], rows: queue.rows.map((task, index) => (index === 0 ? { ...task, version: "4" } : task)) }], null);
  assert.equal(sameTaskRows(first, bumped), false, "версия задачи изменилась");
});

test("слово-исключение строки: заблокирована и отменена всегда, завершённая — только в открытом виде (как у прежней строки)", () => {
  assert.equal(exceptionWord({ status: "blocked" }, true), "blocked");
  assert.equal(exceptionWord({ status: "cancelled" }, false), "cancelled");
  assert.equal(exceptionWord({ status: "done" }, true), "done");
  assert.equal(exceptionWord({ status: "done" }, false), null, "в «Завершённых» состояние говорит кружок");
  assert.equal(exceptionWord({ status: "open" }, true), null);
  assert.equal(exceptionWord({ status: "in_progress" }, true), null);
});

const href = (search) => `/tasks${search ? `?${search}` : ""}`;
const filtersOf = (search) => queueFor(search).filters;

test("меню фильтров: те же «Срок», «Тип», «Состояние» и те же адреса, что у прежней строки инструментов; вид и поиск сохраняются", () => {
  const bar = taskFilterBar(filtersOf(""), { canReadStaffTasks: true, canReadCaseTasks: true });
  assert.deepEqual(bar.menus.map((menu) => menu.key), ["due", "type", "state"]);
  const due = bar.menus[0];
  assert.deepEqual(due.options.map((option) => [option.label, option.href]), [
    ["Любой срок", href("")], ["Просрочено", href("due=overdue")], ["Сегодня", href("due=today")], ["Завтра", href("due=tomorrow")],
    ["На этой неделе", href("due=week")], ["Позже", href("due=later")], ["Без срока", href("due=none")],
  ]);
  assert.equal(due.valueLabel, null);
  assert.deepEqual(bar.menus[1].options.map((option) => option.href), [href(""), href("type=case"), href("type=staff")]);
  assert.deepEqual(bar.menus[2].options.map((option) => [option.label, option.href]), [["Открытые", href("")], ["Завершённые", href("status=done")]]);
  assert.equal(bar.menus[2].valueLabel, "Открытые");
  assert.equal(bar.query, null);
  assert.equal(bar.resetHref, null, "ничего не выбрано — сбрасывать нечего");

  const team = taskFilterBar(filtersOf("view=all&type=case&due=overdue&q=Тимур&window=2"), { canReadStaffTasks: true, canReadCaseTasks: true });
  assert.equal(team.menus[0].valueLabel, "Просрочено");
  assert.equal(team.menus[1].valueLabel, "По студентам");
  assert.ok(team.menus[0].options.every((option) => option.href.includes("view=all") && option.href.includes("window=2") && option.href.includes("q=%D0%A2")), "вид, окно чтения и поиск остаются в адресах");
  assert.equal(team.menus[0].options[0].href, href("view=all&type=case&q=%D0%A2%D0%B8%D0%BC%D1%83%D1%80&window=2"));
  assert.deepEqual(team.query, { text: "Тимур", clearHref: href("view=all&type=case&due=overdue&window=2") });
  assert.equal(team.resetHref, href("view=all"), "«Сбросить» убирает фильтры и поиск, но остаётся в том же виде");

  const done = taskFilterBar(filtersOf("status=done"), { canReadStaffTasks: true, canReadCaseTasks: true });
  assert.deepEqual(done.menus.map((menu) => menu.key), ["type", "state"], "срок у завершённых не применяется — меню «Срок» нет");
  assert.equal(done.menus[1].valueLabel, "Завершённые");
  assert.equal(done.resetHref, href(""));
  assert.equal(done.menus[1].options[0].href, href(""), "«Открытые» снимает status");
  assert.equal(taskFilterBar(filtersOf("due=today"), { canReadStaffTasks: true, canReadCaseTasks: true }).menus[2].options[1].href, href("status=done"), "«Завершённые» заодно снимает срок");

  const staffOnly = taskFilterBar(filtersOf(""), { canReadStaffTasks: true, canReadCaseTasks: false });
  assert.deepEqual(staffOnly.menus.map((menu) => menu.key), ["due", "state"], "«Тип» только когда читаются оба вида");
});

test("данные панели задачи: ключ как у прежней панели, «нет данных» честно, лид и обсуждение — только когда они есть", () => {
  const task = STAFF[0];
  const participants = [{ membershipId: ME, displayName: NAMES[ME], role: "admissions" }];
  const base = { task, participants, day: DAY, nowIso: NOW.toISOString(), leadId: null, lead: null, sourceHref: null, sourceUnavailable: false, outcomes: [] };
  const plain = staffSheetData(base);
  assert.equal(plain.key, `staff:${task.id}`);
  assert.equal(plain.kind, "staff");
  assert.deepEqual(plain.extra, { leadHref: null, lead: null, sourceHref: null, sourceUnavailable: false, outcomes: [], outcomesUnavailable: false });

  const linked = staffSheetData({ ...base, leadId: "ffffffff-7777-4777-8777-000000000001", lead: { leadId: "ffffffff-7777-4777-8777-000000000001", name: "Айдар", href: "/profile?id=x", mapped: true },
    sourceHref: "/team-chat?channel=sales&message=m", outcomes: [{ requestId: "r", note: "готово", author: "Эрмек", createdAt: "2026-09-22T09:15:00.000Z" }] });
  assert.equal(linked.extra.leadHref, "/tasks?lead=ffffffff-7777-4777-8777-000000000001");
  assert.equal(linked.extra.sourceHref, "/team-chat?channel=sales&message=m");
  assert.equal(linked.extra.outcomes.length, 1);

  const failed = staffSheetData({ ...base, outcomes: null });
  assert.equal(failed.extra.outcomesUnavailable, true, "чтение связи и результатов не удалось — сказано об этом, а не «результатов нет»");
  assert.deepEqual(failed.extra.outcomes, []);
  // «Обсуждение недоступно» — только у задачи из чата, у которой не удалось прочитать ссылку.
  assert.equal(staffSheetData({ ...base, sourceUnavailable: true }).extra.sourceUnavailable, true, "задача из чата без ссылки");
  assert.equal(staffSheetData({ ...base, task: STAFF[1], sourceUnavailable: true }).extra.sourceUnavailable, false, "задача не из чата");
  assert.equal(staffSheetData({ ...base, sourceHref: "/team-chat?x=1", sourceUnavailable: true }).extra.sourceUnavailable, false, "ссылка есть");

  const row = CASES[0];
  const caseTask = { kind: "case", key: `case:${row.caseTaskId}`, id: row.caseTaskId, studentCaseId: row.studentCaseId, taskType: "follow_up", title: row.title, details: null, dueOn: row.dueOn, dueAt: null,
    day: row.dueOn, minutes: null, overdue: false, state: "open", cancelReason: null, person: row.studentDisplayName, priority: "normal", studentVisible: false,
    assigneeMembershipId: ME, assigneeDisplayName: NAMES[ME], caseState: "active", version: row.version };
  const forCase = caseSheetData({ task: caseTask, caseId: row.studentCaseId, assignees: [], capabilities: { taskId: row.caseTaskId, studentCaseId: row.studentCaseId, canAssign: false, canChangeVisibility: false, canReadCase: true }, day: DAY, nowIso: NOW.toISOString() });
  assert.equal(forCase.key, `case:${row.caseTaskId}`);
  assert.equal(forCase.kind, "case");
  assert.equal(forCase.caseId, row.studentCaseId);
});

/** Хук без браузера: состояние хранится между кадрами, каждый вызов — новый кадр; эффект срабатывает сразу. */
function hookFrames(path, name) {
  const slots = [];
  let index = 0;
  const useState = (initial) => {
    const slot = index++;
    if (!(slot in slots)) slots[slot] = typeof initial === "function" ? initial() : initial;
    return [slots[slot], (next) => { slots[slot] = typeof next === "function" ? next(slots[slot]) : next; }];
  };
  const react = { ...require("react"), useState, useRef: (initial) => useState(() => ({ current: initial }))[0], useEffect: (run) => { run(); } };
  const hook = loader({ ...browserStubs, ...ACTIONS, react })(path)[name];
  return (...frame) => { index = 0; return hook(...frame); };
}

/* ---------------------------------------------------------------- вид: стопки, строки, лид, сообщение, право */

const actorOf = (over = {}) => ({
  authUserId: "bbbbbbbb-7777-4777-8777-000000000001", profileId: "bbbbbbbb-7777-4777-8777-000000000002", membershipId: ME, organizationId: ORG,
  systemRole: "admin", presentationRole: null, platformAccessVersion: 1, assignments: [], permissionKeys: [], displayName: "Администратор Синтетический", email: "x@example.invalid", ...over,
});
const PERMISSIONS = { actorMembershipId: ME, admin: true, preview: false, staffComplete: true, staffEdit: true, caseManage: true, caseAssign: true };
const composer = { participants: [], actorMembershipId: ME, actor: actorOf(), day: DAY, staffAllowed: true, caseAllowed: true, initialCase: null, initialCaseAssignees: [] };

const MISSED = "Пропущенный входящий звонок 24.09 в 09:20. Откройте карточку клиента и перезвоните. Пропущено звонков: 1.";
const CALLS = [
  staffTask(31, { title: "Перезвонить клиенту", description: MISSED, dueAt: "2026-09-24T03:50:00.000Z" }),
  staffTask(32, { title: "Перезвонить клиенту: недозвон", dueOn: "2026-09-20" }),
];
/** Необычное: без срока, далёкий год, срочно, отложено, с длинным названием, от коллеги, от ИИ-агента, закрытое дело, в работе. */
const UNUSUAL = [
  staffTask(41, { title: "Ни срока, ни клиента" }), staffTask(42, { title: "Через два года", dueOn: "2028-02-01" }),
  staffTask(43, { title: "Срочная", priority: "urgent", dueOn: "2026-09-24" }), staffTask(44, { title: "Ждём ответа", status: "blocked", dueOn: "2026-09-10" }),
  staffTask(45, { title: `Очень длинное название ${"слово ".repeat(60)}конец`, dueOn: "2026-09-25" }),
  staffTask(46, { title: "Подготовить список", creator: OTHER, dueAt: "2026-09-24T12:00:00.000Z" }),
  staffTask(47, { title: "[ИИ «Закрыватель»] Клиент готов к договору", dueOn: "2026-09-24" }), staffTask(48, { title: "Проверить звонок", dueOn: "2026-09-23" }),
];
const LEAD = { leadId: "ffffffff-7777-4777-8777-000000000001", name: "Айдар Условный", href: "/profile?id=ffffffff-7777-4777-8777-000000000001", phone: "+996 700 12 46 64" };
const ACCESS = { staffTasks: true, caseTasks: true, sales: true };
const DIAL = { status: "ready", mapped: true };
const OPEN_STAFF = STAFF.filter((task) => task.status !== "done");

const boardOf = (over = {}) => buildTaskBoard({ view: "mine", staff: [...CALLS, ...OPEN_STAFF, ...UNUSUAL], cases: CASES, finishedStaff: null, finishedComplete: true, cutOff: [], actorMembershipId: ME, ...over });
function nextProps(over = {}) {
  return {
    board: boardOf(), clients: { [`staff:${sid(31)}`]: LEAD }, clientsRead: true, dial: null, access: ACCESS, teamView: true, initialPile: null, initialQuery: "", window: 1,
    day: DAY, nowIso: NOW.toISOString(), composer, composerKey: "standalone", canCreate: true, urlIntent: null, permissions: PERMISSIONS,
    sheet: null, moveOpen: false, sourceMessage: null, sourceLead: null, leadTasks: null, ...over,
  };
}
const nextLoad = loader({ ...browserStubs, ...ACTIONS });
const renderNext = (props) => renderToStaticMarkup(createElement(nextLoad("src/components/staff/tasks/next/TasksNext.tsx").TasksNext, props));

/* Страница глазами человека: стопки с числами, заголовок списка и его строки. */
const words = (html) => html.replace(/<[^>]+>/gu, " ").replace(/&amp;/gu, "&").replace(/\s+/gu, " ").trim();
const pilesOf = (html) => Object.fromEntries([...html.matchAll(/data-task-pile="(\w+)">([\s\S]*?)<\/svg>/gu)].map(([, pile, picture]) => [pile, /<text[^>]*>([^<]*)<\/text>/u.exec(picture)?.[1] ?? "✓"]));
const titleOf = (html) => /<h2 id="task-pile-title"[^>]*>([^<]*)</u.exec(html)?.[1];
const rowsOf = (html) => new Map([...html.matchAll(/<li data-queue-row="([^"]+)"[\s\S]*?<\/li>/gu)].map(([markup, key]) => [key, markup]));
const rowText = (html, key) => words(rowsOf(html).get(key) ?? assert.fail(`строки ${key} нет`));
const pileLink = (html, pile) => new RegExp(`<a[^>]*href="([^"]*)"[^>]*><span[^>]*data-task-pile="${pile}"`, "u").exec(html)?.[1];

test("стопки: названия, подсказки и числа; открыта ближайшая, её задачи стоят ниже; вкладки и «Новая задача» на месте", () => {
  const html = renderNext(nextProps());
  assert.match(html, /data-testid="v3-tasks-next"/);
  assert.match(html, /<h1 class="t-page-title text-fg">Задачи/);
  assert.match(html, /aria-label="Пояснение: Задачи"/);
  assert.match(html, /<button[^>]*aria-haspopup="dialog"[^>]*>(?:<svg[\s\S]*?<\/svg>)?Новая задача<\/button>/);
  assert.match(html, /<a[^>]*href="\/tasks"[^>]*aria-current="page"[^>]*>Мои/);
  assert.match(html, /href="\/tasks\?view=created"[^>]*>Поставил я/);
  assert.match(html, /href="\/tasks\?view=all"[^>]*>Вся команда/);
  const piles = pilesOf(html);
  assert.deepEqual(Object.keys(piles), ["calls", "overdue", "today", "later", "leads", "cases", "assigned", "done"]);
  assert.equal(["calls", "overdue", "today", "later"].reduce((sum, pile) => sum + Number(piles[pile]), 0), boardOf().open.length, "числа по времени складываются в число открытых задач");
  assert.equal(piles.done, "✓", "«Сделано» ещё не прочитано: числа нет, а не ноль");
  const nav = words(/<nav aria-label="Стопки задач"[\s\S]*?<\/nav>/u.exec(html)[0]);
  for (const text of ["Перезвонить ждут звонка", "Просрочено срок прошёл", "На сегодня остальные дела", "Позже завтра и дальше", "По лидам продажи", "По студентам поступление", "Поручили мне от коллег", "Сделано закрытые задачи"]) assert.ok(nav.includes(text), text);
  assert.equal(titleOf(html), "Перезвонить");
  assert.deepEqual([...rowsOf(html).keys()], CALLS.map((task) => `staff:${task.id}`), "свежий звонок первым");
  assert.match(html, /<a[^>]*aria-current="page"[^>]*><span[^>]*data-task-pile="calls"/u, "открытая стопка названа читалке");
});

test("ни одна открытая задача не теряется, какой бы необычной она ни была: четыре стопки по времени показывают каждую ровно один раз", () => {
  const seen = ["calls", "overdue", "today", "later"].flatMap((pile) => {
    const html = renderNext(nextProps({ initialPile: pile }));
    const rows = [...rowsOf(html).keys()];
    assert.equal(String(rows.length), pilesOf(html)[pile], `${pile}: строк столько, сколько написано на стопке`);
    return rows;
  });
  assert.equal(new Set(seen).size, seen.length, "ни одна не стоит в двух стопках по времени");
  assert.deepEqual([...seen].sort(), boardOf().open.map((task) => task.key).sort());
});

test("строка необычной задачи говорит, что в ней необычного и кто её поставил", () => {
  const overdue = renderNext(nextProps({ initialPile: "overdue" }));
  assert.match(rowText(overdue, `staff:${sid(44)}`), /Ждём ответа заблокирована прошёл 14 дн/u);
  assert.match(rowText(overdue, `staff:${sid(1)}`), /Отправить пакет партнёру из чата прошёл 2 дн/u);
  const today = renderNext(nextProps({ initialPile: "today" }));
  assert.match(rowText(today, `staff:${sid(43)}`), /Срочная срочно/u);
  assert.match(rowText(today, `staff:${sid(46)}`), /Подготовить список 18:00 От: Эрмек Т\./u);
  assert.match(rowText(today, `staff:${sid(47)}`), /Клиент готов к договору ИИ-агент «Закрыватель»/u, "служебной приставки в названии нет");
  assert.match(rowText(today, `case:${cid(2)}`), /Санжар Алиев Перевести паспорт/u);
  assert.match(today, /<a[^>]*title="Санжар Алиев"/u);
  const later = renderNext(nextProps({ initialPile: "later" }));
  assert.match(rowText(later, `case:${cid(3)}`), /Алина Ким Дело закрыто дело закрыто/u);
  assert.match(rowText(later, `staff:${sid(42)}`), /Через два года 01\.02\.28/u);
  assert.deepEqual([...later.matchAll(/<h3[^>]*>([^<]+)</gu)].map((match) => match[1]), ["Завтра · пт 25.09", "На этой неделе", "Дальше", "Без срока"], "группы «Позже» по порядку");
  const long = UNUSUAL[4].title;
  assert.ok(later.includes(`title="${long}"`), "длинное название обрезано на экране, целиком — в подсказке");
  assert.ok(rowText(later, `staff:${sid(41)}`).startsWith("Ни срока, ни клиента"), "без срока и без клиента — обычная строка");
});

test("клиент назван всегда, когда его даёт база; «Позвонить» — только пока набор открыт сотруднику", () => {
  const key = `staff:${sid(31)}`;
  const closed = renderNext(nextProps());
  assert.match(rowText(closed, key), /^Айдар Условный \+996 700 12 46 64 пропущенный звонок, сегодня 09:20 Готово/u, "кто, номер и почему — без «Перезвонить клиенту» у каждой строки");
  assert.doesNotMatch(closed, />Позвонить</u);
  assert.match(rowText(renderNext(nextProps({ dial: DIAL })), key), /Позвонить/u);
  assert.match(renderNext(nextProps({ dial: DIAL })), /aria-label="Готово: Айдар Условный, Перезвонить клиенту"/u);
  assert.match(rowText(closed, `staff:${sid(32)}`), /^Перезвонить клиенту: недозвон/u, "клиента база не дала — строка остаётся задачей");
  assert.doesNotMatch(rowText(renderNext(nextProps({ dial: DIAL })), `staff:${sid(32)}`), /Позвонить/u, "звонить некуда");
  // «По лидам» — те же задачи с клиентом, но не звонки: звонки уже стоят в «Перезвонить».
  const withLead = nextProps({ clients: { [key]: LEAD, [`staff:${sid(2)}`]: LEAD }, initialPile: "leads" });
  assert.deepEqual([...rowsOf(renderNext(withLead)).keys()], [`staff:${sid(2)}`]);
});

const CALLER = { leadId: null, name: "Дина Пробная", href: null, phone: "+996 700 12 46 65" };
test("клиент звонка без открытого лида: имя и номер видны, набрать и открыть карточку нечем; в «По лидам» его нет", () => {
  const key = `staff:${sid(31)}`;
  const html = renderNext(nextProps({ clients: { [key]: CALLER }, dial: DIAL }));
  assert.match(rowText(html, key), /^Дина Пробная \+996 700 12 46 65 пропущенный звонок, сегодня 09:20 Готово/u);
  assert.doesNotMatch(rowsOf(html).get(key), /Позвонить|\/profile/u);
  const other = `staff:${sid(2)}`;
  const leads = renderNext(nextProps({ clients: { [other]: CALLER }, initialPile: "leads" }));
  assert.deepEqual([[...rowsOf(leads).keys()], pilesOf(leads).leads], [[], "0"], "лида нет — это не задача по лиду");
  const { TaskSheetBody } = nextLoad(`${NEXT_DIR}/TaskSheetBody.tsx`);
  const data = staffSheetData({ task: CALLS[0], participants: [], day: DAY, nowIso: NOW.toISOString(), leadId: null, lead: { ...CALLER, mapped: true }, sourceHref: null, sourceUnavailable: false, outcomes: [] });
  const panel = renderToStaticMarkup(createElement(TaskSheetBody, { data, moveOpen: false, readOnly: false }));
  assert.match(words(panel), /Клиент: Дина Пробная \+996 700 12 46 65/u);
  assert.doesNotMatch(panel, /Позвонить|Открыть карточку лида|Все задачи по лиду/u);
});

test("«Начать обзвон» — только в своей стопке звонков: не в чужих, не у пустой и не в просмотре роли", () => {
  const can = (over) => renderNext(nextProps(over)).includes("Начать обзвон");
  assert.equal(can({}), true);
  assert.equal(can({ initialPile: "today" }), false);
  assert.equal(can({ board: boardOf({ view: "all" }) }), false, "«Вся команда» — чужие звонки");
  assert.equal(can({ board: boardOf({ staff: OPEN_STAFF }), initialPile: "calls" }), false, "звонить некому");
  assert.equal(can({ permissions: { ...PERMISSIONS, preview: true } }), false);
  assert.match(renderNext(nextProps({ board: boardOf({ staff: OPEN_STAFF }), initialPile: "calls" })), /Звонить некому: пропущенных и недозвонов нет\./u);
});

test("вкладки: в чужих задачах видно, чья она; автора задач по студентам список не знает и не обещает", () => {
  const team = renderNext(nextProps({ board: boardOf({ view: "all" }), initialPile: "overdue" }));
  assert.match(team, /<a[^>]*href="\/tasks\?view=all#overdue"[^>]*aria-current="page"[^>]*>Вся команда/, "стопка из прежнего адреса остаётся и на другой вкладке");
  assert.match(rowText(team, `staff:${sid(3)}`), /Проверить договор прошёл 3 дн Эрмек Т\./u);
  assert.equal(pilesOf(team).assigned, undefined, "«Поручили мне» — только у своих задач");
  const created = renderNext(nextProps({ board: boardOf({ view: "created", cases: [] }) }));
  assert.equal(pilesOf(created).cases, undefined);
  const curator = renderNext(nextProps({ board: boardOf({ staff: OPEN_STAFF }), access: { ...ACCESS, sales: false }, teamView: false }));
  assert.deepEqual(Object.keys(pilesOf(curator)), ["overdue", "today", "later", "cases", "assigned", "done"], "без продаж стопок звонков и лидов нет");
});

test("неполное чтение честно: «12+» вместо числа, «…» вместо нуля, фраза и ссылка «Показать больше задач»", () => {
  const partial = renderNext(nextProps({ board: boardOf({ cutOff: ["staff"] }) }));
  const piles = pilesOf(partial);
  assert.equal(piles.calls, "2+");
  assert.equal(piles.leads, "…", "ноль не доказан");
  assert.equal(piles.cases, "3", "задачи по студентам прочитаны целиком");
  assert.match(partial, /Показаны не все задачи\./u);
  assert.match(partial, /<a[^>]*href="\/tasks\?window=2"[^>]*>Показать больше задач/u);
  assert.match(renderNext(nextProps({ board: boardOf({ cutOff: ["staff"] }), initialPile: "leads" })), /В прочитанной части таких задач нет\./u);
  const widest = renderNext(nextProps({ board: boardOf({ cutOff: ["staff"] }), window: 4 }));
  assert.match(widest, /Показаны не все задачи\./u);
  assert.doesNotMatch(widest, /Показать больше задач/u, "дальше читать нечем — и ссылки нет");
  assert.doesNotMatch(renderNext(nextProps()), /Показаны не все задачи/u);
});

test("«Сделано»: закрытые задачи, когда закрыты, и «Вернуть»; открытые стопки — ссылки обратно", () => {
  const done = STAFF[5];
  const html = renderNext(nextProps({ board: boardOf({ finishedStaff: [done, staffTask(9, { title: "Отменённая", status: "cancelled" })], cases: [...CASES, caseRow(8, { title: "Выдать документы", student: "Дина Пробная", status: "done" })] }) }));
  assert.equal(titleOf(html), "Сделано");
  assert.match(rowText(html, `staff:${done.id}`), /Закрытая задача вчера Вернуть/u);
  assert.match(html, /aria-label="Вернуть: Закрытая задача"/u);
  assert.match(rowText(html, `staff:${sid(9)}`), /Отменённая отменена/u);
  assert.match(rowText(html, `case:${cid(8)}`), /Вернуть/u, "закрытую задачу по студенту тоже можно вернуть");
  assert.doesNotMatch(rowText(html, `case:${cid(8)}`), /Готово|Действия/u);
  const noCaseRight = renderNext(nextProps({ permissions: { ...PERMISSIONS, caseManage: false }, board: boardOf({ finishedStaff: [done], cases: [caseRow(8, { title: "Выдать документы", student: "Дина Пробная", status: "done" })] }) }));
  assert.doesNotMatch(rowText(noCaseRight, `case:${cid(8)}`), /Вернуть|Готово/u, "без права на задачи по студенту — нет");
  assert.equal(pileLink(html, "overdue"), "/tasks#overdue");
  assert.equal(pileLink(html, "done"), "/tasks?status=done");
  assert.match(renderNext(nextProps({ board: boardOf({ finishedStaff: [], cases: [] }) })), /Закрытых задач пока нет\./u);
});

test("поиск из адреса ищет по всем стопкам сразу: клиент, студент, название, исполнитель; ничего нет — предлагает закрытые", () => {
  const byClient = renderNext(nextProps({ initialQuery: "айдар" }));
  assert.equal(titleOf(byClient), "Найдено: 1");
  assert.deepEqual([...rowsOf(byClient).keys()], [`staff:${sid(31)}`]);
  assert.doesNotMatch(byClient, /aria-current="page"[^>]*><span[^>]*data-task-pile/u, "ни одна стопка не выглядит открытой");
  assert.deepEqual([...rowsOf(renderNext(nextProps({ initialQuery: "Тимур" }))).keys()], [`case:${cid(1)}`]);
  const none = renderNext(nextProps({ initialQuery: "небывалое" }));
  assert.match(none, /Ничего не нашлось\./u);
  assert.match(none, /<a[^>]*href="\/tasks\?status=done&amp;q=[^"]+"[^>]*>Искать в сделанных/u);
  // В «Сделано» прочитаны только последние закрытые: «ничего не нашлось» было бы неправдой.
  const finishedPart = renderNext(nextProps({ initialQuery: "небывалое", board: boardOf({ finishedStaff: [STAFF[5]], finishedComplete: false }) }));
  assert.match(finishedPart, /В прочитанной части таких задач нет\./u);
  assert.match(finishedPart, /Показаны не все задачи\./u);
  assert.doesNotMatch(finishedPart, /Ничего не нашлось/u);
});

test("клиентов удалось прочитать не у всех: число «По лидам» неполное, вместо «нет» — правда и «Обновить»; других стопок это не касается", () => {
  const broken = (over = {}) => renderNext(nextProps({ clientsRead: false, ...over }));
  assert.deepEqual([pilesOf(broken()).leads, pilesOf(broken()).calls], ["…", "2"]);
  assert.equal(pilesOf(broken({ clients: { [`staff:${sid(2)}`]: LEAD } })).leads, "1+");
  const leads = broken({ initialPile: "leads" });
  assert.match(leads, /В прочитанной части таких задач нет\./u);
  assert.match(leads, /Клиентов удалось прочитать не у всех задач\.<button[^>]*>Обновить</u);
  assert.match(broken({ initialQuery: "небывалое" }), /Клиентов удалось прочитать не у всех задач\./u, "по имени клиента могло не найтись");
  assert.doesNotMatch(broken({ initialPile: "today" }), /Клиентов удалось/u);
  assert.doesNotMatch(renderNext(nextProps({ initialPile: "leads" })), /Клиентов удалось/u);
});

test("длинная стопка не вырастает в простыню: первые двадцать строк и «Показать ещё» с остатком", () => {
  const many = Array.from({ length: 47 }, (_, index) => staffTask(200 + index, { title: `Дело ${index + 1}`, dueOn: "2026-09-24" }));
  const html = renderNext(nextProps({ board: boardOf({ staff: many, cases: [] }) }));
  assert.equal(rowsOf(html).size, 20);
  assert.equal(pilesOf(html).today, "47");
  assert.match(html, /<button[^>]*data-task-more=""[^>]*>Показать ещё 27<\/button>/u);
});

test("ссылка на задачу: под панелью открыта стопка, где эта задача лежит", () => {
  const sheet = (key) => ({ sheet: { key, kind: "staff", task: STAFF[1], extra: {} } });
  const { TasksNext } = loader({ ...browserStubs, ...ACTIONS, "src/components/staff/tasks/next/TaskSheetHost.tsx": { TaskSheetHost: () => null } })("src/components/staff/tasks/next/TasksNext.tsx");
  const under = (key) => titleOf(renderToStaticMarkup(createElement(TasksNext, nextProps(sheet(key)))));
  assert.equal(under(`staff:${sid(2)}`), "На сегодня");
  assert.equal(under(`staff:${sid(42)}`), "Позже");
  assert.equal(under(`staff:${sid(6)}`), "Перезвонить", "закрытой задачи среди открытых нет — ближайшее дело");
});

test("права: без права смотреть задачи — так и сказано; без права менять — ни «Готово», ни «Выбрать»; ошибка чтения остаётся на виду", () => {
  const none = renderNext(nextProps({ access: { staffTasks: false, caseTasks: false, sales: false }, teamView: false }));
  assert.match(none, /В вашей роли нет права на просмотр задач\./);
  assert.match(none, /Новую задачу можно создать кнопкой выше\./);
  assert.doesNotMatch(none, /data-task-pile|aria-label="Чьи задачи"/, "стопок и вкладок нет");
  const noCreate = renderNext(nextProps({ access: { staffTasks: false, caseTasks: false, sales: false }, teamView: false, canCreate: false }));
  assert.doesNotMatch(noCreate, /Новая задача<|Новую задачу можно/);
  const viewer = renderNext(nextProps({ permissions: { ...PERMISSIONS, admin: false, preview: true, staffComplete: false, staffEdit: false, caseManage: false, caseAssign: false } }));
  assert.equal(rowsOf(viewer).size, CALLS.length, "задачи видны");
  assert.doesNotMatch(viewer, /data-task-complete|data-testid="queue-bulk-pick"/u);
  const { TasksNextFailure } = loader(browserStubs)("src/components/staff/tasks/next/TasksNextFailure.tsx");
  const failure = renderToStaticMarkup(createElement(TasksNextFailure, { text: "Не удалось загрузить задачи и доступных сотрудников.", retryHref: "/tasks?view=all" }));
  assert.match(failure, /role="alert"[^>]*data-testid="queue-error"/);
  assert.match(failure, /text-danger[^>]*>Не удалось загрузить задачи/);
  assert.match(failure, /<a[^>]*href="\/tasks\?view=all"[^>]*>Повторить/);
});

test("выбор для массовых действий: «все на странице» и выбор считают только строки, которые таблица показывает; «Выбрать» остаётся, пока есть что выбирать", () => {
  const { useTaskBulk } = loader(browserStubs)("src/components/staff/tasks/next/useTaskBulk.ts");
  const tasks = queueFor("view=all").queue.rows;
  const probe = (visible) => {
    let seen;
    renderToStaticMarkup(createElement(function Probe() { seen = useTaskBulk(tasks, visible, {}, PERMISSIONS, true, NOW); return null; }));
    return { keys: seen.keys, selectable: [...seen.selectable.keys()], any: seen.any };
  };
  const all = probe(tasks.map((task) => task.key));
  assert.ok(all.keys.length >= 5 && all.keys.length === all.selectable.length, "все видимые выбираемые строки");
  const two = probe(all.keys.slice(0, 2));
  assert.deepEqual(two.keys, all.keys.slice(0, 2), "поиск или страница показали две строки — «все на странице» это две");
  assert.deepEqual(two.selectable, all.selectable, "выбираемые вообще остаются: кнопка «Выбрать» не пропадает");
  const none = probe([]);
  assert.deepEqual(none.keys, []);
  assert.equal(none.any, true);
});

test("клавиши очереди и фокус работают с видимой копией строки: скрытая (display: none) не считается", () => {
  assert.equal(isRendered({ getClientRects: () => [] }), false);
  assert.equal(isRendered({ getClientRects: () => [{}] }), true);
  const keyboard = read("src/components/staff/queue/useQueueKeyboard.ts");
  assert.match(keyboard, /\.filter\(isRendered\)/, "j/k идут только по видимым ссылкам");
});

test("после «Отменить» фокус ждёт, пока задача вернётся в список: встаёт на кнопку видимой копии и не отбирается у того, кто ушёл дальше", async () => {
  const task = { key: `staff:${sid(1)}`, id: sid(1), title: "Согласовать договор" };
  const entry = { task, version: "4", previousStatus: "open", expired: false, completedAt: 1 };
  const [body, field] = [{}, {}];
  const page = { body, activeElement: body, copies: [], querySelectorAll() { return this.copies; } };
  const copy = (visible) => ({ focused: 0, getClientRects: () => (visible ? [{}] : []), focus() { this.focused += 1; } });
  const saved = { document: globalThis.document, CSS: globalThis.CSS };
  Object.assign(globalThis, { document: page, CSS: { escape: (value) => value } });
  try {
    const undo = async (frame) => {
      frame({ [task.key]: entry }, async () => null)[0].onUndo();
      await new Promise((done) => setImmediate(done));
      frame({}, null);
    };
    const frame = hookFrames("src/components/staff/tasks/useRecentCompletions.ts", "useUndoToasts");
    await undo(frame);
    const [hidden, visible] = page.copies = [copy(false), copy(true)];
    frame({}, null);
    assert.deepEqual([hidden.focused, visible.focused], [0, 1], "строка вернулась — фокус на её видимой кнопке");
    frame({}, null);
    assert.equal(visible.focused, 1, "и только один раз");

    page.copies = [];
    const other = hookFrames("src/components/staff/tasks/useRecentCompletions.ts", "useUndoToasts");
    await undo(other);
    page.activeElement = field;
    page.copies = [copy(true)];
    other({}, null);
    assert.equal(page.copies[0].focused, 0, "человек уже пишет в поле — фокус остаётся там");
  } finally { Object.assign(globalThis, saved); }
});

test("«Задачи по лиду» и «Задача из сообщения»: те же данные, что у прежних блоков; кнопка «Новая задача по лиду» — только если диалог может открыться", () => {
  const lead = { leadId: "ffffffff-7777-4777-8777-000000000001", clientDisplayName: "Айдар Условный", nextActionText: null, nextActionDueDate: "2026-09-28", canOpenPipeline: true };
  const leadTasks = { rows: [{ id: sid(21), title: "Перезвонить клиенту", status: "open" }, { id: sid(22), title: "Перезвонить клиенту: недозвон", status: "blocked" }], truncated: true };
  const html = renderNext(nextProps({ sourceLead: lead, leadTasks }));
  assert.match(html, /<h2[^>]*>Айдар Условный<\/h2>/);
  assert.match(html, /Следующее действие воронки[\s\S]*Не назначено/);
  assert.match(html, /2026-09-28/);
  assert.match(html, /href="\/pipeline\?q=%D0%90%D0%B9%D0%B4%D0%B0%D1%80[^"]*"[^>]*>Открыть в воронке/);
  assert.match(html, /<h2[^>]*>Связанные рабочие задачи<\/h2>/);
  assert.match(html, /href="\/tasks\?task=bbbbbbbb-5555-4555-8555-000000000021"/);
  assert.match(html, /Показаны последние 50\./);
  assert.match(html, /href="\/tasks"[^>]*>Все мои задачи/);
  assert.match(html, />Новая задача по лиду<\/button>/);
  assert.doesNotMatch(html, /data-task-pile|data-queue-row/, "на странице лида списка нет");
  const unknown = renderNext(nextProps({ sourceLead: { ...lead, clientDisplayName: "Имя клиента не указано", canOpenPipeline: false }, leadTasks: { rows: [], truncated: false } }));
  assert.match(unknown, /Связанных задач нет\./);
  assert.doesNotMatch(unknown, /Открыть в воронке/);
  const closedComposer = renderNext(nextProps({ sourceLead: lead, leadTasks, composer: { ...composer, staffAllowed: false, caseAllowed: false } }));
  assert.doesNotMatch(closedComposer, /Новая задача по лиду/, "диалог молчит без права — и кнопки нет");
  const preview = renderNext(nextProps({ sourceLead: lead, leadTasks, composer: { ...composer, actor: actorOf({ presentationRole: "sales" }) } }));
  assert.doesNotMatch(preview, /Новая задача по лиду/, "в просмотре роли создавать нельзя");

  const message = renderNext(nextProps({ sourceMessage: { id: "11111111-2222-4222-8222-000000000001", channelKey: "sales", authorName: "Эрмек Токтосунов", body: "Нужно собрать копии аттестата." } }));
  assert.match(message, /<h2[^>]*>Задача из сообщения · Эрмек Токтосунов<\/h2>/);
  assert.match(message, /Нужно собрать копии аттестата\./);
  assert.match(message, /href="\/team-chat\?channel=sales&amp;message=11111111-2222-4222-8222-000000000001"[^>]*>Вернуться к сообщению/);
  assert.ok(!message.includes("Доступ к каналу не меняется"), "пояснение — за «?»");
});

/* ---------------------------------------------------------------- обзвон */

const callRow = (n, version = "3") => ({ key: `staff:${sid(n)}`, id: sid(n), title: `Звонок ${n}`, version });
const finished = (task, over = {}) => ({ task, version: "4", previousStatus: "open", expired: false, ...over });

test("обзвон: клиенты по одному, счёт идёт от начала; «Готово», «На завтра» и «Пропустить» ведут к следующему, итог их называет", () => {
  const calls = [callRow(1), callRow(2), callRow(3)];
  const frame = hookFrames(`${NEXT_DIR}/useCallRun.ts`, "useCallRun");
  const props = { calls, open: calls, recent: {}, undo: async () => null };
  let run = frame(props);
  assert.deepEqual([run.total, run.position, run.task.key], [3, 0, calls[0].key]);
  run.next(calls[0].key, "done");
  // Страница обновилась: завершённой нет, у второй сменилась версия, порядок другой — обзвон идёт по своему списку со свежими строками.
  const open = [callRow(3), callRow(2, "9")];
  run = frame({ ...props, calls: open, open });
  assert.deepEqual([run.total, run.position, run.task], [3, 1, open[1]]);
  run.next(calls[1].key, "moved");
  run = frame({ ...props, open });
  run.next(run.task.key, "skipped");
  run = frame({ ...props, open });
  assert.equal(run.task, null);
  assert.equal(run.position, 3, "полоса дошла до конца");
  assert.deepEqual(["done", "moved", "skipped"].map(run.count), [1, 1, 1]);
});

test("обзвон пропускает клиента, чью задачу закрыли без нас", () => {
  const calls = [callRow(1), callRow(2), callRow(3)];
  const frame = hookFrames(`${NEXT_DIR}/useCallRun.ts`, "useCallRun");
  const run = frame({ calls, open: [calls[2]], recent: {}, undo: async () => null });
  assert.deepEqual([run.position, run.task.key], [2, calls[2].key]);
  assert.equal(frame({ calls, open: [], recent: {}, undo: async () => null }).task, null);
});

test("обзвон: «Отменить» возвращает к клиенту; отказ сервера остаётся словами и никуда не ведёт; после срока отмены кнопки нет", async () => {
  const calls = [callRow(1), callRow(2)];
  const frame = hookFrames(`${NEXT_DIR}/useCallRun.ts`, "useCallRun");
  const recent = { [calls[0].key]: finished(calls[0]) };
  let answer = "Задачу уже изменили.";
  const undo = async () => answer;
  let run = frame({ calls, open: calls, recent: {}, undo });
  assert.equal(run.last, null, "отменять ещё нечего");
  run.next(calls[0].key, "done");
  run = frame({ calls, open: calls, recent, undo });
  assert.equal(run.task.key, calls[1].key);
  assert.deepEqual([run.last.task, run.last.pending, run.last.error], [calls[0], false, null]);
  run.last.onUndo();
  assert.equal(frame({ calls, open: calls, recent, undo }).last.pending, true, "повторно не нажать");
  await new Promise((done) => setImmediate(done));
  run = frame({ calls, open: calls, recent, undo });
  assert.deepEqual([run.last.error, run.last.pending, run.task.key], [answer, false, calls[1].key]);
  answer = null;
  run.last.onUndo();
  await new Promise((done) => setImmediate(done));
  run = frame({ calls, open: calls, recent: {}, undo });
  assert.deepEqual([run.task.key, run.count("done"), run.last], [calls[0].key, 0, null], "снова первый клиент");
  run.next(calls[0].key, "done");
  assert.equal(frame({ calls, open: calls, recent: { [calls[0].key]: finished(calls[0], { expired: true }) }, undo }).last, null);
});

/* ---------------------------------------------------------------- панель задачи */

test("панель: клиент с «Позвонить», описание, результаты и ссылки; чего не удалось прочитать — сказано словами", () => {
  const { TaskSheetBody } = nextLoad(`${NEXT_DIR}/TaskSheetBody.tsx`);
  const participants = [{ membershipId: ME, displayName: NAMES[ME], role: "admissions" }];
  const data = (over = {}) => staffSheetData({ task: CALLS[0], participants, day: DAY, nowIso: NOW.toISOString(), leadId: LEAD.leadId, lead: { ...LEAD, mapped: true }, sourceHref: null, sourceUnavailable: false, outcomes: [], ...over });
  const body = (sheet, over = {}) => renderToStaticMarkup(createElement(TaskSheetBody, { data: sheet, moveOpen: false, readOnly: false, ...over }));
  const open = body(data());
  assert.match(words(open), /Клиент: Айдар Условный/u);
  assert.match(open, /Позвонить/u);
  assert.match(open, /aria-label="Пояснение: Позвонить"/u, "почему сначала звонит свой телефон — за «?»");
  assert.match(open, /<a[^>]*href="\/profile\?id=ffffffff[^"]*"[^>]*>Открыть карточку лида/u);
  assert.match(open, /<a[^>]*href="\/tasks\?lead=ffffffff[^"]*"[^>]*>Все задачи по лиду/u);
  assert.ok(words(open).includes(MISSED), "описание целиком");
  const closedDial = body(data({ lead: { ...LEAD, mapped: null } }));
  assert.match(words(closedDial), /Клиент: Айдар Условный/u, "набор закрыт — клиент всё равно назван");
  assert.doesNotMatch(closedDial, />Позвонить</u);
  assert.match(body(data({ outcomes: null })), /Не удалось загрузить связь с лидом и результаты\. Обновите страницу\./u);
  assert.match(body(data({ outcomes: [{ requestId: "r", note: "Дозвонились", author: "Эрмек", createdAt: "2026-09-22T09:15:00.000Z" }] })), /Дозвонились/u);
  assert.match(body(data({ task: STAFF[0], leadId: null, lead: null, sourceUnavailable: true })), /Обсуждение недоступно\./u);
  const agent = body(data({ task: UNUSUAL[6], leadId: null, lead: null }));
  assert.match(words(agent), /Кто поставил ИИ-агент «Закрыватель»/u);
  assert.doesNotMatch(body(data(), { readOnly: true }), /<form|Позвонить/u, "в просмотре роли команд нет");
});

/* ---------------------------------------------------------------- страница целиком */

/** `/tasks` настоящим файлом: подменены сессия, чтения и действия. `seen` — что страница у них попросила и что отдала панели. */
function page(who, params = {}, { workspace = {}, overrides = {} } = {}) {
  const seen = { guards: [], reads: [], named: null, panel: null };
  const value = {
    canReadStaffTasks: true, canReadCaseTasks: true, canReadCases: true, assignees: [{ membershipId: ME, displayName: NAMES[ME], role: "admissions" }],
    caseAssignees: [], selectedTask: null, selectedCase: null,
    queue: { staff: [...CALLS, ...OPEN_STAFF], cases: CASES, cutOff: [], finishedStaff: params.status === "done" ? [STAFF[5]] : null, finishedComplete: true }, ...workspace,
  };
  const stubs = {
    ...browserStubs, ...ACTIONS,
    "src/lib/platform-guards.ts": { requireV3PageActor: async (route) => { seen.guards.push(route); return who; } },
    "src/lib/v3/staff-task-source.ts": { taskQueueAccess: () => ({ teamView: true }), readStaffTaskWorkspace: async (_actor, options) => { seen.reads.push(options); return value; } },
    "src/lib/v3/calendar-source.ts": { readCalendarTaskTarget: async () => { throw new Error("not used"); } },
    "src/lib/server/platform-team-chat-repository.ts": { readTeamChatPage: async () => { throw new Error("not used"); }, TeamChatReadError: class extends Error {} },
    "src/lib/server/platform-staff-task-repository.ts": {
      readStaffTaskContext: async () => ({ leadId: LEAD.leadId, outcomes: [{ requestId: "r1", note: "Готов черновик", author: "Эрмек", createdAt: "2026-09-22T09:15:00.000Z" }] }),
      readStaffTaskLeadContext: async (_actor, leadId) => ({ leadId, workflowVersion: "1", clientDisplayName: "Айдар Условный", clientPhone: null, nextActionText: null, nextActionDueDate: null, canOpenPipeline: true }),
      readLeadTaskLinks: async () => ({ rows: [{ id: sid(31), title: "Перезвонить клиенту", status: "open" }], truncated: false }), readStaffTaskChatSource: async () => null,
    },
    "src/lib/v3/telephony-dial-source.ts": { readDialOptions: async () => DIAL },
    "src/lib/v3/telephony-task-leads-source.ts": { readLeadRef: async () => LEAD, readQueueTaskLeads: async (_actor, tasks) => { seen.named = tasks.map((task) => task.key); return { clients: { [`staff:${sid(31)}`]: LEAD }, complete: true }; } },
    "src/components/staff/tasks/next/TaskSheetHost.tsx": { TaskSheetHost: (props) => { seen.panel = props; return null; } }, ...overrides,
  };
  const element = () => loader(stubs)("src/app/(staff)/tasks/page.tsx").default({ searchParams: Promise.resolve(params) });
  // Вид подгружается лениво (`TasksNextLazy`): рисуем, пока разметка не устоится.
  return { seen, element, run: async () => renderSettled(await element()) };
}
/** Страница сама берёт «сейчас»: часы стоят на полудне 24.09.2026 по Бишкеку. */
const stopClock = (t) => t.mock.timers.enable({ apis: ["Date"], now: NOW });

const ADMIN = actorOf();
const STAFF_ACTOR = actorOf({ systemRole: "staff", permissionKeys: ["staff.task.read", "staff.task.create"] });
const PREVIEW_ACTOR = actorOf({ presentationRole: "sales" });

test("страница: любой роли — стопки; клиентов называет база; свойства проходят границу сервер → клиент", async (t) => {
  stopClock(t);
  for (const [label, who] of [["администратор", ADMIN], ["сотрудник", STAFF_ACTOR], ["просмотр роли", PREVIEW_ACTOR]]) {
    const { run, seen } = page(who);
    const html = await run();
    assert.equal(titleOf(html), "Перезвонить", label);
    assert.match(rowText(html, `staff:${sid(31)}`), /^Айдар Условный \+996 700 12 46 64 пропущенный звонок, сегодня 09:20/u, label);
    assert.deepEqual(seen.guards, ["/tasks"], label);
    assert.deepEqual(seen.reads, [{ view: "mine", list: true, finished: false, today: DAY, window: 1, taskId: null, selectedCaseId: null }], `${label}: одно чтение`);
    assert.ok(seen.named.includes(`staff:${sid(5)}`), "о клиенте спрашивают у каждой задачи, а не только у звонков");
  }
  assertFlightProps((await page(ADMIN).element()).props, "TasksNextLazy");
  assertFlightProps((await page(ADMIN, { task: sid(2) }, { workspace: { selectedTask: STAFF[1] } }).element()).props, "TasksNextLazy с панелью");
});

test("страница: лида назвала запись звонка — клиент и карточка в панели есть, «Все задачи по лиду» нет: этой задачи в том списке не будет", async (t) => {
  stopClock(t);
  const extra = async (leadLinked) => {
    const readers = { readStaffTaskContext: async () => ({ leadId: LEAD.leadId, leadLinked, client: null, outcomes: [] }), readStaffTaskChatSource: async () => null };
    const element = await page(ADMIN, { task: sid(31) }, { workspace: { selectedTask: CALLS[0] }, overrides: { "src/lib/server/platform-staff-task-repository.ts": readers } }).element();
    return element.props.sheet.extra;
  };
  const [linked, called] = [await extra(true), await extra(false)];
  assert.deepEqual([linked.lead.leadId, linked.leadHref], [LEAD.leadId, `/tasks?lead=${LEAD.leadId}`]);
  assert.deepEqual([called.lead.leadId, called.leadHref], [LEAD.leadId, null]);
});

test("страница: задачу ставит тот, у кого есть право, — рабочую и по студенту порознь; без права и в просмотре роли кнопки нет", async (t) => {
  stopClock(t);
  const who = (...permissionKeys) => actorOf({ systemRole: "staff", permissionKeys });
  const rights = async (actor, params, workspace) => {
    const { canCreate, composer: { staffAllowed, caseAllowed } } = (await page(actor, params, { workspace }).element()).props;
    return { canCreate, staffAllowed, caseAllowed };
  };
  const none = { canCreate: false, staffAllowed: false, caseAllowed: false };
  assert.deepEqual(await rights(ADMIN), { canCreate: true, staffAllowed: true, caseAllowed: true });
  assert.deepEqual(await rights(who("staff.task.read", "staff.task.create")), { canCreate: true, staffAllowed: true, caseAllowed: false });
  assert.deepEqual(await rights(who("task.read", "task.create")), { canCreate: true, staffAllowed: false, caseAllowed: true });
  assert.deepEqual(await rights(who("task.read", "task.create"), {}, { canReadCases: false }), none, "дел не видит — и задачу по студенту не поставит");
  assert.deepEqual(await rights(who("staff.task.read", "task.read")), none);
  assert.deepEqual(await rights(PREVIEW_ACTOR), none, "просмотр роли ничего не создаёт");
  for (const [actor, shown] of [[ADMIN, true], [who("staff.task.read", "staff.task.create"), true], [who("staff.task.read"), false], [PREVIEW_ACTOR, false]]) {
    assert.equal(/Новая задача</u.test(await page(actor).run()), shown);
  }
});

test("страница: прежние адреса открывают ту стопку, где эти задачи лежат теперь, и просят у чтения то, что нужно", async (t) => {
  stopClock(t);
  const open = async (params) => { const { run, seen } = page(ADMIN, params); const html = await run(); return { title: titleOf(html), options: seen.reads[0], html }; };
  assert.equal((await open({ due: "overdue" })).title, "Просрочено");
  assert.equal((await open({ due: "today" })).title, "На сегодня");
  assert.equal((await open({ due: "week" })).title, "Позже");
  assert.equal((await open({ status: "overdue" })).title, "Просрочено");
  assert.equal((await open({ type: "case" })).title, "По студентам");
  assert.equal((await open({ q: "Санжар" })).title, "Найдено: 1");
  const done = await open({ view: "all", status: "done", window: "2" });
  assert.equal(done.title, "Сделано");
  assert.deepEqual(done.options, { view: "all", list: true, finished: true, today: DAY, window: 2, taskId: null, selectedCaseId: null });
  assert.match(rowText(done.html, `staff:${sid(6)}`), /Вернуть/u);
  const byLead = await open({ lead: LEAD.leadId, create: "staff" });
  assert.equal(byLead.options.list, false, "на странице лида общего списка нет — и он не читается");
  assert.match(byLead.html, /<h2[^>]*>Айдар Условный<\/h2>/u);
});

test("страница: панель задачи открывается по ссылке, а закрытие возвращает на тот же вид", async (t) => {
  stopClock(t);
  const opened = async (params, workspace) => { const { run, seen } = page(ADMIN, params, { workspace }); const html = await run(); return { panel: seen.panel, options: seen.reads[0], html }; };
  const plain = await opened({ task: sid(31) }, { selectedTask: CALLS[0] });
  assert.equal(plain.options.taskId, sid(31));
  assert.equal(plain.panel.sheet.key, `staff:${sid(31)}`);
  assert.deepEqual(plain.panel.sheet.extra.lead, { ...LEAD, mapped: true });
  assert.equal(plain.panel.sheet.extra.outcomes[0].note, "Готов черновик");
  assert.equal(plain.panel.closeHref, "/tasks");
  assert.equal(plain.panel.moveOpen, false);
  assert.match(plain.html, new RegExp(`href="/tasks\\?task=${sid(31)}"`, "u"), "строка ведёт на панель");
  const team = await opened({ view: "all", status: "done", window: "2", task: sid(6), move: "1" }, { selectedTask: STAFF[5] });
  assert.equal(team.panel.closeHref, "/tasks?view=all&status=done&window=2");
  assert.equal(team.panel.moveOpen, true);
  assert.equal((await opened({}, {})).panel.sheet, null);
});

test("страница: ошибка чтения называется и предлагает повторить; связь с лидом не прочитана — панель всё равно открыта", async (t) => {
  stopClock(t);
  const broken = page(ADMIN, { view: "all" }, { overrides: { "src/lib/v3/staff-task-source.ts": { taskQueueAccess: () => ({ teamView: true }), readStaffTaskWorkspace: async () => { throw new Error("db"); } } } });
  const html = await broken.run();
  assert.match(html, /data-testid="queue-error"/);
  assert.match(html, /Не удалось загрузить задачи и доступных сотрудников\./);
  assert.match(html, /href="\/tasks\?view=all"[^>]*>Повторить/);
  const twice = page(ADMIN, {}, { workspace: { queue: { staff: [STAFF[0], STAFF[0]], cases: [], cutOff: [], finishedStaff: null, finishedComplete: true } } });
  assert.match(await twice.run(), /Список задач прочитан с расхождением\. Повторите загрузку\./u);
  const { run, seen } = page(ADMIN, { task: sid(31) }, { workspace: { selectedTask: CALLS[0] }, overrides: { "src/lib/server/platform-staff-task-repository.ts": {
    readStaffTaskContext: async () => { throw new Error("db"); }, readStaffTaskLeadContext: async () => null, readLeadTaskLinks: async () => null, readStaffTaskChatSource: async () => null } } });
  await run();
  assert.equal(seen.panel.sheet.extra.outcomesUnavailable, true);
});

/* ---------------------------------------------------------------- находки проверки 30.12.2026 */

test("ссылка на чужую или удалённую задачу: список на месте, над ним «Задача не найдена или недоступна», панели нет", async (t) => {
  stopClock(t);
  const said = /Задача не найдена или недоступна\./u;
  assert.doesNotMatch(await page(ADMIN).run(), said);
  const staff = page(ADMIN, { task: sid(77) }, { workspace: { selectedTask: null, assignees: [] } });
  const html = await staff.run();
  assert.match(html, said);
  assert.equal(titleOf(html), "Перезвонить");
  assert.equal(staff.seen.panel.sheet, null);
  assert.equal((await staff.element()).props.composer.participants, null, "исполнителей «Новая задача» прочитает сама");
  const forCase = page(ADMIN, { task: cid(77), kind: "case", case: CASES[0].studentCaseId },
    { overrides: { "src/lib/v3/calendar-source.ts": { readCalendarTaskTarget: async () => { throw new Error("foreign"); } } } });
  const caseHtml = await forCase.run();
  assert.match(caseHtml, said);
  assert.equal(titleOf(caseHtml), "Перезвонить");
  assert.equal(forCase.seen.panel.sheet, null);
  assert.equal(forCase.seen.reads[0].selectedCaseId, null, "чужое дело список не читает");
});

/** Цель ссылки на задачу по студенту, как её отдаёт чтение календаря. */
const caseTarget = (state) => {
  const row = CASES[0];
  return { task: { kind: "case", key: `case:${row.caseTaskId}`, id: row.caseTaskId, studentCaseId: row.studentCaseId, taskType: "follow_up", title: row.title, details: null,
    dueOn: row.dueOn, dueAt: null, day: row.dueOn, minutes: null, overdue: false, state, cancelReason: null, person: row.studentDisplayName, priority: "normal",
    studentVisible: false, assigneeMembershipId: ME, assigneeDisplayName: NAMES[ME], caseState: "active", version: row.version },
    assignees: [], capabilities: { taskId: row.caseTaskId, studentCaseId: row.studentCaseId, canAssign: true, canChangeVisibility: false, canReadCase: true } };
};

test("выполненная задача по студенту: в панели виден результат и есть «Вернуть», переносить нечего", async (t) => {
  stopClock(t);
  const row = CASES[0];
  const asked = [];
  const open = async (state, read) => {
    const { run, seen } = page(ADMIN, { task: row.caseTaskId, kind: "case", case: row.studentCaseId }, { workspace: { selectedCase: null }, overrides: {
      "src/lib/v3/calendar-source.ts": { readCalendarTaskTarget: async () => caseTarget(state) },
      "src/lib/v3/case-task-result-source.ts": { readCaseTaskResult: async (...args) => { asked.push(args.slice(1)); return read(); } },
    } });
    await run();
    return seen.panel.sheet;
  };
  const { TaskSheetBody } = nextLoad(`${NEXT_DIR}/TaskSheetBody.tsx`);
  const body = (sheet, over = {}) => renderToStaticMarkup(createElement(TaskSheetBody, { data: sheet, moveOpen: false, readOnly: false, ...over }));

  const done = body(await open("done", async () => ({ note: "Паспорт переведён и загружен", author: "Эрмек Токтосунов", completedAt: "2026-09-22T09:15:00.000Z" })));
  assert.deepEqual(asked, [[row.studentCaseId, row.caseTaskId]]);
  assert.match(words(done), /Результат Паспорт переведён и загружен Эрмек Токтосунов/u);
  assert.match(done, />Вернуть</u);
  assert.doesNotMatch(done, /Перенести или передать|>Готово</u);
  const failed = body(await open("done", async () => { throw new Error("db"); }));
  assert.match(words(failed), /Не удалось загрузить результат\. Обновите страницу\./u);
  const silent = body(await open("done", async () => null));
  assert.doesNotMatch(silent, />Результат</u);
  const running = body(await open("open", async () => { throw new Error("открытую не спрашивают"); }));
  assert.equal(asked.length, 3);
  assert.doesNotMatch(running, />Вернуть</u);
  assert.match(running, /Перенести или передать/u);
  assert.doesNotMatch(body(await open("done", async () => null), { readOnly: true }), />Вернуть</u, "в просмотре роли команд нет");
});

test("результат задачи: спрашиваем базу о своей паре дело — задача; лишние ключи не мешают, чужой формы нет", async () => {
  const source = loader({ "src/lib/supabase/server.ts": { createSupabaseServerClient: async () => assert.fail("клиент передан") } })("src/lib/v3/case-task-result-source.ts");
  const calls = [];
  const client = (data, error = null) => ({ schema: (schema) => ({ rpc: async (name, args, options) => { calls.push([schema, name, args, options]); return { data, error }; } }) });
  const actor = actorOf();
  const read = (data, error) => source.readCaseTaskResult(actor, cid(1), cid(2), client(data, error));
  assert.deepEqual(await read({ result: "Готово: анкета у студента", completed_by: "Эрмек Токтосунов", completed_at: "2026-09-22T15:15:00+06:00", extra: 1 }),
    { note: "Готово: анкета у студента", author: "Эрмек Токтосунов", completedAt: "2026-09-22T09:15:00.000Z" });
  assert.deepEqual(calls[0], ["platform", "staff_case_task_result_v1", { p_organization_id: ORG, p_student_case_id: cid(1), p_case_task_id: cid(2) }, { get: true }]);
  assert.equal(await read(null), null);
  assert.equal(await read({ result: null, completed_by: "Эрмек", completed_at: "2026-09-22T09:15:00.000Z" }), null);
  await assert.rejects(() => read("нечто"));
  await assert.rejects(() => read(null, { code: "42501" }));
  // Приложение выложено раньше миграции: функции ещё нет — это не сбой чтения.
  assert.equal(await read(null, { code: "PGRST202" }), "unsupported");
  assert.equal(await read(null, { code: "42883" }), "unsupported");
});

test("прежняя база (до миграции 514): задача по студенту выглядит как раньше — без «Вернуть», результата и ошибки", async (t) => {
  stopClock(t);
  const row = CASES[0];
  const unsupported = { "src/lib/v3/case-task-result-source.ts": { readCaseTaskResult: async () => "unsupported" } };
  const panel = page(ADMIN, { task: row.caseTaskId, kind: "case", case: row.studentCaseId }, { workspace: { selectedCase: null }, overrides: {
    "src/lib/v3/calendar-source.ts": { readCalendarTaskTarget: async () => caseTarget("done") }, ...unsupported } });
  await panel.run();
  const { TaskSheetBody } = nextLoad(`${NEXT_DIR}/TaskSheetBody.tsx`);
  const body = renderToStaticMarkup(createElement(TaskSheetBody, { data: panel.seen.panel.sheet, moveOpen: false, readOnly: false }));
  assert.doesNotMatch(body, />Вернуть<|>Результат<|Не удалось загрузить результат/u);

  const finished = { staff: OPEN_STAFF, cases: [caseRow(8, { title: "Выдать документы", student: "Дина Пробная", status: "done" })], cutOff: [], finishedStaff: [STAFF[5]], finishedComplete: true };
  const list = async (read) => page(ADMIN, { status: "done" }, { workspace: { queue: finished }, overrides: { "src/lib/v3/case-task-result-source.ts": { readCaseTaskResult: read } } }).run();
  const before = await list(async () => "unsupported");
  assert.doesNotMatch(rowText(before, `case:${cid(8)}`), /Вернуть/u);
  assert.match(rowText(before, `staff:${STAFF[5].id}`), /Вернуть/u, "рабочую задачу прежняя база возвращает");
  for (const read of [async () => null, async () => { throw new Error("результат недоступен этому сотруднику"); }]) {
    assert.match(rowText(await list(read), `case:${cid(8)}`), /Вернуть/u);
  }
});

test("«История» дела: у события о завершении задачи по студенту — её результат, если база его отдаёт", async () => {
  const load = loader({ ...browserStubs, "src/lib/supabase/server.ts": { createSupabaseServerClient: async () => assert.fail("клиент передан") } });
  const { readCaseHistoryResults } = load("src/lib/v3/case-task-result-source.ts");
  const asked = [];
  const client = (error) => ({ schema: () => ({ rpc: async (_name, args) => {
    asked.push(args.p_case_task_id);
    if (error || args.p_case_task_id !== cid(1)) return { data: null, error: error ?? { code: "42501" } };
    return { data: { result: "Паспорт загружен", completed_by: "Эрмек", completed_at: "2026-09-22T15:15:00.000001+06:00",
      earlier: [{ result: "Анкета отправлена", completed_by: "Эрмек", completed_at: "2026-09-21T15:00:00+06:00" }] }, error: null };
  } }) });
  const event = (n, fields = {}) => ({ id: `e${n}`, transition: "task.change", targetKind: "task", targetId: cid(1), changedFields: ["status"],
    occurredAt: "2026-09-22T09:15:00.000001+00:00", href: null, ...fields });
  const events = [event(1), event(2, { occurredAt: "2026-09-21T09:00:00+00:00" }), event(3, { changedFields: ["due_on"] }),
    event(4, { transition: "task.create" }), event(5, { targetId: cid(2) })];
  const results = await readCaseHistoryResults(ADMIN, "case", events, client());
  assert.deepEqual([...results].map(([id, one]) => [id, one.note]).sort(), [["e1", "Паспорт загружен"], ["e2", "Анкета отправлена"]],
    "каждое завершение подписывает своё событие — и прежнее, до «Вернуть»");
  assert.deepEqual(asked.sort(), [cid(1), cid(2)], "по одному чтению на задачу");
  assert.equal((await readCaseHistoryResults(ADMIN, "case", events, client({ code: "PGRST202" }))).size, 0);
  asked.length = 0;
  assert.equal((await readCaseHistoryResults(actorOf({ systemRole: "staff" }), "case", events, client())).size, 0);
  assert.deepEqual(asked, [], "без права на задачи по студенту базу не спрашиваем");

  const { caseHistory } = load("src/components/staff/profile/case-history-view.ts");
  const history = caseHistory({ notes: { rows: [], more: false }, journal: { kind: "ready", next: null, events: events.slice(0, 2), results },
    cursors: { notes: null, activity: null }, chat: { kind: "forbidden" }, links: { overview: "/profile", route: null, money: null, documents: null, messages: "/inbox" }, applications: [] });
  assert.deepEqual(history.items.map((item) => item.result), ["Паспорт загружен", "Анкета отправлена"]);
  const { CaseHistoryNext } = load("src/components/staff/profile/next/tabs/CaseHistoryNext.tsx");
  const html = renderToStaticMarkup(createElement(CaseHistoryNext, { profile: { handoff: null, source: null, arrived: null }, history, composer: null, today: DAY, olderHref: null, latestHref: null }));
  assert.equal(words(html).match(/Результат: Паспорт загружен/gu)?.length, 1);
});

/** Кадры окна «Отменить задачу?» с ручными хуками и записывающими командами. */
function cancelFrames(task, { canComplete = true, answer = "saved" } = {}) {
  const slots = [];
  const sent = [];
  const said = [];
  let index = 0;
  let closed = 0;
  const useState = (initial) => {
    const slot = index++;
    if (!(slot in slots)) slots[slot] = typeof initial === "function" ? initial() : initial;
    return [slots[slot], (next) => { slots[slot] = typeof next === "function" ? next(slots[slot]) : next; }];
  };
  const react = { ...require("react"), useState, useRef: (initial) => useState(() => ({ current: initial }))[0], useId: () => "cancel" };
  const action = (kind) => async (_state, form) => { sent.push({ kind, ...Object.fromEntries(form.entries()) }); return { status: answer }; };
  const { TaskCancelDialog } = loader({ ...browserStubs, react,
    "src/lib/platform-staff-task-actions.ts": { mutateStaffTaskAction: action("staff") },
    "src/lib/platform-admissions-task-actions.ts": { changePlatformAdmissionsTaskAction: action("case") },
    "src/components/staff/tasks/next/TaskTableContext.tsx": { useTaskTable: () => ({ announce: (text) => said.push(text) }) },
  })(`${NEXT_DIR}/TaskCancelDialog.tsx`);
  const walk = (node, found = []) => {
    if (Array.isArray(node)) node.forEach((child) => walk(child, found));
    else if (node?.props) { found.push(node); walk(node.props.children, found); }
    return found;
  };
  const frame = () => {
    index = 0;
    const tree = walk(TaskCancelDialog({ task, canComplete, open: true, onClose: () => { closed += 1; }, returnFocus: { current: null } }));
    return {
      submit: () => tree.find((node) => node.type === "form").props.onSubmit({ preventDefault() {} }),
      reason: tree.find((node) => node.props.id === "cancel" && node.props.onChange),
      alert: tree.find((node) => node.props.role === "alert")?.props.children ?? null,
      note: [tree.find((node) => node.type === "span" && [node.props.children].flat()[0]?.startsWith?.("Задача уйдёт"))?.props.children].flat().filter(Boolean).join(""),
    };
  };
  return { frame, sent, said, closed: () => closed };
}

test("«Отменить задачу»: рабочая — командой того, кто завершает, или правкой автора; удаления нет", async () => {
  const task = queueFor("").queue.rows.find((row) => row.kind === "staff" && row.dueOn);
  const doer = cancelFrames(task);
  assert.equal(doer.frame().reason, undefined, "причина у рабочей задачи не нужна");
  assert.equal(doer.frame().note, "Задача уйдёт из открытых. Вернуть её можно из «Сделано».");
  await doer.frame().submit();
  assert.deepEqual([doer.sent.length, doer.sent[0].kind, doer.sent[0].operation, doer.sent[0].status, doer.sent[0].task_id], [1, "staff", "status", "cancelled", task.id]);
  assert.deepEqual([doer.closed(), doer.said], [1, [`Задача «${task.title}» отменена.`]]);
  const author = cancelFrames(task, { canComplete: false });
  assert.equal(author.frame().note, "Задача уйдёт из открытых. Вернуть её сможет исполнитель из «Сделано».", "у кого «Вернуть» не будет, тому его не обещают");
  await author.frame().submit();
  assert.deepEqual([author.sent[0].operation, author.sent[0].status, author.sent[0].title, author.sent[0].due_on, author.sent[0].assignee_membership_id],
    ["edit", "cancelled", task.title, task.dueOn, task.assigneeMembershipId]);
  const refused = cancelFrames(task, { answer: "forbidden" });
  await refused.frame().submit();
  assert.equal(refused.frame().alert, "Нет доступа к изменению этой задачи. Обновите страницу.");
  assert.equal(refused.closed(), 0);
});

test("«Отменить задачу» по студенту: без причины не отправляется, с причиной уходит командой дела", async () => {
  const task = queueFor("").queue.rows.find((row) => row.kind === "case");
  const dialog = cancelFrames(task);
  let focused = 0;
  dialog.frame().reason.props.ref.current = { focus: () => { focused += 1; } };
  await dialog.frame().submit();
  assert.deepEqual([dialog.sent, focused, dialog.frame().alert], [[], 1, "Напишите причину отмены."]);
  dialog.frame().reason.props.onChange({ target: { value: " Поставлена по ошибке " } });
  await dialog.frame().submit();
  assert.deepEqual([dialog.sent.length, dialog.sent[0].kind, dialog.sent[0].status, dialog.sent[0].reason, dialog.sent[0].case_task_id, dialog.sent[0].expected_version],
    [1, "case", "cancelled", "Поставлена по ошибке", task.id, task.version]);
  assert.equal(dialog.closed(), 1);
});

test("загрузка: заголовок страницы и слово читалке, пока данные идут", () => {
  const { default: TasksLoading } = loader(browserStubs)("src/app/(staff)/tasks/loading.tsx");
  const html = renderToStaticMarkup(createElement(TasksLoading));
  assert.match(html, /<h1[^>]*>Задачи/u);
  assert.match(words(html), /Загружаем задачи…/u);
});

/* ---------------------------------------------------------------- границы файлов */

const nextFiles = () => readdirSync(new URL(`../${NEXT_DIR}`, import.meta.url)).map((name) => `${NEXT_DIR}/${name}`);

test("файлы нового вида «Задач»: каждый до 150 строк, без собственных серверных действий и без тёмной темы; команды — прежние", () => {
  const files = nextFiles();
  assert.ok(files.length >= 15);
  const commands = new Set();
  for (const file of files) {
    const source = read(file);
    assert.ok(source.split("\n").length <= 150, `${file}: ${source.split("\n").length} строк`);
    assert.doesNotMatch(source, /["']use server["']/, `${file}: серверных действий нет`);
    assert.doesNotMatch(source, /\bdark:/, `${file}: тёмной темы нет`);
    for (const match of source.matchAll(/import \{([^}]+)\} from "@\/lib\/[^"]*(?:-actions|actions)"/g)) for (const name of match[1].split(",")) commands.add(name.trim());
  }
  assert.deepEqual([...commands].sort(), ["changePlatformAdmissionsTaskAction", "mutateStaffTaskAction"], "только прежние команды: рабочая и по студенту");
  for (const file of ["tests/e2e/tasks-next-static-render.cjs"]) assert.ok(existsSync(new URL(`../${file}`, import.meta.url)));
});

test("таблица «Задач»: открывает панель ссылка-название (opensRow), строка не остановка клавиатуры; карточка называет кнопку «Открыть: <задача>»", () => {
  assert.match(read(`${NEXT_DIR}/task-columns.tsx`), /meta: \{ label: "Задача", mobile: "title", opensRow: true \}/);
  assert.match(read(`${NEXT_DIR}/TasksTable.tsx`), /getRowLabel=\{\(row\) => row\.task\.title\}/);
  const columns = loader(browserStubs)(`${NEXT_DIR}/task-columns.tsx`).taskColumns(true);
  assert.equal(columns.find((column) => column.id === "task").meta.opensRow, true);
});
