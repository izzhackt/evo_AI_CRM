// «Удалить» на каждой строке «Оплаты» и «Удалённые» с «Вернуть» (решение владельца 29.12.2026, миграция 505): что уходит в базу,
// как читается список, что стоит на строках. Правила базы проверяет SQL-набор миграции. Данные — выдуманные.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import ts from "typescript";

import * as contract from "../src/lib/platform-case-removal-contract.ts";
import { casePaymentLines, caseRowRemoval } from "../src/components/staff/profile/case-money-view.ts";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const ORG = "50500000-0000-4000-8000-000000000001";
const CASE = "50500000-0000-4000-8000-000000000002";
const REQUEST = "50500000-0000-4000-8000-000000000003";
const ROW = "50500000-0000-4000-8000-000000000004";
const REMOVAL = "50500000-0000-4000-8000-000000000005";
const removal = (over = {}) => ({ removal_id: REMOVAL, row_kind: "payment", label: "Первый платёж", amount_minor: "50000", currency: "EUR",
  date_on: "2026-09-01", deleted_at: "2026-12-29T05:00:00.000Z", deleted_by_display_name: "Тестовый Куратор", receipt_count: 1,
  can_restore: true, blocked_reason: null, extra: "ignored", ...over });
const payload = (over = {}) => ({ organization_id: ORG, student_case_id: CASE, can_write: true, removals: [removal()], extra: 1, ...over });
const parse = (over) => contract.parseCasePaymentRemovals(payload(over), ORG, CASE);

test("the list reads this case only, ignores extra keys and skips an unknown row kind", () => {
  const data = parse({ removals: [removal(), removal({ row_kind: "something_new" }), removal({ row_kind: "remainder", date_on: null, deleted_by_display_name: null })] });
  assert.deepEqual(data.removals.map((row) => [row.kind, row.dateOn, row.deletedBy]),
    [["payment", "2026-09-01", "Тестовый Куратор"], ["remainder", null, null]]);
  for (const bad of [{ organization_id: CASE }, { student_case_id: ORG }, { can_write: "yes" }, { removals: null },
    { removals: [removal({ amount_minor: 50000 })] }, { removals: [removal({ can_restore: null })] }]) {
    assert.throws(() => parse(bad), undefined, JSON.stringify(bad));
  }
});

test("every row can be removed with the exact amount of its kind; settled rows without their own payments cannot", () => {
  const tranche = (id, amount, paid, outstanding) => ({ id, label: id, amountMinor: amount, currency: "EUR", dueOn: null,
    totalPaidMinor: paid, outstandingMinor: outstanding });
  const payment = (id, obligationId, amount, eventType = "payment") => ({ id, obligationId, amountMinor: amount, currency: "EUR",
    occurredOn: "2026-09-01", actorDisplayName: null, eventType, receipts: [] });
  const { lines } = casePaymentLines({ tranches: [tranche("unpaid", "100", "0", "100"), tranche("part", "100", "40", "60"),
    tranche("refunded", "100", "40", "100"), tranche("settled", "40", "40", "0")],
    payments: [payment("p1", "part", "40"), payment("p2", "refunded", "40"), payment("r1", "refunded", "40", "refund")] }, "2026-12-29");
  const removals = Object.fromEntries(lines.map((line) => {
    const row = caseRowRemoval(line);
    return [line.id, row && `${row.kind}:${row.rowId}:${row.amountMinor}`];
  }));
  assert.deepEqual(removals, { unpaid: "unpaid_plan:unpaid:100", part: "remainder:part:60", p1: "payment:p1:40",
    refunded: null, p2: "payment:p2:40", r1: "payment:r1:40", settled: null });
  // Возврат уходит в базу тем же видом «payment», а подтверждение и подписи его различают.
  assert.equal(caseRowRemoval(lines.find((line) => line.id === "r1")).refund, true);
  assert.equal(caseRowRemoval(lines.find((line) => line.id === "p2")).refund, undefined);
});

function compile(path, dependencies) {
  const output = ts.transpileModule(read(path), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const compiled = { exports: {} };
  new Function("require", "module", "exports", output)((name) => {
    if (name === "server-only") return {};
    if (!Object.hasOwn(dependencies, name)) throw new Error(`Unexpected dependency: ${name}`);
    return dependencies[name];
  }, compiled, compiled.exports);
  return compiled.exports;
}

function stack({ preview = false, data, error = null } = {}) {
  const calls = { rpc: [], revalidated: [] };
  const client = { schema: () => ({ rpc: async (name, args) => {
    calls.rpc.push([name, args]);
    return { data: error ? null : data, error };
  } }) };
  const source = compile("src/lib/v3/case-removals-source.ts", {
    "../platform-case-removal-contract": contract,
    "../platform-sales-register-contract": { parseSalesUuid: (value) => value || null },
    "../supabase/server": { createSupabaseServerClient: async () => client },
  });
  const actions = compile("src/lib/platform-case-removal-actions.ts", {
    "next/cache": { revalidatePath: (path) => calls.revalidated.push(path) },
    "./platform-guards": { requirePlatformStaffActor: async () => ({ organizationId: ORG }) },
    "./platform-access.ts": { isStaffPreview: () => preview },
    "./platform-case-removal-contract": contract,
    "./platform-sales-register-contract": { parseSalesUuid: (value) => value || null },
    "./server/action-form-fields": compile("src/lib/server/action-form-fields.ts", {}),
    "./v3/case-removals-source": source,
  });
  return { calls, source, ...actions };
}
const form = (fields) => { const body = new FormData(); for (const [key, value] of Object.entries(fields)) body.append(key, value); return body; };
const deleteForm = { request_id: REQUEST, student_case_id: CASE, row_kind: "remainder", row_id: ROW, expected_amount_minor: "130000" };
const restoreForm = { request_id: REQUEST, student_case_id: CASE, removal_id: REMOVAL };
const idle = { status: "idle", requestId: REQUEST };
const deleted = { removal_id: REMOVAL, row_kind: "remainder", row_id: ROW, amount_minor: 130000 };

test("delete and restore send exact arguments and refresh only on a confirmed answer", async () => {
  const del = stack({ data: deleted });
  assert.equal((await del.deleteCasePaymentRowAction(idle, form(deleteForm))).status, "saved");
  assert.deepEqual(del.calls.rpc, [["delete_case_payment_row_v1", { p_student_case_id: CASE, p_row_kind: "remainder", p_row_id: ROW,
    p_expected_amount_minor: "130000", p_organization_id: ORG, p_request_id: REQUEST }]]);
  assert.deepEqual(del.calls.revalidated, ["/profile", "/main"]);
  const back = stack({ data: deleted });
  assert.equal((await back.restoreCasePaymentRowAction(idle, form(restoreForm))).status, "saved");
  assert.deepEqual(back.calls.rpc, [["restore_case_payment_row_v1", { p_student_case_id: CASE, p_removal_id: REMOVAL,
    p_organization_id: ORG, p_request_id: REQUEST }]]);
  // Ответ не о том, что просили, или пустой — итог неизвестен, не «сохранено».
  for (const data of [null, {}, { ...deleted, row_id: CASE }, { ...deleted, row_kind: "payment" }, { ...deleted, amount_minor: 1 }]) {
    const run = stack({ data });
    assert.equal((await run.deleteCasePaymentRowAction(idle, form(deleteForm))).status, "unavailable", JSON.stringify(data));
    assert.deepEqual(run.calls.revalidated, []);
  }
});

test("preview and malformed forms never reach the database; database refusals keep their meaning", async () => {
  const preview = stack({ preview: true });
  assert.equal((await preview.deleteCasePaymentRowAction(idle, form(deleteForm))).status, "forbidden");
  assert.equal((await preview.restoreCasePaymentRowAction(idle, form(restoreForm))).status, "forbidden");
  assert.deepEqual(preview.calls.rpc, []);
  for (const bad of [{ row_kind: "refund" }, { expected_amount_minor: "0" }, { expected_amount_minor: "-5" }, { row_id: "" }, { extra: "1" }]) {
    const run = stack();
    assert.equal((await run.deleteCasePaymentRowAction(idle, form({ ...deleteForm, ...bad }))).status, "invalid", JSON.stringify(bad));
    assert.deepEqual(run.calls.rpc, []);
  }
  for (const [error, status] of [
    [{ code: "42501", message: "case_agreement_forbidden" }, "forbidden"],
    [{ code: "PT409", message: "case_payment_row_changed" }, "changed"],
    [{ code: "22023", message: "case_payment_restore_blocked", details: "row_deleted" }, "blocked"],
    [{ code: "22023", message: "case_payment_delete_blocked", details: "has_refund" }, "blocked"],
    [{ code: "22023", message: "case_agreement_invalid" }, "invalid"],
    [{ code: "PGRST202", message: "function not found" }, "unavailable"],
  ]) {
    const run = stack({ error });
    assert.equal((await run.deleteCasePaymentRowAction(idle, form(deleteForm))).status, status, error.message);
    const restored = await run.restoreCasePaymentRowAction(idle, form(restoreForm));
    assert.deepEqual([restored.status, restored.reason], [status, error.details], error.message);
    assert.deepEqual(run.calls.revalidated, []);
  }
});

test("a missing or broken list read gives nothing, so «Оплата» opens without «Удалённые»", async () => {
  const actor = { organizationId: ORG };
  assert.equal((await stack({ data: payload() }).source.readCasePaymentRemovals(actor, CASE)).removals.length, 1);
  assert.equal(await stack({ error: { code: "PGRST202", message: "not found" } }).source.readCasePaymentRemovals(actor, CASE), null);
  assert.equal(await stack({ data: { organization_id: CASE } }).source.readCasePaymentRemovals(actor, CASE), null);
});

// Настоящие `AgreementNextView` и список «Удалённых» разметкой (тот же require-хук, что у стендов tests/e2e).
const require = createRequire(import.meta.url);
const fx = require("./e2e/card-tabs-fixtures.cjs");
const leads = require("./e2e/numbers-static-render.cjs");
const { createElement: h } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const src = (path) => require(`${fx.ROOT}/src/${path}`);
const html = (node) => renderToStaticMarkup(leads.withContexts(node, "/profile", ""));
const text = (markup) => markup.replace(/<[^>]+>/gu, " ").replace(/[\s\u00a0\u202f]+/gu, " ").trim();

function card(over = {}) {
  const { AgreementNextView } = src("components/staff/profile/next/tabs/MoneyAgreementNext.tsx");
  return html(h(AgreementNextView, { agreement: fx.AGREEMENTS.cross, canWrite: true, today: fx.TODAY, financeStop: null, stopsPanel: false, saleConditionsHref: null, ...over }));
}
const rowMenus = (markup) => [...markup.matchAll(/aria-label="Действия со строкой: ([^"]+)"/gu)].map((match) => match[1].replace(/[\u00a0\u202f]/gu, " "));

test("rows: a «⋯» on every payment, refund and expected row, none without the write right", () => {
  const names = rowMenus(card());
  // cross: две оплаты, один возврат и открытый остаток второй части.
  assert.equal(names.length, 4, names.join(" | "));
  assert.equal(names.filter((name) => /, возврат /u.test(name)).length, 1, names.join(" | "));
  assert.equal(new Set(names).size, names.length, "у каждой «⋯» своё имя");
  assert.deepEqual(rowMenus(card({ canWrite: false })), []);
  assert.doesNotMatch(card(), /v3-case-money-removed-open/u, "нечего возвращать — нет пункта");
  assert.match(card({ removals: null }), /v3-case-agreement-tranches/u);
});

test("«Удалённые»: amount, kind, who and receipt; «Вернуть» only where allowed, otherwise the reason in words", () => {
  const { PaymentDesk } = src("components/staff/profile/PaymentDesk.tsx");
  const { RemovedList } = src("components/staff/profile/RemovedPayments.tsx");
  const data = parse({ removals: [removal(), removal({ removal_id: ROW, row_kind: "unpaid_plan", date_on: null, receipt_count: 0,
    can_restore: false, blocked_reason: "internal_code" })] });
  const list = (canWrite) => html(h(PaymentDesk, { agreement: fx.AGREEMENTS.same, canWrite, today: fx.TODAY }, h(RemovedList, { data })));
  const markup = list(true);
  assert.match(text(markup), /01\.09 · 500 EUR · Оплата · Первый платёж Удалено: Тестовый Куратор · 29\.12 · с чеком/u);
  assert.match(text(markup), /— · 500 EUR · Платёж из графика/u);
  assert.equal([...markup.matchAll(/aria-label="Вернуть: /gu)].length, 1);
  assert.match(text(markup), /Сейчас вернуть нельзя/u);
  assert.doesNotMatch(markup, /internal_code/u);
  assert.doesNotMatch(list(false), /Вернуть/u, "просмотр и чтение без права — без «Вернуть» и без причин");
});

test("«Удалённые» calls a removed refund a refund, and every refusal of the database has its own sentence", () => {
  assert.deepEqual(parse({ removals: [removal({ event_type: "refund" }), removal({ event_type: "payment" }), removal()] })
    .removals.map((row) => row.refund), [true, false, false]);
  const { PaymentDesk } = src("components/staff/profile/PaymentDesk.tsx");
  const { RemovedList } = src("components/staff/profile/RemovedPayments.tsx");
  const list = (over) => text(html(h(PaymentDesk, { agreement: fx.AGREEMENTS.same, canWrite: true, today: fx.TODAY },
    h(RemovedList, { data: parse({ removals: [removal(over)] }) }))));
  assert.match(list({ event_type: "refund" }), /500 EUR · Возврат · Первый платёж/u);
  const { caseMoneyWords } = src("lib/v3/wording.ts");
  const words = caseMoneyWords.removal;
  const restore = ["row_changed", "row_deleted", "over_row_amount", "currency_changed", "payment_deleted", "refund_exceeds_payment"];
  const remove = ["has_refund", "resolved_stop_factor", "active_stop_factor", "over_row_amount"];
  assert.deepEqual([Object.keys(words.blocked).sort(), Object.keys(words.deleteBlocked).sort()], [[...restore].sort(), [...remove].sort()]);
  const shown = restore.map((code) => {
    const markup = list({ can_restore: false, blocked_reason: code });
    assert.ok(markup.includes(words.blocked[code]), code);
    return words.blocked[code];
  });
  assert.equal(new Set([...shown, ...remove.map((code) => words.deleteBlocked[code]), words.blockedFallback]).size, 11);
});
