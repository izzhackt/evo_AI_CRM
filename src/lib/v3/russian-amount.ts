/**
 * Суммы для договора: «1 500» цифрами, «одна тысяча пятьсот» прописью и название валюты в нужной форме.
 * Только суммы в минорных единицах (центы, тыйыны), до 999 999 999,99 — больше в продаже не бывает.
 */

export type AmountCurrency = "USD" | "EUR" | "KGS";

const ONES = ["", "один", "два", "три", "четыре", "пять", "шесть", "семь", "восемь", "девять"];
const TEENS = ["десять", "одиннадцать", "двенадцать", "тринадцать", "четырнадцать", "пятнадцать", "шестнадцать",
  "семнадцать", "восемнадцать", "девятнадцать"];
const TENS = ["", "", "двадцать", "тридцать", "сорок", "пятьдесят", "шестьдесят", "семьдесят", "восемьдесят", "девяносто"];
const HUNDREDS = ["", "сто", "двести", "триста", "четыреста", "пятьсот", "шестьсот", "семьсот", "восемьсот", "девятьсот"];
const CURRENCY_FORMS: Record<AmountCurrency, readonly [string, string, string]> = {
  USD: ["доллар США", "доллара США", "долларов США"],
  EUR: ["евро", "евро", "евро"],
  KGS: ["сом", "сома", "сомов"],
};

function plural(value: number, forms: readonly [string, string, string]): string {
  const tens = value % 100, ones = value % 10;
  if (tens >= 11 && tens <= 14) return forms[2];
  if (ones === 1) return forms[0];
  return ones >= 2 && ones <= 4 ? forms[1] : forms[2];
}

function triad(value: number, feminine: boolean): string[] {
  const words = [HUNDREDS[Math.floor(value / 100)]];
  const rest = value % 100;
  if (rest >= 10 && rest < 20) words.push(TEENS[rest - 10]);
  else {
    const one = rest % 10;
    words.push(TENS[Math.floor(rest / 10)], feminine && one === 1 ? "одна" : feminine && one === 2 ? "две" : ONES[one]);
  }
  return words.filter(Boolean);
}

/** Целое число прописью, мужской род («один доллар», «две тысячи один сом»). */
export function integerInWords(value: number): string {
  if (!Number.isSafeInteger(value) || value < 0 || value > 999_999_999) throw new RangeError("amount_out_of_range");
  if (value === 0) return "ноль";
  const millions = Math.floor(value / 1_000_000), thousands = Math.floor(value / 1000) % 1000, rest = value % 1000;
  const words: string[] = [];
  if (millions) words.push(...triad(millions, false), plural(millions, ["миллион", "миллиона", "миллионов"]));
  if (thousands) words.push(...triad(thousands, true), plural(thousands, ["тысяча", "тысячи", "тысяч"]));
  words.push(...triad(rest, false));
  return words.join(" ");
}

/** «1 500» или «1 500,50» (разделитель разрядов — неразрывный пробел). */
export function formatAmount(minor: number): string {
  const whole = String(Math.floor(minor / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, "\u00a0");
  const fraction = minor % 100;
  return fraction ? `${whole},${String(fraction).padStart(2, "0")}` : whole;
}

/** «одна тысяча пятьсот», с копейками — «одна тысяча пятьсот 50/100». */
export function amountInWords(minor: number): string {
  const words = integerInWords(Math.floor(minor / 100));
  const fraction = minor % 100;
  return fraction ? `${words} ${String(fraction).padStart(2, "0")}/100` : words;
}

export function currencyName(minor: number, currency: AmountCurrency): string {
  return plural(Math.floor(minor / 100), CURRENCY_FORMS[currency]);
}

/** «1500» / «1500,5» → 150000 / 150050; пустое и мусор — null. */
export function amountToMinor(text: string): number | null {
  const match = /^(\d{1,9})(?:[.,](\d{1,2}))?$/.exec(text.trim());
  return match ? Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0") || 0) : null;
}
