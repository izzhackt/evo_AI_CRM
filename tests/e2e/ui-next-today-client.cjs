"use strict";

// CJS-скрипт: собирает настоящие `RequestsNextView` и `TodayNextPage` esbuild'ом и гоняет их в Chromium. Серверные действия —
// заглушки, которые записывают отправленные поля и ничего не сохраняют; данные — СИНТЕТИЧЕСКИЕ (люди и заявки выдуманы).
/* eslint-disable @typescript-eslint/no-require-imports */

/**
 * «Сегодня» (по людям, 27.12.2026) и «Заявки» в браузере: то, что статический рендер показать не может.
 *
 *   node tests/e2e/ui-next-today-client.cjs [--screenshots <outDir>]
 *
 * «Заявки»: строка и карточка открывают панель адресом `?open=`, панель показывает те же действия («Взять себе», решение
 * по анкете, «Отметить обработанной») с теми же request_id, что сгенерировала страница; Esc закрывает и возвращает фокус
 * на строку; поиск и сортировка; доступность (axe) таблицы и панели.
 * Страницы очереди ведёт сервер: на 30 присланных строках у таблицы нет своих страниц и «из N», только ссылка сервера «Следующая
 * страница»; строка и фокус переживают открытие и закрытие панели (новая выдача сервера не сбрасывает таблицу); почта в панели
 * на телефоне не рвётся посреди домена.
 * «Сегодня»: число оставляет в списке свою группу, второе нажатие возвращает всё; вкладка меняет список и не сбрасывает группу —
 * на месте, без обращения к серверу; выбор живёт в адресе после «#» («Назад» возвращает прежний, «Сегодня» в меню — весь список);
 * «Показать ещё» открывает 20 строк и ставит фокус на первую новую; завершённая рабочая задача стоит на своём месте с «Завершено» и
 * «Отменить»; ↑/↓, Enter и нажатие по строке; колонки стоят под числами; доступность (axe).
 * Сервер здесь — стенд: у «Заявок» `router.push` через 120 мс перерисовывает тот же компонент с новым адресом; «Сегодня» открыта на
 * выдуманном сайте, за который отвечает сам Playwright (странице с диска адрес менять нельзя), — ни сервера, ни сети.
 * Нарушение — код выхода 1 и строка с фактами.
 */

const { execFileSync } = require("node:child_process");
const { mkdirSync, readFileSync, writeFileSync } = require("node:fs");
const { join, resolve } = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = resolve(__dirname, "../..");
const probe = require("./side-panel-probe.cjs");
const { rowA11yProblems } = require("./row-a11y-probe.cjs");
const { lazySettled } = require("./lazy-settled.cjs");

const IDS = `
let serial = 0;
const fresh = () => "99999999-5555-4555-8555-" + String((serial += 1)).padStart(12, "0");
`;

const REQUESTS_ENTRY = `
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext, SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { PageShell } from "@/components/kit";
import { ManualLeadDisclosure } from "@/components/staff/ManualLeadForm";
import { RequestsNextView } from "@/components/staff/requests-next/RequestsNextView";
import { parseRequestOpen } from "@/lib/requests-queue-contract";
${IDS}
const fixture = JSON.parse(document.getElementById("fixture").textContent);
const root = createRoot(document.getElementById("root"));
window.__pushes = [];
function render(search) {
  const params = new URLSearchParams(search);
  const takeRequestIds = Object.fromEntries(fixture.props.read.queue.rows.flatMap((row) => row.kind === "lead" && row.take ? [[row.leadId, fresh()]] : []));
  const decisionRequestId = fresh();
  window.__ids = { take: takeRequestIds, decision: decisionRequestId };
  root.render(
    createElement(AppRouterContext.Provider, { value: router },
      createElement(PathnameContext.Provider, { value: "/requests" },
        createElement(SearchParamsContext.Provider, { value: params },
          createElement(ManualLeadDisclosure, null,
            createElement(PageShell, { title: "Заявки" },
              createElement(RequestsNextView, { ...fixture.props, open: parseRequestOpen(params.get("open")), takeRequestIds, decisionRequestId })))))));
}
const router = {
  push(href) { window.__pushes.push(href); setTimeout(() => render(new URL(href, "http://x").search), 120); },
  refresh() { window.__refreshes = (window.__refreshes || 0) + 1; },
  replace() {}, back() {}, forward() {}, prefetch() {}, hmrRefresh() {},
};
render(fixture.search);
requestAnimationFrame(() => requestAnimationFrame(() => { document.documentElement.dataset.ready = "true"; }));
`;

const TODAY_ENTRY = `
import { createElement, startTransition } from "react";
import { createRoot } from "react-dom/client";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext, SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { TodayNextPage } from "@/components/staff/today-next/TodayNextPage";
let { props } = JSON.parse(document.getElementById("fixture").textContent);
// Цифры продаж приезжают промисом, как из потока сервера.
if (props.sales) props = { ...props, sales: Promise.resolve(props.sales) };
const { board } = props;
let page = createElement(TodayNextPage, props);
const root = createRoot(document.getElementById("root"));
window.__pushes = [];
const router = { push(href) { window.__pushes.push(href); }, refresh() { (window.__refreshHook || window.__serve)(); }, replace() {}, back() {}, forward() {}, prefetch() {}, hmrRefresh() {} };
// Роутер Next: новый адрес доходит до useSearchParams, сама страница от этого не перерисовывается (тот же элемент).
function render() {
  root.render(
    createElement(AppRouterContext.Provider, { value: router },
      createElement(PathnameContext.Provider, { value: location.pathname },
        createElement(SearchParamsContext.Provider, { value: new URLSearchParams(location.search) }, page))));
}
// Новая выдача сервера: задачи, которую здесь завершили, в списках уже нет.
window.__serve = () => {
  const status = new Map((window.__tasks || []).map((post) => [post.task_id, post.status]));
  const left = (list) => list && { ...list, rows: list.rows.filter((row) => status.get(row.task?.id) !== "done") };
  props = { ...props, board: { ...board, departments: board.departments.map((department) => ({ ...department, lists: department.lists.map(left) })), own: left(board.own) } };
  page = createElement(TodayNextPage, props);
  render();
};
// Обновление страницы, как router.refresh() в Next: переход React с новой выдачей, а цифры продаж ещё едут.
window.__refreshSales = () => {
  const renamed = (department) => ({ ...department, lists: department.lists.map((list, at) => (at === 0 ? { ...list, label: list.label + " (новое)" } : list)) });
  startTransition(() => {
    props = { ...props, board: { ...props.board, departments: props.board.departments.map(renamed) }, sales: new Promise((resolve) => { window.__resolveSales = resolve; }) };
    page = createElement(TodayNextPage, props);
    render();
  });
};
// «Сегодня» в меню: адрес меняет роутер, событий popstate и hashchange при этом нет.
window.__menu = () => { history.pushState(null, "", "/main"); render(); };
render();
requestAnimationFrame(() => requestAnimationFrame(() => { document.documentElement.dataset.ready = "true"; }));
`;

/** Серверные действия в браузере: записывают отправленные поля, ничего не сохраняют. */
const ACTIONS = {
  updatePlatformSalesWorkflowAction: '(window.__takes ||= []).push(Object.fromEntries(arguments[1])); return { status: "stale", requestId: arguments[1].get("request_id"), version: arguments[0].version, changedAt: null };',
  decideStudentApplicationAction: '(window.__decisions ||= []).push(Object.fromEntries(arguments[1])); return { status: "conflict", requestId: arguments[1].get("request_id") };',
  handlePortalConsultationAction: '(window.__handled ||= []).push(arguments[0]); return { status: "handled" };',
  mutateStaffTaskAction: '(window.__tasks ||= []).push(Object.fromEntries(arguments[1])); return { status: "saved", requestId: arguments[0].requestId, taskId: arguments[1].get("id"), version: "9" };',
  // Лиды за числом: три лида двумя порциями. `__holdLeads` придерживает ответ, `__failLeads` делает его неудачным.
  loadSalesLeadsAction: '(window.__salesLeads ||= []).push(arguments[0]); const from = arguments[0].offset; if (window.__holdLeads) await new Promise((resolve) => { window.__releaseLeads = resolve; }); if (window.__failLeads) return { status: "unavailable" }; return { status: "ok", total: 3, rows: (from ? [3] : [1, 2]).map((n) => ({ id: "lead-" + n, name: "Лид " + n, href: "/profile?id=lead-" + n, createdDay: "2026-09-24", stage: "Новый лид", owner: "Марат Примеров" })) };',
};

const stubs = {
  name: "ui-next-today-stubs",
  setup(build) {
    build.onResolve({ filter: /^server-only$/ }, () => ({ path: "server-only", namespace: "empty" }));
    build.onLoad({ filter: /.*/, namespace: "empty" }, () => ({ contents: "", loader: "js" }));
    build.onLoad({ filter: /\.module\.css$/ }, () => ({ contents: "export default new Proxy({}, { get: (_t, key) => (typeof key === 'string' ? key : undefined) });", loader: "js" }));
    build.onLoad({ filter: /\.css$/ }, () => ({ contents: "", loader: "js" }));
    build.onLoad({ filter: /[\\/]src[\\/].+\.tsx?$/ }, (args) => {
      const source = readFileSync(args.path, "utf8");
      if (!/^(?:\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*["']use server["']/u.test(source)) return undefined;
      const names = [...source.matchAll(/export\s+(?:async\s+)?(?:function|const|let)\s+([A-Za-z0-9_$]+)/gu)].map((match) => match[1]);
      return {
        contents: names.map((name) => `export async function ${name}() { ${ACTIONS[name] ?? `throw new Error("ui-next client: server action ${name} is not available");`} }`).join("\n"),
        loader: "ts",
      };
    });
  },
};

async function bundle(entry, outFile, name) {
  await require("esbuild").build({
    stdin: { contents: entry, resolveDir: ROOT, sourcefile: `${name}-entry.js`, loader: "js" },
    bundle: true, outfile: outFile, format: "iife", platform: "browser", target: "chrome120", jsx: "automatic",
    tsconfig: join(ROOT, "tsconfig.json"), define: { "process.env.NODE_ENV": '"production"' },
    banner: { js: "var process = globalThis.process || { env: {} };" }, plugins: [probe.linkShim(ROOT), stubs], logLevel: "error",
  });
}

async function compileCss() {
  const postcss = require("postcss");
  const tailwind = require("@tailwindcss/postcss");
  const globalsPath = join(ROOT, "src/app/globals.css");
  const result = await postcss([tailwind({ base: ROOT, optimize: false })]).process(readFileSync(globalsPath, "utf8"), { from: globalsPath });
  const fonts = ["golos-text", "jetbrains-mono"].map((font) => {
    const dir = join(ROOT, "node_modules/@fontsource-variable", font);
    return readFileSync(join(dir, "wght.css"), "utf8").replaceAll("url(./files/", `url(${pathToFileURL(join(dir, "files")).href}/`);
  });
  return [...fonts, result.css, ...["staff.css", "reports-overview.css"].map((file) => readFileSync(join(ROOT, "src/app/(staff)", file), "utf8"))].join("\n");
}

function writePage(outDir, name, css, bundleName, fixture) {
  const path = join(outDir, `${name}.html`);
  writeFileSync(path, `<!DOCTYPE html><html lang="ru" data-theme="light" class="h-full antialiased"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>Новый вид (синтетические данные)</title><style>${css}</style></head><body class="min-h-full"><div class="v3-world" data-surface="staff" data-ui="next"><div id="root"></div></div><script type="application/json" id="fixture">${JSON.stringify(fixture).replaceAll("<", "\\u003c")}</script><script src="${bundleName}"></script></body></html>`);
  return path;
}

/** Выдуманный сайт для «Сегодня»: страница, её код и шрифты отдаются с диска ответами Playwright. */
const SITE = "https://crm.test";
const FONTS = join(ROOT, "node_modules/@fontsource-variable");
const answerFrom = (outDir, htmlPath) => (route) => {
  const { pathname } = new URL(route.request().url());
  return route.fulfill({ path: pathname === "/main" ? htmlPath : pathname.startsWith("/fonts/") ? join(FONTS, pathname.slice("/fonts/".length)) : join(outDir, pathname.slice(1)) });
};

const harness = (script) => JSON.parse(execFileSync(process.execPath, [join(__dirname, script), "--next-props"], { maxBuffer: 64 * 1024 * 1024 }));

const VIEWPORTS = {
  d1440: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
  m390: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  m360: { viewport: { width: 360, height: 800 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  m320: { viewport: { width: 320, height: 640 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
};

async function main() {
  const args = process.argv.slice(2);
  const outArg = args.indexOf("--screenshots");
  const outDir = resolve(outArg >= 0 && args[outArg + 1] ? args[outArg + 1] : join(ROOT, ".impeccable/review"));
  mkdirSync(outDir, { recursive: true });
  const requests = harness("requests-static-render.cjs");
  const today = harness("today-static-render.cjs");
  // Страница сервера в 30 строк со ссылкой «Следующая страница»: 9 строк стенда и 21 копия лида с другими id и именами.
  const longRequests = structuredClone(requests["next-populated"]);
  const baseLead = longRequests.read.queue.rows.find((row) => row.kind === "lead" && row.take);
  const clones = Array.from({ length: 21 }, (_, index) => {
    const n = String(index + 1).padStart(2, "0");
    const id = `eeeeeeee-4444-4444-8444-0000000000${n}`;
    return { ...baseLead, id, leadId: id, personName: `Клон ${n} Тестов`, occurredAt: new Date(Date.parse(baseLead.occurredAt) - (index + 1) * 3_600_000).toISOString() };
  });
  longRequests.read.queue.rows = [...longRequests.read.queue.rows, ...clones];
  const lastClone = clones.at(-1);
  longRequests.read.queue.nextCursor = { source: "all", status: "all", limit: 50, v: 3, direction: "next", timestamp: lastClone.occurredAt, kind: "lead", id: lastClone.id };

  await bundle(REQUESTS_ENTRY, join(outDir, "ui-next-requests-bundle.js"), "requests");
  await bundle(TODAY_ENTRY, join(outDir, "ui-next-today-bundle.js"), "today");
  const css = await compileCss();
  const pages = {
    requests: writePage(outDir, "ui-next-requests", css, "ui-next-requests-bundle.js", { props: requests["next-populated"], search: "status=all" }),
    requestsOpen: writePage(outDir, "ui-next-requests-open", css, "ui-next-requests-bundle.js", { props: requests["next-populated"], search: `status=all&open=${encodeURIComponent(`application:${requests["next-populated"].read.queue.rows.find((row) => row.kind === "application").id}`)}` }),
    requestsLong: writePage(outDir, "ui-next-requests-long", css, "ui-next-requests-bundle.js", { props: longRequests, search: "status=all" }),
    requestsMissing: writePage(outDir, "ui-next-requests-missing", css, "ui-next-requests-bundle.js", { props: requests["next-populated"], search: "status=all&open=lead:99999999-0000-4000-8000-000000000999" }),
  };
  const siteCss = css.replaceAll(pathToFileURL(FONTS).href, "/fonts");
  const todayPages = Object.fromEntries(Object.entries(today).map(([name, props]) => [name, writePage(outDir, `ui-next-today-${name}`, siteCss, "ui-next-today-bundle.js", { props })]));

  const { chromium } = require("playwright");
  const AxeBuilder = require("@axe-core/playwright").default;
  const browser = await chromium.launch();
  let failed = false;
  const report = (check, ok, detail) => {
    if (!ok) failed = true;
    console.log(JSON.stringify({ check, ok, detail: ok ? undefined : detail }));
  };
  /** `hash` — «Сегодня»: страница на своём сайте с этим адресом; без него — файл с диска. */
  const open = async (htmlPath, key, hash = null) => {
    const context = await browser.newContext({ ...VIEWPORTS[key], reducedMotion: "reduce" });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
    page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
    if (hash !== null) await context.route(`${SITE}/**`, answerFrom(outDir, htmlPath));
    await page.goto(hash === null ? pathToFileURL(htmlPath).href : `${SITE}/main${hash}`, { waitUntil: "load" });
    await page.waitForSelector("html[data-ready=true]", { state: "attached", timeout: 15_000 });
    await lazySettled(page);
    await page.evaluate(() => document.fonts.ready);
    return { context, page, errors };
  };
  const shot = (page, name, options = {}) => page.screenshot({ path: join(outDir, `${name}.png`), ...options });
  const axe = async (page, label, include) => {
    const result = await new AxeBuilder({ page }).include(include).analyze();
    report(`${label}: axe`, result.violations.length === 0, result.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`));
  };

  // --- «Заявки» --------------------------------------------------------------------------------------------------
  const rows = requests["next-populated"].read.queue.rows;
  const ofKind = (kind) => rows.find((row) => row.kind === kind && (kind !== "lead" || row.take));
  const lead = ofKind("lead");
  const application = rows.find((row) => row.kind === "application" && row.application.status === "pending");
  const consultation = rows.find((row) => row.kind === "consultation" && row.consultation.status === "requested");
  for (const key of ["d1440", "m390"]) {
    const { context, page, errors } = await open(pages.requests, key);
    const wide = key === "d1440";
    const visibleRows = wide ? page.locator("[data-slot=table] tbody tr") : page.locator("[data-slot=data-table-cards] > li");
    report(`${key}: requests list shows every row`, (await visibleRows.count()) === rows.length, await visibleRows.count());
    report(`${key}: panel closed at start`, (await page.getByRole("dialog").count()) === 0, null);
    await shot(page, `rn-table-${key}`);
    await axe(page, `${key}: requests table`, "main");

    // Открыть запись нажатием на строку (1440: ячейка источника; 390: свободное место карточки) — панель сразу, содержимое с «сервера».
    const openRow = async (name) => {
      const row = wide ? page.locator("[data-slot=table] tbody tr", { hasText: name }) : page.locator("[data-slot=data-table-cards] > li", { hasText: name });
      if (wide) await row.locator("td").nth(1).click(); else await row.locator("button").first().click({ position: { x: 8, y: 8 } });
      await page.getByRole("dialog").waitFor();
      return row;
    };
    const closeBy = async (how) => {
      if (how === "esc") await page.keyboard.press("Escape"); else await page.getByRole("button", { name: "Закрыть" }).first().click();
      await page.getByRole("dialog").waitFor({ state: "detached" });
      // Radix возвращает фокус отложенным вызовом (setTimeout 0) уже после снятия панели: без анимации проверка стояла бы раньше него.
      await page.waitForTimeout(80);
    };

    // Лид: «Взять себе» в панели — те же поля и тот же request_id, что выдала страница; стенд отвечает «Лид уже изменён».
    const leadRow = await openRow(lead.personName);
    report(`${key}: lead panel is in the staff world and opaque`, await page.evaluate(() => {
      const element = document.querySelector("[data-slot=sheet-content]");
      return Boolean(element && element.closest('.v3-world[data-ui="next"]') && !/rgba\(0, 0, 0, 0\)|transparent/u.test(getComputedStyle(element).backgroundColor));
    }), null);
    report(`${key}: row click pushes ?open= address`, (await page.evaluate(() => window.__pushes.at(-1) ?? "")).includes(`open=lead%3A${lead.id}`), await page.evaluate(() => window.__pushes));
    await page.locator("[data-testid=requests-detail-panel]").waitFor();
    const dialog = page.getByRole("dialog");
    report(`${key}: lead panel has title and contact facts`, (await dialog.getByRole("heading", { name: lead.personName }).count()) === 1 && (await dialog.getByText("Ответственный").count()) >= 1, null);
    await shot(page, `rn-sheet-lead-${key}`);
    // Почта — одной строкой: на телефоне значения панели идут столбцом, а не в две колонки по ~170 px.
    const emailLines = await dialog.locator("dd", { hasText: lead.email }).first().evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
    });
    report(`${key}: lead email stays on one line in the panel`, emailLines === 1, emailLines);
    await axe(page, `${key}: lead panel`, "[role=dialog]");
    await dialog.getByRole("button", { name: "Взять себе" }).click();
    await dialog.getByRole("alert").waitFor();
    const taken = await page.evaluate(() => ({ takes: window.__takes, ids: window.__ids }));
    report(`${key}: "Взять себе" in panel posts the lead and the page's request_id`, taken.takes?.length === 1 && taken.takes[0].lead_id === lead.leadId && taken.takes[0].request_id === taken.ids.take[lead.leadId], taken);
    report(`${key}: stale answer is shown as a warning in the panel`, (await dialog.getByRole("alert").innerText()).includes("Лид уже изменён"), await dialog.getByRole("alert").innerText());
    await closeBy("esc");
    const lastPush = await page.evaluate(() => window.__pushes.at(-1) ?? "");
    report(`${key}: Esc pushes the list address`, lastPush.startsWith("/requests") && !lastPush.includes("open="), lastPush);
    // Нажатие мышью фокуса строке не даёт (строка не остановка клавиатуры): возврат фокуса проверяет блок «Клавиатура» ниже.
    report(`${key}: the clicked row is not a tab stop`, wide ? (await leadRow.getAttribute("tabindex")) === null : true, wide ? await leadRow.getAttribute("tabindex") : null);

    // Анкета: ответы и решение — та же форма с тем же request_id страницы.
    await openRow(`${application.application.questionnaire.firstName} ${application.application.questionnaire.lastName}`);
    await page.getByRole("form", { name: "Решение по заявке" }).waitFor();
    report(`${key}: application panel shows answers and the verification warning`, (await dialog.getByText("Сведения со слов поступающего, их нужно проверить.").count()) === 1 && (await dialog.getByText("Заполнено поступающим").count()) >= 1, null);
    await shot(page, `rn-sheet-application-${key}`);
    await axe(page, `${key}: application panel`, "[role=dialog]");
    await page.getByRole("form", { name: "Решение по заявке" }).getByRole("button", { name: "Одобрить и открыть портал" }).click();
    await page.waitForFunction(() => (window.__decisions || []).length === 1);
    const decided = await page.evaluate(() => ({ decisions: window.__decisions ?? [], ids: window.__ids }));
    report(`${key}: decision form posts the application and the page's request_id`, decided.decisions.length === 1 && decided.decisions[0].application_id === application.id && decided.decisions[0].request_id === decided.ids.decision, decided);
    await closeBy("button");

    // Консультация: единственное действие «Отметить обработанной».
    await openRow(consultation.consultation.studentName);
    await page.locator("[data-testid=requests-detail-panel]").waitFor();
    report(`${key}: consultation panel has its action`, (await dialog.getByRole("button", { name: "Отметить обработанной" }).count()) === 1, null);
    await shot(page, `rn-sheet-consultation-${key}`);
    await closeBy("esc");

    // Поиск и сортировка по загруженным строкам.
    const search = page.getByRole("searchbox", { name: "Найти на странице" });
    await search.fill(lead.personName.split(" ")[0]);
    report(`${key}: search narrows the rows`, (await visibleRows.count()) === 1, await visibleRows.count());
    await search.fill("");
    if (wide) {
      await page.getByRole("button", { name: "Заявка" }).click();
      const first = await visibleRows.first().locator("td").first().innerText();
      const names = rows.map((row) => row.personName).sort((a, b) => a.localeCompare(b, "ru"));
      report(`${key}: sort by name`, first.trim() === names[0] || first.trim().startsWith(names[0].slice(0, 6)), { first, expected: names[0] });
    }
    report(`${key}: console clean`, errors.length === 0, errors);
    await context.close();
  }

  // Клавиатура: кнопка «Открыть: …» в строке → Enter → панель (фокус на названии) → Esc → фокус на кнопке. Строка сама фокус не берёт.
  {
    const { context, page, errors } = await open(pages.requests, "d1440");
    const { problems, rows: rowCount, controls } = await rowA11yProblems(page);
    report("d1440: rows are not tab stops and every focusable element in them has a role and a name", problems.length === 0 && rowCount === rows.length + 1 && controls > rows.length, { problems, rowCount, controls });
    const opens = page.getByRole("button", { name: /^Открыть: / });
    report("d1440: every row has one button named «Открыть: <имя>»", (await opens.count()) === rows.length, await opens.count());
    // Анкета и консультация: путь по Tab идёт от кнопки к следующему настоящему элементу, не к безымянной строке.
    const applicationName = `${application.application.questionnaire.firstName} ${application.application.questionnaire.lastName}`;
    const walk = [];
    for (const name of [applicationName, consultation.consultation.studentName]) {
      const own = page.getByRole("button", { name: `Открыть: ${name}` });
      report(`d1440: «${name}» row has its open button`, (await own.count()) === 1, await own.count());
      await own.focus();
      await page.keyboard.press("Tab");
      walk.push(await page.evaluate(() => { const el = document.activeElement; return { tag: el?.tagName, name: el?.getAttribute("aria-label") || el?.textContent?.trim() || "" }; }));
    }
    report("d1440: Tab from a row's open button reaches a named control, never a bare row", walk.every((step) => /^(BUTTON|A|INPUT)$/u.test(step.tag ?? "") && step.name.length > 0), walk);
    const row = page.locator("[data-slot=table] tbody tr").first();
    const button = opens.first();
    await button.focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await shot(page, "rn-row-focus-d1440");
    await page.keyboard.press("Enter");
    await page.getByRole("dialog").waitFor();
    report("d1440: focus is inside the panel, on its title", await page.evaluate(() => document.activeElement?.getAttribute("data-slot") === "sheet-title" && Boolean(document.activeElement.closest("[role=dialog]"))), await page.evaluate(() => document.activeElement && (document.activeElement.getAttribute("data-slot") || document.activeElement.tagName)));
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "detached" });
    await page.waitForTimeout(80);
    report("d1440: focus returns to the open button (keyboard)", await button.evaluate((element) => element === document.activeElement), await page.evaluate(() => document.activeElement && document.activeElement.tagName));
    report("d1440: the first row stays untabbable", (await row.getAttribute("tabindex")) === null, await row.getAttribute("tabindex"));
    report("d1440: console clean (keyboard)", errors.length === 0, errors);
    await context.close();
  }
  // Страницы ведёт сервер: у таблицы нет своих страниц, «из N» и второй «Следующая страница»; строка и фокус переживают панель.
  for (const key of ["d1440", "m390"]) {
    const { context, page, errors } = await open(pages.requestsLong, key);
    const wide = key === "d1440";
    const visible = wide ? page.locator("[data-slot=table] tbody tr") : page.locator("[data-slot=data-table-cards] > li");
    report(`${key}: server page shows all 30 loaded rows`, (await visible.count()) === 30, await visible.count());
    report(`${key}: the table has no pager of its own`, (await page.locator("[data-slot=data-table-pagination]").count()) === 0 && (await page.getByLabel("Строк на странице").count()) === 0, null);
    report(`${key}: only the server link «Следующая страница» exists`, (await page.getByRole("link", { name: "Следующая страница" }).count()) === 1 && (await page.getByRole("button", { name: /страница/u }).count()) === 0, await page.getByRole("button", { name: /страница/u }).count());
    report(`${key}: no «из N» counter over the loaded rows`, !/\d+–\d+ из \d+/u.test(await page.locator("main").innerText()), null);
    const row = wide ? page.locator("[data-slot=table] tbody tr", { hasText: "Клон 21 Тестов" }) : page.locator("[data-slot=data-table-cards] > li", { hasText: "Клон 21 Тестов" });
    const rowButton = row.getByRole("button", { name: /^Открыть: / });
    if (wide) { await rowButton.focus(); await page.keyboard.press("Enter"); } else await row.locator("button").first().click({ position: { x: 8, y: 8 } });
    await page.getByRole("dialog").waitFor();
    await page.waitForFunction(() => window.__pushes.length === 1);
    await page.waitForTimeout(200); // стенд перерисовал страницу новой выдачей: те же строки, новый массив
    report(`${key}: rows behind the panel are still 30 after the server re-render`, (await visible.count()) === 30, await visible.count());
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "detached" });
    await page.waitForTimeout(300);
    report(`${key}: the opened row is still rendered after the panel closes`, (await row.count()) === 1 && (await visible.count()) === 30, await visible.count());
    if (wide) report(`${key}: focus returns to the opened row's button (long page)`, await rowButton.evaluate((element) => element === document.activeElement), await page.evaluate(() => document.activeElement && document.activeElement.tagName));
    report(`${key}: console clean (long page)`, errors.length === 0, errors);
    await shot(page, `rn-long-${key}`);
    await context.close();
  }
  // Адрес с открытой записью открывает панель сразу; запись, которой нет в списке, панель не открывает.
  {
    const { context, page, errors } = await open(pages.requestsOpen, "d1440");
    report("d1440: ?open= opens the panel at load", (await page.getByRole("dialog").count()) === 1 && (await page.getByRole("form", { name: "Решение по заявке" }).count()) === 1, null);
    report("d1440: console clean (?open=)", errors.length === 0, errors);
    await context.close();
    const missing = await open(pages.requestsMissing, "d1440");
    report("d1440: ?open= for a record not in the list opens nothing", (await missing.page.getByRole("dialog").count()) === 0, null);
    await missing.context.close();
  }

  // --- «Сегодня» -------------------------------------------------------------------------------------------------
  /** Что на странице сейчас: строки, нажатые числа, открытые вкладки, строка с фокусом, адрес. */
  const stateOf = (page) => page.evaluate(() => ({
    rows: [...document.querySelectorAll("[data-today-table] [data-queue-row]")].map((row) => row.dataset.queueRow),
    pressed: [...document.querySelectorAll('[data-today-number] [aria-pressed="true"]')].map((button) => button.closest("[data-today-number]").dataset.todayNumber),
    tabs: [...document.querySelectorAll('[data-today-tabs] [aria-current="page"]')].map((tab) => tab.firstChild.textContent),
    focus: document.activeElement?.closest("[data-queue-row]")?.dataset.queueRow ?? null,
    address: location.pathname + location.search + location.hash,
  }));
  const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
  /** Ключи строк, которые обязаны стоять в списке: у всех или у одного (`who`), во всех группах или в одной. */
  const expected = ({ board }, who, band) => [...board.departments.flatMap((department) => department.lists), board.own].filter((list) => who === null || list.key === who)
    .flatMap((list) => list.rows).filter((row) => band === null || row.band === band).map((row) => row.key).sort();
  const number = (page, band) => page.locator(`[data-today-number=${band}] button`);
  const tab = (page, name) => page.locator("[data-today-tabs] a", { hasText: name });
  {
    const props = today["head-sales"];
    const seller = props.board.departments[0].lists.find((list) => list.counts.overdue > 0);
    const { context, page, errors } = await open(todayPages["head-sales"], "d1440", "");
    const start = await stateOf(page);
    report("d1440: the day opens with everybody's first 10 rows, nothing pressed", start.rows.length === 10 && start.pressed.length === 0 && same(start.tabs, ["Весь отдел"]), start);
    await shot(page, "tn-page-d1440", { fullPage: true });
    await axe(page, "d1440: today", "main");
    const edges = await page.evaluate(() => {
      const box = (element) => element.getBoundingClientRect();
      const cells = [...document.querySelectorAll("[data-today-number]")].map(box);
      return { tops: new Set(cells.map((cell) => Math.round(cell.top))).size, columns: [...document.querySelectorAll("[data-today-table] th")].map((head) => Math.min(...cells.map((cell) => Math.abs(cell.left - box(head).left)))) };
    });
    report("d1440: the numbers stand in one row and every column starts under a number", edges.tops === 1 && edges.columns.length === 4 && edges.columns.every((gap) => gap <= 1), edges);

    // Число: первое нажатие оставляет свою группу, второе возвращает всё.
    await number(page, "overdue").click();
    const overdue = await stateOf(page);
    report("d1440: a pressed number leaves only its rows and is in the address", same(overdue.rows.toSorted(), expected(props, null, "overdue")) && same(overdue.pressed, ["overdue"]) && overdue.address === "/main#group=overdue", overdue);
    await number(page, "overdue").click();
    const all = await stateOf(page);
    report("d1440: pressing it again returns everything", same(all.rows, start.rows) && all.pressed.length === 0 && all.address === "/main", all);

    // Вкладка: другой список, та же группа; «Назад» возвращает прежний список.
    await number(page, "overdue").click();
    await tab(page, seller.label).click();
    const person = await stateOf(page);
    report("d1440: a tab changes the list and keeps the group", same(person.rows, expected(props, seller.key, "overdue")) && same(person.pressed, ["overdue"]) && same(person.tabs, [seller.label]) && person.address === `/main#who=${seller.key}&group=overdue`, person);
    await page.goBack();
    const back = await stateOf(page);
    report("d1440: Back returns the previous list", same(back.rows, overdue.rows) && same(back.tabs, ["Весь отдел"]) && back.address === "/main#group=overdue", back);
    report("d1440: neither a number nor a tab goes to the server", (await page.evaluate(() => window.__pushes.length)) === 0, await page.evaluate(() => window.__pushes));
    await page.evaluate(() => window.__menu());
    const menu = await stateOf(page);
    report("d1440: «Сегодня» in the menu returns the whole list", same(menu.rows, start.rows) && menu.pressed.length === 0 && same(menu.tabs, ["Весь отдел"]) && menu.address === "/main", menu);

    // «Показать ещё»: 20 строк и фокус на первой новой; у ничьих после последней отданной строки — ссылка на их список.
    const more = page.locator("[data-today-more]");
    const left = () => more.innerText().then((words) => Number(/\d+/u.exec(words)[0]));
    const before = await left();
    await more.click();
    await page.waitForFunction(() => document.activeElement?.closest("[data-queue-row]"));
    const longer = await stateOf(page);
    report("d1440: «Показать ещё» reveals 20 more rows and moves focus to the first new one", longer.rows.length === 30 && same(longer.rows.slice(0, 10), start.rows) && longer.focus === longer.rows[10] && (await left()) === before - 20, { ...longer, before, after: await left() });
    const nobody = props.board.departments[0].lists.find((list) => list.unassigned);
    const held = expected(props, null, null).length;
    await more.click();
    report("d1440: with several people open the page says how many rows it holds", (await stateOf(page)).rows.length === held && (await page.getByText(`Показаны первые ${held} из ${before + 10}`).count()) === 1, await page.locator("[data-today-table]").innerText());
    // У открытого человека в группе никого: видны все его строки, а у следующего группа открывается снова.
    await number(page, "waiting").click();
    await tab(page, seller.label).click();
    const without = await stateOf(page);
    await tab(page, nobody.label).click();
    const again = await stateOf(page);
    report("d1440: a group this person has nothing in shows all his rows and opens again at the next one", seller.counts.waiting === 0 && same(without.rows.toSorted(), expected(props, seller.key, null)) && without.pressed.length === 0 && same(again.pressed, ["waiting"]) && same(again.tabs, [nobody.label]), { without, again });
    await more.click();
    const rest = page.locator("[data-today-table] a", { hasText: "Остальные" });
    const beyond = nobody.counts.waiting - expected(props, nobody.key, "waiting").length;
    report("d1440: the rows the page does not hold are one link away", beyond > 0 && (await more.count()) === 0 && (await rest.innerText()) === `Остальные ${beyond}` && (await rest.getAttribute("href")) === nobody.unassigned, await page.locator("[data-today-table]").innerText());
    report("d1440: console clean (numbers, tabs, more)", errors.length === 0, errors);
    await context.close();
  }
  // Завершение рабочей задачи на месте и «Отменить» (настоящие useRecentCompletions и UndoToast).
  {
    const { context, page, errors } = await open(todayPages["head-sales"], "d1440", "");
    const start = await stateOf(page);
    const key = start.rows.find((row) => row.startsWith("staff:"));
    const row = page.locator(`[data-queue-row="${key}"]`);
    const title = await row.locator("[data-queue-open]").innerText();
    const due = await row.locator("time").innerText();
    await row.hover();
    await shot(page, "tn-row-hover-d1440");
    await row.getByRole("button", { name: `Завершить: ${title}` }).click();
    await page.getByRole("button", { name: "Отменить" }).waitFor();
    const done = await page.evaluate(() => window.__tasks);
    report("d1440: completing a task posts status done", done?.length === 1 && done[0].status === "done" && `staff:${done[0].task_id}` === key, done);
    report("d1440: undo toast names the task", (await page.getByText(`Задача «${title}» завершена.`).count()) >= 1, null);
    await page.evaluate(() => window.__serve());
    report("d1440: the completed row stays in its place with «Завершено», even after a fresh answer without it", same((await stateOf(page)).rows, start.rows) && (await row.innerText()).includes("Завершено"), await row.innerText());
    await shot(page, "tn-completed-d1440");
    await axe(page, "d1440: today with a completed row", "main");
    await page.getByRole("button", { name: "Отменить" }).click();
    await page.waitForFunction(() => window.__tasks.length === 2);
    await row.locator("time").waitFor({ state: "attached" });
    await page.waitForTimeout(80);
    const undone = await page.evaluate(() => window.__tasks);
    const after = await stateOf(page);
    report("d1440: undo posts the previous status and the row is open again", undone[1].status === "open" && same(after.rows, start.rows) && (await row.locator("time").textContent()) === due, { undone, after });
    report("d1440: focus returns to the reopened row", after.focus === key, after.focus);
    report("d1440: console clean (completion)", errors.length === 0, errors);
    await context.close();
  }
  // Клавиатура и мышь по строке.
  {
    const { context, page, errors } = await open(todayPages["head-sales"], "d1440", "");
    const pushed = () => page.evaluate(() => window.__pushes.at(-1) ?? null);
    const { rows } = await stateOf(page);
    await page.keyboard.press("ArrowDown");
    const first = (await stateOf(page)).focus;
    await page.keyboard.press("ArrowDown");
    const second = (await stateOf(page)).focus;
    await page.keyboard.press("ArrowUp");
    const again = (await stateOf(page)).focus;
    report("d1440: ↓ and ↑ walk the rows", same([first, second, again], [rows[0], rows[1], rows[0]]), [first, second, again]);
    await page.locator("[data-today-more]").focus();
    await page.keyboard.press("ArrowUp");
    const last = (await stateOf(page)).focus;
    report("d1440: ↑ from «Показать ещё» returns to the end of the list", rows.slice(-2).includes(last), last);
    await page.locator("[data-today-table] [data-queue-open]").first().focus();
    await shot(page, "tn-row-focus-d1440");
    const href = await page.locator("[data-today-table] [data-queue-open]").first().getAttribute("href");
    await page.keyboard.press("Enter");
    report("d1440: Enter opens the row's record", (await pushed()) === href, await pushed());
    // Свободное место строки — то же, что имя; «Назначить» ведёт на своё и строку не открывает.
    const unowned = page.locator("[data-today-table] [data-queue-row]", { has: page.locator("[data-today-assign]") }).first();
    await unowned.locator("td").nth(1).click();
    report("d1440: a click on the row opens the same record as its name", (await pushed()) === (await unowned.locator("[data-queue-open]").getAttribute("href")), await pushed());
    const assign = unowned.getByRole("link", { name: /^Назначить ответственного: / });
    const opened = await page.evaluate(() => window.__pushes.length);
    await assign.click();
    report("d1440: «Назначить» goes to its own place and does not open the row", (await pushed()) === (await assign.getAttribute("href")) && (await page.evaluate(() => window.__pushes.length)) === opened + 1, await page.evaluate(() => window.__pushes));
    const { problems, rows: rowCount } = await rowA11yProblems(page);
    report("d1440: rows are not tab stops and every focusable element in them has a role and a name", problems.length === 0 && rowCount > rows.length, { problems, rowCount });
    report("d1440: console clean (row)", errors.length === 0, errors);
    await context.close();
  }
  // Администратор: общей вкладки «Все» нет, сразу открыт первый отдел; люди открытого отдела — вторым рядом.
  {
    const { context, page, errors } = await open(todayPages.admin, "d1440", "#group=overdue");
    const strips = page.locator("[data-today-tabs] nav");
    const start = await stateOf(page);
    const [sales, admissions] = today.admin.board.departments;
    const inSales = expected({ board: { departments: [sales], own: { key: "own", rows: [] } } }, null, "overdue");
    report("d1440: the address opens its group; admin starts with the first department", (await strips.count()) === 2 && same(start.tabs, [sales.title, "Весь отдел"]) && same(start.pressed, ["overdue"]) && same(start.rows.toSorted(), inSales), start);
    for (const department of [sales, admissions]) {
      await tab(page, department.title).first().click();
      const state = await stateOf(page);
      const names = await strips.nth(1).locator("a").evaluateAll((links) => links.map((link) => link.firstChild.textContent));
      report(`d1440: «${department.title}» shows its people and keeps the group`, same(state.tabs, [department.title, "Весь отдел"]) && same(names, ["Весь отдел", ...department.lists.map((list) => list.label)]) && same(state.pressed, ["overdue"]), { state, names });
    }
    await shot(page, "tn-page-admin-d1440", { fullPage: true });
    await axe(page, "d1440: admin with a department open", "main");
    report("d1440: console clean (admin)", errors.length === 0, errors);
    await context.close();
  }
  // Частичное чтение и пустой день: честные состояния на месте.
  {
    const partial = await open(todayPages.partial, "d1440", "");
    report("d1440: partial read keeps the notice visible", (await partial.page.getByTestId("today-notices").isVisible()) && (await partial.page.getByTestId("today-notices").getAttribute("role")) === "alert", null);
    const unknown = Object.values(today.partial.board.own.counts).filter((count) => count === null).length;
    report("d1440: partial read shows — for unknown counts", unknown > 0 && (await partial.page.locator("[data-today-number]", { hasText: "—" }).count()) === unknown, unknown);
    await axe(partial.page, "d1440: partial read", "main");
    await shot(partial.page, "tn-page-partial-d1440");
    report("d1440: console clean (partial)", partial.errors.length === 0, partial.errors);
    await partial.context.close();
    const empty = await open(todayPages["empty-admissions"], "d1440", "");
    report("d1440: empty day says so and has one action", (await empty.page.getByText("На сегодня всё").count()) === 1 && (await empty.page.getByTestId("queue-empty").getByRole("link").count()) === 1, null);
    await axe(empty.page, "d1440: empty day", "main");
    await shot(empty.page, "tn-page-empty-admissions-d1440");
    report("d1440: console clean (empty-admissions)", empty.errors.length === 0, empty.errors);
    await empty.context.close();
  }
  // Узкий экран: числа без значения, длинные имена и ряд вкладок не раздвигают страницу вбок.
  for (const name of ["partial", "admin"]) {
    for (const key of ["m390", "m360", "m320"]) {
      const { context, page, errors } = await open(todayPages[name], key, name === "admin" ? "#who=sales" : "");
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      report(`${key}: ${name} has no sideways page scroll`, overflow <= 0, overflow);
      report(`${key}: console clean (${name} phone)`, errors.length === 0, errors);
      await context.close();
    }
  }
  // «Лиды и конверсия»: период и источник меняют числа на месте; число открывает список лидов на месте страницы (адрес помнит отбор),
  // «Показать ещё» дочитывает его, «Назад» возвращает карточку с тем же выбором.
  {
    const { context, page, errors } = await open(todayPages["sales-conversion-head"], "d1440", "");
    const card = page.locator("[data-today-sales]");
    const queue = page.locator("[data-today-queue]");
    const list = page.locator("[data-sales-list]");
    const conversion = () => card.locator("[data-sales-conversion]").innerText();
    report("d1440: sales total holds the amoCRM deals and not the auto call cards", (await conversion()).includes("из 62"), await conversion());
    await page.getByRole("button", { name: "7 дней" }).click();
    report("d1440: sales period changes the numbers", (await conversion()).includes("меньше 10"), await conversion());
    await page.getByRole("button", { name: "Месяц" }).click();
    await card.locator("[data-sales-source=whatsapp]").click();
    report("d1440: sales source changes the numbers", (await conversion()).includes("из 14"), await conversion());
    await axe(page, "d1440: today with sales", "main");
    await shot(page, "tn-page-sales-d1440");
    await card.locator("[data-sales-step=qualified] a").click();
    await list.getByRole("link", { name: "Лид 2" }).waitFor();
    report("d1440: sales number opens its leads in place of the page",
      (await list.locator("tbody tr").count()) === 2 && (await list.innerText()).includes("Квалифицированы") && !(await card.isVisible()) && !(await queue.isVisible()), await list.innerText());
    report("d1440: sales list keeps the choice in the address", /sales=qualified&period=month&source=whatsapp/u.test(page.url()), page.url());
    report("d1440: the department list names who owns each lead", (await list.locator("thead th").allInnerTexts()).includes("Ответственный"), await list.locator("thead").innerText());
    report("d1440: sales list moves focus to its title", (await page.evaluate(() => document.activeElement?.id)) === "today-sales-list", null);
    // Кнопка на время чтения остаётся на месте с фокусом; второе нажатие не читает заново.
    const pressed = () => page.evaluate(() => { const at = document.activeElement; return { tag: at?.tagName, text: at?.textContent, busy: at?.getAttribute("aria-disabled") }; });
    const busy = (state) => state.tag === "BUTTON" && state.text === "Загружаем…" && state.busy === "true";
    await page.evaluate(() => { window.__holdLeads = true; });
    await list.getByRole("button", { name: "Показать ещё" }).click();
    const waiting = await pressed();
    await page.keyboard.press("Enter");
    report("d1440: «Показать ещё» stays focused and busy while loading", busy(waiting) && (await page.evaluate(() => window.__salesLeads.length)) === 2, waiting);
    await page.evaluate(() => { window.__holdLeads = false; window.__releaseLeads(); });
    await list.getByRole("link", { name: "Лид 3" }).waitFor();
    report("d1440: sales leads load more", (await list.locator("tbody tr").count()) === 3 && (await list.getByRole("button", { name: "Показать ещё" }).count()) === 0, null);
    report("d1440: after the last portion the keyboard continues on the first new lead", (await pressed()).text === "Лид 3", await pressed());
    const asked = await page.evaluate(() => window.__salesLeads);
    report("d1440: sales list asks for the chosen number", asked.length === 2 && asked[0].step === "qualified" && asked[0].source === "whatsapp" && asked[0].period === "month" && asked[1].offset === 2, asked);
    await axe(page, "d1440: sales leads list", "main");
    await shot(page, "tn-page-sales-list-d1440");
    await page.goBack();
    await list.waitFor({ state: "detached" });
    report("d1440: browser back closes the sales list", (await card.isVisible()) && (await queue.isVisible()) && (await conversion()).includes("из 14"), await conversion());
    const focusedStep = () => page.evaluate(() => document.activeElement?.closest("[data-sales-step]")?.getAttribute("data-sales-step") ?? null);
    report("d1440: browser back returns focus to the number", (await focusedStep()) === "qualified", await focusedStep());
    await card.locator("[data-sales-step=qualified] a").click();
    await list.getByRole("link", { name: "← Назад" }).click();
    await list.waitFor({ state: "detached" });
    report("d1440: «Назад» returns the same card", (await card.isVisible()) && !page.url().includes("sales=") && (await conversion()).includes("из 14"), page.url());
    report("d1440: «Назад» returns focus to the number", (await focusedStep()) === "qualified", await focusedStep());
    // «Повторить»: та же кнопка на месте, пока читается, после нового сбоя и после успеха.
    await page.evaluate(() => { window.__failLeads = true; });
    await card.locator("[data-sales-step=qualified] a").click();
    await list.getByRole("button", { name: "Повторить" }).click();
    await list.getByRole("alert").waitFor();
    report("d1440: a repeated failure keeps «Повторить» focused", (await pressed()).text === "Повторить", await pressed());
    await page.evaluate(() => { window.__failLeads = false; window.__holdLeads = true; });
    const place = () => list.locator("button").boundingBox();
    const [asks, before] = [await page.evaluate(() => window.__salesLeads.length), await place()];
    await page.keyboard.press("Enter");
    // Второе нажатие занятой кнопки не читает заново.
    await page.keyboard.press("Enter");
    report("d1440: «Повторить» stays focused and busy while loading", busy(await pressed()) && (await list.getByRole("alert").count()) === 0, await pressed());
    report("d1440: a busy «Повторить» does not read twice", (await page.evaluate(() => window.__salesLeads.length)) === asks + 1, await page.evaluate(() => window.__salesLeads.length));
    const during = await place();
    report("d1440: «Повторить» does not move while loading", during.x === before.x && during.y === before.y, { before, during });
    await page.evaluate(() => { window.__holdLeads = false; window.__releaseLeads(); });
    await list.getByRole("link", { name: "Лид 2" }).waitFor();
    report("d1440: after a successful retry the same button offers the rest", (await pressed()).text === "Показать ещё", await pressed());
    await list.getByRole("link", { name: "← Назад" }).click();
    await list.waitFor({ state: "detached" });
    // Обновление после задачи: очередь и вкладки не ждут цифр продаж, карточка держит прежние, пока не приедут новые.
    await page.evaluate(() => window.__refreshSales());
    const updated = await page.locator("[data-today-tabs] a", { hasText: "(новое)" }).first().waitFor({ timeout: 5000 }).then(() => true, () => false);
    report("d1440: a page refresh does not wait for the sales numbers", updated && (await conversion()).includes("из 14"), await conversion());
    const fresh = structuredClone(today["sales-conversion-head"].sales);
    fresh.data.rows = fresh.data.rows.map((row) => ({ ...row, leads: row.leads * 2 }));
    await page.evaluate((value) => window.__resolveSales(value), fresh);
    await page.waitForFunction(() => document.querySelector("[data-sales-conversion]")?.textContent.includes("из 28"), null, { timeout: 5000 }).catch(() => {});
    report("d1440: the card shows the new numbers when they arrive", (await conversion()).includes("из 28"), await conversion());
    const person = today["sales-conversion-head"].board.departments[0].lists.find((entry, at) => at > 0 && entry.counts.today > 0 && !entry.unassigned);
    await page.locator("[data-today-tabs] a", { hasText: person.label }).click();
    await card.locator("[data-sales-step=qualified] a").click();
    await list.getByRole("link", { name: "Лид 2" }).waitFor();
    report("d1440: one person's list has no owner column", !(await list.locator("thead th").allInnerTexts()).includes("Ответственный") && (await list.locator("header").innerText()).includes(person.label), await list.innerText());
    report("d1440: console clean (sales)", errors.length === 0, errors);
    await context.close();
  }
  // «Повторить» после сбоя: кнопка на месте, с фокусом и занята, пока не приедет ответ; после успеха клавиатура — на карточке.
  {
    const { context, page, errors } = await open(todayPages["sales-conversion-failed"], "d1440", "");
    const retry = page.getByRole("button", { name: "Повторить" });
    const focused = () => page.evaluate(() => { const at = document.activeElement; return { id: at?.id, text: at?.textContent, busy: at?.getAttribute("aria-disabled") }; });
    await page.evaluate(() => { window.__refreshHook = window.__refreshSales; });
    await retry.click();
    await page.locator("[data-today-tabs] a", { hasText: "(новое)" }).first().waitFor({ timeout: 5000 });
    const waiting = await focused();
    report("d1440: the card's «Повторить» keeps focus and is busy until the numbers arrive", waiting.text === "Загружаем…" && waiting.busy === "true", waiting);
    await page.evaluate(() => window.__resolveSales({ status: "unavailable" }));
    await retry.waitFor({ timeout: 5000 });
    report("d1440: after another failure the card's «Повторить» still has focus", (await focused()).text === "Повторить", await focused());
    await page.keyboard.press("Enter");
    await page.evaluate((value) => window.__resolveSales(value), today["sales-conversion-head"].sales);
    const returned = await page.waitForFunction(() => document.activeElement?.id === "today-sales", null, { timeout: 5000 }).then(() => true, () => false);
    report("d1440: a successful retry brings the card back and focuses it", returned && (await page.locator("[data-today-sales=team]").isVisible()), await focused());
    report("d1440: console clean (sales retry)", errors.length === 0, errors);
    await context.close();
  }
  await browser.close();
  if (failed) process.exit(1);
}

main().catch((error) => { console.error(error); process.exit(1); });
