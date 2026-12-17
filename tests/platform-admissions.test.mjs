import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import * as platformAccess from "../src/lib/platform-access.ts";
import { parseUniversityFilters } from "../src/lib/platform-university-catalog.ts";

import { createClient } from "@supabase/supabase-js";

import {
  buildPlatformStudentCasePageRpcArguments,
  compactPlatformAdmissionsGetRpcArguments,
  PlatformAdmissionsRepositoryError,
  getPlatformOpWorkflowContract,
  listPlatformApplications,
  listPlatformStudentCaseLeadLinks,
  listPlatformStudentCases,
  normalizePlatformApplicationQueueRow,
  normalizePlatformOpWorkflowContract,
  normalizePlatformStudentCaseSnapshot,
  normalizePlatformStudentCaseQueueRow,
  normalizePlatformStudentCaseLeadLink,
  parsePlatformAdmissionsCursor,
  parsePlatformAdmissionsUuid,
  summarizePlatformStudentCaseApplicationPreview,
} from "../src/lib/platform-admissions.ts";
import {
  isPlatformApplicationCalendarDate,
  isPlatformApplicationDegreeValue,
  parsePlatformApplicationCountryDetailsInput,
  parsePlatformApplicationCountryInput,
  parsePlatformApplicationDegreeDetailsInput,
  parsePlatformApplicationDegreeInput,
  parsePlatformApplicationDetailsReceipt,
  parsePlatformApplicationDeadlineInput,
  parsePlatformApplicationPrimaryCheckbox,
  parsePlatformApplicationSwitchMetadata,
  platformApplicationCountryEditOptions,
  platformApplicationDegreeEditOptions,
} from "../src/lib/platform-application-contract.ts";
import { isConnectedPlatformPage } from "../src/lib/platform-route-contract.ts";

const ORGANIZATION_ID = "11111111-1111-4111-8111-111111111111";
const CASE_ID = "22222222-2222-4222-8222-222222222222";
const APPLICATION_ID = "33333333-3333-4333-8333-333333333333";
const DEMOTED_APPLICATION_ID = "33333333-3333-4333-8333-555555555555";
const LEAD_ID = "33333333-3333-4333-8333-444444444444";
const VERSION_ID = "44444444-4444-4444-8444-444444444444";
const CONTRACT_ID = "55555555-5555-4555-8555-555555555555";
const HANDOFF_ID = "66666666-6666-4666-8666-666666666666";
// OTH-4: application.created_by_membership_id, distinct from actor().membershipId.
const CREATED_BY_MEMBERSHIP_ID = "99999999-9999-4999-8999-000000000001";
const AT = "2026-08-01T05:00:00+00:00";

function loadUniversitySearch({ authorize, read }) {
  const actionExports = {};
  const compiled = ts.transpileModule(readFileSync(
    new URL("../src/lib/platform-admissions-actions.ts", import.meta.url), "utf8",
  ), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  new Function("exports", "require", compiled.outputText)(actionExports, (id) => {
    if (id === "./platform-access.ts") return platformAccess;
    if (id === "./platform-guards") return { requirePlatformStaffActor: authorize };
    if (id === "./platform-university-catalog") return { parseUniversityFilters };
    if (id === "./v3/university-source") return { readStaffUniversities: read };
    return {};
  });
  return actionExports.searchApplicationUniversitiesAction;
}

test("application catalogue search checks fresh staff authority and projects only selector fields", async () => {
  let actor = { systemRole: "staff", presentationRole: null, organizationId: ORGANIZATION_ID,
    permissionKeys: ["application.manage", "catalog.read"] };
  let authorizations = 0;
  const reads = [];
  const search = loadUniversitySearch({
    authorize: async () => { authorizations += 1; return actor; },
    read: async (...args) => {
      reads.push(args);
      return { items: [{ id: APPLICATION_ID, version: 8, content: {
        name: "Catalogue university", country: "MY", programs: ["not returned"], photoKey: "not returned",
      } }], nextOffset: 30 };
    },
  });
  assert.deepEqual(await search({ query: "Catalogue", offset: 0 }), {
    status: "ready", items: [{ id: APPLICATION_ID, name: "Catalogue university", country: "MY" }], nextOffset: 30,
  });
  assert.deepEqual(reads[0], [actor, { query: "Catalogue", country: "", level: "", offset: 0 }]);
  await search({ query: "Catalogue", offset: 30 });
  assert.equal(reads[1][1].offset, 30);
  for (const forbidden of [
    { ...actor, permissionKeys: ["application.manage"] },
    { ...actor, permissionKeys: ["catalog.read"] },
    { ...actor, systemRole: "admin", presentationRole: "op" },
  ]) {
    actor = forbidden;
    assert.deepEqual(await search({ query: "Catalogue", offset: 0 }), {
      status: "forbidden", items: [], nextOffset: null,
    });
  }
  assert.equal(authorizations, 5);
  assert.equal(reads.length, 2);
});

test("application catalogue search rejects unbounded or malformed input before read and hides failures", async () => {
  let reads = 0;
  const search = loadUniversitySearch({
    authorize: async () => ({ systemRole: "admin", presentationRole: null, permissionKeys: [] }),
    read: async () => { reads += 1; throw new Error("private backend details"); },
  });
  for (const input of [null, [], "query", {}, { query: "x", offset: 0, organizationId: ORGANIZATION_ID },
    { query: ["x"], offset: 0 }, { query: "x".repeat(101), offset: 0 }, { query: "x\n", offset: 0 },
    ...[-1, 0.5, 50_001, NaN, Infinity, "0"].map((offset) => ({ query: "x", offset }))]) {
    assert.deepEqual(await search(input), { status: "invalid", items: [], nextOffset: null });
  }
  assert.equal(reads, 0);
  for (const input of [{ query: "", offset: 0 }, { query: "x".repeat(100), offset: 50_000 }]) {
    assert.deepEqual(await search(input), { status: "unavailable", items: [], nextOffset: null });
  }
  assert.equal(reads, 2);
});

test("V3 Admissions forms own versioned retry state without legacy query envelopes", () => {
  const actionsSource = readFileSync(
    new URL("../src/lib/platform-admissions-actions.ts", import.meta.url),
    "utf8",
  );
  const v3ApplicationActions = actionsSource.slice(
    actionsSource.indexOf("export async function createPlatformUniversityApplicationAction"),
  );
  assert.match(v3ApplicationActions, /exactApplicationFields\(form, CREATE_APPLICATION_FIELDS\)/);
  assert.match(
    v3ApplicationActions,
    /exactApplicationFields\(form, UPDATE_APPLICATION_DETAILS_FIELDS\)/,
  );
  assert.match(v3ApplicationActions, /exactActionStringFields\(form, CHANGE_APPLICATION_FIELDS\)/);
  assert.match(v3ApplicationActions, /update_university_application_details/);
  assert.match(
    v3ApplicationActions,
    /"update_university_application_details",[\s\S]*?p_university_application_id: applicationId/,
  );
  assert.match(v3ApplicationActions, /p_is_primary: isPrimary/);
  assert.match(v3ApplicationActions, /p_university_deadline_on: universityDeadlineOn/);
  assert.equal(v3ApplicationActions.match(/p_is_primary: isPrimary/g)?.length, 3);
  // 3 details/create calls + the counselor «Набор и срок подачи» command (392).
  assert.equal(
    v3ApplicationActions.match(/p_university_deadline_on: universityDeadlineOn/g)?.length,
    4,
  );
  assert.match(v3ApplicationActions, /"update_university_application_intake_v1"/);
  assert.match(v3ApplicationActions, /data\.is_primary !== isPrimary/);
  assert.match(v3ApplicationActions, /data\.university_deadline_on !== universityDeadlineOn/);
  assert.match(
    v3ApplicationActions,
    /parsePlatformApplicationPrimaryCheckbox\(\s*rawApplicationField\(fields, "is_primary"\)/,
  );
  assert.match(
    v3ApplicationActions,
    /parsePlatformApplicationDeadlineInput\(\s*rawApplicationField\(fields, "university_deadline_on"\)/,
  );
  assert.match(v3ApplicationActions, /validApplicationSwitchMetadata/);
  assert.match(v3ApplicationActions, /validApplicationChangedAt/);
  assert.match(actionsSource, /normalized\.append\(checkboxKey, ""\)/);
  assert.doesNotMatch(v3ApplicationActions, /demoted_applications/);
  const detailsAction = v3ApplicationActions.slice(
    v3ApplicationActions.indexOf(
      "export async function updatePlatformUniversityApplicationDetailsAction",
    ),
    v3ApplicationActions.indexOf(
      "export async function changePlatformUniversityApplicationAction",
    ),
  );
  const detailsFields = actionsSource.slice(
    actionsSource.indexOf("const UPDATE_APPLICATION_DETAILS_FIELDS"),
    actionsSource.indexOf("const CHANGE_APPLICATION_FIELDS"),
  );
  assert.doesNotMatch(detailsFields, /"student_case_id"/);
  assert.match(detailsAction, /p_university_application_id: applicationId/);
  assert.doesNotMatch(detailsAction, /p_application_id: applicationId/);
  assert.doesNotMatch(detailsAction, /applicationField\(fields, "student_case_id"\)/);
  assert.match(detailsAction, /getPlatformApplication\(actor, applicationId\)/);
  assert.match(
    detailsAction,
    /parsePlatformApplicationCountryDetailsInput\(\s*submittedCountry,\s*currentApplication\.country/u,
  );
  assert.match(
    detailsAction,
    /parsePlatformApplicationDegreeDetailsInput\(\s*submittedDegree,\s*currentApplication\.degree/u,
  );
  assert.match(
    detailsAction,
    /const submittedCountry = rawApplicationField\(fields, "country"\)/u,
  );
  assert.match(
    detailsAction,
    /const submittedDegree = rawApplicationField\(fields, "degree"\)/u,
  );
  assert.match(detailsAction, /revalidateApplication\(receipt\.studentCaseId\)/);
  const statusOnlyAction = v3ApplicationActions.slice(
    v3ApplicationActions.indexOf("export async function changePlatformUniversityApplicationAction"),
  );
  assert.doesNotMatch(statusOnlyAction, /p_is_primary|p_university_deadline_on/);
  assert.match(v3ApplicationActions, /applicationFailureState\(/);
  assert.match(actionsSource, /status === "stale" \|\| status === "request_conflict"/);
  assert.doesNotMatch(v3ApplicationActions, /redirect\(|retry_request_id|URLSearchParams/);

});

test("Student 360 application summary preserves the partial-page signal and lower bound", () => {
  const summary = summarizePlatformStudentCaseApplicationPreview(
    [
      { status: "preparation" },
      { status: "offer" },
      { status: "rejected" },
      { status: "withdrawn" },
      { status: "closed" },
    ],
    true,
    CASE_ID,
  );

  assert.deepEqual(summary, {
    activeApplications: 2,
    preview: {
      visibleCount: 5,
      hasMore: true,
      fullListHref: `/profile?case=${CASE_ID}`,
    },
  });
  assert.throws(
    () =>
      summarizePlatformStudentCaseApplicationPreview(
        [{ status: "offer" }],
        false,
        "not-a-case-id",
      ),
    PlatformAdmissionsRepositoryError,
  );
});

test("accepts only complete deterministic admissions cursors", () => {
  assert.deepEqual(parsePlatformAdmissionsCursor(AT, CASE_ID), {
    sortAt: AT,
    id: CASE_ID,
  });
  assert.equal(parsePlatformAdmissionsCursor(undefined, CASE_ID), null);
  assert.equal(parsePlatformAdmissionsCursor(AT, "not-a-uuid"), null);
});

test("builds mutually exclusive text and exact-id Student Case RPC filters", () => {
  assert.deepEqual(
    buildPlatformStudentCasePageRpcArguments({
      pageSize: 25,
      query: "  Malaysia  ",
    }),
    { p_limit: 26, p_query: "Malaysia" },
  );
  assert.deepEqual(
    buildPlatformStudentCasePageRpcArguments({
      pageSize: 25,
      studentCaseId: CASE_ID.toUpperCase(),
    }),
    { p_limit: 26, p_student_case_id: CASE_ID },
  );
  assert.throws(
    () =>
      buildPlatformStudentCasePageRpcArguments({
        query: "Malaysia",
        studentCaseId: CASE_ID,
      }),
    PlatformAdmissionsRepositoryError,
  );
  assert.throws(
    () => buildPlatformStudentCasePageRpcArguments({ studentCaseId: "wrong" }),
    PlatformAdmissionsRepositoryError,
  );
  assert.throws(
    () =>
      buildPlatformStudentCasePageRpcArguments({
        cursor: { sortAt: AT, id: CASE_ID },
        studentCaseId: CASE_ID,
      }),
    PlatformAdmissionsRepositoryError,
  );
});

test("S3: needs_curator joins the attention filter allow-list", () => {
  assert.deepEqual(
    buildPlatformStudentCasePageRpcArguments({ pageSize: 25, attention: "needs_curator" }),
    { p_limit: 26, p_attention: "needs_curator" },
  );
  assert.throws(
    () => buildPlatformStudentCasePageRpcArguments({ attention: "not_a_flag" }),
    PlatformAdmissionsRepositoryError,
  );
});

test("GET pagination RPCs do not serialize absent filters as literal null", async () => {
  const requests = [];
  const client = createClient(
    "https://example.supabase.co",
    "test-publishable-key",
    {
      auth: {
        autoRefreshToken: false,
        detectSessionInUrl: false,
        persistSession: false,
      },
      global: {
        fetch: async (input) => {
          const url =
            typeof input === "string"
              ? input
              : input instanceof URL
                ? input.toString()
                : input.url;
          requests.push(new URL(url));
          return new Response("[]", {
            headers: { "content-type": "application/json" },
            status: 200,
          });
        },
      },
    },
  );

  await client.schema("platform").rpc(
    "staff_student_case_page",
    compactPlatformAdmissionsGetRpcArguments({
      p_limit: 51,
      p_before_sort_at: null,
      p_before_student_case_id: null,
      p_state: null,
      p_query: null,
      p_student_case_id: null,
    }),
    { get: true },
  );

  await client.schema("platform").rpc(
    "staff_application_page",
    compactPlatformAdmissionsGetRpcArguments({
      p_limit: 51,
      p_before_updated_at: null,
      p_before_application_id: null,
      p_status: null,
      p_student_case_id: null,
      p_application_id: null,
    }),
    { get: true },
  );

  assert.equal(requests.length, 2);
  assert.equal(requests[0].searchParams.get("p_limit"), "51");
  assert.equal(requests[1].searchParams.get("p_limit"), "51");
  for (const request of requests) {
    assert.deepEqual([...request.searchParams.entries()], [["p_limit", "51"]]);
  }
});

function actor(platformRole) {
  return {
    authUserId: "77777777-7777-4777-8777-777777777777",
    profileId: "88888888-8888-4888-8888-888888888888",
    membershipId: "99999999-9999-4999-8999-999999999999",
    organizationId: ORGANIZATION_ID,
    displayName: "Focused test actor",
    platformRole,
    platformAccessVersion: 1,
    role: platformRole === "student" ? "client" : platformRole,
  };
}

function caseRow(overrides = {}) {
  return {
    organization_id: ORGANIZATION_ID,
    student_case_id: CASE_ID,
    student_display_name: "Test Student",
    target_country: "Malaysia",
    target_degree: "Bachelor",
    program_direction: "Computer Science",
    intake: "2027",
    language_assumption: "en",
    funding_assumption: null,
    route_approval_status: "approved",
    operational_stage: "applications",
    state: "active",
    created_at: AT,
    updated_at: AT,
    handoff_at: AT,
    next_action: "Prepare application",
    responsible_sales_display_name: "Sales User",
    current_curator_display_name: "Curator User",
    applied_ozo_workflow_contract_version_id: VERSION_ID,
    overdue_task_count: 0,
    overdue_obligation_count: "1",
    rejected_document_count: 0,
    ...overrides,
  };
}

function applicationRow(overrides = {}) {
  return {
    organization_id: ORGANIZATION_ID,
    university_application_id: APPLICATION_ID,
    version: "1",
    student_case_id: CASE_ID,
    student_display_name: "Test Student",
    target_country: "Malaysia",
    target_degree: "Bachelor",
    program_direction: "Computer Science",
    intake: "2027",
    institution_name: "Example University",
    program_name: "Computer Science",
    is_primary: true,
    university_deadline_on: "2027-02-15",
    country: "MY",
    degree: "bachelor",
    status: "submitted",
    latest_evidence_reference: "evidence:submission-1",
    created_at: AT,
    updated_at: AT,
    responsible_sales_display_name: "Sales User",
    current_curator_display_name: "Curator User",
    document_count: 2,
    open_document_count: 1,
    task_count: 3,
    open_task_count: 1,
    payment_obligation_count: 1,
    outstanding_payment_obligation_count: 0,
    // OTH-4: staff_application_page_v2/staff_application_snapshot_v2 add
    // these two columns over the retired staff_application_page/snapshot
    // fixture shape -- deliberate pin update for this slice.
    created_by_membership_id: CREATED_BY_MEMBERSHIP_ID,
    created_by_display_name: "Creator User",
    ...overrides,
  };
}

test("Platform route contract admits only the retained V3 product pages", () => {
  for (const path of [
    "/main",
    "/pipeline",
    "/inbox",
    "/profile",
    "/calendar",
    "/knowledge",
    "/settings",
  ]) {
    assert.equal(isConnectedPlatformPage(path), true, path);
  }

  for (const path of [
    "/sales",
    "/sales/1",
    `/sales/${CASE_ID}/history`,
    "/clients",
    "/clients/12",
    `/clients/${CASE_ID}/documents`,
    "/applications",
    `/applications/${APPLICATION_ID}`,
    "/applications/not-a-uuid",
    `/applications/${APPLICATION_ID}/history`,
    "/visa",
    `/visa/${APPLICATION_ID}`,
    `/finance/${APPLICATION_ID}`,
    "/whatsapp",
    `/whatsapp/${CASE_ID}`,
    `/whatsapp/${CASE_ID}/messages`,
  ]) {
    assert.equal(isConnectedPlatformPage(path), false, path);
  }
});

test("public intake cases and university applications preserve an absent Sales owner", () => {
  const withoutSales = { responsible_sales_display_name: null };
  const queueRow = normalizePlatformStudentCaseQueueRow(caseRow(withoutSales), ORGANIZATION_ID);
  assert.equal(queueRow.responsibleSalesDisplayName, null);
  assert.equal(queueRow.currentCuratorDisplayName, "Curator User");
  const snapshot = normalizePlatformStudentCaseSnapshot({
    ...caseRow(withoutSales),
    student_case_op_handoff_id: null, op_workflow_contract_version_id: null,
    approved_commercial_fields: null, unresolved_questions: null, promises: null,
    handoff_next_step: null, handoff_due_at: null, handoff_responsible_role: null, handoff_created_at: null,
  }, ORGANIZATION_ID);
  assert.equal(snapshot.responsibleSalesDisplayName, null);
  assert.equal(snapshot.handoff, null);
  const application = normalizePlatformApplicationQueueRow(applicationRow(withoutSales), ORGANIZATION_ID);
  assert.equal(application.responsibleSalesDisplayName, null);
  assert.equal(application.studentCaseId, CASE_ID);
  assert.equal(normalizePlatformStudentCaseQueueRow(caseRow()).responsibleSalesDisplayName, "Sales User");
  assert.equal(normalizePlatformApplicationQueueRow(applicationRow()).responsibleSalesDisplayName, "Sales User");
});

test("application rows decode a NULL program_name (optional program, OTH-4)", () => {
  // Migration 190 makes program_name nullable; the read path must accept it
  // or a single program-less application takes down the whole case page.
  const application = normalizePlatformApplicationQueueRow(
    applicationRow({ program_name: null }),
    ORGANIZATION_ID,
  );
  assert.equal(application.programName, null);
  assert.equal(application.institutionName, "Example University");
});

test("nullable Sales owner never accepts a missing or malformed projection", () => {
  for (const malformed of [undefined, "", " ", 42, {}, "x".repeat(201)]) {
    assert.throws(() => normalizePlatformStudentCaseQueueRow(caseRow({ responsible_sales_display_name: malformed })), PlatformAdmissionsRepositoryError);
    assert.throws(() => normalizePlatformApplicationQueueRow(applicationRow({ responsible_sales_display_name: malformed })), PlatformAdmissionsRepositoryError);
  }
  assert.throws(() => normalizePlatformStudentCaseQueueRow(caseRow({ responsible_sales_display_name: null }), CASE_ID), PlatformAdmissionsRepositoryError);
  assert.throws(() => normalizePlatformApplicationQueueRow(applicationRow({ responsible_sales_display_name: null }), CASE_ID), PlatformAdmissionsRepositoryError);
});

test("S3: attention_flags is optional (older/summary rows) and validated against the known set", () => {
  assert.deepEqual(normalizePlatformStudentCaseQueueRow(caseRow()).attentionFlags, []);
  assert.deepEqual(normalizePlatformStudentCaseQueueRow(caseRow({ attention_flags: null })).attentionFlags, []);
  assert.deepEqual(
    normalizePlatformStudentCaseQueueRow(caseRow({ attention_flags: ["needs_curator"] })).attentionFlags,
    ["needs_curator"],
  );
  assert.deepEqual(
    normalizePlatformStudentCaseQueueRow(caseRow({ attention_flags: ["awaiting_ack", "overdue"] })).attentionFlags,
    ["awaiting_ack", "overdue"],
  );
  for (const malformed of ["needs_curator", 1, {}, ["not_a_flag"], Array(9).fill("overdue")]) {
    assert.throws(() => normalizePlatformStudentCaseQueueRow(caseRow({ attention_flags: malformed })), PlatformAdmissionsRepositoryError);
  }
});

test("workflow, case and application DTOs accept the exact reviewed projection", () => {
  const workflow = normalizePlatformOpWorkflowContract(
    {
      organization_id: ORGANIZATION_ID,
      workflow_contract_id: CONTRACT_ID,
      workflow_contract_version_id: VERSION_ID,
      contract_key: "wf_op",
      workflow_kind: "op",
      version: 1,
      status: "approved",
      stage_keys: ["new", "contacting", "contract_signed"],
      follow_up_outcome_keys: ["no_answer"],
      closure_result_keys: ["won", "lost"],
      terminal_stage_keys: ["contract_signed"],
      approved_at: AT,
      created_at: AT,
    },
    ORGANIZATION_ID,
  );
  assert.equal(workflow.contractKey, "wf_op");
  assert.deepEqual(workflow.stageKeys, ["new", "contacting", "contract_signed"]);

  const snapshot = normalizePlatformStudentCaseSnapshot({
    ...caseRow(),
    student_case_op_handoff_id: HANDOFF_ID,
    op_workflow_contract_version_id: VERSION_ID,
    approved_commercial_fields: { currency: "USD", amount_minor: 250000 },
    unresolved_questions: ["Confirm intake"],
    promises: ["Send checklist"],
    handoff_next_step: "Open admissions route",
    handoff_due_at: AT,
    handoff_responsible_role: "admissions",
    handoff_created_at: AT,
  });
  assert.equal(snapshot.overdueObligationCount, 1);
  assert.equal(snapshot.handoff?.responsibleRole, "admissions");

  const application = normalizePlatformApplicationQueueRow(
    applicationRow(),
    ORGANIZATION_ID,
  );
  assert.equal(application.status, "submitted");
  assert.equal(application.universityApplicationId, APPLICATION_ID);
  assert.equal(application.isPrimary, true);
  assert.equal(application.universityDeadlineOn, "2027-02-15");
});

test("application calendar facts accept real leap dates and nullable deadlines", () => {
  const nonPrimary = normalizePlatformApplicationQueueRow(
    applicationRow({ is_primary: false, university_deadline_on: null }),
    ORGANIZATION_ID,
  );
  assert.equal(nonPrimary.isPrimary, false);
  assert.equal(nonPrimary.universityDeadlineOn, null);
  assert.equal(
    normalizePlatformApplicationQueueRow(
      applicationRow({ university_deadline_on: "2028-02-29" }),
      ORGANIZATION_ID,
    ).universityDeadlineOn,
    "2028-02-29",
  );
  assert.equal(
    normalizePlatformApplicationQueueRow(
      applicationRow({ university_deadline_on: null }),
      ORGANIZATION_ID,
    ).universityDeadlineOn,
    null,
  );
  for (const universityDeadlineOn of [
    "2027-02-29",
    "2028-04-31",
    "2028-13-01",
    "2028-00-01",
    "0000-01-01",
    "2028-2-01",
    "2028-02-01T00:00:00Z",
    undefined,
  ]) {
    assert.throws(
      () => normalizePlatformApplicationQueueRow(
        applicationRow({ university_deadline_on: universityDeadlineOn }),
        ORGANIZATION_ID,
      ),
      PlatformAdmissionsRepositoryError,
    );
  }
});

test("application detail form values use one strict checkbox and calendar-date contract", () => {
  assert.equal(parsePlatformApplicationPrimaryCheckbox("on"), true);
  assert.equal(parsePlatformApplicationPrimaryCheckbox(""), false);
  for (const value of [
    " ",
    " on ",
    "true",
    "false",
    "1",
    "yes",
    "off",
    null,
    undefined,
  ]) {
    assert.equal(parsePlatformApplicationPrimaryCheckbox(value), null);
  }

  assert.equal(parsePlatformApplicationDeadlineInput(""), null);
  assert.equal(
    parsePlatformApplicationDeadlineInput("2028-02-29"),
    "2028-02-29",
  );
  assert.equal(isPlatformApplicationCalendarDate("2028-02-29"), true);
  for (const value of [
    "2027-02-29",
    "2028-04-31",
    "2028-13-01",
    "2028-2-01",
    "2028-02-01T00:00:00Z",
    " 2028-02-29 ",
    "  ",
    "0000-01-01",
    null,
    undefined,
  ]) {
    assert.equal(isPlatformApplicationCalendarDate(value), false);
    assert.equal(parsePlatformApplicationDeadlineInput(value), undefined);
  }
});

test("new application geography values accept only canonical select options", () => {
  for (const country of ["CN", "MY", "AE", "TR", "IT", "CZ"]) {
    assert.equal(parsePlatformApplicationCountryInput(country), country);
  }
  for (const degree of [
    "foundation",
    "language",
    "bachelor",
    "master",
    "phd",
  ]) {
    assert.equal(parsePlatformApplicationDegreeInput(degree), degree);
  }
  assert.equal(parsePlatformApplicationCountryInput(""), null);
  assert.equal(parsePlatformApplicationDegreeInput(""), null);

  for (const value of ["my", "US", " MY", "MY ", "MYS", null, undefined, 7]) {
    assert.equal(parsePlatformApplicationCountryInput(value), undefined);
  }
  for (const value of [
    "Bachelor",
    "doctorate",
    " bachelor",
    "bachelor ",
    null,
    undefined,
    7,
  ]) {
    assert.equal(parsePlatformApplicationDegreeInput(value), undefined);
  }
});

test("application countries are restricted to the exact product-country allowlist", () => {
  const databaseValidUnicodeDegree = `\u00a0${"🎓".repeat(100)}\u00a0`;
  const normalized = normalizePlatformApplicationQueueRow(
    applicationRow({ country: "MY", degree: databaseValidUnicodeDegree }),
    ORGANIZATION_ID,
  );
  assert.equal(normalized.country, "MY");
  assert.equal(normalized.degree, databaseValidUnicodeDegree);
  assert.deepEqual(platformApplicationCountryEditOptions("US"), [
    "CN",
    "MY",
    "AE",
    "TR",
    "IT",
    "CZ",
    "PL",
    "AT",
    "DE",
  ]);
  // «diploma» - самостоятельная степень (решение #946, 21.09.2026: «Keep diploma as its own level»;
  // каталог 151/283 тоже различает её). Список степеней - все семь, в порядке PLATFORM_APPLICATION_DEGREES.
  assert.deepEqual(platformApplicationDegreeEditOptions("doctorate"), [
    "foundation",
    "language",
    "diploma",
    "bachelor",
    "master",
    "phd",
    "doctorate",
  ]);
  assert.equal(parsePlatformApplicationCountryDetailsInput("US", "US"), undefined);
  assert.equal(
    parsePlatformApplicationDegreeDetailsInput("doctorate", "doctorate"),
    "doctorate",
  );
  assert.equal(parsePlatformApplicationCountryDetailsInput("CA", "US"), undefined);
  assert.equal(
    parsePlatformApplicationDegreeDetailsInput("specialist", "doctorate"),
    undefined,
  );
  assert.equal(parsePlatformApplicationCountryDetailsInput("MY", "US"), "MY");
  assert.equal(
    parsePlatformApplicationDegreeDetailsInput("master", "doctorate"),
    "master",
  );
  assert.equal(parsePlatformApplicationCountryDetailsInput("", "US"), null);
  assert.equal(parsePlatformApplicationDegreeDetailsInput("", "doctorate"), null);
  assert.equal(isPlatformApplicationDegreeValue("doctorate"), true);
  assert.equal(isPlatformApplicationDegreeValue(databaseValidUnicodeDegree), true);
  assert.equal(
    parsePlatformApplicationDegreeDetailsInput(
      databaseValidUnicodeDegree,
      normalized.degree,
    ),
    databaseValidUnicodeDegree,
  );
  assert.equal(isPlatformApplicationDegreeValue(" doctorate"), false);
  assert.equal(isPlatformApplicationDegreeValue("doctor\nate"), false);
  assert.equal(isPlatformApplicationDegreeValue("d".repeat(161)), false);
  assert.deepEqual(platformApplicationCountryEditOptions("USA"), [
    "CN",
    "MY",
    "AE",
    "TR",
    "IT",
    "CZ",
    "PL",
    "AT",
    "DE",
  ]);
  for (const country of ["ZZ", "AA", "US"]) {
    assert.throws(
      () => normalizePlatformApplicationQueueRow(
        applicationRow({ country }),
        ORGANIZATION_ID,
      ),
      PlatformAdmissionsRepositoryError,
    );
  }
});

test("application primary-switch receipt metadata is paired and target-safe", () => {
  assert.deepEqual(
    parsePlatformApplicationSwitchMetadata(
      {
        demoted_primary_application_id: null,
        demoted_primary_application_version: null,
      },
      APPLICATION_ID,
    ),
    {
      demotedPrimaryApplicationId: null,
      demotedPrimaryApplicationVersion: null,
    },
  );
  assert.deepEqual(
    parsePlatformApplicationSwitchMetadata(
      {
        demoted_primary_application_id: DEMOTED_APPLICATION_ID.toUpperCase(),
        demoted_primary_application_version: "0007",
      },
      APPLICATION_ID,
    ),
    {
      demotedPrimaryApplicationId: DEMOTED_APPLICATION_ID,
      demotedPrimaryApplicationVersion: "7",
    },
  );
  for (const receipt of [
    {},
    {
      demoted_primary_application_id: DEMOTED_APPLICATION_ID,
      demoted_primary_application_version: null,
    },
    {
      demoted_primary_application_id: null,
      demoted_primary_application_version: "2",
    },
    {
      demoted_primary_application_id: APPLICATION_ID,
      demoted_primary_application_version: "2",
    },
    {
      demoted_primary_application_id: DEMOTED_APPLICATION_ID,
      demoted_primary_application_version: 2,
    },
    {
      demoted_primary_application_id: DEMOTED_APPLICATION_ID,
      demoted_primary_application_version: "0",
    },
  ]) {
    assert.equal(
      parsePlatformApplicationSwitchMetadata(receipt, APPLICATION_ID),
      undefined,
    );
  }
  for (const targetApplicationId of ["", "not-a-uuid", "00000000-0000-0000-0000-000000000000"]) {
    assert.equal(
      parsePlatformApplicationSwitchMetadata(
        {
          demoted_primary_application_id: null,
          demoted_primary_application_version: null,
        },
        targetApplicationId,
      ),
      undefined,
    );
  }
});

test("application details receipt returns the authoritative case and rejects inconsistent echoes", () => {
  const expectation = {
    organizationId: ORGANIZATION_ID,
    universityApplicationId: APPLICATION_ID,
    isPrimary: true,
    universityDeadlineOn: "2028-02-29",
    country: "MY",
    degree: "bachelor",
    requestId: HANDOFF_ID,
    expectedVersion: "4",
  };
  const response = {
    organization_id: ORGANIZATION_ID,
    university_application_id: APPLICATION_ID,
    student_case_id: CASE_ID,
    is_primary: true,
    university_deadline_on: "2028-02-29",
    country: "MY",
    degree: "bachelor",
    request_id: HANDOFF_ID,
    expected_version: "4",
    version: "5",
    changed_at: AT,
    demoted_primary_application_id: null,
    demoted_primary_application_version: null,
  };
  assert.deepEqual(
    parsePlatformApplicationDetailsReceipt(response, expectation),
    { studentCaseId: CASE_ID, version: "5" },
  );
  assert.deepEqual(
    parsePlatformApplicationDetailsReceipt(
      { ...response, country: "CZ", degree: "doctorate" },
      { ...expectation, country: "CZ", degree: "doctorate" },
    ),
    { studentCaseId: CASE_ID, version: "5" },
  );
  for (const malformed of [
    { ...response, organization_id: CASE_ID },
    { ...response, student_case_id: "not-a-case" },
    { ...response, is_primary: false },
    { ...response, university_deadline_on: null },
    { ...response, country: "TR" },
    { ...response, country: "ZZ" },
    { ...response, degree: "master" },
    { ...response, request_id: APPLICATION_ID },
    { ...response, expected_version: "3" },
    { ...response, version: "6" },
    { ...response, changed_at: "not-a-timestamp" },
  ]) {
    assert.equal(
      parsePlatformApplicationDetailsReceipt(malformed, expectation),
      undefined,
    );
  }
  for (const malformedExpectation of [
    { ...expectation, country: "usa" },
    { ...expectation, country: "AA" },
    { ...expectation, degree: " doctorate" },
    { ...expectation, degree: "d".repeat(161) },
  ]) {
    assert.equal(
      parsePlatformApplicationDetailsReceipt(response, malformedExpectation),
      undefined,
    );
  }
});

test("Student Case sales links accept only exact canonical UUID pairs", () => {
  assert.deepEqual(
    normalizePlatformStudentCaseLeadLink({
      student_case_id: CASE_ID,
      lead_id: LEAD_ID,
    }),
    { studentCaseId: CASE_ID, leadId: LEAD_ID },
  );
  assert.throws(
    () =>
      normalizePlatformStudentCaseLeadLink({
        student_case_id: CASE_ID,
        lead_id: null,
      }),
    PlatformAdmissionsRepositoryError,
  );

  const admissionsSource = readFileSync(
    new URL("../src/lib/platform-admissions.ts", import.meta.url),
    "utf8",
  );
  assert.match(admissionsSource, /staff_student_case_sales_links/);
  assert.match(admissionsSource, /studentCaseIds\.length > 100/);
  assert.equal(typeof listPlatformStudentCaseLeadLinks, "function");
});

test("existing unbound case keeps an explicit null handoff", () => {
  const snapshot = normalizePlatformStudentCaseSnapshot({
    ...caseRow({ applied_ozo_workflow_contract_version_id: null }),
    student_case_op_handoff_id: null,
    op_workflow_contract_version_id: null,
    approved_commercial_fields: null,
    unresolved_questions: null,
    promises: null,
    handoff_next_step: null,
    handoff_due_at: null,
    handoff_responsible_role: null,
    handoff_created_at: null,
  });
  assert.equal(snapshot.handoff, null);
});

test("290: the case snapshot reads admissions_direction by name; the row before and after the migration both normalize", () => {
  const noHandoff = {
    student_case_op_handoff_id: null, op_workflow_contract_version_id: null, approved_commercial_fields: null,
    unresolved_questions: null, promises: null, handoff_next_step: null, handoff_due_at: null,
    handoff_responsible_role: null, handoff_created_at: null,
  };
  // Строка до миграции 290: ключа нет - направление null, ничего не падает (работающее приложение до выпуска).
  const before = normalizePlatformStudentCaseSnapshot({ ...caseRow(), ...noHandoff }, ORGANIZATION_ID);
  assert.equal(before.admissionsDirection, null);
  // Строка после: последний столбец; sales_summary отдаёт NULL.
  for (const direction of ["CN", "MY", "EUROPE", "AE", "TR"]) {
    assert.equal(normalizePlatformStudentCaseSnapshot({ ...caseRow(), ...noHandoff, admissions_direction: direction }, ORGANIZATION_ID).admissionsDirection, direction);
  }
  assert.equal(normalizePlatformStudentCaseSnapshot({ ...caseRow(), ...noHandoff, admissions_direction: null }, ORGANIZATION_ID).admissionsDirection, null);
  // Незнакомое значение - не слово и не молчаливый null: форма ответа неверна.
  for (const unknown of ["China", "unknown", "", 7]) {
    assert.throws(() => normalizePlatformStudentCaseSnapshot({ ...caseRow(), ...noHandoff, admissions_direction: unknown }, ORGANIZATION_ID), PlatformAdmissionsRepositoryError);
  }
  // Набор ключей не проверяется: лишний ключ строки (например, будущий столбец) приложение не роняет.
  assert.equal(normalizePlatformStudentCaseSnapshot({ ...caseRow(), ...noHandoff, admissions_direction: "CN", extra_future_column: "x" }, ORGANIZATION_ID).admissionsDirection, "CN");
});

test("U6 case projections allow null intake facts without inventing defaults", () => {
  const snapshot = normalizePlatformStudentCaseSnapshot({
    ...caseRow({
      target_country: null,
      target_degree: null,
    }),
    student_case_op_handoff_id: null,
    op_workflow_contract_version_id: null,
    approved_commercial_fields: null,
    unresolved_questions: null,
    promises: null,
    handoff_next_step: null,
    handoff_due_at: null,
    handoff_responsible_role: null,
    handoff_created_at: null,
  });
  assert.equal(snapshot.targetCountry, null);
  assert.equal(snapshot.targetDegree, null);

  const application = normalizePlatformApplicationQueueRow(
    applicationRow({ target_country: null, target_degree: null }),
    ORGANIZATION_ID,
  );
  assert.equal(application.targetCountry, null);
  assert.equal(application.targetDegree, null);
});

test("malformed, cross-organization and partially-null projections fail closed", () => {
  assert.equal(parsePlatformAdmissionsUuid("00000000-0000-0000-0000-000000000000"), null);
  assert.throws(
    () =>
      normalizePlatformApplicationQueueRow(
        applicationRow({ organization_id: CASE_ID }),
        ORGANIZATION_ID,
      ),
    PlatformAdmissionsRepositoryError,
  );
  assert.throws(
    () =>
      normalizePlatformStudentCaseSnapshot({
        ...caseRow(),
        student_case_op_handoff_id: HANDOFF_ID,
        op_workflow_contract_version_id: null,
        approved_commercial_fields: null,
        unresolved_questions: null,
        promises: null,
        handoff_next_step: null,
        handoff_due_at: null,
        handoff_responsible_role: null,
        handoff_created_at: null,
      }),
    PlatformAdmissionsRepositoryError,
  );
  assert.throws(
    () => normalizePlatformApplicationQueueRow(applicationRow({ document_count: -1 })),
    PlatformAdmissionsRepositoryError,
  );
  assert.throws(
    () => normalizePlatformApplicationQueueRow(applicationRow({ is_primary: "true" })),
    PlatformAdmissionsRepositoryError,
  );
  assert.throws(
    () => normalizePlatformApplicationQueueRow(applicationRow({ is_primary: null })),
    PlatformAdmissionsRepositoryError,
  );
  assert.throws(
    () => normalizePlatformApplicationQueueRow(
      applicationRow({ university_deadline_on: "2027-02-29" }),
    ),
    PlatformAdmissionsRepositoryError,
  );
  assert.throws(
    () => normalizePlatformApplicationQueueRow(
      applicationRow({ degree: "d".repeat(161) }),
    ),
    PlatformAdmissionsRepositoryError,
  );
});

test("finance, student and curator are denied before restricted repository reads", async () => {
  await assert.rejects(
    () => listPlatformStudentCases(actor("finance")),
    PlatformAdmissionsRepositoryError,
  );
  await assert.rejects(
    () => listPlatformApplications(actor("student")),
    PlatformAdmissionsRepositoryError,
  );
  await assert.rejects(
    () => getPlatformOpWorkflowContract(actor("curator")),
    PlatformAdmissionsRepositoryError,
  );
});

test("connected Platform runtime modules do not statically import SQLite or legacy auth", () => {
  const files = [
    "src/lib/platform-admissions.ts",
    "src/lib/platform-admissions-actions.ts",
    "src/app/(staff)/calendar/page.tsx",
    "src/app/(staff)/profile/page.tsx",
    "src/components/staff/calendar/TaskControls.tsx",
    "src/components/staff/profile/ProfileAdmissionsWorkspace.tsx",
  ];
  for (const file of files) {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    assert.doesNotMatch(source, /from\s+["']@\/lib\/(?:db|auth|queries|actions)["']/);
    assert.doesNotMatch(source, /from\s+["']\.\/(?:db|auth|queries|actions)["']/);
    assert.doesNotMatch(source, /better-sqlite3|edu_session/);
    assert.doesNotMatch(
      source,
      /from\s+["']@\/components\/LangSwitcher["']/,
    );
  }
});

test("V3 profile keeps sales stage and Admissions case state as distinct fields", () => {
  const profileSource = readFileSync(
    new URL("../src/lib/v3/profile-source.ts", import.meta.url),
    "utf8",
  );
  assert.match(
    profileSource,
    /stage:\s*lead\.stageKey/,
  );
  assert.match(
    profileSource,
    /caseStatus:\s*studentCase\?\.state\s*\?\?\s*salesCase\?\.state\s*\?\?\s*handoff\.caseState/,
  );
});
