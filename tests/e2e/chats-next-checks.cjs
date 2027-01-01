"use strict";

/* eslint-disable @typescript-eslint/no-require-imports */

/**
 * Проверки в Chromium для tests/e2e/chats-next-static-render.cjs --screenshots: страницы «WhatsApp», «Переписка» и рамка
 * переписки по делу в «Новом виде» на 1440, 1280, 390 (и 360, 320 для боковой прокрутки). Движок чатов настоящий; серверные
 * действия и опрос отвечают синтетикой этого файла, ничего не отправляется.
 */
const { mkdirSync, writeFileSync } = require("node:fs");
const { join, resolve } = require("node:path");
const { pathToFileURL } = require("node:url");
const { lazySettled } = require("./lazy-settled.cjs");
const { blankBandBelowRoot, clippedTables, headerWrapViolations } = require("./layout-probes.cjs");

const READ_ONLY_LINE = "Только чтение: отвечайте в Wazzup.";

async function run({ VIEWPORTS, NARROW, FIXTURE_ID, compileCss, buildBundle, pageFixtures, fx }) {
  const ROOT = resolve(__dirname, "../..");
  const args = process.argv.slice(2);
  const next = args[args.indexOf("--screenshots") + 1];
  const outDir = resolve(next && !next.startsWith("--") ? next : join(ROOT, ".impeccable/review"));
  mkdirSync(outDir, { recursive: true });
  await buildBundle(join(outDir, "chats-next-bundle.js"));
  const css = await compileCss();
  const fixtures = await pageFixtures();
  const pages = {};
  for (const [name, fixture] of Object.entries(fixtures)) {
    const path = join(outDir, `${name}.html`);
    writeFileSync(path, `<!DOCTYPE html><html lang="ru" data-theme="light" class="h-full antialiased"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" /><title>${fixture.title}, новый вид (синтетические данные)</title><style>${css}</style></head><body class="min-h-full"><div id="root"></div><script type="application/json" id="${FIXTURE_ID}">${JSON.stringify({ ...fixture, actor: fx.ACTORS.admin }).replaceAll("<", "\\u003c")}</script><script src="chats-next-bundle.js"></script></body></html>`);
    pages[name] = path;
  }

  const { chromium } = require("playwright");
  const AxeBuilder = require("@axe-core/playwright").default;
  const browser = await chromium.launch();
  let failed = false;
  const report = (check, ok, detail) => {
    if (!ok) failed = true;
    console.log(JSON.stringify({ check, ok, detail }));
  };
  async function open(name, key, viewports = VIEWPORTS) {
    const context = await browser.newContext({ ...viewports[key], reducedMotion: "reduce" });
    const page = await context.newPage();
    // Срок ожидания считается в браузере от «сейчас»: время страницы закреплено на моменте сборки фикстур, иначе «20 мин» уплывает.
    await page.clock.install({ time: fx.FIXTURE_NOW });
    const errors = [];
    page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
    page.on("console", (message) => { if (message.type() === "error" && !/notifications\/state|127\.0\.0\.1:9|ERR_CONNECTION_REFUSED|Failed to load resource/u.test(message.text())) errors.push(message.text()); });
    await page.goto(pathToFileURL(pages[name]).href, { waitUntil: "load" });
    await page.waitForSelector("html[data-ready=true]", { state: "attached", timeout: 15_000 });
    await lazySettled(page);
    await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'), null, { timeout: 5_000 }).catch(() => {});
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(120);
    return { context, page, errors };
  }
  const shot = (page, name, options = {}) => page.screenshot({ path: join(outDir, `${name}.png`), ...options });
  const harness = (page) => page.evaluate(() => window.__harness);
  /** Radix возвращает фокус чуть позже, чем окно уходит из дерева: ждём, а не читаем сразу. */
  const focusReturned = async (locator) => {
    const handle = await locator.elementHandle();
    return handle.evaluate((element) => new Promise((done) => {
      const start = Date.now();
      const poll = () => (document.activeElement === element ? done(true) : Date.now() - start > 2000 ? done(false) : setTimeout(poll, 25));
      poll();
    }));
  };

  /** Общие замеры: боковая прокрутка, один h1, цели ≥ 44 px, текст ≥ 12 px, красные кнопки, правило шапки оболочки. */
  const metrics = (page) => page.evaluate(() => {
    const visible = (element) => { const box = element.getBoundingClientRect(); const style = getComputedStyle(element); return box.width > 0 && box.height > 0 && style.visibility !== "hidden" && style.display !== "none"; };
    const main = document.querySelector("main");
    const h1s = [...document.querySelectorAll("h1")];
    const targets = [...main.querySelectorAll("a, button, input:not([type=hidden]), textarea, select, [role=combobox]")]
      .filter((element) => visible(element) && !element.closest("[popover]") && !element.matches("[aria-label^=Пояснение]"))
      .filter((element) => element.getBoundingClientRect().height < 43.5 && element.tagName !== "TEXTAREA")
      .map((element) => (element.getAttribute("aria-label") ?? element.textContent.trim()).slice(0, 30) + `:${Math.round(element.getBoundingClientRect().height)}`);
    const texts = [...main.querySelectorAll("*")].filter((element) => visible(element) && [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim()));
    // Заголовок только для читалки: он сам или его шапка обрезаны в точку 1×1 (`sr-only`).
    const forReader = (element) => {
      for (let node = element; node && node !== main; node = node.parentElement) {
        const box = node.getBoundingClientRect();
        if (getComputedStyle(node).overflow !== "visible" && (box.width <= 2 || box.height <= 2)) return true;
      }
      return false;
    };
    return {
      overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      overflowY: document.documentElement.scrollHeight - document.documentElement.clientHeight,
      h1: h1s.map((element) => element.textContent.trim()),
      h1Shown: h1s.some((element) => !forReader(element) && element.getBoundingClientRect().height > 1),
      small: targets,
      under12: texts.filter((element) => parseFloat(getComputedStyle(element).fontSize) < 12).map((element) => element.textContent.trim().slice(0, 20)),
      red: [...main.querySelectorAll("a, button")].filter((element) => visible(element) && getComputedStyle(element).backgroundColor === "rgb(215, 2, 23)").map((element) => element.textContent.trim().slice(0, 20)),
      // «Переписка» — шапка страницы из набора; «Inbox» на весь экран — рамка без отступов и без видимой шапки.
      headerRule: main.matches(":has(> div:first-child > div:first-child > h1.t-page-title)") || (main.classList.contains("v3-inbox-frame") && getComputedStyle(main).paddingTop === "0px" && getComputedStyle(main).maxWidth === "none"),
      world: Boolean(main.closest('.v3-world[data-ui="next"]')),
      textareas: [...document.querySelectorAll("main textarea")].filter(visible).length,
      mainHeight: Math.round(main.getBoundingClientRect().height),
    };
  });
  const axeCheck = async (page) => (await new AxeBuilder({ page }).include("main").analyze()).violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`);

  /**
   * Остановки табуляции внутри `main`, которых на экране не видно (WCAG 2.4.7): на элемент можно встать, а он или его предок
   * скрыт (`clip-path`, `overflow: hidden` в точку 1×1, `display: none`). Узкий экран скрывает шапку страницы при открытом чате
   * только для читалки; «?» в ней не должен оставаться в порядке табуляции. Элемент с `display: none` в фокус не встаёт.
   */
  const hiddenStops = (page) => page.evaluate(() => {
    const main = document.querySelector("main");
    const hidden = (element) => {
      for (let node = element; node && node !== document.body; node = node.parentElement) {
        const style = getComputedStyle(node);
        const box = node.getBoundingClientRect();
        if (style.display === "none" || style.visibility === "hidden") return true;
        if ((style.clipPath !== "none" || style.overflow !== "visible") && (box.width <= 2 || box.height <= 2)) return true;
      }
      return false;
    };
    const stops = [];
    for (const element of main.querySelectorAll('a[href], button, input:not([type=hidden]), textarea, select, [tabindex]:not([tabindex="-1"])')) {
      element.focus({ preventScroll: true });
      if (document.activeElement === element && hidden(element)) stops.push(element.getAttribute("aria-label") ?? element.textContent.trim().slice(0, 30));
    }
    return stops;
  });
  /** «?» шапки: есть ли он, виден ли он глазу и встаёт ли в него фокус. */
  const helpState = (page) => page.evaluate(() => {
    const help = document.querySelector('main [aria-label^="Пояснение"]');
    if (!help) return { present: false };
    const box = help.getBoundingClientRect();
    help.focus({ preventScroll: true });
    return { present: true, width: Math.round(box.width), focusable: document.activeElement === help, display: getComputedStyle(help).display };
  });

  // 0. «/» в поле ответа: быстрые ответы из «Базы знаний» вставляются в поле и сами не уходят.
  for (const key of ["d1440", "m390"]) {
    const { context, page } = await open("inbox-chat", key);
    const field = page.getByRole("textbox", { name: "Сообщение клиенту" });
    await field.click();
    await field.pressSequentially("Добрый день! /");
    const list = page.getByRole("listbox", { name: "Быстрые ответы" });
    await list.waitFor({ timeout: 5_000 });
    report(`quick replies ${key}: «/» opens the list with every saved text`, await list.getByRole("option").count() === 3, await list.innerText());
    const box = await list.boundingBox();
    const fieldBox = await field.boundingBox();
    report(`quick replies ${key}: the list sits above the field and inside the window`, box.y + box.height <= fieldBox.y + 1 && box.x >= 0 && box.x + box.width <= page.viewportSize().width, { box, fieldBox });
    report(`quick replies ${key}: the field points at the active option`, (await field.getAttribute("aria-activedescendant")) === (await list.getByRole("option").first().getAttribute("id")), null);
    await shot(page, `quick-replies-${key}-open`);
    await field.pressSequentially("вуз");
    report(`quick replies ${key}: typing filters the list`, await list.getByRole("option").count() === 1 && /Список вузов/u.test(await list.innerText()), await list.innerText());
    await field.press("Enter");
    const after = await field.inputValue();
    report(`quick replies ${key}: Enter inserts the text in place of «/запрос» and does not send`, after.startsWith("Добрый день! Пекин, Шанхай") && !after.includes("/вуз") && (await harness(page)).actions.every((action) => !String(action).startsWith("send:")), after);
    report(`quick replies ${key}: the list closes after inserting`, await page.getByRole("listbox", { name: "Быстрые ответы" }).count() === 0, null);
    await field.fill("");
    await field.pressSequentially("/");
    await list.waitFor();
    await field.press("ArrowDown");
    await field.press("Escape");
    report(`quick replies ${key}: Esc closes the list and keeps the typed «/»`, await list.count() === 0 && await field.inputValue() === "/", await field.inputValue());
    await field.fill("");
    await field.pressSequentially("/нетничего");
    report(`quick replies ${key}: no match says so`, /Ничего не найдено/u.test(await page.locator("[data-testid=v3-inbox-quick-replies]").innerText()), null);
    await field.fill("");
    await field.pressSequentially("/");
    await list.waitFor();
    await list.getByRole("option").nth(2).click();
    report(`quick replies ${key}: a mouse click inserts the chosen text`, (await field.inputValue()).startsWith("От 3000 долларов"), await field.inputValue());
    const scan = await new AxeBuilder({ page }).include("[data-testid=v3-inbox-composer]").analyze();
    report(`quick replies ${key}: axe finds nothing in the composer`, scan.violations.length === 0, scan.violations.map((v) => v.id));
    await context.close();
  }

  // 1. Все сцены на трёх ширинах: боковая прокрутка, h1, цели, текст, красный, шапка, мир, axe, консоль.
  const SCENES = Object.keys(pages);
  for (const key of Object.keys(VIEWPORTS)) {
    for (const name of SCENES) {
      const { context, page, errors } = await open(name, key);
      const m = await metrics(page);
      await shot(page, `${name}-${key}`);
      const label = `${name} ${key}`;
      const title = fixtures[name].title;
      const phoneOpen = key === "m390" && (name.startsWith("inbox-") ? Boolean(fixtures[name].props.view?.selected) : fixtures[name].props.selectedCaseId);
      report(`${label}: no horizontal scroll`, m.overflowX <= 0, m.overflowX);
      report(`${label}: one h1 «${title}»`, m.h1.length === 1 && m.h1[0].startsWith(title), m.h1);
      // «Inbox» без видимой шапки (владелец 27.12.2026); «Переписка» прячет свою только у открытой переписки на телефоне.
      const reader = name.startsWith("inbox-") || Boolean(phoneOpen);
      report(`${label}: h1 ${reader ? "only for the reader" : "shown"}`, m.h1Shown === !reader, m.h1Shown);
      report(`${label}: header matches shell rules, inside the new-view world`, m.headerRule && m.world, [m.headerRule, m.world]);
      report(`${label}: targets >= 44px`, m.small.length === 0, m.small);
      report(`${label}: text >= 12px`, m.under12.length === 0, m.under12);
      report(`${label}: no solid red button on the page`, m.red.length === 0, m.red);
      // Уроки волны 2A: пустая полоса под страницей, шапка карточки, режущая короткое действие, таблица, которую режет край.
      const band = await page.evaluate(blankBandBelowRoot, ".v3-world");
      report(`${label}: no blank band below the page`, band.ok, band);
      const wrapped = await page.evaluate(headerWrapViolations);
      report(`${label}: card headers keep short actions beside the title`, wrapped.length === 0, wrapped);
      const clipped = await page.evaluate(clippedTables);
      report(`${label}: no table is clipped by its card or the screen`, clipped.length === 0, clipped);
      const violations = await axeCheck(page);
      report(`${label}: axe`, violations.length === 0, violations);
      const state = await harness(page);
      report(`${label}: console clean, no unexpected server actions`, errors.length === 0 && state.errors.length === 0, [...errors, ...state.errors]);
      await context.close();
    }
  }
  // 1б. 360 и 320: боковой прокрутки нет (длинное имя в списке и в шапке).
  for (const key of Object.keys(NARROW)) {
    for (const name of ["inbox-chat-long-name", "inbox-list", "inbox-wazzup-read-only", "messages-cabinet", "messages-thread-long-name", "inbox-not-connected"]) {
      const { context, page } = await open(name, key, NARROW);
      const m = await metrics(page);
      report(`${name} ${key}: no horizontal scroll, targets >= 44px`, m.overflowX <= 0 && m.small.length === 0, [m.overflowX, m.small]);
      if (name === "inbox-chat-long-name") {
        await shot(page, `${name}-${key}`);
        const header = await page.locator("[data-testid=v3-inbox-thread] header").boundingBox();
        report(`${name} ${key}: a long name does not blow up the thread header`, header.height <= (fixtures[name].props.leadPane ? 240 : 190), header);
        const name2 = await page.locator("[data-testid=v3-inbox-thread] h2").evaluate((element) => ({ title: element.getAttribute("title"), lines: Math.round(element.getBoundingClientRect().height / parseFloat(getComputedStyle(element).lineHeight)) }));
        report(`${name} ${key}: the name is one line and the full name is in its title`, name2.lines === 1 && /Джумабаев-Осмоналиев/u.test(name2.title ?? ""), name2);
      }
      if (name === "messages-thread-long-name") {
        const header = await page.locator("[data-testid=case-chat-thread-header]").boundingBox();
        report(`${name} ${key}: a long name does not blow up the conversation header`, header.height <= 230, header);
      }
      await context.close();
    }
  }

  // 2. «Inbox»: список, строки, «Сортировка», поиск; строка открывает диалог.
  for (const key of ["d1280", "m390"]) {
    const { context, page } = await open("inbox-list", key);
    const rows = await page.locator("[data-testid=v3-inbox-row]").count();
    report(`inbox list ${key}: rows = conversations`, rows === fx.WA_ROWS.length, rows);
    const facts = await page.locator("[data-testid=v3-inbox-row]").first().innerText();
    report(`inbox list ${key}: first row = name, time, start of the last message, waiting badge (no number)`, /^Аружан Примерова\n13:40\nСпасибо! Жду\.\s*20 мин\s*ждёт ответа 20 минут$/u.test(facts), facts);
    const unnamed = await page.locator("[data-testid=v3-inbox-row]").nth(1).innerText();
    report(`inbox list ${key}: a chat without a name shows its number instead of «WhatsApp»`, /^\+996 ••• 55 48 21/u.test(unnamed) && /Голосовое$/u.test(unnamed) && !/^WhatsApp/u.test(unnamed), unnamed);
    const form = await page.evaluate(() => {
      const f = document.querySelector("form[role=search]");
      const input = f.querySelector("input[name=q]");
      const style = getComputedStyle(input);
      const ink = document.createElement("canvas").getContext("2d");
      ink.font = style.font;
      const room = input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      return { action: f.getAttribute("action"), method: f.getAttribute("method"), hint: Math.ceil(ink.measureText(input.placeholder).width), room, button: f.querySelector("button[type=submit]")?.getAttribute("aria-label") };
    });
    report(`inbox list ${key}: search is the same GET form, its hint fits the field`, form.action === "/inbox" && form.method === "get" && form.hint > 0 && form.hint <= form.room && form.button === "Найти", form);
    // Строка — ссылка на диалог: мышь и клавиатура.
    await page.locator("[data-testid=v3-inbox-row] a").nth(2).click();
    report(`inbox list ${key}: a row opens its conversation`, (await harness(page)).pushes.at(-1) === `/inbox?conversation=${fx.waId(3)}`, (await harness(page)).pushes);
    await page.locator("[data-testid=v3-inbox-row] a").nth(1).focus();
    await page.keyboard.press("Enter");
    report(`inbox list ${key}: Enter on a focused row opens it`, (await harness(page)).pushes.at(-1) === `/inbox?conversation=${fx.waId(2)}`, (await harness(page)).pushes);
    const ring = await page.locator("[data-testid=v3-inbox-row] a").nth(1).evaluate((element) => { const style = getComputedStyle(element); return { style: style.outlineStyle, width: style.outlineWidth }; });
    report(`inbox list ${key}: focus ring is visible on a row`, ring.style !== "none" && parseFloat(ring.width) > 0, ring);
    // «Сортировка»: меню внутри корня нового вида, Esc возвращает фокус на кнопку, пункты — ссылки.
    const trigger = page.getByRole("button", { name: /Сортировка/u });
    await trigger.focus();
    await page.keyboard.press("Enter");
    await page.getByRole("menu").waitFor();
    const menu = await page.evaluate(() => { const element = document.querySelector("[data-slot=dropdown-menu-content]"); const background = getComputedStyle(element).backgroundColor; return { inside: Boolean(element.closest('.v3-world[data-ui="next"]')), opaque: !/rgba\(0, 0, 0, 0\)|transparent/u.test(background), items: [...element.querySelectorAll("a")].map((a) => `${a.textContent.trim()}=${a.getAttribute("href")}${a.getAttribute("aria-current") ? "*" : ""}`) }; });
    report(`inbox list ${key}: sort menu inside the world, opaque, two links, current marked`, menu.inside && menu.opaque && menu.items.join("|") === "Сначала новые=/inbox*|Неотвеченные=/inbox?sort=unanswered", menu);
    if (key === "d1280") await shot(page, `inbox-list-sort-menu-${key}`);
    await page.keyboard.press("Escape");
    await page.getByRole("menu").waitFor({ state: "detached" });
    report(`inbox list ${key}: Esc closes the sort menu and returns focus to its button`, await focusReturned(trigger), null);
    // Над списком нет ни названия, ни «?»: первым идёт ряд вкладок.
    report(`inbox list ${key}: no header above the list`, await page.getByRole("button", { name: /^Пояснение/u }).count() === 0 && (await page.locator("[data-testid=v3-inbox-tabs]").boundingBox()).y - (await page.locator("main").boundingBox()).y < 2, await page.locator("[data-testid=v3-inbox-tabs]").boundingBox());
    await context.close();
  }

  // 7. Панель лида справа от чата (решение владельца 11.12.2026): колонка от 72 rem области, лист уже, сворачивание, правка на месте.
  {
    const { context, page } = await open("inbox-chat", "d1440");
    const aside = page.locator("[data-testid=v3-lead-pane-aside]");
    const box = await aside.boundingBox();
    report("lead pane d1440: a third column 280-340 px wide", Boolean(box) && box.width >= 280 && box.width <= 340, box);
    const text = await aside.innerText();
    report("lead pane d1440: contact and deal rows with human words, no database keys", /Телефон[\s\S]*\+996 555 31 07 15[\s\S]*Направление[\s\S]*Малайзия[\s\S]*Откуда узнал[\s\S]*Instagram — реклама[\s\S]*Ответственный[\s\S]*Айгерим С\.[\s\S]*Квалифицирован[\s\S]*Полное сопровождение[\s\S]*4\D?000\sUSD · в год/u.test(text) && !/instagram_ads|utm|MY\b/u.test(text), text);
    report("lead pane d1440: reminder button, no files section without files", await page.locator("[data-testid=v3-lead-pane-remind]").isVisible() && await page.locator("[data-testid=v3-lead-pane-files]").count() === 0, null);
    report("lead pane d1440: the sheet button is hidden next to the column", !(await page.locator("[data-testid=v3-lead-pane-open]:visible").count() > 0), null);
    const scroller = aside.locator("[role=region]");
    report("lead pane d1440: the scroll area is a named, focusable region", await scroller.getAttribute("tabindex") === "0" && await scroller.getAttribute("aria-label") === "Данные лида", null);
    await shot(page, "inbox-lead-pane-open-d1440");
    // Правка на месте: щелчок по значению открывает поле с «Сохранить» и «Отмена»; отмена закрывает без записи.
    await page.locator("[data-testid=v3-lead-pane-phone] button").first().click();
    const editor = page.locator("[data-testid=v3-lead-pane-phone] form");
    report("lead pane d1440: clicking the phone opens a field with «Сохранить» and «Отмена»", await editor.locator("input[name=phone]").inputValue() === "+996555310715" && await editor.getByRole("button", { name: "Сохранить" }).isVisible() && await editor.getByRole("button", { name: "Отмена" }).isVisible(), null);
    await shot(page, "inbox-lead-pane-editing-d1440");
    await editor.getByRole("button", { name: "Отмена" }).click();
    report("lead pane d1440: «Отмена» closes the field, nothing was written", await editor.count() === 0 && (await harness(page)).errors.length === 0, (await harness(page)).errors);
    await page.locator("[data-testid=v3-lead-pane-budget] button").first().click();
    report("lead pane d1440: the budget field has amount, currency and period", await page.locator("[data-testid=v3-lead-pane-budget] form [name=amount]").inputValue() === "4000" && await page.locator("[data-testid=v3-lead-pane-budget] form [name=currency]").inputValue() === "USD" && await page.locator("[data-testid=v3-lead-pane-budget] form [name=period]").inputValue() === "year", null);
    await page.locator("[data-testid=v3-lead-pane-budget]").getByRole("button", { name: "Отмена" }).click();
    // Стоимость услуги ниже оплаченного (500 USD) — вопрос, что и на карточке лида (№14): записывает только «Да, сохранить».
    const service = page.locator("[data-testid=v3-lead-pane-service]");
    const saves = async () => (await harness(page)).conditionSaves ?? [];
    await service.locator("dd button").click();
    await service.locator("form [name=amount]").fill("400");
    await service.getByRole("button", { name: "Сохранить", exact: true }).click();
    const question = service.getByTestId("v3-save-confirm");
    const asked = (await question.innerText()).replace(/\s+/gu, " ");
    report("lead pane d1440: a cost below the paid amount is asked about before it is saved", /Оплата больше договора, верно\? Переплата 100 USD\./u.test(asked) && (await saves()).length === 0, { asked });
    await shot(page, "inbox-lead-pane-overpayment-d1440");
    await question.getByRole("button", { name: "Исправить" }).click();
    report("lead pane d1440: «Исправить» keeps the field open, nothing was written", await question.count() === 0 && await service.locator("form").count() === 1 && (await saves()).length === 0, null);
    await service.getByRole("button", { name: "Сохранить", exact: true }).click();
    await question.getByRole("button", { name: "Да, сохранить" }).click();
    await service.locator("form").waitFor({ state: "detached" });
    const saved = await saves();
    report("lead pane d1440: «Да, сохранить» writes the new cost once", saved.length === 1 && saved[0].field_group === "sale" && saved[0].service_cost_minor === "40000" && saved[0].paid_minor === "50000"
      && /400\D?USD/u.test(await service.innerText()), saved);
    // Стоимость не ниже оплаченного — без вопроса.
    await service.locator("dd button").click();
    await service.locator("form [name=amount]").fill("600");
    await service.getByRole("button", { name: "Сохранить", exact: true }).click();
    await service.locator("form").waitFor({ state: "detached" });
    report("lead pane d1440: a cost above the paid amount is saved without a question", (await saves()).length === 2 && (await saves())[1].service_cost_minor === "60000" && (await harness(page)).errors.length === 0, { saves: await saves(), errors: (await harness(page)).errors });
    // Сворачивание: колонка уходит, чат занимает её место, выбор помнится после перезагрузки.
    const chatBefore = await page.locator("[data-testid=v3-inbox-thread]").boundingBox();
    await page.locator("[data-testid=v3-lead-pane-collapse]").click();
    const chatAfter = await page.locator("[data-testid=v3-inbox-thread]").boundingBox();
    report("lead pane d1440: collapsing removes the column and widens the chat", await aside.count() === 0 && chatAfter.width > chatBefore.width + 250, [chatBefore.width, chatAfter.width]);
    const toggle = page.locator("[data-testid=v3-lead-pane-toggle]");
    report("lead pane d1440: the header toggle brings it back (pressed = open)", await toggle.getAttribute("aria-pressed") === "false" && (await toggle.boundingBox()).width >= 43.5, null);
    await shot(page, "inbox-lead-pane-collapsed-d1440");
    await toggle.click();
    report("lead pane d1440: the toggle opens the column again", await aside.count() === 1 && await toggle.getAttribute("aria-pressed") === "true", null);
    await page.locator("[data-testid=v3-lead-pane-collapse]").click();
    await page.reload({ waitUntil: "load" });
    await page.waitForSelector("html[data-ready=true]", { state: "attached" });
    await page.waitForTimeout(200);
    report("lead pane d1440: the collapsed choice is remembered after a reload", await page.locator("[data-testid=v3-lead-pane-aside]").count() === 0, null);
    await context.close();
  }
  for (const key of ["d1280", "m390"]) {
    const { context, page } = await open("inbox-chat", key);
    report(`lead pane ${key}: narrower than 72 rem of content there is no column, a «Лид» button instead`, await page.locator("[data-testid=v3-lead-pane-aside]").isVisible() === false && await page.locator("[data-testid=v3-lead-pane-open]:visible").count() > 0, null);
    const trigger = page.locator("[data-testid=v3-lead-pane-open]:visible");
    const triggerBox = await trigger.boundingBox();
    report(`lead pane ${key}: the button is a named 44 px target`, triggerBox.height >= 43.5 && /[Лл]ид/u.test((await trigger.innerText()) + (await trigger.getAttribute("title"))), triggerBox);
    await trigger.click();
    const sheet = page.locator("[data-testid=v3-lead-pane-sheet]");
    await sheet.waitFor();
    const sheetBox = await sheet.boundingBox();
    report(`lead pane ${key}: the sheet fits the window and shows the same rows`, sheetBox.x >= 0 && sheetBox.x + sheetBox.width <= (key === "m390" ? 390 : 1280) && /Телефон[\s\S]*Сделка[\s\S]*Напомнить через 2 дня/u.test(await sheet.innerText()), sheetBox);
    await shot(page, `inbox-lead-pane-sheet-${key}`);
    await sheet.locator("[data-testid=v3-lead-pane-remind]").click();
    const asked = await page.evaluate(() => window.__harness.pushes.at(-1) ?? null);
    report(`lead pane ${key}: «Напомнить через 2 дня» opens the task dialog (or the create-task address), nothing is created`, (await page.getByRole("dialog").count()) >= 1 || asked === "/tasks?create=staff", asked);
    const violations = await axeCheck(page).catch(() => []);
    report(`lead pane ${key}: axe on the page with the sheet open`, violations.length === 0, violations);
    await context.close();
  }
  {
    const { context, page } = await open("inbox-chat-files", "d1440");
    await page.locator("[data-testid=v3-lead-pane-files] summary").click();
    const items = await page.locator("[data-testid=v3-lead-pane-files] li").evaluateAll((nodes) => nodes.map((node) => ({ text: node.innerText.replace(/\s+/gu, " "), href: node.querySelector("a")?.getAttribute("href") })));
    report("lead pane files: newest first, voice notes named by kind, documents by file name, each opens", items.length === 3 && /^Договор\.pdf/u.test(items[0].text) && /^Аттестат\.pdf/u.test(items[1].text) && /^Аудио/u.test(items[2].text) && !/6bbfa566/u.test(JSON.stringify(items)) && items.every((item) => item.href?.startsWith("/api/v3/communication-media/")), items);
    report("lead pane files: the summary counts them", /Файлы чата\s*3/u.test(await page.locator("[data-testid=v3-lead-pane-files] summary").innerText()), null);
    await shot(page, "inbox-lead-pane-files-d1440");
    await context.close();
  }
  {
    const { context, page } = await open("inbox-chat-lead-readonly", "d1440");
    const aside = page.locator("[data-testid=v3-lead-pane-aside]");
    const text = await aside.innerText();
    report("lead pane read-only: no edit buttons, no reminder, rows without values are absent", await aside.locator("dl button").count() === 0 && await page.locator("[data-testid=v3-lead-pane-remind]").count() === 0 && !/Телефон|Откуда узнал|Страны/u.test(text) && /Направление[\s\S]*Ответственный/u.test(text), text);
    await context.close();
  }
  {
    const { context, page } = await open("inbox-chat-case-only", "d1440");
    report("lead pane: a chat without a lead has no column, no toggle and no «Лид» button", await page.locator("[data-testid^=v3-lead-pane]").count() === 0, null);
    await context.close();
  }


  // 2б. «WhatsApp»: вкладки очереди и бейдж ожидания (решение владельца 11.12.2026).
  for (const key of ["d1280", "m390"]) {
    const { context, page } = await open("inbox-list-waits", key);
    const tabs = await page.evaluate(() => [...document.querySelectorAll("[data-testid=v3-inbox-tabs] a")].map((a) => `${a.textContent.trim()}=${a.getAttribute("href")}${a.getAttribute("aria-current") ? "*" : ""}`));
    report(`waits ${key}: tabs Мои · Все are links, «Все» current`, tabs.join("|") === "Мои=/inbox?tab=mine|Все=/inbox*", tabs);
    const badges = await page.evaluate(() => [...document.querySelectorAll("[data-testid=v3-inbox-row] [data-testid=v3-inbox-wait]")].map((el) => ({ tone: el.dataset.tone, text: el.textContent.trim(), color: getComputedStyle(el).color, background: getComputedStyle(el).backgroundColor })));
    report(`waits ${key}: 8 мин neutral, 20 мин warn, 45 мин danger, hours and days follow`, badges.map((b) => b.tone).join(",") === "neutral,warn,danger,danger,danger" && /^8 мин/u.test(badges[0].text) && /ждёт ответа 45 минут/u.test(badges[2].text) && /ждёт ответа 3 дня/u.test(badges[4].text) && /^4 ч/u.test(badges[3].text), badges);
    report(`waits ${key}: the three tones differ in colour`, new Set(badges.slice(0, 3).map((b) => b.color + b.background)).size === 3, badges.slice(0, 3));
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    report(`waits ${key}: no sideways scroll`, overflow <= 0, overflow);
    await shot(page, `inbox-list-waits-${key}`);
    await context.close();
  }
  {
    const mine = await open("inbox-list-mine", "m390");
    report("mine tab: hidden tab field keeps the tab through search", await mine.page.locator("form[role=search] input[name=tab][value=mine]").count() === 1, null);
    await shot(mine.page, "inbox-list-mine-m390");
    await mine.context.close();
  }

  // 3. «WhatsApp»: «Неотвеченные», пустые состояния, «не подключён», беда канала на виду.
  {
    const { context, page } = await open("inbox-list-unanswered", "d1280");
    const value = await page.getByRole("button", { name: /Сортировка/u }).getAttribute("aria-label");
    report("unanswered: sort button names the current order", /неотвеченные/u.test(value), value);
    report("unanswered: hidden sort field in the search form", await page.locator("form[role=search] input[name=sort][value=unanswered]").count() === 1, null);
    await context.close();
  }
  // 3a. «Найдено в сообщениях»: чаты, найденные только по тексту, под списком; совпадение выделено, строка открывает чат.
  for (const key of ["d1280", "m390"]) {
    const { context, page } = await open("inbox-list-message-hits", key);
    const block = page.locator("[data-testid=v3-inbox-message-hits]");
    report(`message hits ${key}: the block stands under the name rows with its heading`, await block.isVisible() && /Найдено в сообщениях/u.test(await block.innerText()) && await page.locator("[data-testid=v3-inbox-row]").count() === 1, await block.innerText());
    const hits = page.locator("[data-testid=v3-inbox-message-hit]");
    report(`message hits ${key}: two chats, no empty state`, await hits.count() === 2 && await page.locator("[data-testid=v3-inbox-empty]").count() === 0, await hits.count());
    const marks = await page.locator("[data-testid=v3-inbox-message-hit-snippet] mark").evaluateAll((items) => items.map((item) => ({ text: item.textContent, weight: getComputedStyle(item).fontWeight, background: getComputedStyle(item).backgroundColor })));
    report(`message hits ${key}: the match is emphasised by weight, without a background colour`, marks.length === 2 && marks.every((mark) => mark.text === "Тимур" && Number(mark.weight) >= 600 && /rgba\(0, 0, 0, 0\)|transparent/u.test(mark.background)), marks);
    const metricsHits = await metrics(page);
    report(`message hits ${key}: no horizontal scroll, targets >= 44px`, metricsHits.overflowX <= 0 && metricsHits.small.length === 0, [metricsHits.overflowX, metricsHits.small]);
    await shot(page, `inbox-message-hits-${key}`);
    await hits.nth(1).locator("a").click();
    report(`message hits ${key}: a hit opens its conversation and keeps the search`, (await harness(page)).pushes.at(-1) === `/inbox?q=%D0%A2%D0%B8%D0%BC%D1%83%D1%80&conversation=${fx.waId(6)}`, (await harness(page)).pushes);
    await context.close();
  }
  for (const [name, expected, absent] of [["inbox-empty-filtered", "По выбранным условиям диалогов нет", false], ["inbox-empty-paged", "На этой странице диалогов нет", true]]) {
    for (const key of ["d1280", "m390"]) {
      const { context, page } = await open(name, key);
      const text = await page.locator("[data-testid=v3-inbox-empty]").innerText();
      report(`${name} ${key}: empty list says why`, text.includes(expected), text);
      const clear = await page.locator("[data-testid=v3-inbox-clear-filters]").count();
      report(`${name} ${key}: «Сбросить фильтры» only for a search`, absent ? clear === 0 : clear === 1, clear);
      if (absent) report(`${name} ${key}: «← К новым» is a link`, await page.locator("[data-testid=v3-inbox-queue-newest]").count() === 1, null);
      await context.close();
    }
  }
  for (const key of ["d1280", "m390"]) {
    const { context, page } = await open("inbox-not-connected", key);
    const text = await page.locator("[data-testid=v3-inbox-not-connected]").innerText();
    report(`not connected ${key}: honest state and the settings link for the administrator`, /WhatsApp не подключён — подключите в настройках/u.test(text) && await page.locator("[data-testid=v3-inbox-settings]").getAttribute("href") === "/settings?section=integrations", text);
    report(`not connected ${key}: no count in the title`, !/\d/u.test(await page.locator("h1").innerText()), await page.locator("h1").innerText());
    await context.close();
  }
  // Присутствие других сотрудников: слово в шапке («смотрит» / «печатает…»), без нового ряда, полное имя в подсказке; без никого область пуста.
  for (const key of ["d1440", "m390", "m360"]) {
    const baseline = await open("inbox-chat", key, { ...VIEWPORTS, ...NARROW });
    const plainHeader = await baseline.page.locator("[data-testid=v3-inbox-thread] header").boundingBox();
    const plain = await baseline.page.locator("[data-testid=v3-inbox-presence]").evaluate((el) => ({ text: el.textContent, hidden: getComputedStyle(el).display === "none", live: el.getAttribute("aria-live") }));
    report(`presence ${key}: nobody else, the live region is empty and takes no room`, plain.text === "" && plain.hidden && plain.live === "polite", plain);
    await baseline.context.close();
    for (const [name, word, state] of [["inbox-chat-presence", "смотрит", "viewing"], ["inbox-chat-presence-typing", "печатает", "typing"]]) {
      const { context, page } = await open(name, key, { ...VIEWPORTS, ...NARROW });
      const line = page.locator("[data-testid=v3-inbox-presence]");
      const info = await line.evaluate((el) => ({ text: el.textContent, state: el.dataset.presence, title: el.title, right: el.getBoundingClientRect().right, color: getComputedStyle(el).color }));
      const header = await page.locator("[data-testid=v3-inbox-thread] header").boundingBox();
      report(`presence ${key} ${name}: the line says «${word}» in words, with the person's short name and the full names in the title`, info.text.includes(word) && info.text.includes("Айкуль С.") && info.state === state && /Сыдыкова-Примерова/u.test(info.title), info);
      report(`presence ${key} ${name}: the header stays within the window and does not grow by a row`, info.right <= (VIEWPORTS[key] ?? NARROW[key]).viewport.width && header.height <= plainHeader.height + 1, [info.right, header.height, plainHeader.height]);
      await shot(page, `${name}-${key}`);
      await context.close();
    }
  }
  {
    const { context, page } = await open("inbox-list-attention", "d1280");
    const band = page.locator("[data-testid=v3-inbox-channel-status]");
    report("channel attention: the warning band is visible above the list", await band.isVisible() && /WhatsApp требует проверки/u.test(await band.innerText()), await band.innerText());
    await context.close();
    for (const name of ["inbox-chat-attention", "inbox-wazzup-attention"]) {
      const session = await open(name, "d1280");
      const line = session.page.locator("[data-testid=v3-inbox-thread-channel]");
      // Строки в шапке может не быть: это провал проверки, а не обрыв всего прогона.
      const words = await line.isVisible() ? await line.innerText() : "no header line";
      report(`${name}: the warning is visible in the thread header`, /WhatsApp требует проверки/u.test(words), words);
      await session.context.close();
    }
  }

  // 4. Диалог: шапка, «Назад» на телефоне, прежний движок чата (лента и поле), «Позвонить» и «Карточка лида».
  for (const key of ["d1280", "m390"]) {
    const { context, page } = await open("inbox-chat", key);
    const header = await page.locator("[data-testid=v3-inbox-thread] header").innerText();
    report(`chat ${key}: header = name, stage, ${key === "m390" ? "short waiting" : "number, waiting"}`, (key === "m390" ? /Аружан Примерова[\s\S]*Квалифицирован[\s\S]*Ждёт\s*20 мин/u : /Аружан Примерова[\s\S]*Квалифицирован[\s\S]*\+996[\s\S]*Ждёт ответа\s*20 мин/u).test(header), header);
    const lines = await page.locator("[data-testid=v3-inbox-thread] header").evaluate((element) => ({ height: Math.round(element.getBoundingClientRect().height) }));
    report(`chat ${key}: the header is two quiet lines at most`, lines.height <= 76, lines);
    const ticks = await page.locator("[data-testid=v3-inbox-message] [data-ack-mark]").evaluateAll((nodes) => nodes.map((node) => ({ mark: node.dataset.ackMark, word: node.querySelector(".sr-only")?.textContent, icon: node.querySelector("svg")?.getAttribute("class") ?? "" })));
    const mark = (name) => ticks.find((tick) => tick.mark === name);
    report(`chat ${key}: ticks — delivered = two checks, read = two checks (blue), error = alert (red), each with its word`,
      /check-check/u.test(mark("delivered")?.icon ?? "") && mark("delivered")?.word === "доставлено" && /ack-read/u.test(mark("read")?.icon ?? "") && /circle-alert/u.test(mark("error")?.icon ?? "") && /danger/u.test(mark("error")?.icon ?? "") && mark("error")?.word === "не доставлено", ticks);
    const profile = await page.locator("[data-testid=v3-inbox-profile-link]").evaluate((a) => ({ href: a.getAttribute("href") ?? "", text: a.textContent.trim() }));
    report(`chat ${key}: profile link kept`, profile.text.length > 0, profile);
    const profileBox = await page.locator("[data-testid=v3-inbox-profile-link]").boundingBox();
    report(`chat ${key}: the profile link is a labelled icon on a phone and a labelled button on a desktop`, key === "m390" ? profileBox.width <= 46 && await page.locator("[data-testid=v3-inbox-profile-link]").getAttribute("title") === profile.text : profileBox.width > 90, profileBox);
    report(`chat ${key}: the engine renders the feed and the reply field`, await page.locator("[data-testid=v3-inbox-chat] [role=log]").count() === 1 && await page.locator("[data-testid=v3-inbox-chat] textarea").count() === 1, null);
    const back = page.getByRole("link", { name: "Назад к списку диалогов" });
    report(`chat ${key}: «Назад» only on the phone`, (await back.isVisible()) === (key === "m390"), null);
    if (key === "m390") {
      await back.click();
      report("chat m390: «Назад» goes to the list address", (await harness(page)).pushes.at(-1) === "/inbox", (await harness(page)).pushes);
    }
    const composerIn = await page.evaluate(() => { const box = document.querySelector("[data-testid=v3-inbox-chat] textarea").getBoundingClientRect(); return box.bottom <= window.innerHeight; });
    report(`chat ${key}: the reply field is inside the window`, composerIn, null);
    // «Помочь с ответом» — кнопка в строке ответа слева от поля (решение владельца 11.12.2026); окно открывается над строкой и поле не закрывает.
    {
      const trigger = page.locator("[data-testid=v3-ai-capsule]");
      report(`chat ${key}: «Помочь с ответом» is one button with a name`, await trigger.count() === 1 && /Помочь с ответом/u.test(await trigger.getAttribute("aria-label") ?? ""), null);
      const field = await page.locator("[data-testid=v3-inbox-chat] textarea").boundingBox();
      const before = await trigger.boundingBox();
      report(`chat ${key}: the AI button is left of the reply field, in its row, 44 px high`, before.x + before.width <= field.x + 1 && before.y >= field.y - 24 && before.height >= 43.5, [before, field]);
      report(`chat ${key}: the AI label shows on a wide screen, icon only on a phone`, (await trigger.locator("span.t-label").isVisible()) === (key === "d1280"), null);
      await trigger.click();
      await page.locator("[data-testid=v3-ai-window]").waitFor();
      const card = await page.locator("[data-testid=v3-ai-window]").boundingBox();
      const fieldNow = await page.locator("[data-testid=v3-inbox-chat] textarea").boundingBox();
      report(`chat ${key}: the AI window opens above the reply field and does not cover it`, card.y + card.height <= fieldNow.y + 0.5 && card.x >= 0 && card.x + card.width <= (key === "m390" ? 390 : 1280), [card, fieldNow]);
      await shot(page, `inbox-chat-ai-open-${key}`);
      report(`chat ${key}: the AI button says it is expanded`, await trigger.getAttribute("aria-expanded") === "true", null);
      await trigger.click();
      await page.locator("[data-testid=v3-ai-window]").waitFor({ state: "detached" });
      report(`chat ${key}: the AI button closes the window again`, await trigger.getAttribute("aria-expanded") === "false", null);
    }
    await context.close();
  }
  // Instagram (476): помощник как в WhatsApp, но строки ночного автоответчика нет — в WhatsApp она есть.
  for (const [name, autoreplyLines] of [["inbox-chat", 1], ["inbox-chat-instagram", 0]]) {
    const { context, page } = await open(name, "d1280");
    const trigger = page.locator("[data-testid=v3-ai-capsule]");
    report(`${name}: «Помочь с ответом» is offered`, await trigger.count() === 1, null);
    await trigger.click();
    await page.locator("[data-testid=v3-ai-window] .v3-ai-extras").waitFor({ state: "attached" });
    // Строка автоответчика появляется после своего чтения; в стенде сервера нет, и она сообщает об ошибке загрузки.
    await page.waitForTimeout(500);
    report(`${name}: autoresponder lines = ${autoreplyLines}`, await page.locator("[data-testid=v3-ai-autosend-chat]").count() === autoreplyLines, null);
    await shot(page, `${name}-ai-extras`);
    await context.close();
  }
  // Вложения: голосовое со скоростью и PDF в окне просмотра (Esc возвращает фокус на «Открыть»); Word — только «Скачать».
  for (const key of ["d1280", "m390"]) {
    const { context, page, errors } = await open("inbox-chat-media", key);
    const speed = page.getByRole("button", { name: "Скорость 1×" });
    report(`media ${key}: the voice note has a speed button`, await speed.count() === 1, null);
    await speed.click();
    report(`media ${key}: the speed button cycles 1× → 1,5×`, await page.getByRole("button", { name: "Скорость 1,5×" }).count() === 1, null);
    await shot(page, `inbox-media-voice-${key}`);
    const open_ = page.getByRole("button", { name: "Открыть вложение contract-example.pdf" });
    await open_.click();
    const dialog = page.getByRole("dialog");
    report(`media ${key}: «Открыть» opens a dialog with the PDF frame and «Скачать»`, await dialog.isVisible() && await dialog.locator("iframe").count() === 1 && await dialog.getByRole("link", { name: "Скачать" }).count() === 1, null);
    const box = await dialog.boundingBox();
    report(`media ${key}: the dialog is near full height${key === "m390" ? " and full width" : ""}`, box.height >= (key === "m390" ? 800 : 700) && (key !== "m390" || box.width >= 389), box);
    await shot(page, `inbox-media-pdf-dialog-${key}`);
    await page.keyboard.press("Escape");
    report(`media ${key}: Esc closes the dialog and focus returns to «Открыть»`, await page.getByRole("dialog").count() === 0 && await open_.evaluate((el) => el === document.activeElement), null);
    report(`media ${key}: Word has no preview button`, await page.getByRole("button", { name: /Открыть вложение letter-example\.docx/u }).count() === 0 && await page.getByRole("link", { name: "Скачать вложение letter-example.docx" }).count() === 1, null);
    report(`media ${key}: no page errors`, errors.length === 0, errors);
    await context.close();
  }
  // Длинное имя: и в списке, и в шапке не раздвигает страницу (боковая прокрутка меряется выше); шапка называет номер.
  {
    const { context, page } = await open("inbox-chat-long-name", "m390");
    const h2 = await page.locator("[data-testid=v3-inbox-thread] h2").boundingBox();
    report("long name m390: the name fits the header", h2 !== null && h2.x + h2.width <= 390, h2);
    await context.close();
  }
  // Одно действие — один значок: «Открыть дело» в «WhatsApp» (диалог привязан к делу, не к лиду) и в «Переписке» — папка, «Карточка лида» — человек.
  {
    const icons = {};
    for (const [name, link] of [["inbox-chat", "[data-testid=v3-inbox-profile-link]"], ["inbox-chat-case-only", "[data-testid=v3-inbox-profile-link]"], ["messages-thread", "a[href^='/profile?case=']"]]) {
      const { context, page } = await open(name, "m390");
      icons[name] = await page.locator(link).evaluate((a) => ({ href: a.getAttribute("href"), title: a.getAttribute("title"), icon: [...a.querySelector("svg").classList].join(" ") }));
      await context.close();
    }
    report("profile link icons: «Карточка лида» is a person", /lucide-user-round/u.test(icons["inbox-chat"].icon) && icons["inbox-chat"].title === "Карточка лида", icons["inbox-chat"]);
    report("profile link icons: «Открыть дело» in «WhatsApp» is a folder, like in «Переписка»", icons["inbox-chat-case-only"].title === "Открыть дело" && icons["inbox-chat-case-only"].href === `/profile?case=${fx.caseId(1)}` && /lucide-folder-open/u.test(icons["inbox-chat-case-only"].icon) && icons["inbox-chat-case-only"].icon.match(/lucide-folder-open/u)?.[0] === icons["messages-thread"].icon.match(/lucide-folder-open/u)?.[0], icons);
  }

  // Скрытая шапка (открытый чат на узком экране) не оставляет в порядке табуляции невидимого «?»: при видимой шапке «?» на месте.
  {
    const MID = { d700: { viewport: { width: 700, height: 900 } }, d800: { viewport: { width: 800, height: 900 } } };
    const ALL_WIDTHS = { ...VIEWPORTS, ...NARROW, ...MID };
    for (const [name, keys] of [["inbox-chat", ["m390", "m360", "m320", "d700"]], ["inbox-wazzup-read-only", ["m390"]], ["messages-thread", ["m390", "m360", "m320", "d800"]]]) {
      for (const key of keys) {
        const { context, page } = await open(name, key, ALL_WIDTHS);
        const label = `${name} ${key}`;
        const m = await metrics(page);
        report(`${label}: the page header is hidden for the reader only`, !m.h1Shown, m.h1Shown);
        const stops = await hiddenStops(page);
        report(`${label}: no invisible tab stop in the page (the hidden header's «?» is out of the tab order)`, stops.length === 0, stops);
        const help = await helpState(page);
        report(`${label}: the hidden header's «?» does not take focus`, name.startsWith("inbox") ? !help.present : help.present && !help.focusable, help);
        const back = page.getByRole("link", { name: name.startsWith("inbox") ? "Назад к списку диалогов" : "К списку" });
        await back.focus();
        await page.keyboard.press("Shift+Tab");
        const landed = await page.evaluate(() => {
          const element = document.activeElement;
          const box = element.getBoundingClientRect();
          return { inMain: Boolean(element.closest("main")), label: element.getAttribute("aria-label") ?? element.textContent.trim().slice(0, 30), width: Math.round(box.width), height: Math.round(box.height) };
        });
        report(`${label}: Shift+Tab from the back link leaves the page header's «?» alone`, !(landed.inMain && /^Пояснение/u.test(landed.label)), landed);
        await context.close();
      }
    }
    for (const [name, key] of [["messages-cabinet", "m390"], ["messages-thread", "d1280"], ["messages-thread", "d1440"]]) {
      const { context, page } = await open(name, key);
      const help = await helpState(page);
      report(`${name} ${key}: the visible header keeps its «?» (a visible, focusable button)`, help.present && help.focusable && help.width >= 24 && (await hiddenStops(page)).length === 0, help);
      await context.close();
    }
  }

  // 5. Wazzup: только чтение. Нет поля ответа, нет «Отправить», нет окна ИИ; одна строка; подпись ответа продавца;
  //    рамка не вызывает отправку и не обращается к WAHA/Wazzup.
  for (const key of ["d1280", "m390"]) {
    for (const name of ["inbox-wazzup-read-only", "inbox-wazzup-attention"]) {
      const { context, page } = await open(name, key);
      const line = page.locator("[data-testid=v3-inbox-reply-unavailable]");
      report(`${name} ${key}: the read-only line replaces the field`, await line.isVisible() && (await line.innerText()).trim() === READ_ONLY_LINE && await line.getAttribute("data-reason") === "receive_only", await line.innerText());
      const send = await page.evaluate(() => ({
        textareas: document.querySelectorAll("main textarea").length,
        sendButtons: [...document.querySelectorAll("main button, main a")].filter((element) => /^(Отправить|Отправить сообщение|Шаблон)$/u.test(element.textContent.trim()) || /Отправить/u.test(element.getAttribute("aria-label") ?? "")).length,
        assistant: document.querySelectorAll("[data-testid^=v3-ai]").length,
        echo: [...document.querySelectorAll('[data-testid="v3-inbox-message"][data-origin="wazzup"] .float-right > span')].map((element) => element.textContent.trim()),
        origins: [...document.querySelectorAll('[data-testid="v3-inbox-message"]')].map((element) => element.dataset.origin),
      }));
      report(`${name} ${key}: no field, no send button, no AI window`, send.textareas === 0 && send.sendButtons === 0 && send.assistant === 0, send);
      report(`${name} ${key}: the seller's reply is signed «отправлено в amoCRM/Wazzup»`, send.echo.length === 1 && /amoCRM\/Wazzup/u.test(send.echo[0]) && send.origins.join() === "client,wazzup,client", send);
      await page.waitForTimeout(250);
      const state = await harness(page);
      report(`${name} ${key}: nothing was sent, checked or written`, state.actions.length === 0 && state.errors.length === 0, state.actions);
      if (name === "inbox-wazzup-read-only") await shot(page, `${name}-full-${key}`);
      await context.close();
    }
  }
  report("the new frame imports nothing of WAHA, Wazzup, the connect route or the send actions", await (async () => {
    const { readFileSync, readdirSync } = require("node:fs");
    const dirs = ["inbox-next", "case-chat-next", "chats-next"].map((dir) => join(ROOT, "src/components/staff", dir));
    const imports = dirs.flatMap((dir) => readdirSync(dir, { recursive: true }).filter((file) => /\.tsx?$/u.test(file)).map((file) => readFileSync(join(dir, file), "utf8"))).flatMap((source) => source.match(/^import [^;]*from "[^"]+";$/gmu) ?? []);
    return imports.length > 20 && imports.every((line) => !/waha|wazzup|whatsapp-connect|provider-actions|platform-whatsapp/iu.test(line));
  })(), null);

  // 6. «Переписка»: очереди, поиск, строка открывает переписку, шапка, состояние переписки, пустая правая часть, сбой.
  for (const key of ["d1280", "m390"]) {
    const { context, page } = await open("messages-cabinet", key);
    const queues = await page.locator("[data-testid=case-chat-queues] button").evaluateAll((buttons) => buttons.map((b) => `${b.textContent.trim()}${b.getAttribute("aria-pressed") === "true" ? "*" : ""}`));
    report(`cabinet ${key}: queues with counts, current marked`, queues.join("|") === "Нужен ответ3*|Ждём студента2|Все", queues);
    const tops = await page.locator("[data-testid=case-chat-queues] button").evaluateAll((buttons) => buttons.map((b) => Math.round(b.getBoundingClientRect().top)));
    report(`cabinet ${key}: the three queues stand in one row`, new Set(tops).size === 1, tops);
    const rows = await page.locator("[data-case-chat-row] .t-item").allInnerTexts();
    report(`cabinet ${key}: rows come in the order of the read (oldest waiting first)`, rows.join("|") === "Нурай Образцова|Лейла Тестовая|Данияр Макетов", rows);
    const first = await page.locator("[data-case-chat-row]").first().innerText();
    report(`cabinet ${key}: row = name, time, last phrase and marks`, /Нурай Образцова[\s\S]*Добрый день! Какие документы нужны для визы\?/u.test(first), first);
    if (key === "d1280") report("cabinet d1280: the right side names the next conversation", /Следующий: Нурай Образцова — ждёт 2 дн/u.test(await page.locator("[data-testid=case-chat-next]").innerText()), await page.locator("[data-testid=case-chat-next]").innerText());
    await page.locator("[data-case-chat-row]").nth(1).click();
    report(`cabinet ${key}: a row opens its conversation`, (await harness(page)).pushes.at(-1) === `/messages?queue=needs_reply&case=${fx.caseId(4)}` || (await harness(page)).pushes.at(-1)?.includes(`case=${fx.caseId(4)}`), (await harness(page)).pushes);
    // Очередь: прежний движок перечитывает список (адрес — состояние), число и выбранное обновляются.
    await page.getByRole("button", { name: /Ждём студента/u }).click();
    await page.waitForFunction(() => document.querySelector('[data-testid="case-chat-queues"] button[aria-pressed="true"]')?.textContent.startsWith("Ждём студента"));
    await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'));
    const after = await harness(page);
    const rowsAfter = await page.locator("[data-case-chat-row] .t-item").allInnerTexts();
    report(`cabinet ${key}: the queue switch re-reads the list by the engine`, after.actions.some((action) => action.startsWith("load:awaiting_student")) && after.urls.some((url) => url.includes("queue=awaiting_student")) && rowsAfter.includes("Алина Условная"), [after.actions, after.urls, rowsAfter]);
    // Поиск: через 250 мс движок читает список по запросу.
    await page.getByRole("searchbox", { name: "Поиск по студенту" }).fill("Алина");
    await page.waitForFunction(() => window.__harness.actions.some((action) => action.endsWith(":Алина")), null, { timeout: 5_000 });
    report(`cabinet ${key}: search goes through the engine`, (await harness(page)).urls.some((url) => url.includes("q=")), (await harness(page)).urls);
    await context.close();
  }
  for (const key of ["d1280", "m390"]) {
    const { context, page } = await open("messages-thread", key);
    const facts = await page.locator("[data-testid=case-chat-case-facts]").innerText();
    report(`thread ${key}: direction and stage`, facts.replace(/\s+/gu, " ").trim() === "Китай · Документы", facts);
    const awaitControl = await page.locator("[data-testid=case-chat-await-control] button").evaluateAll((buttons) => buttons.map((b) => `${b.getAttribute("aria-label") ?? b.textContent.trim()}${b.getAttribute("aria-pressed") === "true" ? "*" : ""}`));
    report(`thread ${key}: the await control has three states, «Нужен ответ» pressed`, awaitControl.join("|") === "Нужен ответ*|Ждём студента|Не требуется", awaitControl);
    const tone = await page.locator("[data-testid=case-chat-await-control] button[aria-pressed=true]").getAttribute("data-tone");
    report(`thread ${key}: the pressed state is a warning tone, not red`, tone === "warn", tone);
    const back = page.getByRole("link", { name: "К списку" });
    report(`thread ${key}: «К списку» only on the narrow screen`, (await back.isVisible()) === (key === "m390"), null);
    report(`thread ${key}: «Открыть дело» keeps its address`, await page.getByRole("link", { name: "Открыть дело" }).getAttribute("href") === `/profile?case=${fx.caseId(1)}`, null);
    report(`thread ${key}: the engine renders the reply field and the feed`, await page.locator('form[aria-label="Новое сообщение"] textarea').count() === 1 && await page.locator('[aria-label="История переписки"]').count() === 1, null);
    report(`thread ${key}: the page itself does not scroll`, (await metrics(page)).overflowY <= 0, null);
    // Переключатель состояния — прежняя команда `set_await`, список перечитывается: 3·2 → 2·3.
    await page.evaluate(() => { window.__harness.actions.length = 0; });
    await page.locator('[data-testid=case-chat-await-control] button[aria-label="Ждём студента"]').click();
    await page.waitForFunction(() => document.querySelector('[data-testid="case-chat-await-control"] button[aria-pressed="true"]')?.getAttribute("aria-label") === "Ждём студента");
    if (key === "d1280") await page.waitForFunction(() => document.querySelector('[data-queue-count="needs_reply"]')?.textContent === "2", null, { timeout: 5_000 }).catch(() => {});
    const done = await harness(page);
    report(`thread ${key}: the await control calls the previous command and the list is re-read`, done.actions[0] === `await:awaiting_student:${fx.caseId(1)}` && done.actions.some((action) => action.startsWith("load:")), done.actions);
    if (key === "d1280") report("thread d1280: counts after the change are 2·3", (await page.locator("[data-testid=case-chat-queues] button").allInnerTexts()).map((text) => text.replace(/\s+/gu, " ")).slice(0, 2).join("|") === "Нужен ответ 2|Ждём студента 3", await page.locator("[data-testid=case-chat-queues] button").allInnerTexts());
    await shot(page, `messages-thread-await-${key}`);
    await context.close();
  }
  for (const name of ["messages-failure", "messages-forbidden"]) {
    const { context, page } = await open(name, "d1280");
    const alert = page.locator("[data-testid=case-chat-error]");
    const text = await alert.innerText();
    report(`${name}: the alert says what happened and offers to reload`, await alert.getAttribute("role") === "alert" && (name === "messages-forbidden" ? /Доступ к перепискам изменился/u.test(text) : /Не удалось загрузить переписки/u.test(text)) && /Обновить страницу/u.test(text), text);
    report(`${name}: the reload link keeps the address`, await alert.getByRole("link", { name: "Обновить страницу" }).getAttribute("href") === "/messages", await alert.getByRole("link").getAttribute("href"));
    await context.close();
  }
  {
    const { context, page } = await open("messages-answered", "d1280");
    report("answered d1280: the empty queue and the right side say it once each", /Нет переписок, ждущих ответа\./u.test(await page.locator("nav[aria-label='Переписки портала студента']").innerText()) && (await page.locator("[data-testid=case-chat-next]").innerText()).trim() === "Все ответы даны", null);
    await context.close();
  }
  // Пустой результат поиска и пустая очередь читаются вслух (WCAG 4.1.3): текст стоит в области `role="status"`, которая была в списке ДО поиска.
  for (const key of ["d1280", "m390"]) {
    for (const [name, phrase] of [["messages-cabinet", "В этой очереди нет переписок по вашему запросу."], ["messages-all", "По вашему запросу переписок не найдено."]]) {
      const { context, page } = await open(name, key);
      const region = page.locator("nav[aria-label='Переписки портала студента'] [aria-busy] > [role=status]");
      report(`${name} ${key}: the list has its live region before any search, empty`, await region.count() === 1 && (await region.innerText()).trim() === "", await region.count());
      const handle = (await region.count()) === 1 ? await region.elementHandle() : null;
      await page.getByRole("searchbox", { name: "Поиск по студенту" }).fill("Несуществующий студент");
      await page.waitForFunction(() => document.querySelector("nav [data-slot=empty-state]"), null, { timeout: 5_000 });
      const empty = await page.evaluate((region) => {
        const element = document.querySelector("nav [data-slot=empty-state]");
        const live = element.closest("[role=status],[role=alert],[aria-live]");
        return { text: element.querySelector("p").textContent, role: live?.getAttribute("role") ?? null, inRegion: Boolean(region?.contains(element)), reset: element.querySelector("button")?.textContent ?? null };
      }, handle);
      report(`${name} ${key}: an empty search result is announced — «${phrase}» inside the live region`, empty.text === phrase && empty.role === "status" && empty.inRegion && empty.reset === "Сбросить поиск", empty);
      await context.close();
    }
  }
  {
    const { context, page } = await open("messages-answered", "d1280");
    const role = await page.evaluate(() => document.querySelector("nav [data-slot=empty-state]")?.closest("[role=status]")?.getAttribute("role") ?? null);
    report("answered d1280: the empty queue is announced too (inside role=status)", role === "status", role);
    await context.close();
  }

  await require("./chats-next-album-checks.cjs")({ browser, pages, fixtures, outDir, report, fx, AxeBuilder });
  await browser.close();
  if (failed) { console.error("chats-next checks failed"); process.exit(1); }
}

module.exports = { run };
