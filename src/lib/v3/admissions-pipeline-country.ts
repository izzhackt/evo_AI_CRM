import { isPlatformApplicationCountryCode } from "../platform-application-contract.ts";
import { STUDY_COUNTRY_CODES, isStaffDirection, studyCountryDirection, type StaffDirection } from "../study-countries.ts";

/**
 * Страна, с которой открывается «Воронка поступления» (решение владельца 04.12.2026): куратор Малайзии видит Малайзию,
 * Китая — Китай, и так по каждой стране. Источник — «Направления» в карточке сотрудника (миграция 393 отдаёт их самому
 * сотруднику). Страна по умолчанию есть, только если у сотрудника ровно одно направление и в нём ровно одна страна; иначе
 * (нет направлений, их несколько, «Европа» — Италия и Чехия) доска открывается, как раньше, на всех странах.
 *
 * Адрес главнее умолчания: `?country=MY` — Малайзия, `?country=all` — все страны, нет параметра — страна сотрудника.
 * Ссылки доски поэтому пишут выбор явно: «Все страны» у сотрудника со страной — `country=all`, а не пустое место,
 * иначе возврат с дела снова открыл бы его страну. У сотрудника без страны адреса прежние.
 */
export const ADMISSIONS_PIPELINE_ALL_COUNTRIES = "all";

export type AdmissionsPipelineCountryParam =
  | Readonly<{ kind: "absent" }>
  | Readonly<{ kind: "all" }>
  | Readonly<{ kind: "country"; code: string }>;

/** Ответ `staff_own_directions_v1` (миграция 393); терпимое чтение: лишние ключи и незнакомые коды пропускаются. */
export function parseStaffOwnDirections(data: unknown): readonly StaffDirection[] {
  if (!data || typeof data !== "object" || Array.isArray(data)) return [];
  const directions = (data as Record<string, unknown>).directions;
  return Array.isArray(directions) ? [...new Set(directions.filter(isStaffDirection))] : [];
}

/** Страна по умолчанию по направлениям из карточки сотрудника; `null` — все страны. */
export function admissionsPipelineDefaultCountry(directions: readonly unknown[]): string | null {
  const own = [...new Set(directions.filter(isStaffDirection))];
  if (own.length !== 1) return null;
  const countries = STUDY_COUNTRY_CODES.filter((code) => studyCountryDirection(code) === own[0]);
  return countries.length === 1 ? countries[0] : null;
}

/** `?country=` доски: нет или пусто, `all`, код страны; любое другое значение — `null` (страница отвечает 404). */
export function parseAdmissionsPipelineCountry(raw: string | undefined): AdmissionsPipelineCountryParam | null {
  if (raw === undefined || raw === "") return { kind: "absent" };
  if (raw === ADMISSIONS_PIPELINE_ALL_COUNTRIES) return { kind: "all" };
  return isPlatformApplicationCountryCode(raw) ? { kind: "country", code: raw } : null;
}

/** Страна, по которой читается доска: явный выбор адреса, иначе страна сотрудника; `null` — все страны. */
export function admissionsPipelineCountry(param: AdmissionsPipelineCountryParam, defaultCountry: string | null): string | null {
  if (param.kind === "country") return param.code;
  if (param.kind === "all") return null;
  return defaultCountry;
}

/**
 * Значение `country=` для ссылок доски в текущем состоянии (вкладки, поиск, возврат с дела); `null` — параметр не пишется.
 * Страна — её код (и страна сотрудника тоже: ссылка, отправленная коллеге, откроет ту же страну); «все страны» — `all`,
 * кроме сотрудника без страны, у которого адреса прежние.
 */
export function admissionsPipelineUrlCountry(param: AdmissionsPipelineCountryParam, defaultCountry: string | null): string | null {
  const country = admissionsPipelineCountry(param, defaultCountry);
  if (country !== null) return country;
  return param.kind === "all" ? ADMISSIONS_PIPELINE_ALL_COUNTRIES : null;
}

/** Значение `country=` у пункта «Все страны»: `all`, если без него открылась бы страна сотрудника; иначе параметра нет. */
export function admissionsPipelineAllCountriesParam(param: AdmissionsPipelineCountryParam, defaultCountry: string | null): string | null {
  return param.kind === "absent" && defaultCountry === null ? null : ADMISSIONS_PIPELINE_ALL_COUNTRIES;
}
