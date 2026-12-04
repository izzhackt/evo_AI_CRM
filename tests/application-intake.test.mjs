import assert from "node:assert/strict";
import test from "node:test";

import {
  parsePlatformApplicationIntakeLabelInput,
  parsePlatformApplicationIntakeReceipt,
  parseStaffApplicationIntakes,
} from "../src/lib/platform-application-contract.ts";

const ORG = "11111111-1111-4111-8111-111111111111";
const APP = "22222222-2222-4222-8222-222222222222";
const CASE = "33333333-3333-4333-8333-333333333333";
const REQ = "44444444-4444-4444-8444-444444444444";

test("the «Набор» input is trimmed, empty clears it, long or control text is rejected", () => {
  assert.equal(parsePlatformApplicationIntakeLabelInput("  сентябрь 2027 "), "сентябрь 2027");
  assert.equal(parsePlatformApplicationIntakeLabelInput(""), null);
  assert.equal(parsePlatformApplicationIntakeLabelInput("   "), null);
  assert.equal(parsePlatformApplicationIntakeLabelInput("а".repeat(120)), "а".repeat(120));
  assert.equal(parsePlatformApplicationIntakeLabelInput("а".repeat(121)), undefined);
  assert.equal(parsePlatformApplicationIntakeLabelInput("осень\u0000"), undefined);
  assert.equal(parsePlatformApplicationIntakeLabelInput("a\nb"), undefined);
  assert.equal(parsePlatformApplicationIntakeLabelInput(null), undefined);
});

const expected = {
  organizationId: ORG,
  universityApplicationId: APP,
  intakeLabel: "сентябрь 2027",
  universityDeadlineOn: "2027-03-01",
  requestId: REQ,
  expectedVersion: "3",
};
const receipt = (over = {}) => ({
  organization_id: ORG,
  university_application_id: APP,
  intake_label: "сентябрь 2027",
  university_deadline_on: "2027-03-01",
  expected_version: "3",
  request_id: REQ,
  actor_membership_id: "55555555-5555-4555-8555-555555555555",
  student_case_id: CASE,
  version: "4",
  changed_at: "2026-12-04T10:00:00+00:00",
  ...over,
});

test("the intake receipt must echo exactly what was sent and bump the version by one", () => {
  assert.deepEqual({ ...parsePlatformApplicationIntakeReceipt(receipt(), expected) }, { studentCaseId: CASE, version: "4" });
  assert.deepEqual(
    { ...parsePlatformApplicationIntakeReceipt(
      receipt({ intake_label: null, university_deadline_on: null }),
      { ...expected, intakeLabel: null, universityDeadlineOn: null },
    ) },
    { studentCaseId: CASE, version: "4" },
  );
  for (const bad of [
    receipt({ intake_label: "осень 2027" }),
    receipt({ intake_label: null }),
    receipt({ university_deadline_on: "2027-03-02" }),
    receipt({ request_id: "66666666-6666-4666-8666-666666666666" }),
    receipt({ expected_version: "2" }),
    receipt({ version: "5" }),
    receipt({ student_case_id: "nope" }),
    receipt({ changed_at: "yesterday" }),
    null,
    [],
  ]) {
    assert.equal(parsePlatformApplicationIntakeReceipt(bad, expected), undefined);
  }
  assert.equal(parsePlatformApplicationIntakeReceipt(receipt(), { ...expected, intakeLabel: "x".repeat(121) }), undefined);
});

test("the intake read is tolerant of extra keys and rejects malformed rows", () => {
  const other = "77777777-7777-4777-8777-777777777777";
  const read = parseStaffApplicationIntakes([
    { applicationId: APP, intakeLabel: "сентябрь 2027", future: 1 },
    { applicationId: other, intakeLabel: null },
  ]);
  assert.deepEqual({ ...read }, { [APP]: "сентябрь 2027", [other]: null });
  assert.deepEqual({ ...parseStaffApplicationIntakes([]) }, {});
  assert.equal(parseStaffApplicationIntakes(null), null);
  assert.equal(parseStaffApplicationIntakes({ applicationId: APP }), null);
  assert.equal(parseStaffApplicationIntakes([{ applicationId: "x", intakeLabel: null }]), null);
  assert.equal(parseStaffApplicationIntakes([{ applicationId: APP, intakeLabel: 5 }]), null);
  assert.equal(parseStaffApplicationIntakes([{ applicationId: APP }]), null);
});
