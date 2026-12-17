// «Страна поступления» (решение владельца 07.12.2026: «сменить страну» убрана с «Главной», страну меняют в настройках):
// в настоящем Chromium работают настоящие компоненты веб-портала, серверное действие подменено заглушкой, которая
// записывает вызовы и ведёт себя, как скажет тест (успех, сбой, обрыв сети, ожидание).
//
//   - «Профиль → Страна поступления» (`CountryChoiceSetting`): страна и тихая кнопка, выбор раскрывается по нажатию,
//     запись идёт один раз с `requestId`, повтор после сбоя — с тем же, фокус возвращается на кнопку;
//   - первый выбор на «Главной» (`CountryTimeline` без страны): выбор открыт сразу, «Сменить страну» там нет.
//
// Тексты берутся из словаря, а не из исходников файлов: тест проверяет поведение.
//
//   node --test tests/portal-country-setting.test.mjs
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

import { PORTAL_DICTIONARIES } from "../src/lib/portal/i18n.ts";

const ru = PORTAL_DICTIONARIES.timeline.ru;
const root = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

/* ------------------------------------------------------------------ стенд */

// Серверное действие `setStudentCountryChoiceAction` ("use server") в браузере недоступно: вместо него заглушка. Она
// записывает вызов, ждёт, пока тест её отпустит (`__hold`), и отвечает по плану (`__plan`: "ok", "fail", "throw").
// Успех, как настоящее `refresh()`, заново отдаёт странице выбор студента: компоненты получают новые свойства, а своё
// состояние (открыт ли выбор, фокус) сохраняют.
const ACTION_STUB = `
export async function setStudentCountryChoiceAction(country, requestId) {
  window.__calls.push({ country, requestId });
  const step = window.__plan.length > 0 ? window.__plan.shift() : "ok";
  if (window.__hold) await new Promise((resolve) => { window.__release = resolve; });
  if (step === "throw") throw new Error("offline");
  if (step === "fail") return { ok: false };
  window.__serverSaved(country);
  return { ok: true, country };
}`;
const LINK_SHIM = `
const React = require("react");
const DROP = new Set(["prefetch", "scroll", "replace", "shallow", "locale", "passHref", "legacyBehavior", "onNavigate", "as"]);
function Link(props) {
  const rest = {};
  for (const [key, value] of Object.entries(props)) if (!DROP.has(key)) rest[key] = value;
  return React.createElement("a", rest);
}
module.exports = Link; module.exports.default = Link; module.exports.__esModule = true;
`;
const APP = `
import { useState } from "react";
import { CountryTimeline } from "@/components/portal/home/CountryTimeline";
import { CountryChoiceSetting } from "@/components/portal/profile/CountryChoiceSetting";
import { ProfileIcon } from "@/components/portal/profile/ProfileIcon";
import { getPortalStrings } from "@/lib/portal/i18n";
import { timelineCountryOptions } from "@/lib/portal/student-journey";

const strings = getPortalStrings("timeline", "ru");
const options = timelineCountryOptions("ru");

export function App({ initial }) {
  const [server, setServer] = useState(initial.server);
  if (typeof window !== "undefined") window.__serverSaved = (country) => setServer({ choice: country, source: "saved", readFailed: false });
  if (initial.screen === "home") {
    // Как страница: пока страны нет — выбор первым блоком, выбрана — на его месте путь.
    return (
      <main className="pt-page">
        <header className="pt-page-header"><h1 className="pt-page-title">Главная</h1></header>
        {server.choice ? <p data-testid="home-path">{server.choice}</p> : <CountryTimeline view={null} readFailed={server.readFailed} options={options} strings={strings} />}
      </main>
    );
  }
  return (
    <main className="pt-page pt-profile">
      <header className="pt-page-header"><h1 className="pt-page-title">Профиль</h1></header>
      <div className="pt-profile-sections">
        <section aria-labelledby="portal-profile-country" className="pt-profile-card">
          <h2 id="portal-profile-country" className="pt-section-title"><ProfileIcon name="country" />{strings.choiceGroup}</h2>
          <CountryChoiceSetting choice={server.choice} source={server.source} readFailed={server.readFailed} options={options} strings={strings} />
        </section>
      </div>
    </main>
  );
}`;
const BROWSER_SSR = `import { renderToString } from "react-dom/server";
import { App } from "./app.tsx";
export const render = (initial) => renderToString(<App initial={initial} />);`;
const BROWSER_CLIENT = `import { hydrateRoot } from "react-dom/client";
import { App } from "./app.tsx";
hydrateRoot(document.getElementById("root"), <App initial={window.__INITIAL} />, { onRecoverableError: (error) => window.__errors.push(String(error)) });
document.documentElement.dataset.ready = "true";`;

let kitPromise;
const cleanups = [];
after(async () => { for (const cleanup of cleanups) await cleanup(); });
// Проверки PR ставят Chromium и задают EVO_REQUIRE_BROWSER=1 (PLAN_CHANGES 22.11.2026): там браузер, который не запустился,
// проваливает тесты, а не пропускает. На ноутбуке без браузеров Playwright они пропускаются.
const browserRequired = process.env.EVO_REQUIRE_BROWSER === "1";
function browserKit() {
  kitPromise ??= (async () => {
    let chromium;
    try { ({ chromium } = createRequire(root("package.json"))("playwright")); } catch (error) { if (browserRequired) throw error; return { skip: "playwright не установлен" }; }
    const dir = mkdtempSync(join(tmpdir(), "country-setting-"));
    let browser;
    try {
      const resolveRoot = root("");
      const common = {
        bundle: true, jsx: "automatic", tsconfig: root("tsconfig.json"), absWorkingDir: resolveRoot, nodePaths: [root("node_modules")], logLevel: "silent",
        define: { "process.env.NODE_ENV": '"production"' },
        plugins: [{
          name: "country-setting-browser",
          setup(b) {
            b.onResolve({ filter: /^server-only$/ }, () => ({ path: "server-only", namespace: "empty" }));
            b.onLoad({ filter: /.*/, namespace: "empty" }, () => ({ contents: "", loader: "js" }));
            b.onResolve({ filter: /^next\/link$/ }, () => ({ path: "next-link", namespace: "link" }));
            b.onLoad({ filter: /.*/, namespace: "link" }, () => ({ contents: LINK_SHIM, resolveDir: resolveRoot, loader: "js" }));
            b.onResolve({ filter: /^@\/lib\/portal\/country-choice-actions$/ }, () => ({ path: "country-choice-actions", namespace: "action" }));
            b.onLoad({ filter: /.*/, namespace: "action" }, () => ({ contents: ACTION_STUB, loader: "js" }));
            b.onLoad({ filter: /\.css$/ }, () => ({ contents: "", loader: "js" }));
          },
        }],
      };
      writeFileSync(join(dir, "app.tsx"), APP);
      writeFileSync(join(dir, "ssr.tsx"), BROWSER_SSR);
      writeFileSync(join(dir, "client.tsx"), BROWSER_CLIENT);
      await build({ ...common, entryPoints: [join(dir, "ssr.tsx")], outfile: join(dir, "ssr.cjs"), platform: "node", format: "cjs" });
      await build({ ...common, entryPoints: [join(dir, "client.tsx")], outfile: join(dir, "client.js"), platform: "browser", format: "iife", banner: { js: 'var process = globalThis.process || { env: { NODE_ENV: "production" } };' } });
      browser = await chromium.launch({ headless: true });
    } catch (error) {
      rmSync(dir, { recursive: true, force: true });
      if (browserRequired) throw error;
      return { skip: `Chromium не запустился: ${String(error?.message ?? error).split("\n")[0]}` };
    }
    const { render } = createRequire(import.meta.url)(join(dir, "ssr.cjs"));
    const clientJs = readFileSync(join(dir, "client.js"), "utf8");
    const portalCss = readFileSync(root("src/app/(portal)/portal.css"), "utf8");
    const server = createServer((request, response) => {
      const url = new URL(request.url, "http://x");
      if (url.pathname === "/client.js") { response.writeHead(200, { "content-type": "text/javascript" }); response.end(clientJs); return; }
      // Адрес задаёт сценарий: /profile или /home, ?choice=MY&source=application&failed=1
      const initial = {
        screen: url.pathname === "/home" ? "home" : "profile",
        server: { choice: url.searchParams.get("choice"), source: url.searchParams.get("source"), readFailed: url.searchParams.get("failed") === "1" },
      };
      response.writeHead(200, { "content-type": "text/html" });
      response.end(`<!doctype html><html lang="ru" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>country</title><style>${portalCss}</style></head><body><div class="pt-shell"><div class="pt-body"><div id="root" class="pt-content v3-world">${render(initial)}</div></div></div>
<script>window.__INITIAL=${JSON.stringify(initial)};</script><script src="/client.js"></script></body></html>`);
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    cleanups.push(async () => { await browser.close(); server.close(); rmSync(dir, { recursive: true, force: true }); });
    return {
      async open(path, { viewport = { width: 1280, height: 900 } } = {}) {
        // Без анимаций входа: проверяется поведение, а не кадр с полупрозрачным блоком.
        const context = await browser.newContext({ viewport, reducedMotion: "reduce" });
        const page = await context.newPage();
        await page.addInitScript(() => { window.__calls = []; window.__plan = []; window.__hold = false; window.__errors = []; });
        const crashed = [];
        page.on("pageerror", (error) => crashed.push(String(error)));
        await page.goto(`${base}${path}`);
        await page.waitForSelector("html[data-ready=true]", { state: "attached", timeout: 10_000 }).catch((error) => { throw new Error(`${error.message.split("\n")[0]}; ${crashed.join(" | ")}`); });
        return { page, context };
      },
    };
  })();
  return kitPromise;
}

/** Сценарий в настоящем браузере; без браузера (ноутбук без Playwright) тест пропускается. */
function browserTest(name, path, run, options) {
  test(name, async (t) => {
    const kit = await browserKit();
    if (kit.skip) return t.skip(kit.skip);
    const { page, context } = await kit.open(path, options);
    try {
      await run(page);
      assert.deepEqual(await page.evaluate(() => window.__errors), [], "гидратация без ошибок");
    } finally { await context.close(); }
  });
}

/* --------------------------------------------------------------- помощники */

const change = (page) => page.getByRole("button", { name: ru.changeCountry, exact: true });
const cancel = (page) => page.getByRole("button", { name: ru.cancelChange, exact: true });
const option = (page, code) => page.locator(`.pt-journey-option[data-option="${code}"]`);
const calls = (page) => page.evaluate(() => window.__calls);
const planFor = (page, ...steps) => page.evaluate((list) => { window.__plan.push(...list); }, steps);
const waitCalls = (page, count) => page.waitForFunction((n) => window.__calls.length === n, count);
/** Держать каждое действие в ожидании, пока тест не отпустит его (`finishSave`). */
const holdAll = (page) => page.evaluate(() => { window.__hold = true; });
/** Один ход записи: действие началось (его держит заглушка), отпустить и дождаться, пока страница устоится. */
async function finishSave(page, count) {
  await waitCalls(page, count);
  await page.waitForSelector('[aria-busy="true"]');
  await page.evaluate(() => window.__release());
  await page.waitForSelector('[aria-busy="true"]', { state: "detached" });
}
const optionName = async (page, code) => (await option(page, code).locator(".pt-journey-option-name").textContent()).trim();
const rowText = async (page) => (await page.locator(".pt-profile-country-now").textContent()).trim();
const isOpen = async (page) => (await change(page).getAttribute("aria-expanded")) === "true";
/** Дождаться, пока фокус встанет на элемент по селектору (фокус ставят эффекты после обновления страницы). */
const focusOn = (page, selector) => page.waitForFunction((css) => document.activeElement?.matches(css) === true, selector, { timeout: 5000 });
const focusedSelector = (page) => page.evaluate(() => {
  const element = document.activeElement;
  if (!element || element === document.body) return null;
  return element.getAttribute("data-option") ? `option:${element.getAttribute("data-option")}` : `${element.tagName.toLowerCase()}:${element.textContent.trim()}`;
});

/* ------------------------------------------------------- «Профиль → Страна» */

browserTest("«Профиль»: страна и тихая кнопка; выбор закрыт, пока студент его не откроет; читалка слышит страну у кнопки", "/profile?choice=MY&source=application", async (page) => {
  assert.equal(await page.locator(".pt-journey-picker").count(), 0, "выбор не раскрыт");
  assert.equal(await change(page).getAttribute("aria-expanded"), "false");
  assert.equal(await cancel(page).count(), 0);
  // Открыв выбор, видно то же имя страны, что стоит в строке.
  const row = await rowText(page);
  await change(page).click();
  assert.equal(await optionName(page, "MY"), row, "строка называет ту страну, что отмечена в выборе");
  await change(page).click();
  // Кнопку читают вместе со страной: «Сменить страну, Малайзия».
  const described = await change(page).evaluate((button) => document.getElementById(button.getAttribute("aria-describedby"))?.textContent.trim());
  assert.equal(described, row);
});

browserTest("«Профиль»: нажатие раскрывает выбор: страна отмечена и в фокусе, подпись источника, «Отмена»; повторное нажатие закрывает", "/profile?choice=MY&source=application", async (page) => {
  await change(page).click();
  assert.equal(await isOpen(page), true);
  const controls = await change(page).getAttribute("aria-controls");
  assert.ok(controls && (await page.locator(`[id="${controls}"]`).count()) === 1, "кнопка указывает на открытый выбор");
  assert.equal(await page.locator(".pt-journey-option").count(), 10, "девять стран и «Пока не решил»");
  assert.deepEqual(await page.locator('.pt-journey-option[aria-pressed="true"]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-option"))), ["MY"]);
  await focusOn(page, '.pt-journey-option[data-option="MY"]');
  // Страна пришла из анкеты: выбор говорит об этом и о том, что сохранится выбранное.
  const lead = await page.locator(".pt-journey-picker-lead").textContent();
  assert.ok(lead.includes(ru.sourceApplication) && lead.includes(ru.changeLead), lead);
  assert.equal(await cancel(page).count(), 1);
  await change(page).click();
  assert.equal(await isOpen(page), false);
  assert.equal(await page.locator(".pt-journey-picker").count(), 0);
});

browserTest("«Профиль»: выбор новой страны: один запрос, ожидание с отметкой и блокировкой, потом новая страна в строке, выбор закрыт, фокус на кнопке", "/profile?choice=MY&source=saved", async (page) => {
  await change(page).click();
  const aeName = await optionName(page, "AE");
  await page.evaluate(() => { window.__hold = true; });
  await option(page, "AE").click();
  await waitCalls(page, 1);
  const [first] = await calls(page);
  assert.equal(first.country, "AE");
  assert.match(first.requestId, UUID);
  // Пока идёт запись: читалка слышит «Сохраняем», варианты заблокированы, у выбранного отметка; второй запрос не уходит.
  assert.equal((await page.getByRole("status").textContent()).trim(), ru.saving);
  assert.equal(await page.locator('.pt-journey-option[aria-disabled="true"]').count(), 10);
  assert.match(await option(page, "AE").locator(".pt-journey-option-mark").textContent(), new RegExp(ru.saving, "u"));
  assert.equal(await page.locator(".pt-profile-country").getAttribute("aria-busy"), "true");
  // Кнопка помечена `aria-disabled`, а не `disabled`: нажатие доходит до страницы (Playwright без `force` его не делает), но ничего не пишет.
  await option(page, "PL").click({ force: true });
  assert.equal((await calls(page)).length, 1, "пока идёт запись, второй запрос не отправляется");
  await page.evaluate(() => window.__release());
  await page.waitForSelector(".pt-journey-picker", { state: "detached" });
  assert.equal(await rowText(page), aeName, "в строке новая страна");
  assert.equal(await isOpen(page), false);
  await focusOn(page, '.pt-profile-country-row button[aria-expanded="false"]');
  assert.equal((await page.getByRole("status").textContent()).trim(), "", "сообщение об ожидании ушло");
  assert.equal((await calls(page)).length, 1);
});

browserTest("«Профиль»: сбой и обрыв сети оставляют выбор открытым с сообщением; повтор той же страны идёт с тем же requestId, другой страны и нового выбора — с новым", "/profile?choice=MY&source=saved", async (page) => {
  await change(page).click();
  await holdAll(page);
  await planFor(page, "fail", "throw", "ok");
  const alert = page.locator(".pt-journey-alert");
  await option(page, "AE").click();
  await finishSave(page, 1);
  assert.equal((await alert.textContent()).trim(), ru.saveError);
  assert.equal(await isOpen(page), true, "после сбоя выбор открыт");
  await option(page, "AE").click(); // обрыв сети
  await finishSave(page, 2);
  assert.equal((await alert.textContent()).trim(), ru.saveError);
  assert.equal(await isOpen(page), true, "после обрыва сети выбор открыт");
  await option(page, "AE").click();
  await finishSave(page, 3);
  await page.waitForSelector(".pt-journey-picker", { state: "detached" });
  const [a, b, c] = await calls(page);
  assert.deepEqual([a.country, b.country, c.country], ["AE", "AE", "AE"]);
  assert.match(a.requestId, UUID);
  assert.equal(b.requestId, a.requestId, "повтор после сбоя — тот же requestId");
  assert.equal(c.requestId, a.requestId, "и после обрыва сети");
  assert.equal(await alert.count(), 0, "после успеха сообщения нет");
  // Другая страна после сбоя — новый запрос; и следующее действие после успеха — тоже новое.
  await change(page).click();
  await planFor(page, "fail", "ok");
  await option(page, "PL").click();
  await finishSave(page, 4);
  await alert.waitFor();
  await option(page, "TR").click();
  await finishSave(page, 5);
  await page.waitForSelector(".pt-journey-picker", { state: "detached" });
  const [, , , d, e] = await calls(page);
  assert.deepEqual([d.country, e.country], ["PL", "TR"]);
  assert.notEqual(d.requestId, a.requestId, "новое действие — новый requestId");
  assert.notEqual(e.requestId, d.requestId, "другая страна — новый requestId");
});

browserTest("«Профиль»: Esc и «Отмена» закрывают выбор без запроса и возвращают фокус на кнопку; сообщение о сбое не остаётся", "/profile?choice=MY&source=saved", async (page) => {
  await change(page).click();
  await focusOn(page, '.pt-journey-option[data-option="MY"]');
  await page.keyboard.press("Escape");
  assert.equal(await isOpen(page), false);
  await focusOn(page, '.pt-profile-country-row button[aria-expanded="false"]');
  await change(page).click();
  await cancel(page).click();
  assert.equal(await isOpen(page), false);
  await focusOn(page, '.pt-profile-country-row button[aria-expanded="false"]');
  // Сбой, закрыли, открыли заново: старого сообщения нет.
  await change(page).click();
  await holdAll(page);
  await planFor(page, "fail");
  await option(page, "AE").click();
  await finishSave(page, 1);
  await page.locator(".pt-journey-alert").waitFor();
  await page.keyboard.press("Escape");
  await change(page).click();
  assert.equal(await page.locator(".pt-journey-alert").count(), 0);
  assert.equal((await calls(page)).length, 1, "закрытие запросов не добавило");
});

browserTest("«Профиль»: с клавиатуры: Enter открывает выбор, Tab идёт по странам, Enter выбирает, фокус возвращается на кнопку", "/profile?choice=MY&source=saved", async (page) => {
  await change(page).focus();
  await page.keyboard.press("Enter");
  await focusOn(page, '.pt-journey-option[data-option="MY"]');
  await page.keyboard.press("Tab");
  assert.notEqual(await focusedSelector(page), "option:MY", "Tab идёт к следующей стране");
  const next = (await focusedSelector(page)).replace("option:", "");
  await page.keyboard.press("Enter");
  await waitCalls(page, 1);
  assert.equal((await calls(page))[0].country, next);
  await page.waitForSelector(".pt-journey-picker", { state: "detached" });
  await focusOn(page, '.pt-profile-country-row button[aria-expanded="false"]');
});

browserTest("«Профиль»: та же страна: сохранённая студентом не пишется повторно, а страна из анкеты сохраняется его выбором", "/profile?choice=AE&source=saved", async (page) => {
  await change(page).click();
  await option(page, "AE").click();
  assert.equal(await isOpen(page), false, "выбор закрылся");
  assert.deepEqual(await calls(page), [], "уже сохранённое не пишется");
  await focusOn(page, '.pt-profile-country-row button[aria-expanded="false"]');
});

browserTest("«Профиль»: страна из анкеты, выбранная в списке, записывается как выбор студента", "/profile?choice=MY&source=application", async (page) => {
  await change(page).click();
  await option(page, "MY").click();
  await waitCalls(page, 1);
  assert.equal((await calls(page))[0].country, "MY");
  await page.waitForSelector(".pt-journey-picker", { state: "detached" });
  // Теперь выбор сохранён студентом: то же нажатие больше ничего не пишет.
  await change(page).click();
  await option(page, "MY").click();
  assert.equal((await calls(page)).length, 1);
});

browserTest("«Профиль»: страны ещё нет: выбор открыт сразу, без «Сменить страну» и «Отмены»; после сохранения страна в строке, кнопка на месте и в фокусе", "/profile?source=none", async (page) => {
  assert.equal(await page.locator(".pt-journey-picker").count(), 1);
  assert.equal(await change(page).count(), 0);
  assert.equal(await cancel(page).count(), 0);
  assert.equal(await page.locator('.pt-journey-option[aria-pressed="true"]').count(), 0, "ни одна страна не отмечена");
  const cnName = await optionName(page, "CN");
  await option(page, "CN").click();
  await waitCalls(page, 1);
  assert.equal((await calls(page))[0].country, "CN");
  await page.waitForSelector(".pt-journey-picker", { state: "detached" });
  assert.equal(await rowText(page), cnName);
  assert.equal(await change(page).count(), 1);
  await focusOn(page, '.pt-profile-country-row button[aria-expanded="false"]');
});

browserTest("«Профиль»: выбор не прочитался: сообщение и открытый выбор; сохранение его снимает", "/profile?failed=1", async (page) => {
  assert.equal((await page.locator(".pt-journey-alert").first().textContent()).trim(), ru.readError);
  assert.equal(await page.locator(".pt-journey-picker").count(), 1);
  assert.equal(await change(page).count(), 0);
  await option(page, "TR").click();
  await waitCalls(page, 1);
  await page.waitForSelector(".pt-journey-picker", { state: "detached" });
  assert.equal(await page.locator(".pt-journey-alert").count(), 0);
});

browserTest("«Профиль»: «Пока не решил» называется в строке, отмечено в выборе и меняется на страну", "/profile?choice=UNDECIDED&source=saved", async (page) => {
  const undecided = await rowText(page);
  assert.ok(undecided.length > 0);
  await change(page).click();
  assert.equal(await optionName(page, "UNDECIDED"), undecided);
  assert.deepEqual(await page.locator('.pt-journey-option[aria-pressed="true"]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-option"))), ["UNDECIDED"]);
  await option(page, "CN").click();
  await waitCalls(page, 1);
  await page.waitForSelector(".pt-journey-picker", { state: "detached" });
  assert.notEqual(await rowText(page), undecided);
});

browserTest("«Профиль» на телефоне 390 px: нет горизонтальной прокрутки, кнопка и страны не уже 44 px, выбор лежит в карточке", "/profile?choice=MY&source=application", async (page) => {
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.equal(await overflow(), 0);
  assert.ok((await change(page).boundingBox()).height >= 44, "цель нажатия кнопки");
  await change(page).click();
  assert.equal(await overflow(), 0, "с открытым выбором");
  const card = await page.locator(".pt-profile-card").boundingBox();
  for (const code of ["CN", "MY", "AE", "TR", "IT", "CZ", "PL", "UNDECIDED"]) {
    const box = await option(page, code).boundingBox();
    assert.ok(box.height >= 44, `${code}: цель нажатия`);
    assert.ok(box.x >= card.x && box.x + box.width <= card.x + card.width + 0.5, `${code}: внутри карточки`);
  }
}, { viewport: { width: 390, height: 844 } });

/* ------------------------------------------------- «Главная»: первый выбор */

browserTest("«Главная»: страны нет: выбор первым блоком открыт сразу; «Сменить страну» и «Отмены» нет; сбой повторяется с тем же requestId; сохранённый выбор уступает место пути", "/home?source=none", async (page) => {
  assert.equal(await page.locator(".pt-journey-picker").count(), 1);
  assert.equal(await change(page).count(), 0, "«Сменить страну» на «Главной» нет");
  assert.equal(await cancel(page).count(), 0);
  assert.equal(await page.locator('.pt-journey-option[aria-pressed="true"]').count(), 0);
  await holdAll(page);
  await planFor(page, "fail", "ok");
  await option(page, "CZ").click();
  await waitCalls(page, 1);
  await option(page, "TR").click({ force: true }); // пока идёт запись, другой выбор ничего не отправляет
  assert.equal((await calls(page)).length, 1);
  await finishSave(page, 1);
  await page.locator(".pt-journey-alert").waitFor();
  assert.equal((await page.locator(".pt-journey-alert").textContent()).trim(), ru.saveError);
  await option(page, "CZ").click();
  await finishSave(page, 2);
  await page.getByTestId("home-path").waitFor();
  const [a, b] = await calls(page);
  assert.deepEqual([a.country, b.country], ["CZ", "CZ"]);
  assert.match(a.requestId, UUID);
  assert.equal(b.requestId, a.requestId, "повтор после сбоя — тот же requestId");
  assert.equal(await page.locator(".pt-journey-picker").count(), 0, "выбор на «Главной» после сохранения не остаётся");
  assert.equal(await change(page).count(), 0);
});

browserTest("«Главная»: выбор не прочитался: сообщение рядом с открытым выбором, а Esc ничего не закрывает", "/home?failed=1", async (page) => {
  assert.equal((await page.locator(".pt-journey-alert").first().textContent()).trim(), ru.readError);
  await option(page, "MY").focus();
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".pt-journey-picker").count(), 1, "закрывать нечего: страны ещё нет");
  assert.deepEqual(await calls(page), []);
});
