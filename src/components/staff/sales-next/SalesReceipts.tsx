"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { btnGhostCls } from "@/components/ui";
import { removeSalesReceiptAction } from "@/lib/platform-sales-register-actions";
import type { SalesReceipt, SalesRegisterRow } from "@/lib/platform-sales-register-contract";

import { ReceiptUpload } from "../profile/CasePaymentReceiptUpload";
import { paymentText, salesReceiptFileHref, salesReceiptPath } from "./sales-payment-draft";

const number = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });
const amountText = (value: number | null): string => (value === null ? "" : number.format(value / 100));

/** Чек первой оплаты только что добавленной продажи; false — не загрузился, его прикрепляют в записи. */
export async function uploadSalesReceipt(recordId: string, file: File): Promise<boolean> {
  const body = new FormData();
  body.set("file", file);
  try {
    return (await fetch(salesReceiptPath(recordId, null), { method: "POST", body })).status === 201;
  } catch {
    return false;
  }
}

/** Файлы записи или одной доплаты: ссылки на скачивание (сервер проверяет право сам). */
export function SalesReceiptLinks({ recordId, files, onRemoved }: Readonly<{
  recordId: string; files: readonly SalesReceipt[]; onRemoved?: () => void;
}>) {
  if (!files.length) return null;
  return (
    <ul className="space-y-1">
      {files.map((file) => (
        <li key={file.id} className="flex flex-wrap items-center gap-x-3">
          <a href={salesReceiptFileHref(recordId, file.id)}
            className="inline-flex min-h-11 min-w-0 items-center break-all t-body-compact text-fg underline underline-offset-4">{file.filename}</a>
          {onRemoved ? <RemoveReceipt recordId={recordId} receiptId={file.id} onRemoved={onRemoved} /> : null}
        </li>
      ))}
    </ul>
  );
}

/** «Убрать» в два нажатия: файл пропадает из записи, в хранилище остаётся. */
function RemoveReceipt({ recordId, receiptId, onRemoved }: Readonly<{ recordId: string; receiptId: string; onRemoved: () => void }>) {
  const [asked, setAsked] = useState(false);
  const [failed, setFailed] = useState(false);
  const [pending, start] = useTransition();
  const remove = () => start(async () => {
    const result = await removeSalesReceiptAction(recordId, receiptId, crypto.randomUUID()).catch(() => ({ status: "unavailable" as const }));
    setFailed(result.status !== "saved" && result.status !== "stale");
    if (result.status === "saved" || result.status === "stale") onRemoved();
  });
  return (
    <>
      <button type="button" disabled={pending} className={`${btnGhostCls} min-h-11`} onClick={asked ? remove : () => setAsked(true)}>
        {pending ? "Убираем…" : asked ? "Точно убрать?" : "Убрать"}
      </button>
      {failed ? <span role="alert" className="t-meta text-fg-2">Не удалось убрать файл.</span> : null}
    </>
  );
}

/**
 * Чеки записи продажи (497): первая оплата и каждая сохранённая доплата. Файлы не входят в форму записи — грузятся и убираются сразу;
 * новую доплату сначала сохраняют, потом прикрепляют чек.
 */
export function SalesReceipts({ record, canWrite }: Readonly<{ record: SalesRegisterRow; canWrite: boolean }>) {
  const router = useRouter();
  const refresh = () => router.refresh();
  const targets = [
    { id: null, title: "Первая оплата", text: paymentText(record.paidDate, amountText(record.paidMinor), record.paidCurrency ?? "") },
    ...record.extraPayments.map((item) => ({ id: item.id, title: "Доплата",
      text: paymentText(item.paidOn, amountText(item.amountMinor), item.currency ?? "", item.note) })),
  ];
  return (
    <section aria-label="Чеки" className="space-y-3 border-t border-border pt-4" data-testid="sales-receipts">
      <h2 className="t-item text-fg">Чеки</h2>
      {targets.map((target) => {
        const files = record.receipts.filter((file) => file.extraPaymentId === target.id);
        return (
          <div key={target.id ?? "first"}>
            <p className="t-body-compact text-fg-2"><span className="text-fg">{target.title}</span> · {target.text}</p>
            <SalesReceiptLinks recordId={record.id} files={files} onRemoved={canWrite ? refresh : undefined} />
            {canWrite ? <ReceiptUpload key={files.length} endpoint={salesReceiptPath(record.id, target.id)} label="Прикрепить чек" align="start" /> : null}
          </div>
        );
      })}
    </section>
  );
}
