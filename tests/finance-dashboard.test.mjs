// Дашборд «Финансового отчёта» (владелец 31.12.2026): получено за месяц, ждём по графику, просрочено, долги по валютам, по
// направлениям и «с кем говорить сегодня». Проверяется: суммы (валюты не складываются, SOM и KGS — одни деньги, «≈ сом» только по курсу
// EVO), направления, ошибки чтения, строгий разбор ответа графика, кто может читать, что на экране и на странице.
// Все данные синтетические (выдуманные имена и суммы): репозиторий публичный. Функции базы — supabase/tests/platform_finance_dashboard.sql.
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

const shared = loader({});
const { financeDashboard, directionOfCountry } = shared("src/lib/v3/finance-dashboard.ts");
const { parseFinanceSchedule } = shared("src/lib/finance-dashboard-contract.ts");

const ORG = "51300000-0000-4000-8000-000000000001";
const CASE_A = "51300000-0000-4000-8000-00000000000a";
const CASE_B = "51300000-0000-4000-8000-00000000000b";
const base = { organizationId: ORG, presentationRole: null, platformAccessVersion: 1, assignments: [] };
const admin = { ...base, systemRole: "admin", permissionKeys: [] };
const accountant = { ...base, systemRole: "staff", permissionKeys: ["finance.read.full"] };
const salesperson = { ...base, systemRole: "staff", permissionKeys: ["lead.read", "sales.register.read", "sales.report.read", "finance.read.summary"] };

/** Выдуманный график: одна просрочка в USD и платёж впереди в EUR. */
const rawSchedule = (over = {}) => ({
  schema_version: 1, organization_id: ORG, today: "2026-12-31", horizon_days: 30, soon_days: 7, added_later: true,
  totals: [
    { currency: "USD", overdue_minor: 100000, overdue_students: 1, expected_minor: 300000, expected_students: 1, undated_minor: 300000 },
    { currency: "EUR", overdue_minor: 0, expected_minor: 40000, undated_minor: 0 },
  ],
  by_country: [{ country: "CN", currency: "USD", overdue_minor: 100000, expected_minor: 300000 }, { country: "IT", currency: "EUR", overdue_minor: 0, expected_minor: 40000 }],
  talk: [
    { case_id: CASE_A, student_name: "Студент Примерный А", curator: "Куратор Тестовый", currency: "USD", amount_minor: 100000, due_on: "2026-12-28", new_key: 1 },
    { case_id: CASE_B, student_name: null, curator: null, currency: "EUR", amount_minor: 40000, due_on: "2027-01-05" },
  ],
  talk_count: 2, overdue_students: 1, expected_students: 2, next_due_on: "2027-01-05",
  rates: [{ currency: "USD", kgs_per_unit: "88.0000", updated_at: "2026-12-30T10:00:00+00:00" }, { currency: "EUR", kgs_per_unit: "102.0000", updated_at: "2026-12-29T10:00:00+00:00" }],
  ...over,
});
const available = (over) => ({ status: "available", schedule: parseFinanceSchedule(rawSchedule(over), ORG) });
const received = { status: "available", received: { year: 2026, month: 12,
  totals: [{ currency: "KGS", receivedMinor: "5000000", studentCount: 2 }, { currency: "SOM", receivedMinor: "1000000", studentCount: 1 }, { currency: "USD", receivedMinor: "250000", studentCount: 3 }],
  byCountry: [{ country: "CN", currency: "USD", receivedMinor: "200000" }, { country: "Китай", currency: "USD", receivedMinor: "50000" },
    { country: "Италия/Чехия", currency: "KGS", receivedMinor: "5000000" }, { country: "", currency: "SOM", receivedMinor: "1000000" }] } };
const debts = { status: "available", rates: { USD: 88, EUR: 102 }, debts: { rows: [], rowCount: 5, truncated: false,
  totals: [{ currency: "USD", debtMinor: 700000, costMinor: 1000000, paidMinor: 300000, rowCount: 4 }, { currency: "EUR", debtMinor: 120000, costMinor: 200000, paidMinor: 80000, rowCount: 1 }],
  countryTotals: [{ country: "CN", currency: "USD", debtMinor: 700000 }, { country: "IT", currency: "EUR", debtMinor: 120000 }] } };
const full = () => financeDashboard({ today: "2026-12-31", received, debts, schedule: available() });

const text = (html) => html.replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ");

test("sums stay per currency, SOM joins KGS, the soms hint uses the EVO rate and the rate is named", () => {
  const d = full();
  assert.equal(d.month, "декабрь");
  assert.deepEqual(d.received.lines, [{ currency: "KGS", minor: 6000000 }, { currency: "USD", minor: 250000 }]);
  assert.match(d.received.soms, /^≈ 280\s000\sсом$/u);
  assert.deepEqual(d.expected.lines, [{ currency: "EUR", minor: 40000 }, { currency: "USD", minor: 300000 }]);
  assert.deepEqual([d.expected.days, d.expected.students, d.expected.undated], [30, 2, [{ currency: "USD", minor: 300000 }]]);
  assert.deepEqual(d.overdue.lines, [{ currency: "USD", minor: 100000 }]);
  assert.equal(d.overdue.students, 1);
  assert.match(d.overdue.soms, /^≈ 88\s000\sсом$/u);
  assert.deepEqual(d.debt.lines, [
    { currency: "EUR", debtMinor: 120000, costMinor: 200000, paidMinor: 80000, rowCount: 1 },
    { currency: "USD", debtMinor: 700000, costMinor: 1000000, paidMinor: 300000, rowCount: 4 },
  ]);
  assert.match(d.debt.soms, /^≈ 738\s400\sсом$/u);
  assert.equal(d.rateLine, "Курс EVO: 1 USD = 88 KGS · 1 EUR = 102 KGS");
  // Без курса нет ни «≈ сом», ни строки курса; суммы те же.
  const noRate = financeDashboard({ today: "2026-12-31", received, debts: { ...debts, rates: undefined }, schedule: available({ rates: undefined }) });
  assert.deepEqual([noRate.received.soms, noRate.debt.soms, noRate.rateLine], [null, null, null]);
  assert.deepEqual(noRate.received.lines, d.received.lines);
});

test("directions: case codes and sale words meet in one row, «Италия/Чехия» is Europe, order and names are the staff ones", () => {
  const rows = full().directions;
  assert.deepEqual(rows.map((row) => [row.key, row.label]), [["CN", "Китай"], ["EUROPE", "Европа"], ["unknown", "Не указана"]]);
  const [cn, europe, unknown] = rows;
  assert.deepEqual(cn.received, [{ currency: "USD", minor: 250000 }]);
  assert.deepEqual([cn.expected, cn.overdue, cn.debt], [[{ currency: "USD", minor: 300000 }], [{ currency: "USD", minor: 100000 }], [{ currency: "USD", minor: 700000 }]]);
  assert.deepEqual([europe.received, europe.expected, europe.overdue, europe.debt], [[{ currency: "KGS", minor: 5000000 }], [{ currency: "EUR", minor: 40000 }], [], [{ currency: "EUR", minor: 120000 }]]);
  assert.deepEqual(unknown.received, [{ currency: "KGS", minor: 1000000 }]);
  for (const [raw, key] of [["CN", "CN"], ["Малайзия", "MY"], ["Италия/Чехия", "EUROPE"], ["европа", "EUROPE"], ["Китай, Малайзия", "other"], ["Итлаия", "other"], ["  ", "unknown"]]) {
    assert.equal(directionOfCountry(raw), key, raw);
  }
});

test("a read that failed or was refused is said, never drawn as zero", () => {
  const d = financeDashboard({ today: "2026-12-31", received: { status: "unavailable" }, debts, schedule: { status: "denied" } });
  assert.deepEqual([d.received, d.expected, d.overdue, d.talk], Array(4).fill({ status: "failed" }));
  assert.equal(d.debt.status, "ready");
  assert.ok(d.directions.every((row) => row.received === null && row.expected === null && row.overdue === null));
  assert.deepEqual(financeDashboard({ today: "2026-12-31", received: { status: "unavailable" }, debts: { status: "unavailable" }, schedule: { status: "unavailable" } }).directions, []);
  // Всё в сомах: курс всё равно назван — долг мог пересчитать оплату в другой валюте.
  const soms = financeDashboard({ today: "2026-12-31", debts, schedule: { status: "unavailable" },
    received: { status: "available", received: { year: 2026, month: 12, totals: [{ currency: "KGS", receivedMinor: "100", studentCount: 1 }], byCountry: null } } });
  assert.equal(soms.rateLine, "Курс EVO: 1 USD = 88 KGS · 1 EUR = 102 KGS");
});

test("a currency converted into soms is named in the rate line, with KZT and CNY only when they are on the screen", () => {
  const rates = [...rawSchedule().rates, { currency: "KZT", kgs_per_unit: "0.1700" }, { currency: "CNY", kgs_per_unit: "12.3000" }];
  const d = financeDashboard({ today: "2026-12-31", debts, schedule: available({ rates }),
    received: { status: "available", received: { year: 2026, month: 12, totals: [{ currency: "KZT", receivedMinor: "100000", studentCount: 1 }], byCountry: [] } } });
  assert.equal(d.rateLine, "Курс EVO: 1 USD = 88 KGS · 1 EUR = 102 KGS · 1 KZT = 0,17 KGS");
  assert.match(d.received.soms, /^≈ 170\sсом$/u);
});

test("«с кем говорить»: days to the due date from the Bishkek day, a missing name is said", () => {
  const { talk } = full();
  assert.deepEqual(talk.rows.map((row) => [row.student, row.curator, row.amount, row.dueOn, row.days]), [
    ["Студент Примерный А", "Куратор Тестовый", { currency: "USD", minor: 100000 }, "2026-12-28", -3],
    ["Имя не указано", null, { currency: "EUR", minor: 40000 }, "2027-01-05", 5],
  ]);
  assert.deepEqual([talk.total, talk.soonDays, talk.nextDueOn], [2, 7, "2027-01-05"]);
});

test("a student with two payments ahead gets two rows of one case and currency, each with its own key", () => {
  const first = rawSchedule().talk[1];
  const d = financeDashboard({ today: "2026-12-31", received, debts,
    schedule: available({ talk: [first, { ...first, amount_minor: 50000, due_on: "2027-01-07" }], talk_count: 2 }) });
  assert.equal(d.talk.rows.length, 2);
  assert.equal(new Set(d.talk.rows.map((row) => row.id)).size, 2);
});

test("the schedule answer is read strictly, extra keys are tolerated", () => {
  const schedule = parseFinanceSchedule(rawSchedule(), ORG);
  assert.deepEqual(schedule.rates, { USD: 88, EUR: 102 });
  assert.equal(schedule.talk.length, 2);
  // Просроченные и ближайшие ограничены порознь, по 100: вместе до 200 строк.
  const rows = (n) => ({ talk: Array.from({ length: n }, () => rawSchedule().talk[0]), talk_count: n });
  assert.equal(parseFinanceSchedule(rawSchedule(rows(200)), ORG).talk.length, 200);
  assert.throws(() => parseFinanceSchedule(rawSchedule(rows(201)), ORG));
  const [first, second] = rawSchedule().totals;
  for (const bad of [{ schema_version: 2 }, { organization_id: CASE_A }, { today: "31.12.2026" }, { talk_count: 1 }, { overdue_students: -1 },
    { totals: [first, first] }, { totals: [{ ...second, overdue_minor: "0" }] }, { talk: [{ ...rawSchedule().talk[0], amount_minor: 0 }] },
    { talk: [{ ...rawSchedule().talk[0], case_id: "not-an-id" }] }, { by_country: null }]) {
    assert.throws(() => parseFinanceSchedule(rawSchedule(bad), ORG), JSON.stringify(bad));
  }
});

test("the schedule read asks only the database function, never for a role without finance.read.full, and maps a refusal to «denied»", async () => {
  const source = (result) => {
    const rpcs = [];
    const client = { schema: (schema) => ({ rpc: async (name, args) => { rpcs.push([schema, name, args]); return result; } }) };
    const load = loader({ "../supabase/server.ts": { createSupabaseServerClient: async () => client } });
    return { rpcs, read: load("src/lib/v3/finance-dashboard-source.ts").readFinanceSchedule };
  };
  for (const actor of [admin, accountant]) {
    const ok = source({ data: rawSchedule(), error: null });
    assert.equal((await ok.read(actor)).status, "available");
    assert.deepEqual(ok.rpcs, [["platform", "finance_schedule_v1", { p_organization_id: ORG }]]);
  }
  for (const actor of [salesperson, { ...admin, presentationRole: "sales" }]) {
    const refused = source({ data: rawSchedule(), error: null });
    assert.deepEqual(await refused.read(actor), { status: "denied" });
    assert.equal(refused.rpcs.length, 0);
  }
  assert.deepEqual(await source({ data: null, error: { code: "42501" } }).read(accountant), { status: "denied" });
  assert.deepEqual(await source({ data: null, error: { code: "57014" } }).read(accountant), { status: "unavailable" });
  assert.deepEqual(await source({ data: { schema_version: 9 }, error: null }).read(admin), { status: "unavailable" });
});

test("the screen: four figures, who to talk to with a link to «Деньги», directions; words for empty and failed; no raw keys", () => {
  const { FinanceDashboard } = shared("src/components/staff/finance-next/FinanceDashboard.tsx");
  const render = (dashboard) => renderToStaticMarkup(createElement(FinanceDashboard, { dashboard }));
  const html = render(full());
  const seen = text(html);
  for (const words of [/Получено за декабрь/u, /Ждём по графику/u, /Просрочено/u, /Долг по договорам/u, /С кем говорить сегодня/u, /По направлениям/u,
    /за 30 дней вперёд · студентов: 2/u, /Без срока: 3\s000 USD/u, /договоры 10\s000 USD · оплачено 3\s000 USD/u, /28\.12 · просрочено 3 дн\./u, /05\.01 · через 5 дн\./u, /Курс EVO: 1 USD = 88 KGS/u,
    /Китай/u, /Европа/u, /Не указана/u]) assert.match(seen, words);
  assert.match(html, new RegExp(`href="/profile\\?case=${CASE_A}&amp;tab=money"`, "u"));
  assert.doesNotMatch(seen, /\b(CN|MY|EUROPE|IT|unknown|overdue|expected|undated|null|undefined|NaN)\b/u);

  const empty = text(render(financeDashboard({ today: "2026-12-31", received, debts,
    schedule: available({ talk: [], talk_count: 0, next_due_on: "2027-01-10", totals: [{ currency: "USD", overdue_minor: 0, expected_minor: 0, undated_minor: 500000 }] }) })));
  assert.match(empty, /Нет платежей на этой неделе/u);
  assert.match(empty, /В ближайшие 30 дней по графику ничего не ждём/u);
  assert.match(empty, /Ближайший срок — 10\.01\./u);
  assert.match(empty, /Без срока 5\s000 USD: такие платежи сюда не попадают, поставьте срок в деле\./u);
  assert.match(empty, /Просроченных платежей нет/u);
  assert.match(empty, /Без срока: 5\s000 USD/u);
  assert.match(empty, /Платежи без срока просроченными не считаются\./u);

  // Много старых долгов: сегодняшний платёж всё равно виден без «Все».
  const row = (n, due) => ({ ...rawSchedule().talk[0], case_id: `51300000-0000-4000-8000-0000000001${String(n).padStart(2, "0")}`, student_name: `Должник ${n}`, due_on: due });
  const many = [...Array.from({ length: 12 }, (_, i) => row(i + 1, `2026-12-${String(i + 1).padStart(2, "0")}`)),
    { ...row(13, "2026-12-31"), student_name: "Платёж Сегодняшний" }];
  const crowded = text(render(financeDashboard({ today: "2026-12-31", received, debts, schedule: available({ talk: many, talk_count: 13, overdue_students: 12 }) })));
  assert.match(crowded, /Платёж Сегодняшний/u);
  assert.match(crowded, /Должник 7(?!\d)/u);
  assert.doesNotMatch(crowded, /Должник 8(?!\d)/u);

  const failed = text(render(financeDashboard({ today: "2026-12-31", received: { status: "unavailable" }, debts: { status: "unavailable" }, schedule: { status: "unavailable" } })));
  assert.match(failed, /Не загрузилось/u);
  assert.match(failed, /Не удалось загрузить график платежей/u);
  assert.match(failed, /Часть сумм не загрузилась/u);
  assert.doesNotMatch(failed, /Пока нет ни платежей/u);
  const nothing = text(render(financeDashboard({ today: "2026-12-31", received: { status: "available", received: { year: 2026, month: 12, totals: [], byCountry: [] } },
    debts: { status: "available", debts: { rows: [], rowCount: 0, truncated: false, totals: [], countryTotals: [] } },
    schedule: available({ totals: [], by_country: [], talk: [], talk_count: 0, overdue_students: 0, expected_students: 0, next_due_on: null }) })));
  assert.match(nothing, /Пока нет ни платежей, ни долгов по направлениям/u);
});

test("the page: the dashboard sits above the debts and Looker; without any read allowed there is no dashboard", async () => {
  const link = { status: "available", link: { reportKey: "finance", configured: false, reportId: null, pageId: null, version: 0, updatedAt: null } };
  const page = async (reads) => {
    const calls = [];
    const load = loader({
      "@/lib/platform-guards": { requireV3PageActor: async () => accountant },
      "@/lib/v3/report-links-source": { readReportLink: async () => link },
      "@/lib/v3/student-debts-source": { readStudentDebts: async () => reads.debts },
      "@/lib/v3/month-received-source": { readMonthReceived: async (_actor, year, month) => { calls.push([year, month]); return reads.received; } },
      "@/lib/v3/finance-dashboard-source": { readFinanceSchedule: async () => reads.schedule },
      "@/lib/v3/onec-export-source": { readOnecStatus: async () => reads.onec },
      "@/lib/v3/onec-export-actions": { exportOnecAction: async () => ({}), downloadOnecAction: async () => ({}) },
      "@/components/staff/sales-next/SalesTabView": { SalesTabView: () => null },
    });
    const element = await load("src/app/(staff)/finance/page.tsx").default({ searchParams: Promise.resolve({ tab: "finance" }) });
    const html = renderToStaticMarkup(createElement(load("src/components/staff/finance-next/FinanceNextPage.tsx").FinanceNextPage, element.props));
    return { html, calls };
  };
  const onec = { status: "ok", value: { today: "2026-12-31", firstFrom: null, last: null, pending: null, held: [], heldCount: 0, batches: [] } };
  const shown = await page({ received, debts, schedule: available(), onec });
  assert.equal(shown.calls.length, 1);
  const order = ['data-testid="v3-finance-dashboard"', 'data-testid="v3-onec-export"', 'id="debts"', "Цифры — из Google Таблицы финансиста"]
    .map((part) => shown.html.indexOf(part));
  assert.ok(order[0] >= 0 && order.every((at, i) => i === 0 || order[i - 1] < at), String(order));
  assert.equal((shown.html.match(/Курс EVO:/gu) ?? []).length, 1, "the rate is named once");
  const hidden = await page({ received: { status: "denied" }, debts: { status: "denied" }, schedule: { status: "denied" }, onec: { status: "denied" } });
  assert.doesNotMatch(hidden.html, /v3-finance-dashboard|v3-onec-export/u);
});
