// Панель лида «WhatsApp» (решение владельца 11.12.2026): какие строки видны при каких данных, какие файлы попадают в список и
// как правка условий превращается в поля группы. Чистая логика исполняется как есть; данные выдуманы.
import assert from "node:assert/strict";
import test from "node:test";

import { leadDirectionFromWord, leadPaneFiles, leadPaneRows, salesReportHref } from "../src/lib/v3/inbox-lead-pane.ts";
import { applyConditionsEdit, CONDITIONS_REFUSALS, conditionsFormValues } from "../src/lib/v3/inbox-lead-pane-edit.ts";
import { LEAD_SALE_CONDITION_GROUP_KEYS } from "../src/lib/lead-sale-conditions-contract.ts";

const conditions = (over = {}) => ({
  leadId: "30000000-0000-4000-8000-000000000001", organizationId: "30000000-0000-4000-8000-000000000003", revision: 4,
  serviceLabel: "", signingDate: null, serviceCostRaw: "", serviceCostMinor: null, serviceCostCurrency: null,
  paidRaw: "", paidMinor: null, paidCurrency: null, paymentNote: "",
  wishesCountries: "", wishesStudyFields: "", wishesEducationLevel: "", wishesIntakeYear: "", wishesIntakeSeason: "", wishesUniversities: "",
  educationCurrent: "", educationGrade: "", educationMarks: "", educationEnglish: "", educationCertificates: "",
  conditionsBudgetRaw: "", conditionsBudgetMinor: null, conditionsBudgetCurrency: null, conditionsBudgetPeriod: null,
  conditionsScholarship: "", conditionsNote: "", updatedByMembershipId: null, updatedAt: null, linkedSalesRegister: null, ...over,
});
const pane = (over = {}) => ({
  leadId: "30000000-0000-4000-8000-000000000001", workflowVersion: "7", name: "Аружан Примерова", phone: "+996555310715",
  owner: "Айгерим С.", direction: "CN", channel: { channel: "instagram_ads", basis: "utm", corrected: false, at: null },
  conditions: conditions(), canEdit: true, canRemind: true, ...over,
});
const keys = (rows) => rows.map((row) => row.key);

test("панель с правом правки: поля без значения остаются строками, чтобы их можно было внести", () => {
  const rows = leadPaneRows(pane({ phone: null, direction: null }));
  assert.deepEqual(keys(rows.contact), ["phone", "direction", "source", "owner"]);
  assert.deepEqual(keys(rows.deal), ["service", "budget", "wishes"]);
  assert.equal(rows.contact.find((row) => row.key === "phone").value, null);
  assert.equal(rows.contact.find((row) => row.key === "owner").editable, false);
});

test("без права правки: строки без значения не рисуются, ответственный и оплачено — только словом", () => {
  const rows = leadPaneRows(pane({
    canEdit: false, phone: null, channel: null,
    conditions: conditions({ paidMinor: 50000, paidCurrency: "USD", serviceLabel: "Сопровождение" }),
  }));
  assert.deepEqual(keys(rows.contact), ["direction", "owner"]);
  assert.deepEqual(keys(rows.deal), ["service", "paid"]);
  assert.ok(rows.contact.concat(rows.deal).every((row) => row.editable === false && row.value !== null));
});

test("значения читаются человеческими словами и форматерами проекта", () => {
  const rows = leadPaneRows(pane({
    direction: "CN",
    conditions: conditions({
      serviceLabel: "Полное сопровождение", serviceCostMinor: 150000, serviceCostCurrency: "USD",
      conditionsBudgetMinor: 400000, conditionsBudgetCurrency: "USD", conditionsBudgetPeriod: "year",
      wishesCountries: "Китай", wishesStudyFields: "IT",
    }),
  }));
  const value = (key) => rows.contact.concat(rows.deal).find((row) => row.key === key).value;
  assert.equal(value("phone"), "+996 555 31 07 15");
  assert.equal(value("direction"), "Китай");
  assert.match(value("source"), /Instagram — реклама/);
  assert.match(value("service"), /^Полное сопровождение\s\S\s1\D?500\sUSD$/u);
  assert.match(value("budget"), /^4\D?000\sUSD\s\S\sв год$/u);
  assert.equal(value("wishes"), "Китай · IT");
  for (const row of rows.contact.concat(rows.deal)) assert.ok(!/instagram_ads|utm|year/u.test(row.value ?? ""), `ключ базы на экране: ${row.value}`);
});

test("не прочиталось — строк нет: без условий нет денег и пожеланий, без канала нет «Откуда узнал»", () => {
  const rows = leadPaneRows(pane({ canEdit: false, conditions: null, channel: null, phone: null, direction: null }));
  assert.deepEqual(keys(rows.contact), ["owner"]);
  assert.deepEqual(rows.deal, []);
});

test("слово направления возвращается в код; чужое слово — null, не выдумка", () => {
  assert.equal(leadDirectionFromWord("Малайзия"), "MY");
  assert.equal(leadDirectionFromWord("Марс"), null);
  assert.equal(leadDirectionFromWord(null), null);
});

const media = (over) => ({
  mediaId: "m", kindLabel: "Файл", fileName: "Договор.pdf", mimeType: "application/pdf", fileSizeLabel: "1,2 МБ", state: "available",
  stateLabel: "", previewHref: "/api/v3/communication-media/m", downloadHref: "/api/v3/communication-media/m?download=1", attachable: false, ...over,
});
const message = (id, createdAt, items, inbound = true) => ({ id, createdAt, inbound, media: items });

test("файлы чата: новые сверху, только готовые, у фото и голосовых имя называет вид", () => {
  const files = leadPaneFiles([
    message("a", "2026-10-05T10:00:00.000Z", [media({ mediaId: "pdf" })]),
    message("b", "2026-10-06T10:00:00.000Z", [
      media({ mediaId: "photo", kindLabel: "Изображение", fileName: "6bbfa566-0000.jpg", mimeType: "image/jpeg", fileSizeLabel: "300 КБ" }),
      media({ mediaId: "wait", state: "processing", previewHref: null, downloadHref: null }),
    ]),
    message("c", "2026-10-04T10:00:00.000Z", []),
    message("d", "2026-10-03T10:00:00.000Z", [media({ mediaId: "gone", state: "unavailable", previewHref: null, downloadHref: null })], false),
  ]);
  assert.deepEqual(files.map((file) => file.title), ["Изображение", "Договор.pdf"]);
  assert.ok(files.every((file) => file.previewHref !== null || file.downloadHref !== null));
  assert.ok(!files.some((file) => /6bbfa566/u.test(file.title)));
  assert.deepEqual(leadPaneFiles([]), []);
});

test("правка бюджета отправляет все поля своей группы и сохраняет остальные условия", () => {
  const current = conditions({ conditionsScholarship: "грант", conditionsNote: "нужна общага" });
  const edit = { group: "conditions", amount: "4000,50", currency: "USD", period: "year" };
  const values = conditionsFormValues(current, edit);
  assert.deepEqual(Object.keys(values).filter((key) => LEAD_SALE_CONDITION_GROUP_KEYS.conditions.includes(key)).sort(), [...LEAD_SALE_CONDITION_GROUP_KEYS.conditions].sort());
  assert.equal(values.conditions_budget_minor, "400050");
  assert.equal(values.conditions_scholarship, "грант");
  const next = applyConditionsEdit(current, edit, 5);
  assert.equal(next.revision, 5);
  assert.equal(next.conditionsBudgetMinor, 400050);
  assert.equal(next.conditionsBudgetPeriod, "year");
  assert.equal(next.conditionsNote, "нужна общага");
});

test("неверная правка не уходит: сумма без валюты, валюта без суммы, не число", () => {
  for (const edit of [
    { group: "conditions", amount: "100", currency: "", period: "" },
    { group: "conditions", amount: "", currency: "USD", period: "" },
    { group: "sale", serviceLabel: "Услуга", amount: "много", currency: "USD" },
    { group: "sale", serviceLabel: "Услуга", amount: "10", currency: "XXX" },
  ]) assert.equal(conditionsFormValues(conditions(), edit), null);
  assert.equal(applyConditionsEdit(conditions(), { group: "sale", serviceLabel: "x", amount: "1", currency: "" }, 9).revision, 4);
});

test("очистка суммы допустима; правка пожеланий не трогает деньги; отказы — словами", () => {
  const priced = conditions({ serviceCostRaw: "10", serviceCostMinor: 1000, serviceCostCurrency: "USD", serviceLabel: "Услуга" });
  const cleared = applyConditionsEdit(priced, { group: "sale", serviceLabel: "Услуга", amount: "", currency: "" }, 5);
  assert.equal(cleared.serviceCostMinor, null);
  assert.equal(cleared.serviceCostCurrency, null);
  const wishes = applyConditionsEdit(priced, { group: "wishes", countries: " Китай ", studyFields: "IT" }, 5);
  assert.equal(wishes.wishesCountries, "Китай");
  assert.equal(wishes.serviceCostMinor, 1000);
  for (const text of Object.values(CONDITIONS_REFUSALS)) assert.ok(!/[a-z_]{4,}/u.test(text), `сырой код в отказе: ${text}`);
});

test("адрес записи отчёта продаж", () => {
  assert.equal(salesReportHref("2026-11-01", "abc"), "/finance?tab=sales&year=2026&month=11&record=abc");
});
