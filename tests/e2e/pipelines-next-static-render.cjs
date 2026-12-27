"use strict";

/* eslint-disable @typescript-eslint/no-require-imports */

/**
 * «Воронка продаж» и «Воронка поступления» в «Новом виде» (решение владельца 27.10.2026) в Chromium: НАСТОЯЩИЕ страницы
 * `/pipeline` и `/admissions-pipeline` в настоящей оболочке на СИНТЕТИЧЕСКИХ данных (`boards-fixtures.cjs`: имена и дела
 * выдуманы). Сервер стенда рисует разметку, браузер гидратирует её
 * теми же страницами. Серверные действия подменены; Supabase, права и маршрутизатор Next.js стенд не проверяет — проверяются
 * вёрстка, токены, адаптив, клавиатура, доступность и пути «карточка → панель → действие», «перетаскивание → Отменить».
 *
 *   node tests/e2e/pipelines-next-static-render.cjs --screenshots [outDir]
 *     → снимки на 1440×900, 1280×800 и 390×844 и проверки (JSON-строки; при нарушении код 1). По умолчанию outDir —
 *       .impeccable/review (не коммитится). Нужен Chromium: PLAYWRIGHT_BROWSERS_PATH=<папка с браузерами>.
 */

const { mkdirSync } = require("node:fs");
const { join, resolve } = require("node:path");
globalThis.__harnessConfig = {
  fixtures: join(__dirname, "boards-fixtures.cjs"),
  pages: { "/pipeline": "src/app/(staff)/pipeline/page.tsx", "/admissions-pipeline": "src/app/(staff)/admissions-pipeline/page.tsx" },
  titles: { "/pipeline": "Воронка продаж", "/admissions-pipeline": "Воронка поступления" },
};
const { bundleHydration, compileCss, fixtures, startServer } = require("./pipelines-next-harness.cjs");
const { leadId } = fixtures;

const VIEWPORTS = {
  d1440: { viewport: { width: 1440, height: 900 } },
  // Широкий экран с касанием (планшет, ноутбук с сенсорным экраном): перетаскивание пальцем должно работать и здесь.
  d1440t: { viewport: { width: 1440, height: 900 }, hasTouch: true },
  d1280: { viewport: { width: 1280, height: 800 } },
  t1024: { viewport: { width: 1024, height: 768 } },
  m390: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true },
};
const caseOf = (n) => `cccccccc-2222-4222-8222-${String(n).padStart(12, "0")}`;
// Шаги доски «Все страны» — из того же файла, по которому её рисует продукт: добавят шаг — проверки пересчитают колонки сами.
const DEFAULT_STEPS = require("../../src/content/pipelines/admissions/default.json").steps;

async function main() {
  const index = process.argv.indexOf("--screenshots");
  if (index < 0) { console.error("usage: pipelines-next-static-render.cjs --screenshots [outDir]"); process.exit(2); }
  const outDir = resolve(process.argv[index + 1] && !process.argv[index + 1].startsWith("--") ? process.argv[index + 1] : join(__dirname, "../../.impeccable/review"));
  mkdirSync(outDir, { recursive: true });
  const [css, bundle] = await Promise.all([compileCss(), bundleHydration()]);
  const { server, origin } = await startServer(css, bundle);
  const { chromium } = require("playwright");
  const AxeBuilder = require("@axe-core/playwright").default;
  const browser = await chromium.launch();
  let failed = false;
  const report = (check, ok, detail) => {
    if (!ok) failed = true;
    console.log(JSON.stringify({ check, ok, detail }));
  };

  /** Страница под cookie: сотрудник (администратор, сотрудник, просмотр роли) и набор строк. */
  async function open(path, key, { actor = "admin", rows = "default" } = {}) {
    const context = await browser.newContext({ ...VIEWPORTS[key], reducedMotion: "reduce" });
    await context.addCookies([
      { name: "harness_actor", value: actor, url: origin },
      { name: "harness_rows", value: rows, url: origin },
    ]);
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
    page.on("response", (response) => { if (response.status() >= 400 && !/notifications\/state/u.test(response.url())) errors.push(`HTTP ${response.status()} ${response.url().replace(origin, "")}`); });
    page.on("console", (message) => { if (["error", "warning"].includes(message.type()) && !/notifications\/state|Failed to load resource/u.test(message.text())) errors.push(message.text()); });
    await page.goto(`${origin}${path}`, { waitUntil: "load" });
    await page.waitForSelector("html[data-hydrated=true]", { timeout: 15_000 });
    await page.evaluate(() => document.fonts.ready);
    // Ленивые куски нового вида (`Radix`, подсказки): ждём, пока заглушки «?» заменятся настоящими кнопками.
    await page.waitForFunction(() => !document.querySelector('[aria-label^="Пояснение"]:not([data-slot])'), null, { timeout: 15_000 });
    return { context, page, errors };
  }
  const shot = (page, name, options = {}) => page.screenshot({ path: join(outDir, `${name}.png`), ...options });
  const url = (page) => page.url().replace(origin, "");
  const focusInfo = (page) => page.evaluate(() => {
    const active = document.activeElement;
    return { tag: active?.tagName ?? null, leadLink: active?.getAttribute("data-lead-link") ?? null, label: active?.getAttribute("aria-label") ?? active?.textContent?.trim().slice(0, 40) ?? null,
      inDialog: Boolean(active?.closest('[role="dialog"]')), tab: active?.getAttribute("aria-current") === "page" };
  });
  const smallTargets = (page, scope) => page.evaluate((root) => {
    const visible = (element) => { const box = element.getBoundingClientRect(); return box.width > 0 && box.height > 0 && getComputedStyle(element).visibility !== "hidden"; };
    // Имя в карточке — ссылка, растянутая на всю карточку (`after:inset-0`): целью служит карточка, её размер проверяется отдельно.
    return [...document.querySelectorAll(`${root} a, ${root} button, ${root} select, ${root} input:not([type=hidden]):not([type=radio]):not([type=checkbox])`)]
      .filter((element) => visible(element) && !element.matches("[aria-label^=Пояснение], [data-lead-link], [data-testid=v3-admissions-pipeline-card] > p a") && !element.closest("[data-testid=v3-pipeline-card], [data-testid=v3-admissions-pipeline-card], [data-testid=v3-admissions-completed-card]") || element.matches("[data-testid=v3-admissions-pipeline-card] button"))
      .filter((element) => visible(element))
      .map((element) => ({ text: (element.textContent || element.getAttribute("aria-label") || element.tagName).trim().slice(0, 30), h: Math.round(element.getBoundingClientRect().height), w: Math.round(element.getBoundingClientRect().width) }))
      .filter((box) => box.h < 44 || box.w < 44 && !box.text);
  }, scope);
  const axeOf = async (page, scope) => {
    const axe = await new AxeBuilder({ page }).include(scope).analyze();
    return axe.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`);
  };
  const cards = (page, testId) => page.locator(`[data-testid="${testId}"]`).filter({ visible: true });

  try {
    // ===================================================================================================== ПРОДАЖИ
    // 1. Страница на трёх ширинах: гидратация без расхождений, консоль, нет боковой прокрутки, цели ≥ 44 px, axe, одна красная кнопка.
    for (const key of ["d1440", "d1280", "m390"]) {
      const { context, page, errors } = await open("/pipeline", key);
      const name = `sales ${key}`;
      await shot(page, `pipeline-${key}`, { fullPage: true });
      report(`${name}: new view (data-ui=next)`, await page.evaluate(() => Boolean(document.querySelector('.v3-world[data-ui="next"] [data-testid="v3-pipeline"] [data-testid="v3-pipeline-card"]'))), null);
      report(`${name}: hydrated without recoverable errors`, (await page.evaluate(() => window.__harness.recoverable)).length === 0, await page.evaluate(() => window.__harness.recoverable));
      report(`${name}: no horizontal scroll`, await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]));
      report(`${name}: one h1`, await page.evaluate(() => [...document.querySelectorAll("h1")].filter((h) => h.getClientRects().length).map((h) => h.textContent.trim()).join("|").startsWith("Воронка продаж")), null);
      report(`${name}: targets >= 44px`, (await smallTargets(page, "[data-testid=v3-pipeline]")).length === 0, await smallTargets(page, "[data-testid=v3-pipeline]"));
      const cardBoxes = await page.evaluate(() => [...document.querySelectorAll('[data-testid="v3-pipeline-card"]')].filter((c) => c.getClientRects().length).map((c) => Math.round(c.getBoundingClientRect().height)));
      report(`${name}: cards are >= 44px tall (whole card is the target)`, cardBoxes.length > 0 && cardBoxes.every((h) => h >= 44), cardBoxes);
      const axe = await axeOf(page, "[data-testid=v3-pipeline]");
      report(`${name}: axe`, axe.length === 0, axe);
      const red = await page.evaluate(() => [...document.querySelectorAll("[data-testid=v3-pipeline] a, [data-testid=v3-pipeline] button")].filter((e) => getComputedStyle(e).backgroundColor === "rgb(215, 2, 23)" && e.getBoundingClientRect().width > 0).map((e) => e.textContent.trim()));
      report(`${name}: one red button`, red.length === 1 && red[0] === "Добавить лида", red);
      const columns = await page.evaluate(() => {
        const list = [...document.querySelectorAll('[data-testid="v3-pipeline-column"]')].filter((c) => c.getClientRects().length);
        const tops = new Set(list.map((c) => Math.round(c.getBoundingClientRect().top)));
        return { count: list.length, rows: tops.size, widths: list.map((c) => Math.round(c.getBoundingClientRect().width)) };
      });
      // 25.12.2026 (шаги amoCRM): девять этапов; на ноутбуке колонки не уже 240 px, лишние листают внутри доски.
      report(`${name}: nine stage columns, ${key === "m390" ? "stacked" : "one row, 240 px or wider"}`, columns.count === 9 && (key === "m390" ? columns.rows === 9 : columns.rows === 1 && columns.widths.every((width) => width >= 240)), columns);
      if (key !== "m390") {
        const board = await page.evaluate(() => {
          const field = document.querySelector('[data-testid="v3-pipeline-board"]'); const last = [...field.querySelectorAll('[data-testid="v3-pipeline-column"]')].at(-1);
          const before = field.getBoundingClientRect(); field.focus(); field.scrollTo({ left: field.scrollWidth });
          const right = last.getBoundingClientRect().right;
          const result = { focused: document.activeElement === field, name: field.getAttribute("aria-label"), scrolls: field.scrollLeft > 0, lastVisible: right <= before.right + 1, bottom: Math.round(before.bottom), window: window.innerHeight };
          field.scrollTo({ left: 0 }); return result;
        });
        report(`${name}: the board scrolls sideways to the last stage, from the keyboard too; its bottom edge is on screen`,
          board.focused && Boolean(board.name) && board.scrolls && board.lastVisible && board.bottom <= board.window, board);
      }
      // 25.12.2026 (как в amoCRM): над столбцами одна строка — название, поиск, «Фильтры», «Закрытые», «Добавить лида»; вкладок этапов нет.
      // На телефоне название и «+» — первой строкой, поиск, «Фильтры» и «Закрытые» — второй. «Этап», «Ответственный» и «Срок» — в панели.
      // Числа в шапках всех колонок ряда — на одной линии.
      const look = await page.evaluate(() => {
        const box = (element) => element.getBoundingClientRect();
        const shown = (element) => Boolean(element) && element.getClientRects().length > 0;
        const row = [document.querySelector('form[role="search"] input'), document.querySelector('[data-testid="list-filters"]'),
          document.querySelector('[data-testid="v3-pipeline-closed-link"]')].filter(shown);
        const page = document.querySelector('[data-testid="v3-pipeline"]');
        const ends = [page.querySelector("h1"), page.querySelector('[aria-controls="manual-lead-panel"]')];
        const middles = (elements) => [...new Set(elements.map((element) => Math.round(box(element).top + box(element).height / 2)))];
        const board = page.querySelector('[data-testid="v3-pipeline-board"]');
        const counts = [...document.querySelectorAll('[data-testid="v3-pipeline-column-count"]')].filter(shown);
        return {
          row: row.length, inRow: Boolean(document.querySelector('[data-testid="v3-pipeline"] select, nav[aria-label="Срок"]')),
          heights: [...new Set(row.map((element) => Math.round(box(element).height)))], tops: [...new Set(row.map((element) => Math.round(box(element).top)))],
          line: middles([...ends, ...row]), ends: middles(ends), search: Math.round(box(row[0]).width), navs: page.querySelectorAll("nav").length,
          title: Math.round(box(ends[0]).top), over: document.querySelector("[data-shell-content]").scrollWidth - document.querySelector("[data-shell-content]").clientWidth,
          // Сразу под последней строкой — столбцы: между ними только обычный отступ.
          gap: Math.round(box(board).top - Math.max(...[...ends, ...row].map((element) => box(element).bottom))),
          countTops: [...new Set(counts.map((element) => Math.round(box(element).top)))],
          // Списки всех колонок начинаются на одной линии (общая строка шапок, subgrid) — то, что убрало «волну».
          listTops: [...new Set([...document.querySelectorAll('[data-testid="v3-pipeline-column"] > ul')].filter(shown).map((element) => Math.round(box(element).top)))],
        };
      });
      report(`${name}: filter row — search, «Фильтры», «Закрытые»; 44 px, one line; no list or «Срок» chips in the row`,
        look.row === 3 && !look.inRow && look.heights.length === 1 && look.heights[0] === 44 && look.tops.length === 1, look);
      report(`${name}: above the columns — ${key === "m390" ? "title and «+», then search" : "one line with the title and «Добавить лида»"}; no stage tabs, the columns start right below`,
        (key === "m390" ? look.ends.length === 1 && look.search >= 200 : look.line.length === 1 && look.search >= 240) && look.navs === 0 && look.gap === 24 && look.over <= 1, look);
      if (key !== "m390") report(`${name}: column counts and lists each on one line`, look.countTops.length === 1 && look.listTops.length === 1, look);
      // Карточка лида, как в amoCRM (25.12.2026): имя и справа день создания, под именем ответственный (коротко, без круга с инициалами), внизу справа срок.
      // На любой ширине одинаково. Строки «на этапе» нет.
      const card = await page.evaluate(() => {
        const box = (element) => element.getBoundingClientRect();
        const one = [...document.querySelectorAll('[data-testid="v3-pipeline-card"]')].find((item) => item.getClientRects().length && item.querySelector(".v3-due") && item.querySelector('[data-testid="v3-pipeline-card-owner"]'));
        const [whole, name, due, ownerBox, created] = [one, one.querySelector("[data-lead-link]"), one.querySelector(".v3-due"), one.querySelector('[data-testid="v3-pipeline-card-owner"]'), one.querySelector("time")].map(box);
        return {
          createdOnNameRow: created.top < name.bottom && name.top < created.bottom && created.left >= name.right, createdRight: Math.round(whole.right - created.right),
          ownerUnderName: ownerBox.top >= name.bottom - 1 && Math.abs(box(one.querySelector('[data-testid="v3-pipeline-card-owner"]').parentElement).left - name.left) <= 1, dueUnderOwner: due.top >= ownerBox.bottom - 2, dueRight: Math.round(whole.right - due.right), dueBottom: Math.round(whole.bottom - due.bottom),
          age: [...document.querySelectorAll('[data-testid="v3-pipeline-card"]')].some((item) => /на этапе/u.test(item.textContent)),
          owner: one.querySelector('[data-testid="v3-pipeline-card-owner"]').textContent.trim(),
          circles: document.querySelectorAll(".v3-initials").length,
        };
      });
      report(`${name}: lead card — name and creation day, owner short name under it, due word bottom-right, no initials circle; no «на этапе»`,
        !card.age && card.circles === 0 && /^\S+ \S\.$|^\S+$/u.test(card.owner) && card.createdOnNameRow && card.createdRight <= 14 && card.ownerUnderName && card.dueUnderOwner && card.dueRight <= 14 && card.dueBottom <= 14, card);
      if (key === "d1440") {
        await page.locator('[data-testid="list-filters"]').click();
        await page.locator('[data-testid="list-filters-panel"]').waitFor();
        await page.locator('[data-testid="list-filter-due"] summary').click();
        const panel = await page.evaluate(() => ({
          sections: [...document.querySelectorAll('[data-testid="list-filters-panel"] details > summary > span:first-child')].map((span) => span.textContent.trim()),
          due: [...document.querySelectorAll('[data-testid="list-filter-due"] li a')].map((link) => [...link.querySelectorAll("span")].map((span) => span.textContent.trim()).filter(Boolean).join(" ")),
        }));
        report(`${name}: «Фильтры» panel — «Этап», «Ответственный» and «Срок» with the same counts`, panel.sections.join("|") === "Этап|Ответственный|Срок" && panel.due.join("|") === "Все|Просрочено 3|Сегодня 3|Без действия 2", panel);
        await shot(page, "pipeline-filters-d1440");
        await page.locator('[data-testid="list-filter-due"] a', { hasText: /^Просрочено/u }).click();
        await page.waitForURL(/due=overdue/u);
        await page.waitForLoadState("networkidle");
        await page.locator('[data-testid="list-filter-applied"]').first().waitFor({ timeout: 5000 }).catch(() => {});
        const chip = await page.locator('[data-testid="list-filter-applied"]').allTextContents();
        report(`${name}: choosing «Просрочено» writes ?due=overdue and shows the «Срок: Просрочено» chip`, chip.some((text) => /Срок: Просрочено/u.test(text)), chip);
      }
      report(`${name}: console clean`, errors.length === 0, errors);
      await context.close();
    }

    // 2. Панель лида: карточка → панель (адрес `?lead=`, фокус на названии, внутри корня нового вида) → Esc → фокус на карточке.
    for (const key of ["d1440", "m390"]) {
      const { context, page, errors } = await open("/pipeline", key);
      const name = `sales sheet ${key}`;
      const link = page.locator(`[data-testid="v3-pipeline-card"][data-lead-id="${leadId(5)}"] a[data-lead-link]`);
      await link.click();
      const dialog = page.getByRole("dialog");
      await dialog.waitFor();
      await page.waitForFunction(() => document.activeElement?.closest('[role="dialog"]'));
      const opened = await page.evaluate(() => {
        const dialogEl = document.querySelector('[role="dialog"]');
        return { url: location.pathname + location.search, inWorld: Boolean(dialogEl.closest('.v3-world[data-ui="next"]')), focus: document.activeElement.textContent.trim(),
          form: Boolean(dialogEl.querySelector('[data-testid="v3-pipeline-workflow-form"]')), current: document.querySelector('[data-testid="v3-pipeline-card"][aria-current="true"]')?.getAttribute("data-lead-id") ?? null };
      });
      report(`${name}: opens by URL ?lead=, focus on the title, inside the new-view root, form inside`, opened.url.includes(`lead=${leadId(5)}`) && opened.inWorld && opened.focus === "Элина Демо" && opened.form && opened.current === leadId(5), opened);
      await shot(page, `pipeline-sheet-${key}`);
      report(`${name}: axe`, (await axeOf(page, '[role="dialog"]')).length === 0, await axeOf(page, '[role="dialog"]'));
      report(`${name}: targets >= 44px`, (await smallTargets(page, '[role="dialog"]')).length === 0, await smallTargets(page, '[role="dialog"]'));
      report(`${name}: no horizontal scroll`, await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), null);
      // Подвал: «Открыть карточку лида» и «⋯» стоят в одной строке и на телефоне (раньше «⋯» оставалась одна над кнопкой), «⋯» справа от ссылки.
      const footer = await page.evaluate(() => {
        const link = [...document.querySelectorAll('[role="dialog"] [data-slot="sheet-footer"] a')].find((element) => element.textContent.trim() === "Открыть карточку лида");
        const more = document.querySelector('[role="dialog"] [data-slot="sheet-footer"] button[aria-label="Ещё действия"]');
        if (!link || !more) return { found: false };
        const a = link.getBoundingClientRect();
        const b = more.getBoundingClientRect();
        const bar = document.querySelector('[role="dialog"] [data-slot="sheet-footer"]').getBoundingClientRect();
        return { found: true, sameRow: Math.abs(a.top - b.top) < 4 && Math.abs(a.height - b.height) < 4, moreRight: b.left >= a.right - 1, link: Math.round(a.width), more: Math.round(b.width), bar: Math.round(bar.width) };
      });
      report(`${name}: footer keeps «Открыть карточку лида» and «⋯» on one row, «⋯» to the right`, footer.found && footer.sameRow && footer.moreRight, footer);
      // Esc в поле панели: первая только выводит из поля (панель, ?lead= и набранный текст остаются), вторая закрывает панель.
      const draft = "Черновик: перезвонить в пятницу после 18:00 (синтетика)";
      const nextAction = dialog.getByTestId("v3-pipeline-next-action");
      await nextAction.fill(draft);
      await page.keyboard.press("Escape");
      await page.waitForTimeout(250);
      const kept = await page.evaluate(() => ({ dialogs: document.querySelectorAll('[role="dialog"]').length, url: location.pathname + location.search,
        value: document.querySelector('[data-testid="v3-pipeline-next-action"]')?.value ?? null, onTitle: document.activeElement?.getAttribute("data-slot") === "sheet-title" }));
      report(`${name}: the first Esc in «Следующее действие» only leaves the field (panel, ?lead= and the typed text stay, focus on the title)`,
        kept.dialogs === 1 && kept.url.includes(`lead=${leadId(5)}`) && kept.value === draft && kept.onTitle, kept);
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
      const closed = { url: url(page), focus: await focusInfo(page) };
      report(`${name}: Esc closes, URL loses ?lead=, focus returns to the card`, !closed.url.includes("lead=") && closed.focus.leadLink === leadId(5), closed);
      // Сохранение решения: прежняя форма и команда, итог остаётся в панели после обновления доски.
      await link.click();
      await dialog.waitFor();
      const form = page.getByTestId("v3-pipeline-workflow-form");
      await form.getByTestId("v3-pipeline-next-action").fill("Перезвонить после консультации (синтетика)");
      await form.getByTestId("v3-pipeline-next-action-date").fill("2030-01-15");
      await form.getByTestId("v3-pipeline-submit").click();
      await page.waitForFunction(() => window.__harness.refreshes.length > 0, null, { timeout: 10_000 });
      await page.waitForFunction(() => document.querySelector('[data-testid="v3-pipeline-workflow-form"] input[name="expected_version"]')?.value === "4", null, { timeout: 10_000 });
      const saved = { refreshes: await page.evaluate(() => window.__harness.refreshes), open: await dialog.isVisible(), notices: await dialog.getByText("Решение сохранено.").count() };
      report(`${name}: save keeps the panel open, one «Решение сохранено.», board refreshed`, saved.open && saved.notices === 1 && saved.refreshes.length === 1, saved);
      await shot(page, `pipeline-sheet-saved-${key}`);
      await page.keyboard.press("Escape");
      report(`${name}: console clean`, errors.length === 0, errors);
      await context.close();
    }

    // 3. «Закрыть лид»: «⋯» в подвале панели → окно → строка над доской → «Вернуть в работу» → «Скрыть».
    {
      const { context, page, errors } = await open("/pipeline", "d1440");
      await page.locator(`[data-testid="v3-pipeline-card"][data-lead-id="${leadId(6)}"] a[data-lead-link]`).click();
      const dialog = page.getByRole("dialog");
      await dialog.waitFor();
      await dialog.getByRole("button", { name: "Ещё действия" }).click();
      await page.waitForSelector('[data-testid="v3-lead-actions-menu"]:popover-open');
      await page.getByRole("button", { name: "Закрыть лид…" }).click();
      await page.getByTestId("v3-close-lead-dialog").waitFor();
      await page.getByRole("radio", { name: "Другое", exact: true }).check();
      await page.getByLabel("Что случилось").fill("Семья решила отложить поступление на год");
      await shot(page, "pipeline-close-dialog-d1440");
      await page.getByTestId("v3-close-lead-dialog").getByRole("button", { name: "Закрыть лид" }).click();
      await page.getByTestId("v3-pipeline-closed-notice").waitFor();
      await page.waitForFunction((id) => !document.querySelector(`[data-testid="v3-pipeline-card"][data-lead-id="${id}"]`), leadId(6));
      const closed = await page.evaluate(() => ({ url: location.pathname + location.search, focusInNotice: Boolean(document.activeElement?.closest('[data-testid="v3-pipeline-closed-notice"]')),
        notice: document.querySelector('[data-testid="v3-pipeline-closed-notice"]').textContent.replace(/\s+/gu, " ").trim(), dialogs: document.querySelectorAll('[role="dialog"]').length }));
      report("sales close: lead leaves the board, notice takes focus, panel gone", !closed.url.includes("lead=") && closed.focusInNotice && /Лид «Бекзат Тестов»/u.test(closed.notice) && closed.dialogs === 0, closed);
      await shot(page, "pipeline-closed-notice-d1440");
      await page.getByTestId("v3-pipeline-closed-notice").getByRole("button", { name: "Вернуть в работу" }).click();
      await page.locator(`[data-testid="v3-pipeline-card"][data-lead-id="${leadId(6)}"]`).waitFor();
      report("sales close: «Вернуть в работу» puts the card back and says so", /снова в работе/u.test(await page.getByTestId("v3-pipeline-closed-notice").textContent()), null);
      await page.getByTestId("v3-pipeline-closed-notice-dismiss").click();
      report("sales close: «Скрыть» removes the notice, focus goes to a card", await page.evaluate(() => !document.querySelector('[data-testid="v3-pipeline-closed-notice"]') && Boolean(document.activeElement?.closest('[data-testid="v3-pipeline-card"]'))), await focusInfo(page));
      // Переданный лид — продажа: закрыть нельзя, причина названа; формы решения нет.
      await page.goto(`${origin}/pipeline?lead=${leadId(13)}`, { waitUntil: "load" });
      await page.waitForSelector("html[data-hydrated=true]");
      await page.getByRole("dialog").waitFor();
      await page.getByRole("dialog").getByRole("button", { name: "Ещё действия" }).click();
      await page.waitForSelector('[data-testid="v3-lead-actions-menu"]:popover-open');
      const handed = await page.evaluate(() => ({ menu: document.querySelector('[data-testid="v3-lead-actions-menu"]').textContent.replace(/\s+/gu, " ").trim(), form: Boolean(document.querySelector('[data-testid="v3-pipeline-workflow-form"]')) }));
      report("sales close: a handed-off lead is not closable and says why; no decision form", /Закрыть лид/u.test(handed.menu) && handed.menu.length > 20 && !handed.form, handed);
      report("sales close: console clean", errors.length === 0, errors);
      await context.close();
    }

    // 4. «Этап» в «Фильтрах», как «Активные статусы» в amoCRM (25.12.2026): этап → один список и чип; «Переданы»; крестик чипа возвращает все этапы.
    for (const key of ["d1440", "m390"]) {
      const { context, page, errors } = await open("/pipeline", key);
      const name = `sales stage filter ${key}`;
      const pick = async (label, focus) => {
        await page.locator('[data-testid="list-filters"]').click();
        await page.locator('[data-testid="list-filter-stage"] summary').click();
        await page.locator('[data-testid="list-filter-stage"] a', { hasText: label }).click();
        await page.waitForFunction((stage) => document.querySelector('[data-testid="v3-pipeline-board"]')?.getAttribute("data-focus") === stage, focus);
        await page.waitForSelector("html[data-hydrated=true]");
        if (await page.getByRole("dialog").count()) await page.getByRole("button", { name: "Готово" }).click();
      };
      await page.locator('[data-testid="list-filters"]').click();
      await page.locator('[data-testid="list-filter-stage"] summary').click();
      const options = await page.evaluate(() => [...document.querySelectorAll('[data-testid="list-filter-stage"] li a')].map((link) => [...link.querySelectorAll("span")].map((span) => span.textContent.trim()).filter(Boolean).join(" ")));
      report(`${name}: every stage with its count, «Переданы» last`, options.length === 11 && options[0] === "Все этапы 12" && options.at(-1) === "Переданы 2", options);
      report(`${name}: panel axe`, (await axeOf(page, '[role="dialog"]')).length === 0, await axeOf(page, '[role="dialog"]'));
      await shot(page, `pipeline-stage-filter-${key}`);
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "detached" });
      await pick(/^Лид квалифицирован/u, "qualified");
      const applied = () => page.evaluate(() => ({ url: location.search, columns: document.querySelectorAll('[data-testid="v3-pipeline-column"]').length, chips: [...document.querySelectorAll('[data-testid="list-filter-applied"]')].map((chip) => chip.textContent.trim()) }));
      const focus = await applied();
      report(`${name}: a chosen stage shows that stage only and its chip`, focus.url === "?stage=qualified" && focus.columns === 1 && focus.chips.join("|") === "Этап: Лид квалифицирован", focus);
      await shot(page, `pipeline-focus-${key}`);
      await pick(/^Переданы/u, "handed_off");
      report(`${name}: «Переданы» shows the handed-off column`, await page.locator('[data-testid="v3-pipeline-card"]').count() === 2, null);
      await page.locator('[data-testid="list-filter-applied"]').click();
      await page.waitForFunction(() => document.querySelector('[data-testid="v3-pipeline-board"]')?.getAttribute("data-focus") === "all");
      const back = await applied();
      report(`${name}: the chip cross returns the nine columns`, back.url === "" && back.columns === 9 && back.chips.length === 0, back);
      report(`${name}: console clean`, errors.length === 0, errors);
      await context.close();
    }
    // Лида, открытого по адресу, на доске может не быть (передан — в столбцах его нет): после закрытия панели фокус на «Фильтры», а не в начале страницы.
    {
      const { context, page } = await open(`/pipeline?lead=${leadId(13)}`, "d1440");
      await page.getByRole("dialog").waitFor();
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "detached" });
      const after = { url: url(page), focus: await page.evaluate(() => document.activeElement?.getAttribute("data-testid") ?? document.activeElement?.tagName) };
      report("sales sheet: closing a lead that is not on the board puts the focus on «Фильтры»", after.url === "/pipeline" && after.focus === "list-filters", after);
      await context.close();
    }
    // Планшет: в одну линию всё не помещается — название и «Добавить лида» первой строкой, поиск с фильтрами второй; вбок ничего не выезжает.
    {
      const { context, page } = await open("/pipeline", "t1024");
      const look = await page.evaluate(() => {
        const middle = (selector) => { const box = document.querySelector(`[data-testid="v3-pipeline"] ${selector}`).getBoundingClientRect(); return Math.round(box.top + box.height / 2); };
        const content = document.querySelector("[data-shell-content]");
        const board = document.querySelector('[data-testid="v3-pipeline-board"]').getBoundingClientRect();
        return { title: middle("h1"), add: middle('[aria-controls="manual-lead-panel"]'), search: middle('form[role="search"] input'), filters: middle('[data-testid="list-filters"]'),
          closed: middle('[data-testid="v3-pipeline-closed-link"]'), over: content.scrollWidth - content.clientWidth, bottom: Math.round(board.bottom), window: innerHeight };
      });
      report("sales t1024: title and «Добавить лида», then one line with search and filters; nothing sticks out sideways, the board ends on screen",
        look.title === look.add && look.search === look.filters && look.search === look.closed && look.search > look.title && look.over <= 1 && look.bottom <= look.window, look);
      await shot(page, "pipeline-t1024");
      await context.close();
    }
    // Полная доска, без чипов и с чипом (он добавляет строку над доской): нижний край и полоса прокрутки вбок на экране, сама страница не листается и
    // пустоты под ней нет; шапки столбцов стоят, пока карточки листают; имя и номер телефона рядом с днём создания не срезаны.
    for (const [key, search, chips] of [["d1440", "", 0], ["d1440", "?assignment=mine", 1], ["d1280", "?assignment=mine", 1], ["t1024", "?assignment=mine", 1]]) {
      const { context, page } = await open(`/pipeline${search}`, key, { rows: "volume" });
      const name = `sales full board ${key}, chips ${chips}`;
      const fit = await page.evaluate(() => {
        const field = document.querySelector('[data-testid="v3-pipeline-board"]'); const box = field.getBoundingClientRect(); const content = document.querySelector("[data-shell-content]");
        field.scrollTo({ top: 60 });
        const head = field.querySelector('[data-testid="v3-pipeline-column"] header').getBoundingClientRect();
        const result = { chips: document.querySelectorAll('[data-testid="list-filter-applied"]').length, bottom: Math.round(box.bottom), window: innerHeight, scrolled: field.scrollTop,
          headTop: Math.round(head.top - box.top), below: document.documentElement.scrollHeight - innerHeight, content: content.scrollHeight - content.clientHeight,
          cut: [...field.querySelectorAll("a[data-lead-link]")].filter((link) => link.scrollWidth > link.clientWidth).map((link) => link.textContent) };
        field.scrollTo({ top: 0 }); return result;
      });
      report(`${name}: ends on screen, the page itself does not scroll`, fit.chips === chips && fit.bottom <= fit.window && fit.below <= 0 && fit.content <= 0, fit);
      report(`${name}: column heads stay while the cards scroll down`, fit.scrolled === 60 && fit.headTop === 0, fit);
      report(`${name}: no name or phone number is cut`, fit.cut.length === 0, fit.cut);
      // С клавиатуры вниз и обратно: имя с фокусом не прячется под шапкой столбца.
      await page.locator('[data-stage="new"] a[data-lead-link]').first().focus();
      for (let index = 0; index < 10; index += 1) await page.keyboard.press("Tab");
      const gaps = [];
      for (let index = 0; index < 10; index += 1) {
        await page.keyboard.press("Shift+Tab");
        gaps.push(await page.evaluate(() => Math.round(document.activeElement.getBoundingClientRect().top - document.activeElement.closest('[data-testid="v3-pipeline-column"]').querySelector("header").getBoundingClientRect().bottom)));
      }
      report(`${name}: going up with the keyboard never hides the focused lead behind the column head`, gaps.every((gap) => gap >= 0), gaps);
      await context.close();
    }

    // 5. Большая колонка и закрытые лиды.
    {
      const { context, page } = await open("/pipeline", "d1440", { rows: "volume" });
      await shot(page, "pipeline-volume-d1440", { fullPage: true });
      // 26.11.2026: в рабочей колонке «Всех этапов» первые 20 карточек, «Показать ещё 20» и «Весь этап · 34».
      const cards = () => page.evaluate(() => document.querySelectorAll('[data-testid="v3-pipeline-column"][data-stage="new"] [data-testid="v3-pipeline-card"]').length);
      report("sales volume: 20 of 34 cards in a column with «Показать ещё» and «Весь этап · 34», no horizontal scroll", (await cards()) === 20
        && (await page.locator('[data-stage="new"] [data-testid="v3-pipeline-column-more"]').innerText()).includes("Весь этап · 34")
        && await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), await cards());
      await page.getByRole("button", { name: /Показать ещё 14/u }).click();
      report("sales volume: «Показать ещё» shows the rest and moves focus to the first new card", (await cards()) === 34
        && await page.evaluate(() => document.activeElement?.matches('[data-stage="new"] li:nth-child(21) a[data-lead-link]') ?? false), await cards());
      await context.close();
    }
    for (const key of ["d1440", "m390"]) {
      const { context, page, errors } = await open("/pipeline?view=closed", key);
      const closedPage = await page.evaluate(() => ({ h1: document.querySelector("main h1")?.textContent?.trim(), rows: document.querySelectorAll('[data-testid="v3-closed-leads"] li').length,
        back: Boolean(document.querySelector('main a[href="/pipeline"]')), kit: Boolean(document.querySelector('.v3-world[data-ui="next"] [data-testid="v3-pipeline-closed"]')) }));
      report(`sales closed ${key}: new frame, list rows, back link`, closedPage.kit && closedPage.rows === 3 && closedPage.back && /^Закрытые/u.test(closedPage.h1), closedPage);
      report(`sales closed ${key}: axe`, (await axeOf(page, "[data-testid=v3-pipeline-closed]")).length === 0, await axeOf(page, "[data-testid=v3-pipeline-closed]"));
      report(`sales closed ${key}: targets >= 44px`, (await smallTargets(page, "[data-testid=v3-pipeline-closed]")).length === 0, await smallTargets(page, "[data-testid=v3-pipeline-closed]"));
      await shot(page, `pipeline-closed-${key}`, { fullPage: true });
      report(`sales closed ${key}: console clean`, errors.length === 0, errors);
      await context.close();
    }

    // 6. Другие миры: сотрудник и просмотр роли видят тот же новый вид (корень с data-ui, карточки набора). Доску продаж при
    // просмотре роли не читают (#1350): вместо карточек — тихая строка.
    for (const [label, options] of [["staff", { actor: "staff" }], ["preview", { actor: "preview" }]]) {
      for (const path of ["/pipeline", "/admissions-pipeline"]) {
        const { context, page } = await open(path, "d1440", options);
        const world = await page.evaluate(() => ({ nextRoot: Boolean(document.querySelector('.v3-world[data-ui="next"]')), nextCards: document.querySelectorAll("[data-slot=card], [data-testid=v3-pipeline-card]").length, quiet: Boolean(document.querySelector('[data-testid="v3-pipeline-preview"]')) }));
        const withheld = label === "preview" && path === "/pipeline";
        report(`${label} ${path}: new view root and ${withheld ? "a quiet line instead of the sales board" : "kit cards"}`,
          world.nextRoot && (withheld ? world.quiet && world.nextCards === 0 : world.nextCards > 0), world);
        await context.close();
      }
    }

    // ================================================================================================= ПОСТУПЛЕНИЕ
    // 7. Страница на трёх ширинах.
    for (const key of ["d1440", "d1280", "m390"]) {
      const { context, page, errors } = await open("/admissions-pipeline", key);
      const name = `admissions ${key}`;
      await shot(page, `admissions-${key}`, { fullPage: true });
      report(`${name}: new view (data-ui=next, kit cards)`, await page.evaluate(() => Boolean(document.querySelector('.v3-world[data-ui="next"] [data-testid="v3-admissions-pipeline"] [data-slot="card"]'))), null);
      report(`${name}: hydrated without recoverable errors`, (await page.evaluate(() => window.__harness.recoverable)).length === 0, await page.evaluate(() => window.__harness.recoverable));
      report(`${name}: no horizontal scroll`, await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]));
      report(`${name}: one h1`, await page.evaluate(() => [...document.querySelectorAll("h1")].filter((h) => h.getClientRects().length).map((h) => h.textContent.trim()).join("|").startsWith("Воронка поступления")), null);
      const small = await smallTargets(page, "[data-testid=v3-admissions-pipeline]");
      report(`${name}: targets >= 44px`, small.length === 0, small);
      const cardBoxes = await page.evaluate(() => [...document.querySelectorAll('[data-testid="v3-admissions-pipeline-card"]')].filter((c) => c.getClientRects().length).map((c) => Math.round(c.getBoundingClientRect().height)));
      report(`${name}: cards are >= 44px tall`, cardBoxes.length > 0 && cardBoxes.every((h) => h >= 44), cardBoxes);
      const axe = await axeOf(page, "[data-testid=v3-admissions-pipeline]");
      report(`${name}: axe`, axe.length === 0, axe);
      const red = await page.evaluate(() => [...document.querySelectorAll("[data-testid=v3-admissions-pipeline] a, [data-testid=v3-admissions-pipeline] button")].filter((e) => getComputedStyle(e).backgroundColor === "rgb(215, 2, 23)" && e.getBoundingClientRect().width > 0).map((e) => e.textContent.trim()));
      report(`${name}: one red button`, red.length === 1, red);
      const columns = await page.evaluate(() => {
        const list = [...document.querySelectorAll('[data-testid="v3-admissions-pipeline-column"]')].filter((c) => c.getClientRects().length);
        return { visible: list.length, rows: new Set(list.map((c) => Math.round(c.getBoundingClientRect().top))).size, widths: list.map((c) => Math.round(c.getBoundingClientRect().width)),
          select: Boolean([...document.querySelectorAll("select")].find((e) => e.getClientRects().length && e.closest("label")?.textContent.startsWith("Этап"))) };
      });
      report(`${name}: ${key === "m390" ? "one stage and the «Этап» select" : `${DEFAULT_STEPS.length} stage columns in one row, 208 px or wider, no select`}`,
        key === "m390" ? columns.visible === 1 && columns.select
          : columns.visible === DEFAULT_STEPS.length && columns.rows === 1 && columns.widths.every((width) => width >= 208) && !columns.select, columns);
      if (key !== "m390") {
        // Колонок больше, чем влезает: доска листается вбок, и стрелки из карточки доводят до последней.
        await page.locator('[data-testid="v3-admissions-pipeline-card"] a').filter({ visible: true }).first().focus();
        for (let step = 0; step < 80; step += 1) await page.keyboard.press("ArrowRight");
        const reached = await page.waitForFunction(() => {
          const field = document.querySelector('[data-testid="v3-admissions-pipeline-board"] [role="group"]');
          const last = [...field.querySelectorAll('[data-testid="v3-admissions-pipeline-column"]')].at(-1);
          return field.scrollLeft > 0 && last.getBoundingClientRect().right <= field.getBoundingClientRect().right + 1;
        }, null, { timeout: 3_000 }).then(() => true).catch(() => false);
        report(`${name}: the board scrolls sideways to the last stage from the keyboard`, reached, null);
      }
      report(`${name}: console clean`, errors.length === 0, errors);
      await context.close();
    }

    // 7a. «Успешно завершённые» — последняя колонка у каждой страны и «Европы» (27.12.2026): в одном ряду с этапами, до неё можно долистать.
    for (const country of ["CN", "CZ", "EUROPE"]) {
      const { context, page, errors } = await open(`/admissions-pipeline?country=${country}`, "d1440");
      const last = await page.evaluate(() => {
        const field = document.querySelector('[data-testid="v3-admissions-pipeline-board"] [role="group"]');
        const columns = [...field.querySelectorAll(":scope > section")];
        field.scrollLeft = field.scrollWidth;
        const box = columns.at(-1).getBoundingClientRect();
        return { last: columns.at(-1).dataset.testid, rows: new Set(columns.map((column) => Math.round(column.getBoundingClientRect().top))).size,
          inView: box.right <= field.getBoundingClientRect().right + 1, width: Math.round(box.width),
          cards: [...columns.at(-1).querySelectorAll('[data-testid="v3-admissions-completed-card"]')].map((card) => Math.round(card.getBoundingClientRect().height)) };
      });
      await shot(page, `admissions-completed-${country}-d1440`);
      report(`admissions ${country}: the completed column is the last one, in the same row and reachable`, last.last === "v3-admissions-completed-column" && last.rows === 1
        && last.inView && last.width >= 208 && last.cards.length > 0 && last.cards.every((height) => height >= 44), last);
      const axe = await axeOf(page, "[data-testid=v3-admissions-pipeline]");
      // Подсказка Next.js о логотипе (LCP) на почти пустой доске — не ошибка экрана.
      const faults = errors.filter((message) => !message.includes("Largest Contentful Paint"));
      report(`admissions ${country}: axe and console clean`, axe.length === 0 && faults.length === 0, { axe, faults });
      await context.close();
    }

    // 8a. Китайское дело на доске «Все страны»: шага «Подбор вузов» у Китая нет — карточка остаётся, сервер не зовётся, причина строкой.
    {
      const { context, page, errors } = await open("/admissions-pipeline", "d1440");
      const from = await page.locator(`[data-testid="v3-admissions-pipeline-card"][data-student-case-id="${caseOf(1)}"]`).boundingBox();
      const to = await page.locator('[data-testid="v3-admissions-pipeline-column"][data-stage="shortlist"]').boundingBox();
      await page.mouse.move(from.x + 40, from.y + 20);
      await page.mouse.down();
      await page.mouse.move(from.x + 60, from.y + 40, { steps: 4 });
      await page.mouse.move(to.x + to.width / 2, to.y + 140, { steps: 14 });
      await page.mouse.up();
      const reason = page.locator('[data-testid="v3-admissions-pipeline-board"] [role="alert"]');
      await reason.waitFor({ timeout: 4_000 }).catch(() => null);
      const after = await page.evaluate((id) => ({ calls: globalThis.__boardsFixture.pipelineCalls.length,
        stage: document.querySelector(`[data-student-case-id="${id}"]`)?.closest('[data-testid="v3-admissions-pipeline-column"]')?.getAttribute("data-stage") ?? null }), caseOf(1));
      const said = (await reason.count()) ? await reason.textContent() : "";
      report("admissions drag: a case cannot be dropped on a step its country does not have — it stays, no server action, the step is named",
        after.stage === "new" && after.calls === 0 && said.includes(DEFAULT_STEPS.find((step) => step.key === "shortlist").label), { after, said });
      report("admissions drag refused: console clean", errors.length === 0, errors);
      await context.close();
    }

    // 8. Перетаскивание (мышь, `@dnd-kit/core`) → перемещение → «Отменить» строкой в верхнем слое → итог отмены.
    {
      const { context, page, errors } = await open("/admissions-pipeline", "d1440");
      const cardOf = (n) => page.locator(`[data-testid="v3-admissions-pipeline-card"][data-student-case-id="${caseOf(n)}"]`);
      const stageOf = (n) => page.evaluate((id) => document.querySelector(`[data-student-case-id="${id}"]`)?.closest('[data-testid="v3-admissions-pipeline-column"]')?.getAttribute("data-stage") ?? null, caseOf(n));
      const calls = () => page.evaluate(() => globalThis.__boardsFixture.pipelineCalls.length);
      const column = page.locator('[data-testid="v3-admissions-pipeline-column"][data-stage="shortlist"]');
      const from = await cardOf(2).boundingBox();
      const to = await column.boundingBox();
      await page.mouse.move(from.x + 40, from.y + 20);
      await page.mouse.down();
      await page.mouse.move(from.x + 60, from.y + 40, { steps: 4 });
      await page.mouse.move(to.x + to.width / 2, to.y + 140, { steps: 14 });
      const during = await page.evaluate(() => ({ overlay: Boolean(document.querySelector('[data-testid="v3-admissions-pipeline-card"][style*="opacity"], [data-testid="v3-admissions-pipeline-card"].opacity-40')), dashed: getComputedStyle(document.querySelector('[data-testid="v3-admissions-pipeline-column"][data-stage="shortlist"]')).outlineStyle }));
      await shot(page, "admissions-drag-d1440");
      await page.mouse.up();
      await page.waitForFunction((id) => document.querySelector(`[data-student-case-id="${id}"]`)?.closest('[data-testid="v3-admissions-pipeline-column"]')?.getAttribute("data-stage") === "shortlist", caseOf(2), { timeout: 10_000 });
      report("admissions drag: dropping on a column highlights it while over and moves the case with the same server action", during.dashed === "dashed" && await calls() === 1, { during, stage: await stageOf(2), calls: await page.evaluate(() => globalThis.__boardsFixture.pipelineCalls) });
      const toast = page.locator('[data-testid="v3-undo-toasts"]');
      await toast.waitFor();
      report("admissions drag: «Отменить» row names the move", /Дело «Тимур Образцов» перемещено/u.test(await toast.textContent()), await toast.textContent());
      await shot(page, "admissions-undo-d1440");
      await toast.getByRole("button", { name: /Отменить/u }).click();
      await page.waitForFunction((id) => document.querySelector(`[data-student-case-id="${id}"]`)?.closest('[data-testid="v3-admissions-pipeline-column"]')?.getAttribute("data-stage") === "new", caseOf(2), { timeout: 10_000 });
      report("admissions drag: «Отменить» returns the case and says so", /Перемещение отменено/u.test(await page.locator('[data-testid="v3-admissions-pipeline-board"]').textContent()), null);
      // Нажатие по имени не начинает перетаскивание: ссылка ведёт в дело.
      const href = await cardOf(2).locator("a").first().getAttribute("href");
      // 06.11.2026: дело открывается на вкладке своего этапа и помнит доску (`returnTo`), а не всегда на «Вузах».
      const stage = await stageOf(2);
      const tabOfStage = stage === "documents" ? "documents" : stage === "new" || stage === "shortlist" ? "route" : "overview";
      report("admissions drag: the name link still opens the case on the stage's tab, with the way back (click is not a drag)",
        new RegExp(`^/profile\\?case=${caseOf(2)}&tab=${tabOfStage}&returnTo=%2Fadmissions-pipeline`, "u").test(href ?? ""), { href, stage });
      report("admissions drag: console clean", errors.length === 0, errors);
      await context.close();
    }

    // 8b. Нажатие на пункт меню «⋯ → Переместить в…» с лёгким сдвигом указателя (щелчок по трекпаду, 9 px при пороге 6 px) — выбор пункта, а не
    // перетаскивание дела: меню лежит внутри перетаскиваемой карточки.
    {
      const { context, page, errors } = await open("/admissions-pipeline", "d1440");
      const trigger = page.locator(`[data-student-case-id="${caseOf(2)}"] button[popovertarget]`);
      await trigger.click();
      await page.waitForSelector('[data-testid="v3-admissions-pipeline-move"]:popover-open');
      const item = page.locator('[data-testid="v3-admissions-pipeline-move"]:popover-open').getByRole("button", { name: "Документы", exact: true });
      await item.hover();
      const box = await item.boundingBox();
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + 8, box.y + box.height / 2 + 4, { steps: 3 });
      const during = await page.evaluate(() => ({ dimmed: document.querySelectorAll('[data-testid="v3-admissions-pipeline-card"].opacity-40').length,
        live: [...document.querySelectorAll('[id^="DndLiveRegion"]')].map((node) => node.textContent).join("|") }));
      await page.mouse.up();
      await page.getByTestId("v3-undo-toasts").waitFor({ timeout: 4_000 }).catch(() => null);
      const after = await page.evaluate((id) => ({ calls: globalThis.__boardsFixture.pipelineCalls.map((call) => call.stage ?? null), open: Boolean(document.querySelector('[data-testid="v3-admissions-pipeline-move"]:popover-open')),
        stage: document.querySelector(`[data-student-case-id="${id}"]`)?.closest('[data-testid="v3-admissions-pipeline-column"]')?.getAttribute("data-stage") ?? null }), caseOf(2));
      report("admissions menu: pressing an item with 9 px of pointer travel picks the item (no drag starts, no «взято»), the case moves to the chosen stage",
        during.dimmed === 0 && !/взято/u.test(during.live) && after.calls.length === 1 && after.calls[0] === "documents" && after.stage === "documents" && !after.open, { during, after });
      report("admissions menu: console clean", errors.length === 0, errors);
      await context.close();
    }

    // 8c. Дело отпущено мимо колонок: никуда не двигается, читалке сказано «Перемещение отменено.» (а не оставлено «взято» или «Над этапом …»).
    {
      const { context, page, errors } = await open("/admissions-pipeline", "d1440");
      const from = await page.locator(`[data-testid="v3-admissions-pipeline-card"][data-student-case-id="${caseOf(1)}"]`).boundingBox();
      await page.mouse.move(from.x + 40, from.y + 20);
      await page.mouse.down();
      await page.mouse.move(from.x + 60, from.y + 40, { steps: 4 });
      await page.mouse.move(700, 16, { steps: 12 });
      const during = await page.evaluate(() => [...document.querySelectorAll('[id^="DndLiveRegion"]')].map((node) => node.textContent).join("|"));
      await page.mouse.up();
      const heard = await page.waitForFunction(() => { const text = [...document.querySelectorAll('[id^="DndLiveRegion"]')].map((node) => node.textContent).join("|"); return /Перемещение отменено\./u.test(text) ? text : false; }, null, { timeout: 3_000 })
        .then((handle) => handle.jsonValue()).catch(() => page.evaluate(() => [...document.querySelectorAll('[id^="DndLiveRegion"]')].map((node) => node.textContent).join("|")));
      const stage = await page.evaluate((id) => document.querySelector(`[data-student-case-id="${id}"]`)?.closest('[data-testid="v3-admissions-pipeline-column"]')?.getAttribute("data-stage"), caseOf(1));
      report("admissions drag: a card dropped outside every column stays put and the screen reader hears «Перемещение отменено.» (not left on «Над этапом …»)",
        !/отменено/u.test(during) && /Перемещение отменено\./u.test(heard) && stage === "new" && await page.evaluate(() => globalThis.__boardsFixture.pipelineCalls.length) === 0, { during, heard, stage });
      report("admissions drag outside: console clean", errors.length === 0, errors);
      await context.close();
    }

    // 8d. Палец. Широкий экран с касанием: удержание 250 мс и перенос на колонку двигают дело тем же серверным действием. Телефон: быстрый жест по карточке —
    // прокрутка страницы, дело не берётся (карточка не тускнеет, читалка молчит).
    {
      const { context, page, errors } = await open("/admissions-pipeline", "d1440t");
      const cdp = await context.newCDPSession(page);
      const touch = (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
      const from = await page.locator(`[data-testid="v3-admissions-pipeline-card"][data-student-case-id="${caseOf(2)}"]`).boundingBox();
      const to = await page.locator('[data-testid="v3-admissions-pipeline-column"][data-stage="shortlist"]').boundingBox();
      const sx = from.x + 40, sy = from.y + 20, ex = to.x + to.width / 2, ey = to.y + 140;
      await touch("touchStart", sx, sy);
      await page.waitForTimeout(320);
      for (let step = 1; step <= 20; step += 1) { await touch("touchMove", sx + (ex - sx) * step / 20, sy + (ey - sy) * step / 20); await page.waitForTimeout(16); }
      const lifted = await page.evaluate(() => document.querySelectorAll('[data-testid="v3-admissions-pipeline-card"].opacity-40').length);
      await touch("touchEnd");
      await page.waitForFunction((id) => document.querySelector(`[data-student-case-id="${id}"]`)?.closest('[data-testid="v3-admissions-pipeline-column"]')?.getAttribute("data-stage") === "shortlist", caseOf(2), { timeout: 4_000 }).catch(() => null);
      const calls = await page.evaluate(() => globalThis.__boardsFixture.pipelineCalls.map((call) => call.stage ?? null));
      report("admissions touch (1440, touch screen): hold 250 ms, drag onto a column, release — the case moves with the same server action", lifted === 1 && calls.length === 1 && calls[0] === "shortlist", { lifted, calls });
      report("admissions touch (1440): console clean", errors.length === 0, errors);
      await context.close();
    }
    {
      const { context, page, errors } = await open("/admissions-pipeline", "m390");
      const cdp = await context.newCDPSession(page);
      const touch = (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
      await page.evaluate(() => {
        window.__lifted = 0;
        window.__heard = [];
        new MutationObserver(() => { if (document.querySelector('[data-testid="v3-admissions-pipeline-card"].opacity-40')) window.__lifted += 1; }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["class"] });
        new MutationObserver(() => window.__heard.push([...document.querySelectorAll('[id^="DndLiveRegion"]')].map((node) => node.textContent).join("|"))).observe(document.body, { subtree: true, childList: true, characterData: true });
      });
      const card = await page.locator('[data-testid="v3-admissions-pipeline-card"]').filter({ visible: true }).first().boundingBox();
      const sx = card.x + 60, sy = card.y + card.height / 2;
      await touch("touchStart", sx, sy);
      for (let step = 1; step <= 15; step += 1) { await touch("touchMove", sx, sy - step * 6); await page.waitForTimeout(30); }
      await touch("touchEnd");
      await page.waitForTimeout(400);
      const swipe = await page.evaluate(() => ({ lifted: window.__lifted, heard: window.__heard.filter(Boolean), calls: globalThis.__boardsFixture.pipelineCalls.length }));
      report("admissions touch (390): a swipe that starts on a card is a scroll — the card is not lifted, the screen reader hears nothing, nothing moves", swipe.lifted === 0 && swipe.heard.length === 0 && swipe.calls === 0, swipe);
      report("admissions touch (390): console clean", errors.length === 0, errors);
      await context.close();
    }

    // 8e. Чип-ссылка «нужен ответ» подчёркнут (ведёт в переписку), «просрочено» рядом — такой же по виду, но не ссылка — нет.
    {
      const { context, page } = await open("/admissions-pipeline", "d1440");
      const chips = await page.evaluate((id) => [...document.querySelectorAll(`[data-student-case-id="${id}"] [data-slot="badge"]`)].map((chip) => ({ text: chip.textContent.trim(), line: getComputedStyle(chip).textDecorationLine, link: Boolean(chip.closest("a")) })), caseOf(6));
      const reply = chips.find((chip) => chip.text === "нужен ответ");
      const overdue = chips.find((chip) => chip.text === "просрочено");
      report("admissions card: the «нужен ответ» chip (a link to the chat) is underlined, the «просрочено» chip beside it is not", Boolean(reply && overdue) && reply.link && reply.line.includes("underline") && !overdue.link && overdue.line === "none", chips);
      await shot(page, "admissions-chips-d1440", { clip: { x: 0, y: 0, width: 1440, height: 500 } });
      await context.close();
    }

    // 9. Клавиатура: «⋯» → «Переместить в…» → фокус на «Отменить» → Enter → фокус на вернувшейся карточке; «Убрать из воронки» → «Вернуть».
    {
      const { context, page, errors } = await open("/admissions-pipeline", "d1440");
      const trigger = page.locator(`[data-student-case-id="${caseOf(2)}"] button[popovertarget]`);
      await trigger.focus();
      await page.keyboard.press("Enter");
      await page.waitForSelector('[data-testid="v3-admissions-pipeline-move"]:popover-open');
      await page.keyboard.press("Tab");
      const first = await page.evaluate(() => document.activeElement.textContent.trim());
      await page.keyboard.press("Enter");
      await page.getByTestId("v3-undo-toasts").waitFor();
      const undoFocus = await page.evaluate(() => ({ inToast: Boolean(document.activeElement?.closest('[data-testid="v3-undo-toasts"]')), label: document.activeElement?.textContent?.trim() }));
      report("admissions keyboard: ⋯ → first stage moves the case and focus lands on «Отменить»", undoFocus.inToast && /Отменить/u.test(undoFocus.label) && await page.evaluate(() => globalThis.__boardsFixture.pipelineCalls.length) === 1, { first, undoFocus });
      await page.keyboard.press("Enter");
      await page.waitForFunction((id) => document.querySelector(`[data-student-case-id="${id}"]`)?.closest('[data-testid="v3-admissions-pipeline-column"]')?.getAttribute("data-stage") === "new", caseOf(2));
      await page.waitForFunction((id) => document.activeElement?.closest(`[data-student-case-id="${id}"]`), caseOf(2), { timeout: 5_000 });
      report("admissions keyboard: undo puts the case back and focus on its card", true, null);
      // Убрать из воронки: подтверждение внутри меню, итог строкой, «Вернуть в воронку».
      const trigger3 = page.locator(`[data-student-case-id="${caseOf(3)}"] button[popovertarget]`);
      await trigger3.click();
      await page.waitForSelector('[data-testid="v3-admissions-pipeline-move"]:popover-open');
      await page.getByRole("button", { name: "Убрать из воронки" }).click();
      await shot(page, "admissions-menu-remove-d1440");
      await page.locator('[data-testid="v3-admissions-pipeline-move"]:popover-open').getByRole("button", { name: "Убрать", exact: true }).click();
      await page.waitForFunction((id) => !document.querySelector(`[data-student-case-id="${id}"]`), caseOf(3));
      const removed = page.getByRole("button", { name: "Вернуть в воронку" });
      await removed.waitFor();
      report("admissions remove: case leaves the board, notice with «Вернуть в воронку»", /убрано из воронки/u.test(await page.locator('[data-testid="v3-admissions-pipeline-board"]').textContent()), null);
      await removed.click();
      await page.locator(`[data-student-case-id="${caseOf(3)}"]`).waitFor();
      report("admissions remove: «Вернуть в воронку» puts the card back", /снова в воронке/u.test(await page.locator('[data-testid="v3-admissions-pipeline-board"]').textContent()), null);
      report("admissions keyboard: console clean", errors.length === 0, errors);
      await context.close();
    }

    // 10. Телефон: этап выбирается списком (адрес `?stage=`), перемещение — через «⋯», карточка уходит из видимого этапа.
    {
      const { context, page, errors } = await open("/admissions-pipeline", "m390");
      const select = page.locator("label", { hasText: /^Этап/u }).locator("select");
      const options = await select.locator("option").allTextContents();
      await select.selectOption({ label: options[2] });
      await page.waitForFunction(() => location.search.includes("stage="));
      const stage = await page.evaluate(() => ({ url: location.search, visible: [...document.querySelectorAll('[data-testid="v3-admissions-pipeline-column"]')].filter((c) => c.getClientRects().length).map((c) => c.getAttribute("data-stage")), cards: [...document.querySelectorAll('[data-testid="v3-admissions-pipeline-card"]')].filter((c) => c.getClientRects().length).length }));
      report("admissions phone: «Этап» select shows one stage and writes ?stage= to the URL", options.length === DEFAULT_STEPS.length + 1 && stage.visible.length === 1 && stage.url.includes("stage=documents") && stage.cards === 2, { options, stage });
      await shot(page, "admissions-stage-m390", { fullPage: true });
      const menu = page.locator('[data-testid="v3-admissions-pipeline-card"]').filter({ visible: true }).first().locator("button[popovertarget]");
      await menu.click();
      await page.waitForSelector('[data-testid="v3-admissions-pipeline-move"]:popover-open');
      await shot(page, "admissions-menu-m390");
      const items = page.locator('[data-testid="v3-admissions-pipeline-move"]:popover-open button');
      const sizes = await items.evaluateAll((nodes) => nodes.filter((node) => node.getClientRects().length).map((node) => Math.round(node.getBoundingClientRect().height)));
      report("admissions phone: visible menu items are >= 44px", sizes.length >= 5 && sizes.every((h) => h >= 44), sizes);
      await items.first().click();
      await page.getByTestId("v3-undo-toasts").waitFor();
      report("admissions phone: the moved card leaves the visible stage, the row names it", await page.locator('[data-testid="v3-admissions-pipeline-card"]').filter({ visible: true }).count() === 1 && /перемещено в/u.test(await page.getByTestId("v3-undo-toasts").textContent()), null);
      report("admissions phone: console clean", errors.length === 0, errors);
      await context.close();
    }
    void leadId; void caseOf; void shot; void url; void focusInfo; void cards;
  } finally {
    await browser.close();
    server.close();
  }
  if (failed) process.exit(1);
}

main().catch((error) => { console.error(error); process.exit(1); });
