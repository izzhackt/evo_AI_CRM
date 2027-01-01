"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { dateWarning } from "@/lib/date-warnings";
import type { LeadSaleConditions } from "@/lib/lead-sale-conditions-contract";
import { salesReportHref } from "@/lib/v3/inbox-lead-pane";

import { useDirtyGuard } from "../../ai-agents/useDirtyGuard";
import { saleConditionsOverpayment } from "../../blocks/overpayment";
import { SaveConfirm, useSaveConfirm } from "../../blocks/SaveConfirm";

import { ageWarning, fieldIssue, zeroSumWarning, type FieldIssue } from "./lead-field-checks";
import { FIELD_ACTIONS, FIELD_LINK } from "./lead-field-styles";
import { dirtyGroups, fieldValues, groupPayload, LEAVE_CONFIRM, MORE_FIELDS, PRIMARY_FIELDS, type LeadFieldValues } from "./lead-fields";
import { LeadFieldRow } from "./LeadFieldRow";
import { SAVE_ERRORS, useSaveLeadFields } from "./useSaveLeadFields";

const MONTH = new Intl.DateTimeFormat("ru-RU", { month: "long", year: "numeric", timeZone: "Asia/Bishkek" });

export type LeadFieldsSlots = Readonly<{
  /** «Ведёт». */
  before: ReactNode;
  /** «Источник» после основных полей. */
  middle: ReactNode;
  /** То, что под «Ещё поля» кроме полей: «Интересует», переписки, «Приём дела». */
  moreExtra: ReactNode;
  /** Кнопка оплаты рядом с «Договор». */
  actions: ReactNode;
}>;

type Props = LeadFieldsSlots & Readonly<{
  /** null — условия продажи не прочитаны: остаются только готовые строки. */
  conditions: LeadSaleConditions | null;
  readOnly: boolean;
  /** «Сегодня» у даты продажи; null — кнопки нет. Дата сама не подставляется. */
  today: string | null;
  contractHref: string | null;
}>;

/**
 * Поля лида слева, как в amoCRM: правятся на месте, «Сохранить» появляется после правки. «Договор» берёт только
 * сохранённое, поэтому при несохранённых правках на его месте «Сохранить».
 */
export function LeadFields({ conditions, ...rest }: Props) {
  if (conditions) return <Editor conditions={conditions} {...rest} />;
  return (
    <div className="grid gap-0.5" data-testid="v3-lead-fields">
      {rest.before}{rest.middle}{rest.moreExtra}
      {rest.actions ? <div className={FIELD_ACTIONS}>{rest.actions}</div> : null}
    </div>
  );
}

function Editor({ conditions, readOnly, today, contractHref, before, middle, moreExtra, actions }: Props & Readonly<{ conditions: LeadSaleConditions }>) {
  const formId = useId();
  const [saved, setSaved] = useState<LeadFieldValues>(() => fieldValues(conditions));
  const [values, setValues] = useState<LeadFieldValues>(saved);
  const [open, setOpen] = useState(false);
  const [issue, setIssue] = useState<FieldIssue | null>(null);
  const { save, pending, error } = useSaveLeadFields(conditions.leadId, conditions.revision);
  const block = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLDetailsElement>(null);
  const dirty = dirtyGroups(saved, values).length > 0;
  // Стоимость ниже оплаченного — тот же вопрос, что в панели переписки (проверка 30.12.2026, №14): когда уходит продажа.
  const confirm = useSaveConfirm(() => {
    if (!dirtyGroups(saved, values).includes("sale")) return null;
    const body = new FormData();
    for (const [key, value] of Object.entries(groupPayload("sale", values))) body.set(key, value);
    return saleConditionsOverpayment(body, conditions.evoRates);
  });
  const change = (key: string, value: string) => {
    setIssue(null);
    confirm.cancel();
    setValues((previous) => ({ ...previous, [key]: value }));
  };
  useDirtyGuard(dirty && !readOnly, LEAVE_CONFIRM);
  // Отчёт продаж ведёт сюда (`#sale-conditions`): дата и оплата лежат под «Ещё поля», поэтому оно раскрывается.
  useEffect(() => {
    if (window.location.hash !== "#sale-conditions") return;
    if (more.current) more.current.open = true; // `onToggle` запомнит
    block.current?.scrollIntoView({ block: "start" });
  }, []);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found = fieldIssue(saved, values);
    setIssue(found);
    if (!found) {
      if (confirm.guard(event)) setSaved(await save(saved, values));
      return;
    }
    // Поле с замечанием показываем и ставим на него курсор, даже если «Ещё поля» свёрнуты.
    if (more.current && MORE_FIELDS.some((spec) => spec.key === found.key)) more.current.open = true;
    document.getElementById(`lead-field-${found.key}`)?.focus();
  };
  const linked = conditions.linkedSalesRegister;
  const filled = MORE_FIELDS.filter((spec) => (saved[spec.key] ?? "") !== "").length;
  const Rows = readOnly ? "dl" : "div";
  const row = (spec: (typeof PRIMARY_FIELDS)[number]) => (
    <LeadFieldRow key={spec.key} spec={spec} values={values} formId={formId} readOnly={readOnly} disabled={pending} onChange={change}
      issue={issue?.key === spec.key ? issue.message : null}
      warning={spec.key === "student_age" ? ageWarning(saved[spec.key] ?? "", values[spec.key] ?? "")
        : spec.key === "service_cost_raw" ? zeroSumWarning(saved[spec.key] ?? "", values[spec.key] ?? "")
          // Дата продажи уже случилась: прошлое обычно, спрашивают только о будущем и странном годе (№41).
          : spec.kind === "date" ? dateWarning(values[spec.key], "received") : null}
      extra={spec.kind === "date" && today ? <Button type="button" variant="ghost" className="h-8 px-1.5 pointer-coarse:h-11" disabled={pending} onClick={() => change(spec.key, today)}>Сегодня</Button> : null} />
  );

  return (
    <div ref={block} id="sale-conditions" role="group" aria-label="Данные лида" aria-busy={pending} className="grid scroll-mt-4 gap-0.5" data-testid="v3-lead-fields">
      {/* Пустая форма-хозяин: поля ссылаются на неё через `form`, чужие формы внутри блока с ней не смешиваются. */}
      <form id={formId} onSubmit={submit} hidden />
      {before}
      <Rows className="grid gap-0.5">{PRIMARY_FIELDS.map(row)}</Rows>
      {middle}
      <details ref={more} open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
        {/* `!`: staff.css вне слоёв даёт любому `summary` 44 px. */}
        <summary className="inline-flex min-h-8! cursor-pointer items-center t-label text-fg-2 underline underline-offset-4 hover:text-fg pointer-coarse:min-h-11!">
          Ещё поля{filled > 0 ? ` · ${filled}` : ""}
        </summary>
        <div className="grid gap-2 pt-0.5">
          <Rows className="grid gap-0.5">{MORE_FIELDS.map(row)}</Rows>
          {moreExtra}
        </div>
      </details>
      {linked ? (
        <p className="mt-1 t-meta text-fg-2" data-testid="v3-lead-sale-conditions-linked">
          Продажа в отчёте за {MONTH.format(new Date(`${linked.reportMonth}T00:00:00Z`))}:{" "}
          <Link href={salesReportHref(linked.reportMonth, linked.id)} className="text-fg underline underline-offset-4">открыть запись</Link>
          {linked.archived ? " · в архиве" : ""}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-1 t-meta text-danger">
          {SAVE_ERRORS[error]}{" "}
          {error === "stale" || error === "request_conflict" ? (
            <button type="button" className={FIELD_LINK} onClick={() => window.location.reload()}>Обновить карточку</button>
          ) : null}
        </p>
      ) : null}
      <div className={FIELD_ACTIONS}>
        {dirty ? (
          <Button type="submit" form={formId} variant="secondary" disabled={pending}>{pending ? "Сохраняем…" : "Сохранить"}</Button>
        ) : contractHref ? (
          <Button asChild variant="outline"><Link href={contractHref} data-testid="v3-lead-contract">Договор</Link></Button>
        ) : null}
        {actions}
      </div>
      <SaveConfirm asked={confirm.asked} yesRef={confirm.yes} onCancel={confirm.cancel} disabled={pending} form={formId} />
    </div>
  );
}
