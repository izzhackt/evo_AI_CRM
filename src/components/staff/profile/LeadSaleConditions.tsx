"use client";

import Link from "next/link";
import { useActionState, useEffect, useState } from "react";

import { btnCls, btnGhostCls, Card, cn, inputCls, fieldLabelCls } from "@/components/ui";
import {
  saveLeadSaleConditionsGroupAction,
  type SaveLeadSaleConditionsActionState,
} from "@/lib/platform-sales-actions";
import {
  SALE_CONDITION_CURRENCIES,
  type LeadSaleConditions as LeadSaleConditionsSnapshot,
  type SaleConditionCurrency,
} from "@/lib/lead-sale-conditions-contract";
import { salesReportHref } from "@/lib/v3/inbox-lead-pane";
import { QUEUE_CONFIRM } from "../queue/queue-buttons";
import { submitKeepingValues, useSaleConditionsRevision } from "./LeadCardFieldsForm";

const MESSAGES: Record<Exclude<SaveLeadSaleConditionsActionState["status"], "idle">, string> = {
  saved: "Сохранено.",
  invalid: "Проверьте поля, суммы и валюту.",
  forbidden: "Нет доступа к этому действию.",
  stale: "Условия изменил другой сотрудник. «Обновить карточку» загрузит актуальные данные и удалит все несохранённые изменения на этой странице.",
  request_conflict: "Этот запрос уже использован. «Обновить карточку» загрузит актуальные данные и удалит все несохранённые изменения на этой странице.",
  unavailable: "Сохранение не подтверждено. Проверьте подключение и повторите.",
};

/** Чем чаще всего записывают суммы продаж: по истории оплат это USD, сомы — единицы. */
const USUAL_SALE_CURRENCY: SaleConditionCurrency = "USD";

const MONTH_LABEL = new Intl.DateTimeFormat("ru-RU", { month: "long", year: "numeric", timeZone: "Asia/Bishkek" });

function decimal(minor: number | null): string {
  return minor === null ? "" : `${Math.floor(minor / 100)}.${String(minor % 100).padStart(2, "0")}`;
}
function toMinor(value: string): string {
  if (value.trim() === "") return "";
  const normalized = value.trim().replace(",", ".");
  if (!/^\d{1,11}(\.\d{1,2})?$/.test(normalized)) return "invalid";
  const [whole, cents = ""] = normalized.split(".");
  return String(BigInt(whole) * BigInt(100) + BigInt(cents.padEnd(2, "0")));
}
function reportMonthLabel(reportMonth: string): string {
  const parsed = new Date(`${reportMonth}T00:00:00Z`);
  return Number.isFinite(parsed.valueOf()) ? MONTH_LABEL.format(parsed) : reportMonth;
}

type Draft = Readonly<{
  serviceLabel: string; signingDate: string; costAmount: string; costCurrency: string;
  paidAmount: string; paidCurrency: string; paymentNote: string;
}>;

/** В группе «Условия продажи» ещё ничего не записано — только тогда форма вправе что-то предложить. */
function nothingSaved(conditions: LeadSaleConditionsSnapshot): boolean {
  return !conditions.serviceLabel && !conditions.signingDate && !conditions.paymentNote
    && !conditions.serviceCostRaw && conditions.serviceCostMinor === null
    && !conditions.paidRaw && conditions.paidMinor === null;
}

/** `today` — предложить сегодняшнюю дату и обычную валюту пустой группе; null — показать ровно то, что записано. */
function draftFrom(conditions: LeadSaleConditionsSnapshot, today: string | null): Draft {
  const suggest = today !== null && nothingSaved(conditions);
  const currency = suggest ? USUAL_SALE_CURRENCY : "";
  return {
    serviceLabel: conditions.serviceLabel, signingDate: conditions.signingDate ?? (suggest ? today : ""),
    costAmount: decimal(conditions.serviceCostMinor), costCurrency: conditions.serviceCostCurrency ?? currency,
    paidAmount: decimal(conditions.paidMinor), paidCurrency: conditions.paidCurrency ?? currency,
    paymentNote: conditions.paymentNote,
  };
}

/**
 * «Условия продажи» — unified workflow S2 (plan §5/§6). Filling this block
 * never adds a row to the sales report; the report reads these exact fields
 * back once a Sales rep chooses this lead and a curator and saves.
 *
 * This is one of FOUR sibling blocks (with «Пожелания»/«Образование»/
 * «Условия» in `LeadCardFieldsForm.tsx`) sharing the same revisioned row —
 * see `SaleConditionsRevisionProvider`'s doc comment there for why
 * `expected_revision` comes from that shared context instead of this
 * block's own `conditions.revision` prop, and why a save here no longer
 * calls `router.refresh()`.
 */
export function LeadSaleConditions({
  leadId,
  conditions,
  requestId,
  readOnly = false,
  quiet = false,
  bare = false,
  today = null,
  saleHref = null,
}: {
  leadId: string;
  conditions: LeadSaleConditionsSnapshot;
  requestId: string;
  readOnly?: boolean;
  /** «Сохранить условия» — спокойная кнопка, не второй красный. */
  quiet?: boolean;
  /**
   * Lead 360 (Э4): группа правки без своей карточки — заголовок и якорь
   * `#sale-conditions` у раскрытия, которое её держит.
   */
  bare?: boolean;
  /**
   * День организации: пустой форме непроданного лида предлагаются сегодняшняя дата продажи и обычная валюта.
   * Это только значения на экране, записываются они кнопкой «Сохранить условия». null — ничего не предлагать.
   */
  today?: string | null;
  /** «Оформить продажу» рядом с сохранением — когда стоимость и дата уже записаны; null — действия здесь нет. */
  saleHref?: string | null;
}) {
  const { revision, bump } = useSaleConditionsRevision();
  const suggestFor = readOnly ? null : today;
  const [draft, setDraft] = useState(() => draftFrom(conditions, suggestFor));
  // Предложенную валюту без суммы не отправляем: пара «сумма и валюта» неполная, и сервер откажет.
  const [suggestedCurrency, setSuggestedCurrency] = useState(() => {
    const suggested = suggestFor !== null && nothingSaved(conditions);
    return { cost: suggested, paid: suggested };
  });
  // Правки после последней отправки и было ли в ней всё, что нужно продаже (стоимость и дата).
  const [edited, setEdited] = useState(false);
  const [sentComplete, setSentComplete] = useState(false);
  const [state, action, pending] = useActionState(
    saveLeadSaleConditionsGroupAction,
    { status: "idle", requestId, leadId, revision: null } as SaveLeadSaleConditionsActionState,
  );
  const locked = readOnly || pending;
  const update = (key: keyof Draft, value: string) => {
    setEdited(true);
    setDraft((previous) => ({ ...previous, [key]: value }));
  };
  const costCurrency = suggestedCurrency.cost && !draft.costAmount.trim() ? "" : draft.costCurrency;
  const paidCurrency = suggestedCurrency.paid && !draft.paidAmount.trim() ? "" : draft.paidCurrency;
  const complete = state.status === "saved" ? sentComplete
    : state.status === "idle" && conditions.serviceCostMinor !== null && conditions.signingDate !== null;
  const offerSale = saleHref !== null && !edited && !pending && complete;
  // «Сохранено.» — пока на экране то, что сохранено; после новой правки строка уходит.
  const message = state.status === "idle" || (state.status === "saved" && (edited || pending)) ? null : MESSAGES[state.status];

  // No router.refresh()/remount on save: that used to remount all four
  // sibling blocks, wiping whatever they had typed but not yet saved. We
  // instead bump the shared revision context, so every block's next submit
  // (this one's too — the fields stay editable) carries the fresh
  // expected_revision; a saved result also brings a new request_id. NOTE: the
  // linked sales-register preview below (`conditions.linkedSalesRegister`)
  // still reflects only the last SSR fetch.
  // On "stale"/"request_conflict" we deliberately do NOT auto-refresh
  // either: that would wipe the user's own unsaved draft here. The explicit
  // «Обновить» button below does it instead.
  useEffect(() => {
    if (state.status === "saved" && state.revision !== null) bump(state.revision);
  }, [bump, state.status, state.revision]);

  const currencySelect = (label: string, value: string, onChange: (value: string) => void) => (
    <label>
      <span className={fieldLabelCls}>{label}</span>
      <select value={value} disabled={locked} onChange={(event) => onChange(event.target.value)} className={cn(inputCls, "min-h-11 w-full")}>
        <option value="">Не указана</option>
        {SALE_CONDITION_CURRENCIES.map((code: SaleConditionCurrency) => (
          <option key={code} value={code}>{code}</option>
        ))}
      </select>
    </label>
  );

  const body = (
      <div className={bare ? "space-y-4" : "space-y-4 p-4"} data-testid="v3-lead-sale-conditions">
        {conditions.linkedSalesRegister ? (
          <p className="text-sm text-fg-2" data-testid="v3-lead-sale-conditions-linked">
            Продажа в отчёте за {reportMonthLabel(conditions.linkedSalesRegister.reportMonth)}
            {": "}
            <Link
              href={salesReportHref(conditions.linkedSalesRegister.reportMonth, conditions.linkedSalesRegister.id)}
              className="text-fg underline underline-offset-4 hover:text-fg-2"
            >
              открыть запись
            </Link>
            {conditions.linkedSalesRegister.archived ? " · в архиве" : ""}
          </p>
        ) : null}
        <form
          action={action}
          onSubmit={(event) => {
            setEdited(false);
            setSentComplete(draft.costAmount.trim() !== "" && draft.signingDate !== "");
            submitKeepingValues(event, action);
          }}
          className="space-y-4"
          aria-busy={pending}
        >
          <input type="hidden" name="lead_id" value={leadId} />
          <input type="hidden" name="expected_revision" value={revision} />
          <input type="hidden" name="request_id" value={state.requestId} />
          <input type="hidden" name="field_group" value="sale" />
          <label className="block">
            <span className={fieldLabelCls}>Услуга/пакет</span>
            <input
              name="service_label"
              value={draft.serviceLabel}
              onChange={(event) => update("serviceLabel", event.target.value)}
              maxLength={300}
              disabled={locked}
              className={cn(inputCls, "min-h-11 w-full")}
            />
          </label>
          <label className="block max-w-60">
            <span className={fieldLabelCls}>Дата продажи</span>
            <input
              type="date"
              name="signing_date"
              value={draft.signingDate}
              onChange={(event) => update("signingDate", event.target.value)}
              min="1900-01-01"
              max="2100-12-31"
              disabled={locked}
              className={cn(inputCls, "min-h-11 w-full font-mono text-sm")}
            />
          </label>
          <div className="grid gap-3 @2xl:grid-cols-2">
            <div className="grid grid-cols-[minmax(0,1fr)_8.5rem] gap-3">
              <label>
                <span className={fieldLabelCls}>Сумма</span>
                <input
                  id="sale-cost"
                  inputMode="decimal"
                  pattern="[0-9]+([.,][0-9]{1,2})?"
                  value={draft.costAmount}
                  onChange={(event) => update("costAmount", event.target.value)}
                  disabled={locked}
                  className={cn(inputCls, "min-h-11 w-full")}
                />
              </label>
              {currencySelect("Валюта стоимости", draft.costCurrency, (value) => {
                setSuggestedCurrency((previous) => ({ ...previous, cost: false }));
                update("costCurrency", value);
              })}
            </div>
            <div className="grid grid-cols-[minmax(0,1fr)_8.5rem] gap-3">
              <label>
                <span className={fieldLabelCls}>Оплачено</span>
                <input
                  inputMode="decimal"
                  pattern="[0-9]+([.,][0-9]{1,2})?"
                  value={draft.paidAmount}
                  onChange={(event) => update("paidAmount", event.target.value)}
                  disabled={locked}
                  className={cn(inputCls, "min-h-11 w-full")}
                />
              </label>
              {currencySelect("Валюта оплаты", draft.paidCurrency, (value) => {
                setSuggestedCurrency((previous) => ({ ...previous, paid: false }));
                update("paidCurrency", value);
              })}
            </div>
          </div>
          <label className="block">
            <span className={fieldLabelCls}>Заметка об оплате</span>
            <textarea
              name="payment_note"
              value={draft.paymentNote}
              onChange={(event) => update("paymentNote", event.target.value)}
              maxLength={2000}
              rows={2}
              disabled={locked}
              className={cn(inputCls, "w-full")}
            />
          </label>
          <input type="hidden" name="service_cost_raw" value={draft.costAmount} />
          <input type="hidden" name="service_cost_minor" value={toMinor(draft.costAmount)} />
          <input type="hidden" name="service_cost_currency" value={costCurrency} />
          <input type="hidden" name="paid_raw" value={draft.paidAmount} />
          <input type="hidden" name="paid_minor" value={toMinor(draft.paidAmount)} />
          <input type="hidden" name="paid_currency" value={paidCurrency} />
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" disabled={locked} className={cn(quiet ? btnGhostCls : btnCls, "min-h-11")}>
              {pending ? "Сохраняем…" : "Сохранить условия"}
            </button>
            {offerSale ? (
              <Link href={saleHref} className={cn(QUEUE_CONFIRM, "hover:border-fg-2 hover:bg-fg-2")} data-testid="v3-lead-sale-next">Оформить продажу</Link>
            ) : null}
            {message ? (
              <p role={state.status === "saved" ? "status" : "alert"} className="text-sm text-fg-2">
                {message}
              </p>
            ) : null}
          </div>
          {state.status === "stale" || state.status === "request_conflict" ? (
            <button type="button" className={cn(btnGhostCls, "min-h-11")} onClick={() => window.location.reload()}>
              Обновить карточку
            </button>
          ) : null}
        </form>
      </div>
  );
  return bare ? body : <Card eyebrow title="Условия продажи" id="sale-conditions">{body}</Card>;
}
