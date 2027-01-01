// «Добавить студента» без отдела продаж (миграция 281, решения владельца
// 16.10.2026). The form contract (payload builder, amounts, the China default,
// validation, the server-side re-parse and the error wording) and static
// checks of the migration text and its suite wiring. They supplement, never
// replace, the real-Postgres suite supabase/tests/platform_admissions_direct_student.sql
// (hooked after 281 in scripts/test-runners/test-postgres-authorization.sh).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

import {
  ADMISSIONS_DIRECT_CHINESE,
  ADMISSIONS_DIRECT_DEGREES,
  ADMISSIONS_DIRECT_EDUCATION_CURRENT,
  ADMISSIONS_DIRECT_ENGLISH,
  ADMISSIONS_DIRECT_NOTE_MAX,
  ADMISSIONS_DIRECT_UNSPECIFIED,
  CHINA_DEFAULT_COST,
  EMPTY_ADMISSIONS_DIRECT_DRAFT,
  admissionsDirectCaseHref,
  admissionsDirectNote,
  admissionsDirectNoteLimit,
  admissionsDirectPhone,
  admissionsDirectMessage,
  admissionsDirectServerField,
  amountToMinor,
  bishkekToday,
  buildAdmissionsDirectPayload,
  minorToAmount,
  parseAdmissionsDirectPayload,
} from "../src/lib/admissions-direct-student-contract.ts";
import * as contract from "../src/lib/admissions-direct-student-contract.ts";
import * as wording from "../src/lib/v3/wording.ts";
import * as pipelineSteps from "../src/lib/admissions-pipeline-steps.ts";

const require = createRequire(import.meta.url);
const source = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const migration = source("supabase/migrations/281_platform_admissions_direct_student.sql");
const suite = source("supabase/tests/platform_admissions_direct_student.sql");
const script = source("scripts/test-runners/test-postgres-authorization.sh");
// 27.11.2026 (дизайн «Главное и подробности»): форма — панель и три файла частей; проверки читают их вместе.
const drawer = ["AddStudent", "AddStudentDrawer", "AddStudentFields", "AddStudentMoney", "AddStudentDetails"]
  .map((name) => source(`src/components/staff/admissions/${name}.tsx`)).join("\n");
const page = source("src/app/(staff)/admissions-pipeline/page.tsx");
const directSource = source("src/lib/v3/admissions-direct-student-source.ts");

const draft = (overrides = {}) => ({ ...EMPTY_ADMISSIONS_DIRECT_DRAFT, firstName: "Айдай", country: "MY", ...overrides });

test("amounts: spaces and comma, two decimals, zero allowed", () => {
  assert.equal(amountToMinor("1 500"), 150000);
  assert.equal(amountToMinor("1500,5"), 150050);
  assert.equal(amountToMinor("1 500.25"), 150025);
  assert.equal(amountToMinor(""), "");
  assert.equal(amountToMinor("0"), 0);
  assert.equal(amountToMinor("0,00"), 0);
  assert.equal(amountToMinor("0.0"), 0);
  assert.equal(amountToMinor(" 0 "), 0);
  assert.equal(amountToMinor("00"), 0);
  assert.equal(amountToMinor("0.001"), null);
  assert.equal(amountToMinor("12.345"), null);
  assert.equal(amountToMinor("-5"), null);
  assert.equal(minorToAmount(0), "0");
  assert.equal(minorToAmount(150000), "1 500");
  assert.equal(minorToAmount(150050), "1 500,50");
});

test("China default cost is 1 500 USD (owner decision 16.10.2026)", () => {
  assert.deepEqual({ ...CHINA_DEFAULT_COST }, { amount: "1500", currency: "USD" });
  assert.match(drawer, /value === "CN" && untouched/u);
  // The value itself stands in the field; the note says only where it comes from.
  assert.match(drawer, /По умолчанию для Китая\./u);
  assert.doesNotMatch(drawer, /Можно изменить/u);
});

test("degrees come from the product wording", () => {
  assert.deepEqual([...ADMISSIONS_DIRECT_DEGREES], ["Фаундейшн", "Языковые курсы", "Диплом", "Бакалавриат", "Магистратура", "Докторантура"]);
});

test("a full draft builds the exact RPC payload", () => {
  const built = buildAdmissionsDirectPayload(draft({
    lastName: "Демо", phone: "+996 555 123 456", email: "aidai@example.invalid", birthDate: "2008-05-01", age: "40",
    parentRelation: "mother", parentFirstName: "Гульнара", parentPhone: "+996 700 000 001",
    country: "CN", degree: "Бакалавриат", program: "Computer Science", intake: "Сентябрь 2027",
    educationCurrent: "11 класс", english: "IELTS 6.0", chinese: "HSK 3",
    curator: "d0e07ebe-5fef-43c5-be1d-cba49471c550", stage: "documents",
    costAmount: "1 500", costCurrency: "USD", signedOn: "2026-09-01",
    payments: [{ amount: "500", currency: "USD", paidOn: "2026-09-05" }, { amount: "20 000", currency: "KGS", paidOn: "2026-09-10" }],
    note: "  Звонить после 18:00  ",
  }), "2026-10-16");
  assert.equal(built.ok, true);
  assert.deepEqual(built.payload, {
    student: { name: "Айдай Демо", firstName: "Айдай", lastName: "Демо", phone: "+996 555 123 456", email: "aidai@example.invalid", birthDate: "2008-05-01" },
    parent: { relation: "mother", firstName: "Гульнара", phone: "+996 700 000 001" },
    route: { country: "CN", degree: "Бакалавриат", program: "Computer Science", intake: "Сентябрь 2027" },
    education: { current: "11 класс", english: "IELTS 6.0", chinese: "HSK 3" },
    curatorMembershipId: "d0e07ebe-5fef-43c5-be1d-cba49471c550",
    pipelineStage: "documents",
    money: {
      cost: { amountMinor: 150000, currency: "USD" }, signedOn: "2026-09-01",
      payments: [{ amountMinor: 50000, currency: "USD", paidOn: "2026-09-05" }, { amountMinor: 2000000, currency: "KGS", paidOn: "2026-09-10" }],
    },
    note: "Звонить после 18:00",
  });
  assert.deepEqual(parseAdmissionsDirectPayload(built.payload), built.payload, "the server re-parse accepts the builder output");
});

test("a minimal draft: name and country, no curator, stage new", () => {
  const built = buildAdmissionsDirectPayload(draft({ age: "17" }), "2026-10-16");
  assert.equal(built.ok, true);
  assert.deepEqual(built.payload, {
    student: { name: "Айдай", firstName: "Айдай", age: 17 }, route: { country: "MY" },
    curatorMembershipId: null, pipelineStage: "new",
  });
});

test("the salesperson name goes into the case note (owner decision 27.11.2026)", () => {
  const with_ = (overrides) => buildAdmissionsDirectPayload(draft({ age: "17", ...overrides }), "2026-10-16");
  const both = with_({ salesName: "  Алия   Продажи ", note: "Звонить после 18:00" });
  assert.equal(both.ok, true);
  assert.equal(both.payload.note, "Продажник: Алия Продажи\nЗвонить после 18:00");
  assert.deepEqual(parseAdmissionsDirectPayload(both.payload), both.payload, "the server re-parse accepts the two-line note");
  const alone = with_({ salesName: "Алия" });
  assert.equal(alone.payload.note, "Продажник: Алия");
  const long = with_({ salesName: "А".repeat(81) });
  assert.equal(long.ok, false);
  assert.match(long.errors.salesName, /не больше 80/u);
  assert.equal(with_({ salesName: "Алия\tПродажи" }).payload?.note, "Продажник: Алия Продажи", "a tab is folded into a space");
  assert.equal(with_({ salesName: "Алия\u0007" }).ok, false, "control characters are refused");
  assert.match(drawer, /label="Продажник"/u);
});

test("the case note is built from the salesperson and the typed note: both, the name only, the note only, neither (review #1614)", () => {
  assert.equal(admissionsDirectNote("Алия", "Звонить после 18:00"), "Продажник: Алия\nЗвонить после 18:00");
  assert.equal(admissionsDirectNote("Алия", ""), "Продажник: Алия");
  assert.equal(admissionsDirectNote("", "Звонить после 18:00"), "Звонить после 18:00");
  assert.equal(admissionsDirectNote("", ""), "");
  // Blank values add nothing: no empty «Продажник: » line and no stray line break before or after.
  assert.equal(admissionsDirectNote("   ", "Звонить"), "Звонить");
  assert.equal(admissionsDirectNote("Алия", "  \n "), "Продажник: Алия");
  assert.equal(admissionsDirectNote(" \t ", "  "), "");
  // The name is folded to one line; the typed note keeps its own line breaks.
  assert.equal(admissionsDirectNote("  Алия \t  Продажи ", "Строка 1\nСтрока 2"), "Продажник: Алия Продажи\nСтрока 1\nСтрока 2");
});

test("the salesperson line and the typed note are checked apart; the 3 500 limit counts the «Продажник» line (review #1614)", () => {
  const built = (overrides) => buildAdmissionsDirectPayload(draft({ age: "17", ...overrides }), "2026-10-16");
  // A control character in the name alone is the name's error: the empty «Заметка» section must not open with a note error.
  const badName = built({ salesName: "Алия\u0007" });
  assert.equal(badName.ok, false);
  assert.match(badName.errors.salesName, /^Продажник: одной строкой/u);
  assert.equal(badName.errors.note, undefined, "the note is not blamed for the name");
  // A name that is too long is the name's error as well, even with a long note beside it.
  const longName = built({ salesName: "А".repeat(81), note: "Ж".repeat(3450) });
  assert.match(longName.errors.salesName, /не больше 80/u);
  assert.equal(longName.errors.note, undefined, "an invalid name is not counted in the note length");
  // A control character in the note alone is the note's error.
  const badNote = built({ salesName: "Алия", note: "Звонить\u0007" });
  assert.equal(badNote.errors.salesName, undefined, "the name is not blamed for the note");
  assert.equal(typeof badNote.errors.note, "string");
  // A note of 3 480 characters fits alone; the «Продажник: …» line and its line break push it over, and the message says so.
  const note = "Ж".repeat(3480);
  assert.equal(built({ note }).ok, true);
  const over = built({ salesName: "Алия Продажи", note });
  assert.equal(over.ok, false);
  assert.equal(over.errors.note, "Заметка вместе со строкой «Продажник» — не больше 3 500 символов.");
  assert.equal(over.errors.salesName, undefined, "the name itself is fine");
  // The edge: 11 («Продажник: ») + 12 (name) + 1 (line break) leave 3 476 characters for the typed note.
  assert.equal(admissionsDirectNoteLimit("Алия Продажи"), 3476);
  assert.equal(built({ salesName: "Алия Продажи", note: "Ж".repeat(3476) }).payload?.note.length, ADMISSIONS_DIRECT_NOTE_MAX);
  assert.equal(built({ salesName: "Алия Продажи", note: "Ж".repeat(3477) }).ok, false);
  // Without a name the plain limit and the plain message stay.
  assert.equal(built({ note: "Ж".repeat(3501) }).errors.note, "Заметка: не больше 3 500 символов.");
  assert.equal(built({ note: "Ж".repeat(3500) }).ok, true);
});

test("the note field limit agrees with the check: it shrinks by the «Продажник» line (review #1614)", () => {
  assert.equal(admissionsDirectNoteLimit(""), ADMISSIONS_DIRECT_NOTE_MAX);
  assert.equal(admissionsDirectNoteLimit("   "), ADMISSIONS_DIRECT_NOTE_MAX, "a blank name takes nothing");
  assert.equal(admissionsDirectNoteLimit("Алия"), 3484, "11 + 4 + the line break");
  assert.equal(admissionsDirectNoteLimit("  Алия   Продажи "), admissionsDirectNoteLimit("Алия Продажи"), "counted as the name goes into the note");
  assert.equal(admissionsDirectNoteLimit("А".repeat(80)), 3408);
  // The textarea takes its limit from the same function (no fixed 3 500 beside it).
  assert.match(drawer, /<textarea \{\.\.\.field\("note"\)\} name="note" rows=\{3\} maxLength=\{admissionsDirectNoteLimit\(draft\.salesName\)\}/u);
  assert.doesNotMatch(drawer, /name="note"[^>]*maxLength=\{3500\}/u);
});

/** `AddStudentDetails.tsx` вне сборки Next: настоящий файл, переведённый TypeScript; подменены только значки (в строке нужны слова). */
function addStudentDetails() {
  const path = "src/components/staff/admissions/AddStudentDetails.tsx";
  const code = ts.transpileModule(source(path), { fileName: path, compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
  } }).outputText;
  const stubs = {
    "@/components/icons": { Icon: () => null },
    "@/lib/admissions-direct-student-contract": contract,
    "@/lib/v3/wording": wording,
    "@/lib/admissions-pipeline-steps": pipelineSteps,
  };
  const loaded = { exports: {} };
  new Function("require", "module", "exports", code)((id) => {
    if (id in stubs) return stubs[id];
    if (id === "react" || id === "react/jsx-runtime") return require(id);
    throw new Error(`${path} imports ${id}: add it to the stubs or the allowed list`);
  }, loaded, loaded.exports);
  return loaded.exports;
}

test("«Этап и деньги» stays collapsed, so its row names a price the form filled in for China; a typed price has no such note (review #1614)", () => {
  const { sectionSummary } = addStudentDetails();
  const row = (overrides, costPrefilled) => sectionSummary("money", draft(overrides), costPrefilled).map((part) => part.text).join(" · ");
  // China: the form filled 1 500 USD in and nobody touched it. With migration 378 it replaces the price sales recorded.
  // Выбор Китая ставит и входной шаг его доски — «Сбор документов» (`cn.json`, 03.12.2026).
  const china = { country: "CN", stage: "documents", costAmount: minorToAmount(Number(CHINA_DEFAULT_COST.amount) * 100), costCurrency: CHINA_DEFAULT_COST.currency };
  assert.equal(row(china, true), "Сбор документов · 1 500 USD · по умолчанию для Китая");
  // The student typed a price (even the same one): shown as typed, without the note.
  assert.equal(row({ ...china, costAmount: "2 000" }, false), "Сбор документов · 2 000 USD");
  assert.equal(row(china, false), "Сбор документов · 1 500 USD");
  // No price, no note (a stale flag adds nothing); the stage and the other parts follow as before.
  assert.equal(row({ ...china, costAmount: "" }, true), "Сбор документов");
  assert.equal(row({ ...china, stage: "visa", signedOn: "2026-10-01" }, true), "Виза · 1 500 USD · по умолчанию для Китая · договор 01.10.2026");
  assert.equal(row({ country: "MY" }, false), "Новые", "other countries keep today's steps");
  // The drawer hands its «filled in, not touched» flag to the summary, and the flag drops when the price is typed.
  assert.match(drawer, /summary=\{sectionSummary\(section\.key, draft, costPrefilled\)\}/u);
  assert.match(drawer, /const setCost = \(key: "costAmount" \| "costCurrency", value: string\) => \{\s+setCostPrefilled\(false\);/u);
});

test("validation mirrors the database: required, shapes, money", () => {
  const errors = (overrides) => {
    const built = buildAdmissionsDirectPayload(draft(overrides), "2026-10-16");
    assert.equal(built.ok, false);
    return built;
  };
  assert.ok(errors({ firstName: " " }).errors.firstName);
  assert.ok(errors({ country: "" }).errors.country);
  assert.ok(errors({ phone: "12" }).errors.phone);
  assert.ok(errors({ email: "not-an-email" }).errors.email);
  assert.ok(errors({ birthDate: "2026-10-17" }).errors.birthDate);
  assert.ok(errors({ age: "4" }).errors.age);
  assert.ok(errors({ parentFirstName: "Мама" }).errors.parentRelation, "a parent needs mother or father");
  assert.ok(errors({ stage: "bogus" }).errors.stage);
  assert.equal(errors({ costAmount: "abc" }).errors.costAmount, "Сумма: число от 0, до двух знаков после запятой.");
  assert.equal(errors({ costAmount: "-1" }).errors.costAmount, "Сумма: число от 0, до двух знаков после запятой.");
  // Непомерно большая сумма — своими словами, как в остальных денежных формах (№53), и у стоимости, и у оплаты.
  for (const huge of ["1000000000001", "10 000 000 000,01", "999999999999999999"]) {
    assert.equal(errors({ costAmount: huge }).errors.costAmount, "Слишком большая сумма.", huge);
  }
  assert.deepEqual(errors({ payments: [{ amount: "100000000000", currency: "USD", paidOn: "2026-09-01" }] }).paymentErrors, ["Слишком большая сумма."]);
  const zero = buildAdmissionsDirectPayload(draft({
    costAmount: "0", costCurrency: "USD", payments: [{ amount: "0", currency: "USD", paidOn: "2026-09-01" }],
  }), "2026-10-16");
  assert.equal(zero.ok, true);
  assert.deepEqual(zero.payload.money, {
    cost: { amountMinor: 0, currency: "USD" },
  });
  assert.equal(zero.payload.money.payments, undefined, "a zero payment is not sent: no payment row for «received 0»");
  assert.deepEqual(parseAdmissionsDirectPayload(zero.payload), zero.payload);
  const mixed = buildAdmissionsDirectPayload(draft({ payments: [
    { amount: "0", currency: "", paidOn: "" }, { amount: "50", currency: "KGS", paidOn: "2026-09-01" },
  ] }), "2026-10-16");
  assert.equal(mixed.ok, true, "a zero row needs no currency or date");
  assert.deepEqual(mixed.payload.money.payments, [{ amountMinor: 5000, currency: "KGS", paidOn: "2026-09-01" }]);
  assert.equal(parseAdmissionsDirectPayload({ ...zero.payload, money: { cost: { amountMinor: 0, currency: "USD" },
    payments: [{ amountMinor: 0, currency: "USD", paidOn: "2026-09-01" }] } }), null, "the server refuses a zero payment");
  assert.equal(parseAdmissionsDirectPayload({ ...zero.payload, money: { cost: { amountMinor: -1, currency: "USD" } } }), null);
  assert.ok(errors({ costAmount: "0", costCurrency: "USD", payments: [{ amount: "1", currency: "USD", paidOn: "2026-09-01" }] }).errors.payments,
    "a positive payment still cannot exceed a zero cost in the same currency");
  assert.ok(errors({ costAmount: "100", payments: [{ amount: "200", currency: "USD", paidOn: "2026-09-01" }] }).errors.payments,
    "payments above the cost in its currency");
  assert.equal(buildAdmissionsDirectPayload(draft({ costAmount: "100", costCurrency: "USD",
    payments: [{ amount: "200", currency: "KGS", paidOn: "2026-09-01" }] }), "2026-10-16").ok, true,
    "another currency is a separate paid tranche, not an excess");
  assert.deepEqual(errors({ payments: [{ amount: "", currency: "USD", paidOn: "2026-09-01" }, { amount: "1", currency: "USD", paidOn: "2026-10-18" }] })
    .paymentErrors.map(Boolean), [true, true], "each payment row is checked");
  assert.equal(buildAdmissionsDirectPayload(draft({ birthDate: "2008-05-01", age: "abc" }), "2026-10-16").ok, true,
    "the age is ignored when the birth date is given");
});

test("review #1194 (6): a payment is dated today at the latest, as in 281", () => {
  const paidOn = (day) => buildAdmissionsDirectPayload(draft({ payments: [{ amount: "1", currency: "USD", paidOn: day }] }), "2026-10-16");
  assert.equal(paidOn("2026-10-16").ok, true, "today is accepted");
  assert.equal(paidOn("2026-10-17").ok, false, "tomorrow is refused");
  assert.equal(paidOn("2026-10-17").paymentErrors[0], "Укажите дату оплаты, не позже сегодняшнего дня.");
  assert.doesNotMatch(migration, /today \+ 1/u, "the database bound is today as well");
  assert.match(migration, /admissions_direct_date\(payment, 'paidOn', DATE '2000-01-01', today, 'paidOn'\)/u);
  // 27.11.2026: строки оплат — в AddStudentMoney.tsx, смену поля отдаёт `onPayment` панели (`setPayment`).
  assert.match(drawer, /max=\{bishkekToday\(\)\} onChange=\{\(e\) => onPayment\(index, "paidOn"/u);
  assert.match(drawer, /onPayment=\{setPayment\}/u, "the drawer hands setPayment to the payment rows");
});

test("the server re-parse refuses foreign keys and types", () => {
  const base = { student: { name: "Айдай" }, route: { country: "MY" }, curatorMembershipId: null, pipelineStage: "new" };
  assert.deepEqual(parseAdmissionsDirectPayload(base), base);
  assert.equal(parseAdmissionsDirectPayload({ ...base, salesOwner: "x" }), null);
  assert.equal(parseAdmissionsDirectPayload({ ...base, route: { country: "RU" } }), null);
  assert.equal(parseAdmissionsDirectPayload({ ...base, pipelineStage: "bogus" }), null);
  assert.equal(parseAdmissionsDirectPayload({ ...base, curatorMembershipId: "nope" }), null);
  assert.equal(parseAdmissionsDirectPayload({ ...base, money: { cost: { amountMinor: 1.5, currency: "USD" } } }), null);
  assert.equal(parseAdmissionsDirectPayload({ ...base, money: { cost: { amountMinor: 100, currency: "RUB" } } }), null);
  assert.equal(parseAdmissionsDirectPayload({ ...base, money: { payments: [] } }), null);
  assert.equal(parseAdmissionsDirectPayload({ ...base, student: { name: "А", age: 4 } }), null);
});

test("error wording: no codes, no long dashes, every server key maps to a field", () => {
  for (const result of [
    { status: "saved", studentCaseId: "x", state: "active" }, { status: "saved", studentCaseId: "x", state: "pending" },
    { status: "invalid", field: "paymentsExceedCost" }, { status: "invalid", field: "curator" }, { status: "invalid", field: null },
    { status: "forbidden" }, { status: "curator_forbidden" }, { status: "case_exists" }, { status: "lead_exists" },
    { status: "request_conflict" }, { status: "unavailable" }, { status: "saved", studentCaseId: "x", state: "pending", leadTaken: true },
  ]) {
    const message = admissionsDirectMessage(result);
    assert.ok(message.length > 0);
    assert.doesNotMatch(message, /[–—]|admissions_direct|PT409|42501/u);
  }
  const keys = [...migration.matchAll(/admissions_direct_invalid:([A-Za-z]+)/gu)].map((match) => match[1]);
  for (const key of new Set(keys)) {
    if (["payload", "student", "parent", "route", "education", "money", "reason", "importSource", "externalRef"].includes(key)) continue;
    assert.ok(admissionsDirectServerField(key), `server key ${key} maps to a form field`);
  }
  // Review #1194: the refusals say what to do next.
  assert.equal(admissionsDirectMessage({ status: "curator_forbidden" }),
    "Этого куратора вы назначить не можете. Выберите куратора своего отдела или оставьте «Без куратора».");
  // Delta review #1194 (3): the same words for the Admin and everyone else, without «попросите Admin».
  assert.equal(admissionsDirectMessage({ status: "lead_exists", leadId: null }),
    "Этот человек уже есть в продажах как открытый лид, например после звонка. Дело появится, когда продажи передадут его в поступление.");
  assert.doesNotMatch(admissionsDirectMessage({ status: "lead_exists" }), /Admin/u);
  // 378: открытый лид продаж взят в дело — ответ это называет; без поля слова прежние.
  assert.equal(admissionsDirectMessage({ status: "saved", studentCaseId: "x", state: "active", leadTaken: true }),
    "Лид из продаж перенесён в дело. Студент добавлен. Открываем дело.");
  assert.equal(admissionsDirectMessage({ status: "saved", studentCaseId: "x", state: "active" }), "Студент добавлен. Открываем дело.");
  assert.match(directSource, /receipt\.lead_taken === true \? \{ leadTaken: true \} : \{\}/u);
  assert.match(directSource, /error\.code === "42501" && message === "admissions_direct_curator_forbidden"\) return \{ status: "curator_forbidden" \}/u);
  // The way out of the refusal: a link to the lead, only when RLS shows this lead to this person: otherwise the card says «не найден».
  assert.match(directSource, /error\.code === "PT409" && message === "admissions_direct_lead_exists"\) \{[\s\S]*?from\("leads"\)\.select\("id"\)[\s\S]*?return \{ status: "lead_exists", leadId: visible && !visible\.error && visible\.data \? detail : null \}/u);
  assert.match(drawer, /result\.status === "lead_exists" && result\.leadId \?/u);
  assert.match(drawer, /\/profile\?id=\$\{encodeURIComponent\(result\.leadId\)\}/u);
  const copy = drawer.replace(/\/\*[\s\S]*?\*\//gu, "").replace(/^\s*\/\/.*$/gmu, "");
  assert.doesNotMatch(copy, /[–—]/u, "the drawer copy (outside code comments) has no long dashes");
});

test("migration 281: one permission, two commands, grants and the import guard", () => {
  assert.match(migration, /^BEGIN;/mu);
  assert.match(migration, /COMMIT;\s*$/u);
  assert.match(migration, /'case\.create\.direct'/u);
  assert.match(migration, /current_keys @> ARRAY\['case\.read\.full', 'task\.manage'\]::TEXT\[\]/u,
    "published into the roles that may curate");
  assert.match(migration, /GRANT EXECUTE ON FUNCTION platform\.create_admissions_student_case_v1\(UUID, UUID, JSONB\) TO authenticated;/u);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION platform\.import_admissions_student_case_v1\(UUID, UUID, TEXT, TEXT, JSONB, TEXT\) TO service_role;/u);
  assert.doesNotMatch(migration, /import_admissions_student_case_v1[^;]*TO authenticated/u);
  assert.match(migration, /REVOKE ALL ON FUNCTION platform_private\.create_admissions_student_case\(UUID, UUID, UUID, JSONB, TEXT, TEXT, TEXT\)\s+FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;/u);
  assert.match(migration, /'admissions-direct:'\|\|canonical_lead_id::TEXT/u, "the new intake origin");
  assert.match(migration, /SET lifecycle_state = 'converted'/u, "the lead is converted, never a sales lead");
  assert.doesNotMatch(migration, /INSERT INTO platform_private\.sales_register|INSERT INTO platform\.sales_admissions_handoffs/u,
    "no sales record and no sales handoff");
  assert.doesNotMatch(migration, /DISABLE\s+(?:ROW LEVEL SECURITY|TRIGGER)|session_replication_role/iu);
  for (const signature of [
    "platform_private.staff_can_take_needs_curator_case(uuid,uuid,uuid)",
    "private.assign_case_curator_v1(uuid,uuid,uuid,uuid,text)",
    "platform_private.admissions_attention_flags(uuid)",
    "platform_private.assign_student_case_curator_authorized_e1(uuid,uuid,uuid,text,uuid,uuid,uuid,uuid)",
    "platform_private.marketing_cohort(uuid,date,date)",
    "platform.create_manual_sales_lead(uuid,uuid,text,text,text,text,uuid,text,text,date)",
    "platform.receive_website_lead(uuid,uuid,uuid,text,text,integer,text,text,boolean,text,jsonb,jsonb)",
  ]) {
    assert.ok(migration.includes(`('${signature}', '`), `${signature} is md5-anchored`);
  }
});

test("review #1194 (1, 2): canonical identity path, one person one card, canonical анкета values", () => {
  const create = migration.match(/CREATE FUNCTION platform_private\.create_admissions_student_case\(([\s\S]+?)\n\$\$;/u)?.[1] ?? "";
  assert.ok(create.length > 0);
  assert.match(create, /platform_private\.create_or_link_client\(p_organization_id, student_name, email_raw, phone_norm,\s*'evo_admissions', 'client', p_request_id::TEXT, evidence, observed,/u);
  assert.match(create, /platform_private\.create_or_link_lead\(p_organization_id, client_id_value, NULL, 'new',\s*'admissions_direct', 'evo_admissions', 'lead', p_request_id::TEXT, evidence, observed,/u);
  assert.doesNotMatch(create, /INSERT INTO platform\.(?:clients|leads)\b/u, "no identity row is written past the canonical path");
  assert.match(create, /RAISE EXCEPTION 'admissions_direct_lead_exists' USING ERRCODE = 'PT409', DETAIL = open_lead_id::TEXT;/u);
  assert.match(create, /'status', 'lead_exists'/u, "the import reports an open lead");
  assert.match(create, /'status', 'case_exists'/u, "the import reports an open case");
  assert.match(create, /hashtextextended\('manual-lead-contact:' \|\| p_organization_id::TEXT \|\| ':' \|\| lock_value, 0\)/u,
    "the contact locks of create_manual_sales_lead");
  assert.doesNotMatch(create, /'desired_start_date'/u, "the intake text never lands in the date field");
  assert.match(create, /platform_private\.normalize_student_profile_field_value\(field\.key, field\.value\)/u);
});

test("review #1194 (3, 5): Admin-authored waiting cases and the curator options", () => {
  assert.match(migration, /OR \(author\.is_system_admin\s+AND platform_private\.admissions_direct_own_department_scope\(p_organization_id, p_membership_id, k\.key\)\)/u);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION platform\.admissions_direct_curator_options_v1\(UUID\) TO authenticated;/u);
  assert.match(page, /canAddStudent && assignsCurators \? readAdmissionsDirectCuratorOptions\(actor\) : Promise\.resolve\(null\)/u);
  assert.match(page, /kind: "choose", options: addCurators\.options, withoutCurator: addCurators\.withoutCurator/u);
  assert.match(drawer, /\{curator\.withoutCurator \? <option value="">Без куратора: ждёт назначения<\/option>/u,
    "«Без куратора» only when the actor may leave the case waiting");
  assert.match(directSource, /rpc\("admissions_direct_curator_options_v1"/u);
});

test("the real-Postgres suite is hooked by name after 281", () => {
  assert.match(script, /\*_platform_admissions_direct_student\.sql \]\]; then[\s\S]*?-f \/workspace\/supabase\/tests\/platform_admissions_direct_student\.sql/u);
  assert.match(suite, /N281_ADMISSIONS_DIRECT_STUDENT_SUITE_PASSED/u);
  assert.match(suite, /ROLLBACK;\s*$/u);
});

test("the board offers «Добавить студента» only to permitted roles", () => {
  assert.match(page, /const canAddStudent = !isStaffPreview\(actor\) && staffHasPermission\(actor, "case\.create\.direct"\);/u);
  assert.match(page, /kind: "self", membershipId: actor\.membershipId/u);
  assert.match(drawer, /data-testid="v3-admissions-add-student"/u);
  assert.match(drawer, /router\.push\(admissionsDirectCaseHref\(answer\)\)/u, "success opens the new case");
  assert.equal(admissionsDirectCaseHref({ studentCaseId: "c1", state: "active" }), "/profile?case=c1");
  assert.equal(admissionsDirectCaseHref({ studentCaseId: "c2", state: "pending" }), "/profile?view=needs_curator&open=c2",
    "a case without a curator opens where it gets one");
});

test("bishkekToday is UTC+6", () => {
  assert.equal(bishkekToday(new Date("2026-10-16T18:30:00Z")), "2026-10-17");
  assert.equal(bishkekToday(new Date("2026-10-16T17:59:00Z")), "2026-10-16");
});

// --- Delta review #1194, round 1 ----------------------------------------------

test("delta review #1194 (1): one phone form, E.164, the same rule as admissions_direct_phone in 281", () => {
  for (const [input, expected] of [
    ["+996 777 281 999", "+996777281999"], ["+996-777-28-19-99", "+996777281999"], ["996777281999", "+996777281999"],
    ["996 777 281 999", "+996777281999"], ["0777 281 999", "+996777281999"], ["0777281999", "+996777281999"],
    ["(0777) 28-19-99", "+996777281999"], ["+996 0777 281 999", "+996777281999"], ["00996 777 281 999", "+996777281999"],
    ["+7 701 123 45 67", "+77011234567"], ["007 701 123 45 67", "+77011234567"], ["+60 12-345 6789", "+60123456789"],
    ["777 281 999", null], ["8 701 123 45 67", null], ["77011234567", null], ["+996 777 28 19", null], ["+996 777 281 9999", null],
    ["+0 555 123 456", null], ["+", null], ["12", null], ["+996 777 281 999 доб. 1", null],
  ]) {
    assert.equal(admissionsDirectPhone(input), expected, input);
  }
  const phoneError = (value) => buildAdmissionsDirectPayload(draft({ phone: value }), "2026-10-16");
  assert.equal(phoneError("0777 281 999").ok, true, "the national Kyrgyz form is accepted (the database makes it +996…)");
  assert.equal(phoneError("777 281 999").errors.phone,
    "Телефон с кодом страны, например +996 555 123 456. Номер Кыргызстана можно и так: 0555 123 456.");
  assert.ok(buildAdmissionsDirectPayload(draft({ parentRelation: "father", parentPhone: "8 701 123 45 67" }), "2026-10-16").errors.parentPhone);
  // The database decides with the same rule and matches every spelling another intake may have stored.
  const create = migration.match(/CREATE FUNCTION platform_private\.create_admissions_student_case\(([\s\S]+?)\n\$\$;/u)?.[1] ?? "";
  assert.match(create, /phone_norm := platform_private\.admissions_direct_phone\(phone_raw\);/u);
  assert.match(create, /parent_phone_norm := platform_private\.admissions_direct_phone\(parent_phone\);/u);
  assert.match(create, /phone_keys := platform_private\.admissions_direct_phone_keys\(phone_norm\);/u);
  assert.equal([...create.matchAll(/cl\.normalized_phone = ANY \(phone_keys\)/gu)].length, 3,
    "the open case, the open lead and the duplicate candidate match every spelling");
  assert.match(create, /unnest\(phone_keys \|\| ARRAY\[email_norm\]\)/u, "the contact locks cover every spelling");
  assert.doesNotMatch(create, /cl\.normalized_phone = phone_norm\)/u, "no exact-spelling-only match is left");
  assert.match(create, /\('mobile_phone', phone_norm, 'phone'\)/u, "the анкета gets the E.164 form");
  assert.match(drawer, /name="parentPhone" type="tel"[^>]*\s+placeholder="\+996 555 123 456"/u);
});

test("delta review #1194 (4): the contract date is today at the latest, as in 281; an advance stays valid", () => {
  const signed = (day, payments = []) => buildAdmissionsDirectPayload(draft({ signedOn: day, payments }), "2026-10-16");
  assert.equal(signed("2026-10-16").ok, true, "today is accepted");
  assert.equal(signed("2026-10-17").errors.signedOn, "Укажите дату договора, не позже сегодняшнего дня.");
  assert.equal(signed("2099-01-01").ok, false, "the review's 2099 contract is refused");
  assert.equal(signed("2026-10-10", [{ amount: "100", currency: "USD", paidOn: "2026-10-01" }]).ok, true,
    "a payment before the signing day is an advance");
  assert.match(migration, /signed_on := platform_private\.admissions_direct_date\(money, 'signedOn', DATE '2000-01-01', today, 'signedOn'\);/u);
  assert.match(drawer, /name="signedOn" type="date" max=\{bishkekToday\(\)\}/u);
});

test("delta review #1194 (2): a «Ждут куратора» reader is not offered what the database refuses", () => {
  const html = new Map(JSON.parse(execFileSync(process.execPath,
    [fileURLToPath(new URL("./e2e/case-static-render.cjs", import.meta.url)), "--json"],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })).map((surface) => [surface.name, surface.html]));
  const page = html.get("assign-only");
  const words = page.replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ");
  assert.doesNotMatch(page, /data-testid="v3-case-task"/u, "no «Задача по делу»");
  assert.doesNotMatch(words, /Добавить заметку/u, "no note composer");
  assert.match(page, /data-testid="v3-case-tasks-forbidden"[^>]*>Нет доступа к задачам этого дела\.</u);
  assert.doesNotMatch(page, /v3-case-help|Обращения студента/u, "блока обращений в карточке сотрудника больше нет");
  // The overview has no feed at all (03.12.2026): the journal line lives on «История».
  assert.doesNotMatch(words, /Лента|Нет доступа к журналу этого дела/u, "no feed on the overview");
  assert.doesNotMatch(page, /data-testid="v3-case-feed/u);
  assert.doesNotMatch(words, /Обновите страницу/u, "no retry advice that cannot help");
  // The same page for a curator with the case keeps both actions.
  assert.match(html.get("curator"), /data-testid="v3-case-task"/u);
  // Notes are written on «История» now, not on the overview.
  assert.doesNotMatch(html.get("curator").replace(/<[^>]+>/gu, " "), /Добавить заметку/u);
  // The page knows the reader from the 42501 snapshot and does not read what the reader may not see.
  const profileSource = source("src/lib/v3/profile-source.ts");
  const workSource = source("src/lib/v3/case-work-source.ts");
  const profilePage = source("src/app/(staff)/profile/page.tsx");
  assert.match(profileSource, /assignOnly: data\.assignOnly,/u);
  assert.match(workSource, /assignOnly \? FORBIDDEN : readCaseTasks\(actor, target\)/u);
  assert.match(profilePage, /assignOnly: view\?\.details\.assignOnly === true/u);
  // «История» for that reader: no journal read (it answers this reader with an error), an honest line instead.
  assert.match(profileSource, /activity && caseId && !assignOnly && staffPresentationCan\(actor, "admissions\.read"\)/u);
  assert.match(profileSource, /assignOnly \? Object\.freeze\(\{ \.\.\.core\.profile, timeline: \[\], timelineForbidden: true \}\)/u);
  assert.match(source("src/components/staff/profile/tabs.tsx"),
    /profile\.timelineForbidden \? \(\s*<li[^>]*data-testid="v3-history-forbidden">Нет доступа к журналу этого дела\.<\/li>/u);
});

test("delta review #1194 (5): 281 is still the next free number on main", () => {
  // Re-checked before every push (git ls-tree origin/main supabase/migrations); issue #1195 plans its own
  // migration «281»: whichever lands second takes the next free number (docs/PLAN_CHANGES.md).
  assert.match(source("docs/PLAN_CHANGES.md"), /#1195[\s\S]{0,400}следующий\s+свободный\s+номер/u);
});

// --- Delta review #1194, round 2 ----------------------------------------------

test("delta review #1194 r2 (1, 3): 9-digit key, and a phone with other signs is refused, as in the form", () => {
  assert.match(migration, /'9960' \|\| substr\(p_canonical, 5\), substr\(p_canonical, 5\)\]/u,
    "a Kyrgyz number's keys include the bare 9 digits a manual or website lead stores");
  assert.match(migration, /IF p_value IS NULL OR p_value !~ '\^\[\[:space:\]\]\*\\\+\?\[0-9\[:space:\]\(\)\.-\]\+\$' THEN RETURN NULL; END IF;/u,
    "admissions_direct_phone refuses anything but digits, one leading «+», spaces and ( ) . -");
  for (const input of ["+7 701 123 45 67 доб. 2", "0555 281 999 (мама)", "тел. 0555281999", "0555/281/999", "+996+555281999"]) {
    assert.equal(admissionsDirectPhone(input), null, input);
  }
  assert.equal(admissionsDirectPhone(" +996 (555) 28-19.99 "), "+996555281999");
  assert.equal(admissionsDirectPhone("0555\u00a0281\u00a0999"), "+996555281999", "a no-break space is a space, as [[:space:]] in 281");
});

test("study, English and Chinese are lists; the empty choice is omitted", () => {
  assert.equal(ADMISSIONS_DIRECT_UNSPECIFIED, "— не указано —");
  for (const label of ADMISSIONS_DIRECT_EDUCATION_CURRENT) assert.ok(label.length <= 100, label);
  for (const label of ADMISSIONS_DIRECT_ENGLISH) assert.ok(label.length <= 60, label);
  for (const label of ADMISSIONS_DIRECT_CHINESE) assert.ok(label.length <= 40, label);
  assert.ok(ADMISSIONS_DIRECT_EDUCATION_CURRENT.includes("Окончил школу"));
  assert.ok(ADMISSIONS_DIRECT_EDUCATION_CURRENT.includes("Магистратура"));
  assert.ok(ADMISSIONS_DIRECT_ENGLISH.includes("IELTS 6.0"));
  assert.ok(ADMISSIONS_DIRECT_CHINESE.includes("HSK 3"));
  const empty = buildAdmissionsDirectPayload(draft({ educationCurrent: "", english: "", chinese: "" }), "2026-10-16");
  assert.equal(empty.ok, true);
  assert.equal(empty.payload.education, undefined);
  const wrong = buildAdmissionsDirectPayload(draft({ educationCurrent: "аспирантура", english: "fluent", chinese: "HSK 7" }), "2026-10-16");
  assert.equal(wrong.ok, false);
  assert.equal(wrong.errors.educationCurrent, "Выберите, где учится сейчас, из списка.");
  assert.equal(wrong.errors.english, "Выберите уровень английского из списка.");
  assert.equal(wrong.errors.chinese, "Выберите уровень китайского из списка.");
  const base = { student: { name: "Айдай" }, route: { country: "MY" }, curatorMembershipId: null, pipelineStage: "new" };
  assert.equal(parseAdmissionsDirectPayload({ ...base, education: { current: "11 класс" } }).education.current, "11 класс");
  assert.equal(parseAdmissionsDirectPayload({ ...base, education: { current: "аспирантура" } }), null);
  assert.equal(parseAdmissionsDirectPayload({ ...base, education: { english: "B2" } }).education.english, "B2");
  assert.equal(parseAdmissionsDirectPayload({ ...base, education: { chinese: "HSK 9" } }), null);
  // 27.11.2026 (AddStudentFields.tsx): «Где учится сейчас» — свой список, английский и китайский — один цикл по `levels`;
  // у каждого из трёх списков пустой вариант «не указано».
  assert.match(drawer, /<select \{\.\.\.field\("educationCurrent"\)\} name="educationCurrent" className=\{FIELD_CLS\}/u);
  assert.match(drawer, /\{ key: "english", label: "Английский", options: ADMISSIONS_DIRECT_ENGLISH \}/u);
  assert.match(drawer, /\{ key: "chinese", label: "Китайский", options: ADMISSIONS_DIRECT_CHINESE \}/u);
  assert.match(drawer, /<select \{\.\.\.field\(key\)\} name=\{key\} className=\{FIELD_CLS\}[\s\S]{0,120}<option value="">\{ADMISSIONS_DIRECT_UNSPECIFIED\}<\/option>/u);
  assert.equal(drawer.match(/<option value="">\{ADMISSIONS_DIRECT_UNSPECIFIED\}<\/option>/gu)?.length, 2, "one for «Где учится сейчас», one shared by the two language lists");
  assert.doesNotMatch(drawer, /name="educationCurrent"[\s\S]{0,80}<input/u);
  assert.match(drawer, /name="program"/u);
  assert.match(drawer, /name="intake"/u);
});

test("migration 361 allows a zero amount without touching 281 or manual finance commands", () => {
  const zero = source("supabase/migrations/361_platform_admissions_direct_amount_zero.sql");
  assert.match(migration, /raw !~ '\^\[1-9\]\[0-9\]\{0,12\}\$'/u, "281 stays positive-only; 361 is the forward change");
  assert.match(zero, /^BEGIN;/mu);
  assert.match(zero, /COMMIT;\s*$/u);
  assert.match(zero, /raw !~ '\^\(0\|\[1-9\]\[0-9\]\{0,12\}\)\$'/u);
  assert.match(zero, /CHECK \(amount_minor >= 0\)/u);
  assert.match(zero, /raw = '0' AND p_label IS DISTINCT FROM 'cost'/u, "zero only for the cost; a payment stays positive");
  assert.doesNotMatch(zero.replace(/--[^\n]*/gu, ""), /payment_events/u, "the payment_events CHECK stays amount_minor > 0");
  assert.match(zero, /a361_already_applied/u);
  assert.match(zero, /a361_anchor_drift/u);
  assert.doesNotMatch(zero, /GRANT EXECUTE[\s\S]*TO authenticated/u);
  const sql = zero.replace(/--[^\n]*/gu, "");
  assert.doesNotMatch(sql, /create_payment_obligation|record_case_payment|accepted_amount_minor/u);
  assert.match(source("src/components/staff/profile/case-money-view.ts"), /if \(cost <= BigInt\(0\)\) return null/u);
  assert.match(source("src/components/portal/admission/PaymentsView.tsx"), /group\.amountMinor > 0 \? Math\.min/u);
  assert.match(source("src/lib/portal/payment-rows.ts"), /attach: canUpload && amountMinor > 0/u);
});

test("delta review #1194 r2 (2): manual sales leads and website enquiries match every spelling, body-only", () => {
  assert.match(migration, /CREATE FUNCTION platform_private\.person_phone_match_keys\(p_value TEXT\)\nRETURNS TEXT\[\] LANGUAGE SQL IMMUTABLE SET search_path = ''/u);
  assert.match(migration, /platform_private\.person_phone_match_keys\(TEXT\),\n  platform_private\.admissions_direct_object/u,
    "the helper is revoked from every client role with the other helpers");
  const replaced = (signature) => [...migration.matchAll(/SELECT pg_temp\.a281_replace\(\n  '([^']+)',/gu)]
    .filter((m) => m[1] === signature).length;
  assert.equal(replaced("platform.create_manual_sales_lead(uuid,uuid,text,text,text,text,uuid,text,text,date)"), 2);
  assert.equal(replaced("platform.receive_website_lead(uuid,uuid,uuid,text,text,integer,text,text,boolean,text,jsonb,jsonb)"), 2);
  assert.match(migration, /unnest\(platform_private\.person_phone_match_keys\(contact_phone\)\|\|ARRAY\[contact_email\]\) value/u,
    "the manual contact locks cover every spelling");
  assert.match(migration, /c\.normalized_phone=ANY\(platform_private\.person_phone_match_keys\(contact_phone\)\)\)\$new\$, 2\);/u,
    "both manual matches (the duplicate check and its lead) use the keys");
  assert.match(migration, /IF matching_clients<>1 THEN matching_clients:=0; resolved_client:=NULL; END IF;/u,
    "the website joins only one client in another spelling and never answers unavailable for it");
  assert.doesNotMatch(migration, /CREATE (?:OR REPLACE )?FUNCTION platform\.(?:create_manual_sales_lead|receive_website_lead)\b/u,
    "no signature, grant or return shape is redefined");
  assert.match(suite, /'D5: after a direct case on \+996555281001 a manual sales lead in any spelling of the number is a duplicate'/u);
  assert.match(suite, /'D1: a sales lead stored as the bare 9 digits 555281555 is found from \+996 555 281 555 and from 0555 281 555'/u);
  assert.match(suite, /'D6: the import refuses a phone or parent phone with letters or other signs'/u);
});

test("migration 378: the staff command takes an open sales lead instead of refusing; the import still reports it", () => {
  const takes = source("supabase/migrations/378_platform_admissions_direct_takes_open_lead.sql");
  // Самопроверяемая замена: каждый якорь ровно один раз, повтор — отказ.
  assert.match(takes, /a378_anchor_drift:%/u);
  assert.match(takes, /IF position\('lead_taken' IN original\) > 0 THEN\s+RAISE EXCEPTION 'a378_already_applied';/u);
  assert.match(takes, /\$o3\$    RAISE EXCEPTION 'admissions_direct_lead_exists' USING ERRCODE = 'PT409', DETAIL = open_lead_id::TEXT;\n  END IF;\$o3\$/u, "the refusal of the staff command is the replaced anchor");
  assert.match(takes, /lead_taken := TRUE;/u);
  assert.doesNotMatch(takes, /'status', 'lead_exists'/u, "the import branch (lead_exists report) is not touched");
  // Взятый лид: его клиент и сам лид, без новых клиента, лида и кандидатов в дубли.
  assert.match(takes, /IF lead_taken THEN\n    client_id_value := open_lead_client_id;\n    lead_id_value := open_lead_id;\n  ELSE/u);
  assert.match(takes, /SELECT l\.id, l\.client_id INTO open_lead_id, open_lead_client_id/u);
  // Условия продажи дополняются (revision + 1), направление интереса не стирается.
  assert.match(takes, /ON CONFLICT \(lead_id\) DO UPDATE SET[\s\S]*?revision = platform_private\.lead_sale_conditions\.revision \+ 1/u);
  // Поверх записанного продажами ложатся только заполненные значения формы: результат нормализатора несёт пустые
  // умолчания и стёр бы название услуги, оплату, заметки и (при форме с одной датой) цену продаж.
  assert.match(takes, /platform_private\.lead_sale_conditions\.fields \|\| jsonb_strip_nulls\(jsonb_build_object\(\s+'service_cost_minor', cost_minor::TEXT, 'service_cost_currency', cost_currency,\s+'signing_date', to_char\(signed_on, 'YYYY-MM-DD'\)\)\)\),\s+revision = /u);
  assert.doesNotMatch(takes, /\|\| EXCLUDED\.fields/u, "the normalizer's blank defaults must not overwrite what sales recorded");
  assert.match(takes, /COALESCE\(CASE direction WHEN 'EUROPE' THEN 'EU' ELSE direction END, l\.interest_direction\)/u);
  assert.match(takes, /'lead_taken', lead_taken,/u);
  assert.doesNotMatch(takes, /GRANT|REVOKE|SECURITY INVOKER/u, "rights and owner stay as 281 left them");
});
