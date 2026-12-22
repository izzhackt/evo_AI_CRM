import type { AdmissionsPipelineRow } from "../platform-admissions-pipeline-contract.ts";
import { filterBySearch, searchFilter, type SearchFields } from "../search-match.ts";
import { caseCountry } from "./wording.ts";

/**
 * Что ищет поиск «Воронки поступления» в карточке дела: имя студента, куратор, страна (словом по-русски, как на карточке,
 * и как записана в деле) и вуз. Сравнение — общий модуль `src/lib/search-match.ts`.
 */
export function admissionsCaseSearchFields(row: Pick<AdmissionsPipelineRow,
  "studentDisplayName" | "currentCuratorDisplayName" | "targetCountry" | "primaryInstitutionName">): SearchFields {
  return [row.studentDisplayName, row.currentCuratorDisplayName, caseCountry(row.targetCountry), row.targetCountry, row.primaryInstitutionName];
}

/** Дела под запрос в прежнем порядке доски; пустой запрос — все. */
export function filterAdmissionsCases<T extends Parameters<typeof admissionsCaseSearchFields>[0]>(rows: readonly T[], query: string): T[] {
  return filterBySearch(rows, query, admissionsCaseSearchFields);
}

/**
 * Отбор дел доски при наборе: поля дел приводятся к скелету один раз на список (`useMemo` по делам), каждое нажатие считает
 * только запрос. Пустой запрос — тот же список.
 */
export function admissionsCaseFilter<T extends Parameters<typeof admissionsCaseSearchFields>[0]>(rows: readonly T[]): (query: string) => readonly T[] {
  return searchFilter(rows, admissionsCaseSearchFields);
}

/** «1 студент», «2 студента», «5 студентов» — как в шапке «Воронки поступления». */
export function admissionsStudentsWord(count: number): string {
  const tail = count % 100;
  if (tail >= 11 && tail <= 14) return "студентов";
  if (count % 10 === 1) return "студент";
  return count % 10 >= 2 && count % 10 <= 4 ? "студента" : "студентов";
}

/**
 * Сколько дел сейчас на доске под поиском. Страна, куратор и остальные фильтры уже отобраны в `rows`.
 * Усечённое чтение (больше предела доски) точного числа не даёт — `null`.
 */
export function admissionsBoardStudentTotal<T extends Parameters<typeof admissionsCaseSearchFields>[0]>(
  rows: readonly T[],
  query: string,
  truncated: boolean,
): number | null {
  if (truncated) return null;
  return filterAdmissionsCases(rows, query).length;
}
