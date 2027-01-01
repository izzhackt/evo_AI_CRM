// «Главное» в «Отчётах» (выбор владельца 14.12.2026, направление «Мягкие карточки»): карточки и список «Требует внимания» считаются
// только из готовых чтений базы; чего нет — не рисуется, сбой назван. Все люди и суммы выдуманные: репозиторий публичный.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";


const require = createRequire(import.meta.url);
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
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

import { parseMonthReceived } from "../src/lib/month-received-contract.ts";
import { reportsOverview } from "../src/lib/v3/reports-overview.ts";

const ORG = "10000000-0000-4000-8000-000000001412";
const M1 = "14120000-0000-4000-8000-000000000001";
const M2 = "14120000-0000-4000-8000-000000000002";
const PERIOD = { from: "2026-12-01", to: "2026-12-31" };

const departments = (overdue = 2, documents = 7) => ({ status: "available", reports: {
  from: PERIOD.from, to: PERIOD.to, leadsOpenTotal: 10, leadsOpenOwned: 4, sales: [],
  admissions: [
    { membershipId: M1, name: "Тестовый Куратор А", casesOpen: 9, stages: [{ country: "CN", stage: "documents", count: 6 }, { country: "CN", stage: "visa", count: 3 }], tasksOverdue: overdue, documentsWaiting: documents },
    { membershipId: M2, name: "Тестовый Куратор Б", casesOpen: 4, stages: [{ country: "MY", stage: "documents", count: 4 }], tasksOverdue: 0, documentsWaiting: 0 },
  ],
} });
const portal = (never = 5, pending = 1) => ({ status: "available", usage: {
  cases: { total: 40, open: 30, closed: 6, none: 4, neverSignedIn: never, signedIn7d: 12, signedIn30d: 20 },
  registrations: { pending, submitted30d: 3 }, termsAcceptedIn: { web: 10, ios: 5, android: 3 },
} });
const input = (over = {}) => ({
  today: "2026-12-14",
  sales: { status: "available", count: { from: PERIOD.from, to: PERIOD.to, sales: 6, undated: 0, otherSaleDate: 0, filedElsewhere: 0 } },
  target: 20,
  payments: { status: "available", received: { year: 2026, month: 12, totals: [
    { currency: "EUR", receivedMinor: "310000", studentCount: 1 },
    { currency: "USD", receivedMinor: "4820000", studentCount: 9 },
  ] } },
  departments: departments(),
  debts: { status: "available", debts: { rows: [], totals: [], rowCount: 3, truncated: false }, rates: null },
  portal: portal(),
  ...over,
});

test("the cards come from the reads: plan share, pace from day 7, money per currency without zero lines, open cases by phase, cabinet visits", () => {
  const o = reportsOverview(input());
  assert.deepEqual(o.sales, { status: "ready", month: "декабрь", sales: 6, target: 20, percent: 30, pace: 13, daysLeft: 17 });
  assert.deepEqual(o.money.lines.map((l) => l.currency), ["EUR", "USD"], "one line per currency, in the base's order; currencies are never summed");
  assert.match(o.money.lines[1].amount, /^48\s200 USD$/u);
  assert.equal(o.cases.open, 13);
  assert.deepEqual(o.cases.phases.map((p) => p.count), [10, 3]);
  assert.deepEqual(o.portal, { status: "ready", open: 30, visited: 25, percent: 83, never: 5 });
  assert.equal(o.missing, 0);
});

test("«Требует внимания» lists only what is non-zero, urgent first, each with a place to go", () => {
  const o = reportsOverview(input());
  assert.deepEqual(o.signals.map((s) => s.id), ["pace", "overdue", "documents", "debts", "registrations"]);
  assert.deepEqual(o.signals.filter((s) => s.urgent).map((s) => s.id), ["pace", "overdue"]);
  assert.equal(o.signals[0].value, "13 из 20");
  for (const s of o.signals) assert.match(s.href, /^\/finance\?tab=(sales|admissions)$|^\/finance\?tab=finance#debts$|^\/requests\?source=platform_application$/u);
  assert.equal(o.signals.find((s) => s.id === "registrations").href, "/requests?source=platform_application", "registrations are decided in «Заявки»");
  const calm = reportsOverview(input({ departments: departments(0, 0), debts: { status: "available", debts: { rows: [], totals: [], rowCount: 0, truncated: false }, rates: null }, portal: portal(0, 0), target: 5 }));
  assert.deepEqual(calm.signals, [], "the plan is already met, nothing is overdue or waiting");
});

test("no guess: no pace before day 7 or without a plan, no plan share without a plan", () => {
  const early = reportsOverview(input({ today: "2026-12-03" }));
  assert.equal(early.sales.pace, null);
  assert.ok(!early.signals.some((s) => s.id === "pace"));
  const noPlan = reportsOverview(input({ target: null }));
  assert.equal(noPlan.sales.target, null);
  assert.equal(noPlan.sales.percent, null);
  assert.equal(noPlan.sales.pace, null);
});

test("an overdue payment in the schedule is urgent on «Главное»; no overdue, no row; a failed schedule read is counted", () => {
  const schedule = (overdueStudents) => ({ status: "available", schedule: { overdueStudents } });
  const row = reportsOverview(input({ schedule: schedule(3) })).signals.find((signal) => signal.id === "payments");
  assert.deepEqual([row?.urgent, row?.value, row?.href], [true, "3", "/finance?tab=finance"]);
  assert.ok(!reportsOverview(input({ schedule: schedule(0) })).signals.some((signal) => signal.id === "payments"));
  assert.equal(reportsOverview(input({ schedule: { status: "unavailable" } })).missing, 1);
});

test("a failed read is said, not drawn as zero; a role without the money summary gets no money card", () => {
  const o = reportsOverview(input({ sales: { status: "unavailable" }, departments: { status: "unavailable" }, payments: { status: "unavailable" } }));
  assert.equal(o.sales.status, "unavailable");
  assert.equal(o.cases.status, "unavailable");
  assert.equal(o.money.status, "unavailable");
  assert.equal(o.missing, 3);
  assert.equal(reportsOverview(input({ target: "unavailable" })).sales.status, "unavailable");
  assert.equal(reportsOverview(input({ payments: { status: "denied" } })).money, null);
});

test("the screen: four cards, the urgent row has a word for screen readers, an empty list says so, no raw keys", () => {
  const load = loader({});
  const { ReportsOverviewView } = load("src/components/staff/reports-overview/ReportsOverviewView.tsx");
  const html = renderToStaticMarkup(createElement(ReportsOverviewView, { overview: reportsOverview(input()) }));
  for (const id of ["overview-sales", "overview-money", "overview-cases", "overview-portal", "overview-attention"]) assert.match(html, new RegExp(`data-testid="${id}"`, "u"));
  assert.match(html, /Продажи за декабрь/u);
  assert.match(html, /<span class="sr-only">Срочно\. <\/span>/u);
  assert.match(html, /href="\/finance\?tab=admissions"/u);
  assert.doesNotMatch(html, /\b(documents|visa|pending|unavailable|overdue)\b/u);
  const calm = renderToStaticMarkup(createElement(ReportsOverviewView, { overview: { ...reportsOverview(input()), signals: [] } }));
  assert.match(calm, /Срочного нет\./u);
  const empty = reportsOverview(input());
  const none = renderToStaticMarkup(createElement(ReportsOverviewView, { overview: { ...empty, portal: { status: "ready", open: 0, visited: 0, percent: null, never: 0 } } }));
  assert.match(none, /Порталы студентам ещё не открыты/u);
  assert.doesNotMatch(none, /входили все|из 0/u);
});

test("only the real admin gets «Главное», first and by default; others and role preview do not", async () => {
  const SalesTabView = () => null;
  const OverviewTabView = () => null;
  const base = { organizationId: ORG, presentationRole: null, platformAccessVersion: 1, assignments: [] };
  const admin = { ...base, systemRole: "admin", permissionKeys: [] };
  const salesperson = { ...base, systemRole: "staff", permissionKeys: ["lead.read", "sales.register.read", "sales.report.read"] };
  async function page(actor, tab) {
    const load = loader({
      "@/lib/platform-guards": { requireV3PageActor: async () => actor },
      "@/lib/v3/report-links-source": { readReportLink: async () => ({ status: "denied" }) },
      "@/lib/v3/student-debts-source": { readStudentDebts: async () => ({ status: "denied" }) },
      "@/components/staff/sales-next/SalesTabView": { SalesTabView },
      "@/components/staff/reports-overview/OverviewTabView": { OverviewTabView },
    });
    const element = await load("src/app/(staff)/finance/page.tsx").default({ searchParams: Promise.resolve({ tab }) });
    const tabs = element.props.tabs ? renderToStaticMarkup(element.props.tabs) : "";
    return { type: element.type, labels: [...tabs.matchAll(/<a [^>]*>([^<]+)<\/a>/gu)].map((m) => m[1].trim()) };
  }
  const first = await page(admin, undefined);
  assert.equal(first.type, OverviewTabView);
  assert.equal(first.labels[0], "Главное");
  assert.equal((await page({ ...admin, presentationRole: "sales" }, "overview")).labels.includes("Главное"), false);
  const forSales = await page(salesperson, "overview");
  assert.equal(forSales.type, SalesTabView);
  assert.deepEqual(forSales.labels, ["Отчёт продаж"]);
});

test("«Получено за месяц» (445): the base's answer is read strictly, extra keys are tolerated, another month or organization is refused", () => {
  const answer = (over = {}) => ({ schema_version: 1, organization_id: ORG, year: 2026, month: 12, added_later: true,
    totals: [{ currency: "KGS", received_minor: "6000000", student_count: 2, note: "new key" }, { currency: "USD", received_minor: "85700", student_count: 2 }], ...over });
  assert.deepEqual(parseMonthReceived(answer(), ORG, 2026, 12), { year: 2026, month: 12, totals: [
    { currency: "KGS", receivedMinor: "6000000", studentCount: 2 }, { currency: "USD", receivedMinor: "85700", studentCount: 2 }], byCountry: null });
  assert.deepEqual(parseMonthReceived(answer({ totals: [] }), ORG, 2026, 12).totals, []);
  for (const bad of [answer({ schema_version: 2 }), answer({ organization_id: M1 }), answer({ month: 11 }), answer({ totals: null }),
    answer({ totals: [{ currency: "usd", received_minor: "1", student_count: 1 }] }),
    answer({ totals: [{ currency: "USD", received_minor: "0", student_count: 1 }] }),
    answer({ totals: [{ currency: "USD", received_minor: 100, student_count: 1 }] }),
    answer({ totals: [{ currency: "USD", received_minor: "1", student_count: 1 }, { currency: "USD", received_minor: "2", student_count: 1 }] })]) {
    assert.throws(() => parseMonthReceived(bad, ORG, 2026, 12));
  }
});

test("«Получено за месяц» reads the 445 function as the staff member and turns a refusal into no card", async () => {
  const calls = [];
  const client = (result) => ({ schema: (schema) => ({ rpc: async (name, args) => { calls.push({ schema, name, args }); return result; } }) });
  const base = { organizationId: ORG, presentationRole: null, platformAccessVersion: 1, assignments: [] };
  const admin = { ...base, systemRole: "admin", permissionKeys: [] };
  const salesperson = { ...base, systemRole: "staff", permissionKeys: ["lead.read", "sales.register.read", "sales.report.read"] };
  const read = (result) => loader({ "../supabase/server.ts": { createSupabaseServerClient: async () => client(result) } })("src/lib/v3/month-received-source.ts").readMonthReceived;
  const ok = await read({ data: { schema_version: 1, organization_id: ORG, year: 2026, month: 12, totals: [] }, error: null })(admin, 2026, 12);
  assert.deepEqual(ok, { status: "available", received: { year: 2026, month: 12, totals: [], byCountry: null } });
  assert.deepEqual(calls.at(-1), { schema: "platform", name: "reports_month_received_v1", args: { p_organization_id: ORG, p_year: 2026, p_month: 12 } });
  assert.deepEqual(await read({ data: null, error: { code: "42501" } })(admin, 2026, 12), { status: "denied" });
  assert.deepEqual(await read({ data: null, error: { code: "57014" } })(admin, 2026, 12), { status: "unavailable" });
  assert.deepEqual(await read({ data: { schema_version: 9 }, error: null })(admin, 2026, 12), { status: "unavailable" });
  const before = calls.length;
  assert.deepEqual(await read({ data: null, error: null })(salesperson, 2026, 12), { status: "denied" });
  assert.equal(calls.length, before, "a role without finance.read.full is refused before the base is asked");
});
