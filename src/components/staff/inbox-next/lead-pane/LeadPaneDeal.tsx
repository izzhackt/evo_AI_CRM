"use client";

import Link from "next/link";

import { saleConditionsOverpayment } from "@/components/staff/blocks/overpayment";
import { StageChip } from "@/components/staff/blocks/StatusChip";
import { LEAD_SALE_CONDITION_GROUP_KEYS, type LeadSaleConditions } from "@/lib/lead-sale-conditions-contract";
import { saveLeadSaleConditionsGroupAction } from "@/lib/platform-sales-actions";
import type { SalesStageChip } from "@/lib/v3/stages";
import { salesReportHref, type LeadPaneRow } from "@/lib/v3/inbox-lead-pane";
import { applyConditionsEdit, CONDITIONS_REFUSALS, conditionsFormValues, type ConditionsEdit } from "@/lib/v3/inbox-lead-pane-edit";

import { BudgetFields, editFromForm, ServiceFields, WishesFields } from "./LeadPaneDealFields";
import { LeadPaneInlineEdit } from "./LeadPaneInlineEdit";

const GROUP_OF: Readonly<Record<string, ConditionsEdit["group"]>> = { service: "sale", budget: "conditions", wishes: "wishes" };
const ROW_LINK = "inline-flex min-h-11 items-center t-label text-fg-2 underline underline-offset-4 hover:text-fg";

/** Текущая сделка: этап (смена — на карточке лида), услуга и сумма, оплачено, бюджет, страны. Условия пишет группа миграции 213. */
export function LeadPaneDeal({ leadId, conditions, rows, stage, profileHref, onSaved }: Readonly<{
  leadId: string;
  conditions: LeadSaleConditions | null;
  rows: readonly LeadPaneRow[];
  stage: SalesStageChip | null;
  profileHref: string | null;
  onSaved: (conditions: LeadSaleConditions) => void;
}>) {
  /** Поля группы, как их отправляет запись. null — правка неверна. */
  function groupBody(edit: ConditionsEdit): FormData | null {
    const values = conditions && conditionsFormValues(conditions, edit);
    if (!values) return null;
    const body = new FormData();
    for (const key of LEAD_SALE_CONDITION_GROUP_KEYS[edit.group]) body.set(key, values[key]);
    return body;
  }

  // Стоимость ниже оплаченного — тот же вопрос, что на карточке лида (проверка 30.12.2026, №14), по тем же полям.
  function overpayment(form: FormData): string | null {
    const body = groupBody(editFromForm("sale", form));
    return body && saleConditionsOverpayment(body, conditions?.evoRates);
  }

  async function save(edit: ConditionsEdit, requestId: string): Promise<string | null> {
    if (!conditions) return CONDITIONS_REFUSALS.unavailable;
    const body = groupBody(edit);
    if (!body) return CONDITIONS_REFUSALS.invalid;
    body.set("lead_id", leadId); body.set("expected_revision", String(conditions.revision));
    body.set("request_id", requestId); body.set("field_group", edit.group);
    const result = await saveLeadSaleConditionsGroupAction({ status: "idle", requestId, leadId: null, revision: null }, body);
    if (result.status === "saved" && result.revision !== null) { onSaved(applyConditionsEdit(conditions, edit, Number(result.revision))); return null; }
    return result.status === "idle" || result.status === "saved" ? CONDITIONS_REFUSALS.unavailable : CONDITIONS_REFUSALS[result.status];
  }

  return (
    <>
      <dl className="divide-y divide-border">
      {stage ? (
        <div className="py-1.5" data-testid="v3-lead-pane-stage">
          <dt className="t-meta text-fg-2">Этап</dt>
          <dd className="mt-1 flex flex-wrap items-center gap-x-3">
            <StageChip label={stage.label} phase={stage.phase} />
            {profileHref && !stage.unsorted ? <Link href={profileHref} className={ROW_LINK}>Сменить этап</Link> : null}
          </dd>
        </div>
      ) : null}
      {rows.map((row) => {
        const group = GROUP_OF[row.key];
        if (!conditions || !group) return <LeadPaneInlineEdit key={row.key} label={row.label} value={row.value} editable={false} fields={null} submit={async () => null} />;
        return (
          <LeadPaneInlineEdit key={row.key} label={row.label} value={row.value} editable={row.editable} testId={`v3-lead-pane-${row.key}`}
            fields={group === "sale" ? <ServiceFields conditions={conditions} /> : group === "conditions" ? <BudgetFields conditions={conditions} /> : <WishesFields conditions={conditions} />}
            question={group === "sale" ? overpayment : undefined}
            submit={(form, requestId) => save(editFromForm(group, form), requestId)} />
        );
      })}
      </dl>
      {conditions?.linkedSalesRegister ? (
        <div className="border-t border-border">
          <Link href={salesReportHref(conditions.linkedSalesRegister.reportMonth, conditions.linkedSalesRegister.id)} className={ROW_LINK} data-testid="v3-lead-pane-report">
            Продажа в отчёте
          </Link>
        </div>
      ) : null}
    </>
  );
}
