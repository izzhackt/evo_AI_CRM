import type { LeadSaleConditions as LeadSaleConditionsSnapshot } from "./lead-sale-conditions-contract.ts";

/** Every domain key's CURRENT raw string form — the save action's exact field vocabulary. */
export function allFieldValues(conditions: LeadSaleConditionsSnapshot): Record<string, string> {
  return {
    service_label: conditions.serviceLabel,
    signing_date: conditions.signingDate ?? "",
    service_cost_raw: conditions.serviceCostRaw,
    service_cost_minor: conditions.serviceCostMinor === null ? "" : String(conditions.serviceCostMinor),
    service_cost_currency: conditions.serviceCostCurrency ?? "",
    paid_raw: conditions.paidRaw,
    paid_minor: conditions.paidMinor === null ? "" : String(conditions.paidMinor),
    paid_currency: conditions.paidCurrency ?? "",
    payment_note: conditions.paymentNote,
    wishes_countries: conditions.wishesCountries,
    wishes_study_fields: conditions.wishesStudyFields,
    wishes_education_level: conditions.wishesEducationLevel,
    wishes_intake_year: conditions.wishesIntakeYear,
    wishes_intake_season: conditions.wishesIntakeSeason,
    wishes_universities: conditions.wishesUniversities,
    education_current: conditions.educationCurrent,
    education_grade: conditions.educationGrade,
    education_marks: conditions.educationMarks,
    education_english: conditions.educationEnglish,
    education_certificates: conditions.educationCertificates,
    conditions_budget_raw: conditions.conditionsBudgetRaw,
    conditions_budget_minor: conditions.conditionsBudgetMinor === null ? "" : String(conditions.conditionsBudgetMinor),
    conditions_budget_currency: conditions.conditionsBudgetCurrency ?? "",
    conditions_budget_period: conditions.conditionsBudgetPeriod ?? "",
    conditions_scholarship: conditions.conditionsScholarship,
    conditions_note: conditions.conditionsNote,
    student_name: conditions.studentName,
    student_age: conditions.studentAge,
    student_school: conditions.studentSchool,
    student_hsk: conditions.studentHsk,
    student_parents: conditions.studentParents,
    student_phones: conditions.studentPhones,
    student_comment: conditions.studentComment,
  };
}

/** Сумма: минимальные единицы (копейки) → «1500.00» для поля ввода; пусто — пусто. */
export function decimal(minor: string): string {
  if (minor === "") return "";
  const value = Number(minor);
  return Number.isSafeInteger(value) ? `${Math.floor(value / 100)}.${String(value % 100).padStart(2, "0")}` : "";
}
/** Сумма из поля → минимальные единицы: «1 500», «1500,5»; пробелы разрядов не мешают. Не сумма — «invalid». */
export function toMinor(value: string): string {
  const normalized = value.replace(/\s/gu, "").replace(",", ".");
  if (normalized === "") return "";
  if (!/^\d{1,11}(\.\d{1,2})?$/.test(normalized)) return "invalid";
  const [whole, cents = ""] = normalized.split(".");
  return String(BigInt(whole) * BigInt(100) + BigInt(cents.padEnd(2, "0")));
}
