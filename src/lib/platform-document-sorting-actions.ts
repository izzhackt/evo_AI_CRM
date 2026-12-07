"use server";

import { revalidatePath } from "next/cache";

import {
  acceptKindLabel, classifiedGroupCode, classifiedGroupLabel, confidenceBand, dedupeAppliesTo, isAcceptKindKey, isImportUnsortedGroup, isDocumentKindKey,
  isFinanceKind, matchStandardKindLabel, normalizeCustomDocumentLabel, type AcceptKindKey,
} from "./document-classification";
import { MAX_BULK_ACCEPT, sortingRequestId } from "./document-sorting-ids";
import { documentKindForLabel, isDocumentKindCode } from "./portal/document-catalog.ts";
import { isStaffPreview, staffCan, staffHasPermission } from "./platform-access.ts";
import { parsePlatformAdmissionsUuid } from "./platform-admissions";
import { requirePlatformStaffActor } from "./platform-guards";
import { getPlatformCaseDocumentWorkspace, type PlatformDocumentSlot } from "./platform-private-documents";
import { exactActionStringFields } from "./server/action-form-fields";
import { financeWritable, sendDocumentToFinance } from "./server/document-finance-handoff";
import { createSupabaseServerClient } from "./supabase/server";
import { readCaseDocumentSuggestions } from "./v3/document-suggestions-source";

// «Принять» файл из amoCRM как вид документа (миграция 333): перенос в пункт чек-листа и одобрение делают СУЩЕСТВУЮЩИЕ команды
// с их правами (change_document_slot_metadata: document.manage; review_document_version: documents.write), затем решение
// куратора записывается отдельно от подсказки ИИ. Идентификаторы команд выводятся из версии файла и вида, поэтому повтор
// после обрыва ничего не двоит.
//
// 07.12.2026 (владелец): «если существующий пункт пустой, CRM сама кладёт туда файл; если в пункте уже есть файл, спрашивает
// куратора, как сейчас». Пункт того же документа ищется по коду вида (406) или по названию. Версию файла между пунктами не
// переносим: на неё ссылаются хранилище, проверка на вирусы, решения и подсказки ИИ (27 внешних ключей). Вместо этого пункт
// импорта принимает название, группу и коды пустого пункта, а пустой пункт убирается той же мягкой командой, что «Не нужное».
// Для куратора итог тот же: один пункт с этим названием в той же группе, файл в нём принят.

export type DocumentSortingOutcome =
  | "saved" | "decision_not_recorded" | "invalid" | "forbidden" | "stale" | "target_exists" | "file_unavailable" | "partly_saved" | "unavailable"
  | "finance_forbidden" | "finance_failed";
export type DocumentSortingResult = Readonly<{ outcome: DocumentSortingOutcome }>;
export type DocumentSortingBulkResult = Readonly<{ outcome: "done" | "invalid" | "forbidden" | "unavailable"; accepted: number; failed: number; skipped: number; unrecorded: number }>;


/** Пустой пункт можно занять файлом из импорта: без файла и без того, что пропало бы при его удалении (связи, срок, следующий шаг). */
function fillableEmptyItem(item: PlatformDocumentSlot): boolean {
  return item.status === "required" && item.currentVersionId === null && item.intentKind === "custom"
    && item.caseLinks.length === 0 && item.deadline === null && item.nextAction === null;
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function errorOutcome(error: unknown): DocumentSortingOutcome {
  if (!record(error)) return "unavailable";
  const message = typeof error.message === "string" ? error.message : "";
  if (error.code === "PT409" || message === "document_slot_version_conflict"
    || message === "Only the current submitted document version can be reviewed" || message === "Removed document slots are immutable") return "stale";
  if (message === "Approval requires verified integrity and clean malware state" || message === "A verified ClamAV proof is required for approval") return "file_unavailable";
  if (error.code === "42501") return "forbidden";
  if (error.code === "22023") return "invalid";
  return "unavailable";
}

type Client = Awaited<ReturnType<typeof createSupabaseServerClient>>;
type Actor = Awaited<ReturnType<typeof requirePlatformStaffActor>>;

async function resolveDecision(actor: Actor, client: Client, studentCaseId: string, versionId: string, kind: AcceptKindKey, requestKind: string): Promise<boolean> {
  // Запись решения: один повтор (тот же идентификатор, повтор безопасен).
  for (let attempt = 0; attempt < 2; attempt++) {
    const resolved = await client.schema("platform").rpc("staff_resolve_document_suggestion_v1", {
      p_organization_id: actor.organizationId, p_student_case_id: studentCaseId, p_document_version_id: versionId, p_kind_key: kind,
      p_request_id: sortingRequestId(versionId, requestKind, "resolve"),
    });
    if (!resolved.error && record(resolved.data) && typeof resolved.data.resolution === "string") return true;
  }
  return false;
}

async function acceptOne(
  actor: Actor, client: Client, studentCaseId: string, slotId: string, versionId: string, requestedKind: AcceptKindKey, requestedLabel: string | null = null,
): Promise<DocumentSortingOutcome> {
  // «Другое…» с названием стандартного вида («Паспорт», «passport», «Чек»…) - это сам этот вид: те же правила, что при выборе из списка
  // (повтор пункта с таким названием, деньги, право). Второй документ под своей подписью не заводится. Сведение делается здесь, в
  // единственном месте приёма, а не в форме: клиент не может его обойти.
  const standard = requestedKind === "other" && requestedLabel !== null ? matchStandardKindLabel(requestedLabel) : null;
  const kind: AcceptKindKey = standard ?? requestedKind;
  const customLabel = standard ? null : requestedLabel;
  const label = kind === "other" ? customLabel : acceptKindLabel(kind);
  if (kind !== "not_needed" && !label) return "invalid";
  // Договор уходит в «Деньги» с теми же правами, что у загрузки там (can_write блока 189). Нет права - приём отказывает целиком,
  // до любых изменений: молчаливого пропуска нет. «Чек» сюда не входит: отправка чека в список «Чеки ждут оплату» - действие с
  // документом (право разбора файлов, его держит команда базы record_pending_receipt_v1), а ПРИВЯЗКА к оплате остаётся денежным действием
  // (allocate_pending_receipt_v1: право записи оплаты дела).
  if (kind === "contract" && !(await financeWritable(client, actor.organizationId, studentCaseId))) return "finance_forbidden";
  const workspace = await getPlatformCaseDocumentWorkspace(actor, studentCaseId, { client });
  if (workspace.caseState !== "active") return "forbidden";
  const slot = workspace.slots.find((item) => item.documentSlotId === slotId);
  if (!slot || slot.currentVersionId !== versionId) return "stale";
  // requestKind различает названия «Другое…»: другое название - другая команда, тот же - безопасный повтор.
  const requestKind = kind === "other" ? `other:${label}` : kind;

  if (kind === "not_needed") {
    // «Не нужное»: решение записывается, пункт скрывается мягким удалением (removed_at); файл остаётся в архиве удалённых пунктов.
    if (slot.intentKind !== "custom" || !isImportUnsortedGroup(slot.groupLabel) || slot.status !== "submitted") return "stale";
    if (!(await resolveDecision(actor, client, studentCaseId, versionId, kind, requestKind))) return "unavailable";
    const removed = await client.schema("platform").rpc("remove_document_slot", {
      p_organization_id: actor.organizationId, p_student_case_id: studentCaseId, p_document_slot_id: slotId, p_expected_version: String(slot.version),
      p_reason: "Отмечено как не нужное при разборе файлов", p_request_id: sortingRequestId(versionId, requestKind, "metadata"),
    });
    return removed.error ? errorOutcome(removed.error) : "saved";
  }

  // Код вида пункта: выбранный вид или, для «Другое…», вид с точно таким названием в каталоге.
  const kindCode = isDocumentKindCode(kind) ? kind : documentKindForLabel(label ?? "");
  // Пункты того же документа (по коду вида или по названию). Виды, которых по природе несколько (чек об оплате, договор, своё
  // название), не сводятся: у них одинаковые названия - обычное дело.
  const sameDocument = dedupeAppliesTo(kind)
    ? workspace.slots.filter((item) => item.documentSlotId !== slotId
      && (item.requirementLabel === label || (kindCode !== null && item.kindCode === kindCode)))
    : [];
  // Уже разобран (повтор после обрыва): пункт вне группы разбора с названием этого вида или названием пустого пункта, который он занял.
  const relabelled = (slot.requirementLabel === label && slot.groupLabel === classifiedGroupLabel(kindCode))
    || (dedupeAppliesTo(kind) && !isImportUnsortedGroup(slot.groupLabel) && kindCode !== null && slot.kindCode === kindCode);
  let emptyItem: PlatformDocumentSlot | null = null;
  if (!relabelled) {
    // Только ещё не разобранный пользовательский пункт группы разбора импорта «На проверке».
    if (slot.intentKind !== "custom" || !isImportUnsortedGroup(slot.groupLabel) || slot.status !== "submitted") return "stale";
    // Пункт того же документа уже с файлом: второго «Паспорта» не заводим и файл в чужой пункт молча не вливаем - куратор сам
    // решает, какой файл оставить. Пустой пункт файл занимает.
    if (sameDocument.some((item) => !fillableEmptyItem(item))) return "target_exists";
    emptyItem = sameDocument[0] ?? null;
  } else {
    // Повтор после обрыва между переименованием и удалением: остался пустой пункт с тем же названием и группой - убираем его.
    emptyItem = sameDocument.find((item) => fillableEmptyItem(item)
      && item.requirementLabel === slot.requirementLabel && item.groupLabel === slot.groupLabel) ?? null;
  }
  // Договор / чек: сначала «Деньги». Сбой здесь - файл ещё в списке разбора, повтор безопасен (имя объекта и запись вычислены из версии).
  if (isFinanceKind(kind)) {
    const handoff = await sendDocumentToFinance({ organizationId: actor.organizationId, membershipId: actor.membershipId }, studentCaseId, versionId, kind);
    if (handoff !== "ok") return "finance_failed";
  }
  if (!relabelled) {
    // Пустой пункт есть - файл встаёт на его место: его название, группа и коды. Иначе - название вида в группе этого вида (409: «Основные документы», «Для поступления»…).
    const moved = await client.schema("platform").rpc("change_document_slot_metadata", {
      p_organization_id: actor.organizationId, p_student_case_id: studentCaseId, p_document_slot_id: slotId,
      p_label: emptyItem ? emptyItem.requirementLabel : label, p_group_label: emptyItem ? emptyItem.groupLabel : classifiedGroupLabel(kindCode),
      p_expected_version: String(slot.version),
      p_reason: emptyItem ? "Файл из импорта положен в пустой пункт чек-листа" : "Файл из amoCRM разобран по чек-листу",
      p_request_id: sortingRequestId(versionId, requestKind, "metadata"),
      // 407: коды вида и группы пишутся вместе с названием; «Другое…» получает код только по точному названию вида.
      p_kind_code: emptyItem ? emptyItem.kindCode ?? kindCode : kindCode,
      p_group_code: emptyItem ? emptyItem.groupCode : classifiedGroupCode(kindCode),
    });
    if (moved.error) return errorOutcome(moved.error);
  }
  if (emptyItem) {
    // Пустой пункт больше не нужен: файл уже лежит под его названием. Мягкое удаление, как у «Не нужное»; повтор безопасен.
    // Сбой здесь - файл уже на месте, но не принят: повтор уберёт пустой пункт и примет файл.
    const removed = await client.schema("platform").rpc("remove_document_slot", {
      p_organization_id: actor.organizationId, p_student_case_id: studentCaseId, p_document_slot_id: emptyItem.documentSlotId,
      p_expected_version: String(emptyItem.version), p_reason: "Файл из импорта положен в этот пункт",
      p_request_id: sortingRequestId(versionId, requestKind, "fill"),
    });
    if (removed.error) return "partly_saved";
  }
  if (slot.status !== "approved") {
    const reviewed = await client.schema("platform").rpc("review_document_version", {
      p_organization_id: actor.organizationId, p_document_version_id: versionId, p_decision: "approved", p_reason: null,
      p_request_id: sortingRequestId(versionId, requestKind, "review"),
    });
    // Перенос уже выполнен: файл лежит в нужном пункте «На проверке», его можно принять обычной кнопкой строки.
    if (reviewed.error) return errorOutcome(reviewed.error) === "file_unavailable" ? "file_unavailable" : "partly_saved";
  }
  // Файл уже перенесён и принят, поэтому неудача записи решения - не откат, а отдельный итог «принят, отметка не записалась».
  return (await resolveDecision(actor, client, studentCaseId, versionId, kind, requestKind)) ? "saved" : "decision_not_recorded";
}

function allowed(actor: Actor): boolean {
  return !isStaffPreview(actor) && staffHasPermission(actor, "document.manage") && staffCan(actor, "documents.write");
}
function revalidate(): void {
  revalidatePath("/profile");
  revalidatePath("/main");
  revalidatePath("/knowledge");
}

/** Один файл: «Принять как …» или выбор другого вида. */
export async function acceptDocumentKindAction(form: FormData): Promise<DocumentSortingResult> {
  const actor = await requirePlatformStaffActor();
  if (!allowed(actor)) return { outcome: "forbidden" };
  const fields = exactActionStringFields(form, ["student_case_id", "document_slot_id", "document_version_id", "kind_key", "custom_label"]);
  if (!fields) return { outcome: "invalid" };
  const caseId = parsePlatformAdmissionsUuid(fields.get("student_case_id")?.trim() ?? "");
  const slotId = parsePlatformAdmissionsUuid(fields.get("document_slot_id")?.trim() ?? "");
  const versionId = parsePlatformAdmissionsUuid(fields.get("document_version_id")?.trim() ?? "");
  const kind = fields.get("kind_key")?.trim() ?? "";
  if (!caseId || !slotId || !versionId || !isAcceptKindKey(kind)) return { outcome: "invalid" };
  // Своё название только у «Другое…»: обрезка, 1–120 знаков, без управляющих символов. У других видов поле должно быть пустым.
  const rawLabel = fields.get("custom_label") ?? "";
  const customLabel = kind === "other" ? normalizeCustomDocumentLabel(rawLabel) : null;
  if (kind === "other" ? customLabel === null : rawLabel !== "") return { outcome: "invalid" };
  try {
    const client = await createSupabaseServerClient();
    const outcome = await acceptOne(actor, client, caseId, slotId, versionId, kind, customLabel);
    if (outcome === "saved" || outcome === "partly_saved" || outcome === "decision_not_recorded") revalidate();
    return { outcome };
  } catch {
    return { outcome: "unavailable" };
  }
}

/**
 * «Принять все уверенные»: только файлы, которые куратор видел в списке (version_ids), и только те, что СЕЙЧАС подсказаны
 * в полосе «уверенно» (подсказки перечитываются: без согласия студента их нет). Остальное не трогается.
 */
export async function acceptConfidentDocumentKindsAction(form: FormData): Promise<DocumentSortingBulkResult> {
  const none = (outcome: DocumentSortingBulkResult["outcome"]): DocumentSortingBulkResult => ({ outcome, accepted: 0, failed: 0, skipped: 0, unrecorded: 0 });
  const actor = await requirePlatformStaffActor();
  if (!allowed(actor)) return none("forbidden");
  const fields = exactActionStringFields(form, ["student_case_id", "version_ids"]);
  if (!fields) return none("invalid");
  const caseId = parsePlatformAdmissionsUuid(fields.get("student_case_id")?.trim() ?? "");
  const ids = (fields.get("version_ids") ?? "").split(",").map((item) => parsePlatformAdmissionsUuid(item.trim()));
  if (!caseId || ids.length < 1 || ids.length > MAX_BULK_ACCEPT || ids.some((id) => id === null) || new Set(ids).size !== ids.length) return none("invalid");
  try {
    const suggestions = await readCaseDocumentSuggestions(actor, caseId);
    if (!suggestions) return none("unavailable");
    const client = await createSupabaseServerClient();
    let accepted = 0; let failed = 0; let skipped = 0; let unrecorded = 0;
    for (const id of ids as string[]) {
      const item = suggestions.aiAllowed ? suggestions.items.find((entry) => entry.documentVersionId === id) : undefined;
      if (!item || item.kind === "other" || !isDocumentKindKey(item.kind) || confidenceBand(item.kind, item.confidence) !== "confident") { skipped++; continue; }
      const outcome = await acceptOne(actor, client, caseId, item.documentSlotId, id, item.kind);
      if (outcome === "saved") accepted++;
      else if (outcome === "decision_not_recorded") { accepted++; unrecorded++; }
      else failed++;
    }
    if (accepted > 0) revalidate();
    return { outcome: "done", accepted, failed, skipped, unrecorded };
  } catch {
    return none("unavailable");
  }
}
