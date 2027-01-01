// «Финансы» с вкладками (решение владельца 06.11.2026): «Отчёт продаж» переехал с `/main?view=sales` во вкладку «Финансы»,
// рядом «Финансовый отчёт» (Looker Studio) и «Долги студентов» (миграция 332). Проверяется: какие вкладки видит каждая роль и что
// продажник не получает ни финансовых вкладок, ни их адресов; «Нет доступа» просмотру роли и остальным; переход со старого адреса;
// строгий разбор ответа «Долгов»; чтение через функцию базы; сводка по менеджерам и подсветка долга в таблице продаж.
// Все данные синтетические (выдуманные имена и суммы): репозиторий публичный. Сами функции базы — supabase/tests/platform_student_debts.sql.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

import { isStaffPreview, staffCanAccessRoute, staffCanExpensesTab, staffCanFinanceTabHint, staffCanSalesTab } from "../src/lib/platform-access.ts";
import { salesDynamicsCarry, salesDynamicsHref, salesReportRedirectHref } from "../src/lib/sales-register-navigation.ts";
import { parseStudentDebts } from "../src/lib/student-debts-contract.ts";

const require = createRequire(import.meta.url);
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

/** Мини-загрузчик TS/TSX: границы сервера подменяются явно (`overrides` — по тексту импорта). */
function loader(overrides = {}) {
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

const sharedLoad = loader({});
const { salesExcelSummary, salesManagerKey } = sharedLoad("src/lib/sales-excel-summary.ts");
const { salesSheetData } = sharedLoad("src/components/staff/sales-next/sales-next-excel.ts");
const { parseSalesEvoRates, parseSalesEvoRatesUpdatedAt, parseSalesRateInput, salesConvertMinor, salesRateText } = sharedLoad("src/lib/sales-evo-rate.ts");
const { salesRateDoubt } = sharedLoad("src/components/staff/sales-next/sales-rate-check.ts");
const { salesRowData } = sharedLoad("src/components/staff/sales-next/sales-next-rows.ts");

const ORG = "10000000-0000-4000-8000-000000000332";
const CASE_A = "32000000-0000-4000-8000-00000000000a";
const CASE_B = "32000000-0000-4000-8000-00000000000b";
const SALE_A = "32000000-0000-4000-8000-0000000000c1";
const SALE_B = "32000000-0000-4000-8000-0000000000c2";
const base = { organizationId: ORG, presentationRole: null, platformAccessVersion: 1, assignments: [] };
const admin = { ...base, systemRole: "admin", permissionKeys: [] };
// Бухгалтер только с finance.read.full: финансовые вкладки есть, «Отчёта продаж» нет (права на записи нет). Бухгалтер с чтением записей — оба.
const accountant = { ...base, systemRole: "staff", permissionKeys: ["finance.read.full"] };
const accountantWithRegister = { ...base, systemRole: "staff", permissionKeys: ["finance.read.full", "sales.register.read"] };
const salesperson = { ...base, systemRole: "staff", permissionKeys: ["lead.read", "lead.sales.workflow.manage", "sales.register.read", "sales.register.manage", "finance.read.summary"] };
const admissionsLead = { ...base, systemRole: "staff", permissionKeys: ["lead.read", "case.read.full", "knowledge.read.approved"] };
const nobody = { ...base, systemRole: "staff", permissionKeys: ["knowledge.read.approved"] };
const connected = { status: "available", link: { reportKey: "finance", configured: false, reportId: null, pageId: null, version: 0, updatedAt: null } };

async function financePage(actor, tab, { financeRead = connected, debts = { status: "denied" } } = {}) {
  const reads = []; const debtReads = [];
  const SalesTabView = () => null;
  const ExpensesTabView = () => null;
  const load = loader({
    "@/lib/platform-guards": { requireV3PageActor: async () => actor },
    "@/lib/v3/report-links-source": { readReportLink: async () => { reads.push(1); return financeRead; } },
    "@/lib/v3/student-debts-source": { readStudentDebts: async () => { debtReads.push(1); return debts; } },
    "@/lib/v3/month-received-source": { readMonthReceived: async () => ({ status: "denied" }) },
    "@/lib/v3/finance-dashboard-source": { readFinanceSchedule: async () => ({ status: "denied" }) },
    "@/lib/v3/onec-export-source": { readOnecStatus: async () => ({ status: "denied" }) },
    "@/lib/v3/onec-export-actions": { exportOnecAction: async () => ({}), downloadOnecAction: async () => ({}) },
    "@/components/staff/sales-next/SalesTabView": { SalesTabView },
    "@/components/staff/finance-next/expenses/ExpensesTabView": { ExpensesTabView },
  });
  const element = await load("src/app/(staff)/finance/page.tsx").default({ searchParams: Promise.resolve(tab === null ? {} : { tab }) });
  const sales = element.type === SalesTabView;
  const expenses = element.type === ExpensesTabView;
  const tabs = element.props.tabs ? renderToStaticMarkup(element.props.tabs) : "";
  const html = sales || expenses ? "" : renderToStaticMarkup(createElement(load("src/components/staff/finance-next/FinanceNextPage.tsx").FinanceNextPage, element.props));
  return { sales, tabs, html, reads, debtReads, element, ExpensesTabView };
}
const labels = (tabs) => [...tabs.matchAll(/<a [^>]*>([^<]+)<\/a>/gu)].map((match) => match[1].trim());

test("a salesperson sees only «Отчёт продаж»: no finance tab, no finance or debts link, `?tab=` of a closed tab opens the first open one, the database is not asked", async () => {
  for (const tab of [null, "sales", "finance", "debts", "unknown"]) {
    const page = await financePage(salesperson, tab);
    assert.equal(page.sales, true, `tab=${tab}`);
    assert.deepEqual(labels(page.tabs), ["Отчёт продаж"], `tab=${tab}`);
    assert.doesNotMatch(page.tabs, /tab=finance|tab=debts|Финансовый отчёт|Долги студентов/u, `tab=${tab}`);
    assert.deepEqual(page.reads, [], `tab=${tab}: no finance read for a role without finance.read.full`);
    assert.deepEqual(page.debtReads, [], `tab=${tab}: no debts read`);
  }
});

test("the Admin and an accountant who reads the register see the three reports and «Расходы» (the Admin also «Главное» and «Отчёт поступления»), the debts live inside «Финансовый отчёт», old addresses still open", async () => {
  for (const actor of [accountantWithRegister, admin]) {
    const first = await financePage(actor, actor === admin ? "sales" : null);
    assert.equal(first.sales, true);
    // «Главное» и «Отчёт поступления» видит только настоящий Admin (16.12.2026: три отчёта — продаж, поступления, финансовый).
    assert.deepEqual(labels(first.tabs), [...(actor === admin ? ["Главное"] : []), "Отчёт продаж", ...(actor === admin ? ["Отчёт поступления"] : []), "Финансовый отчёт", "Расходы"]);
    assert.match(first.tabs, /<a aria-current="page"[^>]*href="\/finance\?tab=sales"/u);
    assert.doesNotMatch(first.tabs, /Долги студентов|Отделы|tab=debts|tab=departments/u);
    for (const tab of ["finance", "debts"]) {
      const finance = await financePage(actor, tab, { debts: { status: "available", debts: { rows: [], totals: [], rowCount: 0, truncated: false } } });
      assert.match(finance.html, /Отчёт ещё не подключён\./u, `tab=${tab}`);
      assert.match(finance.html, /aria-current="page"[^>]*>Финансовый отчёт</u, `tab=${tab}: the old debts address opens the finance report`);
      assert.match(finance.html, /<h2[^>]*>Долги студентов<\/h2>/u, `tab=${tab}`);
      assert.match(finance.html, /Долгов нет\./u, `tab=${tab}`);
      assert.deepEqual(finance.debtReads, [1], `tab=${tab}`);
    }
  }
});

test("on «Финансовый отчёт» each block says its own source: the Google report is not from the CRM, the debts below are", async () => {
  const debts = { status: "available", debts: { rows: [], totals: [], rowCount: 0, truncated: false } };
  const { html } = await financePage(accountant, "finance", { debts });
  const report = html.indexOf('data-testid="v3-looker-report-finance"');
  const below = html.indexOf('id="debts"');
  const google = html.indexOf("из Google Таблицы финансиста, а не из CRM");
  // С 31.12 сверху дашборд из CRM: долги стоят выше отчёта Google.
  assert.ok(below > 0 && report > below, "the debts, then the report block");
  assert.ok(google > report, "the Google caption stands inside the report block, not over the whole tab");
  assert.equal(html.lastIndexOf("а не из CRM"), html.indexOf("а не из CRM"), "said once");
  const crm = html.indexOf("Цифры — из CRM");
  assert.ok(crm > below && crm < report, "the debts block says its figures are from the CRM");
  // Долги не прочитались — о цифрах, которых нет, ничего не говорится.
  const failed = await financePage(accountant, "finance", { debts: { status: "unavailable" } });
  assert.doesNotMatch(failed.html, /Цифры — из CRM/u);
});

test("an accountant with only finance.read.full sees «Финансовый отчёт» with the debts inside and «Расходы», never on a dead end", async () => {
  for (const tab of [null, "sales", "debts", "unknown"]) {
    const page = await financePage(accountant, tab);
    assert.equal(page.sales, false, `tab=${tab}: no sales tab, no «Нет доступа к отчёту продаж»`);
    assert.deepEqual(labels(page.tabs), ["Финансовый отчёт", "Расходы"], `tab=${tab}`);
    assert.match(page.html, /aria-current="page"[^>]*>Финансовый отчёт</u, `tab=${tab}: the default is the first usable tab`);
    assert.match(page.html, /Отчёт ещё не подключён\./u, `tab=${tab}`);
    assert.doesNotMatch(page.tabs, /tab=sales|Отчёт продаж|Отчёт поступления/u);
  }
  const debts = await financePage(accountant, "finance", { debts: { status: "available", debts: { rows: [], totals: [], rowCount: 0, truncated: false } } });
  assert.match(debts.html, /Долгов нет\./u);
});

test("«Расходы»: «Расходы компании: вносить и отменять» alone opens just that tab; without the finance right or with a refused scope there is none", async () => {
  const keeper = { ...base, systemRole: "staff", permissionKeys: ["finance.expenses.manage"] };
  assert.equal(staffCanAccessRoute(keeper, "/finance"), true);
  assert.equal(staffCanExpensesTab({ ...admin, presentationRole: "sales" }), false, "role preview sees none");
  for (const tab of [null, "expenses", "finance", "sales"]) {
    const page = await financePage(keeper, tab, { financeRead: { status: "denied" } });
    assert.deepEqual(labels(page.tabs), ["Расходы"], `tab=${tab}`);
    assert.equal(page.element.type, page.ExpensesTabView, `tab=${tab}: the default is the journal`);
    assert.deepEqual(page.reads, [], "no finance read for a role without finance.read.full");
    assert.deepEqual(page.debtReads, []);
  }
  const both = await financePage(accountant, "expenses");
  assert.equal(both.element.type, both.ExpensesTabView);
  const refused = await financePage(accountantWithRegister, "expenses", { financeRead: { status: "denied" } });
  assert.deepEqual(labels(refused.tabs), ["Отчёт продаж"], "a refused scope of finance.read.full has no journal");
  const seller = await financePage(salesperson, "expenses");
  assert.equal(seller.sales, true);
  assert.deepEqual(labels(seller.tabs), ["Отчёт продаж"]);
});

test("a holder of finance.read.full whose scope the database refuses (own, direction, ...) keeps only «Отчёт продаж» if she reads the register, otherwise nothing: no menu item, «Нет доступа»", async () => {
  const noTabs = await financePage(accountant, null, { financeRead: { status: "denied" } });
  assert.equal(noTabs.sales, false);
  assert.match(noTabs.html, /data-testid="v3-finance-denied"/u);
  assert.equal(noTabs.element.props.tabs, null);
  for (const tab of ["finance", "debts"]) {
    const page = await financePage(accountantWithRegister, tab, { financeRead: { status: "denied" } });
    assert.equal(page.sales, true);
    assert.deepEqual(labels(page.tabs), ["Отчёт продаж"]);
    assert.deepEqual(page.debtReads, []);
  }
});

test("role preview and roles without sales or finance rights get «Нет доступа» from the route guard; the old address redirects", () => {
  for (const presentationRole of ["admin", "sales", "admissions"]) {
    const preview = { ...admin, presentationRole };
    assert.equal(isStaffPreview(preview), true);
    assert.equal(staffCanAccessRoute(preview, "/finance"), false, `preview ${presentationRole}`);
    assert.equal(staffCanAccessRoute({ ...preview, permissionKeys: ["finance.read.full", "sales.register.read"] }, "/finance"), false, `preview ${presentationRole} with rights`);
  }
  assert.equal(staffCanAccessRoute(nobody, "/finance"), false);
  assert.equal(staffCanAccessRoute(salesperson, "/finance"), true);
  assert.equal(staffCanFinanceTabHint(salesperson), false, "finance.read.summary / finance.manage do not open the finance tabs");
  assert.equal(staffCanSalesTab(salesperson), true);
  assert.equal(staffCanFinanceTabHint(accountant), true);
  assert.equal(staffCanSalesTab(accountant), false, "finance.read.full alone does not open the sales report tab (it would be a dead end)");
  assert.equal(staffCanSalesTab(accountantWithRegister), true);
  assert.match(read("src/lib/platform-guards.ts"), /redirect\(`\/access-denied\?from=\$\{encodeURIComponent\(route\)\}`\)/u);
  // Старый адрес: тот же отчёт во вкладке «Финансов», параметры (период, фильтры, запись, форма) сохраняются, `view` заменяется на `tab`.
  assert.equal(salesReportRedirectHref({ view: "sales" }), "/finance?tab=sales");
  assert.equal(salesReportRedirectHref({ view: "sales", year: "2026", month: "9", record: "x", new: "true", lead: "y" }), "/finance?tab=sales&year=2026&month=9&record=x&new=true&lead=y");
  assert.equal(salesReportRedirectHref({ view: "sales", tab: "finance", period: "week", extra: ["a", "b"] }), "/finance?tab=sales&period=week", "a smuggled tab never wins; lists are dropped");
  assert.match(read("src/app/(staff)/main/page.tsx"), /if \(query\.view === "sales" && staffCanSalesTab\(actor\)\) redirect\(salesReportRedirectHref\(query\)\);/u);
});

test("the debts answer (v2) is parsed: required fields strict, unknown keys ignored, a case row names its case, a sale row only its sale, debt = cost - paid > 0, totals per currency", () => {
  const row = (extra = {}) => ({ kind: "case", case_id: CASE_A, sale_id: null, student_name: "Тестовый Студент А", country: "Китай", direction: "Инженерия", curator: "Куратор Т.", currency: "USD", cost_minor: 500000, paid_minor: 200000, debt_minor: 300000, has_unconverted_payments: false, ...extra });
  const sale = (extra = {}) => row({ kind: "sale", case_id: null, sale_id: SALE_A, student_name: null, curator: null, currency: "KGS", cost_minor: 100, paid_minor: 40, debt_minor: 60, ...extra });
  const answer = (extra = {}) => ({ schema_version: 2, organization_id: ORG, rows: [row(), sale()],
    totals: [{ currency: "KGS", cost_minor: 100, paid_minor: 40, debt_minor: 60, row_count: 1 }, { currency: "USD", cost_minor: 500000, paid_minor: 200000, debt_minor: 300000, row_count: 1 }], row_count: 2, truncated: false, ...extra });
  const parsed = parseStudentDebts(answer(), ORG);
  assert.deepEqual(parsed.rows.map((r) => [r.kind, r.caseId, r.saleId, r.studentName]), [["case", CASE_A, null, "Тестовый Студент А"], ["sale", null, SALE_A, null]]);
  assert.deepEqual(parsed.totals.map((total) => [total.currency, total.rowCount]), [["KGS", 1], ["USD", 1]], "per currency, never summed together");
  assert.equal(parseStudentDebts(answer({ later: 1, rows: [row({ later: true })], row_count: 1 }), ORG).rows.length, 1, "a new key from the database does not break the page");
  for (const bad of [answer({ organization_id: "10000000-0000-4000-8000-0000000000ff" }), answer({ schema_version: 1 }), answer({ rows: [row({ debt_minor: 0, paid_minor: 500000 })] }),
    answer({ rows: [row({ debt_minor: 1 })] }), answer({ rows: [row({ currency: "usd" })] }), answer({ rows: [row({ has_unconverted_payments: "no" })] }), answer({ rows: [row({ kind: "lead" })] }),
    answer({ rows: [row({ case_id: null })] }), answer({ rows: [sale({ case_id: CASE_A })] }), answer({ rows: [sale({ sale_id: null })] }), answer({ rows: [row({ case_id: "nope" })] }), answer({ truncated: true }),
    answer({ totals: [{ currency: "USD", cost_minor: 1, paid_minor: 0, debt_minor: 1, row_count: 1 }, { currency: "USD", cost_minor: 1, paid_minor: 0, debt_minor: 1, row_count: 1 }] }), null, [], "x"]) {
    assert.throws(() => parseStudentDebts(bad, ORG));
  }
});

const RATES = { USD: 87.5, EUR: null };
function debtsSource(handler, actor) {
  const rpcs = [];
  const client = { schema: (name) => ({ rpc: async (fn, args) => { rpcs.push([name, fn, args]); return handler(fn, args); } }) };
  const source = loader({ "../supabase/server.ts": { createSupabaseServerClient: async () => client },
    "./sales-evo-rate-source.ts": { readSalesEvoRates: async () => RATES } })("src/lib/v3/student-debts-source.ts");
  return { read: () => source.readStudentDebts(actor), rpcs };
}

test("the debts read asks only the database function, never reaches it for a role without finance.read.full, and maps a refusal to «denied»", async () => {
  const ok = { schema_version: 2, organization_id: ORG, rows: [], totals: [], row_count: 0, truncated: false };
  const allowed = debtsSource(() => ({ data: ok, error: null }), accountant);
  assert.deepEqual(await allowed.read(), { status: "available", debts: { rows: [], totals: [], rowCount: 0, truncated: false, countryTotals: null }, rates: RATES });
  assert.deepEqual(allowed.rpcs, [["platform", "student_debts_v2", { p_organization_id: ORG }]]);
  for (const actor of [salesperson, nobody, { ...admin, presentationRole: "sales" }]) {
    const refused = debtsSource(() => assert.fail("no RPC"), actor);
    assert.deepEqual(await refused.read(), { status: "denied" });
    assert.equal(refused.rpcs.length, 0);
  }
  assert.deepEqual(await debtsSource(() => ({ data: null, error: { code: "42501" } }), admin).read(), { status: "denied" });
  assert.deepEqual(await debtsSource(() => ({ data: null, error: { code: "XX000" } }), admin).read(), { status: "unavailable" });
  assert.deepEqual(await debtsSource(() => ({ data: { wrong: true }, error: null }), admin).read(), { status: "unavailable" });
  const source = read("src/lib/v3/student-debts-source.ts");
  assert.doesNotMatch(source, /service_role|SERVICE_ROLE|\.from\(/u, "no table reads and no service key from the page");
});

test("«Долги студентов»: a case row links its case, a sale without a case links its sales report record, the EVO rate line, a payment without a rate said, an honest empty state and a read failure; the totals moved to the dashboard", () => {
  const load = loader({});
  const { StudentDebtsNext } = load("src/components/staff/finance-next/StudentDebtsNext.tsx");
  const debts = { rows: [
    { kind: "case", caseId: CASE_A, saleId: SALE_A, studentName: "Тестовый Студент А", country: "Китай", direction: "Инженерия", curator: "Куратор Т.", currency: "USD", costMinor: 500000, paidMinor: 200000, debtMinor: 300000, hasUnconvertedPayments: true },
    { kind: "sale", caseId: null, saleId: SALE_B, studentName: null, country: "Малайзия", direction: null, curator: null, currency: "KGS", costMinor: 100000, paidMinor: 40000, debtMinor: 60000, hasUnconvertedPayments: false }],
  totals: [{ currency: "KGS", costMinor: 100000, paidMinor: 40000, debtMinor: 60000, rowCount: 1 }, { currency: "USD", costMinor: 500000, paidMinor: 200000, debtMinor: 300000, rowCount: 1 }], rowCount: 2, truncated: false };
  const html = renderToStaticMarkup(createElement(StudentDebtsNext, { read: { status: "available", debts, rates: { USD: 87.5, EUR: null } } }));
  assert.match(html, new RegExp(`href="/profile\\?case=${CASE_A}"`, "u"));
  assert.match(html, new RegExp(`href="/finance\\?tab=sales&amp;record=${SALE_B}"`, "u"), "a sale without a case opens its record in «Отчёт продаж»");
  assert.equal([...html.matchAll(/data-debt-sale-only=""/gu)].length, 2, "only the sale row says it has no case (table and phone card)");
  assert.match(html, /Имя не указано/u, "a sale without a name is named so, not left blank");
  assert.doesNotMatch(html, /data-testid="student-debts-totals"/u, "the totals are in the dashboard above (31.12.2026), not a second time here");
  assert.equal([...html.matchAll(/data-debt-other-currency=""/gu)].length, 2, "only the flagged row carries the hint (once in the table, once in its phone card)");
  assert.match(html, /есть оплата без курса EVO/u);
  assert.match(load("src/components/staff/finance-next/StudentDebtsNext.tsx").DEBT_RULE, /^Долг = стоимость договора минус оплачено\..*«Отчёт продаж».*большая из двух записей.*по курсу EVO/u,
    "the rule in plain Russian: both sources, the larger record, the EVO rate");
  assert.match(html, /data-testid="student-debts-rate"[^>]*>Курс EVO: 1 USD = 87,5 KGS · EUR — не задан</u, "the rate the database used is named");
  assert.doesNotMatch(renderToStaticMarkup(createElement(StudentDebtsNext, { read: { status: "available", debts, rates: null } })), /student-debts-rate/u,
    "without the right to read the rate there is no rate line");
  assert.doesNotMatch(renderToStaticMarkup(createElement(StudentDebtsNext, { read: { status: "available", debts, rates: { USD: 87.5, EUR: null } }, rateShown: true })), /student-debts-rate/u,
    "the dashboard already named the rate");
  assert.match(html, /3\s?000 USD/u);
  assert.match(html, /600 KGS/u);
  assert.doesNotMatch(html, /<th[^>]*>\s*Итого\b/u);
  const empty = renderToStaticMarkup(createElement(StudentDebtsNext, { read: { status: "available", debts: { rows: [], totals: [], rowCount: 0, truncated: false } } }));
  assert.match(empty, /Долгов нет\./u);
  assert.doesNotMatch(empty, /<table/u);
  assert.match(renderToStaticMarkup(createElement(StudentDebtsNext, { read: { status: "unavailable" } })), /Не удалось загрузить долги студентов/u);
  assert.match(renderToStaticMarkup(createElement(StudentDebtsNext, { read: { status: "denied" } })), /data-testid="v3-student-debts-denied"/u);
});

const saleRow = (over) => ({ id: "78000000-0000-4000-8000-000000000001", version: 1, reportMonth: "2026-09-01", signingDate: "2026-09-10", applicantName: "Тестовая Студентка", phone: "", country: "Китай",
  university: "Тестовый университет", program: "Тестовая программа", direction: "", intake: "Осень 2026", contractNumber: "", managerLabel: "Тестовый Менеджер А", statusRaw: "Оплачено частично",
  ownerMembershipId: null, serviceCostRaw: "", serviceCostMinor: 100000, serviceCostCurrency: "USD", paidRaw: "", paidMinor: 40000, paidCurrency: "USD", needsReview: false, notes: "", archived: false,
  sourceKey: null, sourceKind: "manual", leadId: null, clientId: null, sourceSha256: null, sourceSheet: null, sourceRow: null, updatedAt: "2026-09-10T00:00:00Z",
  paidContractMinor: null, paidContractCurrency: null, reviewReasons: [], importFlags: [], managerKey: "тестовый менеджер а", withdrawal: null, parentName: "", parentPhone: "", paidDate: null, receiptNote: "", extraPayments: [], receipts: [], ...over });

test("the sales table carries the owner's columns as stored, the debt is cost - paid (a payment in som only by the EVO rate), and a row without data shows no invented number", () => {
  const ctx = { year: 2026, href: "/finance?tab=sales", manager: "Тестовый Менеджер А", showReportMonth: false, actionRequestId: null };
  const row = salesRowData(saleRow({}), ctx);
  assert.deepEqual([row.country, row.university, row.program, row.intake, row.status, row.manager], ["Китай", "Тестовый университет", "Тестовая программа", "Осень 2026", "Оплачено частично", "Тестовый Менеджер А"]);
  assert.equal(row.debtMinor, 60000);
  assert.match(row.remainder, /600 USD/u);
  assert.match(salesRowData(saleRow({ serviceCostMinor: 190050 }), ctx).remainder.replace(/\u00a0/gu, " "), /1 500,50 USD/u, "копейки — двумя знаками, как на карточке (п. 50)");
  const noCost = salesRowData(saleRow({ serviceCostMinor: null, serviceCostCurrency: null }), ctx);
  assert.equal(noCost.debtMinor, null, "no cost - no debt number");
  const other = salesRowData(saleRow({ paidCurrency: "KGS", paidMinor: 4375000 }), ctx);
  assert.equal(other.debtMinor, null, "without the EVO rate different currencies are never subtracted");
  // 11.12.2026 «Курс EVO»: 43 750 KGS at 87,5 = 500 USD, so 500 USD are still owed; the row names where the 500 come from.
  const byRate = salesRowData(saleRow({ paidCurrency: "KGS", paidMinor: 4375000 }), { ...ctx, rates: { USD: 87.5 } });
  assert.equal(byRate.debtMinor, 50000);
  assert.match(byRate.paidContract.replace(/\u00a0/gu, " "), /^500 USD по курсу EVO$/u);
  // The manager's own «Оплачено в валюте договора» wins over the rate.
  const exact = salesRowData(saleRow({ paidCurrency: "KGS", paidMinor: 4375000, paidContractMinor: 60000, paidContractCurrency: "USD" }), { ...ctx, rates: { USD: 87.5 } });
  assert.equal(exact.debtMinor, 40000);
  assert.match(exact.paidContract.replace(/\u00a0/gu, " "), /^600 USD в валюте договора$/u);
  // Столбцы таблицы отдела: сумма без валюты (валюта отдельно), дата целиком, телефон и направление как записаны.
  const sheet = salesRowData(saleRow({ phone: " +996 000 000 001 ", direction: "Тестовое направление", serviceCostMinor: 190000, paidMinor: 40000, paidCurrency: "KGS" }), ctx);
  const plain = (value) => value.replace(/\u00a0/gu, " ");
  assert.deepEqual([sheet.phone, sheet.direction, plain(sheet.costAmount), sheet.costCurrency, plain(sheet.paidAmount), sheet.paidCurrency, sheet.dateFull],
    ["+996 000 000 001", "Тестовое направление", "1 900,00", "USD", "400,00", "KGS", "10.09.2026"]);
  // С доплатами подсказка остатка называет всё оплаченное: 1 000 − (400 + 150) = 450.
  const extra = { id: "78000000-0000-4000-8000-0000000000e1", paidOn: "2026-09-20", amountMinor: 15000, currency: "USD", note: "" };
  const added = salesRowData(saleRow({ extraPayments: [extra] }), ctx);
  assert.equal(added.debtMinor, 45000);
  for (const part of ["450 USD", "1 000 USD", "550 USD"]) assert.ok(plain(added.remainderTitle).includes(part), `${part} in ${added.remainderTitle}`);
  const blank = salesRowData(saleRow({ serviceCostMinor: null, serviceCostCurrency: null, paidMinor: null, paidCurrency: null, signingDate: null }), ctx);
  assert.deepEqual([blank.costAmount, blank.costCurrency, blank.paidAmount, blank.paidCurrency, blank.dateFull], [null, null, null, null, null], "no data - no invented number");

});

test("the sheet summary: per salesperson the plan, the fact and the money received, a total row «План продаж», a refusal is no sale but its money is received", () => {
  const rows = [
    saleRow({ id: "1", paidMinor: 40000 }),
    saleRow({ id: "2", paidCurrency: "KGS", paidMinor: 875000 }),
    saleRow({ id: "3", managerLabel: "Тестовый Менеджер Б.", managerKey: "тестовый менеджер б", paidCurrency: "KGS", paidMinor: 90000 }),
    saleRow({ id: "4", archived: true }),
    saleRow({ id: "5", withdrawal: { kind: "partial", at: "2026-09-12T00:00:00Z", by: "x", note: null }, paidMinor: 10000 }),
    saleRow({ id: "6", paidMinor: null, paidCurrency: null }),
  ];
  const target = (managerLabel, targetCount, reportMonth = "2026-09-01") => ({ id: `t-${managerLabel ?? "dep"}`, version: 1, reportMonth, managerLabel, targetCount });
  const args = { rows, rates: { USD: 87.5, EUR: 100 }, planMonth: "2026-09-01", managerName: (row) => row.managerLabel,
    targets: [target(null, 10), target("  тестовый  менеджер Б. ", 4), target("Менеджер Без Продаж", 2), target(null, 99, "2026-08-01")] };
  const summary = salesExcelSummary(args);
  // Курс: 40 000 центов = 400 USD × 87,5 = 35 000 KGS; 100 USD = 8 750 KGS (отказ — тоже получено).
  assert.deepEqual(summary.total, { name: "План продаж", plan: 10, fact: 4, rest: 6, receivedKgsMinor: 3500000 + 875000 + 90000 + 875000 });
  assert.deepEqual(summary.managers.map((one) => [one.name, one.plan, one.fact, one.rest, one.receivedKgsMinor]), [
    ["Тестовый Менеджер А", null, 3, null, 3500000 + 875000 + 875000],
    ["Тестовый Менеджер Б.", 4, 1, 3, 90000],
    ["Менеджер Без Продаж", 2, 0, 2, 0],
  ]);
  assert.equal(summary.paidUnknown, 1, "a sale in force without a payment is counted, not zeroed");
  assert.deepEqual(summary.currencies, [
    { currency: "USD", minor: 50000, kgsMinor: 4375000 }, { currency: "KGS", minor: 965000, kgsMinor: 965000 },
    { currency: "RUB", minor: 0, kgsMinor: 0 }, { currency: "EUR", minor: 0, kgsMinor: 0 },
  ]);
  assert.equal(summary.totalKgsMinor, summary.total.receivedKgsMinor);
  assert.equal(salesManagerKey("  Тестовый   Менеджер Б. "), "тестовый менеджер б");

  // Нет курса валюты — суммы в сомах нет (а не ноль); месяц плана не выбран — планов нет.
  const noRate = salesExcelSummary({ ...args, rates: {}, planMonth: null });
  assert.equal(noRate.total.plan, null);
  assert.equal(noRate.totalKgsMinor, null);
  assert.equal(noRate.total.receivedKgsMinor, null);
  assert.deepEqual(noRate.missingRates, ["USD"]);
  assert.equal(noRate.managers.find((one) => one.name === "Тестовый Менеджер Б.").receivedKgsMinor, 90000, "a manager paid only in som is still counted");
  assert.equal(noRate.managers.some((one) => one.name === "Менеджер Без Продаж"), false, "without a plan month a planned manager without sales is not shown");
});

test("the sheet summary counts extra payments and rubles; without a rouble rate no som amount is invented", () => {
  const extra = (id, amountMinor, currency, note = "") => ({ id, paidOn: "2026-09-12", amountMinor, currency, note });
  const rows = [
    saleRow({ id: "1", paidMinor: 40000, extraPayments: [extra("e1", 10000, "USD"), extra("e2", null, null, "после визы")] }),
    saleRow({ id: "2", paidCurrency: "RUB", paidMinor: 100000 }),
    saleRow({ id: "3", paidMinor: null, paidCurrency: null, extraPayments: [extra("e3", 10000, "USD")] }),
  ];
  const args = { rows, rates: { USD: 87.5, RUB: 1.1 }, planMonth: null, managerName: (row) => row.managerLabel, targets: [] };
  const summary = salesExcelSummary(args);
  assert.deepEqual(summary.currencies, [
    { currency: "USD", minor: 60000, kgsMinor: 5250000 }, { currency: "KGS", minor: 0, kgsMinor: 0 },
    { currency: "RUB", minor: 100000, kgsMinor: 110000 }, { currency: "EUR", minor: 0, kgsMinor: 0 },
  ]);
  assert.equal(summary.totalKgsMinor, 5360000);
  assert.equal(summary.paidUnknown, 0, "an extra payment is money received even when the first payment is not filled");
  const noRouble = salesExcelSummary({ ...args, rates: { USD: 87.5 } });
  assert.equal(noRouble.currencies.find((one) => one.currency === "RUB").kgsMinor, null);
  assert.equal(noRouble.totalKgsMinor, null);
  assert.deepEqual(noRouble.missingRates, ["RUB"]);
});

test("the sheet summary on the screen: the rate and its date, honest notes about what is left out, nothing invented when the rows are not read", () => {
  const rows = [saleRow({ id: "1" }), saleRow({ id: "2", paidCurrency: "EUR", paidMinor: 10000 }), saleRow({ id: "3", paidMinor: null, paidCurrency: null })];
  const workspace = { withdrawn: { count: 1, paid: [] }, targets: [{ id: "t", version: 1, reportMonth: "2026-09-01", managerLabel: null, targetCount: 5 }] };
  const count = { status: "available", count: { from: "2026-09-01", to: "2026-09-30", sales: 3, undated: 2, otherSaleDate: 0, filedElsewhere: 0 } };
  const base = { rows, count, workspace, rates: { USD: 87.5 }, ratesUpdatedAt: "2026-09-24T05:00:00.000Z", planMonth: "2026-09-01", filtered: false,
    undatedHref: "/finance?tab=sales&sale=undated", rateEditable: true, managerName: (row) => row.managerLabel };
  const data = salesSheetData(base);
  assert.deepEqual(data.rates, { date: "24.09.26", items: [{ currency: "USD", kgs: 87.5 }, { currency: "EUR", kgs: null },
    { currency: "RUB", kgs: null }, { currency: "KZT", kgs: null }, { currency: "CNY", kgs: null }] });
  assert.equal(data.summary.total.plan, 5);
  assert.equal(data.sales, null, "the number is in the table already");
  assert.deepEqual(data.notes.map((note) => note.text.replace(/\u00a0/gu, " ")), [
    "Без даты продажи — 2 записи: в отчёт месяца не входят.",
    "Отказ — 1 запись: в «Факт» не входят, их оплаты есть в «Сумме поступлений».",
    "Нет курса EUR — эти оплаты не переведены в KGS. Задайте курс кнопкой «Курс EVO».",
    "Оплата не указана — 1 запись: в поступления не вошли.",
  ]);
  assert.equal(data.notes[0].link.href, "/finance?tab=sales&sale=undated");
  assert.doesNotMatch(salesSheetData({ ...base, rateEditable: false }).notes[2].text, /Задайте курс/u, "only those who may set the rate are told to");
  assert.equal(salesSheetData({ ...base, filtered: true, planMonth: null }).notes[0].text, "Сводка учитывает выбранные фильтры.");
  const failed = salesSheetData({ ...base, rows: null });
  assert.deepEqual([failed.summary, failed.sales], [null, 3], "rows not read in full: only the server's count");
  assert.match(failed.notes[0].text, /Выберите месяц/u);
  const archive = salesSheetData({ ...base, rows: undefined, count: { status: "unavailable" } });
  assert.deepEqual([archive.summary, archive.sales], [null, null]);
});

test("«Курс EVO» (11.12.2026): the form reads «87,5», the server answer is read tolerantly, and money crosses currencies only through som", () => {
  assert.equal(parseSalesRateInput(" 87,5 "), 87.5);
  assert.equal(parseSalesRateInput("100.1234"), 100.1234);
  for (const bad of ["", "0", "-1", "abc", "1.12345", "100001", "1e3"]) assert.equal(parseSalesRateInput(bad), null, bad);
  assert.deepEqual(parseSalesEvoRates([{ currency: "USD", kgs_per_unit: "87.5000", updated_at: "2026-12-11T00:00:00Z", extra: 1 }, { currency: "GBP", kgs_per_unit: "110" }, { currency: "EUR", kgs_per_unit: "0" }]), { USD: 87.5 });
  assert.equal(parseSalesEvoRates({ USD: "87.5" }), null, "not a list - not read");
  assert.equal(salesConvertMinor(4375000, "KGS", "USD", { USD: 87.5 }), 50000);
  assert.equal(salesConvertMinor(10000, "USD", "EUR", { USD: 87.5, EUR: 100 }), 8750);
  assert.equal(salesConvertMinor(10000, "KGS", "EUR", { USD: 87.5 }), null, "no EUR rate - no number");
  assert.equal(salesConvertMinor(123, "USD", "USD", {}), 123);
  assert.equal(parseSalesEvoRatesUpdatedAt([{ currency: "USD", updated_at: "2026-12-11T00:00:00Z" }, { currency: "EUR", updated_at: "2026-12-20T00:00:00Z" }, { updated_at: "мусор" }]), "2026-12-20T00:00:00Z", "the latest change");
  assert.equal(parseSalesEvoRatesUpdatedAt([]), null);
  assert.equal(parseSalesEvoRatesUpdatedAt(null), null);
  assert.equal(salesRateText({}, false), null, "no rate and no foreign payment - no line");
  assert.match(salesRateText(null, true), /не прочитан/u);
});

test("«Курс EVO»: a rate far from the previous or the usual one is asked about before it is saved", () => {
  // Проверка 30.12.2026, №52: 1 RUB = 0,0001 сом сохранялось молча.
  assert.equal(salesRateDoubt("USD", "88", 87.5), null);
  assert.equal(salesRateDoubt("USD", "87,5", 87.5), null);
  assert.equal(salesRateDoubt("USD", "8,75", 87.5), "Прежний курс 1 USD = 87,5 сом. Сохранить 8,75?");
  assert.equal(salesRateDoubt("EUR", "130", 100), "Прежний курс 1 EUR = 100 сом. Сохранить 130?");
  assert.equal(salesRateDoubt("RUB", "0,0001", undefined), "Обычно 1 RUB — от 0,5 до 2,5 сом. Сохранить 0,0001?");
  assert.equal(salesRateDoubt("RUB", "1,1", undefined), null);
  assert.equal(salesRateDoubt("KZT", "0,17", undefined), null);
  assert.equal(salesRateDoubt("CNY", "12,2", 12), null);
  // Неразборчивый ввод не спрашивается: его отклонит сохранение.
  assert.equal(salesRateDoubt("USD", "восемьдесят", 87.5), null);
});

test("admissions staff with only lead.read never get «Финансы»; their «Динамика по дням» stays under «Сегодня» with its own links", () => {
  assert.equal(staffCanSalesTab(admissionsLead), false);
  assert.equal(staffCanFinanceTabHint(admissionsLead), false);
  assert.equal(staffCanAccessRoute(admissionsLead, "/finance"), false, "the route says «Нет доступа»");
  assert.equal(staffCanAccessRoute(admissionsLead, "/main"), true);
  assert.equal(staffCanSalesTab(admin), true);
  assert.equal(staffCanSalesTab(accountantWithRegister), true);
  assert.equal(staffCanSalesTab(salesperson), true);
  assert.deepEqual(salesDynamicsCarry({ year: "2026" }, "today"), { view: "sales", year: "2026" });
  assert.equal(salesDynamicsHref({}, { key: "week" }, "sales-dynamics", "today"), "/main?view=sales&period=week#sales-dynamics");
  assert.equal(salesDynamicsHref({}, { key: "week" }), "/finance?tab=sales&period=week#sales-dynamics");
});
