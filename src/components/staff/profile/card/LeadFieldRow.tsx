import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";

import type { LeadFieldSpec, LeadFieldValues } from "./lead-fields";
import { LeadFieldMultiSelect } from "./LeadFieldMultiSelect";

/** Строка карточки: подпись и поле (14 px: CRM только для компьютера). Без права правки — только значение, пустое не показывается. */
export function LeadFieldRow({ spec, values, formId, readOnly, disabled, onChange, extra }: Readonly<{
  spec: LeadFieldSpec;
  values: LeadFieldValues;
  /** Форма-хозяин полей: Enter в поле сохраняет. */
  formId: string;
  readOnly: boolean;
  disabled: boolean;
  onChange: (key: string, value: string) => void;
  extra?: React.ReactNode;
}>) {
  const value = values[spec.key] ?? "";
  const currency = spec.currencyKey ? values[spec.currencyKey] ?? "" : "";
  const id = `lead-field-${spec.key}`;
  if (readOnly) {
    if (value === "") return null;
    const word = spec.options && spec.kind === "select" ? spec.options.find(([code]) => code === value)?.[1] ?? value : value;
    return (
      <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] items-baseline gap-2 py-1">
        <dt className="t-caption text-fg-2">{spec.label}</dt>
        <dd className="min-w-0 break-words t-body-compact text-fg">{currency ? `${word} ${currency}` : word}</dd>
      </div>
    );
  }
  const set = (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => onChange(spec.key, event.target.value);
  return (
    <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] items-center gap-2">
      <label htmlFor={id} className="t-caption text-fg-2">{spec.label}</label>
      <div className="flex min-w-0 items-start gap-1.5">
        {spec.kind === "multi" ? (
          <LeadFieldMultiSelect id={id} label={spec.label} value={value} options={spec.options ?? []} disabled={disabled}
            onChange={(next) => onChange(spec.key, next)} />
        ) : spec.kind === "textarea" ? (
          <Textarea id={id} form={formId} rows={2} className="min-h-16 text-sm" maxLength={spec.maxLength} value={value} disabled={disabled} onChange={set} />
        ) : spec.kind === "select" ? (
          <div className="min-w-0 flex-1">
            <NativeSelect id={id} form={formId} className="text-sm" value={value} disabled={disabled} onChange={set}>
              <option value="">—</option>
              {value !== "" && !spec.options?.some(([code]) => code === value) ? <option value={value}>{value}</option> : null}
              {spec.options?.map(([code, word]) => <option key={code} value={code}>{word}</option>)}
            </NativeSelect>
          </div>
        ) : (
          <Input
            id={id}
            className="text-sm"
            form={formId}
            type={spec.kind === "date" ? "date" : "text"}
            {...(spec.kind === "date" ? { min: "1900-01-01", max: "2100-12-31" } : {})}
            inputMode={spec.kind === "money" ? "decimal" : spec.numeric ? "numeric" : undefined}
            maxLength={spec.kind === "money" || spec.kind === "date" ? undefined : spec.maxLength}
            value={value}
            disabled={disabled}
            onChange={set}
          />
        )}
        {spec.kind === "money" && spec.currencyKey ? (
          <div className="w-[5.5rem] shrink-0">
            <NativeSelect aria-label={`Валюта: ${spec.label}`} form={formId} className="pr-7 pl-2 text-sm" value={currency} disabled={disabled}
              onChange={(event) => onChange(spec.currencyKey!, event.target.value)}>
              <option value="">—</option>
              {spec.options?.map(([code, word]) => <option key={code} value={code}>{word}</option>)}
            </NativeSelect>
          </div>
        ) : null}
        {extra}
      </div>
    </div>
  );
}
