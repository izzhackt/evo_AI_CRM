"use strict";

/* eslint-disable @typescript-eslint/no-require-imports */

/**
 * «Новый вид»: карточка лида (`/profile?id=…`) и дела студента (`/profile?case=…`) — НАСТОЯЩАЯ сборка
 * страницы (`caseWorkParts`/`leadWorkParts` → `caseNextParts`/`leadNextParts`, `ProfileNextShell`, `Profile` с
 * `nextUi`, `AppShell` с включённым переключателем) на СИНТЕТИЧЕСКИХ данных тех же сценариев, что у прежнего вида
 * (`case-static-render.cjs`, `numbers-static-render.cjs`): имена и числа выдуманы для проверки вёрстки. Живой
 * Supabase и права не проверяются; чтений у страницы здесь нет.
 *
 *   node tests/e2e/card-next-static-render.cjs --json
 *     → stdout: JSON [{ name, html }] — разметка рамки страницы и профиля без оболочки
 *       (для tests/ui-next-card.test.mjs, tests/cabinet-card.test.mjs, tests/lead-cabinet.test.mjs). Кроме дел и лидов (`case-*`,
 *       `lead-*`, в том числе `lead-chat` — с перепиской): `leadcab-*` — Lead 360 с «Кабинетом студента» в каждом состоянии (регистрация, дело, просмотр роли),
 *       `leadcab-old-*` — прежний обзор лида (`Profile` без частей лида), `settings-student-accounts` — «Настройки → Кабинеты студентов».
 *   node tests/e2e/card-next-static-render.cjs --screenshots [outDir]
 *     → снимки Playwright Chromium 1440×900, 1280×800 и 390×844 (во весь рост) и проверки (JSON-строки, при
 *       нарушении код 1): нет горизонтальной прокрутки, один `h1` с именем, нажимаемые кнопки ≥ 44 px (поля лида мышью —
 *       строки 32 px, не меньше 24), axe без нарушений на странице; у лида в две колонки страница не прокручивается и
 *       поле ответа стоит у низа окна; в клиентской сборке переписки лида есть «Помочь с ответом». У лидов `leadcab-*` журнал раскрывает группу
 *       «Кабинет студента» до снимка и проверяет, что в ней ничего не выходит за край, а ссылки и кнопки — от 44 px.
 *       `--only=имя,имя` — только эти сценарии. По умолчанию outDir — .impeccable/review (не коммитится).
 *   node tests/e2e/card-next-static-render.cjs --browser-checks
 *     → только две последние проверки (для tests/ui-next-card.test.mjs): stdout `{ results: [{ check, ok, detail }] }`,
 *       без Chromium — `{ skip }` (в CI, `EVO_REQUIRE_BROWSER=1`, — ошибка).
 */

const { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const { pathToFileURL } = require("node:url");
// Переписка лида грузится `next/dynamic` — версией App Router; подключать раньше модулей страницы.
require("./next-dynamic-alias.cjs");
const { lazySettled } = require("./lazy-settled.cjs");
const { renderSettled } = require("./render-settled.cjs");
const { buildBundle, WRAP } = require("./card-tabs-client.cjs");

// Модули-сценарии ставят require-hook для .ts/.tsx и подмену `@/`; они же отдают синтетику дела и лида.
const cases = require("./case-static-render.cjs");
const leads = require("./numbers-static-render.cjs");
const { createElement, Fragment } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

const fx = require("./card-tabs-fixtures.cjs");

const ROOT = cases.ROOT;
const { ORG, uuid } = cases;
const src = (path) => require(join(ROOT, "src", path));

// «Анкета» - раздел «Обзора» дела (06.11.2026): её «Интересует» читает async-компонент, а статический рендер ждать не умеет -
// подставляем его результат (так же делает tests/e2e/card-tabs-next-static-render.cjs).
{
  const otherFacts = src("components/staff/profile/next/tabs/AnketaOtherFacts.tsx");
  otherFacts.AnketaOtherFactsLoader = (props) => createElement(otherFacts.AnketaOtherFacts, { ...props, interest: { status: "value", direction: "Малайзия" } });
}

const CASE_SCENARIOS = ["admin", "curator-accept", "needs-curator", "closed-outcome", "assign-only", "direct-case", "unread", "fresh", "agent-empty", "agent-suggestion", "agent-step-set",
  // «Кабинет студента» (03.12.2026): пять состояний карточки, запасное («дата входа не прочитана») и отказ базы.
  "curator-cabinet", "curator-cabinet-open", "cabinet-never", "cabinet-signed-in", "cabinet-closed", "cabinet-closed-none", "cabinet-refused", "cabinet-pending",
  "cabinet-blocked", "cabinet-preview"];
// Лид с длинной лентой: записей больше высоты колонки, прокручивается сама колонка.
const NOTE_TEXTS = ["Созвонились: семья выбирает между двумя странами.", "Отправили список программ на почту.", "Родители просят перезвонить после работы.",
  "Уточнили бюджет: до 8 000 USD в год.", "Назначили консультацию на среду.", "Пришла заявка с сайта, перезвонить вечером."];
// Запись 1 — самая новая (24.09), запись 18 — самая ранняя (07.09).
leads.E4_LEADS["many"] = { ...leads.E4_LEADS.potential,
  notes: Array.from({ length: 18 }, (_, index) => ({ body: `${NOTE_TEXTS[index % NOTE_TEXTS.length]} (запись ${index + 1})`, authorDisplayName: "Санжар Эскизов",
    createdAt: `2026-09-${String(24 - index).padStart(2, "0")}T09:40:00.000Z` })) };
// Новый чат, который ещё никто не взял: первый этап без ответственного.
leads.E4_LEADS["unsorted"] = { ...leads.E4_LEADS.early, strip: { ...leads.E4_LEADS.early.strip, stage: "new" }, stageKey: "new",
  ownerless: true, next: null, due: null, notes: [] };
const LEAD_SCENARIOS = [["unsorted", {}], ["early", {}], ["potential", {}], ["handed", {}], ["many", {}], ["early", { calls: { status: "unavailable" } }], ["early", { next: null, due: null }],
  ["early", { dial: { status: "ready", mapped: true } }]];
const leadKey = ([name, extra]) => `lead-${name}${extra.calls ? "-calls-unavailable" : extra.next === null ? "-no-step" : extra.dial ? "-dial" : ""}`;

// «Кабинет студента» у лида (срез 3, 04.12.2026): регистрация студента по личной ссылке и дело, в котором живёт кабинет. Имена
// не начинаются с `lead-`: счёт лидов в tests/ui-next-card.test.mjs остаётся прежним. Разбирает их tests/lead-cabinet.test.mjs.
const registration = (status, fields = {}) => ({
  id: uuid("11111111", 3), status, revision: 1, email: "student@example.invalid", questionnaire: fx.STUDENT_APPLICATION.questionnaire,
  submittedAt: "2026-09-22T04:00:00.000Z", decidedAt: status === "pending" ? null : "2026-09-23T04:00:00.000Z", decisionReason: null,
  studentCaseId: null, admissionsDirection: null, canonicalLeadId: leads.LEAD_ID, ...fields,
});
const LEAD_CASE = { studentCaseId: cases.CASE_ID, state: "active" };
/** Просмотр роли у администратора: читает, не пишет; «Открыть дело» — только роли, которая открывает дела (поступление). */
const preview = (presentationRole) => ({ ...leads.ADMIN, presentationRole });
/** Продавец: решает регистрации, но без `case.read.full` и `profile.read.full` дел не открывает. */
const SALES_STAFF = { ...leads.ADMIN, systemRole: "staff", assignments: [{ label: "Сотрудник продаж", scope: { kind: "own" } }],
  permissionKeys: ["lead.read", "lead.sales.workflow.manage"] };
const LEAD_CABINET_SCENARIOS = [
  ["leadcab-none", {}],
  ["leadcab-pending", { application: registration("pending") }],
  // Студент с делом прислал ещё и регистрацию: ждущая регистрация главнее дела, «Открыть дело» не показывается.
  ["leadcab-pending-case", { application: registration("pending"), leadCase: LEAD_CASE }],
  ["leadcab-rejected", { application: registration("rejected", { decisionReason: "Нет паспорта и аттестата. Пришлите сканы и подайте регистрацию ещё раз." }) }],
  ["leadcab-approved", { application: registration("approved", { studentCaseId: cases.CASE_ID }) }],
  ["leadcab-case", { leadCase: LEAD_CASE }],
  ["leadcab-case-closed", { leadCase: { ...LEAD_CASE, state: "closed" } }],
  // Дело, которое ждёт продажи (там раньше стояла форма письма-приглашения): блок говорит то же, что у активного дела.
  ["leadcab-case-pending", { leadCase: { ...LEAD_CASE, state: "pending" } }],
  // Просмотр роли лида без регистрации: «Денег» и «Анкеты» нет, вкладка одна («Обзор») — ряда вкладок нет по замыслу.
  ["leadcab-preview-none", { actor: preview("sales"), oneTab: true }],
  ["leadcab-preview-pending", { actor: preview("admissions"), application: registration("pending") }],
  ["leadcab-preview-case", { actor: preview("admissions"), leadCase: LEAD_CASE, oneTab: true }],
  ["leadcab-preview-sales-case", { actor: preview("sales"), leadCase: LEAD_CASE, oneTab: true }],
  ["leadcab-sales-approved", { actor: SALES_STAFF, application: registration("approved", { studentCaseId: cases.CASE_ID }) }],
];
// Прежний обзор лида (`Profile` без `caseOverview`): его видит тот, у кого страница не собирает части лида (нет чтения продаж).
// Только разметка: сводки «Нового вида» у него нет, поэтому в браузерный прогон он не входит. `sales: false` — продаж не прочитано.
const LEAD_CABINET_OLD = [
  ["leadcab-old-none", {}], ["leadcab-old-pending", { application: registration("pending") }],
  ["leadcab-old-approved", { application: registration("approved", { studentCaseId: cases.CASE_ID }) }],
  ["leadcab-old-sales-approved", { actor: SALES_STAFF, application: registration("approved", { studentCaseId: cases.CASE_ID }) }],
  ["leadcab-old-readonly", { application: registration("pending"), sales: false }], ["leadcab-old-hidden", { sales: false }],
];

// Переписка лида колонкой справа (`lead-chat`): настоящий `LeadChatColumn` с выдуманными сообщениями
// (`chats-next-fixtures`) и настоящие «Заявки с сайта» с подменённым чтением. Чат ленивый, заявки асинхронны: сценарий
// строится и рисуется после остальных.
const CHAT_KEY = "lead-chat";
const CHAT_CONVERSATION = uuid("67676767", 1);
function chatData() {
  const { waView } = require("./chats-next-fixtures.cjs");
  const { chat } = waView({ chat: { replyAccess: "allowed", noteComposer: { leadId: leads.LEAD_ID, requestId: uuid("15151515", 2) } } }).selected;
  return { data: { chat, attachmentContext: null }, storageScope: "synthetic:lead-card", conversationId: CHAT_CONVERSATION, person: "Алина Переданная" };
}
async function websiteSubmissions() {
  src("lib/v3/website-lead-source.ts").readWebsiteLeadSubmissions = async () => [{ requestId: uuid("15151515", 1), createdAt: "2026-09-04T09:00:00.000Z",
    name: "Алина Переданная", phone: "+996 000 000 002", age: 18, city: "Куала-Лумпур", country: "Malaysia", university: null }];
  const { WebsiteLeadSubmissions } = src("components/staff/profile/WebsiteLeadSubmissions.tsx");
  return WebsiteLeadSubmissions({ actor: leads.ADMIN, leadId: leads.LEAD_ID, scrollList: true });
}
async function chatScenarios() {
  if (only !== null && !only.includes(CHAT_KEY)) return [];
  const { LeadChatColumn } = src("components/staff/profile/LeadChatColumn.tsx");
  const extras = await websiteSubmissions();
  const chat = (_fallback, task) => createElement(LeadChatColumn, { ...chatData(), extras, task, assistant: { featureOn: true } });
  return [{ ...leadScenario(["potential", { chat }], CHAT_KEY), lazy: true }];
}
/** Разметка сценария: с ленивым чатом — пока не устоится. */
const markupOf = async (scenario, node) => scenario.lazy ? renderSettled(node) : renderToStaticMarkup(node);

const EMPTY_IDS = Object.fromEntries(["contract", "firstPayment", "override", "handoff", "platformAccess", "saleConditions", "wishesCard", "educationCard", "conditionsCard"].map((key) => [key, ""]));

/** Рамка страницы и профиль — как в `page.tsx` для карточки в «Новом виде». */
function pageBody({ title, backHref, backLabel, next, profile, draft, sales, actor, notes, hrefFor, requestIds = EMPTY_IDS }) {
  const { Profile } = src("components/staff/profile/Profile.tsx");
  const { ProfileNextShell } = src("components/staff/profile/next/ProfileNextShell.tsx");
  const { Icon } = src("components/icons.tsx");
  const back = createElement("a", { href: backHref, className: "inline-flex min-h-11 items-center gap-1.5 t-label text-fg-2 hover:text-fg hover:underline hover:underline-offset-4" },
    createElement(Icon, { name: "arrow-left", size: 16 }), backLabel);
  const profileElement = createElement(Profile, {
    profile, draft, sales, actor, organizationId: ORG, requestIds,
    noteRequestId: uuid("12121212", 15), notes, notesOlderHref: null, notesLatestHref: null, tab: "overview", hrefFor,
    caseHeader: next.header, caseOverview: next.overview, caseOverviewWith: next.overviewWith, nextUi: true,
  });
  return createElement(ProfileNextShell, { title, actions: next.actions, back }, createElement("div", { className: "space-y-4" }, profileElement));
}

/** Тот же профиль в прежнем виде (`PartShell` + `Profile` без `nextUi`) — снимок «до» рядом со снимком «после». */
function legacyBody({ title, backHref, backLabel, parts, profile, draft, sales, actor, notes, hrefFor, requestIds = EMPTY_IDS }) {
  const { Profile } = src("components/staff/profile/Profile.tsx");
  const { PartShell } = src("components/staff/PartShell.tsx");
  const { Icon } = src("components/icons.tsx");
  const back = createElement("a", { href: backHref, className: "inline-flex min-h-11 items-center gap-1.5 t-label text-fg-2 hover:text-fg hover:underline hover:underline-offset-4" },
    createElement(Icon, { name: "arrow-left", size: 16 }), backLabel);
  const profileElement = createElement(Profile, {
    profile, draft, sales, actor, organizationId: ORG, requestIds,
    noteRequestId: uuid("12121212", 15), notes, notesOlderHref: null, notesLatestHref: null, tab: "overview", hrefFor,
    caseHeader: parts.header, caseOverview: parts.overview,
  });
  return createElement(PartShell, { title, count: null, dense: true, back, action: parts.actions }, createElement("div", { className: "space-y-6" }, profileElement));
}

function caseScenario(name) {
  const { item, parts, hrefFor } = cases.buildParts(name);
  const { caseNextParts } = src("components/staff/profile/next/CaseNext.tsx");
  const next = caseNextParts(parts.next, parts.actions);
  // Сценарии прежнего вида несут анкету с пустым `questionnaire` и краткие поля; «Анкета» в «Обзоре» читает их целиком, поэтому здесь - полные (синтетические).
  // Поля анкеты («direct-case») - тоже полные из стенда вкладок: у прежнего вида хватало краткой выжимки.
  const draft = {
    ...item.draft,
    studentApplication: item.draft.studentApplication
      ? { ...item.draft.studentApplication, questionnaire: fx.STUDENT_APPLICATION.questionnaire } : item.draft.studentApplication,
    profileFields: item.draft.profileFields ? fx.profileFields() : item.draft.profileFields,
  };
  return { name: `case-${name}`, actor: item.actor, pathname: "/profile", search: `case=${cases.CASE_ID}&tab=overview`, title: cases.NAME,
    body: pageBody({ title: cases.NAME, backHref: cases.RETURN_TO, backLabel: "Студенты", next, profile: item.profile, draft,
      sales: item.sales, actor: item.actor, notes: item.notes ?? cases.NOTES, hrefFor }),
    before: () => legacyBody({ title: cases.NAME, backHref: cases.RETURN_TO, backLabel: "Студенты", parts, profile: item.profile, draft: item.draft,
      sales: item.sales, actor: item.actor, notes: item.notes ?? cases.NOTES, hrefFor }) };
}

// «Портал студента» открывается боковой панелью из «⋯», статический рендер её не открывает: содержимое панели показывается отдельным
// блоком (`portal` в JSON; на снимках `leadcab-*` — под страницей).
const PORTAL_PANEL = "lead-portal-panel";

function leadScenario([name, extra], key = leadKey([name, extra])) {
  const built = leads.leadBuild(name, extra);
  const { leadNextParts } = src("components/staff/profile/next/LeadNext.tsx");
  const next = leadNextParts(built.parts.next);
  return { name: key, actor: built.actor, pathname: "/profile", search: `id=${leads.LEAD_ID}&tab=overview`, title: built.profile.person,
    portal: createElement("section", { id: PORTAL_PANEL, "aria-label": "Портал студента, панель", className: "max-w-sm px-5 py-4" }, built.parts.next.portal.content),
    panel: key.startsWith("leadcab-"),
    // Лид без дела: «Деньги» переехали в панель «Подтвердить оплату», остаётся «Обзор» (и «Анкета» при регистрации).
    oneTab: extra.oneTab === true || (!built.profile.student && !extra.application),
    body: pageBody({ title: built.profile.person, backHref: "/pipeline", backLabel: "Воронка продаж", next, profile: built.profile, draft: built.draft,
      sales: built.sales, actor: built.actor, notes: built.notes, hrefFor: built.hrefFor, requestIds: built.requestIds }),
    before: () => legacyBody({ title: built.profile.person, backHref: "/pipeline", backLabel: "Воронка продаж", parts: built.parts, profile: built.profile, draft: built.draft,
      sales: built.sales, actor: built.actor, notes: built.notes, hrefFor: built.hrefFor, requestIds: built.requestIds }) };
}

/** Прежний обзор лида: `Profile` на вкладке «Обзор» без собранных частей лида (см. `LEAD_CABINET_OLD`). */
function oldLeadOverview([key, extra]) {
  const built = leads.leadBuild("early", extra);
  const { Profile } = src("components/staff/profile/Profile.tsx");
  const element = createElement(Profile, {
    profile: built.profile, draft: built.draft, sales: extra.sales === false ? null : built.sales, actor: built.actor, organizationId: ORG,
    requestIds: built.requestIds, noteRequestId: uuid("12121212", 15), notes: built.notes, notesOlderHref: null, notesLatestHref: null,
    tab: "overview", hrefFor: built.hrefFor,
  });
  const html = renderToStaticMarkup(inContexts(element, "/profile", `id=${leads.LEAD_ID}&tab=overview`));
  // Замеры идут по карточке «Кабинет студента»; у лида без продаж, регистрации и дела её нет — замерять нечего (остальной прежний обзор — не этого среза).
  return { name: key, root: "#lead-cabinet", heading: "", measure: html.includes(' id="lead-cabinet"'), html };
}

/** «Настройки → Кабинеты студентов» (срез 3): настоящий клиентский компонент в первом ответе сервера, до нажатий. */
function settingsStudentAccounts() {
  const { StudentAccountsNext } = src("components/staff/settings-next/StudentAccountsNext.tsx");
  const element = createElement(StudentAccountsNext, { requestId: uuid("12121212", 21), portalOrigin: "https://portal.example.invalid" });
  // В настоящей странице раздел открывает скрытый `h2` с его названием (`SettingsSection`): заголовки карточек раздела — третьего уровня.
  return { name: "settings-student-accounts", root: "[data-testid=v3-settings-student-accounts]", measure: true, heading: '<h2 class="sr-only">Портал студента</h2>',
    html: renderToStaticMarkup(inContexts(element, "/settings", "section=students")) };
}
/** Не страницы «Нового вида», а их куски без оболочки: прежний обзор лида и раздел «Настроек» (в JSON и в браузерном журнале). */
const looseSurfaces = () => [...LEAD_CABINET_OLD.map(oldLeadOverview), settingsStudentAccounts()];

const BEFORE = ["case-admin", "case-curator-accept", "lead-potential", "lead-many"];
// `--only=case-admin,case-cabinet-never` — снимки только этих сценариев (по умолчанию все).
const onlyArg = process.argv.find((arg) => arg.startsWith("--only="));
const only = onlyArg ? onlyArg.slice("--only=".length).split(",") : null;
const scenarios = () => [...CASE_SCENARIOS.map(caseScenario), ...LEAD_SCENARIOS.map((entry) => leadScenario(entry)),
  ...LEAD_CABINET_SCENARIOS.map(([key, extra]) => leadScenario(["early", extra], key))]
  .filter((scenario) => only === null || only.includes(scenario.name));
const inContexts = (node, pathname, search) => leads.withContexts(node, pathname, search);

function worldPage(scenario, before = false) {
  const { AppShell } = src("components/staff/AppShell.tsx");
  // «До»: тот же корень без `data-ui` и без переключателя — как у сотрудника и у администратора с выключенным видом.
  if (before) return createElement("div", { className: "v3-world", "data-surface": "staff" },
    createElement(AppShell, { actor: scenario.actor, initialNotifications: null }, scenario.before()));
  return createElement("div", { className: "v3-world", "data-surface": "staff", "data-ui": "next" },
    createElement(AppShell, { actor: scenario.actor, initialNotifications: null },
      scenario.panel ? createElement(Fragment, null, scenario.body, scenario.portal) : scenario.body));
}

// --- проверки в Chromium: высота до низа окна и переписка лида после загрузки ---------------------------
/** Две колонки: ширина области содержимого от 56rem (`@4xl`). */
const FILL_VIEWPORTS = { d1440: { width: 1440, height: 900 }, d1280: { width: 1280, height: 800 } };

/**
 * Лид в две колонки: страница не прокручивается, поле ответа (без переписки — поле заметки) у низа окна, левая колонка
 * прокручивается сама до последнего поля и не обрезает рамку фокуса, у записей без переписки виден новый конец.
 */
async function fillReport(page, label, report) {
  const size = await page.evaluate(() => {
    const rect = (element) => element.getBoundingClientRect();
    const column = document.querySelector("[data-testid=v3-lead-feed]");
    const composer = column.querySelector("[data-testid=v3-inbox-composer], [data-testid=v3-lead-composer]");
    const side = document.querySelector("[aria-label='Контакт и поля лида']");
    const stream = column.querySelector("[role=region], [role=log]");
    const newest = column.querySelector("[data-testid=v3-lead-feed-items] > li:last-child");
    const area = rect(side);
    const controls = [...side.querySelectorAll("a[href], button, input:not([type=hidden]), select, textarea, summary")].filter((element) => element.checkVisibility());
    const clippedRings = controls.filter((element) => rect(element).left < area.left + 4 || rect(element).right > area.right - 4)
      .map((element) => element.textContent.trim().slice(0, 20) || element.tagName);
    // Последнее поле достижимо прокруткой самой колонки.
    side.scrollTop = side.scrollHeight;
    const last = rect(controls.at(-1));
    const lastReachable = last.top >= area.top - 1 && last.bottom <= area.bottom + 1;
    side.scrollTop = 0;
    return {
      pageScroll: document.documentElement.scrollHeight - window.innerHeight,
      composerGap: composer ? Math.round(window.innerHeight - rect(composer).bottom) : null,
      sideGap: Math.round(window.innerHeight - area.bottom),
      sideScrolls: side.scrollHeight > side.clientHeight + 1,
      lastReachable,
      clippedRings,
      streamScrolls: stream ? stream.scrollHeight > stream.clientHeight + 1 : null,
      newestVisible: newest === null ? null : rect(newest).bottom <= rect(stream).bottom + 1 && rect(newest).top >= rect(stream).top - 1,
    };
  });
  // Поле заметки стоит в белой полосе с отступом 12 px снизу.
  report(`${label}: page does not scroll, the composer is at the window bottom`,
    size.pageScroll <= 0 && size.composerGap !== null && size.composerGap >= -1 && size.composerGap <= 16, size);
  report(`${label}: the left column stays inside the window, scrolls to its last field, focus rings are not clipped`,
    size.sideGap >= -1 && size.lastReachable && size.clippedRings.length === 0, size);
  if (size.newestVisible !== null) report(`${label}: the newest entry is in view without scrolling`, size.newestVisible, size);
}

/** Переписка лида после загрузки в браузере: «Помочь с ответом» (кнопка появляется только там), «Заметка» и «Задача». */
async function assistantReport(browser, dir, css, report) {
  const entry = `${WRAP}
const { LeadChatColumn } = require("@/components/staff/profile/LeadChatColumn");
mount(h(LeadChatColumn, { ...window.__CHAT, extras: null, task: h("button", { type: "button" }, "Задача"), assistant: { featureOn: true } }));
`;
  await buildBundle(entry, join(dir, "card-next-chat.js"), ROOT, join);
  const path = join(dir, "card-next-chat.html");
  const styles = [css, readFileSync(join(ROOT, "src/app/(staff)/ai-agent.css"), "utf8")].join("\n");
  writeFileSync(path, `<!DOCTYPE html><html lang="ru" data-theme="light" class="h-full antialiased"><head><meta charset="utf-8" /><title>Переписка лида (синтетические данные)</title><style>${styles}</style></head><body class="min-h-full"><div id="root"></div><script>window.__CHAT = ${JSON.stringify(chatData()).replaceAll("<", "\\u003c")};</script><script src="card-next-chat.js"></script></body></html>`);
  const context = await browser.newContext({ viewport: FILL_VIEWPORTS.d1440, reducedMotion: "reduce" });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(pathToFileURL(path).href, { waitUntil: "load" });
  await page.waitForSelector("html[data-ready=true]", { state: "attached", timeout: 15_000 });
  const composer = page.getByTestId("v3-inbox-composer");
  const trigger = composer.getByRole("button", { name: "Помочь с ответом — открыть помощника" });
  const appeared = await trigger.waitFor({ timeout: 15_000 }).then(() => true, () => false);
  const found = { trigger: appeared, note: await composer.getByRole("button", { name: "Заметка" }).count(), task: await composer.getByRole("button", { name: "Задача" }).count() };
  report("lead-chat: the loaded chat offers «Помочь с ответом», «Заметка» and «Задача» in the reply row", found.trigger && found.note === 1 && found.task === 1, found);
  report("lead-chat: no browser errors", errors.length === 0, errors);
  await context.close();
}

/** Только проверки выше, без снимков: `{ results }` или `{ skip }`, если Chromium не запустился (в CI — ошибка). */
async function browserChecks() {
  const { chromium } = require("playwright");
  let browser;
  try { browser = await chromium.launch(); } catch (error) {
    if (process.env.EVO_REQUIRE_BROWSER === "1") throw error;
    process.stdout.write(JSON.stringify({ skip: String(error.message).split("\n")[0] }));
    return;
  }
  const dir = mkdtempSync(join(tmpdir(), "card-next-"));
  const results = [];
  const report = (check, ok, detail) => results.push({ check, ok, detail });
  try {
    const css = await cases.compileCss();
    // `lead-handed` — самая высокая карточка контакта («Передача» из нескольких строк), `lead-many` — длинные записи.
    const picked = [...scenarios().filter((scenario) => ["lead-early", "lead-many", "lead-handed", "lead-early-calls-unavailable"].includes(scenario.name)), ...(await chatScenarios())];
    for (const scenario of picked) {
      const htmlPath = join(dir, `${scenario.name}.html`);
      cases.writeHtml(htmlPath, scenario.name, css, await markupOf(scenario, inContexts(worldPage(scenario), scenario.pathname, scenario.search)));
      for (const [key, viewport] of Object.entries(FILL_VIEWPORTS)) {
        const context = await browser.newContext({ viewport, reducedMotion: "reduce" });
        const page = await context.newPage();
        await page.goto(pathToFileURL(htmlPath).href, { waitUntil: "load" });
        await cases.settle(page);
        await fillReport(page, `${scenario.name} @${key}`, report);
        await context.close();
      }
    }
    await assistantReport(browser, dir, css, report);
  } finally {
    await browser.close();
    rmSync(dir, { recursive: true, force: true });
  }
  process.stdout.write(JSON.stringify({ results }));
}

const VIEWPORTS = {
  d1440: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
  d1280: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 },
  m390: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true },
};

async function screenshots() {
  const outIndex = process.argv.indexOf("--screenshots") + 1;
  const outDir = resolve(process.argv[outIndex] && !process.argv[outIndex].startsWith("--") ? process.argv[outIndex] : join(ROOT, ".impeccable/review"));
  mkdirSync(outDir, { recursive: true });
  const css = await cases.compileCss();
  const { chromium } = require("playwright");
  const AxeBuilder = require("@axe-core/playwright").default;
  const browser = await chromium.launch();
  let failed = false;
  const report = (check, ok, detail) => {
    if (!ok) failed = true;
    console.log(JSON.stringify({ check, ok, detail }));
  };

  try {
    for (const scenario of [...scenarios(), ...(await chatScenarios())]) {
      const htmlPath = join(outDir, `card-next-${scenario.name}.html`);
      cases.writeHtml(htmlPath, scenario.name, css, await markupOf(scenario, inContexts(worldPage(scenario), scenario.pathname, scenario.search)));
      for (const [key, options] of Object.entries(VIEWPORTS)) {
        const context = await browser.newContext({ ...options, reducedMotion: "reduce" });
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));
        await page.goto(pathToFileURL(htmlPath).href, { waitUntil: "load" });
        await cases.settle(page);
        const label = `${scenario.name} @${key}`;
        // До `STATIC_NAV`: он меняет высоту бокового меню. У `leadcab-*` под страницей стоит ещё панель портала.
        if (scenario.name.startsWith("lead") && !scenario.panel && key in FILL_VIEWPORTS) await fillReport(page, label, report);
        await page.addStyleTag({ content: cases.STATIC_NAV });
        await page.screenshot({ path: join(outDir, `card-next-${scenario.name}-${key}.png`), fullPage: true });
        report(`${label}: no browser errors`, errors.length === 0, errors);
        // В режиме телефона Chrome расширяет окно под содержимое: ширина считается от номинальной, а не от `clientWidth`.
        await page.evaluate((width) => { window.__nominalWidth = width; }, options.viewport.width);
        const metrics = await page.evaluate(() => {
          const visible = (element) => { const box = element.getBoundingClientRect(); return box.width > 0 && box.height > 0 && getComputedStyle(element).visibility !== "hidden" && element.checkVisibility(); };
          const main = document.querySelector("main");
          const coarse = window.matchMedia("(pointer: coarse)").matches;
          return {
            overflow: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.__nominalWidth,
            h1: [...document.querySelectorAll("h1")].map((element) => element.textContent.trim()),
            // Кнопки и раскрытия виджетов — 44 px; значок «?» и ссылки в строках ленты (24 px, WCAG 2.5.8) — исключения.
            // Поля лида мышью — строки 32 px (не меньше 24), на сенсорном экране тоже 44.
            small: [...main.querySelectorAll("button, summary, input:not([type=hidden]):not([type=checkbox]), select")]
              // Радио внутри подписи в 44 px: целью служит вся подпись (форма решения «Одобрить»/«Отклонить»).
              .filter((element) => visible(element) && !element.matches("[aria-label^=Пояснение]")
                && !(element.matches("input[type=radio]") && (element.closest("label")?.getBoundingClientRect().height ?? 0) >= 44))
              .map((element) => ({ text: (element.textContent || element.getAttribute("aria-label") || element.tagName).trim().slice(0, 30), h: Math.round(element.getBoundingClientRect().height),
                min: !coarse && element.closest("[data-testid=v3-lead-fields]") ? 24 : 44 }))
              .filter((box) => box.h < box.min),
            cards: document.querySelectorAll("[data-slot=card]").length,
            nestedCards: [...document.querySelectorAll("[data-slot=card] [data-slot=card]")].length,
            tabs: [...document.querySelectorAll('nav[aria-label="Разделы профиля"] a')].map((element) => element.textContent.trim()),
            summary: Boolean(document.querySelector("[data-testid=v3-case-summary], [data-testid=v3-lead-summary]")),
            // Ряд вкладок профиля принимает фокус сам: на него возвращается фокус после ответа на передачу.
            tabNav: (() => {
              const nav = document.querySelector('nav[aria-label="Разделы профиля"]');
              if (!nav) return null;
              nav.focus();
              return { tabIndex: nav.getAttribute("tabindex"), strip: nav.hasAttribute("data-tab-strip"), takesFocus: document.activeElement === nav };
            })(),
            // «Передача» в боковой карточке: полоса в одну колонку, ячейки не налезают друг на друга и не выходят за себя.
            handoff: (() => {
              const strip = document.querySelector("[data-testid=v3-lead-handoff] [data-testid=v3-handoff-strip]");
              if (!strip) return null;
              const items = [...strip.querySelectorAll("[data-handoff-item]")];
              const boxes = items.map((element) => element.getBoundingClientRect());
              const overlap = boxes.some((a, index) => boxes.slice(index + 1).some((b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1));
              return { columns: getComputedStyle(strip).gridTemplateColumns.split(" ").length, overlap, spill: items.filter((element) => element.scrollWidth > element.clientWidth + 1).length };
            })(),
            // Значения сводки стоят на одной линии с соседними в своей строке (44 px цели не сдвигают текст).
            factSpread: (() => {
              const summary = document.querySelector("[data-testid=v3-case-summary], [data-testid=v3-lead-summary]");
              const textTop = (element) => {
                const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
                for (let node = walker.nextNode(); node; node = walker.nextNode()) {
                  if (!node.textContent.trim()) continue;
                  const range = document.createRange();
                  range.selectNodeContents(node);
                  return range.getBoundingClientRect().top;
                }
                return null;
              };
              const rows = new Map();
              for (const dd of summary?.querySelectorAll("[data-slot=key-facts] dd") ?? []) {
                const top = textTop(dd);
                if (top === null) continue;
                const row = Math.round(dd.previousElementSibling.getBoundingClientRect().top);
                rows.set(row, [...(rows.get(row) ?? []), top]);
              }
              return Math.max(0, ...[...rows.values()].map((tops) => Math.max(...tops) - Math.min(...tops)));
            })(),
            // Шапка дела в сводке без своих линий поперёк (вторая линия рядом с линией карточки).
            headerRules: (() => {
              const header = document.querySelector("[data-testid=v3-case-header]");
              if (!header) return null;
              const width = header.getBoundingClientRect().width;
              return [...header.querySelectorAll("*")].filter((element) => {
                const style = getComputedStyle(element);
                return (style.borderBottomWidth !== "0px" || style.borderTopWidth !== "0px") && element.getBoundingClientRect().width >= width * 0.9;
              }).length;
            })(),
          };
        });
        report(`${label}: no horizontal scroll`, metrics.overflow <= 0, metrics.overflow);
        report(`${label}: one h1 with the name`, metrics.h1.length === 1 && metrics.h1[0] === scenario.title, metrics.h1);
        report(`${label}: buttons >= 44px`, metrics.small.length === 0, metrics.small);
        // У дела — сводка и виджеты; у лида сводки нет: карточки «контакт и шаг» и «поля», колонка справа без карточки.
        const cardsNeeded = scenario.name.startsWith("lead") ? 2 : 3;
        report(`${label}: widgets, no nested cards`, (scenario.name.startsWith("lead") || metrics.summary) && metrics.cards >= cardsNeeded && metrics.nestedCards === 0, { cards: metrics.cards, nested: metrics.nestedCards });
        report(`${label}: tab row is links`, scenario.oneTab ? metrics.tabs.length === 0 : metrics.tabs.length >= 2 && metrics.tabs[0] === "Обзор", metrics.tabs);
        if (metrics.tabNav) report(`${label}: profile tabs row is focusable (tabindex 0, data-tab-strip, takes focus)`, metrics.tabNav.tabIndex === "0" && metrics.tabNav.strip && metrics.tabNav.takesFocus, metrics.tabNav);
        if (key === "d1440" && metrics.tabs.length >= 2) {
          await page.locator('nav[aria-label="Разделы профиля"] a').first().focus();
          await page.keyboard.press("Tab");
          const ring = await page.evaluate(() => ({ offset: getComputedStyle(document.activeElement).outlineOffset, visible: document.activeElement.matches(":focus-visible") }));
          report(`${label}: tab focus ring is drawn inside the tab`, ring.visible && ring.offset === "-2px", ring);
        }
        if (metrics.handoff) report(`${label}: handoff strip is one column, cells do not overlap or spill`, metrics.handoff.columns === 1 && !metrics.handoff.overlap && metrics.handoff.spill === 0, metrics.handoff);
        report(`${label}: summary values share one text line (spread <= 3px)`, metrics.factSpread <= 3, Math.round(metrics.factSpread * 10) / 10);
        if (metrics.headerRules !== null) report(`${label}: summary header has no rule of its own`, metrics.headerRules === 0, metrics.headerRules);
        if (scenario.panel) {
          // Содержимое панели «Портал студента»: ничего не выходит за её правый край, ссылки, кнопки и подписи выбора — от 44 px.
          const panel = await page.evaluate((id) => {
            const element = document.getElementById(id);
            const edge = element.getBoundingClientRect().right;
            const targets = [...element.querySelectorAll("a, button, summary, label")].filter((node) => node.checkVisibility())
              .map((node) => ({ text: node.textContent.trim().slice(0, 30), h: Math.round(node.getBoundingClientRect().height) }));
            const spill = [...element.querySelectorAll("*")].filter((node) => node.checkVisibility() && node.getBoundingClientRect().right > edge + 1).length;
            return { targets: targets.length, spill, small: targets.filter((target) => target.h < 44) };
          }, PORTAL_PANEL);
          report(`${label}: portal panel: nothing spills past its edge, its links and buttons are >= 44px`, panel.spill === 0 && panel.small.length === 0, panel);
        }
        if (key !== "d1280") {
          const axe = await new AxeBuilder({ page }).include("main").analyze();
          report(`${label}: axe (page)`, axe.violations.length === 0, axe.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`));
        }
        await context.close();
      }
    }

    // Прежний обзор лида и «Настройки → Кабинеты студентов»: разметка без оболочки в корне staff CRM. Страниц «Нового вида» тут нет
    // (сводки, ряда вкладок, одного `h1` с именем), поэтому проверки свои: нет прокрутки вбок, ничего не выходит за край блока,
    // кнопки, ссылки и поля от 44 px, axe без нарушений.
    for (const surface of looseSurfaces().filter((entry) => entry.measure && (only === null || only.includes(entry.name)))) {
      const htmlPath = join(outDir, `card-next-${surface.name}.html`);
      cases.writeHtml(htmlPath, surface.name, css, renderToStaticMarkup(createElement("div", { className: "v3-world", "data-surface": "staff", "data-ui": "next" },
        createElement("main", { className: "mx-auto w-full max-w-[1240px] px-4 pb-8 pt-4 sm:px-6", dangerouslySetInnerHTML: { __html: `<h1 class="sr-only">${surface.name}</h1>${surface.heading}${surface.html}` } }))));
      for (const key of ["d1440", "m390"]) {
        const context = await browser.newContext({ ...VIEWPORTS[key], reducedMotion: "reduce" });
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));
        await page.goto(pathToFileURL(htmlPath).href, { waitUntil: "load" });
        await cases.settle(page);
        await page.addStyleTag({ content: cases.STATIC_NAV });
        await page.screenshot({ path: join(outDir, `card-next-${surface.name}-${key}.png`), fullPage: true });
        const label = `${surface.name} @${key}`;
        await page.evaluate((width) => { window.__nominalWidth = width; }, VIEWPORTS[key].viewport.width);
        const metrics = await page.evaluate((rootSelector) => {
          const visible = (element) => { const box = element.getBoundingClientRect(); return box.width > 0 && box.height > 0 && element.checkVisibility(); };
          const root = document.querySelector(rootSelector);
          const edge = root.getBoundingClientRect().right;
          return {
            overflow: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.__nominalWidth,
            spill: [...root.querySelectorAll("*")].filter((element) => visible(element) && element.getBoundingClientRect().right > edge + 1).length,
            small: [...root.querySelectorAll("button, a, input:not([type=hidden]):not([type=radio]), select, summary, label")].filter(visible)
              .map((element) => ({ text: (element.textContent || element.getAttribute("name") || element.tagName).trim().slice(0, 30), h: Math.round(element.getBoundingClientRect().height) }))
              .filter((box) => box.h < 44),
          };
        }, surface.root);
        report(`${label}: no browser errors`, errors.length === 0, errors);
        report(`${label}: no horizontal scroll`, metrics.overflow <= 0, metrics.overflow);
        report(`${label}: nothing spills past the block, buttons, links and fields >= 44px`, metrics.spill === 0 && metrics.small.length === 0, { spill: metrics.spill, small: metrics.small });
        const axe = await new AxeBuilder({ page }).include("main").analyze();
        report(`${label}: axe (page)`, axe.violations.length === 0, axe.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`));
        await context.close();
      }
    }

    // «До»: прежний вид тех же сценариев — для сравнения снимков.
    for (const scenario of scenarios().filter((entry) => BEFORE.includes(entry.name))) {
      const htmlPath = join(outDir, `card-before-${scenario.name}.html`);
      cases.writeHtml(htmlPath, scenario.name, css, renderToStaticMarkup(inContexts(worldPage(scenario, true), scenario.pathname, scenario.search)));
      for (const key of ["d1440", "m390"]) {
        const context = await browser.newContext({ ...VIEWPORTS[key], reducedMotion: "reduce" });
        const page = await context.newPage();
        await page.goto(pathToFileURL(htmlPath).href, { waitUntil: "load" });
        await cases.settle(page);
        await page.addStyleTag({ content: cases.STATIC_NAV });
        await page.screenshot({ path: join(outDir, `card-before-${scenario.name}-${key}.png`), fullPage: true });
        const height = await page.evaluate(() => document.documentElement.scrollHeight);
        report(`before ${scenario.name} @${key}: legacy page rendered`, height > 500, { height });
        await context.close();
      }
    }

    await assistantReport(browser, outDir, css, report);
  } finally {
    await browser.close();
  }
  if (failed) process.exit(1);
}

// «Сведения» лида с тремя исходами чтения «Интересует» (само чтение — отдельный серверный компонент, здесь его результат).
function interestWidgets() {
  const built = leads.leadBuild("potential", {});
  const { LeadSideFacts } = src("components/staff/profile/next/LeadSideFacts.tsx");
  const source = { ...built.parts.next, hasInterest: true };
  return [["value", { status: "value", direction: "Малайзия" }], ["error", { status: "error" }], ["none", { status: "none" }]].map(([key, interest]) => ({
    name: `widget-interest-${key}`,
    html: renderToStaticMarkup(inContexts(createElement(LeadSideFacts, { source, interest }), "/profile", `id=${leads.LEAD_ID}`)),
  }));
}

/** Разметка сценария для JSON: страница без оболочки и, у кабинета, панель портала. */
const jsonPage = async (scenario) => ({ name: scenario.name, html: await markupOf(scenario, inContexts(scenario.body, scenario.pathname, scenario.search)),
  ...(scenario.portal ? { portal: renderToStaticMarkup(inContexts(scenario.portal, scenario.pathname, scenario.search)) } : {}) });
async function json() {
  // Сначала всё без ленивого: после первого ожидания ленивые куски (`HelpTip`) загрузятся и рисовались бы иначе.
  const pages = scenarios().map((scenario) => ({ name: scenario.name, html: renderToStaticMarkup(inContexts(scenario.body, scenario.pathname, scenario.search)),
    ...(scenario.portal ? { portal: renderToStaticMarkup(inContexts(scenario.portal, scenario.pathname, scenario.search)) } : {}) }));
  const widgets = interestWidgets();
  const loose = looseSurfaces().map(({ name, html }) => ({ name, html }));
  const chats = [];
  for (const scenario of await chatScenarios()) chats.push(await jsonPage(scenario));
  process.stdout.write(JSON.stringify([...pages, ...chats, ...widgets, ...loose]));
}

const mode = process.argv.includes("--json") ? json : process.argv.includes("--browser-checks") ? browserChecks
  : process.argv.includes("--screenshots") ? screenshots : null;
if (!mode) {
  console.error("usage: card-next-static-render.cjs --json | --browser-checks | --screenshots [outDir]");
  process.exit(2);
}
mode().catch((error) => {
  console.error(error);
  process.exit(1);
});
