/**
 * Сумма, набранная рукой (проверка 30.12.2026, №53): цифры, копейки через точку или запятую, без пробелов и знака.
 * Одни слова подсказки и отказов для всех полей сумм.
 */
const AMOUNT = /^\d+(?:[.,]\d{1,2})?$/u;
/** Верхняя граница сумм CRM в копейках — та же, что у сервера продаж и стоимости дела. */
const MAX_MINOR = BigInt("1000000000000");

export const MONEY_INPUT_PATTERN = "[0-9]+([.,][0-9]{1,2})?";

export const moneyInputWords = {
  hint: "Число без пробелов, например 1000,50",
  format: "Введите число без пробелов, например 1000,50",
  zero: "Сумма должна быть больше нуля",
  tooLarge: "Слишком большая сумма",
} as const;

/** Что не так с набранной суммой; пустое поле — не ошибка (обязательность проверяет само поле). */
export function moneyInputProblem(value: string, options: Readonly<{ positive?: boolean }> = {}): "format" | "zero" | "tooLarge" | null {
  const typed = value.trim();
  if (typed === "") return null;
  if (!AMOUNT.test(typed)) return "format";
  const [whole, cents = ""] = typed.split(/[.,]/u);
  const minor = BigInt(whole) * BigInt(100) + BigInt(cents.padEnd(2, "0"));
  if (minor > MAX_MINOR) return "tooLarge";
  return options.positive && minor === BigInt(0) ? "zero" : null;
}
