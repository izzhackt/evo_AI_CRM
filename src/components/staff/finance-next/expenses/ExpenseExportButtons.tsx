"use client";

import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import type { ExpenseFilters } from "@/lib/finance-expenses-contract";
import { exportExpensesAction } from "@/lib/v3/finance-expenses-actions";

const FAILED = {
  empty: "За этот период нечего выгружать.",
  too_large: "Слишком много записей: сузьте период.",
  denied: "Нет права на расходы.",
  unavailable: "Не получилось выгрузить. Повторите.",
} as const;

function save({ filename, base64, mime }: Readonly<{ filename: string; base64: string; mime: string }>) {
  const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))], { type: mime }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** Файл тех же записей, что на экране (период и фильтры), без отменённых. */
export function ExpenseExportButtons({ filters }: Readonly<{ filters: ExpenseFilters }>) {
  const [note, setNote] = useState("");
  const [pending, start] = useTransition();
  const query = { from: filters.from, to: filters.to, category: filters.category ?? "", currency: filters.currency ?? "", q: filters.query ?? "" };
  const download = (format: "csv" | "xlsx") => {
    setNote("");
    start(async () => {
      const answer = await exportExpensesAction(query, format).catch(() => ({ status: "unavailable" as const }));
      if (answer.status === "file") save(answer); else setNote(FAILED[answer.status]);
    });
  };
  return (
    <>
      <Button type="button" variant="outline" disabled={pending} onClick={() => download("xlsx")}>Excel</Button>
      <Button type="button" variant="outline" disabled={pending} onClick={() => download("csv")}>CSV</Button>
      {note ? <span role="status" className="t-meta text-fg-2">{note}</span> : null}
    </>
  );
}
