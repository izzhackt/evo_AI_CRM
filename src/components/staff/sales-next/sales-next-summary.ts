import { recordsWord } from "@/lib/sales-register-view";

const records = (count: number) => `${count.toLocaleString("ru-RU")} ${recordsWord(count)}`;

/** «В архиве — N записей…»: у архива сумм нет (как на сервере, 247). */
export function salesArchiveText(count: number, yearOnly: boolean, filtered: boolean): string | null {
  if (count === 0) return null;
  return `В архиве — ${records(count)} ${yearOnly ? "года" : "месяца"} отчёта${filtered ? ", с фильтрами" : ""}. Архивные записи не входят в рабочие итоги: суммы и остаток по ним не считаются.`;
}
