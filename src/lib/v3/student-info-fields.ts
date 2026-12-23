import type { PlatformStudentProfileFieldsSnapshot } from "@/lib/platform-student-profile-fields";
import type { PlatformStudentProfileSnapshot } from "@/lib/platform-student-profile";
import { countryLabel } from "@/lib/student-application-presentation";
import { STUDENT_INFO_FACTS, type StudentInfoFact, type StudentInfoField, type StudentInfoOption, type StudentInfoSections } from "@/lib/student-info-contract";
import { studyCountryFromText, studyCountryOptions } from "@/lib/study-countries";
import { caseCountry, caseDegree, caseIntake, caseProgram, degree } from "@/lib/v3/wording";

/** Поля форм «Изменить» у раздела сведений студента (458): что записано сейчас, какой вид у поля. */
export const COMMUNICATION_LANGUAGES = { ru: "Русский", en: "Английский" } as const;
const DEGREE_KEYS = ["language", "foundation", "diploma", "bachelor", "master", "phd"] as const;

/** Страна анкеты словом: код (`KG`) - название, записанное словом остаётся. */
export const countryWord = (value: string): string => (/^[A-Z]{2}$/u.test(value) ? countryLabel(value) : value);

/** Записанное раньше значение не из списка остаётся первым вариантом: иначе форма показала бы «не выбрано» и потеряла его. */
function withCurrent(options: readonly StudentInfoOption[], value: string, label: string | null): readonly StudentInfoOption[] {
  return !value || options.some((option) => option.value === value) ? options : [{ value, label: label ?? "Записано раньше" }, ...options];
}

type RouteFacts = Readonly<{ targetCountry: string | null; targetDegree: string | null; programDirection: string | null; intake: string | null }>;

/** «Человек» и «Учёба и планы» из «Других сведений дела». Страна, ступень, направление и интейк - только с правом на маршрут. */
export function studentInfoSections(
  snapshot: PlatformStudentProfileFieldsSnapshot, route: RouteFacts, profile: PlatformStudentProfileSnapshot | null, canEditRoute: boolean,
): StudentInfoSections {
  const fact = (key: StudentInfoFact, value: string | null | undefined, rest: Partial<StudentInfoField> = {}): StudentInfoField =>
    ({ key, label: STUDENT_INFO_FACTS[key], value: value ?? "", ...rest });
  const stored = (key: string) => snapshot.fields.find((field) => field.key === key)?.value ?? "";
  const born = stored("date_of_birth");
  const country = studyCountryFromText(route.targetCountry) ?? route.targetCountry ?? "";
  const degreeKey = DEGREE_KEYS.find((key) => key === route.targetDegree?.trim().toLowerCase()) ?? route.targetDegree ?? "";
  const countries = studyCountryOptions().map(({ code, label }) => ({ value: code, label }));
  const degrees = DEGREE_KEYS.map((key) => ({ value: key, label: degree(key) ?? key }));
  return {
    caseId: snapshot.studentCaseId,
    revision: snapshot.profile?.revision ?? 0,
    person: [
      fact("date_of_birth", born, { kind: born === "" || /^\d{4}-\d{2}-\d{2}$/u.test(born) ? "date" : "text" }),
      fact("nationality", countryWord(stored("nationality")), { maxLength: 120 }),
      fact("country_of_residence", countryWord(stored("country_of_residence")), { maxLength: 120 }),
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
