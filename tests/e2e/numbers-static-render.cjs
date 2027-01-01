"use strict";

// CJS-скрипт с runtime require-hook'ом (Module._extensions): компиляция
// .ts/.tsx на лету возможна только через require (тот же приём, что в
// case-static-render.cjs и boards-static-render.cjs).
/* eslint-disable @typescript-eslint/no-require-imports */

/**
 * Статический рендер Э2 «Честные числа» (решения владельца 26.09.2026,
 * миграция 247): НАСТОЯЩИЕ компоненты с СИНТЕТИЧЕСКИМИ данными — имена,
 * числа и записи выдуманы для проверки вёрстки и не являются записями EVO.
 * Живой Supabase и права проверяет supabase/tests/platform_sales_one_truth.sql.
 *
 *  - Lead 360 (`/profile?id=…`): `Profile` с полосой «Передача» —
 *    переданный лид как в production (передан 18.09, запись о продаже в
 *    архиве: предупреждение словами и «Открыть запись»), лид, проданный в
 *    уже открытое дело (208: дата по квитанции; договор и оплата — по записи
 *    отчёта; приём в CRM не отмечается — сказано словами), и лид до передачи
 *    (полоса нейтральна, формы подтверждения спокойные);
 *  - «Отчёт продаж»: настоящий `SalesRegisterView` с подменёнными чтениями —
 *    заголовок «Продажи за сентябрь» по дате продажи и названные расхождения
 *    с таблицей месяца отчёта — ссылками на эти записи; и сама таблица по
 *    ссылке «без даты продажи» (`sale=undated`);
 *  - «Динамика по дням»: настоящие чтения периода и доски с подменёнными
 *    RPC — переданный лид в «Переданы» (а не «Новый») и на доске, и в
 *    когорте периода; кабинет без продажи не передача; «Продажи за период»
 *    по тому же определению, что заголовок отчёта.
 *
 *   node tests/e2e/numbers-static-render.cjs --json
 *     → stdout: JSON [{ name, html }] (для tests/v3-honest-numbers.test.mjs).
 *   node tests/e2e/numbers-static-render.cjs --screenshots [outDir]
 *     → снимки Playwright Chromium 1440×900 и 390×844 (во весь рост) в
 *       outDir (по умолчанию .impeccable/review, не коммитится):
 *       numbers-<сценарий>-<ширина>.png и метрики на каждый снимок.
 *   node tests/e2e/numbers-static-render.cjs --json-e4
 *     → stdout: JSON [{ name, html }] страниц Э4 ниже
 *       (для tests/v3-e4-work-surfaces.test.mjs).
 *   node tests/e2e/numbers-static-render.cjs --e4-screenshots [outDir]
 *     → Э4 (27.09.2026): Lead 360 как рабочая карточка — лид на раннем этапе,
 *       «Потенциальный клиент», переданный лид; Э8.4 (28.09): лид с делом,
 *       где загружен договор и записан платёж (чтение 188 синтетикой),
 *       переданный лид без записи отчёта и куратора, вкладка «Договор и
 *       оплата» лида без дела — и «Отчёт продаж» (список,
 *       открытая запись в панели, «Весь 2026 год» — и с открытой записью,
 *       срез «записаны в другой месяц отчёта», больше 500 записей — суммы
 *       сервера, «Поступления и возвраты за месяц»), 1440×900, 1280×800 и 390×844 во
 *       весь рост: e4-<сценарий>-<ширина>.png, высота страницы, число
 *       сплошных красных и видимых месяцев отчёта на каждый снимок.
 *   node tests/e2e/numbers-static-render.cjs --e86-screenshots [outDir]
 *     → Э8.6 (28.09.2026): запись открывается просмотром — «Нужно уточнить»
 *       словами и «Исправить запись»; оплата в другой валюте без суммы и с
 *       суммой в валюте договора (панель, форма, список); меню менеджера по
 *       ключу; экран «Менеджеры в отчёте». 1440×900, 1280×800, 1024×768 и
 *       390×844 во весь рост (у панели от 1280 — ещё снимок после прокрутки):
 *       e86-<сценарий>-<ширина>.png, переполнение, сплошной красный, текст
 *       мельче 12 px, цели ниже 44 px, верх панели относительно колонки
 *       списка, вид таблицы записей, обрезанные имена и строки «Уточнить: …»
 *       под именем; продажа другого года (28.12.2025) — год второй строкой
 *       под датой. Ошибка — обрезанная сумма строки или заголовок столбца,
 *       столбец сумм, в который не входит «120 000 KGS», и дата или месяц
 *       отчёта, вышедшие за поле своей ячейки.
 *   node tests/e2e/numbers-static-render.cjs --f1 [outDir]
 *     → Э7 «Одна боковая панель везде»: «Отчёт продаж» с записью, открытой
 *       по адресу (`?record=…&edit=true`), на
 *       1440×900, 1280×800, 1024×768 (лист справа) и 390×844 — снимки `f1-report-<ширина>.png`
 *       и замеры `tests/e2e/side-panel-probe.cjs`. Отчёт — серверный
 *       компонент: список и тело записи остаются серверной разметкой, а
 *       панель в браузере — настоящая `SidePanel` (сборка esbuild) с шапкой и
 *       телом той же разметки. Адрес — состояние стенда: закрытие снимает
 *       запись с адреса (строка теряет выбор, сетка — вторую колонку), ссылка
 *       строки открывает её снова; путь Esc → строка → открыть → «Закрыть» →
 *       строка идёт по-настоящему в React. Нарушение — исключение.
 */

const { existsSync, mkdirSync, readFileSync, writeFileSync } = require("node:fs");
const Module = require("node:module");
const { join, resolve } = require("node:path");
const { pathToFileURL } = require("node:url");
const ts = require("typescript");

const ROOT = resolve(__dirname, "../..");

const compile = (source, fileName) =>
  ts.transpileModule(source, {
    fileName,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
for (const extension of [".ts", ".tsx"]) {
  Module._extensions[extension] = (module, filename) => {
    module._compile(compile(readFileSync(filename, "utf8"), filename), filename);
  };
}
Module._extensions[".png"] = (module, filename) => {
  module.exports = { src: pathToFileURL(filename).href, width: 1843, height: 842 };
};
Module._extensions[".css"] = (module) => {
  module.exports = new Proxy({}, { get: (_target, key) => (typeof key === "string" ? key : undefined) });
};

// --- синтетические данные ---------------------------------------------------
const ORG = "eeeeeeee-4444-4444-8444-000000000000";
const ME = "aaaaaaaa-1111-4111-8111-000000000001";
const LEAD_ID = "dddddddd-3333-4333-8333-000000000001";
const uuid = (prefix, n) => `${prefix}-5555-4555-8555-${String(n).padStart(12, "0")}`;
const ADMIN = {
  authUserId: "bbbbbbbb-7777-4777-8777-000000000001", profileId: "bbbbbbbb-7777-4777-8777-000000000002",
  membershipId: ME, organizationId: ORG, displayName: "Администратор (синтетический)", systemRole: "admin",
  platformAccessVersion: 1, assignments: [], permissionKeys: [], email: "synthetic@example.invalid", presentationRole: null,
};
// «Сегодня» — 26.09.2026 (полоса считает год от текущих часов; даты фикстур в этом году).
const CURATOR_NAME = "Айгерим Условная";

// Три лида Lead 360 — то, что вернуло бы staff_lead_handoff_strip_v1.
const STRIPS = {
  // Как в production 26.09: передан 18.09 через 088, запись о продаже в архиве.
  handed: {
    leadId: LEAD_ID, stage: "handed_off",
    handoff: { completedAt: "2026-09-18T05:00:00.000Z", evidence: "handoff", acceptanceRecordable: true },
    contract: { confirmed: true, confirmedAt: "2026-09-17T05:00:00.000Z" }, firstPayment: { receivedDate: "2026-09-17" },
    report: { status: "available", record: { id: uuid("12341234", 1), reportMonth: "2026-09-01", saleDate: "2026-09-17", archived: true,
      hasContractNumber: true, paid: { minor: 60000, currency: "USD" }, link: "sale" } },
    curator: { displayName: CURATOR_NAME, assignedAt: "2026-09-18T05:05:00.000Z" },
    acceptance: { decision: "accepted", at: "2026-09-19T03:30:00.000Z" },
  },
  // Продажа сохранена в отчёте в уже открытое дело (208): дата — по квитанции;
  // строка условий ничего не подтверждает — договор и оплата по записи отчёта
  // (та же запись «Алина Переданная» в «Отчёте продаж»: 22.09, оплачено 600 USD);
  // ответ куратора записать нельзя (182 требует строки 088).
  sold: {
    leadId: LEAD_ID, stage: "handed_off",
    handoff: { completedAt: "2026-09-23T03:00:00.000Z", evidence: "sales_report", acceptanceRecordable: false },
    contract: { confirmed: false, confirmedAt: null }, firstPayment: { receivedDate: null },
    report: { status: "available", record: { id: uuid("56565656", 1), reportMonth: "2026-09-01", saleDate: "2026-09-22", archived: false,
      hasContractNumber: false, paid: { minor: 60000, currency: "USD" }, link: "sale" } },
    curator: { displayName: CURATOR_NAME, assignedAt: "2026-09-23T03:00:00.000Z" }, acceptance: null,
  },
  // До передачи: квалифицирован, договора ещё нет.
  working: {
    leadId: LEAD_ID, stage: "qualified", handoff: null,
    contract: { confirmed: false, confirmedAt: null }, firstPayment: { receivedDate: null },
    report: { status: "available", record: null }, curator: null, acceptance: null,
  },
};
const GATE_BLOCKED = {
  organizationId: ORG, leadId: LEAD_ID, gateVersion: "2", gateState: "blocked", contractConfirmed: false,
  contractConfirmedByMembershipId: null, contractConfirmedAt: null, contractEvidenceReference: null, firstPaymentAmount: null,
  firstPaymentCurrency: null, firstPaymentDueDate: null, firstPaymentReceivedDate: null, firstPaymentConfirmedByMembershipId: null,
  firstPaymentConfirmedAt: null, firstPaymentEvidenceReference: null, overrideReason: null, overriddenByMembershipId: null,
  overriddenAt: null, normalHandoffAllowed: false, exceptionalHandoffAllowed: false, canConfirmContract: true,
  canConfirmFirstPayment: true, canOverrideGate: true, updatedAt: "2026-09-20T05:00:00.000Z",
};
const GATE_SATISFIED = {
  ...GATE_BLOCKED, gateVersion: "4", gateState: "satisfied", contractConfirmed: true, contractConfirmedByMembershipId: ME,
  contractConfirmedAt: "2026-09-17T05:00:00.000Z", contractEvidenceReference: "Договор № 0000 (синтетический)",
  firstPaymentAmount: 600, firstPaymentCurrency: "USD", firstPaymentDueDate: "2026-09-20", firstPaymentReceivedDate: "2026-09-17",
  firstPaymentConfirmedByMembershipId: ME, firstPaymentConfirmedAt: "2026-09-17T06:00:00.000Z",
  firstPaymentEvidenceReference: "Платёж 0000 (синтетический)", normalHandoffAllowed: true,
};
const LEAD_SCENARIOS = {
  "lead-handed": { strip: STRIPS.handed, gate: GATE_SATISFIED, stageKey: "new", next: "Передано в поступление" },
  "lead-sold": { strip: STRIPS.sold, gate: { ...GATE_BLOCKED, canConfirmContract: false, canConfirmFirstPayment: false, canOverrideGate: false },
    stageKey: "meeting_completed", next: "Передано в поступление" },
  "lead-working": { strip: STRIPS.working, gate: GATE_BLOCKED, stageKey: "qualified", next: "Отправить договор на подпись" },
};

// Э4: условия продажи и заметки лида — синтетика той же формы, что читает Lead 360.
const CONDITIONS = {
  leadId: LEAD_ID, organizationId: ORG, revision: 3, serviceLabel: "Поступление в Малайзию «под ключ»", signingDate: null,
  serviceCostRaw: "1500", serviceCostMinor: 150000, serviceCostCurrency: "USD", paidRaw: "", paidMinor: null, paidCurrency: null,
  paymentNote: "", wishesCountries: "Малайзия", wishesStudyFields: "IT, бизнес", wishesEducationLevel: "Бакалавриат",
  wishesIntakeYear: "2027", wishesIntakeSeason: "осень", wishesUniversities: "", educationCurrent: "11 класс", educationGrade: "",
  educationMarks: "", educationEnglish: "IELTS 6.0", educationCertificates: "", conditionsBudgetRaw: "8000", conditionsBudgetMinor: 800000,
  conditionsBudgetCurrency: "USD", conditionsBudgetPeriod: "year", conditionsScholarship: "", conditionsNote: "",
  updatedByMembershipId: ME, updatedAt: "2026-09-20T05:00:00.000Z", linkedSalesRegister: null,
};
const EMPTY_CONDITIONS = { ...CONDITIONS, serviceLabel: "", serviceCostRaw: "", serviceCostMinor: null, serviceCostCurrency: null,
  wishesStudyFields: "", wishesEducationLevel: "", wishesIntakeSeason: "", educationCurrent: "", educationEnglish: "",
  conditionsBudgetRaw: "", conditionsBudgetMinor: null, conditionsBudgetCurrency: null, conditionsBudgetPeriod: null };
const note = (body, at, author = "Санжар Эскизов") => ({ body, authorDisplayName: author, createdAt: at });
const E4_LEADS = {
  // Ранний этап: связались, следующий шаг с датой, условия почти пустые.
  early: { strip: { ...STRIPS.working, stage: "no_answer" }, gate: GATE_BLOCKED, stageKey: "no_answer",
    next: "Позвонить после консультации с родителями", due: "2026-09-29", conditions: EMPTY_CONDITIONS,
    notes: [note("Созвонились: интересует Малайзия, бюджет до 8 000 USD в год. Родители хотят консультацию.", "2026-09-25T09:40:00.000Z"),
      note("Пришла заявка с сайта, перезвонить вечером.", "2026-09-24T12:05:00.000Z")] },
  // «Потенциальный клиент»: условия заполнены, договора ещё нет — главное действие «Оформить продажу».
  // Связанная переписка — «Написать» у заголовка (на телефоне — значком).
  potential: { strip: { ...STRIPS.working, stage: "potential" }, gate: GATE_BLOCKED, stageKey: "potential",
    next: "Подписать договор", due: "2026-09-26", conditions: CONDITIONS,
    conversations: [{ conversationId: uuid("67676767", 1), subject: "Переписка с сайта (синтетическая)", queue: "sales", status: "open",
      updatedAt: "2026-09-20T05:00:00.000Z" }],
    notes: [note("Встреча прошла, семья согласна на пакет «под ключ». Ждём подписи договора.", "2026-09-23T10:15:00.000Z"),
      note("Назначили встречу в офисе на 23.09.", "2026-09-19T07:30:00.000Z"),
      note("Квалифицирован: 11 класс, IELTS 6.0, Малайзия, осень 2027.", "2026-09-16T08:00:00.000Z")] },
  // Э8.7 (254): «Потенциальный клиент» с записью отчёта, просто связанной с этим
  // лидом (владелец: «можно связать, но это не рабочее место, просто связать»).
  // «Оформить продажу» остаётся главным действием; рядом — «Запись в отчёте —
  // связана: ДД.ММ». Полоса «Передача» саму запись продажей не считает.
  linked: { strip: { ...STRIPS.working, stage: "potential", report: { status: "available", record: {
      id: uuid("56565656", 9), reportMonth: "2026-09-01", saleDate: "2026-09-18", archived: false,
      hasContractNumber: false, paid: null, link: "linked" } } },
    gate: GATE_BLOCKED, stageKey: "potential", next: "Подписать договор", due: "2026-09-26", conditions: CONDITIONS,
    notes: [note("Похожая запись уже есть в отчёте продаж — связали с лидом для контекста.", "2026-09-20T09:00:00.000Z")] },
  // Передан: этап доски «Переданы», строка передачи вместо шага, «Открыть дело» — нейтральное.
  handed: { strip: STRIPS.handed, gate: GATE_SATISFIED, stageKey: "new", next: "Передано в поступление", due: null,
    conditions: { ...CONDITIONS, signingDate: "2026-09-17", paidRaw: "600", paidMinor: 60000, paidCurrency: "USD" },
    handoff: { caseId: uuid("45454545", 1), canOpenCase: true },
    notes: [note("Договор подписан, первый платёж получен. Передаём куратору.", "2026-09-17T11:20:00.000Z")] },
  // Э8.4: передан, у дела загружен договор и записан платёж (чтение 188); подтверждения вручную нет —
  // полоса берёт договор и оплату из дела: «загружен 18.09», «оплачено 600 из 1 500 USD»; «Изменить» — на вкладку.
  case: { strip: { ...STRIPS.handed, contract: { confirmed: false, confirmedAt: null }, firstPayment: { receivedDate: null },
      report: { status: "available", record: { ...STRIPS.handed.report.record, archived: false, saleDate: "2026-09-18" } } },
    gate: { ...GATE_BLOCKED, canConfirmContract: false, canConfirmFirstPayment: false, canOverrideGate: false },
    stageKey: "new", next: "Передано в поступление", due: null, conditions: CONDITIONS,
    handoff: { caseId: uuid("45454545", 2), canOpenCase: true },
    agreement: { status: "ok", agreement: {
      organizationId: ORG, studentCaseId: uuid("45454545", 2), costMinor: "150000", costCurrency: "USD",
      contractCurrent: { id: uuid("78787878", 1), originalFilename: "dogovor-sinteticheskiy.pdf", uploadedAt: "2026-09-18T06:10:00.000Z",
        uploadedByDisplayName: "Санжар Эскизов" },
      contractHistory: [], tranches: [], trancheSumMinor: "150000", costMismatch: false,
      payments: [{ id: uuid("79797979", 1), obligationId: uuid("80808080", 1), amountMinor: "60000", currency: "USD", occurredOn: "2026-09-18",
        actorDisplayName: "Санжар Эскизов", eventType: "payment", receipts: [] }],
      paidMinor: "60000", remainingMinor: "90000", currencyMismatch: false, canWrite: true } },
    notes: [note("Договор загружен в дело, первый платёж 600 USD записан.", "2026-09-18T06:20:00.000Z")] },
  // Э8.4: передан, а продажи в отчёте нет и куратор не назначен — предупреждения ведут к действиям:
  // «Оформить продажу» и «Назначить куратора» (у Admin оба права).
  norecord: { strip: { ...STRIPS.handed, report: { status: "available", record: null }, curator: null, acceptance: null },
    gate: GATE_SATISFIED, stageKey: "new", next: "Передано в поступление", due: null, conditions: CONDITIONS,
    handoff: { caseId: uuid("45454545", 3), canOpenCase: true },
    notes: [note("Передали без записи в отчёте — оформить продажу.", "2026-09-18T07:00:00.000Z")] },
};

// Ключ написания менеджера — как platform_private.sales_manager_label_key (253):
// пробелы по краям, повторные пробелы, точки в конце, регистр — и ничего больше.
const managerKey = (label) => label.trim().replace(/\s+/gu, " ").replace(/[.\s]+$/u, "").toLowerCase();
// Причины пометки — как sales_register_row_v2 (253): только у помеченной записи.
function reviewReasonsOf(row) {
  if (!row.needsReview) return [];
  const reasons = [];
  if (row.signingDate === null) reasons.push("signing_date_missing");
  if (row.serviceCostMinor === null) reasons.push("service_cost_missing");
  if (row.paidMinor === null) reasons.push("paid_missing");
  if (row.serviceCostCurrency && row.paidCurrency && row.serviceCostCurrency !== row.paidCurrency
    && row.paidContractCurrency !== row.serviceCostCurrency) reasons.push("contract_amount_missing");
  for (const flag of row.importFlags) {
    if (flag === "status_unspecified" && !["оплачено", "частично оплачено", "не оплачено"].includes(row.statusRaw.trim().toLowerCase())) reasons.push(`import:${flag}`);
    if (flag === "phone_missing" && !row.phone.trim()) reasons.push(`import:${flag}`);
  }
  return reasons;
}
function withReasons(row) { return { ...row, reviewReasons: reviewReasonsOf(row) }; }

// «Отчёт продаж», сентябрь 2026: те же записи, что в SQL-наборе 247.
function saleRow(n, fields) {
  return {
    id: uuid("56565656", n), version: 1, reportMonth: fields.month ?? "2026-09-01", signingDate: fields.sale ?? null,
    applicantName: fields.name, phone: "", country: "Малайзия", university: "", program: fields.program ?? "Бакалавриат",
    direction: "Малайзия", intake: "2027", contractNumber: "", managerLabel: "Санжар Эскизов", statusRaw: "",
    ownerMembershipId: ME, serviceCostRaw: "1500", serviceCostMinor: 150000, serviceCostCurrency: "USD", paidRaw: "600",
    paidMinor: 60000, paidCurrency: "USD", needsReview: false, notes: "", archived: false, sourceKey: null,
    sourceKind: fields.pipeline ? "pipeline" : "manual", leadId: fields.pipeline ? LEAD_ID : null, clientId: null,
    sourceSha256: null, sourceSheet: null, sourceRow: null, updatedAt: "2026-09-24T05:00:00.000Z",
    paidContractMinor: null, paidContractCurrency: null, reviewReasons: [], importFlags: [], managerKey: managerKey("Санжар Эскизов"),
    withdrawal: null, parentName: "", parentPhone: "", paidDate: null, receiptNote: "", extraPayments: [], receipts: [],
  };
}
const REPORT_ROWS = [
  saleRow(1, { name: "Алина Переданная", sale: "2026-09-22", pipeline: true }),
  saleRow(2, { name: "Айжан Примерова", sale: "2026-09-20" }),
  saleRow(3, { name: "Тимур Образцов", sale: "2026-09-14" }),
  saleRow(4, { name: "Бекзат Тестов", sale: "2026-09-05" }),
  saleRow(5, { name: "Данияр Макетов", sale: null }),
  saleRow(6, { name: "Руслан Прототипов", sale: "2026-08-30" }),
];
const SALES_COUNT = { status: "available", count: { from: "2026-09-01", to: "2026-09-30", sales: 5, undated: 1, otherSaleDate: 1, filedElsewhere: 1 } };

// Э4: отчёт с записями, по которым видно сведение фильтров, причины «Уточнить»
// и остаток по валютам: одно имя менеджера в трёх написаниях, направление в двух,
// оплата в другой валюте, запись без даты продажи и без стоимости.
function e4Row(n, fields) {
  const imported = Boolean(fields.flags);
  return withReasons({ ...saleRow(n, { name: fields.name, sale: fields.sale === undefined ? "2026-09-10" : fields.sale, month: fields.month }),
    id: uuid("78787878", n), managerLabel: fields.manager ?? "Санжар Эскизов", country: fields.country ?? "Малайзия",
    direction: fields.direction ?? "Малайзия", program: fields.program ?? "Бакалавриат",
    serviceCostRaw: fields.costRaw ?? String((fields.cost ?? 150000) / 100), serviceCostMinor: fields.cost === undefined ? 150000 : fields.cost,
    serviceCostCurrency: fields.cost === null ? null : fields.costCurrency ?? "USD",
    paidRaw: fields.paidRaw ?? (fields.paid === null ? "" : String((fields.paid ?? 60000) / 100)), paidMinor: fields.paid === undefined ? 60000 : fields.paid,
    paidCurrency: fields.paid === null ? null : fields.paidCurrency ?? "USD", needsReview: fields.review ?? false,
    archived: fields.archived ?? false, leadId: null, sourceKind: imported ? "import" : "manual",
    // Перенесённая запись (253): пометки переноса — только строки пометок.
    sourceKey: imported ? `synthetic:sheet:${n}` : null, sourceSha256: imported ? "ab".repeat(32) : null,
    sourceSheet: imported ? "Сентябрь (синтетический лист)" : null, sourceRow: imported ? 10 + n : null,
    importFlags: fields.flags ?? [], managerKey: managerKey(fields.manager ?? "Санжар Эскизов"),
    paidContractMinor: fields.contract ?? null, paidContractCurrency: fields.contract == null ? null : fields.costCurrency ?? "USD" });
}
const E4_ROWS = [
  e4Row(1, { name: "Алина Переданная", sale: "2026-09-22", review: false }),
  e4Row(2, { name: "Айжан Примерова", sale: "2026-09-20", manager: " санжар эскизов", review: true, flags: ["status_unspecified"] }),
  e4Row(3, { name: "Тимур Образцов", sale: "2026-09-14", manager: "Айдана Макетова", country: "Китай", direction: "Китай", program: "Магистратура, экономика", paid: null, review: true }),
  e4Row(4, { name: "Бекзат Тестов", sale: null, manager: "Санжар  Эскизов", review: true }),
  e4Row(5, { name: "Данияр Макетов", sale: "2026-09-05", cost: 12000000, costCurrency: "KGS", paid: 5000000, paidCurrency: "KGS", direction: "малайзия ", review: false }),
  e4Row(6, { name: "Руслан Прототипов", sale: "2026-09-03", manager: "Айдана Макетова", cost: 180000, paid: 4500000, paidCurrency: "KGS", review: true }),
  e4Row(7, { name: "Эльвира Шаблонова", sale: "2026-09-12", cost: null, costRaw: "по договорённости", paid: null, review: true }),
  e4Row(8, { name: "Нурлан Черновой", sale: "2026-09-18", manager: "", paid: 150000, review: true }),
  e4Row(9, { name: "Асель Пробная", sale: "2026-09-25", manager: "Айдана Макетова", country: "Китай", direction: "China", program: "Foundation", cost: 250000, paid: 250000, review: false }),
];
// «Архив» сентября: в рабочие итоги не входят — ни в «Продажи», ни в суммы; в «Архиве» сумм нет (247).
const E4_ARCHIVED_ROWS = [
  e4Row(13, { name: "Ольга Архивная", sale: "2026-09-08", archived: true }),
  e4Row(14, { name: "Марат Отложенный", sale: "2026-09-16", paid: null, archived: true }),
];
// Записи других месяцев отчёта — для «Весь 2026 год» и среза «записаны в другой месяц отчёта»:
// продажа 30.07 записана в августовский отчёт. В сентябрь не попадают, числа сентября прежние.
const E4_EARLIER_ROWS = [
  e4Row(10, { name: "Камила Условная", month: "2026-08-01", sale: "2026-08-19", review: false }),
  e4Row(11, { name: "Эрлан Выдуманный", month: "2026-08-01", sale: "2026-07-30", cost: 200000, paid: 200000, review: false }),
  e4Row(12, { name: "Жанна Модельная", month: "2026-07-01", sale: "2026-07-08", cost: 9000000, costCurrency: "KGS", paid: 3000000, paidCurrency: "KGS", review: true, manager: "Айдана Макетова" }),
];
// «Продажи» периода теми же тремя множествами, что staff_sales_count_v1 (247), — из записей набора.
function countFor(period) {
  const inPeriod = (date) => date !== null && date >= period.from && date <= period.to;
  // 307: отказная запись — не продажа (staff_sales_count_v1 исключает её).
  const rows = REPORT.rows.filter((row) => !row.archived && row.withdrawal === null);
  const filed = (row) => inPeriod(row.reportMonth);
  return { status: "available", count: { from: period.from, to: period.to,
    sales: rows.filter((row) => inPeriod(row.signingDate)).length,
    undated: rows.filter((row) => filed(row) && row.signingDate === null).length,
    otherSaleDate: rows.filter((row) => filed(row) && row.signingDate !== null && !inPeriod(row.signingDate)).length,
    filedElsewhere: rows.filter((row) => inPeriod(row.signingDate) && !filed(row)).length } };
}
const E4_MANAGEMENT = { status: "ready", data: { reportMonth: "2026-09-01", canManageTarget: true, canImport: false,
  target: { id: uuid("89898989", 1), version: 2, reportMonth: "2026-09-01", managerLabel: null, targetCount: 35 } } };

/** Какой отчёт отдают подменённые чтения: прежние шесть записей Э2 или набор Э4. */
const REPORT = { rows: REPORT_ROWS, count: SALES_COUNT, management: { status: "denied" }, directions: ["Малайзия"], managerNames: {},
  // «Связать с лидом» (Э8.7): id записи → { visible, leadId, name } | { visible: false } | не задано (не связана).
  leadLinks: {},
  // Варианты поиска «Связать с лидом» (sales_record_lead_options_v1): id, имя, этап, день создания.
  leadOptions: [] };
// Э8.7 (28.09.2026): лид «Данияр Макетов», ещё не связанный ни с одной записью — цель поиска и связи.
const LEAD_LINK_ID = uuid("67676767", 30);
REPORT.leadOptions = [
  { id: LEAD_LINK_ID, name: "Данияр Макетов", stage: "potential", createdOn: "2026-09-10" },
  { id: uuid("67676767", 31), name: "Дана Макетова", stage: "qualified", createdOn: "2026-09-12" },
];
/** Запись `recordId` связана с лидом (по умолчанию — видимым, «Данияр Макетов»). */
function withLeadLink(recordId, link = { visible: true, leadId: LEAD_LINK_ID, name: "Данияр Макетов" }) {
  const links = REPORT.leadLinks;
  REPORT.leadLinks = { ...links, [recordId]: link };
  return () => { REPORT.leadLinks = links; };
}
function useE4Report() {
  Object.assign(REPORT, { rows: [...E4_ROWS, ...E4_EARLIER_ROWS, ...E4_ARCHIVED_ROWS], count: countFor, management: E4_MANAGEMENT,
    directions: ["China", "Китай", "Малайзия", "малайзия "], managerNames: {} });
}
// Э8.6: запись «Руслан Прототипов» (1 800 USD, оплачено 45 000 KGS) — с суммой в валюте договора,
// как её сохранил бы менеджер через manage_sales_register_v2: 520 USD, отметки больше нет.
function withContractAmount() {
  const rows = REPORT.rows;
  REPORT.rows = rows.map((row) => row.id === E4_ROWS[5].id
    ? withReasons({ ...row, paidContractMinor: 52000, paidContractCurrency: "USD", needsReview: false }) : row);
  return () => { REPORT.rows = rows; };
}
// Э8.6: продажа другого года в отчёте 2026 — «Айжан Примерова» с датой продажи 28.12.2025,
// записанная в сентябрьский отчёт. Ячейке «Дата» хватает «ДД.ММ»: год — второй строкой под датой.
const OTHER_YEAR_SALE = "2025-12-28";
function withOtherYearSale() {
  const rows = REPORT.rows;
  REPORT.rows = rows.map((row) => row.id === E4_ROWS[1].id ? withReasons({ ...row, signingDate: OTHER_YEAR_SALE }) : row);
  return () => { REPORT.rows = rows; };
}
async function otherYearPage(extra) {
  const restore = withOtherYearSale();
  try { return await reportPage(extra); } finally { restore(); }
}
// Больше 500 записей в выборке: остаток по всем страницам не читается, суммы — сервера по записям
// (`totals`), а неуточнённые стоимость и оплата, которых в них нет, названы числом.
function useE4BulkReport() {
  const patterns = [{}, { cost: null, costRaw: "по договорённости", paid: null }, { paid: null, paidRaw: "половина" },
    { cost: 12000000, costCurrency: "KGS", paid: 5000000, paidCurrency: "KGS" }, { paid: 4500000, paidCurrency: "KGS", cost: 180000 }];
  const rows = Array.from({ length: 520 }, (_, index) => e4Row(100 + index, { name: `Синтетическая запись ${index + 1}`,
    sale: `2026-09-${String(1 + (index % 28)).padStart(2, "0")}`, review: index % 3 === 0, ...patterns[index % 7 === 0 ? 1 : index % 11 === 0 ? 2 : index % 4 === 0 ? 3 : index % 9 === 0 ? 4 : 0] }));
  Object.assign(REPORT, { rows, count: countFor, management: { status: "denied" } });
}

/** Ответ read_sales_register_v2/v3 по выборке — теми же правилами, что проверяет `readSalesRegisterWorkspace`. */
function readReport(selection) {
  // Период — как в 247: месяцы отчёта периода; срез 'filed_elsewhere' — продажи периода с другим месяцем отчёта.
  const mm = selection.month ? String(selection.month).padStart(2, "0") : null;
  const first = `${selection.year}-${mm ?? "01"}-01`;
  const end = mm ? `${selection.year}-${mm}-31` : `${selection.year}-12-31`;
  const inPeriod = (date) => date !== null && date >= first && date <= end;
  let rows = REPORT.rows.filter((row) => row.archived === Boolean(selection.archived));
  rows = selection.saleSlice === "filed_elsewhere"
    ? rows.filter((row) => inPeriod(row.signingDate) && !inPeriod(row.reportMonth))
    : rows.filter((row) => inPeriod(row.reportMonth));
  if (selection.saleSlice === "undated") rows = rows.filter((row) => row.signingDate === null);
  else if (selection.saleSlice === "other_sale_date") rows = rows.filter((row) => row.signingDate !== null && !inPeriod(row.signingDate));
  if (selection.needsReview != null) rows = rows.filter((row) => row.needsReview === selection.needsReview);
  if (selection.direction) rows = rows.filter((row) => row.direction === selection.direction);
  // Варианты менеджера — как read_sales_register_v4: все ключи записей, имя по таблице владельца
  // или самое частое написание, число — выборка без фильтра менеджера.
  const spellings = new Map();
  for (const row of REPORT.rows) {
    const key = managerKey(row.managerLabel);
    if (!key) continue;
    const tidy = row.managerLabel.trim().replace(/\s+/gu, " ");
    const counts = spellings.get(key) ?? new Map();
    counts.set(tidy, (counts.get(tidy) ?? 0) + 1);
    spellings.set(key, counts);
  }
  const managerOptions = [...spellings.entries()].map(([key, counts]) => ({ key,
    name: REPORT.managerNames[key] ?? [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ru"))[0][0],
    count: rows.filter((row) => row.managerKey === key).length })).sort((a, b) => a.name.localeCompare(b.name, "ru") || a.key.localeCompare(b.key));
  const selectedKey = selection.manager ? managerKey(selection.manager) : null;
  if (selectedKey) rows = rows.filter((row) => row.managerKey === selectedKey);
  const offset = selection.offset ?? 0;
  const totals = new Map();
  // 307 (read_sales_register_v5): отказные записи в таблице, но не в суммах и не в неуточнённых значениях.
  const counted = rows.filter((row) => row.withdrawal === null);
  const refusedPaid = new Map();
  for (const row of rows.filter((item) => item.withdrawal !== null && item.paidMinor !== null)) {
    refusedPaid.set(row.paidCurrency, (refusedPaid.get(row.paidCurrency) ?? 0) + row.paidMinor);
  }
  for (const row of counted) {
    if (row.serviceCostMinor !== null) {
      const total = totals.get(row.serviceCostCurrency) ?? { currency: row.serviceCostCurrency, costMinor: 0, paidMinor: 0 };
      total.costMinor += row.serviceCostMinor;
      totals.set(row.serviceCostCurrency, total);
    }
    if (row.paidMinor !== null) {
      const total = totals.get(row.paidCurrency) ?? { currency: row.paidCurrency, costMinor: 0, paidMinor: 0 };
      total.paidMinor += row.paidMinor;
      totals.set(row.paidCurrency, total);
    }
  }
  // Как 247: неуточнённые — каждая запись без суммы (`paid_minor IS NULL`, пустая оплата тоже),
  // а архиву сервер итогов не отдаёт: `IF p_archived THEN totals:='[]'; unresolved_*:=0`.
  const archived = Boolean(selection.archived);
  return {
    year: selection.year, month: selection.month ?? null, totalCount: rows.length, rows: rows.slice(offset, offset + 50), offset, hasMore: offset + 50 < rows.length,
    selected: selection.recordId ? REPORT.rows.find((row) => row.id === selection.recordId) ?? null : null,
    totals: archived ? [] : [...totals.values()],
    unresolvedCostCount: archived ? 0 : counted.filter((row) => row.serviceCostMinor === null).length,
    unresolvedPaidCount: archived ? 0 : counted.filter((row) => row.paidMinor === null).length,
    targets: [], managerOptions, ownerOptions: [], query: selection.query || null, managerKey: selectedKey,
    withdrawn: archived ? { count: 0, paid: [] } : { count: rows.length - counted.length,
      paid: [...refusedPaid.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([currency, paidMinor]) => ({ currency, paidMinor })) },
  };
}

// Доска продаж: четыре открытых лида, один из них передан (его stage_key — всё ещё 'new').
function boardRow(n, stageKey, name) {
  return {
    organizationId: ORG, leadId: uuid("dddddddd", n), clientId: uuid("cccccccc", n), clientDisplayName: name, clientEmail: null, clientPhone: null,
    currentOwnerMembershipId: ME, currentOwnerDisplayName: "Санжар Эскизов", stageKey, sourceKey: "website", lifecycleState: "open",
    nextActionText: "Позвонить", nextActionDueDate: "2026-09-27", workflowVersion: "1", isConnected: false, openDuplicateCandidateCount: 0,
    linkedStudentCaseCount: n === 1 || n === 2 ? 1 : 0, linkedConversationCount: 0, createdAt: "2026-09-05T05:00:00.000Z",
    updatedAt: "2026-09-24T05:00:00.000Z", stageEnteredAt: "2026-09-20T05:00:00.000Z", latestNote: null,
  };
}
const BOARD_ROWS = [boardRow(1, "new", "Алина Переданная"), boardRow(2, "qualified", "Айжан Примерова"),
  boardRow(3, "new", "Тимур Образцов"), boardRow(4, "no_answer", "Бекзат Тестов")];
const HANDED = new Set([uuid("dddddddd", 1)]);

// «Менеджеры в отчёте» (Э8.6): синтетические написания — ключ с именем владельца и сотрудником,
// ключ без имени (отчёт показывает самое частое написание), имя человека без аккаунта CRM и снятое имя.
const MANAGER_LABELS = {
  labels: [
    { key: "айдана макетова", tidy: "Айдана Макетова", recordCount: 4, spellings: [{ spelling: "Айдана Макетова", count: 4 }],
      mapping: { displayName: "Айдана Макетова", membershipId: uuid("aaaaaaaa", 2), version: 1, updatedAt: "2026-09-28T05:00:00.000Z" } },
    { key: "нурлан ж", tidy: "Нурлан Ж.", recordCount: 3, spellings: [{ spelling: "Нурлан Ж.", count: 2 }, { spelling: "Нурлан Ж", count: 1 }],
      mapping: { displayName: "Нурлан Жумабеков (без аккаунта)", membershipId: null, version: 2, updatedAt: "2026-09-28T05:10:00.000Z" } },
    { key: "санжар эскизов", tidy: "Санжар Эскизов", recordCount: 9,
      spellings: [{ spelling: "Санжар Эскизов", count: 7 }, { spelling: "санжар эскизов", count: 1 }, { spelling: "Санжар  Эскизов.", count: 1 }], mapping: null },
    { key: "эльмира", tidy: "Эльмира", recordCount: 1, spellings: [{ spelling: "Эльмира", count: 1 }],
      mapping: { displayName: null, membershipId: null, version: 3, updatedAt: "2026-09-28T05:20:00.000Z" } },
  ],
  staffOptions: [{ id: ME, label: "Администратор (синтетический)" }, { id: uuid("aaaaaaaa", 2), label: "Айдана Макетова (синтетический сотрудник)" }],
};

const STUBS = {
  "@/lib/v3/sales-register-source": {
    // Срез «без даты продажи» — как read_sales_register_v3 с p_sale_slice => 'undated'.
    readSalesRegisterWorkspace: async (_actor, selection) => readReport(selection),
    readSalesRegisterIntakeOptions: async () => null,
    readSalesRegisterWriteAccess: async () => "allowed",
    readSalesRegisterDirections: async () => REPORT.directions,
    // План — только у своего месяца отчёта (у Э4 — сентябрь); другой месяц или весь год — без плана.
    readSalesRegisterManagement: async (_actor, reportMonth) => REPORT.management.status === "ready" && reportMonth !== REPORT.management.data.reportMonth
      ? { status: "ready", data: { ...REPORT.management.data, reportMonth, target: null } } : REPORT.management,
    // «Менеджеры в отчёте» (Э8.6) — то, что вернул бы read_sales_manager_labels_v1 по записям набора.
    readSalesManagerLabels: async () => ({ status: "ready", data: MANAGER_LABELS }),
    // «Связать с лидом» (Э8.7): то, что вернул бы sales_record_lead_link_v1 для открытой записи.
    readSalesRecordLeadLink: async (_actor, recordId) => ({ status: "ready", link: REPORT.leadLinks?.[recordId] ?? null }),
    searchSalesRecordLeadOptions: async (_actor, query) => (REPORT.leadOptions ?? []).filter((option) => option.name.toLowerCase().includes(query.trim().toLowerCase())),
  },
  // «Поступления и возвраты за месяц»: по умолчанию роль сводку не читает; сценарий Э4 `report-cash` — читает.
  "@/lib/v3/finance-entry-source": { readMonthlyPaymentSummary: async () => REPORT.cash ?? { status: "not_allowed" } },
  "@/lib/v3/sales-numbers-source": { readSalesCount: async (_actor, period) => typeof REPORT.count === "function" ? REPORT.count(period) : REPORT.count,
    readLeadHandoffStrip: async () => ({ status: "unavailable" }) },
  "@/lib/platform-sales-stage-entries": {
    // Доказанный вход в «Квалифицирован» у лида 2 (он и на доске «Квалифицирован»);
    // у переданного лида 1 (stage_key 'new', как в production) входа нет — он
    // квалифицирован передачей.
    listPlatformSalesStageEntries: async () => ({ rows: [{ organizationId: ORG, leadId: uuid("dddddddd", 2), stageKey: "qualified",
      enteredAt: "2026-09-10T05:00:00.000Z", enteredOn: "2026-09-10", requestId: uuid("14141414", 1) }], hasNext: false, nextCursor: null }),
    PlatformSalesStageEntryError: class PlatformSalesStageEntryError extends Error {},
  },
  "@/lib/platform-sales": {
    listPlatformSalesLeads: async () => ({ rows: BOARD_ROWS, hasNext: false, nextCursor: null }),
    listAllPlatformSalesLeads: async () => ({ rows: BOARD_ROWS, truncated: false }),
    listPlatformSalesOwnerOptions: async () => ({ rows: [], hasNext: false, nextCursor: null }),
    readPlatformSalesPipeline: async (actor, readers) => ({ board: await readers.board(actor), ownerOptions: null, canCreateLead: true }),
    PlatformSalesRepositoryError: class PlatformSalesRepositoryError extends Error {},
  },
  "@/lib/v3/sales-handoff-source": { readCompletedSalesHandoffs: async () => HANDED },
};

const originalResolve = Module._resolveFilename;
Module._resolveFilename = function patchedResolve(request, ...rest) {
  if (typeof request === "string" && Object.hasOwn(STUBS, request)) {
    const filename = join(ROOT, ".stub-numbers", `${request.replace(/[^a-z0-9]+/giu, "_")}.js`);
    if (!Module._cache[filename]) {
      const stub = new Module(filename);
      stub.filename = filename;
      stub.exports = STUBS[request];
      stub.loaded = true;
      Module._cache[filename] = stub;
    }
    return filename;
  }
  if (request === "server-only") return originalResolve.call(this, join(ROOT, "node_modules/server-only/empty.js"), ...rest);
  if (typeof request === "string" && request.startsWith("@/")) {
    const base = join(ROOT, "src", request.slice(2));
    for (const candidate of [base, `${base}.ts`, `${base}.tsx`]) {
      if (existsSync(candidate)) return originalResolve.call(this, candidate, ...rest);
    }
    return originalResolve.call(this, base, ...rest);
  }
  return originalResolve.call(this, request, ...rest);
};

const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { AppRouterContext } = require("next/dist/shared/lib/app-router-context.shared-runtime");
const { PathnameContext, SearchParamsContext } = require("next/dist/shared/lib/hooks-client-context.shared-runtime");
const { ImageConfigContext } = require("next/dist/shared/lib/image-config-context.shared-runtime");
const { imageConfigDefault } = require("next/dist/shared/lib/image-config");

const routerStub = { back() {}, forward() {}, refresh() {}, hmrRefresh() {}, push() {}, replace() {}, prefetch() {} };
function withContexts(node, pathname, search) {
  return createElement(AppRouterContext.Provider, { value: routerStub },
    createElement(PathnameContext.Provider, { value: pathname },
      createElement(SearchParamsContext.Provider, { value: new URLSearchParams(search) },
        createElement(ImageConfigContext.Provider, { value: { ...imageConfigDefault, unoptimized: true } }, node))));
}
function shell(actor, title, body) {
  const { AppShell } = require(join(ROOT, "src/components/staff/AppShell.tsx"));
  const { PartShell } = require(join(ROOT, "src/components/staff/PartShell.tsx"));
  return createElement("div", { className: "v3-world", "data-surface": "staff" },
    createElement(AppShell, { actor, initialNotifications: null },
      title === null ? body : createElement(PartShell, { title, count: null }, body)));
}

// --- Lead 360 ----------------------------------------------------------------
// Как `profile/page.tsx` для `?id=`: имя — h1, возврат «Воронка продаж» над ним,
// действия у заголовка, шапка «Этап · Что дальше» и «Обзор» из `leadWorkParts`.
// Сборка частей лида (`leadWorkParts`) на синтетике — одна для прежнего вида (`leadPage`) и «Нового вида»
// (`card-next-static-render.cjs`).
function leadBuild(name, extra = {}) {
  const base = LEAD_SCENARIOS[name] ?? E4_LEADS[name];
  // `next`/`due` — лид без шага воронки; `openTasks` — задачи по лиду, которые читает страница (`lead_staff_task_links`).
  // «Кабинет студента» (срез 3, 04.12.2026): `application` — регистрация студента по личной ссылке (то, что читает
  // `loadStudentApplicationForLead`), `leadCase` — дело лида (`readLeadCabinetCase`), `actor` — кто смотрит страницу.
  const scenario = "next" in extra ? { ...base, next: extra.next, due: extra.due ?? null } : base;
  const actor = extra.actor ?? ADMIN;
  const { buildV3ProfileHref } = require(join(ROOT, "src/components/staff/profile/types.ts"));
  const { leadWorkParts } = require(join(ROOT, "src/components/staff/profile/LeadWorkParts.tsx"));
  const wording = require(join(ROOT, "src/lib/v3/wording.ts"));
  const { salesStage } = require(join(ROOT, "src/lib/sales-pipeline-steps.ts"));
  const hrefFor = (tab) => buildV3ProfileHref({ leadId: LEAD_ID, studentCaseId: null }, tab);
  const profile = {
    leadId: LEAD_ID, person: "Алина Переданная", email: "lead@example.invalid", phone: "+996 000 000 002", student: scenario.strip.handoff !== null,
    stage: scenario.stageKey, caseStatus: null, source: "website", qualification: null, arrived: "05.09.2026", nextAction: scenario.next,
    nextActionAt: null, handoff: null, applications: [], visa: [], financeStop: null, timeline: [],
  };
  const draft = {
    access: { documents: false, finance: false, studentProfile: false, contract: false },
    routeTarget: { leadId: LEAD_ID, studentCaseId: null }, responsible: "Санжар Эскизов", provider: null, person: [], study: [],
    profileFields: null, studentApplication: extra.application ?? null, profileFieldSources: [], documents: [], otherFiles: [], budget: null, currency: null,
    payments: [], paid: null, remaining: null, paidPercent: null, admissions: null, contract: null, handoffAcknowledgement: null,
    salesHandoffAcknowledgement: null, saleConditions: extra.conditions ?? scenario.conditions ?? null, leadCabinetCase: extra.leadCase ?? null, contractSignedAt: null,
  };
  const sales = {
    lead: { leadId: LEAD_ID, currentOwnerMembershipId: scenario.ownerless ? null : ME,
      currentOwnerDisplayName: scenario.ownerless ? null : "Санжар Эскизов", stageKey: scenario.stageKey,
      nextActionText: scenario.next, nextActionDueDate: scenario.due ?? null, workflowVersion: "5" },
    leadCreatedAt: "2026-09-05T05:00:00.000Z",
    gate: scenario.gate, handoff: { caseId: null, canOpenCase: false, handedOffAt: scenario.strip.handoff?.completedAt ?? null, ...scenario.handoff },
    strip: { status: "available", strip: scenario.strip }, linkedConversations: scenario.conversations ?? [],
  };
  // Номера не сдвигаем при снятии ключей: id в разметке прежних сценариев остаются теми же.
  const requestIds = Object.fromEntries([["contract", 1], ["firstPayment", 2], ["override", 3], ["handoff", 4], ["platformAccess", 5], ["saleConditions", 6],
    ["wishesCard", 8], ["educationCard", 9], ["conditionsCard", 10], ["step", 11], ["note", 12]].map(([key, n]) => [key, uuid("13131313", n)]));
  const notes = { subject: { leadId: LEAD_ID, studentCaseId: null }, rows: scenario.notes ?? [] };
  const parts = leadWorkParts({
    actor, profile, draft, sales, notes, notesOlderHref: null, notesLatestHref: null, requestIds,
    stages: ["new", "no_answer", "qualified", "meeting_scheduled", "meeting_completed", "potential"].map((key) => ({ key, title: salesStage(key) })),
    ownerOptions: [{ membershipId: ME, displayLabel: "Санжар Эскизов" }], ownerOptionsHaveMore: false,
    // `submissions` и `chat` — заявки с сайта и переписка колонкой справа (`card-next-static-render.cjs`).
    agreement: scenario.agreement ?? null, submissions: extra.submissions ?? null, calls: extra.calls ?? null, dial: extra.dial ?? null,
    openTasks: extra.openTasks ?? null, timeline: extra.timeline ?? null, chat: extra.chat ?? null, hrefFor,
    now: new Date("2026-09-27T06:00:00.000Z"),
  });
  return { profile, draft, sales, notes, requestIds, hrefFor, parts, actor };
}

function leadPage(name, tab = "overview", extra = {}) {
  const { Profile } = require(join(ROOT, "src/components/staff/profile/Profile.tsx"));
  const { PartShell } = require(join(ROOT, "src/components/staff/PartShell.tsx"));
  const { Icon } = require(join(ROOT, "src/components/icons.tsx"));
  const { profile, draft, sales, notes, requestIds, hrefFor, parts, actor } = leadBuild(name, extra);
  const body = createElement(Profile, {
    profile, draft, sales, actor, organizationId: ORG,
    requestIds, noteRequestId: uuid("13131313", 20), notes, notesOlderHref: null, notesLatestHref: null, tab, hrefFor,
    caseHeader: parts.header, caseOverview: parts.overview,
  });
  const back = createElement("a", { href: "/pipeline", className: "inline-flex min-h-11 items-center gap-1.5 t-label text-fg-2 hover:text-fg hover:underline hover:underline-offset-4" },
    createElement(Icon, { name: "arrow-left", size: 16 }), "Воронка продаж");
  const page = createElement(PartShell, { title: profile.person, count: null, action: parts.actions, dense: true, back },
    createElement("div", { className: "space-y-6" }, body));
  return renderToStaticMarkup(withContexts(shell(actor, null, page), "/profile", `id=${LEAD_ID}&tab=${tab}`));
}

// --- «Отчёт продаж» ------------------------------------------------------------
async function reportPage(extra = {}, actor = ADMIN) {
  const { SalesRegisterView } = require(join(ROOT, "src/components/staff/SalesRegisterView.tsx"));
  const query = { view: "sales", year: "2026", month: "9", ...extra };
  const element = await SalesRegisterView({ actor, query });
  return renderToStaticMarkup(withContexts(shell(actor, null, element), "/main", new URLSearchParams(query).toString()));
}

// --- «Динамика по дням»: когорта, «Продажи» периода и воронка по доске ----------
// Настоящие чтения периода и доски (`readSalesDynamics` → `readPeriodDashboard`,
// `readPipelineLeads`, `salesBoardFunnel`) поверх подменённых RPC: переданный
// лид (его stage_key — 'new') — «Переданы» и на доске, и в когорте; кабинет без
// продажи (лид 2) — не передача.
async function funnelPage() {
  const { readSalesDynamics } = require(join(ROOT, "src/lib/v3/sales-dynamics-source.ts"));
  const { SalesDynamics } = require(join(ROOT, "src/components/staff/SalesDynamics.tsx"));
  const { salesDynamicsCarry, salesDynamicsHref } = require(join(ROOT, "src/lib/sales-register-navigation.ts"));
  const period = { key: "custom", from: "2026-09-01", to: "2026-09-26", today: "2026-09-26" };
  const query = { view: "sales", period: "custom", from: period.from, to: period.to };
  const read = await readSalesDynamics(ADMIN, period);
  const periods = [["today", "Сегодня"], ["yesterday", "Вчера"], ["week", "Неделя"], ["month", "Месяц"], ["custom", "Период"]];
  const body = createElement(SalesDynamics, {
    id: "sales-dynamics", open: true,
    choices: periods.map(([key, title]) => ({ key, title, href: salesDynamicsHref(query, key === "custom" ? period : { key }), active: key === "custom" })),
    range: { from: period.from, to: period.to, max: period.today }, periodText: "1 сен — 26 сен",
    formAction: "/main#sales-dynamics", carry: salesDynamicsCarry(query), retryHref: salesDynamicsHref(query, period), read,
  });
  return renderToStaticMarkup(withContexts(shell(ADMIN, "Отчёт продаж", body), "/main", "view=sales&period=custom"));
}

async function renderAll() {
  const out = [];
  for (const name of Object.keys(LEAD_SCENARIOS)) out.push({ name, html: leadPage(name) });
  // Э8.4: вкладка «Договор и оплата» лида до передачи — подтверждение вручную наверху.
  out.push({ name: "lead-working-money", html: leadPage("lead-working", "money") });
  out.push({ name: "report", html: await reportPage() });
  out.push({ name: "report-undated", html: await reportPage({ sale: "undated" }) });
  out.push({ name: "funnel", html: await funnelPage() });
  return out;
}

async function compileCss() {
  const postcss = require("postcss");
  const tailwind = require("@tailwindcss/postcss");
  const globalsPath = join(ROOT, "src/app/globals.css");
  const result = await postcss([tailwind({ base: ROOT, optimize: false })]).process(readFileSync(globalsPath, "utf8"), { from: globalsPath });
  const fonts = ["golos-text", "jetbrains-mono"].map((font) => {
    const dir = join(ROOT, "node_modules/@fontsource-variable", font);
    return readFileSync(join(dir, "wght.css"), "utf8").replaceAll("url(./files/", `url(${pathToFileURL(join(dir, "files")).href}/`);
  });
  return [...fonts, result.css, readFileSync(join(ROOT, "src/app/(staff)/staff.css"), "utf8")].join("\n");
}

async function screenshots() {
  const outIndex = process.argv.indexOf("--screenshots") + 1;
  const outDir = resolve(process.argv[outIndex] && !process.argv[outIndex].startsWith("--") ? process.argv[outIndex] : join(ROOT, ".impeccable/review"));
  mkdirSync(outDir, { recursive: true });
  const css = await compileCss();
  const { chromium } = require("playwright");
  const browser = await chromium.launch();
  const SIZES = {
    1440: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
    390: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  };
  try {
    for (const { name, html } of await renderAll()) {
      const htmlPath = join(outDir, `numbers-${name}.html`);
      writeFileSync(htmlPath, `<!DOCTYPE html><html lang="ru" data-theme="light" class="h-full antialiased"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>Э2 — ${name} (синтетические данные)</title><style>${css}</style></head><body class="min-h-full">${html}</body></html>`);
      for (const width of ["1440", "390"]) {
        const context = await browser.newContext(SIZES[width]);
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));
        await page.goto(pathToFileURL(htmlPath).href, { waitUntil: "load" });
        await page.evaluate(async () => {
          await document.fonts.ready;
          // Только видимые: скрытая копия логотипа (lazy) в оболочке не грузится, и её decode() не завершится.
          await Promise.all([...document.images].filter((image) => image.checkVisibility()).map((image) => image.decode().catch(() => null)));
        });
        const target = name.startsWith("lead") ? '[data-testid="v3-lead-stage"]' : name.startsWith("report") ? "main h1" : "#sales-dynamics";
        // Lead 360 — во весь рост с шапкой профиля: этап, полоса и заметки на одном снимке.
        const fullPage = name.startsWith("lead");
        if (!fullPage) await page.evaluate((selector) => {
          const element = document.querySelector(selector);
          if (!element) throw new Error(`no ${selector}`);
          window.scrollTo({ top: Math.max(0, element.getBoundingClientRect().top + window.scrollY - 96), behavior: "instant" });
        }, target);
        if (errors.length) throw new Error(`${name}: browser errors:\n${errors.join("\n")}`);
        const metrics = await page.evaluate(() => ({
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          solidRed: [...document.querySelectorAll("main a, main button")].filter((element) => element.checkVisibility()
            && getComputedStyle(element).backgroundColor === "rgb(215, 2, 23)").length,
          smallText: [...document.querySelectorAll("main *")].filter((element) => element.checkVisibility()
            && [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim())
            && parseFloat(getComputedStyle(element).fontSize) < 12).length,
          smallTargets: [...document.querySelectorAll("main a, main button, main summary")].filter((element) =>
            element.checkVisibility() && element.getBoundingClientRect().height < 24).length,
          stripItems: document.querySelectorAll("[data-handoff-item]").length,
          warnings: document.querySelectorAll('[data-testid="v3-handoff-warnings"] li').length,
          headline: document.querySelector('[data-testid="v3-sales-headline"]')?.textContent?.replace(/\s+/gu, " ").trim() ?? null,
        }));
        const file = `numbers-${name}-${width}.png`;
        await page.screenshot({ path: join(outDir, file), fullPage });
        process.stdout.write(`${file}: ${Object.entries(metrics).filter(([, value]) => value !== null).map(([key, value]) => `${key}=${value}`).join(" ")}\n`);
        if (name === "funnel") {
          // Второй экран: «Продажи за период» и «Сейчас на доске».
          await page.evaluate(() => {
            const element = document.querySelector("[data-period-sales]");
            window.scrollTo({ top: Math.max(0, element.getBoundingClientRect().top + window.scrollY - 24), behavior: "instant" });
          });
          await page.screenshot({ path: join(outDir, `numbers-funnel-board-${width}.png`) });
          process.stdout.write(`numbers-funnel-board-${width}.png\n`);
        }
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
}

// --- Э4: Lead 360 и «Отчёт продаж» -------------------------------------------------
// 307: «Данияр Макетов» оплатил часть (5 000 000 из 12 000 000 KGS) и ушёл; «Эльвира Шаблонова» не платила и ушла.
function withRefusals() {
  const rows = REPORT.rows;
  REPORT.rows = rows.map((row) => row.id === E4_ROWS[4].id
    ? { ...row, withdrawal: { kind: "partial", at: "2026-09-26T05:00:00.000Z", by: "Санжар Эскизов", note: "Передумал после первого платежа" } }
    : row.id === E4_ROWS[6].id ? { ...row, withdrawal: { kind: "unpaid", at: "2026-09-27T05:00:00.000Z", by: "Айдана Макетова", note: null } } : row);
  return () => { REPORT.rows = rows; };
}
async function pages307() {
  useE4Report();
  const restore = withRefusals();
  try {
    const out = [
      { name: "report", html: await reportPage({}) },
      { name: "report-panel-partial", html: await reportPage({ record: E4_ROWS[4].id }) },
      { name: "report-panel-unpaid", html: await reportPage({ record: E4_ROWS[6].id }) },
      { name: "report-panel-active", html: await reportPage({ record: E4_ROWS[1].id }) },
      { name: "report-year", html: await reportPage({ month: "all" }) },
      { name: "report-archive", html: await reportPage({ archived: "true" }) },
    ];
    // Роль без права менять записи: ни «Убрать», ни столбца действия, но чипы и ребро видны.
    const stubs = STUBS["@/lib/v3/sales-register-source"];
    const access = stubs.readSalesRegisterWriteAccess;
    stubs.readSalesRegisterWriteAccess = async () => "denied";
    try { out.push({ name: "report-readonly", html: await reportPage({}) }); } finally { stubs.readSalesRegisterWriteAccess = access; }
    return out;
  } finally { restore(); }
}

// 307: снимки «Отчёта продаж» с отказными записями — 1440 и 393 px; метрики: переполнение,
// число чипов и рёбер, цели ниже 44 px у кнопок действия. Синтетические данные.
async function screenshots307() {
  const outIndex = process.argv.indexOf("--screenshots-307") + 1;
  const outDir = resolve(process.argv[outIndex] && !process.argv[outIndex].startsWith("--") ? process.argv[outIndex] : join(ROOT, ".impeccable/review"));
  mkdirSync(outDir, { recursive: true });
  const css = await compileCss();
  const { chromium } = require("playwright");
  const browser = await chromium.launch();
  const SIZES = {
    1440: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
    393: { viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  };
  try {
    for (const { name, html } of await pages307()) {
      const htmlPath = join(outDir, `w307-${name}.html`);
      writeFileSync(htmlPath, `<!DOCTYPE html><html lang="ru" data-theme="light" class="h-full antialiased"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>307 — ${name} (синтетические данные)</title><style>${css}</style></head><body class="min-h-full">${html}</body></html>`);
      for (const width of ["1440", "393"]) {
        const context = await browser.newContext(SIZES[width]);
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));
        await page.goto(pathToFileURL(htmlPath).href, { waitUntil: "load" });
        await page.evaluate(async () => {
          await document.fonts.ready;
          await Promise.all([...document.images].filter((image) => image.checkVisibility()).map((image) => image.decode().catch(() => null)));
        });
        if (errors.length) throw new Error(`${name}: browser errors:\n${errors.join("\n")}`);
        const metrics = await page.evaluate(() => ({
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          chips: [...document.querySelectorAll("[data-row-withdrawal]")].filter((element) => element.checkVisibility()).length,
          edges: [...document.querySelectorAll("tr[data-withdrawn]")].length,
          smallTargets: [...document.querySelectorAll('[data-testid="sales-withdrawal-remove"] > button, [data-testid="sales-withdrawal-return"] button')]
            .filter((element) => element.checkVisibility() && element.getBoundingClientRect().height < 44).length,
        }));
        const file = `w307-${name}-${width}.png`;
        await page.screenshot({ path: join(outDir, file), fullPage: true });
        process.stdout.write(`${file}: ${Object.entries(metrics).map(([key, value]) => `${key}=${value}`).join(" ")}\n`);
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
}

async function e4Pages() {
  useE4Report();
  return [
    { name: "lead-early", html: leadPage("early") },
    { name: "lead-potential", html: leadPage("potential") },
    // Э8.7 (254): запись отчёта просто связана с этим лидом — «Оформить продажу» рядом с «Запись в отчёте — связана».
    { name: "lead-linked", html: leadPage("linked") },
    // 26.12: стоимость и дата продажи записаны — на «Потенциальных лидах» и на раннем шаге.
    { name: "lead-sale-ready", html: leadPage("potential", "overview", { conditions: { ...CONDITIONS, signingDate: "2026-09-26" } }) },
    { name: "lead-sale-early", html: leadPage("early", "overview", { conditions: { ...CONDITIONS, signingDate: "2026-09-26" } }) },
    // Лид без шага воронки: «Что дальше» называет открытую задачу по лиду (перезвон), а не «Шаг не задан»; без задач — «Шаг не задан».
    { name: "lead-open-task", html: leadPage("early", "overview", { next: null, openTasks: [
      { id: uuid("14141414", 1), title: "Перезвонить клиенту", status: "open" },
      { id: uuid("14141414", 2), title: "Отправить подборку вузов", status: "in_progress" },
      { id: uuid("14141414", 3), title: "Старая задача", status: "done" },
    ] }) },
    { name: "lead-no-step", html: leadPage("early", "overview", { next: null }) },
    { name: "lead-handed", html: leadPage("handed") },
    // Э8.4: договор и оплата дела в полосе; передача без записи отчёта и без куратора;
    // вкладка «Договор и оплата» лида без дела — подтверждение вручную наверху.
    { name: "lead-case", html: leadPage("case") },
    { name: "lead-norecord", html: leadPage("norecord") },
    { name: "lead-money", html: leadPage("potential", "money") },
    { name: "report", html: await reportPage({}) },
    // Строка открывает запись просмотром (Э8.6); правка — «Исправить запись» (`edit=true`).
    { name: "report-panel", html: await reportPage({ record: E4_ROWS[1].id }) },
    // Только что добавленная продажа: форма вернула дело студента — отчёт говорит, что дело создано, и ведёт в него; без дела — прежний ответ.
    { name: "report-saved-case", html: await reportPage({ saved: E4_ROWS[1].id, case: uuid("15151515", 1) }) },
    { name: "report-saved", html: await reportPage({ saved: E4_ROWS[1].id }) },
    // Роль «Продажи» (здесь — просмотр роли у администратора) не читает дело студента: «Открыть дело» остаётся ссылкой на лид, иначе — «Профиль не найден».
    // У записи есть лид (продажа оформлена из Lead 360), поэтому ссылка остаётся на карточку лида.
    { name: "report-saved-case-sales", html: await (async () => {
      const before = REPORT.rows;
      REPORT.rows = before.map((row) => row.id === E4_ROWS[1].id ? { ...row, leadId: LEAD_ID } : row);
      try {
        return await reportPage({ saved: E4_ROWS[1].id, case: uuid("15151515", 1) }, { ...ADMIN, presentationRole: "sales" });
      } finally {
        REPORT.rows = before;
      }
    })() },
    { name: "report-panel-edit", html: await reportPage({ record: E4_ROWS[1].id, edit: "true" }) },
    // Э8.7 (254): запись связана с лидом — имя ссылкой и «Отвязать от лида» в «⋯».
    { name: "report-panel-linked", html: await (async () => {
      const restore = withLeadLink(E4_ROWS[1].id);
      const html = await reportPage({ record: E4_ROWS[1].id });
      restore();
      return html;
    })() },
    // Оплата в другой валюте: без суммы в валюте договора — остатка нет, запись помечена;
    // с суммой — остаток от неё, пометки нет; форма — поле «Оплачено в валюте договора».
    { name: "report-panel-cross", html: await reportPage({ record: E4_ROWS[5].id }) },
    { name: "report-panel-cross-edit", html: await reportPage({ record: E4_ROWS[5].id, edit: "true" }) },
    { name: "report-panel-contract", html: await (async () => { const restore = withContractAmount(); const html = await reportPage({ record: E4_ROWS[5].id }); restore(); return html; })() },
    { name: "report-panel-contract-list", html: await (async () => { const restore = withContractAmount(); const html = await reportPage({}); restore(); return html; })() },
    // Меню менеджера: ключ вместо написания; у того, кто переносит данные, — пункт «Менеджеры в отчёте».
    { name: "report-manager", html: await (async () => {
      const management = REPORT.management;
      REPORT.management = { status: "ready", data: { ...management.data, canImport: true } };
      const html = await reportPage({ manager: "санжар эскизов" });
      REPORT.management = management;
      return html;
    })() },
    // Месяц отчёта в строке: «Весь 2026 год» (и с открытой записью — узкая строка при 1440)
    // и срез июля «записаны в другой месяц отчёта».
    { name: "report-year", html: await reportPage({ month: "all" }) },
    { name: "report-year-panel", html: await reportPage({ month: "all", record: E4_EARLIER_ROWS[1].id }) },
    // Дата продажи другого года (Э8.6): полная таблица, таблица рядом с записью и «Весь год» рядом
    // с записью — под датой год, под ним месяц отчёта.
    { name: "report-other-year", html: await otherYearPage({}) },
    { name: "report-other-year-panel", html: await otherYearPage({ record: E4_ROWS[1].id }) },
    { name: "report-other-year-all-panel", html: await otherYearPage({ month: "all", record: E4_ROWS[1].id }) },
    { name: "report-elsewhere", html: await reportPage({ month: "7", sale: "filed_elsewhere" }) },
    { name: "report-bulk", html: await (async () => { useE4BulkReport(); const html = await reportPage({}); useE4Report(); return html; })() },
    // «Архив»: сколько записей — без сумм и без столбца «Остаток».
    { name: "report-archive", html: await reportPage({ archived: "true" }) },
    // «Поступления и возвраты за месяц» под записями: сводка финансовых событий месяца (синтетика).
    { name: "report-cash", html: await (async () => {
      REPORT.cash = { status: "ready", totals: [
        { currency: "USD", paymentsMinor: "540000", refundsMinor: "60000", netMinor: "480000", eventCount: 7 },
        { currency: "KGS", paymentsMinor: "5000000", refundsMinor: "0", netMinor: "5000000", eventCount: 1 }] };
      const html = await reportPage({});
      delete REPORT.cash;
      return html;
    })() },
  ];
}

async function e4Screenshots() {
  const outIndex = process.argv.indexOf("--e4-screenshots") + 1;
  const outDir = resolve(process.argv[outIndex] && !process.argv[outIndex].startsWith("--") ? process.argv[outIndex] : join(ROOT, ".impeccable/review"));
  mkdirSync(outDir, { recursive: true });
  const css = await compileCss();
  const { chromium } = require("playwright");
  const browser = await chromium.launch();
  const SIZES = {
    1440: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
    1280: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 },
    390: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  };
  const results = [];
  try {
    for (const { name, html } of await e4Pages()) {
      const file = `e4-${name}`;
      const htmlPath = join(outDir, `${file}.html`);
      writeFileSync(htmlPath, `<!DOCTYPE html><html lang="ru" data-theme="light" class="h-full antialiased"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>Э4 — ${name} (синтетические данные)</title><style>${css}</style></head><body class="min-h-full">${html}</body></html>`);
      for (const width of ["1440", "1280", "390"]) {
        const context = await browser.newContext(SIZES[width]);
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));
        await page.goto(pathToFileURL(htmlPath).href, { waitUntil: "load" });
        await page.evaluate(async () => {
          await document.fonts.ready;
          // Только видимые: скрытая копия логотипа (lazy) в оболочке не грузится, и её decode() не завершится.
          await Promise.all([...document.images].filter((image) => image.checkVisibility()).map((image) => image.decode().catch(() => null)));
        });
        // Во весь рост меню разделов — обычная колонка, а не липкая высотой в экран (как в case-static-render).
        await page.addStyleTag({ content: 'nav[aria-label="Разделы"] { position: static !important; height: auto !important; }' });
        if (errors.length) throw new Error(`${file}: browser errors:\n${errors.join("\n")}`);
        const metrics = await page.evaluate(() => {
          const visible = (element) => element.checkVisibility();
          const firstRow = document.querySelector('[aria-label="Записи продаж"] tbody tr');
          return {
            height: document.documentElement.scrollHeight,
            overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            // Шире окна, хотя страница не прокручивается вбок (оболочка режет переполнение): кроме лент и таблиц с прокруткой.
            wide: [...document.querySelectorAll("main *")].filter((element) => visible(element)
              && element.getBoundingClientRect().right > window.innerWidth + 1
              && !element.closest('[data-tab-strip], [role="region"], [popover], dialog')).length,
            solidRed: [...document.querySelectorAll("a, button")].filter((element) => visible(element)
              && getComputedStyle(element).backgroundColor === "rgb(215, 2, 23)").map((element) => element.textContent.trim()),
            smallText: [...document.querySelectorAll("main *")].filter((element) => visible(element)
              && [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim())
              && parseFloat(getComputedStyle(element).fontSize) < 12).length,
            smallTargets: [...document.querySelectorAll("main a, main button, main summary")].filter((element) =>
              visible(element) && element.getBoundingClientRect().height < 24).map((element) => element.textContent.trim().slice(0, 30)),
            h1: [...document.querySelectorAll("h1")].map((element) => element.textContent.trim()),
            firstRowTop: firstRow ? Math.round(firstRow.getBoundingClientRect().top + window.scrollY) : null,
            firstRowHeight: firstRow ? Math.round(firstRow.getBoundingClientRect().height) : null,
            // Месяц отчёта строки виден (столбец или строка под именем), а не только подсказкой; и не обрезан.
            reportMonths: [...document.querySelectorAll("[data-report-month]")].filter((element) => visible(element)).length,
            reportMonthCut: [...document.querySelectorAll("[data-report-month], [data-report-month] > time")].filter((element) => visible(element)
              && element.scrollWidth > element.clientWidth + 1).length,
          };
        });
        const shot = `${file}-${width}.png`;
        await page.screenshot({ path: join(outDir, shot), fullPage: true });
        results.push({ shot, ...metrics });
        if (name === "lead-potential" && width !== "1280") {
          // Открытая группа правки («Условия продажи») и панель «Что дальше» поверх страницы.
          const red = () => page.evaluate(() => [...document.querySelectorAll("a, button")].filter((element) => element.checkVisibility()
            && getComputedStyle(element).backgroundColor === "rgb(215, 2, 23)").length);
          await page.evaluate(() => { document.querySelector('[data-testid="v3-lead-group-sale"]').open = true; });
          const groupShot = `${file}-group-${width}.png`;
          await page.screenshot({ path: join(outDir, groupShot), fullPage: true });
          process.stdout.write(`${groupShot}: solidRed=${await red()}\n`);
          await page.evaluate(() => {
            document.querySelector('[data-testid="v3-lead-group-sale"]').open = false;
            window.scrollTo(0, 0);
            document.getElementById("lead-next-step").showPopover();
          });
          const drawerShot = `${file}-drawer-${width}.png`;
          await page.screenshot({ path: join(outDir, drawerShot) });
          process.stdout.write(`${drawerShot}: solidRed=${await red()}\n`);
        }
        if (name === "report-panel") {
          // Э8.7 (254): «Связать с лидом» открывает маленький поиск — popovertarget
          // нативно открывает окно без гидратации React.
          await page.click('[data-testid="sales-record-link-lead-open"]');
          const searchShot = `${file}-search-${width}.png`;
          await page.screenshot({ path: join(outDir, searchShot) });
          const searchOpen = await page.evaluate(() => document.querySelector('[data-testid="sales-record-link-lead-search"]')?.matches(":popover-open") ?? false);
          process.stdout.write(`${searchShot}: open=${searchOpen}\n`);
        }
        process.stdout.write(`${shot}: height=${metrics.height} overflow=${metrics.overflow} wide=${metrics.wide} solidRed=${metrics.solidRed.length}${metrics.solidRed.length ? ` (${metrics.solidRed.join(" | ")})` : ""} smallText=${metrics.smallText} smallTargets=${metrics.smallTargets.length}${metrics.smallTargets.length ? ` (${metrics.smallTargets.join(" | ")})` : ""} h1=${metrics.h1.join("/")}${metrics.firstRowTop !== null ? ` firstRowTop=${metrics.firstRowTop} rowHeight=${metrics.firstRowHeight}` : ""}${metrics.reportMonths ? ` reportMonths=${metrics.reportMonths} reportMonthCut=${metrics.reportMonthCut}` : ""}\n`);
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
  writeFileSync(join(outDir, "e4-metrics.json"), JSON.stringify(results, null, 2));
}

// --- Э8.6: «Отчёт продаж» — запись в панели, сумма в валюте договора, менеджеры ----
const E86_PAGES = ["report", "report-panel", "report-panel-edit", "report-panel-cross", "report-panel-cross-edit",
  "report-panel-contract", "report-panel-contract-list", "report-manager", "report-year", "report-year-panel",
  "report-other-year", "report-other-year-panel", "report-other-year-all-panel"];
async function e86Screenshots() {
  const outIndex = process.argv.indexOf("--e86-screenshots") + 1;
  const outDir = resolve(process.argv[outIndex] && !process.argv[outIndex].startsWith("--") ? process.argv[outIndex] : join(ROOT, ".impeccable/review"));
  mkdirSync(outDir, { recursive: true });
  const css = await compileCss();
  const { chromium } = require("playwright");
  const browser = await chromium.launch();
  const SIZES = {
    1440: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
    1280: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 },
    1024: { viewport: { width: 1024, height: 768 }, deviceScaleFactor: 1 },
    390: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  };
  const results = [];
  const cut = [];
  try {
    for (const { name, html } of (await e4Pages()).filter((page) => E86_PAGES.includes(page.name))) {
      const file = `e86-${name}`;
      const htmlPath = join(outDir, `${file}.html`);
      writeFileSync(htmlPath, `<!DOCTYPE html><html lang="ru" data-theme="light" class="h-full antialiased"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>Э8.6 — ${name} (синтетические данные)</title><style>${css}</style></head><body class="min-h-full">${html}</body></html>`);
      for (const width of ["1440", "1280", "1024", "390"]) {
        const context = await browser.newContext(SIZES[width]);
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));
        await page.goto(pathToFileURL(htmlPath).href, { waitUntil: "load" });
        await page.evaluate(async () => {
          await document.fonts.ready;
          await Promise.all([...document.images].filter((image) => image.checkVisibility()).map((image) => image.decode().catch(() => null)));
        });
        if (errors.length) throw new Error(`${file}: browser errors:\n${errors.join("\n")}`);
        const metrics = await page.evaluate(() => {
          const visible = (element) => element.checkVisibility();
          const box = (element) => element.getBoundingClientRect();
          const dialog = document.querySelector("dialog[data-side-panel]");
          const column = dialog?.parentElement ? [...dialog.parentElement.children].find((child) => child !== dialog && child.getClientRects().length > 0) : null;
          const table = document.querySelector('[aria-label="Записи продаж"] table');
          const firstRow = document.querySelector('[aria-label="Записи продаж"] tbody tr');
          return {
            overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            wide: [...document.querySelectorAll("main *")].filter((element) => visible(element) && box(element).right > window.innerWidth + 1
              && !element.closest('[data-tab-strip], [role="region"], [popover]')).length,
            solidRed: [...document.querySelectorAll("body *")].filter((element) => visible(element)
              && getComputedStyle(element).backgroundColor === "rgb(215, 2, 23)").map((element) => element.textContent.trim().slice(0, 30)),
            smallText: [...document.querySelectorAll("body *")].filter((element) => visible(element)
              && [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim())
              && parseFloat(getComputedStyle(element).fontSize) < 12).map((element) => element.textContent.trim().slice(0, 30)),
            // Цели нажатия ниже 44 px: ссылки, кнопки, раскрытия и поля (без скрытых и флажков внутри подписи 44 px).
            under44: [...document.querySelectorAll("main a, main button, main summary, main select, main input:not([type=hidden]):not([type=checkbox]), main textarea")]
              .filter((element) => visible(element) && box(element).height < 43.5).map((element) => `${element.tagName.toLowerCase()}:${(element.textContent || element.getAttribute("name") || "").trim().slice(0, 24)}:${Math.round(box(element).height)}`),
            panelTopDelta: dialog && column && getComputedStyle(dialog).position !== "fixed" ? Math.round(box(dialog).top - box(column).top) : null,
            tableDisplay: table ? getComputedStyle(table).display : null,
            tableLayout: table?.dataset.layout ?? null,
            firstRowHeight: firstRow ? Math.round(box(firstRow).height) : null,
            // Суммы строк и заголовки столбцов не режутся (DESIGN.md: «суммы в строках не режутся раньше текста»).
            moneyCut: table ? [...table.querySelectorAll("tbody td.text-right .truncate")].filter((element) => visible(element)
              && element.scrollWidth > element.clientWidth).map((element) => element.textContent.trim().slice(0, 30)) : [],
            headCut: table ? [...table.querySelectorAll("thead th")].filter((element) => visible(element)
              && element.scrollWidth > element.clientWidth).map((element) => element.textContent.trim().slice(0, 30)) : [],
            // Место под сумму в шесть знаков («120 000 KGS», как 135 000 KGS в отчёте) в каждом столбце сумм — не только под суммы стенда.
            moneyRoom: table && getComputedStyle(table).display === "table" ? [...(table.querySelector("tbody tr")?.querySelectorAll("td.text-right .truncate") ?? [])]
              .filter(visible).flatMap((span) => {
                const probe = span.cloneNode(false);
                probe.textContent = "120 000 KGS";
                probe.style.cssText = "position:absolute;visibility:hidden;width:auto;white-space:nowrap";
                span.parentElement.appendChild(probe);
                const need = probe.getBoundingClientRect().width;
                probe.remove();
                return need > span.clientWidth ? [`${span.clientWidth}<${Math.ceil(need)}`] : [];
              }) : [],
            // Даты и месяц отчёта в ячейках таблицы не выходят за своё поле (дата другого года —
            // «ДД.ММ» и год второй строкой, а не «28.12.25» поверх «Стоимости»): px сверх поля.
            dateCut: table && getComputedStyle(table).display === "table" ? [...table.querySelectorAll("tbody td > time")].filter(visible).flatMap((time) => {
              const cell = time.parentElement;
              const edge = box(cell).right - parseFloat(getComputedStyle(cell).paddingRight);
              // Видимый текст ячейки: подпись для чтения с экрана (`sr-only`) места не занимает.
              const walker = document.createTreeWalker(time, NodeFilter.SHOW_TEXT);
              const rights = [];
              for (let node = walker.nextNode(); node; node = walker.nextNode()) {
                if (!node.textContent.trim() || node.parentElement.closest(".sr-only")) continue;
                const range = document.createRange();
                range.selectNodeContents(node);
                rights.push(...[...range.getClientRects()].map((rect) => rect.right));
              }
              const right = Math.max(...rights);
              return right > edge + 0.5 ? [`${time.textContent.trim()}+${Math.ceil(right - edge)}px`] : [];
            }) : [],
            // Имя сужается раньше сумм — сколько имён обрезано из видимых в строках таблицы.
            names: table && getComputedStyle(table).display === "table" ? (() => {
              const shown = [...table.querySelectorAll("tbody th a > span:first-child")].filter(visible);
              return `${shown.filter((element) => element.scrollWidth > element.clientWidth).length}/${shown.length}`;
            })() : null,
            reviewMarks: document.querySelectorAll("[data-row-review-mark]").length
              ? [...document.querySelectorAll("[data-row-review-mark]")].filter(visible).length : null,
            height: document.documentElement.scrollHeight,
          };
        });
        const shot = `${file}-${width}.png`;
        await page.screenshot({ path: join(outDir, shot), fullPage: true });
        results.push({ shot, ...metrics });
        // Панель держится рядом со списком при прокрутке (от 1280 px — колонка).
        if (name.startsWith("report-panel") && width !== "390") {
          await page.evaluate(() => window.scrollTo({ top: 520, behavior: "instant" }));
          await page.screenshot({ path: join(outDir, `${file}-${width}-scrolled.png`) });
        }
        process.stdout.write(`${shot}: overflow=${metrics.overflow} wide=${metrics.wide} solidRed=${metrics.solidRed.length}${metrics.solidRed.length ? ` (${metrics.solidRed.join(" | ")})` : ""} smallText=${metrics.smallText.length}${metrics.smallText.length ? ` (${metrics.smallText.join(" | ")})` : ""} under44=${metrics.under44.length}${metrics.under44.length ? ` (${metrics.under44.join(" | ")})` : ""}${metrics.panelTopDelta !== null ? ` panelTopDelta=${metrics.panelTopDelta}` : ""}${metrics.tableDisplay ? ` table=${metrics.tableLayout}/${metrics.tableDisplay} rowHeight=${metrics.firstRowHeight}` : ""}${metrics.names !== null ? ` namesCut=${metrics.names}` : ""}${metrics.reviewMarks !== null ? ` reviewMarks=${metrics.reviewMarks}` : ""} moneyCut=${metrics.moneyCut.length}${metrics.moneyCut.length ? ` (${metrics.moneyCut.join(" | ")})` : ""} dateCut=${metrics.dateCut.length}${metrics.dateCut.length ? ` (${metrics.dateCut.join(" | ")})` : ""} moneyRoom=${metrics.moneyRoom.length ? metrics.moneyRoom.join(" | ") : "ok"} headCut=${metrics.headCut.length}${metrics.headCut.length ? ` (${metrics.headCut.join(" | ")})` : ""}\n`);
        if (metrics.moneyCut.length || metrics.moneyRoom.length || metrics.headCut.length || metrics.dateCut.length) {
          cut.push(`${shot}: money ${JSON.stringify(metrics.moneyCut)}, room for «120 000 KGS» ${JSON.stringify(metrics.moneyRoom)}, headers ${JSON.stringify(metrics.headCut)}, dates ${JSON.stringify(metrics.dateCut)}`);
        }
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
  writeFileSync(join(outDir, "e86-metrics.json"), JSON.stringify(results, null, 2));
  if (cut.length) throw new Error(`e86: cut amounts, no room for a six-digit amount, cut column headers or dates out of their cell:\n${cut.join("\n")}`);
}

// --- F1 (Э7): одна боковая панель у «Отчёта продаж» ---------------------------
const F1_FIXTURE_ID = "numbers-f1-fixture";
const F1_ENTRY = `
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { SidePanel } from "../../src/components/staff/panel/SidePanel";

const fixture = JSON.parse(document.getElementById("${F1_FIXTURE_ID}").textContent);
// Шапка и тело — из серверной разметки открытой записи.
const server = document.querySelector("dialog[data-side-panel]");
const heading = server.querySelector("[data-queue-heading]");
const openLink = server.querySelector("[data-side-panel-open]");
const facts = {
  title: heading.textContent,
  headingId: heading.id,
  context: server.querySelector("[data-side-panel-context]")?.textContent ?? null,
  open: openLink ? { href: openLink.getAttribute("href"), label: openLink.textContent } : null,
  closeHref: server.querySelector('[data-testid="queue-detail-close"]').getAttribute("href"),
  body: server.querySelector("[data-side-panel-header]").nextElementSibling?.innerHTML ?? "",
};
const grid = server.parentElement;
const split = [...grid.classList].filter((name) => name.startsWith("xl:"));
const slot = document.createElement("div");
slot.style.display = "contents";
server.replaceWith(slot);
const root = createRoot(slot);
// Что делает сервер при смене адреса: выбор строки и вторая колонка сетки.
function mark(open) {
  for (const name of split) grid.classList.toggle(name, open);
  const row = document.getElementById("sale-" + fixture.record);
  row.toggleAttribute("data-selected", open);
  row.classList.toggle("bg-surface-2", open);
  row.classList.toggle("bg-surface", !open);
  const link = row.querySelector("a");
  if (open) link.setAttribute("aria-current", "true");
  else link.removeAttribute("aria-current");
}
const router = { back() {}, forward() {}, refresh() {}, hmrRefresh() {}, replace() {}, prefetch() {},
  push(href) { (globalThis.__staticPushes ||= []).push(String(href)); render(new URL(href, "https://crm.invalid").searchParams.get("record") === fixture.record); } };
function render(open) {
  mark(open);
  root.render(createElement(AppRouterContext.Provider, { value: router }, open
    ? createElement(SidePanel, {
      key: fixture.record, closeHref: facts.closeHref, backLabel: fixture.backLabel, headingId: facts.headingId,
      title: facts.title, context: facts.context, open: facts.open, returnTo: fixture.returnTo,
    }, createElement("div", { dangerouslySetInnerHTML: { __html: facts.body } }))
    : null));
}
// Ссылка строки на сервере — переход по адресу; здесь тот же адрес идёт в стенд.
document.addEventListener("click", (event) => {
  const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
  if (!link || link.closest("dialog") || event.button !== 0 || !new URL(link.href).searchParams.get("record")) return;
  event.preventDefault();
  router.push(link.getAttribute("href"));
});
render(true);
requestAnimationFrame(() => requestAnimationFrame(() => { document.documentElement.dataset.clientRendered = "1"; }));
`;

async function f1() {
  const probe = require("./side-panel-probe.cjs");
  const outIndex = process.argv.indexOf("--f1") + 1;
  const outDir = resolve(process.argv[outIndex] && !process.argv[outIndex].startsWith("--") ? process.argv[outIndex] : join(ROOT, ".impeccable/review"));
  mkdirSync(outDir, { recursive: true });
  await require("esbuild").build({
    stdin: { contents: F1_ENTRY, resolveDir: __dirname, sourcefile: "numbers-f1-entry.js", loader: "js" },
    bundle: true, outfile: join(outDir, "f1-report-client.js"), format: "iife", platform: "browser", target: "chrome120", jsx: "automatic",
    tsconfig: join(ROOT, "tsconfig.json"), define: { "process.env.NODE_ENV": '"production"' },
    banner: { js: "var process = globalThis.process || { env: {} };" },
    plugins: [probe.linkShim(ROOT), {
      name: "numbers-f1-css",
      setup(build) { build.onLoad({ filter: /\.css$/ }, () => ({ contents: "", loader: "js" })); },
    }],
    logLevel: "error",
  });
  const css = await compileCss();
  useE4Report();
  const record = E4_ROWS[1].id;
  const { chromium } = require("playwright");
  const browser = await chromium.launch();
  const failures = [];
  try {
    // Строка открывает запись просмотром (Э8.6): стенд — тот же адрес без `edit`.
    const html = await reportPage({ record });
    const htmlPath = join(outDir, "f1-report.html");
    const fixture = { record, backLabel: "К отчёту", returnTo: `[id="sale-${record}"] a` };
    writeFileSync(htmlPath, [
      "<!DOCTYPE html>",
      '<html lang="ru" data-theme="light" class="h-full antialiased">',
      `<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>Отчёт продаж — одна боковая панель (синтетические данные)</title><style>${css}</style></head>`,
      `<body class="min-h-full">${html}<script type="application/json" id="${F1_FIXTURE_ID}">${JSON.stringify(fixture).replaceAll("<", "\\u003c")}</script><script src="f1-report-client.js"></script></body></html>`,
    ].join(""));
    for (const [width, context] of probe.F1_WIDTHS) {
      const browserContext = await browser.newContext(context);
      const page = await browserContext.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
      await page.goto(pathToFileURL(htmlPath).href, { waitUntil: "load" });
      await page.evaluate(() => document.fonts.ready);
      await page.waitForSelector("html[data-client-rendered]", { state: "attached", timeout: 10_000 });
      await page.waitForTimeout(400);
      await page.screenshot({ path: join(outDir, `f1-report-${width}.png`) });
      const row = `[id="sale-${record}"] a`;
      const result = await probe.journey(page, {
        selected: `[id="sale-${record}"][data-selected]`,
        returnSelector: row,
        reopen: () => page.click(row),
        scrolledPath: join(outDir, `f1-report-${width}-scrolled.png`),
      });
      if (errors.length) result.failures.push(`browser errors: ${errors.join(" | ")}`);
      // Рядом с открытой записью (короткая таблица, Э8.6) суммы строк не режутся.
      const moneyCut = await page.evaluate(() => [...document.querySelectorAll('[aria-label="Записи продаж"] tbody td.text-right .truncate')]
        .filter((element) => element.checkVisibility() && element.scrollWidth > element.clientWidth).map((element) => element.textContent.trim()));
      if (moneyCut.length) result.failures.push(`amounts cut beside the panel: ${JSON.stringify(moneyCut)}`);
      probe.report({ screen: "report", width, moneyCut: moneyCut.length, ...result });
      failures.push(...result.failures.map((failure) => `report ${width}: ${failure}`));
      await browserContext.close();
    }
  } finally {
    await browser.close();
  }
  if (failures.length) throw new Error(`side panel (report): ${failures.length} failed:\n${failures.join("\n")}`);
}

// --- «Телефония Beeline KG», T5: строки звонков в «Ленте» лида ------------------------------
// Синтетические строки той же формы, что отдаёт platform.telephony_lead_calls_v1 (миграция 295):
// маска номера, без ссылки на запись, результат и признак «можно нажать» решила база.
const CALL_PHONE = "+996 ••• 00 00 01";
const callRow = (n, fields) => ({
  callId: uuid("92959295", n), direction: "out", state: "ended", outcome: "answered", outcomeSource: "webhook",
  startedAt: "2026-09-26T08:00:00.000Z", answeredAt: "2026-09-26T08:00:05.000Z", endedAt: "2026-09-26T08:03:00.000Z",
  talkSeconds: 125, phone: CALL_PHONE, managerName: "Санжар Эскизов",
  participants: [{ name: "Санжар Эскизов", state: "completed" }], recording: "none",
  resultCode: null, resultAt: null, resultByName: null, callbackOn: null, resultEditable: false, ...fields,
});
const CALLS_READY = {
  status: "ready", canSetResult: true, hasMore: false, calls: [
    // Новее всех заметок: «Последний контакт» берёт этот звонок.
    callRow(1, { startedAt: "2026-09-26T08:00:00.000Z", recording: "available", resultEditable: true }),
    callRow(2, { direction: "in", outcome: "missed", answeredAt: null, talkSeconds: null, managerName: null,
      participants: [{ name: "Санжар Эскизов", state: "missed" }, { name: "Алия Учебная", state: "missed" }],
      startedAt: "2026-09-26T07:00:00.000Z" }),
    callRow(3, { direction: "in", startedAt: "2026-09-25T10:00:00.000Z", talkSeconds: null, recording: "expired",
      resultCode: "reached", resultAt: "2026-09-25T10:05:00.000Z", resultByName: "Санжар Эскизов" }),
    callRow(4, { startedAt: "2026-09-25T09:00:00.000Z", resultCode: "callback", callbackOn: "2026-09-30",
      resultAt: "2026-09-25T09:10:00.000Z", resultByName: "Санжар Эскизов", resultEditable: true }),
    callRow(5, { outcome: "busy", answeredAt: null, talkSeconds: null, managerName: null, participants: [],
      startedAt: "2026-09-24T09:00:00.000Z" }),
  ],
};
// «Телефония» T6: записи звонков (миграция 296, platform.telephony_lead_recordings_v1). Ноги — только
// идентификатор и состояние, ссылки на запись нет; «может слушать» решила база.
const legId = (n) => uuid("96969696", n);
const CALLS_WITH_RECORDINGS = {
  status: "ready", canSetResult: false, hasMore: false, calls: [
    callRow(11, { startedAt: "2026-09-26T08:00:00.000Z", recording: "available" }),
    callRow(12, { startedAt: "2026-09-26T07:30:00.000Z", recording: "available", direction: "in" }),
    callRow(13, { startedAt: "2026-09-26T07:00:00.000Z", recording: "unavailable" }),
    callRow(14, { startedAt: "2026-09-26T06:30:00.000Z", recording: "expired" }),
    callRow(15, { startedAt: "2026-09-26T06:00:00.000Z", recording: "available" }),
    callRow(16, { startedAt: "2026-09-26T05:30:00.000Z", recording: "available" }),
    callRow(17, { startedAt: "2026-09-26T05:00:00.000Z", recording: "none", outcome: "busy", answeredAt: null, talkSeconds: null, managerName: null, participants: [] }),
  ],
};
const RECORDINGS_READ = Object.freeze({
  [uuid("92959295", 11)]: { canListen: true, legs: [{ legId: legId(1), state: "available" }] },
  [uuid("92959295", 12)]: { canListen: true, legs: [{ legId: legId(2), state: "available" }, { legId: legId(3), state: "available" }] },
  [uuid("92959295", 13)]: { canListen: true, legs: [{ legId: legId(4), state: "unavailable" }] },
  [uuid("92959295", 14)]: { canListen: true, legs: [{ legId: legId(5), state: "expired" }] },
  [uuid("92959295", 15)]: { canListen: false, legs: [{ legId: legId(6), state: "available" }] },
  // Звонок 16 с записью в ленте, но без ответа по записям (нет в карте): слова состояния, как в T5.
});
// «Телефония» T7: «Позвонить». Строка «Сегодня» лида и заявки — как её собирает `todayLeadItems`; задача — без лида в строке.
function todayDialRows(dial) {
  const { TodayRow } = require(join(ROOT, "src/components/staff/today/TodayRow.tsx"));
  const row = (key, source, title) => ({
    key, source, band: "today", title, who: { name: "Алина Тестовая", href: `/profile?id=${LEAD_ID}` }, reason: "действие на сегодня",
    due: { dueOn: "2026-09-27", dueAt: null }, since: null, waitingDays: null, openHref: `/profile?id=${LEAD_ID}`, task: null,
  });
  const items = [
    row(`lead:${LEAD_ID}`, "leads", "Назначить следующее действие"),
    row(`lead:${uuid("aaaaaaaa", 7)}`, "requests", "Разобрать заявку"),
    row(`student:${uuid("aaaaaaaa", 8)}`, "students", "Задать следующий шаг"),
    row(`staff:${uuid("aaaaaaaa", 9)}`, "tasks", "Рабочая задача"),
  ];
  const list = createElement("ul", null, items.map((item) => createElement(TodayRow, { key: item.key, item, nowIso: "2026-09-27T06:00:00.000Z", dial })));
  return renderToStaticMarkup(withContexts(shell(ADMIN, null, list), "/main", ""));
}
async function telephonyPages() {
  useE4Report();
  return [
    { name: "lead-none", html: leadPage("early") },
    { name: "lead-off", html: leadPage("early", "overview", { calls: { status: "off" } }) },
    { name: "lead-ready", html: leadPage("early", "overview", { calls: CALLS_READY }) },
    { name: "lead-readonly", html: leadPage("early", "overview", { calls: {
      ...CALLS_READY, canSetResult: false, calls: CALLS_READY.calls.map((row) => ({ ...row, resultEditable: false })) } }) },
    { name: "lead-unavailable", html: leadPage("early", "overview", { calls: { status: "unavailable" } }) },
    { name: "lead-more", html: leadPage("early", "overview", { calls: { ...CALLS_READY, hasMore: true } }) },
    // T6: записи звонков. Прочитаны — «Слушать»/слова состояния под строкой; не прочитаны (null) и не читались
    // (поля нет) — слова состояния в мелкой строке, как в T5.
    { name: "lead-recordings", html: leadPage("early", "overview", { calls: { ...CALLS_WITH_RECORDINGS, recordings: RECORDINGS_READ } }) },
    { name: "lead-recordings-null", html: leadPage("early", "overview", { calls: { ...CALLS_WITH_RECORDINGS, recordings: null } }) },
    { name: "lead-recordings-unread", html: leadPage("early", "overview", { calls: CALLS_WITH_RECORDINGS }) },
    // T7: «Позвонить» в заголовке лида и в строках «Сегодня»: открыт набор (сопоставлен / нет), выключен, не читался.
    { name: "lead-dial", html: leadPage("early", "overview", { dial: { status: "ready", mapped: true } }) },
    { name: "lead-dial-unmapped", html: leadPage("early", "overview", { dial: { status: "ready", mapped: false } }) },
    { name: "lead-dial-off", html: leadPage("early", "overview", { dial: { status: "off" } }) },
    { name: "today-dial", html: todayDialRows({ status: "ready", mapped: true }) },
    { name: "today-dial-off", html: todayDialRows({ status: "off" }) },
    { name: "today-dial-none", html: todayDialRows(null) },
  ];
}

// --- «Телефония Beeline KG», T10: блок «Звонки» в «Отчёте продаж» -----------------------------
// Настоящий компонент и настоящий разбор ответа (`telephonyReportState`) на синтетических цифрах той же
// формы, что отдаёт platform.telephony_report_v1 (миграция 301): имена выдуманы, номера — маски, ссылок нет.
// Цифры команды и менеджеров совпадают с рукотворным набором supabase/tests/platform_telephony_report.sql.
const REPORT_ZERO_FIRST = { leads: 0, called: 0, reached: 0, inTime: 0, late: 0, pending: 0, medianCallSeconds: null, medianReachSeconds: null };
const REPORT_ZERO_MISSED = { total: 0, inTime: 0, late: 0, pending: 0, without: 0 };
const reportZeroMetrics = () => ({
  calls: { in: 0, out: 0 }, answered: { in: 0, out: 0 }, talk: { seconds: 0, calls: 0 }, result: { eligible: 0, set: 0 },
  firstCall: { ...REPORT_ZERO_FIRST }, missed: { ...REPORT_ZERO_MISSED },
});
const reportMember = (n, name, fields) => ({ membershipId: uuid("94949494", n), name, ...reportZeroMetrics(), ...fields });
const REPORT_SANZHAR = reportMember(1, "Санжар Эскизов", {
  calls: { in: 5, out: 5 }, answered: { in: 1, out: 3 }, talk: { seconds: 280, calls: 4 }, result: { eligible: 2, set: 2 },
  firstCall: { leads: 2, called: 1, reached: 1, inTime: 0, late: 2, pending: 0, medianCallSeconds: 3600, medianReachSeconds: 3600 },
  missed: { total: 1, inTime: 0, late: 1, pending: 0, without: 0 },
});
const REPORT_ALIA = reportMember(2, "Алия Учебная", {
  calls: { in: 3, out: 2 }, answered: { in: 1, out: 1 }, talk: { seconds: 150, calls: 2 }, result: { eligible: 2, set: 0 },
  firstCall: { leads: 2, called: 2, reached: 1, inTime: 1, late: 1, pending: 0, medianCallSeconds: 2850, medianReachSeconds: 11100 },
  missed: { total: 1, inTime: 1, late: 0, pending: 0, without: 0 },
});
const REPORT_BAKYT = reportMember(3, "Бакыт Пробный", {
  calls: { in: 2, out: 0 },
  firstCall: { leads: 1, called: 1, reached: 1, inTime: 0, late: 1, pending: 0, medianCallSeconds: 107100, medianReachSeconds: 107100 },
  missed: { total: 1, inTime: 0, late: 0, pending: 0, without: 1 },
});
const REPORT_NURIA = reportMember(4, "Нурия Тестова", {});
const REPORT_TEAM = {
  calls: { in: 8, out: 7 }, answered: { in: 2, out: 4 }, talk: { seconds: 430, calls: 6 }, result: { eligible: 4, set: 2 },
  firstCall: { leads: 6, called: 4, reached: 3, inTime: 1, late: 5, pending: 0, medianCallSeconds: 4350, medianReachSeconds: 11100 },
  missed: { total: 4, inTime: 1, late: 1, pending: 0, without: 2 },
};
const REPORT_UNASSIGNED = {
  firstCall: { leads: 1, called: 0, reached: 0, inTime: 0, late: 1, pending: 0, medianCallSeconds: null, medianReachSeconds: null },
  missed: { total: 1, inTime: 0, late: 0, pending: 0, without: 1 },
};
const reportMissed = (n, startedAt, phone, leadId, ownerName) => ({ callId: uuid("94949494", 20 + n), startedAt, phone, leadId, ownerName });
async function telephonyReportPages() {
  const { SalesCallsReport } = require(join(ROOT, "src/components/staff/SalesCallsReport.tsx"));
  const { telephonyReportState } = require(join(ROOT, "src/lib/v3/telephony-report.ts"));
  const { SALES_CALLS_ANCHOR, salesDynamicsCarry, salesDynamicsHref } = require(join(ROOT, "src/lib/sales-register-navigation.ts"));
  const period = { key: "custom", from: "2026-09-01", to: "2026-09-26", today: "2026-09-26" };
  const query = { view: "sales", period: "custom", from: period.from, to: period.to };
  const periods = [["today", "Сегодня"], ["yesterday", "Вчера"], ["week", "Неделя"], ["month", "Месяц"], ["custom", "Период"]];
  const answer = (scope, fields) => ({
    enabled: true, scope, from: period.from, to: period.to, slaMinutes: 15, team: null, managers: [], unassigned: null,
    missedList: [], missedMore: false, ...fields,
  });
  const render = (state, open = true) => renderToStaticMarkup(withContexts(shell(ADMIN, "Отчёт продаж", createElement(SalesCallsReport, {
    id: SALES_CALLS_ANCHOR, open,
    choices: periods.map(([key, title]) => ({ key, title, href: salesDynamicsHref(query, key === "custom" ? period : { key }, SALES_CALLS_ANCHOR), active: key === "custom" })),
    range: { from: period.from, to: period.to, max: period.today }, periodText: "1 сен — 26 сен",
    formAction: `/main#${SALES_CALLS_ANCHOR}`, carry: salesDynamicsCarry(query), retryHref: salesDynamicsHref(query, period, SALES_CALLS_ANCHOR), state,
  })), "/main", "view=sales&period=custom"));
  const ready = (value) => {
    const state = telephonyReportState(value, period);
    if (state.status !== "ready") throw new Error(`the synthetic report must pass the real parser: ${JSON.stringify(state)}`);
    return state;
  };
  const sixty = Array.from({ length: 50 }, (_, index) => reportMissed(index, `2026-09-${String(25 - (index % 20)).padStart(2, "0")}T10:${String(index).padStart(2, "0")}:00.000Z`, "+996 ••• 00 00 04", LEAD_ID, "Бакыт Пробный"));
  return [
    { name: "report-all", html: render(ready(answer("all", {
      team: REPORT_TEAM, managers: [REPORT_SANZHAR, REPORT_ALIA, REPORT_BAKYT, REPORT_NURIA], unassigned: REPORT_UNASSIGNED,
      missedList: [
        reportMissed(1, "2026-09-25T10:00:00.000Z", "+996 ••• 00 00 04", LEAD_ID, "Бакыт Пробный"),
        reportMissed(2, "2026-09-24T09:00:00.000Z", "+996 ••• 00 00 03", null, null),
      ],
    }))) },
    { name: "report-own", html: render(ready(answer("own", { managers: [REPORT_SANZHAR] }))) },
    { name: "report-own-missed", html: render(ready(answer("own", {
      managers: [REPORT_BAKYT], missedList: [reportMissed(1, "2026-09-25T10:00:00.000Z", "+996 ••• 00 00 04", LEAD_ID, "Бакыт Пробный")],
    }))) },
    { name: "report-empty", html: render(ready(answer("all", {
      team: reportZeroMetrics(), managers: [REPORT_NURIA], unassigned: { firstCall: { ...REPORT_ZERO_FIRST }, missed: { ...REPORT_ZERO_MISSED } },
    }))) },
    { name: "report-more", html: render(ready(answer("all", {
      team: { ...reportZeroMetrics(), missed: { total: 60, inTime: 0, late: 0, pending: 0, without: 60 } },
      managers: [], unassigned: { firstCall: { ...REPORT_ZERO_FIRST }, missed: { ...REPORT_ZERO_MISSED } }, missedList: sixty, missedMore: true,
    }))) },
    { name: "report-pending", html: render(ready(answer("all", {
      team: { ...reportZeroMetrics(), calls: { in: 1, out: 0 },
        firstCall: { leads: 1, called: 0, reached: 0, inTime: 0, late: 0, pending: 1, medianCallSeconds: null, medianReachSeconds: null },
        missed: { total: 1, inTime: 0, late: 0, pending: 1, without: 0 } },
      managers: [], unassigned: { firstCall: { ...REPORT_ZERO_FIRST }, missed: { ...REPORT_ZERO_MISSED } },
    }))) },
    { name: "report-closed", html: render(ready(answer("all", {
      team: REPORT_TEAM, managers: [REPORT_SANZHAR], unassigned: REPORT_UNASSIGNED,
      missedList: [reportMissed(1, "2026-09-25T10:00:00.000Z", "+996 ••• 00 00 04", LEAD_ID, "Бакыт Пробный"), reportMissed(2, "2026-09-24T09:00:00.000Z", "+996 ••• 00 00 03", null, null)],
    })), false) },
    { name: "report-unavailable", html: render({ status: "unavailable" }) },
    { name: "report-off", html: render({ status: "off" }) },
  ];
}

// Как модуль (`require`) harness отдаёт синтетические сценарии Lead 360 и их сборку — для проверки «Нового вида»
// (`card-next-static-render.cjs`); как скрипт — работает по ключам ниже.
if (require.main !== module) {
  module.exports = { LEAD_SCENARIOS, E4_LEADS, leadBuild, withContexts, ADMIN, LEAD_ID, ORG, ME, uuid, ROOT };
} else if (process.argv.includes("--json-telephony-report")) {
  // «Телефония» T10 (для tests/platform-telephony-report.test.mjs).
  telephonyReportPages()
    .then((pages) => process.stdout.write(JSON.stringify(pages)))
    .catch((error) => {
      console.error(error);
      process.exit(1);
    });
} else if (process.argv.includes("--json-telephony")) {
  // «Телефония» T5 (для tests/platform-telephony-lead-feed.test.mjs).
  telephonyPages()
    .then((pages) => process.stdout.write(JSON.stringify(pages)))
    .catch((error) => {
      console.error(error);
      process.exit(1);
    });
} else if (process.argv.includes("--f1")) {
  f1().catch((error) => {
    console.error(error);
    process.exit(1);
  });
} else if (process.argv.includes("--json-307")) {
  // 307 «Убрать» (для tests/sales-withdrawal.test.mjs).
  pages307()
    .then((pages) => process.stdout.write(JSON.stringify(pages)))
    .catch((error) => {
      console.error(error);
      process.exit(1);
    });
} else if (process.argv.includes("--screenshots-307")) {
  screenshots307().catch((error) => {
    console.error(error);
    process.exit(1);
  });
} else if (process.argv.includes("--json-e4")) {
  // Э4 (для tests/v3-e4-work-surfaces.test.mjs).
  e4Pages()
    .then((pages) => process.stdout.write(JSON.stringify(pages)))
    .catch((error) => {
      console.error(error);
      process.exit(1);
    });
} else if (process.argv.includes("--e86-screenshots")) {
  e86Screenshots().catch((error) => {
    console.error(error);
    process.exit(1);
  });
} else if (process.argv.includes("--e4-screenshots")) {
  e4Screenshots().catch((error) => {
    console.error(error);
    process.exit(1);
  });
} else if (process.argv.includes("--json")) {
  renderAll().then((pages) => process.stdout.write(JSON.stringify(pages))).catch((error) => {
    console.error(error);
    process.exit(1);
  });
} else if (process.argv.includes("--screenshots")) {
  screenshots().catch((error) => {
    console.error(error);
    process.exit(1);
  });
} else {
  console.error("usage: numbers-static-render.cjs --json | --json-e4 | --json-telephony | --json-telephony-report | --screenshots [outDir] | --e4-screenshots [outDir] | --e86-screenshots [outDir] | --f1 [outDir]");
  process.exit(2);
}
