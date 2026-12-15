import type { RefObject } from "react";

import { Button } from "@/components/ui/button";
import { removalMessage, type BoardError, type RemovalNotice } from "@/components/staff/admissions-board/board-model";
import { cn } from "@/lib/utils";

const TEXT = "t-body-compact min-w-0 flex-[1_1_16rem] break-words py-2 text-fg";

/**
 * Строки уведомлений доски поступления нового вида — те же слова и роли, что у прежней: одна красная строка отказа (причина и где
 * дело сейчас), строка «убрано из воронки» с «Вернуть» и строка итога «Отменить». Строки и их вежливые живые области держат ссылки `errorRef` и `noticeRef`: на них возвращается фокус.
 */
export function AdmissionsNotices({ error, errorRef, noticeRef, removal, moveShown, moveText, onRestore }: Readonly<{
  error: BoardError | null;
  errorRef: RefObject<HTMLDivElement | null>;
  noticeRef: RefObject<HTMLDivElement | null>;
  removal: RemovalNotice | null;
  moveShown: boolean;
  moveText: string | null;
  onRestore: (notice: RemovalNotice) => void;
}>) {
  return (
    <>
      {error ? (
        <div ref={errorRef} tabIndex={-1} role="alert" className="mb-3 flex flex-wrap items-center gap-x-3 rounded-card border border-danger bg-danger-weak px-4 outline-none">
          <p className="t-body-compact min-w-0 flex-[1_1_16rem] break-words py-2 text-danger">{error.where ? `${error.message} ${error.where}` : error.message}</p>
        </div>
      ) : null}
      <div ref={noticeRef} tabIndex={-1}
        className={cn("outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring", (removal || moveShown) && "mb-3 flex flex-col rounded-card border border-border bg-card px-4 py-1")}>
        <div className={removal ? "flex flex-wrap items-center gap-x-3" : undefined}>
          <p role="status" className={removal ? TEXT : undefined}>{removal ? removalMessage(removal) : null}</p>
          {removal?.phase === "removed" ? <Button variant="ghost" onClick={() => onRestore(removal)}>Вернуть в воронку</Button> : null}
        </div>
        <p role="status" className={moveShown ? TEXT : moveText ? "sr-only" : undefined}>{moveText}</p>
      </div>
    </>
  );
}
