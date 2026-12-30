// Скорость «Сегодня» и «Финансов» (миграция 367): лиды задач-перезвонов одним чтением и начатым заранее; одинаковые чтения доски
// и ссылки отчёта один раз за запрос; «Финансы» читает независимое вместе; страница не шлёт очередь дважды. «Сегодня» по людям
// (27.12.2026): руководителю доска и дела читаются один раз на два источника, а имена клиентов достаются всем его людям.
// Все данные синтетические. Права по-прежнему решает база: SQL-границу доказывает supabase/tests/platform_today_finance_speed.sql.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import test from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const transpiled = new Map();
/** Мини-загрузчик TS/TSX: границы сервера подменяются по тексту импорта. Каждый файл переводится в JS один раз на все тесты. */
function loader(overrides = {}) {
  const cache = new Map();
  function load(path) {
    if (cache.has(path)) return cache.get(path).exports;
    if (!transpiled.has(path)) transpiled.set(path, ts.transpileModule(read(path), { fileName: path, compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
    } }).outputText);
    const compiled = { exports: {} };
    cache.set(path, compiled);
    const resolveFile = (base) => [`${base}.ts`, `${base}.tsx`, base, `${base}/index.ts`, `${base}/index.tsx`].find((file) => existsSync(new URL(`../${file}`, import.meta.url)) && /\.tsx?$/.test(file));
    new Function("require", "module", "exports", transpiled.get(path))((id) => {
      if (id in overrides) return overrides[id];
      if (id === "server-only") return {};
      if (id.endsWith(".json") && id.startsWith("@/")) return JSON.parse(read(join("src", id.slice(2))));
      if (id.endsWith(".json") && id.startsWith(".")) return JSON.parse(read(join(dirname(path), id)));
      if (id.startsWith("@/")) return load(resolveFile(join("src", id.slice(2))) ?? assert.fail(id));
      if (id.startsWith(".")) return load(resolveFile(join(dirname(path), id)) ?? assert.fail(`${path}: ${id}`));
      return require(id);
    }, compiled, compiled.exports);
    return compiled.exports;
  }
  return load;
}

/**
 * `cache` из React на время одного «запроса»: по значению для примитивов и по ссылке для объектов, как у React в запросе
 * сервера (вне запроса React зовёт функцию напрямую — поэтому остальные тесты файла считают чтения без памяти).
 */
function requestScopedReact() {
  return { ...require("react"), cache: (fn) => {
    const memo = new Map();
    return (...args) => {
      let node = memo;
      for (const arg of args) {
        if (!node.has(arg)) node.set(arg, new Map());
        node = node.get(arg);
      }
      if (!node.has(fn)) node.set(fn, fn(...args));
      return node.get(fn);
    };
  } };
}
const deferred = () => { let resolve; const promise = new Promise((done) => { resolve = done; }); return { promise, resolve }; };
const flush = async () => { for (let i = 0; i < 20; i += 1) await new Promise((done) => setImmediate(done)); };

const ORG = "10000000-0000-4000-8000-000000000367";
const base = { organizationId: ORG, presentationRole: null, platformAccessVersion: 1, assignments: [], membershipId: "m-1" };
const admin = { ...base, systemRole: "admin", permissionKeys: [] };
const id = (n) => `36700000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const CALLBACK = "Перезвонить клиенту";
const TODAY = "2026-11-21";

/** Строка «Сегодня» с рабочей задачей (ключ `staff:<id>`). */
const taskItem = (n, title = CALLBACK) => ({
  key: `staff:${id(n)}`, source: "tasks", band: "today", title, who: null, reason: "", due: null, since: null, waitingDays: null, openHref: "/tasks",
  task: { kind: "staff", key: `staff:${id(n)}`, id: id(n), title },
});

/* ------------------------------------------------------------------ лиды задач-перезвонов: одно чтение */

function leadsSource(refsImpl, contextImpl = null) {
  const calls = { refs: [], leadContext: 0 };
  const load = loader({
    "../server/platform-staff-task-repository.ts": {
      STAFF_TASK_LEAD_REFS_LIMIT: 50,
      readStaffTaskLeadRefs: async (_actor, ids) => { calls.refs.push([...ids]); return refsImpl(ids); },
      readStaffTaskLeadContext: async (_actor, leadId) => { calls.leadContext += 1; if (!contextImpl) throw new Error("not used"); return contextImpl(leadId); },
    },
  });
  return { ...load("src/lib/v3/telephony-task-leads-source.ts"), calls };
}
/** Клиент задачи N — «Клиент N», его лид — 5000 + N. */
const refsFor = (ids) => ids.map((taskId) => {
  const n = Number(taskId.slice(-12));
  return { taskId, leadId: id(5000 + n), clientDisplayName: `Клиент ${n}` };
});

test("«Сегодня»: лиды задач-перезвонов — ОДНО чтение базы вместо двух на задачу; прочие задачи не читаются", async () => {
  const { readTodayTaskLeads, calls } = leadsSource(refsFor);
  const callbacks = [1, 2, 3].map((n) => taskItem(n));
  const result = await readTodayTaskLeads(admin, [...callbacks, taskItem(4, "Подготовить документы"), taskItem(5, "Перезвонить родителям")]);
  assert.deepEqual(calls.refs, [[id(1), id(2), id(3)]], "один вызов, только задачи самой телефонии");
  assert.equal(calls.leadContext, 0, "второго чтения на лид нет");
  assert.deepEqual(Object.keys(result), callbacks.map((item) => item.key));
  assert.equal(result[callbacks[0].key].name, "Клиент 1");
  assert.equal(result[callbacks[0].key].href, `/profile?id=${encodeURIComponent(id(5001))}`);
});

test("строка задачи-перезвона называет клиента неизвестного номера целиком, если база отдала номер (418)", async () => {
  const mask = "Звонок +996 ••• 12 46 64";
  const { readTodayTaskLeads, readTaskLeadRefs } = leadsSource((ids) => ids.map((taskId, index) => ({
    taskId, leadId: id(5000 + index), clientDisplayName: mask, clientPhone: index === 0 ? "+996700124664" : index === 1 ? "+996700999999" : null,
  })));
  const callbacks = [1, 2, 3].map((n) => taskItem(n));
  const today = await readTodayTaskLeads(admin, callbacks);
  assert.equal(today[callbacks[0].key].name, "Номер +996 700 12 46 64", "номер клиента вместо маски");
  assert.equal(today[callbacks[1].key].name, "Номер +996 ••• 12 46 64", "чужой номер имени не подставляется");
  assert.equal(today[callbacks[2].key].name, "Номер +996 ••• 12 46 64", "нет номера — прежнее имя");
  const queue = await readTaskLeadRefs(admin, [{ key: callbacks[0].key, id: id(1) }]);
  assert.equal(queue[callbacks[0].key].name, "Номер +996 700 12 46 64");
});

test("панель задачи (одно имя лида) называет клиента неизвестного номера целиком, если база отдала номер (418)", async () => {
  const context = (clientPhone) => async (leadId) => ({ leadId, clientDisplayName: "Звонок ••••4664", clientPhone });
  const { readLeadRef } = leadsSource(refsFor, context("+996700124664"));
  assert.equal((await readLeadRef(admin, id(7))).name, "Номер +996 700 12 46 64");
  const { readLeadRef: withoutPhone } = leadsSource(refsFor, context(null));
  assert.equal((await withoutPhone(admin, id(7))).name, "Номер ••••4664");
  const { readLeadRef: closed } = leadsSource(refsFor, async () => { throw new Error("rpc failed"); });
  assert.equal(await closed(admin, id(7)), null, "лид закрыт или чтение не удалось — имени нет, панель не падает");
});

test("«Сегодня»: клиент назван у первых 300 перезвонов, база спрашивается по 50; задача без записи ответа (лид закрыт или недоступен) остаётся без клиента", async () => {
  const items = Array.from({ length: 320 }, (_, index) => taskItem(index + 1));
  const { readTodayTaskLeads, calls } = leadsSource((ids) => refsFor(ids).filter((ref) => ref.taskId !== id(2)));
  const result = await readTodayTaskLeads(admin, items);
  assert.deepEqual(calls.refs.map((ids) => ids.length), [50, 50, 50, 50, 50, 50], "не больше, чем база принимает за раз");
  assert.deepEqual(calls.refs.flat(), items.slice(0, 300).map((item) => item.task.id), "первые по порядку строк");
  assert.equal(Object.keys(result).length, 299);
  assert.equal(items[1].key in result, false, "строка, которой база имя не отдала, без клиента");
});

test("«Сегодня»: не удалось одно чтение из нескольких — без клиента остаются только его строки", async () => {
  const items = Array.from({ length: 120 }, (_, index) => taskItem(index + 1));
  const { readTodayTaskLeads } = leadsSource((ids) => { if (ids.includes(id(60))) throw new Error("rpc failed"); return refsFor(ids); });
  const result = await readTodayTaskLeads(admin, items);
  assert.deepEqual(Object.keys(result), [...items.slice(0, 50), ...items.slice(100)].map((item) => item.key));
});

test("«Сегодня»: сбой чтения лидов — пустой ответ, страница не падает", async () => {
  const { readTodayTaskLeads } = leadsSource(() => { throw new Error("rpc failed"); });
  assert.deepEqual({ ...(await readTodayTaskLeads(admin, [taskItem(1)])) }, {});
});

test("лиды начинаются заранее: недостающие задачи дочитываются вторым вызовом, а лишние не попадают в ответ", async () => {
  const { prefetchTodayTaskLeads, readTodayTaskLeads, calls } = leadsSource(refsFor);
  const tasks = Array.from({ length: 4 }, (_, index) => taskItem(index + 1));
  const prefetch = prefetchTodayTaskLeads(admin, tasks, TODAY);
  assert.equal(calls.refs.length, 1, "чтение уже начато до сборки списков");
  // Все строки уже в предзагрузке: больше ни одного вызова.
  const first = await readTodayTaskLeads(admin, tasks.slice(0, 2), prefetch);
  assert.deepEqual(Object.keys(first), [tasks[0].key, tasks[1].key], "в ответе только строки страницы");
  assert.equal(calls.refs.length, 1, "одно чтение на страницу");
  // Строка, которой не было в предзагрузке (у руководителя — задача его сотрудника), дочитывается одним вызовом.
  const late = taskItem(9);
  const second = await readTodayTaskLeads(admin, [tasks[0], late], prefetch);
  assert.deepEqual(calls.refs.at(-1), [id(9)], "второй вызов — только недостающие");
  assert.deepEqual(Object.keys(second), [tasks[0].key, late.key]);
});

test("лиды задач читает только сервер: в код браузера модуль не попадает", () => {
  const browser = loader({ get "server-only"() { throw new Error("client bundle"); } });
  assert.throws(() => browser("src/lib/v3/telephony-task-leads-source.ts"), /client bundle/u);
});

test("повторяющиеся id задач не доходят до базы (она отказывает 22023): уходит каждая задача один раз", async () => {
  const { readTaskLeadRefs, calls } = leadsSource(refsFor);
  const task = { key: `staff:${id(1)}`, id: id(1) };
  const other = { key: `staff:${id(2)}`, id: id(2) };
  const result = await readTaskLeadRefs(admin, [task, other, { ...task }]);
  assert.deepEqual(calls.refs, [[id(1), id(2)]]);
  assert.deepEqual(Object.keys(result), [task.key, other.key]);
});

const queueTask = (n, title = CALLBACK) => ({ kind: "staff", key: `staff:${id(n)}`, id: id(n), title });

test("список «Задач»: клиента называет каждая рабочая задача, сколько бы их ни было; чтения по 50, рядом не больше двенадцати", async () => {
  const { readQueueTaskLeads, calls } = leadsSource(refsFor);
  const tasks = [queueTask(1, "Отправить договор"), queueTask(2), queueTask(3, "Позвонить клиенту")];
  const result = await readQueueTaskLeads(admin, [{ kind: "case", key: "case:x", id: id(99), title: CALLBACK }, ...tasks]);
  assert.deepEqual(calls.refs, [[id(1), id(2), id(3)]], "задача по студенту о лиде не спрашивает");
  assert.deepEqual([Object.keys(result.clients), result.complete], [tasks.map((task) => task.key), true]);

  let [now, most] = [0, 0];
  const { readQueueTaskLeads: readMany, calls: many } = leadsSource(async (ids) => {
    most = Math.max(most, now += 1);
    await new Promise((done) => setImmediate(done));
    now -= 1;
    return refsFor(ids);
  });
  const named = await readMany(admin, Array.from({ length: 1230 }, (_, index) => queueTask(index + 1, index % 2 ? "Отправить договор" : CALLBACK)));
  assert.equal(Object.keys(named.clients).length, 1230, "без клиента задачи нет ни в «По лидам», ни в поиске по имени");
  assert.deepEqual([many.refs.length, Math.max(...many.refs.map((ids) => ids.length)), most], [25, 50, 12]);
});

test("список «Задач»: не удалась часть чтений — остальные клиенты названы, и страница знает, что прочитано не у всех", async () => {
  const tasks = Array.from({ length: 120 }, (_, index) => queueTask(index + 1));
  const { readQueueTaskLeads } = leadsSource((ids) => { if (ids.includes(id(60))) throw new Error("rpc failed"); return refsFor(ids); });
  const { clients, complete } = await readQueueTaskLeads(admin, tasks);
  assert.deepEqual([Object.keys(clients).length, complete], [70, false]);
  const { readQueueTaskLeads: closed } = leadsSource(() => []);
  assert.deepEqual({ ...(await closed(admin, tasks)) }, { clients: {}, complete: true }, "лида нет или он закрыт от сотрудника — это ответ, а не сбой");
});

test("список «Задач»: номер клиента стоит рядом с именем для обзвона; если номер и есть имя — второй раз не повторяется", async () => {
  const people = {
    [id(1)]: ["Айдар Условный", "+996700124664"], [id(2)]: ["Звонок +996 ••• 12 46 64", "+996700124664"], [id(3)]: ["Дина Пробная", null],
    // Как номер записали в форме лида: Кыргызстан и без кода страны — это тот же номер, чужая страна без «+» не угадывается.
    [id(4)]: ["Без кода с нулём", "0700124664"], [id(5)]: ["Без кода и нуля", "700 12-46-64"], [id(6)]: ["С лишним нулём", "9960700124664"],
    [id(7)]: ["Код без плюса", "996700124664"], [id(8)]: ["Другая страна", "+77010124664"], [id(9)]: ["Другая страна без плюса", "8 701 012 46 64"],
  };
  const { readQueueTaskLeads } = leadsSource((ids) => ids.map((taskId) => ({ taskId, leadId: id(5000), clientDisplayName: people[taskId][0], clientPhone: people[taskId][1] })));
  const numbers = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  const { clients: leads } = await readQueueTaskLeads(admin, numbers.map((n) => queueTask(n)));
  assert.deepEqual(numbers.map((n) => { const { name, phone } = leads[`staff:${id(n)}`]; return [name, phone]; }), [
    ["Айдар Условный", "+996 700 12 46 64"], ["Номер +996 700 12 46 64", null], ["Дина Пробная", null],
    ["Без кода с нулём", "+996 700 12 46 64"], ["Без кода и нуля", "+996 700 12 46 64"], ["С лишним нулём", "+996 700 12 46 64"],
    ["Код без плюса", "+996 700 12 46 64"], ["Другая страна", "+7 7010 12 46 64"], ["Другая страна без плюса", "8 701 012 46 64"],
  ]);
});

test("клиент звонка без открытого лида: имя и номер есть, карточки нет — в списке, на «Сегодня» и в панели", async () => {
  const { readQueueTaskLeads, readTodayTaskLeads, callClientRef } = leadsSource((ids) => ids.map((taskId) => ({ taskId, leadId: null, clientDisplayName: "Дина Пробная", clientPhone: "+996700124665" })));
  const person = { leadId: null, name: "Дина Пробная", href: null, phone: "+996 700 12 46 65" };
  assert.deepEqual({ ...(await readQueueTaskLeads(admin, [queueTask(1)])).clients[`staff:${id(1)}`] }, person);
  assert.deepEqual({ ...(await readTodayTaskLeads(admin, [taskItem(1)]))[taskItem(1).key] }, { leadId: null, name: "Дина Пробная", href: null });
  assert.deepEqual({ ...callClientRef({ clientDisplayName: "Дина Пробная", clientPhone: "+996700124665" }) }, person);
});

/** Настоящий разбор ответа базы: подменён только вызов функции. */
const repository = (data) => loader({ "../supabase/server": { createSupabaseServerClient: async () => ({ schema: () => ({ rpc: async () => ({ data, error: null }) }) }) } })("src/lib/server/platform-staff-task-repository.ts");

test("ответ базы: клиенты без лида читаются из своего списка; прежняя база без него и лишняя строка страницу не ломают", async () => {
  const refs = [{ task_id: id(1), lead_id: id(5001), client_name: "Клиент 1", client_phone: null }];
  const named = { taskId: id(1), leadId: id(5001), clientDisplayName: "Клиент 1", clientPhone: null };
  const readRefs = (data) => repository(data).readStaffTaskLeadRefs(admin, [id(1), id(2)]);
  assert.deepEqual(await readRefs({ refs }), [named], "ответ прежней базы");
  assert.deepEqual(await readRefs({ refs, clients: [
    { task_id: id(2), client_name: "Дина Пробная", client_phone: "+996700124665", extra: 1 },
    { task_id: id(1), client_name: "Второй раз", client_phone: null }, { task_id: id(9), client_name: "Не спрашивали", client_phone: null }, null,
  ] }), [named, { taskId: id(2), leadId: null, clientDisplayName: "Дина Пробная", clientPhone: "+996700124665" }]);
  await assert.rejects(readRefs({ refs: [{ ...refs[0], lead_id: null }] }), "в refs лид обязателен, как и раньше");

  const context = async (over) => (await repository({ lead_id: null, outcomes: [], outcomes_truncated: false, ...over }).readStaffTaskContext(admin, id(1))).client;
  assert.equal(await context({}), null, "ответ прежней базы");
  assert.deepEqual(await context({ client: { name: "Дина Пробная", phone: null } }), { clientDisplayName: "Дина Пробная", clientPhone: null });
  const linked = async (over) => (await repository({ lead_id: id(5001), outcomes: [], outcomes_truncated: false, ...over }).readStaffTaskContext(admin, id(1))).leadLinked;
  assert.deepEqual([await linked({}), await linked({ lead_linked: true }), await linked({ lead_linked: false })], [true, true, false]);
  assert.equal(await context({ client: "Дина Пробная" }), null, "форма не та — имени нет, задача открывается");
});

/* ------------------------------------------------------------------ страница «Сегодня»: чтения и разбор настоящие, подменена база */

const NOW = new Date(`${TODAY}T06:00:00.000Z`);
/** Страница сама берёт «сейчас»: часы теста стоят на полудне `TODAY` по Бишкеку. */
const stopClock = (t) => t.mock.timers.enable({ apis: ["Date"], now: NOW });
const day = (shift) => new Date(Date.parse(`${TODAY}T00:00:00.000Z`) + shift * 86_400_000).toISOString().slice(0, 10);

const staff = (membershipId, permissionKeys) => ({ ...base, membershipId, systemRole: "staff", permissionKeys });
const SELLS = ["staff.task.read", "lead.read", "lead.sales.workflow.manage"];
const seller = staff("m-seller", SELLS);
const head = staff("m-head", [...SELLS, "telephony.report.read.all"]);
const curator = staff("m-curator", ["staff.task.read", "task.manage", "case.read.full"]);

/** Рабочая задача, доска и дело — как их отдаёт база после разбора. */
const staffTask = (n, assignee, { title = CALLBACK, dueOn = TODAY, name = "Нурай Образцова" } = {}) => ({
  id: id(n), organizationId: ORG, creatorMembershipId: assignee, creatorDisplayName: name, assigneeMembershipId: assignee, assigneeDisplayName: name,
  title, description: null, status: "open", priority: "normal", dueOn, dueAt: null, version: "1", sourceMessageId: null,
  createdAt: "2026-11-20T10:00:00.000Z", updatedAt: "2026-11-20T10:00:00.000Z",
});
const boardLead = (n, owner, stageKey = "no_answer") => ({
  id: id(n), name: `Лид ${n}`, stageKey, source: "website", phone: null, nextAction: null, nextActionAt: null, due: "none", stageAgeDays: 1,
  createdAt: "2026-11-20T10:00:00.000Z", latestNote: null, href: "",
  workflow: { leadId: id(n), currentOwnerMembershipId: owner, currentOwnerDisplayName: null, stageKey, nextActionText: null, nextActionDueDate: null, workflowVersion: "1" },
});
const caseRow = (n, curatorId, fields = {}) => ({
  studentCaseId: id(n), studentDisplayName: `Студент ${n}`, state: "active", admissionsDirection: "CN", targetCountry: null, targetDegree: null,
  pipelineStage: "documents", pipelineHidden: false, nextAction: null, nextActionDueOn: null, dueBand: "undated", admissionsVersion: "1",
  currentCuratorMembershipId: curatorId, currentCuratorDisplayName: "Марат Примеров", isMine: false, attentionFlags: [], needsReply: false,
  overdueTaskCount: 0, documents: null, updatedAt: "2026-11-20T10:00:00.000Z", cursor: "", ...fields,
});

/**
 * `/main` целиком. Подменены сессия, набор и база: она отдаёт «мои», ничьи или все строки — что страница попросила. Ответ — свойства,
 * с которыми страница рисует «Сегодня», и ids каждого чтения лидов задач.
 */
function mainPage({ actor, dial = { status: "off" }, tasks = [], leads = [], boardReady = Promise.resolve(), refs = refsFor }) {
  const asked = [];
  const given = (owner, view) => view === "all" || owner === (view === "unassigned" ? null : actor.membershipId);
  const load = loader({
    "@/lib/platform-guards": { requireV3PageActor: async () => actor },
    "@/lib/v3/telephony-dial-source": { readDialOptions: async () => dial },
    "../server/platform-staff-task-repository.ts": {
      STAFF_TASK_LEAD_REFS_LIMIT: 50,
      listStaffTaskPages: async (_actor, { view }) => ({ rows: tasks.filter((task) => given(task.assigneeMembershipId, view)), complete: true }),
      readStaffTaskLeadRefs: async (_actor, ids) => { asked.push([...ids]); return refs(ids); },
      readStaffTaskLeadContext: async () => { throw new Error("not used"); },
    },
    "./pipeline-source.ts": { readPipelineLeads: async (_actor, { assignment }) => {
      await boardReady;
      return { leads: leads.filter((lead) => given(lead.workflow.currentOwnerMembershipId, assignment)), truncated: false };
    } },
    // Дел, задач по студентам и переписок у продаж нет: эти чтения страница не зовёт.
    "../platform-admissions-workspace.ts": {},
    "../platform-student-case-queue.ts": {},
    "./case-chat-source.ts": {},
    "@/components/staff/today-next/TodayNextLazy": { TodayNextLazy: () => null },
    "@/components/staff/sales-next/SalesTabView": { SalesTabView: () => null },
    "next/navigation": { redirect: () => { throw new Error("NEXT_REDIRECT"); } },
  });
  return { asked, open: async () => (await load("src/app/(staff)/main/page.tsx").default({ searchParams: Promise.resolve({}) })).props };
}

test("`/main`: лиды перезвонов начинаются, как только прочитан источник задач, а не после всей очереди; чтение одно", async (t) => {
  stopClock(t);
  const gate = deferred();
  const dial = { status: "ready", mapped: true };
  const page = mainPage({ actor: seller, dial, tasks: [staffTask(1, seller.membershipId)], boardReady: gate.promise });
  const pending = page.open();
  await flush();
  assert.deepEqual(page.asked, [[id(1)]], "чтение лидов началось, хотя доска продаж ещё не дочитана");
  gate.resolve();
  const props = await pending;
  assert.deepEqual(page.asked, [[id(1)]], "после очереди новых чтений нет");
  assert.equal(props.taskLeads[`staff:${id(1)}`].name, "Клиент 1");
  assert.equal(props.dial, dial);
});

test("`/main`: набор закрыт этому сотруднику — клиент всё равно назван; видит ли он клиента, решает база по каждой задаче", async (t) => {
  stopClock(t);
  const dial = { status: "off" };
  // Клиента второй задачи база этому сотруднику не отдаёт.
  const page = mainPage({ actor: seller, dial, tasks: [1, 2].map((n) => staffTask(n, seller.membershipId)), refs: (ids) => refsFor(ids).filter((ref) => ref.taskId !== id(2)) });
  const props = await page.open();
  assert.deepEqual(page.asked, [[id(1), id(2)]], "страница спрашивает об обеих");
  assert.deepEqual(Object.entries(props.taskLeads).map(([key, lead]) => [key, lead.name]), [[`staff:${id(1)}`, "Клиент 1"]]);
  assert.deepEqual(props.board.own.rows.map((row) => row.key), [1, 2].map((n) => `staff:${id(n)}`), "строка без клиента остаётся в списке");
  assert.equal(props.dial, dial, "есть ли «Позвонить», решает по-прежнему `dial`");
});

test("`/main`: у сотрудника назван клиент каждого перезвона — первые 30 в порядке его списка (сегодняшние, потом свежие пропущенные) начаты заранее, остальные дочитаны", async (t) => {
  stopClock(t);
  // Задача N просрочена на N − 1 дней, а база отдаёт самые давние первыми.
  const tasks = Array.from({ length: 40 }, (_, index) => staffTask(40 - index, seller.membershipId, { dueOn: day(index - 39) }));
  const page = mainPage({ actor: seller, tasks });
  const props = await page.open();
  const inOrder = Array.from({ length: 40 }, (_, index) => id(index + 1));
  assert.deepEqual(page.asked, [inOrder.slice(0, 30), inOrder.slice(30)]);
  assert.deepEqual(props.board.own.rows.map((row) => row.key), inOrder.map((taskId) => `staff:${taskId}`));
  assert.deepEqual(props.board.own.rows.filter((row) => !(row.key in props.taskLeads)), [], "без клиента не осталась ни одна строка");
});

test("`/main`: у руководителя клиент назван в каждой строке страницы — и у человека с 400 перезвонами, и у остальных", async (t) => {
  stopClock(t);
  // Перезвоны «m-busy» — на сегодня, поэтому первые десять строк страницы его; у остальных и у самого руководителя — вчерашние.
  const people = [["m-busy", "Нурай Образцова", 400], ["m-second", "Марат Примеров", 40], ["m-third", "Айжан Примерова", 3], ["m-fourth", "Тимур Образцов", 2], [head.membershipId, "Лейла Тестова", 5]];
  let n = 0;
  const tasks = people.flatMap(([who, name, count]) => Array.from({ length: count }, () => staffTask(n += 1, who, { name, dueOn: who === "m-busy" ? TODAY : day(-1) })));
  const page = mainPage({ actor: head, tasks });
  const props = await page.open();
  const named = (who) => tasks.filter((task) => task.assigneeMembershipId === who && `staff:${task.id}` in props.taskLeads).map((task) => task.id);
  // На страницу приходят первые 30 перезвонов каждого: они и названы.
  assert.deepEqual(Object.fromEntries(people.map(([who]) => [who, named(who).length])), { "m-busy": 30, "m-second": 30, "m-third": 3, "m-fourth": 2, "m-head": 5 });
  assert.deepEqual(props.board.departments.flatMap((department) => department.lists).flatMap((list) => list.rows).filter((row) => !(row.key in props.taskLeads)), []);
  assert.deepEqual(page.asked.map((ids) => ids.length), [5, 50, 15], "свои — заранее, люди отдела — не больше 50 за чтение");
});

test("`/main`: у названного клиента стоит его этап, если его лид прочитан; иначе этапа нет", async (t) => {
  stopClock(t);
  const { salesStageTitle } = loader()("src/lib/v3/stages.ts");
  const tasks = [1, 2].map((n) => staffTask(n, seller.membershipId));
  // Лид второго клиента ведёт другой: в чтения сотрудника он не входит, а руководителю доска отдаёт оба.
  const leads = [boardLead(5001, seller.membershipId, "no_answer"), boardLead(5002, "m-second", "qualified")];
  const stagesFor = async (actor) => Object.values((await mainPage({ actor, tasks, leads }).open()).taskLeads).map((lead) => [lead.name, lead.stage]);
  assert.deepEqual(await stagesFor(seller), [["Клиент 1", salesStageTitle("no_answer")], ["Клиент 2", null]]);
  assert.deepEqual(await stagesFor(head), [["Клиент 1", salesStageTitle("no_answer")], ["Клиент 2", salesStageTitle("qualified")]]);
});

/** База, которая записывает, что у неё просили; без строк — пустая. */
function recordingReaders({ leads = [], students = () => ({ rows: [], nextCursor: null }), ...overrides } = {}) {
  const calls = { staff: [], cases: [], students: [], leads: [], chats: 0 };
  return { calls, readers: {
    listStaffTaskPages: async (_actor, options) => { calls.staff.push(options); return { rows: [], complete: true }; },
    listCaseTasks: async (_actor, options) => { calls.cases.push(options); return { rows: [], nextCursor: null }; },
    readStudentCaseQueue: async (_actor, request) => { calls.students.push(request); return students(request); },
    readLeads: async (_actor, assignment) => { calls.leads.push(assignment); return { leads, truncated: false }; },
    readChats: async () => { calls.chats += 1; return { rows: [], truncated: false }; },
    readWaitingChats: async () => ({ rows: [], truncated: false }),
    ...overrides,
  } };
}

test("`readTodayQueue`: администратору доска продаж и дела в работе читаются ОДИН раз, хотя каждое чтение нужно двум источникам", async () => {
  const { readTodayQueue } = loader()("src/lib/v3/today-source.ts");
  const { calls, readers } = recordingReaders({
    leads: [boardLead(1, admin.membershipId), boardLead(2, null, "new")],
    students: ({ view, cursor }) => view !== "active" ? { rows: [], nextCursor: null }
      : cursor ? { rows: [caseRow(4, "m-curator", { attentionFlags: ["awaiting_ack"] })], nextCursor: null }
      : { rows: [caseRow(3, "m-curator", { dueBand: "no_step" })], nextCursor: "next" },
  });
  const { reads, team } = await readTodayQueue(admin, { now: NOW, readers });
  assert.deepEqual(calls.leads, ["all"]);
  const views = Object.groupBy(calls.students, (request) => request.view);
  assert.deepEqual(views.active.map((request) => request.cursor), [null, "next"], "каждая страница дел в работе — один раз");
  assert.deepEqual([Object.keys(views).sort(), views.needs_curator.length], [["active", "needs_curator"], 1]);
  // И каждый из двух источников свои строки получил.
  const sourcesOf = (key) => team.flatMap((department) => department.lists).find((list) => list.key === key).rows.map((row) => row.source);
  assert.deepEqual(reads.find((read) => read.source === "leads").items.map((item) => item.key), [`lead:${id(1)}`]);
  assert.deepEqual(sourcesOf("sales-none"), ["requests"]);
  assert.deepEqual(sourcesOf("admissions-m-curator"), ["handoffs", "students"]);
});

test("`readTodayQueue`: чтения сотрудника прежние — только своё и ничьё, без людей отдела", async () => {
  const { readTodayQueue } = loader()("src/lib/v3/today-source.ts");
  const own = { view: "mine", status: "active", maxPages: 10 };
  const sales = recordingReaders();
  assert.deepEqual((await readTodayQueue(seller, { now: NOW, readers: sales.readers })).team, []);
  assert.deepEqual(sales.calls, { staff: [own], cases: [], students: [], leads: ["mine", "unassigned"], chats: 0 });
  const admissions = recordingReaders();
  assert.deepEqual((await readTodayQueue(curator, { now: NOW, readers: admissions.readers })).team, []);
  assert.deepEqual(admissions.calls, {
    staff: [own], cases: [{ pageSize: 100, cursor: null, dueTo: day(14) }],
    students: [{ view: "mine", sort: "due", pageSize: 100 }, { view: "needs_action", sort: "due", pageSize: 100 }], leads: [], chats: 1,
  });
});

test("`readTodayQueue`: `onSourceRead` зовётся по мере готовности источника; сбой обработчика чтение не ломает", async () => {
  const { readTodayQueue } = loader()("src/lib/v3/today-source.ts");
  const seen = [];
  const { readers } = recordingReaders({ readLeads: async () => { await flush(); return { leads: [], truncated: false }; } });
  const result = await readTodayQueue(admin, { now: NOW, readers, onSourceRead: (read) => { seen.push(read.source); throw new Error("handler"); } });
  assert.ok(seen.indexOf("tasks") >= 0 && seen.indexOf("tasks") < seen.indexOf("leads"), "источник задач сообщён до медленной доски");
  assert.equal(seen.length, result.reads.length, "каждый источник сообщён один раз");
  assert.ok(result.reads.every((read) => read.state !== "error"), "сбой обработчика не стал сбоем источника");
});

/* ------------------------------------------------------------------ одинаковые чтения за один запрос */

function pipelineWith(react, pages) {
  const calls = [];
  const load = loader({
    react,
    "@/lib/platform-sales": {
      listAllPlatformSalesLeads: async (_actor, options) => { calls.push(options); return pages(options); },
      listPlatformSalesOwnerOptions: async () => ({ rows: [] }),
      readPlatformSalesPipeline: async () => ({}),
    },
    "@/lib/v3/sales-handoff-source": { readCompletedSalesHandoffs: async () => new Set() },
  });
  return { ...load("src/lib/v3/pipeline-source.ts"), calls };
}
const onePage = () => ({ rows: [{ leadId: id(1) }], truncated: false });

test("доска продаж: все страницы — одним чтением базы с прежними пределами (372)", async () => {
  const { readAllCanonicalSalesLeads, PIPELINE_BOARD_NO_FILTERS, calls } = pipelineWith(requestScopedReact(), () => ({ rows: [], truncated: true }));
  const board = await readAllCanonicalSalesLeads(admin, { ...PIPELINE_BOARD_NO_FILTERS, assignment: "unassigned" });
  assert.equal(calls.length, 1, "одно чтение вместо страниц подряд");
  assert.deepEqual(calls[0], { pageSize: 100, maxPages: 40, stageFilter: "all", assignmentFilter: "unassigned", dueFilter: "all" });
  assert.equal(board.truncated, true, "обрезка на последней странице дошла до доски");
  const src = read("src/lib/v3/pipeline-source.ts");
  assert.doesNotMatch(src, /listPlatformSalesLeads\(/u, "доска больше не листает страницы сама");
});

test("доска продаж: одинаковые (сотрудник, фильтр) в одном запросе читают лиды один раз, разные — каждый свой раз", async () => {
  const { readAllCanonicalSalesLeads, PIPELINE_BOARD_NO_FILTERS, calls } = pipelineWith(requestScopedReact(), onePage);
  const same = { ...PIPELINE_BOARD_NO_FILTERS };
  const [first, second, third] = await Promise.all([
    readAllCanonicalSalesLeads(admin),
    readAllCanonicalSalesLeads(admin, same),
    readAllCanonicalSalesLeads(admin, PIPELINE_BOARD_NO_FILTERS),
  ]);
  assert.equal(calls.length, 1, "когорта периода и воронка доски делят одно чтение страниц");
  assert.equal(first, second);
  assert.equal(second, third);
  await readAllCanonicalSalesLeads(admin, { ...PIPELINE_BOARD_NO_FILTERS, assignment: "mine" });
  await readAllCanonicalSalesLeads(admin, { ...PIPELINE_BOARD_NO_FILTERS, assignment: "unassigned" });
  assert.equal(calls.length, 3, "«мои» и «без ответственного» — разные чтения, общего ответа у них нет");
  assert.deepEqual(calls.map((call) => call.assignmentFilter), ["all", "mine", "unassigned"]);
  // Другой сотрудник — другое чтение: чужой ответ ему не отдаётся.
  await readAllCanonicalSalesLeads({ ...admin, membershipId: "m-2" });
  assert.equal(calls.length, 4);
});

test("доска продаж: память держится в запросе, а не между запросами", async () => {
  const request1 = pipelineWith(requestScopedReact(), onePage);
  const request2 = pipelineWith(requestScopedReact(), onePage);
  await request1.readAllCanonicalSalesLeads(admin);
  await request2.readAllCanonicalSalesLeads(admin);
  assert.equal(request1.calls.length + request2.calls.length, 2);
  const src = read("src/lib/v3/pipeline-source.ts");
  assert.match(src, /import \{ cache \} from "react";/u, "память — React `cache`: её сбрасывает сам React между запросами");
  assert.doesNotMatch(src, /new Map\(\)\s*;\s*\n\s*export/u, "никакой общей для процесса памяти");
});

function reportLinksWith(react) {
  const rpcs = [];
  const client = { schema: () => ({ rpc: async (fn, args) => { rpcs.push([fn, args.p_report_key]); return { data: null, error: { code: "42501" } }; } }) };
  const load = loader({ react, "../supabase/server.ts": { createSupabaseServerClient: async () => client } });
  return { ...load("src/lib/v3/report-links-source.ts"), rpcs };
}

test("ссылка финансового отчёта: меню (layout) и страница делят одно чтение за запрос", async () => {
  const accountant = { ...base, systemRole: "staff", permissionKeys: ["finance.read.full"] };
  const { readReportLink, readFinanceSectionAccess, rpcs } = reportLinksWith(requestScopedReact());
  await Promise.all([readFinanceSectionAccess(accountant), readReportLink(accountant, "finance"), readReportLink(accountant, "finance")]);
  assert.deepEqual(rpcs, [["organization_report_link_v1", "finance"]]);
  await readReportLink(admin, "finance");
  await readReportLink(admin, "marketing");
  assert.equal(rpcs.length, 3, "другой сотрудник и другой отчёт читаются отдельно");
});

/* ------------------------------------------------------------------ «Финансы»: независимое читается вместе */

test("`/finance`: у админа читается только ссылка отчёта; очередь чеков страница не читает (вкладки «Чеки на проверке» нет с 15.12)", async () => {
  const started = [];
  const SalesTabView = () => null;
  const load = loader({
    "@/lib/platform-guards": { requireV3PageActor: async () => admin },
    "@/lib/v3/report-links-source": { readReportLink: async () => { started.push("link"); return { status: "denied" }; } },
    "@/lib/v3/student-receipts-source": { readStudentReceiptQueue: async () => { started.push("receipts"); return null; } },
    "@/lib/v3/student-debts-source": { readStudentDebts: async () => ({ status: "denied" }) },
    "@/components/staff/sales-next/SalesTabView": { SalesTabView },
    "@/components/staff/finance-next/FinanceNextLazy": { FinanceNextLazy: () => null },
    "@/components/staff/finance-next/FinanceTabs": { FinanceTabs: () => null, FINANCE_TAB_ALIAS: {} },
    "@/components/staff/reports-overview/OverviewTabView": { OverviewTabView: () => null },
  });
  await load("src/app/(staff)/finance/page.tsx").default({ searchParams: Promise.resolve({ tab: "sales" }) });
  assert.deepEqual(started, ["link"]);
});

test("`/finance`: роль без финансовых вкладок не читает ни ссылку, ни чеки", async () => {
  const started = [];
  const salesperson = { ...base, systemRole: "staff", permissionKeys: ["lead.read", "lead.sales.workflow.manage", "sales.register.read"] };
  const SalesTabView = () => null;
  const load = loader({
    "@/lib/platform-guards": { requireV3PageActor: async () => salesperson },
    "@/lib/v3/report-links-source": { readReportLink: async () => { started.push("link"); return { status: "denied" }; } },
    "@/lib/v3/student-receipts-source": { readStudentReceiptQueue: async () => { started.push("receipts"); return null; } },
    "@/lib/v3/student-debts-source": { readStudentDebts: async () => ({ status: "denied" }) },
    "@/components/staff/sales-next/SalesTabView": { SalesTabView },
    "@/components/staff/finance-next/FinanceNextLazy": { FinanceNextLazy: () => null },
    "@/components/staff/finance-next/FinanceTabs": { FinanceTabs: () => null, FINANCE_TAB_ALIAS: {} },
  });
  await load("src/app/(staff)/finance/page.tsx").default({ searchParams: Promise.resolve({}) });
  assert.deepEqual(started, []);
});

/* ------------------------------------------------------------------ данные страницы «Сегодня» идут один раз */

test("очередь для клиента без строк: строки только в списках, поля пустого дня и предупреждения остаются", async (t) => {
  const { todayQueueSummary } = loader()("src/lib/v3/today-queue.ts");
  const bands = [{ band: "today", label: "Сегодня", count: 1, danger: false, note: null, items: [taskItem(1)] }];
  const summary = todayQueueSummary({ today: TODAY, bands, emptyNote: null, notices: [], applicable: true, complete: true, actionEmpty: false, nearest: null });
  assert.equal("bands" in summary, false);
  assert.deepEqual({ ...summary }, { today: TODAY, emptyNote: null, notices: [], applicable: true, complete: true, actionEmpty: false, nearest: null });
  // Так же на странице: из всех её свойств строку несёт одно.
  stopClock(t);
  const title = "Подготовить договор";
  const props = await mainPage({ actor: seller, tasks: [staffTask(1, seller.membershipId, { title })] }).open();
  assert.equal("bands" in props.queue, false);
  assert.deepEqual(Object.keys(props).filter((name) => JSON.stringify(props[name])?.includes(title)), ["board"], "строка уходит в браузер один раз");
});

/* ------------------------------------------------------------------ задачи «Мои»: все страницы одним чтением (372) */

function taskPagesWith(answer) {
  const rpcs = [];
  const client = { schema: () => ({ rpc: async (fn, args) => { rpcs.push([fn, args]); return typeof answer === "function" ? answer(args) : answer; } }) };
  const { listStaffTaskPages } = loader({ "../supabase/server": { createSupabaseServerClient: async () => client } })(
    "src/lib/server/platform-staff-task-repository.ts");
  return { listStaffTaskPages, rpcs };
}
const taskRow = (n, overrides = {}) => ({
  id: `30000000-0000-4000-8000-${String(n).padStart(12, "0")}`, organization_id: ORG,
  creator_membership_id: "10000000-0000-4000-8000-000000000001", creator_display_name: "Admin",
  assignee_membership_id: "10000000-0000-4000-8000-000000000002", assignee_display_name: "Sales",
  title: `Task ${n}`, description: null, status: "open", priority: "normal", due_on: null, due_at: null, version: "1",
  source_message_id: null, created_at: "2026-11-20T10:00:00+00:00", updated_at: "2026-11-20T10:00:00+00:00", ...overrides,
});

test("задачи «Мои»: все страницы одним чтением `staff_task_list_pages_v1` с прежним пределом, строки как у страницы", async () => {
  const { listStaffTaskPages, rpcs } = taskPagesWith({ data: { rows: [taskRow(1), taskRow(2)], truncated: false }, error: null });
  const read = await listStaffTaskPages(admin, { view: "mine", status: "active", maxPages: 4 });
  assert.deepEqual(rpcs, [["staff_task_list_pages_v1",
    { p_organization_id: ORG, p_view: "mine", p_status: "active", p_page_size: 50, p_max_pages: 4 }]]);
  assert.equal(read.complete, true);
  assert.deepEqual(read.rows.map((row) => row.title), ["Task 1", "Task 2"]);
  const full = taskPagesWith({ data: { rows: Array.from({ length: 50 }, (_, i) => taskRow(i + 1)), truncated: true }, error: null });
  assert.equal((await full.listStaffTaskPages(admin, { view: "mine", status: "active", maxPages: 1 })).complete, false,
    "обрезка на последней странице — неполное чтение");
});

test("задачи «Мои»: одно чтение отказывает при чужой форме, повторе, неполной обрезке и пределе страниц", async () => {
  const bad = [
    ["ошибка базы", { data: null, error: { code: "42501" } }],
    ["массив вместо объекта", { data: [taskRow(1)], error: null }],
    ["лишний ключ", { data: { rows: [], truncated: false, more: 1 }, error: null }],
    ["truncated не boolean", { data: { rows: [], truncated: "no" }, error: null }],
    ["строк больше пределов", { data: { rows: Array.from({ length: 51 }, (_, i) => taskRow(i + 1)), truncated: false }, error: null }],
    ["обрезка без полных страниц", { data: { rows: [taskRow(1)], truncated: true }, error: null }],
    ["одна задача дважды", { data: { rows: [taskRow(1), taskRow(1)], truncated: false }, error: null }],
    ["чужая организация", { data: { rows: [taskRow(1, { organization_id: "10000000-0000-4000-8000-000000000999" })], truncated: false }, error: null }],
  ];
  for (const [label, answer] of bad) {
    const { listStaffTaskPages } = taskPagesWith(answer);
    await assert.rejects(listStaffTaskPages(admin, { view: "mine", status: "active", maxPages: 1 }), /Staff task/u, label);
  }
  for (const maxPages of [0, 11, 1.5]) {
    const { listStaffTaskPages, rpcs } = taskPagesWith({ data: { rows: [], truncated: false }, error: null });
    await assert.rejects(listStaffTaskPages(admin, { view: "mine", status: "active", maxPages }), /Staff task/u);
    assert.deepEqual(rpcs, [], `без запроса при maxPages ${maxPages}`);
  }
  const { listStaffTaskPages, rpcs } = taskPagesWith({ data: { rows: [], truncated: false }, error: null });
  await assert.rejects(listStaffTaskPages({ ...admin, systemRole: "student" }, { view: "mine", status: "active", maxPages: 4 }));
  assert.deepEqual(rpcs, [], "студенту чтение не начинается");
});
