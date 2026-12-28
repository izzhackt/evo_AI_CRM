/** The sales report is a reporting snapshot, never payment evidence. */
import { MONEY_CURRENCIES, type MoneyCurrency } from "./money-currencies.ts";

/** Продажа и её отчёт принимают и рубли (владелец 28.12.2026, 497); договоры прямых студентов и маркетинг — `MONEY_CURRENCIES`. */
export const SALES_CURRENCIES = [...MONEY_CURRENCIES, "RUB"] as const;
export type SalesCurrency = MoneyCurrency | "RUB";
/** Доплата после первой (497): без суммы — обещанная или заметка, в деньги не входит. */
export type SalesExtraPayment = Readonly<{ id: string; paidOn: string | null; amountMinor: number | null; currency: SalesCurrency | null; note: string }>;
/** Файл чека (497): первой оплаты (`extraPaymentId` null) или доплаты. */
export type SalesReceipt = Readonly<{ id: string; extraPaymentId: string | null; filename: string }>;
/** Вид отказа (307): оплатил часть и ушёл / совсем не платил и ушёл. */
export const SALES_WITHDRAWAL_KINDS = ["partial", "unpaid"] as const;
export type SalesWithdrawalKind = (typeof SALES_WITHDRAWAL_KINDS)[number];
/** Отметка «Убрано из продаж»: запись остаётся в отчёте, в «Продажи» и суммы не входит. */
export type SalesWithdrawal = Readonly<{ kind: SalesWithdrawalKind; at: string; by: string; note: string | null }>;
export type SalesRegisterRow = Readonly<{
  id: string; version: number; reportMonth: string; signingDate: string | null;
  applicantName: string; phone: string; country: string; university: string;
  program: string; direction: string; intake: string; contractNumber: string;
  managerLabel: string; statusRaw: string; ownerMembershipId: string | null;
  serviceCostRaw: string; serviceCostMinor: number | null; serviceCostCurrency: SalesCurrency | null;
  paidRaw: string; paidMinor: number | null; paidCurrency: SalesCurrency | null;
  needsReview: boolean; notes: string; archived: boolean; sourceKey: string | null;
  sourceKind: "manual" | "import" | "pipeline"; leadId: string | null; clientId: string | null;
  sourceSha256: string | null; sourceSheet: string | null; sourceRow: number | null; updatedAt: string;
  /** «Оплачено в валюте договора» (253): сумму вводит менеджер, система ничего не пересчитывает. */
  paidContractMinor: number | null; paidContractCurrency: SalesCurrency | null;
  /** Почему запись помечена — ключи сервера (253), только пока она помечена. */
  reviewReasons: readonly string[];
  /** Пометки переноса данных — только строки пометок, без исходных ячеек. */
  importFlags: readonly string[];
  /** Ключ написания менеджера: регистр, пробелы, точки в конце. */
  managerKey: string;
  /** Отметка отказа (307, `sales_register_row_v3`); null — продажа в силе. */
  withdrawal: SalesWithdrawal | null;
  /** Платёжные поля (497, `sales_register_row_v4`): родители, дата первой оплаты, чек словами, доплаты и файлы чеков. */
  parentName: string; parentPhone: string; paidDate: string | null; receiptNote: string;
  extraPayments: readonly SalesExtraPayment[];
  receipts: readonly SalesReceipt[];
}>;
export type SalesRegisterTarget = Readonly<{
  id: string; version: number; reportMonth: string; managerLabel: string | null; targetCount: number;
}>;
/** Менеджер в меню отчёта (253): ключ, имя по таблице владельца или написание, число записей выборки. */
export type SalesManagerOption = Readonly<{ key: string; name: string; count: number }>;
export type SalesRegisterWorkspace = Readonly<{
  year: number; month: number | null; totalCount: number; rows: readonly SalesRegisterRow[];
  selected: SalesRegisterRow | null; offset: number; hasMore: boolean;
  totals: readonly Readonly<{ currency: SalesCurrency; costMinor: number; paidMinor: number }>[];
  unresolvedCostCount: number; unresolvedPaidCount: number;
  targets: readonly SalesRegisterTarget[]; managerOptions: readonly SalesManagerOption[];
  ownerOptions: readonly Readonly<{ id: string; label: string }>[];
  /** Нормализованный поиск и ключ менеджера, которые применил сервер. */
  query: string | null; managerKey: string | null;
  /**
   * Отказные записи выборки (307): их число и сколько по ним оплачено по валютам. Они в таблице,
   * но не в `totals` и не в числах неуточнённых значений; деньги по ним не теряются.
   */
  withdrawn: Readonly<{ count: number; paid: readonly Readonly<{ currency: SalesCurrency; paidMinor: number }>[] }>;
}>;
export type SalesRegisterIntakeOptions = Readonly<{
  curators: readonly Readonly<{ id: string; label: string }>[];
  /**
   * `applicationCountry` — первая страна анкеты лида, код («CN»); null — анкеты нет или ответ 174.
   * `ownerId` null — у лида нет ответственного: им станет тот, кто сохранит продажу (339).
   */
  leads: readonly Readonly<{ id: string; label: string; phone: string; ownerId: string | null; applicationCountry: string | null }>[];
  /** Куратор страны (v2, 335): только тот, кто есть в `curators`; у ответа 174 пусто. */
  countryCurators: Readonly<Partial<Record<"CN" | "MY", string>>>;
}>;

const APPLICATION_COUNTRY = /^[A-Z]{2}$|^[a-z_]{1,40}$/;

/**
 * Разбирает ответ 174 и v2 (335). v2 добавляет ровно `country_curators` {CN, MY} (id или null) и у лида `application_country`;
 * куратор страны, которого нет в списке кураторов, считается ошибкой формы ответа.
 */
export function parseSalesRegisterIntakeOptions(raw: unknown, organizationId: string): SalesRegisterIntakeOptions {
  const withCountry = record(raw).country_curators !== undefined;
  const r = exact(raw, withCountry ? ["organization_id", "curators", "leads", "country_curators"] : ["organization_id", "curators", "leads"]);
  if (r.organization_id !== organizationId) fail();
  const curators = array(r.curators, 1000).map(value => {
    const row = exact(value, ["id", "label"]);
    return { id: uuid(row.id), label: str(row.label, 300) };
  });
  const countryCurators: Partial<Record<"CN" | "MY", string>> = {};
  if (withCountry) {
    const map = exact(r.country_curators, ["CN", "MY"]);
    for (const code of ["CN", "MY"] as const) {
      if (map[code] === null) continue;
      const id = uuid(map[code]);
      if (!curators.some(curator => curator.id === id)) fail();
      countryCurators[code] = id;
    }
  }
  return {
    curators,
    leads: array(r.leads, 30).map(value => {
      const hasCountry = record(value).application_country !== undefined;
      const row = exact(value, hasCountry ? ["id", "label", "phone", "owner_id", "application_country"] : ["id", "label", "phone", "owner_id"]);
      const country = row.application_country;
      return {
        id: uuid(row.id), label: str(row.label, 1000), phone: str(row.phone, 100),
        ownerId: row.owner_id === null ? null : uuid(row.owner_id),
        applicationCountry: country === undefined || country === null ? null
          : typeof country === "string" && APPLICATION_COUNTRY.test(country) ? country : fail(),
      };
    }),
    countryCurators,
  };
}

export function parseSalesUuid(value: unknown): string | null {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value) ? value.toLowerCase() : null;
}
export function parseSalesDate(value: unknown): string | null {
  if (typeof value !== "string" || !/^(19|20|21)\d{2}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value && value <= "2100-12-31" ? value : null;
}
export function parseSalesInteger(value: unknown, max = Number.MAX_SAFE_INTEGER): number | null {
  if (typeof value !== "number" && (typeof value !== "string" || !/^(0|[1-9]\d*)$/.test(value))) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 0 && number <= max ? number : null;
}
/** Поля формы «Добавить продажу» и «Исправить запись» из платёжной части (497); `extra_payments` — JSON-список доплат формы. */
export const SALES_CREATE_DETAIL_KEYS = ["parent_name", "parent_phone", "paid_date", "receipt_note"] as const;
export const SALES_EDIT_DETAIL_KEYS = [...SALES_CREATE_DETAIL_KEYS, "extra_payments"] as const;
const DETAIL_LIMITS = { parent_name: 500, parent_phone: 300, receipt_note: 200 } as const;
const detailValue = (value: string | undefined, max: number): string | null => {
  const text = (value ?? "").trim();
  return [...text].length <= max && !/[\u0000-\u001f\u007f]/.test(text) ? text : null;
};

function parseExtraInput(json: string): Record<string, unknown>[] | null {
  let list: unknown;
  try { list = JSON.parse(json); } catch { return null; }
  if (!Array.isArray(list) || list.length > 50) return null;
  const seen = new Set<string>();
  const result: Record<string, unknown>[] = [];
  for (const raw of list) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const item = raw as Record<string, unknown>;
    const keys = ["id", "paid_on", "amount_minor", "currency", "note"];
    if (Object.keys(item).length !== keys.length || keys.some((key) => typeof item[key] !== "string")) return null;
    const { id: rawId, paid_on, amount_minor, currency: code, note: rawNote } = item as Record<string, string>;
    const id = parseSalesUuid(rawId);
    const amount = amount_minor === "" ? null : parseSalesInteger(amount_minor, 1_000_000_000_000);
    const note = detailValue(rawNote, 200);
    if (!id || seen.has(id) || note === null || (paid_on !== "" && !parseSalesDate(paid_on)) || (amount_minor !== "" && !amount)
      || (amount === null) !== (code === "") || (code !== "" && !SALES_CURRENCIES.includes(code as SalesCurrency))
      // Деньги без даты не попали бы ни в один «Получено за месяц».
      || (paid_on === "" && (amount !== null || note === ""))) return null;
    seen.add(id);
    result.push({ id, paid_on: paid_on || null, amount_minor: amount === null ? null : String(amount), currency: code || null, note });
  }
  return result;
}

/**
 * Платёжные поля формы → `p_details` команд 497. «Добавить продажу» (`full` = false) отправляет только заполненное: тогда родители
 * берутся из карточки лида. «Исправить запись» отправляет всё, что в форме, и список доплат целиком. Неверное поле — null.
 */
export function parseSalesDetailsInput(input: Readonly<Record<string, string>>, full: boolean): Record<string, unknown> | null {
  const details: Record<string, unknown> = {};
  for (const key of ["parent_name", "parent_phone", "receipt_note"] as const) {
    const value = detailValue(input[key], DETAIL_LIMITS[key]);
    if (value === null) return null;
    if (full || value) details[key] = value;
  }
  const paidDate = input.paid_date ?? "";
  if (paidDate !== "" && !parseSalesDate(paidDate)) return null;
  if (full || paidDate) details.paid_date = paidDate || null;
  if (full) {
    const extras = parseExtraInput(input.extra_payments ?? "");
    if (!extras) return null;
    details.extra_payments = extras;
  }
  return details;
}

function fail(): never { throw new Error("Sales register is unavailable."); }
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return fail();
  return value as Record<string, unknown>;
}
function exact(value: unknown, keys: readonly string[]): Record<string, unknown> {
  const result = record(value);
  if (Object.keys(result).length !== keys.length || Object.keys(result).some(key => !keys.includes(key))) fail();
  return result;
}
function str(value: unknown, max = 2000): string {
  // PostgreSQL/Python source bounds count Unicode code points, not UTF-16 units.
  return typeof value === "string" && value.length <= max * 2 && [...value].length <= max
    && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value) ? value : fail();
}
function num(value: unknown, max = Number.MAX_SAFE_INTEGER): number { return parseSalesInteger(value, max) ?? fail(); }
function uuid(value: unknown): string { return parseSalesUuid(value) ?? fail(); }
function date(value: unknown): string { return parseSalesDate(value) ?? fail(); }
function monthDate(value: unknown): string { const result = date(value); return result.endsWith("-01") ? result : fail(); }
function bool(value: unknown): boolean { return typeof value === "boolean" ? value : fail(); }
function currency(value: unknown): SalesCurrency {
  return SALES_CURRENCIES.includes(value as SalesCurrency) ? value as SalesCurrency : fail();
}
function array(value: unknown, max: number): unknown[] { return Array.isArray(value) && value.length <= max ? value : fail(); }

const ROW_V4_KEYS = ["parent_name", "parent_phone", "paid_date", "receipt_note", "extra_payments", "receipts"] as const;

function parseExtraPayment(raw: unknown): SalesExtraPayment {
  const x = exact(raw, ["id", "paid_on", "amount_minor", "currency", "note"]);
  const amountMinor = x.amount_minor === null ? null : num(x.amount_minor, 1_000_000_000_000);
  const amountCurrency = x.currency === null ? null : currency(x.currency);
  if ((amountMinor === null) !== (amountCurrency === null) || amountMinor === 0) fail();
  return { id: uuid(x.id), paidOn: x.paid_on === null ? null : date(x.paid_on), amountMinor, currency: amountCurrency, note: str(x.note, 200) };
}
function parseReceipt(raw: unknown): SalesReceipt {
  const f = exact(raw, ["id", "extra_payment_id", "filename"]);
  return { id: uuid(f.id), extraPaymentId: f.extra_payment_id === null ? null : uuid(f.extra_payment_id), filename: str(f.filename, 255) };
}

/** Ключи строки v1 (134) — строка v2 (253) добавляет к ним ровно четыре, строка v3 (307) — ещё `withdrawal`. */
const ROW_V1_KEYS = ["id", "version", "report_month", "signing_date", "applicant_name", "phone", "country", "university", "program", "direction", "intake",
  "contract_number", "manager_label", "status_raw", "owner_membership_id", "service_cost_raw", "service_cost_minor", "service_cost_currency", "paid_raw", "paid_minor",
  "paid_currency", "needs_review", "notes", "archived", "source_kind", "lead_id", "client_id", "source_key", "source_sha256", "source_sheet", "source_row", "updated_at"] as const;
const REVIEW_REASON = /^(signing_date_missing|service_cost_missing|paid_missing|contract_amount_missing|import:[a-z][a-z0-9_]{0,149})$/;
const IMPORT_FLAG = /^[a-z][a-z0-9_]{0,149}$/;
function textList(value: unknown, pattern: RegExp): readonly string[] {
  const list = array(value, 40).map(item => typeof item === "string" && pattern.test(item) ? item : fail());
  return new Set(list).size === list.length ? list : fail();
}

/** Отметка отказа строки v3 (307): вид, когда, кто убрал, заметка; пустая заметка — null. */
function parseWithdrawal(raw: unknown): SalesWithdrawal | null {
  if (raw === null) return null;
  const w = exact(raw, ["kind", "at", "by", "note"]);
  const kind = SALES_WITHDRAWAL_KINDS.includes(w.kind as SalesWithdrawalKind) ? w.kind as SalesWithdrawalKind : fail();
  const at = str(w.at, 64); if (!Number.isFinite(Date.parse(at))) fail();
  const note = w.note === null ? null : str(w.note, 500);
  if (note !== null && (!note.trim() || /[\u0000-\u001f\u007f]/.test(note))) fail();
  return { kind, at, by: str(w.by, 300), note };
}

/**
 * Строка `sales_register_row_v3` (307): строка v2 (253: «Оплачено в валюте договора», причины пометки, пометки переноса, ключ
 * менеджера) + отметка отказа; `sales_register_row_v4` (497) добавляет все шесть платёжных ключей разом.
 */
export function parseSalesRegisterRow(raw: unknown): SalesRegisterRow {
  const details = record(raw).parent_name !== undefined;
  const r = exact(raw, [...ROW_V1_KEYS, "paid_contract", "review_reasons", "import_flags", "manager_key", "withdrawal", ...(details ? ROW_V4_KEYS : [])]);
  const extraPayments = details ? array(r.extra_payments, 50).map(parseExtraPayment) : [];
  const receipts = details ? array(r.receipts, 200).map(parseReceipt) : [];
  if (new Set(extraPayments.map(x => x.id)).size !== extraPayments.length || new Set(receipts.map(f => f.id)).size !== receipts.length
    || receipts.some(f => f.extraPaymentId !== null && !extraPayments.some(x => x.id === f.extraPaymentId))) fail();
  const serviceCostMinor = r.service_cost_minor === null ? null : num(r.service_cost_minor, 1_000_000_000_000);
  const serviceCostCurrency = r.service_cost_currency === null ? null : currency(r.service_cost_currency);
  const paidMinor = r.paid_minor === null ? null : num(r.paid_minor, 1_000_000_000_000);
  const paidCurrency = r.paid_currency === null ? null : currency(r.paid_currency);
  if ((serviceCostMinor === null) !== (serviceCostCurrency === null) || (paidMinor === null) !== (paidCurrency === null)) fail();
  const version = num(r.version); if (version < 1) fail();
  const updatedAt = str(r.updated_at, 64); if (!Number.isFinite(Date.parse(updatedAt))) fail();
  const sourceKey = r.source_key === null ? null : str(r.source_key, 400);
  const sourceSha256 = r.source_sha256 === null ? null : str(r.source_sha256, 64);
  const sourceSheet = r.source_sheet === null ? null : str(r.source_sheet, 150);
  const sourceRow = r.source_row === null ? null : num(r.source_row, 100000);
  if (sourceKey !== null && (!sourceKey || !sourceSha256 || !/^[a-f0-9]{64}$/.test(sourceSha256) || !sourceSheet || !sourceRow)) fail();
  if (sourceKey === null && (sourceSha256 !== null || sourceSheet !== null || sourceRow !== null)) fail();
  const sourceKind = r.source_kind; if (sourceKind !== "manual" && sourceKind !== "import" && sourceKind !== "pipeline") fail();
  const leadId = r.lead_id === null ? null : uuid(r.lead_id);
  const clientId = r.client_id === null ? null : uuid(r.client_id);
  if (sourceKind === "pipeline" ? leadId === null || clientId === null : leadId !== null || clientId !== null) fail();
  if ((sourceKind === "import") !== (sourceKey !== null) || (sourceKind !== "pipeline" && !str(r.applicant_name, 300).trim())) fail();
  const contract = r.paid_contract === null ? null : exact(r.paid_contract, ["minor", "currency"]);
  const importFlags = textList(r.import_flags, IMPORT_FLAG);
  if (importFlags.length && sourceKind !== "import") fail();
  const reviewReasons = textList(r.review_reasons, REVIEW_REASON);
  if (reviewReasons.length && !r.needs_review) fail();
  const managerKey = str(r.manager_key, 300);
  const withdrawal = parseWithdrawal(r.withdrawal);
  return {
    id: uuid(r.id), version, reportMonth: monthDate(r.report_month), signingDate: r.signing_date === null ? null : date(r.signing_date),
    applicantName: str(r.applicant_name, 300), phone: str(r.phone, 100), country: str(r.country, 200), university: str(r.university, 500),
    program: str(r.program, 500), direction: str(r.direction, 500), intake: str(r.intake, 200), contractNumber: str(r.contract_number, 200),
    managerLabel: str(r.manager_label, 300), statusRaw: str(r.status_raw), ownerMembershipId: r.owner_membership_id === null ? null : uuid(r.owner_membership_id),
    serviceCostRaw: str(r.service_cost_raw), serviceCostMinor, serviceCostCurrency,
    paidRaw: str(r.paid_raw), paidMinor, paidCurrency, needsReview: bool(r.needs_review), notes: str(r.notes),
    archived: bool(r.archived), sourceKind, leadId, clientId, sourceKey, sourceSha256, sourceSheet, sourceRow, updatedAt,
    paidContractMinor: contract ? num(contract.minor, 1_000_000_000_000) : null, paidContractCurrency: contract ? currency(contract.currency) : null,
    reviewReasons, importFlags, managerKey, withdrawal,
    parentName: details ? str(r.parent_name, 500) : "", parentPhone: details ? str(r.parent_phone, 300) : "",
    paidDate: !details || r.paid_date === null ? null : date(r.paid_date), receiptNote: details ? str(r.receipt_note, 200) : "",
    extraPayments, receipts,
  };
}
/** Ответ `read_sales_register_v6` (497, конверт как у v5) — точные ключи; v1–v5 остаются на сервере для отката. */
export function parseSalesRegisterWorkspace(raw: unknown, organizationId: string): SalesRegisterWorkspace {
  const r = exact(raw, ["query", "manager_key", "organization_id", "year", "month", "total_count", "rows", "selected", "offset", "has_more", "totals",
    "unresolved_cost_count", "unresolved_paid_count", "targets", "manager_options", "owner_options", "withdrawn"]);
  if (r.organization_id !== organizationId) fail();
  const query = r.query === null ? null : str(r.query, 200);
  if (query !== null && (query === "" || query !== query.trim() || /[\u0000-\u001f\u007f]/.test(query))) fail();
  const managerKey = r.manager_key === null ? null : str(r.manager_key, 300);
  if (managerKey === "") fail();
  const managerOptions = array(r.manager_options, 1000).map(value => {
    const option = exact(value, ["key", "name", "count"]);
    const key = str(option.key, 300); if (!key) fail();
    return { key, name: str(option.name, 300), count: num(option.count) };
  });
  if (new Set(managerOptions.map(option => option.key)).size !== managerOptions.length) fail();
  const year = num(r.year, 2100); if (year < 1900) fail();
  const month = r.month === null ? null : num(r.month, 12); if (month === 0) fail();
  const rows = array(r.rows, 50).map(parseSalesRegisterRow);
  if (new Set(rows.map(row => row.id)).size !== rows.length) fail();
  const totals = array(r.totals, SALES_CURRENCIES.length).map(value => { const t = exact(value, ["currency", "cost_minor", "paid_minor"]); return { currency: currency(t.currency), costMinor: num(t.cost_minor), paidMinor: num(t.paid_minor) }; });
  if (new Set(totals.map(t => t.currency)).size !== totals.length) fail();
  const refused = exact(r.withdrawn, ["count", "paid"]);
  const withdrawnPaid = array(refused.paid, SALES_CURRENCIES.length).map(value => { const w = exact(value, ["currency", "paid_minor"]); return { currency: currency(w.currency), paidMinor: num(w.paid_minor) }; });
  if (new Set(withdrawnPaid.map(w => w.currency)).size !== withdrawnPaid.length) fail();
  const withdrawnCount = num(refused.count);
  // Отказные записи страницы — часть выборки, а в сумме отказов их не больше, чем записей всей выборки.
  // В «Архиве» итогов нет (сервер отдаёт 0), хотя архивная запись может нести прежнюю отметку.
  if (withdrawnCount > num(r.total_count) || rows.filter(row => row.withdrawal !== null && !row.archived).length > withdrawnCount) fail();
  return { year, month, totalCount: num(r.total_count), rows, selected: r.selected === null ? null : parseSalesRegisterRow(r.selected),
    offset: num(r.offset, 1000000), hasMore: bool(r.has_more), totals,
    unresolvedCostCount: num(r.unresolved_cost_count), unresolvedPaidCount: num(r.unresolved_paid_count),
    targets: array(r.targets, 1200).map(value => { const t = exact(value, ["id", "version", "report_month", "manager_label", "target_count"]); const version = num(t.version); if (!version) fail();
      return { id: uuid(t.id), version, reportMonth: monthDate(t.report_month), managerLabel: t.manager_label === null ? null : str(t.manager_label, 300), targetCount: num(t.target_count, 1000000) }; }),
    managerOptions,
    ownerOptions: array(r.owner_options, 1000).map(value => { const owner = exact(value, ["id", "label"]); return { id: uuid(owner.id), label: str(owner.label, 300) }; }),
    query, managerKey, withdrawn: { count: withdrawnCount, paid: withdrawnPaid },
  };
}
