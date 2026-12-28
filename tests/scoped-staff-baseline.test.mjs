import assert from "node:assert/strict";
import test from "node:test";
import { staffCanAccessRoute, staffHomeRoute } from "../src/lib/platform-access.ts";
import { STAFF_BASELINE_HOME } from "./e2e/staff-baseline.ts";

// Relevant published baseline permissions preserved by155, not a complete grant list. Sales work the leads (bundle v13);
// Admissions read the lead of their student and nothing else of sales.
// These unit inputs exercise actual navigation code, not database scope proof.
const baselinePermissions = {
  sales: ["lead.read", "case.read.full", "profile.read.full", "finance.read.summary",
    "communication.read.full", "lead.sales.workflow.manage", "task.create"],
  admissions: ["lead.read", "case.read.full", "profile.read.full", "finance.read.summary",
    "communication.read.full", "task.manage"],
};

for (const scenario of ["sales", "admissions"]) {
  test(`${scenario} browser baseline agrees with its permission-based home`, () => {
    const actor = { systemRole: "staff", presentationRole: null, permissionKeys: baselinePermissions[scenario] };
    assert.equal(staffHomeRoute(actor), STAFF_BASELINE_HOME[scenario]);
    assert.equal(staffCanAccessRoute(actor, "/calendar"), true);
    assert.equal(staffCanAccessRoute(actor, "/pipeline"), scenario === "sales");
    assert.equal(staffCanAccessRoute(actor, "/settings"), false);
  });
}

test("fixed-role Admin preview remains distinct from the dynamic staff fixture", () => {
  const admin = { systemRole: "admin", presentationRole: "sales", permissionKeys: [] };
  assert.equal(staffCanAccessRoute(admin, "/calendar"), false);
  assert.equal(staffHomeRoute(admin), "/main");
  const admissionsPreview = { ...admin, presentationRole: "admissions" };
  assert.equal(staffCanAccessRoute(admissionsPreview, "/main"), true);
  assert.equal(staffCanAccessRoute(admissionsPreview, "/pipeline"), false);
  assert.equal(staffHomeRoute(admissionsPreview), "/main");
});
