/**
 * Договор из данных лида: какие поля заполняет сотрудник, что подставляется из «Условий продажи» и как значения
 * становятся метками шаблона `{client_name}`, `{price_words}`… Чистый модуль: сервер проверяет им запрос, страница —
 * собирает значения по умолчанию.
 */
import type { LeadSaleConditions } from "../lead-sale-conditions-contract.ts";
import { parseSalesDate } from "../platform-sales-register-contract.ts";
import { amountInWords, amountToMinor, currencyName, formatAmount, type AmountCurrency } from "./russian-amount.ts";

export const CONTRACT_CURRENCIES = ["USD", "EUR", "KGS"] as const satisfies readonly AmountCurrency[];

/** Код поля → предел длины. Порядок здесь не важен: его задаёт форма. */
export const CONTRACT_FIELD_LIMITS = {
  clientName: 200, passportSeries: 12, passportNumber: 30, passportIssuedDate: 10, passportIssuedBy: 200, address: 300,
  phone: 40, email: 120, contractNumber: 40, contractDate: 10, program: 200, country: 120, reviewDays: 3,
  currency: 3, price: 14, stage1: 14, stage2: 14, stage3: 14,
} as const;
export type ContractField = keyof typeof CONTRACT_FIELD_LIMITS;
export type ContractValues = Readonly<Record<ContractField, string>>;

const FIELDS = Object.keys(CONTRACT_FIELD_LIMITS) as ContractField[];
const AMOUNTS = ["price", "stage1", "stage2", "stage3"] as const;
const DATES = ["contractDate", "passportIssuedDate"] as const;
const MONTHS = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];

const CONTROL = /[\u0000-\u001f\u007f\ufffe\uffff]|\p{Surrogate}/u;

/** Что исправить в одном поле, или null. */
function fieldProblem(field: ContractField, value: string): string | null {
  if ([...value].length > CONTRACT_FIELD_LIMITS[field]) return `Не больше ${CONTRACT_FIELD_LIMITS[field]} знаков`;
  if (CONTROL.test(value)) return "Уберите служебные символы";
  const text = value.trim();
  if (field === "currency") return (CONTRACT_CURRENCIES as readonly string[]).includes(text) ? null : "Выберите валюту";
  if (field === "reviewDays") return /^\d{0,3}$/.test(text) ? null : "Только цифры";
  if (text === "") return null;
  if ((AMOUNTS as readonly string[]).includes(field)) return amountToMinor(text) === null ? "Только цифры, без пробелов: например 1500" : null;
  if ((DATES as readonly string[]).includes(field)) return parseSalesDate(text) === null ? "Проверьте дату" : null;
  return null;
}

/** Первое неверное поле в порядке формы. Одни правила для формы и сервера: форма называет поле, сервер отвергает то же. */
export function contractProblem(values: ContractValues): Readonly<{ field: ContractField; message: string }> | null {
  for (const field of FIELDS) {
    const message = fieldProblem(field, values[field]);
    if (message) return { field, message };
  }
  return null;
}

/** Строгий разбор запроса: ровно эти ключи, строки в пределах, без управляющих символов. Иначе null. */
export function parseContractValues(raw: unknown): ContractValues | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (Object.keys(record).length !== FIELDS.length || FIELDS.some((field) => typeof record[field] !== "string")) return null;
  const values = record as ContractValues;
  if (contractProblem(values)) return null;
  return Object.fromEntries(FIELDS.map((field) => [field, values[field].trim()])) as ContractValues;
}

const decimal = (minor: number | null) => minor === null ? "" : `${Math.floor(minor / 100)}${minor % 100 ? `.${String(minor % 100).padStart(2, "0")}` : ""}`;

/** Что уже известно о клиенте и продаже; паспорт и адрес вводит сотрудник, они нигде не сохраняются. */
export function contractDefaults(input: Readonly<{
  lead: Readonly<{ clientDisplayName: string | null; clientPhone: string | null; clientEmail: string | null }>;
  conditions: LeadSaleConditions | null;
  today: string;
}>): ContractValues {
  const { lead, conditions } = input;
  // Договор пишется только в долларах, евро и сомах: рублёвую сумму сотрудник вписывает сам, она не подставляется под чужой валютой.
  const sold = conditions?.serviceCostCurrency ?? conditions?.paidCurrency ?? "USD";
  const currency = (CONTRACT_CURRENCIES as readonly string[]).includes(sold) ? sold : "USD";
  const clip = (field: ContractField, value: string) => [...value].slice(0, CONTRACT_FIELD_LIMITS[field]).join("");
  return {
    clientName: clip("clientName", lead.clientDisplayName ?? ""), phone: clip("phone", lead.clientPhone ?? ""),
    email: clip("email", lead.clientEmail ?? ""), passportSeries: "", passportNumber: "", passportIssuedDate: "",
    passportIssuedBy: "", address: "", contractNumber: "", contractDate: conditions?.signingDate ?? input.today,
    program: clip("program", conditions?.serviceLabel || conditions?.wishesEducationLevel || ""),
    country: clip("country", conditions?.wishesCountries ?? ""), reviewDays: "", currency,
    price: conditions?.serviceCostCurrency === currency ? decimal(conditions.serviceCostMinor) : "",
    stage1: conditions?.paidCurrency === currency ? decimal(conditions.paidMinor) : "", stage2: "", stage3: "",
  };
}

const blank = (length: number) => "_".repeat(length);
function longDate(date: string): string {
  const [year, month, day] = date.split("-").map(Number);
  return `«${String(day).padStart(2, "0")}» ${MONTHS[month - 1]} ${year} года`;
}

/** Метки шаблона → текст. Пустое поле остаётся пустой чертой, чтобы его можно было дописать от руки. */
export function contractPlaceholders(values: ContractValues): Readonly<Record<string, string>> {
  const currency = values.currency as AmountCurrency;
  const money = (key: string, text: string) => {
    const minor = text ? amountToMinor(text) : null;
    return {
      [key]: minor === null ? blank(8) : formatAmount(minor),
      [`${key}_words`]: minor === null ? blank(10) : amountInWords(minor),
      [`${key}_currency`]: minor === null ? "сом/долларов США" : currencyName(minor, currency),
    };
  };
  const passport = [values.passportSeries && `серия ${values.passportSeries}`, values.passportNumber && `№ ${values.passportNumber}`]
    .filter(Boolean).join(" ");
  return {
    contract_number: values.contractNumber || blank(3),
    contract_date: values.contractDate ? longDate(values.contractDate) : `«___» ${blank(10)} 20___ года`,
    client_name: values.clientName || blank(42),
    passport: passport || blank(32),
    passport_series: values.passportSeries || blank(4),
    passport_number: values.passportNumber || blank(11),
    passport_issued_date: values.passportIssuedDate ? longDate(values.passportIssuedDate) : "«___» _____ года",
    passport_issued_by: values.passportIssuedBy || blank(24),
    client_address: values.address || blank(32),
    client_phone: values.phone || blank(32),
    client_email: values.email || blank(26),
    review_days: values.reviewDays || blank(3),
    program: values.program || blank(14),
    country: values.country || blank(14),
    currency_code: currency,
    ...money("price", values.price),
    ...money("stage1", values.stage1),
    ...money("stage2", values.stage2),
    ...money("stage3", values.stage3),
  };
}

/** Имя файла для «Скачать» и «Сохранить как PDF». */
export function contractFileName(values: Pick<ContractValues, "clientName">): string {
  const name = values.clientName.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
  return name ? `Договор ${name}` : "Договор";
}
