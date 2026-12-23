// «Изменить» у раздела сведений студента (миграция 458): разбор запроса, слова отказов, список полей и действие исполняются на
// подставленных границах (Supabase, права, кэш). Правила базы проверяет supabase/tests/platform_student_info_edit.sql.
// Данные - выдуманные.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

import * as contract from "../src/lib/student-info-contract.ts";
import * as profileFields from "../src/lib/student-profile-fields.ts";
import * as presentation from "../src/lib/student-application-presentation.ts";
import * as countries from "../src/lib/study-countries.ts";
import * as wording from "../src/lib/v3/wording.ts";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const sql = read("supabase/migrations/458_platform_student_info_edit.sql");
const CASE = "32000000-0000-4000-8000-000000000001";
const REQUEST = "32000000-0000-4000-8000-000000000002";
const save = { caseId: CASE, requestId: REQUEST, revision: 3, changes: { nationality: "Кыргызстан", budget_band: null } };

function compile(path, dependencies) {
  const output = ts.transpileModule(read(path), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const compiled = { exports: {} };
  new Function("require", "module", "exports", output)((name) => {
    if (!Object.hasOwn(dependencies, name)) throw new Error(`Unexpected dependency: ${name}`);
    return dependencies[name];
  }, compiled, compiled.exports);
  return compiled.exports;
}

const info = compile("src/lib/v3/student-info-fields.ts", {
  "@/lib/student-application-presentation": presentation, "@/lib/student-info-contract": contract,
  "@/lib/study-countries": countries, "@/lib/v3/wording": wording,
});
const snapshot = (values = {}, profile = { id: CASE, revision: 3 }) => ({
  studentCaseId: CASE, profile, canInitialize: !profile, canReview: Boolean(profile), canExport: false,
  fields: profileFields.PROFILE_FIELDS.map(({ key }) => ({ key, value: values[key] ?? null, state: "needs_review", proposals: [] })),
});
const route = { targetCountry: "China", targetDegree: "Bachelor", programDirection: "CN", intake: "2027-09" };
const byKey = (fields) => Object.fromEntries(fields.map((field) => [field.key, field]));

test("the facts of the case are the ones the database knows, and every key has a label", () => {
  const registry = sql.slice(sql.indexOf("SELECT * FROM (VALUES"), sql.indexOf(") AS fact("));
  const known = [...registry.matchAll(/\('([a-z_]+)', \d+, (TRUE|FALSE)\)/gu)];
  // Три поля раздела хранятся в анкете: база принимает из анкеты только их.
  const fromProfile = ["date_of_birth", "nationality", "country_of_residence"];
  assert.ok(sql.includes(`c.key IN (${fromProfile.map((key) => `'${key}'`).join(", ")})`));
  assert.deepEqual([...known.map(([, key]) => key), ...fromProfile].sort(), Object.keys(contract.STUDENT_INFO_FACTS).sort());
  const sections = info.studentInfoSections(snapshot(), route, null, true);
  const shown = [...sections.person, ...sections.study].map((field) => field.key);
  for (const [, key] of known) assert.ok(shown.includes(key), `${key} is on a form`);
  const withoutRoute = info.studentInfoSections(snapshot(), route, null, false).study.map((field) => field.key);
  for (const [, key, isRoute] of known) if (isRoute === "TRUE") assert.ok(!withoutRoute.includes(key), `${key} needs the route permission`);
  for (const key of fromProfile) assert.equal(contract.studentInfoLabel(key), profileFields.PROFILE_FIELD_BY_KEY.get(key).label);
  assert.equal(contract.studentInfoLabel("intake"), "Интейк");
  for (const unknown of ["revision", "passport_number", "toString", "", null, 5]) assert.equal(contract.studentInfoLabel(unknown), null);
});

test("stored codes are shown as words, and an untouched field is not sent", () => {
  const sections = info.studentInfoSections(snapshot({ nationality: "KG" }), route, null, true);
  const fields = byKey([...sections.person, ...sections.study]);
  assert.equal(fields.nationality.value, presentation.countryLabel("KG"));
  assert.notEqual(fields.nationality.value, "KG");
  assert.equal(fields.target_country.value, "CN");
  assert.equal(fields.target_degree.value, "bachelor");
  assert.equal(fields.target_degree.required, true);
  assert.equal(fields.program_direction.value, "", "a direction code is not a program");
  assert.equal(fields.intake.value, "сентябрь 2027");
  const all = [...sections.person, ...sections.study];
  assert.deepEqual(contract.studentInfoChanges(all, (key) => fields[key].value), {});
  assert.deepEqual(contract.studentInfoChanges(all, (key) => (key === "intake" ? " Осень 2028 " : key === "nationality" ? " " : `${fields[key].value} `)),
    { nationality: null, intake: "Осень 2028" });
  assert.deepEqual(contract.studentInfoChanges(all, () => null), {}, "a field absent from the form is not cleared");
});

test("a value outside the list stays selectable, an old free-text date stays visible", () => {
  const sections = info.studentInfoSections(snapshot(), { ...route, targetCountry: "Germany-old", targetDegree: "Колледж / диплом" }, null, true);
  const fields = byKey(sections.study);
  for (const key of ["target_country", "target_degree"]) assert.ok(fields[key].options.some((option) => option.value === fields[key].value), key);
  assert.ok(fields.target_country.options.every((option) => option.label !== "Germany-old"), "an unknown code is not printed");
  const kind = (value) => byKey(info.studentInfoSections(snapshot({ date_of_birth: value }), route, null, true).person).date_of_birth.kind;
  assert.deepEqual([kind("2008-03-05"), kind(null), kind("весна 2008")], ["date", "date", "text"]);
});

test("the command parses strictly", () => {
  assert.deepEqual(contract.parseStudentInfoSave(save), save);
  for (const bad of [null, [], "x", { ...save, caseId: "1" }, { ...save, requestId: 5 }, { ...save, revision: -1 }, { ...save, revision: 1.5 },
    { ...save, changes: {} }, { ...save, changes: [] }, { ...save, changes: { revision: "9" } }, { ...save, changes: { nationality: 5 } },
    { ...save, changes: { nationality: "я".repeat(4097) } }]) {
    assert.equal(contract.parseStudentInfoSave(bad), null, JSON.stringify(bad)?.slice(0, 80));
  }
});

test("database refusals become plain words; the wrong field is named, an unknown error never reaches the screen", () => {
  const raised = [...sql.matchAll(/RAISE EXCEPTION '(student_info_[a-z_]+)' USING ERRCODE = '([A-Z0-9]{5})'/gu)];
  assert.ok(raised.length >= 5);
  for (const [, message, code] of raised) {
    assert.notEqual(contract.studentInfoErrorResult({ code, message, details: null }).status, "unavailable", message);
  }
  assert.deepEqual(contract.studentInfoErrorResult({ code: "22023", message: "student_info_value_invalid", details: "date_of_birth" }), { status: "invalid", field: "date_of_birth" });
  assert.deepEqual(contract.studentInfoErrorResult({ code: "22023", message: "student_info_value_invalid", details: "<b>" }), { status: "invalid" });
  assert.deepEqual(contract.studentInfoErrorResult({ code: "XX000", message: "relation platform.x" }), { status: "unavailable" });
});

function action({ response = { data: null, error: null }, preview = false, permitted = true } = {}) {
  const calls = [];
  const paths = [];
  const client = { schema: (schema) => ({ rpc: async (name, args) => { calls.push([schema, name, args]); if (response instanceof Error) throw response; return response; } }) };
  return { calls, paths, ...compile("src/lib/platform-student-info-actions.ts", {
    "next/cache": { revalidatePath: (path) => paths.push(path) },
    "./platform-access": { isStaffPreview: () => preview, staffHasPermission: (_actor, key) => permitted && key === "profile.manage" },
    "./platform-guards": { requirePlatformStaffActor: async () => ({}) },
    "./student-info-contract": contract, "./supabase/server": { createSupabaseServerClient: async () => client },
  }) };
}

test("the action saves once, refreshes the card and accepts only the answer to this request", async () => {
  const answer = { student_case_id: CASE, request_id: REQUEST, profile_revision: 5 };
  const saved = action({ response: { data: answer, error: null } });
  assert.deepEqual(await saved.saveStudentInfoAction(save), { status: "saved", revision: 5 });
  assert.deepEqual(saved.calls, [["platform", "save_student_info_v1", {
    p_student_case_id: CASE, p_request_id: REQUEST, p_expected_revision: 3, p_changes: save.changes }]]);
  assert.ok(saved.paths.includes("/profile") && saved.paths.includes("/portal"));
  for (const response of [{ data: { ...answer, request_id: CASE }, error: null }, { data: null, error: null }, new Error("network")]) {
    const other = action({ response });
    assert.deepEqual(await other.saveStudentInfoAction(save), { status: "unavailable" });
    assert.deepEqual(other.paths, []);
  }
});

test("a role preview, a staffer without the permission and a broken command never reach the database", async () => {
  for (const [options, input, status] of [[{ preview: true }, save, "forbidden"], [{ permitted: false }, save, "forbidden"], [{}, { ...save, changes: {} }, "invalid"]]) {
    const refused = action(options);
    assert.deepEqual(await refused.saveStudentInfoAction(input), { status });
    assert.deepEqual(refused.calls, []);
  }
});

test("the edit buttons follow the server's right to edit; the анкета keeps its own check", () => {
  const source = read("src/lib/v3/profile-source.ts");
  assert.match(source, /infoEdit: data\.profileFields && !isStaffPreview\(actor\) && \(data\.profileFields\.canReview \|\| data\.profileFields\.canInitialize\)/u);
  assert.match(source, /staffHasPermission\(actor, "case\.route\.manage"\)\)/u);
  assert.match(read("src/components/staff/profile/CaseWorkParts.tsx"), /personEditAllowed = !preview && !assignOnly && staffHasPermission\(actor, "profile\.manage"\)/u);
  assert.doesNotMatch(read("src/components/staff/profile/StudentProfileFields.tsx"), /StudentInfoEdit/u);
});
