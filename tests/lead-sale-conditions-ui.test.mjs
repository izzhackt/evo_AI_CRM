// «Условия продажи» в карточке лида (26.12): настоящие формы карточки в Chromium с подменённым серверным действием.
// Проверяется поведение: после сохранения блок правится и сохраняется снова (новый request_id и новая ревизия, выбранное
// в списках не откатывается), дата и валюты сами не подставляются, «Сегодня» ставит дату по нажатию,
// «Оформить продажу» появляется только когда стоимость и дата записаны. Данные выдуманные.
//
//   node --conditions=react-server --experimental-strip-types --test tests/lead-sale-conditions-ui.test.mjs
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const TODAY = "2026-12-26";
const SALE_HREF = "/finance?tab=sales&new=true&lead=synthetic-lead";

const ENTRY = `
import { createRoot } from "react-dom/client";
import { LeadSaleConditions } from "./src/components/staff/profile/LeadSaleConditions.tsx";
import { LeadWishesCard, SaleConditionsRevisionProvider } from "./src/components/staff/profile/LeadCardFieldsForm.tsx";
const { conditions, props } = window.__SETUP;
createRoot(document.getElementById("root")).render(
  <SaleConditionsRevisionProvider initialRevision={conditions.revision}>
    <LeadSaleConditions leadId={conditions.leadId} conditions={conditions} requestId="request-sale" bare {...props} />
    <LeadWishesCard leadId={conditions.leadId} conditions={conditions} requestId="request-wishes" bare />
  </SaleConditionsRevisionProvider>,
);
document.documentElement.dataset.ready = "true";`;

// Серверное действие подменяется: записывает отправленную форму и отвечает как настоящее — после удачи новый request_id
// и ревизия на единицу больше; `__NEXT` задаёт один отказ.
const ACTIONS_STUB = `export async function saveLeadSaleConditionsGroupAction(previous, form) {
  const fields = Object.fromEntries([...form.entries()].filter(([key]) => !key.startsWith("$")));
  window.__sent.push(fields);
  const status = window.__NEXT ?? "saved";
  window.__NEXT = null;
  return status === "saved"
    ? { status, requestId: "request-" + window.__sent.length, leadId: fields.lead_id, revision: String(Number(fields.expected_revision) + 1) }
    : { status, requestId: fields.request_id, leadId: fields.lead_id, revision: null };
}`;
const LINK_STUB = `import { createElement } from "react";
export default function Link({ prefetch, ...props }) { return createElement("a", props); }`;

const EMPTY = {
  leadId: "synthetic-lead", organizationId: "synthetic-org", revision: 0, serviceLabel: "", signingDate: null,
  serviceCostRaw: "", serviceCostMinor: null, serviceCostCurrency: null, paidRaw: "", paidMinor: null, paidCurrency: null, paymentNote: "",
  wishesCountries: "", wishesStudyFields: "", wishesEducationLevel: "", wishesIntakeYear: "", wishesIntakeSeason: "", wishesUniversities: "",
  educationCurrent: "", educationGrade: "", educationMarks: "", educationEnglish: "", educationCertificates: "",
  conditionsBudgetRaw: "", conditionsBudgetMinor: null, conditionsBudgetCurrency: null, conditionsBudgetPeriod: null,
  conditionsScholarship: "", conditionsNote: "", updatedByMembershipId: null, updatedAt: null, linkedSalesRegister: null,
};

const browserRequired = process.env.EVO_REQUIRE_BROWSER === "1";
let kitPromise;
const cleanups = [];
after(async () => { for (const cleanup of cleanups.reverse()) await cleanup(); });

function browserKit() {
  kitPromise ??= (async () => {
    let chromium;
    try { ({ chromium } = createRequire(root("package.json"))("playwright")); } catch (error) { if (browserRequired) throw error; return { skip: "playwright не установлен" }; }
    const dir = mkdtempSync(join(tmpdir(), "lead-sale-conditions-"));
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
          name: "lead-sale-conditions-test",
          setup(b) {
            b.onResolve({ filter: /^server-only$/ }, () => ({ path: "server-only", namespace: "empty" }));
            b.onLoad({ filter: /.*/, namespace: "empty" }, () => ({ contents: "", loader: "js" }));
            b.onResolve({ filter: /^next\/link$/ }, () => ({ path: "next-link", namespace: "link" }));
            b.onLoad({ filter: /.*/, namespace: "link" }, () => ({ contents: LINK_STUB, resolveDir: root(""), loader: "js" }));
            b.onLoad({ filter: /platform-sales-actions\.ts$/ }, () => ({ contents: ACTIONS_STUB, loader: "js" }));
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

async function open(t, { conditions = EMPTY, props = { today: TODAY, saleHref: SALE_HREF } } = {}) {
  const kit = await browserKit();
  if (kit.skip) { t.skip(kit.skip); return null; }
  const page = await kit.browser.newPage();
  cleanups.push(() => page.close());
  await page.route("http://localhost:4173/", (route) => route.fulfill({ contentType: "text/html", body: '<!doctype html><div id="root"></div>' }));
  await page.goto("http://localhost:4173/");
  await page.evaluate((setup) => { window.__SETUP = setup; window.__sent = []; }, { conditions, props });
  await page.addScriptTag({ content: kit.script });
  await page.waitForSelector("html[data-ready=true] form");
  const sale = page.getByTestId("v3-lead-sale-conditions");
  const wishes = page.getByTestId("v3-lead-wishes");
  const submit = async (scope, name) => {
    const before = await page.evaluate(() => window.__sent.length);
    await scope.getByRole("button", { name }).click();
    await page.waitForFunction((count) => window.__sent.length > count, before);
    await scope.locator("form[aria-busy=false]").waitFor();
    return page.evaluate(() => window.__sent.at(-1));
  };
  return {
    page, sale, wishes,
    date: sale.getByLabel("Дата продажи"), cost: sale.getByLabel("Сумма"), currency: sale.getByLabel("Валюта стоимости"),
    paid: sale.getByLabel("Оплачено"), paidCurrency: sale.getByLabel("Валюта оплаты"),
    next: sale.getByRole("link", { name: "Оформить продажу" }),
    todayButton: sale.getByRole("button", { name: "Сегодня" }),
    saveSale: () => submit(sale, "Сохранить условия"),
    saveWishes: () => submit(wishes, "Сохранить"),
    sent: () => page.evaluate(() => window.__sent.length),
  };
}

test("первое сохранение одного названия пакета не записывает ни даты, ни валют", async (t) => {
  const view = await open(t);
  if (!view) return;
  assert.deepEqual([await view.date.inputValue(), await view.currency.inputValue(), await view.paidCurrency.inputValue()], ["", "", ""]);
  await view.sale.getByLabel("Услуга/пакет").fill("Тестовый пакет");
  const first = await view.saveSale();
  assert.deepEqual([first.signing_date, first.service_cost_currency, first.paid_currency], ["", "", ""]);
  assert.equal(await view.next.count(), 0, "без стоимости и даты продажу не оформить");
});

test("«Сегодня» ставит день организации по нажатию, и он записывается", async (t) => {
  const view = await open(t);
  if (!view) return;
  await view.todayButton.click();
  assert.equal(await view.date.inputValue(), TODAY);
  assert.equal(await view.sent(), 0, "кнопка только заполняет поле");
  const sent = await view.saveSale();
  assert.equal(sent.signing_date, TODAY);
  assert.deepEqual([sent.service_cost_currency, sent.paid_currency], ["", ""], "валюты кнопка не трогает");
});

test("после сохранения блок правится и сохраняется снова: новый request_id, следующая ревизия, выбор на месте", async (t) => {
  const view = await open(t);
  if (!view) return;
  await view.todayButton.click();
  await view.cost.fill("1500");
  await view.currency.selectOption("EUR");
  const first = await view.saveSale();
  assert.deepEqual([first.request_id, first.expected_revision, first.service_cost_minor, first.service_cost_currency], ["request-sale", "0", "150000", "EUR"]);
  assert.equal(await view.currency.inputValue(), "EUR", "список не откатился после отправки");
  assert.equal(await view.next.getAttribute("href"), SALE_HREF);
  await view.sale.getByText("Сохранено.").waitFor();

  assert.equal(await view.cost.isEditable(), true);
  await view.cost.fill("1600");
  assert.equal(await view.next.count(), 0, "несохранённую правку продажа не увидит");
  assert.equal(await view.sale.getByText("Сохранено.").count(), 0);
  const second = await view.saveSale();
  assert.deepEqual([second.request_id, second.expected_revision, second.service_cost_minor, second.service_cost_currency], ["request-1", "1", "160000", "EUR"]);
  assert.equal(await view.next.count(), 1);
});

test("соседний блок сохраняется дважды, и выбранный в списке сезон уходит оба раза", async (t) => {
  const view = await open(t);
  if (!view) return;
  await view.wishes.getByLabel("Сезон поступления").selectOption("осень");
  const first = await view.saveWishes();
  assert.equal(await view.wishes.getByLabel("Сезон поступления").inputValue(), "осень");
  await view.wishes.getByLabel("Страны").fill("Тестовая страна");
  const second = await view.saveWishes();
  assert.deepEqual([first.wishes_intake_season, second.wishes_intake_season], ["осень", "осень"]);
  assert.deepEqual([first.expected_revision, second.expected_revision], ["0", "1"]);
  assert.notEqual(second.request_id, first.request_id);
});

test("отказ не теряет ввод и не предлагает оформить продажу", async (t) => {
  const view = await open(t);
  if (!view) return;
  await view.todayButton.click();
  await view.cost.fill("900");
  await view.currency.selectOption("KGS");
  await view.page.evaluate(() => { window.__NEXT = "unavailable"; });
  const first = await view.saveSale();
  assert.equal(await view.cost.inputValue(), "900");
  assert.equal(await view.currency.inputValue(), "KGS");
  assert.equal(await view.next.count(), 0);
  const retry = await view.saveSale();
  assert.equal(retry.request_id, first.request_id, "повтор того же — та же команда");
});

test("записанное показано как есть; готовым условиям «Оформить продажу» есть сразу; проданному «Сегодня» не предлагается", async (t) => {
  const saved = { ...EMPTY, revision: 3, signingDate: "2026-11-02", serviceCostRaw: "1000.00", serviceCostMinor: 100000, serviceCostCurrency: "KGS" };
  const view = await open(t, { conditions: saved });
  if (!view) return;
  assert.deepEqual([await view.date.inputValue(), await view.currency.inputValue(), await view.paidCurrency.inputValue()], ["2026-11-02", "KGS", ""]);
  assert.equal(await view.next.count(), 1);

  const sold = await open(t, { props: {} });
  assert.deepEqual([await sold.date.inputValue(), await sold.currency.inputValue()], ["", ""]);
  assert.equal(await sold.next.count(), 0);
  assert.equal(await sold.todayButton.count(), 0);
});

test("«Оплачено» больше стоимости записывается только после «Да, сохранить»", async (t) => {
  const view = await open(t);
  if (!view) return;
  await view.cost.fill("1000");
  await view.currency.selectOption("USD");
  await view.paid.fill("1500");
  await view.paidCurrency.selectOption("USD");
  await view.sale.getByRole("button", { name: "Сохранить условия" }).click();
  const question = view.sale.getByTestId("v3-save-confirm");
  assert.match(await question.innerText(), /Переплата 500\sUSD/u);
  assert.equal(await view.sent(), 0);
  await question.getByRole("button", { name: "Да, сохранить" }).click();
  await view.page.waitForFunction(() => window.__sent.length === 1);
  assert.equal((await view.page.evaluate(() => window.__sent[0])).paid_minor, "150000");
  assert.equal(await question.count(), 0);
});

test("оплата в другой валюте спрашивается по курсу EVO, а без курса — нет", async (t) => {
  const view = await open(t, { conditions: { ...EMPTY, evoRates: { USD: 87.5 } } });
  if (!view) return;
  await view.cost.fill("1000");
  await view.currency.selectOption("USD");
  await view.paid.fill("131250");
  await view.paidCurrency.selectOption("KGS");
  await view.sale.getByRole("button", { name: "Сохранить условия" }).click();
  assert.match(await view.sale.getByTestId("v3-save-confirm").innerText(), /Переплата 500\sUSD/u);
  assert.equal(await view.sent(), 0);

  const blind = await open(t);
  await blind.cost.fill("1000");
  await blind.currency.selectOption("USD");
  await blind.paid.fill("131250");
  await blind.paidCurrency.selectOption("KGS");
  await blind.saveSale();
  assert.equal(await blind.sale.getByTestId("v3-save-confirm").count(), 0);
});
