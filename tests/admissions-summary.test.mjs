// Unified workflow S4: the route/playbook/message-template UI and the
// visa-case CRUD form are retired (tests/admissions-playbook.test.mjs is
// deleted along with them). This file keeps the assertions that target code
// S4 does NOT delete: the «Студенты» directory RPC-argument builder. The admissions-summary
// normalizer went with its last reader (the «Студенты» facets, 25.09).
import assert from "node:assert/strict";
import test from "node:test";
import { buildPlatformStudentCasePageRpcArguments, normalizePlatformStudentCaseQueueRow } from "../src/lib/platform-admissions.ts";

const ID = "33333333-3333-4333-8333-333333333333";

test("directory passes typed filters to server before paging, not browser post-filter", () => {
  assert.deepEqual(buildPlatformStudentCasePageRpcArguments({ pageSize: 25, direction: "MY", curatorMembershipId: ID, attention: "needs_curator" }), { p_limit: 26, p_direction: "MY", p_curator_membership_id: ID, p_attention: "needs_curator" });
  assert.equal(buildPlatformStudentCasePageRpcArguments({ direction: "unknown" }).p_direction, "unknown");
  for (const options of [{ direction: "else" }, { attention: "done" }, { curatorMembershipId: "arbitrary" }]) assert.throws(() => buildPlatformStudentCasePageRpcArguments(options));
  assert.equal(typeof normalizePlatformStudentCaseQueueRow, "function");
});
