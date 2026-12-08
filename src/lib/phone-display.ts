/**
 * Телефон клиента словами для сотрудника (решение владельца 09.12.2026: полный номер везде, где сотрудник и так читает
 * строку). Одно правило с базой: `platform_private.whatsapp_full_phone` (миграции 415, 416) пишет «+996 700 12 46 64» —
 * код страны, остаток, последние шесть цифр парами. Здесь то же правило для имён, у которых база хранит только маску,
 * и общие проверки формы ответа: чтение терпимое (маска старого ответа тоже годится), запись по-прежнему строгая.
 */

/** «+996 ••• 12 46 64» — прежняя маска базы (278); старый ответ или чужая строка. */
export const MASKED_PHONE_PATTERN = /^\+[1-9]\d{0,2} ••• \d{1,2}(?: \d{2}){0,2}$/u;
/** «+996 700 12 46 64» — полный номер (415, 416). */
export const FULL_PHONE_PATTERN = /^\+[1-9]\d{0,2}(?: \d{1,12})? \d{1,2}(?: \d{2}){0,2}$/u;

/** Годится ли строка как номер на экране: полный или (чтение старого ответа) маска. */
export function isDisplayPhone(value: unknown): value is string {
  return typeof value === "string" && (FULL_PHONE_PATTERN.test(value) || MASKED_PHONE_PATTERN.test(value));
}

/** Коды стран из двух цифр, как в базе (278): остальные, кроме 1 и 7, — из трёх. */
const TWO_DIGIT_COUNTRY_CODES = new Set([
  "20", "27", "30", "31", "32", "33", "34", "36", "39", "40", "41", "43", "44", "45", "46", "47", "48", "49", "51", "52",
  "53", "54", "55", "56", "57", "58", "60", "61", "62", "63", "64", "65", "66", "81", "82", "84", "86", "90", "91", "92",
  "93", "94", "95", "98",
]);

/** «+996 700 12 46 64» из «+996700124664» или «996700124664»; null — цифр не 7–15 или номер начинается с нуля. */
export function formatFullPhone(phone: string | null | undefined): string | null {
  const digits = (phone ?? "").replace(/\D/gu, "");
  if (!/^[1-9]\d{6,14}$/u.test(digits)) return null;
  const countryLength = digits[0] === "1" || digits[0] === "7" ? 1 : TWO_DIGIT_COUNTRY_CODES.has(digits.slice(0, 2)) ? 2 : 3;
  const national = digits.slice(countryLength);
  let tail = national.slice(-Math.min(6, national.length));
  const head = national.slice(0, national.length - tail.length);
  let grouped = "";
  while (tail.length > 2) {
    grouped = ` ${tail.slice(-2)}${grouped}`;
    tail = tail.slice(0, -2);
  }
  return `+${digits.slice(0, countryLength)}${head === "" ? "" : ` ${head}`} ${tail}${grouped}`;
}
