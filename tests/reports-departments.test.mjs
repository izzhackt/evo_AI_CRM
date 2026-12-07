// «Отделы» в «Отчётах» (решение владельца 08.12.2026, миграция 411): вкладку видит только настоящий администратор (не просмотр роли),
// остальные не получают ни вкладки, ни ссылки; ответ базы разбирается терпимо к лишним ключам и строго к кривым; экран показывает
// строки как есть, фазы дел словом, пустые и ошибочные состояния честно. Все люди выдуманные: репозиторий публичный.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

import { parseDepartmentReports } from "../src/lib/department-reports-contract.ts";
import { staffCanDepartmentsTab } from "../src/lib/platform-access.ts";
import { admissionsPhaseCounts, salesDepartmentView } from "../src/lib/v3/department-reports-view.ts";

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

const ORG = "10000000-0000-4000-8000-000000000411";
const M1 = "41100000-0000-4000-8000-000000000001";
const M2 = "41100000-0000-4000-8000-000000000002";
const M3 = "41100000-0000-4000-8000-000000000003";
const PERIOD = { from: "2026-12-01", to: "2026-12-31" };
const base = { organizationId: ORG, presentationRole: null, platformAccessVersion: 1, assignments: [] };
const admin = { ...base, systemRole: "admin", permissionKeys: [] };
const salesperson = { ...base, systemRole: "staff", permissionKeys: ["lead.read", "sales.register.read", "sales.report.read"] };
const accountant = { ...base, systemRole: "staff", permissionKeys: ["finance.read.full"] };

const good = () => ({
  schema_version: 1, organization_id: ORG, from: PERIOD.from, to: PERIOD.to, leads_open_total: 673, leads_open_owned: 157,
  sales: [{ membership_id: M1, name: "Айбек Тестов", leads_open: 12, leads_new: 5 }, { membership_id: M2, name: null, leads_open: 0, leads_new: 2 }],
  admissions: [{
    membership_id: M3, name: "Бурулай Примерова", cases_open: 9,
    stages: [{ country: "CN", stage: "documents", count: 4 }, { country: "Китай", stage: "visa", count: 3 }, { country: null, stage: "no_such_step", count: 1 }],
    tasks_overdue: 2, documents_waiting: 7,
  }],
});

test("only the real system admin gets the tab: not staff with finance or sales rights, not role preview", () => {
  assert.equal(staffCanDepartmentsTab(admin), true);
  assert.equal(staffCanDepartmentsTab({ ...admin, presentationRole: "sales" }), false);
  assert.equal(staffCanDepartmentsTab(salesperson), false);
  assert.equal(staffCanDepartmentsTab(accountant), false);
});

test("the finance page lists «Отделы» last for the admin and not at all for others; `?tab=departments` of others opens their first tab", async () => {
  const SalesTabView = () => null;
  const DepartmentsTabView = () => null;
  async function page(actor, tab) {
    const load = loader({
      "@/lib/platform-guards": { requireV3PageActor: async () => actor },
      "@/lib/v3/report-links-source": { readReportLink: async () => ({ status: "denied" }) },
      "@/lib/v3/student-debts-source": { readStudentDebts: async () => ({ status: "denied" }) },
      "@/lib/v3/student-receipts-source": { readStudentReceiptQueue: async () => null },
      "@/components/staff/sales-next/SalesTabView": { SalesTabView },
      "@/components/staff/finance-next/DepartmentsTabView": { DepartmentsTabView },
    });
    const element = await load("src/app/(staff)/finance/page.tsx").default({ searchParams: Promise.resolve({ tab }) });
    const tabs = element.props.tabs ? renderToStaticMarkup(element.props.tabs) : "";
    return { type: element.type, labels: [...tabs.matchAll(/<a [^>]*>([^<]+)<\/a>/gu)].map((m) => m[1].trim()) };
  }
  const forAdmin = await page(admin, "departments");
  assert.equal(forAdmin.type, DepartmentsTabView);
  assert.equal(forAdmin.labels.at(-1), "Отделы");
  const preview = await page({ ...admin, presentationRole: "sales" }, "departments");
  assert.ok(!preview.labels.includes("Отделы"));
  const forSales = await page(salesperson, "departments");
  assert.equal(forSales.type, SalesTabView);
  assert.deepEqual(forSales.labels, ["Отчёт продаж"]);
});

test("a good answer parses, extra keys are ignored, a malformed one is refused", () => {
  const withExtras = good();
  withExtras.sales[0].future_key = 1; withExtras.admissions[0].future_key = 1; withExtras.admissions[0].stages[0].future_key = 1;
  const parsed = parseDepartmentReports({ ...withExtras, future_key: 1 }, ORG, PERIOD);
  assert.equal(parsed.leadsOpenTotal, 673);
  assert.equal(parsed.leadsOpenOwned, 157);
  assert.equal(parsed.sales.length, 2);
  assert.equal(parsed.sales[1].name, null);
  assert.equal(parsed.admissions[0].documentsWaiting, 7);
  const bad = [
    { ...good(), organization_id: "other" },
    { ...good(), from: "2026-11-01" },
    { ...good(), schema_version: 2 },
    { ...good(), sales: [{ membership_id: "nope", name: "X", leads_open: 1, leads_new: 1 }] },
    { ...good(), sales: [{ membership_id: M1, name: "X", leads_open: -1, leads_new: 1 }] },
    { ...good(), sales: "none" },
    { ...good(), leads_open_owned: 900 },
    { ...good(), leads_open_total: undefined },
    { ...good(), admissions: [{ ...good().admissions[0], cases_open: 2 }] },
  ];
  for (const raw of bad) assert.throws(() => parseDepartmentReports(raw, ORG, PERIOD));
  assert.throws(() => parseDepartmentReports(null, ORG, PERIOD));
});

test("case steps become phases by words, with the board taken from the case country (not from the free-text programme); an unknown step is not counted", () => {
  const [row] = parseDepartmentReports(good(), ORG, PERIOD).admissions;
  const phases = admissionsPhaseCounts(row.stages);
  assert.deepEqual(phases.map((one) => [one.title.length > 0, one.count]), [[true, 4], [true, 3]], "documents → admission, visa → visa; no_such_step is dropped");
  assert.deepEqual(admissionsPhaseCounts([]), []);
  const phaseOf = (country, stage) => admissionsPhaseCounts([{ country, stage, count: 1 }])[0]?.phase ?? null;
  // Страна словом и кодом — одна доска; свободный текст вместо страны не ломает разбор, а даёт общую доску.
  for (const stage of ["documents", "confirmed", "visa", "arrived"]) {
    assert.equal(phaseOf("Китай", stage), phaseOf("CN", stage), stage);
    assert.equal(phaseOf("Яз год", stage), phaseOf(null, stage), stage);
  }
  assert.equal(phaseOf("CN", "documents"), "admission");
  assert.equal(phaseOf("MY", "visa"), "visa");
});

test("sales rows come from the register by manager; leads and calls only for mapped labels; staff without a sale still get a row", () => {
  const { sales } = parseDepartmentReports(good(), ORG, PERIOD);
  const metrics = (calls, answered) => ({ calls: { in: calls, out: 0 }, answered: { in: answered, out: 0 } });
  const NURLAN = "41100000-0000-4000-8000-000000000009";
  const register = [
    { key: "айбек т.", name: "Айбек Тестов", count: 4, membershipId: M1 },
    { key: "гульзат", name: "Гульзат Образцова", count: 9, membershipId: null },
  ];
  const ready = { status: "ready", report: { managers: [{ membershipId: M1, name: "Айбек Тестов", ...metrics(10, 6) }, { membershipId: NURLAN, name: "Нурлан Образцов", ...metrics(3, 1) }] } };
  const view = salesDepartmentView(sales, register, ready);
  assert.equal(view.calls, "ready");
  assert.equal(view.salesShown, true);
  const mapped = view.rows.find((r) => r.name === "Айбек Тестов");
  assert.deepEqual([mapped.sales, mapped.leadsOpen, mapped.calls], [4, 12, { total: 10, answered: 6 }]);
  const unmapped = view.rows.find((r) => r.name === "Гульзат Образцова");
  assert.deepEqual([unmapped.sales, unmapped.leadsOpen, unmapped.calls], [9, null, null]);
  assert.equal(view.rows[0].name, "Гульзат Образцова", "most sales first");
  const callsOnly = view.rows.find((r) => r.name === "Нурлан Образцов");
  assert.deepEqual([callsOnly.sales, callsOnly.leadsOpen, callsOnly.calls], [null, 0, { total: 3, answered: 1 }]);
  assert.ok(view.rows.some((r) => r.id === M2 && r.leadsOpen === 0 && r.sales === null), "an owner of leads without a sale keeps a row");
  assert.equal(salesDepartmentView(sales, register, { status: "off" }).rows.every((r) => r.calls === null), true);
  assert.equal(salesDepartmentView(sales, register, { status: "unavailable" }).calls, "unavailable");
  const noRegister = salesDepartmentView(sales, null, { status: "off" });
  assert.equal(noRegister.salesShown, false);
  assert.ok(noRegister.rows.every((r) => r.sales === null));
});

test("the screen shows each department with its rows, short names, empty and failed states", () => {
  const load = loader({});
  const { DepartmentsNext } = load("src/components/staff/finance-next/DepartmentsNext.tsx");
  const reports = parseDepartmentReports(good(), ORG, PERIOD);
  const register = [{ key: "гульзат", name: "Гульзат Образцова", count: 9, membershipId: null }];
  const show = (props) => renderToStaticMarkup(createElement(DepartmentsNext, props));
  const html = show({ read: { status: "available", reports }, sales: salesDepartmentView(reports.sales, register, { status: "off" }), periodText: "декабрь" });
  assert.match(html, /Продажи/u);
  assert.match(html, /Поступление/u);
  assert.match(html, /Айбек Т\./u);
  assert.match(html, /Бурулай П\./u);
  assert.match(html, /Без имени/u);
  assert.match(html, /Гульзат О\./u);
  assert.match(html, /Продаж за месяц/u);
  assert.doesNotMatch(html, /Звонков за месяц/u, "telephony off: no calls column");
  assert.match(html, /За сотрудниками закреплено 157 из 673 открытых лидов\./u);
  const empty = { status: "available", reports: { ...reports, sales: [], admissions: [], leadsOpenTotal: 10, leadsOpenOwned: 9 } };
  const emptyHtml = show({ read: empty, sales: salesDepartmentView([], [], { status: "off" }), periodText: "декабрь" });
  assert.match(emptyHtml, /Ни за одним куратором нет дел в работе\./u);
  assert.match(emptyHtml, /Нет продаж в этом месяце, нет лидов и звонков у сотрудников\./u);
  assert.doesNotMatch(emptyHtml, /За сотрудниками закреплено/u, "no warning when most leads have an owner");
  assert.match(show({ read: { status: "unavailable" }, sales: null, periodText: "" }), /Не удалось загрузить/u);
  assert.match(show({ read: { status: "denied" }, sales: null, periodText: "" }), /Нет доступа/u);
});

test("the source refuses non-admins before asking the database, maps a database refusal, and parses a good answer", async () => {
  const calls = [];
  const client = (result) => async () => ({ schema: () => ({ rpc: async (name, args) => { calls.push({ name, args }); return result; } }) });
  const load = loader({ "../supabase/server.ts": { createSupabaseServerClient: async () => null } });
  const { readDepartmentReports } = load("src/lib/v3/department-reports-source.ts");
  assert.deepEqual(await readDepartmentReports(salesperson, PERIOD, "2026-12-08", client({ data: good(), error: null })), { status: "denied" });
  assert.deepEqual(calls, []);
  assert.deepEqual(await readDepartmentReports({ ...admin, presentationRole: "sales" }, PERIOD, "2026-12-08", client({ data: good(), error: null })), { status: "denied" });
  assert.equal((await readDepartmentReports(admin, PERIOD, "2026-12-08", client({ data: good(), error: null }))).status, "available");
  assert.deepEqual(calls[0].args, { p_organization_id: ORG, p_from: PERIOD.from, p_to: PERIOD.to, p_today: "2026-12-08" });
  assert.deepEqual(await readDepartmentReports(admin, PERIOD, "2026-12-08", client({ data: null, error: { code: "42501" } })), { status: "denied" });
  assert.deepEqual(await readDepartmentReports(admin, PERIOD, "2026-12-08", client({ data: null, error: { code: "XX000" } })), { status: "unavailable" });
  assert.deepEqual(await readDepartmentReports(admin, PERIOD, "2026-12-08", client({ data: { schema_version: 1 }, error: null })), { status: "unavailable" });
});
