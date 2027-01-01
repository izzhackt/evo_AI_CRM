// «Лиды и конверсия» на «Сегодня» отдела продаж (31.12.2026). Проверяется то, что обещано экрану: цифры складываются по периоду,
// человеку и источнику; перенос из amoCRM входит в общий итог, а звонки телефонии — нет; на малой базе нет процента; вкладка не про
// продажи карточки не показывает; кто продаж не ведёт, до базы не доходит. Счёт и права в самой базе доказывает
// supabase/tests/platform_sales_conversion_dashboard.sql. Данные синтетические.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import test from "node:test";
import ts from "typescript";

import { parseSalesConversion, salesCounts, salesListAddress, salesListHref, salesListNote, salesOwner, salesShare } from "../src/lib/v3/today-sales.ts";

const require = createRequire(import.meta.url);
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
/** Серверное чтение с настоящими соседними модулями; подменён только клиент базы по умолчанию (тесты дают свой). */
function loader(overrides = {}) {
  const cache = new Map();
  function load(path) {
    if (cache.has(path)) return cache.get(path).exports;
    const code = ts.transpileModule(read(path), { fileName: path, compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
    } }).outputText;
    const compiled = { exports: {} };
    cache.set(path, compiled);
    const resolveFile = (base) => [`${base}.ts`, `${base}.tsx`, base, `${base}/index.ts`].find((file) => existsSync(new URL(`../${file}`, import.meta.url)) && /\.tsx?$/.test(file));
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
const { readSalesLeads, readTodaySales } = loader({ "../supabase/server.ts": { createSupabaseServerClient: async () => { throw new Error("test passes its own client"); } } })("src/lib/v3/today-sales-source.ts");

const id = (n) => `aaaaaaaa-1111-4111-8111-${String(n).padStart(12, "0")}`;
const ORG = id(1);
const A = id(11);
const B = id(12);
const row = (period, owner, source, leads, rest = {}) => ({ period, owner, source, leads, qualified: 0, meeting: 0, met: 0, handed: 0, previous: 0, ...rest });
const ROWS = [
  row("month", A, "whatsapp", 20, { qualified: 8, meeting: 3, met: 2, handed: 1, previous: 5 }),
  row("month", B, "instagram", 6, { qualified: 1 }),
  row("month", null, "other", 4, { previous: 2 }),
  row("month", A, "calls", 30, { qualified: 3, handed: 1 }),
  row("month", B, "amocrm", 40, { qualified: 9, handed: 4, previous: 9 }),
  row("week", A, "whatsapp", 7, { qualified: 2 }),
];
const everyone = { membershipId: null, unowned: false };

test("числа складываются по периоду, человеку и источнику; amoCRM в общем итоге, а звонки телефонии — нет", () => {
  assert.deepEqual(salesCounts(ROWS, "month", everyone, "total"), { leads: 70, qualified: 18, meeting: 3, met: 2, handed: 5, previous: 16 });
  assert.deepEqual(salesCounts(ROWS, "month", { membershipId: A, unowned: false }, "total"), { leads: 20, qualified: 8, meeting: 3, met: 2, handed: 1, previous: 5 });
  assert.equal(salesCounts(ROWS, "month", { membershipId: B, unowned: false }, "total").leads, 46);
  assert.equal(salesCounts(ROWS, "month", { membershipId: null, unowned: true }, "total").leads, 4);
  assert.equal(salesCounts(ROWS, "month", everyone, "calls").leads, 30);
  assert.equal(salesCounts(ROWS, "month", everyone, "amocrm").handed, 4);
  assert.equal(salesCounts(ROWS, "week", everyone, "total").leads, 7);
  assert.equal(salesCounts(ROWS, "today", everyone, "total").leads, 0);
});

test("процент — доля от лидов: меньше десяти без процента, ноль из многих — число, «100 %» только когда все", () => {
  assert.equal(salesShare(3, 9), null);
  assert.equal(salesShare(0, 0), null);
  assert.equal(salesShare(0, 10), "0 %");
  assert.equal(salesShare(4, 214), "2 %");
  assert.equal(salesShare(1, 400), "<1 %");
  assert.equal(salesShare(199, 200), "99 %");
  assert.equal(salesShare(12, 12), "100 %");
});

test("открытый список за числом весь в адресе: вкладка и число группы остаются, чужое значение — без списка", () => {
  const list = { step: "qualified", period: "week", source: "whatsapp" };
  const href = salesListHref("/main#who=sales-x&group=today", list);
  assert.equal(href, "/main#who=sales-x&group=today&sales=qualified&period=week&source=whatsapp");
  assert.deepEqual(salesListAddress(href.slice(href.indexOf("#"))), list);
  assert.equal(salesListHref("/main", list), "/main#sales=qualified&period=week&source=whatsapp");
  for (const hash of ["", "#who=sales", "#sales=x&period=week&source=whatsapp", "#sales=leads&period=year&source=total", "#sales=leads&period=week&source=x", "#sales=leads"]) {
    assert.equal(salesListAddress(hash), null, hash);
  }
  assert.equal(salesListNote(list, "Мои"), "7 дней · WhatsApp · Мои");
  assert.equal(salesListNote({ ...list, source: "total" }, null), "7 дней · без авто-звонков");
});

test("ответ базы: лишние поля не мешают, испорченная строка — отказ целиком", () => {
  const body = { scope: "team", today: "2026-12-31", rows: [{ ...row("month", A, "whatsapp", 2), extra: true }], later: 1 };
  assert.deepEqual(parseSalesConversion(body).rows, [row("month", A, "whatsapp", 2)]);
  for (const broken of [
    null, { ...body, scope: "all" }, { ...body, today: "31.12" }, { ...body, rows: {} },
    { ...body, rows: [row("year", A, "whatsapp", 1)] }, { ...body, rows: [row("month", A, "fax", 1)] },
    { ...body, rows: [row("month", "nobody", "whatsapp", 1)] }, { ...body, rows: [row("month", A, "whatsapp", -1)] },
    { ...body, rows: [row("month", A, "whatsapp", 1.5)] },
  ]) assert.equal(parseSalesConversion(broken), null, JSON.stringify(broken));
});

test("чьи цифры на вкладке: отдел, человек, ничьи, «Мой список»; вкладка не про продажи — карточки нет", () => {
  const sales = { section: "sales" };
  const admissions = { section: "admissions" };
  const me = id(99);
  const team = (departments, who, department) => salesOwner("team", { departments }, { who, department }, me);
  assert.deepEqual(team([], "all", null), everyone, "у кого вкладок нет, тот видит отдел целиком");
  assert.deepEqual(team([sales], "all", null), everyone);
  assert.deepEqual(team([sales], `sales-${A}`, sales), { membershipId: A, unowned: false });
  assert.deepEqual(team([sales], "sales-none", sales), { membershipId: null, unowned: true });
  assert.deepEqual(team([sales], "own", null), { membershipId: me, unowned: false });
  assert.deepEqual(team([sales, admissions], "sales", sales), everyone);
  assert.equal(team([sales, admissions], "admissions", admissions), null);
  assert.equal(team([sales, admissions], `admissions-${A}`, admissions), null);
  assert.equal(team([admissions], "all", null), null);
  const own = (departments, who) => salesOwner("own", { departments }, { who, department: null }, me);
  assert.deepEqual(own([], "all"), { membershipId: me, unowned: false });
  assert.deepEqual(own([sales], "own"), { membershipId: me, unowned: false });
  assert.deepEqual(own([sales], "all"), { membershipId: me, unowned: false }, "на «Весь отдел» — свои, под заголовком «Мои»");
  assert.deepEqual(salesOwner("own", { departments: [sales, admissions] }, { who: "sales", department: sales }, me), { membershipId: me, unowned: false });
  for (const who of [`sales-${A}`, "sales-none"]) {
    assert.equal(salesOwner("own", { departments: [sales] }, { who, department: sales }, me), null, "чужая вкладка с только своими цифрами вводила бы в заблуждение");
  }
  assert.equal(salesOwner("own", { departments: [admissions] }, { who: "all", department: null }, me), null);
});

const actor = (permissionKeys, over = {}) => ({ organizationId: ORG, membershipId: A, systemRole: "staff", presentationRole: null, permissionKeys, ...over });
const seller = actor(["lead.read", "lead.sales.workflow.manage"]);
const curator = actor(["lead.read", "case.read.full", "task.manage"]);
/** Клиент базы, который запоминает вызовы. */
function database(answer) {
  const calls = [];
  return { calls, open: async () => ({ schema: (schema) => ({ rpc: async (name, args) => { calls.push({ schema, name, args }); return typeof answer === "function" ? answer() : answer; } }) }) };
}
const BODY = { scope: "own", today: "2026-12-31", rows: [row("month", A, "whatsapp", 12)] };

test("цифры читает только тот, кто ведёт продажи; куратор и просмотр роли до базы не доходят", async () => {
  const db = database({ data: BODY, error: null });
  assert.deepEqual(await readTodaySales(curator, db.open), { status: "hidden" });
  assert.deepEqual(await readTodaySales(actor([], { systemRole: "admin", presentationRole: "sales" }), db.open), { status: "hidden" });
  assert.equal(db.calls.length, 0);
  const read = await readTodaySales(seller, db.open);
  assert.equal(read.status, "available");
  assert.equal(read.actorMembershipId, A);
  assert.equal(read.data.rows[0].leads, 12);
  assert.deepEqual(db.calls, [{ schema: "platform", name: "staff_sales_conversion_v1", args: { p_organization_id: ORG } }]);
});

test("отказ базы прячет карточку, сбой и чужой ответ — «не прочиталось», а не пустые числа", async () => {
  assert.deepEqual(await readTodaySales(seller, database({ data: null, error: { code: "42501" } }).open), { status: "hidden" });
  assert.deepEqual(await readTodaySales(seller, database({ data: null, error: { code: "57014" } }).open), { status: "unavailable" });
  assert.deepEqual(await readTodaySales(seller, database({ data: { scope: "own" }, error: null }).open), { status: "unavailable" });
  assert.deepEqual(await readTodaySales(seller, async () => { throw new Error("offline"); }), { status: "unavailable" });
});

test("лиды за числом: отбор уходит в базу как есть, имя, этап, день по Бишкеку и ссылка — словами экрана", async () => {
  const lead = (n, fields) => ({ lead_id: id(n), name: "Нурай Образцова", phone: "+996700000011", source: "whatsapp", stage: "qualified", owner: "Бурулай Примерова", created_at: "2026-12-30T20:30:00+00:00", ...fields });
  const db = database({ data: { total: 3, rows: [lead(1, {}), lead(2, { name: "Неизвестный номер ••••0011", source: "phone_call", stage: "handed_off", owner: null }), lead(3, { stage: "closed" }),
    lead(4, { stage: "new", owner: null }), lead(5, { stage: "new" })] }, error: null });
  const query = { period: "week", source: "total", step: "qualified", owner: B, unowned: false, offset: 50 };
  const read = await readSalesLeads(seller, query, db.open);
  assert.equal(read.status, "ok");
  assert.equal(read.total, 3);
  assert.deepEqual(read.rows[0], { id: id(1), name: "Нурай Образцова", href: `/profile?id=${id(1)}`, createdDay: "2026-12-31", stage: "Лид квалифицирован", owner: "Бурулай Примерова" });
  assert.deepEqual([read.rows[1].stage, read.rows[1].owner, read.rows[2].stage], ["Переданы", null, "Закрыт"]);
  assert.deepEqual([read.rows[3].stage, read.rows[4].stage], ["Неразобранное", "Лид распределён"], "без ответственного лида никому не распределили");
  assert.ok(read.rows[1].name.includes("0011"), read.rows[1].name);
  assert.deepEqual(db.calls, [{ schema: "platform", name: "staff_sales_conversion_leads_v1", args: {
    p_organization_id: ORG, p_period: "week", p_source: "total", p_step: "qualified", p_owner_membership_id: B, p_unowned: false, p_limit: 50, p_offset: 50,
  } }]);
});

test("кривой отбор и чужая роль — отказ до базы; отказ базы — ошибка, а не пустой список", async () => {
  const db = database({ data: { total: 0, rows: [] }, error: null });
  const good = { period: "month", source: "total", step: "leads", owner: null, unowned: false, offset: 0 };
  for (const query of [
    { ...good, period: "year" }, { ...good, source: "sales_report" }, { ...good, source: "new" }, { ...good, step: "won" }, { ...good, owner: "nobody" },
    { ...good, unowned: "yes" }, { ...good, offset: -1 }, { ...good, offset: 1.5 },
  ]) assert.deepEqual(await readSalesLeads(seller, query, db.open), { status: "error" }, JSON.stringify(query));
  assert.deepEqual(await readSalesLeads(curator, good, db.open), { status: "error" });
  assert.equal(db.calls.length, 0);
  assert.deepEqual(await readSalesLeads(seller, good, database({ data: null, error: { code: "42501" } }).open), { status: "error" });
});
