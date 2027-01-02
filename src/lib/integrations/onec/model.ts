/**
 * Общая модель обмена с 1С: контрагент, договор, оплата, возврат — и что с записью сделать (добавить, изменить, отменить).
 * Записи и различия с прошлой выгрузкой готовит база (миграция выгрузки в 1С); здесь их строгий разбор. Лишние ключи ответа
 * терпим, обязательные поля строгие: ответ другой формы — ошибка, а не пустой файл.
 */
export type OnecRecordType = "counterparty" | "contract" | "payment" | "refund";
export type OnecAction = "new" | "changed" | "cancelled";

export type OnecItem = Readonly<{
  type: OnecRecordType;
  /** Постоянный ключ записи в CRM: по нему 1С и журнал узнают её при повторной выгрузке. */
  key: string;
  action: OnecAction;
  name: string | null; phone: string | null; parentName: string | null; parentPhone: string | null;
  number: string | null; date: string | null; currency: string | null; amountMinor: number | null;
  country: string | null; withdrawn: boolean; purpose: string | null; contractKey: string | null; counterpartyKey: string | null;
  counterpartyName: string | null; contractNumber: string | null;
}>;
export type OnecBatch = Readonly<{ batchId: string; periodFrom: string; periodTo: string; createdAt: string; items: readonly OnecItem[] }>;
export type OnecPending = Readonly<{ type: OnecRecordType; action: OnecAction; count: number }>;
/**
 * Почему запись не вошла в файл: она может быть теми же деньгами или тем же человеком, что и другая (телефон родителя, лид,
 * телефон, имя, та же сумма, та же цена договора, повтор, несколько похожих платежей, не сошедшаяся сумма, цена не как в деле,
 * строку связали с другим учеником) — или у оплаты нет даты или валюты.
 */
export type OnecHeldReason = "parent" | "lead" | "phone" | "name" | "amount" | "contract" | "repeat" | "several" | "money" | "price"
  | "relinked" | "counted" | "incomplete";
export type OnecHeld = Readonly<{
  /** Что ждёт и на что это похоже: ссылки базы, ими же отвечают «Это разное». */
  a: string; b: string;
  reason: OnecHeldReason;
  /** Откуда то, что не вошло в файл: из «Отчёта продаж» или из дела. */
  side: "report" | "case";
  name: string | null; otherName: string | null; caseId: string | null;
  /** Платёж, на который похоже (когда похоже на платёж). */
  otherCurrency: string | null; otherAmountMinor: number | null; otherDate: string | null;
  records: readonly Readonly<{ type: OnecRecordType; currency: string | null; amountMinor: number | null; count: number }>[];
}>;
export type OnecPastFile = Readonly<{ batchId: string; periodFrom: string; periodTo: string; createdAt: string; by: string | null; rows: number }>;
export type OnecStatus = Readonly<{
  today: string;
  /** С какой даты ведётся учёт; null — ещё не выгружали. */
  firstFrom: string | null;
  last: Readonly<{ batchId: string; periodTo: string; createdAt: string; by: string | null }> | null;
  /** Что изменилось с прошлой выгрузки; null — ещё не выгружали. */
  pending: readonly OnecPending[] | null;
  /** Не вошло в файл; в списке не больше 500 строк, всего — `heldCount`. */
  held: readonly OnecHeld[];
  heldCount: number;
  /** Прошлые файлы, новые сверху, не больше 12. */
  batches: readonly OnecPastFile[];
}>;

function fail(): never { throw new Error("1C export answer is unavailable."); }
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : fail();
const list = (value: unknown, max: number): Record<string, unknown>[] =>
  Array.isArray(value) && value.length <= max ? value.map(record) : fail();
const oneOf = <T extends string>(value: unknown, values: readonly T[]): T => values.includes(value as T) ? value as T : fail();
const text = (value: unknown): string => typeof value === "string" && value.length <= 1000 ? value : fail();
const optional = (value: unknown): string | null => value === null || value === undefined ? null : text(value);
const day = (value: unknown): string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/u.test(value) ? value : fail();
const stamp = (value: unknown): string => typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : fail();
const uuid = (value: unknown): string =>
  typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(value) ? value : fail();
const amount = (value: unknown): number | null =>
  value === null || value === undefined ? null : typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : fail();
const ref = (value: unknown): string =>
  typeof value === "string" && /^(row|case|sale|extra|event):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(value) ? value : fail();

const TYPES = ["counterparty", "contract", "payment", "refund"] as const;
const ACTIONS = ["new", "changed", "cancelled"] as const;
const SIDES = ["report", "case"] as const;
const REASONS = ["parent", "lead", "phone", "name", "amount", "contract", "repeat", "several", "money", "price", "relinked",
  "counted", "incomplete"] as const;
/** Больше строк в одном файле не бывает; больше — ответ не тот. */
const MAX_ITEMS = 50_000;

function item(raw: Record<string, unknown>): OnecItem {
  const data = record(raw.data);
  const display = record(raw.display);
  return Object.freeze({
    type: oneOf(raw.type, TYPES), key: text(raw.key), action: oneOf(raw.action, ACTIONS),
    name: optional(data.name), phone: optional(data.phone), parentName: optional(data.parent_name), parentPhone: optional(data.parent_phone),
    number: optional(data.number), date: data.date === undefined || data.date === null ? null : day(data.date),
    currency: optional(data.currency), amountMinor: amount(data.amount_minor), country: optional(data.country),
    withdrawn: data.withdrawn === true, purpose: optional(data.purpose), contractKey: optional(data.contract_key),
    counterpartyKey: optional(data.counterparty_key), counterpartyName: optional(display.counterparty_name),
    contractNumber: optional(display.contract_number),
  });
}

function envelope(raw: unknown, organizationId: string): Record<string, unknown> {
  const r = record(raw);
  if (r.schema_version !== 1 || r.organization_id !== organizationId) fail();
  return r;
}

/** Пакет выгрузки; null — выгружать нечего (`batch_id` пуст). */
export function parseOnecBatch(raw: unknown, organizationId: string): OnecBatch | null {
  const r = envelope(raw, organizationId);
  if (r.batch_id === null) return null;
  return Object.freeze({
    batchId: uuid(r.batch_id), periodFrom: day(r.period_from), periodTo: day(r.period_to), createdAt: stamp(r.created_at),
    items: Object.freeze(list(r.items, MAX_ITEMS).map(item)),
  });
}

export function parseOnecStatus(raw: unknown, organizationId: string): OnecStatus {
  const r = envelope(raw, organizationId);
  const last = r.last === null ? null : record(r.last);
  return Object.freeze({
    today: day(r.today), firstFrom: r.first_from === null ? null : day(r.first_from),
    last: last ? Object.freeze({ batchId: uuid(last.batch_id), periodTo: day(last.period_to), createdAt: stamp(last.created_at), by: optional(last.by) }) : null,
    pending: r.pending === null ? null : Object.freeze(list(r.pending, 100).map((p) => Object.freeze({
      type: oneOf(p.type, TYPES), action: oneOf(p.action, ACTIONS), count: amount(p.count) ?? fail() }))),
    held: Object.freeze(list(r.held, 500).map((h) => Object.freeze({
      a: ref(h.a), b: ref(h.b), side: oneOf(h.side, SIDES), reason: oneOf(h.reason, REASONS),
      name: optional(h.name), otherName: optional(h.other_name),
      caseId: h.case_id === null || h.case_id === undefined ? null : uuid(h.case_id),
      otherCurrency: optional(h.other_currency), otherAmountMinor: amount(h.other_amount_minor),
      otherDate: h.other_date === null || h.other_date === undefined ? null : day(h.other_date),
      records: Object.freeze(list(h.records, 20).map((x) => Object.freeze({
        type: oneOf(x.type, TYPES), currency: optional(x.currency), amountMinor: amount(x.amount_minor), count: amount(x.count) ?? fail() }))),
    }))),
    heldCount: amount(r.held_count) ?? fail(),
    batches: Object.freeze(list(r.batches, 12).map((b) => Object.freeze({
      batchId: uuid(b.batch_id), periodFrom: day(b.period_from), periodTo: day(b.period_to), createdAt: stamp(b.created_at),
      by: optional(b.by), rows: amount(b.rows) ?? fail() }))),
  });
}

/** Ответ «Это разное»: принято только явное `ok`. */
export function parseOnecRelease(raw: unknown, organizationId: string): true {
  return envelope(raw, organizationId).ok === true ? true : fail();
}
