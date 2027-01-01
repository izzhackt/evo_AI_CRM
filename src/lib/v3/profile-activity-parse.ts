/**
 * Разбор ответа `platform.staff_student_case_activity` (журнал дела, 132 → 388) в события «Истории». Чистая функция без
 * server-only и без Supabase: её вызывает `readProfileActivity`, а тест кормит её ответом той же формы. Что-то не так в
 * ответе — ошибка «История дела сейчас недоступна», а не догадка.
 */
import type { ProfileEvent } from "../../components/staff/profile/types.ts";
import { parseCaseDirectionChange } from "../platform-case-direction-change.ts";
import { parseCaseClosureDetail, parseCaseStageChange } from "../platform-case-event-detail.ts";
import { parseCaseDocumentDetail, parseCaseEventAuthor } from "../platform-case-history-detail.ts";
import { isCasePaymentAction, parseCasePaymentDetail } from "../platform-case-payment-detail.ts";
import { journalEvent } from "./wording.ts";

export type ProfileActivityCursor = Readonly<{ at: string; id: string }>;
export type ProfileActivityPage = Readonly<{ events: readonly ProfileEvent[]; nextCursor: ProfileActivityCursor | null }>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
const DATE = new Intl.DateTimeFormat("ru-RU", {
  day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
  timeZone: "Asia/Bishkek",
});
const FIELDS = new Set(["status", "priority", "due_at", "due_on", "assignee_membership_id"]);
// Смена направления несёт одно лишнее поле потока, и только она: сервер сводит его
// до кодов пяти направлений, неизвестный код приходит пустым и не показывается.
const DIRECTION_ACTION = "case.direction.set";
const DIRECTION_KEY = "direction_change";
// Записанный платёж (376), «Удалить» и «Вернуть» строки оплаты (505) несут сумму и название обязательства — только в строке «Деньги».
const PAYMENT_KEY = "payment_detail";
// Автор (388) — у каждого события, кроме событий документов у читателя без права на документы; документ (388) —
// время, название и решение — только у событий документов и только у читателя с правом на документы.
const AUTHOR_KEY = "author";
const DOCUMENT_KEY = "document_detail";
// Перенос по доске несёт коды этапов, закрытие дела — код итога; читаются только у своего действия, остальное не мешает.
const STAGE_KEY = "stage_change";
const CLOSURE_KEY = "closure_detail";
export const PROFILE_ACTIVITY_PAGE_SIZE = 50;

export function parseProfileActivityCursor(at: string, id: string): ProfileActivityCursor | null {
  return TIMESTAMP.test(at) && Number.isFinite(Date.parse(at)) && UUID.test(id)
    ? Object.freeze({ at, id }) : null;
}

function fail(): never { throw new Error("История дела сейчас недоступна."); }
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return fail();
  return value as Record<string, unknown>;
}
function isPlainObject(value: unknown): boolean {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
function uuid(value: unknown): string {
  if (typeof value !== "string" || !UUID.test(value)) return fail();
  return value;
}
const has = (row: Record<string, unknown>, key: string) => Object.prototype.hasOwnProperty.call(row, key);

/** Одна страница журнала дела. `organizationId` и `studentCaseId` — чьё дело спрашивали: чужой ответ — ошибка. */
export function parseProfileActivityPage(data: unknown, organizationId: string, studentCaseId: string): ProfileActivityPage {
  const page = object(data);
  if (page.organization_id !== organizationId || page.student_case_id !== studentCaseId
    || !Array.isArray(page.events) || page.events.length > PROFILE_ACTIVITY_PAGE_SIZE) return fail();
  const seen = new Set<string>();
  const events = page.events.map((value: unknown): ProfileEvent => {
    const row = object(value);
    const id = uuid(row.id);
    const targetId = uuid(row.target_id);
    if (seen.has(id)) return fail();
    seen.add(id);
    if (typeof row.action !== "string" || !journalEvent(row.action)) return fail();
    if (!Array.isArray(row.changed_fields) || row.changed_fields.some((field) => !FIELDS.has(field))) return fail();
    const fields = [...new Set(row.changed_fields as string[])];
    const kind = row.target_kind;
    if (!["overview", "documents", "money", "task", "conversation"].includes(String(kind))) return fail();
    // Время события документа сервер кладёт в `document_detail` (388), а `occurred_at` у него — null, как с 132.
    if ((kind === "documents") !== (row.occurred_at === null)) return fail();
    const carriesDirection = has(row, DIRECTION_KEY);
    if (carriesDirection !== (row.action === DIRECTION_ACTION)) return fail();
    if (carriesDirection && row[DIRECTION_KEY] !== null && !isPlainObject(row[DIRECTION_KEY])) return fail();
    const directionChange = carriesDirection ? parseCaseDirectionChange(row[DIRECTION_KEY]) : null;
    // До 376 поля нет вовсе — строка остаётся «Платёж записан»; у другого действия оно — ошибка ответа.
    const carriesPayment = has(row, PAYMENT_KEY);
    if (carriesPayment && (!isCasePaymentAction(row.action) || kind !== "money")) return fail();
    if (carriesPayment && row[PAYMENT_KEY] !== null && !isPlainObject(row[PAYMENT_KEY])) return fail();
    const paymentDetail = carriesPayment ? parseCasePaymentDetail(row[PAYMENT_KEY]) : null;
    // До 388 автора нет вовсе; null — автор неизвестен; объект незнакомого вида — тоже не называется.
    const carriesAuthor = has(row, AUTHOR_KEY);
    if (carriesAuthor && row[AUTHOR_KEY] !== null && !isPlainObject(row[AUTHOR_KEY])) return fail();
    const author = carriesAuthor ? parseCaseEventAuthor(row[AUTHOR_KEY]) : undefined;
    const carriesDocument = has(row, DOCUMENT_KEY);
    if (carriesDocument && (kind !== "documents" || !carriesAuthor)) return fail();
    const documentDetail = carriesDocument ? parseCaseDocumentDetail(row[DOCUMENT_KEY]) : null;
    if (carriesDocument && !documentDetail) return fail();
    const stageChange = row.action === "case.pipeline.move" ? parseCaseStageChange(row[STAGE_KEY]) : null;
    const closure = row.action === "case.lifecycle.change" ? parseCaseClosureDetail(row[CLOSURE_KEY]) : null;
    const timestamp = row.occurred_at;
    if (timestamp !== null && (typeof timestamp !== "string"
      || !parseProfileActivityCursor(timestamp, id))) return fail();
    // Задача открывается на «Задачах», как из списков дела: там у выполненной есть результат и «Вернуть», а в панели
    // «Календаря» их нет.
    const query = kind === "task"
      ? new URLSearchParams({ case: studentCaseId, task: targetId, kind: "case" })
      : kind === "conversation"
        ? new URLSearchParams({ conversation: targetId })
        : new URLSearchParams({ case: studentCaseId, tab: String(kind) });
    return Object.freeze({
      id, transition: row.action, role: "", at: timestamp === null ? null : DATE.format(new Date(timestamp as string)),
      href: `${kind === "task" ? "/tasks" : kind === "conversation" ? "/inbox" : "/profile"}?${query}`,
      changedFields: fields,
      targetKind: kind as NonNullable<ProfileEvent["targetKind"]>,
      occurredAt: timestamp as string | null,
      targetId,
      ...(directionChange ? { directionChange } : {}),
      ...(paymentDetail ? { paymentDetail } : {}),
      ...(author !== undefined ? { author } : {}),
      ...(documentDetail ? { documentDetail } : {}),
      ...(stageChange ? { stageChange } : {}),
      ...(closure ? { closure } : {}),
    });
  });
  let nextCursor: ProfileActivityCursor | null = null;
  if (page.next_cursor !== null) {
    const next = object(page.next_cursor);
    nextCursor = typeof next.at === "string" && typeof next.id === "string"
      ? parseProfileActivityCursor(next.at, next.id) : null;
    if (!nextCursor || events.length !== PROFILE_ACTIVITY_PAGE_SIZE || events.at(-1)?.id !== nextCursor.id) return fail();
  }
  return Object.freeze({ events: Object.freeze(events), nextCursor });
}
