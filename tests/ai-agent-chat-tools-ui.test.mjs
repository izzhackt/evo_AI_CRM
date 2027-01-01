// Помощник в чате (миграции 532, 533): что окно берёт из ответа агента — факты и вузы как источники, шаг сотруднику, пакет, анкета клиента —
// и отметка страницы «Базы знаний». Окно — настоящие InboxChat и InboxAiAssistant в Chromium; сервер подменён. Все данные выдуманы.
//
//   node --conditions=react-server --experimental-strip-types --test tests/ai-agent-chat-tools-ui.test.mjs
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

import { aiProfileRows, answerWarnings, normalizeAiAnswerView, replySegments } from "../src/lib/v3/ai-agent.ts";
import { parseAssistantPage } from "../src/lib/v3/assistant-knowledge.ts";

const root = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const ID = (n) => `52100000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const PACK = ID(40), FILE = ID(41), NOW = "2027-01-01T09:00:00Z";

const RESULT = {
  reply: "Здравствуйте! Сопровождение стоит от 1 000 $.", reason: "Клиент спросил цену.", question: "Какой бюджет на год?", language: "ru",
  citations: [], reply_citations: [{ n: 1, start: 14, end: 45 }], sources: [],
  lookups: [
    { n: 1, kind: "fact", id: ID(20), title: "Стоимость сопровождения", audience: "client", quote: "Клиенту: от 1 000 $", checked_on: "2026-12-30" },
    { n: 2, kind: "university", id: ID(21), title: "Пример университет", audience: "internal", quote: "Скидка 10 %", checked_on: null },
  ],
  warnings: [], next_step: "Предложите онлайн-звонок с родителями.", package: { id: PACK, title: "Ханчжоу Пример" },
  profile: [{ key: "age", value: "17", from: "chat" }, { key: "language_level", value: "A1", from: "chat" }, { key: "future_key", value: "x", from: "chat" }],
};
const VIEW = (result = RESULT) => ({
  answer: { answerId: ID(10), status: "ready", intent: "reply", current: true, result, errorCode: null, createdAt: NOW, insertedAt: null },
  latestInboundMessageId: ID(2), lastMessageDirection: "inbound", consentRecorded: true, studentAiAllowed: true,
});
const read = (result) => normalizeAiAnswerView(VIEW(result)).answer.result;

test("факт и вуз из поиска помощника — такие же источники: номер в тексте ведёт на них, «источники не найдены» не пишется", () => {
  const result = read(RESULT);
  assert.deepEqual(result.sources.map((source) => [source.n, source.kind, source.title, source.audience]),
    [[1, "fact", "Стоимость сопровождения", "client"], [2, "university", "Пример университет", "internal"]]);
  assert.deepEqual(replySegments(result).flatMap((segment) => segment.marks), [1]);
  assert.deepEqual(answerWarnings(result), []);
  // Внутренний источник номером в тексте клиенту не ставится и клиентским не считается.
  const internal = read({ ...RESULT, lookups: [RESULT.lookups[1]], reply_citations: [{ n: 2, start: 0, end: 5 }] });
  assert.deepEqual(replySegments(internal).flatMap((segment) => segment.marks), []);
  assert.deepEqual(answerWarnings(internal), ["Проверьте факты — источники не найдены"]);
});

test("шаг, пакет и анкета читаются терпимо: старый ответ без них открывается, незнакомое поле анкеты не показывается", () => {
  const result = read(RESULT);
  assert.equal(result.nextStep, "Предложите онлайн-звонок с родителями.");
  assert.deepEqual(result.package, { id: PACK, title: "Ханчжоу Пример" });
  assert.deepEqual(aiProfileRows(result.profile).map((row) => [row.key, row.value]), [["age", "17"], ["language_level", "A1"]]);
  const old = { ...RESULT };
  for (const key of ["lookups", "next_step", "package", "profile"]) delete old[key];
  const before = read(old);
  assert.deepEqual([before.nextStep, before.package, before.profile.length, before.sources.length], ["", null, 0, 0]);
  const broken = read({ ...RESULT, package: { id: "x", title: "y" }, profile: "no", lookups: [null, { n: 1, kind: "secret" }], next_step: 5 });
  assert.deepEqual([broken.nextStep, broken.package, broken.profile.length, broken.sources.length], ["", null, 0, 0]);
});

test("отметка сотрудничества: причина читается, у старого и кривого ответа её нет", () => {
  assert.equal(read({ ...RESULT, partnership: { reason: " Пишет агентство " } }).partnership, "Пишет агентство");
  for (const partnership of [undefined, null, "да", { reason: 5 }, {}]) assert.equal(read({ ...RESULT, partnership }).partnership, "");
});

/* ------------------------------------------------------------------------------- отметка страницы «Базы знаний» */

const dir = mkdtempSync(join(tmpdir(), "ai-chat-tools-"));
const cleanups = [() => rmSync(dir, { recursive: true, force: true })];
after(async () => { for (const cleanup of cleanups.reverse()) await cleanup(); });
const stubs = (names) => ({ name: "stubs", setup(b) {
  for (const [filter, contents] of names) {
    const namespace = `stub-${filter.source}`;
    b.onResolve({ filter }, () => ({ path: namespace, namespace }));
    b.onLoad({ filter: /.*/, namespace }, () => ({ contents, resolveDir: root(""), loader: "js" }));
  }
  b.onLoad({ filter: /\.css$/ }, () => ({ contents: "export default {};", loader: "js" }));
} });

test("отметку читает и меняет только администратор; «можно клиенту» без подтверждения база не принимает", async () => {
  const outfile = join(dir, "source.mjs");
  await build({
    stdin: { contents: 'export { readAssistantPage, markAssistantPage } from "@/lib/v3/assistant-knowledge-source";', resolveDir: root(""), loader: "ts" },
    outfile, bundle: true, format: "esm", platform: "node", tsconfig: root("tsconfig.json"), logLevel: "silent",
    plugins: [stubs([[/^server-only$|\/supabase\/server$/, "export const createSupabaseServerClient = null;"]])],
  });
  const { readAssistantPage, markAssistantPage } = await import(pathToFileURL(outfile).href);
  const admin = { organizationId: ID(1), systemRole: "admin", presentationRole: null };
  const asked = [];
  const client = (answer) => ({ schema: () => ({ rpc: async (name, args) => { asked.push([name, args]); return answer; } }) });
  const row = { nodeId: ID(5), marked: true, audience: "internal", sync: "ready", syncedAt: NOW };
  assert.deepEqual(await readAssistantPage(admin, ID(5), client({ data: { pages: [row] }, error: null })), { nodeId: ID(5), audience: "internal", sync: "ready" });
  assert.equal(await readAssistantPage(admin, ID(5), client({ data: { pages: [] }, error: null })), null, "у помощника такой страницы не бывает");
  await assert.rejects(readAssistantPage(admin, ID(6), client({ data: { pages: [row] }, error: null })), { code: "knowledge_response_invalid" });

  asked.length = 0;
  const body = { requestId: ID(7), audience: "client", confirmed: true };
  assert.equal((await markAssistantPage(admin, ID(5), body, client({ data: { page: { ...row, audience: "client" } }, error: null }))).audience, "client");
  assert.deepEqual(asked, [["ai_agent_kb_mark_v1", { p_organization_id: ID(1), p_node_id: ID(5), p_audience: "client", p_confirm_client: true, p_request_id: ID(7) }]]);
  await assert.rejects(markAssistantPage(admin, ID(5), { ...body, confirmed: false }, client({ data: null, error: { code: "22023", message: "ai_kb_client_confirmation_required" } })), { code: "knowledge_client_confirmation" });
  asked.length = 0;
  for (const bad of [null, { ...body, audience: "everyone" }, { ...body, requestId: "x" }, { ...body, confirmed: "yes" }, { ...body, extra: 1 }]) {
    await assert.rejects(markAssistantPage(admin, ID(5), bad, client({ data: null, error: null })), { code: "knowledge_invalid" });
  }
  for (const actor of [{ ...admin, systemRole: "sales" }, { ...admin, presentationRole: "sales" }]) {
    await assert.rejects(markAssistantPage(actor, ID(5), body, client({ data: null, error: null })), { code: "knowledge_forbidden" });
  }
  assert.equal(asked.length, 0, "отказ — до обращения к базе");
  assert.equal(parseAssistantPage({ ...row, sync: "later" }), null);
});

/* ------------------------------------------------------------------------------------------- окно в браузере */

const ENTRY = `
import { createRoot } from "react-dom/client";
import { InboxChat } from "./src/components/staff/inbox/InboxChat.tsx";
import { KnowledgeAssistantMark } from "./src/components/staff/knowledge/KnowledgeAssistantMark.tsx";
window.__log = [];
window.fetch = async (path, init = {}) => {
  const method = init.method ?? "GET", body = init.body ? JSON.parse(init.body) : null;
  window.__log.push([method, String(path), body]);
  const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
  if (path.includes("/answer") && method === "POST") return new Response("event: final\\ndata: {}\\n\\n", { headers: { "content-type": "text/event-stream" } });
  if (path.includes("/answer")) return json({ view: window.__VIEW, featureOn: true });
  if (path.startsWith("/api/v3/knowledge/assistant/")) {
    if (method === "POST") { if (window.__MARK_FAILS) return json({ error: "knowledge_unavailable" }, 503); window.__PAGE = { ...window.__PAGE, audience: body.audience, sync: "pending" }; }
    return json(window.__PAGE);
  }
  return json({ error: { code: "forbidden" } }, 403);
};
createRoot(document.getElementById("root")).render(window.__PAGE
  ? <KnowledgeAssistantMark nodeId="${ID(5)}" version={0} underReview={Boolean(window.__REVIEW)} />
  : <InboxChat conversationId="${ID(1)}" person="Выдуманный клиент" listPulse={null} searchQuery={null} sort="recent" tab="all"
      storageScope="test" mediaAttachmentContext={null} assistant={{ featureOn: true }}
      chat={{ messages: [], hasOlder: false, attempts: [], latestInboundMessageId: "${ID(2)}", replyAccess: "allowed", readAt: "${NOW}", pulse: "1", ...window.__CHAT }} />);
document.documentElement.dataset.ready = "true";`;
const BROWSER_STUBS = [
  [/platform-provider-actions$/, `const call = async (input) => { (window.__sent ??= []).push(input); return { status: "sent", workItemId: null, attemptId: null, messageId: null }; };
    export const sendPlatformWhatsAppMessageAction = call, sendPlatformWhatsAppFileAction = call; export const reconcilePlatformWhatsAppSendAction = async () => ({ status: "unavailable" });`],
  [/inbox-quick-replies-actions$/, `export async function loadQuickRepliesAction() { window.__loads = (window.__loads ?? 0) + 1; if (window.__REPLIES_FAIL) throw new Error("offline"); return window.__REPLIES ?? [
      { id: "${PACK}", title: "Ханчжоу Пример", body: "Вот вуз в Ханчжоу.", files: [{ id: "${FILE}", name: "photo_01.jpeg" }], links: ["https://files.example.invalid/tour"] }]; }
    export async function loadCaseChatQuickRepliesAction() { return []; }`],
  [/platform-case-note-actions$/, "export async function createCaseNoteAction(previous) { return previous; }"],
  [/ai-partnership-actions$/, `export async function loadPartnershipHintAction() { return window.__HINT ?? { show: true, movable: true, unsorted: false }; }
    export async function dismissPartnershipHintAction(id, reason) { (window.__dismissed ??= []).push([id, reason]); return !window.__DISMISS_FAILS; }
    export async function moveToPartnershipAction(id) { (window.__moved ??= []).push(id); return window.__MOVE ?? "moved"; }`],
  [/^next\/navigation$/, `export const useRouter = () => ({ refresh() { window.__refreshed = (window.__refreshed ?? 0) + 1; }, push() {}, replace() {} }); export const usePathname = () => "/inbox"; export const useSearchParams = () => new URLSearchParams();`],
  [/useInboxPulse$/, "export function useInboxPulse() { return { stalled: false, resume() {} }; }"],
  [/InboxMessageMedia$/, "export function InboxMessageMedia() { return null; } export const MediaAttachmentForm = InboxMessageMedia;"],
  [/^server-only$/, ""],
];

const browserRequired = process.env.EVO_REQUIRE_BROWSER === "1";
let kit;
function browserKit() {
  return kit ??= (async () => {
    let browser;
    try {
      const { chromium } = createRequire(root("package.json"))("playwright");
      const outfile = join(dir, "client.js");
      await build({
        stdin: { contents: ENTRY, resolveDir: root(""), sourcefile: "entry.jsx", loader: "jsx" }, outfile, bundle: true, format: "iife", platform: "browser",
        jsx: "automatic", tsconfig: root("tsconfig.json"), logLevel: "silent", define: { "process.env.NODE_ENV": '"production"' }, loader: { ".png": "dataurl" },
        banner: { js: 'var process = globalThis.process || { env: { NODE_ENV: "production" } };' }, plugins: [stubs(BROWSER_STUBS)],
      });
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
async function open(t, state, { clock = false } = {}) {
  const { browser, script, skip } = await browserKit();
  if (skip) { t.skip(skip); return null; }
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.setDefaultTimeout(5000);
  const crashed = [];
  page.on("pageerror", (error) => crashed.push(error.message));
  t.after(async () => { await page.close(); assert.deepEqual(crashed, [], "страница не падает"); });
  await page.route("**/*", (route) => route.fulfill({ contentType: "text/html; charset=utf-8", body: '<!doctype html><html lang="ru"><div id="root"></div>' }));
  if (clock) await page.clock.install();
  await page.goto("http://localhost:4521/");
  await page.evaluate((value) => Object.assign(window, value), state);
  await page.addScriptTag({ content: script });
  await page.waitForSelector("html[data-ready=true]");
  return page;
}
const log = (page) => page.evaluate(() => window.__log);

test("окно показывает шаг и анкету; пакет встаёт в поле текстом, ссылкой и файлом, ничего не отправляется", async (t) => {
  const page = await open(t, { __VIEW: VIEW() });
  if (!page) return;
  await page.getByTestId("v3-ai-capsule").click();
  await page.getByTestId("v3-ai-next-step").getByText("Предложите онлайн-звонок с родителями.").waitFor();
  assert.deepEqual(await page.getByTestId("v3-ai-profile").locator("dd").allTextContents(), ["17", "A1"]);
  assert.match(await page.getByTestId("v3-ai-sources").innerText(), /Факт компании, проверено 30\.12\.2026/u);
  await page.getByTestId("v3-ai-package").getByRole("button").click();
  await page.getByTestId("v3-inbox-attachment").waitFor();
  assert.equal(await page.getByLabel("Сообщение клиенту").inputValue(), "Вот вуз в Ханчжоу.\nhttps://files.example.invalid/tour");
  // Окно сворачивается и не закрывает поле ответа.
  await page.getByTestId("v3-ai-window").waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => window.__sent), undefined);
});

test("похоже на сотрудничество: причина видна в «Что сделать вам» даже без шага и пакета; у обычного чата её нет", async (t) => {
  const page = await open(t, { __VIEW: VIEW({ ...RESULT, next_step: "", package: null, partnership: { reason: "Пишет агентство, предлагает приводить студентов" } }) });
  if (!page) return;
  await page.getByTestId("v3-ai-capsule").click();
  await page.getByTestId("v3-ai-partnership").getByText("Пишет агентство, предлагает приводить студентов").waitFor();
  const usual = await open(t, { __VIEW: VIEW() });
  await usual.getByTestId("v3-ai-capsule").click();
  await usual.getByTestId("v3-ai-next-step").waitFor();
  assert.equal(await usual.getByTestId("v3-ai-partnership").count(), 0);
});

const PARTNER = (hint = {}) => ({ __VIEW: VIEW({ ...RESULT, partnership: { reason: "Пишет агентство, предлагает приводить студентов" } }), ...hint });
const mark = (page) => page.getByTestId("v3-ai-partnership");
const move = (page) => mark(page).getByRole("button", { name: "Перевести в Сотрудничество" });
const dismiss = (page) => mark(page).getByRole("button", { name: "Не сотрудничество" });

test("сотрудничество: «Перевести» меняет этап этого чата и ничего не отправляет клиенту", async (t) => {
  const page = await open(t, PARTNER());
  if (!page) return;
  await openWindow(page);
  await move(page).click();
  await mark(page).getByRole("status").getByText("Лид переведён в «Сотрудничество».").waitFor();
  assert.deepEqual(await page.evaluate(() => window.__moved), [ID(1)]);
  assert.ok(await page.evaluate(() => window.__refreshed), "шапка чата и панель лида перечитываются с новым этапом");
  assert.equal(await dismiss(page).count(), 0);
  assert.equal(await page.evaluate(() => window.__sent), undefined);
});

test("сотрудничество: «Не сотрудничество» одним нажатием прячет метку с её причиной, остальное в окне остаётся", async (t) => {
  const page = await open(t, PARTNER());
  if (!page) return;
  await openWindow(page);
  await dismiss(page).click();
  await mark(page).waitFor({ state: "detached" });
  assert.deepEqual(await page.evaluate(() => window.__dismissed), [[ID(1), "Пишет агентство, предлагает приводить студентов"]]);
  assert.equal(await page.evaluate(() => window.__moved), undefined);
  await page.getByTestId("v3-ai-next-step").getByText("Предложите онлайн-звонок с родителями.").waitFor();
});

test("сотрудничество: скрытую или уже решённую метку окно не показывает; без права на этап нет кнопки перевода", async (t) => {
  const hidden = await open(t, PARTNER({ __HINT: { show: false, movable: false } }));
  if (!hidden) return;
  await openWindow(hidden);
  await hidden.getByTestId("v3-ai-next-step").getByText("Предложите онлайн-звонок с родителями.").waitFor();
  assert.equal(await mark(hidden).count(), 0);
  const viewer = await open(t, PARTNER({ __HINT: { show: true, movable: false } }));
  await openWindow(viewer);
  await dismiss(viewer).waitFor();
  assert.equal(await move(viewer).count(), 0);
});

test("сотрудничество: лид из «Неразобранного» не переводят — объяснение словами вместо кнопки", async (t) => {
  const unsorted = await open(t, PARTNER({ __HINT: { show: true, movable: false, unsorted: true } }));
  if (!unsorted) return;
  await openWindow(unsorted);
  await mark(unsorted).getByText("сначала возьмите его в «Неразобранном»", { exact: false }).waitFor();
  assert.equal(await move(unsorted).count(), 0);
  assert.equal(await dismiss(unsorted).count(), 1);
  // Лид забрали в «Неразобранное», пока метка была открыта: отказ виден, повторять нечего.
  const stale = await open(t, PARTNER({ __MOVE: "unsorted" }));
  await openWindow(stale);
  await move(stale).click();
  await mark(stale).getByRole("alert").getByText("сначала возьмите его", { exact: false }).waitFor();
  assert.equal(await move(stale).count(), 0);
});

test("сотрудничество: отказ виден словами, «нет доступа» убирает кнопку перевода, неудачное «скрыть» оставляет метку", async (t) => {
  const denied = await open(t, PARTNER({ __MOVE: "forbidden" }));
  if (!denied) return;
  await openWindow(denied);
  await move(denied).click();
  await mark(denied).getByRole("alert").getByText("Нет доступа к этому лиду", { exact: false }).waitFor();
  assert.equal(await move(denied).count(), 0);
  const failing = await open(t, PARTNER({ __DISMISS_FAILS: true }));
  await openWindow(failing);
  await dismiss(failing).click();
  await mark(failing).getByRole("alert").getByText("Не получилось скрыть", { exact: false }).waitFor();
  assert.equal(await move(failing).count(), 1);
});

const FIELD = "Сообщение клиенту";
const button = (page) => page.getByTestId("v3-ai-package").getByRole("button");
const openWindow = (page) => page.getByTestId("v3-ai-capsule").click();
/** Список, прочитанный окном, становится старше минуты. */
const age = (page) => page.evaluate(() => { const real = Date.now; Date.now = () => real() + 61_000; });

for (const [name, gone] of [
  ["пакет удалили, пока окно было открыто", () => { window.__REPLIES = []; }],
  ["список заново не прочитался", () => { window.__REPLIES_FAIL = true; }],
]) {
  test(`${name}: прежний список старше минуты не вставляется, сказано, что не вышло`, async (t) => {
    const page = await open(t, { __VIEW: VIEW() });
    if (!page) return;
    await openWindow(page);
    await button(page).waitFor();
    await page.evaluate(gone);
    await age(page);
    await button(page).click();
    await page.getByTestId("v3-ai-package").getByRole("alert").waitFor();
    assert.equal(await page.getByLabel(FIELD).inputValue(), "");
    assert.equal(await page.getByTestId("v3-inbox-attachment").count(), 0);
  });
}

test("после свёртывания и открытия пакет «уже в поле» и второй раз не добавляется; у нового ответа кнопка снова есть", async (t) => {
  const page = await open(t, { __VIEW: VIEW() });
  if (!page) return;
  await openWindow(page);
  await button(page).click();
  await page.getByTestId("v3-ai-window").waitFor({ state: "detached" });
  await openWindow(page);
  await button(page).getByText("Пакет уже в поле").waitFor();
  await button(page).click({ force: true });
  assert.equal(await page.getByLabel(FIELD).inputValue(), "Вот вуз в Ханчжоу.\nhttps://files.example.invalid/tour");
  await page.evaluate((view) => { window.__VIEW = view; }, { ...VIEW(), answer: { ...VIEW().answer, answerId: ID(11) } });
  await page.getByRole("button", { name: "Обновить ответ" }).click();
  await button(page).getByText("Добавить пакет в поле").waitFor();
});

test("пакет из одних файлов: после добавления фокус в поле ответа", async (t) => {
  const page = await open(t, { __VIEW: VIEW(), __REPLIES: [{ id: PACK, title: "Ханчжоу Пример", body: "", files: [{ id: FILE, name: "photo_01.jpeg" }] }] });
  if (!page) return;
  await openWindow(page);
  await button(page).click();
  await page.getByTestId("v3-ai-window").waitFor({ state: "detached" });
  await page.getByTestId("v3-inbox-attachment").waitFor();
  assert.equal(await page.getByLabel(FIELD).evaluate((field) => field === document.activeElement), true);
});

test("«/» в поле: список, который обновило окно помощника, виден сразу, а не прежний", async (t) => {
  const old = { id: PACK, title: "Ханчжоу Пример", body: "Старая цена", files: [] };
  const page = await open(t, { __VIEW: VIEW(), __REPLIES: [old] });
  if (!page) return;
  const field = page.getByLabel(FIELD);
  await field.pressSequentially("/");
  await page.getByRole("option").getByText("Старая цена").waitFor();
  await field.fill("");
  await age(page);
  await page.evaluate((reply) => { window.__REPLIES = [reply]; }, { ...old, body: "Новая цена" });
  await openWindow(page);
  await button(page).waitFor();
  await page.keyboard.press("Escape");
  await page.getByTestId("v3-ai-window").waitFor({ state: "detached" });
  await field.pressSequentially("/");
  await page.getByRole("option").getByText("Новая цена").waitFor();
  assert.equal(await page.evaluate(() => window.__loads), 2, "третьего чтения не нужно: список свежий");
  await field.press("Enter");
  assert.equal(await field.inputValue(), "Новая цена");
});

test("поле снова пустое — и текст, и файлы: пакет можно добавить ещё раз; пока файл приложен — нет", async (t) => {
  const page = await open(t, { __VIEW: VIEW() });
  if (!page) return;
  await openWindow(page);
  await button(page).click();
  await page.getByTestId("v3-inbox-attachment").waitFor();
  await page.getByLabel(FIELD).fill("");
  await openWindow(page);
  await button(page).getByText("Пакет уже в поле").waitFor();
  await page.keyboard.press("Escape");
  await page.getByTestId("v3-inbox-attachment").getByRole("button").first().click();
  await page.getByTestId("v3-inbox-attachment").waitFor({ state: "detached" });
  await openWindow(page);
  await button(page).getByText("Добавить пакет в поле").waitFor();
});

test("в Instagram пакет без текста не предлагается, пакет с текстом — да", async (t) => {
  const files = [{ id: FILE, name: "photo_01.jpeg" }];
  for (const [body, shown] of [["", 0], ["Вот вуз", 1]]) {
    const page = await open(t, { __CHAT: { channel: "instagram" }, __VIEW: VIEW(), __REPLIES: [{ id: PACK, title: "Ханчжоу Пример", body, files }] });
    if (!page) return;
    await openWindow(page);
    await page.waitForFunction(() => window.__loads > 0);
    if (shown) await button(page).waitFor();
    await page.getByTestId("v3-ai-next-step").getByText("Предложите онлайн-звонок с родителями.").waitFor();
    assert.equal(await page.getByTestId("v3-ai-package").count(), shown);
  }
});

test("пакета нет в списке сотрудника (ответ сохранил коллега): ни строки пакета, ни кнопки", async (t) => {
  const page = await open(t, { __VIEW: VIEW(), __REPLIES: [] });
  if (!page) return;
  await openWindow(page);
  await page.getByTestId("v3-ai-next-step").getByText("Предложите онлайн-звонок с родителями.").waitFor();
  await page.waitForFunction(() => window.__loads > 0);
  assert.equal(await page.getByTestId("v3-ai-package").count(), 0);
});

test("страница с открытым вопросом: вместо «знает этот текст» сказано, что пропускает; без помощника ничего не сказано", async (t) => {
  const skipped = "Пропускает эту страницу, пока вопрос не решён";
  const page = await open(t, { __PAGE: { nodeId: ID(5), audience: "client", sync: "ready" }, __REVIEW: true });
  if (!page) return;
  await page.getByTestId("knowledge-assistant").getByText(skipped).waitFor();
  assert.equal(await page.getByTestId("knowledge-assistant").getByText("Помощник знает этот текст").count(), 0);
  const unused = await open(t, { __PAGE: { nodeId: ID(5), audience: "none", sync: "off" }, __REVIEW: true });
  await unused.getByTestId("knowledge-assistant").waitFor();
  assert.equal(await unused.getByTestId("knowledge-assistant").getByText(skipped).count(), 0);
});

test("«помощник читает новую версию» перечитывается сам: на скрытой вкладке — нет, после прочтения — больше нет", async (t) => {
  const page = await open(t, { __PAGE: { nodeId: ID(5), audience: "internal", sync: "pending" } }, { clock: true });
  if (!page) return;
  const reads = async () => (await log(page)).length;
  await page.getByText("Помощник читает новую версию").waitFor();
  await page.evaluate(() => Object.defineProperty(document, "hidden", { configurable: true, get: () => window.__HIDDEN === true }));
  await page.clock.runFor(15_000);
  assert.equal(await reads(), 2);
  await page.evaluate(() => { window.__HIDDEN = true; });
  await page.clock.runFor(60_000);
  assert.equal(await reads(), 2);
  await page.evaluate(() => { window.__HIDDEN = false; window.__PAGE = { ...window.__PAGE, sync: "ready" }; });
  await page.clock.runFor(15_000);
  await page.getByText("Помощник знает этот текст").waitFor();
  await page.clock.runFor(60_000);
  assert.equal(await reads(), 3);
});

test("новая версия не дочитывается: после двадцати повторов окно перестаёт спрашивать", async (t) => {
  const page = await open(t, { __PAGE: { nodeId: ID(5), audience: "internal", sync: "pending" } }, { clock: true });
  if (!page) return;
  await page.getByText("Помощник читает новую версию").waitFor();
  await page.clock.runFor(15_000 * 30);
  assert.equal((await log(page)).length, 21);
});

test("отметка страницы: «можно клиенту» — только после подтверждения; «Отмена» и отказ сервера ничего не меняют", async (t) => {
  const page = await open(t, { __PAGE: { nodeId: ID(5), audience: "internal", sync: "ready" } });
  if (!page) return;
  const choice = page.getByLabel("Помощник в чате", { exact: true });
  const posts = async () => (await log(page)).filter(([method]) => method === "POST").map(([, , body]) => [body.audience, body.confirmed]);
  await choice.selectOption("client");
  await page.getByRole("button", { name: "Отмена" }).click();
  assert.equal(await choice.inputValue(), "internal");
  assert.deepEqual(await posts(), []);

  await page.evaluate(() => { window.__MARK_FAILS = true; });
  await choice.selectOption("client");
  await page.getByRole("button", { name: "Да, можно клиенту" }).click();
  await page.getByRole("alert").waitFor();
  await page.evaluate(() => { window.__MARK_FAILS = false; });
  await page.getByRole("button", { name: "Да, можно клиенту" }).click();
  await page.locator('[data-audience="client"]').waitFor();
  assert.deepEqual(await posts(), [["client", true], ["client", true]]);
  const ids = (await log(page)).filter(([method]) => method === "POST").map(([, , body]) => body.requestId);
  assert.equal(ids[0], ids[1], "повтор — с тем же id запроса");

  await choice.selectOption("none");
  await page.locator('[data-audience="none"]').waitFor();
  assert.deepEqual((await posts()).at(-1), ["none", false], "спрятать от помощника — без вопроса");
});
