"use client";

import { useRef } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { SPEND_CURRENCIES } from "@/lib/marketing-contract";

import { SPEND_MESSAGES, spendMessageTone, useSpendSubmit } from "./spend-form";

/**
 * Расход в один шаг: сумма, валюта, «Записать». Даты — выбранный период, кампании и пометки нет (для них — полная панель
 * рядом). Показывается, только пока ни одна запись расхода не задевает период: иначе вторую легко записать поверх первой.
 * Смена периода — новая форма (`key`): сумма одного месяца не уедет в другой.
 */
export function QuickSpendForm({ requestId, range, rangeLabel, onSaved }: Readonly<{ requestId: string; range: Readonly<{ from: string; to: string }>; rangeLabel: string; onSaved?: () => void }>) {
  const formRef = useRef<HTMLFormElement>(null);
  const { state, pending, currentRequestId, submit } = useSpendSubmit(requestId, () => { formRef.current?.reset(); onSaved?.(); });
  return (
    <form ref={formRef} onSubmit={submit} aria-busy={pending} className="grid min-w-0 gap-1.5" data-testid="marketing-quick-spend">
      <input type="hidden" name="request_id" value={currentRequestId} />
      <input type="hidden" name="period_start" value={range.from} />
      <input type="hidden" name="period_end" value={range.to} />
      <input type="hidden" name="campaign" value="" />
      <input type="hidden" name="note" value="" />
      <Label htmlFor="mk-quick-amount">Расход на Instagram-рекламу за {rangeLabel}</Label>
      <div className="flex flex-wrap items-center gap-2">
        <Input id="mk-quick-amount" name="amount" inputMode="decimal" required maxLength={16} placeholder="Сумма" autoComplete="off" className="w-36" />
        <div className="w-24">
          <NativeSelect name="currency" aria-label="Валюта" required defaultValue="USD">{SPEND_CURRENCIES.map((code) => <option key={code} value={code}>{code}</option>)}</NativeSelect>
        </div>
        <Button type="submit" disabled={pending}>{pending ? "Записываем…" : "Записать"}</Button>
      </div>
      {state.status !== "idle" ? <p role={state.status === "saved" ? "status" : "alert"} className={`t-body-compact ${spendMessageTone(state.status)}`}>{SPEND_MESSAGES[state.status]}</p> : null}
    </form>
  );
}
