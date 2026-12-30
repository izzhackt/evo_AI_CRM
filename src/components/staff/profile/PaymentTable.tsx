"use client";

import { useEffect, useRef } from "react";

import { Icon } from "@/components/icons";
import { StatusBadge } from "@/components/kit/StatusBadge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { MoneySum } from "@/lib/money-kgs";
import { caseMoneyWords } from "@/lib/v3/wording";

import { CaseAgreementTrancheEditor } from "./CaseAgreementForms";
import { CasePaymentReceiptUpload } from "./CasePaymentReceiptUpload";
import { CASE_MONEY_ROW_ACTION, casePaymentLines, caseRowRemoval, moneyAmount, moneyDay, type CaseMoneyLine, type CaseMoneyPlanLine } from "./case-money-view";
import { KgsHint } from "./KgsHint";
import { usePaymentDesk } from "./PaymentDesk";
import { RemovalConfirm } from "./PaymentRemoval";

const words = caseMoneyWords.pay;

const TONE = { paid: "ok", expected: "neutral", overdue: "danger", refund: "warn" } as const;

/** Дата, сумма, статус и чек — оплаты и ещё открытые платежи графика в одном списке. */
export function PaymentTable() {
  const desk = usePaymentDesk();
  const { lines, archived } = casePaymentLines(desk.agreement, desk.today);
  const several = desk.agreement.tranches.length > 1;
  return (
    <div data-testid="v3-case-agreement-tranches">
      <PaymentNoticeLine />
      <p className="sr-only">{words.columns.date}, {words.columns.amount}, {words.columns.status}, {words.columns.receipt}</p>
      <div className="hidden grid-cols-[4.5rem_minmax(0,14rem)_8.5rem_minmax(0,1fr)_2.75rem] gap-3 pb-1 t-caption text-fg-3 @3xl:grid" aria-hidden="true">
        <span>{words.columns.date}</span>
        <span>{words.columns.amount}</span>
        <span>{words.columns.status}</span>
        <span>{words.columns.receipt}</span>
        <span />
      </div>
      <ul className="border-t border-border">
        {lines.map((line) => (
          <PaymentRow key={`${line.kind}:${line.id}`} line={line} several={several} />
        ))}
        {lines.length === 0 ? <li className="py-2.5 t-body-compact text-fg-3">{caseMoneyWords.schedule.empty}</li> : null}
      </ul>
      {archived.length > 0 ? (
        <div className="border-t border-border pt-2">
          <p className="t-caption text-fg-3">{caseMoneyWords.schedule.archivedPayments}</p>
          <ul>
            {archived.map((payment) => (
              <li key={payment.id} className="flex min-h-11 flex-wrap items-center gap-x-3 t-meta text-fg-2">
                <time dateTime={payment.occurredOn} className="tabular-nums">{moneyDay(payment.occurredOn, desk.today)}</time>
                <span className="t-body-compact tabular-nums text-fg">{payment.eventType === "refund" ? "−" : ""}{moneyAmount(payment.amountMinor, payment.currency)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

/** Что только что произошло: живая область всегда на месте, пустая — не занимает места. */
function PaymentNoticeLine() {
  const { notice } = usePaymentDesk();
  const line = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (notice?.focus) line.current?.focus(); }, [notice]);
  return <p ref={line} role="status" tabIndex={-1} data-testid="v3-case-payment-notice" className="pb-2 t-body-compact text-fg empty:sr-only">{notice?.text}</p>;
}

/** «Отмена»: подтверждение уходит, фокус возвращается на «⋯» этой строки. */
function closeRemoval(remove: (id: string | null) => void, id: string) {
  remove(null);
  document.getElementById(menuId(id))?.focus();
}
const menuId = (id: string) => `case-payment-row-${id}`;

/** Сумма строки числом, как в `amountLabel`: возврат — с минусом, открытый платёж — его остаток. */
function lineSum(line: CaseMoneyLine): MoneySum {
  if (line.kind === "payment") return { currency: line.payment.currency, minor: `${line.status === "refund" ? "-" : ""}${line.payment.amountMinor}` };
  const { outstandingMinor, amountMinor, currency } = line.tranche;
  return { currency, minor: BigInt(outstandingMinor) > BigInt(0) ? outstandingMinor : amountMinor };
}

function PaymentRow({ line, several }: Readonly<{ line: CaseMoneyLine; several: boolean }>) {
  const desk = usePaymentDesk();
  const removal = desk.canWrite ? caseRowRemoval(line) : null;
  // Правка названия и срока: из строки графика, а у закрытого платежа — из первой его оплаты.
  const editable = desk.canWrite && (line.kind === "plan" || line.canEdit);
  const amount = `${line.kind === "payment" && line.status === "refund" ? "−" : ""}${line.amountLabel}`;
  const name = line.kind === "plan" || line.canEdit
    ? line.tranche.label
    : (line.status === "refund" ? words.rowRefund : words.rowPayment)(line.tranche.label, amount, line.date ? moneyDay(line.date, desk.today) : "");
  return (
    <li className="border-t border-border py-2 first:border-t-0">
      <div className="grid grid-cols-[4.5rem_minmax(0,1fr)_2.75rem] items-start gap-x-3 gap-y-1 @3xl:grid-cols-[4.5rem_minmax(0,14rem)_8.5rem_minmax(0,1fr)_2.75rem] @3xl:items-center">
        <time dateTime={line.date ?? undefined} className="pt-0.5 font-mono t-meta tabular-nums text-fg @3xl:pt-0">
          {line.date ? moneyDay(line.date, desk.today) : "—"}
        </time>
        <div className="min-w-0">
          <p className="flex flex-wrap items-baseline gap-x-2 t-body-compact font-semibold tabular-nums text-fg">
            {amount}
            <KgsHint sums={[lineSum(line)]} rates={desk.rates} />
          </p>
          {line.kind === "payment" && line.who ? <p className="t-meta text-fg-3">{line.who}</p> : null}
          {line.kind === "plan" || (line.kind === "payment" && several) ? (
            <p className="break-words t-meta text-fg-3">
              {line.kind === "plan" ? line.tranche.label : line.trancheLabel}
              {line.kind === "plan" && line.remainderOf ? <> · {caseMoneyWords.schedule.remainderOf} <span className="tabular-nums">{line.remainderOf}</span></> : null}
            </p>
          ) : null}
        </div>
        <div className="col-start-3 row-start-1 justify-self-end @3xl:col-start-5">
          {editable || removal ? <RowMenu id={line.id} name={name} line={editable ? line : undefined} removal={removal !== null} /> : null}
        </div>
        <div className="col-span-2 col-start-2 flex flex-wrap items-center gap-x-3 gap-y-1 @3xl:contents">
          <span className="@3xl:col-start-3 @3xl:row-start-1"><StatusBadge label={words.status[line.status]} tone={TONE[line.status]} /></span>
          <span className="flex min-w-0 flex-wrap items-center gap-x-3 @3xl:col-start-4 @3xl:row-start-1">{line.kind === "payment" ? <Receipts line={line} /> : <PlanAction line={line} />}</span>
        </div>
      </div>
      {editable && desk.editingId === line.tranche.id ? (
        <CaseAgreementTrancheEditor studentCaseId={desk.agreement.studentCaseId} tranche={line.tranche} canArchive={false} embedded onClose={() => desk.edit(null)} />
      ) : null}
      {removal && desk.removingId === line.id ? <RemovalConfirm removal={removal} onClose={() => closeRemoval(desk.remove, line.id)} /> : null}
    </li>
  );
}

function Receipts({ line }: Readonly<{ line: Extract<CaseMoneyLine, { kind: "payment" }> }>) {
  const desk = usePaymentDesk();
  const payment = line.payment;
  return (
    <>
      {payment.receipts.map((receipt) => (
        <a key={receipt.id} className={`${CASE_MONEY_ROW_ACTION} min-w-0 max-w-full break-all`} href={`/api/v2/payment-receipt-files/${desk.agreement.studentCaseId}/${receipt.id}/download`}>
          {receipt.originalFilename}
        </a>
      ))}
      {payment.eventType === "payment" && payment.receipts.length === 0 ? (
        <>
          <span className="t-meta text-fg-3">{caseMoneyWords.schedule.noReceipt}</span>
          {desk.canWrite ? <CasePaymentReceiptUpload paymentEventId={payment.id} /> : null}
        </>
      ) : null}
    </>
  );
}

function PlanAction({ line }: Readonly<{ line: CaseMoneyPlanLine }>) {
  const desk = usePaymentDesk();
  if (!desk.canWrite || line.status === "paid" || BigInt(line.tranche.outstandingMinor) <= BigInt(0)) return null;
  return (
    <button type="button" className={CASE_MONEY_ROW_ACTION} onClick={() => desk.openForm({ mode: "paid", obligationId: line.tranche.id })}>
      {words.markPaid}
    </button>
  );
}

/**
 * «⋯» строки: меню Radix (Esc и щелчок мимо закрывают, открыто одно). У строки графика — оплата, правка и «Удалить»;
 * у оплаты — «Удалить» и, у первой оплаты закрытого платежа, «Изменить название и срок».
 */
function RowMenu({ id, name, line, removal }: Readonly<{ id: string; name: string; line?: CaseMoneyLine; removal: boolean }>) {
  const desk = usePaymentDesk();
  const plan = line?.kind === "plan";
  const canPay = plan && line.status !== "paid" && BigInt(line.tranche.outstandingMinor) > BigInt(0);
  const trigger = useRef<HTMLButtonElement>(null);
  // Пункт, который открывает форму, правку или подтверждение, отдаёт им фокус, когда меню закроется: Radix иначе вернул бы его
  // на «⋯», а раньше (пока меню открыто) ловушка фокуса меню забрала бы его назад.
  const focusAfter = useRef<"form" | "editor" | "confirm" | null>(null);
  const handOverFocus = (event: Event) => {
    const kind = focusAfter.current;
    focusAfter.current = null;
    if (!kind) return;
    event.preventDefault();
    const scope = kind === "form" ? trigger.current?.closest("[data-testid=v3-case-agreement]") : trigger.current?.closest("li");
    const target = { form: "[data-testid=v3-case-agreement-payment] input[name=amount]", editor: "form input[name=label]", confirm: "[data-remove-cancel]" }[kind];
    scope?.querySelector<HTMLElement>(target)?.focus();
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button ref={trigger} id={menuId(id)} variant="ghost" size="icon" aria-label={`${words.rowActions}: ${name}`}><Icon name="more-horizontal" size={20} /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60" onCloseAutoFocus={handOverFocus}>
        {canPay ? <DropdownMenuItem onSelect={() => { focusAfter.current = "form"; desk.openForm({ mode: "paid", obligationId: line.tranche.id }); }}>{words.markPaidMenu}</DropdownMenuItem> : null}
        {line ? <DropdownMenuItem onSelect={() => { focusAfter.current = "editor"; desk.edit(line.tranche.id); }}>{plan ? words.edit : words.editPaid}</DropdownMenuItem> : null}
        {removal ? <DropdownMenuItem onSelect={() => { focusAfter.current = "confirm"; desk.remove(id); }}>{words.remove}</DropdownMenuItem> : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
