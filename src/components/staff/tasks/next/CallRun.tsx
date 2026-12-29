"use client";

import { useRef } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

import { QUEUE_QUIET_LINK } from "../../queue/QueueStates";
import { singleClick } from "../../queue/single-click";
import { CallRunCard } from "./CallRunCard";
import type { TaskLead } from "./task-table-model";
import { useCallRun, type CallOutcome } from "./useCallRun";
import { useStartHere } from "./useStartHere";

const SUMMARY: readonly Readonly<{ outcome: CallOutcome; word: string }>[] = [
  { outcome: "done", word: "Готово" }, { outcome: "moved", word: "Перенесено на завтра" }, { outcome: "skipped", word: "Пропущено" },
];

/** Итог: сколько чего сделано. */
function CallRunSummary({ text, onClose }: Readonly<{ text: string; onClose: () => void }>) {
  const close = useRef<HTMLButtonElement>(null);
  useStartHere(close);
  return (
    <div className="grid justify-items-start gap-4">
      <p className="t-body text-fg">{text}.</p>
      <Button ref={close} variant="outline" onClick={singleClick(onClose)}>Закрыть</Button>
    </div>
  );
}

/**
 * «Обзвон»: клиенты стопки «Перезвонить» по одному, без списка перед глазами. Кнопки — те же команды, что в строке. «Отменить» стоит
 * внутри окна: строка в углу страницы за открытым окном не нажимается. Закрыть можно в любой момент — сделанное уже сохранено. Щелчок мимо
 * окна его не закрывает: туда приходится второй щелчок двойного по «Начать обзвон» и по кнопке последнего клиента.
 */
export function CallRun({ clients, onClose, returnFocus, ...run }: Readonly<{
  clients: Readonly<Record<string, TaskLead>>;
  onClose: () => void;
  /** Куда вернуть клавиатуру: «Начать обзвон», а если список пройден — название стопки: кнопка пропадёт, как только он обновится. */
  returnFocus: (over: boolean) => void;
} & Parameters<typeof useCallRun>[0]>) {
  const { total, position, task, count, next, last } = useCallRun(run);
  const summary = SUMMARY.map(({ outcome, word }) => ({ word, count: count(outcome) })).filter((entry) => entry.count > 0);
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-xl gap-6 p-7" data-testid="call-run" onPointerDownOutside={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => { event.preventDefault(); returnFocus(!task); }}>
        <div className="grid gap-3">
          <DialogHeader className="flex-row items-baseline gap-3">
            <DialogTitle>Обзвон</DialogTitle>
            <DialogDescription className="tabular-nums text-fg-2">{task ? `${position + 1} из ${total}` : "Список закончился"}</DialogDescription>
          </DialogHeader>
          <progress className="v3-call-progress" max={total} value={position} aria-label="Сколько клиентов пройдено" />
        </div>
        {task ? <CallRunCard key={task.key} task={task} client={clients[task.key] ?? null} onNext={next} /> : (
          <CallRunSummary text={summary.length ? summary.map((entry) => `${entry.word}: ${entry.count}`).join(". ") : "Звонить больше некому"} onClose={onClose} />
        )}
        {last ? (
          <p className="-mt-2 flex flex-wrap items-center gap-x-3 t-body-compact text-fg-2" role="status">
            {`${clients[last.task.key]?.name ?? last.task.title}: готово.`}
            <button type="button" data-call-undo="" disabled={last.pending} onClick={singleClick(last.onUndo)} className={QUEUE_QUIET_LINK}>Отменить</button>
            {last.error ? <span role="alert" className="text-danger">{last.error}</span> : null}
          </p>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
