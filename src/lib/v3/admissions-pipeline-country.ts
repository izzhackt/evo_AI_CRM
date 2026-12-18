import { isPlatformApplicationCountryCode } from "../platform-application-contract.ts";
import { STUDY_COUNTRY_CODES, isStaffDirection, studyCountryDirection, type StaffDirection } from "../study-countries.ts";

/**
 * Страна, с которой открывается «Воронка поступления» (решение владельца 04.12.2026): куратор Малайзии видит Малайзию,
 * Китая — Китай, и так по каждой стране. Источник — «Направления» в карточке сотрудника (миграция 393 отдаёт их самому
 * сотруднику). Умолчание есть, только если у сотрудника ровно одно направление: страна направления, а у «Европы» (пять стран)
 * — вся «Европа» (решение владельца 17.12.2026). Нет направлений или их несколько — доска открывается на всех странах.
 *
 * «Европа» — раздел фильтра «Страна» (`?country=EUROPE`): все её страны сразу, а внутри — каждая страна отдельно
 * (решение владельца 17.12.2026: «внутри европы сабразделы и могут выбрать эти пять стран»). Раздел отбирает дела по
 * направлению дела (`admissions_direction`), страна — по стране дела, как раньше.
 *
 * Адрес главнее умолчания: `?country=MY` — Малайзия, `?country=all` — все страны, нет параметра — страна сотрудника.
 * Ссылки доски поэтому пишут выбор явно: «Все страны» у сотрудника со страной — `country=all`, а не пустое место,
 * иначе возврат с дела снова открыл бы его страну. У сотрудника без страны адреса прежние.
 */
export const ADMISSIONS_PIPELINE_ALL_COUNTRIES = "all";

export type AdmissionsPipelineCountryParam =
  | Readonly<{ kind: "absent" }>
  | Readonly<{ kind: "all" }>
  | Readonly<{ kind: "country"; code: string }>
  | Readonly<{ kind: "group"; code: StaffDirection }>;

/** Страны направления в порядке продукта. */
export function admissionsPipelineGroupCountries(direction: string): readonly string[] {
  return STUDY_COUNTRY_CODES.filter((code) => studyCountryDirection(code) === direction);
}

/** Раздел фильтра «Страна»: направление, в котором больше одной страны («Европа»); иначе `null`. */
export function admissionsPipelineCountryGroup(value: unknown): StaffDirection | null {
  return isStaffDirection(value) && admissionsPipelineGroupCountries(value).length > 1 ? value : null;
}

/** Разделы фильтра «Страна» в порядке продукта (сейчас один — «Европа»). */
export function admissionsPipelineCountryGroups(): readonly StaffDirection[] {
  return [...new Set(STUDY_COUNTRY_CODES.map((code) => studyCountryDirection(code)))]
    .filter((direction): direction is StaffDirection => admissionsPipelineCountryGroup(direction) !== null);
}

/** Чем читается доска: страной дела или направлением раздела; оба `null` — все страны. */
export function admissionsPipelineReadFilter(country: string | null): Readonly<{ country: string | null; direction: string | null }> {
  if (country === null) return { country: null, direction: null };
  const group = admissionsPipelineCountryGroup(country);
  return group !== null ? { country: null, direction: group } : { country, direction: null };
}

/** Ответ `staff_own_directions_v1` (миграция 393); терпимое чтение: лишние ключи и незнакомые коды пропускаются. */
export function parseStaffOwnDirections(data: unknown): readonly StaffDirection[] {
  if (!data || typeof data !== "object" || Array.isArray(data)) return [];
  const directions = (data as Record<string, unknown>).directions;
  return Array.isArray(directions) ? [...new Set(directions.filter(isStaffDirection))] : [];
}

/** Страна (или раздел «Европа») по умолчанию по направлениям из карточки сотрудника; `null` — все страны. */
export function admissionsPipelineDefaultCountry(directions: readonly unknown[]): string | null {
  const own = [...new Set(directions.filter(isStaffDirection))];
  if (own.length !== 1) return null;
  const countries = admissionsPipelineGroupCountries(own[0]);
  if (countries.length === 1) return countries[0];
  return admissionsPipelineCountryGroup(own[0]);
}

/** `?country=` доски: нет или пусто, `all`, код страны, раздел (`EUROPE`); любое другое значение — `null` (страница отвечает 404). */
export function parseAdmissionsPipelineCountry(raw: string | undefined): AdmissionsPipelineCountryParam | null {
  if (raw === undefined || raw === "") return { kind: "absent" };
  if (raw === ADMISSIONS_PIPELINE_ALL_COUNTRIES) return { kind: "all" };
  const group = admissionsPipelineCountryGroup(raw);
  if (group !== null) return { kind: "group", code: group };
  return isPlatformApplicationCountryCode(raw) ? { kind: "country", code: raw } : null;
}

/** Страна (или раздел), по которой читается доска: явный выбор адреса, иначе умолчание сотрудника; `null` — все страны. */
export function admissionsPipelineCountry(param: AdmissionsPipelineCountryParam, defaultCountry: string | null): string | null {
  if (param.kind === "country" || param.kind === "group") return param.code;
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
