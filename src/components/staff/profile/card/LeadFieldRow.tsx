import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

import { FIELD_BOX, FIELD_LABEL, FIELD_ROW, FIELD_VALUE } from "./lead-field-styles";
import type { LeadFieldSpec, LeadFieldValues } from "./lead-fields";
import { LeadFieldMultiSelect } from "./LeadFieldMultiSelect";
import { LeadSelect } from "./LeadSelect";

/** Строка карточки: подпись и поле (14 px: CRM только для компьютера). Без права правки — только значение, пустое не показывается. */
export function LeadFieldRow({ spec, values, formId, readOnly, disabled, onChange, extra, issue = null, warning = null }: Readonly<{
  spec: LeadFieldSpec;
  values: LeadFieldValues;
  /** Форма-хозяин полей: Enter в поле сохраняет. */
  formId: string;
  readOnly: boolean;
  disabled: boolean;
  onChange: (key: string, value: string) => void;
  extra?: React.ReactNode;
  /** Почему значение не сохранить (красным под полем) и подсказка без запрета (жёлтым). */
  issue?: string | null;
  warning?: string | null;
}>) {
  const value = values[spec.key] ?? "";
  const currency = spec.currencyKey ? values[spec.currencyKey] ?? "" : "";
  const id = `lead-field-${spec.key}`;
  if (readOnly) {
    if (value === "") return null;
    const word = spec.options && spec.kind === "select" ? spec.options.find(([code]) => code === value)?.[1] ?? value : value;
    return (
      <div className={cn(FIELD_ROW, "items-baseline py-1")}>
        <dt className="t-caption text-fg-2">{spec.label}</dt>
        <dd className={cn("min-w-0 break-words t-body-compact text-fg", spec.kind === "money" && "whitespace-nowrap")}>{currency ? `${word} ${currency}` : word}</dd>
      </div>
    );
  }
  const set = (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => onChange(spec.key, event.target.value);
  const note = issue ?? warning;
  const checked = { "aria-invalid": issue ? true : undefined, "aria-describedby": note ? `${id}-note` : undefined };
  return (
    <div className={FIELD_ROW}>
      <label htmlFor={id} className={FIELD_LABEL}>{spec.label}</label>
      {/* Дате нужно ~137 px: вместе с «Сегодня» в колонку не входит, и кнопка переносится под неё. */}
      <div className={cn(FIELD_VALUE, spec.kind === "date" && "flex-wrap")}>
        {spec.kind === "multi" ? (
          <LeadFieldMultiSelect id={id} label={spec.label} value={value} options={spec.options ?? []} disabled={disabled}
            onChange={(next) => onChange(spec.key, next)} />
        ) : spec.kind === "textarea" ? (
          // Одна строка, растёт с текстом; где `field-sizing` не поддерживается — тянется за угол.
          <Textarea id={id} form={formId} rows={1} placeholder="—" maxLength={spec.maxLength} value={value} disabled={disabled} onChange={set}
            className={cn(FIELD_BOX, "field-sizing-content max-h-40 min-h-8 resize-none py-[4.5px] not-supports-[field-sizing:content]:resize-y")} />
        ) : spec.kind === "select" ? (
          <LeadSelect wrapperClassName="flex-1" id={id} form={formId} className={value === "" ? "text-fg-3" : undefined} value={value} disabled={disabled} onChange={set}>
            <option value="">—</option>
            {value !== "" && !spec.options?.some(([code]) => code === value) ? <option value={value}>{value}</option> : null}
            {spec.options?.map(([code, word]) => <option key={code} value={code}>{word}</option>)}
          </LeadSelect>
        ) : (
          <Input
            id={id}
            // У даты нет подсказки-«—»: пустая приглушена, а значок календаря мышью виден при наведении и фокусе.
            className={cn(FIELD_BOX, "h-8", spec.kind === "date" && "min-w-[8.75rem] flex-1 pointer-fine:[&:not(:hover):not(:focus-within)::-webkit-calendar-picker-indicator]:invisible",
              spec.kind === "date" && value === "" && "text-fg-3",
              // Сумма не растягивается на всю колонку: валюта стоит сразу после числа, как в режиме чтения («1500.00 USD»).
              spec.kind === "money" && "w-28 flex-none supports-[field-sizing:content]:w-auto supports-[field-sizing:content]:field-sizing-content supports-[field-sizing:content]:min-w-12 supports-[field-sizing:content]:max-w-28")}
            form={formId}
            type={spec.kind === "date" ? "date" : "text"}
            {...(spec.kind === "date" ? { min: "1900-01-01", max: "2100-12-31" } : { placeholder: "—" })}
            inputMode={spec.kind === "money" ? "decimal" : spec.numeric ? "numeric" : undefined}
            maxLength={spec.kind === "money" || spec.kind === "date" ? undefined : spec.maxLength}
            value={value}
            disabled={disabled}
            onChange={set}
            {...checked}
          />
        )}
        {spec.kind === "money" && spec.currencyKey ? (
          <LeadSelect wrapperClassName="w-[4.25rem] shrink-0" aria-label={`Валюта: ${spec.label}`} form={formId} value={currency} disabled={disabled}
            {...checked}
            className={cn("pr-5", currency === "" && "text-fg-3")} onChange={(event) => onChange(spec.currencyKey!, event.target.value)}>
            <option value="">—</option>
            {spec.options?.map(([code, word]) => <option key={code} value={code}>{word}</option>)}
          </LeadSelect>
        ) : null}
        {extra}
      </div>
      {note ? <p id={`${id}-note`} role={issue ? "alert" : undefined} className={cn("col-start-2 t-meta", issue ? "text-danger" : "text-warn")}>{note}</p> : null}
    </div>
  );
}
