"use client";

import { useActionState, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { deleteCasePaymentRowAction } from "@/lib/platform-case-removal-actions";
import type { CaseRemovalState } from "@/lib/platform-case-removal-contract";
import { caseMoneyWords } from "@/lib/v3/wording";

import { moneyAmount, type CaseRowRemoval } from "./case-money-view";
import { usePaymentDesk } from "./PaymentDesk";
import { QUEUE_CONFIRM, QUEUE_SECONDARY } from "../queue/queue-buttons";

const words = caseMoneyWords.pay;
const removalWords = caseMoneyWords.removal;

function question(removal: CaseRowRemoval): string {
  const amount = moneyAmount(removal.amountMinor, removal.currency);
  if (removal.kind === "unpaid_plan") return words.removeConfirm;
  if (removal.kind === "remainder") return words.removeRemainderConfirm(amount, moneyAmount(removal.paidMinor ?? "0", removal.currency));
  return removal.refund ? removalWords.confirmRefund(amount) : removalWords.confirmPayment(amount);
}

/** Подтверждение «Удалить» на месте строки. Повтор после неизвестного итога — тот же запрос с тем же номером. */
export function RemovalConfirm({ removal, onClose }: Readonly<{ removal: CaseRowRemoval; onClose: () => void }>) {
  const desk = usePaymentDesk();
  const router = useRouter();
  const [requestId] = useState(() => crypto.randomUUID());
  const frozen = useRef<FormData | null>(null);
  const [state, action, pending] = useActionState(async (previous: CaseRemovalState, form: FormData): Promise<CaseRemovalState> => {
    const submitted = frozen.current ?? form;
    frozen.current = submitted;
    try {
      const result = await deleteCasePaymentRowAction(previous, submitted);
      if (result.status !== "unavailable") frozen.current = null;
      if (result.status === "saved") {
        desk.announce(removalWords.done[removal.refund ? "refund" : removal.kind](moneyAmount(removal.amountMinor, removal.currency)), true);
        desk.remove(null);
        router.refresh();
      }
      return result;
    } catch {
      return { ...previous, status: "unavailable" };
    }
  }, { status: "idle", requestId } as CaseRemovalState);
  const refused = state.status !== "idle" && state.status !== "saved" ? state.status : null;
  const stale = refused !== null && refused !== "unavailable";
  return (
    <form action={action} className="mt-2 grid gap-2 rounded-ctl border border-border bg-surface-2 p-3" data-testid="v3-case-payment-remove">
      <input type="hidden" name="request_id" value={requestId} />
      <input type="hidden" name="student_case_id" value={desk.agreement.studentCaseId} />
      <input type="hidden" name="row_kind" value={removal.kind} />
      <input type="hidden" name="row_id" value={removal.rowId} />
      <input type="hidden" name="expected_amount_minor" value={removal.amountMinor} />
      <p className="t-body-compact text-fg">
        {question(removal)}
        {removal.kind === "payment" ? <span className="block text-fg-2">{removalWords.returnNote}</span> : null}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button className={QUEUE_CONFIRM} disabled={pending || stale || state.status === "saved"}>{pending ? words.saving : words.remove}</button>
        <button type="button" className={QUEUE_SECONDARY} data-remove-cancel="" onClick={onClose}>{words.cancel}</button>
        {refused === "changed" || refused === "invalid" || refused === "blocked" ? (
          <button type="button" className={QUEUE_SECONDARY} onClick={() => { onClose(); router.refresh(); }}>{removalWords.refresh}</button>
        ) : null}
      </div>
      {refused ? <p role="alert" className="t-body-compact text-danger">{(state.reason && removalWords.deleteBlocked[state.reason]) || removalWords.deleteRefusals[refused]}</p> : null}
    </form>
  );
}
