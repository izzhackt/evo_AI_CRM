import type { PlatformStudentProfileFieldsSnapshot } from "@/lib/platform-student-profile-fields";
import type { PlatformStudentProfileSnapshot } from "@/lib/platform-student-profile";
import { countryLabel } from "@/lib/student-application-presentation";
import { STUDENT_INFO_FACTS, type StudentInfoFact, type StudentInfoField, type StudentInfoOption, type StudentInfoSections } from "@/lib/student-info-contract";
import { PROFILE_FIELDS, type ProfileFieldDefinition, type ProfileGroup } from "@/lib/student-profile-fields";
import { studyCountryFromText, studyCountryOptions } from "@/lib/study-countries";
import { caseCountry, caseDegree, caseIntake, caseProgram, degree } from "@/lib/v3/wording";

/** Поля форм «Изменить» у раздела сведений студента (458): что записано сейчас, какой вид у поля. */
export const COMMUNICATION_LANGUAGES = { ru: "Русский", en: "Английский" } as const;
const YES_NO: readonly StudentInfoOption[] = [{ value: "Yes", label: "Да" }, { value: "No", label: "Нет" }];
const DEGREE_KEYS = ["language", "foundation", "diploma", "bachelor", "master", "phd"] as const;
const DATES = ["date_of_birth", "passport_expiry_date", "desired_start_date"];
const YES_NO_KEYS = ["scholarship_interest", "previous_visa_refusals", "chronic_conditions_allergies"];
const COUNTRIES = ["nationality", "country_of_residence"];

/** Страна анкеты словом: код (`KG`) - название, записанное словом остаётся. */
export const countryWord = (value: string): string => (/^[A-Z]{2}$/u.test(value) ? countryLabel(value) : value);

/** Записанное раньше значение не из списка остаётся первым вариантом: иначе форма показала бы «не выбрано» и потеряла его. */
function withCurrent(options: readonly StudentInfoOption[], value: string, label: string | null): readonly StudentInfoOption[] {
  return !value || options.some((option) => option.value === value) ? options : [{ value, label: label ?? "Записано раньше" }, ...options];
}

function profileField({ key, label, maxLength }: ProfileFieldDefinition, stored: string | null): StudentInfoField {
  const value = stored ?? "";
  if (DATES.includes(key) && (value === "" || /^\d{4}-\d{2}-\d{2}$/u.test(value))) return { key, label, value, kind: "date" };
  if (YES_NO_KEYS.includes(key)) return { key, label, value, kind: "select", options: withCurrent(YES_NO, value, value) };
  if (COUNTRIES.includes(key)) return { key, label, value: countryWord(value), maxLength: 120 };
  if (key.endsWith("mobile_phone")) return { key, label, value, kind: "tel", placeholder: "+996 555 123 456" };
  if (key.endsWith("_email") && key !== "emergency_contact_phone_email") return { key, label, value, kind: "email", maxLength };
  return { key, label, value, kind: maxLength > 150 ? "long" : "text", maxLength };
}

function profileFields(snapshot: PlatformStudentProfileFieldsSnapshot, take: (definition: ProfileFieldDefinition) => boolean): StudentInfoField[] {
  const stored = new Map(snapshot.fields.map((field) => [field.key as string, field.value]));
  return PROFILE_FIELDS.filter(take).map((definition) => profileField(definition, stored.get(definition.key) ?? null));
}

/** Все поля одного раздела анкеты («Личные данные», «Образование»…). */
export const profileGroupFields = (snapshot: PlatformStudentProfileFieldsSnapshot, group: ProfileGroup): StudentInfoField[] =>
  profileFields(snapshot, (definition) => definition.group === group);

type RouteFacts = Readonly<{ targetCountry: string | null; targetDegree: string | null; programDirection: string | null; intake: string | null }>;

/** «Человек» и «Учёба и планы» из «Других сведений дела». Страна, ступень, направление и интейк - только с правом на маршрут. */
export function studentInfoSections(
  snapshot: PlatformStudentProfileFieldsSnapshot, route: RouteFacts, profile: PlatformStudentProfileSnapshot | null, canEditRoute: boolean,
): StudentInfoSections {
  const fact = (key: StudentInfoFact, value: string | null | undefined, rest: Partial<StudentInfoField> = {}): StudentInfoField =>
    ({ key, label: STUDENT_INFO_FACTS[key], value: value ?? "", ...rest });
  const country = studyCountryFromText(route.targetCountry) ?? route.targetCountry ?? "";
  const degreeKey = DEGREE_KEYS.find((key) => key === route.targetDegree?.trim().toLowerCase()) ?? route.targetDegree ?? "";
  const countries = studyCountryOptions().map(({ code, label }) => ({ value: code, label }));
  const degrees = DEGREE_KEYS.map((key) => ({ value: key, label: degree(key) ?? key }));
  return {
    caseId: snapshot.studentCaseId,
    revision: snapshot.profile?.revision ?? 0,
    person: [
      ...profileFields(snapshot, ({ key }) => key === "date_of_birth" || COUNTRIES.includes(key)),
      fact("communication_language", profile?.communicationLanguage, {
        kind: "select", options: Object.entries(COMMUNICATION_LANGUAGES).map(([value, label]) => ({ value, label })),
      }),
      fact("decision_participants", profile?.decisionParticipantLabels.join(", "), { maxLength: 1500, placeholder: "Мама, папа" }),
    ],
    study: [
      ...(canEditRoute ? [
        fact("target_country", country, { kind: "select", required: country !== "", options: withCurrent(countries, country, caseCountry(country)) }),
        fact("target_degree", degreeKey, { kind: "select", required: degreeKey !== "", options: withCurrent(degrees, degreeKey, caseDegree(degreeKey)) }),
        fact("program_direction", caseProgram(route.programDirection), { maxLength: 200 }),
        fact("intake", caseIntake(route.intake), { maxLength: 200, placeholder: "Осень 2027" }),
      ] : []),
      fact("current_education_summary", profile?.currentEducationSummary, { kind: "long", maxLength: 2000 }),
      fact("academic_summary", profile?.academicSummary, { kind: "long", maxLength: 2000 }),
      fact("language_summary", profile?.languageSummary, { kind: "long", maxLength: 2000 }),
      fact("budget_band", profile?.budgetBand, { maxLength: 120 }),
    ],
  };
}
