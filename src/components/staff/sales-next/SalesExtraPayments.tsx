"use client";

import { btnGhostCls, fieldLabelCls, inputCls } from "@/components/ui";
import { AmountInput } from "@/components/staff/blocks/AmountInput";
import { SALES_CURRENCIES } from "@/lib/platform-sales-register-contract";
import { bishkekDay } from "@/lib/platform-organization-time";

import { DateWarning } from "../blocks/DateWarning";
import { extraDrafts, type ExtraDraft } from "./sales-payment-draft";

/**
 * Доплаты записи (499): дата, сумма, валюта, примечание. С суммой дата обязательна; без суммы — это заметка о будущем платеже.
 * Список заменяется целиком при сохранении записи; поля без `name` — в команду уходит один JSON из формы.
 */
export function SalesExtraPayments({ value, onChange, currency }: Readonly<{ value: string; onChange: (json: string) => void; currency: string }>) {
  const rows = extraDrafts(value);
  const set = (next: readonly ExtraDraft[]) => onChange(JSON.stringify(next));
  const change = (index: number, key: keyof ExtraDraft, text: string) => set(rows.map((row, at) => (at === index ? { ...row, [key]: text } : row)));
  const control = `${inputCls} min-h-11 w-full min-w-0`;
  return (
    <fieldset className="space-y-3 border-t border-border pt-4" data-testid="sales-extra-payments">
      <legend className="t-label">Доплаты</legend>
      {rows.map((row, index) => (
        <div key={row.id} className="grid grid-cols-2 gap-3 rounded-card border border-border p-3">
          <label className="min-w-0"><span className={fieldLabelCls}>Дата</span>
            <input type="date" min="2000-01-01" max={row.amount.trim() ? bishkekDay() : undefined} required={Boolean(row.amount.trim())} value={row.paid_on}
              aria-describedby={`extra-${row.id}-warning`} onChange={(event) => change(index, "paid_on", event.target.value)} className={control} />
            <DateWarning id={`extra-${row.id}-warning`} value={row.paid_on} kind="received" /></label>
          <label className="min-w-0"><span className={fieldLabelCls}>Сумма</span>
            <AmountInput value={row.amount}
              onChange={(event) => change(index, "amount", event.target.value)} className={control} /></label>
          <label className="min-w-0"><span className={fieldLabelCls}>Валюта</span>
            <select value={row.currency} onChange={(event) => change(index, "currency", event.target.value)} className={control}>
              <option value="">Не указана</option>{SALES_CURRENCIES.map((code) => <option key={code} value={code}>{code}</option>)}
            </select></label>
          <label className="min-w-0"><span className={fieldLabelCls}>Примечание</span>
            <input maxLength={200} value={row.note} onChange={(event) => change(index, "note", event.target.value)} className={control} /></label>
          <button type="button" className={`${btnGhostCls} col-span-2 min-h-11 justify-self-start`}
            onClick={() => set(rows.filter((_, at) => at !== index))}>Убрать доплату</button>
        </div>
      ))}
      {rows.length < 50 ? <button type="button" className={`${btnGhostCls} min-h-11`}
        onClick={() => set([...rows, { id: crypto.randomUUID(), paid_on: "", amount: "", currency, note: "" }])}>Добавить доплату</button> : null}
    </fieldset>
  );
}
