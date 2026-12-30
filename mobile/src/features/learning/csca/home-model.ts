// Мелочи главной CSCA для карточки «Учёбы». Путь и «Продолжить» считает общая модель веба (@web/lib/portal/csca-path);
// чистые функции без React.
import { daysBetween, type CscaHome, type CscaSession } from "@web/lib/portal/csca";
import type { PortalStrings } from "@web/lib/portal/i18n";

export type CscaLang = "ru" | "ky";
type Strings = PortalStrings<"csca">;

/** Ближайшая сессия, которая ещё не началась (сегодняшняя считается): уже идущая или прошедшая отсчёту не нужна. */
export function nearestSession(home: Pick<CscaHome, "sessions" | "today">): CscaSession | null {
  return [...home.sessions]
    .sort((a, b) => a.examFrom.localeCompare(b.examFrom))
    .find((session) => daysBetween(home.today, session.examFrom) >= 0) ?? null;
}

/** «день», «дня», «дней» (RU) и одна форма у KY: слово после числа в отсчёте. */
export function dayUnit(days: number, lang: CscaLang, strings: Strings): string {
  const form = new Intl.PluralRules(lang === "ky" ? "ky" : "ru").select(days);
  return strings[form === "one" ? "tile.days.one" : form === "few" ? "tile.days.few" : "tile.days.many"];
}
