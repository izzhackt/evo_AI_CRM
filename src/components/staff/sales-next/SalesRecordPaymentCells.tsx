import type { DataTableColumn } from "@/components/kit";

import type { SalesRowData, SalesRowFile } from "./sales-next-types";

type Column = DataTableColumn<SalesRowData>;

/** Заголовок в несколько строк, как в таблице отдела. */
export const head = (label: string, width = "w-20") => <span className={`block whitespace-normal text-left ${width}`}>{label}</span>;

/** Файлы чека в ячейке: «файл» (или «файл 1», «файл 2») — скачивание. Как кнопка строки: 32 px, уходит в поля ячейки. */
const fileLinks = (files: readonly SalesRowFile[]) => files.map((file, index) => (
  <a key={file.id} href={file.href} title={file.name} aria-label={`Чек: ${file.name}`} data-sale-file=""
    className="-my-1.5 inline-flex min-h-8 min-w-8 shrink-0 items-center underline underline-offset-2">
    {files.length > 1 ? `файл ${index + 1}` : "файл"}</a>
));

/** Несколько доплат — одной строкой через запятую, в двух соседних столбцах в одном порядке; все сведения — в подсказке. */
const oneLine = (values: readonly string[]) => values.filter(Boolean).join(", ");

/** «Чек» первой оплаты: пометка словом и файлы. */
export function salesReceiptColumn(): Column {
  return {
    id: "receipt", header: () => head("Чек", "w-10"), accessorFn: (row) => row.receiptNote, enableSorting: false, meta: { label: "Чек", mobile: "hide" },
    cell: ({ row }) => (
      <span className="flex max-w-28 items-center gap-1.5 t-meta">
        {row.original.receiptNote ? <span className="min-w-0 truncate" title={row.original.receiptNote}>{row.original.receiptNote}</span> : null}
        {fileLinks(row.original.receiptFiles)}
      </span>
    ),
  };
}

/** «Доп оплаты (чек прикрепите)» и «Дата (доп оплаты)»: суммы с файлами и их даты. */
export function salesExtraPaymentColumns(): Column[] {
  return [{
    id: "extraPayment", header: () => head("Доп оплаты (чек прикрепите)", "w-24"), accessorFn: (row) => row.extras.map((one) => one.text).join(" "),
    enableSorting: false, meta: { label: "Доп оплаты", mobile: "hide" },
    cell: ({ row }) => {
      const { extras } = row.original;
      const all = extras.map((one) => [one.date, one.text, one.note === one.text ? "" : one.note].filter(Boolean).join(" · ")).join("; ");
      return (
        <span className="flex items-center gap-1.5 whitespace-nowrap t-meta tabular-nums">
          <span className="max-w-28 truncate" title={all || undefined}>{oneLine(extras.map((one) => one.text))}</span>
          {fileLinks(extras.flatMap((one) => one.files))}
        </span>
      );
    },
  }, {
    id: "extraDate", header: () => head("Дата (доп оплаты)", "w-20"), accessorFn: (row) => row.extras.map((one) => one.date ?? "").join(" "),
    enableSorting: false, meta: { label: "Дата доп оплаты", mobile: "hide" },
    cell: ({ row }) => {
      const { extras } = row.original;
      // Одна дата — целиком, несколько — «ДД.ММ».
      const dates = oneLine(extras.map((one) => (extras.length > 1 ? one.date?.slice(0, 5) : one.date) ?? "—"));
      return <span className="block max-w-28 truncate whitespace-nowrap t-meta tabular-nums" title={oneLine(extras.map((one) => one.date ?? "без даты")) || undefined}>{dates}</span>;
    },
  }];
}
