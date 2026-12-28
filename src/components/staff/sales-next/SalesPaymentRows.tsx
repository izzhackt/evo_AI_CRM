import type { SalesRegisterRow } from "@/lib/platform-sales-register-contract";
import { salesDay } from "@/lib/sales-register-view";

import { SalesReceiptLinks } from "./SalesReceipts";

const number = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });

/** Строки просмотра записи под «Оплачено» (497): дата первой оплаты, чек и доплаты с их файлами. Пустого не рисуем. */
export function SalesPaymentRows({ record, year, rowClass }: Readonly<{ record: SalesRegisterRow; year: number; rowClass: string }>) {
  const filesOf = (paymentId: string | null) => record.receipts.filter((file) => file.extraPaymentId === paymentId);
  const day = (date: string) => <time dateTime={date} className="tabular-nums">{salesDay(date, year)}</time>;
  return (
    <>
      {record.paidDate ? <div className={rowClass}><dt className="text-fg-2">Дата оплаты</dt><dd className="text-right text-fg">{day(record.paidDate)}</dd></div> : null}
      {record.receiptNote || filesOf(null).length ? <div className={rowClass}><dt className="text-fg-2">Чек</dt>
        <dd className="min-w-0 text-right text-fg">{record.receiptNote ? <span className="block break-words">{record.receiptNote}</span> : null}
          <SalesReceiptLinks recordId={record.id} files={filesOf(null)} /></dd></div> : null}
      {record.extraPayments.map((item) => (
        <div key={item.id} className={rowClass} data-record-extra=""><dt className="text-fg-2">Доплата{item.paidOn ? <> {day(item.paidOn)}</> : null}</dt>
          <dd className="min-w-0 text-right text-fg">
            {item.amountMinor !== null ? <span className="block font-medium tabular-nums">{number.format(item.amountMinor / 100)} {item.currency}</span> : null}
            {item.note ? <span className="block break-words">{item.note}</span> : null}
            <SalesReceiptLinks recordId={record.id} files={filesOf(item.id)} />
          </dd></div>
      ))}
    </>
  );
}
