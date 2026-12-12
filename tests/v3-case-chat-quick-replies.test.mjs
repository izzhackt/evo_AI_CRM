// «/» в поле ответа «Переписки» (решение владельца 11.12.2026): настоящее поле `CaseChatComposer` в Chromium с подменённым
// источником списка. Проверяется поведение: «/» в начале слова открывает список, выбор вставляет текст и ничего не отправляет,
// Esc закрывает список, отказ в чтении не даёт списка и не мешает печатать. Тексты и люди выдуманные.
//
//   node --conditions=react-server --experimental-strip-types --test tests/v3-case-chat-quick-replies.test.mjs
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));

const REPLIES = [
  { id: "r1", title: "Реквизиты для оплаты", body: "Оплата на счёт 0000 0000." },
  { id: "r2", title: "Цены на обучение", body: "От 3000 долларов в год." },
];

const ENTRY = `
import { createRoot } from "react-dom/client";
import { CaseChatComposer } from "./src/components/staff/case-chat/CaseChatComposer.tsx";
const loader = async () => {
  window.__loads += 1;
  if (window.__MODE === "refused") throw new Error("refused");
  return window.__REPLIES;
};
createRoot(document.getElementById("root")).render(
  <CaseChatComposer caseId="case-1" storageScope="test" pendingAttachment={null} onAttachmentConsumed={() => {}}
    replyTo={null} onClearReply={() => {}} onSaved={() => {}} quickRepliesLoader={loader} />,
);
document.documentElement.dataset.ready = "true";`;

// Серверные действия подменяются: отправка только записывается, чтобы увидеть, что выбор из списка её не вызывает.
const POST_STUB = `export async function postCaseChatMessageAction() { window.__posts += 1; return { status: "unavailable", requestId: null }; }`;
const QUICK_STUB = `export async function loadQuickRepliesAction() { return []; }
export async function loadCaseChatQuickRepliesAction() { return []; }`;

const browserRequired = process.env.EVO_REQUIRE_BROWSER === "1";
let kitPromise;
const cleanups = [];
after(async () => { for (const cleanup of cleanups) await cleanup(); });

function browserKit() {
  kitPromise ??= (async () => {
    let chromium;
    try { ({ chromium } = createRequire(root("package.json"))("playwright")); } catch (error) { if (browserRequired) throw error; return { skip: "playwright не установлен" }; }
    const dir = mkdtempSync(join(tmpdir(), "case-chat-quick-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    let browser;
    try {
      const out = join(dir, "client.js");
      await build({
        stdin: { contents: ENTRY, resolveDir: root(""), sourcefile: "entry.jsx", loader: "jsx" },
        outfile: out, bundle: true, format: "iife", platform: "browser", jsx: "automatic", tsconfig: root("tsconfig.json"),
        absWorkingDir: root(""), nodePaths: [root("node_modules")], logLevel: "silent",
        define: { "process.env.NODE_ENV": '"production"' },
        banner: { js: 'var process = globalThis.process || { env: { NODE_ENV: "production" } };' },
        plugins: [{
          name: "case-chat-quick-replies-test",
          setup(b) {
            b.onResolve({ filter: /^server-only$/ }, () => ({ path: "server-only", namespace: "empty" }));
            b.onLoad({ filter: /.*/, namespace: "empty" }, () => ({ contents: "", loader: "js" }));
            b.onLoad({ filter: /platform-case-chat-actions\.ts$/ }, () => ({ contents: POST_STUB, loader: "ts" }));
            b.onLoad({ filter: /inbox-quick-replies-actions\.ts$/ }, () => ({ contents: QUICK_STUB, loader: "ts" }));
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

/** Открывает поле на пустой странице; `mode` — «ok» или «refused» (чтение списка отказано). */
async function openComposer(t, mode = "ok", replies = REPLIES) {
  const kit = await browserKit();
  if (kit.skip) { t.skip(kit.skip); return null; }
  const page = await kit.browser.newPage({ viewport: { width: 1440, height: 900 } });
  cleanups.push(() => page.close());
  await page.route("http://localhost:4173/", (route) => route.fulfill({ contentType: "text/html", body: '<!doctype html><div id="root"></div>' }));
  await page.goto("http://localhost:4173/");
  await page.evaluate(([m, r]) => { window.__MODE = m; window.__REPLIES = r; window.__loads = 0; window.__posts = 0; }, [mode, replies]);
  await page.addScriptTag({ content: kit.script });
  await page.waitForSelector("html[data-ready=true] textarea");
  return { page, field: page.getByLabel("Сообщение в переписке"), menu: page.locator('[data-testid="v3-inbox-quick-replies"]') };
}

test("«/» в начале слова открывает список из источника; внутри слова — нет", async (t) => {
  const view = await openComposer(t);
  if (!view) return;
  const { page, field, menu } = view;
  await field.click();
  await field.pressSequentially("/");
  await menu.waitFor();
  assert.deepEqual(await page.getByRole("option").allInnerTexts().then((all) => all.map((text) => text.includes("Реквизиты"))), [true, false]);
  assert.equal(await page.getByRole("option").count(), 2);
  await field.fill("");
  assert.equal(await menu.count(), 0, "пустое поле — списка нет");
  await field.pressSequentially("Добрый день /цен");
  await menu.waitFor();
  assert.equal(await page.getByRole("option").count(), 1, "список сужается по набранному");
  await field.fill("");
  await field.pressSequentially("и/или");
  assert.equal(await menu.count(), 0, "«/» внутри слова списка не открывает");
});

test("выбор вставляет текст на место «/запроса» и ничего не отправляет", async (t) => {
  const view = await openComposer(t);
  if (!view) return;
  const { page, field, menu } = view;
  await field.click();
  await field.pressSequentially("Здравствуйте! /цен");
  await menu.waitFor();
  await field.press("Enter");
  assert.equal(await field.inputValue(), "Здравствуйте! От 3000 долларов в год.");
  assert.equal(await menu.count(), 0, "после выбора список закрыт");
  // Мышью тоже вставляется, а не отправляется.
  await field.fill("");
  await field.pressSequentially("/");
  await menu.waitFor();
  await page.getByRole("option").first().click();
  assert.equal(await field.inputValue(), "Оплата на счёт 0000 0000.");
  assert.equal(await page.evaluate(() => window.__posts), 0, "сообщение не отправлено");
});

test("Esc закрывает список и оставляет набранное", async (t) => {
  const view = await openComposer(t);
  if (!view) return;
  const { field, menu } = view;
  await field.click();
  await field.pressSequentially("/рек");
  await menu.waitFor();
  await field.press("Escape");
  assert.equal(await menu.count(), 0);
  assert.equal(await field.inputValue(), "/рек");
});

test("отказ в чтении: списка нет, печатать и «Отправить» можно как раньше", async (t) => {
  const view = await openComposer(t, "refused");
  if (!view) return;
  const { page, field, menu } = view;
  await field.click();
  await field.pressSequentially("/");
  await page.waitForFunction(() => window.__loads > 0);
  await field.pressSequentially("цены для Аружан Примеровой");
  assert.equal(await menu.count(), 0, "меню не показывается");
  assert.equal(await field.inputValue(), "/цены для Аружан Примеровой");
  assert.equal(await page.getByRole("button", { name: "Отправить" }).isEnabled(), true);
});

test("пустая папка: списка и подсказок нет", async (t) => {
  const view = await openComposer(t, "ok", []);
  if (!view) return;
  const { page, field, menu } = view;
  await field.click();
  await field.pressSequentially("/");
  await page.waitForFunction(() => window.__loads > 0);
  await field.pressSequentially("а");
  assert.equal(await menu.count(), 0);
});
