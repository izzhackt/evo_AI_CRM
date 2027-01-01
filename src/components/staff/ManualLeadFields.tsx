"use client";

import { WarnedDateInput } from "@/components/staff/blocks/WarnedDateInput";
import { fieldLabelCls, inputCls } from "@/components/ui";
import { LEAD_CHANNEL_UNKNOWN_HINT, LEAD_CHANNELS } from "@/lib/lead-channel-contract";
import { LEAD_DIRECTIONS, MANUAL_LEAD_SOURCES, PERSON_NAME_LIMIT } from "@/lib/platform-manual-lead-contract";
import type { ManualLeadField, ManualLeadProblems } from "@/lib/platform-manual-lead-fields";

/** Что подставлено заранее: лид по звонку (телефон сотрудника) — номер и источник известны. */
export type ManualLeadPrefill = Readonly<{ phone: string; source: keyof typeof MANUAL_LEAD_SOURCES }>;

const CONTROL = `${inputCls} aria-[invalid=true]:border-danger`;

/**
 * Поля «Добавить лида»: ошибка стоит под своим полем. Значения хранит сама форма, а не React, и отправляет её
 * `onSubmit`, а не `action`, поэтому после ответа или ошибки введённое не пропадает.
 */
export function ManualLeadFields({ idPrefix, problems, ownerId, owners, channelUnknown, prefill }: Readonly<{
  idPrefix: string; problems: ManualLeadProblems; ownerId: string;
  owners: readonly Readonly<{ id: string; displayName: string }>[];
  channelUnknown: boolean; prefill?: ManualLeadPrefill;
}>) {
  const errorId = (field: ManualLeadField) => `${idPrefix}-${field}`;
  const invalid = (field: ManualLeadField) => (problems[field] ? { "aria-invalid": true, "aria-describedby": errorId(field) } : {});
  const problem = (field: ManualLeadField) => (problems[field]
    ? <span id={errorId(field)} role="alert" className="mt-1 block t-body-compact text-danger">{problems[field]}</span> : null);
  const hintId = `${idPrefix}-hint`;
  return <>
    <div className="grid gap-4 sm:grid-cols-2">
      <div><label><span className={fieldLabelCls}>Имя</span><input name="name" required maxLength={PERSON_NAME_LIMIT} className={CONTROL} {...invalid("name")} /></label>{problem("name")}</div>
      <div><label><span className={fieldLabelCls}>Телефон</span><input name="phone" type="tel" defaultValue={prefill?.phone} maxLength={50} className={CONTROL} {...invalid("phone")} /></label>{problem("phone")}</div>
      <div><label><span className={fieldLabelCls}>Email, если телефона нет</span><input name="email" type="email" maxLength={320} className={CONTROL} {...invalid("email")} /></label>{problem("email")}</div>
      <div><label><span className={fieldLabelCls}>Источник</span><select name="source" required defaultValue={prefill?.source ?? ""} className={CONTROL} {...invalid("source")}>
        <option value="">Не выбрано</option>{Object.entries(MANUAL_LEAD_SOURCES).map(([key, value]) => <option key={key} value={key}>{value}</option>)}
      </select></label>{problem("source")}</div>
      <div><label><span className={fieldLabelCls}>Откуда узнал</span><select name="channel" required defaultValue="" className={CONTROL}
        aria-describedby={channelUnknown ? hintId : undefined} {...invalid("channel")}>
        <option value="">Не выбрано</option>{Object.entries(LEAD_CHANNELS).map(([key, value]) => <option key={key} value={key}>{value}</option>)}
      </select></label>{problem("channel") ?? (channelUnknown ? <span id={hintId} className="mt-1 block t-body-compact text-fg-2">{LEAD_CHANNEL_UNKNOWN_HINT}</span> : null)}</div>
      <div><label><span className={fieldLabelCls}>Ответственный</span><select name="owner_id" defaultValue={ownerId} required className={CONTROL} {...invalid("owner_id")}>
        {owners.map((owner) => <option key={owner.id} value={owner.id}>{owner.displayName}</option>)}
      </select></label>{problem("owner_id")}</div>
      <div><label><span className={fieldLabelCls}>Направление</span><select name="direction" className={CONTROL} {...invalid("direction")}>
        <option value="">Пока не выбрано</option>{Object.entries(LEAD_DIRECTIONS).map(([key, value]) => <option key={key} value={key}>{value}</option>)}
      </select></label>{problem("direction")}</div>
    </div>
    <details><summary className="t-label min-h-11 cursor-pointer py-3">Следующее действие</summary><div className="grid gap-4 sm:grid-cols-2">
      <div><label><span className={fieldLabelCls}>Что сделать</span><textarea name="next_action" maxLength={500} rows={2} className={CONTROL} {...invalid("next_action")} /></label>{problem("next_action")}</div>
      <div><label><span className={fieldLabelCls}>Срок</span><WarnedDateInput kind="plan" name="due_date" className={CONTROL} {...invalid("due_date")} /></label>{problem("due_date")}</div>
    </div></details>
  </>;
}
