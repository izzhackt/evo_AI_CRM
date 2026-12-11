import type { MonthlyPaymentSummaryRead } from "@/lib/platform-finance-entry-contract";
import { financeMoney } from "@/lib/platform-finance-entry-contract";
import { recordsWord } from "@/lib/sales-register-view";

import type { SalesCashData } from "./sales-next-types";

const records = (count: number) => `${count.toLocaleString("ru-RU")} ${recordsWord(count)}`;

/** «В архиве — N записей…»: у архива сумм нет (как на сервере, 247). */
export function salesArchiveText(count: number, yearOnly: boolean, filtered: boolean): string | null {
  if (count === 0) return null;
  return `В архиве — ${records(count)} ${yearOnly ? "года" : "месяца"} отчёта${filtered ? ", с фильтрами" : ""}. Архивные записи не входят в рабочие итоги: суммы и остаток по ним не считаются.`;
}

/** «Поступления и возвраты за месяц»: подтверждённые события всей организации; нет права — блока нет. */
export function salesCashData(cash: MonthlyPaymentSummaryRead | Readonly<{ status: "unavailable" }> | null): SalesCashData | null {
  if (cash === null || cash.status === "not_allowed") return null;
  if (cash.status === "unavailable") return { kind: "unavailable" };
  if (cash.totals.length === 0) return { kind: "empty" };
  return {
    kind: "ok",
    totals: cash.totals.map((total) => ({ currency: total.currency, payments: financeMoney(total.paymentsMinor, total.currency), refunds: financeMoney(total.refundsMinor, total.currency), net: financeMoney(total.netMinor, total.currency) })),
  };
}
