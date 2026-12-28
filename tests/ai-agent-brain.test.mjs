// «Мозг агента» («ИИ-агенты» → агент → «Настройки», миграция 493): папки, переключатели «агент видит» и загрузка файла агенту. Данные
// выдуманные; база, вход и навигация — заглушки. Права и охват в самой базе проверяет supabase/tests/platform_ai_agent_brain.sql.
//
//   node --conditions=react-server --experimental-strip-types --test tests/ai-agent-brain.test.mjs
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

import { AI_BRAIN_FOLDER, isAiBrainFolder, parseAiAgentBrain, parseAiBrainChange } from "../src/lib/ai-agents/brain.ts";
import { AI_AGENT_CATALOG } from "../src/lib/ai-agents/contract.ts";
import { KNOWLEDGE_AREA_NAMES } from "../src/lib/knowledge-library-contract.ts";
import { AI_PERSONAL_DOCUMENT_CODE } from "../src/lib/v3/ai-agent.ts";
import { AI_AGENTS_IDLE, aiAgentHref, parseAiAgentRoute } from "../src/lib/v3/ai-agents-view.ts";

const root = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const ID = (n) => `49000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/* -------------------------------------------------------------------- ответы базы, какими их отдаёт ai_agent_brain_v1 */

const FILE = (n, over = {}) => ({
  id: ID(n), title: `Файл ${n}`, kind: "pdf", audience: "client", status: "ready", stage: null, progress: 100, errorCode: null, source: "upload",
  sourceRef: null, editedInLab: false, rowVersion: 1, docVersion: 1, replacesId: null, pageCount: 6, chunkCount: 9, openReviewCount: 0,
  updatedAt: "2026-12-27T09:00:00Z", ...over,
});
const FILE_ROW = (n, over = {}, file = {}) => ({ kind: "document", ref: ID(n), visible: true, locked: false, hiddenFor: [], document: FILE(n, file), ...over });
const SECTION = (ref, count, over = {}) => ({ kind: "section", ref, count, hidden: 0, locked: false, visible: true, ...over });
const READERS = [...AI_AGENT_CATALOG.map(({ key, title }) => ({ key, title, closed: false })), { key: "assistant", closed: false }];
const ROOT = (over = {}) => ({
  folder: "", readers: READERS, truncated: false,
  items: [SECTION("files", 3), SECTION("knowledge", 4), SECTION("facts", 5), SECTION("catalog", 2)].map((row) => ({ ...row, ...over[row.ref] })),
});
const SELF = (kind, ref, over = {}) => ({ kind, ref, visible: true, locked: false, ...over });
const FILES = (items, self = {}) => ({ folder: "files", readers: READERS, self: SELF("section", "files", self), truncated: false, items });

/* ------------------------------------------------------------------------------------------ разбор ответа и записи */

test("ответ базы читается терпимо: незнакомые строки, ключи и читатели пропускаются", () => {
  const brain = parseAiAgentBrain({
    ...FILES([FILE_ROW(1, { hiddenFor: ["sales", "nobody", 7] }), { kind: "video", ref: "x", visible: true }, null]),
    readers: [...READERS, { key: "future-agent", title: "Будущий" }], extra: { any: true },
  });
  assert.deepEqual(brain.items.map((item) => [item.kind, item.ref, item.hiddenFor]), [["document", ID(1), ["sales"]]]);
  assert.equal(brain.readers.length, READERS.length);
  assert.deepEqual(brain.self, { kind: "section", ref: "files", visible: true, locked: false });
  assert.equal(parseAiAgentBrain(ROOT()).self, null, "у ряда папок своего переключателя нет");
});

test("кривой ответ базы — ошибка, а не пустая папка", () => {
  for (const [why, broken] of [
    ["не объект", null], ["нет строк", { folder: "files" }], ["чужой вид имени", FILES([FILE_ROW(1, { ref: "1" })])],
    ["нет положения переключателя", FILES([FILE_ROW(1, { visible: undefined })])], ["кривой переключатель папки", { ...FILES([]), self: { kind: "section", ref: "all", visible: true } }],
    ["файл без состояния", FILES([FILE_ROW(1, {}, { status: "?" })])],
  ]) assert.throws(() => parseAiAgentBrain(broken), undefined, why);
});

test("запись проверяется строго: помощнику переключаются только файлы, чужие ключи и имена не проходят", () => {
  const change = (over) => parseAiBrainChange({ key: "sales", kind: "document", ref: ID(1), visible: "false", ...over });
  assert.deepEqual(change({}), { key: "sales", kind: "document", ref: ID(1), visible: false });
  assert.deepEqual(change({ key: "assistant", visible: "true" }), { key: "assistant", kind: "document", ref: ID(1), visible: true });
  for (const ok of [{ kind: "section", ref: "catalog" }, { kind: "section", ref: "knowledge.clients" }, { kind: "node", ref: ID(2) }, { kind: "fact", ref: "course" }, { kind: "fact", ref: "course.sat.group" }]) {
    assert.ok(change(ok), JSON.stringify(ok));
  }
  for (const bad of [{ key: "nobody" }, { key: "assistant", kind: "section", ref: "files" }, { kind: "institution" }, { kind: "section", ref: "money" }, { kind: "document", ref: "files" },
    { kind: "fact", ref: "Course" }, { kind: "fact", ref: "a".repeat(161) }, { ref: null }, { visible: "0" }, { visible: true }]) {
    assert.equal(change(bad), null, JSON.stringify(bad));
  }
});

test("открытая папка живёт в адресе: без неё — «Файлы», незнакомая — 404", () => {
  assert.equal(parseAiAgentRoute({ tab: "settings" })?.folder, AI_BRAIN_FOLDER);
  for (const folder of ["files", "knowledge", "knowledge.internal", "knowledge.clients", `knowledge:${ID(1)}`, "facts", "facts.course", "catalog"]) {
    assert.ok(isAiBrainFolder(folder), folder);
    assert.equal(parseAiAgentRoute({ tab: "settings", folder })?.folder, folder);
    const href = aiAgentHref("sales", { tab: "settings", folder });
    assert.equal(parseAiAgentRoute(Object.fromEntries(new URL(href, "http://x").searchParams))?.folder, folder, "адрес ссылки ведёт в ту же папку");
  }
  assert.equal(aiAgentHref("sales", { tab: "settings", folder: AI_BRAIN_FOLDER }), "/ai-agents/sales?tab=settings");
  for (const folder of ["", "money", "knowledge:1", "facts.", "files/..", ["files", "facts"]]) assert.equal(parseAiAgentRoute({ tab: "settings", folder }), null, JSON.stringify(folder));
});

/* --------------------------------------------------------------------------------------- сборка настоящих модулей */

const BOUNDARIES = {
  cache: `export function revalidatePath(path) { globalThis.__brain.revalidated.push(path); }`,
  auth: `export async function resolvePlatformActor() { return globalThis.__brain.actor ? { status: "authenticated", actor: globalThis.__brain.actor } : { status: "anonymous" }; }`,
  supabase: `export async function createSupabaseServerClient() { return { schema: (schema) => ({ rpc: async (name, args) => { globalThis.__brain.calls.push({ schema, name, args }); return globalThis.__brain.answer; } }) }; }`,
  serviceConfig: `export function getPlatformSupabaseBackendConfig() { return {}; }`,
  serviceClient: `export function createPlatformSupabaseServiceClient() { throw new Error("service client is not used"); }`,
  navigation: `export const useRouter = () => ({ refresh() { globalThis.__refreshed = (globalThis.__refreshed ?? 0) + 1; }, push() {}, replace() {}, prefetch() {} });
export const usePathname = () => "/ai-agents/sales"; export const useSearchParams = () => new URLSearchParams();
export function redirect() { throw new Error("redirect"); } export function notFound() { throw new Error("notfound"); }`,
  link: `const React = require("react"); function Link({ href, prefetch, scroll, replace, children, ...rest }) { return React.createElement("a", { ...rest, href: String(href) }, children); }
module.exports = Link; module.exports.default = Link; module.exports.__esModule = true;`,
};
/** Файл с "use server" приходит в браузер ссылками на действия: здесь каждое записывает поля и отвечает тем, что задал тест. */
function actionLinks({ path }) {
  const source = readFileSync(path, "utf8");
  if (!/^\s*["']use server["']/u.test(source)) return null;
  const names = [...source.matchAll(/^export async function (\w+)/gmu)].map((match) => match[1]);
  return { contents: names.map((name) => `export const ${name} = (previous, form) => window.__act(${JSON.stringify(name)}, form);`).join("\n"), loader: "js" };
}
function plugins(client) {
  return [{
    name: "brain-test",
    setup(b) {
      const stub = (filter, name) => b.onResolve({ filter }, () => ({ path: name, namespace: "stub" }));
      b.onResolve({ filter: /^server-only$/ }, () => ({ path: "empty", namespace: "stub" }));
      stub(/^next\/cache$/, "cache");
      stub(/^next\/navigation$/, "navigation");
      stub(/^next\/link$/, "link");
      stub(/(^|\/)platform-auth(\.ts)?$/, "auth");
      stub(/(^|\/)supabase\/server(\.ts)?$/, "supabase");
      stub(/platform-supabase-backend-config(\.ts)?$/, "serviceConfig");
      stub(/platform-supabase-service-client(\.ts)?$/, "serviceClient");
      if (client) b.onLoad({ filter: /[\\/]src[\\/]lib[\\/].*\.ts$/ }, actionLinks);
      b.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({ contents: BOUNDARIES[args.path] ?? "", resolveDir: root(""), loader: "js" }));
      b.onLoad({ filter: /\.css$/ }, () => ({ contents: "", loader: "js" }));
      b.onLoad({ filter: /\.webp$/ }, () => ({ contents: `export default { src: "/robot.webp", width: 160, height: 160 };`, loader: "js" }));
    },
  }];
}
const common = { bundle: true, jsx: "automatic", tsconfig: root("tsconfig.json"), absWorkingDir: root(""), nodePaths: [root("node_modules")], logLevel: "silent", define: { "process.env.NODE_ENV": '"production"' } };
const built = new Map();
async function bundle(name, source, options = {}) {
  if (!built.has(name)) {
    built.set(name, (async () => {
      const dir = mkdtempSync(join(tmpdir(), `brain-${name}-`));
      try {
        writeFileSync(join(dir, "entry.tsx"), source);
        const outfile = join(dir, "out.cjs");
        await build({ ...common, entryPoints: [join(dir, "entry.tsx")], outfile, platform: "node", format: "cjs", plugins: plugins(false), ...options });
        return options.platform === "browser" ? readFileSync(outfile, "utf8") : createRequire(root("package.json"))(outfile);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    })());
  }
  return built.get(name);
}
const rowsOf = () => bundle("rows", `export * from "@/components/staff/ai-agents-next/brain/brain-rows";`);
const actionOf = async () => (await bundle("action", `export { setAiAgentBrainAction } from "@/lib/platform-ai-agents-actions";`)).setAiAgentBrainAction;

/* ------------------------------------------------------------------------------------------------- слова и строки */

test("ряд папок: сколько внутри и сколько из этого видно; закрытая названа закрытой; «Университеты» — только кто в них ищет", async () => {
  const { brainFolders } = await rowsOf();
  const row = brainFolders(parseAiAgentBrain(ROOT({ files: { hidden: 1 }, knowledge: { visible: false, hidden: 4 }, facts: { count: 0 } })), true);
  assert.deepEqual(row.map(({ ref, note, seen }) => [ref, note, seen]), [
    ["files", "видит 2 из 3", true], ["knowledge", "закрыта от агента", false], ["facts", "пусто", true], ["catalog", "2 вуза", true],
  ]);
  assert.deepEqual(brainFolders(parseAiAgentBrain(ROOT()), false).map(({ ref }) => ref), ["files", "knowledge", "facts"]);
});

test("строки: у каждого вида записи свои слова и своё место, ключей базы на экране нет", async () => {
  const { brainRows } = await rowsOf();
  const rows = (folder, items) => brainRows(parseAiAgentBrain({ folder, items }), "sales");
  const [page, folder] = rows("knowledge.internal", [
    { kind: "node", ref: ID(1), node: "document", title: "Порядок подачи", updatedAt: "2026-12-27T09:00:00Z", visible: true },
    { kind: "node", ref: ID(2), node: "folder", title: "Китай", count: 2, hidden: 1, visible: true },
  ]);
  assert.deepEqual([page.href, page.folder, /27\.12\.2026/u.test(page.note)], [`/knowledge?item=${ID(1)}`, null, true], "у страницы — когда обновлена");
  assert.deepEqual([folder.href, folder.folder, folder.note], [null, `knowledge:${ID(2)}`, "видит 1 из 2"]);
  const [group, fact] = [rows("facts", [{ kind: "fact", ref: "course", count: 2, hidden: 0, visible: true }])[0], rows("facts.course", [{ kind: "fact", ref: "course.sat.group", id: ID(3), statement: "Выдуманный факт.", visible: true }])[0]];
  assert.equal(group.folder, "facts.course");
  assert.deepEqual([fact.folder, fact.href, fact.note, fact.id], [null, null, "Выдуманный факт.", `fact:${ID(3)}`]);
  const [school] = rows("catalog", [{ kind: "institution", ref: ID(4), title: "Test University", country: "CN", city: "Shanghai", visible: true }]);
  assert.deepEqual([school.href, school.toggle, school.note], [`/universities/${ID(4)}`, null, "Shanghai, Китай"], "вуз отдельно не закрывается");
  const [unknown] = rows("facts", [{ kind: "fact", ref: "zzz", count: 1, hidden: 0, visible: true }]);
  for (const { title } of [group, fact, unknown]) assert.match(title, /^[А-ЯЁ]/u, "название словами, а не ключом");
});

test("кто видит файл: все, часть, никто, только этот агент, только другой; закрытая папка — тоже «не видит»", async () => {
  const { brainRows } = await rowsOf();
  const keys = READERS.map(({ key }) => key), but = (one) => keys.filter((key) => key !== one);
  const note = (hiddenFor, readers = READERS) => brainRows(parseAiAgentBrain({ ...FILES([FILE_ROW(1, { hiddenFor })]), readers }), "sales")[0].note;
  const [all, part, nobody, own, other] = [note([]), note(["director"]), note(keys), note(but("sales")), note(but("director"))];
  assert.equal(new Set([all, part, nobody, own, other]).size, 5, "пять разных слов");
  assert.ok(part.startsWith(`${keys.length - 1} из ${keys.length} `), part);
  assert.ok(other.includes(AI_AGENT_CATALOG.find(({ key }) => key === "director").title), "чужой агент назван по имени");
  assert.equal(note([], READERS.map((reader) => ({ ...reader, closed: reader.key === "director" }))), part, "кому закрыты все файлы, тот не видит и этот");
  assert.equal(note([], READERS.map((reader) => ({ ...reader, closed: reader.key !== "sales" }))), own);
});

test("новая версия файла, пока готовится, не вторая строка, а спутник прежней", async () => {
  const { brainRows } = await rowsOf();
  const rows = brainRows(parseAiAgentBrain(FILES([FILE_ROW(1), FILE_ROW(2, {}, { status: "processing", stage: "ocr", progress: 40, replacesId: ID(1), docVersion: 2 })])), "sales");
  assert.deepEqual(rows.map((row) => [row.document.id, row.successor?.id ?? null]), [[ID(1), ID(2)]]);
});

test("путь до папки и поиск: поиск только там, где много строк и нет папок", async () => {
  const { brainCrumbs, brainRows, brainSearchable } = await rowsOf();
  const deep = parseAiAgentBrain({ folder: `knowledge:${ID(2)}`, area: "internal", path: [{ ref: ID(1), title: "Китай" }, { ref: ID(2), title: "Университеты" }], items: [] });
  assert.deepEqual(brainCrumbs(deep).map(({ label, folder }) => [label, folder]).slice(2), [["Китай", `knowledge:${ID(1)}`], ["Университеты", null]]);
  assert.equal(brainCrumbs(deep)[0].folder, "knowledge");
  assert.deepEqual(brainCrumbs(parseAiAgentBrain(FILES([]))), [], "у папки ряда пути нет: открытая отмечена в ряду");
  const files = (count) => brainRows(parseAiAgentBrain(FILES(Array.from({ length: count }, (_, n) => FILE_ROW(n + 1)))), "sales");
  assert.deepEqual([brainSearchable(files(10)), brainSearchable(files(11))], [false, true]);
  const mixed = brainRows(parseAiAgentBrain({ folder: "knowledge", items: Array.from({ length: 12 }, (_, n) => ({ kind: "node", ref: ID(n + 1), title: "Папка", count: 1, hidden: 0, visible: true })) }), "sales");
  assert.equal(brainSearchable(mixed), false);
});

/* ------------------------------------------------------------------------------------------------ серверное действие */

const ADMIN = { organizationId: ID(900), membershipId: ID(901), systemRole: "admin", presentationRole: null, displayName: "Админ Синтетический", permissionKeys: [], assignments: [] };
const REQUEST = ID(700);
async function press(fields, { actor = ADMIN, answer = { data: { status: "saved", visible: false }, error: null } } = {}) {
  const action = await actionOf();
  globalThis.__brain = { actor, answer, calls: [], revalidated: [] };
  const form = new FormData();
  for (const [name, value] of Object.entries({ request_id: REQUEST, key: "sales", kind: "document", ref: ID(1), visible: "false", ...fields })) if (value !== undefined) form.set(name, value);
  return { result: await action(AI_AGENTS_IDLE, form), ...globalThis.__brain };
}

test("переключатель: одна запись в базу от имени администратора, страница агента перечитывается", async () => {
  const { result, calls, revalidated } = await press({});
  assert.deepEqual(result, { status: "saved", code: null, message: null, requestId: REQUEST });
  assert.deepEqual(calls, [{
    schema: "platform", name: "ai_agent_brain_set_v1",
    args: { p_organization_id: ADMIN.organizationId, p_agent_key: "sales", p_kind: "document", p_ref: ID(1), p_visible: false, p_request_id: REQUEST },
  }]);
  assert.ok(revalidated.includes("/ai-agents/sales"));
});

test("переключатель: не администратор, просмотр роли и кривая форма до базы не доходят", async () => {
  const staff = { ...ADMIN, systemRole: "staff", permissionKeys: ["ai.agent.run", "ai.agent.manage"], assignments: [] };
  for (const [why, fields, actor, code] of [
    ["сотрудник", {}, staff, null], ["просмотр роли", {}, { ...ADMIN, presentationRole: "sales" }, "preview_read_only"], ["без входа", {}, null, null],
    ["чужой агент", { key: "nobody" }, ADMIN, "invalid_input"], ["чужое имя", { ref: "1; drop" }, ADMIN, "invalid_input"], ["лишнее поле", { extra: "1" }, ADMIN, "invalid_input"],
    ["нет поля", { visible: undefined }, ADMIN, "invalid_input"], ["не id запроса", { request_id: "1" }, ADMIN, "invalid_input"],
  ]) {
    const { result, calls } = await press(fields, { actor });
    assert.equal(result.status, "failed", why);
    if (code) assert.equal(result.code, code, why);
    assert.match(result.message, /[а-яё]/iu, `${why}: отказ — словами`);
    assert.deepEqual(calls, [], why);
  }
});

test("переключатель: отказ базы и непонятный ответ не выдаются за «сохранено»", async () => {
  for (const [answer, code] of [
    [{ data: null, error: { code: "42501", message: "ai_agent_forbidden" } }, "forbidden"], [{ data: null, error: { code: "XX000", message: "boom" } }, "unavailable"],
    [{ data: null, error: null }, "unavailable"], [{ data: { status: "saved", visible: true }, error: null }, "unavailable"],
  ]) assert.deepEqual([(await press({}, { answer })).result.status, (await press({}, { answer })).result.code], ["failed", code], JSON.stringify(answer));
});

/* ------------------------------------------------------------ карточка в Chromium: настоящий экран, действие подменено */

const SCREEN = `
import { createRoot } from "react-dom/client";
import { BrainPanel } from "@/components/staff/ai-agents-next/brain/BrainPanel";
import { parseAiAgentBrain } from "@/lib/ai-agents/brain";
const screen = createRoot(document.getElementById("root"));
// Id запроса у каждого файла свой, как их даёт страница.
const ids = (brain, start) => Object.fromEntries(brain.items.flatMap(({ document }) => (document ? [[document.id, start + document.id.slice(8)]] : [])));
window.__show = ({ root, open, status }) => {
  const read = parseAiAgentBrain(open);
  screen.render(
    <BrainPanel agentKey="sales" settings={{
      root: { status: "available", data: parseAiAgentBrain(root) }, read: status ? { status } : { status: "available", data: read },
      folder: open.folder, hasCatalog: true, featureOn: true,
      requestIds: { upload: ${JSON.stringify(ID(800))}, retry: ids(read, "48700000"), company: ids(read, "48800000"), remove: ids(read, "48900000") },
    }} />);
};`;

async function openScreen(t) {
  let browser;
  t.after(async () => { await browser?.close(); });
  try {
    const { chromium } = createRequire(root("package.json"))("playwright");
    browser = await chromium.launch({ headless: true });
  } catch (error) {
    if (process.env.EVO_REQUIRE_BROWSER === "1") throw error;
    t.skip(`нет браузера: ${error.message}`);
    return null;
  }
  const script = await bundle("screen", SCREEN, { platform: "browser", format: "iife", plugins: plugins(true), banner: { js: 'var process = globalThis.process || { env: { NODE_ENV: "production" } };' } });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("https://crm.test/**", (route) => route.fulfill({ contentType: "text/html", body: '<!doctype html><html lang="ru"><body><div id="root"></div></body></html>' }));
  await page.goto("https://crm.test/ai-agents/sales");
  await page.evaluate(() => {
    Object.assign(window, { __sent: [], __answer: {}, __hold: null });
    window.__act = async (action, form) => {
      window.__sent.push({ action, ...Object.fromEntries(form) });
      await window.__hold;
      return { requestId: form.get("request_id"), message: null, code: null, status: "saved", ...window.__answer };
    };
  });
  await page.addScriptTag({ content: script });
  const show = (state) => page.evaluate((next) => window.__show(next), state);
  const sent = () => page.evaluate(() => window.__sent.map((form) => Object.fromEntries(Object.entries(form).filter(([name]) => name !== "request_id"))));
  return { page, show, sent, errors, brain: page.getByTestId("v3-aia-brain"), one: (name) => page.getByRole("switch", { name, exact: true }) };
}

test("экран: переключатель меняется сразу, отказ возвращает его назад и говорит словами", async (t) => {
  const screen = await openScreen(t);
  if (!screen) return;
  const { page, show, sent, one, errors } = screen;
  await show({ root: ROOT(), open: FILES([FILE_ROW(1), FILE_ROW(2)]) });
  const file = one("Агент видит: Файл 1");
  await page.evaluate(() => { window.__hold = new Promise((resolve) => { window.__go = resolve; }); });
  await file.click();
  assert.equal(await file.getAttribute("aria-checked"), "false", "положение видно до ответа сервера");
  await file.click({ force: true });
  await page.evaluate(() => { window.__hold = null; window.__go(); });
  await page.waitForFunction(() => window.__sent.length > 0);
  assert.deepEqual(await sent(), [{ action: "setAiAgentBrainAction", key: "sales", kind: "document", ref: ID(1), visible: "false" }], "второе нажатие, пока идёт запись, ничего не шлёт");
  await page.evaluate(() => { window.__answer = { status: "failed", code: "forbidden", message: "Нет права на это действие." }; });
  await one("Агент видит: Файл 2").click();
  await page.getByTestId("v3-aia-brain-failed").getByText("Нет права на это действие.").waitFor();
  assert.equal(await one("Агент видит: Файл 2").getAttribute("aria-checked"), "true");
  assert.deepEqual(errors, []);
});

test("экран: закрытая папка запирает свои строки; открывают её переключателем на папке, вложенную — у неё самой", async (t) => {
  const screen = await openScreen(t);
  if (!screen) return;
  const { page, show, sent, one, brain } = screen;
  await show({ root: ROOT({ files: { visible: false, hidden: 3 } }), open: FILES([FILE_ROW(1, { visible: false, locked: true })], { visible: false }) });
  await brain.getByRole("link", { name: /закрыта от агента/u }).waitFor();
  assert.equal(await one("Агент видит: Файл 1").isDisabled(), true);
  assert.equal(await one("Агент видит: Файл 1").getAttribute("aria-checked"), "false");
  await one("Агент видит папку «Файлы»").click();
  await page.waitForFunction(() => window.__sent.length > 0);
  // Закрыли папку внутри «Базы знаний» и открыли её: в ряду её нет, включают тут же.
  await show({ root: ROOT(), open: { folder: `knowledge:${ID(2)}`, area: "internal", path: [{ ref: ID(2), title: "Китай" }], items: [], self: SELF("node", ID(2), { visible: false }) } });
  await one("Агент видит папку «Китай»").click();
  await page.waitForFunction(() => window.__sent.length > 1);
  assert.deepEqual(await sent(), [
    { action: "setAiAgentBrainAction", key: "sales", kind: "section", ref: "files", visible: "true" }, { action: "setAiAgentBrainAction", key: "sales", kind: "node", ref: ID(2), visible: "true" },
  ]);
  // Папка внутри закрытой: сама она не включается, причина — словами.
  await show({ root: ROOT({ facts: { visible: false } }), open: { folder: "facts.course", items: [], self: SELF("fact", "course", { visible: false, locked: true }) } });
  await brain.getByText("Закрыта папка выше").waitFor();
  assert.equal(await brain.getByTestId("v3-aia-brain-switch").count(), 4, "переключатели только у папок ряда");
});

test("экран: видны первые 10 строк, «Показать ещё» открывает остальные, поиск ищет по всем", async (t) => {
  const screen = await openScreen(t);
  if (!screen) return;
  const { page, show } = screen;
  const rows = page.getByTestId("v3-aia-brain-row");
  await show({ root: ROOT(), open: FILES(Array.from({ length: 15 }, (_, n) => FILE_ROW(n + 1, {}, n === 14 ? { title: "Прайс курсов" } : {}))) });
  await rows.first().waitFor();
  assert.equal(await rows.count(), 10);
  const search = page.getByRole("searchbox", { name: "Найти в папке" });
  await search.fill("прайс");
  assert.equal(await rows.count(), 1);
  assert.match(await rows.innerText(), /Прайс курсов/u);
  await search.fill("нет такого");
  await page.getByText("Ничего не найдено.").waitFor();
  await search.fill("");
  await page.getByRole("button", { name: "Показать ещё 5" }).click();
  assert.equal(await rows.count(), 15);
  await show({ root: ROOT(), open: FILES([FILE_ROW(1)]) });
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="v3-aia-brain-row"]').length === 1);
  assert.equal(await search.count(), 0, "в короткой папке искать нечего");
});

test("экран: строка файла открывает «Кто видит», и там файл закрывают любому агенту и помощнику", async (t) => {
  const screen = await openScreen(t);
  if (!screen) return;
  const { page, show, sent } = screen;
  await show({ root: ROOT(), open: FILES([FILE_ROW(1, { hiddenFor: ["curator-tr"] })]) });
  await page.getByTestId("v3-aia-brain-row").getByRole("cell").nth(1).click();
  const readers = page.getByRole("dialog").getByTestId("v3-aia-brain-readers");
  await readers.waitFor();
  assert.equal(await readers.getByRole("switch").count(), READERS.length, "все агенты и помощник");
  const states = await readers.getByRole("switch").evaluateAll((all) => all.filter((one) => one.getAttribute("aria-checked") === "false").length);
  assert.equal(states, 1, "закрыт только тому, кому закрыт в базе");
  await readers.getByRole("switch").last().click();
  await page.waitForFunction(() => window.__sent.length > 0);
  assert.deepEqual(await sent(), [{ action: "setAiAgentBrainAction", key: "assistant", kind: "document", ref: ID(1), visible: "false" }]);
});

test("экран: после нажатия видно, что изменилось, и «Отменить» пишет обратное; отказ отмены не пропадает", async (t) => {
  const screen = await openScreen(t);
  if (!screen) return;
  const { page, show, sent, one, errors } = screen;
  await show({ root: ROOT(), open: FILES([FILE_ROW(1)]) });
  await one("Агент видит: Файл 1").click();
  const toast = page.getByTestId("v3-undo-toasts");
  await toast.getByText("Файл 1").waitFor();
  await page.evaluate(() => { window.__answer = { status: "failed", code: "unavailable", message: "Не записалось." }; });
  await toast.getByRole("button", { name: "Отменить" }).click();
  await toast.getByText("Не записалось.").waitFor();
  await page.evaluate(() => { window.__answer = {}; });
  await toast.getByRole("button", { name: "Отменить" }).click();
  await page.waitForFunction(() => !document.querySelector("[data-undo-row]"));
  assert.deepEqual((await sent()).map(({ kind, ref, visible }) => [kind, ref, visible]), [["document", ID(1), "false"], ["document", ID(1), "true"], ["document", ID(1), "true"]]);
  assert.deepEqual(errors, []);
});

test("экран: удаление переспрашивает; непрочитанный файл повторяют из строки, а похожий на документ клиента — только осознанно", async (t) => {
  const screen = await openScreen(t);
  if (!screen) return;
  const { page, show, sent } = screen;
  await show({ root: ROOT(), open: FILES([FILE_ROW(1), FILE_ROW(2, {}, { status: "failed", errorCode: "timeout" }), FILE_ROW(3, {}, { status: "failed", errorCode: AI_PERSONAL_DOCUMENT_CODE })]) });
  const row = (n) => page.locator(`[data-row="document:${ID(n)}"]`);
  const retry = (n) => row(n).getByRole("button", { name: "Повторить" });
  const count = (n) => page.waitForFunction((size) => window.__sent.length === size, n);
  await retry(2).click();
  await count(1);
  assert.deepEqual([await retry(1).count(), await retry(3).count()], [0, 0]);
  const panel = page.getByRole("dialog");
  await row(3).getByRole("button", { name: /Файл 3/u }).click();
  await panel.getByRole("button", { name: /^Это файл компании/u }).click();
  await count(2);
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "hidden" });
  await row(1).getByRole("button", { name: /Файл 1/u }).click();
  await panel.getByRole("button", { name: /^Удалить/u }).click();
  await panel.getByRole("button", { name: "Отмена" }).click();
  await panel.getByRole("button", { name: /^Удалить/u }).click();
  assert.equal((await sent()).length, 2, "до подтверждения ничего не удаляется");
  await panel.getByRole("button", { name: "Да, удалить" }).click();
  await count(3);
  assert.deepEqual(await sent(), [["retryAiDocumentAction", 2], ["confirmAiDocumentCompanyAction", 3], ["deleteAiDocumentAction", 1]].map(([action, n]) => ({ action, document_id: ID(n), expected_version: "1" })));
});

test("экран: новая версия не прочиталась — видно в строке, её повторяют или удаляют, рабочий файл не трогая", async (t) => {
  const screen = await openScreen(t);
  if (!screen) return;
  const { page, show, sent } = screen;
  const count = (n) => page.waitForFunction((size) => window.__sent.length === size, n);
  const renewed = (over) => FILES([FILE_ROW(1), FILE_ROW(2, {}, { status: "failed", errorCode: "timeout", replacesId: ID(1), rowVersion: 4, ...over })]);
  const row = page.locator(`[data-row="document:${ID(1)}"]`);
  const panel = page.getByRole("dialog");
  await show({ root: ROOT(), open: renewed() });
  await row.getByText("Новая версия не прочиталась").waitFor();
  await row.getByRole("button", { name: "Повторить" }).click();
  await count(1);
  await row.getByRole("button", { name: /Файл 1/u }).click();
  await panel.getByText("Новая версия не прочиталась").waitFor();
  await panel.getByRole("button", { name: "Удалить новую версию" }).click();
  await count(2);
  assert.deepEqual([await panel.getByRole("button", { name: "Повторить" }).count(), await panel.getByRole("link", { name: /Заменить/u }).count()], [1, 0], "другую версию загружают после удаления этой");
  // Похожая на документ клиента — только осознанно.
  await show({ root: ROOT(), open: renewed({ errorCode: AI_PERSONAL_DOCUMENT_CODE }) });
  await panel.getByRole("button", { name: /^Это файл компании/u }).click();
  await count(3);
  assert.equal(await row.getByRole("button", { name: "Повторить", includeHidden: true }).count(), 0);
  assert.deepEqual(await sent(), ["retryAiDocumentAction", "deleteAiDocumentAction", "confirmAiDocumentCompanyAction"].map((action) => ({ action, document_id: ID(2), expected_version: "4" })));
});

test("экран: строк стало мало — вместе с полем поиска пропадает и его фильтр", async (t) => {
  const screen = await openScreen(t);
  if (!screen) return;
  const { page, show } = screen;
  const files = (size) => FILES(Array.from({ length: size }, (_, n) => FILE_ROW(n + 1)));
  await show({ root: ROOT(), open: files(11) });
  await page.getByRole("searchbox", { name: "Найти в папке" }).fill("Файл 11");
  assert.equal(await page.getByTestId("v3-aia-brain-row").count(), 1);
  await show({ root: ROOT(), open: files(10) });
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="v3-aia-brain-row"]').length === 10);
});

test("экран: закрытую «Внутреннюю базу EVO» открывают тут же, а не ищут её переключатель в ряду папок", async (t) => {
  const screen = await openScreen(t);
  if (!screen) return;
  const { page, show, sent, one } = screen;
  await show({ root: ROOT(), open: { folder: "knowledge.internal", area: "internal", items: [], self: SELF("section", "knowledge.internal", { visible: false }) } });
  await one(`Агент видит папку «${KNOWLEDGE_AREA_NAMES.internal}»`).click();
  await page.waitForFunction(() => window.__sent.length === 1);
  assert.deepEqual(await sent(), [{ action: "setAiAgentBrainAction", key: "sales", kind: "section", ref: "knowledge.internal", visible: "true" }]);
});

test("экран: ответ на прежнюю отмену не стирает плашку нового нажатия", async (t) => {
  const screen = await openScreen(t);
  if (!screen) return;
  const { page, show, one } = screen;
  await show({ root: ROOT(), open: FILES([FILE_ROW(1), FILE_ROW(2)]) });
  const toast = page.getByTestId("v3-undo-toasts");
  await one("Агент видит: Файл 1").click();
  await toast.getByText("Файл 1").waitFor();
  await page.evaluate(() => { window.__hold = new Promise((resolve) => { window.__go = resolve; }); });
  await toast.getByRole("button", { name: "Отменить" }).click();
  await page.waitForFunction(() => window.__sent.length === 2);
  await page.evaluate(() => { window.__hold = null; });
  await one("Агент видит: Файл 2").click();
  await toast.getByText("Файл 2").waitFor();
  await page.evaluate(async () => { window.__go(); await new Promise((resolve) => setTimeout(resolve, 100)); });
  assert.match(await toast.innerText(), /Файл 2/u);
  assert.equal(await toast.getByRole("button", { name: "Отменить" }).count(), 1);
});

test("экран: отказ в загрузке не прячется вместе со свёрнутой формой", async (t) => {
  const screen = await openScreen(t);
  if (!screen) return;
  const { page, show, brain } = screen;
  let refuse;
  await page.route("**/api/v3/ai-agent/documents", async (route) => { await new Promise((resolve) => { refuse = resolve; }); await route.fulfill({ status: 409, json: { error: { code: "duplicate", title: "Прайс 2026" } } }); });
  const send = async () => {
    await page.getByTestId("v3-ai-upload-input").setInputFiles({ name: "Прайс 2027.txt", mimeType: "text/plain", buffer: Buffer.from("Выдуманный текст") });
    for (const box of ["client", "company"]) await page.getByTestId(`v3-ai-upload-${box}`).check();
    refuse = null;
    await page.getByTestId("v3-ai-upload-submit").click();
    while (!refuse) await page.waitForTimeout(20);
  };
  const why = page.getByText("Этот файл уже загружен: «Прайс 2026».");
  await show({ root: ROOT(), open: FILES([FILE_ROW(1)]) });
  await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: "Добавить файл" }).click()]);
  await send();
  await brain.getByRole("button", { name: "Закрыть", exact: true }).click();
  assert.equal(await page.getByTestId("v3-ai-upload-submit").isVisible(), false);
  refuse();
  await why.waitFor();
  // Ушли в другую папку, пока файл шёл: там — строка со ссылкой назад.
  await send();
  await show({ root: ROOT(), open: { folder: "facts", items: [], self: SELF("section", "facts") } });
  refuse();
  const alert = brain.getByRole("alert").filter({ hasText: "Файл не загрузился." });
  await alert.waitFor();
  assert.equal(await why.isVisible(), false);
  assert.equal(await alert.getByRole("link", { name: "Посмотреть почему" }).getAttribute("href"), "/ai-agents/sales?tab=settings");
  await show({ root: ROOT(), open: FILES([FILE_ROW(1)]) });
  await why.waitFor();
});

test("экран: файл из «Мозга агента» уходит только этому агенту, «Все агенты» — как обычный материал", async (t) => {
  const screen = await openScreen(t);
  if (!screen) return;
  const { page, show } = screen;
  await show({ root: ROOT(), open: FILES([FILE_ROW(1)]) });
  const uploads = [];
  await page.route("**/api/v3/ai-agent/documents", async (route) => { uploads.push(route.request().postDataBuffer().toString("utf8")); await route.fulfill({ status: 201, json: {} }); });
  const field = (body, name) => new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r]*)`, "u").exec(body)?.[1] ?? null;
  const pick = async () => page.getByTestId("v3-ai-upload-input").setInputFiles({ name: "Прайс 2027.txt", mimeType: "text/plain", buffer: Buffer.from("Выдуманный текст") });
  const send = async () => { for (const box of ["client", "company"]) await page.getByTestId(`v3-ai-upload-${box}`).check(); await page.getByTestId("v3-ai-upload-submit").click(); await page.getByText(/загружен/u).waitFor(); };
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: "Добавить файл" }).click()]);
  assert.equal(chooser.isMultiple(), false, "кнопка сразу открывает выбор файла");
  await pick();
  await send();
  await pick();
  await page.getByTestId("v3-ai-upload-all").check();
  await send();
  assert.deepEqual(uploads.map((body) => [field(body, "title"), field(body, "agent_key")]), [["Прайс 2027", "sales"], ["Прайс 2027", null]]);
});

test("экран: удалённая папка и сбой чтения — словами, с выходом", async (t) => {
  const screen = await openScreen(t);
  if (!screen) return;
  const { page, show, brain } = screen;
  await show({ root: ROOT(), open: { folder: `knowledge:${ID(5)}`, items: [] }, status: "missing" });
  assert.equal(await brain.getByRole("link", { name: "Открыть «Файлы»" }).getAttribute("href"), "/ai-agents/sales?tab=settings");
  assert.equal(await page.getByTestId("v3-aia-brain-folder").count(), 4, "остальные папки на месте");
  await show({ root: ROOT(), open: FILES([]), status: "unavailable" });
  assert.equal(await brain.getByRole("link", { name: "Повторить" }).getAttribute("href"), "/ai-agents/sales?tab=settings");
});
