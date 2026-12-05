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
