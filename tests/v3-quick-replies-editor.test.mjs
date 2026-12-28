// «Быстрые ответы»: кто видит раздел, что принимает загрузка PDF и что отдаёт просмотр. Данные выдуманные; база и хранилище — заглушки.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

import { staffCanAccessRoute } from "../src/lib/platform-access.ts";
import { ClamdScanError } from "../src/lib/server/clamd-malware-scanner.ts";
import { createQuickReplyFileUploadHandler, createQuickReplyFileViewHandler } from "../src/lib/server/quick-replies-route-handlers.ts";
import { buildV3Navigation } from "../src/lib/v3/navigation.ts";
import { cachedQuickReplies, forgetQuickReplies, rememberQuickReplies } from "../src/lib/v3/quick-replies-cache.ts";
import {
  QUICK_REPLY_FAILURE_COPY, parseOwnQuickReplies, parseQuickReplyEntries, quickReplyFailure, quickReplyPdfProblem, quickReplyTitleFromFileName,
} from "../src/lib/v3/quick-replies-editor.ts";

const ID = (n) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = (fields) => ({
  systemRole: "staff", presentationRole: null, permissionKeys: [], assignments: [], organizationId: ID(1), membershipId: ID(2), ...fields,
});
const SALES = actor({ permissionKeys: ["lead.read", "lead.sales.workflow.manage", "communication.read.full"] });
const CURATOR = actor({ permissionKeys: ["case.read.full", "communication.read.full", "communication.manual.send"] });
const ADMIN = actor({ systemRole: "admin" });
const salesLinks = (who) => buildV3Navigation(who, "/main", new URLSearchParams()).groups.flatMap((group) => group.links.map((link) => link.href));

test("раздел виден отделу продаж и админу, но не сотрудникам без права вести лиды", () => {
  for (const who of [SALES, ADMIN]) {
    assert.equal(staffCanAccessRoute(who, "/quick-replies"), true);
    assert.ok(salesLinks(who).includes("/quick-replies"));
  }
  assert.equal(staffCanAccessRoute(CURATOR, "/quick-replies"), false);
  assert.ok(!salesLinks(CURATOR).includes("/quick-replies"));
  // «База знаний» отделу продаж по-прежнему закрыта.
  assert.equal(staffCanAccessRoute(SALES, "/knowledge"), false);
});

test("список читается терпимо: лишние ключи не мешают, непонятные строки пропускаются", () => {
  assert.deepEqual(parseQuickReplyEntries([
    { id: "a", kind: "text", title: "Цены", body: "Текст", version: 1, extra: true },
    { id: "b", kind: "pdf", title: "Малайзия.pdf", body: "", version: 2, byteSize: 10, sendable: true },
    { id: "c", kind: "video", title: "?", version: 1 },
    { id: "d", kind: "text", title: "  ", version: 1 },
    null,
  ]).map((entry) => [entry.id, entry.kind]), [["a", "text"], ["b", "pdf"]]);
});

test("своя версия: читается терпимо, «нет своей» отличается от пустой", () => {
  assert.equal(parseOwnQuickReplies(null), null);
  assert.equal(parseOwnQuickReplies({ started: true }), null);
  assert.deepEqual(parseOwnQuickReplies({ started: true, items: [], extra: 1 }), { started: true, entries: [] });
  assert.equal(parseOwnQuickReplies({ items: [{ id: "a", kind: "text", title: "Цены", body: "Текст", version: 1 }] }).started, false);
});

test("список «/» в памяти вкладки забывается: следующий человек или правка читает его заново", () => {
  const loader = async () => [];
  rememberQuickReplies(loader, [{ id: "a", title: "Цены", body: "Чужой текст" }]);
  assert.equal(cachedQuickReplies(loader).replies.length, 1);
  forgetQuickReplies();
  assert.equal(cachedQuickReplies(loader), undefined);
});

test("проверка файла: только PDF до 10 МБ, название — из имени без расширения", () => {
  assert.equal(quickReplyPdfProblem({ name: "a.pdf", type: "application/pdf", size: 10_000_000 }), null);
  assert.ok(quickReplyPdfProblem({ name: "a.pdf", type: "application/pdf", size: 10_000_001 }));
  assert.ok(quickReplyPdfProblem({ name: "a.png", type: "image/png", size: 10 }));
  assert.ok(quickReplyPdfProblem({ name: "a.pdf", type: "application/pdf", size: 0 }));
  assert.equal(quickReplyTitleFromFileName("Малайзия  Пример.PDF"), "Малайзия Пример");
});

function harness(who, { scan, rpcError } = {}) {
  const calls = [];
  const rpc = async (name, args) => {
    calls.push([name, args]);
    if (rpcError?.[name]) return { data: null, error: { code: rpcError[name] } };
    if (name === "quick_replies_blob_reserve_v1") return { data: { id: ID(50), byte_size: args.p_byte_size, state: "uploading", parts: [] }, error: null };
    if (name === "quick_replies_file_v1") return { data: { title: "Малайзия Пример", blob: { id: ID(50), byte_size: 9, state: "ready" } }, error: null };
    return { data: { id: ID(60), version: 1 }, error: null };
  };
  const client = { schema: () => ({ rpc }) };
  const dependencies = {
    authorize: async () => who ? { status: "authorized", actor: who } : { status: "anonymous", actor: null },
    createUserClient: async () => client,
    createServiceClient: () => client,
    scanFile: scan ?? (async () => ({})),
    storePart: async (organization, blob, index, bytes) => { calls.push(["storePart", { index, length: bytes.length }]); },
    blobStream: async () => new Blob(["%PDF-test"]).stream(),
  };
  return { calls, dependencies };
}

function uploadRequest({ bytes = "%PDF-1.7 synthetic", size, fields = {}, type = "application/pdf", origin = "https://crm.test" } = {}) {
  const form = new FormData();
  form.set("requestId", ID(9));
  form.set("title", "Малайзия Пример");
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  form.set("file", new File([size ? Buffer.concat([Buffer.from("%PDF-"), Buffer.alloc(size - 5)]) : bytes], "a.pdf", { type }));
  return new Request("https://crm.test/api/v3/quick-replies/files", { method: "POST", body: form, headers: origin ? { origin } : {} });
}

test("загрузка: проверка на вирусы, части в хранилище, «чисто» и файл в папке от имени сотрудника", async () => {
  const { calls, dependencies } = harness(SALES);
  const response = await createQuickReplyFileUploadHandler(dependencies)(uploadRequest({ size: 9_000_000, fields: { id: ID(60), expectedVersion: "3" } }));
  assert.equal(response.status, 200);
  assert.deepEqual(calls.map(([name]) => name), [
    "quick_replies_blob_reserve_v1", "storePart", "storePart", "kb_storage_verified_v1", "quick_replies_file_save_v1",
  ]);
  assert.equal(calls[1][1].length + calls[2][1].length, 9_000_000);
  assert.equal(calls[3][1].p_scan_status, "clean");
  const saved = calls[4][1];
  assert.equal(saved.p_membership_id, SALES.membershipId);
  assert.deepEqual(saved.p_command, { title: "Малайзия Пример", blobId: ID(50), id: ID(60), expectedVersion: 3 });
});

test("загрузка в свою версию идёт своей командой от имени самого сотрудника; без пометки — в общую", async () => {
  for (const [fields, name] of [[{ version: "own" }, "quick_replies_own_file_save_v1"], [{ version: "common" }, "quick_replies_file_save_v1"], [{}, "quick_replies_file_save_v1"]]) {
    const { calls, dependencies } = harness(SALES);
    assert.equal((await createQuickReplyFileUploadHandler(dependencies)(uploadRequest({ fields }))).status, 200);
    const [saved, args] = calls.at(-1);
    assert.equal(saved, name);
    assert.equal(args.p_membership_id, SALES.membershipId);
    assert.deepEqual(args.p_command, { title: "Малайзия Пример", blobId: ID(50) }, "версию база узнаёт по команде, а не по полю");
  }
  const { calls, dependencies } = harness(SALES);
  assert.equal((await createQuickReplyFileUploadHandler(dependencies)(uploadRequest({ fields: { version: ID(3) } }))).status, 400);
  assert.deepEqual(calls, []);
});

test("загрузка отказывает до записи: чужая роль, просмотр роли, не PDF, больше 10 МБ, вирус, недоступная проверка", async () => {
  const cases = [
    [null, {}, 401],
    [CURATOR, {}, 403],
    [actor({ systemRole: "admin", presentationRole: "sales" }), {}, 403],
    [SALES, { bytes: "<html>не pdf</html>" }, 400],
    [SALES, { type: "application/pdf", size: 10_000_001 }, 413],
    [SALES, { origin: "https://evil.example" }, 403],
    [SALES, { origin: null }, 403],
  ];
  for (const [who, request, status] of cases) {
    const { calls, dependencies } = harness(who);
    assert.equal((await createQuickReplyFileUploadHandler(dependencies)(uploadRequest(request))).status, status, `status ${status}`);
    assert.deepEqual(calls, []);
  }
  for (const [error, status] of [[new ClamdScanError("infected"), 422], [new Error("down"), 503]]) {
    const { calls, dependencies } = harness(SALES, { scan: async () => { throw error; } });
    assert.equal((await createQuickReplyFileUploadHandler(dependencies)(uploadRequest())).status, status);
    assert.deepEqual(calls, []);
  }
});

test("отказ называет причину: не PDF и полный список — своими словами, а не «проверьте название»", async () => {
  const answer = async (dependencies, request) => (await createQuickReplyFileUploadHandler(dependencies)(uploadRequest(request))).json();
  assert.deepEqual(await answer(harness(SALES).dependencies, { bytes: "<html>не pdf</html>" }), { error: "not_pdf" });
  assert.deepEqual(await answer(harness(SALES, { rpcError: { quick_replies_file_save_v1: "54000" } }).dependencies), { error: "limit" });
  assert.equal(quickReplyFailure("54000"), "limit");
  assert.notEqual(QUICK_REPLY_FAILURE_COPY.not_pdf, QUICK_REPLY_FAILURE_COPY.invalid);
  assert.ok(QUICK_REPLY_FAILURE_COPY.limit);
});

test("просмотр отдаёт только то, что отдала база, как PDF без кэша", async () => {
  const context = { params: Promise.resolve({ nodeId: ID(60) }) };
  const request = new Request("https://crm.test/x");
  const ok = await createQuickReplyFileViewHandler(harness(SALES).dependencies)(request, context);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("content-type"), "application/pdf");
  assert.equal(ok.headers.get("cache-control"), "no-store");
  assert.match(ok.headers.get("content-disposition"), /^inline; .*filename\*=UTF-8''%D0%9C.*\.pdf$/);
  const missing = await createQuickReplyFileViewHandler(harness(SALES, { rpcError: { quick_replies_file_v1: "P0002" } }).dependencies)(request, context);
  assert.equal(missing.status, 404);
  assert.equal((await createQuickReplyFileViewHandler(harness(CURATOR).dependencies)(request, context)).status, 403);
});

test("база без своих версий (миграция ещё не применена) — работаем с общей; сбой за «своей нет» не выдаём", async () => {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL("../src/lib/v3/quick-replies-editor-source.ts", import.meta.url))],
    bundle: true, write: false, format: "esm", platform: "node", logLevel: "silent",
    plugins: [{
      name: "supabase",
      setup(b) {
        b.onResolve({ filter: /^(server-only|@\/lib\/supabase\/server)$/ }, ({ path }) => ({ path, namespace: "stub" }));
        b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
          contents: "export const createSupabaseServerClient = async () => ({ schema: () => ({ rpc: async () => globalThis.quickRepliesAnswer }) });",
        }));
      },
    }],
  });
  const { readOwnQuickReplies } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString("base64")}`);
  const read = (data, code) => {
    globalThis.quickRepliesAnswer = { data, error: code ? { code } : null };
    return readOwnQuickReplies({ organizationId: ID(1) });
  };
  try {
    assert.equal(await read(null, "PGRST202"), "none");
    assert.equal(await read(null), "none", "администратор");
    assert.equal(await read(null, "57014"), "failed");
    assert.equal(await read({ started: true }), "failed");
    assert.deepEqual(await read({ started: true, items: [] }), { started: true, entries: [] });
  } finally { delete globalThis.quickRepliesAnswer; }
});

// --- панель редактора в Chromium: настоящий экран, действие сервера и навигация подменены ------------------------------------
const root = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const SCREEN = `
import { createRoot } from "react-dom/client";
import { QuickRepliesScreen } from "./src/components/staff/quick-replies/QuickRepliesScreen.tsx";
const root = createRoot(document.getElementById("root"));
window.show = (props) => root.render(
  <QuickRepliesScreen canEdit key={props.version} entries={[{ kind: "text", id: "t1", version: 1, title: "Цены", body: "Выдуманный текст." }]} {...props} />);
window.show({ version: "own", hasOwn: true, started: true });`;
const STUBS = {
  actions: `export async function saveQuickReplyAction(requestId, command, version) { (window.saved ??= []).push([command.op, version]); return null; }`,
  navigation: `export const useRouter = () => ({ refresh() {}, push() {} }); export const usePathname = () => "/quick-replies";
    export const useSearchParams = () => new URLSearchParams();`,
};

async function openScreen(t) {
  let browser;
  const dir = mkdtempSync(join(tmpdir(), "quick-replies-editor-"));
  t.after(async () => { await browser?.close(); rmSync(dir, { recursive: true, force: true }); });
  let chromium;
  try { ({ chromium } = createRequire(root("package.json"))("playwright")); browser = await chromium.launch({ headless: true }); }
  catch (error) { if (process.env.EVO_REQUIRE_BROWSER === "1") throw error; t.skip(`нет браузера: ${error.message}`); return null; }
  const out = join(dir, "client.js");
  await build({
    stdin: { contents: SCREEN, resolveDir: root(""), sourcefile: "entry.jsx", loader: "jsx" },
    outfile: out, bundle: true, format: "iife", platform: "browser", jsx: "automatic", tsconfig: root("tsconfig.json"),
    absWorkingDir: root(""), nodePaths: [root("node_modules")], logLevel: "silent", define: { "process.env.NODE_ENV": '"production"' },
    loader: { ".css": "empty" }, banner: { js: 'var process = globalThis.process || { env: { NODE_ENV: "production" } };' },
    plugins: [{
      name: "stubs",
      setup(b) {
        const stub = (filter, name) => b.onResolve({ filter }, () => ({ path: name, namespace: "stub" }));
        stub(/quick-replies-editor-actions(\.ts)?$/, "actions");
        stub(/^next\/navigation$/, "navigation");
        b.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({ contents: STUBS[args.path], loader: "js" }));
      },
    }],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  // Адрес https (отвечает сам тест): без него в браузере нет crypto.randomUUID, и «Сохранить» не дошло бы до действия.
  await page.route("https://crm.example.test/", (route) => route.fulfill({ contentType: "text/html", body: '<!doctype html><div id="root"></div>' }));
  await page.goto("https://crm.example.test/");
  await page.addScriptTag({ content: readFileSync(out, "utf8") });
  return page;
}

test("экран называет версию, а правка уходит именно в неё", async (t) => {
  const page = await openScreen(t);
  if (!page) return;
  const tabs = page.getByRole("navigation", { name: "Версия ответов" });
  const sheet = page.getByRole("dialog");
  const save = async () => {
    await page.getByRole("button", { name: /Цены/ }).click();
    await sheet.getByRole("textbox", { name: "Текст" }).fill("Другой выдуманный текст");
    const heading = await sheet.getByRole("heading").innerText();
    await sheet.getByRole("button", { name: "Сохранить" }).click();
    await sheet.waitFor({ state: "detached" });
    return heading;
  };
  const note = () => page.getByTestId("quick-replies-version-note").innerText();

  await tabs.locator("[aria-current]", { hasText: "Моя версия" }).waitFor();
  const own = [await note(), await save()];
  await page.evaluate(() => window.show({ version: "common", hasOwn: true, started: true }));
  await tabs.locator("[aria-current]", { hasText: "Общая" }).waitFor();
  const common = [await note(), await save()];
  assert.notEqual(own[0], common[0]);
  assert.notEqual(own[1], common[1]);
  assert.deepEqual(await page.evaluate(() => window.saved), [["update", "own"], ["update", "common"]]);

  // Администратор: своей версии нет, вкладок тоже.
  await page.evaluate(() => window.show({ version: "common", hasOwn: false, started: false }));
  await tabs.waitFor({ state: "detached" });
  assert.equal(await note(), common[0]);
});

test("несохранённую правку панель не выбрасывает: Esc, щелчок мимо и крестик спрашивают", async (t) => {
  const page = await openScreen(t);
  if (!page) return;
  let asked = 0;
  let accept = false;
  page.on("dialog", async (dialog) => { asked += 1; await (accept ? dialog.accept() : dialog.dismiss()); });
  const sheet = page.getByRole("dialog");
  const open = async () => { await page.getByRole("button", { name: /Цены/ }).click(); await sheet.waitFor(); };

  await open();
  await page.keyboard.press("Escape"); // панель открывается с курсором в названии: первая Esc выводит из поля
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "detached" });
  assert.equal(asked, 0, "без правки спрашивать нечего");

  await open();
  const text = sheet.getByRole("textbox", { name: "Текст" });
  await text.fill("Новый выдуманный текст");
  await sheet.getByRole("button", { name: "Закрыть" }).click();
  await page.mouse.click(20, 700);
  await text.focus();
  await page.keyboard.press("Escape"); // из поля
  await page.keyboard.press("Escape"); // панель
  await page.waitForTimeout(100);
  assert.equal(asked, 3);
  assert.equal(await text.inputValue(), "Новый выдуманный текст", "отказ оставляет написанное");

  accept = true;
  await sheet.getByRole("button", { name: "Закрыть" }).click();
  await sheet.waitFor({ state: "detached" });
  assert.equal(asked, 4);
});
