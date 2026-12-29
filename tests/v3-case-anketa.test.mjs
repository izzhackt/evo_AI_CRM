// «Анкета» в «Обзоре» дела (30.12.2026): что видно на карточке и как уходят правки разделом поверх команды «одно поле за раз».
// Поведение чистых сборок; все имена, телефоны и номера выдуманы.
import assert from "node:assert/strict";
import test from "node:test";

import { anketaChanges, anketaControl, anketaInputValue, saveAnketaChanges } from "../src/lib/v3/case-anketa-save.ts";
import { anketaDisplay, anketaSame, buildAnketaView } from "../src/lib/v3/case-anketa-view.ts";
import { PROFILE_FIELDS } from "../src/lib/student-profile-fields.ts";

const fields = (values = {}) => PROFILE_FIELDS.map(({ key }) => {
  const entry = values[key];
  const [value, state = "confirmed", proposals = []] = Array.isArray(entry) ? entry : [entry ?? null, entry ? "confirmed" : "needs_review"];
  return { key, value, state, proposals };
});
const section = (view, group) => view.sections.find((item) => item.group === group);
const questionnaire = {
  firstName: "Нурай", lastName: "Тестова", phone: "+996 500 000 111", destinationCountries: ["MY"], intakeSeason: "autumn", intakeYear: 2027,
  educationLevel: "high_school", averageGrade: "4.6", gradeScale: "5", studyFields: ["Информатика и IT"], studyLevels: ["bachelor"],
  nationality: "KG", english: { mode: "self", level: "intermediate" }, tuitionBudget: "5000_10000", fundingSource: "family",
};
const portal = { questionnaire, email: "nurai@example.test" };

test("пустое не становится стеной: заполненное строками, пустое списком, обязательное пустое названо отдельно", () => {
  const view = buildAnketaView(fields({ student_first_name: "Нурай" }), null);
  const personal = section(view, "personal");
  assert.deepEqual(personal.rows.map((row) => row.key), ["student_first_name"]);
  assert.ok(personal.missingRequired.includes("Фамилия"));
  assert.ok(!personal.empty.includes("Фамилия"), "обязательное не прячется в общем списке");
  assert.ok(personal.empty.includes("Английский"));
  assert.equal(section(view, "mother").rows.length, 0);
  assert.equal(section(view, "mother").entries.length, 0);
  assert.equal(view.ready, false);
});

test("расхождение и предложение видны даже у пустого поля; «не проверено» у раздела, когда проверенного нет", () => {
  const view = buildAnketaView(fields({
    passport_number: [null, "needs_review", [{ status: "pending" }]], nationality: [null, "conflict"], english_level: ["B1", "needs_review"],
  }), null);
  const rows = new Map(section(view, "personal").rows.map((row) => [row.key, row]));
  assert.equal(rows.get("passport_number").proposal, true);
  assert.equal(rows.get("nationality").conflict, true);
  assert.equal(section(view, "personal").allUnconfirmed, true);
  assert.equal(view.proposals, 1);
  assert.equal(view.conflicts, 1);
});

test("образование читается записями, а не 15 полями; пустые заведения названы одной строкой", () => {
  const view = buildAnketaView(fields({
    education_1_school_name: "Школа-гимназия № 0", education_1_country_city: "Кыргызстан, Бишкек",
    education_1_year_from: "2016", education_1_year_to: "2027", education_1_degree_certificate: "Аттестат",
    education_2_school_name: "Учебный центр «Пример»", education_2_year_from: "2025",
  }), null);
  const education = section(view, "education");
  assert.deepEqual(education.entries.map((entry) => [entry.title, entry.lines]), [
    ["Школа-гимназия № 0", ["Кыргызстан, Бишкек · 2016–2027 · Аттестат"]],
    ["Учебный центр «Пример»", ["с 2025"]],
  ]);
  assert.ok(education.empty.includes("Третье учебное заведение"));
  assert.ok(education.empty.some((item) => item.startsWith("второе учебное заведение:")));
});

test("ответ портала: одинаковый с анкетой не повторяется, разный стоит рядом, без поля - отдельным списком", () => {
  const view = buildAnketaView(fields({
    student_first_name: "Нурай", student_last_name: "Тестова", mobile_phone: "+996500000111", student_email: "NURAI@example.test",
    nationality: "Кыргызстан", field_major: "Дизайн",
  }), portal);
  const rows = new Map(view.sections.flatMap((item) => item.rows).map((row) => [row.key, row]));
  for (const key of ["student_first_name", "mobile_phone", "student_email", "nationality"]) assert.equal(rows.get(key).portal, null, key);
  assert.equal(rows.get("field_major").value, "Дизайн");
  assert.equal(rows.get("field_major").portal, "Информатика и IT");
  // Поле анкеты пустое - ответ студента всё равно виден в его строке.
  assert.equal(rows.get("desired_country_of_study").value, null);
  assert.equal(rows.get("desired_country_of_study").portal, "Малайзия");
  assert.deepEqual(view.portalOnly.map((item) => item.label), ["Образование", "Средний балл", "Источник финансирования"]);
});

test("то, что уже стоит в «Сведениях» справа, не повторяется; разное значение и расхождение остаются", () => {
  const values = { mobile_phone: "+996 500 000 111", student_email: "a@example.test" };
  const rows = (beside, over = {}) => section(buildAnketaView(fields({ ...values, ...over }), null, beside), "personal").rows.map((row) => row.key);
  assert.deepEqual(rows({ mobile_phone: "+996500000111", student_email: "a@example.test" }), []);
  assert.deepEqual(rows({ mobile_phone: "+996500000222", student_email: "a@example.test" }), ["mobile_phone"]);
  assert.deepEqual(rows({ student_email: "a@example.test" }, { student_email: ["a@example.test", "conflict"] }), ["mobile_phone", "student_email"]);
});

test("значения словами: дата, страна по коду, «Да/Нет»; сравнение не зависит от записи", () => {
  assert.equal(anketaDisplay("date_of_birth", "2008-04-12"), "12.04.2008");
  assert.equal(anketaDisplay("desired_country_of_study", "MY"), "Малайзия");
  assert.ok(anketaSame("nationality", "KG", "Кыргызстан"));
  assert.equal(anketaDisplay("previous_visa_refusals", "No"), "Нет");
  assert.ok(anketaSame("date_of_birth", "12.04.2008", "2008-04-12"));
  assert.ok(!anketaSame("field_major", "Дизайн", "Право"));
});

test("«Сохранить» раздела: только изменённое, по одному, с версией из предыдущего ответа", async () => {
  const opened = [{ key: "student_first_name", value: "Нурай" }, { key: "student_last_name", value: "" }, { key: "english_level", value: "B1" }];
  const changes = anketaChanges(opened, { student_first_name: " Нурай ", student_last_name: "Тестова", english_level: "" });
  assert.deepEqual(changes, [
    { key: "student_last_name", decision: "confirm", value: "Тестова" },
    { key: "english_level", decision: "clear", value: "" },
  ]);
  const seen = [];
  const outcome = await saveAnketaChanges(changes, 3, async (change, revision) => { seen.push([change.key, revision]); return { status: "saved", revision: revision + 1 }; });
  assert.deepEqual(seen, [["student_last_name", 3], ["english_level", 4]]);
  assert.deepEqual(outcome, { saved: ["student_last_name", "english_level"], failed: null, unsent: [], revision: 5 });
});

test("отказ на середине не выдаётся за успех: что сохранено, что нет и что не отправлялось", async () => {
  const changes = ["student_first_name", "student_last_name", "english_level"].map((key) => ({ key, decision: "confirm", value: "x" }));
  for (const [send, status] of [
    [async (change, revision) => change.key === "student_last_name" ? { status: "stale" } : { status: "saved", revision: revision + 1 }, "stale"],
    [async (change, revision) => { if (change.key === "student_last_name") throw new Error("обрыв"); return { status: "saved", revision: revision + 1 }; }, "unavailable"],
  ]) {
    const outcome = await saveAnketaChanges(changes, 1, send);
    assert.deepEqual(outcome, { saved: ["student_first_name"], failed: { key: "student_last_name", status }, unsent: ["english_level"], revision: 2 });
  }
});

test("«да/нет» правится выбором: без изменения ничего не уходит, выбор «Да» отправляет Yes, пустой выбор - очистку", () => {
  const key = "scholarship_interest";
  assert.equal(anketaControl(key, ""), "yesno");
  for (const stored of ["Yes", "да", "No", "", "пока думает"]) {
    assert.deepEqual(anketaChanges([{ key, value: stored }], { [key]: anketaInputValue(key, stored) }), [], stored);
  }
  assert.equal(anketaInputValue(key, "да"), "Yes");
  assert.equal(anketaInputValue(key, "пока думает"), "пока думает", "свободный текст виден как записан");
  assert.deepEqual(anketaChanges([{ key, value: "" }], { [key]: "Yes" }), [{ key, decision: "confirm", value: "Yes" }]);
  assert.deepEqual(anketaChanges([{ key, value: "Yes" }], { [key]: "" }), [{ key, decision: "clear", value: "" }]);
});

test("дата в редакторе - ДД.ММ.ГГГГ, уходит ISO; свободный текст на месте даты не трогается", () => {
  const key = "desired_start_date";
  assert.equal(anketaInputValue(key, "2027-09-01"), "01.09.2027");
  assert.equal(anketaInputValue(key, "осень"), "осень");
  for (const stored of ["2027-09-01", "2027-9-1", "осень"]) {
    assert.deepEqual(anketaChanges([{ key, value: stored }], { [key]: anketaInputValue(key, stored) }), [], stored);
  }
  assert.deepEqual(anketaChanges([{ key, value: "2027-09-01" }], { [key]: "15.02.2028" }), [{ key, decision: "confirm", value: "2028-02-15" }]);
  assert.equal(anketaControl(key, "2027-09-01"), "line");
  assert.equal(anketaControl("english_level", "B1\nIELTS весной"), "long", "перенос строки не теряется");
});
