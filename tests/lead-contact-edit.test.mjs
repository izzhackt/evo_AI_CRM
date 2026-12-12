// Правка телефона и направления лида после создания (миграция 439). Код действия, источника и разбора форм
// исполняется на подставленных границах (Supabase, права, кэш); сами функции базы, права и отказы проверяет
// supabase/tests/platform_lead_phone_direction_edit.sql. Данные — выдуманные.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

import {
  LEAD_CONTACT_REFUSALS, isLeadDirection, leadContactErrorStatus, leadContactRefusal, parseLeadDirectionEdit, parseLeadPhoneEdit,
} from "../src/lib/lead-contact-contract.ts";
import { LEAD_DIRECTIONS } from "../src/lib/platform-manual-lead-contract.ts";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const LEAD = "30000000-0000-4000-8000-000000000001";
const REQUEST = "30000000-0000-4000-8000-000000000002";
const manager = { organizationId: "30000000-0000-4000-8000-000000000003", systemRole: null, permissionKeys: ["lead.sales.workflow.manage"] };

function compile(path, dependencies = {}) {
  const output = ts.transpileModule(read(path), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const compiled = { exports: {} };
  new Function("require", "module", "exports", output)((name) => {
    if (name === "server-only") return {};
    if (!Object.hasOwn(dependencies, name)) throw new Error(`Unexpected dependency: ${name}`);
    return dependencies[name];
  }, compiled, compiled.exports);
  return compiled.exports;
}

const contract = () => ({
  "../lead-contact-contract.ts": { isLeadDirection, leadContactErrorStatus },
  "./lead-contact-contract": { parseLeadDirectionEdit, parseLeadPhoneEdit },
});

function source({ response = { data: null, error: null }, preview = false, allowed = true } = {}) {
  const calls = [];
  const client = { schema: (name) => ({ rpc: async (rpc, args) => { calls.push([name, rpc, args]); return typeof response === "function" ? response(args) : response; } }) };
  const loaded = compile("src/lib/v3/lead-contact-source.ts", {
    ...contract(),
    "../platform-access.ts": { isStaffPreview: () => preview, staffHasPermission: () => allowed },
    "../supabase/server.ts": { createSupabaseServerClient: async () => client },
  });
  return { ...loaded, calls };
}

const phoneInput = { requestId: REQUEST, leadId: LEAD, expectedPhone: "+996 555 000 001", phone: "0555 000 101" };
const directionInput = { requestId: REQUEST, leadId: LEAD, expectedDirection: "CN", direction: "MY" };
const saved = (extra) => ({ data: { status: "saved", lead_id: LEAD, request_id: REQUEST, changed: true, ...extra }, error: null });

test("the phone form parses strictly: shape, digits, ids; empty expected phone means «there was none»", () => {
  const form = (over = {}) => new Map(Object.entries({ request_id: REQUEST, lead_id: LEAD, expected_phone: "+996 555 000 001", phone: " 0555 000 101 ", ...over }));
  assert.deepEqual(parseLeadPhoneEdit(form()), { requestId: REQUEST, leadId: LEAD, expectedPhone: "+996 555 000 001", phone: "0555 000 101" });
  assert.equal(parseLeadPhoneEdit(form({ expected_phone: "" })).expectedPhone, null);
  for (const bad of [{ phone: "" }, { phone: "call me" }, { phone: "12345" }, { phone: "+1234567890123456" }, { phone: "555<script>1234567" },
    { request_id: "nope" }, { lead_id: "" }, { expected_phone: "abc" }]) assert.equal(parseLeadPhoneEdit(form(bad)), null, JSON.stringify(bad));
});

test("the direction form accepts the five codes and empty (clear), nothing else", () => {
  const form = (over = {}) => new Map(Object.entries({ request_id: REQUEST, lead_id: LEAD, expected_direction: "CN", direction: "MY", ...over }));
  assert.deepEqual(parseLeadDirectionEdit(form()), { requestId: REQUEST, leadId: LEAD, expectedDirection: "CN", direction: "MY" });
  assert.deepEqual(parseLeadDirectionEdit(form({ expected_direction: "", direction: "" })), { requestId: REQUEST, leadId: LEAD, expectedDirection: null, direction: null });
  for (const code of Object.keys(LEAD_DIRECTIONS)) assert.equal(parseLeadDirectionEdit(form({ direction: code })).direction, code);
  for (const bad of [{ direction: "XX" }, { direction: "cn" }, { direction: "Китай" }, { expected_direction: "ZZ" }, { request_id: "1" }]) {
    assert.equal(parseLeadDirectionEdit(form(bad)), null, JSON.stringify(bad));
  }
});

test("database error codes become refusal statuses; every refusal has plain words and no key or SQLSTATE", () => {
  const cases = [
    [{ code: "42501", message: "lead_contact_forbidden" }, "forbidden"], [{ code: "PT409", message: "lead_contact_stale" }, "stale"],
    [{ code: "55000", message: "lead_contact_no_client" }, "no_client"], [{ code: "23505", message: "lead_contact_phone_taken" }, "phone_taken"],
    [{ code: "23505", message: "duplicate key value violates unique constraint" }, "unavailable"],
    [{ code: "22023", message: "lead_contact_request_conflict" }, "request_conflict"], [{ code: "22023", message: "lead_contact_invalid" }, "invalid"],
    [{ code: "XX000", message: "boom" }, "unavailable"], [{}, "unavailable"],
  ];
  for (const [error, status] of cases) assert.equal(leadContactErrorStatus(error), status);
  const statuses = Object.keys(LEAD_CONTACT_REFUSALS);
  assert.deepEqual(statuses.sort(), ["forbidden", "invalid", "no_client", "phone_taken", "request_conflict", "stale", "unavailable"]);
  for (const status of statuses) {
    const words = leadContactRefusal(status);
    assert.ok(words && words.length > 10, status);
    assert.doesNotMatch(words, /lead_contact|PT409|4\d{4}|SQL|RPC|[a-z]+_[a-z]+/u, `no developer jargon in «${words}»`);
  }
  assert.equal(leadContactRefusal("saved"), null);
  assert.equal(leadContactRefusal("idle"), null);
});

test("setLeadPhone: preview and missing right refuse before the database; success returns the stored number", async () => {
  const preview = source({ preview: true });
  assert.equal((await preview.setLeadPhone(manager, phoneInput)).status, "forbidden");
  const denied = source({ allowed: false });
  assert.equal((await denied.setLeadPhone(manager, phoneInput)).status, "forbidden");
  assert.deepEqual([...preview.calls, ...denied.calls], [], "neither reaches the database");

  const ok = source({ response: saved({ field: "phone", phone: "+996555000101" }) });
  assert.deepEqual(await ok.setLeadPhone(manager, phoneInput), { status: "saved", requestId: REQUEST, value: "+996555000101" });
  assert.deepEqual(ok.calls, [["platform", "set_lead_phone_v1", {
    p_lead_id: LEAD, p_request_id: REQUEST, p_expected_phone: "+996 555 000 001", p_phone: "0555 000 101" }]]);
});

test("setLeadPhone: refusals map to statuses with no raw error; a wrong-shaped answer is unavailable", async () => {
  const error = (code, message) => ({ data: null, error: { code, message } });
  for (const [response, status] of [[error("23505", "lead_contact_phone_taken"), "phone_taken"], [error("PT409", "lead_contact_stale"), "stale"],
    [error("42501", "x"), "forbidden"], [error("XX000", "secret internal detail"), "unavailable"]]) {
    const result = await source({ response }).setLeadPhone(manager, phoneInput);
    assert.deepEqual(result, { status, requestId: REQUEST, value: null });
  }
  for (const data of [null, [], { status: "saved" }, { status: "saved", lead_id: LEAD, request_id: REQUEST, field: "direction", phone: "+996555000101" },
    { status: "saved", lead_id: LEAD, request_id: REQUEST, field: "phone", phone: "0555000101" },
    { status: "saved", lead_id: "30000000-0000-4000-8000-0000000000ff", request_id: REQUEST, field: "phone", phone: "+996555000101" }]) {
    assert.equal((await source({ response: { data, error: null } }).setLeadPhone(manager, phoneInput)).status, "unavailable", JSON.stringify(data));
  }
  const thrown = source({ response: () => { throw new Error("network"); } });
  assert.equal((await thrown.setLeadPhone(manager, phoneInput)).status, "unavailable");
});

test("setLeadDirection: sends the codes, returns the code or null for a cleared direction, refuses a code the contract does not know", async () => {
  const ok = source({ response: saved({ field: "direction", direction: "MY" }) });
  assert.deepEqual(await ok.setLeadDirection(manager, directionInput), { status: "saved", requestId: REQUEST, value: "MY" });
  assert.deepEqual(ok.calls[0], ["platform", "set_lead_direction_v1", { p_lead_id: LEAD, p_request_id: REQUEST, p_expected_direction: "CN", p_direction: "MY" }]);

  const cleared = source({ response: saved({ field: "direction", direction: null }) });
  assert.deepEqual(await cleared.setLeadDirection(manager, { ...directionInput, direction: null }), { status: "saved", requestId: REQUEST, value: null });
  assert.equal(cleared.calls[0][2].p_direction, null);

  const unknown = source({ response: saved({ field: "direction", direction: "XX" }) });
  assert.equal((await unknown.setLeadDirection(manager, directionInput)).status, "unavailable");
  assert.equal((await source({ preview: true }).setLeadDirection(manager, directionInput)).status, "forbidden");
});

function actions({ result = { status: "saved", requestId: REQUEST, value: "+996555000101" } } = {}) {
  const calls = { phone: [], direction: [], revalidated: [] };
  const fieldsSource = compile("src/lib/server/action-form-fields.ts");
  const loaded = compile("src/lib/platform-lead-contact-actions.ts", {
    "next/cache": { revalidatePath: (path) => calls.revalidated.push(path) },
    "./lead-contact-contract": { parseLeadDirectionEdit, parseLeadPhoneEdit },
    "./platform-guards": { requirePlatformStaffActor: async () => manager },
    "./platform-sales-register-contract": { parseSalesUuid: (value) => (/^[0-9a-f-]{36}$/u.test(value ?? "") ? value : null) },
    "./server/action-form-fields": fieldsSource,
    "./v3/lead-contact-source": {
      setLeadPhone: async (_actor, input) => { calls.phone.push(input); return result; },
      setLeadDirection: async (_actor, input) => { calls.direction.push(input); return result; },
    },
  });
  return { ...loaded, calls };
}
const formOf = (entries) => { const form = new FormData(); for (const [key, value] of entries) form.append(key, value); return form; };
const previous = { status: "idle", requestId: "30000000-0000-4000-8000-0000000000aa", value: null };

test("the phone action refuses extra, repeated and malformed fields without calling the source", async () => {
  const run = actions();
  const base = [["request_id", REQUEST], ["lead_id", LEAD], ["expected_phone", ""], ["phone", "+996 555 000 101"]];
  assert.equal((await run.setLeadPhoneAction(previous, formOf([...base, ["direction", "CN"]]))).status, "invalid", "extra field");
  assert.equal((await run.setLeadPhoneAction(previous, formOf([...base, ["phone", "+996 555 000 102"]]))).status, "invalid", "repeated field");
  assert.equal((await run.setLeadPhoneAction(previous, formOf(base.slice(0, 3)))).status, "invalid", "missing field");
  const bad = await run.setLeadPhoneAction(previous, formOf(base.map(([k, v]) => [k, k === "phone" ? "hello" : v])));
  assert.deepEqual(bad, { status: "invalid", requestId: REQUEST, value: null }, "the form's request id is kept");
  assert.deepEqual(run.calls.phone, []);
  assert.deepEqual(run.calls.revalidated, []);
});

test("the phone and direction actions pass strict input to the source and refresh the screens only after a save", async () => {
  const run = actions();
  const saved = await run.setLeadPhoneAction(previous, formOf([["request_id", REQUEST], ["lead_id", LEAD], ["expected_phone", "+996 555 000 001"], ["phone", "0555 000 101"]]));
  assert.equal(saved.status, "saved");
  assert.deepEqual(run.calls.phone, [{ requestId: REQUEST, leadId: LEAD, expectedPhone: "+996 555 000 001", phone: "0555 000 101" }]);
  assert.deepEqual(run.calls.revalidated.sort(), ["/inbox", "/profile"]);

  const refused = actions({ result: { status: "stale", requestId: REQUEST, value: null } });
  const result = await refused.setLeadDirectionAction(previous, formOf([["request_id", REQUEST], ["lead_id", LEAD], ["expected_direction", ""], ["direction", "TR"]]));
  assert.equal(result.status, "stale");
  assert.deepEqual(refused.calls.direction, [{ requestId: REQUEST, leadId: LEAD, expectedDirection: null, direction: "TR" }]);
  assert.deepEqual(refused.calls.revalidated, [], "a refusal refreshes nothing");
  assert.equal((await run.setLeadDirectionAction(previous, formOf([["request_id", REQUEST], ["lead_id", LEAD], ["expected_direction", ""], ["direction", "Китай"]]))).status, "invalid");
});

// Один список направлений в трёх слоях: колонка leads.interest_direction (CHECK, 143), обе функции создания
// лида (143, 174) и TypeScript. Миграция 439 список не повторяет (его держит CHECK колонки).
test("the directions of the TypeScript contract equal the SQL list of the column CHECK and the creation functions", () => {
  const codes = (text) => [...text.matchAll(/'([A-Z]{2})'/gu)].map((match) => match[1]).sort();
  const ts_ = Object.keys(LEAD_DIRECTIONS).sort();
  const m143 = read("supabase/migrations/143_platform_manual_sales_intake.sql");
  assert.deepEqual(codes(m143.match(/interest_direction TEXT\s*CHECK \(interest_direction IN \(([^)]*)\)/u)[1]), ts_, "column CHECK");
  assert.deepEqual(codes(m143.match(/p_interest_direction NOT IN \(([^)]*)\)/u)[1]), ts_, "create_manual_sales_lead");
  const m174 = read("supabase/migrations/174_platform_sales_report_handoff.sql");
  assert.deepEqual(codes(m174.match(/p_interest_direction NOT IN \(([^)]*)\)/u)[1]), ts_, "sales report handoff");
  assert.doesNotMatch(read("supabase/migrations/439_platform_lead_phone_direction_edit.sql").replace(/--[^\n]*\n/gu, ""), /'(CN|MY|EU|AE|TR)'/u,
    "439 keeps no second list: the column CHECK is the one");
});
