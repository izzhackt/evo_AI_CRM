// «Маркетинг» М1 (план 06.10.2026, миграции 263–265): маршрут и права, строгий разбор ответов, правила
// честных чисел, исправление и вывод «Откуда узнал». Данные — синтетические; ответ базы здесь —
// фикстура той же формы, что отдают `marketing_overview_v1` / `marketing_leads_v1` (форма сверяется с
// 265), сами RPC, их права и подсчёт проверяет supabase/tests/platform_marketing_m1.sql.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

import { fixedRoleCanAccessRoute, FIXED_ROLE_ROUTES } from "../src/lib/fixed-role-policy.ts";
import {
  LEAD_CHANNEL_KEYS, LEAD_CHANNELS, LEAD_CHANNEL_BASES, parseLeadChannelRead, leadChannelText,
} from "../src/lib/lead-channel-contract.ts";
import {
  marketingLeadFilterParams, NO_MARKETING_FILTERS as NO_FILTERS, parseMarketingLeadFilters, parseMarketingLeads, parseMarketingOverview, parseSpendCancelled, parseSpendSaved,
} from "../src/lib/marketing-contract.ts";
import {
  contactGroups, costPerLead, formatMinor, formatPerLead, hasSpendRecords, isEmptyOverview, marketingHref, marketingSignals, nextSpendStart, parseMarketingView, parseSpendAmount, previousMonthRange, priceHeadline, priceIsFloor, shareText, shiftIsoDate, spendCoverage, spendTodo, stageWord, unknownSource,
} from "../src/lib/marketing-view.ts";
import { isStaffPreview, staffCanAccessRoute, staffCanFinanceTabHint } from "../src/lib/platform-access.ts";
import { isConnectedPlatformPage } from "../src/lib/platform-route-contract.ts";

const require = createRequire(import.meta.url);
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

/** Мини-загрузчик TS/TSX для отрисовки компонентов; границы сервера подменяются явно. */
function loader(overrides) {
  const cache = new Map();
  function load(path) {
    if (cache.has(path)) return cache.get(path).exports;
    const code = ts.transpileModule(read(path), { fileName: path, compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
    } }).outputText;
    const compiled = { exports: {} };
    cache.set(path, compiled);
    const resolveFile = (base) => [`${base}.ts`, `${base}.tsx`, base, `${base}/index.ts`, `${base}/index.tsx`].find((file) => existsSync(new URL(`../${file}`, import.meta.url)) && /\.tsx?$/.test(file));
    new Function("require", "module", "exports", code)((id) => {
      if (id in overrides) return overrides[id];
      if (id === "server-only") return {};
      // JSON-источник (например src/lib/study-countries.json, единый список стран 282): читается как данные, как require.
      if (id.endsWith(".json") && id.startsWith("@/")) return JSON.parse(read(join("src", id.slice(2))));
      if (id.endsWith(".json") && id.startsWith(".")) return JSON.parse(read(join(dirname(path), id)));
      if (id.startsWith("@/")) return load(resolveFile(join("src", id.slice(2))) ?? assert.fail(id));
      if (id.startsWith(".")) return load(resolveFile(join(dirname(path), id)) ?? assert.fail(`${path}: ${id}`));
      return require(id);
    }, compiled, compiled.exports);
    return compiled.exports;
  }
  return load;
}

/** Сплошной красный (кнопка действия): фокус и наведение рамкой — не он. */
const RED_ACTION = /(?<![\w:-])bg-accent(?![\w-])/u;
const ORG = "10000000-0000-4000-8000-000000000001";
const FROM = "2026-09-01", TO = "2026-09-30";
const SPEND_ID = "20000000-0000-4000-8000-000000000001";
const LEAD = "30000000-0000-4000-8000-000000000001";
const OWNER = "40000000-0000-4000-8000-000000000001";

const channelRow = (channel, over = {}) => ({
  channel, leads: 0, qualified: 0, handed_off: 0, contract: 0, contract_linked: 0, paid: 0, paid_without_amount: 0,
  paid_amounts: [], ai_assistant: 0, basis: { utm: 0, referrer: 0, staff: 0, corrected: 0, unknown: 0 }, ...over,
});
const saleRow = (channel, over = {}) => ({ channel, contracts: 0, linked_manually: 0, amount_missing: 0, amounts: [], ...over });
const spendRow = (over = {}) => ({
  id: SPEND_ID, period_start: "2026-09-01", period_end: "2026-09-30", amount_minor: "120000", currency: "USD",
  campaign: "Лето", note: "ручной ввод", created_at: "2026-10-01T05:00:00.123456+00:00", ...over,
});
/** 23 заявки: 6 рекламой (4 по метке, 2 со слов), 5 с сайта, 12 неизвестных. */
function overviewJson(over = {}) {
  const channels = [
    channelRow("instagram_ads", { leads: 6, qualified: 4, handed_off: 2, contract: 2, contract_linked: 1, paid: 1, paid_amounts: [{ currency: "USD", amount_minor: "60000", leads: 1 }], basis: { utm: 4, referrer: 0, staff: 1, corrected: 1, unknown: 0 } }),
    channelRow("instagram"),
    channelRow("website_search", { leads: 5, qualified: 1, ai_assistant: 2, basis: { utm: 0, referrer: 5, staff: 0, corrected: 0, unknown: 0 } }),
    channelRow("referral"),
    channelRow("other"),
    channelRow("unknown", { leads: 12, qualified: 2, basis: { utm: 0, referrer: 0, staff: 0, corrected: 0, unknown: 12 } }),
  ];
  return {
    organization_id: ORG, from: FROM, to: TO, time_zone: "Asia/Bishkek",
    cohort: {
      total: 23, open_count: 20, cabinet_forms: 0, source_keys: { website: 11, instagram: 12 }, repeat_submissions: 3,
      totals: { leads: 23, qualified: 7, handed_off: 2, contract: 2, contract_linked: 1, paid: 1, paid_without_amount: 0 },
      channels,
    },
    sales: {
      total: 3,
      channels: [saleRow("instagram_ads", { contracts: 2, linked_manually: 1, amounts: [{ currency: "USD", amount_minor: "250000", contracts: 2 }] }),
        saleRow("instagram"), saleRow("website_search"), saleRow("referral"), saleRow("other"), saleRow("unknown"),
        saleRow("without_lead", { contracts: 1, amount_missing: 1 })],
      reconciliation: { by_channel_plus_without_lead: 3, report_sales: 3, difference: 0, matches: true },
    },
    spend: { inside_period: [spendRow()], inside_totals: [{ currency: "USD", amount_minor: "120000" }], partially_overlapping: [] },
    ...over,
  };
}
const parseOverview = (json) => parseMarketingOverview(json, { organizationId: ORG, from: FROM, to: TO });
const clone = (value) => structuredClone(value);

function leadRow(over = {}) {
  return {
    lead_id: LEAD, name: "Тест Синтетический", phone: "+996555000000", created_at: "2026-09-20T05:30:00.5+00:00", source_key: "website",
    channel: "instagram_ads", basis: "utm", corrected: false, ai_assistant: false, campaign: "Лето", landing_path: "/guides/apu/",
    stage: "qualified", lifecycle_state: "open", contract_signed_on: "2026-09-25", contract_linked_manually: false,
    paid: { amount_minor: "60000", currency: "USD", source: "report" }, owner: { membership_id: OWNER, name: "Менеджер Синтетический" }, ...over,
  };
}
const leadsJson = (rows = [leadRow()], over = {}) => ({
  organization_id: ORG, from: FROM, to: TO, total: rows.length, has_more: false, next_cursor: null, rows, ...over,
});
const parseLeads = (json, limit = 50) => parseMarketingLeads(json, { organizationId: ORG, from: FROM, to: TO, limit });

/** Граница базы — клиент с запрограммированным ответом RPC; разбор и права — настоящий `marketing-source`. */
function marketingSource(handler) {
  const rpcs = [];
  const client = { schema: () => ({ rpc: async (name, args) => { rpcs.push([name, args]); return handler(name, args); } }) };
  const source = loader({ "../supabase/server.ts": { createSupabaseServerClient: async () => client } })("src/lib/v3/marketing-source.ts");
  return { ...source, rpcs };
}
const { canUseMarketing, requireMarketingAdmin, MarketingForbiddenError } = marketingSource(() => ({ data: null, error: null }));

const admin = { organizationId: ORG, systemRole: "admin", presentationRole: null, permissionKeys: [], platformAccessVersion: 1, assignments: [] };

/* ---------------------------------------------------------------- маршрут и права */

test("«Маркетинг» is a fixed-role route open to Admin authority only, like «База знаний»", () => {
  assert.ok(FIXED_ROLE_ROUTES.includes("/marketing"));
  assert.equal(fixedRoleCanAccessRoute("admin", "/marketing"), true);
  assert.equal(fixedRoleCanAccessRoute("sales", "/marketing"), false);
  assert.equal(fixedRoleCanAccessRoute("admissions", "/marketing"), false);
  assert.equal(isConnectedPlatformPage("/marketing"), true, "the staff proxy lets the page through");
  assert.equal(isConnectedPlatformPage("/marketing/extra"), false);
});

test("the section opens only for the real Admin: role preview, sales, admissions and invited staff are refused", () => {
  assert.equal(staffCanAccessRoute(admin, "/marketing"), true);
  assert.equal(canUseMarketing(admin), true);
  assert.doesNotThrow(() => requireMarketingAdmin(admin));
  for (const presentationRole of ["admin", "sales", "admissions"]) {
    const preview = { ...admin, presentationRole };
    assert.equal(isStaffPreview(preview), true);
    assert.equal(staffCanAccessRoute(preview, "/marketing"), false, presentationRole);
    assert.throws(() => requireMarketingAdmin(preview), MarketingForbiddenError, presentationRole);
  }
  const keys = ["lead.read", "lead.sales.workflow.manage", "sales.register.read", "knowledge.read.approved", "admin.preview", "marketing.read"];
  for (const systemRole of ["sales", "admissions", null]) {
    const staff = { ...admin, systemRole, permissionKeys: keys };
    assert.equal(staffCanAccessRoute(staff, "/marketing"), false, String(systemRole));
    assert.equal(canUseMarketing(staff), false);
  }
  const page = read("src/app/(staff)/marketing/page.tsx");
  assert.match(page, /requireV3PageActor\("\/marketing"\);\s*requireMarketingAdmin\(actor\);/u);
  // Ни выгрузки, ни имён в адресе: таблица заявок нового вида без выгрузки.
  assert.doesNotMatch(read("src/components/staff/marketing-next/LeadsNext.tsx"), /csv|download|Экспорт|Скачать/iu);
});

// «Финансы» (26.10.2026) → отчёт Looker Studio (решение владельца «Админы + бухгалтер», миграция 323): раздел верхнего уровня
// рядом с «Маркетингом»; открывают его настоящий Admin и держатель finance.read.full (подсказка раздела; область «вся
// организация» проверяет база и сборка меню, см. tests/looker-reports.test.mjs). Единственное настоящее значение не-admin —
// `systemRole: "staff"` (platform-authority.ts); прежние "sales"/"admissions"/null в production не встречаются.
test("«Финансы» opens for the real Admin and a holder of finance.read.full; role preview and everyone else are refused; the page invents no figures", async () => {
  assert.ok(FIXED_ROLE_ROUTES.includes("/finance"));
  assert.equal(fixedRoleCanAccessRoute("admin", "/finance"), true);
  assert.equal(fixedRoleCanAccessRoute("sales", "/finance"), false);
  assert.equal(fixedRoleCanAccessRoute("admissions", "/finance"), false);
  assert.equal(isConnectedPlatformPage("/finance"), true, "the staff proxy lets the page through");
  assert.equal(isConnectedPlatformPage("/finance/extra"), false);
  assert.equal(staffCanAccessRoute(admin, "/finance"), true);
  for (const presentationRole of ["admin", "sales", "admissions"]) {
    assert.equal(staffCanAccessRoute({ ...admin, presentationRole }, "/finance"), false, `preview ${presentationRole}`);
    assert.equal(staffCanAccessRoute({ ...admin, presentationRole, permissionKeys: ["finance.read.full"] }, "/finance"), false, `preview ${presentationRole} with the right`);
  }
  const withoutRight = ["lead.read", "lead.sales.workflow.manage", "sales.register.read", "finance.read.summary", "finance.manage", "admin.preview"];
  const accountantKeys = [...withoutRight, "finance.read.full"];
  const accountant = { ...admin, systemRole: "staff", permissionKeys: accountantKeys };
  assert.equal(staffCanAccessRoute(accountant, "/finance"), true, "the accountant: finance.read.full is the section hint");
  // 06.11.2026: the sales report readers open the page for the «Отчёт продаж» tab, but the finance tabs need finance.read.full.
  assert.equal(staffCanAccessRoute({ ...accountant, permissionKeys: withoutRight }, "/finance"), true);
  assert.equal(staffCanFinanceTabHint({ ...accountant, permissionKeys: withoutRight }), false);
  assert.equal(staffCanFinanceTabHint(accountant), true);
  assert.equal(staffCanAccessRoute({ ...accountant, permissionKeys: [] }, "/finance"), false);
  assert.equal(staffCanAccessRoute(accountant, "/marketing"), false, "the finance right opens no «Маркетинг»");
  const source = read("src/app/(staff)/finance/page.tsx");
  assert.match(source, /await requireV3PageActor\("\/finance"\);/u, "the same guard as «Маркетинг»: everyone else goes to «Нет доступа»");
  const guards = [];
  const load = loader({
    "@/lib/platform-guards": { requireV3PageActor: async (route) => { guards.push(route); return accountant; } },
    "@/lib/v3/report-links-source": { readReportLink: async () => ({ status: "available", link: { reportKey: "finance", configured: false, reportId: null, pageId: null, version: 0, updatedAt: null } }) },
    "@/lib/v3/student-debts-source": { readStudentDebts: async () => ({ status: "denied" }) },
    "@/lib/v3/month-received-source": { readMonthReceived: async () => ({ status: "denied" }) },
    "@/lib/v3/finance-dashboard-source": { readFinanceSchedule: async () => ({ status: "denied" }) },
    "@/lib/v3/onec-export-source": { readOnecStatus: async () => ({ status: "denied" }) },
    "@/lib/v3/onec-export-actions": { exportOnecAction: async () => ({}), downloadOnecAction: async () => ({}) },
    "@/components/staff/sales-next/SalesTabView": { SalesTabView: () => null },
  });
  // «Новый вид» — единственный вид (#1327): страница отдаёт ленивому входу данные, экран рисует `FinanceNextPage`.
  const element = await load("src/app/(staff)/finance/page.tsx").default({ searchParams: Promise.resolve({ tab: "finance" }) });
  const html = renderToStaticMarkup(createElement(load("src/components/staff/finance-next/FinanceNextPage.tsx").FinanceNextPage, element.props));
  assert.deepEqual(guards, ["/finance"]);
  assert.match(html, /<h1 class="t-page-title[^>]*>Отчёты<\/h1>/u);
  assert.match(html, /Отчёт ещё не подключён\./u);
  assert.match(html, /Ссылку добавляет администратор\./u, "the accountant does not add the link");
  // Ничего выдуманного: ни цифр, ни форм, ни таблиц, ни окна без подключённого отчёта.
  const text = html.replace(/<[^>]+>/gu, " ");
  assert.doesNotMatch(text, /\d/u, "no numbers");
  assert.doesNotMatch(html, /<(?:form|input|select|table|canvas|iframe)\b/u);
  // Единственная кнопка нового вида — «?» с пояснением в шапке; действий у не-администратора нет.
  assert.deepEqual([...html.matchAll(/<button\b[^>]*aria-label="([^"]+)"/gu)].map((match) => match[1].split(":")[0]), ["Пояснение"]);
  assert.equal([...html.matchAll(/<button\b/gu)].length, 1);
});

test("a refused role never reaches the database: denied, not an empty or zero read", async () => {
  const { readMarketingOverview, readMarketingLeads, addMarketingSpend, cancelMarketingSpend, rpcs } = marketingSource(() => assert.fail("no RPC for a refused role"));
  for (const actor of [{ ...admin, presentationRole: "sales" }, { ...admin, systemRole: "sales" }]) {
    assert.deepEqual(await readMarketingOverview(actor, { from: FROM, to: TO }), { status: "denied" });
    assert.deepEqual(await readMarketingLeads(actor, { from: FROM, to: TO }, parseMarketingLeadFilters({}), null), { status: "denied" });
    assert.equal((await addMarketingSpend(actor, { requestId: "50000000-0000-4000-8000-000000000001", periodStart: FROM, periodEnd: TO, amountMinor: 1, currency: "USD", campaign: null, note: null })).status, "forbidden");
    assert.equal((await cancelMarketingSpend(actor, { requestId: "50000000-0000-4000-8000-000000000001", spendId: SPEND_ID })).status, "forbidden");
  }
  assert.equal(rpcs.length, 0);
});

test("a failed or malformed read is «denied» or «unavailable» and carries no figure — never a zero", async () => {
  const cases = [
    [{ data: null, error: { code: "42501", message: "marketing_forbidden" } }, "denied"],
    [{ data: null, error: { code: "XX000", message: "boom" } }, "unavailable"],
    [{ data: null, error: null }, "unavailable"],
    [{ data: {}, error: null }, "unavailable"],
    [{ data: { ...overviewJson(), cohort: { ...overviewJson().cohort, total: "23" } }, error: null }, "unavailable"],
    [{ data: { ...overviewJson(), organization_id: "other" }, error: null }, "unavailable"],
  ];
  for (const [answer, status] of cases) {
    const { readMarketingOverview } = marketingSource(() => answer);
    const read = await readMarketingOverview(admin, { from: FROM, to: TO });
    assert.deepEqual(read, { status }, JSON.stringify(answer).slice(0, 60));
  }
  const thrown = marketingSource(() => { throw new Error("network"); });
  assert.deepEqual(await thrown.readMarketingOverview(admin, { from: FROM, to: TO }), { status: "unavailable" });
  assert.deepEqual(await thrown.readMarketingLeads(admin, { from: FROM, to: TO }, parseMarketingLeadFilters({}), null), { status: "unavailable" });
  const leadsDenied = marketingSource(() => ({ data: null, error: { code: "42501" } }));
  assert.deepEqual(await leadsDenied.readMarketingLeads(admin, { from: FROM, to: TO }, parseMarketingLeadFilters({}), null), { status: "denied" });
  assert.deepEqual(await marketingSource(() => ({ data: leadsJson([{ ...leadRow(), notes: "x" }]), error: null }))
    .readMarketingLeads(admin, { from: FROM, to: TO }, parseMarketingLeadFilters({}), null), { status: "unavailable" });
});

test("the real shape is read with the exact RPC arguments: period, filters by key, cursor pair, page of 50", async () => {
  const overview = marketingSource(() => ({ data: overviewJson(), error: null }));
  const read = await overview.readMarketingOverview(admin, { from: FROM, to: TO });
  assert.equal(read.status, "available");
  assert.equal(read.overview.cohort.total, 23);
  assert.deepEqual(overview.rpcs, [["marketing_overview_v1", { p_from: FROM, p_to: TO }]]);
  const second = "30000000-0000-4000-8000-000000000002";
  const leads = marketingSource(() => ({ data: leadsJson([leadRow({ lead_id: second })], { total: 80, has_more: true, next_cursor: { created_at: "2026-09-20T05:30:00.5+00:00", id: second } }), error: null }));
  const filters = parseMarketingLeadFilters({ channel: "unknown", stage: "closed", campaign: "Лето", contract: "no", unknown: "1", no_owner: "1" });
  const page = await leads.readMarketingLeads(admin, { from: FROM, to: TO }, filters, { createdAt: "2026-09-21T01:00:00.25+00:00", id: LEAD });
  assert.equal(page.status, "available");
  assert.deepEqual(leads.rpcs, [["marketing_leads_v1", {
    p_from: FROM, p_to: TO, p_channel: "unknown", p_campaign: "Лето", p_stage: "closed", p_has_contract: false, p_unknown_only: true,
    p_no_owner: true, p_cursor_created_at: "2026-09-21T01:00:00.25+00:00", p_cursor_id: LEAD, p_limit: 50,
  }]]);
  const recent = marketingSource(() => ({ data: overviewJson(), error: null }));
  assert.deepEqual(await recent.readMarketingRecent(admin, { from: FROM, to: TO }), { leads: 23, spendRows: 1 });
  assert.equal(await marketingSource(() => ({ data: null, error: { code: "XX000" } })).readMarketingRecent(admin, { from: FROM, to: TO }), null, "an unread recent period is null, not zero");
});

test("spend writes map database errors to words and accept only the answer to their own request", async () => {
  const rid = "50000000-0000-4000-8000-000000000001";
  const input = { requestId: rid, periodStart: FROM, periodEnd: TO, amountMinor: 120000, currency: "USD", campaign: null, note: null };
  const saved = { status: "saved", spend_id: SPEND_ID, request_id: rid, period_start: FROM, period_end: TO, amount_minor: "120000", currency: "USD", campaign: null, note: null, created_at: "2026-10-01T05:00:00+00:00" };
  const ok = marketingSource(() => ({ data: saved, error: null }));
  assert.equal((await ok.addMarketingSpend(admin, input)).status, "saved");
  assert.deepEqual(ok.rpcs[0], ["marketing_spend_add_v1", { p_request_id: rid, p_period_start: FROM, p_period_end: TO, p_amount_minor: 120000, p_currency: "USD", p_campaign: null, p_note: null }]);
  for (const [code, message, status] of [["42501", "x", "forbidden"], ["22023", "marketing_spend_invalid", "invalid"], ["22023", "marketing_spend_request_conflict", "request_conflict"], ["XX000", "x", "unavailable"]]) {
    assert.equal((await marketingSource(() => ({ data: null, error: { code, message } })).addMarketingSpend(admin, input)).status, status, code + message);
  }
  assert.equal((await marketingSource(() => ({ data: { ...saved, request_id: "50000000-0000-4000-8000-000000000002" }, error: null })).addMarketingSpend(admin, input)).status, "unavailable");
  const cancel = { requestId: rid, spendId: SPEND_ID };
  const done = { status: "cancelled", spend_id: SPEND_ID, cancel_id: "60000000-0000-4000-8000-000000000001", request_id: rid, created_at: "2026-10-01T05:00:00+00:00" };
  assert.equal((await marketingSource(() => ({ data: done, error: null })).cancelMarketingSpend(admin, cancel)).status, "cancelled");
  for (const [code, status] of [["P0002", "not_found"], ["PT409", "already_cancelled"], ["42501", "forbidden"], ["22023", "invalid"]]) {
    assert.equal((await marketingSource(() => ({ data: null, error: { code, message: "" } })).cancelMarketingSpend(admin, cancel)).status, status, code);
  }
});

/* ---------------------------------------------------------------- строгий разбор */

test("overview parsing accepts the real shape and keeps the numbers as read", () => {
  const overview = parseOverview(overviewJson());
  assert.ok(overview);
  assert.equal(overview.cohort.total, 23);
  assert.equal(overview.cohort.openCount, 20);
  assert.equal(overview.cohort.repeatSubmissions, 3);
  assert.deepEqual(overview.cohort.channels.map((row) => row.channel), [...LEAD_CHANNEL_KEYS]);
  assert.equal(overview.cohort.channels[0].paidAmounts[0].amountMinor, "60000");
  assert.equal(overview.sales.channels.at(-1).channel, "without_lead");
  assert.equal(overview.sales.reconciliation.matches, true);
  assert.equal(overview.spend.insidePeriod[0].campaign, "Лето");
  assert.ok(Object.isFrozen(overview));
});

test("overview parsing refuses any deviation instead of drawing a number", () => {
  const bad = (mutate, label) => { const json = clone(overviewJson()); mutate(json); assert.equal(parseOverview(json), null, label); };
  assert.equal(parseOverview(null), null);
  assert.equal(parseOverview([]), null);
  assert.equal(parseOverview("{}"), null);
  bad((j) => { delete j.cohort.repeat_submissions; }, "missing key");
  bad((j) => { j.cohort.extra = 1; }, "extra key");
  bad((j) => { j.cohort.total = "23"; }, "count as string");
  bad((j) => { j.cohort.total = -1; }, "negative count");
  bad((j) => { j.cohort.total = 23.5; }, "fractional count");
  bad((j) => { j.organization_id = "other"; }, "another organisation");
  bad((j) => { j.from = "2026-08-01"; }, "another period");
  bad((j) => { j.time_zone = "UTC"; }, "another time zone");
  bad((j) => { j.cohort.channels.pop(); }, "five channels");
  bad((j) => { j.cohort.channels.reverse(); }, "channel order");
  bad((j) => { j.cohort.channels[0].leads = 7; }, "channels do not add up to the total");
  bad((j) => { j.cohort.channels[0].handed_off = 5; }, "handed off more than qualified");
  bad((j) => { j.cohort.channels[0].paid_without_amount = 3; }, "paid without amount more than paid");
  bad((j) => { j.cohort.open_count = 24; }, "open more than all");
  bad((j) => { j.cohort.totals.leads = 22; }, "totals disagree");
  bad((j) => { j.cohort.source_keys.website = 99; }, "source keys disagree");
  bad((j) => { delete j.cohort.cabinet_forms; }, "cabinet forms missing");
  bad((j) => { j.cohort.cabinet_forms = 13; }, "more cabinet forms than the unknown row holds");
  bad((j) => { j.cohort.cabinet_forms = "1"; }, "cabinet forms as a string");
  bad((j) => { j.cohort.channels[0].paid_amounts[0].amount_minor = 600; }, "money as number");
  bad((j) => { j.cohort.channels[0].paid_amounts[0].currency = "usd"; }, "currency shape");
  bad((j) => { j.sales.channels.pop(); }, "six sales rows");
  bad((j) => { j.sales.reconciliation.matches = false; }, "matches contradicts the difference");
  bad((j) => { j.sales.reconciliation.difference = 1; }, "difference contradicts the sums");
  bad((j) => { j.sales.reconciliation.report_sales = 4; j.sales.reconciliation.difference = -1; j.sales.reconciliation.matches = false; j.sales.total = 4; }, "total disagrees with rows");
  bad((j) => { j.spend.inside_period[0].amount_minor = "0"; }, "zero spend row");
  bad((j) => { j.spend.inside_period[0].period_start = "2026-10-02"; }, "reversed spend period");
  bad((j) => { delete j.spend.partially_overlapping; }, "spend list missing");
});

test("a visible reconciliation mismatch is a valid read, shown rather than hidden", () => {
  const json = overviewJson();
  json.sales.reconciliation = { by_channel_plus_without_lead: 3, report_sales: 5, difference: -2, matches: false };
  const overview = parseOverview(json);
  assert.equal(overview.sales.reconciliation.difference, -2);
  assert.equal(overview.sales.reconciliation.matches, false);
});

test("leads page parsing: exactly the seventeen keys, cursor consistent with has_more, nothing guessed", () => {
  assert.equal(Object.keys(leadRow()).length, 17);
  const page = parseLeads(leadsJson());
  assert.ok(page);
  assert.equal(page.rows[0].name, "Тест Синтетический");
  assert.equal(page.rows[0].paid.amountMinor, "60000");
  assert.equal(page.nextCursor, null);
  const second = "30000000-0000-4000-8000-000000000002";
  const withMore = parseLeads(leadsJson([leadRow({ lead_id: second })], { total: 80, has_more: true, next_cursor: { created_at: "2026-09-20T05:30:00.5+00:00", id: second } }));
  assert.deepEqual(withMore.nextCursor, { createdAt: "2026-09-20T05:30:00.5+00:00", id: second });
  const bad = (json, label, limit) => assert.equal(parseLeads(json, limit), null, label);
  bad(leadsJson([{ ...leadRow(), email: "x@y.example" }]), "an extra key (e.g. email, notes) is refused");
  bad(leadsJson([{ ...leadRow(), phone: undefined }]), "missing key");
  bad(leadsJson([leadRow({ channel: "facebook" })]), "unknown channel");
  bad(leadsJson([leadRow({ basis: "guess" })]), "unknown basis");
  bad(leadsJson([leadRow({ corrected: true })]), "corrected contradicts the basis");
  bad(leadsJson([leadRow({ stage: "won" })]), "unknown stage");
  bad(leadsJson([leadRow({ lifecycle_state: "deleted" })]), "unknown lifecycle");
  bad(leadsJson([leadRow({ contract_signed_on: "2026-02-30" })]), "impossible date");
  bad(leadsJson([leadRow({ contract_linked_manually: true, contract_signed_on: null })]), "linked without a contract");
  bad(leadsJson([leadRow({ paid: { amount_minor: 600, currency: "USD", source: "case" } })]), "money as number");
  bad(leadsJson([leadRow({ paid: { amount_minor: "1", currency: "USD", source: "card" } })]), "unknown payment source");
  bad(leadsJson([leadRow({ owner: { membership_id: "x", name: "A" } })]), "owner id shape");
  bad(leadsJson([leadRow({ created_at: "yesterday" })]), "timestamp");
  bad(leadsJson([leadRow()], { has_more: true }), "has_more without a cursor");
  bad(leadsJson([leadRow()], { next_cursor: { created_at: "2026-09-20T05:30:00+00:00", id: LEAD } }), "cursor without has_more");
  bad(leadsJson([leadRow()], { has_more: true, next_cursor: { created_at: "2026-09-20T05:30:00+00:00", id: second } }), "cursor is not the last shown row");
  bad(leadsJson([leadRow(), leadRow()], { total: 2 }), "more rows than the limit", 1);
  bad(leadsJson([leadRow(), leadRow()], { total: 1 }), "more rows than the total");
  bad(leadsJson([], { organization_id: "other" }), "another organisation");
  // Пустая, но прочитанная страница — это «0 заявок», а не сбой.
  assert.equal(parseLeads(leadsJson([]))?.total, 0);
});

test("paid may omit its amount (confirmed by hand) and a lead may have no name, phone or owner", () => {
  const row = leadRow({ name: null, phone: null, owner: null, paid: { amount_minor: null, currency: null, source: "gate" }, contract_signed_on: null, campaign: null, landing_path: null });
  const [parsed] = parseLeads(leadsJson([row])).rows;
  assert.equal(parsed.name, null);
  assert.equal(parsed.owner, null);
  assert.deepEqual(parsed.paid, { amountMinor: null, currency: null, source: "gate" });
});

test("spend answers are parsed against the request they answer", () => {
  const rid = "50000000-0000-4000-8000-000000000001";
  const saved = { status: "saved", spend_id: SPEND_ID, request_id: rid, period_start: "2026-09-01", period_end: "2026-09-30", amount_minor: "120000", currency: "USD", campaign: null, note: null, created_at: "2026-10-01T05:00:00+00:00" };
  assert.equal(parseSpendSaved(saved, rid)?.id, SPEND_ID);
  assert.equal(parseSpendSaved(saved, "50000000-0000-4000-8000-000000000002"), null);
  assert.equal(parseSpendSaved({ ...saved, status: "other" }, rid), null);
  const cancelled = { status: "cancelled", spend_id: SPEND_ID, cancel_id: "60000000-0000-4000-8000-000000000001", request_id: rid, created_at: "2026-10-01T05:00:00+00:00" };
  assert.equal(parseSpendCancelled(cancelled, rid, SPEND_ID), true);
  assert.equal(parseSpendCancelled(cancelled, rid, "20000000-0000-4000-8000-000000000009"), false);
  assert.equal(parseSpendCancelled({ ...cancelled, extra: 1 }, rid, SPEND_ID), false);
});

test("the lead-channel read is exactly {channel, basis, corrected, at} and corrected means the «исправлено» basis", () => {
  assert.deepEqual(parseLeadChannelRead({ channel: "instagram_ads", basis: "utm", corrected: false, at: "2026-09-20T05:30:00+00:00" }),
    { channel: "instagram_ads", basis: "utm", corrected: false, at: "2026-09-20T05:30:00+00:00" });
  assert.equal(parseLeadChannelRead({ channel: "unknown", basis: "unknown", corrected: false, at: null })?.at, null);
  for (const bad of [null, [], {}, { channel: "unknown", basis: "unknown", corrected: false },
    { channel: "unknown", basis: "unknown", corrected: false, at: null, utm_source: "x" },
    { channel: "other", basis: "corrected", corrected: false, at: null }, { channel: "other", basis: "utm", corrected: true, at: null },
    { channel: "facebook", basis: "utm", corrected: false, at: null }, { channel: "other", basis: "utm", corrected: false, at: "now" }]) {
    assert.equal(parseLeadChannelRead(bad), null, JSON.stringify(bad));
  }
  assert.equal(leadChannelText({ channel: "instagram_ads", basis: "utm" }), "Instagram — реклама · по метке");
  assert.equal(leadChannelText({ channel: "unknown", basis: "unknown" }), "Не известно", "no «не известно · не известно»");
  assert.deepEqual(Object.values(LEAD_CHANNEL_BASES), ["по метке", "по ссылке", "со слов клиента", "исправлено", "не известно"]);
});

/* ---------------------------------------------------------------- честные числа */

test("honest numbers: «N из M», a percentage only from ten, «—» for an empty denominator", () => {
  assert.equal(shareText(7, 23), "7 из 23 · 30 %");
  assert.equal(shareText(3, 9), "3 из 9");
  assert.equal(shareText(1, 10), "1 из 10 · 10 %");
  assert.equal(shareText(0, 0), "—");
  assert.equal(shareText(0, 12), "0 из 12 · 0 %");
  assert.equal(shareText(210, 211), "210 из 211 · 99 %", "почти все — не «100 %»");
  assert.equal(shareText(1, 212), "1 из 212 · <1 %", "один из сотен — не «0 %»");
  assert.equal(shareText(12, 12), "12 из 12 · 100 %");
  assert.equal(formatMinor("120000", "USD"), "1 200 USD");
  assert.equal(formatMinor("120050", "KGS"), "1 200,50 KGS");
  assert.equal(formatMinor("5", "EUR"), "0,05 EUR");
  assert.equal(formatMinor("9007199254740993123", "USD").endsWith("USD"), true, "no precision loss on large amounts");
  assert.equal(formatPerLead(1500.4, "USD"), "15 USD");
  assert.equal(parseSpendAmount("1200"), 120000);
  assert.equal(parseSpendAmount("1 200,5"), 120050);
  assert.equal(parseSpendAmount("0,05"), 5);
  for (const bad of ["", "0", "0,00", "-5", "1,234", "abc", "1e3", "10000000000", "1.2.3"]) assert.equal(parseSpendAmount(bad), null, bad);
});

test("cost per lead: three levels, one currency, never a divided zero", () => {
  const overview = parseOverview(overviewJson());
  const cost = costPerLead(overview);
  assert.equal(cost.status, "single");
  assert.equal(cost.currency, "USD");
  // Меньше 10 заявок в знаменателе — только число заявок, цены нет (как у долей); от 10 — цена.
  assert.deepEqual(cost.levels.map((level) => [level.key, level.leads, level.perLeadMinor, level.fewLeads]), [
    ["tagged", 4, null, true], ["by_word", 6, null, true], ["with_unknown", 18, 120000 / 18, false],
  ]);
  const ten = overviewJson();
  ten.cohort.channels[0].leads = 10; ten.cohort.channels[5].leads = 8; ten.cohort.channels[2].leads = 5;
  ten.cohort.total = 23; ten.cohort.source_keys = { website: 11, instagram: 12 };
  assert.deepEqual(costPerLead(parseOverview(ten)).levels.map((level) => [level.leads, level.perLeadMinor, level.fewLeads]),
    [[4, null, true], [10, 12000, false], [18, 120000 / 18, false]], "ten leads is enough for a price, nine is not");
  // Нет заявок рекламы — знаменатель 0, «—», а не деление на ноль.
  const noAds = overviewJson();
  noAds.cohort.channels[0] = channelRow("instagram_ads");
  noAds.cohort.channels[2].leads = 11; noAds.cohort.channels[2].basis.referrer = 11;
  const empty = costPerLead(parseOverview(noAds));
  assert.deepEqual(empty.levels.map((level) => [level.leads, level.perLeadMinor, level.fewLeads]), [[0, null, false], [0, null, false], [12, 10000, false]]);
  // Расход в двух валютах: цена не считается, суммы не складываются.
  const mixed = overviewJson();
  mixed.spend.inside_totals = [{ currency: "KGS", amount_minor: "500000" }, { currency: "USD", amount_minor: "120000" }];
  assert.deepEqual(costPerLead(parseOverview(mixed)), { status: "mixed_currencies", currencies: ["KGS", "USD"] });
  // Нет расхода — нет цены; частично пересекающийся расход в цену не входит.
  const none = overviewJson();
  none.spend = { inside_period: [], inside_totals: [], partially_overlapping: [spendRow({ period_start: "2026-08-20" })] };
  assert.deepEqual(costPerLead(parseOverview(none)), { status: "no_spend" });
});

test("signals: only «spend and no leads for 3 days» and «unknown above 40% of 10+ leads»", () => {
  const overview = parseOverview(overviewJson());
  // 12 из 23 — больше 40 %, заявок хватает: сигнал есть.
  assert.deepEqual(marketingSignals(overview, { leads: 4, spendRows: 1 }).map((s) => s.key), ["unknown_share"]);
  assert.deepEqual(marketingSignals(overview, { leads: 0, spendRows: 1 }).map((s) => s.key), ["spend_without_leads", "unknown_share"]);
  // Узкий период не прочитан — сигнала «заявок нет» нет (не ноль).
  assert.deepEqual(marketingSignals(overview, null).map((s) => s.key), ["unknown_share"]);
  assert.deepEqual(marketingSignals(overview, { leads: 0, spendRows: 0 }).map((s) => s.key), ["unknown_share"], "no spend, no signal");
  const few = overviewJson();
  few.cohort.total = 9; few.cohort.open_count = 9; few.cohort.source_keys = { website: 9 }; few.cohort.totals.leads = 9;
  few.cohort.channels = few.cohort.channels.map((row) => channelRow(row.channel));
  few.cohort.channels[5] = channelRow("unknown", { leads: 9, basis: { utm: 0, referrer: 0, staff: 0, corrected: 0, unknown: 9 } });
  assert.deepEqual(marketingSignals(parseOverview(few), { leads: 1, spendRows: 1 }), [], "nine leads: counts only, no share signal");
  const edge = overviewJson();
  edge.cohort.channels[5].leads = 12; // 12 из 30 = ровно 40 % — не больше
  edge.cohort.total = 30; edge.cohort.totals.leads = 30; edge.cohort.channels[1] = channelRow("instagram", { leads: 7 });
  edge.cohort.source_keys = { website: 30 };
  assert.deepEqual(marketingSignals(parseOverview(edge), { leads: 1, spendRows: 1 }), []);
});

test("cabinet applications sit in «Не известно» but do not count as an unknown source", () => {
  const json = overviewJson();
  json.cohort.cabinet_forms = 5; json.cohort.source_keys = { website: 6, platform_application: 5, instagram: 12 };
  const overview = parseOverview(json);
  assert.deepEqual(unknownSource(overview), { unknown: 7, whole: 18 });
  // 12 из 23 дало бы сигнал; без анкет кабинета — 7 из 18, это 39 %, ниже порога.
  assert.deepEqual(marketingSignals(overview, { leads: 4, spendRows: 1 }), []);
  assert.deepEqual(marketingSignals(parseOverview(overviewJson()), { leads: 4, spendRows: 1 }).map((s) => s.key), ["unknown_share"]);
  assert.equal(costPerLead(overview).levels[2].leads, 6 + 7, "«включая неизвестные» counts the unknown without cabinet applications");
});

test("addresses carry period and filter keys only: no names, phones or cursor", () => {
  assert.equal(marketingHref({ view: "overview", period: { key: "month" } }), "/marketing");
  assert.equal(marketingHref({ view: "leads", period: { key: "week" } }), "/marketing?view=leads&period=week");
  const filters = parseMarketingLeadFilters({ channel: "unknown", stage: "closed", campaign: "Лето", contract: "yes", unknown: "1", no_owner: "1" });
  assert.deepEqual(marketingLeadFilterParams(filters), { channel: "unknown", campaign: "Лето", stage: "closed", contract: "yes", unknown: "1", no_owner: "1" });
  const href = marketingHref({ view: "leads", period: { key: "custom", from: FROM, to: TO }, filters });
  assert.match(href, /^\/marketing\?view=leads&period=custom&from=2026-09-01&to=2026-09-30&/u);
  assert.doesNotMatch(href, /cursor|name|phone|lead_id|%2B|\+996/u);
  // Неизвестное значение фильтра — «нет фильтра», а не расширение запроса.
  assert.deepEqual(parseMarketingLeadFilters({ channel: "facebook", stage: "won", campaign: "x".repeat(101), contract: "maybe" }),
    { channel: null, campaign: null, stage: null, hasContract: null, unknownOnly: false, noOwner: false });
  assert.equal(parseMarketingView("leads"), "leads");
  assert.equal(parseMarketingView("instagram"), "overview");
  assert.equal(shiftIsoDate("2026-03-01", -2), "2026-02-27");
  assert.equal(stageWord("closed", "disqualified", {}), "Отказ");
  assert.equal(stageWord("closed", "archived", {}), "В архиве");
  assert.equal(stageWord("qualified", "open", { qualified: "Квалифицирован" }), "Квалифицирован");
});

/* ---------------------------------------------------------------- вывод и действия */

test("«Откуда узнал» in Lead 360: label and basis from the read, a quiet correction for those who may edit", () => {
  const load = loader({
    "@/lib/platform-lead-channel-actions": { correctLeadChannelAction: async () => ({ status: "unavailable" }) },
  });
  const { LeadChannelCorrection } = load("src/components/staff/profile/LeadChannelCorrection.tsx");
  const html = renderToStaticMarkup(createElement(LeadChannelCorrection, { leadId: LEAD, requestId: "70000000-0000-4000-8000-000000000001", current: "unknown" }));
  const options = [...html.matchAll(/<option value="([a-z_]+)"[^>]*>([^<]+)<\/option>/gu)].map((m) => [m[1], m[2]]);
  assert.deepEqual(options, Object.entries(LEAD_CHANNELS));
  assert.match(html, /<option value="unknown" selected="">Не известно<\/option>/u);
  assert.match(html, /name="lead_id" value="30000000-0000-4000-8000-000000000001"/u);
  assert.match(html, /<button[^>]*disabled=""[^>]*>Сохранить<\/button>/u, "saving waits for a different choice");
  assert.doesNotMatch(html, RED_ACTION, "no red button in the lead card");
  const lead = read("src/components/staff/profile/LeadWorkParts.tsx");
  assert.match(lead, /<Fact term="Откуда узнал">\{input\.channel\}<\/Fact>/u);
  const fact = read("src/components/staff/profile/LeadChannelFact.tsx");
  assert.match(fact, /readLeadChannel\(actor, leadId\)/u);
  assert.match(fact, /!isStaffPreview\(actor\) && staffHasPermission\(actor, "lead\.sales\.workflow\.manage"\)/u);
});

test("recordLeadTouch refuses role preview and a missing right in the data layer, before any RPC", async () => {
  const calls = [];
  const client = { schema: () => ({ rpc: async (name) => { calls.push(name); return { data: null, error: { code: "XX000", message: "x" } }; } }) };
  const { recordLeadTouch } = loader({ "../supabase/server.ts": { createSupabaseServerClient: async () => client } })("src/lib/v3/lead-channel-source.ts");
  const input = { leadId: LEAD, channel: "other", kind: "staff_correction", requestId: "70000000-0000-4000-8000-000000000001" };
  const manager = { ...admin, permissionKeys: ["lead.sales.workflow.manage"] };
  assert.deepEqual(await recordLeadTouch({ ...manager, presentationRole: "sales" }, input), { status: "forbidden" }, "role preview");
  assert.deepEqual(await recordLeadTouch({ ...manager, systemRole: null, permissionKeys: ["lead.read"] }, input), { status: "forbidden" }, "no right");
  assert.deepEqual(calls, [], "neither reaches the database");
  assert.deepEqual(await recordLeadTouch(manager, input), { status: "unavailable" });
  assert.deepEqual(calls, ["record_lead_touch"]);
});

test("the staff_manual touch id is bound to the form request and the lead: a retry repeats it, another lead gets its own", () => {
  const { leadTouchRequestId } = loader({ "../supabase/server.ts": { createSupabaseServerClient: async () => ({}) } })("src/lib/v3/lead-channel-source.ts");
  const form = "70000000-0000-4000-8000-000000000001", other = "30000000-0000-4000-8000-000000000002";
  const id = leadTouchRequestId(form, "staff_manual", LEAD);
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u);
  assert.equal(leadTouchRequestId(form.toUpperCase(), "staff_manual", LEAD.toUpperCase()), id, "the same submission maps to the same touch");
  // «duplicate» не оставляет квитанции формы: та же форма может создать другого лида — у него своё касание.
  assert.notEqual(leadTouchRequestId(form, "staff_manual", other), id);
  assert.notEqual(leadTouchRequestId(form, "staff_correction", LEAD), id);
});

// Браузерное доказательство (React 19 в Chromium): node tests/e2e/requests-static-render.cjs --channel-spend-forms <dir>.
test("the correction form is not a React form action, so no automatic form reset can swap the chosen channel", () => {
  const source = read("src/components/staff/profile/LeadChannelCorrection.tsx");
  assert.doesNotMatch(source, /<form action=/u);
  assert.match(source, /event\.preventDefault\(\);\s*const form = new FormData\(event\.currentTarget\);\s*startTransition\(\(\) => action\(form\)\);/u);
  assert.match(source, /<select name="channel" value=\{choice\}/u);
  assert.match(source, /setSavedChannel\(result\.read\.channel\)/u);
  assert.match(source, /disabled=\{pending \|\| choice === saved\}/u, "«Сохранить» compares with what is saved now, not with what the card opened with");
});

test("spend actions validate on the server and refuse role preview; the minor amount is exact", async () => {
  const added = [], cancelled = [];
  let preview = false;
  const load = loader({
    "next/cache": { revalidatePath() {} },
    "./platform-guards": { requirePlatformStaffActor: async () => ({ organizationId: ORG }) },
    "./v3/marketing-source": {
      canUseMarketing: () => !preview,
      addMarketingSpend: async (_actor, input) => { added.push(input); return { status: "saved" }; },
      cancelMarketingSpend: async (_actor, input) => { cancelled.push(input); return { status: "cancelled" }; },
      readMarketingLeads: async () => ({ status: "unavailable" }),
    },
  });
  const actions = load("src/lib/platform-marketing-actions.ts");
  const rid = "50000000-0000-4000-8000-000000000001";
  const form = (over = {}) => {
    const data = new FormData();
    for (const [key, value] of Object.entries({ request_id: rid, period_start: "2026-09-01", period_end: "2026-09-30", amount: "1 200,5", currency: "USD", campaign: " Лето ", note: "", ...over })) data.set(key, value);
    return data;
  };
  const idle = { status: "idle", requestId: rid };
  assert.deepEqual(await actions.addMarketingSpendAction(idle, form()), { status: "saved", requestId: rid });
  assert.deepEqual(added, [{ requestId: rid, periodStart: "2026-09-01", periodEnd: "2026-09-30", amountMinor: 120050, currency: "USD", campaign: "Лето", note: null }]);
  for (const bad of [{ amount: "0" }, { amount: "1,234" }, { currency: "GBP" }, { currency: "usd" }, { period_start: "2026-10-01" }, { period_start: "2026-02-30" },
    { period_start: "2025-01-01", period_end: "2026-09-30" }, { campaign: "x".repeat(101) }, { note: "y".repeat(501) }, { campaign: "a\u0000b" }, { request_id: "nope" }]) {
    assert.equal((await actions.addMarketingSpendAction(idle, form(bad))).status, "invalid", JSON.stringify(bad));
  }
  assert.equal(added.length, 1, "nothing invalid reaches the database");
  const cancel = (over = {}) => { const data = new FormData(); data.set("request_id", rid); data.set("spend_id", SPEND_ID); for (const [k, v] of Object.entries(over)) data.set(k, v); return data; };
  assert.equal((await actions.cancelMarketingSpendAction({ status: "idle", requestId: rid }, cancel())).status, "cancelled");
  assert.deepEqual(cancelled, [{ requestId: rid, spendId: SPEND_ID }]);
  assert.equal((await actions.cancelMarketingSpendAction({ status: "idle", requestId: rid }, cancel({ spend_id: "x" }))).status, "invalid");
  preview = true;
  assert.equal((await actions.addMarketingSpendAction(idle, form())).status, "forbidden");
  assert.equal((await actions.cancelMarketingSpendAction({ status: "idle", requestId: rid }, cancel())).status, "forbidden");
  assert.deepEqual(await actions.loadMoreMarketingLeadsAction({ from: FROM, to: TO, channel: null, campaign: null, stage: null, hasContract: null, unknownOnly: false, noOwner: false, cursor: { createdAt: "2026-09-20T05:30:00+00:00", id: LEAD } }), { status: "denied" });
  assert.equal(added.length, 1);
  assert.equal(cancelled.length, 1);
});

test("«Показать ещё» re-validates its input: odd periods, filters and cursors never reach the read", async () => {
  const reads = [];
  const load = loader({
    "next/cache": { revalidatePath() {} },
    "./platform-guards": { requirePlatformStaffActor: async () => ({ organizationId: ORG }) },
    "./v3/marketing-source": { canUseMarketing: () => true, readMarketingLeads: async (...args) => { reads.push(args); return { status: "unavailable" }; } },
  });
  const { loadMoreMarketingLeadsAction } = load("src/lib/platform-marketing-actions.ts");
  const good = { from: FROM, to: TO, channel: "unknown", campaign: null, stage: "closed", hasContract: false, unknownOnly: true, noOwner: false, cursor: { createdAt: "2026-09-20T05:30:00.5+00:00", id: LEAD } };
  await loadMoreMarketingLeadsAction(good);
  assert.equal(reads.length, 1);
  assert.deepEqual(reads[0].slice(1), [{ from: FROM, to: TO }, { channel: "unknown", campaign: null, stage: "closed", hasContract: false, unknownOnly: true, noOwner: false }, { createdAt: "2026-09-20T05:30:00.5+00:00", id: LEAD }]);
  for (const bad of [{ from: "2020-01-01" }, { to: "2026-02-30" }, { from: "2026-10-01", to: "2026-09-01" }, { channel: "facebook" }, { stage: "won" },
    { cursor: { createdAt: "yesterday", id: LEAD } }, { cursor: { createdAt: "2026-09-20T05:30:00+00:00", id: "x" } }, { campaign: "z".repeat(101) }, { unknownOnly: "1" }]) {
    assert.deepEqual(await loadMoreMarketingLeadsAction({ ...good, ...bad }), { status: "unavailable" }, JSON.stringify(bad));
  }
  assert.equal(reads.length, 1, "invalid input never reaches the read");
  await loadMoreMarketingLeadsAction({ ...good, stage: "unsorted" });
  assert.equal(reads[1][2].stage, "unsorted", "«Неразобранное» — тоже значение фильтра");
});

/* ---------------------------------------------------------------- обзор: окно периода, что на плитках и что сделать */

test("«Этот месяц» — календарный, «Прошлый месяц» — предыдущий; остальные окна те же, что у «Отчётов»", () => {
  assert.deepEqual(previousMonthRange("2026-03-31"), { from: "2026-02-01", to: "2026-02-28" });
  assert.deepEqual(previousMonthRange("2028-03-01"), { from: "2028-02-01", to: "2028-02-29" }, "високосный февраль");
  assert.deepEqual(previousMonthRange("2027-01-15"), { from: "2026-12-01", to: "2026-12-31" }, "через Новый год");
  const base = (key) => ({ key, from: "2026-12-02", to: "2026-12-31", today: "2026-12-31" });
  const { resolveMarketingPeriod, MARKETING_PERIODS } = loader({ "@/lib/v3/funnel-source": { resolvePeriod: (raw) => base(raw.period ?? "month") } })("src/lib/v3/marketing-period.ts");
  const window = (raw) => { const { key, from, to } = resolveMarketingPeriod(raw); return [key, from, to]; };
  assert.deepEqual(window({}), ["month", "2026-12-01", "2026-12-31"], "расход за декабрь не выпадает из окна на следующий день");
  assert.deepEqual(window({ period: "last_month" }), ["last_month", "2026-11-01", "2026-11-30"]);
  assert.deepEqual(window({ period: "week" }), ["week", "2026-12-02", "2026-12-31"], "прочие окна отдаются как есть");
  assert.deepEqual(MARKETING_PERIODS.map((one) => one.key), ["today", "yesterday", "week", "month", "last_month", "custom"]);
});

test("крупная цена лида — по всем лидам рекламы, а если их мало, вместе с неизвестными; без расхода и в двух валютах её нет", () => {
  const headline = (json) => priceHeadline(costPerLead(parseOverview(json)));
  assert.equal(headline(overviewJson()).level.key, "with_unknown", "лидов рекламы 6 — мало, остаётся нижняя граница");
  const withAds = (over) => {
    const json = overviewJson();
    json.cohort.channels[0] = channelRow("instagram_ads", over);
    const total = over.leads + 5 + 12;
    Object.assign(json.cohort, { total, source_keys: { website: total - 12, instagram: 12 } });
    json.cohort.totals.leads = total;
    return headline(json).level;
  };
  assert.deepEqual([withAds({ leads: 10, basis: { utm: 4, referrer: 0, staff: 6, corrected: 0, unknown: 0 } }).key], ["by_word"]);
  const mostlyTagged = withAds({ leads: 14, basis: { utm: 11, referrer: 0, staff: 3, corrected: 0, unknown: 0 } });
  assert.deepEqual([mostlyTagged.key, mostlyTagged.leads], ["by_word", 14], "11 с меткой — только часть лидов рекламы: цена по ним была бы завышена");
  const mixed = overviewJson();
  mixed.spend.inside_totals = [{ currency: "KGS", amount_minor: "500000" }, { currency: "USD", amount_minor: "120000" }];
  assert.equal(headline(mixed), null);
  const none = overviewJson();
  none.spend = { inside_period: [], inside_totals: [], partially_overlapping: [] };
  assert.equal(headline(none), null);
});

test("расход за часть периода называется датами, а следующая запись предлагается со следующего дня", () => {
  const range = { from: FROM, to: TO };
  const spend = (...rows) => {
    const json = overviewJson();
    json.spend = { inside_period: rows.map(([period_start, period_end], index) => spendRow({ id: `20000000-0000-4000-8000-00000000000${index + 1}`, period_start, period_end })), inside_totals: rows.length ? [{ currency: "USD", amount_minor: String(rows.length * 120000) }] : [], partially_overlapping: [] };
    return parseOverview(json);
  };
  assert.equal(spendCoverage(spend(), range), null);
  assert.equal(nextSpendStart(spend(), range), FROM);
  assert.deepEqual(spendCoverage(spend([FROM, TO]), range), { from: FROM, to: TO, contiguous: true, full: true });
  const firstHalf = spend([FROM, "2026-09-15"]);
  assert.deepEqual(spendCoverage(firstHalf, range), { from: FROM, to: "2026-09-15", contiguous: true, full: false });
  assert.equal(nextSpendStart(firstHalf, range), "2026-09-16", "иначе вторая запись посчитала бы те же дни дважды");
  assert.deepEqual(spendCoverage(spend(["2026-09-16", TO], [FROM, "2026-09-15"]), range), { from: FROM, to: TO, contiguous: true, full: true }, "встык — период покрыт целиком");
  assert.deepEqual(spendCoverage(spend([FROM, "2026-09-10"], ["2026-09-20", TO]), range), { from: FROM, to: TO, contiguous: false, full: false }, "дыра в середине");
  assert.equal(nextSpendStart(spend([FROM, TO]), range), FROM, "период покрыт — даты берутся из периода");
});

test("канал связи — словом, а не ключом; два WhatsApp складываются в одну строку", () => {
  const { connectionWord, ofLeadsWord } = loader({})("src/components/staff/marketing-next/marketing-next-format.ts");
  assert.deepEqual(contactGroups({ whatsapp: 2, whatsapp_manual: 3, instagram: 4, sales_new_magic: 1, website: 0 }, connectionWord), [
    { label: "WhatsApp", leads: 5 }, { label: "Instagram Direct", leads: 4 }, { label: "Другой источник", leads: 1 },
  ]);
  assert.equal(connectionWord("platform_application"), "Анкета в Портале");
  assert.deepEqual([1, 4, 11, 21, 210].map(ofLeadsWord), ["1 лида", "4 лидов", "11 лидов", "21 лида", "210 лидов"], "после «у» — родительный");
});

test("расход считается записанным, даже когда запись только пересекает период; пустым период делают только нули везде", () => {
  const empty = overviewJson();
  empty.spend = { inside_period: [], inside_totals: [], partially_overlapping: [] };
  assert.equal(hasSpendRecords(parseOverview(empty)), false);
  const partial = overviewJson();
  partial.spend = { inside_period: [], inside_totals: [], partially_overlapping: [spendRow({ period_start: "2026-08-20" })] };
  assert.equal(hasSpendRecords(parseOverview(partial)), true);
  assert.equal(isEmptyOverview(parseOverview(overviewJson())), false);
});

/** Обзор с настоящими виджетами; действия сервера подменены, разметка — та же, что увидит администратор. */
function renderOverview(json, over = {}) {
  const load = loader({ "@/lib/platform-marketing-actions": { addMarketingSpendAction: async () => ({}), cancelMarketingSpendAction: async () => ({}), loadMoreMarketingLeadsAction: async () => ({}) } });
  const body = {
    kind: "overview", read: { status: "available", overview: parseOverview(json) }, recent: null, range: { from: FROM, to: TO }, rangeLabel: "1 сен — 30 сен",
    retryHref: "/marketing", unknownHref: "/marketing?view=leads&unknown=1", leadsHref: "/marketing?view=leads", contractLeadsHref: "/marketing?view=leads&contract=yes",
    channelsHref: "/marketing?view=channels", lastMonthHref: "/marketing?period=last_month", addId: SPEND_ID, quickId: LEAD, cancelIds: {}, ...over,
  };
  return renderToStaticMarkup(createElement(load("src/components/staff/marketing-next/OverviewNext.tsx").OverviewNext, { body }));
}
const noSpend = (json) => ({ ...json, spend: { inside_period: [], inside_totals: [], partially_overlapping: [] } });

test("расхода нет — записывается в один шаг из «Что сделать», даты берутся из периода; есть — короткой формы нет", () => {
  const html = renderOverview(noSpend(overviewJson()));
  const form = html.match(/<form[^>]*data-testid="marketing-quick-spend"[\s\S]*?<\/form>/u)?.[0] ?? assert.fail("короткая форма расхода");
  const value = (name) => form.match(new RegExp(`name="${name}"[^>]*value="([^"]*)"`, "u"))?.[1];
  assert.deepEqual([value("period_start"), value("period_end"), value("campaign"), value("note"), value("request_id")], [FROM, TO, "", "", LEAD]);
  assert.match(form, /name="amount"/u);
  assert.match(form, /<select[^>]*name="currency"/u);
  assert.doesNotMatch(html, /data-testid="marketing-spend"/u, "пустой карточки расхода нет");
  assert.match(html, /data-testid="marketing-tiles"/u);
  const recorded = renderOverview(overviewJson());
  assert.doesNotMatch(recorded, /data-testid="marketing-quick-spend"/u);
  assert.match(recorded, /data-testid="marketing-spend"/u);
});

test("пустой период — одна фраза и переход в прошлый месяц, без плиток и форм; сбой чтения — «Повторить», а не нули", () => {
  const zero = noSpend(overviewJson());
  zero.cohort = { total: 0, open_count: 0, cabinet_forms: 0, source_keys: {}, repeat_submissions: 0,
    totals: { leads: 0, qualified: 0, handed_off: 0, contract: 0, contract_linked: 0, paid: 0, paid_without_amount: 0 },
    channels: zero.cohort.channels.map((row) => channelRow(row.channel)) };
  zero.sales = { total: 0, channels: zero.sales.channels.map((row) => saleRow(row.channel)), reconciliation: { by_channel_plus_without_lead: 0, report_sales: 0, difference: 0, matches: true } };
  const html = renderOverview(zero);
  assert.match(html, /data-testid="marketing-empty"/u);
  assert.match(html, /href="\/marketing\?period=last_month"/u);
  assert.match(html, /<button[^>]*>(?:(?!<\/button>)[\s\S])*Записать расход/u, "расход записывается и за пустой период: реклама могла никого не привести");
  assert.doesNotMatch(html, /marketing-tiles|marketing-quick-spend|marketing-todo|marketing-contacts|marketing-spend/u);
  assert.doesNotMatch(renderOverview(zero, { lastMonthHref: null }), /last_month/u, "в «Прошлом месяце» перехода на него нет");
  const failed = renderOverview(overviewJson(), { read: { status: "unavailable" } });
  assert.match(failed, /<a[^>]*href="\/marketing"[^>]*>Повторить<\/a>/u);
  assert.doesNotMatch(failed, /marketing-tiles|marketing-quick-spend/u);
});

test("расход записан за часть периода — на плитках названы даты, а цена предупреждает, что расход не за все дни", () => {
  const json = overviewJson();
  json.spend = { inside_period: [spendRow({ period_end: "2026-09-10" })], inside_totals: [{ currency: "USD", amount_minor: "120000" }], partially_overlapping: [] };
  const tiles = renderOverview(json).match(/data-testid="marketing-tiles"[\s\S]*?(?=data-testid="marketing-todo"|$)/u)?.[0] ?? assert.fail("плитки");
  assert.match(tiles, /только за 01\.09–10\.09/u);
  assert.match(tiles, /расход неполный/u);
  assert.match(tiles, /Цена лида, не меньше/u, "лидов рекламы 6, неизвестные уже в знаменателе — цена не ниже показанной");
  assert.doesNotMatch(renderOverview(overviewJson()), /расход неполный|только за /u, "весь период покрыт — о расходе оговорок нет");
});

test("«не меньше» — только когда настоящая цена не может быть ниже: неизвестные в знаменателе или их нет", () => {
  // Расход записан за 01.09–10.09, то есть настоящий не меньше. Лидов рекламы `ads`, без известного источника — `unknown`.
  const withLeads = (ads, unknown) => {
    const json = overviewJson();
    json.cohort.channels[0] = channelRow("instagram_ads", { leads: ads, basis: { utm: 0, referrer: 0, staff: ads, corrected: 0, unknown: 0 } });
    json.cohort.channels[5] = channelRow("unknown", { leads: unknown, basis: { utm: 0, referrer: 0, staff: 0, corrected: 0, unknown } });
    const total = ads + 5 + unknown;
    Object.assign(json.cohort, { total, open_count: total, source_keys: { website: total } });
    json.cohort.totals.leads = total;
    json.spend = { inside_period: [spendRow({ period_end: "2026-09-10" })], inside_totals: [{ currency: "USD", amount_minor: "120000" }], partially_overlapping: [] };
    return json;
  };
  const rule = (ads, unknown, spendIncomplete) => {
    const overview = parseOverview(withLeads(ads, unknown));
    const { level } = priceHeadline(costPerLead(overview));
    return [level.key, level.leads, priceIsFloor(overview, level, spendIncomplete)];
  };
  assert.deepEqual(rule(12, 20, true), ["by_word", 12, false], "часть из 20 неизвестных могла прийти из рекламы: цена может быть и ниже");
  assert.deepEqual(rule(12, 0, true), ["by_word", 12, true], "неизвестных нет, а расход не меньше записанного");
  assert.deepEqual(rule(12, 0, false), ["by_word", 12, false], "расход полный — это сама цена, а не граница");
  assert.deepEqual(rule(6, 12, true), ["with_unknown", 18, true]);
  assert.deepEqual(rule(6, 12, false), ["with_unknown", 18, true], "все неизвестные уже в знаменателе");
  const tiles = renderOverview(withLeads(12, 20)).match(/data-testid="marketing-tiles"[\s\S]*?(?=data-testid="marketing-todo"|$)/u)?.[0] ?? assert.fail("плитки");
  assert.doesNotMatch(tiles, /не меньше/u);
  assert.match(tiles, /расход неполный/u);
});

test("«Расход записан» — только пока запись задевает период: после «Отменить» и дат вне периода снова короткая форма", () => {
  const view = (spend, saved) => {
    const json = overviewJson();
    if (spend) json.spend = spend;
    return spendTodo(parseOverview(json), saved);
  };
  const none = { inside_period: [], inside_totals: [], partially_overlapping: [] };
  const partial = { inside_period: [], inside_totals: [], partially_overlapping: [spendRow({ period_start: "2026-08-20" })] };
  assert.equal(view(null, true), "recorded");
  assert.equal(view(null, false), null, "расход уже записан — пункта нет");
  assert.equal(view(partial, true), "recorded", "запись заходит за край, но период задевает");
  assert.equal(view(none, true), "form", "запись отменена или сделана на другие даты");
  assert.equal(view(none, false), "form");
});

test("«Лиды»: все прочитанные строки стоят в таблице сразу — «Показать ещё» не добавляет невидимые", () => {
  const load = loader({
    "@/lib/platform-marketing-actions": { loadMoreMarketingLeadsAction: async () => ({}) },
    "@/components/staff/profile/LeadChannelCorrection": { LeadChannelCorrection: () => null },
  });
  const rows = Array.from({ length: 60 }, (_, index) => leadRow({ lead_id: `30000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`, name: `Лид Проверочный ${index + 1}` }));
  const page = parseLeads(leadsJson(rows, { total: 60 }), 60);
  const body = { kind: "leads", read: { status: "available", page }, period: { key: "month", from: FROM, to: TO }, filters: NO_FILTERS, retryHref: "/marketing", clearHref: "/marketing?view=leads" };
  const html = renderToStaticMarkup(createElement(load("src/components/staff/marketing-next/LeadsNext.tsx").LeadsNext, { body }));
  for (const index of [1, 26, 60]) assert.ok(html.includes(`Лид Проверочный ${index}<`), `строка ${index} в таблице`);
});
