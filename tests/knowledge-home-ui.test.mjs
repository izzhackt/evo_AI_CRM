// «База знаний»: главная с папками и недавним (28.12.2026). Сначала — чтение чисел и правила действий, потом настоящая страница в
// Chromium: сервер — маленькая заглушка в памяти, поэтому видно, что меняется от нажатия. Папки и материалы выдуманы.
//
//   node --conditions=react-server --experimental-strip-types --test tests/knowledge-home-ui.test.mjs
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

import { decodeKnowledgeHome } from "../src/lib/knowledge-library-contract.ts";

const root = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const ORG = "10000000-0000-4000-8000-000000000001";
const ID = (n) => `49300000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const node = (n, title, over = {}) => ({
  id: ID(n), organization_id: ORG, area: "internal", kind: "page", title, parent_id: null, client_case_id: null, version: 1, description: "", review_question: "",
  updated_at: "2026-12-20T09:00:00Z", archived_at: null, deleted_at: null, ...over,
});
const folder = (n, title, over = {}) => node(n, title, { kind: "folder", ...over });

const dir = mkdtempSync(join(tmpdir(), "knowledge-home-"));
const cleanups = [() => rmSync(dir, { recursive: true, force: true })];
after(async () => { for (const cleanup of cleanups.reverse()) await cleanup(); });
const empty = { name: "empty", setup(b) {
  b.onResolve({ filter: /^server-only$|\/supabase\/server$/ }, () => ({ path: "empty", namespace: "empty" }));
  b.onLoad({ filter: /.*/, namespace: "empty" }, () => ({ contents: "export const createSupabaseServerClient = null;", loader: "js" }));
} };
async function load(contents) {
  const outfile = join(dir, `${Math.random().toString(36).slice(2)}.mjs`);
  await build({ stdin: { contents, resolveDir: root(""), loader: "ts" }, outfile, bundle: true, format: "esm", platform: "node", tsconfig: root("tsconfig.json"), logLevel: "silent", plugins: [empty], jsx: "automatic",
    banner: { js: 'import { createRequire as evoRequire } from "node:module"; const require = evoRequire(import.meta.url);' } });
  return import(pathToFileURL(outfile).href);
}

/* ---------------------------------------------------------------------------------------- чтение чисел и правила */

test("числа главной читаются терпимо: лишние ключи и нет раздела — не ошибка, кривое число — пусто", () => {
  const home = decodeKnowledgeHome({ areas: { internal: { materials: 7, inbox: 2, review: "3", extra: 1 }, future: { materials: 9 } }, folders: { [ID(1)]: 5, [ID(2)]: -1, [ID(3)]: 0 }, recent: [], more: true });
  assert.deepEqual(home.areas.internal, { materials: 7, inbox: 2, review: 0 });
  assert.deepEqual(home.areas.secrets, { materials: 0, inbox: 0, review: 0 });
  assert.deepEqual(Object.keys(home.areas).sort(), ["clients", "internal", "raw", "secrets"]);
  assert.deepEqual(home.folders, { [ID(1)]: 5 });
  assert.deepEqual(decodeKnowledgeHome(null).recent, []);
});

test("числа главной отдаются только администратору; база без миграции 494 — null, чужая запись — отказ", async () => {
  const { readKnowledgeHome } = await load('export { readKnowledgeHome } from "@/lib/v3/knowledge-library-source";');
  const admin = { organizationId: ORG, systemRole: "admin", presentationRole: null };
  const asked = [];
  const client = (answer) => ({ schema: (schema) => ({ rpc: async (name, args) => { asked.push([schema, name, args]); return answer; } }) });
  const home = await readKnowledgeHome(admin, client({ data: { areas: {}, folders: {}, recent: [node(1, "Сроки")] }, error: null }));
  assert.deepEqual(home.recent.map((item) => item.title), ["Сроки"]);
  assert.deepEqual(asked, [["platform", "kb_home_v1", { p_organization_id: ORG }]]);
  for (const code of ["PGRST202", "42883"]) assert.equal(await readKnowledgeHome(admin, client({ data: null, error: { code } })), null);
  await assert.rejects(readKnowledgeHome(admin, client({ data: { recent: [node(2, "Чужое", { organization_id: ID(9) })] }, error: null })), { code: "knowledge_response_invalid" });
  for (const actor of [{ ...admin, systemRole: "curator" }, { ...admin, systemRole: "sales" }, { ...admin, presentationRole: "curator" }]) {
    await assert.rejects(readKnowledgeHome(actor, client({ data: {}, error: null })), { code: "knowledge_forbidden" });
  }
  assert.equal(asked.length, 4, "отказ — до обращения к базе");
});

test("что можно сделать с материалом: корзина только возвращает, к делу — клиентское без дела, название — у одного", async () => {
  const { actsFor, insideWords, fileTag, isInside, folderLook, knowledgeWhen } = await load(`
    export { actsFor } from "@/components/staff/knowledge/next/library-actions"; export { insideWords, fileTag, isInside } from "@/components/staff/knowledge/next/library-model";
    export { folderLook } from "@/components/staff/knowledge/next/folder-look"; export { knowledgeWhen } from "@/components/staff/knowledge/knowledge-look";`);
  const page = node(1, "Страница");
  assert.deepEqual(actsFor([], "list"), []);
  assert.deepEqual(actsFor([page], "list"), ["rename", "move", "export", "archive", "trash"]);
  assert.deepEqual(actsFor([page, node(2, "Вторая")], "list"), ["move", "export", "archive", "trash"]);
  assert.deepEqual(actsFor([page], "trash"), ["restore", "export"]);
  assert.deepEqual(actsFor([page], "archive"), ["unarchive", "rename", "move", "export", "trash"]);
  assert.ok(actsFor([node(3, "Памятка", { area: "clients" })], "list").includes("assign"));
  assert.ok(!actsFor([node(3, "Памятка", { area: "clients", client_case_id: ID(8) })], "list").includes("assign"));
  assert.deepEqual([0, 1, 3, 42, 11].map((count) => insideWords(count, "internal")), ["пусто", "1 материал", "3 материала", "42 материала", "11 материалов"]);
  assert.equal(insideWords(4, "secrets"), "4 доступа");
  assert.deepEqual(["Прайс.pdf", "Договор.DOCX", "Без расширения", "v1.2 черновик"].map(fileTag), ["PDF", "DOCX", "Файл", "Файл"]);
  // Папку нельзя переместить в неё саму и во вложенные; петля в данных чтение не вешает.
  const [china, schools, looped] = [folder(10, "Китай"), folder(11, "Вузы", { parent_id: ID(10) }), folder(12, "Петля", { parent_id: ID(12) })];
  const byId = new Map([china, schools, looped].map((item) => [item.id, item]));
  assert.equal(isInside(schools, new Set([china.id]), byId), true);
  assert.equal(isInside(china, new Set([schools.id]), byId), false);
  assert.equal(isInside(looped, new Set([china.id]), byId), false);
  assert.equal(folderLook(schools, byId).tone, folderLook(china, byId).tone, "вложенная папка того же цвета, что верхняя");
  assert.equal(folderLook(folder(13, "Китай", { area: "raw" }), byId).tone, "grey");
  const now = new Date("2026-12-28T06:00:00Z");
  assert.deepEqual(["2026-12-28T03:05:00Z", "2026-12-27T17:59:00Z", "2026-12-27T18:01:00Z", "2026-12-20T03:00:00Z", "2025-12-20T03:00:00Z", "?"].map((at) => knowledgeWhen(at, now)),
    ["сегодня, 09:05", "вчера", "сегодня, 00:01", "20.12", "20.12.25", null]);
});

test("тот же файл загрузили ещё раз: копии нет, но если прежний в корзине или в другой папке, здесь появляется новый", async (t) => {
  const { configureKnowledgeCommands, createFromSource } = await load('export { configureKnowledgeCommands, createFromSource } from "@/components/staff/knowledge/client";');
  const stored = [];
  const fetched = globalThis.fetch;
  t.after(() => { globalThis.fetch = fetched; });
  // Как база: запись с тем же ключом источника не создаётся второй раз, а возвращается как есть — даже из корзины.
  globalThis.fetch = async (_path, init) => {
    const { command } = JSON.parse(init.body);
    const item = stored.find((one) => one.source_key === command.sourceKey) ?? node(100 + stored.length, command.title, { kind: "file", parent_id: command.parentId, source_key: command.sourceKey });
    if (!stored.includes(item)) stored.push(item);
    return new Response(JSON.stringify(item));
  };
  configureKnowledgeCommands("test");
  const upload = () => createFromSource({ op: "create", kind: "file", area: "internal", parentId: ID(2), title: "Прайс.pdf", sourceKey: "file" });
  const first = await upload();
  assert.equal((await upload()).id, first.id, "повтор прерванной загрузки копию не создаёт");
  stored[0].deleted_at = "2026-12-28T09:00:00Z";
  const second = await upload();
  assert.notEqual(second.id, first.id);
  assert.deepEqual([second.parent_id, second.deleted_at], [ID(2), null], "файл виден там, куда его загрузили");
  assert.equal((await upload()).id, second.id);
  stored[1].parent_id = ID(1);
  assert.equal((await upload()).parent_id, ID(2));
  assert.deepEqual(stored.map((item) => item.parent_id), [ID(2), ID(1), ID(2)], "прежние записи остались, где лежали");
});

/* ---------------------------------------------------------------------------------------------- страница в браузере */

const NODES = [
  folder(1, "Китай"), folder(2, "Визы"), folder(3, "Вузы Китая", { parent_id: ID(1) }), node(4, "Порядок подачи", { parent_id: ID(1), updated_at: "2026-12-26T09:00:00Z" }),
  node(5, "Пекин", { parent_id: ID(3) }), node(8, "Сроки подачи", { parent_id: ID(1) }), node(6, "Если отказали в визе", { parent_id: ID(2), updated_at: "2026-12-27T09:00:00Z" }), node(7, "Без места.pdf", { kind: "file" }),
];
// Сервер в памяти: те же адреса и ответы, что у `/api/v3/knowledge/*`; команда со старой версией получает отказ, как настоящая.
const ENTRY = `
import { useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { KnowledgeNextPage } from "./src/components/staff/knowledge/next/KnowledgeNextPage.tsx";
const nodes = window.__nodes, log = (window.__log = { reads: [], commands: [] });
const inside = (id) => nodes.filter((item) => item.parent_id === id).reduce((sum, item) => sum + (item.deleted_at ? 0 : item.kind === "folder" ? inside(item.id) : 1), 0);
const live = (item) => !item.deleted_at && !item.archived_at;
const list = (query) => { const mode = query.get("mode"), parent = query.get("parentId"), area = query.get("area"), search = (query.get("search") ?? "").toLowerCase(), scope = query.get("scopeParentId");
  const items = nodes.filter((item) => mode === "folders" ? live(item) && item.kind === "folder" : mode === "search" ? live(item) && item.title.toLowerCase().includes(search) && (!scope || item.parent_id === scope)
    : mode === "trash" ? item.area === area && item.deleted_at : mode === "inbox" ? live(item) && item.area === area && item.kind !== "folder" && !item.parent_id : live(item) && item.area === area && item.parent_id === parent);
  return { items, hasMore: false, nextCursor: null }; };
const home = () => window.__oldBase ? null : ({ areas: { internal: { materials: nodes.filter((i) => live(i) && i.kind !== "folder").length, inbox: 1, review: 0 }, clients: { materials: 0, inbox: 0, review: 0 }, raw: { materials: 0, inbox: 0, review: 0 }, secrets: { materials: 0, inbox: 0, review: 0 } },
  folders: Object.fromEntries(nodes.filter((i) => live(i) && i.kind === "folder" && inside(i.id)).map((i) => [i.id, inside(i.id)])), recent: nodes.filter((i) => live(i) && i.kind !== "folder").sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 6) });
function run(command) {
  if (command.op === "create") { const made = { ...window.__nodes[0], id: crypto.randomUUID(), kind: command.kind, title: command.title, parent_id: command.parentId, area: command.area, version: 1 }; nodes.push(made); return made; }
  const item = nodes.find((one) => one.id === command.id);
  if (item.version !== command.expectedVersion || window.__refuse?.includes(command.op)) return null;
  item.version += 1;
  if (command.op === "trash") item.deleted_at = "2026-12-28T09:00:00Z"; if (command.op === "restore") item.deleted_at = null; if (command.op === "move") item.parent_id = command.parentId; if (command.op === "edit") item.title = command.title;
  return { ...item };
}
window.fetch = async (input, init) => { const url = new URL(input, location.href), path = url.pathname.replace("/api/v3/knowledge/", ""); const answer = (body, status = 200) => new Response(JSON.stringify(body), { status });
  if (path === "command") { const { command } = JSON.parse(init.body); log.commands.push(command); const saved = run(command); return saved ? answer(saved) : answer({ error: "knowledge_version_conflict" }, 409); }
  log.reads.push(path === "list" ? url.searchParams.get("mode") : path.split("/")[0]);
  return answer(path === "list" ? list(url.searchParams) : path === "home" ? home() : path.startsWith("item/") ? { ...nodes.find((item) => item.id === path.slice(5)), body: "" } : path === "exports" ? [] : path.startsWith("clients/") ? { studentCaseId: path.slice(8), studentDisplayName: "Выдуманный Клиент", state: "pending", targetCountry: null, targetDegree: null, intake: null } : { items: [], hasMore: false, nextCursor: null }); };
const watch = (listener) => { addEventListener("popstate", listener); return () => removeEventListener("popstate", listener); };
function App() { useSyncExternalStore(watch, () => location.search); return <main className="v3-world" data-surface="staff"><KnowledgeNextPage commandScope="test" section={null} /></main>; }
createRoot(document.getElementById("root")).render(<App />);`;
const NAVIGATION = `import { useMemo, useSyncExternalStore } from "react";
const watch = (listener) => { addEventListener("popstate", listener); return () => removeEventListener("popstate", listener); };
export const go = (href) => { history.pushState(null, "", href); dispatchEvent(new PopStateEvent("popstate")); };
const router = { push: go, replace: go, back: () => history.back(), refresh() {}, prefetch() {} };
export const useRouter = () => router; export const usePathname = () => location.pathname;
export const useSearchParams = () => { const search = useSyncExternalStore(watch, () => location.search); return useMemo(() => new URLSearchParams(search), [search]); };`;
const LINK = `import { createElement } from "react"; import { go } from "next/navigation";
export default function Link({ prefetch, scroll, onNavigate, replace, onClick, href, ...props }) { return createElement("a", { ...props, href, onClick(event) { onClick?.(event); if (!event.defaultPrevented) { event.preventDefault(); go(href); } } }); }`;

const browserRequired = process.env.EVO_REQUIRE_BROWSER === "1";
let kit;
function browserKit() {
  return kit ??= (async () => {
    let browser;
    try {
      const { chromium } = createRequire(root("package.json"))("playwright");
      const outfile = join(dir, "client.js");
      await build({ stdin: { contents: ENTRY, resolveDir: root(""), sourcefile: "entry.jsx", loader: "jsx" }, outfile, bundle: true, format: "iife", platform: "browser", jsx: "automatic", tsconfig: root("tsconfig.json"), logLevel: "silent",
        define: { "process.env.NODE_ENV": '"production"' }, banner: { js: 'var process = globalThis.process || { env: { NODE_ENV: "production" } };' },
        plugins: [{ name: "next", setup(b) { for (const [name, contents] of [["next/navigation", NAVIGATION], ["next/link", LINK]]) { b.onResolve({ filter: new RegExp(`^${name}$`) }, () => ({ path: name, namespace: name })); b.onLoad({ filter: /.*/, namespace: name }, () => ({ contents, resolveDir: root(""), loader: "js" })); } b.onLoad({ filter: /\.css$/ }, () => ({ contents: "export default {};", loader: "js" })); } }] });
      browser = await chromium.launch({ headless: true });
      cleanups.push(() => browser.close());
      return { browser, script: readFileSync(outfile, "utf8") };
    } catch (error) {
      await browser?.close();
      if (browserRequired) throw error;
      return { skip: `браузер не запустился: ${error.message.split("\n")[0]}` };
    }
  })();
}
/** Страница с нужным адресом; `before` настраивает заглушку до запуска. */
async function open(t, path = "/knowledge", before = {}) {
  const { browser, script, skip } = await browserKit();
  if (skip) { t.skip(skip); return null; }
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.setDefaultTimeout(5000);
  const crashed = [];
  page.on("pageerror", (error) => crashed.push(error.message));
  t.after(async () => { await page.close(); assert.deepEqual(crashed, [], "страница не падает"); });
  await page.route("**/*", (route) => route.fulfill({ contentType: "text/html; charset=utf-8", body: `<!doctype html><html lang="ru"><style>.sr-only{position:absolute;width:1px;height:1px;overflow:hidden}.block{display:block}.md\\:hidden{display:none}.sticky{position:sticky;bottom:0}</style><div id="root"></div>` }));
  await page.goto(`http://localhost:4931${path}`);
  await page.evaluate(({ nodes, state }) => Object.assign(window, { __nodes: nodes }, state), { nodes: NODES, state: before });
  await page.addScriptTag({ content: script });
  await page.getByRole("heading", { level: 1, name: "База знаний" }).waitFor();
  return page;
}
const tile = (page, name) => page.getByTestId("knowledge-folder").filter({ has: page.getByText(name, { exact: true }) });
// Меню открывается с клавиатуры: «⋯» плитки на экране видна только под указателем, а клавиатуре доступна всегда.
const act = async (page, name, item) => { await page.getByRole("button", { name }).press("Enter"); await page.getByRole("menuitem", { name: item, exact: true }).click(); };
const commands = (page) => page.evaluate(() => window.__log.commands.map(({ op, expectedVersion, parentId, title }) => ({ op, expectedVersion, parentId, title })));
const dock = (page) => page.getByTestId("knowledge-dock");
/** Окна и меню возвращают фокус следующим шагом браузера, поэтому его ждут, а не читают сразу. */
const focused = (page, label) => page.waitForFunction((name) => document.activeElement?.getAttribute("aria-label") === name, label);

test("папка клиента из досье открывается пустой папкой, а не «этой папки больше нет»", async (t) => {
  const page = await open(t, `/knowledge?area=clients&case=${ID(90)}`);
  if (!page) return;
  await page.getByRole("button", { name: "Папка клиента" }).click();
  await page.getByText("Здесь пока пусто").waitFor();
  assert.equal(await page.getByText("Этой папки больше нет среди открытых").count(), 0);
  assert.deepEqual((await commands(page)).map(({ op, title }) => [op, title]), [["create", "Выдуманный Клиент"]]);
});

test("главная: папки и разделы с числами, ниже — недавнее; список материалов она не читает", async (t) => {
  const page = await open(t);
  if (!page) return;
  await tile(page, "Визы").waitFor();
  await page.getByTestId("knowledge-recent").first().waitFor();
  assert.deepEqual((await page.getByTestId("knowledge-folder").allInnerTexts()).map((text) => text.replace(/\s+/gu, " ").trim()), ["Визы 1 материал", "Китай 3 материала", "Клиентская база пусто", "Сырой архив пусто", "Секреты и доступы пусто"]);
  assert.match(await page.getByTestId("knowledge-recent").first().innerText(), /Если отказали в визе[\s\S]*Визы/u, "последнее изменённое — первым, с папкой");
  assert.deepEqual([...new Set(await page.evaluate(() => window.__log.reads))].sort(), ["folders", "home"]);
  await tile(page, "Китай").getByRole("link").click();
  await page.getByRole("row", { name: /Порядок подачи/u }).waitFor();
  assert.equal((await page.getByTestId("knowledge-path").innerText()).replace(/\s+/gu, " "), "База знаний / Китай");
  assert.equal(await page.getByRole("row", { name: /Вузы Китая/u }).count(), 0, "вложенная папка стоит плиткой, а не строкой");
  assert.equal(await tile(page, "Вузы Китая").count(), 1);
});

test("база без новых чисел: папки открываются, выдуманных чисел и недавнего нет", async (t) => {
  const page = await open(t, "/knowledge", { __oldBase: true });
  if (!page) return;
  await tile(page, "Визы").waitFor();
  assert.equal((await tile(page, "Визы").innerText()).trim(), "Визы");
  assert.equal(await page.getByText("Недавно изменённые").count(), 0);
  assert.equal(await page.getByRole("link", { name: /Корзина/u }).count(), 1, "состояния остаются под рукой");
});

test("создать папку: она появляется плиткой, а внизу сказано, что сделано", async (t) => {
  const page = await open(t);
  if (!page) return;
  await act(page, "Создать", "Папку");
  await page.getByLabel("Название").fill("  Новичку  ");
  await page.keyboard.press("Enter");
  await tile(page, "Новичку").waitFor();
  assert.match(await dock(page).innerText(), /Папка создана: «Новичку»/u);
  assert.deepEqual(await commands(page), [{ op: "create", expectedVersion: undefined, parentId: null, title: "Новичку" }]);
});

test("«В корзину» и «Отменить»: обратная команда идёт с новой версией, папка возвращается", async (t) => {
  const page = await open(t);
  if (!page) return;
  await act(page, "Действия с папкой: Визы", "В корзину");
  await dock(page).getByText("Перемещено в корзину: «Визы»").waitFor();
  await tile(page, "Визы").waitFor({ state: "detached" });
  assert.notEqual(await page.evaluate(() => document.activeElement === document.body), true, "фокус не потерялся вместе с плиткой");
  await dock(page).getByRole("button", { name: "Отменить" }).click();
  await tile(page, "Визы").waitFor();
  assert.deepEqual((await commands(page)).map(({ op, expectedVersion }) => [op, expectedVersion]), [["trash", 1], ["restore", 2]]);
});

test("несколько папок сразу: в себя переместить нельзя, отмена возвращает на прежнее место", async (t) => {
  const page = await open(t);
  if (!page) return;
  for (const name of ["Визы", "Китай"]) await page.getByRole("checkbox", { name: `Выбрать папку: ${name}` }).click();
  assert.match(await page.getByTestId("knowledge-selection").innerText(), /Выбрано: 2/u);
  await page.getByRole("button", { name: "Снять выбор" }).click();
  await page.getByRole("checkbox", { name: "Выбрать папку: Китай" }).click();
  await page.getByRole("button", { name: "Переместить" }).click();
  const where = page.getByRole("dialog").getByRole("combobox");
  assert.deepEqual(await where.locator("option").allInnerTexts(), ["Без папки", "Визы"], "ни сама папка, ни вложенная в неё не предлагаются");
  await where.selectOption({ label: "Визы" });
  await page.getByRole("dialog").getByRole("button", { name: "Переместить" }).click();
  await dock(page).getByRole("button", { name: "Отменить" }).click();
  await dock(page).getByText("Отменено").waitFor();
  assert.deepEqual((await commands(page)).map(({ op, parentId, expectedVersion }) => [op, parentId, expectedVersion]), [["move", ID(2), 1], ["move", null, 2]]);
});

test("отказ сервера: причина остаётся на виду после перечитанного списка, окно не закрывается, а Esc возвращает к списку", async (t) => {
  const page = await open(t, `/knowledge?area=internal&folder=${ID(1)}`, { __refuse: ["edit", "trash"] });
  if (!page) return;
  await act(page, "Действия: Порядок подачи", "Переименовать");
  await page.getByLabel("Название").fill("Другое");
  await page.getByRole("button", { name: "Сохранить" }).click();
  await page.getByRole("dialog").getByRole("alert").waitFor();
  await page.waitForTimeout(400);
  assert.ok((await page.getByRole("dialog").getByRole("alert").innerText()).length > 10);
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "detached" });
  assert.equal(await dock(page).count(), 0, "причина прошлого окна к списку не относится");
  await focused(page, "Действия: Порядок подачи");
  await act(page, "Действия: Порядок подачи", "В корзину");
  await dock(page).getByRole("alert").waitFor();
  await page.waitForTimeout(400);
  assert.equal(await dock(page).getByRole("alert").count(), 1);
  assert.equal(await dock(page).getByRole("button", { name: "Отменить" }).count(), 0, "отменять нечего");
});

test("отметка и меню строки с клавиатуры: фокус остаётся на них, выбранное видно внизу", async (t) => {
  const page = await open(t, `/knowledge?area=internal&folder=${ID(1)}`);
  if (!page) return;
  const check = page.getByRole("checkbox", { name: "Выбрать: Порядок подачи" });
  await check.press("Space");
  assert.match(await page.getByTestId("knowledge-selection").innerText(), /Выбрано: 1/u);
  assert.equal(await check.evaluate((element) => element === document.activeElement), true, "нажатие не пересоздаёт строку");
  await page.keyboard.press("Space");
  await page.getByTestId("knowledge-selection").waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Действия: Порядок подачи" }).press("Enter");
  await page.getByRole("menu").waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("menu").waitFor({ state: "detached" });
  await focused(page, "Действия: Порядок подачи");
  await page.getByRole("checkbox", { name: "Выбрать показанные материалы" }).press("Space");
  assert.match(await page.getByTestId("knowledge-selection").innerText(), /Выбрано: 2/u, "папка плиткой в этот выбор не входит");
  await page.getByRole("button", { name: "Снять выбор" }).click();
  await page.getByRole("link", { name: "Порядок подачи", exact: true }).click();
  await page.waitForURL(new RegExp(`item=${ID(4)}`, "u"));
  await page.getByRole("button", { name: "К папке" }).waitFor();
});

test("поиск: находка с папкой, переход в папку снимает его, Esc очищает", async (t) => {
  const page = await open(t, `/knowledge?area=internal&folder=${ID(1)}`);
  if (!page) return;
  const box = page.getByRole("searchbox", { name: "Поиск по базе знаний" });
  await box.fill("отказали");
  const found = page.getByRole("row", { name: /Если отказали в визе/u });
  await found.waitFor();
  await page.getByRole("button", { name: "Эта папка" }).click();
  await page.getByText("В базе знаний ничего не нашлось").waitFor();
  await page.getByRole("button", { name: "Вся база" }).click();
  await found.getByRole("link", { name: "Визы" }).click();
  await page.waitForURL(new RegExp(ID(2), "u"));
  assert.equal(await box.inputValue(), "", "в новой папке видна она, а не прежние находки");
  await box.fill("пекин");
  await page.getByRole("row", { name: /Пекин/u }).waitFor();
  await box.press("Escape");
  await found.waitFor();
  assert.equal(await box.inputValue(), "");
});

test("папки, которой больше нет: сказано словами, есть путь в архив и корзину", async (t) => {
  const page = await open(t, `/knowledge?area=internal&folder=${ID(99)}`);
  if (!page) return;
  await page.getByText("Этой папки больше нет среди открытых").waitFor();
  await page.getByRole("link", { name: "Корзина" }).click();
  await page.getByText("Корзина пуста").waitFor();
  assert.equal(await page.getByRole("button", { name: "Создать" }).count(), 0, "в корзине ничего не создают");
});
