/**
 * Поля лида на карточке: что видно сразу, что под «Ещё поля», и как из набранного получается команда группы
 * (`saveLeadSaleConditionsGroupAction`). Чистая логика без React: те же ключи и те же значения, что отправляли прежние
 * формы («Условия продажи», «Пожелания», «Образование», «Бюджет и ограничения»).
 */
import {
  CONDITIONS_BUDGET_PERIODS, LEAD_SALE_CONDITION_GROUP_KEYS, SALE_CONDITION_CURRENCIES, STUDENT_HSK_CODES,
  type LeadSaleConditions, type LeadSaleConditionsGroup,
} from "../../../../lib/lead-sale-conditions-contract.ts";
import { studyCountryOptions } from "../../../../lib/study-countries.ts";
import { allFieldValues, toMinor } from "../../../../lib/lead-sale-conditions-form-values.ts";
import { minorToAmount } from "../../../../lib/admissions-direct-student-contract.ts";

export type LeadFieldValues = Readonly<Record<string, string>>;

/** Вопрос при уходе с карточки с несохранённым (поля, следующий шаг, заметка). */
export const LEAVE_CONFIRM = "Есть несохранённые изменения. Уйти?";

export type LeadFieldSpec = Readonly<{
  key: string;
  label: string;
  kind?: "textarea" | "date" | "money" | "select" | "multi";
  /** Для `money`: ключ валюты той же пары. */
  currencyKey?: string;
  maxLength?: number;
  numeric?: boolean;
  options?: readonly (readonly [string, string])[];
}>;

const CURRENCIES = SALE_CONDITION_CURRENCIES.map((code) => [code, code] as const);
const SEASONS = ["весна", "лето", "осень", "зима"].map((season) => [season, season] as const);
const PERIODS = CONDITIONS_BUDGET_PERIODS.map((period) => [period, period === "year" ? "в год" : "за программу"] as const);

/* Списки из анкеты amoCRM. Значение хранится тем же текстом, что и раньше, поэтому чужое значение не теряется. */
const same = (values: readonly string[]) => values.map((value) => [value, value] as const);
const COUNTRIES = same([
  ...studyCountryOptions("ru").map((option) => option.label),
  "США", "Канада", "Корея", "Сингапур", "Катар", "Кипр", "Курсы английского", "Языковая школа Малайзия", "Сезонные лагери", "FLEX",
]);
const EDUCATION = same(["до 9 класса", "9 классов", "10 класс", "11 классов", "Колледж", "Первый курс Бакалавр", "Бакалавр окончен", "Магистр"]);
const ENGLISH = same(["Нулевой уровень", "A1-A2", "B1-B2", "C1-C2"]);
const HSK_WORDS: Readonly<Record<(typeof STUDENT_HSK_CODES)[number], string>> = { hsk2_3: "HSK2/HSK3", hsk4_5: "HSK4/HSK5", none: "нет" };
const HSK = STUDENT_HSK_CODES.map((code) => [code, HSK_WORDS[code]] as const);

/** Несколько значений одной строкой «a, b» (так же, как в перенесённых анкетах). */
export const chosenValues = (value: string): string[] => value.split(",").map((part) => part.trim()).filter(Boolean);
export function toggleChosen(value: string, option: string, on: boolean): string {
  const rest = chosenValues(value).filter((part) => part !== option);
  return (on ? [...rest, option] : rest).join(", ");
}

/** Видны всегда. */
export const PRIMARY_FIELDS: readonly LeadFieldSpec[] = [
  { key: "service_label", label: "Услуга", maxLength: 300 },
  { key: "service_cost_raw", label: "Сумма", kind: "money", currencyKey: "service_cost_currency", options: CURRENCIES },
  { key: "student_name", label: "Имя ученика", maxLength: 200 },
  { key: "student_age", label: "Возраст", maxLength: 50, numeric: true },
  { key: "wishes_countries", label: "Страна", kind: "multi", options: COUNTRIES },
  { key: "education_current", label: "Образование", kind: "multi", options: EDUCATION },
  { key: "education_english", label: "Английский", kind: "select", options: ENGLISH },
  { key: "conditions_budget_raw", label: "Бюджет", kind: "money", currencyKey: "conditions_budget_currency", options: CURRENCIES },
];

/** Под «Ещё поля». */
export const MORE_FIELDS: readonly LeadFieldSpec[] = [
  { key: "student_school", label: "Учебное заведение", maxLength: 300 },
  { key: "student_hsk", label: "HSK", kind: "select", options: HSK },
  { key: "student_parents", label: "Родители", maxLength: 500 },
  { key: "student_phones", label: "Доп. телефоны", maxLength: 300 },
  { key: "student_comment", label: "Комментарий", kind: "textarea", maxLength: 2000 },
  { key: "signing_date", label: "Дата продажи", kind: "date" },
  { key: "paid_raw", label: "Оплачено", kind: "money", currencyKey: "paid_currency", options: CURRENCIES },
  { key: "payment_note", label: "Об оплате", kind: "textarea", maxLength: 2000 },
  { key: "wishes_study_fields", label: "Направления", maxLength: 500 },
  { key: "wishes_universities", label: "Университеты", kind: "textarea", maxLength: 2000 },
  { key: "wishes_education_level", label: "Уровень", maxLength: 200 },
  { key: "wishes_intake_year", label: "Год поступления", maxLength: 4, numeric: true },
  { key: "wishes_intake_season", label: "Сезон", kind: "select", options: SEASONS },
  { key: "education_grade", label: "Класс / курс", maxLength: 100 },
  { key: "education_marks", label: "Оценки", maxLength: 300 },
  { key: "education_certificates", label: "Сертификаты", kind: "textarea", maxLength: 2000 },
  { key: "conditions_budget_period", label: "Период бюджета", kind: "select", options: PERIODS },
  { key: "conditions_scholarship", label: "Стипендия", maxLength: 500 },
  { key: "conditions_note", label: "Ограничения", kind: "textarea", maxLength: 2000 },
];

/** Значения, как их видит человек: суммы в ключе `*_raw` — «1 500», «1 500,50» (п. 50: один вид на экранах). */
export function fieldValues(conditions: LeadSaleConditions): LeadFieldValues {
  const amount = (minor: number | null) => (minor === null ? "" : minorToAmount(minor));
  return {
    ...allFieldValues(conditions),
    service_cost_raw: amount(conditions.serviceCostMinor),
    paid_raw: amount(conditions.paidMinor),
    conditions_budget_raw: amount(conditions.conditionsBudgetMinor),
  };
}

/** Полный набор ключей группы для команды: копейки считаются из набранной суммы. */
export function groupPayload(group: LeadSaleConditionsGroup, values: LeadFieldValues): Record<string, string> {
  return Object.fromEntries(LEAD_SALE_CONDITION_GROUP_KEYS[group].map((key) => [
    key,
    key.endsWith("_minor") ? toMinor(values[key.replace(/_minor$/, "_raw")] ?? "") : values[key] ?? "",
  ]));
}

/** Группы, в которых набранное отличается от сохранённого. */
export function dirtyGroups(saved: LeadFieldValues, values: LeadFieldValues): LeadSaleConditionsGroup[] {
  return (Object.keys(LEAD_SALE_CONDITION_GROUP_KEYS) as LeadSaleConditionsGroup[]).filter((group) =>
    LEAD_SALE_CONDITION_GROUP_KEYS[group].some((key) => !key.endsWith("_minor") && (values[key] ?? "") !== (saved[key] ?? "")));
}
