// «Изменить» в карточке лида и студента (миграция 457): разбор формы, слова отказов, источник и действия исполняются на
// подставленных границах (Supabase, права, кэш). Сами правила базы проверяет supabase/tests/platform_person_contact_edit.sql.
// Данные — выдуманные.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

import * as contract from "../src/lib/person-contact-contract.ts";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const ID = "31000000-0000-4000-8000-000000000001";
const REQUEST = "31000000-0000-4000-8000-000000000002";
const actor = { systemRole: null };
const target = { subject: "lead", id: ID };
const values = { name: "Айбек Асанов", phone: "+996555457101", email: null, direction: "CN" };
const row = { subject: "lead", subject_id: ID, ...values, contact: true, other_phone: false, other_email: true };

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

function source({ response = { data: null, error: null }, preview = false, permissions = ["lead.sales.workflow.manage", "profile.manage"] } = {}) {
  const calls = [];
  const client = { schema: (schema) => ({ rpc: async (name, args) => { calls.push([schema, name, args]); return typeof response === "function" ? response() : response; } }) };
  return { calls, ...compile("src/lib/v3/person-contact-source.ts", {
    "../person-contact-contract.ts": contract,
    "../platform-access.ts": { isStaffPreview: () => preview, staffHasPermission: (_actor, key) => permissions.includes(key) },
    "../supabase/server.ts": { createSupabaseServerClient: async () => client },
  }) };
}

const entries = (over = {}) => ({
  request_id: REQUEST, subject: "lead", subject_id: ID, name: "  Айбек Асанов ", phone: "+996555457101", email: "", direction: "CN",
  expected_name: "Айбек Асано", expected_phone: "+996555457101", expected_email: "", expected_direction: "", ...over,
});

test("the form parses strictly: ids, subject, direction codes, length; empty means «none»", () => {
  const parsed = contract.parsePersonContactEdit(new Map(Object.entries(entries())));
  assert.deepEqual(parsed, { target, requestId: REQUEST,
    expected: { name: "Айбек Асано", phone: "+996555457101", email: null, direction: null }, values });
  for (const bad of [{ request_id: "1" }, { subject: "client" }, { subject_id: "" }, { direction: "Китай" }, { expected_direction: "XX" }, { name: "я".repeat(321) }]) {
    assert.equal(contract.parsePersonContactEdit(new Map(Object.entries(entries(bad)))), null, JSON.stringify(bad));
  }
});

test("database refusals become plain words; an unknown error never reaches the screen", () => {
  const sql = read("supabase/migrations/457_platform_person_contact_edit.sql");
  const raised = [...new Set([...sql.matchAll(/RAISE EXCEPTION '(person_contact_[a-z_]+)' USING ERRCODE = '([A-Z0-9]{5})'/gu)].map(([, message, code]) => `${message} ${code}`))];
  assert.ok(raised.length >= 9);
  for (const [message, code] of raised.map((entry) => entry.split(" "))) {
    const status = contract.personContactErrorStatus({ code, message });
    assert.notEqual(status, "unavailable", `${message} has its own words`);
  }
  assert.equal(contract.personContactErrorStatus({ code: "23505", message: "duplicate key value violates unique constraint" }), "unavailable");
  assert.equal(contract.personContactErrorStatus({}), "unavailable");
  for (const words of Object.values(contract.PERSON_CONTACT_REFUSALS)) assert.doesNotMatch(words, /person_contact|PT409|SQL|[a-z]+_[a-z]+/u);
});

test("preview and a missing right refuse before the database; the lead and the case need different rights", async () => {
  for (const run of [source({ preview: true }), source({ permissions: ["profile.manage"] })]) {
    assert.deepEqual(await run.readPersonContact(actor, target), { status: "forbidden" });
    assert.deepEqual(await run.updatePersonContact(actor, { target, requestId: REQUEST, expected: values, values }), { status: "forbidden" });
    assert.deepEqual(run.calls, []);
  }
  const curator = source({ permissions: ["profile.manage"], response: { data: { ...row, subject: "case", direction: null }, error: null } });
  assert.equal((await curator.readPersonContact(actor, { subject: "case", id: ID })).status, "ready");
});

test("read and save send the exact arguments and accept only the answer about this record", async () => {
  const contact = { ...values, hasContact: true, otherPhone: false, otherEmail: true };
  const reading = source({ response: { data: row, error: null } });
  assert.deepEqual(await reading.readPersonContact(actor, target), { status: "ready", contact });
  assert.deepEqual(reading.calls, [["platform", "read_person_contact_v1", { p_subject: "lead", p_subject_id: ID }]]);

  const edit = { target, requestId: REQUEST, expected: { ...values, name: "Айбек Асано" }, values };
  const saving = source({ response: { data: { status: "saved", request_id: REQUEST, changed: ["name"], contact: row }, error: null } });
  assert.deepEqual(await saving.updatePersonContact(actor, edit), { status: "ready", contact });
  assert.deepEqual(saving.calls, [["platform", "update_person_contact_v1", {
    p_subject: "lead", p_subject_id: ID, p_request_id: REQUEST, p_expected: edit.expected, p_values: values }]]);

  for (const data of [null, [], { status: "saved", request_id: ID, contact: row }, { status: "saved", request_id: REQUEST },
    { status: "saved", request_id: REQUEST, contact: { ...row, subject_id: REQUEST } }, { status: "saved", request_id: REQUEST, contact: { ...row, direction: "XX" } }, { status: "saved", request_id: REQUEST, contact: { ...row, other_phone: null } }]) {
    assert.deepEqual(await source({ response: { data, error: null } }).updatePersonContact(actor, edit), { status: "unavailable" }, JSON.stringify(data));
  }
  const taken = source({ response: { data: null, error: { code: "23505", message: "person_contact_phone_taken" } } });
  assert.deepEqual(await taken.updatePersonContact(actor, edit), { status: "phone_taken" });
  const broken = source({ response: () => { throw new Error("network"); } });
  assert.deepEqual(await broken.updatePersonContact(actor, edit), { status: "unavailable" });
});

test("the save action refuses extra and missing fields and refreshes the screens only after a save", async () => {
  const run = (result) => {
    const calls = { saved: [], revalidated: [] };
    return { calls, ...compile("src/lib/platform-person-contact-actions.ts", {
      "next/cache": { revalidatePath: (path) => calls.revalidated.push(path) },
      "./person-contact-contract": contract,
      "./platform-guards": { requirePlatformStaffActor: async () => actor },
      "./server/action-form-fields": compile("src/lib/server/action-form-fields.ts"),
      "./v3/person-contact-source": {
        readPersonContact: async (_actor, asked) => ({ status: "ready", contact: asked }),
        updatePersonContact: async (_actor, edit) => { calls.saved.push(edit); return result; },
      },
    }) };
  };
  const form = (fields) => { const data = new FormData(); for (const [key, value] of Object.entries(fields)) data.append(key, value); return data; };
  const ok = run({ status: "ready", contact: {} });
  assert.equal((await ok.updatePersonContactAction(form({ ...entries(), role: "admin" }))).status, "invalid");
  const { expected_phone: _dropped, ...missing } = entries();
  assert.equal((await ok.updatePersonContactAction(form(missing))).status, "invalid");
  assert.deepEqual(ok.calls, { saved: [], revalidated: [] });
  assert.equal((await ok.updatePersonContactAction(form(entries()))).status, "ready");
  assert.equal(ok.calls.saved.length, 1);
  assert.deepEqual(ok.calls.revalidated, ["/profile", "/pipeline", "/admissions-pipeline", "/inbox"]);
  assert.deepEqual(await ok.readPersonContactAction("client", ID), { status: "invalid" });
  const refused = run({ status: "stale" });
  assert.equal((await refused.updatePersonContactAction(form(entries()))).status, "stale");
  assert.deepEqual(refused.calls.revalidated, []);
});
