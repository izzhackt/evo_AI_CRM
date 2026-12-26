/**
 * Поля лида на карточке: что видно сразу, что под «Ещё поля», и как из набранного получается команда группы
 * (`saveLeadSaleConditionsGroupAction`). Чистая логика без React: те же ключи и те же значения, что отправляли прежние
 * формы («Условия продажи», «Пожелания», «Образование», «Бюджет и ограничения»).
 */
import {
  CONDITIONS_BUDGET_PERIODS, LEAD_SALE_CONDITION_GROUP_KEYS, SALE_CONDITION_CURRENCIES,
  type LeadSaleConditions, type LeadSaleConditionsGroup,
} from "../../../../lib/lead-sale-conditions-contract.ts";
import { allFieldValues, decimal, toMinor } from "../../../../lib/lead-sale-conditions-form-values.ts";

export type LeadFieldValues = Readonly<Record<string, string>>;

export type LeadFieldSpec = Readonly<{
  key: string;
  label: string;
  kind?: "textarea" | "date" | "money" | "select";
  /** Для `money`: ключ валюты той же пары. */
  currencyKey?: string;
  maxLength?: number;
  numeric?: boolean;
  options?: readonly (readonly [string, string])[];
}>;

const CURRENCIES = SALE_CONDITION_CURRENCIES.map((code) => [code, code] as const);
const SEASONS = ["весна", "лето", "осень", "зима"].map((season) => [season, season] as const);
const PERIODS = CONDITIONS_BUDGET_PERIODS.map((period) => [period, period === "year" ? "в год" : "за программу"] as const);

/** Видны всегда. */
export const PRIMARY_FIELDS: readonly LeadFieldSpec[] = [
  { key: "service_label", label: "Услуга", maxLength: 300 },
  { key: "service_cost_raw", label: "Сумма", kind: "money", currencyKey: "service_cost_currency", options: CURRENCIES },
  { key: "wishes_countries", label: "Страна", maxLength: 500 },
  { key: "education_current", label: "Образование", maxLength: 300 },
  { key: "education_english", label: "Английский", maxLength: 300 },
  { key: "conditions_budget_raw", label: "Бюджет", kind: "money", currencyKey: "conditions_budget_currency", options: CURRENCIES },
];

/** Под «Ещё поля». */
export const MORE_FIELDS: readonly LeadFieldSpec[] = [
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

/** Значения, как их видит человек: суммы — десятичной строкой в ключе `*_raw`. */
export function fieldValues(conditions: LeadSaleConditions): LeadFieldValues {
  const all = allFieldValues(conditions);
  return {
    ...all,
    service_cost_raw: decimal(all.service_cost_minor),
    paid_raw: decimal(all.paid_minor),
    conditions_budget_raw: decimal(all.conditions_budget_minor),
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
