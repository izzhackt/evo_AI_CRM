// «Новый вид» (решение владельца 27.10.2026), поток «students»: «Студенты» и «Университеты» из набора виджетов.
// Данные — синтетические (tests/e2e/students-next-fixtures.cjs, отдельный node-процесс: те же сценарии, что у прежнего вида и у стенда
// Chromium). Вёрстку, адаптив, фокус, 44 px, панели и доступность на деле меряет tests/e2e/students-next-static-render.cjs; здесь —
// правила, которые не зависят от браузера: чистые модели, СТРАНИЦЫ `/profile` (очередь), `/universities`, карточка вуза
// и «Управление каталогом» целиком (настоящие файлы, границы сервера подменены) в четырёх режимах переключателя и границы файлов.
// Прежний вид проверяют прежние тесты и сравнение страниц с их прежними файлами (см. отчёт).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

import { searchHref } from "../src/components/staff/list-next/link-filters-model.ts";
import { universityListItem } from "../src/lib/university-list-item.ts";

const require = createRequire(import.meta.url);
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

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
      if (id.endsWith(".css")) return new Proxy({}, { get: (_target, key) => (typeof key === "string" && key !== "__esModule" ? key : undefined) });
      if (id.endsWith(".json")) return JSON.parse(read(id.startsWith(".") ? join(dirname(path), id) : join("src", id.slice(2))));
      if (id.endsWith(".png")) return { src: "/logo.png", width: 1843, height: 842 };
      if (id.endsWith(".webp")) return { __esModule: true, default: { src: `/media/${id.split("/").at(-1)}`, width: 640, height: 400 } };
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
const navigation = { useRouter: () => router, usePathname: () => "/profile", useSearchParams: () => new URLSearchParams(),
  notFound: () => { throw new Error("NEXT_NOT_FOUND"); }, redirect: (href) => { throw new Error(`NEXT_REDIRECT ${href}`); }, unstable_rethrow: (error) => { throw error; } };
const serverActions = new Proxy({}, { get: (_target, name) => (name === "__esModule" ? false : async () => ({ status: "unavailable" })) });
// `next/dynamic` вне сборки Next — версия для pages router (рисует пустоту); сборка подставляет версию для App Router, её и берём.
const browserStubs = { "next/link": link, "next/navigation": navigation, "next/image": { __esModule: true, default: () => null }, "next/dynamic": require("next/dist/shared/lib/app-dynamic") };
const { renderSettled } = require("./e2e/render-settled.cjs");
const { assertFlightProps } = require("./e2e/flight-props.cjs");

const fixtures = JSON.parse(execFileSync(process.execPath, [fileURLToPath(new URL("./e2e/students-next-fixtures.cjs", import.meta.url)), "--json"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }));
const text = (html) => html.replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ");

const ORG = "eeeeeeee-4444-4444-8444-000000000000";
const ME = "aaaaaaaa-1111-4111-8111-000000000001";
const actorOf = (over = {}) => ({
  authUserId: "bbbbbbbb-7777-4777-8777-000000000001", profileId: "bbbbbbbb-7777-4777-8777-000000000002", membershipId: ME, organizationId: ORG,
  displayName: "Администратор (синтетический)", systemRole: "admin", platformAccessVersion: 1, assignments: [], permissionKeys: [], email: "synthetic@example.invalid", presentationRole: null, ...over,
});
const ADMIN = actorOf();
const STAFF = actorOf({ systemRole: "staff", presentationRole: null, assignments: [{ label: "Сотрудник поступления", scope: { kind: "own", key: null, resourceKind: null } }],
  permissionKeys: ["case.read.full", "profile.read.full", "admissions.read", "catalog.read", "task.create", "staff.task.read"] });
const PREVIEW = actorOf({ presentationRole: "admissions" });
const cookiesOf = (value) => ({ cookies: async () => ({ get: (name) => (name === "evo_ui" && value !== undefined ? { name, value } : undefined) }) });

/* ---------------------------------------------------------------- общие правила списков */

test("поиск и фильтры: адрес поиска хранит вид и фильтры, пустое не пишет, страницу и открытую запись сбрасывает", () => {
  assert.equal(searchHref("/profile", "q", "Айд", { view: "active", direction: "CN", curator: null, stage: "" }), "/profile?view=active&direction=CN&q=%D0%90%D0%B9%D0%B4");
  assert.equal(searchHref("/universities", "q", "  ", { country: null, level: null }), "/universities", "пустой поиск и пустые поля — адрес без параметров");
  assert.equal(searchHref("/universities/manage", "q", "Fudan", {}), "/universities/manage?q=Fudan");
});

/* ---------------------------------------------------------------- модели «Студентов» */

const queueFix = fixtures.students.queue.inputs["view=active"];
const load = loader(browserStubs);
const model = load("src/components/staff/students-next/students-next-model.ts");
const view = load("src/components/staff/students/students-queue-view.ts");

test("строки таблицы «Студентов»: те же дела и порядок, что у чтения; сортировка по сроку: с датой, потом без даты, потом без шага", () => {
  const rows = model.studentRows(queueFix.read.page.rows);
  assert.deepEqual(rows.map((row) => row.id), queueFix.read.page.rows.map((row) => row.studentCaseId), "порядок чтения 241 не меняется");
  assert.equal(rows.length, 20);
  const byDue = [...rows].sort((a, b) => a.dueSort - b.dueSort);
  const rank = (row) => (row.row.nextAction === null ? 2 : row.row.nextActionDueOn === null ? 1 : 0);
  assert.deepEqual(byDue.map(rank), [...byDue.map(rank)].sort(), "ранг срока не нарушается сортировкой");
  assert.equal(rank(byDue.at(-1)), 2, "без шага — в конце");
  assert.ok(rows.every((row) => row.meta.length > 0 && row.name.length > 0));
  assert.equal(rows.find((row) => row.row.targetCountry === "Южная Корея").meta, "Южная Корея", "направления нет — страна из дела");
  assert.equal(rows.find((row) => row.name === "Айдана Сыдыкова").meta, "Китай · Бакалавриат");
});

test("плитки сроков: числа только из чтения чисел и только там, где ведётся шаг; пустые группы не рисуются; красное — просроченное", () => {
  const params = view.parseStudentsQueueParams({ view: "active" }, { admin: true, coverage: true }).params;
  const tiles = model.studentTiles(params, queueFix.read.counts);
  assert.deepEqual(tiles.map((tile) => tile.key), ["overdue", "today", "this_week", "no_step"]);
  assert.equal(tiles[0].tone, "danger");
  assert.equal(tiles[0].value, queueFix.read.counts.bands.overdue);
  assert.deepEqual(model.studentTiles(params, null), [], "нет чтения чисел — нет плиток (не нули)");
  const updated = view.parseStudentsQueueParams({ view: "active", sort: "updated" }, { admin: true, coverage: true }).params;
  assert.deepEqual(model.studentTiles(updated, queueFix.read.counts), [], "по обновлению групп по сроку нет");
  const closed = view.parseStudentsQueueParams({ view: "closed" }, { admin: true, coverage: true }).params;
  assert.deepEqual(model.studentTiles(closed, queueFix.read.counts), [], "у закрытых шаг не ведётся");
});

test("меню фильтров: «Направление», «Куратор», «Этап», «Сортировка» с теми же адресами и числами, что у прежней строки инструментов", () => {
  const params = view.parseStudentsQueueParams({ view: "active", direction: "CN" }, { admin: true, coverage: true }).params;
  const bar = model.studentsFilterBar(params, queueFix.read.counts, queueFix.curatorNames, true);
  assert.deepEqual(bar.menus.map((menu) => menu.key), ["direction", "curator", "stage", "sort"]);
  const direction = bar.menus[0];
  assert.equal(direction.valueLabel, "Китай");
  assert.equal(direction.options[0].href, "/profile?view=active", "«Все направления» снимает фильтр и остаётся в виде");
  assert.equal(direction.options.find((option) => option.key === "MY").href, "/profile?view=active&direction=MY");
  assert.ok(direction.options.slice(1).every((option) => typeof option.count === "number"), "числа — из чтения чисел");
  assert.equal(bar.resetHref, "/profile?view=active", "«Сбросить» убирает фильтры, вид остаётся");
  assert.equal(bar.menus[3].options.find((option) => option.key === "updated").href, "/profile?view=active&direction=CN&sort=updated");
  const noCounts = model.studentsFilterBar(params, null, [], false);
  assert.deepEqual(noCounts.menus.map((menu) => menu.key), ["direction", "stage", "sort"], "«Куратор» — только с правом назначать");
  assert.ok(noCounts.menus[0].options.every((option) => option.count === null || option.count === undefined), "нет чтения чисел — нет чисел");
  assert.deepEqual(model.studentsSearchHidden(params), { view: "active", direction: "CN", curator: null, stage: null, sort: null }, "поиск хранит вид и фильтры; прежнего `section` в адресе нет");
  const byDefault = view.parseStudentsQueueParams({}, { admin: true, coverage: true }).params;
  assert.deepEqual(model.studentsSearchHidden(byDefault), { view: null, direction: null, curator: null, stage: null, sort: null }, "вид по умолчанию в адрес не пишется");
});

/* ---------------------------------------------------------------- страница «Студентов»: переключатель */

/** Страница `/profile` с чтениями из сценария (`input`); границы сервера подменены, `isNextUi` и права — настоящие. */
const profilePage = (cookie, who, params, input, overrides = {}) => {
  const seen = { guards: [], queue: [], tasks: [], coverage: 0 };
  const stubs = {
    ...browserStubs,
    "next/headers": cookiesOf(cookie),
    "src/lib/platform-guards.ts": { requireV3PageActor: async (route) => { seen.guards.push(route); return who; } },
    "src/lib/v3/students-queue-source.ts": {
      readStudentsQueue: async (_actor, params) => { seen.queue.push(params); return input.read; },
      readStudentsOpenTasks: async (_actor, id) => { seen.tasks.push(id); return input.openTasks; },
      readStudentsHandoff: async () => input.handoff ?? null,
    },
    "src/lib/v3/students-coverage-source.ts": { loadStudentsCoverage: async () => { seen.coverage += 1; return input.coverage; } },
    "src/lib/platform-closure.ts": { readCaseClosure: async () => input.closure ?? null, readClosedLeads: async () => ({ rows: [] }) },
    "src/lib/server/student-portal-curator-options.ts": { listStudentPortalActiveCurators: async () => input.curatorNames.map((name) => ({ ...name })) },
    "src/lib/v3/profile-source.ts": {
      parseV3ProfileCaseDirectoryParams: () => ({ active: false }), readProfileTarget: async () => { throw new Error("not used"); }, readV3ProfileCaseDirectory: async () => { throw new Error("not used"); },
    },
    "src/lib/v3/case-agreement-source.ts": { readCaseAgreement: async () => null },
    "src/lib/v3/case-work-source.ts": { readCaseWork: async () => null },
    "src/lib/v3/pipeline-source.ts": { readPipelineOwnerOptions: async () => null, readPipelineStages: () => [] },
    "src/lib/v3/telephony-lead-calls-source.ts": { readLeadCalls: async () => null },
    "src/lib/v3/telephony-dial-source.ts": { readDialOptions: async () => ({ status: "off" }) },
    "src/lib/server/platform-staff-task-repository.ts": { readLeadTaskLinks: async () => ({ rows: [] }) },
    "src/components/staff/profile/LeadChannelFact.tsx": { LeadChannelFact: () => null },
    "src/components/staff/profile/LeadInterestFact.tsx": { LeadInterestFact: () => null },
    "src/components/staff/profile/WebsiteLeadSubmissions.tsx": { WebsiteLeadSubmissions: () => null },
    "src/components/staff/profile/ParentPhoneLookalikes.tsx": { ParentPhoneLookalikes: () => null },
    ...overrides,
  };
  const loadPage = loader(stubs);
  const element = () => loadPage("src/app/(staff)/profile/page.tsx").default({ searchParams: Promise.resolve(params) });
  // Новый вид страница подгружает лениво (`StudentsNextLazy`): рисуем, пока разметка не устоится.
  const run = async () => renderSettled(await element());
  return { run, seen, element };
};
const sceneOf = (group, key) => { const entry = group[key]; return { search: entry.search, input: entry.inputs[entry.search] }; };
const paramsOf = (search) => Object.fromEntries(new URLSearchParams(search));
const NEXT_MARKS = /data-testid="v3-students-next"|data-slot="data-table"/u;

test("страница «Студенты»: «Новый вид» — единственный вид любой роли (#1327): администратор, сотрудник, просмотр роли", async () => {
  const { search, input } = sceneOf(fixtures.students, "queue");
  const on = await profilePage("next", ADMIN, paramsOf(search), input).run();
  assert.match(on, /data-testid="v3-students-next"/);
  assert.match(on, /data-slot="data-table"/);
  assert.match(on, /<h1 [^>]*>Студенты/u);
  assert.equal([...on.matchAll(/<h1 /gu)].length, 1);
  assert.doesNotMatch(on, /data-testid="v3-student-case-table"|v3-queue-row/u, "прежней таблицы нет");
  assert.match(on, /Айдана Сыдыкова/u, "строки очереди — те же дела");
  // Свойства, которые страница отдаёт ленивому входу, проходят границу сервер → клиент: данные, не функции и не объекты классов.
  assertFlightProps((await profilePage("next", ADMIN, paramsOf(search), input).element()).props, "StudentsNextLazy");

  const noCookie = await profilePage(undefined, ADMIN, paramsOf(search), input).run();
  assert.match(noCookie, /data-testid="v3-students-next"/, "cookie больше нет — тот же новый вид");
  assert.doesNotMatch(noCookie, /data-testid="v3-student-case-table"/);

  const STAFF_SEARCH = "";
  for (const [label, who] of [["сотрудник", STAFF], ["администратор в просмотре роли", PREVIEW]]) {
    for (const cookie of ["next", undefined]) {
      const html = await profilePage(cookie, who, paramsOf(STAFF_SEARCH), sceneOf(fixtures.students, "mine").input).run();
      assert.match(html, NEXT_MARKS, `${label}, cookie=${cookie}: новый вид`);
      assert.doesNotMatch(html, /data-testid="v3-student-case-table"/u, `${label}, cookie=${cookie}: прежней таблицы нет`);
    }
  }
});

test("страница «Студенты»: чтения те же в обоих видах (маршрут, параметры очереди, задачи открытого дела), а состояния — отказ, ошибка, адрес — называются в новом виде", async () => {
  const { search } = sceneOf(fixtures.students, "queue");
  const withTasks = `${search}&open=cccccccc-2222-4222-8222-000000000001`;
  const openInput = fixtures.students.queue.inputs[withTasks];
  const seenBy = {};
  for (const cookie of ["next", undefined]) {
    const run = profilePage(cookie, ADMIN, paramsOf(withTasks), openInput);
    await run.run();
    seenBy[cookie ?? "off"] = run.seen;
    assert.deepEqual(run.seen.guards, ["/profile"], `cookie=${cookie}: тот же маршрут`);
    assert.equal(run.seen.queue.length, 1, `cookie=${cookie}: одно чтение очереди`);
    assert.deepEqual(run.seen.tasks, ["cccccccc-2222-4222-8222-000000000001"], `cookie=${cookie}: задачи открытого дела читаются`);
  }
  assert.deepEqual(seenBy.next.queue, seenBy.off.queue, "параметры очереди одни и те же");
  assert.ok(seenBy.next.queue[0].open === "cccccccc-2222-4222-8222-000000000001" && seenBy.next.queue[0].view === "active");
  const states = [
    ["forbidden", /Список студентов для вас недоступен\./u, /Обратитесь к администратору: повторная попытка не поможет\./u],
    ["page-error", /Не удалось загрузить список студентов\./u, /Повторить/u],
    ["invalid", /Не удалось применить фильтры\./u, /Сбросить фильтры/u],
    ["empty-mine", /Дел, требующих действия, нет/u, /Все в работе · 20/u],
  ];
  for (const [name, title, more] of states) {
    const scene = sceneOf({ s: fixtures.students.states[name] }, "s");
    // Адрес, который разбирает сама страница: «invalid» — несуществующее направление.
    const params = name === "invalid" ? { view: "active", direction: "ZZ" } : paramsOf(scene.search);
    const html = text(await profilePage("next", ADMIN, params, scene.input).run());
    assert.match(html, title, `${name}: что случилось — на виду`);
    assert.match(html, more, `${name}: что делать`);
    const legacy = text(await profilePage(undefined, ADMIN, params, scene.input).run());
    assert.doesNotMatch(legacy, /v3-students-next/u);
  }
  const noCounts = sceneOf({ s: fixtures.students.states["counts-unavailable"] }, "s");
  assert.match(text(await profilePage("next", ADMIN, paramsOf(noCounts.search), noCounts.input).run()), /Счётчики недоступны, список работает\. Повторить/u, "числа не выдуманы: «недоступны» названо");
});

test("страница «Нагрузка кураторов»: читается один раз теми же чтениями, строка — куратор", async () => {
  const curators = sceneOf({ c: fixtures.students.curators }, "c");
  const run = profilePage("next", ADMIN, paramsOf(curators.search), curators.input);
  const html = await run.run();
  assert.equal(run.seen.coverage, 1, "нагрузка кураторов читается один раз, тем же чтением");
  assert.match(html, /aria-label="Нагрузка кураторов"/u);
  assert.match(text(html), /Айгүл Осмонова/u);
});

test("срок в нагрузке кураторов: прошедший день назван проблемой, сегодняшний и будущий — нет; плановый возврат не помечается", () => {
  const { CoverageDueTime } = load("src/components/staff/profile/CoverageDueTime.tsx");
  const shown = (value, markPast = true) => renderToStaticMarkup(createElement(CoverageDueTime, { value, today: "2026-09-24", markPast }));
  assert.match(text(shown({ due_on: "2026-09-21", due_at: null })), /21\.09 прошёл 3 дн/u);
  assert.match(shown({ due_on: "2026-09-21", due_at: null }), /data-due="overdue"/u);
  assert.match(text(shown({ due_on: null, due_at: "2026-09-22T20:00:00Z" })), /23\.09 02:00 · Бишкек прошёл 1 дн/u, "день считается по Бишкеку");
  for (const value of [{ due_on: "2026-09-24", due_at: null }, { due_on: "2026-10-01", due_at: null }, { due_on: null, due_at: "2026-09-24T03:00:00Z" }]) {
    assert.doesNotMatch(shown(value), /data-due|прошёл|text-danger/u);
  }
  assert.doesNotMatch(shown({ due_on: "2026-09-01", due_at: null }, false), /прошёл|text-danger/u);
  // С часами сервера (11:00 Бишкек) срок со временем, прошедший сегодня, — «прошёл», как в «Задачах»; будущий — нет.
  const clocked = (value) => renderToStaticMarkup(createElement(CoverageDueTime, { value, today: "2026-09-24", nowIso: "2026-09-24T05:00:00Z", markPast: true }));
  assert.match(text(clocked({ due_on: null, due_at: "2026-09-24T03:00:00Z" })), /24\.09 09:00 · Бишкек прошёл /u);
  assert.match(clocked({ due_on: null, due_at: "2026-09-24T03:00:00Z" }), /data-due="overdue"/u);
  assert.doesNotMatch(clocked({ due_on: null, due_at: "2026-09-24T08:00:00Z" }), /data-due|прошёл|text-danger/u);
  assert.doesNotMatch(clocked({ due_on: "2026-09-24", due_at: null }), /data-due|прошёл|text-danger/u, "срок на весь день сегодня ещё не прошёл");
});

test("прежний адрес EVO Docs (`?section=docs`, с видом и поиском) — страница «Студенты» (17.11.2026): та же очередь, один заход на чтение", async () => {
  const { search, input } = sceneOf(fixtures.students, "queue");
  assert.equal(search, "view=active");
  // Страница разбирает адрес сама: `section=docs` вместе с видом вкладки EVO Docs уходит переадресацией на чистый адрес очереди.
  for (const [params, target] of [
    [{ section: "docs" }, "/profile"],
    [{ section: "docs", view: "review" }, "/profile"],
    [{ section: "docs", view: "program", q: "Ким", direction: "MY" }, "/profile?q=%D0%9A%D0%B8%D0%BC&direction=MY"],
  ]) {
    const run = profilePage("next", ADMIN, params, input);
    await assert.rejects(run.run(), (error) => error.message.includes(`NEXT_REDIRECT ${target}`) || error.digest?.includes(target) === true, JSON.stringify(params));
    assert.equal(run.seen.queue.length, 0, `${JSON.stringify(params)}: до переадресации очередь не читается`);
  }
  // Тот же вид без `section` рисует обычных «Студентов».
  const html = await profilePage("next", ADMIN, { view: "active" }, input).run();
  assert.match(html, /<h1 [^>]*>Студенты/u);
  assert.doesNotMatch(html, /EVO Docs|Документы дела|Документы программ|Комплекты/u);
});

/* ---------------------------------------------------------------- «Воронка поступления»: прежние адреса очередей проверки */

/** Страница доски с подменёнными границами сервера и клиентскими частями: нужны только её решения (переадресация, 404, части шапки). */
const boardPage = (params, who = ADMIN, directions = [], data = {}) => {
  const seen = { board: 0, curators: 0, directions: 0, country: undefined, direction: undefined, query: undefined, facts: 0 };
  const part = (name) => ({ [name]: (props) => createElement("div", { "data-part": name, ...Object.fromEntries(Object.keys(props).filter((key) => typeof props[key] === "string").map((key) => [`data-${key}`, props[key]])) }) });
  const stubs = {
    ...browserStubs,
    "src/lib/platform-guards.ts": { requireV3PageActor: async () => who },
    "src/lib/platform-admissions-pipeline.ts": { readAdmissionsPipelineBoard: async (_actor, input) => {
      seen.board += 1; seen.country = input.country; seen.direction = input.direction; seen.query = input.query; return { rows: data.rows ?? [], truncated: false };
    } },
    "src/lib/v3/case-tags-source.ts": {
      readCaseTagOptions: async () => data.tagOptions ?? [],
      readAdmissionsBoardFacts: async () => { seen.facts += 1; return data.facts === undefined ? new Map() : data.facts; },
    },
    "src/lib/v3/staff-own-directions-source.ts": { readStaffOwnDirections: async () => { seen.directions += 1; return directions; } },
    "src/lib/server/student-portal-curator-options.ts": { listStudentPortalActiveCurators: async () => { seen.curators += 1; return []; } },
    "src/lib/v3/admissions-direct-student-source.ts": { readAdmissionsDirectCuratorOptions: async () => ({ options: [], withoutCurator: true }) },
    "src/components/staff/admissions-pipeline-next/AdmissionsPipelineNextLazy.tsx": part("AdmissionsPipelineNextLazy"),
    "src/components/staff/admissions/AddStudent.tsx": part("AddStudent"),
    "src/components/staff/board/BoardInstantSearch.tsx": { ...part("BoardInstantSearch"), ...part("LiveFilterPanel") },
    "src/components/staff/board/BoardToolbar.tsx": { ...part("BoardFilters"), ...part("NavigateSelect") },
  };
  const element = () => loader(stubs)("src/app/(staff)/admissions-pipeline/page.tsx").default({ searchParams: Promise.resolve(params) });
  return { seen, element };
};

test("«Воронка поступления»: прежние адреса `?view=documents|packages` ведут на доску без параметров, чужой `view` — 404; очередей проверки в шапке нет", async () => {
  for (const view of ["documents", "packages"]) {
    for (const extra of [{}, { q: "Ким", tab: "visa", country: "CN" }]) {
      const run = boardPage({ view, ...extra });
      await assert.rejects(run.element(), (error) => error.message === "NEXT_REDIRECT /admissions-pipeline", `${view} ${JSON.stringify(extra)}`);
      assert.deepEqual([run.seen.board, run.seen.curators, run.seen.directions], [0, 0, 0], `${view}: переадресация раньше любых чтений`);
    }
  }
  await assert.rejects(boardPage({ view: "other" }).element(), /NEXT_NOT_FOUND/u, "чужое значение — 404, как раньше");
  await assert.rejects(boardPage({ view: ["documents", "packages"] }).element(), /NEXT_NOT_FOUND/u, "повторённый ключ — 404, как раньше");
  // Сама доска: одно чтение доски, ни очередей документов и комплектов, ни ссылок-счётчиков в шапке; «Добавить студента» — единственное в шапке.
  const run = boardPage({}, STAFF);
  const board = await run.element();
  assert.equal(run.seen.board, 1);
  assert.equal(board.props.actions, null, "у сотрудника без права добавлять студентов шапка пуста: ссылок «Документы на проверку» и «Комплекты на проверку» нет");
  const withAdd = await boardPage({}, ADMIN).element();
  assert.equal(withAdd.props.actions?.type.name, "AddStudent", "у Admin в шапке одно «Добавить студента», без обёртки для ссылок");
  assert.doesNotMatch(read("src/app/(staff)/admissions-pipeline/page.tsx"), /readStaffApplication|Очереди на проверку|document\.read\.full|section=docs/u);
});

test("«Воронка поступления» — одна доска (владелец, 15.12.2026): вкладок нет, прежний `?tab=` ведёт на ту же доску без него, чужой — 404", async () => {
  for (const [params, target] of [
    [{ tab: "visa" }, "/admissions-pipeline"],
    [{ tab: "admission" }, "/admissions-pipeline"],
    [{ tab: "visa", country: "CN", q: "Ким", tag: ["aaaaaaaa-1111-4111-8111-0000000000a1", "aaaaaaaa-1111-4111-8111-0000000000b2"], stage: "visa" },
      "/admissions-pipeline?country=CN&q=%D0%9A%D0%B8%D0%BC&tag=aaaaaaaa-1111-4111-8111-0000000000a1&tag=aaaaaaaa-1111-4111-8111-0000000000b2&stage=visa"],
  ]) {
    const run = boardPage(params);
    await assert.rejects(run.element(), (error) => error.message === `NEXT_REDIRECT ${target}`, JSON.stringify(params));
    assert.deepEqual([run.seen.board, run.seen.directions], [0, 0], `${JSON.stringify(params)}: переадресация раньше чтений`);
  }
  await assert.rejects(boardPage({ tab: "other" }).element(), /NEXT_NOT_FOUND/u, "чужая вкладка — 404, как раньше");
  await assert.rejects(boardPage({ tab: ["visa", "visa"] }).element(), /NEXT_NOT_FOUND/u, "повторённый ключ — 404");
  const board = await boardPage({ country: "CN" }).element();
  assert.equal(board.props.tabs, undefined, "доске не передаются вкладки");
  assert.equal(board.props.tab, undefined);
});

/** Меню «Страна» панели фильтров доски: пункты с адресами и отметкой выбранного. */
function boardToolbarPart(board, match) {
  const find = (node) => {
    if (!node || typeof node !== "object") return null;
    if (Array.isArray(node)) return node.map(find).find(Boolean) ?? null;
    if (match(node)) return node;
    return find(node.props?.children);
  };
  return find(board.props.toolbar);
}
const boardFilterPanel = (board) => boardToolbarPart(board, (node) => Array.isArray(node.props?.menus));
const boardCountryMenu = (board) => boardFilterPanel(board).props.menus.find((menu) => menu.key === "country");

test("«Воронка поступления» открывается страной куратора (направление в карточке), явная страна в адресе главнее (04.12.2026)", async () => {
  // Куратор Малайзии без `country=`: доска читается по Малайзии, ссылки несут MY, «Все страны» — явное `country=all`.
  const my = boardPage({}, STAFF, ["MY"]);
  const myBoard = await my.element();
  assert.equal(my.seen.country, "MY");
  assert.equal(my.seen.directions, 1);
  assert.deepEqual(myBoard.props.query, { q: null, country: "MY", curator: null, countryParam: "MY", filterParams: [] });
  const myMenu = boardCountryMenu(myBoard);
  assert.equal(myMenu.options.find((option) => option.selected).key, "MY");
  assert.equal(myMenu.options.find((option) => option.key === "all").href, "/admissions-pipeline?country=all");
  assert.equal(myMenu.options.find((option) => option.key === "CN").href, "/admissions-pipeline?country=CN");
  // Поиск отправляет страну явно: найденное остаётся в выбранной стране, а не «прыгает» обратно к умолчанию.
  const hiddenCountry = (board) => {
    const search = boardToolbarPart(board, (node) => node.type?.name === "BoardInstantSearch");
    const inputs = [search.props.hidden.props.children].flat(2).filter(Boolean);
    return inputs.find((input) => input.props.name === "country")?.props.value ?? null;
  };
  assert.equal(hiddenCountry(myBoard), "MY");
  // Куратор Китая — Китай.
  const cn = boardPage({}, STAFF, ["CN"]);
  assert.equal((await cn.element()).props.query.country, "CN");
  assert.equal(cn.seen.country, "CN");
  // Куратор Европы (17.12.2026) — весь раздел «Европа»: доска читается по направлению, ссылки несут EUROPE.
  const eu = boardPage({}, STAFF, ["EUROPE"]);
  const euBoard = await eu.element();
  assert.deepEqual([eu.seen.country, eu.seen.direction], [null, "EUROPE"]);
  assert.deepEqual(euBoard.props.query, { q: null, country: "EUROPE", curator: null, countryParam: "EUROPE", filterParams: [] });
  const euMenu = boardCountryMenu(euBoard);
  assert.equal(euMenu.options.find((option) => option.selected).key, "EUROPE");
  // Меню: «Европа» — после стран вне её, под ней пять стран со сдвигом; страна внутри читается по стране дела.
  assert.deepEqual(euMenu.options.map((option) => [option.key, option.label, option.nested === true]), [
    ["all", "Все страны", false], ["CN", "Китай", false], ["MY", "Малайзия", false], ["AE", "ОАЭ", false], ["TR", "Турция", false],
    ["EUROPE", "Европа", false], ["IT", "Италия", true], ["CZ", "Чехия", true], ["PL", "Польша", true], ["AT", "Австрия", true],
    ["DE", "Германия", true],
  ]);
  assert.equal(euMenu.options.find((option) => option.key === "IT").href, "/admissions-pipeline?country=IT");
  const italy = boardPage({ country: "IT" }, STAFF, ["EUROPE"]);
  await italy.element();
  assert.deepEqual([italy.seen.country, italy.seen.direction, italy.seen.directions], ["IT", null, 0]);
  const europe = boardPage({ country: "EUROPE" }, ADMIN, []);
  assert.equal((await europe.element()).props.query.countryParam, "EUROPE");
  assert.deepEqual([europe.seen.country, europe.seen.direction], [null, "EUROPE"]);
  // Без страны (нет направлений или их несколько): все страны, адреса прежние.
  for (const directions of [[], ["CN", "MY"]]) {
    const run = boardPage({}, ADMIN, directions);
    const board = await run.element();
    assert.equal(run.seen.country, null, JSON.stringify(directions));
    assert.deepEqual(board.props.query, { q: null, country: null, curator: null, countryParam: null, filterParams: [] }, JSON.stringify(directions));
    const menu = boardCountryMenu(board);
    assert.equal(menu.options.find((option) => option.selected).key, "all");
    assert.equal(menu.options.find((option) => option.key === "all").href, "/admissions-pipeline", "у сотрудника без страны «Все страны» — без параметра");
  }
  // Явный выбор в адресе главнее страны куратора, и направления тогда не читаются.
  const explicit = boardPage({ country: "CN" }, STAFF, ["MY"]);
  assert.equal((await explicit.element()).props.query.country, "CN");
  assert.deepEqual([explicit.seen.country, explicit.seen.directions], ["CN", 0]);
  const all = boardPage({ country: "all" }, STAFF, ["MY"]);
  const allBoard = await all.element();
  assert.deepEqual([all.seen.country, all.seen.directions], [null, 0]);
  assert.deepEqual(allBoard.props.query, { q: null, country: null, curator: null, countryParam: "all", filterParams: [] });
  assert.equal(hiddenCountry(allBoard), "all", "и поиск тоже");
  assert.equal(hiddenCountry(await boardPage({}, ADMIN, []).element()), null, "у сотрудника без страны поиск без параметра, как раньше");
  await assert.rejects(boardPage({ country: "XX" }, STAFF, ["MY"]).element(), /NEXT_NOT_FOUND/u, "чужая страна — 404, как раньше");
  // «Сбросить»: страна куратора по умолчанию — не фильтр; выбранная в адресе страна — фильтр, сброс ведёт к доске без параметров.
  assert.equal(boardFilterPanel(myBoard).props.resetHref, null, "страна по умолчанию «Сбросить» не включает");
  assert.equal(boardFilterPanel(await boardPage({ country: "CN" }, STAFF, ["MY"]).element()).props.resetHref, "/admissions-pipeline");
  assert.equal(boardFilterPanel(allBoard).props.resetHref, "/admissions-pipeline", "«все страны», выбранные в адресе, — фильтр");
  // Поиск (04.12.2026) отбирает карточки на клиенте: доска читается без запроса, а «Сбросить» в панели снимает и его.
  const searched = boardPage({ q: "Ким" }, STAFF, ["MY"]);
  assert.equal(boardFilterPanel(await searched.element()).props.resetHref, "/admissions-pipeline");
  assert.deepEqual([searched.seen.board, searched.seen.country, searched.seen.query], [1, "MY", null]);
  assert.equal(boardFilterPanel(await boardPage({ q: "Ким" }, ADMIN, []).element()).props.resetHref, "/admissions-pipeline");
});

/* ---------------------------------------------------------------- «Университеты»: список, карточка, управление, рамка вложенных страниц */

const CATALOGUE = ["malaysia", "china", "turkey"]
  .flatMap((name) => JSON.parse(read(`src/lib/server/university-catalog-reviewed-${name}.json`)))
  .map((entry, index) => ({ id: `57ce9b97-43fb-4563-9c61-${String(index + 1).padStart(12, "0")}`, version: 1, publishedAt: "2026-09-10T00:00:00+00:00", content: entry.content, key: entry.key }));
const published = CATALOGUE.map(({ id, version, publishedAt, content }) => ({ id, version, publishedAt, content }));
const MANAGER = actorOf({ systemRole: "staff", assignments: [{ label: "Сотрудник поступления", scope: { kind: "own", key: null, resourceKind: null } }], permissionKeys: ["catalog.read", "catalog.import.manage", "case.read.full", "admissions.read"] });
process.env.NEXT_PUBLIC_SUPABASE_URL ??= "https://supabase.evoadmissions.com";
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??= "sb_publishable_synthetic_for_tests";

const universityStubs = (cookie, who, overrides = {}) => ({
  ...browserStubs,
  "next/headers": cookiesOf(cookie),
  "src/lib/platform-guards.ts": { requireV3PageActor: async () => who },
  "src/lib/v3/university-source.ts": {
    readWholeStaffCatalogue: async () => published.map(universityListItem),
    readStaffUniversityCatalogue: async () => ({ kind: "complete", items: published.map(universityListItem) }),
    readStaffUniversityCountries: async () => ({ countries: [...new Set(published.map((item) => item.content.country))].sort() }),
    readStaffUniversities: async (_actor, _filters, id) => ({ items: published.filter((item) => item.id === id), nextOffset: null }),
    readUniversityDrafts: async () => [], readUniversityBatchSnapshot: async () => [], reviewedUniversityTemplates: () => CATALOGUE.slice(0, 6).map(({ key, content }) => ({ key, content })),
    readUniversityManageDraftPage: async () => ({ items: [{ id: "dddddddd-7777-4777-8777-000000000001", baseVersion: 2, content: published[0].content }], nextCursor: null }),
  },
  "src/lib/v3/catalog-geography-source.ts": {
    canManageCatalogGeography: (actor) => actor.systemRole === "admin" && actor.presentationRole === null, canConfirmAgencyCosts: () => true,
    readStaffCatalogGeography: async () => ({ cities: [], countries: [], rates: [] }), geographyPhotoBase: () => null,
    readStaffInstitutionGeography: async () => ({ cities: [], countries: [], rates: [] }),
    readStaffCatalogGeographyBrowse: async () => ({ cities: [], institutions: [] }),
    readStaffCountryPhotos: async () => new Map([["CN", { path: "geography/countries/cn-0123456789ab.jpg", width: 2000, height: 1333 }]]),
  },
  "src/components/staff/universities/geography/UniversityGeographyPanel.tsx": { UniversityGeographyPanel: () => createElement("section", { "data-testid": "geography-panel" }, "Город и стоимость") },
  "src/components/staff/universities/geography/FxRates.tsx": { FxRates: () => createElement("section", { "data-testid": "fx-rates" }, "Курсы") },
  "src/lib/server/university-catalog-batch.ts": { universityBatchRows: () => [] },
  "src/lib/platform-university-form-actions.ts": serverActions, "src/lib/platform-university-form-management-actions.ts": serverActions,
  "src/lib/platform-university-catalog-actions.ts": serverActions, "src/lib/platform-catalog-geography-actions.ts": serverActions,
  ...overrides,
});
const universityPage = (path, cookie, who, params = {}, extra = {}) => {
  const load = loader(universityStubs(cookie, who, extra));
  const element = () => load(`src/app/(staff)/universities/${path}`).default({ searchParams: Promise.resolve(params), params: Promise.resolve({ id: params.__id }) });
  return { element, run: async () => renderSettled(await element()) };
};
// Переключателя нет (#1327): новый вид у всех четырёх режимов; cookie и роль меняют только права, не вид.
const MODES = [["администратор с cookie", "next", ADMIN, true], ["администратор без cookie", undefined, ADMIN, true],
  ["сотрудник с cookie", "next", MANAGER, true], ["администратор в просмотре роли с cookie", "next", PREVIEW, true]];

test("«Университеты»: карточки у каждой роли; «Города», «Курсы валют» и «Управлять каталогом» в «…» — только тому, у кого есть право", async () => {
  for (const [label, cookie, who] of MODES) {
    const run = universityPage("page.tsx", cookie, who);
    const html = await run.run(), { props } = await run.element();
    assert.match(html, /data-testid="v3-universities-next"/u, label);
    assertFlightProps(props, "UniversitiesListNextLazy");
    assert.match(html, /<a [^>]*href="\/universities\/57ce9b97-43fb-4563-9c61-\d{12}"[^>]*>/u, "название — ссылка на карточку");
    assert.match(html, /aria-label="Поиск университетов"/u);
    const manages = who !== PREVIEW; // просмотр роли управлять не может
    assert.deepEqual(props.links.map((link) => link.href), ["/universities/country", ...(manages ? ["/universities/cities", "/universities/rates", "/universities/manage"] : [])], label);
    const ids = new Set([...html.matchAll(/data-university-row="([^"]+)"/gu)].map((match) => match[1]));
    assert.ok(ids.size > 0 && ids.size <= 24, "не больше одной страницы");
  }
  const filtered = universityPage("page.tsx", "next", ADMIN, { country: "MY", level: "bachelor" });
  const html = await filtered.run(), { props } = await filtered.element();
  assert.match(html, /aria-label="Страна: Малайзия"/u);
  assert.match(html, /href="\/universities\?level=bachelor"[^>]*aria-label="Убрать фильтр: Страна: Малайзия"|aria-label="Убрать фильтр: Страна: Малайзия"[^>]*href="\/universities\?level=bachelor"/u);
  assert.match(html, /aria-label="Убрать фильтр: Уровень: Бакалавриат"/u);
  assert.ok(props.links.some((link) => link.label === "Малайзия на карте" && link.href === "/universities/country/MY?view=map"), "карта выбранной страны — в «…»");
  // Меню: «Все …» первым, у вариантов — число вузов; город сбрасывается вместе со страной.
  const inCity = (await universityPage("page.tsx", "next", ADMIN, { country: "CN", city: props.menus.length ? "~" : "" }).element()).props;
  const country = inCity.menus.find((menu) => menu.key === "country");
  assert.ok(country.options.every((option) => !/city=/u.test(option.href)), "другая страна — без прежнего города");
  assert.ok(country.options.slice(1).every((option) => option.count > 0));
  const failing = universityStubs("next", ADMIN, { "src/lib/v3/university-source.ts": { readWholeStaffCatalogue: async () => { throw new Error("db"); }, readStaffUniversityCatalogue: async () => { throw new Error("db"); }, readStaffUniversityCountries: async () => ({ countries: [] }) } });
  const broken = await loader(failing)("src/app/(staff)/universities/page.tsx").default({ searchParams: Promise.resolve({}) });
  assert.match(text(await renderSettled(broken)), /Не удалось загрузить каталог\. Обновите страницу\. Это не означает, что опубликованных университетов нет\./u, "ошибка чтения — на виду");
  assert.ok(broken.props.links.some((link) => link.key === "manage"), "меню «…» остаётся и без каталога");
});

test("«Университеты»: ничего не нашлось и страница за концом — подсказка и куда идти; неизвестный фильтр в адресе — 404", async () => {
  const empty = async (params) => (await universityPage("page.tsx", "next", ADMIN, params).element()).props;
  const nothing = await empty({ q: "такого вуза нет" });
  assert.deepEqual([nothing.cards.length, nothing.found, nothing.empty.title, nothing.empty.action.href], [0, "0 вузов", "Ничего не нашлось", "/universities"]);
  const past = await empty({ country: "MY", offset: "960" });
  assert.equal(past.cards.length, 0);
  assert.equal(past.empty.title, "На этой странице университетов нет");
  assert.match(past.empty.action.href, /^\/universities\?country=MY(?:&offset=\d+)?$/u, "«К предыдущей странице» ведёт на последнюю настоящую");
  for (const params of [{ city: "Шанхай" }, { language: "Английский" }, { page: "2" }]) await assert.rejects(empty(params), JSON.stringify(params));
});

test("«Университеты по странам»: фото из портала, нет его в базе — снимок из проекта, нет нигде — место той же высоты; сбой чтения оставляет страны на месте", async () => {
  const cards = (html) => [...html.matchAll(/<li data-country="([A-Z]{2})"[\s\S]*?<\/li>/gu)].map(([card, code]) => ({ code, card, words: text(card).trim() }));
  const shown = cards(await universityPage("country/page.tsx", "next", ADMIN).run());
  assert.deepEqual(shown.map((item) => item.code), ["CN", "MY", "TR"], "порядок стран продукта");
  assert.match(shown[0].card, /<img [^>]*src="[^"]*\/portal-university-photos\/geography\/countries\/cn-0123456789ab\.jpg"[^>]*alt=""|<img [^>]*alt=""[^>]*src="[^"]*\/geography\/countries\/cn-0123456789ab\.jpg"/u);
  assert.match(shown[0].card, /href="\/universities\/country\/CN"/u);
  assert.ok(shown.every((item) => /\d+ вуз/u.test(item.words)), "число вузов у каждой страны");
  const stubs = universityStubs("next", ADMIN);
  const geography = { ...stubs["src/lib/v3/catalog-geography-source.ts"], readStaffCountryPhotos: async () => { throw new Error("no function yet"); } };
  const without = cards(await universityPage("country/page.tsx", "next", ADMIN, {}, { "src/lib/v3/catalog-geography-source.ts": geography }).run());
  assert.deepEqual(without.map((item) => item.words), shown.map((item) => item.words), "база без функции: те же страны и числа, только без снимков");
  assert.ok(without.every((item) => !/cn-0123456789ab/u.test(item.card)));

  const catalogue = { ...stubs["src/lib/v3/university-source.ts"], readStaffUniversityCountries: async () => ({ countries: ["CN", "FR", "PL", "SE"] }) };
  const mixed = cards(await universityPage("country/page.tsx", "next", ADMIN, {}, { "src/lib/v3/university-source.ts": catalogue }).run());
  const source = (item) => item.card.match(/<img [^>]*src="([^"]+)"/u)?.[1].split("/").at(-1) ?? null;
  assert.deepEqual(Object.fromEntries(mixed.map((item) => [item.code, source(item)])), { CN: "cn-0123456789ab.jpg", PL: "pl.webp", FR: "fr.webp", SE: null });
});

test("«Университеты»: карточка вуза — программы без наборов; права на управление и панель города — те же", async () => {
  const id = CATALOGUE.find((item) => item.key === "utm").id;
  for (const [label, cookie, who, isNext] of MODES) {
    const run = universityPage("[id]/page.tsx", cookie, who, { __id: id });
    const html = await run.run();
    assert.equal(/data-testid="v3-university-next"/u.test(html), isNext, label);
    assert.equal(/<article[^>]*data-program/u.test(html), !isNext, `${label}: прежние программы — article`);
    if (isNext) {
      assertFlightProps((await run.element()).props, "UniversityDetailNextLazy");
      assert.equal([...html.matchAll(/<h1 /gu)].length, 1);
      assert.match(html, /<section[^>]*data-program=/u, "программа — раздел карточки");
      assert.doesNotMatch(html, /aria-label="Наборы: |Срок подачи/u, "наборов в каталоге нет: таблицы наборов на карточке нет");
      if (who === ADMIN) {
        assert.match(html, /data-testid="geography-panel"/u, "панель города и стоимости — прежняя, под карточкой");
        assert.match(html, /data-testid="university-manage-menu"/u, "управление каталогом — меню «⋯»");
      } else assert.doesNotMatch(html, /data-testid="geography-panel"/u, `${label}: панель города — только редактору`);
      assert.doesNotMatch(html, /<a [^>]*target="_blank"(?![^>]*rel="noopener noreferrer")/u, "внешние ссылки — в новой вкладке и безопасно");
    }
  }
  const staff = text(await universityPage("[id]/page.tsx", "next", STAFF, { __id: id }).run());
  assert.doesNotMatch(staff, /Предложить обновление|Бланки университета|university-manage-menu/u, "без права управлять — без кнопок управления");
  await assert.rejects(universityPage("[id]/page.tsx", "next", ADMIN, { __id: "not-a-uuid" }).run(), /NEXT_NOT_FOUND/u);
});

test("«Управление каталогом» и вложенные страницы: индекс и рамка — в новом виде; редакторы и формы внутри прежние", async () => {
  for (const [label, cookie, who, isNext] of MODES.slice(0, 2)) {
    const html = await universityPage("manage/page.tsx", cookie, who).run();
    assert.equal(/data-testid="manage-template-groups"/u.test(html), true, label);
    assert.equal(/data-testid="v3-universities-next"/u.test(html), isNext, label);
    assert.doesNotMatch(html, /id="manage-pending-heading"/u, `${label}: прежнего индекса нет`);
    if (isNext) assert.match(html, /На проверке[\s\S]*Проверить[\s\S]*Подготовленные сведения из открытых источников/u);
  }
  const draft = await universityPage("manage/page.tsx", "next", ADMIN, { draft: "dddddddd-7777-4777-8777-000000000001" }, {
    "src/lib/v3/university-source.ts": { ...universityStubs("next", ADMIN)["src/lib/v3/university-source.ts"],
      readUniversityDrafts: async () => [{ id: "dddddddd-7777-4777-8777-000000000001", content: published[0].content, baseVersion: 2, reviewKind: "content", reason: "Проверка" }] },
  }).run();
  assert.match(draft, /data-testid="v3-universities-next"/u, "проверка черновика — в рамке нового вида");
  assert.match(draft, /Проверка: /u);
  const rates = await universityPage("rates/page.tsx", "next", ADMIN).run();
  assert.match(rates, /data-testid="v3-universities-next"[\s\S]*data-testid="fx-rates"/u, "курсы валют — прежняя форма в новой рамке");
  assert.match(await universityPage("rates/page.tsx", undefined, ADMIN).run(), /v3-universities-next/u, "cookie больше нет");
  // Права страницы управления не зависят от вида: сотрудник с правом видит новый индекс, просмотр роли отказан.
  const manager = await universityPage("manage/page.tsx", "next", MANAGER).run();
  assert.match(manager, /data-testid="v3-universities-next"/u);
  assert.doesNotMatch(manager, /id="manage-pending-heading"/u);
  await assert.rejects(universityPage("manage/page.tsx", "next", PREVIEW).run(), /NEXT_REDIRECT \/access-denied/u);
  await assert.rejects(universityPage("manage/page.tsx", "next", STAFF).run(), /NEXT_REDIRECT \/access-denied/u);
});

test("«Управление каталогом»: шаблоны разбираются только там, где нужны (индекс, шаблон, пакет), не в «новом», «номерах наборов», правке и черновике", async () => {
  const calls = async (params) => {
    let count = 0;
    const base = universityStubs("next", ADMIN)["src/lib/v3/university-source.ts"];
    const html = await universityPage("manage/page.tsx", "next", ADMIN, params, {
      "src/lib/v3/university-source.ts": { ...base, reviewedUniversityTemplates: () => { count += 1; return base.reviewedUniversityTemplates(); },
        readUniversityDrafts: async () => [{ id: "dddddddd-7777-4777-8777-000000000001", content: published[0].content, baseVersion: 2, reviewKind: "content", reason: "Проверка" }] },
    }).run();
    return { count, html };
  };
  assert.equal((await calls({ new: "1" })).count, 0, "«новый университет»: шаблоны не нужны");
  assert.equal((await calls({ edit: published[0].id })).count, 0, "правка карточки: шаблоны не нужны");
  assert.equal((await calls({ draft: "dddddddd-7777-4777-8777-000000000001" })).count, 0, "черновик: шаблоны не нужны");
  assert.equal((await calls({})).count, 1, "индекс управления: один разбор");
  assert.equal((await calls({ batch: "1" })).count, 1, "пакет: один разбор");
  const first = CATALOGUE[0];
  const template = await calls({ template: first.key });
  assert.equal(template.count, 1, "шаблон: один разбор");
  assert.ok(template.html.includes(first.content.name.replace(/&/g, "&amp;")), "форма шаблона получает содержимое найденного шаблона");
});

/* ---------------------------------------------------------------- исправления после независимой проверки потока (27.10.2026) */

test("Esc в панели-листе: окно или всплывающее окно поверх закрываются первыми, поле панели — выход из поля, иначе закрывается панель", () => {
  const { sheetEscapeStep } = load("src/components/staff/panel/sheet-escape.ts");
  const step = (state) => sheetEscapeStep({ modal: false, popover: false, typing: false, inSheet: true, ...state });
  assert.equal(step({}), "close", "Esc вне поля закрывает панель");
  assert.equal(step({ typing: true }), "leave-field", "в поле панели первая Esc выводит из поля, введённое остаётся");
  assert.equal(step({ modal: true }), "modal", "«Завершить дело» и «Новая задача» закрываются первыми");
  assert.equal(step({ modal: true, typing: true }), "modal", "поле в окне поверх панели — тоже закрывается окно, а не панель");
  assert.equal(step({ popover: true, typing: true }), "popover");
  for (const file of ["StudentSheetHost", "CuratorsNext"]) {
    assert.match(read(`src/components/staff/students-next/${file}.tsx`), /onEscapeKeyDown=\{sheetEscape\}/u, `${file}: панель отдаёт Esc правилам боковой панели`);
  }
  assert.match(read("src/components/kit/DetailSheet.tsx"), /onEscapeKeyDown=\{onEscapeKeyDown\}/u, "набор виджетов отдаёт Esc странице");
});

test("«+ Задача» в панели: диалог оболочки открывают, только пока он есть; сама панель его не открывает поверх себя", () => {
  const context = load("src/components/staff/tasks/task-composer-context.tsx");
  assert.equal(context.taskComposerAvailable(), false, "диалога оболочки нет — ссылка ведёт на создание в «Задачах»");
  const calls = [];
  const unregister = context.registerTaskComposerOpener((value) => calls.push(value));
  assert.equal(context.taskComposerAvailable(), true);
  assert.equal(context.openTaskComposer({ title: "x" }), true);
  assert.deepEqual(calls, [{ title: "x" }]);
  unregister();
  assert.equal(context.taskComposerAvailable(), false);
  assert.doesNotMatch(read("src/components/staff/students-next/StudentSheetSections.tsx"), /openTaskComposer/u, "панель не зовёт диалог оболочки сама: поверх модальной панели он не принимает касаний");
  const host = read("src/components/staff/students-next/StudentSheetHost.tsx");
  assert.match(host, /taskComposerAvailable\(\)/u);
  assert.match(host, /onCloseAutoFocus=\{afterClose\}/u, "диалог открывается, когда панель ушла");
});

test("телефон: «Сигналы» остаются среди трёх полей карточки в любом виде очереди, «Этап» на карточке не нужен (он в панели)", () => {
  const { studentColumns } = load("src/components/staff/students-next/student-columns.tsx");
  for (const curatorColumn of [true, false]) {
    const shown = studentColumns(curatorColumn).filter((column) => column.meta?.mobile !== "hide");
    const title = shown.find((column) => column.meta?.mobile === "title");
    const card = shown.filter((column) => column !== title).slice(0, 3).map((column) => column.id);
    assert.ok(card.includes("signals"), `${curatorColumn ? "с колонкой «Куратор»" : "«Мои»"}: на карточке ${card.join(", ")}`);
    assert.ok(card.includes("step") && !card.includes("stage"));
  }
});

test("списки «Нового вида» с клавишами очереди: «Студенты» и «Нагрузка кураторов» стоят в `data-queue-list`", async () => {
  assert.match(read("src/components/staff/students-next/StudentsTable.tsx"), /data-testid="v3-student-case-directory-next" data-queue-list=""/u);
  for (const [name, scene] of [["queue", sceneOf(fixtures.students, "queue")], ["curators", sceneOf({ c: fixtures.students.curators }, "c")]]) {
    const html = await profilePage("next", ADMIN, paramsOf(scene.search), scene.input).run();
    assert.match(html, /data-queue-list=""/u, `${name}: список помечен`);
    assert.ok(/data-queue-row="[^"]+"/u.test(html) && /data-queue-open=""/u.test(html), `${name}: у строк есть ссылка или кнопка открытия для j/k`);
  }
  const curators = read("src/components/staff/students-next/CuratorsNext.tsx");
  assert.doesNotMatch(curators, /columns\(today, selectedId\)|\[today, selectedId\]/u, "колонки не зависят от выбора: иначе ячейки пересоздаются, и фокус не возвращается на ссылку");
  assert.match(curators, /<QueueList keys=\{!selectedId \|\| sheet\.closed\}>/u, "клавиши списка молчат, пока открыта панель куратора");
});

test("«Университеты»: вузы страны, которой нет у студентов, помечены; если такие все — сказано один раз над карточками", async () => {
  const items = published.slice(0, 3).map((item, index) => universityListItem({ ...item, content: { ...item.content, country: index === 0 ? "GB" : item.content.country } }));
  const source = universityStubs("next", ADMIN)["src/lib/v3/university-source.ts"];
  const listOf = async (params) => (await universityPage("page.tsx", "next", ADMIN, params, { "src/lib/v3/university-source.ts": { ...source, readWholeStaffCatalogue: async () => items } }).element()).props;
  const all = await listOf({});
  assert.deepEqual(all.cards.filter((card) => card.hidden).map((card) => card.id), [items[0].id]);
  assert.equal(all.note, null);
  const hidden = await listOf({ country: "GB" });
  assert.deepEqual([hidden.cards.length, hidden.cards.some((card) => card.hidden)], [1, false]);
  assert.match(hidden.note, /не показываются студентам/u);
});

/* ---------------------------------------------------------------- границы файлов */

const NEXT_DIRS = ["src/components/staff/students-next", "src/components/staff/universities-next", "src/components/staff/list-next"];
const nextFiles = () => NEXT_DIRS.flatMap((dir) => readdirSync(new URL(`../${dir}`, import.meta.url)).map((name) => `${dir}/${name}`));

test("файлы нового вида: каждый до 150 строк, без собственных серверных действий, тёмной темы и импорта действий; набор виджетов — не больше 150", () => {
  const files = nextFiles();
  assert.ok(files.length >= 35, `файлов: ${files.length}`); // 36 после ухода EVO Docs (17.11.2026; было 45)
  for (const file of files) {
    const source = read(file);
    assert.ok(source.split("\n").length <= 150, `${file}: ${source.split("\n").length} строк`);
    assert.doesNotMatch(source, /["']use server["']/u, `${file}: серверных действий нет`);
    assert.doesNotMatch(source, /\bdark:/u, `${file}: тёмной темы нет`);
    assert.doesNotMatch(source, /from "@\/lib\/[^"]*actions"/u, `${file}: команд страниц сам не зовёт — только прежние части`);
  }
  for (const file of ["src/components/kit/DataTable.tsx", "src/components/kit/DataTableToolbar.tsx"]) assert.ok(read(file).split("\n").length <= 150, file);
  for (const file of ["tests/e2e/students-next-static-render.cjs", "tests/e2e/students-next-fixtures.cjs"]) assert.ok(existsSync(new URL(`../${file}`, import.meta.url)));
});

test("первая загрузка: страницы не импортируют новый вид статически, входы — ленивые `next/dynamic` с `onScreenLoadFailed`", () => {
  const profile = read("src/app/(staff)/profile/page.tsx");
  assert.match(profile, /import \{ StudentsNextLazy \} from "@\/components\/staff\/students-next\/StudentsNextLazy";/u);
  assert.match(profile, /if \(queueInput\) return <StudentsNextLazy input=\{queueInput\} \/>;/u);
  assert.doesNotMatch(profile, /buildStudentsQueueScreen/u, "прежний вид очереди из страницы убран");
  const lazy = read("src/components/staff/students-next/StudentsNextLazy.tsx");
  assert.match(lazy, /^"use client";/u);
  assert.match(lazy, /dynamic\(\(\) => import\("\.\/StudentsNextPage"\)\.then\(\(module\) => module\.StudentsNextPage\)\.catch\(onScreenLoadFailed\)\)/u);
  const lazies = read("src/components/staff/universities-next/UniversitiesNextLazy.tsx");
  assert.match(lazies, /^"use client";/u);
  assert.equal([...lazies.matchAll(/\.catch\(onScreenLoadFailed\)/gu)].length, 4, "четыре входа: список, карточка, рамка, индекс управления");
  for (const page of ["page.tsx", "[id]/page.tsx", "manage/page.tsx", "rates/page.tsx", "cities/page.tsx", "[id]/forms/page.tsx"]) {
    const source = read(`src/app/(staff)/universities/${page}`);
    assert.doesNotMatch(source, /from "@\/components\/kit/u, `${page}: набор виджетов статически не подключается`);
    assert.doesNotMatch(source, /from "@\/components\/staff\/universities-next\/(UniversitiesListNext|UniversityDetailNext|UniversityFrame|ManageIndexNext)"/u, `${page}: вход — только ленивый`);
    assert.doesNotMatch(source, /isNextUi/u, `${page}: выбора вида нет`);
  }
  const shell = read("src/components/staff/universities-next/UniversityShell.tsx");
  assert.doesNotMatch(shell, /nextUi/u, "рамка всегда новая");
  assert.doesNotMatch(read("src/components/staff/students-next/StudentsNextLazy.tsx") + shell, /@\/components\/kit"/u);
});

test("отказ ленивого куска: у обоих маршрутов есть `loading.tsx` (граница Suspense), как у экранов первой волны", () => {
  assert.ok(existsSync(new URL("../src/app/(staff)/profile/loading.tsx", import.meta.url)));
  assert.ok(existsSync(new URL("../src/app/(staff)/universities/loading.tsx", import.meta.url)));
  for (const file of ["StudentsNextLazy", "UniversitiesNextLazy"]) {
    const source = read(`src/components/staff/${file.startsWith("Students") ? "students-next" : "universities-next"}/${file}.tsx`);
    assert.match(source, /import \{ onScreenLoadFailed \} from "@\/components\/kit\/LoadFailed";/u, `${file}: отказ загрузки куска — «Обновить страницу», а не молчаливая пустота`);
  }
});

test("«?» и текст: пояснения за «?», предупреждения о чтении и рисках остаются на виду; новый текст не повторяет прежние абзацы", async () => {
  // «?» шапки говорит о том виде, который открыт: у очереди — про очередь, у нагрузки — какие задачи она считает.
  const shownHelp = { "src/components/kit/HelpTip.tsx": { HelpTip: ({ children }) => createElement("p", { "data-page-help": "" }, children) } };
  const helpOf = async (scene) => /data-page-help="">([^<]*)</u.exec(await profilePage("next", ADMIN, paramsOf(scene.search), scene.input, shownHelp).run())?.[1] ?? "";
  assert.match(await helpOf(sceneOf(fixtures.students, "queue")), /Очередь дел по сроку/u);
  assert.match(await helpOf(sceneOf({ c: fixtures.students.curators }, "c")), /Задач по студентам.*рабочие задачи сюда не входят.*тире — сроков нет/u);
  const page = read("src/components/staff/students-next/StudentsNextPage.tsx");
  assert.match(page, /Обратитесь к администратору: повторная попытка не поможет\./u);
  assert.match(page, /Не удалось применить фильтры\./u);
  assert.match(read("src/components/staff/students-next/StudentsQueueNext.tsx"), /Счётчики недоступны, список работает\./u);
  assert.match(read("src/components/staff/students-next/CuratorsNext.tsx"), /Нагрузка сейчас недоступна\. Это не означает, что дел или задач нет\./u);
  assert.match(read("src/components/staff/universities-next/ManageIndexNext.tsx"), /Не удалось загрузить черновики\./u);
  assert.match(read("src/components/staff/universities-next/ManageIndexNext.tsx"), /help="Исходные материалы для проверки, не опубликованные записи;/u, "пояснение о подготовленных сведениях — за «?»");
  assert.match(read("src/components/staff/universities-next/university-list-model.tsx"), /Каталог длиннее предела полного чтения: порядок — по названию/u);
});

test("«Воронка поступления»: фильтры тегов, набора, задач и кабинета — в панели и в адресе; доска получает только подходящие дела (04.12.2026)", async () => {
  const id = (n) => `dddddddd-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const TAG_A = "aaaaaaaa-0000-4000-8000-000000000001";
  const TAG_B = "bbbbbbbb-0000-4000-8000-000000000002";
  const row = (n, over = {}) => ({ studentCaseId: id(n), studentDisplayName: `Студент ${n}`, targetCountry: "CN", primaryInstitutionName: null,
    currentCuratorMembershipId: null, currentCuratorDisplayName: null, pipelineStage: "documents", awaitingAck: false, overdue: false,
    needsReply: false, intakeLabel: null, ...over });
  const rows = [row(1, { intakeLabel: "Осень 2027" }), row(2, { overdue: true }), row(3)];
  const facts = new Map([
    [id(1), { studentCaseId: id(1), tags: [{ id: TAG_A, name: "Agent A" }], openTasks: 0, cabinet: "signed_in" }],
    [id(2), { studentCaseId: id(2), tags: [{ id: TAG_B, name: "Agent B" }], openTasks: 1, cabinet: "never" }],
    [id(3), { studentCaseId: id(3), tags: [], openTasks: 0, cabinet: "none" }],
  ]);
  const data = { rows, facts, tagOptions: [{ id: TAG_A, name: "Agent A", cases: 1 }, { id: TAG_B, name: "Agent B", cases: 1 }] };
  const menu = (board, key) => boardFilterPanel(board).props.menus.find((entry) => entry.key === key);

  const all = await boardPage({ country: "CN" }, ADMIN, [], data).element();
  assert.deepEqual(all.props.rows.map((card) => card.studentCaseId), [id(1), id(2), id(3)]);
  assert.deepEqual(all.props.rows[0].tags, [{ id: TAG_A, name: "Agent A" }], "теги — на карточке");
  assert.deepEqual(["tag", "intake", "tasks", "cabinet"].map((key) => Boolean(menu(all, key))), [true, true, true, true]);
  assert.deepEqual([menu(all, "cabinet").label, menu(all, "cabinet").options.map((option) => option.label)],
    ["Портал", ["Все", "Входил", "Не входил", "Портал не открыт"]], "одно слово «Портал» (№34)");
  assert.equal(menu(all, "tag").options.find((option) => option.key === TAG_B).href, `/admissions-pipeline?country=CN&tag=${TAG_B}`);
  assert.equal(boardFilterPanel(all).props.resetHref, "/admissions-pipeline", "выбранная страна — фильтр: «Сбросить» есть");

  const tagged = await boardPage({ country: "CN", tag: [TAG_A, TAG_B] }, ADMIN, [], data).element();
  assert.deepEqual(tagged.props.rows.map((card) => card.studentCaseId), [id(1), id(2)], "любой из выбранных тегов");
  assert.equal(menu(tagged, "tag").options.find((option) => option.key === TAG_A).href, `/admissions-pipeline?country=CN&tag=${TAG_B}`, "повторное нажатие снимает тег");
  assert.deepEqual(tagged.props.query.filterParams, [["tag", TAG_A], ["tag", TAG_B]], "фильтры уходят в ссылки доски и в «Назад» с дела");

  const noTasks = await boardPage({ country: "CN", tasks: "none", cabinet: "none" }, ADMIN, [], data).element();
  assert.deepEqual(noTasks.props.rows.map((card) => card.studentCaseId), [id(3)]);
  const overdue = await boardPage({ country: "CN", tasks: "overdue", intake: "Осень 2027" }, ADMIN, [], data).element();
  assert.deepEqual(overdue.props.rows, [], "фильтры складываются");
  await assert.rejects(boardPage({ tasks: "later" }, ADMIN, [], data).element(), /NEXT_NOT_FOUND/u, "чужое значение — 404");
  // Сведения доски не прочитались: фильтр по тегу не применяется, и об этом сказано строкой, а не «ничего не найдено».
  const failed = await boardPage({ country: "CN", tag: TAG_A }, ADMIN, [], { ...data, facts: null }).element();
  assert.equal(failed.props.rows.length, rows.length);
  assert.ok(boardToolbarPart(failed, (node) => node.props?.["data-testid"] === "v3-admissions-facts-missing"), "строка о несчитанных сведениях");
  assert.equal(boardToolbarPart(all, (node) => node.props?.["data-testid"] === "v3-admissions-facts-missing"), null);
});
