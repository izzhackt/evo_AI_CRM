import assert from "node:assert/strict";
import test from "node:test";

import {
  catalogPreparationFailure,
  catalogProgramRpcArgs,
  parseCatalogProgramIntent,
  parseCatalogProgramPreparations,
  parseCatalogProgramReceipt,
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
  assert.deepEqual(parseCatalogProgramIntent(intent), intent);
  assert.equal(parseCatalogProgramIntent({ ...intent, intakeId: id(841) }), null, "no intake in a programme intent");
  assert.equal(parseCatalogProgramIntent({ ...intent, programId: "Bad Id" }), null);
  assert.equal(parseCatalogProgramIntent({ ...intent, publicationVersion: 0 }), null);
  assert.equal(parseCatalogProgramIntent({ ...intent, requestId: "not-a-uuid" }), null);
});

test("the RPC arguments carry no intake", () => {
  assert.deepEqual(catalogProgramRpcArgs(intent), {
    p_student_case_id: id(501), p_catalog_institution_id: id(801), p_program_id: "cs", p_publication_version: 1, p_request_id: id(901),
  });
});

test("a receipt must answer the same case, university and programme; extra keys are ignored", () => {
  const receipt = { ...binding(), requestId: id(901) };
  assert.deepEqual(parseCatalogProgramReceipt(receipt, intent), receipt);
  assert.deepEqual(parseCatalogProgramReceipt({ ...receipt, futureKey: true }, intent), receipt);
  // A new request for a programme chosen earlier may return the original publication version.
  assert.ok(parseCatalogProgramReceipt({ ...receipt, publicationVersion: 3 }, intent));
  assert.equal(parseCatalogProgramReceipt({ ...receipt, programId: "law" }, intent), null);
  assert.equal(parseCatalogProgramReceipt({ ...receipt, requestId: id(902) }, intent), null);
  assert.equal(parseCatalogProgramReceipt({ ...receipt, applicationDegree: "phd" }, intent), null);
  const withoutTime = { ...receipt };
  delete withoutTime.selectedAt;
  assert.equal(parseCatalogProgramReceipt(withoutTime, intent), null);
});

test("the v2 list reads every programme choice and fails as a whole on a bad row", () => {
  const law = row({ applicationId: id(702), programId: "law", catalogLevel: "doctorate", applicationDegree: "phd" });
  const parsed = parseCatalogProgramPreparations([row(), law], id(501));
  assert.equal(parsed.length, 2);
  assert.equal(parsed[1].applicationDegree, "phd");
  assert.equal(parsed[0].content.name, "Synthetic University");
  assert.deepEqual(parseCatalogProgramPreparations([], id(501)), []);
  // An old intake choice in v2 carries no intake keys; if a later server adds keys, they are ignored.
  assert.equal(parseCatalogProgramPreparations([row({ futureKey: 1 })], id(501)).length, 1);
  assert.equal(parseCatalogProgramPreparations([row(), row()], id(501)), null, "duplicate application");
  assert.equal(parseCatalogProgramPreparations([row({ studentCaseId: id(502) })], id(501)), null, "another case");
  assert.equal(parseCatalogProgramPreparations([row({ programId: "math" })], id(501)), null, "programme not in the snapshot");
  assert.equal(parseCatalogProgramPreparations([row({ catalogLevel: "master", applicationDegree: "master" })], id(501)), null);
  assert.equal(parseCatalogProgramPreparations([row({ applicationStatus: "unknown" })], id(501)), null);
  assert.equal(parseCatalogProgramPreparations({}, id(501)), null);
});

test("the application «Набор» and deadline are optional, read tolerantly and checked when present", () => {
  assert.deepEqual(
    parseCatalogProgramPreparations([row()], id(501)).map(({ intakeLabel, universityDeadlineOn }) => ({ intakeLabel, universityDeadlineOn })),
    [{ intakeLabel: null, universityDeadlineOn: null }], "absent keys read as not filled");
  const filled = parseCatalogProgramPreparations([row({ intakeLabel: "сентябрь 2027", universityDeadlineOn: "2027-05-31" })], id(501))[0];
  assert.equal(filled.intakeLabel, "сентябрь 2027");
  assert.equal(filled.universityDeadlineOn, "2027-05-31");
  assert.equal(parseCatalogProgramPreparations([row({ intakeLabel: "" })], id(501)), null);
  assert.equal(parseCatalogProgramPreparations([row({ intakeLabel: "x".repeat(121) })], id(501)), null);
  assert.equal(parseCatalogProgramPreparations([row({ universityDeadlineOn: "31.05.2027" })], id(501)), null);
});

test("refusals of the programme command map to the same closed list", () => {
  for (const reason of ["case_ineligible", "stale_publication", "program_unavailable", "unsupported_country"]) {
    assert.equal(catalogPreparationFailure({ code: "PT409", message: `catalog_preparation_${reason}` }), reason);
  }
  assert.equal(catalogPreparationFailure({ code: "22023", message: "catalog_preparation_request_conflict" }), "request_conflict");
  assert.equal(catalogPreparationFailure({ code: "42501", message: "catalog_preparation_unavailable" }), "forbidden");
  assert.equal(catalogPreparationFailure({ code: "XX000", message: "boom" }), "unavailable");
});
