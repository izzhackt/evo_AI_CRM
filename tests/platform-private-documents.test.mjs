import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  getPlatformCaseDocumentWorkspace,
  listCaseBaselineChecklistOptions,
  listPlatformDocumentQueue,
  normalizePlatformCaseDocumentWorkspace,
  normalizePlatformDocumentQueueRow,
  PlatformPrivateDocumentsRepositoryError,
} from "../src/lib/platform-private-documents.ts";

const ORGANIZATION_ID = "11111111-1111-4111-8111-111111111111";
const CASE_ID = "22222222-2222-4222-8222-222222222222";
const SLOT_ID = "33333333-3333-4333-8333-333333333333";
const REQUIREMENT_ID = "44444444-4444-4444-8444-444444444444";
const CURRENT_VERSION_ID = "55555555-5555-4555-8555-555555555555";
const OLD_VERSION_ID = "66666666-6666-4666-8666-666666666666";
const MEMBERSHIP_ID = "77777777-7777-4777-8777-777777777777";
const REMOVED_SLOT_ID = "88888888-8888-4888-8888-888888888888";
const APPLICATION_ID = "99999999-9999-4999-8999-999999999991";
const VISA_ID = "99999999-9999-4999-8999-999999999992";
const APPLICATION_LINK_ID = "99999999-9999-4999-8999-999999999993";
const VISA_LINK_ID = "99999999-9999-4999-8999-999999999994";
const AT = "2026-09-02T08:00:00+00:00";

const ACTOR = Object.freeze({
  authUserId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  profileId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  membershipId: MEMBERSHIP_ID,
  organizationId: ORGANIZATION_ID,
  displayName: "Admissions",
  email: "admissions@example.test",
  systemRole: "staff", assignments: [], permissionKeys: ["document.read.full"],
  platformAccessVersion: 1,
});

function version({
  id = CURRENT_VERSION_ID,
  versionNumber = "2",
  current = true,
} = {}) {
  return {
    document_version_id: id,
    version_no: versionNumber,
    original_filename: `passport-v${versionNumber}.pdf`,
    declared_mime_type: "application/pdf",
    byte_size: "2048",
    sha256_hex: current ? "a".repeat(64) : "b".repeat(64),
    integrity_status: "verified",
    malware_status: "clean",
    validation_updated_at: AT,
    submitted_by_membership_id: MEMBERSHIP_ID,
    submitted_by_display_name: "Admissions",
    storage_finalized: true,
    finalized_at: AT,
    download_ready: true,
    is_current: current,
    latest_review: current ? null : {
      decision: "correction_required",
      reason: "Replace the cropped page",
      reviewer_membership_id: MEMBERSHIP_ID,
      reviewer_display_name: "Admissions",
      reviewed_at: AT,
    },
    created_at: AT,
    updated_at: AT,
  };
}

function slot(overrides = {}) {
  return {
    document_slot_id: SLOT_ID,
    document_requirement_id: REQUIREMENT_ID,
    requirement_key: "passport",
    requirement_label: "Passport",
    group_label: "Основные документы",
    intent_kind: "baseline",
    slot_version: "1",
    instructions: "Upload every page",
    checklist_version: "1",
    slot_status: "submitted",
    deadline: null,
    next_action: "Review the current version",
    current_version_id: CURRENT_VERSION_ID,
    current_version_no: "2",
    created_at: AT,
    updated_at: AT,
    case_links: [],
    versions: [
      version(),
      version({ id: OLD_VERSION_ID, versionNumber: "1", current: false }),
    ],
    ...overrides,
  };
}

function workspace(overrides = {}) {
  return {
    organization_id: ORGANIZATION_ID,
    student_case_id: CASE_ID,
    case_state: "active",
    slots: [slot()],
    removed_slots: [],
    ...overrides,
  };
}

function removedSlot(overrides = {}) {
  return {
    ...slot({
      document_slot_id: REMOVED_SLOT_ID,
      intent_kind: "custom",
      document_requirement_id: null,
      requirement_key: null,
      checklist_version: null,
      requirement_label: "Case-local bank statement",
      group_label: "Дополнительные документы",
    }),
    removed_at: AT,
    removed_by_membership_id: MEMBERSHIP_ID,
    removal_reason: "Пункт больше не нужен для выбранной программы",
    ...overrides,
  };
}

function caseLink({
  id = APPLICATION_LINK_ID,
  targetKind = "university_application",
  universityApplicationId = APPLICATION_ID,
  visaCaseId = null,
} = {}) {
  return {
    document_slot_case_link_id: id,
    target_kind: targetKind,
    university_application_id: universityApplicationId,
    visa_case_id: visaCaseId,
    created_by_membership_id: MEMBERSHIP_ID,
    created_at: AT,
  };
}

function queueRow(overrides = {}) {
  return {
    sort_at: AT,
    organization_id: ORGANIZATION_ID,
    document_slot_id: SLOT_ID,
    student_case_id: CASE_ID,
    student_display_name: "Real Student",
    case_state: "active",
    document_requirement_id: REQUIREMENT_ID,
    requirement_key: "passport",
    requirement_label: "Passport",
    slot_status: "submitted",
    deadline: null,
    next_action: "Review",
    current_version_id: CURRENT_VERSION_ID,
    current_version_no: "2",
    current_original_filename: "passport-v2.pdf",
    current_declared_mime_type: "application/pdf",
    current_byte_size: "2048",
    current_sha256_hex: "a".repeat(64),
    current_integrity_status: "verified",
    current_malware_status: "clean",
    current_review_decision: null,
    current_review_reason: null,
    current_version_finalized_at: AT,
    download_ready: true,
    created_at: AT,
    updated_at: AT,
    ...overrides,
  };
}

test("case document workspace keeps every immutable version grouped under one slot", () => {
  const normalized = normalizePlatformCaseDocumentWorkspace(
    workspace(),
    ORGANIZATION_ID,
    CASE_ID,
  );
  assert.equal(normalized.slots.length, 1);
  assert.equal(normalized.slots[0].groupLabel, "Основные документы");
  assert.equal(normalized.slots[0].intentKind, "baseline");
  assert.equal(normalized.slots[0].version, 1);
  assert.deepEqual(normalized.slots[0].caseLinks, []);
  assert.deepEqual(
    normalized.slots[0].versions.map((item) => [item.versionNumber, item.isCurrent]),
    [[2, true], [1, false]],
  );
  assert.equal(normalized.slots[0].versions[1].latestReview.decision, "correction_required");
  assert.equal("objectName" in normalized.slots[0].versions[0], false);
});

test("workspace preserves saved versions when the legacy current pointer is absent", () => {
  const normalized = normalizePlatformCaseDocumentWorkspace(
    workspace({ slots: [slot({
      current_version_id: null,
      current_version_no: null,
      versions: [
        version({ current: null }),
        version({ id: OLD_VERSION_ID, versionNumber: "1", current: null }),
      ],
    })] }),
    ORGANIZATION_ID,
    CASE_ID,
  );
  assert.equal(normalized.slots[0].currentVersionId, null);
  assert.deepEqual(normalized.slots[0].versions.map((item) =>
    [item.versionNumber, item.isCurrent, item.downloadReady]),
  [[2, false, true], [1, false, true]]);
});

test("nullable current flags do not relax malformed flags or current-pointer consistency", () => {
  for (const flag of [undefined, "false", 0, {}]) {
    const document = version();
    if (flag === undefined) delete document.is_current;
    else document.is_current = flag;
    assert.throws(() => normalizePlatformCaseDocumentWorkspace(
      workspace({ slots: [slot({ versions: [document] })] }), ORGANIZATION_ID, CASE_ID,
    ), PlatformPrivateDocumentsRepositoryError);
  }
  for (const overrides of [{ is_current: null }, { download_ready: null }]) {
    assert.throws(() => normalizePlatformCaseDocumentWorkspace(
      workspace({ slots: [slot({ versions: [{ ...version(), ...overrides }] })] }),
      ORGANIZATION_ID, CASE_ID,
    ), PlatformPrivateDocumentsRepositoryError);
  }
});

test("workspace returns case-safe application and visa links per slot", () => {
  const normalized = normalizePlatformCaseDocumentWorkspace(
    workspace({
      slots: [slot({
        case_links: [
          caseLink(),
          caseLink({
            id: VISA_LINK_ID,
            targetKind: "visa_case",
            universityApplicationId: null,
            visaCaseId: VISA_ID,
          }),
        ],
      })],
    }),
    ORGANIZATION_ID,
    CASE_ID,
  );

  assert.deepEqual(
    normalized.slots[0].caseLinks.map((link) => [
      link.documentSlotCaseLinkId,
      link.targetKind,
      link.universityApplicationId,
      link.visaCaseId,
    ]),
    [
      [APPLICATION_LINK_ID, "university_application", APPLICATION_ID, null],
      [VISA_LINK_ID, "visa_case", null, VISA_ID],
    ],
  );
});

test("workspace fails closed on malformed or duplicated case links", () => {
  assert.throws(
    () => normalizePlatformCaseDocumentWorkspace(
      workspace({
        slots: [slot({
          case_links: [caseLink({
            targetKind: "university_application",
            universityApplicationId: null,
            visaCaseId: VISA_ID,
          })],
        })],
      }),
      ORGANIZATION_ID,
      CASE_ID,
    ),
    PlatformPrivateDocumentsRepositoryError,
  );

  assert.throws(
    () => normalizePlatformCaseDocumentWorkspace(
      workspace({
        slots: [slot({
          case_links: [
            caseLink(),
            caseLink({ id: VISA_LINK_ID }),
          ],
        })],
      }),
      ORGANIZATION_ID,
      CASE_ID,
    ),
    PlatformPrivateDocumentsRepositoryError,
  );
});

test("case document workspace accepts a case-local custom slot without a shared requirement", () => {
  const normalized = normalizePlatformCaseDocumentWorkspace(
    workspace({
      slots: [slot({
        document_requirement_id: null,
        requirement_key: null,
        requirement_label: "Справка из банка",
        group_label: "Дополнительные документы",
        intent_kind: "custom",
        slot_version: "3",
        checklist_version: null,
      })],
    }),
    ORGANIZATION_ID,
    CASE_ID,
  );

  assert.equal(normalized.slots[0].documentRequirementId, null);
  assert.equal(normalized.slots[0].requirementKey, null);
  assert.equal(normalized.slots[0].checklistVersion, null);
  assert.equal(normalized.slots[0].intentKind, "custom");
  assert.equal(normalized.slots[0].version, 3);
});

test("case document workspace rejects mixed baseline and custom authority fields", () => {
  assert.throws(
    () => normalizePlatformCaseDocumentWorkspace(
      workspace({
        slots: [slot({
          intent_kind: "custom",
          document_requirement_id: null,
          requirement_key: "shared-key-must-not-leak",
          checklist_version: null,
        })],
      }),
      ORGANIZATION_ID,
      CASE_ID,
    ),
    PlatformPrivateDocumentsRepositoryError,
  );
});

test("workspace rejects duplicate versions and mismatched current markers", () => {
  assert.throws(
    () => normalizePlatformCaseDocumentWorkspace(
      workspace({ slots: [slot({ versions: [version(), version()] })] }),
      ORGANIZATION_ID,
      CASE_ID,
    ),
    PlatformPrivateDocumentsRepositoryError,
  );
  assert.throws(
    () => normalizePlatformCaseDocumentWorkspace(
      workspace({ slots: [slot({ current_version_id: OLD_VERSION_ID })] }),
      ORGANIZATION_ID,
      CASE_ID,
    ),
    PlatformPrivateDocumentsRepositoryError,
  );
});

test("workspace returns removed slots as distinct immutable history", () => {
  const result = normalizePlatformCaseDocumentWorkspace(
    workspace({ removed_slots: [removedSlot()] }),
    ORGANIZATION_ID,
    CASE_ID,
  );

  assert.equal(result.slots.length, 1);
  assert.equal(result.removedSlots.length, 1);
  assert.equal(result.removedSlots[0].documentSlotId, REMOVED_SLOT_ID);
  assert.equal(result.removedSlots[0].removalReason, "Пункт больше не нужен для выбранной программы");
  assert.equal(result.removedSlots[0].versions.length, 2);
  assert.equal("uploadRequestId" in result.removedSlots[0], false);
  assert.equal("objectName" in result.removedSlots[0].versions[0], false);
});

test("workspace fails closed on malformed or overlapping removed history", () => {
  const missingHistory = workspace();
  delete missingHistory.removed_slots;
  assert.throws(
    () => normalizePlatformCaseDocumentWorkspace(
      missingHistory,
      ORGANIZATION_ID,
      CASE_ID,
    ),
    PlatformPrivateDocumentsRepositoryError,
  );
  assert.throws(
    () => normalizePlatformCaseDocumentWorkspace(
      workspace({ removed_slots: [removedSlot({ removed_at: null })] }),
      ORGANIZATION_ID,
      CASE_ID,
    ),
    PlatformPrivateDocumentsRepositoryError,
  );
  assert.throws(
    () => normalizePlatformCaseDocumentWorkspace(
      workspace({ removed_slots: [removedSlot({ document_slot_id: SLOT_ID })] }),
      ORGANIZATION_ID,
      CASE_ID,
    ),
    PlatformPrivateDocumentsRepositoryError,
  );
});

test("document queue validates exact finalized metadata without exposing Storage paths", () => {
  const row = normalizePlatformDocumentQueueRow(queueRow(), ORGANIZATION_ID);
  assert.equal(row.currentVersionNumber, 2);
  assert.equal(row.downloadReady, true);
  assert.equal("objectName" in row, false);
  assert.throws(
    () => normalizePlatformDocumentQueueRow(
      queueRow({ download_ready: true, current_integrity_status: "pending" }),
      ORGANIZATION_ID,
    ),
    PlatformPrivateDocumentsRepositoryError,
  );
});

test("document queue accepts custom case slots without inventing a shared requirement", () => {
  const row = normalizePlatformDocumentQueueRow(
    queueRow({
      document_requirement_id: null,
      requirement_key: null,
      requirement_label: "Case-local bank statement",
    }),
    ORGANIZATION_ID,
  );
  assert.equal(row.documentRequirementId, null);
  assert.equal(row.requirementKey, null);
  assert.equal(row.requirementLabel, "Case-local bank statement");

  assert.throws(
    () => normalizePlatformDocumentQueueRow(
      queueRow({ document_requirement_id: null }),
      ORGANIZATION_ID,
    ),
    PlatformPrivateDocumentsRepositoryError,
  );
});

test("case and queue reads call one authenticated GET-safe Supabase RPC each", async () => {
  const calls = [];
  const client = {
    schema(schema) {
      assert.equal(schema, "platform");
      return {
        async rpc(name, args, options) {
          calls.push([name, args, options]);
          return {
            data: name === "staff_student_case_document_workspace"
              ? workspace()
              : [queueRow(), queueRow({
                  document_slot_id: "88888888-8888-4888-8888-888888888888",
                  document_requirement_id: "99999999-9999-4999-8999-999999999999",
                })],
            error: null,
          };
        },
      };
    },
  };
  const caseWorkspace = await getPlatformCaseDocumentWorkspace(
    ACTOR,
    CASE_ID,
    { client },
  );
  const queue = await listPlatformDocumentQueue(ACTOR, 1, { client });
  assert.equal(caseWorkspace.slots[0].versions.length, 2);
  assert.equal(queue.rows.length, 1);
  assert.equal(queue.hasMore, true);
  assert.deepEqual(calls, [
    [
      "staff_student_case_document_workspace",
      { p_student_case_id: CASE_ID },
      { get: true },
    ],
    ["staff_document_queue", { p_limit: 2 }, { get: true }],
  ]);
});

test("baseline checklist options are a GET read; migration 243 gives the STABLE function a lock-free gate", async () => {
  // PostgREST runs a GET, and a POST to a STABLE function, in a READ ONLY
  // transaction. Before 243 the gate of staff_case_baseline_checklist_options
  // (179) was require_case_operator -> require_domain_actor (155) with
  // SELECT ... FOR UPDATE, so every read failed with 25006 whatever the
  // transport (audit 26.09, review of PR #1064). The transport is not the fix;
  // the gate is. Real-Postgres proof:
  // supabase/tests/platform_case_baseline_options_read_gate.sql.
  const calls = [];
  const client = {
    schema(schema) {
      assert.equal(schema, "platform");
      return {
        async rpc(...args) {
          calls.push(args);
          return { data: [], error: null };
        },
      };
    },
  };
  const manager = { ...ACTOR, permissionKeys: ["document.read.full", "document.manage"] };
  // A legitimate empty list (no approved templates) is an empty result, not a failure.
  assert.deepEqual(await listCaseBaselineChecklistOptions(manager, CASE_ID, { client }), []);
  assert.deepEqual(calls, [[
    "staff_case_baseline_checklist_options",
    { p_organization_id: ORGANIZATION_ID, p_student_case_id: CASE_ID },
    { get: true },
  ]]);

  const migration = readFileSync(new URL(
    "../supabase/migrations/243_platform_case_baseline_options_read_gate.sql",
    import.meta.url,
  ), "utf8");
  const oldGate = migration.match(/old_gate CONSTANT TEXT := \$q\$([\s\S]*?)\$q\$;/u)?.[1];
  const newGate = migration.match(/new_gate CONSTANT TEXT := \$q\$([\s\S]*?)\$q\$;/u)?.[1];
  assert.ok(oldGate && newGate, "243 carries one old and one new gate anchor");
  // The old anchor is the exact 179 gate text, so the replace cannot miss.
  const original = readFileSync(new URL(
    "../supabase/migrations/179_platform_case_baseline_checklist.sql",
    import.meta.url,
  ), "utf8");
  const optionsBody = original.slice(
    original.indexOf("CREATE FUNCTION platform.staff_case_baseline_checklist_options("),
    original.indexOf("CREATE FUNCTION platform.seed_case_baseline_checklist("),
  );
  assert.equal(optionsBody.split(oldGate).length - 1, 1);
  assert.match(oldGate, /platform_private\.require_case_operator\(/u);
  // Same permission and case scope, no lock, still 42501 when out of scope.
  assert.match(newGate, /platform_private\.require_domain_actor_read\(\s*p_organization_id,\s*'document\.manage'\s*\)/u);
  assert.match(newGate, /platform_private\.staff_can_access\(\s*p_organization_id,\s*actor\.actor_membership_id,\s*'document\.manage',\s*'student_case',\s*p_student_case_id\s*\)/u);
  assert.match(newGate, /ERRCODE = '42501'/u);
  assert.doesNotMatch(newGate, /require_case_operator|FOR UPDATE|require_domain_actor\(/u);
  // The migration only swaps the gate: no VOLATILE, no grant or signature change.
  const code = migration.replace(/--[^\n]*/gu, "");
  assert.match(code, /proc\.provolatile = 's'/u);
  assert.doesNotMatch(code, /\bVOLATILE\b|\bGRANT\b|\bREVOKE\b|CREATE (?:OR REPLACE )?FUNCTION|seed_case_baseline_checklist\(/u);
});

test("Sales is rejected before any Admissions document RPC", async () => {
  let called = false;
  const client = {
    schema() {
      called = true;
      throw new Error("must not run");
    },
  };
  await assert.rejects(
    () => getPlatformCaseDocumentWorkspace(
      { ...ACTOR, systemRole: "staff", assignments: [], permissionKeys: [] },
      CASE_ID,
      { client },
    ),
    PlatformPrivateDocumentsRepositoryError,
  );
  assert.equal(called, false);
});

test("document runtime source has one Supabase authority and no local-file fallback", () => {
  const source = readFileSync(
    new URL("../src/lib/platform-private-documents.ts", import.meta.url),
    "utf8",
  );
  assert.match(source, /staff_student_case_document_workspace/);
  assert.match(source, /staff_document_queue/);
  assert.doesNotMatch(
    source,
    /EVO_PRIVATE_DOCUMENT_ROOT|private-document-repository|filesystem|drizzle|fallback/i,
  );
});

test("workspace reads the kind and group codes of 406 tolerantly", () => {
  // Без кодов (база до 406) — null; известные коды — коды каталога; незнакомый будущий код и лишний новый ключ не ломают чтение.
  const before = normalizePlatformCaseDocumentWorkspace(workspace(), ORGANIZATION_ID, CASE_ID);
  assert.equal(before.slots[0].kindCode, null);
  assert.equal(before.slots[0].groupCode, null);
  const coded = normalizePlatformCaseDocumentWorkspace(
    workspace({ slots: [{ ...slot(), kind_code: "passport", group_code: "required" }] }), ORGANIZATION_ID, CASE_ID,
  );
  assert.equal(coded.slots[0].kindCode, "passport");
  assert.equal(coded.slots[0].groupCode, "required");
  const future = normalizePlatformCaseDocumentWorkspace(
    workspace({ slots: [{ ...slot(), kind_code: "visa_photo", group_code: 7, added_later: true }] }), ORGANIZATION_ID, CASE_ID,
  );
  assert.equal(future.slots[0].kindCode, null);
  assert.equal(future.slots[0].groupCode, null);
  assert.equal(future.slots[0].requirementLabel, coded.slots[0].requirementLabel);
});
