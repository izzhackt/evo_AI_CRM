"use client";

import { PlusIcon } from "lucide-react";
import { useRef, useState } from "react";

import { DetailSheet } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { GuardedBody, useSheetGuard } from "@/components/staff/admin-next/SheetGuard";
import { sheetEscape } from "@/components/staff/panel/sheet-escape";
import { SPEND_CURRENCIES } from "@/lib/marketing-contract";

import { SPEND_MESSAGES, spendMessageTone, useSpendSubmit } from "./spend-form";

function Field({ id, label, children }: Readonly<{ id: string; label: string; children: React.ReactNode }>) {
  return <div className="grid gap-1.5"><Label htmlFor={id}>{label}</Label>{children}</div>;
}

/**
 * Запись ручного расхода в панели: все поля (`period_start`, `period_end`, `amount`, `currency`, `campaign`, `note`).
 * Esc и щелчок мимо над введённым спрашивают (`useSheetGuard`). `quiet` — кнопка-ссылка рядом с короткой формой.
 */
export function SpendAddSheet({ requestId, defaultStart, defaultEnd, label = "Добавить расход", quiet = false, onSaved }: Readonly<{ requestId: string; defaultStart: string; defaultEnd: string; label?: string; quiet?: boolean; onSaved?: () => void }>) {
  const formRef = useRef<HTMLFormElement>(null);
  const [open, setOpen] = useState(false);
  const guard = useSheetGuard();
  const { state, pending, currentRequestId, submit } = useSpendSubmit(requestId, () => { formRef.current?.reset(); guard.clean(); onSaved?.(); });
  return (
    <DetailSheet
      onEscapeKeyDown={sheetEscape}
      title="Добавить расход"
      help="Расход на Instagram-рекламу. Сумма и валюта записываются как есть, без пересчёта. В итог и цену лида входят только записи, целиком лежащие в периоде."
      trigger={quiet ? <Button variant="link">{label}</Button> : <Button variant="outline"><PlusIcon aria-hidden="true" />{label}</Button>}
      open={open}
      onOpenChange={(next) => { if (next) setOpen(true); else if (guard.allowClose()) setOpen(false); }}
    >
      <GuardedBody guard={guard}><form ref={formRef} aria-busy={pending} className="grid gap-4" onSubmit={submit}>
        <input type="hidden" name="request_id" value={currentRequestId} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="spend-start" label="С какого дня"><Input id="spend-start" name="period_start" type="date" required defaultValue={defaultStart} /></Field>
          <Field id="spend-end" label="По какой день"><Input id="spend-end" name="period_end" type="date" required defaultValue={defaultEnd} /></Field>
          <Field id="spend-amount" label="Сумма"><Input id="spend-amount" name="amount" inputMode="decimal" required maxLength={16} /></Field>
          <Field id="spend-currency" label="Валюта">
            <NativeSelect id="spend-currency" name="currency" required defaultValue="USD">{SPEND_CURRENCIES.map((code) => <option key={code} value={code}>{code}</option>)}</NativeSelect>
          </Field>
        </div>
        <Field id="spend-campaign" label="Кампания, если есть"><Input id="spend-campaign" name="campaign" maxLength={100} /></Field>
        <Field id="spend-note" label="Пометка"><Input id="spend-note" name="note" maxLength={500} /></Field>
        <div><Button type="submit" variant="outline" disabled={pending}>{pending ? "Записываем…" : "Записать расход"}</Button></div>
        {state.status !== "idle" ? <p role={state.status === "saved" ? "status" : "alert"} className={`t-body-compact ${spendMessageTone(state.status)}`}>{SPEND_MESSAGES[state.status]}</p> : null}
      </form></GuardedBody>
    </DetailSheet>
  );
}
