import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

/*
 * Серверные действия чек-листа дела (пункт, изменение, удаление, связь, базовый чек-лист): организация из сессии, право
 * document.manage до RPC, строгий вход, точная квитанция, обновление страниц только после подтверждённой записи.
 * С 407 (07.12.2026) «Новый документ» и «Изменить» принимают вид из каталога или «Другое…» со своим названием и код
 * группы; свободного названия группы нет. Supabase, сессия и next/cache подменены; сами команды проверяют SQL-наборы
 * supabase/tests/platform_dynamic_document_checklists.sql и platform_document_slot_codes_write.sql.
 */
const root = new URL("../src/lib/", import.meta.url);
const moduleUrl = (source) => `data:text/javascript,${encodeURIComponent(source)}`;
const harness = { actor: null, calls: [], revalidated: [], respond: null };
globalThis.__checklistActionHarness = harness;
registerHooks({ resolve(specifier, context, next) {
  const parent = context.parentURL ?? "";
  if (parent.endsWith("/platform-document-checklist-actions.ts")) {
    if (specifier === "./platform-guards") return { shortCircuit: true, url: moduleUrl("export async function requirePlatformStaffActor(){return globalThis.__checklistActionHarness.actor;}") };
    if (specifier === "next/cache") return { shortCircuit: true, url: moduleUrl("export function revalidatePath(...args){globalThis.__checklistActionHarness.revalidated.push(args);}") };
    if (specifier === "./supabase/server") return { shortCircuit: true, url: moduleUrl("export async function createSupabaseServerClient(){return {schema(schema){return {async rpc(name,args){const h=globalThis.__checklistActionHarness;h.calls.push({schema,name,args});return h.respond(name,args);}}}};}") };
  }
  if (parent.startsWith(root.href) && /^\.\.?\//.test(specifier) && !/\.[cm]?[jt]sx?$|\.json$/.test(specifier)) {
    return next(`${specifier}.ts`, context);
  }
  return next(specifier, context);
} });
const actions = await import("../src/lib/platform-document-checklist-actions.ts");

const organizationId = "40700000-0000-4000-8000-000000000001";
const studentCaseId = "40700000-0000-4000-8000-000000000801";
const slotId = "40700000-0000-4000-8000-000000000901";
const requestId = "40700000-0000-4000-8000-000000000501";
const idle = { status: "idle", requestId, documentSlotId: null, version: null };

function reset({ role = "admin", permissions = [], preview = null } = {}) {
  harness.actor = { systemRole: role, permissionKeys: permissions, assignments: [], presentationRole: preview, organizationId };
  harness.calls = [];
  harness.revalidated = [];
  harness.respond = (name, args) => ({ data: receipt(name, args), error: null });
}
function receipt(name, args) {
  if (name === "create_custom_document_slot") {
    return { organization_id: args.p_organization_id, student_case_id: args.p_student_case_id, document_slot_id: slotId,
      document_requirement_id: null, requirement_label: args.p_label, group_label: args.p_group_label, intent_kind: "custom",
      slot_status: "required", version: "1", request_id: args.p_request_id };
  }
  if (name === "change_document_slot_metadata") {
    return { organization_id: args.p_organization_id, student_case_id: args.p_student_case_id, document_slot_id: args.p_document_slot_id,
      document_requirement_id: null, requirement_label: args.p_label, group_label: args.p_group_label, intent_kind: "custom",
      slot_status: "required", expected_version: args.p_expected_version, version: String(Number(args.p_expected_version) + 1),
      changed_at: "2026-12-07T10:00:00Z", request_id: args.p_request_id };
  }
  if (name === "remove_document_slot") {
    return { organization_id: args.p_organization_id, student_case_id: args.p_student_case_id, document_slot_id: args.p_document_slot_id,
      intent_kind: "custom", expected_version: args.p_expected_version, version: String(Number(args.p_expected_version) + 1),
      removed_at: "2026-12-07T10:00:00Z", removal_reason: args.p_reason, request_id: args.p_request_id };
  }
  throw new Error(`unexpected RPC ${name}`);
}
function form(fields) {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}
const create = (fields) => actions.createPlatformCustomDocumentSlotAction(idle,
  form({ student_case_id: studentCaseId, request_id: requestId, ...fields }));
const change = (fields) => actions.changePlatformDocumentSlotMetadataAction(idle,
  form({ student_case_id: studentCaseId, document_slot_id: slotId, expected_version: "3", reason: "Обновление пункта", request_id: requestId, ...fields }));

test("a catalog kind becomes an item with the kind label, its codes and the group label", async () => {
  reset();
  const state = await create({ kind: "bank_statement", label: "", group: "additional" });
  assert.equal(state.status, "saved");
  assert.equal(state.documentSlotId, slotId);
  assert.equal(state.version, "1");
  assert.deepEqual(harness.calls, [{ schema: "platform", name: "create_custom_document_slot", args: {
    p_organization_id: organizationId, p_student_case_id: studentCaseId, p_label: "Справка из банка",
    p_group_label: "Дополнительные документы", p_request_id: requestId, p_kind_code: "bank_statement", p_group_code: "additional" } }]);
  assert.deepEqual(harness.revalidated, [["/profile"], ["/knowledge"]]);
});

test("a country list item keeps its own label; «Другое…» keeps the typed name and gets a code only for an exact kind name", async () => {
  reset();
  assert.equal((await create({ kind: "study_certificate", label: "Справка с места учёбы, если сейчас учитесь", group: "if_studying" })).status, "saved");
  assert.equal((await create({ kind: "other", label: "  Справка о прописке ", group: "additional" })).status, "saved");
  assert.equal((await create({ kind: "other", label: "Загранпаспорт", group: "required" })).status, "saved");
  assert.deepEqual(harness.calls.map(({ args }) => [args.p_label, args.p_kind_code, args.p_group_code, args.p_group_label]), [
    ["Справка с места учёбы, если сейчас учитесь", "study_certificate", "if_studying", "Если сейчас учитесь"],
    ["Справка о прописке", null, "additional", "Дополнительные документы"],
    ["Загранпаспорт", "passport", "required", "Обязательные документы"],
  ]);
});

test("unknown kinds, free group names, the import group, a label of another kind and loose fields are refused before any RPC", async () => {
  reset();
  for (const fields of [
    { kind: "visa_photo", label: "", group: "additional" },
    { kind: "bank_statement", label: "", group: "Дополнительные документы" },
    { kind: "bank_statement", label: "", group: "import_unsorted" },
    { kind: "bank_statement", label: "Загранпаспорт", group: "required" },
    { kind: "bank_statement", label: "Выписка за полгода", group: "required" },
    { kind: "other", label: "   ", group: "additional" },
    { kind: "other", label: "Справка\u0007", group: "additional" },
    { kind: "other", label: "x".repeat(501), group: "additional" },
    { label: "Справка из банка", group: "additional" },
    { kind: "bank_statement", label: "", group: "additional", group_label: "Дополнительные документы" },
  ]) {
    const state = await create(fields);
    assert.equal(state.status, "invalid", JSON.stringify(fields));
  }
  assert.equal(harness.calls.length, 0);
  assert.equal(harness.revalidated.length, 0);
});

test("role preview and staff without document.manage stop before any RPC", async () => {
  for (const actor of [{ preview: "sales" }, { role: "staff", permissions: ["case.read.full"] }]) {
    reset(actor);
    assert.equal((await create({ kind: "photo", label: "", group: "required" })).status, "forbidden");
    assert.equal((await change({ kind: "photo", label: "", group: "required" })).status, "forbidden");
    assert.equal(harness.calls.length, 0);
  }
  reset({ role: "staff", permissions: ["document.manage"] });
  assert.equal((await create({ kind: "photo", label: "", group: "required" })).status, "saved");
});

test("a receipt that does not match the request is not reported as saved, and database errors map to safe statuses", async () => {
  reset();
  harness.respond = (name, args) => ({ data: { ...receipt(name, args), group_label: "Документы студента" }, error: null });
  assert.equal((await create({ kind: "photo", label: "", group: "required" })).status, "unavailable");
  harness.respond = (name, args) => ({ data: { ...receipt(name, args), kind_code: "photo" }, error: null });
  assert.equal((await create({ kind: "photo", label: "", group: "required" })).status, "unavailable");
  assert.equal(harness.revalidated.length, 0);
  for (const [error, status] of [
    [{ code: "22023", message: "Document kind or group code is not in the catalog" }, "invalid"],
    [{ code: "42501", message: "Student case is unavailable" }, "forbidden"],
    [{ code: "PT409", message: "document_slot_version_conflict" }, "stale"],
    [{ code: "XX000", message: "private provider detail" }, "unavailable"],
  ]) {
    harness.respond = () => ({ data: null, error });
    const state = await change({ kind: "photo", label: "", group: "required" });
    assert.equal(state.status, status);
    if (status === "stale") assert.notEqual(state.requestId, requestId);
  }
});

test("changing an item keeps a known label of the same kind, writes the codes and checks the increment", async () => {
  reset();
  const state = await change({ kind: "language_certificate", label: "Сертификат по языку (HSK, IELTS или TOEFL)", group: "if_available" });
  assert.deepEqual({ status: state.status, version: state.version }, { status: "saved", version: "4" });
  assert.deepEqual(harness.calls[0].args, { p_organization_id: organizationId, p_student_case_id: studentCaseId, p_document_slot_id: slotId,
    p_label: "Сертификат по языку (HSK, IELTS или TOEFL)", p_group_label: "Если есть", p_expected_version: "3",
    p_reason: "Обновление пункта", p_request_id: requestId, p_kind_code: "language_certificate", p_group_code: "if_available" });
  harness.respond = (name, args) => ({ data: { ...receipt(name, args), version: "5" }, error: null });
  assert.equal((await change({ kind: "other", label: "Своё название", group: "additional" })).status, "unavailable");
  assert.equal((await change({ kind: "language_certificate", label: "Сертификат", group: "if_available" })).status, "invalid");
  assert.equal((await change({ kind: "photo", label: "", group: "required", expected_version: "0" })).status, "invalid");
});

test("removing an item still binds the session organization and checks the receipt", async () => {
  reset();
  const state = await actions.removePlatformDocumentSlotAction(idle, form({ student_case_id: studentCaseId, document_slot_id: slotId,
    expected_version: "2", reason: "Удаление пункта", request_id: requestId }));
  assert.deepEqual({ status: state.status, version: state.version }, { status: "saved", version: "3" });
  assert.equal(harness.calls[0].name, "remove_document_slot");
  assert.equal(harness.calls[0].args.p_organization_id, organizationId);
});
