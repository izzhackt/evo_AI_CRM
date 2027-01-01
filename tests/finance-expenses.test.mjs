// «Финансы → Расходы»: разбор ответа базы, фильтры из адреса, файлы CSV/XLSX и действия (что уходит в базу, что отвечают
// человеку). Все данные выдуманы. Сами функции базы — supabase/tests/platform_company_expenses.sql.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import test from "node:test";
import PizZip from "pizzip";
import ts from "typescript";

const require = createRequire(import.meta.url);
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

/** Мини-загрузчик TS: границы сервера подменяются явно (`overrides` — по тексту импорта). */
function loader(overrides = {}) {
  const cache = new Map();
  function load(path) {
    if (cache.has(path)) return cache.get(path).exports;
    const code = ts.transpileModule(read(path), { fileName: path, compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
    } }).outputText;
    const compiled = { exports: {} };
    cache.set(path, compiled);
    const resolveFile = (base) => [`${base}.ts`, `${base}.tsx`, base].find((file) => existsSync(new URL(`../${file}`, import.meta.url)) && /\.tsx?$/.test(file));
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

const load = loader();
const contract = load("src/lib/finance-expenses-contract.ts");
const files = load("src/lib/finance-expenses-export.ts");

const ORG = "10000000-0000-4000-8000-000000000524";
const CAT = "52400000-0000-4000-8000-0000000000c1";
const EXPENSE = "52400000-0000-4000-8000-0000000000e1";

const entry = (over = {}) => ({
  id: EXPENSE, category_id: CAT, paid_on: "2026-12-03", period_start: "2026-12-03", period_end: "2026-12-03",
  amount_minor: "250050", currency: "USD", amount_kgs_minor: "21879375", share_minor: "250050", share_kgs_minor: "21879375",
  counterparty: "=Тестовое облако",
  description: "Синтетическая подписка", direction: null, campaign: null, source: "manual", created_at: "2026-12-03T10:00:00+06:00",
  created_by_name: "Бухгалтер Тестовый", cancelled_at: null, cancelled_by_name: null, cancel_reason: null, ...over,
});
const journalRow = (entries = [entry()]) => ({
  organization_id: ORG, from: "2026-12-01", to: "2026-12-31", can_manage: true, can_edit_categories: false,
  categories: [{ id: CAT, code: "services", label: "Подписки и сервисы", archived: false }],
  rates: [{ currency: "USD", kgs_per_unit: "87.5000", updated_at: "2026-12-01T00:00:00+06:00" }],
  summary: {
    by_category: [{ category_id: CAT, code: "services", label: "Подписки и сервисы", currency: "USD", amount_minor: "250050", entries: 1 }],
    totals: [{ currency: "USD", amount_minor: "250050", entries: 1 }], total_kgs_minor: "21879375", currencies_without_rate: [], entries: 1,
  },
  entries, entries_matched: entries.length,
});

test("the journal answer: extra keys are ignored, a wrong organization or a broken amount make it unusable", () => {
  const parsed = contract.parseExpensesJournal({ ...journalRow(), new_column: 1 }, ORG);
  assert.equal(parsed.entries[0].amountMinor, 250050);
  assert.equal(parsed.totals[0].amountMinor, 250050);
  assert.throws(() => contract.parseExpensesJournal(journalRow(), "10000000-0000-4000-8000-000000000999"));
  assert.throws(() => contract.parseExpensesJournal(journalRow([entry({ amount_minor: "12.5" })]), ORG));
  assert.throws(() => contract.parseExpensesJournal(journalRow([entry({ paid_on: "2026-13-01" })]), ORG));
});

test("filters from the address: this month by default, nonsense falls back, months cross the year", () => {
  assert.deepEqual(contract.parseExpenseFilters({}, "2027-01-02"), { from: "2027-01-01", to: "2027-01-31", category: null, currency: null, query: null });
  assert.deepEqual(contract.expenseMonth("2027-01-02", -1), { from: "2026-12-01", to: "2026-12-31" });
  const bad = contract.parseExpenseFilters({ from: "2027-02-01", to: "2027-01-01", category: "x", currency: "GBP", q: "  " }, "2027-01-02");
  assert.deepEqual(bad, { from: "2027-01-01", to: "2027-01-31", category: null, currency: null, query: null, periodReset: true });
  assert.equal(contract.parseExpenseFilters({ from: "0207-01-01" }, "2027-01-02").periodReset, true);
  assert.equal(contract.parseExpenseFilters({ q: ["облако", "второе"] }, "2027-01-02").query, "облако");
  const good = contract.parseExpenseFilters({ from: "2026-10-01", to: "2026-12-31", category: CAT, currency: "MYR", q: " облако " }, "2027-01-02");
  assert.deepEqual(good, { from: "2026-10-01", to: "2026-12-31", category: CAT, currency: "MYR", query: "облако" });
});

test("«Повторить» keeps month ends; a saved expense outside the view says where to look", () => {
  assert.equal(contract.shiftExpenseDay("2026-12-31", 2), "2027-02-28");
  assert.equal(contract.shiftExpenseDay("2027-01-30", 1), "2027-02-28");
  assert.equal(contract.shiftExpenseDay("2026-12-01", 1), "2027-01-01");
  // Следующий период после января — февраль, когда бы ни повторяли; недели идут неделями.
  assert.deepEqual(contract.nextExpensePeriod("2027-01-01", "2027-01-31"), { start: "2027-02-01", end: "2027-02-28" });
  assert.deepEqual(contract.nextExpensePeriod("2027-02-01", "2027-02-28"), { start: "2027-03-01", end: "2027-03-31" });
  assert.deepEqual(contract.nextExpensePeriod("2027-01-15", "2027-02-14"), { start: "2027-02-15", end: "2027-03-14" });
  assert.deepEqual(contract.nextExpensePeriod("2026-12-28", "2027-01-03"), { start: "2027-01-04", end: "2027-01-10" });
  assert.deepEqual(contract.nextExpensePeriod("2027-01-01", "2027-12-31"), { start: "2028-01-01", end: "2028-12-31" });
  const january = contract.parseExpenseFilters({ from: "2027-01-01", to: "2027-01-31" }, "2027-01-02");
  const saved = { paidOn: "2026-12-28", periodStart: "", periodEnd: "", categoryId: CAT, currency: "KGS", counterparty: "Аренда" };
  assert.equal(contract.hiddenExpenseHref(january, saved), "/finance?tab=expenses&from=2026-12-01&to=2026-12-31");
  assert.equal(contract.hiddenExpenseHref(january, { ...saved, periodStart: "2026-12-28", periodEnd: "2027-01-03" }), null);
  assert.equal(contract.hiddenExpenseHref({ ...january, currency: "USD" }, { ...saved, paidOn: "2027-01-02" }),
    "/finance?tab=expenses&from=2027-01-01&to=2027-01-31");
  assert.equal(contract.hiddenExpenseHref({ ...january, query: "арен" }, { ...saved, paidOn: "2027-01-02" }), null);
});

test("the files: only live entries, soms from the rate of entry, a formula stays text", () => {
  const journal = contract.parseExpensesJournal(journalRow([entry(), entry({
    id: "52400000-0000-4000-8000-0000000000e2", counterparty: "Отменённый", cancelled_at: "2026-12-04T10:00:00+06:00",
    cancelled_by_name: "Бухгалтер Тестовый", cancel_reason: "дважды",
  }), entry({
    // Half of this one falls in the period: the two period columns carry that half, «Сумма» the whole.
    id: "52400000-0000-4000-8000-0000000000e3", counterparty: "Аренда", period_start: "2026-12-30", period_end: "2027-01-02",
    amount_minor: "400", amount_kgs_minor: "35000", share_minor: "200", share_kgs_minor: "17500",
  })]), ORG);
  const csv = new TextDecoder("utf-8", { ignoreBOM: true }).decode(files.expensesCsv(journal));
  const lines = csv.split("\r\n").filter(Boolean);
  assert.equal(lines.length, 3, "the header and the live entries");
  assert.ok(lines[0].startsWith("\uFEFF\"Дата оплаты\";"));
  assert.match(lines[1], /"03\.12\.2026";"03\.12\.2026";"03\.12\.2026";"Подписки и сервисы";"'=Тестовое облако";/u);
  assert.match(lines[1], /"2500,50";"USD";"2500,50";"218793,75";"Бухгалтер Тестовый";"журнал"/u);
  assert.match(lines[2], /"4,00";"USD";"2,00";"175,00";/u);
  const zip = new PizZip(files.expensesXlsx(journal));
  const sheets = ["xl/worksheets/sheet1.xml", "xl/worksheets/sheet2.xml"].map((name) => zip.file(name).asText());
  assert.match(sheets[0], /Тестовое облако/u);
  assert.doesNotMatch(sheets[0], /Отменённый|<f>/u);
  assert.match(sheets[1], /Всего в сомах по курсу EVO/u);
});

/** Действия с подменённой базой: что ушло функцией и с какими аргументами. */
function actions({ actor, rpcError = null, journal = journalRow() }) {
  const calls = [];
  const revalidated = [];
  const load = loader({
    "next/cache": { revalidatePath: (path) => revalidated.push(path) },
    "../platform-guards": { requirePlatformStaffActor: async () => actor },
    "../supabase/server.ts": { createSupabaseServerClient: async () => ({ schema: () => ({ rpc: async (name, args) => {
      calls.push([name, args]);
      return name === "company_expenses_journal_v1" ? { data: journal, error: null } : { data: { status: "saved" }, error: rpcError };
    } }) }) },
  });
  return { ...load("src/lib/v3/finance-expenses-actions.ts"), calls, revalidated };
}
const keeper = { organizationId: ORG, systemRole: "staff", presentationRole: null, permissionKeys: ["finance.expenses.manage"] };
const form = (over = {}) => ({
  requestId: "52400000-0000-4000-8000-0000000000a1", categoryId: CAT, paidOn: "2026-12-03", amount: "2 500,50", currency: "USD",
  periodStart: "", periodEnd: "", counterparty: " Тестовое облако ", description: "", direction: "", campaign: "", ...over,
});

test("adding: the amount goes in minor units, empty fields go as null, a bad form never reaches the database", async () => {
  const ok = actions({ actor: keeper });
  assert.deepEqual(await ok.addExpenseAction(form()), { status: "saved" });
  assert.deepEqual(ok.calls[0], ["company_expense_add_v1", {
    p_organization_id: ORG, p_request_id: form().requestId, p_category_id: CAT, p_paid_on: "2026-12-03", p_amount_minor: 250050,
    p_currency: "USD", p_period_start: null, p_period_end: null, p_counterparty: "Тестовое облако", p_description: null,
    p_direction: null, p_campaign: null,
  }]);
  assert.deepEqual(ok.revalidated, ["/finance", "/marketing"]);
  for (const bad of [form({ amount: "0" }), form({ amount: "1.234" }), form({ currency: "GBP" }), form({ paidOn: "2026-02-30" }),
    form({ periodStart: "2026-12-01" }), form({ periodStart: "2026-12-09", periodEnd: "2026-12-01" }), form({ counterparty: "a\nb" })]) {
    const blocked = actions({ actor: keeper });
    assert.deepEqual(await blocked.addExpenseAction(bad), { status: "invalid" });
    assert.deepEqual(blocked.calls, []);
  }
});

test("cancel and categories send their own ids", async () => {
  const ok = actions({ actor: keeper });
  await ok.cancelExpenseAction(form().requestId, EXPENSE, " Внесено дважды ");
  await ok.addExpenseCategoryAction(" Обучение ");
  await ok.archiveExpenseCategoryAction(CAT, true);
  assert.deepEqual(ok.calls, [
    ["company_expense_cancel_v1", { p_organization_id: ORG, p_request_id: form().requestId, p_expense_id: EXPENSE, p_reason: "Внесено дважды" }],
    ["company_expense_category_add_v1", { p_organization_id: ORG, p_label: "Обучение" }],
    ["company_expense_category_archive_v1", { p_organization_id: ORG, p_category_id: CAT, p_archived: true }],
  ]);
});

test("the answers of the database in words: no right, read-only view, archived category, already cancelled", async () => {
  const cases = [["42501", "company_expenses_forbidden", "denied"], ["25006", "cannot execute INSERT in a read-only transaction", "denied"],
    ["22023", "company_expense_category_unavailable", "category"], ["22023", "company_expense_request_conflict", "conflict"],
    ["PT409", "company_expense_already_cancelled", "already"], ["22023", "company_expense_invalid", "invalid"], ["XX000", "boom", "unavailable"]];
  for (const [code, message, status] of cases) {
    const failing = actions({ actor: keeper, rpcError: { code, message } });
    assert.deepEqual(await failing.cancelExpenseAction(form().requestId, EXPENSE, "Внесено дважды"), { status }, message);
    assert.deepEqual(failing.revalidated, []);
  }
});

test("without a finance right nothing is sent; a role preview is refused too", async () => {
  for (const actor of [{ ...keeper, permissionKeys: ["lead.read"] }, { ...keeper, systemRole: "admin", presentationRole: "sales" }]) {
    const blocked = actions({ actor });
    assert.deepEqual(await blocked.addExpenseAction(form()), { status: "denied" });
    assert.deepEqual(await blocked.exportExpensesAction({}, "csv"), { status: "denied" });
    assert.deepEqual(blocked.calls, []);
  }
});

test("export reads the same filters again, asks for all rows, and refuses an empty or a too large set", async () => {
  const ok = actions({ actor: keeper });
  const file = await ok.exportExpensesAction({ from: "2026-12-01", to: "2026-12-31", q: "облако" }, "csv");
  assert.equal(file.status, "file");
  assert.equal(file.filename, "EVO-expenses-2026-12-01-2026-12-31.csv");
  assert.match(Buffer.from(file.base64, "base64").toString("utf8"), /Тестовое облако/u);
  assert.equal(ok.calls[0][1].p_limit, 5000);
  assert.equal(ok.calls[0][1].p_counterparty, "облако");
  assert.deepEqual(await actions({ actor: keeper, journal: journalRow([]) }).exportExpensesAction({}, "xlsx"), { status: "empty" });
  assert.deepEqual(await actions({ actor: keeper, journal: { ...journalRow(), entries_matched: 6000 } }).exportExpensesAction({}, "csv"), { status: "too_large" });
});
