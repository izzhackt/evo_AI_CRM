"use client";

import { useActionState, useEffect, useId, useRef, useState } from "react";

import { btnGhostCls, cn } from "@/components/ui";
import { studentPasswordResetMessage, type StudentPasswordResetActionState } from "@/lib/student-account-contract";
import { resetStudentPasswordAction } from "@/lib/student-password-reset-actions";
import { cabinetWords } from "@/lib/v3/cabinet-wording";

/**
 * Новый временный пароль студенту (344, 07.11.2026; с 374 — администратору и куратору этого дела): «Выдать новый пароль»
 * тому, кто в кабинет не входил, «Сбросить пароль» — тому, кто входил. Старый пароль перестаёт работать, поэтому сначала
 * подтверждение. Новый временный пароль виден один раз — CRM его не хранит, — вместе с логином и готовым сообщением для
 * WhatsApp; блок стоит на одном месте, и обычное обновление карточки показанный пароль не стирает (его держит
 * `CaseCabinetAccount`, внутри которого он стоит). Что за состояние кабинета, говорит карточка выше, здесь только действие.
 */
export function CaseCabinetReset({ studentCaseId, requestId, login, email, label, portalOrigin }: Readonly<{
  studentCaseId: string;
  requestId: string;
  login: string | null;
  email: string | null;
  /** Подпись кнопки: `cabinetWords.reset.forNeverSignedIn` или `forSignedIn`. */
  label: string;
  portalOrigin: string;
}>) {
  const id = useId();
  const [state, action, pending] = useActionState(resetStudentPasswordAction, { status: "idle", requestId } as StudentPasswordResetActionState);
  const [confirming, setConfirming] = useState(false);
  const [copied, setCopied] = useState(false);
  const openRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const doneRef = useRef<HTMLDivElement>(null);
  const done = state.status === "reset";
  // The confirm button that had focus is gone: focus goes to the new password, which the staff member dictates or copies.
  useEffect(() => {
    if (done) doneRef.current?.focus();
  }, [done]);

  if (done) {
    const { password } = state;
    const signIn = login
      ? <p>{cabinetWords.labels.login}: <span className="break-all font-mono text-fg">{login}</span></p>
      : email ? <p>{cabinetWords.labels.email}: <span className="break-all font-mono text-fg">{email}</span></p> : null;
    const copy = async () => {
      try {
        await navigator.clipboard.writeText(studentPasswordResetMessage({ login, email }, password, portalOrigin));
        setCopied(true);
      } catch {
        setCopied(false);
      }
    };
    return (
      <div key="done" ref={doneRef} tabIndex={-1} aria-labelledby={`${id}-done`} className="space-y-2 text-sm text-fg-2"
        data-testid="case-cabinet-reset-done" data-shows-sign-in={signIn ? "" : undefined}>
        <p id={`${id}-done`} role="alert" className="t-body-compact text-danger">{cabinetWords.once.warning}</p>
        {signIn}
        <p>{cabinetWords.reset.temporary}: <span className="font-mono text-fg">{password}</span></p>
        <button type="button" className={cn(btnGhostCls, "min-h-11")} onClick={copy}>{cabinetWords.once.copy}</button>
        <p role="status" aria-live="polite" className="t-meta">{copied ? cabinetWords.once.copied : ""}</p>
      </div>
    );
  }

  const open = () => {
    if (pending) return;
    setConfirming(true);
    requestAnimationFrame(() => confirmRef.current?.focus());
  };
  const close = () => {
    setConfirming(false);
    requestAnimationFrame(() => openRef.current?.focus());
  };

  return (
    <div className="space-y-2 text-sm text-fg-2" data-testid="case-cabinet-reset">
      <form action={action} onSubmit={close}>
        <input type="hidden" name="request_id" value={state.requestId} />
        <input type="hidden" name="student_case_id" value={studentCaseId} />
        {confirming ? (
          <div role="group" aria-labelledby={`${id}-confirm`} data-testid="case-cabinet-reset-confirm"
            className="max-w-md space-y-2 rounded-ctl border border-border bg-bg px-3 py-2.5">
            <p id={`${id}-confirm`} className="t-body-compact text-fg">{cabinetWords.reset.confirm}</p>
            <div className="flex flex-wrap gap-2">
              <button ref={confirmRef} type="submit" className={cn(btnGhostCls, "min-h-11")}>{cabinetWords.reset.confirmYes}</button>
              <button type="button" className={cn(btnGhostCls, "min-h-11")} onClick={close}>{cabinetWords.reset.confirmNo}</button>
            </div>
          </div>
        ) : (
          <button ref={openRef} type="button" aria-disabled={pending || undefined} className={cn(btnGhostCls, "min-h-11")} onClick={open}>
            {pending ? cabinetWords.reset.resetting : label}
          </button>
        )}
      </form>
      {state.status !== "idle" ? <p role="alert" className="t-body-compact text-danger">{cabinetWords.resetRefusals[state.status]}</p> : null}
    </div>
  );
}
