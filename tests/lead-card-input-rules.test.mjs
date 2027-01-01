// Правила ввода на карточке лида (проверка CRM 31.12.2026, п. 12, 16, 41, 44, 50): замечание по полю до отправки,
// подсказки про возраст и дату, один вид суммы и причина передачи в строке события. Данные выдуманные.
//
//   node --experimental-strip-types --test tests/lead-card-input-rules.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { storedPhoneText } from "../src/lib/admissions-direct-student-contract.ts";
import { toMinor } from "../src/lib/lead-sale-conditions-form-values.ts";
import { dateWarning } from "../src/lib/date-warnings.ts";
import { leadTimelineLine } from "../src/lib/v3/wording.ts";
import { ageWarning, fieldIssue, zeroSumWarning } from "../src/components/staff/profile/card/lead-field-checks.ts";
import { fieldValues } from "../src/components/staff/profile/card/lead-fields.ts";
import { leadMoney } from "../src/components/staff/profile/lead-work-view.ts";

const conditions = (over = {}) => ({
  serviceLabel: "", signingDate: null, serviceCostRaw: "", serviceCostMinor: null, serviceCostCurrency: null, paidRaw: "", paidMinor: null,
  paidCurrency: null, paymentNote: "", wishesCountries: "", wishesStudyFields: "", wishesEducationLevel: "", wishesIntakeYear: "",
  wishesIntakeSeason: "", wishesUniversities: "", educationCurrent: "", educationGrade: "", educationMarks: "", educationEnglish: "",
  educationCertificates: "", conditionsBudgetRaw: "", conditionsBudgetMinor: null, conditionsBudgetCurrency: null, conditionsBudgetPeriod: null,
  conditionsScholarship: "", conditionsNote: "", studentName: "", studentAge: "", studentSchool: "", studentHsk: "", studentParents: "",
  studentPhones: "", studentComment: "", ...over,
});

test("замечание по полю: называет поле и что сделать; проверяются только изменённые группы", () => {
  const saved = fieldValues(conditions());
  const typed = (over) => fieldIssue(saved, { ...saved, ...over });
  const badNumber = { key: "service_cost_raw", message: "Сумма — число без минуса, не больше двух знаков после запятой." };
  for (const amount of ["-5", "1500.555", "1500$", "много"]) {
    assert.deepEqual(typed({ service_cost_raw: amount, service_cost_currency: "USD" }), badNumber, amount);
  }
  assert.deepEqual(typed({ service_cost_raw: "100" }), { key: "service_cost_raw", message: "Сумма: выберите валюту." });
  assert.deepEqual(typed({ paid_currency: "USD" }), { key: "paid_raw", message: "Оплачено: введите сумму или уберите валюту." });
  assert.deepEqual(typed({ conditions_budget_raw: "99999999999", conditions_budget_currency: "KGS" }),
    { key: "conditions_budget_raw", message: "Бюджет: слишком большая сумма." });
  assert.deepEqual(typed({ wishes_intake_year: "27" }), { key: "wishes_intake_year", message: "Год поступления — четыре цифры, например 2027." });
  assert.equal(typed({ service_cost_raw: "1 500", service_cost_currency: "USD", wishes_intake_year: "2027" }), null);
  // Неверное значение в группе, которую не меняли, чужую правку не держит: оно не отправляется.
  assert.equal(fieldIssue({ ...saved, wishes_intake_year: "27" }, { ...saved, wishes_intake_year: "27", student_name: "Айбек Тестовый" }), null);
});

test("сумма из поля: пробелы разрядов и запятая принимаются, минус и третий знак — нет", () => {
  assert.equal(toMinor("1 500"), "150000");
  assert.equal(toMinor(" 1\u00a0500,5 "), "150050");
  assert.equal(toMinor("   "), "");
  for (const wrong of ["-5", "1500.555", "1,500.00"]) assert.equal(toMinor(wrong), "invalid", wrong);
});

test("один вид суммы на карточке и в панели лида: «1 500», «1 500,50»; число и валюта не разрываются", () => {
  assert.equal(leadMoney(150000, "USD"), "1\u00a0500\u00a0USD");
  assert.equal(leadMoney(150050, "USD"), "1\u00a0500,50\u00a0USD");
  assert.equal(leadMoney(null, "USD"), null);
  const values = fieldValues(conditions({ serviceCostMinor: 150050, serviceCostCurrency: "USD", paidMinor: 60000, paidCurrency: "USD" }));
  assert.deepEqual([values.service_cost_raw, values.paid_raw, values.conditions_budget_raw], ["1 500,50", "600", ""]);
});

test("возраст: подсказка только на новый ввод вне 5–99, как в «Новом студенте»", () => {
  for (const wrong of ["abc", "-5", "999", "4", "100", "17 лет"]) assert.match(ageWarning("", wrong) ?? "", /от 5 до 99/u, wrong);
  for (const fine of ["5", "17", "99", ""]) assert.equal(ageWarning("", fine), null, fine);
  assert.equal(ageWarning("abc", "abc"), null, "старое значение из amoCRM не трогаем");
});

test("«Сумма» 0: подсказка только на новый ввод", () => {
  for (const zero of ["0", "0,00", "0.0"]) assert.notEqual(zeroSumWarning("", zero), null, zero);
  for (const other of ["", "1", "0,01", "abc"]) assert.equal(zeroSumWarning("", other), null, other);
  assert.equal(zeroSumWarning("0", "0"), null, "старое значение не трогаем");
});

test("предупреждения о датах: прошлое, далёкий год, просроченный паспорт; сегодня и пустое — без них", () => {
  const today = "2027-01-01";
  assert.equal(dateWarning("2026-12-31", "plan", today), "Дата в прошлом");
  assert.equal(dateWarning("2020-01-01", "plan", today), "Дата в прошлом");
  assert.equal(dateWarning("2999-12-31", "plan", today), "Проверьте год");
  assert.equal(dateWarning("0027-01-01", "plan", today), "Проверьте год");
  assert.equal(dateWarning(today, "plan", today), null);
  assert.equal(dateWarning("2028-09-01", "plan", today), null);
  assert.equal(dateWarning("2026-12-30", "received", today), null);
  assert.equal(dateWarning("2027-03-01", "received", today), "Дата в будущем");
  assert.equal(dateWarning("2019-03-01", "received", today), "Проверьте год");
  assert.equal(dateWarning("2020-01-01", "passport", today), "Паспорт просрочен");
  assert.equal(dateWarning("2036-05-01", "passport", today), null);
  assert.equal(dateWarning("2999-01-01", "passport", today), "Проверьте год");
  // Срок уже оплаченного платежа: прошлое и будущее обычны, спрашивают только о странном годе.
  for (const day of ["2020-01-01", "2027-03-01"]) assert.equal(dateWarning(day, "record", today), null, day);
  assert.equal(dateWarning("2999-01-01", "record", today), "Проверьте год");
  for (const empty of ["", null, "31.12.2026", "2026-13"]) assert.equal(dateWarning(empty, "plan", today), null, String(empty));
});

test("передача ответственного: причина в строке события, служебный код — нет", () => {
  const line = (reason) => leadTimelineLine("owner_changed", { ownerName: "Айгерим Условная", reason }, null);
  assert.equal(line("Уходит в отпуск"), "Ответственный: Айгерим У. · причина: Уходит в отпуск");
  assert.equal(line(null), "Ответственный: Айгерим У.");
  assert.equal(line("   "), "Ответственный: Айгерим У.");
  assert.equal(line("sales_workflow_update"), "Ответственный: Айгерим У.");
  assert.equal(leadTimelineLine("owner_changed", { ownerName: null, ownerRemoved: "true", reason: "Лид не наш" }, null),
    "Ответственный: не назначен · причина: Лид не наш", "сняли ответственного — это тоже строка ленты");
  assert.equal(leadTimelineLine("owner_changed", { ownerName: null }, null), null, "без имени и без снятия строки нет");
});

test("телефон клиента на карточке и в панели: номер Кыргызстана и без кода страны, чужой без «+» — как записан", () => {
  for (const kg of ["+996700124664", "996700124664", "0700124664", "700 12-46-64", "+996 (700) 12 46 64"]) {
    assert.equal(storedPhoneText(kg), "+996 700 12 46 64", kg);
  }
  assert.equal(storedPhoneText("+77010124664"), "+7 7010 12 46 64");
  // Прочитанные как международные, эти записи стали бы чужими номерами.
  for (const asStored of ["8 701 012 46 64", "+7 701 012 46 64 доб. 2"]) assert.equal(storedPhoneText(asStored), asStored);
  for (const none of ["  ", "", null]) assert.equal(storedPhoneText(none), null);
});
