"use strict";

/* eslint-disable @typescript-eslint/no-require-imports */

/**
 * «Новый вид», поток «card-tabs»: вкладки карточки лида и дела (`/profile?case=…&tab=…`, `?id=…&tab=…`) кроме «Обзора»:
 * «Документы», «Договор и оплата», «Вузы и программы», «Анкета», «История» и закрытый лид. НАСТОЯЩАЯ сборка страницы
 * (`Profile` с `nextUi`, `ProfileNextShell`, `AppShell` с переключателем) на СИНТЕТИЧЕСКИХ данных (`card-tabs-fixtures.cjs`):
 * имена и суммы выдуманы для проверки вёрстки. Живой Supabase и права не проверяются; чтения страницы здесь заменены данными
 * сценария (асинхронные вкладки - тем же синхронным видом: `documentsView`, `AgreementNextView`, `AnketaOtherFacts`).
 *
 *   node tests/e2e/card-tabs-next-static-render.cjs --json
 *     → stdout: JSON [{ name, html, legacy }] — разметка вкладки в новом виде (`html`) и в прежнем (`legacy`, тот же `Profile`
 *       без `nextUi`) без оболочки; для tests/ui-next-card-tabs.test.mjs.
 *   node tests/e2e/card-tabs-next-static-render.cjs --screenshots [outDir]
 *     → снимки Playwright Chromium 1440×900, 1280×800, 390×844 (во весь рост) нового вида и 1440/390 прежнего («до») и проверки
 *       (JSON-строки, при нарушении код 1): нет боковой прокрутки на 1440/1280/390/360/320, один `h1` с именем, кнопки ≥ 44 px,
 *       карточки без вложенных, axe, ряд вкладок и свои проверки каждой вкладки; затем клиентская сборка: панель «Ещё N»
 *       истории, «⋯» листа «Договор и оплата» (панели, якорь, фокус) и «+ Документ». По умолчанию outDir — .impeccable/review.
 */

const { mkdirSync, writeFileSync } = require("node:fs");
const { join, resolve } = require("node:path");
const { pathToFileURL } = require("node:url");
const { lazySettled } = require("./lazy-settled.cjs");

const fx = require("./card-tabs-fixtures.cjs");
const leads = require("./numbers-static-render.cjs");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

const { ROOT, ORG, uuid, CASE_ID, LEAD_ID, ADMIN, TODAY } = fx;
const src = (path) => require(join(ROOT, "src", path));
// Тот же стенд гоняют на базовом коммите для сравнения прежнего вида: новых файлов вкладок там нет.
const optional = (path) => { try { return src(path); } catch { return null; } };
const h = createElement;
const PREVIEW = { ...ADMIN, presentationRole: "admissions", permissionKeys: [] };

// --- замена асинхронных чтений синхронным видом того же экрана ------------------------------
let current = null;
const documentsModule = src("components/staff/profile/Documents.tsx");
const { documentsView } = src("components/staff/profile/DocumentsView.tsx");
documentsModule.Documents = (props) => documentsView({
  groups: props.groups, uploadAccess: props.uploadAccess, studentCaseId: props.studentCaseId, today: TODAY, createRequestId: props.uploadAccess === "allowed" ? uuid("17000000", 1) : null,
  baselineOptions: props.uploadAccess === "allowed" && current.baseline === "options" ? [{ countryRequirementVersionId: uuid("18000000", 1), label: "Китай · Бакалавриат · версия 3 — 7 документов" }] : [],
  baselineOptionsUnavailable: false, baselineTemplatesAbsent: props.uploadAccess === "allowed" && current.baseline === "absent",
  baselineChecklistRequestId: props.uploadAccess === "allowed" && current.baseline === "options" ? uuid("19000000", 1) : null, nextUi: props.nextUi,
});
const agreementModule = src("components/staff/profile/CaseAgreementBlock.tsx");
agreementModule.CaseAgreementBlock = (props) => h(agreementModule.CaseAgreementView, { agreement: current.agreement, canWrite: true, today: TODAY,
  saleConditionsHref: props.saleConditionsHref, financeStop: props.financeStop, stopsPanel: props.stopsPanel });
const nextAgreement = optional("components/staff/profile/next/tabs/MoneyAgreementNext.tsx");
if (nextAgreement) {
  nextAgreement.CaseAgreementNext = (props) => h(nextAgreement.AgreementNextView, { agreement: current.agreement, canWrite: true, costEditable: true, today: TODAY, rates: current.rates ?? null,
    saleConditionsHref: props.saleConditionsHref, financeStop: props.financeStop, stopsPanel: props.stopsPanel });
}
const note = (text) => () => h("p", { className: "py-2 t-body-compact text-fg-2" }, text);
src("components/staff/profile/FinanceEntryWorkspace.tsx").FinanceEntryWorkspace = note("Формы операций — отдельное чтение; в статическом рендере не читаются.");
src("components/staff/profile/ProfileAmoCrmCommandSection.tsx").ProfileAmoCrmCommandSection = note("Команда amoCRM — отдельное чтение; в статическом рендере не читается.");
src("components/staff/profile/LeadInterestSummary.tsx").LeadInterestSummary = () => h("p", { className: "px-4 py-3 text-sm text-fg-2" }, "Интересующее направление: ", h("span", { className: "text-fg" }, "Малайзия"));
const otherFacts = optional("components/staff/profile/next/tabs/AnketaOtherFacts.tsx");
if (otherFacts) otherFacts.AnketaOtherFactsLoader = (props) => h(otherFacts.AnketaOtherFacts, { ...props, interest: { status: "value", direction: "Малайзия" } });
// Вкладка «Вузы и программы» страницы - async; здесь тот же синхронный вид с данными сценария.
const programsModule = src("components/staff/profile/UniversityProgramsTab.tsx");
programsModule.UniversityProgramsTab = (props) => h(programsModule.UniversityProgramsView, { ...props, partnerDetails: current.applications ? [] : fx.ROUTE.partner,
  preparations: { status: "ready", value: current.applications ? [] : fx.ROUTE.preparations }, packets: fx.ROUTE.packets, nowIso: new Date(`${TODAY}T08:00:00.000Z`).toISOString() });

// --- сценарии ---------------------------------------------------------------------------------
const EMPTY_IDS = Object.fromEntries(["contract", "firstPayment", "override", "handoff", "platformAccess", "saleConditions", "wishesCard", "educationCard", "conditionsCard"].map((key) => [key, ""]));
const forApplications = (applications, base) => Object.fromEntries(applications.map((row, n) => [row.universityApplicationId, uuid(base, n + 1)]));

/** Что менять в данных дела для вкладки: каждая функция получает прежние `profile` и `draft` сценария «admin». */
const TABS = {
  documents: (state) => ({ draft: { ...state.draft, documents: state.docs ?? fx.docChecklist(true) } }),
  money: (state) => ({
    profile: { ...state.profile, financeStop: state.stop ? fx.STOP.reason : null },
    draft: { ...state.draft, access: { ...state.draft.access, finance: true, contract: true }, contract: { workspace: fx.contractWorkspace(true), handoff: fx.HANDOFF_CTX },
      admissions: { ...state.draft.admissions, finance: fx.financeControl(state.stop) }, budget: "1 500 USD", paid: "600 USD", remaining: "900 USD",
      payments: [{ id: "obligation-1", name: "Первый платёж", amount: "600 USD", paidPart: null, state: "paid", at: "2026-09-12T08:00:00.000Z" }, { id: "obligation-2", name: "Второй платёж — после оффера", amount: "900 USD", paidPart: null, state: "overdue", at: "2026-09-20T18:00:00.000Z" }] },
  }),
  route: (state) => {
    const applications = state.applications ?? fx.ROUTE.applications;
    const ids = state.draft.admissions.requestIds;
    return { draft: { ...state.draft, admissions: { ...state.draft.admissions, applications, applicationIntakes: null, requestIds: { ...ids, applications: forApplications(applications, "23232323"),
      applicationDetails: forApplications(applications, "24242424"), applicationIntake: forApplications(applications, "27272727"), partnerDetails: forApplications(applications, "25252525"), changeStatus: forApplications(applications, "26262626") } } } };
  },
  anketa: (state) => ({
    profile: { ...state.profile, qualification: state.simple ? "Квалифицирован: 11 класс, IELTS 6.0, Малайзия, осень 2027." : null },
    draft: { ...state.draft, studentApplication: state.simple ? null : fx.STUDENT_APPLICATION, profileFields: state.simple ? null : fx.profileFields(),
      person: [{ label: "Дата рождения", value: "12.04.2008" }, { label: "Гражданство", value: "Кыргызстан" }], study: [{ label: "Направление", value: "Информатика и IT" }, { label: "Бюджет", value: "5–10 тыс. $ в год" }] },
  }),
  history: (state) => ({
    // Убранный пункт документов (бывшая «История удалённых пунктов»): его причину и файлы «История» берёт из документов дела.
    ...(state.removed ? { draft: { ...state.draft, access: { ...state.draft.access, documents: state.removed === "reader" },
      documents: state.removed === "reader" ? [REMOVED_GROUP] : [] } } : {}),
    profile: { ...state.profile, source: "website", arrived: "01.09.2026", handoff: { at: "30.08 06:00", contract: true, payment: true, override: false },
      timeline: state.timeline ?? fx.TIMELINE, timelineForbidden: Boolean(state.forbidden),
      timelineOlderHref: state.timeline === undefined && !state.forbidden ? `/profile?case=${CASE_ID}&tab=history&activity_before_at=2026-08-28T09%3A00%3A00.000Z&activity_before_id=x` : null },
  }),
};

// «История» дела (03.12.2026): одна хронология заметок, журнала и переписки. Всё синтетическое: имена выдуманы, документ
// и его решение - пример разметки. Один и тот же снимок кормит `caseWorkParts` (static) и заменённое чтение страницы
// (`historyRead`: то, что вернул бы `readProfileTarget` для вкладки «История»).
const HISTORY_STAFF = "Эрмек Токтосунов";
const historyEvent = (n, transition, targetKind, occurredAt, extra = {}) => ({
  ...fx.TIMELINE.find((item) => item.id === uuid("abababab", n)) ?? { id: uuid("abababab", n), transition, role: "", at: null, changedFields: [], targetKind, occurredAt, targetId: CASE_ID,
    href: `/profile?case=${CASE_ID}&tab=${targetKind}` }, ...extra });
const HISTORY_NOTES = [
  { id: uuid("14141414", 1), body: "Семья просит держать в курсе по стипендии.", authorDisplayName: "Айгүл Осмонова", createdAt: "2026-09-20T06:00:00.000Z" },
  { id: uuid("14141414", 2), body: "Аттестат на руках, апостиль делаем через партнёра.", authorDisplayName: HISTORY_STAFF, createdAt: "2026-09-12T10:10:00.000Z" },
];
const HISTORY_LONG_EVENTS = [
  historyEvent(10, "case.next.action.change", "overview", "2026-09-22T05:10:00.000Z", { author: { kind: "staff", name: HISTORY_STAFF } }),
  historyEvent(11, "task.create", "task", "2026-09-21T09:00:00.000Z", { author: { kind: "staff", name: HISTORY_STAFF } }),
  historyEvent(12, "case.handoff.acknowledge", "overview", "2026-09-21T04:00:00.000Z", { author: { kind: "staff", name: "Айгүл Осмонова" } }),
  historyEvent(13, "communication.message.record", "conversation", "2026-09-19T12:00:00.000Z"),
  historyEvent(14, "application.status.change", "overview", "2026-09-18T09:30:00.000Z", { author: { kind: "student" } }),
  // Читатель с правом на документы: название пункта, время и решение документа, автор проверки.
  historyEvent(15, "document.version.review", "documents", null, { occurredAt: null, author: { kind: "staff", name: HISTORY_STAFF },
    documentDetail: { at: "2026-09-17T08:00:00.000Z", title: "Загранпаспорт", decision: "approved" } }),
  // Тот же вид события у читателя без права на документы: ни времени, ни названия, ни автора - в хронологии его нет.
  historyEvent(19, "document.version.review", "documents", null, { occurredAt: null }),
  historyEvent(16, "application.create", "overview", "2026-09-10T04:20:00.000Z"),
  historyEvent(1, "case.curator.set", "overview", "2026-08-30T06:05:00.000Z", { author: { kind: "system" } }),
  historyEvent(2, "lead.admissions.handoff.completed", "overview", "2026-08-30T06:00:00.000Z"),
  historyEvent(3, "case.create", "overview", "2026-08-30T05:59:00.000Z", { author: { kind: "system" } }),
];
// Синтетический убранный пункт: группа, причина и одна версия файла, готовая к скачиванию.
const REMOVED_SLOT = uuid("15151515", 1);
const REMOVED_GROUP = { kind: "removed", title: "Из amoCRM (не разобрано)", items: [{ id: REMOVED_SLOT, name: "Скан из amoCRM", groupLabel: "Из amoCRM (не разобрано)",
  intentKind: "custom", removedAt: "2026-09-23T07:00:00.000Z", removalReason: "Отмечено как не нужное при разборе файлов",
  versions: [{ id: uuid("16161616", 1), versionNumber: 1, filename: "scan-01.pdf", submittedBy: HISTORY_STAFF, submittedAt: "2026-09-01T07:00:00.000Z", downloadReady: true }] }] };
// Событие удаления в журнале: у читателя документов — с автором, временем и названием, у остальных — голое (как отдаёт база).
const removedEvent = (reader) => historyEvent(30, "document.slot.remove", "documents", null, { occurredAt: null, targetId: REMOVED_SLOT,
  ...(reader ? { author: { kind: "staff", name: HISTORY_STAFF }, documentDetail: { at: "2026-09-23T07:00:00.000Z", title: "Скан из amoCRM", decision: null } } : {}) });
function historyFor(def) {
  if (def.tab !== "history") return null;
  const forbidden = Boolean(def.forbidden);
  const events = def.removed ? [removedEvent(def.removed === "reader"), ...HISTORY_LONG_EVENTS.slice(0, 2)]
    : forbidden ? [] : def.short ? HISTORY_LONG_EVENTS.slice(0, 4) : HISTORY_LONG_EVENTS;
  // Журнал длиннее страницы: «Более ранние» ведёт дальше (курсор старше всех показанных строк).
  const next = forbidden || def.short || def.removed ? null : { at: "2026-08-28T09:00:00.000Z", id: uuid("abababab", 18) };
  const pageHref = (cursors) => cursors ? `/profile?case=${CASE_ID}&tab=history&activity_before_at=${encodeURIComponent(cursors.activity?.at ?? "")}&activity_before_id=${cursors.activity?.id ?? ""}`
    : `/profile?case=${CASE_ID}&tab=history`;
  return {
    input: { notes: HISTORY_NOTES, notesMore: false, journal: forbidden ? { kind: "forbidden" } : { kind: "ready", events, next },
      cursors: { notes: null, activity: null }, pageHref },
    read: { notes: { rows: HISTORY_NOTES.map(({ id, ...rest }) => ({ caseNoteId: id, ...rest })), nextCursor: null },
      ...(forbidden ? {} : { activity: { page: { events, nextCursor: next }, cursor: null } }) },
  };
}

const CASE_DEFS = [
  { name: "docs-all", tab: "documents", baseline: "none" },
  { name: "docs-empty", tab: "documents", docs: [], baseline: "options" },
  { name: "docs-preview", tab: "documents", actor: PREVIEW, docs: fx.docChecklist(false) },
  { name: "money-same", tab: "money", agreement: fx.AGREEMENTS.same },
  { name: "money-kgs", tab: "money", agreement: fx.AGREEMENTS.same, rates: { USD: 87.5, EUR: 100 } },
  { name: "money-cross", tab: "money", agreement: fx.AGREEMENTS.cross, stop: true },
  { name: "money-empty", tab: "money", agreement: fx.AGREEMENTS.empty },
  { name: "route-four", tab: "route" },
  { name: "route-empty", tab: "route", applications: [] },
  { name: "anketa-full", tab: "anketa" },
  { name: "anketa-simple", tab: "anketa", simple: true },
  { name: "anketa-preview", tab: "anketa", actor: PREVIEW },
  { name: "history-long", tab: "history" },
  { name: "history-short", tab: "history", short: true, timeline: fx.TIMELINE.slice(0, 4) },
  { name: "history-forbidden", tab: "history", timeline: [], forbidden: true },
  { name: "history-removed", tab: "history", removed: "reader" },
  { name: "history-removed-nodocs", tab: "history", removed: "no-documents" },
];

function caseScenario(def) {
  const admin = fx.SCENARIOS.admin;
  const actor = def.actor ?? admin.actor;
  const patch = TABS[def.tab]({ ...def, profile: admin.profile, draft: admin.draft, actor });
  // Шапка карточки считается из тех же данных вкладки (числа документов и оплаты в сводке сходятся с вкладкой).
  const history = historyFor(def);
  fx.SCENARIOS[`tab-${def.name}`] = { ...admin, actor, profile: patch.profile ?? admin.profile, draft: patch.draft ?? admin.draft,
    ...(history ? { history: history.input, historyRead: history.read } : {}) };
  const { item, parts, hrefFor } = fx.buildParts(`tab-${def.name}`);
  const { caseNextParts } = src("components/staff/profile/next/CaseNext.tsx");
  const profile = item.profile;
  const draft = item.draft;
  const props = { profile, draft, sales: item.sales, actor, organizationId: ORG, requestIds: EMPTY_IDS,
    noteRequestId: uuid("12121212", 15), notes: item.notes ?? fx.NOTES, notesOlderHref: null, notesLatestHref: null, tab: def.tab, hrefFor };
  const routeTab = (nextUi) => def.tab === "route" ? { universityProgramsTab: h(src("components/staff/profile/UniversityProgramsTab.tsx").UniversityProgramsView, {
    actor, draft, routeHref: hrefFor("route"), partnerDetails: def.applications ? [] : fx.ROUTE.partner, preparations: { status: "ready", value: def.applications ? [] : fx.ROUTE.preparations },
    packets: fx.ROUTE.packets, nowIso: new Date(`${TODAY}T08:00:00.000Z`).toISOString(), nextUi }) } : {};
  return { name: def.name, def: { ...def, agreement: def.agreement ?? null }, actor, title: fx.NAME, back: ["/profile?view=mine", "Студенты"],
    search: `case=${CASE_ID}&tab=${def.tab}`, next: caseNextParts(parts.next, parts.actions), legacy: parts,
    nextProps: () => ({ ...props, ...routeTab(true), nextUi: true }), legacyProps: () => ({ ...props, ...routeTab(false) }) };
}

function leadScenario(name, built, tab, title) {
  const { leadNextParts } = src("components/staff/profile/next/LeadNext.tsx");
  const props = { profile: built.profile, draft: built.draft, sales: built.sales, actor: leads.ADMIN, organizationId: ORG,
    requestIds: built.requestIds, noteRequestId: uuid("13131313", 20), notes: built.notes, notesOlderHref: null, notesLatestHref: null, tab, hrefFor: built.hrefFor };
  return { name, def: { tab, lead: true, agreement: null }, actor: leads.ADMIN, title, back: ["/pipeline", "Воронка продаж"], search: `id=${LEAD_ID}&tab=${tab}`,
    next: leadNextParts(built.parts.next), legacy: built.parts, nextProps: () => ({ ...props, nextUi: true }), legacyProps: () => props };
}

function leadScenarios() {
  const gate = leads.leadBuild("early", {});
  gate.draft = { ...gate.draft };
  const anketa = leads.leadBuild("potential", {});
  anketa.profile = { ...anketa.profile, qualification: "Квалифицирован: 11 класс, IELTS 6.0, Малайзия, осень 2027." };
  // «История» лида: прежняя `HistoryNext` (журнал без заметок); у дела своя хронология (`CaseHistoryNext`).
  const history = leads.leadBuild("potential", {});
  history.profile = { ...history.profile, student: true, timeline: fx.TIMELINE, timelineForbidden: false,
    timelineOlderHref: `/profile?id=${LEAD_ID}&tab=history&activity_before_at=2026-08-28T09%3A00%3A00.000Z&activity_before_id=x`, timelineLatestHref: null };
  // Журнал дела виден только тому, кто само дело читает (п. 42 проверки 31.12): такой сотрудник открывает лид с `admissions`.
  history.draft = { ...history.draft, admissions: fx.SCENARIOS.admin.draft.admissions };
  return [leadScenario("lead-money-gate", gate, "money", gate.profile.person), leadScenario("lead-anketa", anketa, "anketa", anketa.profile.person),
    leadScenario("lead-history", history, "history", history.profile.person)];
}

const scenarios = () => [...CASE_DEFS.map(caseScenario), ...leadScenarios()];

// --- рендер -----------------------------------------------------------------------------------
const inContexts = (node, pathname, search) => leads.withContexts(node, pathname, search);

function body(scenario, legacy = false) {
  current = scenario.def;
  const { Profile } = src("components/staff/profile/Profile.tsx");
  const { ProfileNextShell } = src("components/staff/profile/next/ProfileNextShell.tsx");
  const { PartShell } = src("components/staff/PartShell.tsx");
  const { Icon } = src("components/icons.tsx");
  const back = h("a", { href: scenario.back[0], className: "inline-flex min-h-11 items-center gap-1.5 t-label text-fg-2 hover:text-fg hover:underline hover:underline-offset-4" },
    h(Icon, { name: "arrow-left", size: 16 }), scenario.back[1]);
  if (legacy) {
    const profile = h(Profile, { ...scenario.legacyProps(), caseHeader: scenario.legacy.header, caseOverview: scenario.legacy.overview });
    return h(PartShell, { title: scenario.title, count: null, dense: true, back, action: scenario.legacy.actions }, h("div", { className: "space-y-6" }, profile));
  }
  const profile = h(Profile, { ...scenario.nextProps(), caseHeader: scenario.next.header, caseOverview: scenario.next.overview, caseHistory: scenario.next.history ?? undefined });
  return h(ProfileNextShell, { title: scenario.title, actions: scenario.next.actions, back }, h("div", { className: "space-y-4" }, profile));
}

function closedScenario() {
  const { ProfileNextShell } = src("components/staff/profile/next/ProfileNextShell.tsx");
  const { Icon } = src("components/icons.tsx");
  const { ClosedLeadNext } = optional("components/staff/profile/next/tabs/ClosedLeadNext.tsx") ?? {};
  const back = h("a", { href: "/pipeline", className: "inline-flex min-h-11 items-center gap-1.5 t-label text-fg-2" }, h(Icon, { name: "arrow-left", size: 16 }), "Воронка продаж");
  const row = fx.CLOSED_LEAD;
  return { name: "lead-closed", actor: leads.ADMIN, title: row.name, search: `id=${LEAD_ID}`, def: { tab: "closed", agreement: null }, closed: row,
    html: () => h(ProfileNextShell, { title: row.name, back }, h("div", { className: "space-y-4" }, h(ClosedLeadNext, { row, readOnly: false }))) };
}

function worldPage(scenario, legacy = false) {
  const { AppShell } = src("components/staff/AppShell.tsx");
  const node = scenario.html ? scenario.html() : body(scenario, legacy);
  if (legacy) return h("div", { className: "v3-world", "data-surface": "staff" }, h(AppShell, { actor: scenario.actor, initialNotifications: null }, node));
  return h("div", { className: "v3-world", "data-surface": "staff", "data-ui": "next" }, h(AppShell, { actor: scenario.actor, initialNotifications: null }, node));
}

const all = () => [...scenarios(), closedScenario()];

if (process.argv.includes("--json-legacy")) {
  // Только прежний вид тех же сценариев (без `nextUi`): байт в байт сравнивается с базовым коммитом.
  process.stdout.write(JSON.stringify(all().filter((scenario) => !scenario.html).map((scenario) => ({ name: scenario.name,
    html: renderToStaticMarkup(inContexts(body(scenario, true), "/profile", scenario.search)) }))));
} else if (process.argv.includes("--page-json")) {
  const extra = process.argv.indexOf("--page-params");
  const extraParams = extra === -1 ? {} : JSON.parse(process.argv[extra + 1]);
  // Лиды на раннем и на позднем этапе: этапы формы «Что дальше» собирает сама страница.
  const leadPages = ["early", "potential"].map((name) => ({ name: `lead-step-${name}`, def: { tab: "overview", agreement: null }, lead: leads.leadBuild(name, {}) }));
  require("./card-tabs-page.cjs").pageHtml({ fx, leads, scenarios: [...all(), ...leadPages], prepare: (scenario) => { current = scenario.def; }, extraParams })
    .then((pages) => process.stdout.write(JSON.stringify(pages)))
    .catch((error) => { console.error(error); process.exit(1); });
} else if (process.argv.includes("--json")) {
  process.stdout.write(JSON.stringify(all().map((scenario) => {
    const pathname = "/profile";
    const render = (legacy) => {
      try {
        if (legacy && scenario.html) return null; // у закрытого лида прежнего вида больше нет
        return renderToStaticMarkup(inContexts(scenario.html ? scenario.html() : body(scenario, legacy), pathname, scenario.search));
      } catch (error) {
        throw new Error(`${scenario.name} (${legacy ? "прежний" : "новый"} вид): ${error.message}`, { cause: error });
      }
    };
    return { name: scenario.name, html: render(false), legacy: render(true) };
  })));
} else if (process.argv.includes("--screenshots")) {
  require("./card-tabs-next-checks.cjs").run({ all, worldPage, inContexts, fx, leads, src, renderToStaticMarkup, lazySettled, argv: process.argv, join, resolve, mkdirSync, writeFileSync, pathToFileURL })
    .catch((error) => { console.error(error); process.exit(1); });
} else {
  console.error("usage: card-tabs-next-static-render.cjs --json | --screenshots [outDir]");
  process.exit(2);
}
