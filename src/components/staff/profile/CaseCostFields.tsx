"use client";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { caseCostCurrencyChoices, caseCostFieldValues, type CaseServiceCost } from "@/lib/platform-case-cost-contract";
import { caseCostWords as words } from "@/lib/v3/wording";

/** Постоянная ссылка на функцию: фокус ставится один раз, когда поле появилось. */
const focusOnMount = (node: HTMLInputElement | null) => node?.focus();

/** «Стоимость договора» и «Валюта». После оплаты список валют сужен до той, в которой уже платили. */
export function CaseCostFields({ cost, focus }: Readonly<{ cost: CaseServiceCost; focus: boolean }>) {
  const values = caseCostFieldValues(cost);
  const choices = caseCostCurrencyChoices(cost);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-3" data-testid="v3-case-cost-fields">
      <Label className="flex-col items-stretch gap-1.5">{words.amount}
        <Input name="cost" inputMode="decimal" defaultValue={values.amount} autoComplete="off" ref={focus ? focusOnMount : undefined} />
      </Label>
      <Label className="flex-col items-stretch gap-1.5">{words.currency}
        <NativeSelect name="cost_currency" defaultValue={values.currency}>
          {choices.map((currency) => <option key={currency} value={currency}>{currency}</option>)}
        </NativeSelect>
      </Label>
    </div>
  );
}
