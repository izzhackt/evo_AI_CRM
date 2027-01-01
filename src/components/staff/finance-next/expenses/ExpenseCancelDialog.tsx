"use client";

import { useState, useTransition, type RefObject, type TransitionStartFunction } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { ExpenseEntry } from "@/lib/finance-expenses-contract";
import { formatIsoDay, formatMinor } from "@/lib/marketing-view";
import { cancelExpenseAction } from "@/lib/v3/finance-expenses-actions";

import { EXPENSE_MESSAGES } from "./expense-messages";
import { focusBack } from "./focus-back";

function CancelForm({ entry, pending, start, onDone }: Readonly<{
  entry: ExpenseEntry; pending: boolean; start: TransitionStartFunction; onDone: () => void;
}>) {
  const [requestId] = useState(() => crypto.randomUUID());
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  return (
    <form className="grid gap-4" aria-busy={pending} onSubmit={(event) => {
      event.preventDefault();
      setError("");
      start(async () => {
        const answer = await cancelExpenseAction(requestId, entry.id, reason).catch(() => ({ status: "unavailable" as const }));
        if (answer.status === "saved") onDone(); else setError(EXPENSE_MESSAGES[answer.status]);
      });
    }}>
      <div className="grid gap-1.5"><Label htmlFor="cancel-reason">Почему отменяем</Label>
        <Textarea id="cancel-reason" required maxLength={500} rows={2} value={reason} onChange={(event) => setReason(event.target.value.replace(/[\r\n]+/gu, " "))} /></div>
      {error ? <p role="alert" className="t-body-compact text-danger">{error}</p> : null}
      <DialogFooter><Button type="submit" variant="destructive" disabled={pending || !reason.trim()}>{pending ? "Отменяем…" : "Отменить расход"}</Button></DialogFooter>
    </form>
  );
}

/** Отмена, а не удаление: запись остаётся в журнале с причиной. */
export function ExpenseCancelDialog({ entry, onClose, returnFocus }: Readonly<{
  entry: ExpenseEntry | null; onClose: () => void; returnFocus: RefObject<HTMLElement | null>;
}>) {
  const [pending, start] = useTransition();
  return (
    <Dialog open={entry !== null} onOpenChange={(next) => { if (!next && !pending) onClose(); }}>
      <DialogContent onCloseAutoFocus={focusBack(returnFocus)}>
        <DialogHeader>
          <DialogTitle>Отменить расход</DialogTitle>
          <DialogDescription>{entry ? `${formatIsoDay(entry.paidOn)} · ${formatMinor(String(entry.amountMinor), entry.currency)}${entry.counterparty ? ` · ${entry.counterparty}` : ""}` : ""}</DialogDescription>
        </DialogHeader>
        {entry ? <CancelForm entry={entry} pending={pending} start={start} onDone={onClose} /> : null}
      </DialogContent>
    </Dialog>
  );
}
