"use client";

import { AmountInput } from "@/components/staff/blocks/AmountInput";
import { inputCls } from "@/components/ui";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { SALE_CONDITION_CURRENCIES, type LeadSaleConditions } from "@/lib/lead-sale-conditions-contract";
import { minorToAmount } from "@/lib/admissions-direct-student-contract";
import type { ConditionsEdit } from "@/lib/v3/inbox-lead-pane-edit";

/** Поля правки трёх групп условий на месте. Имена полей — те, что читает `editFromForm`. */
const PERIODS = [["year", "в год"], ["program", "за программу"]] as const;

function MoneyFields({ minor, currency, label }: Readonly<{ minor: number | null; currency: string | null; label: string }>) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_6rem] gap-2">
      <div className="min-w-0">
        <AmountInput name="amount" autoComplete="off" defaultValue={minor === null ? "" : minorToAmount(minor).replace(/\s/gu, "")} aria-label={label} className={inputCls} />
      </div>
      <NativeSelect name="currency" defaultValue={currency ?? ""} aria-label="Валюта">
        <option value="">—</option>
        {SALE_CONDITION_CURRENCIES.map((code) => <option key={code} value={code}>{code}</option>)}
      </NativeSelect>
    </div>
  );
}

export function ServiceFields({ conditions }: Readonly<{ conditions: LeadSaleConditions }>) {
  return (
    <div className="space-y-2">
      <Input name="service" maxLength={300} defaultValue={conditions.serviceLabel} aria-label="Услуга" placeholder="Услуга" />
      <MoneyFields minor={conditions.serviceCostMinor} currency={conditions.serviceCostCurrency} label="Сумма" />
    </div>
  );
}

export function BudgetFields({ conditions }: Readonly<{ conditions: LeadSaleConditions }>) {
  return (
    <div className="space-y-2">
      <MoneyFields minor={conditions.conditionsBudgetMinor} currency={conditions.conditionsBudgetCurrency} label="Бюджет" />
      <NativeSelect name="period" defaultValue={conditions.conditionsBudgetPeriod ?? ""} aria-label="Период бюджета">
        <option value="">Период не указан</option>
        {PERIODS.map(([code, word]) => <option key={code} value={code}>{word}</option>)}
      </NativeSelect>
    </div>
  );
}

export function WishesFields({ conditions }: Readonly<{ conditions: LeadSaleConditions }>) {
  return (
    <div className="space-y-2">
      <Input name="countries" maxLength={500} defaultValue={conditions.wishesCountries} aria-label="Страны" placeholder="Страны" />
      <Input name="fields" maxLength={500} defaultValue={conditions.wishesStudyFields} aria-label="Направления" placeholder="Направления" />
    </div>
  );
}

/** Форма строки → правка своей группы (без проверки значений: её делает `conditionsFormValues`). */
export function editFromForm(group: ConditionsEdit["group"], form: FormData): ConditionsEdit {
  const text = (name: string) => String(form.get(name) ?? "");
  if (group === "sale") return { group, serviceLabel: text("service"), amount: text("amount"), currency: text("currency") };
  if (group === "conditions") return { group, amount: text("amount"), currency: text("currency"), period: text("period") };
  return { group, countries: text("countries"), studyFields: text("fields") };
}
