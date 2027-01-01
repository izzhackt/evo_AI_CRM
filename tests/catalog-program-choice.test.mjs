import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";

import {
  CATALOG_PREPARATION_COUNTRIES,
  catalogPreparationFailure,
  catalogPreparationRpcArgs,
  parseCatalogPreparationIntent,
  parseCatalogPreparations,
  parseCatalogPreparationReceipt,
} from "../src/lib/portal/catalog-preparations.ts";

// Выбор «вуз + программа» без набора (миграция 392). Синтетические данные; база, Auth и экран не участвуют.
const id = (n) => `39200000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const intent = { studentCaseId: id(501), institutionId: id(801), programId: "cs", publicationVersion: 1, requestId: id(901) };
const content = {
  name: "Synthetic University", country: "MY", city: null, overview: "Synthetic overview",
  websiteUrl: "https://university.example.edu", sourceUrl: "https://university.example.edu/admissions",
  verifiedOn: "2026-12-04", notes: "", photoKey: null,
  programs: [
    { id: "cs", title: "Computer science", level: "bachelor", duration: null, language: null, summary: "Programme",
      sourceUrl: "https://university.example.edu/cs", intakes: [] },
    { id: "law", title: "Law", level: "doctorate", duration: null, language: null, summary: "Programme",
      sourceUrl: "https://university.example.edu/law", intakes: [] },
  ],
};
const binding = (over = {}) => ({
  applicationId: id(701), studentCaseId: id(501), institutionId: id(801), programId: "cs", publicationId: id(811),
  publicationVersion: 1, catalogLevel: "bachelor", applicationDegree: "bachelor", selectedAt: "2026-12-04T10:00:00.123456+00:00",
  ...over,
});
const row = (over = {}) => ({ ...binding(), applicationStatus: "preparation", applicationVersion: "1", content, ...over });

test("an intent is strict: exactly the five keys, valid ids and version", () => {
  assert.deepEqual(parseCatalogPreparationIntent(intent), intent);
  assert.equal(parseCatalogPreparationIntent({ ...intent, intakeId: id(841) }), null, "no intake in a programme intent");
  assert.equal(parseCatalogPreparationIntent({ ...intent, programId: "Bad Id" }), null);
  assert.equal(parseCatalogPreparationIntent({ ...intent, publicationVersion: 0 }), null);
  assert.equal(parseCatalogPreparationIntent({ ...intent, requestId: "not-a-uuid" }), null);
});

test("the RPC arguments carry no intake", () => {
  assert.deepEqual(catalogPreparationRpcArgs(intent), {
    p_student_case_id: id(501), p_catalog_institution_id: id(801), p_program_id: "cs", p_publication_version: 1, p_request_id: id(901),
  });
});

test("a receipt must answer the same case, university and programme; extra keys are ignored", () => {
  const receipt = { ...binding(), requestId: id(901) };
  assert.deepEqual(parseCatalogPreparationReceipt(receipt, intent), receipt);
  assert.deepEqual(parseCatalogPreparationReceipt({ ...receipt, futureKey: true }, intent), receipt);
  // A new request for a programme chosen earlier may return the original publication version.
  assert.ok(parseCatalogPreparationReceipt({ ...receipt, publicationVersion: 3 }, intent));
  assert.equal(parseCatalogPreparationReceipt({ ...receipt, programId: "law" }, intent), null);
  assert.equal(parseCatalogPreparationReceipt({ ...receipt, requestId: id(902) }, intent), null);
  assert.equal(parseCatalogPreparationReceipt({ ...receipt, applicationDegree: "phd" }, intent), null);
  const withoutTime = { ...receipt };
  delete withoutTime.selectedAt;
  assert.equal(parseCatalogPreparationReceipt(withoutTime, intent), null);
});

test("the v2 list reads every programme choice and fails as a whole on a bad row", () => {
  const law = row({ applicationId: id(702), programId: "law", catalogLevel: "doctorate", applicationDegree: "phd" });
  const parsed = parseCatalogPreparations([row(), law], id(501));
  assert.equal(parsed.length, 2);
  assert.equal(parsed[1].applicationDegree, "phd");
  assert.equal(parsed[0].content.name, "Synthetic University");
  assert.deepEqual(parseCatalogPreparations([], id(501)), []);
  // An old intake choice in v2 carries no intake keys; if a later server adds keys, they are ignored.
  assert.equal(parseCatalogPreparations([row({ futureKey: 1 })], id(501)).length, 1);
  assert.equal(parseCatalogPreparations([row(), row()], id(501)), null, "duplicate application");
  assert.equal(parseCatalogPreparations([row({ studentCaseId: id(502) })], id(501)), null, "another case");
  assert.equal(parseCatalogPreparations([row({ programId: "math" })], id(501)), null, "programme not in the snapshot");
  assert.equal(parseCatalogPreparations([row({ catalogLevel: "master", applicationDegree: "master" })], id(501)), null);
  assert.equal(parseCatalogPreparations([row({ applicationStatus: "unknown" })], id(501)), null);
  assert.equal(parseCatalogPreparations({}, id(501)), null);
});

test("the application «Набор» and deadline are optional, read tolerantly and checked when present", () => {
  assert.deepEqual(
    parseCatalogPreparations([row()], id(501)).map(({ intakeLabel, universityDeadlineOn }) => ({ intakeLabel, universityDeadlineOn })),
    [{ intakeLabel: null, universityDeadlineOn: null }], "absent keys read as not filled");
  const filled = parseCatalogPreparations([row({ intakeLabel: "сентябрь 2027", universityDeadlineOn: "2027-05-31" })], id(501))[0];
  assert.equal(filled.intakeLabel, "сентябрь 2027");
  assert.equal(filled.universityDeadlineOn, "2027-05-31");
  assert.equal(parseCatalogPreparations([row({ intakeLabel: "" })], id(501)), null);
  assert.equal(parseCatalogPreparations([row({ intakeLabel: "x".repeat(121) })], id(501)), null);
  assert.equal(parseCatalogPreparations([row({ universityDeadlineOn: "31.05.2027" })], id(501)), null);
});

test("refusals of the programme command map to the same closed list", () => {
  for (const reason of ["case_ineligible", "stale_publication", "program_unavailable", "unsupported_country"]) {
    assert.equal(catalogPreparationFailure({ code: "PT409", message: `catalog_preparation_${reason}` }), reason);
  }
  assert.equal(catalogPreparationFailure({ code: "22023", message: "catalog_preparation_request_conflict" }), "request_conflict");
  assert.equal(catalogPreparationFailure({ code: "42501", message: "catalog_preparation_unavailable" }), "forbidden");
  assert.equal(catalogPreparationFailure({ code: "XX000", message: "boom" }), "unavailable");
});

test("the screen offers a preparation only for the countries the database command accepts", () => {
  const folder = new URL("../supabase/migrations/", import.meta.url);
  const defining = readdirSync(folder).filter((name) => name.endsWith(".sql")
    && readFileSync(new URL(name, folder), "utf8").includes("platform_private.select_catalog_program("));
  // Функцию задаёт только 392. Появилась миграция с её именем — сверьте CATALOG_PREPARATION_COUNTRIES с новым списком.
  assert.deepEqual(defining, ["392_platform_catalog_program_selection.sql"]);
  const list = readFileSync(new URL(defining[0], folder), "utf8")
    .match(/NOT IN \(([^)]*)\)\s+THEN RAISE EXCEPTION 'catalog_preparation_unsupported_country'/u)?.[1];
  assert.deepEqual(list?.split(",").map((item) => item.trim().replaceAll("'", "")), [...CATALOG_PREPARATION_COUNTRIES]);
});
