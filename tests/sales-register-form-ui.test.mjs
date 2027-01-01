// «Добавить продажу»: настоящая форма отчёта в Chromium с подменёнными серверными действиями и загрузкой файла.
// Проверяется поведение: страна договора подставляется из карточки лида или анкеты и ведёт за собой куратора страны, выбор
// руками не перетирается; без страны не сохранить; файл чека и набранные родители живут только с тем лидом, при котором их
// ввели; пока чек загружается, «Готово» нет; неудачная загрузка видна; с уже закрытой формы на отчёт не уводит. Правка записи
// и плана: своё сохранение не показывается чужим изменением. Данные выдуманные.
//
//   node --conditions=react-server --experimental-strip-types --test tests/sales-register-form-ui.test.mjs
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));

const ENTRY = `
import { createRoot } from "react-dom/client";
import { SalesRegisterForm, SalesTargetForm } from "./src/components/staff/SalesRegisterForms.tsx";
const view = createRoot(document.getElementById("root"));
window.__unmount = () => view.unmount();
const props = { reportMonth: "2026-12-01", ownerOptions: [], canChooseOwner: false, ownMembershipId: "synthetic-manager",
  ownLabel: "Тестовый менеджер", requestId: "request-1", archiveRequestId: "request-2", backHref: "/finance?tab=sales", readUnavailable: false };
// Как сервер страницы после сохранения: та же форма получает новую запись (или план).
window.__renderRecord = (record) => view.render(<SalesRegisterForm {...props} record={record} recordId={record.id} />);
window.__renderTarget = (target) => view.render(<SalesTargetForm reportMonth="2026-12-01" target={target} requestId="request-3" readUnavailable={false} />);
if (window.__record) window.__renderRecord(window.__record);
else if (window.__target) window.__renderTarget(window.__target);
else view.render(<SalesRegisterForm {...props} record={null} recordId={null}
  intakeOptions={{ leads: [], curators: [{ id: "curator-1", label: "Тестовый куратор" }, { id: "curator-cn", label: "Куратор Китая" },
    { id: "curator-my", label: "Куратор Малайзии" }], countryCurators: { CN: "curator-cn", MY: "curator-my" } }} />);
document.documentElement.dataset.ready = "true";`;

const ACTIONS_STUB = `export async function saveSalesRegisterAction(previous, form) {
  const fields = Object.fromEntries([...form.entries()].filter(([key]) => !key.startsWith("$")));
  window.__sent.push(fields);
  return { status: "saved", requestId: previous.requestId, recordId: fields.record_id || "record-1", leadId: fields.lead_id ?? null, reportMonth: "2026-12-01" };
}
// Страна в карточке лида (wishes) и в его анкете: у «a» выигрывает карточка, у «b» в карточке две страны — берётся анкета,
// у «c» не из чего подставить.
const LEADS = { a: ["MY", "Китай"], b: ["MY", "Китай, Малайзия"], c: [null, ""] };
export async function searchSalesRegisterStudentsAction() {
  return { status: "ready", leads: Object.entries(LEADS).map(([key, [applicationCountry]]) => ({ id: "lead-" + key,
    label: "Студент " + key.toUpperCase(), phone: "", ownerId: "synthetic-manager", applicationCountry })) };
}
export async function readSalesReportConditionsPreviewAction(leadId) {
  if (window.__hold) await window.__hold;
  return { status: "ready", reportMonth: "2026-12-01", conditions: { leadId, serviceLabel: "", signingDate: "2026-12-01",
    serviceCostMinor: 100000, serviceCostCurrency: "USD", paidMinor: 20000, paidCurrency: "USD", paymentNote: "",
    wishesCountries: LEADS[leadId.slice(5)][1] } };
}
export async function saveSalesTargetAction(previous, form) {
  window.__sent.push(Object.fromEntries([...form.entries()].filter(([key]) => !key.startsWith("$"))));
  return { status: "saved", requestId: previous.requestId, recordId: "target-1", leadId: null };
}
export async function importSalesRegisterAction() {}
export async function removeSalesReceiptAction() {}`;
const NAVIGATION_STUB = `export function useRouter() { return { push: (href) => window.__pushed.push(href), refresh() {} }; }`;
const LINK_STUB = `import { createElement } from "react";
export default function Link({ prefetch, ...props }) { return createElement("a", props); }`;

const browserRequired = process.env.EVO_REQUIRE_BROWSER === "1";
let kitPromise;
const cleanups = [];
after(async () => { for (const cleanup of cleanups.reverse()) await cleanup(); });

function browserKit() {
  kitPromise ??= (async () => {
    let chromium;
    try { ({ chromium } = createRequire(root("package.json"))("playwright")); } catch (error) { if (browserRequired) throw error; return { skip: "playwright не установлен" }; }
    const dir = mkdtempSync(join(tmpdir(), "sales-register-form-"));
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
          name: "sales-register-form-test",
          setup(b) {
            b.onResolve({ filter: /^server-only$/ }, () => ({ path: "server-only", namespace: "empty" }));
            b.onLoad({ filter: /.*/, namespace: "empty" }, () => ({ contents: "", loader: "js" }));
            b.onResolve({ filter: /^next\/link$/ }, () => ({ path: "next-link", namespace: "link" }));
            b.onLoad({ filter: /.*/, namespace: "link" }, () => ({ contents: LINK_STUB, resolveDir: root(""), loader: "js" }));
            b.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: "next-navigation", namespace: "navigation" }));
            b.onLoad({ filter: /.*/, namespace: "navigation" }, () => ({ contents: NAVIGATION_STUB, loader: "js" }));
            b.onLoad({ filter: /platform-sales-register-actions\.ts$/ }, () => ({ contents: ACTIONS_STUB, loader: "js" }));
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

/** The form with a held upload route: `release(status)` lets the receipt upload finish. */
async function open(t, setup = {}) {
  const kit = await browserKit();
  if (kit.skip) { t.skip(kit.skip); return null; }
  const page = await kit.browser.newPage();
  cleanups.push(() => page.close());
  const uploads = [];
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  await page.route("http://localhost:4173/", (route) => route.fulfill({ contentType: "text/html", body: '<!doctype html><div id="root"></div>' }));
  await page.route("**/api/v3/sales-register-receipts/**", async (route) => {
    uploads.push(route.request().url());
    await route.fulfill({ status: await gate, contentType: "application/json", body: "{}" });
  });
  await page.goto("http://localhost:4173/");
  await page.evaluate((state) => { window.__sent = []; window.__pushed = []; Object.assign(window, state); }, setup);
  await page.addScriptTag({ content: kit.script });
  await page.waitForSelector("html[data-ready=true] form");

  const file = page.getByLabel("Файл чека");
  const parents = page.getByLabel("ФИО родителей");
  const country = page.getByLabel("Страна");
  const curator = page.getByLabel("Куратор");
  const saveButton = page.getByRole("button", { name: "Сохранить" });
  return {
    page, file, parents, country, curator, saveButton, uploads, release,
    /** Выбранные сейчас страна и куратор. */
    chosen: async () => [await country.inputValue(), await curator.inputValue()],
    async search() {
      await page.getByLabel("Имя или телефон").fill("Студент");
      await page.getByRole("button", { name: "Найти" }).click();
      await page.getByLabel("Выберите лида").waitFor();
    },
    async choose(key) {
      await page.getByLabel("Выберите лида").selectOption(`lead-${key}`);
      await page.getByTestId("v3-sales-conditions-preview").waitFor();
    },
    attach: () => file.setInputFiles({ name: "check.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1") }),
    async save() {
      await page.getByLabel("Куратор").selectOption("curator-1");
      await page.getByRole("button", { name: "Сохранить" }).click();
      await page.waitForFunction(() => window.__sent.length === 1);
    },
    sent: () => page.evaluate(() => window.__sent[0]),
    pushed: () => page.evaluate(() => window.__pushed),
    chosenFiles: () => file.evaluate((input) => input.files.length),
    done: page.getByRole("link", { name: /Готово/ }),
  };
}

test("another student gets neither the file nor the parents typed for the first one", async (t) => {
  const view = await open(t);
  if (!view) return;
  await view.search();
  await view.choose("a");
  await view.attach();
  await view.parents.fill("Родитель А");
  await view.choose("b");
  assert.deepEqual([await view.chosenFiles(), await view.parents.inputValue()], [0, ""]);
  await view.save();
  const sent = await view.sent();
  assert.deepEqual([sent.lead_id, sent.parent_name], ["lead-b", ""]);
  await view.page.waitForFunction(() => window.__pushed.length === 1);
  assert.deepEqual(view.uploads, [], "nothing is uploaded into the other student's sale");
});

test("typing a new search also forgets the file chosen for the student picked before", async (t) => {
  const view = await open(t);
  if (!view) return;
  await view.search();
  await view.choose("a");
  await view.attach();
  await view.search();
  await view.choose("b");
  assert.equal(await view.chosenFiles(), 0);
  await view.save();
  await view.page.waitForFunction(() => window.__pushed.length === 1);
  assert.deepEqual(view.uploads, []);
});

test("while the receipt uploads the sale says so without «Готово»; then the report opens", async (t) => {
  const view = await open(t);
  if (!view) return;
  await view.search();
  await view.choose("a");
  await view.attach();
  await view.save();
  await view.page.getByText(/Загружаю чек/).waitFor();
  assert.equal(await view.done.count(), 0);
  assert.deepEqual(await view.pushed(), []);
  view.release(201);
  await view.page.waitForFunction(() => window.__pushed.length === 1);
  assert.match((await view.pushed())[0], /saved=record-1/);
  assert.equal(view.uploads.length, 1);
});

test("a receipt that did not upload is reported, «Готово» returns and the form stays", async (t) => {
  const view = await open(t);
  if (!view) return;
  await view.search();
  await view.choose("a");
  await view.attach();
  await view.save();
  view.release(422);
  await view.page.getByText(/Чек не загрузился/).waitFor();
  assert.equal(await view.done.count(), 1);
  assert.equal(await view.page.getByText(/Загружаю чек/).count(), 0);
  assert.deepEqual(await view.pushed(), []);
});

test("a form left while the receipt uploads does not pull the user back to the report", async (t) => {
  const view = await open(t);
  if (!view) return;
  await view.search();
  await view.choose("a");
  await view.attach();
  await view.save();
  await view.page.getByText(/Загружаю чек/).waitFor();
  await view.page.evaluate(() => window.__unmount());
  const finished = view.page.waitForResponse((response) => response.url().includes("sales-register-receipts"));
  view.release(201);
  await finished;
  await view.page.waitForTimeout(300);
  assert.deepEqual(await view.pushed(), []);
});

const countryCuratorNote = (view) => view.page.getByText(/Подставлен куратор страны/).count();

test("the country comes from the lead card, else from the анкета, and the country's curator follows it", async (t) => {
  const view = await open(t);
  if (!view) return;
  await view.search();
  await view.choose("a");
  assert.deepEqual(await view.chosen(), ["CN", "curator-cn"], "the card says China, the анкета says Malaysia");
  assert.equal(await countryCuratorNote(view), 1);
  await view.choose("b");
  assert.deepEqual(await view.chosen(), ["MY", "curator-my"], "two countries in the card: the анкета decides");
  await view.choose("c");
  assert.deepEqual(await view.chosen(), ["", ""], "nothing to fill from: not guessed");
  await view.curator.selectOption("curator-1");
  assert.equal(await view.saveButton.isDisabled(), true, "no country, no sale");
});

test("a country chosen by hand brings its curator and is what gets saved", async (t) => {
  const view = await open(t);
  if (!view) return;
  await view.search();
  await view.choose("c");
  await view.country.selectOption("MY");
  assert.deepEqual(await view.chosen(), ["MY", "curator-my"]);
  await view.country.selectOption("");
  assert.deepEqual(await view.chosen(), ["", ""], "an emptied country is not filled back");
  await view.country.selectOption("IT");
  assert.deepEqual(await view.chosen(), ["IT", ""], "no curator is set for Italy");
  assert.equal(await view.saveButton.isDisabled(), true);
  await view.save();
  const sent = await view.sent();
  assert.deepEqual([sent.lead_id, sent.country, sent.curator_membership_id], ["lead-c", "IT", "curator-1"]);
});

test("a choice made before the card arrives stays; another lead starts from its own country", async (t) => {
  const view = await open(t);
  if (!view) return;
  await view.search();
  await view.page.evaluate(() => { window.__hold = new Promise((resolve) => { window.__release = resolve; }); });
  await view.page.getByLabel("Выберите лида").selectOption("lead-a");
  await view.country.selectOption("DE");
  await view.page.evaluate(() => { window.__release(); window.__hold = null; });
  await view.page.getByTestId("v3-sales-conditions-preview").waitFor();
  assert.equal(await view.country.inputValue(), "DE");
  await view.choose("b");
  assert.deepEqual(await view.chosen(), ["MY", "curator-my"]);
});

test("a curator chosen by hand stays when another lead brings another country", async (t) => {
  const view = await open(t);
  if (!view) return;
  await view.search();
  await view.choose("a");
  await view.curator.selectOption("curator-1");
  assert.equal(await countryCuratorNote(view), 0);
  await view.choose("b");
  assert.deepEqual(await view.chosen(), ["MY", "curator-1"]);
});

/** Запись продажи из отчёта: выдуманные данные. */
const RECORD = { id: "record-7", version: 3, reportMonth: "2026-12-01", signingDate: "2026-12-05", applicantName: "Студент Т", phone: "",
  country: "CN", university: "", program: "", direction: "", intake: "", contractNumber: "", managerLabel: "Тестовый менеджер",
  statusRaw: "", ownerMembershipId: "synthetic-manager", serviceCostRaw: "", serviceCostMinor: 100000, serviceCostCurrency: "USD",
  paidRaw: "", paidMinor: 20000, paidCurrency: "USD", needsReview: false, notes: "", archived: false, sourceKey: null,
  sourceKind: "manual", leadId: null, clientId: null, sourceSha256: null, sourceSheet: null, sourceRow: null,
  updatedAt: "2026-12-05T04:00:00Z", paidContractMinor: null, paidContractCurrency: null, reviewReasons: [], importFlags: [],
  managerKey: "synthetic", withdrawal: null, parentName: "", parentPhone: "", paidDate: null, receiptNote: "", extraPayments: [], receipts: [] };
const FOREIGN = "Изменения другого сотрудника";

test("saving your own sale is not reported as another colleague's change", async (t) => {
  const view = await open(t, { __record: RECORD });
  if (!view) return;
  const paid = view.page.getByRole("textbox", { name: "Оплачено", exact: true });
  await paid.fill("300");
  await view.page.getByLabel("Причина изменения").fill("Доплата получена");
  await view.page.getByRole("button", { name: "Сохранить продажу" }).click();
  await view.page.getByText("Сохранено.", { exact: true }).waitFor();
  await view.page.evaluate((record) => window.__renderRecord(record), { ...RECORD, version: 4, paidMinor: 30000 });
  await view.page.getByText("Сохранено.", { exact: true }).waitFor();
  assert.equal(await view.page.getByText(FOREIGN).count(), 0);
  assert.equal(await paid.inputValue(), "300.00", "the form shows what is saved now");
});

test("the lists and the tick keep the saved values after «Сохранить продажу»", async (t) => {
  const view = await open(t, { __record: { ...RECORD, needsReview: true } });
  if (!view) return;
  const shown = () => view.page.locator("form[data-testid=sales-register-form]").evaluate((form) => [
    ...[...form.querySelectorAll("select")].map((select) => select.value),
    form.querySelector("input[type=checkbox]").checked,
  ]);
  const before = await shown();
  assert.ok(before.filter((value) => value === "USD").length >= 2, `the record is shown: ${before}`);
  await view.page.getByLabel("Причина изменения").fill("Уточнение");
  await view.page.getByRole("button", { name: "Сохранить продажу" }).click();
  await view.page.getByText("Сохранено.", { exact: true }).waitFor();
  assert.deepEqual(await shown(), before, "not «Не указана» and not unticked");
});

test("a colleague's change is still reported", async (t) => {
  const view = await open(t, { __record: RECORD });
  if (!view) return;
  await view.page.getByLabel("Причина изменения").fill("Правка");
  await view.page.evaluate((record) => window.__renderRecord(record), { ...RECORD, version: 4, paidMinor: 40000 });
  await view.page.getByText(FOREIGN).waitFor();
});

test("archiving your own sale is not reported as another colleague's change", async (t) => {
  const view = await open(t, { __record: RECORD });
  if (!view) return;
  await view.page.getByText("Источник и архив").click();
  await view.page.getByLabel("Причина", { exact: true }).fill("Дубль");
  await view.page.getByRole("button", { name: "Архивировать запись" }).click();
  await view.page.getByText("Сохранено.", { exact: true }).waitFor();
  await view.page.evaluate((record) => window.__renderRecord(record), { ...RECORD, version: 4, archived: true });
  await view.page.getByText("Эта запись в архиве").waitFor();
  await view.page.getByText("Сохранено.", { exact: true }).waitFor();
  assert.equal(await view.page.getByText(FOREIGN).count(), 0);
});

test("saving the month plan is not reported as someone else's change either", async (t) => {
  const target = { id: "target-1", version: 2, reportMonth: "2026-12-01", managerLabel: null, targetCount: 10 };
  const view = await open(t, { __target: target });
  if (!view) return;
  await view.page.getByLabel(/План отдела/).fill("12");
  await view.page.getByLabel("Причина").fill("Новый план");
  await view.page.getByRole("button", { name: "Сохранить план" }).click();
  await view.page.getByText("Сохранено.", { exact: true }).waitFor();
  await view.page.evaluate((next) => window.__renderTarget(next), { ...target, version: 3, targetCount: 12 });
  await view.page.getByText("Сохранено.", { exact: true }).waitFor();
  assert.equal(await view.page.getByText(/Текущий план:/).count(), 0);
});

test("an amount field says how to type the amount and refuses a bad or too large one in words", async (t) => {
  const view = await open(t, { __record: RECORD });
  if (!view) return;
  // Имя поля остаётся коротким; подсказка читается как его описание.
  const paid = view.page.getByRole("textbox", { name: "Оплачено", exact: true });
  const described = await paid.evaluate((input) => input.getAttribute("aria-describedby").split(" ")
    .map((id) => document.getElementById(id).textContent).join(" "));
  assert.equal(described, "Число без пробелов, например 1000,50");
  const refusal = async (value) => { await paid.fill(value); return paid.evaluate((input) => input.validationMessage); };
  assert.equal(await refusal("1 000,50"), "Введите число без пробелов, например 1000,50");
  assert.equal(await refusal("9".repeat(29)), "Слишком большая сумма");
  assert.equal(await refusal("1000,50"), "");
});

test("a payment above the contract is saved only after «Да, сохранить»", async (t) => {
  const view = await open(t, { __record: RECORD });
  if (!view) return;
  const paid = view.page.getByRole("textbox", { name: "Оплачено", exact: true });
  const reason = view.page.getByLabel("Причина изменения");
  const save = view.page.getByRole("button", { name: "Сохранить продажу" });
  const question = view.page.getByTestId("v3-save-confirm");
  const sent = () => view.page.evaluate(() => window.__sent.length);
  await paid.fill("5000");
  await reason.fill("Доплата получена");
  await save.click();
  assert.match(await question.innerText(), /Оплата больше договора, верно\? Переплата 4\s000\sUSD\./u);
  // Enter в поле — это «Сохранить», а не «Да»: вопрос остаётся, ничего не уходит.
  await reason.press("Enter");
  assert.equal(await sent(), 0);
  await question.getByRole("button", { name: "Исправить" }).click();
  assert.equal(await question.count(), 0);
  await save.click();
  await paid.fill("6000");
  assert.equal(await question.count(), 0, "правка суммы снимает прежний вопрос");
  await save.click();
  await question.getByRole("button", { name: "Да, сохранить" }).click();
  await view.page.getByText("Сохранено.", { exact: true }).waitFor();
  assert.equal(await sent(), 1);
  assert.equal((await view.sent()).paid_minor, "600000");
});
