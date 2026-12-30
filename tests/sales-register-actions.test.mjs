// «Отчёт продаж»: what the save actions and the report read send to the database (migration 499). The real modules bundled with a
// fake signed-in actor and a fake database client; what the database allows is proven by supabase/tests/platform_sales_register_payment_fields.sql.
// node --conditions=react-server --experimental-strip-types --test tests/sales-register-actions.test.mjs
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { build } from "esbuild";

const root = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const FAKE = "const fake = () => globalThis.__salesRegister;";
const STUBS = {
  "platform-guards": `${FAKE} export const requirePlatformStaffActor = async () => fake().actor();`,
  "supabase-server": `${FAKE} export const createSupabaseServerClient = async () => fake().client();`,
  "next-cache": "export const revalidatePath = () => {};",
  "next-navigation": "export const redirect = (to) => { throw new Error(`redirect ${to}`); };",
  "self-handoff": "export const refreshConfirmedSelfHandoffSession = async () => true;",
  "server-only": "",
};
const dir = mkdtempSync(join(tmpdir(), "sales-register-actions-"));
after(() => rmSync(dir, { recursive: true, force: true }));
writeFileSync(join(dir, "entry.ts"), `export * from ${JSON.stringify(root("src/lib/platform-sales-register-actions.ts"))};
export { readSalesRegisterWorkspace } from ${JSON.stringify(root("src/lib/v3/sales-register-source.ts"))};\n`);
await build({
  entryPoints: [join(dir, "entry.ts")], outfile: join(dir, "bundle.mjs"), bundle: true, format: "esm", platform: "node", logLevel: "silent",
  tsconfig: root("tsconfig.json"),
  plugins: [{
    name: "stubs",
    setup(b) {
      const stub = (filter, name) => b.onResolve({ filter }, () => ({ path: name, namespace: "stub" }));
      stub(/platform-guards(\.ts)?$/, "platform-guards");
      stub(/supabase\/server(\.ts)?$/, "supabase-server");
      stub(/^next\/cache$/, "next-cache");
      stub(/^next\/navigation$/, "next-navigation");
      stub(/self-handoff-session(\.ts)?$/, "self-handoff");
      stub(/^server-only$/, "server-only");
      b.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({ contents: STUBS[args.path], loader: "js" }));
    },
  }],
});
const app = await import(pathToFileURL(join(dir, "bundle.mjs")).href);

const id = (n) => `${n}0000000-0000-4000-8000-000000000001`;
const ORG = id(1);
const MANAGER = { organizationId: ORG, membershipId: id(2), systemRole: "staff", presentationRole: null, displayName: "SRA Manager",
  permissionKeys: ["sales.register.read", "sales.register.manage", "lead.sales.workflow.manage"] };
const IDLE = { status: "idle", requestId: id(3), recordId: null, leadId: null };

/** A database that answers the write gate, and the commands with their receipts. */
function world({ actor = MANAGER, answer = {} } = {}) {
  const calls = [];
  const receipts = {
    sales_register_write_access: () => ({ data: true }),
    create_sales_report_handoff_v3: (args) => ({ data: { organization_id: ORG, operation: "create", request_id: args.p_request_id, record_id: id(7),
      version: "1", report_month: "2026-12-01", student_case_id: id(8), curator_membership_id: args.p_curator_membership_id } }),
    manage_sales_register_v3: (args) => ({ data: { organization_id: ORG, operation: args.p_operation, request_id: args.p_request_id,
      record_id: args.p_record_id, version: String(args.p_expected_version + 1) } }),
    ...answer,
  };
  globalThis.__salesRegister = {
    actor: () => actor,
    client: () => ({ schema: () => ({ rpc: async (fn, args) => {
      calls.push({ fn, args });
      return { data: null, error: null, ...receipts[fn]?.(args) };
    } }) }),
  };
  return calls;
}
const form = (values) => { const data = new FormData(); for (const [key, value] of Object.entries(values)) data.append(key, value); return data; };
const written = (calls) => calls.filter(({ fn }) => fn !== "sales_register_write_access");

const CREATE = { operation: "create", request_id: id(3), record_id: "", expected_version: "0", lead_id: id(5), curator_membership_id: id(6),
  country: "CN", parent_name: "", parent_phone: "", paid_date: "", receipt_note: "" };
const EDIT = { operation: "update", request_id: id(3), record_id: id(7), expected_version: "2", reason: "SRA edit", report_month: "2026-12-01",
  signing_date: "2026-12-02", applicant_name: "SRA Student", phone: "", country: "", university: "", program: "", direction: "", intake: "",
  contract_number: "", manager_label: "", status_raw: "", owner_membership_id: "", service_cost_raw: "", service_cost_minor: "100000",
  service_cost_currency: "RUB", paid_raw: "", paid_minor: "5000", paid_currency: "RUB", needs_review: "false", notes: "",
  paid_contract_minor: "", paid_contract_currency: "", parent_name: " SRA Parent ", parent_phone: "", paid_date: "2026-12-03", receipt_note: "cash",
  extra_payments: JSON.stringify([{ id: id(9), paid_on: "2026-12-04", amount_minor: "700", currency: "KGS", note: "" },
    { id: id(4), paid_on: "2027-01-15", amount_minor: "", currency: "", note: "later" }]) };

test("«Добавить продажу» sends only the filled payment fields; empty ones stay with the lead card", async () => {
  let calls = world();
  assert.equal((await app.saveSalesRegisterAction(IDLE, form(CREATE))).status, "saved");
  assert.deepEqual(written(calls), [{ fn: "create_sales_report_handoff_v3", args: { p_organization_id: ORG, p_request_id: id(3), p_lead_id: id(5),
    p_curator_membership_id: id(6), p_report_month: null, p_details: {}, p_country: "CN" } }]);
  calls = world();
  await app.saveSalesRegisterAction(IDLE, form({ ...CREATE, paid_date: "2026-12-03", receipt_note: " cash " }));
  assert.deepEqual(written(calls)[0].args.p_details, { paid_date: "2026-12-03", receipt_note: "cash" });
});

test("«Добавить продажу» refuses fields it does not have (the month, a reason, the retired new-student intake)", async () => {
  for (const extra of [{ report_month: "2026-09-01" }, { reason: "SRA" }, { email: "sra@example.invalid" }, { extra_payments: "[]" }]) {
    const calls = world();
    assert.equal((await app.saveSalesRegisterAction(IDLE, form({ ...CREATE, ...extra }))).status, "invalid", Object.keys(extra)[0]);
    assert.deepEqual(written(calls), []);
  }
});

test("«Добавить продажу» needs a study country code; without one nothing reaches the database", async () => {
  const withoutCountry = Object.fromEntries(Object.entries(CREATE).filter(([key]) => key !== "country"));
  for (const bad of [withoutCountry, ...["", "US", "cn", "Китай", "undecided"].map((country) => ({ ...CREATE, country }))]) {
    const calls = world();
    assert.equal((await app.saveSalesRegisterAction(IDLE, form(bad))).status, "invalid", JSON.stringify(bad.country));
    assert.deepEqual(written(calls), [], JSON.stringify(bad.country));
  }
  for (const [message, status] of [["sales_register_country_required", "invalid"], ["sales_register_request_id_conflict", "request_conflict"]]) {
    const calls = world({ answer: { create_sales_report_handoff_v3: () => ({ error: { code: "22023", message } }) } });
    assert.equal((await app.saveSalesRegisterAction(IDLE, form(CREATE))).status, status, message);
    assert.equal(written(calls).length, 1, "no second command without the country");
  }
});

test("the sale form search reads the intake options with the анкета country, else the earlier read", async () => {
  const options = { organization_id: ORG, curators: [], leads: [{ id: id(5), label: "SRA Lead", phone: "", owner_id: id(2) }] };
  const current = { ...options, leads: [{ ...options.leads[0], application_country: "MY" }], country_curators: { CN: null, MY: null } };
  let calls = world({ answer: { sales_register_intake_options_v2: () => ({ data: current }) } });
  assert.equal((await app.searchSalesRegisterStudentsAction("SRA")).leads[0].applicationCountry, "MY");
  assert.deepEqual(written(calls).map((call) => call.fn), ["sales_register_intake_options_v2"]);
  calls = world({ answer: { sales_register_intake_options_v2: () => ({ error: { code: "PGRST202", message: "" } }),
    sales_register_intake_options: () => ({ data: options }) } });
  assert.equal((await app.searchSalesRegisterStudentsAction("SRA")).leads[0].applicationCountry, null);
  assert.deepEqual(written(calls).map((call) => call.fn), ["sales_register_intake_options_v2", "sales_register_intake_options"]);
});

test("«Исправить запись» sends every payment field and the whole list of extra payments; archive sends none", async () => {
  let calls = world();
  assert.equal((await app.saveSalesRegisterAction(IDLE, form(EDIT))).status, "saved");
  const [{ fn, args }] = written(calls);
  assert.equal(fn, "manage_sales_register_v3");
  assert.equal(args.p_expected_version, 2);
  assert.equal(args.p_fields.service_cost_currency, "RUB");
  assert.deepEqual(args.p_details, { parent_name: "SRA Parent", parent_phone: "", receipt_note: "cash", paid_date: "2026-12-03", extra_payments: [
    { id: id(9), paid_on: "2026-12-04", amount_minor: "700", currency: "KGS", note: "" },
    { id: id(4), paid_on: "2027-01-15", amount_minor: null, currency: null, note: "later" },
  ] });
  calls = world();
  await app.saveSalesRegisterAction(IDLE, form({ operation: "archive", request_id: id(3), record_id: id(7), expected_version: "2", reason: "SRA" }));
  assert.deepEqual(written(calls)[0].args.p_details, {});
});

test("a payment field that cannot be saved stops before the database", async () => {
  const bad = [{ paid_date: "3 декабря" }, { parent_name: "x".repeat(501) }, { extra_payments: "[" },
    { extra_payments: JSON.stringify([{ id: id(9), paid_on: "", amount_minor: "700", currency: "", note: "" }]) },
    // Money without a date would never reach «Получено за месяц».
    { extra_payments: JSON.stringify([{ id: id(9), paid_on: "", amount_minor: "700", currency: "KGS", note: "" }]) },
    { extra_payments: JSON.stringify([{ id: id(9), paid_on: "", amount_minor: "", currency: "", note: "" }]) },
    { extra_payments: JSON.stringify([{ id: id(9), paid_on: "", amount_minor: "invalid", currency: "USD", note: "" }]) },
    { extra_payments: JSON.stringify([{ id: id(9), paid_on: "", amount_minor: "1", currency: "CNY", note: "" }]) }];
  for (const change of bad) {
    const calls = world();
    assert.equal((await app.saveSalesRegisterAction(IDLE, form({ ...EDIT, ...change }))).status, "invalid", JSON.stringify(change));
    assert.deepEqual(written(calls), [], JSON.stringify(change));
  }
});

test("a database refusal of a payment field is «invalid», a changed replay «request_conflict»", async () => {
  for (const [message, status] of [["sales_register_invalid_details", "invalid"], ["sales_register_request_id_conflict", "request_conflict"]]) {
    world({ answer: { manage_sales_register_v3: () => ({ error: { code: "22023", message } }) } });
    assert.equal((await app.saveSalesRegisterAction(IDLE, form(EDIT))).status, status, message);
  }
});

test("removing a receipt file asks the database once and reports its answer", async () => {
  let calls = world({ answer: { remove_sales_receipt_v1: (args) => ({ data: { receipt_id: args.p_receipt_id, record_id: args.p_record_id } }) } });
  assert.deepEqual(await app.removeSalesReceiptAction(id(7), id(9), id(3)), { status: "saved" });
  assert.deepEqual(calls, [{ fn: "remove_sales_receipt_v1", args: { p_organization_id: ORG, p_record_id: id(7), p_receipt_id: id(9), p_request_id: id(3) } }]);
  calls = world({ actor: { ...MANAGER, permissionKeys: ["sales.register.read"] } });
  assert.deepEqual(await app.removeSalesReceiptAction(id(7), id(9), id(3)), { status: "forbidden" });
  assert.deepEqual(calls, []);
});

test("the report is read with read_sales_register_v6, carrying the chosen slice", async () => {
  const workspace = { query: null, manager_key: null, organization_id: ORG, year: 2026, month: 12, total_count: 0, rows: [], selected: null, offset: 0,
    has_more: false, totals: [], unresolved_cost_count: 0, unresolved_paid_count: 0, targets: [], manager_options: [], owner_options: [],
    withdrawn: { count: 0, paid: [] } };
  const calls = world({ answer: { read_sales_register_v6: () => ({ data: workspace }) } });
  await app.readSalesRegisterWorkspace(MANAGER, { year: 2026, month: 12, saleSlice: "undated" });
  assert.equal(calls[0].fn, "read_sales_register_v6");
  assert.equal(calls[0].args.p_sale_slice, "undated");
  assert.equal(calls[0].args.p_query, null);
});
