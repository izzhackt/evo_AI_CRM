// Карточка лида (26.12): этап, ответственный, следующий шаг и поля правятся прямо на карточке. Настоящие компоненты в
// Chromium с подменённым серверным действием: проверяется, что уходит на сервер и что видно после ответа. Данные выдуманные.
//
//   node --conditions=react-server --experimental-strip-types --test tests/lead-card-inline-ui.test.mjs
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
import { LeadFields } from "./src/components/staff/profile/card/LeadFields.tsx";
import { LeadOwnerField } from "./src/components/staff/profile/card/LeadOwnerField.tsx";
import { LeadStageSelect } from "./src/components/staff/profile/card/LeadStageSelect.tsx";
import { LeadStepField } from "./src/components/staff/profile/card/LeadStepField.tsx";
const { conditions, lead, stages, owners, readOnly } = window.__SETUP;
createRoot(document.getElementById("root")).render(<>
  <LeadStageSelect lead={lead} stages={stages} stageTitle="Лид распределён" />
  <LeadStepField lead={lead} editable dueLabel="28.12" dueWord={null} openTask={null} />
  <LeadOwnerField lead={lead} options={owners} />
  <LeadFields conditions={conditions} readOnly={readOnly === true} today="2026-12-26" contractHref="/contract"
    before={null} middle={null} moreExtra={null} actions={null} />
</>);
document.documentElement.dataset.ready = "true";`;

// Серверные действия подменяются: записывают отправленную форму и отвечают как настоящие; `__NEXT` задаёт один отказ.
const ACTIONS_STUB = `function answer(form, saved) {
  const fields = Object.fromEntries([...form.entries()].filter(([key]) => !key.startsWith("$")));
  window.__sent.push(fields);
  const status = window.__NEXT ?? "saved";
  window.__NEXT = null;
  return status === "saved" ? { status, ...saved(fields) } : { status, requestId: fields.request_id, version: null, changedAt: null, revision: null };
}
export async function saveLeadSaleConditionsGroupAction(previous, form) {
  return answer(form, (fields) => ({ requestId: "request-" + window.__sent.length, leadId: fields.lead_id, revision: String(Number(fields.expected_revision) + 1) }));
}
export async function updatePlatformSalesWorkflowAction(previous, form) {
  return answer(form, (fields) => ({ requestId: "request-" + window.__sent.length, version: String(Number(fields.expected_version) + 1), changedAt: String(window.__sent.length) }));
}`;
const LINK_STUB = `import { createElement } from "react";
export default function Link({ prefetch, ...props }) { return createElement("a", props); }`;
const NAVIGATION_STUB = `const router = { refresh() { window.__refreshed += 1; }, push() {}, replace() {} };
export function useRouter() { return router; }`;

const CONDITIONS = {
  leadId: "synthetic-lead", organizationId: "synthetic-org", revision: 0, serviceLabel: "", signingDate: null,
  serviceCostRaw: "", serviceCostMinor: null, serviceCostCurrency: null, paidRaw: "", paidMinor: null, paidCurrency: null, paymentNote: "",
  wishesCountries: "", wishesStudyFields: "", wishesEducationLevel: "", wishesIntakeYear: "", wishesIntakeSeason: "", wishesUniversities: "",
  educationCurrent: "", educationGrade: "", educationMarks: "", educationEnglish: "", educationCertificates: "",
  conditionsBudgetRaw: "", conditionsBudgetMinor: null, conditionsBudgetCurrency: null, conditionsBudgetPeriod: null,
  conditionsScholarship: "", conditionsNote: "", updatedByMembershipId: null, updatedAt: null, linkedSalesRegister: null,
  studentName: "", studentAge: "", studentSchool: "", studentHsk: "", studentParents: "", studentPhones: "", studentComment: "",
};
const LEAD = {
  leadId: "synthetic-lead", stageKey: "new", workflowVersion: "3", currentOwnerMembershipId: "member-1",
  currentOwnerDisplayName: "Санжар Эскизов", nextActionText: "Позвонить после консультации", nextActionDueDate: "2026-12-28",
};
const SETUP = {
  conditions: CONDITIONS, lead: LEAD,
  stages: [{ key: "new", title: "Лид распределён" }, { key: "no_answer", title: "Недозвон" }, { key: "potential", title: "Потенциальные лиды" }],
  owners: [{ membershipId: "member-1", displayLabel: "Санжар Эскизов" }, { membershipId: "member-2", displayLabel: "Айгерим Условная" }],
};

const browserRequired = process.env.EVO_REQUIRE_BROWSER === "1";
let kitPromise;
const cleanups = [];
after(async () => { for (const cleanup of cleanups.reverse()) await cleanup(); });

function browserKit() {
  kitPromise ??= (async () => {
    let chromium;
    try { ({ chromium } = createRequire(root("package.json"))("playwright")); } catch (error) { if (browserRequired) throw error; return { skip: "playwright не установлен" }; }
    const dir = mkdtempSync(join(tmpdir(), "lead-card-inline-"));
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
          name: "lead-card-inline-test",
          setup(b) {
            b.onResolve({ filter: /^server-only$/ }, () => ({ path: "server-only", namespace: "empty" }));
            b.onLoad({ filter: /.*/, namespace: "empty" }, () => ({ contents: "", loader: "js" }));
            b.onResolve({ filter: /^next\/link$/ }, () => ({ path: "next-link", namespace: "link" }));
            b.onLoad({ filter: /.*/, namespace: "link" }, () => ({ contents: LINK_STUB, resolveDir: root(""), loader: "js" }));
            b.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: "next-navigation", namespace: "navigation" }));
            b.onLoad({ filter: /.*/, namespace: "navigation" }, () => ({ contents: NAVIGATION_STUB, loader: "js" }));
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

async function open(t, conditions = {}, setup = {}) {
  const kit = await browserKit();
  if (kit.skip) { t.skip(kit.skip); return null; }
  // Без стилей меню не прокручивается, поэтому окно высокое: все пункты должны помещаться.
  const page = await kit.browser.newPage({ viewport: { width: 1280, height: 2000 } });
  cleanups.push(() => page.close());
  await page.route("http://localhost:4173/", (route) => route.fulfill({ contentType: "text/html", body: '<!doctype html><div id="root"></div>' }));
  await page.goto("http://localhost:4173/");
  await page.evaluate((setup) => { window.__SETUP = setup; window.__sent = []; window.__refreshed = 0; },
    { ...SETUP, ...setup, conditions: { ...CONDITIONS, ...conditions } });
  await page.addScriptTag({ content: kit.script });
  await page.waitForSelector("html[data-ready=true] select");
  /** Действие, после которого ждём новую отправку; возвращает отправленную форму. */
  const sends = async (action) => {
    const before = await page.evaluate(() => window.__sent.length);
    await action();
    await page.waitForFunction((count) => window.__sent.length > count, before);
    return page.evaluate(() => window.__sent.at(-1));
  };
  /** Меню с галочками: отметить или снять пункты и закрыть. */
  const pick = async (label, items) => {
    await page.getByTestId("v3-lead-fields").getByLabel(label).click();
    for (const item of items) await page.getByRole("menuitemcheckbox", { name: item, exact: true }).click();
    await page.keyboard.press("Escape");
  };
  return { page, sends, pick, fields: page.getByTestId("v3-lead-fields"), stage: page.getByLabel("Этап"), owner: page.getByLabel("Ведёт") };
}

test("поле правится на месте: «Сохранить» появляется после правки, «Договор» берёт только сохранённое", async (t) => {
  const view = await open(t);
  if (!view) return;
  const save = view.fields.getByRole("button", { name: "Сохранить" });
  const contract = view.fields.getByTestId("v3-lead-contract");
  assert.equal(await save.count(), 0);
  assert.equal(await contract.count(), 1);
  await view.fields.getByLabel("Услуга").fill("Тестовый пакет");
  assert.equal(await contract.count(), 0, "пока не сохранено, договор не открывается");
  const first = await view.sends(() => save.click());
  assert.equal(first.service_label, "Тестовый пакет");
  assert.equal(first.expected_revision, "0");
  assert.equal("education_current" in first, false, "уходит только изменённая группа");
  await contract.waitFor();
  assert.equal(await save.count(), 0);
  // Вторая правка подряд: новая ревизия из квитанции и новый номер запроса.
  await view.pick("Страна", ["Малайзия", "Китай"]);
  const second = await view.sends(() => save.click());
  assert.equal(second.wishes_countries, "Малайзия, Китай");
  assert.equal(second.expected_revision, "1");
  assert.notEqual(second.request_id, first.request_id);
});

test("поля анкеты уходят своей группой; значения не из списка не теряются", async (t) => {
  const view = await open(t, { wishesCountries: "Грузия", educationEnglish: "IELTS 6.5" });
  if (!view) return;
  const save = view.fields.getByRole("button", { name: "Сохранить" });
  assert.equal(await view.fields.getByLabel("Английский").inputValue(), "IELTS 6.5");
  await view.fields.getByLabel("Имя ученика").fill("Айбек Тестовый");
  await view.fields.getByLabel("Возраст").fill("17");
  await view.fields.getByText("Ещё поля").click();
  await view.fields.getByLabel("HSK").selectOption({ label: "HSK4/HSK5" });
  const anketa = await view.sends(() => save.click());
  assert.equal(anketa.field_group, "student");
  assert.equal(anketa.student_name, "Айбек Тестовый");
  assert.equal(anketa.student_age, "17");
  assert.equal(anketa.student_hsk, "hsk4_5");
  assert.equal("education_english" in anketa, false, "уходит только изменённая группа");
  await view.pick("Страна", ["Китай"]);
  assert.equal((await view.sends(() => save.click())).wishes_countries, "Грузия, Китай");
  await view.pick("Страна", ["Грузия"]);
  assert.equal((await view.sends(() => save.click())).wishes_countries, "Китай", "чужое значение снимается только галочкой");
});

test("пустое поле читается «—»: в строке ввода, в выборе и в меню с галочками", async (t) => {
  const view = await open(t);
  if (!view) return;
  const empty = await view.fields.evaluate((root) => ({
    // Дата — нативная: в пустом виде она показывает свой формат.
    hints: [...root.querySelectorAll('input:not([type="date"]), textarea')].map((field) => field.placeholder),
    selected: [...root.querySelectorAll("select")].map((select) => select.selectedOptions[0]?.textContent),
    menus: [...root.querySelectorAll('[aria-haspopup="menu"]')].map((trigger) => trigger.textContent),
  }));
  for (const [what, words] of Object.entries(empty)) {
    assert.ok(words.length > 0, `${what}: поля найдены`);
    assert.deepEqual([...new Set(words)], ["—"], what);
  }
});

test("деньги и дата правятся на месте: сумма уходит с валютой по Enter, «Сегодня» ставит дату продажи", async (t) => {
  const view = await open(t);
  if (!view) return;
  await view.fields.getByLabel("Валюта: Сумма").selectOption("USD");
  const amount = view.fields.getByLabel("Сумма", { exact: true });
  await amount.fill("1500,5");
  const money = await view.sends(() => amount.press("Enter"));
  assert.deepEqual([money.field_group, money.service_cost_raw, money.service_cost_minor, money.service_cost_currency], ["sale", "1500,5", "150050", "USD"]);
  await view.fields.getByTestId("v3-lead-contract").waitFor();
  await view.fields.getByText("Ещё поля").click();
  await view.fields.getByRole("button", { name: "Сегодня" }).click();
  assert.equal(await view.fields.getByLabel("Дата продажи").inputValue(), "2026-12-26");
  const comment = view.fields.getByLabel("Комментарий");
  await comment.fill("Вымышленная заметка");
  const sentBefore = await view.page.evaluate(() => window.__sent.length);
  await comment.press("Enter");
  assert.equal(await view.page.evaluate(() => window.__sent.length), sentBefore, "в большом поле Enter — новая строка, а не сохранение");
  await view.fields.getByRole("button", { name: "Сохранить" }).click();
  await view.page.waitForFunction((count) => window.__sent.length >= count + 2, sentBefore);
  const [sale, student] = await view.page.evaluate((count) => window.__sent.slice(count), sentBefore);
  assert.deepEqual([sale.field_group, sale.signing_date, sale.service_cost_minor], ["sale", "2026-12-26", "150050"]);
  assert.deepEqual([student.field_group, student.student_comment], ["student", "Вымышленная заметка\n"]);
});

test("отказ при сохранении поля: ошибка на виду, набранное не пропадает", async (t) => {
  const view = await open(t);
  if (!view) return;
  await view.fields.getByLabel("Услуга").fill("Тестовый пакет");
  await view.page.evaluate(() => { window.__NEXT = "stale"; });
  await view.sends(() => view.fields.getByRole("button", { name: "Сохранить" }).click());
  await view.page.getByRole("alert").filter({ hasText: "Данные изменил другой сотрудник" }).waitFor();
  assert.equal(await view.fields.getByRole("button", { name: "Обновить карточку" }).count(), 1);
  assert.equal(await view.fields.getByLabel("Услуга").inputValue(), "Тестовый пакет");
  assert.equal(await view.fields.getByRole("button", { name: "Сохранить" }).count(), 1, "несохранённое можно отправить снова");
});

test("без права правки — только заполненное текстом; без права назначать «Ведёт» — только имя", async (t) => {
  const view = await open(t,
    { serviceLabel: "Тестовый пакет", serviceCostMinor: 150000, serviceCostCurrency: "USD", studentHsk: "hsk4_5" },
    { readOnly: true, owners: null });
  if (!view) return;
  assert.equal(await view.fields.locator("input, select, textarea").count(), 0);
  assert.deepEqual(await view.fields.locator("dt").allTextContents(), ["Услуга", "Сумма", "HSK"], "пустые строки скрыты");
  assert.deepEqual(await view.fields.locator("dd").allTextContents(), ["Тестовый пакет", "1500.00 USD", "HSK4/HSK5"]);
  assert.equal(await view.owner.count(), 0);
  assert.equal(await view.page.getByText("Санжар Эскизов", { exact: true }).isVisible(), true);
});

test("этап у имени сохраняется выбором; при отказе выбор возвращается и ошибка на виду", async (t) => {
  const view = await open(t);
  if (!view) return;
  const sent = await view.sends(() => view.stage.selectOption("no_answer"));
  assert.deepEqual(
    [sent.stage_key, sent.expected_version, sent.current_owner_membership_id, sent.next_action_text, sent.next_action_due_date, sent.clear_next_action],
    ["no_answer", "3", "member-1", "Позвонить после консультации", "2026-12-28", "false"],
    "остальное уходит как было",
  );
  await view.page.evaluate(() => { window.__NEXT = "stale"; });
  await view.sends(() => view.stage.selectOption("potential"));
  await view.page.getByRole("alert").filter({ hasText: "Лида только что изменили" }).waitFor();
  assert.equal(await view.stage.inputValue(), "new", "несохранённый выбор не остаётся");
});

test("передать лида другому можно только с причиной", async (t) => {
  const view = await open(t);
  if (!view) return;
  await view.owner.selectOption("member-2");
  assert.equal(await view.page.evaluate(() => window.__sent.length), 0, "выбор без причины ничего не отправляет");
  await view.page.getByRole("button", { name: "Передать" }).click();
  assert.equal(await view.page.evaluate(() => window.__sent.length), 0, "пустая причина не уходит");
  await view.page.getByLabel("Причина передачи").fill("Отпуск");
  const sent = await view.sends(() => view.page.getByRole("button", { name: "Передать" }).click());
  assert.deepEqual([sent.current_owner_membership_id, sent.reason, sent.stage_key], ["member-2", "Отпуск", "new"]);
});

test("следующий шаг правится на месте; снять его можно только с причиной", async (t) => {
  const view = await open(t);
  if (!view) return;
  const step = view.page.getByTestId("v3-lead-next-step");
  await step.getByRole("button", { name: "Изменить" }).click();
  await step.getByLabel("Что сделать").fill("Отправить договор");
  const changed = await view.sends(() => step.getByRole("button", { name: "Сохранить" }).click());
  assert.deepEqual([changed.next_action_text, changed.next_action_due_date, changed.clear_next_action], ["Отправить договор", "2026-12-28", "false"]);
  await step.getByRole("button", { name: "Изменить" }).click();
  await step.getByLabel("Что сделать").fill("");
  await step.getByLabel("Почему снимаете шаг").fill("Клиент сам перезвонит");
  const cleared = await view.sends(() => step.getByRole("button", { name: "Сохранить" }).click());
  assert.deepEqual([cleared.next_action_text, cleared.next_action_due_date, cleared.clear_next_action, cleared.reason],
    ["", "", "true", "Клиент сам перезвонит"]);
});
