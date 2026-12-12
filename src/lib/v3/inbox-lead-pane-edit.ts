/**
 * Правка условий лида из панели «WhatsApp» (решение владельца 11.12.2026): чистая логика без React. Панель правит одно
 * значение, а группа (миграция 213) записывается целиком, поэтому остальные поля группы берутся из текущих условий
 * (`allFieldValues`, тот же словарь, что у карточки лида). Слова отказов — только здесь, сырая ошибка базы на экран не идёт.
 */
import { SALE_CONDITION_CURRENCIES, type LeadSaleConditions, type SaleConditionCurrency } from "../lead-sale-conditions-contract.ts";
import { allFieldValues, toMinor } from "../lead-sale-conditions-form-values.ts";

export type ConditionsEdit =
  | Readonly<{ group: "sale"; serviceLabel: string; amount: string; currency: string }>
  | Readonly<{ group: "conditions"; amount: string; currency: string; period: string }>
  | Readonly<{ group: "wishes"; countries: string; studyFields: string }>;

export type ConditionsSaveStatus = "saved" | "invalid" | "forbidden" | "stale" | "request_conflict" | "unavailable";

export const CONDITIONS_REFUSALS: Readonly<Record<Exclude<ConditionsSaveStatus, "saved">, string>> = {
  invalid: "Проверьте значения: для суммы нужны число и валюта.",
  forbidden: "Нет права менять этого лида.",
  stale: "Данные уже изменили. Обновите страницу и повторите.",
  request_conflict: "Этот запрос уже был отправлен с другим значением. Повторите правку.",
  unavailable: "Не удалось сохранить. Повторите позже.",
};

const isCurrency = (value: string): value is SaleConditionCurrency => (SALE_CONDITION_CURRENCIES as readonly string[]).includes(value);

/** Сумма и валюта идут парой: сумма без валюты или наоборот — отказ до отправки. null — пара неверна. */
function moneyPair(amount: string, currency: string): Readonly<{ raw: string; minor: string; currency: string }> | null {
  const minor = toMinor(amount);
  if (minor === "invalid") return null;
  if ((minor === "") !== (currency === "")) return null;
  if (currency !== "" && !isCurrency(currency)) return null;
  return { raw: minor === "" ? "" : amount.trim(), minor, currency };
}

/** Поля одной группы для записи: текущие значения, поверх них — правка. null — правка неверна, отправлять нечего. */
export function conditionsFormValues(conditions: LeadSaleConditions, edit: ConditionsEdit): Record<string, string> | null {
  const values = allFieldValues(conditions);
  if (edit.group === "wishes") {
    return { ...values, wishes_countries: edit.countries.trim(), wishes_study_fields: edit.studyFields.trim() };
  }
  const money = moneyPair(edit.amount, edit.currency);
  if (!money) return null;
  if (edit.group === "sale") {
    return { ...values, service_label: edit.serviceLabel.trim(), service_cost_raw: money.raw, service_cost_minor: money.minor, service_cost_currency: money.currency };
  }
  if (edit.period !== "" && edit.period !== "year" && edit.period !== "program") return null;
  return { ...values, conditions_budget_raw: money.raw, conditions_budget_minor: money.minor, conditions_budget_currency: money.currency, conditions_budget_period: edit.period };
}

/** Условия после удачной записи: значения те же, что ушли в базу; ревизия — вернувшаяся от неё. */
export function applyConditionsEdit(conditions: LeadSaleConditions, edit: ConditionsEdit, revision: number): LeadSaleConditions {
  const values = conditionsFormValues(conditions, edit);
  if (!values) return conditions;
  const minorOf = (key: string): number | null => (values[key] === "" ? null : Number(values[key]));
  const currencyOf = (key: string): SaleConditionCurrency | null => (isCurrency(values[key]) ? values[key] : null);
  if (edit.group === "wishes") {
    return { ...conditions, revision, wishesCountries: values.wishes_countries, wishesStudyFields: values.wishes_study_fields };
  }
  if (edit.group === "sale") {
    return {
      ...conditions, revision, serviceLabel: values.service_label, serviceCostRaw: values.service_cost_raw,
      serviceCostMinor: minorOf("service_cost_minor"), serviceCostCurrency: currencyOf("service_cost_currency"),
    };
  }
  return {
    ...conditions, revision, conditionsBudgetRaw: values.conditions_budget_raw,
    conditionsBudgetMinor: minorOf("conditions_budget_minor"), conditionsBudgetCurrency: currencyOf("conditions_budget_currency"),
    conditionsBudgetPeriod: values.conditions_budget_period === "" ? null : (values.conditions_budget_period as "year" | "program"),
  };
}
