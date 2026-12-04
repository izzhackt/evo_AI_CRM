/** Calendar timezone used by the current single-organization EVO product. */
export const PLATFORM_ORGANIZATION_TIMEZONE = "Asia/Bishkek";

/** Offset used when an HTML datetime-local value is submitted by staff. */
export const PLATFORM_ORGANIZATION_UTC_OFFSET = "+06:00";

const OFFSET_MATCH = /^([+-])(\d{2}):(\d{2})$/u.exec(PLATFORM_ORGANIZATION_UTC_OFFSET)!;
const OFFSET_MS = (OFFSET_MATCH[1] === "-" ? -1 : 1) * (Number(OFFSET_MATCH[2]) * 60 + Number(OFFSET_MATCH[3])) * 60_000;

/**
 * Календарный день организации (Бишкек) для момента, `YYYY-MM-DD`. Единственный расчёт «сегодня» и «день срока» для
 * веба, сервера и приложения (`@web`). Бишкек — UTC+6 круглый год, без летнего времени с 2005 года, поэтому день
 * считается сдвигом, а не форматтером: одинаково в Node, браузере и Hermes; тот же день, что
 * `(момент AT TIME ZONE 'Asia/Bishkek')::DATE` в базе. 17:59:59.999 UTC — ещё этот день, 18:00 UTC — уже следующий.
 * Нечисловой момент — `RangeError`, как у `Date#toISOString`.
 */
export function bishkekDay(at: Date | number = Date.now()): string {
  return new Date((typeof at === "number" ? at : at.getTime()) + OFFSET_MS).toISOString().slice(0, 10);
}
