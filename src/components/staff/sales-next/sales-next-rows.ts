import type { SalesRegisterRow } from "@/lib/platform-sales-register-contract";
import { amountNumber } from "@/lib/money-text";
import type { SalesEvoRates } from "@/lib/sales-evo-rate";
import {
  SALES_NO_REMAINDER_TEXT, SALES_STATUS_MISSING_TEXT, salesReportMonth, salesRowContractPaidAt, salesRowNoRemainder, salesRowRemainder,
  salesRowExtras, salesRowPaidTotal, salesRowReview, salesWithdrawalTone,
} from "@/lib/sales-register-view";
import { salesWithdrawalWord } from "@/lib/v3/wording";

import { salesReceiptFileHref } from "./sales-payment-draft";
import type { SalesRowData, SalesRowFile } from "./sales-next-types";

/** Как в таблице отдела: «1 900,00» — без валюты, она в своём столбце. */
const amount = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const salesAmount = (minor: number | null): string | null => (minor === null ? null : amount.format(minor / 100));
/** «120 000 KGS»; нет суммы или валюты — null (в ячейке «—»). */
export const salesMoney = (minor: number | null, currency: string | null): string | null => (minor === null || !currency ? null : `${amountNumber(minor / 100)} ${currency}`);
export const salesTidy = (value: string): string => value.trim().replace(/\s+/gu, " ");
const ruDate = (date: string | null): string | null => (date ? date.split("-").reverse().join(".") : null);
const filesOf = (row: SalesRegisterRow, paymentId: string | null): readonly SalesRowFile[] => row.receipts
  .filter((file) => file.extraPaymentId === paymentId).map((file) => ({ id: file.id, href: salesReceiptFileHref(row.id, file.id), name: file.filename }));

/**
 * Строка таблицы «Отчёта продаж» нового вида — те же слова и правила, что у строки прежнего вида (`SaleRow`): сумма в валюте договора
 * у оплаты в другой валюте, остаток или причина, почему его нет, «Уточнить: …» словами сервера, отказ (307) словом и тоном.
 */
export function salesRowData(row: SalesRegisterRow, ctx: Readonly<{
  /** «№» строки в выборке. */
  number: number;
  href: string;
  manager: string;
  showReportMonth: boolean;
  /** Идентификатор запроса «Убрать» / «Вернуть» — его выдаёт сервер страницы; null — действия нет. */
  actionRequestId: string | null;
  /** Курс EVO (427): долг оплаты в другой валюте без суммы менеджера. */
  rates?: SalesEvoRates;
}>): SalesRowData {
  const review = salesRowReview(row);
  const cost = salesMoney(row.serviceCostMinor, row.serviceCostCurrency);
  const paid = salesMoney(row.paidMinor, row.paidCurrency);
  const contractPaid = salesRowContractPaidAt(row, ctx.rates);
  const contract = contractPaid === null ? null : salesMoney(contractPaid.minor, row.serviceCostCurrency);
  // Неразрывные пробелы: на узкой ячейке слово переносится целиком под сумму, а не «по курсу / EVO».
  const contractWord = contractPaid?.byRate ? "по\u00a0курсу\u00a0EVO" : "в валюте договора";
  const remainderMinor = salesRowRemainder(row, ctx.rates);
  // Оплачено больше стоимости — «Переплата N», а не долг с минусом (проверка 30.12.2026, №14).
  const over = remainderMinor !== null && remainderMinor < 0;
  const left = remainderMinor === null ? null : salesMoney(Math.abs(remainderMinor), row.serviceCostCurrency);
  const remainder = over && left ? `Переплата ${left}` : left;
  const noRemainder = salesRowNoRemainder(row, ctx.rates);
  // С доплатами остаток — это стоимость минус всё оплаченное, а не только первая оплата.
  const total = salesRowExtras(row).length ? salesRowPaidTotal(row, ctx.rates) : null;
  const allPaid = total && salesMoney(total.minor, row.serviceCostCurrency);
  const allPaidWord = total?.byRate ? "оплачено с доплатами по\u00a0курсу\u00a0EVO" : "оплачено с доплатами";
  /** Из чего посчитан остаток, когда это не одна первая оплата. */
  const paidWords = allPaid ? `${allPaidWord} ${allPaid}` : contract ? `оплачено ${contractWord} ${contract}` : null;
  const why = noRemainder === null ? null : SALES_NO_REMAINDER_TEXT[noRemainder];
  const word = row.withdrawal ? salesWithdrawalWord(row.withdrawal.kind) : null;
  return {
    id: row.id,
    href: ctx.href,
    number: ctx.number,
    name: row.applicantName || "Имя не указано",
    phone: salesTidy(row.phone),
    country: salesTidy(row.country),
    university: salesTidy(row.university),
    program: salesTidy(row.program),
    direction: salesTidy(row.direction),
    intake: salesTidy(row.intake),
    status: salesTidy(row.statusRaw),
    parentName: salesTidy(row.parentName),
    parentPhone: salesTidy(row.parentPhone),
    paidDate: ruDate(row.paidDate),
    receiptNote: salesTidy(row.receiptNote),
    receiptFiles: filesOf(row, null),
    extras: row.extraPayments.map((item) => ({ id: item.id, note: salesTidy(item.note), date: ruDate(item.paidOn), files: filesOf(row, item.id),
      text: item.amountMinor === null ? salesTidy(item.note) : `${amount.format(item.amountMinor / 100)} ${item.currency}` })),
    costAmount: salesAmount(row.serviceCostMinor),
    costCurrency: row.serviceCostCurrency,
    paidAmount: salesAmount(row.paidMinor),
    paidCurrency: row.paidCurrency,
    dateFull: ruDate(row.signingDate),
    debtMinor: remainderMinor,
    manager: ctx.manager,
    signingDate: row.signingDate,
    reportMonth: ctx.showReportMonth ? salesReportMonth(row.reportMonth) : null,
    cost,
    costMinor: row.serviceCostMinor,
    paid,
    paidTitle: paid && contract ? `${paid}; ${contractWord} ${contract}` : paid,
    paidContract: contract ? `${contract} ${contractWord}` : null,
    paidMinor: row.paidMinor,
    remainder,
    remainderTitle: why ?? (remainder && paidWords
      ? over ? `${remainder}: ${paidWords} при стоимости ${cost}` : `${remainder}: стоимость ${cost} − ${paidWords}`
      : remainder),
    noRemainder: why,
    reviewText: review.state === "review" ? review.reasons.join(", ") : review.state === "checked" ? "Сверено" : review.state === "status_missing" ? SALES_STATUS_MISSING_TEXT : "В архиве",
    reviewTone: review.state === "review" ? "review" : "quiet",
    refusal: row.withdrawal && word ? { word, tone: salesWithdrawalTone(row.withdrawal.kind) } : null,
    action: ctx.actionRequestId ? { version: row.version, withdrawn: row.withdrawal !== null, requestId: ctx.actionRequestId } : null,
  };
}
