// Стоимость договора в «Оплате» (миграция 504): правила окна, действия и строки графика
// исполняются на подставленных границах. Правила базы проверяет supabase/tests/platform_case_cost_in_money.sql.
// Данные — выдуманные.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import ts from "typescript";

import * as currencies from "../src/lib/money-currencies.ts";
import * as contract from "../src/lib/platform-case-cost-contract.ts";
import { contactChange, costRefusal, personDetailsOutcome } from "../src/components/staff/profile/person-details-save.ts";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const ORG = "50400000-0000-4000-8000-000000000001";
const CASE = "50400000-0000-4000-8000-000000000002";
const REQUEST = "50400000-0000-4000-8000-000000000003";
const ROW = "50400000-0000-4000-8000-000000000004";
const payload = (over = {}) => ({ organization_id: ORG, student_case_id: CASE, available: true, cost_minor: "180000",
  currency: "EUR", revision: "3", paid: { EUR: "50000" }, extra: "ignored", ...over });
const cost = (over) => contract.parseCaseServiceCost(payload(over), ORG, CASE);

function compile(path, dependencies) {
  const output = ts.transpileModule(read(path), { fileName: path,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const compiled = { exports: {} };
  new Function("require", "module", "exports", output)((name) => {
    if (name === "server-only") return {};
    if (!Object.hasOwn(dependencies, name)) throw new Error(`Unexpected dependency: ${name}`);
    return dependencies[name];
  }, compiled, compiled.exports);
  return compiled.exports;
}

test("the read accepts only this organization and case and well-formed money", () => {
  assert.equal(cost().costMinor, "180000");
  for (const bad of [{ organization_id: CASE }, { student_case_id: ORG }, { cost_minor: 1800 }, { revision: 3 }, { available: null }]) {
    assert.throws(() => cost(bad), undefined, JSON.stringify(bad));
  }
});

test("only a changed cost is sent; below paid, erasing and junk are refused before any write", () => {
  assert.deepEqual(contract.caseCostFieldValues(cost()), { amount: "1800", currency: "EUR" });
  assert.deepEqual(contract.caseCostChange(cost(), "1800", "EUR"), { kind: "none" });
  assert.deepEqual(contract.caseCostChange(cost(), "1900,50", "EUR"), { kind: "save", costMinor: "190050", currency: "EUR" });
  assert.deepEqual(contract.caseCostChange(cost(), "499", "EUR"), { kind: "invalid", reason: "below_paid" });
  assert.deepEqual(contract.caseCostChange(cost(), "", "EUR"), { kind: "invalid", reason: "empty" });
  assert.deepEqual(contract.caseCostChange(cost(), "много", "EUR"), { kind: "invalid", reason: "amount" });
  assert.deepEqual(contract.caseCostChange(cost(), "1 900", "EUR"), { kind: "invalid", reason: "amount" });
  // Двадцать девяток — число, а не «не число»: отказ называет причину (проверка 30.12.2026, №53).
  for (const huge of ["99999999999999999999", "100000000000"]) {
    assert.deepEqual(contract.caseCostChange(cost(), huge, "EUR"), { kind: "invalid", reason: "too_large" });
    assert.equal(costRefusal(contract.caseCostChange(cost(), huge, "EUR")), "Слишком большая сумма.");
  }
  const unknown = cost({ cost_minor: null, currency: null, revision: "0", paid: {} });
  assert.deepEqual(contract.caseCostChange(unknown, "", "USD"), { kind: "none" });
  assert.deepEqual(contract.caseCostChange(unknown, "900", "KGS"), { kind: "save", costMinor: "90000", currency: "KGS" });
});

test("after a payment the currency cannot be chosen freely", () => {
  assert.deepEqual(contract.caseCostCurrencyChoices(cost()), ["EUR"]);
  assert.deepEqual(contract.caseCostCurrencyChoices(cost({ currency: null, cost_minor: null })), ["EUR"]);
  assert.deepEqual(contract.caseCostCurrencyChoices(cost({ paid: {} })), ["USD", "EUR", "KGS"]);
});

// Настоящие поля окна разметкой (примитивы — обычные теги): что видно и что уйдёт без единой правки.
const require = createRequire(import.meta.url);
function shownFields(shownCost) {
  const { createElement: h } = require("react");
  const { renderToStaticMarkup } = require("react-dom/server");
  const { CaseCostFields } = compile("src/components/staff/profile/CaseCostFields.tsx", {
    "react/jsx-runtime": require("react/jsx-runtime"),
    "@/components/ui/input": { Input: "input" },
    "@/components/ui/label": { Label: "label" },
    "@/components/ui/native-select": { NativeSelect: "select" },
    "@/lib/platform-case-cost-contract": contract,
    "@/lib/v3/wording": { caseCostWords: {} },
  });
  const markup = renderToStaticMarkup(h(CaseCostFields, { cost: shownCost, focus: false }));
  const input = markup.match(/<input[^>]*name="cost"[^>]*>/u)[0];
  return {
    amount: input.match(/ value="([^"]*)"/u)[1],
    currency: markup.match(/<option value="([^"]*)" selected=""/u)[1],
    options: [...markup.matchAll(/<option value="([^"]*)"/gu)].map((match) => match[1]),
  };
}
const rubles = (paid = {}) => cost({ cost_minor: "15000000", currency: "RUB", paid });

test("a ruble cost is shown in rubles, and saving an untouched dialog sends no cost change", () => {
  const shown = shownFields(rubles());
  assert.deepEqual([shown.amount, shown.currency], ["150000", "RUB"]);
  assert.deepEqual(contract.caseCostChange(rubles(), shown.amount, shown.currency), { kind: "none" });
});

test("a ruble amount is never edited or turned into dollars here; another currency is the person's own choice", () => {
  const changed = contract.caseCostChange(rubles(), "160000", "RUB");
  assert.deepEqual(changed, { kind: "invalid", reason: "currency" });
  assert.ok(costRefusal(changed));
  assert.deepEqual(contract.caseCostChange(rubles(), "1900", "USD"), { kind: "save", costMinor: "190000", currency: "USD" });
});

test("after a ruble payment only rubles are offered", () => {
  const paid = rubles({ RUB: "5000000" });
  const shown = shownFields(paid);
  assert.deepEqual(shown.options, ["RUB"]);
  assert.deepEqual(contract.caseCostChange(paid, shown.amount, shown.currency), { kind: "none" });
});

test("contacts are sent only when changed, and a refused part is never reported as saved", () => {
  const contact = { name: "Студент Тестовый", phone: "+996555000111", email: null, direction: null, hasContact: true, otherPhone: false, otherEmail: false };
  const typed = new FormData();
  typed.set("name", "Студент Тестовый");
  typed.set("phone", "+996555000111");
  typed.set("email", "");
  assert.equal(contactChange(contact, typed), null);
  typed.set("name", "Другое Имя");
  assert.equal(contactChange(contact, typed).get("expected_name"), "Студент Тестовый");

  const ready = { status: "ready", contact };
  assert.deepEqual(personDetailsOutcome(ready, "saved"), { done: true, saved: true, message: null });
  const half = personDetailsOutcome(ready, "currency_locked");
  assert.equal(half.done, false);
  assert.equal(half.saved, true);
  assert.match(half.message, /Стоимость не сохранена/u);
  const other = personDetailsOutcome({ status: "stale" }, "saved");
  assert.match(other.message, /не сохранены.*Стоимость сохранена/u);
  assert.equal(personDetailsOutcome(null, "below_paid").saved, false);
});

function actions({ preview = false, outcome = "saved", error = null } = {}) {
  const calls = { rpc: [], revalidated: [] };
  const client = { schema: () => ({ rpc: async (name, args) => {
    calls.rpc.push([name, args]);
    return { data: error ? null : { organization_id: outcome === "saved" ? ORG : CASE }, error };
  } }) };
  const source = compile("src/lib/v3/case-agreement-source.ts", {
    "../platform-case-agreement-contract": { parseCaseAgreement: () => ({}) },
    "../platform-case-cost-contract": contract,
    "../platform-sales-register-contract": { parseSalesUuid: (value) => value },
    "../supabase/server": { createSupabaseServerClient: async () => client },
  });
  const compiledActions = compile("src/lib/platform-case-agreement-actions.ts", {
    "next/cache": { revalidatePath: (path) => calls.revalidated.push(path) },
    "./platform-guards": { requirePlatformStaffActor: async () => ({ organizationId: ORG }) },
    "./platform-access.ts": { isStaffPreview: () => preview },
    "./platform-finance-entry-contract": { decimalToMinor: (value) => `${value}00` },
    "./platform-case-cost-contract": contract,
    "./money-currencies": currencies,
    "./platform-sales-register-contract": { parseSalesUuid: (value) => value || null, parseSalesDate: (value) => value },
    "./server/action-form-fields": compile("src/lib/server/action-form-fields.ts", {}),
    "./v3/case-agreement-source": source,
  });
  return { calls, ...compiledActions };
}
const form = (fields) => { const data = new FormData(); for (const [key, value] of Object.entries(fields)) data.append(key, value); return data; };
const costForm = { request_id: REQUEST, student_case_id: CASE, expected_revision: "3", cost_minor: "200000", currency: "EUR" };

test("the cost action sends exact arguments; preview and malformed forms never reach the database", async () => {
  const ok = actions();
  assert.deepEqual(await ok.saveCaseServiceCostAction(form(costForm)), { status: "saved" });
  assert.deepEqual(ok.calls.rpc, [["save_case_service_cost_v1", { p_student_case_id: CASE, p_expected_revision: "3",
    p_cost_minor: "200000", p_currency: "EUR", p_organization_id: ORG, p_request_id: REQUEST }]]);
  assert.deepEqual(ok.calls.revalidated, ["/profile", "/main"]);
  for (const bad of [{ cost_minor: "-1" }, { currency: "CNY" }, { expected_revision: "" }, { role: "admin" }]) {
    const run = actions();
    assert.deepEqual(await run.saveCaseServiceCostAction(form({ ...costForm, ...bad })), { status: "invalid" }, JSON.stringify(bad));
    assert.deepEqual(run.calls.rpc, []);
  }
  const preview = actions({ preview: true });
  assert.deepEqual(await preview.saveCaseServiceCostAction(form(costForm)), { status: "forbidden" });
  assert.deepEqual(await preview.readCaseServiceCostAction(CASE), { status: "forbidden" });
  assert.deepEqual(preview.calls.rpc, []);
});

test("database refusals keep their meaning and do not refresh the screens", async () => {
  const cases = [
    [{ code: "42501", message: "case_agreement_forbidden" }, "forbidden"],
    [{ code: "PT409", message: "case_service_cost_stale" }, "stale"],
    [{ code: "22023", message: "case_service_cost_below_paid" }, "below_paid"],
    [{ code: "22023", message: "case_service_cost_currency_locked" }, "currency_locked"],
    [{ code: "22023", message: "case_service_cost_invalid" }, "invalid"],
  ];
  for (const [error, costStatus] of cases) {
    const run = actions({ error });
    assert.equal((await run.saveCaseServiceCostAction(form(costForm))).status, costStatus, error.message);
    assert.deepEqual(run.calls.revalidated, []);
  }
});

test("a new planned payment is saved only in a listed currency; an old row keeps its own code", async () => {
  const planned = { request_id: REQUEST, student_case_id: CASE, payment_obligation_id: "", amount: "200", currency: "KGS", due_on: "", label: "", archive: "false" };
  const sent = async (over) => {
    const run = actions();
    const { status } = await run.saveCaseTrancheAction({ status: "idle", requestId: REQUEST, resourceId: null }, form({ ...planned, ...over }));
    return { status, currencies: run.calls.rpc.map(([, args]) => args.p_currency) };
  };
  for (const currency of currencies.MONEY_CURRENCIES) assert.deepEqual((await sent({ currency })).currencies, [currency]);
  for (const currency of ["SOM", "RUB", "US"]) assert.deepEqual(await sent({ currency }), { status: "invalid", currencies: [] }, currency);
  assert.deepEqual((await sent({ payment_obligation_id: ROW, currency: "SOM" })).currencies, ["SOM"]);
});
