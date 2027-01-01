"use client";

import { useActionState, useState } from "react";

import { DetailSheet } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SaveConfirm, useSaveConfirm } from "@/components/staff/blocks/SaveConfirm";
import { sheetEscape } from "@/components/staff/panel/sheet-escape";
import { salesRateDoubt } from "./sales-rate-check";
import { saveSalesEvoRateAction, type SalesEvoRateActionState } from "@/lib/platform-sales-register-actions";
import { SALES_RATE_CURRENCIES, type SalesEvoRates, type SalesRateCurrency } from "@/lib/sales-evo-rate";

const MESSAGE: Readonly<Record<Exclude<SalesEvoRateActionState["status"], "idle">, string>> = {
  saved: "Курс сохранён. Долг пересчитан.",
  invalid: "Введите курс больше нуля, например 87,5.",
  forbidden: "Курс задаёт тот, кто задаёт план продаж.",
  unavailable: "Не удалось сохранить курс. Повторите.",
};

/** Одна валюта: «1 USD = [87,5] KGS» и «Сохранить»; ответ сервера — словами под полем. */
function RateRow({ currency, rate }: Readonly<{ currency: SalesRateCurrency; rate: number | undefined }>) {
  const [value, setValue] = useState(rate === undefined ? "" : String(rate).replace(".", ","));
  const [state, action, pending] = useActionState(saveSalesEvoRateAction, { status: "idle", currency } as SalesEvoRateActionState);
  const id = `sales-rate-${currency}`;
  // Курс, сильно не похожий на прежний или обычный, — сначала вопрос.
  const confirm = useSaveConfirm((form) => salesRateDoubt(currency, String(form.get("rate") ?? ""), rate));
  return (
    <form action={action} onSubmit={confirm.guard} onChange={confirm.cancel} aria-busy={pending} className="grid gap-2">
      <input type="hidden" name="currency" value={currency} />
      <Label htmlFor={id}>1 {currency} в сомах</Label>
      <div className="flex items-center gap-2">
        <Input id={id} name="rate" inputMode="decimal" autoComplete="off" required value={value} onChange={(event) => setValue(event.target.value)}
          placeholder={currency === "USD" ? "87,5" : ""} className="min-h-11 w-36 tabular-nums" />
        <span className="t-body-compact text-fg-2">KGS</span>
        <Button type="submit" variant="outline" disabled={pending} className="ms-auto">{pending ? "Сохраняем…" : "Сохранить"}</Button>
      </div>
      <SaveConfirm asked={confirm.asked} yesRef={confirm.yes} onCancel={confirm.cancel} disabled={pending} />
      {state.status !== "idle" && confirm.asked === null ? <p role={state.status === "saved" ? "status" : "alert"} className="t-body-compact text-fg-2">{MESSAGE[state.status]}</p> : null}
    </form>
  );
}

/**
 * «Курс EVO» (владелец 11.12.2026): один курс на валюту для долга продаж, оплаченных в сомах по договору в USD или EUR. Сумма «Оплачено в
 * валюте договора», которую ввёл менеджер, главнее курса. Кнопка — только у того, кто задаёт план; сервер проверяет право сам.
 */
export function SalesRateSheet({ rates }: Readonly<{ rates: SalesEvoRates }>) {
  return (
    <DetailSheet title="Курс EVO" description="По нему переводятся суммы в сомы и считается долг, если оплата и договор в разных валютах."
      onEscapeKeyDown={sheetEscape} trigger={<Button variant="outline" id="sales-rate">Курс EVO</Button>}>
      <div className="grid gap-6">
        {SALES_RATE_CURRENCIES.map((currency) => <RateRow key={currency} currency={currency} rate={rates[currency]} />)}
      </div>
    </DetailSheet>
  );
}
