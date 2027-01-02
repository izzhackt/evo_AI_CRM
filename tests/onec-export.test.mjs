// Выгрузка в 1С (31.12.2026): строгий разбор ответа базы, файл XLSX (листы «Оплаты», «Возвраты», «Договоры», «Контрагенты» с
// тем, что сделать), адаптер (отказы, пусто, прямой обмен выключен), серверные действия (кто может) и экран (статус, кнопка,
// «Проверьте связь» с «Это разное», прошлые файлы).
// Все данные выдуманы. Журнал, повтор без дублей и права в базе — supabase/tests/platform_onec_export.sql.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import test from "node:test";
import PizZip from "pizzip";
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
const { parseOnecBatch, parseOnecStatus } = shared("src/lib/integrations/onec/model.ts");
const { onecSheets, onecFile } = shared("src/lib/integrations/onec/file.ts");
const { onecAdapter, onecDirectTransport } = shared("src/lib/integrations/onec/index.ts");
const { onecStatusText } = shared("src/components/staff/finance-next/onec-status-text.ts");

const ORG = "51400000-0000-4000-8000-000000000001";
const BATCH = "51400000-0000-4000-8000-0000000000b1";
const base = { organizationId: ORG, presentationRole: null, platformAccessVersion: 1, assignments: [] };
const accountant = { ...base, systemRole: "staff", permissionKeys: ["finance.read.full"] };
const salesperson = { ...base, systemRole: "staff", permissionKeys: ["lead.read", "sales.register.read"] };
const preview = { ...base, systemRole: "admin", permissionKeys: [], presentationRole: "sales" };

/** Выдуманный пакет: два контрагента, договор, оплата, изменённый договор и отменённый платёж, возврат. */
const rawBatch = () => ({
  schema_version: 1, organization_id: ORG, batch_id: BATCH, period_from: "2026-12-01", period_to: "2026-12-30",
  created_at: "2026-12-30T12:00:00+06:00", added_later: true, items: [
    { type: "counterparty", key: "lead:1", action: "new", data: { name: "Примерный <Студент> & Ко", phone: "+996 700 000 000", parent_name: "=1+1", parent_phone: "0555" }, display: {} },
    { type: "contract", key: "sale:2", action: "changed", data: { counterparty_key: "lead:1", number: "ВЫД-7", date: "2026-12-10", currency: "USD", amount_minor: 250050, country: "CN" }, display: { counterparty_name: "Примерный <Студент> & Ко" } },
    { type: "payment", key: "sale:2", action: "new", data: { counterparty_key: "lead:1", contract_key: "sale:2", date: "2026-12-12", currency: "USD", amount_minor: 100000, purpose: "Первый взнос\u0001" }, display: { counterparty_name: "Примерный <Студент> & Ко", contract_number: "ВЫД-7" } },
    { type: "payment", key: "event:3", action: "cancelled", data: { date: "2026-12-20", currency: "KGS", amount_minor: 500000 }, display: {} },
    { type: "refund", key: "event:4", action: "new", data: { date: "2026-12-21", currency: "EUR", amount_minor: 2000 }, display: {} },
  ],
});

/** Выдуманный ответ статуса: дело по той же сумме, платёж дела не в ту сумму, повтор строки и два прошлых файла. */
const CASE = "51400000-0000-4000-8000-0000000000d1";
const SALE = "51400000-0000-4000-8000-0000000000e1";
const rawStatus = (over = {}) => ({
  schema_version: 1, organization_id: ORG, today: "2026-12-31", first_from: "2026-12-01", added_later: true,
  last: { batch_id: BATCH, period_to: "2026-12-30", created_at: "2026-12-30T12:00:00+06:00", by: "Тест Бухгалтер" },
  pending: [{ type: "payment", action: "new", count: 2 }, { type: "contract", action: "changed", count: 1 }, { type: "refund", action: "new", count: 1 }],
  held_count: 3, held: [
    { a: `case:${CASE}`, b: `row:${SALE}`, side: "case", reason: "amount", name: "Example Case", other_name: "Пример Продажа", case_id: CASE,
      date: "2026-12-10", other_currency: null, other_amount_minor: null, other_date: null,
      records: [{ type: "contract", currency: "USD", amount_minor: 144100, count: 1 }, { type: "payment", currency: "USD", amount_minor: 44100, count: 2 }] },
    { a: `event:${BATCH}`, b: `sale:${SALE}`, side: "case", reason: "money", name: "Example Case", other_name: "Пример Продажа", case_id: CASE,
      other_currency: "KGS", other_amount_minor: 3500000, other_date: "2026-12-12",
      records: [{ type: "payment", currency: "USD", amount_minor: 20000, count: 1 }] },
    { a: `row:${BATCH}`, b: `row:${SALE}`, side: "report", reason: "repeat", name: "Пример Повтор", other_name: null, case_id: CASE,
      records: [{ type: "contract", currency: null, amount_minor: null, count: 1 }, { type: "payment", currency: "USD", amount_minor: 11100, count: 1 }] },
  ],
  batches: [{ batch_id: BATCH, period_from: "2026-12-01", period_to: "2026-12-30", created_at: "2026-12-30T19:00:00+00:00", by: "Тест Бухгалтер", rows: 12 },
    { batch_id: SALE, period_from: "2026-12-01", period_to: "2026-12-15", created_at: "2026-12-15T09:00:00+06:00", by: null, rows: 3 }],
  ...over,
});

test("the database answer is read strictly, extra keys are tolerated, nothing to export is not a file", () => {
  const batch = parseOnecBatch(rawBatch(), ORG);
  assert.equal(batch.items.length, 5);
  assert.deepEqual([batch.items[1].amountMinor, batch.items[1].withdrawn, batch.items[1].number], [250050, false, "ВЫД-7"]);
  assert.equal(parseOnecBatch({ schema_version: 1, organization_id: ORG, batch_id: null, items: [] }, ORG), null);
  const [first] = rawBatch().items;
  for (const bad of [{ schema_version: 2 }, { organization_id: BATCH }, { batch_id: "x" }, { period_to: "30.12" }, { items: null },
    { items: [{ ...first, type: "invoice" }] }, { items: [{ ...first, action: "removed" }] }, { items: [{ ...first, data: { amount_minor: -1 } }] },
    { items: [{ ...first, data: { date: "yesterday" } }] }]) {
    assert.throws(() => parseOnecBatch({ ...rawBatch(), ...bad }, ORG), JSON.stringify(bad));
  }
  const status = parseOnecStatus(rawStatus(), ORG);
  assert.deepEqual([status.heldCount, status.held[0].side, status.held[0].records[1].count, status.held[1].otherAmountMinor,
    status.held[2].records[0].amountMinor, status.batches.length, status.batches[1].by], [3, "case", 2, 3500000, null, 2, null]);
  const [held] = rawStatus().held;
  assert.equal(parseOnecStatus(rawStatus({ held_count: 31, held: Array.from({ length: 31 }, () => held) }), ORG).held.length, 31);
  for (const bad of [{ held: null }, { held_count: -1 }, { held: [{ ...held, reason: "sibling" }] }, { held: [{ ...held, side: "both" }] },
    { held: [{ ...held, a: "x" }] }, { held: [{ ...held, b: "lead:1" }] }, { held: [{ ...held, case_id: "x" }] }, { held: [{ ...held, other_date: "12.12" }] },
    { held: [{ ...held, records: [{ type: "payment", count: 1.5 }] }] }, { batches: [{ batch_id: BATCH }] }]) {
    assert.throws(() => parseOnecStatus(rawStatus(bad), ORG), JSON.stringify(bad));
  }
  assert.equal(onecStatusText(status), "Выгружено до 30.12.2026 · Тест Бухгалтер. С тех пор: добавить 3, изменить 1.");
  assert.equal(onecStatusText({ ...status, pending: [] }), "Выгружено до 30.12.2026 · Тест Бухгалтер. Новых записей нет.");
  assert.match(onecStatusText({ ...status, firstFrom: null, last: null, pending: null }), /^Ещё не выгружали\./u);
});

const xml = (bytes, name) => new PizZip(Buffer.from(bytes)).file(name).asText();
/** Значения строк листа: текст, число или пусто (номер столбца по букве). */
function rows(bytes, sheet) {
  return [...xml(bytes, `xl/worksheets/sheet${sheet}.xml`).matchAll(/<row r="\d+">(.*?)<\/row>/gsu)].map(([, body]) => {
    const out = [];
    for (const [, ref, attrs, inner] of body.matchAll(/<c r="([A-Z]+)\d+"([^>]*)>(.*?)<\/c>/gsu)) {
      const column = ref.charCodeAt(0) - 65;
      const text = /<t[^>]*>(.*?)<\/t>/su.exec(inner);
      out[column] = text ? text[1].replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"').replaceAll("&amp;", "&") : Number(/<v>(.*?)<\/v>/u.exec(inner)[1]);
      assert.ok(!/<f>/u.test(inner), `${ref}: formulas are never written`);
      if (/s="1"/u.test(attrs)) out[column] = { date: out[column] };
    }
    // Пустые ячейки в файле не пишутся: дырки в ряду превращаем в undefined, чтобы сравнивать столбцы по местам.
    return Array.from(out);
  });
}
const serial = (day) => (Date.parse(`${day}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / 86_400_000;

test("the file: four sheets with what to do, names, sums as numbers, dates as dates, nothing turns into a formula", () => {
  const batch = parseOnecBatch(rawBatch(), ORG);
  assert.deepEqual(onecSheets(batch).map((sheet) => sheet.name), ["Оплаты", "Возвраты", "Договоры", "Контрагенты"]);
  const { filename, bytes } = onecFile(batch);
  assert.equal(filename, "EVO-1C-2026-12-30-51400000.xlsx");
  const names = [...xml(bytes, "xl/workbook.xml").matchAll(/<sheet name="([^"]+)"/gu)].map((match) => match[1]);
  assert.deepEqual(names, ["Оплаты", "Возвраты", "Договоры", "Контрагенты"]);
  const [payments, refunds, contracts, people] = [1, 2, 3, 4].map((n) => rows(bytes, n));
  assert.deepEqual(payments[0], ["Что сделать", "Дата", "Контрагент", "Договор №", "Сумма", "Валюта", "Назначение", "Код договора",
    "Код контрагента", "Код CRM"]);
  assert.deepEqual(payments[1], ["Добавить", { date: serial("2026-12-12") }, "Примерный <Студент> & Ко", "ВЫД-7", 1000, "USD", "Первый взнос",
    "sale:2", "lead:1", "sale:2"]);
  assert.deepEqual([payments[2][0], payments[2][4], payments[2][5], payments[2][9]], ["Отменить", 5000, "KGS", "event:3"]);
  assert.deepEqual([refunds[1][0], refunds[1][4], refunds[1][5]], ["Добавить", 20, "EUR"]);
  assert.deepEqual(contracts[1], ["Изменить", "ВЫД-7", { date: serial("2026-12-10") }, "Примерный <Студент> & Ко", 2500.5, "USD", "Китай", undefined,
    "lead:1", "sale:2"]);
  assert.deepEqual(people[1], ["Добавить", "Примерный <Студент> & Ко", "+996 700 000 000", "=1+1", "0555", "lead:1"]);
  // Код страны — словом, свободный текст как есть, незнакомый код не показывается.
  const odd = { ...batch, items: [{ ...batch.items[1], country: "XX" }, { ...batch.items[1], key: "sale:9", country: "Дубай" }] };
  assert.deepEqual(onecSheets(odd)[2].rows.map((row) => row[6]), [null, "Дубай"]);
});

test("the adapter: the three database commands, refusals in words, the direct exchange stays off", async () => {
  const calls = [];
  const rpc = (answer) => async (name, args) => { calls.push([name, args]); return answer; };
  const request = "51400000-0000-4000-8000-0000000000c1";
  const ok = onecAdapter(rpc({ data: rawBatch(), error: null }), ORG);
  const exported = await ok.export("2026-12-01", "2026-12-30", request);
  assert.equal(exported.status, "ok");
  assert.deepEqual([exported.value.status, exported.value.count], ["file", 5]);
  await ok.download(BATCH);
  assert.deepEqual(calls, [
    ["onec_export_run_v1", { p_organization_id: ORG, p_from: "2026-12-01", p_to: "2026-12-30", p_request_id: request }],
    ["onec_export_batch_v1", { p_organization_id: ORG, p_batch_id: BATCH }],
  ]);
  calls.length = 0;
  const [rowRef, caseRef] = [`row:${SALE}`, `case:${CASE}`];
  assert.deepEqual(await onecAdapter(rpc({ data: { schema_version: 1, organization_id: ORG, ok: true }, error: null }), ORG).release(caseRef, rowRef),
    { status: "ok", value: true });
  assert.deepEqual(calls, [["onec_export_release_v1", { p_organization_id: ORG, p_held: caseRef, p_other: rowRef }]]);
  assert.deepEqual(await onecAdapter(rpc({ data: { schema_version: 1, organization_id: ORG }, error: null }), ORG).release(caseRef, rowRef), { status: "unavailable" });
  const empty = onecAdapter(rpc({ data: { schema_version: 1, organization_id: ORG, batch_id: null, items: [] }, error: null }), ORG);
  assert.deepEqual(await empty.export("2026-12-01", "2026-12-30", request), { status: "empty" });
  for (const [code, status] of [["42501", "denied"], ["25006", "denied"], ["22023", "invalid"], ["P0002", "unavailable"], [undefined, "unavailable"]]) {
    assert.deepEqual(await onecAdapter(rpc({ data: null, error: { code } }), ORG).status(), { status }, String(code));
  }
  assert.deepEqual(await onecAdapter(rpc({ data: { schema_version: 9 }, error: null }), ORG).status(), { status: "unavailable" });
  const direct = await onecAdapter(rpc({ data: rawBatch(), error: null }), ORG, onecDirectTransport).download(BATCH);
  assert.deepEqual(direct, { status: "ok", value: { status: "disabled" } });
});

test("the actions: only Admin or finance.read.full reach the database; a bad period is refused before it", async () => {
  const actions = (actor) => {
    const calls = [];
    const client = { schema: () => ({ rpc: async (name) => { calls.push(name); return { data: rawBatch(), error: null }; } }) };
    const load = loader({ "next/cache": { revalidatePath: () => {} }, "../platform-guards": { requirePlatformStaffActor: async () => actor },
      "../supabase/server.ts": { createSupabaseServerClient: async () => client } });
    return { calls, ...load("src/lib/v3/onec-export-actions.ts") };
  };
  const request = "51400000-0000-4000-8000-0000000000c2";
  for (const actor of [salesperson, preview]) {
    const refused = actions(actor);
    assert.deepEqual(await refused.exportOnecAction("2026-12-01", "2026-12-30", request), { status: "denied" });
    assert.deepEqual(await refused.downloadOnecAction(BATCH), { status: "denied" });
    assert.deepEqual(await refused.releaseOnecPairAction(`row:${SALE}`, `case:${CASE}`), { status: "denied" });
    assert.equal(refused.calls.length, 0);
  }
  const allowed = actions(accountant);
  for (const [from, to, id] of [["2026-12-31", "2026-12-01", request], ["", "2026-12-01", request], ["2026-12-01", "2026-12-30", "x"]]) {
    assert.deepEqual(await allowed.exportOnecAction(from, to, id), { status: "invalid" });
  }
  assert.deepEqual(await allowed.downloadOnecAction("x"), { status: "invalid" });
  for (const [held, other] of [["x", `case:${CASE}`], [`row:${SALE}`, CASE], [`case:${CASE}`, `case:${CASE}`]]) {
    assert.deepEqual(await allowed.releaseOnecPairAction(held, other), { status: "invalid" });
  }
  assert.equal(allowed.calls.length, 0);
  const file = await allowed.exportOnecAction("2026-12-01", "2026-12-30", request);
  assert.deepEqual([file.status, file.count], ["file", 5]);
  assert.equal(new PizZip(Buffer.from(file.base64, "base64")).file("xl/workbook.xml") !== null, true);
});

test("the status read never breaks the page: a client that cannot be made is «unavailable»", async () => {
  const load = loader({ "../supabase/server.ts": { createSupabaseServerClient: async () => { throw new Error("no request scope"); } } });
  const { readOnecStatus } = load("src/lib/v3/onec-export-source.ts");
  assert.deepEqual(await readOnecStatus(accountant), { status: "unavailable" });
  assert.deepEqual(await readOnecStatus(salesperson), { status: "denied" });
});

test("the screen: «выгружено до», one button; dates «с» only the first time; past files and the pairs to check", () => {
  const load = loader({ "@/lib/v3/onec-export-actions": { exportOnecAction: async () => ({}), downloadOnecAction: async () => ({}), releaseOnecPairAction: async () => ({}) } });
  const { OnecExportCard } = load("src/components/staff/finance-next/OnecExportCard.tsx");
  const render = (value) => renderToStaticMarkup(createElement(OnecExportCard, { read: value }));
  const first = render({ status: "ok", value: parseOnecStatus(rawStatus({ first_from: null, last: null, pending: null, held: [], held_count: 0, batches: [] }), ORG) });
  assert.match(first, /Ещё не выгружали/u);
  // Начало учёта задаётся насовсем: дату выбирает человек, поле пустое.
  assert.match(first, /id="onec-from"[^>]*value=""/u);
  assert.match(first, /Скачать для 1С/u);
  assert.doesNotMatch(first, /Прошлые файлы|проверьте связь/u);
  const later = render({ status: "ok", value: parseOnecStatus(rawStatus({ pending: [] }), ORG) });
  const seen = later.replace(/<!-- -->/gu, "").replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ");
  assert.doesNotMatch(later, /id="onec-from"/u);
  assert.match(later, /id="onec-to"[^>]*value="2026-12-31"/u);
  assert.match(seen, /Выгружено до 30\.12\.2026 · Тест Бухгалтер\. Новых записей нет\./u);
  // Строка: чьё имя, откуда, что не вошло и на что похоже; дело открывается; «Это разное» есть у каждой.
  assert.match(seen, /Не вошли в файл — проверьте связь: 3/u);
  assert.match(seen, /Example Case \(дело\) · договор 1\s441 USD, оплаты \(2\) 441 USD та же сумма в близкие дни, что у «Пример Продажа»/u);
  assert.match(seen, /Example Case \(дело\) · оплата 200 USD не сходится с платежом в отчёте: 35\s000 KGS 12\.12\.2026/u);
  assert.match(seen, /Пример Повтор \(отчёт\) · договор, оплата 111 USD похоже на повтор строки отчёта/u);
  assert.equal((later.match(new RegExp(`href="/profile\\?case=${CASE}&amp;tab=money"`, "gu")) ?? []).length, 3);
  assert.equal((later.match(/Это разное<\/button>/gu) ?? []).length, 3);
  // Прошлые файлы: день по Бишкеку, кто, за какие даты, сколько записей, «Скачать» у каждого.
  assert.match(seen, /Прошлые файлы: 2/u);
  assert.match(seen, /31\.12\.2026 · Тест Б\. · 01\.12\.2026 – 30\.12\.2026 · записей: 12/u);
  assert.match(seen, /15\.12\.2026 · Сотрудник · 01\.12\.2026 – 15\.12\.2026 · записей: 3/u);
  assert.equal((later.match(/Скачать<\/button>/gu) ?? []).length, 2);
  // Оплату без даты отвечать нечем — у неё кнопки нет; у перепривязанной есть.
  const other = render({ status: "ok", value: parseOnecStatus(rawStatus({ held_count: 2, held: [
    { a: `sale:${SALE}`, b: `row:${SALE}`, side: "report", reason: "incomplete", name: "Пример Без Даты", other_name: null, case_id: null,
      records: [{ type: "payment", currency: "USD", amount_minor: 23000, count: 1 }] },
    { a: `case:${CASE}`, b: `row:${SALE}`, side: "case", reason: "relinked", name: "Example Case", other_name: "Пример Другой", case_id: CASE,
      records: [{ type: "contract", currency: "USD", amount_minor: 95000, count: 1 }] },
  ] }), ORG) });
  assert.equal((other.match(/Это разное<\/button>/gu) ?? []).length, 1);
  assert.match(other, /Пример Без Даты/u);
  // Каждую причину, что шлёт база, приложение принимает и называет словами: незнакомая ломала бы весь разбор статуса.
  const [sample] = rawStatus().held;
  for (const reason of ["parent", "lead", "phone", "name", "amount", "contract", "repeat", "several", "money", "price", "relinked",
    "counted", "incomplete"]) {
    for (const side of ["report", "case"]) {
      const one = render({ status: "ok", value: parseOnecStatus(rawStatus({ held_count: 1, held: [{ ...sample, reason, side }] }), ORG) });
      assert.doesNotMatch(one, /undefined|null/u, `${reason} ${side}`);
      assert.match(one, /Example Case/u);
    }
  }
  const broken = render({ status: "unavailable" });
  assert.match(broken, /Не удалось проверить/u);
  assert.doesNotMatch(broken, /Скачать для 1С/u);
});
