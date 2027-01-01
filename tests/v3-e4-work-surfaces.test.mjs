// Э4 (27.09.2026): Lead 360 как рабочая карточка и «Отчёт продаж» без коробок.
// Синтетические данные: имена, суммы и записи выдуманы, записей EVO здесь нет.
// Чистая логика — прямо из модулей; страницы — настоящие компоненты статического
// рендера (tests/e2e/numbers-static-render.cjs --json-e4).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { LEAD_CABINET_ID } from "../src/components/staff/profile/lead-cabinet-view.ts";
import {
  LEAD_GATE_ANCHOR, LEAD_STEP_DRAWER_ID, contractWorkspaceWritable, handoffGateForms, hasHandoffGateForms, leadDay, leadFeed,
  leadGroupSummaries, leadLastContact, leadMoment, leadPrimaryAction, leadSaleHref,
} from "../src/components/staff/profile/lead-work-view.ts";
import { profileTabAccess, resolveTab, tabsFor } from "../src/components/staff/profile/types.ts";
import {
  SALES_NO_REMAINDER_TEXT, SALES_STATUS_MISSING_TEXT, groupSalesLabels, managersWord, recordsDative, recordsWord, salesImportFlagText, salesLabelGroupOf, salesManualReview,
  salesDay, salesDayParts, salesMoneySummary, salesPeriodSteps, salesRowContractPaid, salesRowNoRemainder, salesRowPaidTotal, salesRowRemainder, salesRowReview,
  salesSummaryBasis, salesWord,
} from "../src/lib/sales-register-view.ts";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
// «Отчёт продаж»: чтения, слова сумм, строка фильтров и переключатель периода общие у прежнего и «Нового вида» и лежат в своих файлах
// (27.10.2026, вынесены из `SalesRegisterView.tsx` без изменений): прежний вид — это все они вместе.
const salesView = () => ["src/components/staff/SalesRegisterView.tsx", "src/lib/v3/sales-register-page.ts", "src/lib/sales-register-money-view.ts", "src/components/staff/sales-report/SalesReportToolbar.tsx", "src/components/staff/sales-report/SalesPeriodStepper.tsx"].map(read).join("\n");
const text = (html) => html.replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ").trim();
/** Сплошной красный — класс `bg-accent` кнопки главного действия (не `bg-accent-weak`, не `hover:`). */
const solidRed = (html) => html.match(/(?<![\w:-])bg-accent(?![\w-])/gu)?.length ?? 0;
const LEAD = "dddddddd-3333-4333-8333-000000000001";

test("Lead 360: one main action by state — step, sale for «Потенциальный клиент», a neutral case after the handoff", () => {
  const base = { leadId: LEAD, stage: "no_answer", handedOff: false, caseHref: null, canManageWorkflow: true, canRegisterSale: true };
  assert.deepEqual(leadPrimaryAction(base), { kind: "step" });
  assert.deepEqual(leadPrimaryAction({ ...base, stage: "potential" }), { kind: "sale", href: leadSaleHref(LEAD) });
  assert.equal(leadSaleHref(LEAD), `/finance?tab=sales&new=true&lead=${LEAD}`);
  // Без права записывать продажи у «Потенциального клиента» — снова шаг; без права вести лид — ничего.
  assert.deepEqual(leadPrimaryAction({ ...base, stage: "potential", canRegisterSale: false }), { kind: "step" });
  assert.equal(leadPrimaryAction({ ...base, canManageWorkflow: false, canRegisterSale: false }), null);
  // После передачи — только «Открыть дело», и только тому, кому дело открывается.
  assert.deepEqual(leadPrimaryAction({ ...base, handedOff: true, caseHref: "/profile?case=x" }), { kind: "case", href: "/profile?case=x" });
  assert.equal(leadPrimaryAction({ ...base, stage: "potential", handedOff: true }), null);
  assert.equal(LEAD_STEP_DRAWER_ID, "lead-next-step");
  // Группа «Кабинет студента» (срез 3, 04.12.2026) держит прежнее место «Доступа к порталу», но якорь у неё свой.
  assert.equal(LEAD_CABINET_ID, "lead-cabinet");
});

test("Lead 360: the gate forms group follows the same check as the forms, and a preview writes nothing", () => {
  const gate = { contractConfirmed: false, firstPaymentReceivedDate: null, canConfirmContract: true, canConfirmFirstPayment: true,
    canOverrideGate: true, normalHandoffAllowed: false };
  assert.deepEqual(handoffGateForms(gate, false), { contract: true, payment: false, override: true });
  assert.deepEqual(handoffGateForms({ ...gate, contractConfirmed: true }, false), { contract: false, payment: true, override: true });
  assert.deepEqual(handoffGateForms({ ...gate, contractConfirmed: true, firstPaymentReceivedDate: "2026-09-17", normalHandoffAllowed: true }, false),
    { contract: false, payment: false, override: false });
  assert.deepEqual(handoffGateForms(gate, true), { contract: false, payment: false, override: false });
  assert.equal(hasHandoffGateForms(gate, false), true);
  assert.equal(hasHandoffGateForms(gate, true), false);
  assert.equal(LEAD_GATE_ANCHOR, "handoff-confirm");
});

test("Lead 360 (Э8.4): «Изменить» leads to the contract workflow only when its write flags open a form there", () => {
  const readOnly = { canManageTemplates: false, canGenerateContract: false, canReviewContract: false, canManagePostContract: false,
    canReviewReport: false, drafts: [{ status: "draft" }], reports: [{ status: "draft" }] };
  assert.equal(contractWorkspaceWritable(readOnly), false, "a readable workflow alone is nothing to change");
  for (const flag of ["canManageTemplates", "canGenerateContract", "canManagePostContract"]) {
    assert.equal(contractWorkspaceWritable({ ...readOnly, [flag]: true }), true, flag);
  }
  // Проверка — только у черновика: проверенный договор и отчёт изменить нечем.
  assert.equal(contractWorkspaceWritable({ ...readOnly, canReviewContract: true }), true);
  assert.equal(contractWorkspaceWritable({ ...readOnly, canReviewContract: true, drafts: [{ status: "approved" }] }), false);
  assert.equal(contractWorkspaceWritable({ ...readOnly, canReviewReport: true }), true);
  assert.equal(contractWorkspaceWritable({ ...readOnly, canReviewReport: true, reports: [] }), false);
  const parts = read("src/components/staff/profile/LeadWorkParts.tsx");
  assert.match(parts, /const contractWritable = !preview && actor\.presentationRole !== "sales" && draft\.access\.contract\s+&& draft\.contract !== null && contractWorkspaceWritable\(draft\.contract\.workspace\);/u);
});

test("Lead 360 (Э8.4): «Договор и оплата» exists for whoever has the gate forms, without opening the case's finances", () => {
  const none = { documents: false, finance: false, studentProfile: false, contract: false };
  const keys = (student, access) => tabsFor(student, access, false).map((tab) => tab.key);
  // Лид без дела: вкладка — только с формами подтверждения вручную; пустая вкладка с одной фразой «дела пока нет» не нужна.
  assert.ok(!keys(false, profileTabAccess(none, { financeConfirm: false, gateForms: false })).includes("money"));
  assert.ok(keys(false, profileTabAccess(none, { financeConfirm: false, gateForms: true })).includes("money"));
  assert.equal(resolveTab("money", false, profileTabAccess(none, { financeConfirm: false, gateForms: false }), false), "overview");
  // «История» — журнал дела: у лида без дела её нет (события лида — «Лента» на «Обзоре»); «Анкета» — только с содержимым.
  assert.ok(!keys(false, profileTabAccess(none, { financeConfirm: false, gateForms: false })).includes("history"));
  // У читающего без права на дело (продажи у переданного лида, п. 42 проверки 31.12) вкладки тоже нет: журнал ему не
  // отвечает, а «Событий нет» было бы неправдой. Тот, кто дело читает, видит «Историю».
  const studentAccess = profileTabAccess({ ...none, studentProfile: true }, { financeConfirm: false, gateForms: false });
  assert.ok(tabsFor(true, studentAccess, true).some((tab) => tab.key === "history"));
  assert.ok(!keys(true, studentAccess).includes("history"));
  assert.equal(resolveTab("history", true, studentAccess, false), "overview", "an old ?tab=history address opens the overview");
  assert.ok(!tabsFor(false, none, false, false).some((tab) => tab.key === "anketa"));
  assert.ok(tabsFor(false, none, false, true).some((tab) => tab.key === "anketa"));
  // Переданный лид (есть дело): без прав на финансы и договор вкладки нет, пока нет форм подтверждения.
  assert.ok(!keys(true, profileTabAccess(none, { financeConfirm: false, gateForms: false })).includes("money"));
  const withForms = profileTabAccess(none, { financeConfirm: false, gateForms: true });
  assert.ok(keys(true, withForms).includes("money"));
  assert.equal(withForms.finance, false, "the gate forms never widen finance access");
  assert.equal(resolveTab("money", true, withForms, false), "money");
  assert.equal(resolveTab("contract", true, withForms, false), "overview", "the contract alias still needs contract access");
  assert.equal(profileTabAccess(none, { financeConfirm: true, gateForms: false }).finance, true);
});

test("Lead 360: group lines, the feed, the last contact and dates come from what was read", () => {
  const empty = { serviceLabel: "", serviceCostMinor: null, serviceCostCurrency: null, paidMinor: null, paidCurrency: null,
    wishesCountries: "", wishesStudyFields: "", wishesIntakeYear: "", educationCurrent: "", educationEnglish: "",
    conditionsBudgetMinor: null, conditionsBudgetCurrency: null, conditionsScholarship: "" };
  assert.deepEqual(leadGroupSummaries(empty), { sale: null, wishes: null, education: null, conditions: null });
  const filled = leadGroupSummaries({ ...empty, serviceLabel: " Пакет ", serviceCostMinor: 150000, serviceCostCurrency: "USD",
    paidMinor: 60000, paidCurrency: "USD", wishesCountries: "Малайзия", wishesIntakeYear: "2027", conditionsBudgetMinor: 800000,
    conditionsBudgetCurrency: "USD" });
  assert.equal(filled.sale, "Пакет · 1 500 USD · оплачено 600 USD");
  assert.equal(filled.wishes, "Малайзия · 2027");
  assert.equal(filled.conditions, "бюджет 8 000 USD");

  const notes = [{ body: "Новая", authorDisplayName: "Сотрудник", createdAt: "2026-09-25T09:40:00.000Z" },
    { body: "Старая", authorDisplayName: "Сотрудник", createdAt: "2026-09-10T09:40:00.000Z" }];
  const events = [{ key: "created", at: "2026-09-05T05:00:00.000Z", text: "Лид создан" },
    { key: "contract", at: "2026-09-20T05:00:00.000Z", text: "Договор подтверждён" }, { key: "bad", at: "не дата", text: "—" }];
  assert.deepEqual(leadFeed(notes, events, true).map((item) => item.kind === "note" ? item.note.body : item.event.key),
    ["Новая", "contract", "Старая", "created"]);
  // Более ранние страницы заметок — без событий: они не повторяются на каждой странице.
  assert.deepEqual(leadFeed(notes, events, false).map((item) => item.kind), ["note", "note"]);

  assert.deepEqual(leadLastContact("2026-09-25T09:40:00.000Z", [{ updatedAt: "2026-09-26T09:40:00.000Z" }]),
    { at: "2026-09-26T09:40:00.000Z", what: "переписка" });
  assert.deepEqual(leadLastContact("2026-09-25T09:40:00.000Z", []), { at: "2026-09-25T09:40:00.000Z", what: "заметка" });
  assert.equal(leadLastContact(null, []), null);

  const now = new Date("2026-09-27T06:00:00.000Z");
  assert.equal(leadMoment("2026-09-25T09:40:00.000Z", now), "25.09 15:40", "Bishkek time");
  assert.equal(leadMoment("2025-12-31T10:00:00.000Z", now), "31.12.25 16:00", "another year keeps its two digits");
  assert.equal(leadDay("2026-09-29", "2026-09-27"), "29.09");
  assert.equal(leadDay("2027-01-03", "2026-09-27"), "03.01.27");
});

function row(fields = {}) {
  return {
    id: "r", signingDate: "2026-09-10", serviceCostRaw: "1500", serviceCostMinor: 150000, serviceCostCurrency: "USD",
    paidRaw: "600", paidMinor: 60000, paidCurrency: "USD", managerLabel: "Менеджер", needsReview: false, archived: false,
    paidContractMinor: null, paidContractCurrency: null, reviewReasons: [], importFlags: [], withdrawal: null, parentName: "", parentPhone: "", paidDate: null, receiptNote: "", extraPayments: [], receipts: [], ...fields,
  };
}

test("«Отчёт продаж»: filter options are grouped for display only, and every spelling stays selectable", () => {
  const groups = groupSalesLabels(["Санжар  Эскизов", " санжар эскизов", "Санжар Эскизов", "Айдана Макетова", "   ", "Малайзия", "малайзия "]);
  assert.deepEqual(groups.map((group) => [group.label, group.value, group.variants.length]), [
    ["Айдана Макетова", "Айдана Макетова", 1],
    ["Малайзия", "Малайзия", 2],
    ["Санжар Эскизов", "Санжар Эскизов", 3],
  ]);
  // Группа без аккуратного написания выбирает первое прочитанное.
  assert.deepEqual(groupSalesLabels([" x ", "X"]).map((group) => [group.label, group.value]), [["X", "X"]]);
  assert.deepEqual(groupSalesLabels([" x "]).map((group) => [group.label, group.value]), [["x", " x "]]);
  assert.equal(salesLabelGroupOf(groups, " санжар эскизов")?.label, "Санжар Эскизов");
  assert.equal(salesLabelGroupOf(groups, "Нет такого"), null);
  assert.equal(salesLabelGroupOf(groups, null), null);
});

test("«Отчёт продаж»: «Уточнить» names the server's reasons in words, remainder stays within one currency or the contract amount", () => {
  assert.deepEqual(salesRowReview(row()), { state: "checked" });
  assert.deepEqual(salesRowReview(row({ archived: true, needsReview: true })), { state: "archived" });
  // Э8.6 (253): причины — ключи сервера словами; без причин причина не придумывается.
  assert.deepEqual(salesRowReview(row({ needsReview: true })), { state: "review", reasons: ["отмечено вручную"] });
  assert.deepEqual(salesRowReview(row({ needsReview: true, sourceKind: "import", importFlags: ["status_unspecified"] })).reasons, ["отмечено при переносе"]);
  // 24.10.2026: не указанный статус оплаты — единственная причина — не «Нужно уточнить», а тихое слово.
  assert.equal(SALES_STATUS_MISSING_TEXT, "Статус не указан");
  assert.deepEqual(salesRowReview(row({ needsReview: true, sourceKind: "import", importFlags: ["status_unspecified"], reviewReasons: ["import:status_unspecified"] })), { state: "status_missing" });
  // Любая другая причина — снова «Нужно уточнить», и статус остаётся в списке причин.
  assert.deepEqual(salesRowReview(row({ needsReview: true, sourceKind: "import", importFlags: ["status_unspecified", "phone_missing"],
    reviewReasons: ["import:status_unspecified", "import:phone_missing"] })).reasons, ["при переносе: статус оплаты не указан, нет телефона"]);
  assert.deepEqual(salesRowReview(row({ needsReview: true, paidMinor: null, paidCurrency: null, paidRaw: "", sourceKind: "import",
    reviewReasons: ["paid_missing", "import:status_unspecified"] })).reasons, ["оплата не указана", "при переносе: статус оплаты не указан"]);
  assert.equal(salesRowReview(row({ needsReview: true, reviewReasons: ["import:phone_missing"] })).state, "review", "another import flag alone still flags");
  // Не помеченная и архивная запись остаются прежними, даже если причины были бы названы.
  assert.deepEqual(salesRowReview(row({ reviewReasons: ["import:status_unspecified"] })), { state: "checked" });
  assert.deepEqual(salesRowReview(row({ archived: true, needsReview: true, reviewReasons: ["import:status_unspecified"] })), { state: "archived" });
  assert.deepEqual(salesRowReview(row({ needsReview: true, signingDate: null, serviceCostMinor: null, serviceCostCurrency: null,
    serviceCostRaw: "1500 долл", paidMinor: null, paidCurrency: null, paidRaw: "половина",
    reviewReasons: ["signing_date_missing", "service_cost_missing", "paid_missing", "import:status_unspecified", "import:phone_missing"] })).reasons,
  ["нет даты продажи", "стоимость не разобрана", "оплата не разобрана", "при переносе: статус оплаты не указан, нет телефона"]);
  assert.deepEqual(salesRowReview(row({ needsReview: true, paidMinor: null, paidCurrency: null, paidRaw: "", reviewReasons: ["paid_missing"] })).reasons,
    ["оплата не указана"]);
  assert.deepEqual(salesRowReview(row({ needsReview: true, paidCurrency: "KGS", reviewReasons: ["contract_amount_missing"] })).reasons,
    ["нет суммы в валюте договора"]);
  // Браузер причин не выводит из полей: только то, что назвал сервер.
  assert.deepEqual(salesRowReview(row({ needsReview: true, paidCurrency: "KGS" })).reasons, ["отмечено вручную"]);
  assert.equal(salesImportFlagText("university_formula_not_evaluated"), "формула в поле «университет» не посчитана");
  assert.equal(salesImportFlagText("signing_date_outside_report_month"), "дата продажи вне месяца отчёта");
  assert.equal(salesImportFlagText("something_new"), "пометка без расшифровки");
  // Отметка формы — ручная: пробелы, которые сервер отмечает сам, её заранее не ставят.
  assert.equal(salesManualReview(row({ needsReview: true, reviewReasons: ["paid_missing", "contract_amount_missing"] })), false);
  assert.equal(salesManualReview(row({ needsReview: true, reviewReasons: ["paid_missing", "import:status_unspecified"] })), true);
  assert.equal(salesManualReview(row({ needsReview: true })), true);
  assert.equal(salesManualReview(row()), false);

  // «Оплачено в валюте договора»: остаток от неё; устаревшая валюта или та же валюта оплаты — не считается.
  const cross = { serviceCostMinor: 180000, paidMinor: 4500000, paidCurrency: "KGS" };
  assert.equal(salesRowContractPaid(row({ ...cross, paidContractMinor: 52000, paidContractCurrency: "USD" })), 52000);
  assert.equal(salesRowRemainder(row({ ...cross, paidContractMinor: 52000, paidContractCurrency: "USD" })), 128000);
  assert.equal(salesRowRemainder(row({ ...cross, paidContractMinor: 52000, paidContractCurrency: "EUR" })), null, "a stale contract currency is ignored");
  assert.equal(salesRowRemainder(row({ paidContractMinor: 1, paidContractCurrency: "USD" })), 90000, "same currency: the paid amount itself");

  assert.equal(salesRowRemainder(row()), 90000);
  assert.equal(salesRowRemainder(row({ paidMinor: 0, paidRaw: "0" })), 150000, "a stated zero payment is a payment");
  // Пустая оплата — неизвестна (подсказка формы, «Не уточнено» записи, `paid_minor IS NULL` сервера), не ноль.
  assert.equal(salesRowRemainder(row({ paidMinor: null, paidCurrency: null, paidRaw: "" })), null, "unknown payment is not zero");
  assert.equal(salesRowRemainder(row({ paidMinor: null, paidCurrency: null, paidRaw: "половина" })), null);
  assert.equal(salesRowRemainder(row({ paidCurrency: "KGS" })), null, "no conversion");
  assert.equal(salesRowRemainder(row({ serviceCostMinor: null, serviceCostCurrency: null })), null);
  assert.equal(salesRowRemainder(row({ archived: true })), null, "an archived record is outside the working totals");
  assert.deepEqual([
    row(), row({ archived: true }), row({ serviceCostMinor: null, serviceCostCurrency: null, paidMinor: null, paidCurrency: null, paidRaw: "" }),
    row({ paidMinor: null, paidCurrency: null, paidRaw: "половина" }), row({ paidMinor: null, paidCurrency: null, paidRaw: " " }), row({ paidCurrency: "KGS" }),
  ].map((one) => { const why = salesRowNoRemainder(one); return why && SALES_NO_REMAINDER_TEXT[why]; }),
  [null, "в архиве", "нет стоимости", "оплата не разобрана", "оплата не указана", "оплата в другой валюте, нет курса EVO"]);

  const summary = salesMoneySummary([
    row(), row({ paidMinor: null, paidCurrency: null, paidRaw: "" }),
    row({ serviceCostMinor: 1200000, serviceCostCurrency: "KGS", paidMinor: 500000, paidCurrency: "KGS" }),
    row({ serviceCostMinor: 180000, paidMinor: 4500000, paidCurrency: "KGS" }),
    row({ serviceCostMinor: null, serviceCostCurrency: null }),
    row({ paidMinor: null, paidCurrency: null, paidRaw: "половина" }),
  ]);
  // Запись без оплаты в строку USD не входит: ни стоимостью, ни «оплатой 0», ни остатком.
  assert.deepEqual(summary.lines, [
    { currency: "KGS", costMinor: 1200000, paidMinor: 500000, remainderMinor: 700000, count: 1 },
    { currency: "USD", costMinor: 150000, paidMinor: 60000, remainderMinor: 90000, count: 1 },
  ]);
  assert.deepEqual(summary.cross, [{ costCurrency: "USD", paidCurrency: "KGS", costMinor: 180000, paidMinor: 4500000, count: 1 }]);
  assert.equal(summary.noCost, 1);
  assert.equal(summary.paidUnclear, 1);
  assert.equal(summary.paidMissing, 1);
  for (const line of summary.lines) assert.equal(line.costMinor - line.paidMinor, line.remainderMinor);
  // С суммой в валюте договора запись входит в строку валюты стоимости этой суммой, пары валют нет.
  const contract = salesMoneySummary([row(), row({ ...cross, paidContractMinor: 52000, paidContractCurrency: "USD" })]);
  assert.deepEqual(contract.lines, [{ currency: "USD", costMinor: 330000, paidMinor: 112000, remainderMinor: 218000, count: 2 }]);
  assert.deepEqual(contract.cross, []);
  // Архивные записи в суммы не входят вовсе (и «Архив» сумм не показывает).
  const archivedOnly = salesMoneySummary([row({ archived: true }), row({ archived: true, paidMinor: null, paidCurrency: null, paidRaw: "" })]);
  assert.deepEqual([archivedOnly.lines, archivedOnly.cross, archivedOnly.noCost, archivedOnly.paidUnclear, archivedOnly.paidMissing], [[], [], 0, 0, 0]);

  // Основа сумм — записи месяца отчёта: сколько из них без даты продажи и с датой в другом периоде.
  const rows = [row(), row({ signingDate: null }), row({ signingDate: "2026-08-30" }), row({ signingDate: "2026-09-30" })];
  assert.deepEqual(salesSummaryBasis(rows, { year: 2026, month: 9 }), { total: 4, undated: 1, otherSaleDate: 1 });
  assert.deepEqual(salesSummaryBasis(rows, { year: 2026, month: undefined }), { total: 4, undated: 1, otherSaleDate: 0 });
  assert.deepEqual([1, 2, 9, 11, 21, 111].map(recordsDative), ["записи", "записям", "записям", "записям", "записи", "записям"]);
});

test("«Отчёт продаж»: extra payments lower the remainder, but they do not stand in for a first payment that was not read", () => {
  const extra = { id: "x", paidOn: "2026-09-12", amountMinor: 10000, currency: "USD", note: "" };
  assert.equal(salesRowRemainder(row({ extraPayments: [extra] })), 80000);
  assert.equal(salesRowRemainder(row({ paidMinor: null, paidCurrency: null, paidRaw: "", extraPayments: [extra] })), 140000,
    "no first payment at all: the extra payment is what was paid");
  const unread = row({ paidMinor: null, paidCurrency: null, paidRaw: "половина", extraPayments: [extra] });
  assert.equal(salesRowNoRemainder(unread), "paid_unclear");
  assert.equal(salesRowRemainder(unread), null);
  assert.equal(salesRowPaidTotal(unread), null);
});

test("«Отчёт продаж»: the month stepper crosses years, «весь год» steps by year; words agree with numbers", () => {
  assert.deepEqual(salesPeriodSteps(2026, 9), { previous: { year: 2026, month: 8 }, next: { year: 2026, month: 10 } });
  assert.deepEqual(salesPeriodSteps(2026, 1).previous, { year: 2025, month: 12 });
  assert.deepEqual(salesPeriodSteps(2026, 12).next, { year: 2027, month: 1 });
  assert.deepEqual(salesPeriodSteps(2026, undefined), { previous: { year: 2025, month: undefined }, next: { year: 2027, month: undefined } });
  assert.deepEqual([0, 1, 2, 5, 11, 21, 22, 112].map(salesWord), ["продаж", "продажа", "продажи", "продаж", "продаж", "продажа", "продажи", "продаж"]);
  assert.deepEqual([1, 3, 5, 14, 101].map(recordsWord), ["запись", "записи", "записей", "записей", "запись"]);
  // «Менеджеры в отчёте»: то же правило по остаткам от 10 и 100 — «21 менеджер», «22 менеджера», «111 менеджеров».
  assert.deepEqual([1, 2, 5, 11, 21, 22, 25, 111, 124].map(managersWord),
    ["менеджер", "менеджера", "менеджеров", "менеджеров", "менеджер", "менеджера", "менеджеров", "менеджеров", "менеджера"]);
  assert.match(read("src/components/staff/sales-report/SalesManagerLabelsBody.tsx"), /\$\{labels\.length\} \$\{managersWord\(labels\.length\)\} по написаниям/u);
});

const pages = new Map(JSON.parse(execFileSync(process.execPath,
  [fileURLToPath(new URL("./e2e/numbers-static-render.cjs", import.meta.url)), "--json-e4"],
  { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })).map((page) => [page.name, page.html]));

test("the report after «Оформить продажу»: the saved sale says the student's case was created and opens it; without the case id the old answer stays", () => {
  const saved = pages.get("report-saved-case");
  const banner = text(saved.slice(saved.indexOf('id="saved-sale-title"') - 80, saved.indexOf('id="saved-sale-title"') + 700));
  assert.match(banner, /Продажа добавлена Дело студента создано и передано куратору\. Айжан Примерова/u);
  assert.match(saved, /<a [^>]*href="\/profile\?case=15151515-5555-4555-8555-000000000001"[^>]*>Открыть дело<\/a>/u);
  // Роль без права читать дела (Sales): «Дело создано» остаётся, но кнопка ведёт в лид и так и называется — карточка дела ей «не найдена».
  const sales = pages.get("report-saved-case-sales");
  assert.match(text(sales), /Продажа добавлена Дело студента создано и передано куратору\./u);
  assert.doesNotMatch(sales, /href="\/profile\?case=/u);
  assert.match(sales, /<a [^>]*href="\/profile\?id=[0-9a-f-]+"[^>]*>Открыть лида<\/a>/u);
  // Адрес без дела (прежняя ссылка) о деле ничего не обещает.
  assert.doesNotMatch(text(pages.get("report-saved")), /Дело студента создано/u);
  // Форма кладёт дело в адрес после сохранения и предупреждает о нём до него.
  const forms = read("src/components/staff/SalesRegisterForms.tsx");
  assert.match(forms, /if \(state\.studentCaseId\) params\.set\("case", state\.studentCaseId\);/u);
  assert.match(forms, /После сохранения продажа попадёт в отчёт, а дело студента откроется у выбранного куратора\./u);
});

test("rendered Lead 360: without a funnel step «Что дальше» names the open lead task, and the step drawer opens on the step field", () => {
  const withTask = pages.get("lead-open-task");
  // Открытые задачи по лиду (перезвон после звонка и др.) — первая и «и ещё N»; выполненная не считается.
  assert.match(text(withTask), /Что дальше Перезвонить клиенту · открытая задача и ещё 1 /u);
  const taskLink = withTask.match(/<a [^>]*href="\/tasks\?task=[0-9a-f-]+"[^>]*>Перезвонить клиенту<\/a>/u);
  assert.ok(taskLink, "the open task is a link to the task");
  assert.match(taskLink[0], /min-h-11/u, "the link is a 44 px touch target");
  // «Что дальше» стоит над всеми вкладками, поэтому открытая задача читается на любой, а не только на «Обзоре».
  const profilePage = read("src/app/(staff)/profile/page.tsx");
  const taskRead = profilePage.slice(profilePage.indexOf("const leadTasksRead ="), profilePage.indexOf("readLeadTaskLinks(", profilePage.indexOf("const leadTasksRead =")));
  assert.match(taskRead, /staff\.task\.read/u);
  assert.doesNotMatch(taskRead, /tab === "overview"/u);
  assert.doesNotMatch(text(withTask), /Старая задача|Шаг не задан/u);
  const none = pages.get("lead-no-step");
  assert.match(text(none), /Что дальше Шаг не задан /u);
  // «Записать следующий шаг» открывает форму с полем шага: «Без следующего действия» не отмечено заранее.
  for (const page of [withTask, none]) {
    const drawer = page.slice(page.indexOf('data-testid="v3-lead-step-drawer"'));
    const form = drawer.slice(0, drawer.indexOf('data-testid="v3-pipeline-submit"'));
    assert.match(form, /<textarea[^>]*name="next_action_text"/u);
    assert.doesNotMatch(form, /type="checkbox"[^>]*checked/u);
  }
});

test("rendered Lead 360: name as h1, stage and «Что дальше» in the header, one solid red", () => {
  const early = pages.get("lead-early");
  const potential = pages.get("lead-potential");
  const handed = pages.get("lead-handed");
  for (const page of [early, potential, handed]) {
    assert.equal(page.match(/<h1\b/gu)?.length, 1);
    assert.match(page, /<h1 class="t-page-title[^"]*">Алина Переданная/u);
    assert.match(page, /data-testid="v3-lead-header"/u);
    assert.match(page, /data-testid="v3-lead-overview"/u);
    assert.match(text(page), /Воронка продаж Алина Переданная/u, "the way back sits above the name");
  }
  assert.equal(solidRed(early), 1, "early");
  assert.match(early, /<button type="button" popoverTarget="lead-next-step" aria-haspopup="dialog" class="v3-raised [^"]*bg-accent[^"]*" data-testid="v3-lead-primary">Записать следующий шаг<\/button>/u);
  assert.equal(solidRed(potential), 1, "potential");
  assert.match(potential, /<a class="v3-raised [^"]*bg-accent[^"]*" data-testid="v3-lead-primary" href="\/finance\?tab=sales&amp;new=true&amp;lead=[^"]+">Оформить продажу<\/a>/u);
  assert.equal(solidRed(handed), 0, "handed");
  assert.match(handed, /data-testid="v3-lead-primary" href="\/profile\?case=[^"]+">Открыть дело<\/a>/u);
  // «Что дальше» правится прежней формой доски в панели верхнего слоя; после передачи панели нет.
  for (const page of [early, potential]) {
    assert.match(page, /<div id="lead-next-step" popover="auto" role="dialog" aria-labelledby="[^"]+" data-testid="v3-lead-step-drawer"/u);
    assert.match(page, /data-testid="v3-pipeline-workflow-form"/u);
  }
  // Красная «Записать следующий шаг» открывает ту же панель: второго «Изменить» рядом с ней нет; у «Оформить продажу» он остаётся.
  assert.doesNotMatch(early, /<button type="button" popoverTarget="lead-next-step" aria-haspopup="dialog" class="[^"]*underline[^"]*">/u);
  assert.match(potential, /<button type="button" popoverTarget="lead-next-step" aria-haspopup="dialog" class="[^"]*underline[^"]*">Изменить<\/button>/u);
  assert.doesNotMatch(handed, /v3-lead-step-drawer|v3-pipeline-workflow-form/u);
  assert.match(text(handed), /Что дальше Передано 18\.09 · Айгерим Условная · принято 19\.09/u);
  assert.match(text(early), /Что дальше Позвонить после консультации с родителями 29\.09/u);
  // Вторичные действия: «Написать» (связанная переписка) и «Задача по лиду» — не «Создать задачу»
  // меню; на телефоне — значки 44 px, имя остаётся для чтения с экрана.
  const actions = potential.slice(potential.indexOf('data-testid="v3-lead-actions"'), potential.indexOf('data-testid="v3-lead-actions-menu"'));
  assert.match(actions, /title="Написать"[^>]*>.*?<span class="sr-only sm:not-sr-only">Написать<\/span><\/a>/u);
  // Э7: «Задача по лиду» открывает на месте тот же диалог «Новая задача», что у всех входов, — это кнопка.
  assert.match(actions, /<button type="button" aria-haspopup="dialog" title="Задача по лиду" data-testid="v3-lead-task"[^>]*>.*?<span class="sr-only sm:not-sr-only">Задача по лиду<\/span><\/button>/u);
  assert.doesNotMatch(actions, />Создать задачу</u);
  // Итог сохранения шага — в строке состояния шапки, а не внутри закрытой панели.
  assert.match(potential, /<p role="status" aria-live="polite" class="sr-only" data-testid="v3-lead-step-status"><\/p><div id="lead-next-step" popover="auto"/u);
  // Блоки Э1.3: дорожка этапа, срок словом; ответственный — именем, без круга с инициалами (решение владельца 07.12.2026).
  assert.match(pages.get("lead-early"), /data-track="sales"/u);
  assert.match(pages.get("lead-early"), /<span class="sr-only">Недозвон, текущий этап, Продажи<\/span>/u);
  assert.match(pages.get("lead-early"), /class="v3-due t-caption" data-due="upcoming">через 2 дн</u);
  assert.match(text(pages.get("lead-early")), /Ответственный Санжар Эскизов/u);
  assert.doesNotMatch(pages.get("lead-early"), /v3-initials|>СЭ</u);
  assert.match(text(pages.get("lead-potential")), /Подписать договор 26\.09 прошёл 1 дн Изменить/u);
});

test("rendered Lead 360 (Э8.4): feed and groups in the work column, only facts on the right, groups one at a time with a quiet save", () => {
  const page = pages.get("lead-potential");
  // Лента: однострочная заметка — прежнее действие, кнопка спокойная; заметки и события новые сверху.
  assert.match(page, /data-testid="v3-lead-note-composer"/u);
  assert.match(page, /<textarea id="lead-note-body" name="body" required="" rows="1"/u);
  assert.match(page, /<button type="submit" class="v3-raised inline-flex min-h-11 [^"]*t-label[^"]*">Добавить заметку<\/button>/u);
  assert.match(text(page), /Лента Новая заметка Добавить заметку Встреча прошла.*? Санжар Эскизов · 23\.09 16:15 Назначили встречу.*? Квалифицирован:.*? Лид создан · сайт 05\.09 11:00/u);
  // Порядок чтения (и телефона), как у дела: «Сведения», «Передача», лента, группы правки.
  // Дата появления — «05.09» (этот год), без «.2026».
  assert.match(text(page), /Сведения Ответственный Санжар Эскизов Источник сайт · 05\.09 Контакты \+996 000 00 00 02 lead@example\.invalid Последний контакт 23\.09 16:15 · заметка Передача договор и первый платёж не подтверждены Подтвердить договор и оплату Лента .*? Лид создан · сайт 05\.09 11:00 Данные лида/u);
  assert.doesNotMatch(page, /05\.09\.2026/u);
  assert.match(page, /<a href="tel:\+996000000002" class="flex min-h-11/u);
  // До первого доказательства «Передача» — одна строка, не пять прочерков; первый факт — полоса.
  assert.doesNotMatch(page, /data-handoff-item="/u);
  assert.match(page, /data-testid="v3-handoff-empty">договор и первый платёж не подтверждены</u);
  assert.equal((pages.get("lead-handed").match(/data-handoff-item="/gu) ?? []).length, 5);
  // От 1280 px справа за волосяной линией во весь рост — «Сведения» и «Передача»; слева — лента и группы.
  assert.match(page, /data-testid="v3-lead-overview"><div class="flex min-w-0 flex-col gap-6 xl:col-start-2 xl:row-start-1 xl:border-s xl:border-border xl:ps-6" data-testid="v3-lead-side"><aside class="@container min-w-0" aria-labelledby="lead-facts-title" data-testid="v3-lead-facts">/u);
  const side = page.slice(page.indexOf('data-testid="v3-lead-side"'), page.indexOf('data-testid="v3-lead-feed"'));
  assert.match(side, /data-testid="v3-lead-handoff"/u);
  assert.doesNotMatch(side, /data-testid="v3-lead-edit"|<details/u, "no forms in the facts column");
  assert.match(page, /<div class="flex min-w-0 flex-col gap-8 xl:col-start-1 xl:row-start-1"><section class="min-w-0" aria-labelledby="lead-feed-title" data-testid="v3-lead-feed">/u);
  // Группы правки: одно имя у всех — открыта одна; «Сохранить» — спокойная кнопка, не красная.
  // Подтверждение договора и платежа — не здесь, а наверху вкладки «Договор и оплата».
  const groups = [...page.matchAll(/<details name="lead-edit"[^>]*data-testid="(v3-lead-group-[a-z]+)"/gu)].map((match) => match[1]);
  assert.deepEqual(groups, ["v3-lead-group-sale", "v3-lead-group-wishes", "v3-lead-group-education", "v3-lead-group-conditions",
    "v3-lead-group-cabinet"]);
  assert.match(page, /<details name="lead-edit" id="sale-conditions"/u, "#sale-conditions from the report and the money tab still lands here");
  // Якорь группы стоит на самом раскрытии с `data-lead-group`: адрес `#lead-cabinet` раскрывает именно её (`LeadEditGroups`), старый — ни одну.
  assert.match(page, new RegExp(`<details name="lead-edit" id="${LEAD_CABINET_ID}" data-lead-group="" data-testid="v3-lead-group-cabinet"`, "u"));
  assert.doesNotMatch(page, /id="portal-access"|v3-lead-group-portal/u, "the old anchor opens nothing");
  assert.match(text(page), /Портал студента Портал не открыт Портал не открыт Студент регистрируется сам по личной ссылке/u, "the closed row says the state, the open one starts with it");
  // 26.12: у непроданного лида «Условия продажи» раскрыты сразу (остальные группы свёрнуты); проданному раскрывать нечего.
  const openGroups = (html) => [...html.matchAll(/<details name="lead-edit"[^>]* data-testid="(v3-lead-group-[a-z]+)" open=""/gu)].map((match) => match[1]);
  assert.deepEqual(openGroups(page), ["v3-lead-group-sale"]);
  assert.deepEqual(openGroups(pages.get("lead-handed")), []);
  // Дату продажи ставит только человек: форма показывает записанную, а непроданному лиду даёт кнопку «Сегодня».
  const saleDate = (html) => /name="signing_date"[^>]* value="([^"]*)"/u.exec(html)?.[1];
  assert.equal(saleDate(pages.get("lead-early")), "");
  assert.match(pages.get("lead-early"), />Сегодня<\/button>/u);
  assert.equal(saleDate(page), "");
  assert.equal(saleDate(pages.get("lead-handed")), "2026-09-17");
  assert.doesNotMatch(page, /data-testid="v3-lead-sale-next"/u, "без даты продажи оформлять ещё нечего");
  // Дата записана: «Оформить продажу» рядом с сохранением — только на «Потенциальных лидах» (решение 25.12).
  assert.match(pages.get("lead-sale-ready"), /data-testid="v3-lead-sale-next" href="\/finance\?tab=sales&amp;new=true&amp;lead=[^"]+">Оформить продажу</u);
  assert.doesNotMatch(pages.get("lead-sale-early"), /data-testid="v3-lead-sale-next"/u);
  assert.match(text(page), /Условия продажи Поступление в Малайзию «под ключ» · 1 500 USD/u);
  assert.match(text(page), /Пожелания Малайзия · IT, бизнес · 2027/u);
  assert.match(text(page), /Бюджет и ограничения бюджет 8 000 USD/u);
  assert.doesNotMatch(page, /Подтверждение договора и платежа|v3-lead-gate-forms|v3-gate-contract-form/u);
  const edit = page.slice(page.indexOf('data-testid="v3-lead-edit"'));
  assert.doesNotMatch(edit, /<span class="t-item text-fg">(Условия|Договор и оплата)<\/span>/u);
  assert.equal(solidRed(edit), 0);
  assert.match(edit, />Сохранить условия<\/button>/u);
  assert.equal(edit.match(/>Сохранить<\/button>/gu)?.length, 3, "Пожелания, Образование, Условия");
  // «Изменить» в «Передаче» — тихая ссылка 44 px к подтверждению вручную на вкладке «Договор и оплата».
  assert.match(page, /<a class="inline-flex min-h-11 items-center t-label text-fg-2 underline [^"]*ms-auto" data-testid="v3-handoff-edit" aria-label="Подтвердить договор и оплату" href="\/profile\?id=[^"]+&amp;tab=money#handoff-confirm">Подтвердить договор и оплату<\/a>/u);
  // «⋯»: только «Закрыть лид…» — «Кабинет студента» живёт в своей группе.
  const menu = page.slice(page.indexOf('data-testid="v3-lead-actions-menu"'));
  assert.match(menu, /^data-testid="v3-lead-actions-menu"[^>]*><button type="button" class="[^"]*">Закрыть лид…<\/button>/u);
  assert.doesNotMatch(page.slice(page.indexOf('data-testid="v3-lead-actions"'), page.indexOf('data-testid="v3-lead-header"')), /Доступ к порталу|Портал студента|Кабинет студента/u);
  // Переданный лид: закрыть нельзя — «⋯» с единственным недоступным «Закрыть лид» нет вовсе (этап «Переданы» уже говорит об этом);
  // строки передачи в «Сведениях» второй раз нет.
  const handed = pages.get("lead-handed");
  assert.doesNotMatch(handed, /v3-lead-actions-menu|Закрыть лид/u);
  assert.doesNotMatch(handed, /v3-handoff-summary/u);
  assert.doesNotMatch(handed, /v3-lead-group-contract/u);
  // Решение куратора уже в «Принято» — факта «Приём дела» без нового текста нет; «Оплата N%» — в полосе, не в «Сведениях».
  const facts = handed.slice(handed.indexOf('data-testid="v3-lead-facts"'), handed.indexOf('data-testid="v3-lead-handoff"'));
  assert.doesNotMatch(facts, /Приём дела|Оплата/u);
});

test("rendered Lead 360 (Э8.4): contract and payment in one place — the strip reads the case's contract and payments", () => {
  const withCase = pages.get("lead-case");
  // Договор и платёж дела (188), подтверждения вручную нет: «загружен 18.09», «оплачено 600 из 1 500 USD».
  assert.match(text(withCase), /Передача Изменить Договор есть загружен 18\.09 Оплата есть оплачено 600 из 1 500 USD Запись в отчёте есть 18\.09 Куратор есть Айгерим Условная 18\.09 Принято есть 19\.09/u);
  // Договор и платежи дела можно изменить на вкладке — «Изменить» ведёт туда (без якоря подтверждения: форм нет).
  assert.match(withCase, /data-testid="v3-handoff-edit" aria-label="Изменить договор и оплату" href="\/profile\?id=[^"]+&amp;tab=money">Изменить<\/a>/u);
  assert.doesNotMatch(withCase, /v3-handoff-warnings/u);
  assert.equal(solidRed(withCase), 0, "after a handoff «Открыть дело» is neutral");
  // Нечего изменить на вкладке — ссылки нет.
  assert.doesNotMatch(pages.get("lead-handed"), /v3-handoff-edit/u);

  // Передача без записи отчёта и без куратора: предупреждения называют действие и ведут к нему.
  const noRecord = pages.get("lead-norecord");
  const warnings = noRecord.slice(noRecord.indexOf('data-testid="v3-handoff-warnings"'), noRecord.indexOf('data-testid="v3-handoff-strip"'));
  assert.match(text(warnings), /Продажа не записана в отчёт — в план месяца не считается Оформить продажу Куратор не назначен — дело ждёт назначения Назначить куратора/u);
  assert.match(warnings, /<a href="\/finance\?tab=sales&amp;new=true&amp;lead=[^"]+" class="-my-3 inline-flex min-h-11[^"]*">Оформить продажу<\/a>/u);
  assert.match(warnings, /<a href="\/profile\?case=[^"]+" class="-my-3 inline-flex min-h-11[^"]*">Назначить куратора<\/a>/u);
  assert.doesNotMatch(noRecord, /Записи о продаже в отчёте нет|не отмечается:|в продажи не входит/u);

  // Вкладка «Договор и оплата» лида без дела: подтверждение вручную наверху, пустых обязательств нет.
  const money = pages.get("lead-money");
  assert.match(money, /<section id="handoff-confirm" aria-labelledby="handoff-confirm-title" class="max-w-3xl scroll-mt-4" data-testid="v3-lead-gate">/u);
  assert.match(text(money), /Подтверждение вручную Для передачи в поступление нужны договор и первый платёж\. Подтвердите их здесь, если их нет ни в деле, ни в отчёте продаж\. Договор /u);
  assert.match(money, /<label class="block"><span[^>]*>Договор: номер или ссылка<\/span>/u);
  assert.doesNotMatch(money, /Все обязательства по делу/u);
  assert.equal(solidRed(money), 1, "the confirmations are quiet; red stays the page's main action");
});

test("Lead 360 and Student 360 tabs (Э8.4): 44 px, the queue tab strip without a scrollbar, focus drawn inside", () => {
  const potential = pages.get("lead-potential");
  const strip = potential.slice(potential.indexOf('aria-label="Разделы профиля"') - 5, potential.indexOf("</nav>", potential.indexOf('aria-label="Разделы профиля"')));
  assert.match(strip, /^<nav aria-label="Разделы профиля" tabindex="0" data-tab-strip="" class="v3-tab-strip -mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0" data-testid="v3-profile-tabs"><ul class="flex min-w-max items-center gap-1">/u, "no line under the row (14.11.2026)");
  const links = [...strip.matchAll(/<a [^>]*class="([^"]+)"[^>]*>([^<]+)<\/a>/gu)];
  // Лид без дела: «Анкета» и «История» не рисуются пустыми — события лида в «Ленте», направление в «Сведениях».
  assert.deepEqual(links.map((match) => match[2]), ["Обзор", "Деньги"]);
  assert.ok(links.every((match) => /(^| )min-h-11( |$)/u.test(match[1]) && /(^| )t-label( |$)/u.test(match[1])), "44 px, one type role");
  const profile = read("src/components/staff/profile/Profile.tsx");
  assert.match(profile, /<QueueTabStrip label="Разделы профиля" focusable testId="v3-profile-tabs">/u);
  assert.doesNotMatch(profile, /min-h-10/u);
});

test("rendered «Отчёт продаж»: stepper, plan headline, sums by currency, one toolbar row and single-line rows", () => {
  const report = pages.get("report");
  assert.equal(report.match(/<h1\b/gu)?.length, 1);
  assert.equal(solidRed(report), 1);
  assert.match(report, /<a class="v3-raised [^"]*bg-accent[^"]*" href="\/finance\?tab=sales&amp;year=2026&amp;month=9&amp;new=true">Добавить продажу<\/a>/u);
  // Переключатель месяца вместо года числом и месяца списком; «Весь год» — в его меню.
  assert.match(report, /aria-label="Предыдущий месяц"[^>]*href="\/finance\?tab=sales&amp;year=2026&amp;month=8"|href="\/finance\?tab=sales&amp;year=2026&amp;month=8"[^>]*aria-label="Предыдущий месяц"/u);
  assert.match(report, /href="\/finance\?tab=sales&amp;year=2026&amp;month=10"/u);
  assert.match(text(report), /Отчёт продаж Сентябрь 2026 Январь 2026 .*? Декабрь 2026 Весь 2026 год Добавить продажу/u);
  assert.doesNotMatch(report, /name="year"[^>]*type="number"|>Показать<\/button>|Найдено по фильтрам/u);
  // «N продаж из плана M» и тонкая полоса (Э1.3).
  assert.match(text(report), /8 продаж из плана 35 по дате продажи, без архива · осталось 27/u);
  assert.match(report, /v3-progress-track/u);
  // Основа сумм названа рядом с заголовком: записи месяца отчёта, из них без даты продажи —
  // «8 продаж» (по дате продажи) и суммы по 9 записям не спорят молча.
  assert.match(report, /<p class="t-meta text-fg-2" data-money-basis="9">Суммы по 9 записям месяца отчёта, из них 1 без даты продажи<\/p>/u);
  // Выровненная таблица: подписи столбцов один раз, строки валют; остаток — только внутри
  // одной валюты; оплата в другой валюте — своей строкой пары без остатка.
  // «Тимур Образцов» (1 500 USD, оплата не указана) в строку USD не входит: 8 500 − 5 800 = 2 700.
  assert.match(text(report), /Валюта Стоимость Оплачено Остаток KGS 120 000 50 000 70 000 USD 8 500 5 800 2 700 USD → KGS : стоимость в USD, оплата в KGS, 1 запись 1 800 USD 45 000 KGS — остаток не считается/u);
  assert.match(report, /<tr data-money-cross="USD&gt;KGS">/u);
  // Сноска — одна строка.
  const money = report.slice(report.indexOf('data-testid="sales-money-summary"'), report.indexOf("</section>", report.indexOf('data-testid="sales-money-summary"')));
  assert.equal(money.match(/<p\b/gu)?.length, 2, "the basis line and one footnote");
  assert.match(text(money), /Остаток не считается, если оплата в другой валюте и нет суммы в валюте договора\. Не вошли: без стоимости — 1 запись, оплата не указана — 1 запись\. Валюты не пересчитываются; это записи отчёта, не поступления за месяц\./u);
  // Одна строка инструментов, выбор применяется ссылкой; «Нужно уточнить · N» — из чтения.
  assert.match(report, /data-testid="sales-review-toggle" href="\/finance\?tab=sales&amp;year=2026&amp;month=9&amp;review=true">Нужно уточнить<span class="tabular-nums"> · 6<\/span><\/a>/u);
  assert.match(report, /href="\/finance\?tab=sales&amp;year=2026&amp;month=9&amp;archived=true">Архив<\/a>/u);
  // Менеджер (Э8.6, 253): три написания одного имени — один ключ, одна строка меню с числом записей;
  // выбор — ключ, а у того, кто переносит данные, последний пункт — «Менеджеры в отчёте».
  const managers = report.slice(report.indexOf('aria-label="Менеджер"'), report.indexOf('aria-label="Направление"'));
  assert.equal(managers.match(/>Санжар Эскизов</gu)?.length, 1);
  assert.doesNotMatch(managers, /другое написание/u);
  assert.match(managers, /href="\/finance\?tab=sales&amp;year=2026&amp;month=9&amp;manager=%D1%81%D0%B0%D0%BD%D0%B6%D0%B0%D1%80\+%D1%8D%D1%81%D0%BA%D0%B8%D0%B7%D0%BE%D0%B2"/u);
  const menuItems = (menu) => text(menu.slice(menu.indexOf("<ul>"), menu.indexOf("</ul>")));
  assert.equal(menuItems(managers), "Все Айдана Макетова 3 Санжар Эскизов 5");
  assert.doesNotMatch(managers, /mode=managers/u, "no «Менеджеры в отчёте» without the data-transfer permission");
  // Выбран ключ: меню называет имя ключа, строки — все написания этого ключа; с правом переноса данных —
  // последний пункт ведёт на «Менеджеры в отчёте» с тем же периодом.
  const chosen = pages.get("report-manager");
  const chosenMenu = chosen.slice(chosen.indexOf('aria-label="Менеджер"'), chosen.indexOf('aria-label="Направление"'));
  assert.equal(menuItems(chosenMenu), "Все Айдана Макетова 3 Санжар Эскизов 5 Менеджеры в отчёте →");
  assert.match(chosenMenu, /<a aria-current="true"[^>]*href="\/finance\?tab=sales&amp;year=2026&amp;month=9&amp;manager=%D1%81%D0%B0%D0%BD%D0%B6%D0%B0%D1%80\+%D1%8D%D1%81%D0%BA%D0%B8%D0%B7%D0%BE%D0%B2"/u);
  assert.match(chosenMenu, /href="\/finance\?tab=sales&amp;mode=managers&amp;year=2026&amp;month=9"/u);
  // Под записями кнопок «Перенос данных» и «Менеджеры в отчёте» нет: перенос — в «Настройки → Платформа», менеджеры — пункт меню «Менеджер».
  assert.doesNotMatch(chosen, />Перенос данных<|>Менеджеры в отчёте<\/a>/u);
  assert.equal(solidRed(chosen), 1);
  assert.deepEqual([...chosen.matchAll(/<p class="truncate t-meta text-fg-2">(?:<time[^>]*>[^<]*<\/time>|без даты) · ([^·<]+) ·/gu)].map((match) => match[1].trim()),
    ["Санжар Эскизов", "Санжар Эскизов", "Санжар Эскизов", "Санжар Эскизов", "Санжар Эскизов"]);
  assert.doesNotMatch(report, /data-testid="sales-variant-note"/u);
  const directions = report.slice(report.indexOf('role="group" aria-label="Направление"'));
  assert.deepEqual([...directions.slice(0, directions.indexOf("</ul>")).matchAll(/<span class="min-w-0 flex-1">([^<]+)<\/span>/gu)].map((match) => match[1]),
    ["Все", "Китай", "Малайзия", "China"], "«China» and «Китай» stay apart: the mapping to the direction list is the owner's later step");
  // Строки в одну линию: причины «Уточнить» словами из ключей сервера (253) или «Сверено»; менеджер — имя ключа.
  assert.match(text(report), /Студент Страна · программа Менеджер Дата Стоимость Оплачено Остаток Уточнить/u);
  assert.match(text(report), /Бекзат Тестов Малайзия · Бакалавриат Санжар Эскизов — 1 500 USD 600 USD остаток 900 USD нет даты продажи/u);
  assert.match(text(report), /Руслан Прототипов Малайзия · Бакалавриат Айдана Макетова 03\.09 1 800 USD 45 000 KGS остаток — \(оплата в другой валюте, нет курса EVO\) нет суммы в валюте договора/u);
  assert.match(text(report), /Айжан Примерова Малайзия · Бакалавриат Санжар Эскизов 20\.09 1 500 USD 600 USD остаток 900 USD Статус не указан/u);
  assert.doesNotMatch(text(report), /при переносе: статус оплаты не указан/u, "an unspecified status alone is not a reason to clarify");
  // Тихое слово 12 px, нейтральное, в том же столбце, что «Сверено»; «Уточнить» у такой записи нет.
  assert.match(report, /<span class="block truncate t-meta text-fg-3" title="Статус не указан">Статус не указан<\/span>/u);
  assert.match(text(report), /Алина Переданная Малайзия · Бакалавриат Санжар Эскизов 22\.09 1 500 USD 600 USD остаток 900 USD Сверено/u);
  // Оплата не указана — неизвестна: остатка нет, причина — подсказкой и для чтения с экрана, на узкой строке — словами.
  assert.match(text(report), /Тимур Образцов Китай · Магистратура, экономика Айдана Макетова 14\.09 1 500 USD — остаток — \(оплата не указана\) оплата не указана/u);
  assert.match(report, /<span class="block truncate t-body-compact tabular-nums text-fg" title="оплата не указана" data-no-remainder="paid_missing">/u);
  assert.doesNotMatch(text(report), /остаток 1 500 USD/u, "no remainder built on an unknown payment");
  assert.match(report, /<p class="truncate t-meta tabular-nums text-fg-2">стоимость 1\s500\sUSD · оплата не указана<\/p>/u);
  assert.match(report, /<time dateTime="2026-09-22" class="t-body-compact text-fg-2 font-mono tabular-nums">22\.09<\/time>/u);
  // Узкая строка: дата — JetBrains Mono, «Уточнить» — своей строкой целиком, без многоточия.
  assert.match(report, /<p class="truncate t-meta text-fg-2"><time dateTime="2026-09-20" class="font-mono tabular-nums">20\.09<\/time> · Санжар Эскизов · Малайзия · Бакалавриат<\/p>/u);
  assert.match(report, /<p class="break-words t-meta text-fg-3" data-row-review="">Статус не указан<\/p>/u);
  assert.doesNotMatch(report, /Уточнить: Статус не указан|Уточнить: при переносе/u);
  assert.doesNotMatch(text(report), /причина не записана/u);
  assert.match(report, /<p class="break-words t-meta text-fg-3" data-row-review="">Сверено<\/p>/u);
  // Ширины столбцов: суммы — не шире нужного, место — тексту (от 70rem).
  assert.match(report, /<col class="w-\[11%\] @min-\[70rem\]\/sales-records:w-\[9\.5%\]"\/>/u);
  // 307: у того, кто меняет записи, есть узкий столбец «Убрать» / «Вернуть»; суммы остаются в тех же ширинах.
  assert.match(report, /<col class="w-\[11%\] @min-\[70rem\]\/sales-records:w-\[14%\]"\/>/u);
  assert.match(report, /<col class="w-\[10%\] @min-\[70rem\]\/sales-records:w-\[8\.5%\]"\/>/u);
  // «Изменить план месяца» — тем же шевроном, что группы правки, без знака браузера.
  assert.match(report, /<details class="group"><summary class="flex min-h-12 w-fit cursor-pointer list-none [^"]*\[&amp;::-webkit-details-marker\]:hidden">Изменить план месяца<svg/u);
  // Клик по строке открывает запись в панели рядом со списком — просмотром (Э8.6), и у того, кто исправляет.
  assert.match(report, /href="\/finance\?tab=sales&amp;year=2026&amp;month=9&amp;record=78787878-5555-4555-8555-000000000001"/u);
  assert.doesNotMatch(report, /edit=true/u);
  assert.match(report, /data-layout="full"/u);
  assert.doesNotMatch(report, /queue-detail-panel/u);
});

test("rendered «Отчёт продаж»: the record opens in the right panel as a view first, next to a compact table; the form saves quietly", () => {
  const page = pages.get("report-panel");
  assert.equal(page.match(/<h1\b/gu)?.length, 1, "the page keeps its one h1");
  assert.equal(solidRed(page), 1, "«Добавить продажу» stays the only red");
  assert.match(page, /aria-label="Записи продаж"/u, "the list stays");
  assert.match(page, /<dialog open="" aria-labelledby="sale-panel-title" data-testid="queue-detail-panel"/u);
  assert.match(page, /<h2 id="sale-panel-title" tabindex="-1" data-queue-heading="" class="t-record-title[^"]*">Айжан Примерова<\/h2>/u);
  // Без подписи над заголовком панели: имя несёт панель само.
  assert.doesNotMatch(page, /<p class="t-caption text-fg-2">Запись продажи<\/p>/u);
  // Э8.6: строка открывает просмотр — причина пометки словами, спокойная «Исправить запись», суммы с «Остатком».
  assert.match(page, /data-testid="sales-record-preview"/u);
  assert.doesNotMatch(page, /data-testid="sales-register-form"/u);
  const panel = text(page.slice(page.indexOf("<dialog"), page.indexOf("</dialog>")));
  // 307: рядом с «Исправить запись» стоит «Убрать» (его маленькое окно закрыто, но есть в разметке).
  assert.match(panel, /Статус не указан Исправить запись Убрать Убрать из продаж Оплатил частично Не оплатил Заметка Убрать Отмена Стоимость 1 500 USD Оплачено 600 USD Остаток 900 USD/u);
  const preview = page.slice(page.indexOf("<dialog"), page.indexOf("</dialog>"));
  assert.match(preview, /<p class="t-meta text-fg-2" data-record-status-missing="">Статус не указан<\/p>/u, "quiet word, not a review line");
  assert.doesNotMatch(preview, /data-record-review=/u);
  // Написание в записи — опрятно (без пробелов по краям и двойных), без опечатки внутри кавычек.
  assert.match(panel, /Менеджер Санжар Эскизов в записи: «санжар эскизов»/u);
  assert.match(page, /<a class="[^"]*" data-testid="sales-record-edit" href="\/finance\?tab=sales&amp;year=2026&amp;month=9&amp;record=78787878-5555-4555-8555-000000000002&amp;edit=true">Исправить запись<\/a>/u);
  assert.doesNotMatch(page.slice(page.indexOf("<dialog"), page.indexOf("</dialog>")), /(?<![\w:-])bg-(?:accent|fg)(?![\w-])/u, "a quiet «Исправить запись»");
  assert.match(page, /data-testid="queue-detail-close" [^>]*href="\/finance\?tab=sales&amp;year=2026&amp;month=9"/u);
  assert.match(page, /data-selected="" class="[^"]*bg-surface-2/u);
  assert.doesNotMatch(page, /← К отчёту/u);
  // Панель закреплена от сводки: суммы, строка инструментов и записи — в колонке сетки «список | панель».
  const split = page.indexOf('class="mt-4 xl:grid xl:grid-cols-[minmax(0,1fr)_var(--side-panel-width)]');
  assert.ok(split > 0 && split < page.indexOf('data-testid="sales-money-summary"')
    && page.indexOf('data-testid="sales-money-summary"') < page.indexOf('data-testid="sales-report-toolbar"')
    && page.indexOf('data-testid="sales-report-toolbar"') < page.indexOf('aria-label="Записи продаж"')
    && page.indexOf('aria-label="Записи продаж"') < page.indexOf("<dialog"), "summary, toolbar and list share the column next to the panel");
  // Рядом с открытой записью список — таблица с короткими столбцами, а не карточки.
  assert.match(page, /<table role="table" class="block w-full text-left @min-\[32rem\]\/sales-records:table @min-\[32rem\]\/sales-records:table-fixed" data-layout="compact">/u);
  assert.match(text(page), /Студент Дата Стоимость Оплачено Остаток Уточнить Алина Переданная/u);
  assert.equal(page.slice(page.indexOf("<colgroup"), page.indexOf("</colgroup>")).match(/<col\b/gu)?.length, 6);
  // Суммы — не уже «120 000 KGS» при любой ширине колонки (19,5% от 32rem, 15% от 42rem); имя — шире, чем было.
  assert.match(page, /<col class="w-\[19\.5%\] @min-\[42rem\]\/sales-records:w-\[15%\]"\/>/u);
  assert.match(page, /<col class="w-\[30\.5%\] @min-\[42rem\]\/sales-records:w-\[25%\]"\/>/u);
  // Уже 42rem столбца «Уточнить» нет: помеченная строка — строкой «Уточнить: …» под именем (12 px, нейтральная),
  // только у помеченных записей; от 42rem и на телефоне (строки стопкой) её нет — там свой столбец и своя строка.
  const mark = /<span class="truncate t-meta text-fg-2 hidden @min-\[32rem\]\/sales-records:block @min-\[42rem\]\/sales-records:hidden" title="Уточнить: ([^"]+)" data-row-review-mark="">Уточнить: ([^<]+)<\/span>/gu;
  const marks = [...page.matchAll(mark)];
  assert.equal(marks.length, 5, "one per flagged row of the month, except the one flagged only for an unspecified status");
  assert.ok(marks.every(([, title, words]) => title === words.trim()));
  assert.ok(marks.every(([, title]) => !/статус оплаты не указан/u.test(title)), "the unspecified status alone leaves no «Уточнить» line");
  assert.doesNotMatch(pages.get("report"), /data-row-review-mark/u, "the full table keeps its «Уточнить» column");

  // «Исправить запись» — форма в той же панели; «Отмена» возвращает к просмотру записи.
  const edit = pages.get("report-panel-edit");
  assert.equal(solidRed(edit), 1);
  assert.match(edit, /data-testid="sales-register-form"/u);
  assert.match(edit, /<button type="submit" class="v3-raised [^"]*bg-fg[^"]*"[^>]*>Сохранить продажу<\/button>/u);
  assert.match(edit, /href="\/finance\?tab=sales&amp;year=2026&amp;month=9&amp;record=78787878-5555-4555-8555-000000000002">Отмена<\/a>/u);
  assert.doesNotMatch(edit, /data-testid="sales-contract-amount"/u, "one currency: no contract amount field");
  assert.match(text(edit), /Нужно уточнить данные Отметка ставится сама, пока нет даты продажи, стоимости, оплаты или суммы в валюте договора\./u);

  // Оплата в другой валюте без суммы в валюте договора: пометка словами, остатка нет — и почему.
  const cross = text(pages.get("report-panel-cross").slice(pages.get("report-panel-cross").indexOf("<dialog")));
  assert.match(cross, /Нужно уточнить: нет суммы в валюте договора Исправить запись Убрать Убрать из продаж Оплатил частично Не оплатил Заметка Убрать Отмена Стоимость 1 800 USD Оплачено 45 000 KGS Оплачено в валюте договора не указано Остаток — Остатка нет: оплата в другой валюте, нет курса EVO\./u);
  // Форма: «Оплачено в валюте договора» — под «Оплачено», в валюте стоимости.
  const crossEdit = pages.get("report-panel-cross-edit");
  const field = crossEdit.indexOf('data-testid="sales-contract-amount"');
  assert.ok(field > crossEdit.indexOf(">Оплачено</span>") && field < crossEdit.indexOf("Если сумма неизвестна"), "under «Оплачено»");
  assert.match(text(crossEdit.slice(crossEdit.lastIndexOf("<div", field))), /^Оплачено в валюте договора USD Сколько оплачено в USD, валюте стоимости\. Система валюты не пересчитывает; без этой суммы остатка нет и запись отмечается «Нужно уточнить»\./u);
  assert.match(crossEdit, /<input inputMode="decimal" pattern="\[0-9\]\+\(\[\.,\]\[0-9\]\{1,2\}\)\?" aria-describedby="sales-contract-amount-hint" class="[^"]*min-h-11[^"]*" value=""\/>/u);
  // С суммой в валюте договора: остаток от неё, пометки нет; в списке — строка валюты стоимости, пары валют нет.
  const contract = text(pages.get("report-panel-contract").slice(pages.get("report-panel-contract").indexOf("<dialog")));
  assert.match(contract, /Руслан Прототипов Сведения из записи отчёта\. Исправить запись Убрать Убрать из продаж Оплатил частично Не оплатил Заметка Убрать Отмена Стоимость 1 800 USD Оплачено 45 000 KGS Оплачено в валюте договора 520 USD Остаток 1 280 USD/u);
  assert.doesNotMatch(contract, /Нужно уточнить:/u);
  const list = pages.get("report-panel-contract-list");
  assert.match(text(list), /Руслан Прототипов Малайзия · Бакалавриат Айдана Макетова 03\.09 1 800 USD 45 000 KGS остаток 1 280 USD Сверено/u);
  assert.match(list, /title="45\s000\sKGS; в валюте договора 520\sUSD">45\s000\sKGS<\/span>/u);
  assert.match(text(list), /Валюта Стоимость Оплачено Остаток KGS 120 000 50 000 70 000 USD 10 300 6 320 3 980 Не вошли/u);
  assert.doesNotMatch(list, /data-money-cross/u);
});

test("rendered «Отчёт продаж»: the report month stays visible where rows differ in it, and the sums name their basis", () => {
  const reportMonthCell = (month, words, compact) => new RegExp(`<td role="cell" class="[^"]*" data-report-month="${month}"><time dateTime="${month}" class="block truncate t-body-compact text-fg-2 font-mono tabular-nums" title="Месяц отчёта: ${words}">${compact.replace(".", "\\.")}</time></td>`, "u");
  const reportMonthLine = (month, words) => `<p class="truncate t-meta text-fg-2" data-report-month="${month}">Месяц отчёта: ${words}</p>`;
  // Рядом с открытой записью (Э8.6) месяц отчёта — второй строкой под датой, 12 px: своему столбцу там места нет.
  const reportMonthUnderDate = (month, words, compact) => `<time dateTime="${month}" data-report-month="${month}" class="block t-meta text-fg-2 font-mono tabular-nums" title="Месяц отчёта: ${words}"><span class="sr-only">месяц отчёта </span>${compact}</time>`;
  // Месяц — один месяц отчёта: столбца и строки нет.
  const month = pages.get("report");
  assert.doesNotMatch(month, /data-report-month|Месяц отчёта/u);
  // «Весь 2026 год»: столбец «Месяц отчёта» (широкий контейнер; рядом с открытой записью — второй
  // строкой под датой, Э8.6) и строка «Месяц отчёта: …» (узкий: телефон) у каждой записи — видимым
  // текстом, не подсказкой.
  for (const [name, head, columns] of [
    ["report-year", "Студент Страна · программа Менеджер Дата Месяц отчёта Стоимость Оплачено Остаток Уточнить", 10],
    ["report-year-panel", "Студент Дата Месяц отчёта Стоимость Оплачено Остаток Уточнить", 6],
  ]) {
    const year = pages.get(name);
    assert.ok(text(year).includes(head), name);
    if (name === "report-year") {
      assert.match(year, reportMonthCell("2026-08", "Август 2026", "08.2026"));
      assert.match(year, reportMonthCell("2026-07", "Июль 2026", "07.2026"));
    } else {
      assert.ok(year.includes(reportMonthUnderDate("2026-08", "Август 2026", "08.2026")));
      assert.ok(year.includes(reportMonthUnderDate("2026-07", "Июль 2026", "07.2026")));
      assert.equal(year.match(/<time dateTime="\d{4}-\d{2}" data-report-month=/gu)?.length, 12, "under the date of every row");
      assert.doesNotMatch(year, /<td role="cell" class="[^"]*" data-report-month=/u, "no report-month column beside the record");
      assert.match(year, /<th role="columnheader" scope="col" class="px-1\.5 py-2 font-medium" title="Дата продажи и под ней месяц отчёта">Дата<span class="block">Месяц<span class="sr-only"> отчёта<\/span><\/span><\/th>/u);
    }
    assert.ok(year.includes(reportMonthLine("2026-09", "Сентябрь 2026")));
    assert.ok(year.includes(reportMonthLine("2026-07", "Июль 2026")));
    assert.equal(year.match(/<p class="truncate t-meta text-fg-2" data-report-month=/gu)?.length, 12, "every row of the year");
    assert.doesNotMatch(year, /<span class="sr-only">\. Месяц отчёта/u, "not a screen-reader-only copy");
    assert.equal(year.slice(year.indexOf("<colgroup"), year.indexOf("</colgroup>")).match(/<col\b/gu)?.length, columns);
    assert.match(year, /<p class="t-meta text-fg-2" data-money-basis="12">Суммы по 12 записям года отчёта, из них 1 без даты продажи<\/p>/u);
  }
  assert.match(pages.get("report-year-panel"), /data-testid="queue-detail-panel"/u);
  // Срез июля «записаны в другой месяц отчёта»: у строки её месяц отчёта; основа сумм — эти продажи,
  // а не «записи месяца отчёта».
  const elsewhere = pages.get("report-elsewhere");
  assert.match(text(elsewhere), /Продажи периода, записанные в другой месяц отчёта — июль 2026\./u);
  assert.match(elsewhere, /<p class="t-meta text-fg-2" data-money-basis="1">Суммы по 1 записи с датой продажи в этом месяце и другим месяцем отчёта<\/p>/u);
  assert.doesNotMatch(elsewhere, /записи месяца отчёта|записям месяца отчёта/u);
  assert.match(elsewhere, reportMonthCell("2026-08", "Август 2026", "08.2026"));
  assert.ok(elsewhere.includes(reportMonthLine("2026-08", "Август 2026")));
  assert.match(text(elsewhere), /Эрлан Выдуманный Малайзия · Бакалавриат Санжар Эскизов 30\.07 08\.2026 2 000 USD 2 000 USD/u);
  // Больше 500 записей: остатка нет, суммы — сервера по записям, и неуточнённые значения,
  // которых в них нет, названы числом (как до Э4).
  const bulk = pages.get("report-bulk");
  const money = bulk.slice(bulk.indexOf('data-testid="sales-money-summary"'), bulk.indexOf("</section>", bulk.indexOf('data-testid="sales-money-summary"')));
  assert.match(text(money), /Суммы по 520 записям месяца отчёта Стоимость, оплачено и остаток по валютам Валюта Стоимость Оплачено по записям USD/u);
  assert.doesNotMatch(money, />Остаток</u);
  // Как 247: неуточнённая оплата — каждая запись без суммы оплаты (75 без стоимости и оплаты + 41 неразобранная).
  assert.match(text(money), /Остаток не посчитан: в выборке больше 500 записей — сузьте период или фильтры\. В денежные итоги не включены неуточнённые значения: стоимость — 75, оплата — 116\. Валюты не пересчитываются/u);
  const view = salesView();
  assert.match(view, /workspace\.unresolvedCostCount > 0 \|\| workspace\.unresolvedPaidCount > 0/u);
});

test("rendered «Отчёт продаж»: a sale of another year keeps «ДД.ММ» in the date cell, its year on a second 12 px mono line", () => {
  assert.deepEqual(salesDayParts("2026-09-03", 2026), { day: "03.09", year: null });
  assert.deepEqual(salesDayParts("2025-12-28", 2026), { day: "28.12", year: "2025" });
  assert.equal(salesDay("2026-09-03", 2026), "03.09");
  assert.equal(salesDay("2025-12-28", 2026), "28.12.25", "one line where there is room: the phone row and the panel");
  // «Айжан Примерова» с датой продажи 28.12.2025 в отчёте 2026 (Э8.6): ячейке «Дата» (≈50 px рядом с записью,
  // ≈72 px в полной таблице) хватает «ДД.ММ», год — второй строкой 12 px, а не «28.12.25» поверх «Стоимости».
  const cell = '<time dateTime="2025-12-28" class="t-body-compact text-fg-2 font-mono tabular-nums">28.12<span class="block t-meta" data-sale-year="2025"><span class="sr-only">.</span>2025</span></time>';
  const phoneLine = '<p class="truncate t-meta text-fg-2"><time dateTime="2025-12-28" class="font-mono tabular-nums">28.12.25</time> · Санжар Эскизов · Малайзия · Бакалавриат</p>';
  for (const [name, layout] of [["report-other-year", "full"], ["report-other-year-panel", "compact"], ["report-other-year-all-panel", "compact"]]) {
    const page = pages.get(name);
    assert.match(page, new RegExp(`<table role="table" class="[^"]*" data-layout="${layout}">`, "u"), name);
    assert.ok(page.includes(`">${cell}`), `${name}: the date cell`);
    assert.equal(page.match(/data-sale-year=/gu)?.length, 1, `${name}: only the other-year sale`);
    assert.doesNotMatch(page, /<td role="cell" class="[^"]*"><time dateTime="2025-12-28"[^>]*>28\.12\.25/u, `${name}: no «ДД.ММ.ГГ» in the cell`);
    assert.ok(page.includes(phoneLine), `${name}: the phone row keeps one line`);
  }
  // «Весь год» рядом с записью: под датой — год, под ним — месяц отчёта.
  assert.ok(pages.get("report-other-year-all-panel").includes(`${cell}<time dateTime="2026-09" data-report-month="2026-09" class="block t-meta text-fg-2 font-mono tabular-nums" title="Месяц отчёта: Сентябрь 2026"><span class="sr-only">месяц отчёта </span>09.2026</time></td>`));
  // Панель записи — «Дата продажи» одной строкой: ширины хватает.
  assert.ok(pages.get("report-other-year-panel").includes('<dt class="text-fg-2">Дата продажи</dt><dd class="min-w-0 break-words text-fg"><time dateTime="2025-12-28" class="font-mono tabular-nums">28.12.25</time></dd>'));
  // Продажи года отчёта — одной строкой «ДД.ММ», как было.
  for (const name of ["report", "report-panel", "report-year-panel"]) assert.doesNotMatch(pages.get(name), /data-sale-year=/u, name);
});

test("rendered «Отчёт продаж»: «Архив» shows how many records, with no sums and no remainder, as the server and main do", () => {
  const page = pages.get("report-archive");
  assert.doesNotMatch(page, /sales-money-summary|sales-money-table|Суммы по/u, "no money summary for archived records");
  assert.match(page, /<p class="border-y border-border py-3 t-meta text-fg-2" data-testid="sales-archive-basis" data-archive-count="2">В архиве — 2 записи месяца отчёта\. Архивные записи не входят в рабочие итоги: суммы и остаток по ним не считаются\.<\/p>/u);
  assert.match(text(page), /Студент Страна · программа Менеджер Дата Стоимость Оплачено Уточнить/u);
  assert.doesNotMatch(page, />Остаток<|data-no-remainder|>остаток </u, "no remainder column or cell");
  assert.equal(page.slice(page.indexOf("<colgroup"), page.indexOf("</colgroup>")).match(/<col\b/gu)?.length, 7);
  // Строки — прежние стоимость и оплата по записи; неизвестная оплата — словами.
  assert.match(text(page), /Ольга Архивная Малайзия · Бакалавриат Санжар Эскизов 08\.09 1 500 USD 600 USD В архиве/u);
  assert.match(text(page), /Марат Отложенный Малайзия · Бакалавриат Санжар Эскизов 16\.09 1 500 USD — В архиве/u);
  assert.match(page, /<a [^>]*aria-current="true" class="v3-choice[^"]*" href="\/finance\?tab=sales&amp;year=2026&amp;month=9">Архив<\/a>|href="\/finance\?tab=sales&amp;year=2026&amp;month=9"[^>]*>Архив<\/a>/u);
  assert.equal(solidRed(page), 1);
  const view = salesView();
  assert.match(view, /const summaryRead = workspace && !creatingForm && !archiveView \? await readSummaryRows\(/u, "no all-pages read for the archive");
});

test("rendered «Отчёт продаж»: «Поступления и возвраты за месяц» keeps its read, words and states, below the records", () => {
  const page = pages.get("report-cash");
  const start = page.indexOf('data-testid="sales-cash-totals"');
  assert.ok(start > page.indexOf('aria-label="Записи продаж"'), "below the records");
  const cash = page.slice(start, page.indexOf("</section>", start));
  assert.match(text(cash), /Поступления и возвраты за месяц Подтверждённые финансовые события всей организации по дате операции, время Бишкека\. Фильтры строк продаж на этот блок не влияют\. Расходы третьих сторон не являются выручкой EVO\./u);
  assert.match(text(cash), /USD Получено 5 400,00 USD Возвращено 600,00 USD Итого 4 800,00 USD KGS Получено 50 000,00 KGS Возвращено 0,00 KGS Итого 50 000,00 KGS/u);
  assert.equal(cash.match(/<dl\b/gu)?.length, 2, "a term list per currency, as before");
  assert.equal(cash.match(/<dt>/gu)?.length, 6);
  // Без сводки (роль её не читает) блока нет, как и прежде.
  assert.doesNotMatch(pages.get("report"), /sales-cash-totals/u);
  const view = salesView();
  assert.match(view, /Не удалось загрузить финансовую сводку\. Обновите страницу, чтобы повторить\./u);
  assert.match(view, /В этом месяце подтверждённых финансовых событий нет\./u);
  assert.match(view, /\{workspace && cash && cash\.status !== "not_allowed" && month \?/u);
});

test("the page wires Lead 360 through the board's reads and «Оформить продажу» through the report's own search", () => {
  const page = read("src/app/(staff)/profile/page.tsx");
  assert.match(page, /const leadSales = view && !caseTarget && view\.details\.routeTarget\.leadId \? view\.sales : null;/u);
  assert.match(page, /readsOwners \? readPipelineOwnerOptions\(actor\)\.catch\(\(\) => null\) : null,/u);
  assert.match(page, /staffHasPermission\(actor, "lead\.sales\.workflow\.manage"\) && staffHasPermission\(actor, "lead\.sales\.owner\.assign"\)/u);
  // Э8.4: «Передача» читает договор и платежи того же дела, что вкладка «Договор и оплата» (188), только на «Обзоре».
  assert.match(page, /const leadAgreementCaseId = leadSales && tab === "overview" && tabAccess\.finance\s+\? view\?\.details\.admissions\?\.studentCaseId \?\? leadSales\.handoff\.caseId : null;/u);
  assert.match(page, /leadAgreementCaseId \? readCaseAgreement\(actor, leadAgreementCaseId\)\.catch\(\(\) => \(\{ status: "unavailable" as const \}\)\) : null,/u);
  assert.match(page, /agreement: leadAgreement,/u);
  assert.match(page, /gateForms: Boolean\(view\.sales && view\.details\.routeTarget\.leadId && hasHandoffGateForms\(view\.sales\.gate, isStaffPreview\(actor\)\)\)/u);
  // Student 360 (Э4): действия дела у заголовка — `caseParts.actions`, как у Lead 360.
  assert.match(page, /action=\{caseParts\?\.actions \?\? leadParts\?\.actions\}/u);
  // Вкладка браузера остаётся «Лид — EVO CRM».
  assert.match(read("src/lib/v3/navigation.ts"), /isLeadProfile\(query\)\) return "Лид";/u);
  const drawer = read("src/components/staff/profile/LeadStepDrawer.tsx");
  assert.match(drawer, /<PipelineDecisionForm\s+key=\{`\$\{lead\.leadId\}:\$\{lead\.workflowVersion\}`\}/u);
  // Панель ставит фокус на «Следующее действие», после сохранения закрывается и возвращает фокус.
  assert.match(drawer, /element\.querySelector<HTMLElement>\('textarea\[name="next_action_text"\]'\)/u);
  assert.match(drawer, /if \(element\?\.matches\(":popover-open"\)\) element\.hidePopover\(\);/u);
  assert.match(drawer, /if \(back\?\.isConnected\) back\.focus\(\);/u);
  assert.match(drawer, /onSaved=\{closeSaved\}/u);
  const view = salesView();
  assert.match(view, /const leadId = creatingForm && typeof query\.lead === "string" \? parseSalesUuid\(query\.lead\) : null;/u);
  assert.match(view, /getPlatformSalesLead\(actor, leadId\)\.then\(\(lead\) => lead\?\.clientDisplayName \? \{ id: lead\.leadId, query: lead\.clientDisplayName \} : null, \(\) => null\)/u);
  // Строка открывает запись просмотром (Э8.6); форма — «Исправить запись».
  assert.match(view, /const rowHref = \(row: SalesRegisterRow\) => href\(\{ record: row\.id \}\);/u);
  const forms = read("src/components/staff/SalesRegisterForms.tsx");
  assert.match(forms, /const result = await searchSalesRegisterStudentsAction\(wanted\.query\)/u);
  assert.match(forms, /const lead = result\.leads\.find\(item => item\.id === wanted\.id\) \?\? null;\s+if \(lead\) chooseLead\(lead\);/u);
  // Главная рисует отчёт без признака облика: облик один (Э1.5).
  assert.match(read("src/components/staff/sales-next/SalesTabView.tsx"), /<SalesRegisterNextView actor=\{actor\} query=\{query\} dynamics=\{section\} tabs=\{tabs\} \/>/u);
});

test("failure and vocabulary copy after review: nothing claims an outcome the code does not know, one wording per concept", () => {
  // Исход неизвестен — текст не называет его провалом и не обещает «ничего не записано».
  assert.match(read("src/components/staff/SalesRegisterForms.tsx"), /unavailable: "Не удалось подтвердить сохранение\. Проверьте запись и повторите\."/u);
  assert.match(read("src/components/staff/requests/TakeLead.tsx"), /request_conflict: "Это уже отправлялось\. Обновите список и проверьте, взят ли лид\."/u);
  // `gate_blocked` — три ответа базы (`gate_incomplete`, `contract_required`, `gate_handoff_blocked`): текст общий, не «сначала договор и платёж».
  assert.match(read("src/components/staff/profile/ProfileSalesTransition.tsx"), /gate_blocked: "Пока нельзя: нужны подтверждённые договор и первый платёж, либо исключение\."/u);
  const amo = read("src/components/staff/profile/ProfileAmoCrmCommandSection.tsx");
  assert.match(amo, /AMOCRM_UNAVAILABLE\[locale\]/u);
  assert.match(amo, /ky: "amoCRM абалын текшерүү мүмкүн болгон жок\./u);
  assert.doesNotMatch(amo, /Ничего не записано|Передача в amoCRM/u);
  // Кнопка из отменённой «Рассрочки» не возвращается под другим именем: у блока заголовок «Транши», и кнопка — про транши.
  const agreement = read("src/components/staff/profile/CaseAgreementBlock.tsx");
  assert.match(agreement, /"Разбить на транши"/u);
  assert.doesNotMatch(agreement, /Разбить на части/u);
  // «Источник» / «Откуда узнал» в форме те же, что в «Сведениях» Lead 360 и в «Маркетинге»: подписи формы проверяет
  // отрисовка в tests/v3-e8-critical-fixes.test.mjs.
  assert.match(read("src/lib/v3/requests-view.ts"), /all: "Включая разобранные"/u);
});
