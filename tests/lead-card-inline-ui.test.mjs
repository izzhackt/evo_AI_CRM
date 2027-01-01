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
import { LeadNoteComposer } from "./src/components/staff/profile/LeadNoteComposer.tsx";
import { LeadFields } from "./src/components/staff/profile/card/LeadFields.tsx";
import { LeadOwnerField } from "./src/components/staff/profile/card/LeadOwnerField.tsx";
import { LeadStageSelect } from "./src/components/staff/profile/card/LeadStageSelect.tsx";
import { LeadStepField } from "./src/components/staff/profile/card/LeadStepField.tsx";
import { mayLeave } from "./src/components/staff/ai-agents/useDirtyGuard.ts";
window.__mayLeave = mayLeave;
const { conditions, lead, stages, owners, readOnly } = window.__SETUP;
createRoot(document.getElementById("root")).render(<>
  <LeadStageSelect lead={lead} stages={stages} stageTitle="Лид распределён" />
  <LeadStepField lead={lead} editable dueLabel="28.12" dueWord={null} openTask={null} />
  <LeadOwnerField lead={lead} options={owners} />
  <LeadFields conditions={conditions} readOnly={readOnly === true} today="2026-12-26" contractHref="/contract"
    before={null} middle={null} moreExtra={null} actions={null} />
  <LeadNoteComposer subject={{ leadId: "synthetic-lead", studentCaseId: null }} requestId="synthetic-note" guardLeave />
  <a href="/pipeline">Воронка продаж</a>
  <a href="tel:+996000000001">Позвонить</a>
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
}
export async function createCaseNoteAction(previous, form) {
  return answer(form, () => ({ requestId: "request-" + window.__sent.length, caseNoteId: "note-" + window.__sent.length, createdAt: "2026-12-26T00:00:00Z" }));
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
            b.onLoad({ filter: /platform-(sales|case-note)-actions\.ts$/ }, () => ({ contents: ACTIONS_STUB, loader: "js" }));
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
  assert.deepEqual(await view.fields.locator("dd").allTextContents(), ["Тестовый пакет", "1 500 USD", "HSK4/HSK5"]);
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

test("неверная сумма: причина под полем и на сервер ничего не уходит; «1 500» с валютой принимается", async (t) => {
  const view = await open(t);
  if (!view) return;
  const amount = view.fields.getByLabel("Сумма", { exact: true });
  const save = view.fields.getByRole("button", { name: "Сохранить" });
  await view.fields.getByLabel("Валюта: Сумма").selectOption("USD");
  for (const wrong of ["-5", "1500.555", "1500 $"]) {
    await amount.fill(wrong);
    await save.click();
    await view.page.getByRole("alert").filter({ hasText: "Сумма — число без минуса, не больше двух знаков после запятой." }).waitFor();
    assert.equal(await amount.getAttribute("aria-invalid"), "true", wrong);
  }
  await amount.fill("100");
  await view.fields.getByLabel("Валюта: Сумма").selectOption("");
  await save.click();
  await view.page.getByRole("alert").filter({ hasText: "Сумма: выберите валюту." }).waitFor();
  assert.equal(await view.page.evaluate(() => window.__sent.length), 0, "с замечанием ничего не отправляется");
  await view.fields.getByLabel("Валюта: Сумма").selectOption("USD");
  await amount.fill("1 500");
  assert.equal(await view.page.getByRole("alert").count(), 0, "после правки замечание уходит");
  const sent = await view.sends(() => save.click());
  assert.deepEqual([sent.service_cost_minor, sent.service_cost_currency], ["150000", "USD"]);
});

test("стоимость ниже оплаченного: сначала вопрос, на сервер уходит только после «Да, сохранить»", async (t) => {
  const view = await open(t, { serviceCostMinor: 150000, serviceCostCurrency: "USD", paidMinor: 60000, paidCurrency: "USD" });
  if (!view) return;
  const amount = view.fields.getByLabel("Сумма", { exact: true });
  const save = view.fields.getByRole("button", { name: "Сохранить", exact: true });
  const question = view.fields.getByTestId("v3-save-confirm");
  const sent = () => view.page.evaluate(() => window.__sent.length);
  await amount.fill("500");
  await save.click();
  assert.match(await question.innerText(), /Оплата больше договора, верно\? Переплата 100\sUSD\./u);
  // Enter в поле — это «Сохранить», а не «Да».
  await amount.press("Enter");
  assert.equal(await sent(), 0);
  await question.getByRole("button", { name: "Исправить" }).click();
  assert.equal(await question.count(), 0);
  await save.click();
  await amount.fill("400");
  assert.equal(await question.count(), 0, "правка суммы снимает прежний вопрос");
  await save.click();
  const form = await view.sends(() => question.getByRole("button", { name: "Да, сохранить" }).click());
  assert.deepEqual([form.field_group, form.service_cost_minor, form.paid_minor], ["sale", "40000", "60000"]);
  assert.equal(await sent(), 1);
  assert.equal(await question.count(), 0);
  // Другая группа полей продажу не отправляет — и спрашивать не о чем.
  await view.fields.getByLabel("Имя ученика").fill("Тестовый Ученик");
  const other = await view.sends(() => save.click());
  assert.equal(other.field_group, "student");
});

test("оплата в сомах по договору в долларах спрашивает по курсу EVO; дата продажи в будущем подсказана (№14, №41)", async (t) => {
  const view = await open(t, { serviceCostMinor: 150000, serviceCostCurrency: "USD", paidMinor: 50000000, paidCurrency: "KGS",
    paidRaw: "500000.00", evoRates: { USD: 87.5 } });
  if (!view) return;
  await view.fields.getByLabel("Сумма", { exact: true }).fill("1600");
  await view.fields.getByRole("button", { name: "Сохранить", exact: true }).click();
  assert.match(await view.fields.getByTestId("v3-save-confirm").innerText(), /Переплата 4\s114,29\sUSD/u);
  assert.equal(await view.page.evaluate(() => window.__sent.length), 0);
  await view.fields.getByText(/^Ещё поля/u).click();
  const signed = view.fields.getByLabel("Дата продажи");
  await signed.fill("2026-01-15");
  assert.equal(await view.fields.getByText("Дата в будущем").count(), 0, "прошлая дата продажи — норма");
  await signed.fill("2099-01-15");
  await view.fields.getByText("Проверьте год").waitFor();
});

test("возраст: новый ввод вне 5–99 — подсказка без запрета; записанное раньше не трогаем", async (t) => {
  const view = await open(t, { studentAge: "abc" });
  if (!view) return;
  const age = view.fields.getByLabel("Возраст");
  const hint = view.fields.getByText("Проверьте возраст: обычно это число от 5 до 99.");
  assert.equal(await hint.count(), 0, "старое значение без подсказки");
  await age.fill("999");
  await hint.waitFor();
  const sent = await view.sends(() => view.fields.getByRole("button", { name: "Сохранить" }).click());
  assert.equal(sent.student_age, "999", "подсказка не мешает сохранить");
  await age.fill("17");
  assert.equal(await hint.count(), 0);
});

test("уход с несохранённым полем или шагом спрашивает; без правок и после сохранения — нет", async (t) => {
  const view = await open(t);
  if (!view) return;
  const asked = [];
  view.page.on("dialog", (dialog) => { asked.push(dialog.message()); void dialog.dismiss(); });
  const away = view.page.getByRole("link", { name: "Воронка продаж" });
  await view.fields.getByLabel("Имя ученика").fill("Айбек Тестовый");
  await view.page.getByRole("link", { name: "Позвонить" }).click();
  assert.deepEqual(asked, [], "звонок с набранным не уводит со страницы — не спрашиваем");
  await away.click();
  assert.deepEqual(asked, ["Есть несохранённые изменения. Уйти?"]);
  assert.equal(view.page.url(), "http://localhost:4173/", "«Отмена» оставляет на карточке");
  assert.equal(await view.fields.getByLabel("Имя ученика").inputValue(), "Айбек Тестовый");
  await view.sends(() => view.fields.getByRole("button", { name: "Сохранить" }).click());
  await view.fields.getByTestId("v3-lead-contract").waitFor();
  const step = view.page.getByTestId("v3-lead-next-step");
  await step.getByRole("button", { name: "Изменить" }).click();
  await step.getByLabel("Что сделать").fill("Отправить договор");
  await away.click();
  assert.equal(asked.length, 2, "набранный шаг тоже держит");
  await step.getByRole("button", { name: "Отмена" }).click();
  await view.page.route("http://localhost:4173/pipeline", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html>ок" }));
  await away.click();
  await view.page.waitForURL("http://localhost:4173/pipeline");
  assert.equal(asked.length, 2, "без правок уходим без вопроса");
});

test("«Назад» браузера и переход из кода с набранным спрашивают; отказ оставляет на карточке", async (t) => {
  const view = await open(t);
  if (!view) return;
  const asked = [];
  let answer = "dismiss";
  view.page.on("dialog", (dialog) => { asked.push(dialog.message()); void (answer === "accept" ? dialog.accept() : dialog.dismiss()); });
  // Предыдущая запись истории — «/», карточка — «/lead». Слушатель вместо Next считает, дошёл ли до него возврат.
  await view.page.evaluate(() => {
    window.history.pushState({ card: true }, "", "/lead");
    window.__popped = 0;
    window.addEventListener("popstate", () => { window.__popped += 1; });
  });
  assert.equal(await view.page.evaluate(() => window.__mayLeave()), true);
  assert.deepEqual(asked, [], "без правок переход из кода не спрашивает");
  const name = view.fields.getByLabel("Имя ученика");
  await name.fill("Айбек Тестовый");
  assert.equal(await view.page.evaluate(() => window.__mayLeave()), false);
  const back = async () => {
    const dialog = view.page.waitForEvent("dialog");
    await view.page.evaluate(() => window.history.back());
    await dialog;
  };
  await back();
  await view.page.waitForFunction(() => window.location.pathname === "/lead");
  assert.equal(await name.inputValue(), "Айбек Тестовый");
  assert.equal(await view.page.evaluate(() => window.__popped), 0, "отменённый возврат не доходит до Next");
  answer = "accept";
  // Второй раз браузер даёт отменить только после нового щелчка.
  await name.click();
  await back();
  await view.page.waitForFunction(() => window.location.pathname === "/" && window.__popped === 1);
  assert.deepEqual(asked, Array(3).fill("Есть несохранённые изменения. Уйти?"));
});

test("дата шага в прошлом или далёкий год — предупреждение под полем, сохранить можно", async (t) => {
  const view = await open(t);
  if (!view) return;
  const step = view.page.getByTestId("v3-lead-next-step");
  await step.getByRole("button", { name: "Изменить" }).click();
  const due = step.getByLabel("Срок");
  await due.fill("2020-01-01");
  await step.getByText("Дата в прошлом").waitFor();
  await due.fill("2999-12-31");
  await step.getByText("Проверьте год").waitFor();
  const sent = await view.sends(() => step.getByRole("button", { name: "Сохранить" }).click());
  assert.equal(sent.next_action_due_date, "2999-12-31", "предупреждение не запрещает");
});

test("набранная заметка и причина передачи тоже держат на карточке; отправленная заметка — нет", async (t) => {
  const view = await open(t);
  if (!view) return;
  const asked = [];
  view.page.on("dialog", (dialog) => { asked.push(dialog.message()); void dialog.dismiss(); });
  const away = view.page.getByRole("link", { name: "Воронка продаж" });
  const note = view.page.getByLabel("Новая заметка");
  await note.fill("Перезвонить вечером");
  await away.click();
  assert.deepEqual(asked, ["Есть несохранённые изменения. Уйти?"]);
  const add = view.page.getByRole("button", { name: "Добавить заметку" });
  await view.page.evaluate(() => { window.__NEXT = "unavailable"; });
  await view.sends(() => add.click());
  await view.page.getByText("Заметки временно недоступны.").waitFor();
  assert.equal(await note.inputValue(), "Перезвонить вечером", "при отказе набранное остаётся в поле");
  await view.sends(() => add.click());
  await view.page.getByText("Заметка сохранена.").waitFor();
  assert.equal(await note.inputValue(), "", "сохранённая заметка уходит из поля");
  await view.owner.selectOption("member-2");
  await view.page.getByLabel("Причина передачи").fill("Уходит в отпуск");
  await away.click();
  assert.equal(asked.length, 2, "набранная причина передачи");
  await view.page.getByTestId("v3-lead-owner").getByRole("button", { name: "Отмена" }).click();
  await view.page.route("http://localhost:4173/pipeline", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html>ок" }));
  await away.click();
  await view.page.waitForURL("http://localhost:4173/pipeline");
  assert.equal(asked.length, 2, "сохранённая заметка и отменённая передача не спрашивают");
});
