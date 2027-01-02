import type { OnecAction, OnecHeld, OnecHeldReason, OnecRecordType, OnecStatus } from "@/lib/integrations/onec/model";

const WORDS: Readonly<Record<OnecAction, string>> = { new: "добавить", changed: "изменить", cancelled: "отменить" };
/** «2026-12-30» → «30.12.2026»: дата из базы уже по Бишкеку, часовой пояс не переводим. */
export const onecDay = (value: string) => `${value.slice(8, 10)}.${value.slice(5, 7)}.${value.slice(0, 4)}`;

const RECORD: Readonly<Record<OnecRecordType, readonly [string, string]>> = {
  counterparty: ["контрагент", "контрагенты"], contract: ["договор", "договоры"], payment: ["оплата", "оплаты"], refund: ["возврат", "возвраты"],
};

type Money = (minor: number, currency: string) => string;

/** Что не вошло в файл: «договор 1 441 USD, оплаты (2) 441 USD». Суммы пишет `money`, та же, что в долгах. */
export function onecHeldRecords(held: OnecHeld, money: Money): string {
  return held.records.map((record) => {
    const word = RECORD[record.type][record.count > 1 ? 1 : 0];
    const sum = record.amountMinor === null || record.currency === null ? null : money(record.amountMinor, record.currency);
    return [record.count > 1 ? `${word} (${record.count})` : word, sum].filter(Boolean).join(" ");
  }).join(", ");
}

/** Почему не вошло: одной фразой, на что это похоже. */
export function onecHeldReason(held: OnecHeld, money: Money): string {
  const named = held.otherName ? `«${held.otherName}»` : null;
  const other = named ?? (held.side === "case" ? "строки отчёта" : "дела");
  const sum = held.otherAmountMinor === null || held.otherCurrency === null ? null : money(held.otherAmountMinor, held.otherCurrency);
  const payment = [sum, held.otherDate ? onecDay(held.otherDate) : null].filter(Boolean).join(" ");
  const source = held.side === "case" ? "отчёте" : "деле";
  const REASON: Readonly<Record<OnecHeldReason, string>> = {
    parent: `телефон родителя, как у ${other}`,
    lead: `тот же лид, что у ${other}`,
    phone: `тот же телефон, что у ${other}`,
    name: `то же имя, что у ${other}`,
    amount: `та же сумма в близкие дни, что у ${other}`,
    contract: `та же цена договора в близкие дни, что у ${other}`,
    repeat: payment ? `похоже на повтор: ${[named, payment].filter(Boolean).join(", ")}`
      : named ? `похоже на повтор строки ${named}` : "похоже на повтор строки отчёта",
    several: payment ? `может быть тем же платежом: ${payment} в ${source}` : "может быть тем же платежом, что уже есть",
    money: payment ? `не сходится с платежом в ${source}: ${payment}` : `не сходится с ${source === "отчёте" ? "отчётом" : "делом"}`,
    price: "договор этого дела уже в 1С: это ещё один?",
    relinked: held.side === "case" ? `строку ${named ?? "отчёта"} связали с другим учеником` : "строку связали с другим учеником, а в прежнем деле такие же деньги",
    counted: held.side === "case" ? "уже учли в 1С по отчёту, а записи разошлись" : "уже учли в 1С по делу, а записи разошлись",
    incomplete: "нет даты или валюты оплаты — впишите в отчёте",
  };
  return REASON[held.reason];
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
