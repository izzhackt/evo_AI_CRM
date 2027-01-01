// Файлы из быстрых ответов клиенту в WhatsApp (миграции 462 и 506): «/» находит пакет по названию, выбор только
// прикладывает файлы, уходят они отдельным нажатием, по одному сообщению на файл и каждый один раз. Подменённые клиенты и действия: в сеть ничего не идёт,
// никому ничего не отправляется. Названия выдуманные.
//
//   node --conditions=react-server --experimental-strip-types --test tests/v3-quick-replies-send.test.mjs
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

import { parsePlatformWhatsAppChatFileInput } from "../src/lib/platform-provider-action-contract.ts";
import { executePlatformManualWhatsAppSend } from "../src/lib/server/platform-provider-orchestrator.ts";
import { WAZZUP_MESSAGE_PATH, createWazzupClient } from "../src/lib/server/platform-wazzup-client.ts";
import { quickReplyObjectName, resolveQuickReplyFileUrl } from "../src/lib/server/quick-replies-outbound.ts";
import { prepareQuickReplyFileSend } from "../src/lib/server/quick-replies-send.ts";
import { applyQuickReply, filterQuickReplies, findSlashTrigger, quickReplyFileCaption, quickReplyText } from "../src/lib/v3/quick-replies.ts";
import { chatQuickReplies } from "../src/lib/v3/quick-reply-chat.ts";

const id = (n) => `${n}0000000-0000-4000-8000-000000000001`;
const ORG = id(1), CONV = id(2), SRC = id(3), REQUEST = id(4), NODE = id(5), BLOB = id(6), AUTH = id(7), WORK = id(8);
const FILES = ["a0000000-0000-4000-8000-000000000001", "b0000000-0000-4000-8000-000000000001", "c0000000-0000-4000-8000-000000000001"];
const CHANNEL = "77500000-0000-4000-8000-0000000000c1";
const NOW = "2026-12-26T09:00:00+00:00";
const SHA = "a".repeat(64);
const FILE_NAME = "Малайзия Пример университет.pdf";
const CAPTION = `📎 ${FILE_NAME}`;

const rpcClient = (responder) => {
  const calls = [];
  return { calls, client: { schema: () => ({ rpc: (fn, args) => { calls.push({ fn, args }); return Promise.resolve(responder(fn, args)); } }) } };
};

const packageFile = (n, extra) => ({ id: id(n), name: `file_${n}.jpeg`, mime: "image/jpeg", byteSize: 1_000, sendable: true, link: null, ...extra });
const pack = (extra) => ({ id: "p1", source: "shared", title: "Малайзия — Пример университет", body: "Привет!", version: 1, files: [], ...extra });

test("пакет в «/»: файлы до 10 МБ прикладываются, большие уходят ссылками, недоступное не берётся", () => {
  const video = (n, code) => packageFile(n, { mime: "video/mp4", byteSize: 15_000_000, link: code.repeat(32) });
  const [first, onlyText] = chatQuickReplies([
    pack({ files: [packageFile(1), video(2, "a"), video(3, "b"), packageFile(4, { sendable: false })] }),
    pack({ id: "p2", title: "Только текст" }),
    pack({ id: "p3", title: "Отправить нечего", body: "", files: [packageFile(5, { sendable: false })] }),
  ], "https://app.example.invalid");
  assert.deepEqual(first.files, [{ id: id(1), name: "file_1.jpeg" }]);
  assert.deepEqual(first.links, [
    `Видео 1: https://app.example.invalid/f/${"a".repeat(32)}`,
    `Видео 2: https://app.example.invalid/f/${"b".repeat(32)}`,
  ]);
  assert.equal(first.summary, "1 фото · 2 видео");
  assert.equal(quickReplyText(first), ["Привет!", ...first.links].join("\n"));
  assert.deepEqual(onlyText, { id: "p2", title: "Только текст", body: "Привет!" });
  assert.equal(filterQuickReplies([first, onlyText], "малай").length, 1, "пакет находится по названию");
  const text = "Смотрите: /ма";
  assert.equal(applyQuickReply(text, findSlashTrigger(text, text.length), first).value, `Смотрите: ${quickReplyText(first)}`);
});

test("браузер называет только чат, сообщение клиента, свой ключ и файл", () => {
  const input = { conversationId: CONV, sourceMessageId: SRC, requestId: REQUEST, nodeId: NODE };
  assert.deepEqual(parsePlatformWhatsAppChatFileInput(input), input);
  for (const bad of [{ ...input, contentUri: "https://example.invalid/x.pdf" }, { ...input, nodeId: "x" }, { ...input, text: "x" }, {}, null]) {
    assert.equal(parsePlatformWhatsAppChatFileInput(bad), null);
  }
});

test("подготовка: подпись из базы или понятный отказ, после которого клиенту ничего не ушло", async () => {
  const input = { organizationId: ORG, conversationId: CONV, nodeId: NODE, requestId: REQUEST };
  const prepare = (answer) => prepareQuickReplyFileSend(rpcClient(() => answer).client, input);
  assert.deepEqual(await prepare({ data: { finalText: CAPTION }, error: null }), { finalText: CAPTION });
  for (const [error, refusal] of [
    [{ code: "42501" }, "forbidden"],
    [{ code: "55000", message: "receive_only: files are sent only through Wazzup" }, "receive_only"],
    [{ code: "55000", message: "other" }, "unavailable"],
    [{ code: "P0002" }, "file_gone"],
    [{ code: "PT409" }, "invalid"],
    [{ code: "08006" }, "unavailable"],
  ]) assert.deepEqual(await prepare({ data: null, error }), { refusal });
});

test("Wazzup получает ссылку без текста и тот же crmMessageId; не https — отказ до сети", async () => {
  const requests = [];
  const client = createWazzupClient({
    apiKey: "x".repeat(32),
    fetchImpl: async (url, init) => { requests.push({ url, body: JSON.parse(init.body) }); return new Response('{"messageId":"wz-1"}', { status: 201 }); },
  });
  const input = { channelId: CHANNEL, chatId: "996555000001", contentUri: "https://storage.example.invalid/a.pdf?token=t", crmMessageId: WORK };
  assert.deepEqual(await client.sendFile(input), { messageId: "wz-1" });
  assert.equal(new URL(requests[0].url).pathname, WAZZUP_MESSAGE_PATH);
  assert.deepEqual(requests[0].body, { channelId: CHANNEL, chatType: "whatsapp", chatId: "996555000001", contentUri: input.contentUri, crmMessageId: WORK });
  await assert.rejects(client.sendFile({ ...input, contentUri: "http://storage.example.invalid/a.pdf" }), RangeError);
  await assert.rejects(client.sendFile({ ...input, contentUri: "a.pdf" }), RangeError);
  assert.equal(requests.length, 1);
});

function outbound({ row, uploadError = null } = {}) {
  const service = rpcClient(() => ({ data: row === undefined ? { fileName: FILE_NAME, blob: { id: BLOB, organization_id: ORG } } : row, error: null }));
  const stored = [];
  const storage = () => ({
    upload: async (path, bytes, mime) => { stored.push({ path, size: bytes.length, mime }); return { error: uploadError }; },
    createSignedUrl: async (path, seconds) => ({ data: { signedUrl: `https://storage.example.invalid/sign/${path}?token=t&ttl=${seconds}` }, error: null }),
  });
  const run = () => resolveQuickReplyFileUrl(service.client, ORG, AUTH, { storage, blobBytes: async () => new Uint8Array(5) });
  return { service, stored, run };
}

test("ссылка на файл: короткая, подписанная, имя файла кириллицей; «уже лежит» — не ошибка", async () => {
  const first = outbound();
  const url = new URL(await first.run());
  assert.deepEqual(first.stored, [{ path: `${ORG}/${BLOB}/malayziya-primer-universitet.pdf`, size: 5, mime: "application/pdf" }]);
  assert.equal(url.searchParams.get("download"), FILE_NAME);
  assert.equal(url.searchParams.get("ttl"), "600");
  assert.equal(url.searchParams.get("token"), "t");
  assert.deepEqual(first.service.calls, [{ fn: "quick_reply_file_send_v1", args: { p_organization_id: ORG, p_authorization_id: AUTH } }]);
  assert.ok(await outbound({ uploadError: { statusCode: "409" } }).run());
  await assert.rejects(outbound({ uploadError: { statusCode: "500" } }).run());
  await assert.rejects(outbound({ row: { fileName: FILE_NAME, blob: { id: BLOB, organization_id: id(9) } } }).run(), "чужая организация");
  const text = outbound({ row: null });
  assert.equal(await text.run(), null);
  assert.deepEqual(text.stored, [], "обычный текст корзину не трогает");
  assert.equal(quickReplyObjectName("«».pdf"), "document.pdf");
});

test("фото и видео пакета уходят со своим типом и расширением; непонятный тип не уходит", async () => {
  const video = outbound({ row: { fileName: "Ролик.mp4", mime: "video/mp4", blob: { id: BLOB, organization_id: ORG } } });
  assert.ok(await video.run());
  assert.deepEqual(video.stored, [{ path: `${ORG}/${BLOB}/rolik.mp4`, size: 5, mime: "video/mp4" }]);
  const photo = outbound({ row: { fileName: "Фото 1.JPEG", mime: "image/jpeg", blob: { id: BLOB, organization_id: ORG } } });
  assert.ok(await photo.run());
  assert.equal(photo.stored[0].path, `${ORG}/${BLOB}/foto-1.jpeg`);
  await assert.rejects(outbound({ row: { fileName: "a.zip", mime: "application/zip", blob: { id: BLOB, organization_id: ORG } } }).run());
});

async function sendClaimed({ finalText, transport = "wazzup", resolveFile }) {
  const claim = {
    claimed: true, transport: "wazzup", organization_id: ORG, work_item_id: WORK, requested_work_item_id: WORK, attempt_id: id(9),
    kind: "manual_whatsapp_send", manual_send_authorization_id: AUTH, conversation_id: CONV, source_message_id: SRC,
    wazzup_channel_id: CHANNEL, raw_chat_id: "996555000001", final_text: finalText, final_text_sha256: SHA,
    attempt_number: 1, max_attempts: 1, lease_expires_at: NOW, queue_payload_is_pointer_only: true,
  };
  if (transport === "waha") {
    delete claim.transport;
    delete claim.wazzup_channel_id;
    Object.assign(claim, { waha_session_name: "crm_primary", raw_reply_to: null, raw_chat_id: "996555000001@c.us" });
  }
  const service = rpcClient((fn, args) => ({
    data: fn === "claim_manual_whatsapp_send_item" ? claim : {
      organization_id: ORG, work_item_id: WORK, attempt_id: id(9), kind: "manual_whatsapp_send", state: "succeeded", outcome: args.p_outcome,
      queue_message_id: "1", active_message_archived: true, automatic_retry_allowed: false,
      communication_message_id: args.p_outcome === "succeeded" ? id(9) : null, provider_identity_private: true,
    },
    error: null,
  }));
  const sent = [];
  const answer = { providerMessageId: "wz-1", providerObservedAt: NOW };
  await executePlatformManualWhatsAppSend(service.client, {
    authorization: {
      organizationId: ORG, manualSendAuthorizationId: AUTH, communicationConversationId: CONV, sourceMessageId: SRC, aiDraftId: null,
      finalText, finalTextSha256: SHA, workItemId: WORK,
    },
    visibilityTimeoutSeconds: 120, workerRef: "w", claimRequestId: ORG, completionRequestId: ORG,
  }, {
    resolveWazzupProvider: async () => ({
      sendText: async (input) => { sent.push(["text", input]); return answer; },
      sendFile: async (input) => { sent.push(["file", input]); return answer; },
    }),
    resolveQuickReplyFile: resolveFile,
  });
  const finish = service.calls.at(-1).args;
  return { sent, outcome: finish.p_outcome, code: finish.p_error_code };
}

test("вместо подписи «📎 имя.pdf» провайдеру уходит ровно один файл по ссылке", async () => {
  const result = await sendClaimed({ finalText: CAPTION, resolveFile: async () => "https://storage.example.invalid/a.pdf" });
  assert.deepEqual(result.sent, [["file", { channelId: CHANNEL, chatId: "996555000001", crmMessageId: WORK, contentUri: "https://storage.example.invalid/a.pdf" }]]);
  assert.equal(result.outcome, "succeeded");
});

test("обычный текст файла не ищет; подпись, за которой нет файла, уходит как набрана", async () => {
  let asked = 0;
  const text = await sendClaimed({ finalText: "Здравствуйте", resolveFile: async () => { asked += 1; return null; } });
  assert.equal(asked, 0);
  assert.deepEqual(text.sent.map(([kind]) => kind), ["text"]);
  const typed = await sendClaimed({ finalText: "📎 не файл", resolveFile: async () => null });
  assert.deepEqual(typed.sent.map(([kind]) => kind), ["text"]);
});

test("ссылка не получилась — ничего не отправлено: вместо файла подпись не уходит", async () => {
  const failed = await sendClaimed({ finalText: CAPTION, resolveFile: async () => { throw new Error("storage"); } });
  assert.deepEqual(failed, { sent: [], outcome: "terminal_error", code: "file_unavailable" });
});

// --- чат в Chromium: настоящий InboxChat, действия сервера подменены и только записываются ------------------------------
const root = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));

const ENTRY = `
import { createRoot } from "react-dom/client";
import { InboxChat } from "./src/components/staff/inbox/InboxChat.tsx";
import { ViewOnlyProvider } from "./src/components/staff/view-as/view-only.tsx";
let view;
window.__unmount = () => view.unmount();
window.__mount = () => {
  view = createRoot(document.getElementById("root"));
  view.render(
    <ViewOnlyProvider value={window.__VIEW_ONLY === true}><InboxChat conversationId="${CONV}" person="Выдуманный клиент" listPulse={null} searchQuery={null} sort="recent" tab="all"
      storageScope="test" mediaAttachmentContext={null} assistant={window.__AI ? {} : null}
      chat={{ messages: [], hasOlder: false, attempts: window.__ATTEMPTS, latestInboundMessageId: "${SRC}", replyAccess: "allowed",
        readAt: "${NOW}", pulse: "1", ...window.__CHAT }} /></ViewOnlyProvider>,
  );
};
window.__mount();
document.documentElement.dataset.ready = "true";`;

const STUBS = {
  // «wait» — сервер ещё не ответил: тест отвечает сам через window.__answer(итог).
  "actions": `const call = (kind) => async (input) => { window.__sent.push({ kind, ...input });
      let status = window.__STATUS;
      if (status === "wait") status = await new Promise((resolve) => { window.__answer = resolve; });
      if (status === "offline") throw new Error("offline");
      return { status, workItemId: null, attemptId: null, messageId: null }; };
    export const sendPlatformWhatsAppMessageAction = call("text");
    export const sendPlatformWhatsAppFileAction = call("file");
    export const reconcilePlatformWhatsAppSendAction = async () => ({ status: "unavailable" });`,
  "replies": `export async function loadQuickRepliesAction() { return [
      { id: "t1", title: "Цены", body: "От 3000 долларов в год." },
      { id: "${NODE}", title: "Малайзия Пример университет", body: "", files: [{ id: "${NODE}", name: "${FILE_NAME}" }] },
      { id: "pack", title: "Ханчжоу Пример", body: "", files: ${JSON.stringify(FILES.map((file, n) => ({ id: file, name: `photo_0${n + 1}.jpeg` })))} } ]; }
    export async function loadCaseChatQuickRepliesAction() { return []; }`,
  "notes": `export async function createCaseNoteAction(previous) { return previous; }`,
  "navigation": `export const useRouter = () => ({ refresh() {}, push() {}, replace() {} });
    export const usePathname = () => "/inbox"; export const useSearchParams = () => new URLSearchParams();`,
  "pulse": `export function useInboxPulse() { return { stalled: false, resume() {} }; }`,
  "media": `export function InboxMessageMedia() { return null; } export function MediaAttachmentForm() { return null; }`,
  // Окно ИИ: тесту важно только, появилось ли оно.
  "ai": `export function InboxAiAssistant({ autoreply }) { window.__aiShown = true; window.__aiAutoreply = autoreply; return null; }`,
};

const browserRequired = process.env.EVO_REQUIRE_BROWSER === "1";
let kitPromise;
const cleanups = [];
after(async () => { for (const cleanup of cleanups) await cleanup(); });

function browserKit() {
  kitPromise ??= (async () => {
    let chromium;
    try { ({ chromium } = createRequire(root("package.json"))("playwright")); } catch (error) { if (browserRequired) throw error; return { skip: "playwright не установлен" }; }
    const dir = mkdtempSync(join(tmpdir(), "quick-replies-send-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    let browser;
    try {
      const out = join(dir, "client.js");
      await build({
        stdin: { contents: ENTRY, resolveDir: root(""), sourcefile: "entry.jsx", loader: "jsx" },
        outfile: out, bundle: true, format: "iife", platform: "browser", jsx: "automatic", tsconfig: root("tsconfig.json"),
        absWorkingDir: root(""), nodePaths: [root("node_modules")], logLevel: "silent",
        define: { "process.env.NODE_ENV": '"production"' }, loader: { ".png": "dataurl", ".css": "empty" },
        banner: { js: 'var process = globalThis.process || { env: { NODE_ENV: "production" } };' },
        plugins: [{
          name: "quick-replies-send-test",
          setup(b) {
            const stub = (filter, name) => b.onResolve({ filter }, () => ({ path: name, namespace: "stub" }));
            stub(/platform-provider-actions$/, "actions");
            stub(/inbox-quick-replies-actions$/, "replies");
            stub(/platform-case-note-actions$/, "notes");
            stub(/^next\/navigation$/, "navigation");
            stub(/useInboxPulse$/, "pulse");
            stub(/InboxMessageMedia$/, "media");
            stub(/InboxAiAssistant$/, "ai");
            b.onResolve({ filter: /^server-only$/ }, () => ({ path: "server-only", namespace: "stub" }));
            b.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({ contents: STUBS[args.path] ?? "", loader: "js" }));
          },
        }],
      });
      browser = await chromium.launch({ headless: true });
      cleanups.push(() => browser.close());
      return { browser, script: readFileSync(out, "utf8") };
    } catch (error) {
      await browser?.close();
      if (browserRequired) throw error;
      return { skip: `Chromium не запустился: ${error.message}` };
    }
  })();
  return kitPromise;
}

async function openChat(t, status = "sent", attempts = [], { chat = {}, assistant = false, viewOnly = false, stored = null } = {}) {
  const kit = await browserKit();
  if (kit.skip) { t.skip(kit.skip); return null; }
  const context = await kit.browser.newContext({ viewport: { width: 1280, height: 800 } });
  cleanups.push(() => context.close());
  const page = await context.newPage();
  await page.route("http://localhost:4174/", (route) => route.fulfill({ contentType: "text/html", body: '<!doctype html><div id="root"></div>' }));
  const open = async () => {
    await page.goto("http://localhost:4174/");
    await page.evaluate(([value, list, overrides, ai, viewing, queue]) => {
      window.__STATUS = value; window.__sent = []; window.__ATTEMPTS = list; window.__CHAT = overrides; window.__AI = ai;
      window.__VIEW_ONLY = viewing; window.__refused = 0;
      window.addEventListener("evo-view-only-refused", () => { window.__refused += 1; });
      if (queue) localStorage.setItem(queue.key, queue.value);
    }, [status, attempts, chat, assistant, viewOnly, stored && { key: `evo-whatsapp-chat-v1:test:${CONV}`, value: JSON.stringify(stored) }]);
    await page.addScriptTag({ content: kit.script });
    await page.waitForSelector(chat.replyAccess ? '[data-testid="v3-inbox-reply-unavailable"]' : "html[data-ready=true] textarea");
  };
  await open();
  const view = {
    reload: open,
    /** Ушёл в другой чат и вернулся: компонент пересоздаётся, вкладка та же. */
    async leave() { await page.evaluate(() => window.__unmount()); },
    async comeBack() { await page.evaluate(() => window.__mount()); await view.field.waitFor(); },
    answer: (value) => page.evaluate((next) => { window.__STATUS = "sent"; window.__answer(next); }, value),
    status: (value) => page.evaluate((next) => { window.__STATUS = next; }, value),
    calls: async (count) => { await page.waitForFunction((n) => window.__sent.length >= n, count); await page.waitForTimeout(250); return view.sent(); },
    async attachWithText(text) {
      await view.field.click();
      await view.field.pressSequentially(`${text} /малай`);
      await page.getByRole("option").first().waitFor();
      await view.field.press("Enter");
      await view.chip.waitFor();
    },
    page, field: page.getByLabel("Сообщение клиенту"), chip: page.locator('[data-testid="v3-inbox-attachment"]'),
    sent: () => page.evaluate(() => window.__sent),
    async attach() {
      await view.field.click();
      await view.field.pressSequentially("/малай");
      await page.getByRole("option").first().waitFor();
      await view.field.press("Enter");
      await view.chip.waitFor();
    },
  };
  return view;
}

// «Смотреть как»: очередь отправки живёт в браузере под ключом просматриваемого сотрудника и сама повторяет
// неотвеченное. Поэтому под чужими глазами в неё ничего не пишется и из неё ничего не уходит.
test("«Смотреть как»: чат ничего не ставит в очередь и не досылает, а говорит «Только просмотр»", async (t) => {
  const old = (requestId, text, state) => ({ requestId, text, state, sourceMessageId: SRC, createdAt: NOW });
  const view = await openChat(t, "sent", [], { viewOnly: true,
    stored: { draft: "", local: [old(REQUEST, "Ждало отправки", "sending"), old(WORK, "Связь прервалась тогда", "lost")] } });
  if (!view) return;
  await view.field.fill("Новый текст");
  await view.field.press("Enter");
  await view.page.waitForFunction(() => window.__refused === 1);
  await view.page.getByRole("button", { name: "Повторить" }).click();
  await view.page.waitForFunction(() => window.__refused === 2);
  await view.page.waitForTimeout(250);
  assert.deepEqual(await view.sent(), [], "ни старое, ни новое на сервер не уходит");
  assert.equal(await view.field.inputValue(), "Новый текст", "написанное остаётся в поле");
  const saved = await view.page.evaluate((key) => JSON.parse(localStorage.getItem(key)), `evo-whatsapp-chat-v1:test:${CONV}`);
  assert.deepEqual(saved.local.map((item) => [item.text, item.state]), [["Ждало отправки", "sending"], ["Связь прервалась тогда", "lost"]]);
});

test("первый Enter только прикладывает PDF, второй отправляет его один раз", async (t) => {
  const view = await openChat(t);
  if (!view) return;
  await view.attach();
  assert.equal(await view.field.inputValue(), "", "«/малай» стёрто, в поле ничего лишнего");
  assert.deepEqual(await view.sent(), [], "выбор из списка ничего не отправляет");
  await view.field.press("Enter");
  await view.page.waitForFunction(() => window.__sent.length === 1);
  const [only] = await view.sent();
  assert.deepEqual({ ...only, requestId: typeof only.requestId }, { kind: "file", conversationId: CONV, sourceMessageId: SRC, requestId: "string", nodeId: NODE });
  assert.equal(await view.chip.count(), 0);
  await view.field.press("Enter");
  await view.page.waitForTimeout(200);
  assert.equal((await view.sent()).length, 1);
});

/** Прикладывает пакет из трёх файлов. */
async function attachPackage(view, text = "") {
  await view.field.click();
  await view.field.pressSequentially(`${text}/ханч`);
  await view.page.getByRole("option").first().waitFor();
  await view.field.press("Enter");
  await view.chip.first().waitFor();
}
const answerKeepWaiting = (view, value) => view.page.evaluate((next) => window.__answer(next), value);
const shape = (calls) => calls.map((call) => [call.kind, call.text ?? call.nodeId]);

test("пакет: текст и каждый файл уходят по одному, по порядку", async (t) => {
  const view = await openChat(t);
  if (!view) return;
  await attachPackage(view, "Посмотрите: ");
  assert.equal(await view.chip.count(), 3);
  assert.deepEqual(await view.sent(), [], "выбор пакета ничего не отправляет");
  await view.field.press("Enter");
  const calls = await view.calls(4);
  assert.deepEqual(shape(calls), [["text", "Посмотрите:"], ...FILES.map((file) => ["file", file])]);
  assert.equal(new Set(calls.map((call) => call.requestId)).size, 4);
  assert.equal(await view.chip.count(), 0);
});

test("пакет: следующий файл ждёт подтверждения, а после отказа остаток возвращается под поле", async (t) => {
  const view = await openChat(t, "wait");
  if (!view) return;
  await attachPackage(view);
  await view.field.press("Enter");
  assert.deepEqual(shape(await view.calls(1)), [["file", FILES[0]]], "второй файл не идёт, пока не подтверждён первый");
  await answerKeepWaiting(view, "sent");
  assert.deepEqual(shape(await view.calls(2)).at(-1), ["file", FILES[1]]);
  await answerKeepWaiting(view, "stale_source");
  await view.page.getByRole("alert").first().waitFor();
  assert.deepEqual(await view.page.getByTestId("v3-inbox-attachment").locator("span.truncate").allTextContents(), ["photo_02.jpeg", "photo_03.jpeg"]);
  assert.equal((await view.sent()).length, 2);
  await view.status("sent");
  await view.page.getByRole("button", { name: "Отправить" }).click();
  assert.deepEqual(shape(await view.calls(4)).slice(2), [["file", FILES[1]], ["file", FILES[2]]]);
});

test("пакет: ушёл из чата посреди отправки — остальные файлы ждут нажатия", async (t) => {
  const view = await openChat(t, "wait");
  if (!view) return;
  await attachPackage(view);
  await view.field.press("Enter");
  await view.calls(1);
  await answerKeepWaiting(view, "sent");
  await view.calls(2);
  await view.leave();
  await view.answer("sent");
  await view.comeBack();
  await view.chip.waitFor();
  assert.equal(await view.chip.count(), 1);
  assert.deepEqual(shape(await view.calls(2)), [["file", FILES[0]], ["file", FILES[1]]]);
});

test("черновик прежнего вида с одним файлом не теряется", async (t) => {
  const view = await openChat(t);
  if (!view) return;
  await stored(view, { draft: "Добрый день", file: { nodeId: NODE, title: FILE_NAME }, local: [] });
  await view.reload();
  await view.chip.waitFor();
  assert.equal(await view.field.inputValue(), "Добрый день");
});

test("написанный текст уходит первым, файл — отдельным сообщением; крестик убирает файл", async (t) => {
  const view = await openChat(t);
  if (!view) return;
  await view.attach();
  await view.page.getByRole("button", { name: /Убрать файл/ }).click();
  assert.equal(await view.chip.count(), 0);
  assert.equal(await view.page.getByRole("button", { name: "Отправить" }).isEnabled(), false);
  await view.field.pressSequentially("Посмотрите: /малай");
  await view.page.getByRole("option").first().waitFor();
  await view.field.press("Enter");
  await view.page.getByRole("button", { name: "Отправить" }).click();
  await view.page.waitForFunction(() => window.__sent.length === 2);
  const sent = await view.sent();
  assert.deepEqual(sent.map((call) => [call.kind, call.text ?? call.nodeId]), [["text", "Посмотрите:"], ["file", NODE]]);
  // Ответ на последнее сообщение клиента; получателя и адрес браузер не называет.
  assert.deepEqual(Object.keys(sent[0]).sort(), ["conversationId", "kind", "requestId", "sourceMessageId", "text"]);
  assert.equal(sent[0].sourceMessageId, SRC);
  assert.notEqual(sent[0].requestId, sent[1].requestId);
});

test("отказ до записи возвращает файл к полю, а не подпись в текст", async (t) => {
  const view = await openChat(t, "receive_only");
  if (!view) return;
  await view.attach();
  await view.field.press("Enter");
  await view.page.getByRole("alert").waitFor();
  await view.chip.waitFor();
  assert.equal(await view.field.inputValue(), "");
});

test("убранный из быстрых ответов PDF не возвращается к полю; отказ можно убрать из ленты", async (t) => {
  const view = await openChat(t, "file_gone");
  if (!view) return;
  await view.attach();
  await view.field.press("Enter");
  await view.page.getByRole("button", { name: "Убрать", exact: true }).click();
  assert.equal(await view.page.getByTestId("v3-inbox-outgoing").count(), 0);
  assert.equal(await view.chip.count(), 0);
  assert.equal(await view.field.inputValue(), "");
});

test("связь прервалась: «Повторить» идёт тем же requestId и тем же файлом", async (t) => {
  const view = await openChat(t, "offline");
  if (!view) return;
  await view.attach();
  await view.field.press("Enter");
  await view.page.getByRole("button", { name: "Повторить" }).click();
  await view.page.waitForFunction(() => window.__sent.length === 2);
  const [first, second] = await view.sent();
  assert.deepEqual(second, first);
  assert.equal(first.kind, "file");
});

test("перезагрузка не теряет написанное и приложенный PDF и ничего не отправляет", async (t) => {
  const view = await openChat(t);
  if (!view) return;
  await view.attach();
  await view.field.pressSequentially("Добрый день");
  await view.reload();
  await view.chip.waitFor();
  assert.equal(await view.field.inputValue(), "Добрый день");
  assert.deepEqual(await view.sent(), []);
});

test("неизвестный итог файла сам не повторяется и не предлагает вставить подпись текстом", async (t) => {
  const view = await openChat(t, "unknown");
  if (!view) return;
  await view.attach();
  await view.field.press("Enter");
  await view.page.getByText("Результат неизвестен").waitFor();
  await view.page.waitForTimeout(300);
  assert.equal((await view.sent()).length, 1);
  assert.equal(await view.page.getByRole("button", { name: "Вернуть текст в поле" }).count(), 0);
});

test("текст не подтверждён — PDF не идёт и возвращается к полю", async (t) => {
  for (const status of ["rejected", "unknown", "stale_source", "queued", "sending", "unavailable", "offline"]) {
    const view = await openChat(t, status);
    if (!view) return;
    await view.attachWithText("Посмотрите:");
    await view.field.press("Enter");
    await view.calls(1);
    await view.chip.waitFor();
    assert.deepEqual((await view.calls(1)).map((call) => call.kind), ["text"], status);
  }
});

test("ушёл из чата, пока текст отправлялся: PDF сам не уходит ни тогда, ни при возвращении", async (t) => {
  const view = await openChat(t, "wait");
  if (!view) return;
  await view.attachWithText("Посмотрите:");
  await view.field.press("Enter");
  await view.calls(1);
  await view.leave();
  await view.answer("sent");
  await view.comeBack();
  await view.chip.waitFor();
  assert.deepEqual((await view.calls(1)).map((call) => call.kind), ["text"]);
});

test("перезагрузка, пока текст отправлялся: текст повторяется, как прежде, а PDF ждёт нажатия", async (t) => {
  const view = await openChat(t, "wait");
  if (!view) return;
  await view.attachWithText("Посмотрите:");
  await view.field.press("Enter");
  await view.calls(1);
  await view.reload();
  await view.chip.waitFor();
  assert.deepEqual((await view.calls(1)).map((call) => call.kind), ["text"]);
  await view.answer("sent");
  await view.page.getByRole("button", { name: "Отправить" }).click();
  assert.equal((await view.calls(2)).at(-1).kind, "file");
});

test("PDF, уже ушедший на сервер, после возвращения повторяет только кнопка и тем же requestId", async (t) => {
  for (const [leave, label] of [
    [async (view) => { await view.leave(); await view.answer("queued"); await view.comeBack(); }, "Не ушло: очередь чата не освободилась"],
    [async (view) => { await view.reload(); }, "Связь прервалась"],
  ]) {
    const view = await openChat(t, "wait");
    if (!view) return;
    await view.attach();
    await view.field.press("Enter");
    const [first] = await view.calls(1);
    await leave(view);
    await view.status("sent");
    await view.page.getByText(label).waitFor();
    await view.page.waitForTimeout(5500); // дольше первого самоповтора «ждёт очереди»
    const before = await view.sent();
    assert.ok(before.length <= 1, `само не повторяется: ${label}`);
    await view.page.getByRole("button", { name: /Повторить/ }).click();
    await view.page.waitForFunction((n) => window.__sent.length > n, before.length);
    assert.deepEqual((await view.sent()).at(-1), first);
  }
});

test("удержанный Enter прикладывает PDF и не отправляет его", async (t) => {
  const view = await openChat(t);
  if (!view) return;
  await view.field.click();
  await view.field.pressSequentially("/малай");
  await view.page.getByRole("option").first().waitFor();
  await view.page.keyboard.down("Enter");
  await view.chip.waitFor();
  await view.page.keyboard.down("Enter"); // автоповтор той же клавиши
  await view.page.keyboard.down("Enter");
  await view.page.keyboard.up("Enter");
  await view.page.waitForTimeout(250);
  assert.deepEqual(await view.sent(), []);
  assert.equal(await view.field.inputValue(), "");
  await view.field.press("Enter");
  assert.equal((await view.calls(1)).length, 1);
});

test("при приложенном PDF Enter в открытом «/» без строк ничего не отправляет", async (t) => {
  const view = await openChat(t);
  if (!view) return;
  await view.attach();
  await view.field.pressSequentially("/нетакого");
  await view.page.getByText("Ничего не найдено").first().waitFor();
  await view.field.press("Enter");
  await view.page.waitForTimeout(250);
  assert.deepEqual(await view.sent(), []);
  assert.equal(await view.chip.count(), 1);
});

test("отказ при повторе файла не кладёт «📎 имя.pdf» в черновик", async (t) => {
  const view = await openChat(t, "offline");
  if (!view) return;
  await view.attach();
  await view.field.press("Enter");
  await view.status("stale_source");
  await view.page.getByRole("button", { name: "Повторить" }).click();
  await view.chip.waitFor();
  assert.equal(await view.field.inputValue(), "");

  // Повтор записанной сервером отправки (с другого устройства): приложенного файла в браузере нет, только подпись.
  const stalled = {
    autoreply: false, attemptId: null, workItemId: WORK, requestId: REQUEST, status: "queued", reconciliationRequired: false,
    text: CAPTION, authorName: "Вы", authorIsViewer: true, at: "2026-01-12T08:00:00+00:00", claimedAt: null,
    sourceMessageId: SRC, failureCode: null, readback: null, readbackSettled: false,
  };
  const other = await openChat(t, "stale_source", [stalled]);
  await other.page.getByRole("button", { name: /Повторить/ }).click();
  await other.page.getByRole("alert").first().waitFor();
  assert.equal((await other.calls(1))[0].requestId, REQUEST);
  assert.equal(await other.field.inputValue(), "");
});

test("неподготовленный файл не называется отказом WhatsApp", async (t) => {
  const rejected = {
    autoreply: false, attemptId: id(9), workItemId: WORK, requestId: REQUEST, status: "rejected", reconciliationRequired: false,
    text: CAPTION, authorName: "Вы", authorIsViewer: true, at: NOW, claimedAt: NOW,
    sourceMessageId: SRC, failureCode: "file_unavailable", readback: null, readbackSettled: false,
  };
  const view = await openChat(t, "sent", [rejected]);
  if (!view) return;
  await view.page.getByText("не удалось подготовить файл").waitFor();
  assert.equal(await view.page.getByText("WhatsApp отклонил").count(), 0);
});

const stored = (view, state) => view.page.evaluate(
  ([key, value]) => window.localStorage.setItem(key, JSON.stringify(value)), [`evo-whatsapp-chat-v1:test:${CONV}`, state]);
const serverAttempt = (extra) => ({
  autoreply: false, attemptId: null, workItemId: WORK, requestId: REQUEST, status: "queued", reconciliationRequired: false,
  text: CAPTION, authorName: "Вы", authorIsViewer: true, at: "2026-01-12T08:00:00+00:00", claimedAt: null,
  sourceMessageId: SRC, failureCode: null, readback: null, readbackSettled: false, ...extra,
});

test("обычный текст, начинающийся с «📎 », — обычный текст: уходит, возвращается в поле, повторяется после перезагрузки", async (t) => {
  const TEXT = "📎 выдуманный прайс ниже";
  for (const status of ["sent", "receive_only", "rejected", "wait"]) {
    const view = await openChat(t, status);
    if (!view) return;
    await view.field.fill(TEXT);
    await view.field.press("Enter");
    const [only] = await view.calls(1);
    assert.deepEqual([only.kind, only.text], ["text", TEXT], status);
    if (status === "rejected") {
      assert.equal(await view.field.inputValue(), "");
      await view.page.getByRole("button", { name: "Вернуть текст в поле" }).click();
    }
    if (status === "receive_only" || status === "rejected") assert.equal(await view.field.inputValue(), TEXT, status);
    if (status === "wait") {
      await view.reload();
      assert.deepEqual((await view.calls(1))[0], only, "тот же запрос уходит сам, как любой текст");
    }
  }
});

test("«📎 » текст вместе с PDF не останавливает очередь", async (t) => {
  const view = await openChat(t);
  if (!view) return;
  await view.attachWithText("📎 выдуманный прайс:");
  await view.field.press("Enter");
  await view.calls(2);
  await view.field.fill("и ещё вопрос");
  await view.field.press("Enter");
  assert.deepEqual((await view.calls(3)).map((call) => [call.kind, call.text ?? call.nodeId]),
    [["text", "📎 выдуманный прайс:"], ["file", NODE], ["text", "и ещё вопрос"]]);
});

test("PDF, которому некого ждать, не держит очередь за собой и возвращается к полю", async (t) => {
  const view = await openChat(t);
  if (!view) return;
  const item = (n, extra) => ({
    requestId: id(n), text: "Выдуманный текст", sourceMessageId: SRC, createdAt: NOW, state: "sending", queuedAnswers: 0, ...extra,
  });
  await stored(view, { draft: "", local: [
    item(8, { text: CAPTION, file: { nodeId: NODE, title: "Малайзия Пример университет.pdf" }, after: id(9) }),
    item(7, {}),
  ] });
  await view.reload();
  await view.chip.waitFor();
  assert.deepEqual((await view.calls(1)).map((call) => [call.kind, call.requestId]), [["text", id(7)]]);
});

test("повтор записанной сервером отправки после перезагрузки сам не уходит", async (t) => {
  const view = await openChat(t, "wait", [serverAttempt({})]);
  if (!view) return;
  await view.page.getByRole("button", { name: /Повторить/ }).click();
  await view.calls(1);
  await view.reload();
  await view.page.getByText("Связь прервалась").waitFor();
  await view.page.waitForTimeout(300);
  assert.deepEqual(await view.sent(), []);
  await view.page.getByRole("button", { name: "Повторить" }).click();
  assert.equal((await view.calls(1))[0].requestId, REQUEST);
});

test("отклонённый файл с сервера: браузер помнит, что это был PDF, и не предлагает вставить подпись", async (t) => {
  const view = await openChat(t, "sent", [serverAttempt({ status: "rejected", attemptId: id(9), claimedAt: NOW })]);
  if (!view) return;
  const back = view.page.getByRole("button", { name: "Вернуть текст в поле" });
  await back.waitFor(); // без пометки это обычный текст, какими бы знаками он ни начинался
  await stored(view, { draft: "", local: [], files: [REQUEST] });
  await view.reload();
  await view.page.getByText("Не отправлено").waitFor();
  assert.equal(await back.count(), 0);
});

test("окно ИИ — только рядом с полем ответа; в Instagram тот же помощник без автоответчика", async (t) => {
  for (const [options, shown, autoreply] of [
    [{ assistant: true }, true, true],
    [{ assistant: true, chat: { channel: "instagram" } }, true, false],
    [{ assistant: true, chat: { replyAccess: "no_permission" } }, false, undefined],
  ]) {
    const view = await openChat(t, "sent", [], options);
    if (!view) return;
    await view.page.waitForTimeout(100);
    assert.equal(await view.page.evaluate(() => window.__aiShown === true), shown, JSON.stringify(options));
    assert.equal(await view.page.evaluate(() => window.__aiAutoreply), autoreply, JSON.stringify(options));
  }
});

test("чат Instagram: в «/» нет PDF, ответ не длиннее 1000 знаков", async (t) => {
  const view = await openChat(t, "sent", [], { chat: { channel: "instagram" } });
  if (!view) return;
  await view.field.click();
  await view.field.pressSequentially("/");
  await view.page.getByRole("option").first().waitFor();
  assert.equal(await view.page.getByRole("option").count(), 1, "из двух быстрых ответов остаётся только текстовый");
  assert.equal(await view.page.getByRole("option", { name: /Цены/ }).count(), 1);
  await view.field.fill("а".repeat(1001));
  await view.page.getByText("Сократите до 1000 знаков: сейчас 1001").waitFor();
  assert.equal(await view.page.getByRole("button", { name: "Отправить" }).isEnabled(), false);
  await view.field.fill("а".repeat(1000));
  await view.page.getByRole("button", { name: "Отправить" }).click();
  await view.page.waitForFunction(() => window.__sent.length === 1);
});

// Подпись файла считает база (506), чат показывает её же, пока сервер не ответил. Примеры — те же, что в наборе 506.
test("подпись файла называет пакет, если имя файла с него не начинается", () => {
  assert.equal(quickReplyFileCaption("План.png", "Студенты в Китае"), "📎 Студенты в Китае · План.png");
  assert.equal(quickReplyFileCaption("Презентация.pdf", "Презентация"), "📎 Презентация.pdf");
  assert.equal(quickReplyFileCaption("фото_2.jpg", "ФОТО"), "📎 фото_2.jpg");
  assert.equal(quickReplyFileCaption("x.jpg", "Д".repeat(100)), `📎 ${"Д".repeat(80)} · x.jpg`);
  assert.equal(quickReplyFileCaption("photo_01.jpg"), "📎 photo_01.jpg", "приложенное без названия пакета — как есть");
});
