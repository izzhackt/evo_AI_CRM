import type { OnecAction, OnecHeld, OnecHeldReason, OnecRecordType, OnecStatus } from "@/lib/integrations/onec/model";

const WORDS: Readonly<Record<OnecAction, string>> = { new: "добавить", changed: "изменить", cancelled: "отменить" };
/** «2026-12-30» → «30.12.2026»: дата из базы уже по Бишкеку, часовой пояс не переводим. */
export const onecDay = (value: string) => `${value.slice(8, 10)}.${value.slice(5, 7)}.${value.slice(0, 4)}`;

const REASON: Readonly<Record<OnecHeldReason, string>> = {
  lead: "один и тот же лид", phone: "тот же телефон", amount: "та же сумма в близкие дни",
  contract: "та же цена договора в близкие дни", repeat: "повтор строки в отчёте",
};
const RECORD: Readonly<Record<OnecRecordType, readonly [string, string]>> = {
  counterparty: ["контрагент", "контрагенты"], contract: ["договор", "договоры"], payment: ["оплата", "оплаты"], refund: ["возврат", "возвраты"],
};

/** Одна строка под парой: почему задержано и что именно не вошло. Суммы пишет `money`, та же, что в долгах. */
export function onecHeldText(held: OnecHeld, money: (minor: number, currency: string) => string): string {
  const records = held.records.map((record) => {
    const word = RECORD[record.type][record.count > 1 ? 1 : 0];
    const sum = record.amountMinor === null || record.currency === null ? null : money(record.amountMinor, record.currency);
    return [record.count > 1 ? `${word} (${record.count})` : word, sum].filter(Boolean).join(" ");
  });
  const what = held.reason === "repeat" ? "в файл не идёт повтор" : held.side === "case" ? "в файл не идёт дело" : "дело уже в 1С, не идёт продажа";
  return `${REASON[held.reason]} · ${what}: ${records.join(", ")}`;
}

/** «Выгружено до 30.12.2026 (Имя). С тех пор: добавить 3, изменить 1.» — одна строка под заголовком. */
export function onecStatusText(status: OnecStatus): string {
  if (!status.last) return "Ещё не выгружали. Выберите период: более ранние записи в 1С не попадут.";
  const since = (["new", "changed", "cancelled"] as const).flatMap((action) => {
    const count = (status.pending ?? []).filter((item) => item.action === action).reduce((sum, item) => sum + item.count, 0);
    return count ? [`${WORDS[action]} ${count}`] : [];
  });
  const who = status.last.by ? ` · ${status.last.by}` : "";
  return `Выгружено до ${onecDay(status.last.periodTo)}${who}. ${since.length ? `С тех пор: ${since.join(", ")}.` : "Новых записей нет."}`;
}
