"use client";

import { useState, useTransition, type RefObject, type TransitionStartFunction } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { EXPENSE_CURRENCIES, type ExpenseCategory } from "@/lib/finance-expenses-contract";
import { decimal } from "@/lib/lead-sale-conditions-form-values";
import { addExpenseAction, type ExpenseFormInput } from "@/lib/v3/finance-expenses-actions";

import { EXPENSE_MESSAGES } from "./expense-messages";
import { focusBack } from "./focus-back";

export type ExpensePrefill = Readonly<{
  categoryId: string; amountMinor: number; currency: string; counterparty: string; description: string; direction: string; campaign: string;
  periodStart: string; periodEnd: string;
}>;
/** Что записали: по этому экран говорит, если расход не виден в выбранном периоде. */
export type ExpenseSaved = Omit<ExpenseFormInput, "requestId">;

function Field({ id, label, children }: Readonly<{ id: string; label: string; children: React.ReactNode }>) {
  return <div className="grid min-w-0 gap-1.5"><Label htmlFor={id}>{label}</Label>{children}</div>;
}

function ExpenseForm({ prefill, categories, today, pending, start, onSaved }: Readonly<{
  prefill: ExpensePrefill | null; categories: readonly ExpenseCategory[]; today: string; pending: boolean;
  start: TransitionStartFunction; onSaved: (saved: ExpenseSaved) => void;
}>) {
  // Один номер на форму: повтор после обрыва не запишет расход второй раз.
  const [requestId] = useState(() => crypto.randomUUID());
  const [error, setError] = useState("");
  const open = categories.filter((category) => !category.archived);
  // Валюту не из списка не подменяем сомами: пусть человек выберет сам.
  const currency = !prefill ? "KGS" : (EXPENSE_CURRENCIES as readonly string[]).includes(prefill.currency) ? prefill.currency : "";
  const day = { type: "date", min: "2000-01-01", max: "2100-12-31" } as const;
  return (
    <form className="grid gap-4" aria-busy={pending} onSubmit={(event) => {
      event.preventDefault();
      const values = Object.fromEntries(new FormData(event.currentTarget)) as unknown as ExpenseSaved;
      setError("");
      start(async () => {
        const answer = await addExpenseAction({ ...values, requestId }).catch(() => ({ status: "unavailable" as const }));
        if (answer.status === "saved") onSaved(values); else setError(EXPENSE_MESSAGES[answer.status]);
      });
    }}>
      <div className="grid grid-cols-2 gap-4">
        <Field id="add-paid" label="Дата оплаты"><Input {...day} id="add-paid" name="paidOn" required max={today} defaultValue={today} /></Field>
        <Field id="add-category" label="Категория"><NativeSelect id="add-category" name="categoryId" required defaultValue={open.some((c) => c.id === prefill?.categoryId) ? prefill?.categoryId : ""}>
          <option value="" disabled>Выберите</option>
          {open.map((category) => <option key={category.id} value={category.id}>{category.label}</option>)}
        </NativeSelect></Field>
        <Field id="add-amount" label="Сумма"><Input id="add-amount" name="amount" inputMode="decimal" required maxLength={16} defaultValue={prefill ? decimal(String(prefill.amountMinor)) : ""} /></Field>
        <Field id="add-currency" label="Валюта"><NativeSelect id="add-currency" name="currency" required defaultValue={currency}>
          {currency ? null : <option value="" disabled>Выберите</option>}
          {EXPENSE_CURRENCIES.map((code) => <option key={code} value={code}>{code}</option>)}</NativeSelect></Field>
      </div>
      <Field id="add-counterparty" label="Кому"><Input id="add-counterparty" name="counterparty" maxLength={200} defaultValue={prefill?.counterparty} /></Field>
      <Field id="add-description" label="За что"><Input id="add-description" name="description" maxLength={500} defaultValue={prefill?.description} /></Field>
      <details className="grid gap-4" open={Boolean(prefill?.periodStart || prefill?.direction || prefill?.campaign)}>
        <summary className="cursor-pointer t-body-compact text-fg-2">Расход за несколько дней, направление, кампания</summary>
        <div className="mt-3 grid grid-cols-2 gap-4">
          <Field id="add-start" label="Расход с"><Input {...day} id="add-start" name="periodStart" defaultValue={prefill?.periodStart} /></Field>
          <Field id="add-end" label="по"><Input {...day} id="add-end" name="periodEnd" defaultValue={prefill?.periodEnd} /></Field>
          <Field id="add-direction" label="Направление"><Input id="add-direction" name="direction" maxLength={100} defaultValue={prefill?.direction} /></Field>
          <Field id="add-campaign" label="Кампания"><Input id="add-campaign" name="campaign" maxLength={100} defaultValue={prefill?.campaign} /></Field>
        </div>
      </details>
      {error ? <p role="alert" className="t-body-compact text-danger">{error}</p> : null}
      <DialogFooter><Button type="submit" disabled={pending}>{pending ? "Записываем…" : "Записать расход"}</Button></DialogFooter>
    </form>
  );
}

/** Окно «Добавить расход»; «Повторить» открывает его с теми же данными и сегодняшней датой. */
export function ExpenseAddDialog({ state, onClose, onSaved, categories, today, returnFocus }: Readonly<{
  state: Readonly<{ prefill: ExpensePrefill | null }> | null; onClose: () => void; onSaved: (saved: ExpenseSaved) => void;
  categories: readonly ExpenseCategory[]; today: string; returnFocus: RefObject<HTMLElement | null>;
}>) {
  const [pending, start] = useTransition();
  return (
    // Пока идёт запись, окно не закрыть: новое окно отправило бы тот же расход с новым номером.
    <Dialog open={state !== null} onOpenChange={(next) => { if (!next && !pending) onClose(); }}>
      <DialogContent className="max-w-xl" aria-describedby={undefined} onInteractOutside={(event) => event.preventDefault()}
        onCloseAutoFocus={focusBack(returnFocus)}>
        <DialogHeader><DialogTitle>Добавить расход</DialogTitle></DialogHeader>
        {state ? <ExpenseForm prefill={state.prefill} categories={categories} today={today} pending={pending} start={start} onSaved={onSaved} /> : null}
      </DialogContent>
    </Dialog>
  );
}
