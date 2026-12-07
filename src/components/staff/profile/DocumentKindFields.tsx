"use client";

import { useId, useState } from "react";

import { fieldLabelCls } from "@/components/ui";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import {
  OTHER_DOCUMENT_KIND,
  SELECTABLE_DOCUMENT_GROUPS,
  defaultDocumentGroup,
  type DocumentKindOption,
  type DocumentKindOptions,
} from "@/lib/document-slot-choice";

export type DocumentKindFieldsInitial = Readonly<{
  /** Код вида, «other» или "" (ещё не выбран). */
  kind: string;
  /** Своё название для «Другое…» или прежнее название пункта того же вида. */
  label: string;
  group: string;
}>;

/**
 * Поля пункта дела (задача владельца 07.12.2026): «Документ» — выбор из каталога (сначала документы страны дела, которых
 * в деле нет, потом остальные виды, последним «Другое…»), «Название» — только для «Другое…», «Группа» — выбор из групп;
 * при смене вида группа ставится по виду. В форму уходят `kind`, `label`, `group`; проверяет их сервер
 * (`resolveDocumentSlotChoice`). Прежнее название пункта уходит, пока вид не меняли, — так «Сертификат по языку (HSK,
 * IELTS или TOEFL)» не переименовывается при смене группы.
 */
export function DocumentKindFields({
  options,
  initial,
  disabled,
}: Readonly<{
  options: DocumentKindOptions;
  initial: DocumentKindFieldsInitial;
  disabled: boolean;
}>) {
  const id = useId();
  const [kind, setKind] = useState(initial.kind);
  const [group, setGroup] = useState(initial.group);
  const [customLabel, setCustomLabel] = useState(initial.kind === OTHER_DOCUMENT_KIND ? initial.label : "");
  const other = kind === OTHER_DOCUMENT_KIND;
  const chosen: DocumentKindOption | undefined = [...options.country, ...options.other].find((option) => option.kind === kind);
  // Вид не меняли — прежнее название пункта; выбрали документ страны — его название из списка; иначе — название вида.
  const catalogLabel = kind === initial.kind && initial.kind !== OTHER_DOCUMENT_KIND ? initial.label : chosen?.label ?? "";

  function choose(next: string) {
    setKind(next);
    const option = [...options.country, ...options.other].find((item) => item.kind === next);
    setGroup(option ? option.group : defaultDocumentGroup(next));
  }

  return (
    <>
      <div className="min-w-0 flex-1 basis-64">
        <label htmlFor={`${id}-kind`} className={fieldLabelCls}>Документ</label>
        <NativeSelect id={`${id}-kind`} name="kind" required value={kind} disabled={disabled}
          onChange={(event) => choose(event.target.value)}>
          <option value="" disabled>Выберите документ</option>
          {options.country.length > 0 ? (
            <optgroup label="Документы страны">
              {options.country.map((option) => <option key={option.kind} value={option.kind}>{option.label}</option>)}
            </optgroup>
          ) : null}
          <optgroup label={options.country.length > 0 ? "Другие документы" : "Документы"}>
            {options.other.map((option) => <option key={option.kind} value={option.kind}>{option.label}</option>)}
          </optgroup>
          <option value={OTHER_DOCUMENT_KIND}>Другое…</option>
        </NativeSelect>
      </div>
      {other ? (
        <div className="min-w-0 flex-1 basis-64">
          <label htmlFor={`${id}-label`} className={fieldLabelCls}>Название</label>
          <Input id={`${id}-label`} name="label" required maxLength={500} value={customLabel} disabled={disabled}
            onChange={(event) => setCustomLabel(event.target.value)} />
        </div>
      ) : (
        <input type="hidden" name="label" value={catalogLabel} />
      )}
      <div className="min-w-0 flex-1 basis-64">
        <label htmlFor={`${id}-group`} className={fieldLabelCls}>Группа</label>
        <NativeSelect id={`${id}-group`} name="group" required value={group} disabled={disabled}
          onChange={(event) => setGroup(event.target.value)}>
          {SELECTABLE_DOCUMENT_GROUPS.map((option) => <option key={option.code} value={option.code}>{option.label}</option>)}
        </NativeSelect>
      </div>
    </>
  );
}
