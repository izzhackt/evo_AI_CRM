import assert from "node:assert/strict";
import test from "node:test";

import { v3InboxProfileHref } from "../src/lib/v3/inbox-profile-link.ts";

const preview = role => ({ systemRole: "admin", presentationRole: role === "admin" ? null : role, permissionKeys: [] });

const LEAD_ID = "10000000-0000-4000-8000-000000000001";
const CASE_ID = "20000000-0000-4000-8000-000000000002";

test("Inbox profile links follow the exact presented role surface", () => {
  const context = { leadId: LEAD_ID, studentCaseId: CASE_ID };

  assert.equal(v3InboxProfileHref(preview("admin"), context), `/profile?id=${LEAD_ID}`);
  assert.equal(v3InboxProfileHref(preview("sales"), context), `/profile?id=${LEAD_ID}`);
  assert.equal(
    v3InboxProfileHref(preview("admissions"), context),
    `/profile?case=${CASE_ID}`,
  );
});

test("a staff member goes by their own work: sales to the lead card, a curator to the student's case, never to the lead", () => {
  const staff = (...permissionKeys) => ({ systemRole: "staff", presentationRole: null, assignments: [], permissionKeys });
  const curator = staff("lead.read", "case.read.full", "profile.read.full", "communication.read.full");
  assert.equal(v3InboxProfileHref(staff("lead.read", "lead.sales.workflow.manage"), { leadId: LEAD_ID, studentCaseId: CASE_ID }), `/profile?id=${LEAD_ID}`);
  assert.equal(v3InboxProfileHref(curator, { leadId: LEAD_ID, studentCaseId: CASE_ID }), `/profile?case=${CASE_ID}`);
  assert.equal(v3InboxProfileHref(curator, { leadId: LEAD_ID, studentCaseId: null }), null);
});

test("Inbox profile links fail closed when the role identity is unavailable", () => {
  assert.equal(
    v3InboxProfileHref(preview("sales"), { leadId: null, studentCaseId: CASE_ID }),
    null,
  );
  assert.equal(
    v3InboxProfileHref(preview("admissions"), { leadId: LEAD_ID, studentCaseId: null }),
    null,
  );
});
