"use strict";

/* eslint-disable @typescript-eslint/no-require-imports */

/**
 * Клиентская часть карточки «Оплата» (`card-tabs-next-static-render.cjs --screenshots`): настоящие `AgreementNextView`, `PaymentDesk` и
 * `PaymentTable` в Chromium без сервера Next, на синтетических данных. Серверные действия записывают, с чем их вызвали (`window.__calls`), и
 * отвечают «сохранено» или «недоступно»; `fetch` (чек к оплате) - записанная заглушка. Проверяется то, что делает сам вид: какие поля
 * и значения уходят в действия, что открывается и где стоит фокус.
 */

const { writeFileSync } = require("node:fs");
const { buildBundle, WRAP } = require("./card-tabs-client.cjs");

const ENTRY = `${WRAP}
const { CaseMoneySection } = require("@/components/staff/profile/CaseMoney");
const { AgreementNextView } = require("@/components/staff/profile/next/tabs/MoneyAgreementNext");
const data = window.__DATA;
mount(h(CaseMoneySection, { nextUi: true, panels: data.panels, contractCaseId: "case-1" }, h(AgreementNextView, data.view)));
`;

/** До загрузки страницы: действия отвечают по `window.__mode`, `fetch` только записывается. */
function installStubs() {
  window.__fetches = [];
  window.__mode = "unavailable";
  window.fetch = async (url, init) => {
    window.__fetches.push({ url: String(url), method: init && init.method });
    return new Response("{}", { status: 201 });
  };
  window.__actionResult = (_name, previous) => (window.__mode === "saved"
    ? { status: "saved", requestId: previous.requestId, resourceId: "72727272-7272-4272-8272-727272727299", message: null }
    : { status: window.__mode, requestId: previous.requestId, resourceId: null, message: null });
}

function scenarios(fx) {
  const same = fx.AGREEMENTS.same;
  const view = (over = {}) => ({ agreement: same, canWrite: true, today: fx.TODAY, pendingReceipts: [], studentReceipts: [], saleConditionsHref: null, financeStop: null, stopsPanel: false, ...over });
  // Два ещё не оплаченных платежа: у каждого своё «⋯».
  const unpaid = (n, label, amount, dueOn) => ({ id: fx.uuid("71717171", n), label, amountMinor: amount, currency: "USD", dueOn, totalPaidMinor: "0", outstandingMinor: amount });
  const open2 = { ...same, tranches: [unpaid(1, "Первый платёж", "60000", "2026-09-01"), unpaid(2, "Второй платёж — после оффера", "90000", "2026-09-20")], payments: [], paidMinor: "0", remainingMinor: "150000", trancheSumMinor: "150000" };
  // Длинная таблица: платёж, который отмечают, далеко внизу.
  const many = Array.from({ length: 14 }, (_, index) => ({ id: fx.uuid("72727272", 100 + index), obligationId: same.tranches[0].id, amountMinor: "1000", currency: "USD",
    occurredOn: `2026-08-${String(10 + index).padStart(2, "0")}`, actorDisplayName: "Айгүл Осмонова", eventType: "payment", receipts: [] }));
  // Чеки студента и из разбора документов (над таблицей и под ней), и имена файлов без мест для переноса.
  const receipt = { id: fx.uuid("81818181", 1), studentCaseId: fx.CASE_ID, studentDisplayName: "Айдана Сыдыкова", paymentObligationId: null, paymentLabel: null, amountMinor: "30000", currency: "USD", paidOn: "2026-09-22",
    originalFilename: "chek-kaspi.jpg", submittedAt: "2026-09-22T10:00:00.000Z", status: "pending", rejectReason: null, reviewedAt: null, canReview: true, dues: [] };
  const pending = [{ id: fx.uuid("82828282", 1), originalFilename: "scan-chek-iz-dokumentov.pdf", queuedAt: "2026-09-22T09:00:00.000Z" }];
  const LONG = "IMG_20260912_143312_123456789_original_scan_color_final.jpeg";
  const longNames = { ...same, payments: same.payments.map((payment, index) => ({ ...payment, receipts: [{ id: fx.uuid("73737373", 50 + index), originalFilename: LONG, uploadedAt: "2026-09-12T06:00:00.000Z" }] })) };
  const part = { ...same, tranches: [{ ...unpaid(1, "Первый платёж", "90000", "2026-09-20"), totalPaidMinor: "40000", outstandingMinor: "50000" }],
    payments: [{ ...many[0], obligationId: fx.uuid("71717171", 1), amountMinor: "40000" }], paidMinor: "40000", remainingMinor: "110000", trancheSumMinor: "90000" };
  // Договор в рублях и старый платёж с кодом `SOM`, который когда-то набрали руками.
  const oldCode = { ...open2, costCurrency: "RUB", currencyMismatch: true, tranches: [{ ...open2.tranches[0], currency: "SOM" }, open2.tranches[1]] };
  // График больше договора: 1 000 USD помещаются во второй платёж (1 200 USD), но выше стоимости договора на 100 USD.
  const overplan = { ...same, tranches: [same.tranches[0], { ...same.tranches[1], amountMinor: "120000", outstandingMinor: "120000" }], trancheSumMinor: "180000" };
  return { overplan: view({ agreement: overplan }), oldcode: view({ agreement: oldCode }), part: view({ agreement: part, costEditable: true }), same: view(), kgs: view({ costEditable: true, rates: { USD: 87.5, EUR: 100 } }), open2: view({ agreement: open2 }), long: view({ agreement: { ...same, payments: [...same.payments, ...many] } }),
    removed: view({ removals: removals(fx) }),
    receipts: view({ studentReceipts: [receipt], pendingReceipts: pending }), longnames: view({ agreement: longNames, studentReceipts: [receipt], pendingReceipts: pending }) };
}

/** Три вида удалённого и убранный возврат, который пока не вернуть. */
function removals(fx) {
  const row = (n, kind, label, amountMinor, dateOn, over = {}) => ({ id: fx.uuid("83838383", n), kind, label, amountMinor, currency: "USD", dateOn, refund: false,
    deletedAt: "2026-09-22T08:00:00.000Z", deletedBy: "Айгүл Осмонова", receiptCount: 0, canRestore: true, blockedReason: null, ...over });
  return { canWrite: true, removals: [row(1, "payment", "Первый платёж", "20000", "2026-09-12", { receiptCount: 1 }),
    row(2, "remainder", "Услуги EVO — вторая часть", "30000", "2026-09-20"),
    row(3, "unpaid_plan", "Третий платёж", "26000", null),
    row(4, "payment", "Первый платёж", "5000", "2026-09-15", { refund: true, canRestore: false, blockedReason: "payment_deleted" })] };
}

const NARROW = { w320: { viewport: { width: 320, height: 700 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true } };
const field = (call, name) => call.entries.find(([key]) => key === name)?.[1];

async function runPayment({ browser, report, css, outDir, fx, join, pathToFileURL, VIEWPORTS }) {
  await buildBundle(ENTRY, join(outDir, "card-tabs-payment.js"), fx.ROOT, join, { stubReaders: true });
  const files = {};
  for (const [name, view] of Object.entries(scenarios(fx))) {
    files[name] = join(outDir, `card-tabs-payment-${name}.html`);
    writeFileSync(files[name], `<!DOCTYPE html><html lang="ru" data-theme="light" class="h-full antialiased"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>${name} (синтетические данные)</title><style>${css}</style></head><body class="min-h-full"><div id="root"></div><script>window.__DATA = ${JSON.stringify({ panels: [], view })};</script><script src="card-tabs-payment.js"></script></body></html>`);
  }
  const open = async (name, key) => {
    const context = await browser.newContext({ ...{ ...VIEWPORTS, ...NARROW }[key], reducedMotion: "reduce" });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
    await page.addInitScript(installStubs);
    await page.goto(pathToFileURL(files[name]).href, { waitUntil: "load" });
    await page.waitForSelector("html[data-ready=true]", { state: "attached", timeout: 15_000 });
    await page.evaluate(() => document.fonts.ready);
    return { context, page, errors };
  };
  const calls = (page) => page.evaluate(() => window.__calls || []);
  const rowMenus = (page) => page.getByRole("button", { name: /^Действия со строкой/u });
  // Меню закрывается за долю секунды (выход Radix); следующее действие - когда оно ушло и страница снова принимает щелчки.
  const settled = (page) => page.waitForFunction(() => !document.querySelector("[role=menu]") && document.body.style.pointerEvents !== "none");
  // Открыть меню и дать ему встать на место: щелчок мимо в первые миллисекунды после открытия Radix не считает (человек так быстро не щёлкает).
  const showMenu = async (page, which) => { await rowMenus(page)[which]().click(); await page.getByRole("menu").waitFor(); await page.waitForTimeout(150); };
  const focused = (page) => page.evaluate(() => { const element = document.activeElement; return element ? { name: element.getAttribute("name"), label: element.getAttribute("aria-label"), value: element.value ?? null } : null; });
  const waitCalls = (page, count) => page.waitForFunction((n) => (window.__calls || []).length >= n, count, { timeout: 8000 });

  // Длинные имена файлов (чек, договор) без мест для переноса не уходят за карточку на телефонах.
  for (const key of ["m390", "w320"]) {
    const { context, page } = await open("longnames", key);
    const out = await page.evaluate(() => {
      const card = document.querySelector("[data-testid=v3-case-agreement]").getBoundingClientRect();
      return { overflow: document.documentElement.scrollWidth - window.innerWidth, outside: [...document.querySelectorAll("[data-testid=v3-case-agreement] a")].filter((link) => link.getBoundingClientRect().right > card.right + 1).map((link) => link.textContent.trim().slice(0, 30)) };
    });
    report(`payment client @${key}: long receipt file names stay inside the card`, out.overflow <= 0 && out.outside.length === 0, out);
    await context.close();
  }

  for (const key of ["d1280", "m390"]) {
    const label = `payment client @${key}`;
    // «Запланирован»: срок не подставляется - с одной суммой уходит пустой `due_on` (как на main), а не «сегодня».
    {
      const { context, page, errors } = await open("same", key);
      await page.getByTestId("v3-case-payment-add").click();
      const slot = page.getByTestId("v3-case-agreement-payment");
      await slot.getByRole("radio", { name: "Запланирован" }).click();
      await slot.locator("input[name=amount]").fill("1000");
      await page.evaluate(() => { window.__mode = "saved"; });
      await slot.getByRole("button", { name: "Сохранить", exact: true }).click();
      await waitCalls(page, 1);
      const [call] = await calls(page);
      const keys = call.entries.map(([name]) => name).sort().join(",");
      report(`${label}: «Запланирован» with only an amount posts an empty due_on`, call.action === "saveCaseTrancheAction" && field(call, "due_on") === ""
        && field(call, "amount") === "1000" && field(call, "archive") === "false" && field(call, "payment_obligation_id") === ""
        && keys === "amount,archive,currency,due_on,label,payment_obligation_id,request_id,student_case_id", call);
      // «Уже оплачен»: день оплаты - сегодня (день из `at`).
      await slot.getByRole("radio", { name: "Уже оплачен" }).click();
      await slot.locator("input[name=amount]").fill("500");
      await page.evaluate(() => { window.__mode = "saved"; });
      await slot.getByRole("button", { name: "Сохранить", exact: true }).click();
      await waitCalls(page, 2);
      const paid = (await calls(page))[1];
      report(`${label}: «Уже оплачен» still starts on today`, paid.action === "recordCasePaymentAction" && (field(paid, "at") ?? "").startsWith(`${fx.TODAY}T`), paid);
      report(`${label}: payment form has no browser errors`, errors.length === 0, errors);
      await context.close();
    }
    // «Уже оплачен»: под платежом сказано, сколько по нему осталось, - до отказа сервера за переплату.
    {
      const { context, page } = await open("same", key);
      await page.getByTestId("v3-case-payment-add").click();
      const slot = page.getByTestId("v3-case-agreement-payment");
      const remaining = async () => ((await slot.innerText()).match(/Осталось: ([^\n]+)/u)?.[1] ?? "").replace(/\s+/gu, " ").trim();
      const byDefault = await remaining();
      await slot.locator("select").selectOption({ index: 0 });
      const paidUp = await remaining();
      await page.getByRole("button", { name: "Отметить оплату" }).click();
      const fromRow = await remaining();
      report(`${label}: «Осталось: X» is shown for the chosen payment (default, fully paid, and from a row)`, byDefault === "900 USD" && paidUp === "0 USD" && fromRow === "900 USD", { byDefault, paidUp, fromRow });
      await context.close();
    }

    // Сумма больше остатка платежа: сервер её не примет, поэтому вопроса нет — уходит сразу и виден отказ.
    {
      const { context, page, errors } = await open("same", key);
      await page.getByTestId("v3-case-payment-add").click();
      const slot = page.getByTestId("v3-case-agreement-payment");
      await slot.locator("input[name=amount]").fill("100000");
      await page.evaluate(() => { window.__mode = "over_balance"; });
      await slot.getByRole("button", { name: "Сохранить", exact: true }).click();
      await waitCalls(page, 1);
      await slot.getByRole("alert").waitFor();
      const [call] = await calls(page);
      const shown = (await slot.getByRole("alert").innerText()).trim();
      const asked = await slot.getByTestId("v3-save-confirm").count();
      report(`${label}: a payment above the balance is sent at once and shows the refusal, with no question`, asked === 0 && shown === "Сумма больше остатка по платежу."
        && call.action === "recordCasePaymentAction" && field(call, "amount") === "100000" && errors.length === 0, { asked, shown, call, errors });
      await context.close();
    }

    // Оплата больше договора (проверка 30.12.2026, №14): сначала вопрос, в действие уходит только после «Да, сохранить».
    {
      const { context, page, errors } = await open("overplan", key);
      await page.getByTestId("v3-case-payment-add").click();
      const slot = page.getByTestId("v3-case-agreement-payment");
      await slot.locator("input[name=amount]").fill("1000");
      await page.evaluate(() => { window.__mode = "saved"; });
      await slot.getByRole("button", { name: "Сохранить", exact: true }).click();
      const question = slot.getByTestId("v3-save-confirm");
      const asked = (await question.innerText()).replace(/\s+/gu, " ");
      const held = (await calls(page)).length;
      await question.getByRole("button", { name: "Да, сохранить" }).click();
      await waitCalls(page, 1);
      const [call] = await calls(page);
      report(`${label}: a payment above the contract is asked about before it is sent`, /Оплата больше договора, верно\? Переплата 100 USD\./u.test(asked)
        && held === 0 && call.action === "recordCasePaymentAction" && field(call, "amount") === "1000" && errors.length === 0, { asked, held, call, errors });
      await context.close();
    }

    // Курс EVO: рядом с «Осталось» и под полем суммы - сомы, и они меняются, пока сумму печатают; отправляется прежняя сумма в валюте.
    {
      const { context, page, errors } = await open("kgs", key);
      await page.getByTestId("v3-case-payment-add").click();
      const slot = page.getByTestId("v3-case-agreement-payment");
      const hints = async () => (await slot.locator("[data-kgs-hint]").allInnerTexts()).map((text) => text.replace(/\s+/gu, " "));
      const before = await hints();
      await slot.locator("input[name=amount]").fill("400");
      const typed = await hints();
      await page.evaluate(() => document.activeElement?.blur());
      await page.screenshot({ path: join(outDir, `money-kgs-form-${key}.png`), fullPage: true });
      await page.evaluate(() => { window.__mode = "saved"; });
      await slot.getByRole("button", { name: "Сохранить", exact: true }).click();
      await waitCalls(page, 1);
      const [call] = await calls(page);
      report(`${label}: soms follow the typed amount, the posted amount and currency do not change`, before.join() === "≈ 78 750 сом"
        && typed.join() === "≈ 78 750 сом,≈ 35 000 сом" && field(call, "amount") === "400" && field(call, "currency") === "USD" && errors.length === 0, { before, typed, call, errors });
      await context.close();
    }

    // Валюта нового платежа - выбор из USD, EUR, KGS, начальная - валюта договора; чужая не подменяется, её выбирают.
    {
      const { context, page, errors } = await open("same", key);
      await page.getByTestId("v3-case-payment-add").click();
      const slot = page.getByTestId("v3-case-agreement-payment");
      await slot.getByRole("radio", { name: "Запланирован" }).click();
      const currency = slot.getByLabel("Валюта");
      const start = await currency.inputValue();
      const options = await currency.locator("option:not([disabled])").allTextContents();
      await slot.locator("input[name=amount]").fill("20000");
      await currency.selectOption("KGS");
      await page.evaluate(() => document.activeElement?.blur());
      await page.screenshot({ path: join(outDir, `money-currency-form-${key}.png`), fullPage: true });
      await page.evaluate(() => { window.__mode = "saved"; });
      await slot.getByRole("button", { name: "Сохранить", exact: true }).click();
      await waitCalls(page, 1);
      const [call] = await calls(page);
      report(`${label}: a planned payment picks its currency from USD, EUR, KGS`, start === "USD" && options.join() === "USD,EUR,KGS"
        && field(call, "currency") === "KGS" && field(call, "amount") === "20000" && errors.length === 0, { start, options, call, errors });
      await context.close();
    }
    {
      const { context, page } = await open("oldcode", key);
      await page.getByTestId("v3-case-payment-add").click();
      const slot = page.getByTestId("v3-case-agreement-payment");
      await slot.getByRole("radio", { name: "Запланирован" }).click();
      const start = await slot.getByLabel("Валюта").inputValue();
      await slot.locator("input[name=amount]").fill("100");
      await slot.getByRole("button", { name: "Сохранить", exact: true }).click();
      await page.waitForTimeout(200);
      const blocked = (await calls(page)).length;
      report(`${label}: a contract in another currency leaves the choice to the person and does not post without it`, start === "" && blocked === 0, { start, blocked });
      await slot.getByRole("button", { name: "Отмена" }).click();
      // Правка названия старой записи не меняет её код.
      await showMenu(page, "first");
      await page.getByRole("menuitem", { name: /^Изменить/u }).click();
      const row = page.locator("[data-testid=v3-case-agreement-tranches] li", { has: page.locator("form") });
      const options = await row.getByLabel("Валюта").locator("option:not([disabled])").allTextContents();
      await row.locator("input[name=label]").fill("Первый платёж, уточнён");
      await page.evaluate(() => { window.__mode = "saved"; });
      await row.getByRole("button", { name: "Сохранить", exact: true }).click();
      await waitCalls(page, 1);
      const [call] = await calls(page);
      report(`${label}: editing an old SOM payment keeps its code`, options.join() === "USD,EUR,KGS,SOM" && field(call, "currency") === "SOM", { options, call });
      await context.close();
    }

    // Частично оплаченный платёж: «Удалить» называет остаток и оплаченное и отправляет остаток, который человек видел.
    {
      const { context, page, errors } = await open("part", key);
      await showMenu(page, "last");
      await page.getByRole("menuitem", { name: "Удалить" }).click();
      await settled(page);
      const asked = (await page.getByText(/Убрать остаток/u).innerText()).replace(/\s+/gu, " ");
      await page.screenshot({ path: join(outDir, `money-remainder-${key}.png`), fullPage: true });
      await page.getByRole("button", { name: "Удалить", exact: true }).click();
      await waitCalls(page, 1);
      const [call] = await calls(page);
      report(`${label}: the remainder is confirmed with amounts and sent as seen`, asked === "Убрать остаток 500 USD? Оплаченные 400 USD останутся."
        && call.action === "deleteCasePaymentRowAction" && field(call, "row_kind") === "remainder" && field(call, "expected_amount_minor") === "50000" && errors.length === 0, { asked, call, errors });
      await context.close();
    }
    // «Изменить» у стоимости открывает «Данные студента» с фокусом на сумме; отправляется только стоимость.
    {
      const { context, page, errors } = await open("part", key);
      await page.evaluate((caseId) => {
        window.__actionResult = (name) => {
          if (name === "readPersonContactAction") return { status: "ready", contact: { name: "Студент Тестовый", phone: "+996555000111", email: null, direction: null, hasContact: true, otherPhone: false, otherEmail: false } };
          if (name === "readCaseServiceCostAction") return { status: "ready", cost: { studentCaseId: caseId, available: true, costMinor: "150000", currency: "USD", revision: "1", paid: { USD: "40000" } } };
          return { status: "currency_locked" };
        };
      }, fx.CASE_ID);
      await page.getByTestId("v3-case-cost-edit").click();
      const dialog = page.getByTestId("v3-person-edit-dialog");
      await dialog.getByTestId("v3-case-cost-fields").waitFor();
      const start = await focused(page);
      const currencies = await dialog.locator("select[name=cost_currency] option").allTextContents();
      await page.screenshot({ path: join(outDir, `money-cost-dialog-${key}.png`) });
      await dialog.locator("input[name=cost]").fill("399");
      await dialog.getByRole("button", { name: "Сохранить" }).click();
      const below = await dialog.getByRole("alert").innerText();
      await dialog.locator("input[name=cost]").fill("1800");
      await dialog.getByRole("button", { name: "Сохранить" }).click();
      await page.waitForFunction(() => window.__calls.some((entry) => entry.action === "saveCaseServiceCostAction"));
      await dialog.getByText("Валюту нельзя изменить после оплаты.").waitFor();
      const sent = (await calls(page)).filter((entry) => !entry.action.startsWith("read"));
      report(`${label}: the cost dialog focuses the amount, locks the paid currency and sends only the cost`, start.name === "cost" && start.value === "1500"
        && currencies.join() === "USD" && below === "Стоимость меньше уже оплаченного." && sent.length === 1 && field(sent[0], "cost_minor") === "180000"
        && field(sent[0], "expected_revision") === "1" && errors.length === 0, { start, currencies, below, sent, errors });
      await context.close();
    }

    // Меню строки («⋯», Radix): Esc и щелчок мимо закрывают, открыто одно меню; фокус после Esc - на «⋯».
    {
      const { context, page, errors } = await open("open2", key);
      const menus = () => page.getByRole("menu").count();
      await showMenu(page, "first");
      const opened = await menus();
      await page.keyboard.press("Escape");
      await settled(page);
      const afterEsc = await menus();
      const back = await focused(page);
      await showMenu(page, "first");
      await page.mouse.click(2, 2);
      await settled(page);
      const afterOutside = await menus();
      await showMenu(page, "first");
      // Пока меню открыто, остальное скрыто от читалки (aria-hidden): место другой «⋯» берём по CSS, а не по роли.
      const box = await page.locator("button[aria-label^='Действия со строкой']").last().boundingBox();
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await settled(page);
      const stacked = await menus();
      report(`${label}: row «⋯» menu closes on Esc (focus back on «⋯») and on an outside click; never two open`, opened === 1 && afterEsc === 0 && /^Действия со строкой/u.test(back?.label ?? "") && afterOutside === 0 && stacked <= 1,
        { opened, afterEsc, back, afterOutside, stacked });
      report(`${label}: row menu has no browser errors`, errors.length === 0, errors);
      await context.close();
    }
    // «Отметить оплаченным» с клавиатуры: форма открыта, поле суммы в фокусе (с остатком по платежу).
    {
      const { context, page } = await open("open2", key);
      await rowMenus(page).first().focus();
      await page.keyboard.press("Enter");
      await page.getByRole("menuitem", { name: "Отметить оплаченным" }).waitFor();
      await page.keyboard.press("Enter");
      await page.getByTestId("v3-case-agreement-payment").locator("form").waitFor();
      const field = await focused(page);
      report(`${label}: «Отметить оплаченным» by keyboard opens the form with the focus in the amount (outstanding prefilled)`, field?.name === "amount" && field.value === "600", field);
      await context.close();
    }
    // Далеко внизу длинной таблицы: форма, которая открылась после «Отметить оплаченным», на экране и в ней фокус.
    {
      const { context, page } = await open("long", key);
      // Последняя «⋯» - у ещё не оплаченного платежа в самом низу таблицы (первые - у оплат закрытого платежа).
      await rowMenus(page).last().scrollIntoViewIfNeeded();
      await rowMenus(page).last().click();
      await page.getByRole("menuitem", { name: "Отметить оплаченным" }).click();
      const slot = page.getByTestId("v3-case-agreement-payment");
      await slot.locator("form").waitFor();
      await page.waitForTimeout(150);
      const where = await page.evaluate(() => {
        const input = document.querySelector("[data-testid=v3-case-agreement-payment] input[name=amount]");
        const rect = input.getBoundingClientRect();
        return { top: Math.round(rect.top), bottom: Math.round(rect.bottom), viewport: window.innerHeight, focused: document.activeElement === input, scrollY: Math.round(window.scrollY) };
      });
      report(`${label}: after «Отметить оплаченным» in a long table the amount field is on screen and focused`, where.focused && where.top >= 0 && where.bottom <= where.viewport, where);
      await context.close();
    }
    // Таблица не липнет к блоку над ней (договор, чеки на проверке, стоп), пустое место формы зазора не добавляет.
    {
      const { context, page } = await open("receipts", key);
      const gap = await page.evaluate(() => {
        const table = document.querySelector("[data-testid=v3-case-agreement-tranches]");
        let above = table.previousElementSibling;
        while (above && getComputedStyle(above).display === "none") above = above.previousElementSibling;
        const slot = document.querySelector("[data-testid=v3-case-agreement-payment]");
        return { gap: Math.round(table.getBoundingClientRect().top - above.getBoundingClientRect().bottom), above: above.id || above.getAttribute("data-testid") || above.tagName, slotDisplay: getComputedStyle(slot).display };
      });
      report(`${label}: the payment table is clear of the block above it (gap 12 px, the empty form slot adds none)`, gap.gap >= 10 && gap.gap <= 14 && gap.slotDisplay === "none", gap);
      await context.close();
    }
    // Полностью оплаченный платёж: «⋯» у его оплаты, в нём одно «Изменить название и срок»; сумма и валюта закрыты, сохранение идёт по этому платежу.
    {
      const { context, page } = await open("same", key);
      // Первая оплата закрытого платежа называется его именем; у остальных оплат своё имя («…, оплата 200 USD 12.09»).
      const closedMenu = page.getByRole("button", { name: "Действия со строкой: Первый платёж", exact: true });
      const count = await closedMenu.count();
      await closedMenu.click();
      const items = await page.getByRole("menuitem").allTextContents();
      await page.getByRole("menuitem", { name: "Изменить название и срок" }).click();
      const row = page.locator("[data-testid=v3-case-agreement-tranches] li", { has: page.locator("form") });
      await row.locator("form").waitFor();
      const editor = await row.evaluate((li) => ({ readOnly: [...li.querySelectorAll("input[name=amount], input[name=currency]")].map((input) => `${input.name}:${input.readOnly}`), archive: li.querySelectorAll("input[type=checkbox]").length, label: li.querySelector("input[name=label]").value }));
      const focus = await focused(page);
      await page.evaluate(() => { window.__mode = "saved"; });
      await row.getByRole("button", { name: "Сохранить", exact: true }).click();
      await waitCalls(page, 1);
      const [call] = await calls(page);
      const paidTranche = fx.AGREEMENTS.same.tranches[0];
      report(`${label}: a fully paid payment keeps «Изменить название и срок» in the «⋯» of its payment row`,
        count === 1 && JSON.stringify(items) === JSON.stringify(["Изменить название и срок", "Удалить"]) && editor.readOnly.join() === "amount:true,currency:true" && editor.archive === 0 && focus?.name === "label"
        && call.action === "saveCaseTrancheAction" && field(call, "payment_obligation_id") === paidTranche.id && field(call, "archive") === "false" && field(call, "amount") === "600", { count, items, editor, focus, call });
      await context.close();
    }
    // «Удалить»: оплата и платёж графика - подтверждение на месте с суммой, повтор с тем же номером запроса, слова об итоге.
    {
      const { context, page, errors } = await open("same", key);
      await rowMenus(page).first().click();
      await page.getByRole("menuitem", { name: "Удалить" }).click();
      const confirm = page.getByTestId("v3-case-payment-remove");
      const asked = (await confirm.innerText()).replace(/\s+/gu, " ");
      const cancelFocused = await confirm.getByRole("button", { name: "Отмена" }).evaluate((element) => element === document.activeElement);
      await confirm.getByRole("button", { name: "Отмена" }).click();
      const back = await focused(page);
      report(`${label}: «Удалить» asks in place with the amount; «Отмена» returns the focus to «⋯»`, /Убрать оплату 400 USD\? Платёж снова станет «Ожидается», долг вырастет\. Вернуть можно в «Удалённых»\./u.test(asked)
        && cancelFocused && /^Действия со строкой/u.test(back?.label ?? "") && (await calls(page)).length === 0, { asked, cancelFocused, back });
      await rowMenus(page).last().click();
      await page.getByRole("menuitem", { name: "Удалить" }).click();
      await confirm.getByRole("button", { name: "Удалить" }).click();
      await waitCalls(page, 1);
      await confirm.getByRole("alert").waitFor();
      await confirm.getByRole("button", { name: "Удалить" }).click();
      await waitCalls(page, 2);
      await page.evaluate(() => { window.__mode = "saved"; });
      await confirm.getByRole("button", { name: "Удалить" }).click();
      await waitCalls(page, 3);
      await confirm.waitFor({ state: "detached" });
      const sent = await calls(page);
      const notice = await page.getByTestId("v3-case-payment-notice").evaluate((element) => ({ text: element.textContent.replace(/\s+/gu, " "), focused: element === document.activeElement }));
      report(`${label}: an unknown result keeps the confirmation and retries with the same request id; only «saved» says what happened`,
        sent.every((call) => call.action === "deleteCasePaymentRowAction" && field(call, "row_kind") === "unpaid_plan" && field(call, "expected_amount_minor") === "90000")
        && new Set(sent.map((call) => field(call, "request_id"))).size === 1 && notice.text === "Платёж 900 USD убран из графика." && notice.focused, { sent, notice });
      report(`${label}: removal has no browser errors`, errors.length === 0, errors);
      await context.close();
    }
    // «Удалённые»: пункт «⋯» карточки, панель, «Вернуть», Esc возвращает фокус на «⋯».
    {
      const { context, page, errors } = await open("removed", key);
      await page.getByTestId("v3-case-money-more").click();
      await page.getByTestId("v3-case-money-removed-open").click();
      const sheet = page.getByRole("dialog", { name: "Удалённые" });
      await sheet.waitFor();
      const restore = sheet.getByRole("button", { name: /^Вернуть/u });
      const buttons = await restore.count();
      await page.evaluate(() => { window.__mode = "saved"; });
      await restore.first().click();
      await waitCalls(page, 1);
      const [call] = await calls(page);
      await sheet.getByRole("status").filter({ hasText: "возвращ" }).waitFor();
      await page.keyboard.press("Escape");
      await sheet.waitFor({ state: "detached" });
      await page.waitForTimeout(80);
      const back = await page.evaluate(() => document.activeElement?.getAttribute("data-testid"));
      report(`${label}: «Удалённые» restores from the sheet; Esc returns the focus to «⋯»`, buttons === 3 && call.action === "restoreCasePaymentRowAction"
        && call.entries.map(([name]) => name).sort().join() === "removal_id,request_id,student_case_id" && back === "v3-case-money-more" && errors.length === 0, { buttons, call, back, errors });
      await context.close();
    }
    // «Изменить» из меню: правка открывается в строке, фокус - в её первом поле.
    {
      const { context, page } = await open("open2", key);
      await rowMenus(page).last().click();
      await page.getByRole("menuitem", { name: "Изменить", exact: true }).click();
      const row = page.locator("[data-testid=v3-case-agreement-tranches] li").last();
      await row.locator("form").waitFor();
      const field = await focused(page);
      report(`${label}: «Изменить» from the menu opens the editor in the row and focuses its first field`, field?.name === "label" && (await row.getByRole("button", { name: "Отмена" }).count()) === 1, field);
      await context.close();
    }
  }
}

module.exports = { runPayment, installStubs, ENTRY, removals };
