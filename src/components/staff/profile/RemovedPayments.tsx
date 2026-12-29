"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { DetailSheet } from "@/components/kit/DetailSheet";
import { restoreCasePaymentRowAction } from "@/lib/platform-case-removal-actions";
import type { CasePaymentRemoval, CasePaymentRemovals, CaseRemovalState } from "@/lib/platform-case-removal-contract";
import { caseMoneyWords } from "@/lib/v3/wording";

import { CaseMoneyMenu } from "./CaseMoney";
import { moneyAmount, moneyDay, moneyMomentDay } from "./case-money-view";
import { usePaymentDesk } from "./PaymentDesk";
import { QUEUE_SECONDARY } from "../queue/queue-buttons";

const words = caseMoneyWords.removal;

/** «⋯» карточки «Оплата» с пунктом «Удалённые (N)» (только когда есть что показать) и его выезжающая панель. */
export function RemovedPaymentsMenu({ data }: Readonly<{ data: CasePaymentRemovals }>) {
  const [open, setOpen] = useState(false);
  const count = data.removals.length;
  return (
    <>
      <CaseMoneyMenu extra={count > 0 ? [{ label: words.menu(count), onSelect: () => setOpen(true), testId: "v3-case-money-removed-open" }] : []} />
      <DetailSheet title={words.title} open={open} onOpenChange={setOpen}>
        <RemovedList data={data} />
      </DetailSheet>
    </>
  );
}

export function RemovedList({ data }: Readonly<{ data: CasePaymentRemovals }>) {
  const desk = usePaymentDesk();
  const [done, setDone] = useState<string | null>(null);
  const status = useRef<HTMLParagraphElement>(null);
  // Номер запроса живёт вместе со списком: повтор «Вернуть» после неизвестного итога уходит с тем же.
  const [requestIds] = useState(() => new Map<string, string>());
  const requestId = (id: string) => requestIds.get(id) ?? requestIds.set(id, crypto.randomUUID()).get(id)!;
  // Возвращённая строка уходит из списка вместе с фокусом: он переходит на слова о том, что вернулось.
  useEffect(() => { if (done) status.current?.focus(); }, [done]);
  const canWrite = desk.canWrite && data.canWrite;
  return (
    <div className="grid gap-2" data-testid="v3-case-money-removed">
      <p ref={status} role="status" tabIndex={-1} className="t-body-compact text-fg empty:sr-only">{done}</p>
      {data.removals.length === 0 ? <p className="t-body-compact text-fg-3">{words.empty}</p> : (
        <ul className="divide-y divide-border">
          {data.removals.map((removal) => (
            <RemovedRow key={removal.id} removal={removal} canWrite={canWrite} requestId={() => requestId(removal.id)}
              onRestored={(message) => { setDone(message); desk.announce(message, false); }} />
          ))}
        </ul>
      )}
    </div>
  );
}

function RemovedRow({ removal, canWrite, requestId, onRestored }: Readonly<{
  removal: CasePaymentRemoval; canWrite: boolean; requestId: () => string; onRestored: (message: string) => void;
}>) {
  const desk = usePaymentDesk();
  const amount = moneyAmount(removal.amountMinor, removal.currency);
  const kind = removal.refund ? "refund" : removal.kind;
  const name = [words.kinds[kind], removal.label].filter(Boolean).join(", ");
  // Тому, кто не пишет, причину база не даёт: ему не на что отвечать «нельзя».
  const blocked = removal.canRestore || !canWrite ? null
    : (removal.blockedReason !== null && words.blocked[removal.blockedReason]) || words.blockedFallback;
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2.5">
      <div className="min-w-0 flex-1 basis-56">
        <p className="break-words t-body-compact text-fg">
          <span className="tabular-nums">{removal.dateOn ? moneyDay(removal.dateOn, desk.today) : "—"}</span>
          {" · "}<b className="font-semibold tabular-nums">{amount}</b>
          {" · "}{words.kinds[kind]}
          {removal.label ? <> · {removal.label}</> : null}
        </p>
        <p className="t-meta text-fg-3">
          {words.deletedBy} {removal.deletedBy ? <>{removal.deletedBy} · </> : null}
          <time dateTime={removal.deletedAt} className="tabular-nums">{moneyMomentDay(removal.deletedAt, desk.today)}</time>
          {removal.receiptCount > 0 ? <> · {words.receipts(removal.receiptCount)}</> : null}
        </p>
        {blocked ? <p className="t-meta text-fg-2">{blocked}</p> : null}
      </div>
      {!blocked && canWrite ? (
        <RestoreButton removal={removal} label={`${words.restore}: ${amount}, ${name}`} requestId={requestId}
          onRestored={() => onRestored(words.restored[kind](amount))} />
      ) : null}
    </li>
  );
}

function RestoreButton({ removal, label, requestId, onRestored }: Readonly<{
  removal: CasePaymentRemoval; label: string; requestId: () => string; onRestored: () => void;
}>) {
  const desk = usePaymentDesk();
  const router = useRouter();
  const [id] = useState(requestId);
  const [state, action, pending] = useActionState(async (previous: CaseRemovalState, form: FormData): Promise<CaseRemovalState> => {
    try {
      const result = await restoreCasePaymentRowAction(previous, form);
      if (result.status === "saved") {
        onRestored();
        router.refresh();
      }
      return result;
    } catch {
      return { ...previous, status: "unavailable" };
    }
  }, { status: "idle", requestId: id } as CaseRemovalState);
  const refused = state.status !== "idle" && state.status !== "saved" ? state.status : null;
  return (
    <>
      <form action={action}>
        <input type="hidden" name="request_id" value={id} />
        <input type="hidden" name="student_case_id" value={desk.agreement.studentCaseId} />
        <input type="hidden" name="removal_id" value={removal.id} />
        <button className={QUEUE_SECONDARY} aria-label={label} disabled={pending || state.status === "saved"}>{pending ? words.restoring : words.restore}</button>
      </form>
      {refused ? (
        <div className="flex basis-full flex-wrap items-center gap-2">
          <p role="alert" className="t-body-compact text-danger">{(state.reason && words.blocked[state.reason]) || words.restoreRefusals[refused]}</p>
          {refused !== "unavailable" && refused !== "forbidden" ? <button type="button" className={QUEUE_SECONDARY} onClick={() => router.refresh()}>{words.refresh}</button> : null}
        </div>
      ) : null}
    </>
  );
}
