import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

/*
 * «Принять» файл из импорта (миграция 333) и правило владельца 07.12.2026: «если существующий пункт пустой, CRM сама кладёт
 * туда файл; если в пункте уже есть файл, спрашивает куратора, как сейчас». Сессия, чтение рабочего места документов дела,
 * Supabase и next/cache подменены; сами команды базы (change_document_slot_metadata, remove_document_slot,
 * review_document_version) проверяют их SQL-наборы. Данные выдуманы.
 */
const root = new URL("../src/lib/", import.meta.url);
const moduleUrl = (source) => `data:text/javascript,${encodeURIComponent(source)}`;
const harness = { actor: null, workspace: null, calls: [], revalidated: [], fail: new Set() };
globalThis.__sortingActionHarness = harness;
registerHooks({ resolve(specifier, context, next) {
  const parent = context.parentURL ?? "";
  if (specifier === "server-only") return { shortCircuit: true, url: moduleUrl("export {};") };
  if (parent.endsWith("/platform-document-sorting-actions.ts")) {
    const h = "globalThis.__sortingActionHarness";
    if (specifier === "./platform-guards") return { shortCircuit: true, url: moduleUrl(`export async function requirePlatformStaffActor(){return ${h}.actor;}`) };
    if (specifier === "next/cache") return { shortCircuit: true, url: moduleUrl(`export function revalidatePath(p){${h}.revalidated.push(p);}`) };
    if (specifier === "./platform-private-documents") return { shortCircuit: true, url: moduleUrl(`export async function getPlatformCaseDocumentWorkspace(){return ${h}.workspace;}`) };
    if (specifier === "./server/document-finance-handoff") return { shortCircuit: true, url: moduleUrl("export async function financeWritable(){return true;} export async function sendDocumentToFinance(){return 'ok';}") };
    if (specifier === "./v3/document-suggestions-source") return { shortCircuit: true, url: moduleUrl("export async function readCaseDocumentSuggestions(){return null;}") };
    if (specifier === "./supabase/server") return { shortCircuit: true, url: moduleUrl(`export async function createSupabaseServerClient(){return {schema(schema){return {async rpc(name,args){const h=${h};h.calls.push({name,args});return h.respond(name,args);}}}};}`) };
  }
  if (parent.startsWith(root.href) && /^\.\.?\//.test(specifier) && !/\.[cm]?[jt]sx?$|\.json$/.test(specifier)) {
    return next(`${specifier}.ts`, context);
  }
  return next(specifier, context);
} });
const { acceptDocumentKindAction } = await import("../src/lib/platform-document-sorting-actions.ts");

const organizationId = "40800000-0000-4000-8000-000000000001";
const caseId = "40800000-0000-4000-8000-000000000801";
const importSlotId = "40800000-0000-4000-8000-000000000901";
const versionId = "40800000-0000-4000-8000-000000000a01";
const emptySlotId = "40800000-0000-4000-8000-000000000902";

function item(overrides) {
  return { documentRequirementId: null, requirementKey: null, intentKind: "custom", version: 1, instructions: null, checklistVersion: null,
    deadline: null, nextAction: null, currentVersionNumber: null, createdAt: "2026-12-07T08:00:00Z", updatedAt: "2026-12-07T08:00:00Z",
    caseLinks: [], versions: [], kindCode: null, groupCode: null, ...overrides };
}
const importItem = (overrides = {}) => item({ documentSlotId: importSlotId, requirementLabel: "scan_0001.pdf", groupLabel: "Импорт: не разобрано",
  groupCode: "import_unsorted", status: "submitted", currentVersionId: versionId, currentVersionNumber: 1, version: 2, ...overrides });
const emptyPassport = (overrides = {}) => item({ documentSlotId: emptySlotId, requirementLabel: "Загранпаспорт", groupLabel: "Основные документы",
  kindCode: "passport", groupCode: "core", status: "required", currentVersionId: null, version: 3, ...overrides });

function reset(slots) {
  harness.actor = { systemRole: "admin", permissionKeys: [], assignments: [], presentationRole: null, organizationId, membershipId: "m-1" };
  harness.workspace = { caseState: "active", slots };
  harness.calls = [];
  harness.revalidated = [];
  harness.fail = new Set();
  harness.respond = (name) => (harness.fail.has(name)
    ? { data: null, error: { code: "XX000", message: "synthetic failure" } }
    : { data: name === "staff_resolve_document_suggestion_v1" ? { resolution: "accepted" } : {}, error: null });
}
function accept(kind, customLabel = "") {
  const form = new FormData();
  for (const [key, value] of Object.entries({ student_case_id: caseId, document_slot_id: importSlotId, document_version_id: versionId,
    kind_key: kind, custom_label: customLabel })) form.set(key, value);
  return acceptDocumentKindAction(form);
}
const names = () => harness.calls.map((call) => call.name);

test("an empty item of the same kind takes the file: its name, group and codes, the empty item is removed, the file is accepted", async () => {
  reset([importItem(), emptyPassport()]);
  assert.deepEqual(await accept("passport"), { outcome: "saved" });
  assert.deepEqual(names(), ["change_document_slot_metadata", "remove_document_slot", "review_document_version", "staff_resolve_document_suggestion_v1"]);
  const [moved, removed, reviewed] = harness.calls.map((call) => call.args);
  assert.equal(moved.p_document_slot_id, importSlotId);
  assert.deepEqual([moved.p_label, moved.p_group_label, moved.p_kind_code, moved.p_group_code],
    ["Загранпаспорт", "Основные документы", "passport", "core"]);
  assert.deepEqual([removed.p_document_slot_id, removed.p_expected_version], [emptySlotId, "3"]);
  assert.deepEqual([reviewed.p_document_version_id, reviewed.p_decision], [versionId, "approved"]);
  assert.equal(new Set(harness.calls.map((call) => call.args.p_request_id)).size, 4, "every step has its own repeatable id");
  assert.ok(harness.revalidated.includes("/profile"));
});

test("the match is by kind code too: an empty item with another name of the same kind is filled", async () => {
  reset([importItem(), emptyPassport({ requirementLabel: "Паспорт (скан всех страниц)" })]);
  assert.equal((await accept("passport")).outcome, "saved");
  assert.equal(harness.calls[0].args.p_label, "Паспорт (скан всех страниц)");
  assert.equal(harness.calls[1].args.p_document_slot_id, emptySlotId);
});

test("an item of the same kind that already has a file asks the curator, as before, and nothing is written", async () => {
  for (const other of [
    emptyPassport({ status: "submitted", currentVersionId: "40800000-0000-4000-8000-000000000a02", currentVersionNumber: 1 }),
    emptyPassport({ status: "approved", currentVersionId: "40800000-0000-4000-8000-000000000a02", currentVersionNumber: 2, requirementLabel: "Паспорт" }),
  ]) {
    reset([importItem(), other]);
    assert.deepEqual(await accept("passport"), { outcome: "target_exists" });
    assert.deepEqual(harness.calls, []);
  }
  // Одного пункта с файлом достаточно, даже если рядом есть пустой.
  reset([importItem(), emptyPassport(), emptyPassport({ documentSlotId: "40800000-0000-4000-8000-000000000903", status: "approved",
    currentVersionId: "40800000-0000-4000-8000-000000000a03", currentVersionNumber: 1 })]);
  assert.equal((await accept("passport")).outcome, "target_exists");
  assert.deepEqual(harness.calls, []);
});

test("an empty item with something that would be lost on removal (a deadline, a next step, a link) is not taken over", async () => {
  for (const extra of [{ deadline: "2026-12-20T00:00:00Z" }, { nextAction: "Ждём скан" }, { caseLinks: [{ targetKind: "visa_case" }] }]) {
    reset([importItem(), emptyPassport(extra)]);
    assert.equal((await accept("passport")).outcome, "target_exists", JSON.stringify(extra));
    assert.deepEqual(harness.calls, []);
  }
});

test("no item of that kind: the file gets the kind name in the group of its kind (409), nothing is removed", async () => {
  reset([importItem(), emptyPassport()]);
  assert.equal((await accept("photo")).outcome, "saved");
  assert.deepEqual(names(), ["change_document_slot_metadata", "review_document_version", "staff_resolve_document_suggestion_v1"]);
  assert.deepEqual([harness.calls[0].args.p_kind_code, harness.calls[0].args.p_group_code, harness.calls[0].args.p_group_label],
    ["photo", "core", "Основные документы"]);
  reset([importItem()]);
  assert.equal((await accept("medical")).outcome, "saved");
  assert.deepEqual([harness.calls[0].args.p_group_code, harness.calls[0].args.p_group_label], ["admission", "Для поступления"]);
  // Повтор после обрыва: файл уже в группе своего вида под названием вида - переименования нет, только приём.
  reset([importItem({ requirementLabel: "Медицинская справка", groupLabel: "Для поступления", kindCode: "medical", groupCode: "admission" })]);
  assert.equal((await accept("medical")).outcome, "saved");
  assert.deepEqual(names(), ["review_document_version", "staff_resolve_document_suggestion_v1"]);
});

test("a failed removal leaves the file in place unaccepted, and a repeat removes the empty item and accepts the file", async () => {
  reset([importItem(), emptyPassport()]);
  harness.fail.add("remove_document_slot");
  assert.deepEqual(await accept("passport"), { outcome: "partly_saved" });
  assert.deepEqual(names(), ["change_document_slot_metadata", "remove_document_slot"]);
  const firstRemovalId = harness.calls[1].args.p_request_id;
  // Состояние после сбоя: пункт импорта уже под названием пустого пункта, пустой пункт ещё на месте.
  reset([importItem({ requirementLabel: "Загранпаспорт", groupLabel: "Основные документы", kindCode: "passport", groupCode: "core", version: 3 }),
    emptyPassport()]);
  assert.deepEqual(await accept("passport"), { outcome: "saved" });
  assert.deepEqual(names(), ["remove_document_slot", "review_document_version", "staff_resolve_document_suggestion_v1"]);
  assert.equal(harness.calls[0].args.p_request_id, firstRemovalId, "the repeat is the same command");
});

test("receipts and custom names are never folded into another item", async () => {
  reset([importItem(), item({ documentSlotId: emptySlotId, requirementLabel: "Справка о прописке", groupLabel: "Другое", groupCode: "other",
    status: "required", currentVersionId: null })]);
  assert.equal((await accept("other", "Справка о прописке")).outcome, "saved");
  assert.deepEqual(names(), ["change_document_slot_metadata", "review_document_version", "staff_resolve_document_suggestion_v1"]);
  assert.deepEqual([harness.calls[0].args.p_group_code, harness.calls[0].args.p_group_label], ["other", "Другое"]);
});
