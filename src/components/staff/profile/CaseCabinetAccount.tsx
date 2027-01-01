"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useId, useRef, useState } from "react";

import { btnGhostCls, cn, fieldLabelCls, inputCls } from "@/components/ui";
import { createStudentCaseAccountAction } from "@/lib/student-account-actions";
import { studentAccountMessage, type StudentCaseAccountActionState } from "@/lib/student-account-contract";
import { studentLoginBase } from "@/lib/student-login";
import { cabinetWords } from "@/lib/v3/cabinet-wording";

import { CaseCabinetReset } from "./CaseCabinetReset";

/**
 * Действие карточки «Кабинет студента»: «Открыть кабинет» (343, 07.11.2026) тому, у кого его нет, и «Выдать новый пароль» /
 * «Сбросить пароль» (344) тому, у кого он есть. Один компонент на одном месте для обоих: логин и временный пароль после
 * открытия кабинета видны только здесь и один раз — CRM их не хранит, — а карточка после открытия обновляется и меняет
 * состояние («Кабинета нет» → «Не входил»). Пока блок стоит на том же месте, показанный пароль не пропадёт; если же при
 * обновлении карточки не прочитается кабинет или дело в это время закроют, действие у карточки пропадёт вместе с
 * паролем: у незакрытого дела его выдают заново («Выдать новый пароль»), у закрытого дела кнопки нет. Имя и фамилия — из анкеты или имени дела, логин виден до открытия: порядок в CRM бывает «Фамилия Имя». Открывает и
 * сбрасывает администратор и любой куратор, который видит дело целиком (363, 374, 453), кому именно можно, решает база.
 */
export function CaseCabinetAccount({ studentCaseId, requestId, firstName, lastName, portalOrigin, mode, reset }: Readonly<{
  studentCaseId: string;
  requestId: string;
  firstName: string;
  lastName: string;
  portalOrigin: string;
  /** `open` — кабинета нет, форма; `reset` — кабинет есть, новый пароль. Решает `cabinetCardView`, не браузер. */
  mode: "open" | "reset";
  reset: Readonly<{ requestId: string; login: string | null; email: string | null; label: string }>;
}>) {
  const router = useRouter();
  const id = useId();
  const [state, action, pending] = useActionState(createStudentCaseAccountAction, { status: "idle", requestId } as StudentCaseAccountActionState);
  const [first, setFirst] = useState(firstName);
  const [last, setLast] = useState(lastName);
  const [email, setEmail] = useState("");
  const [copied, setCopied] = useState(false);
  const createdRef = useRef<HTMLDivElement>(null);
  const created = state.status === "created";
  // «Уже открыт» (повтор запроса, ответ потерялся): кабинет есть, карточка с «Кабинета нет» устарела.
  const alreadyCreated = state.status === "already_created";

  // The card around shows the new state; this block keeps the result it already has.
  useEffect(() => {
    if (created || alreadyCreated) router.refresh();
  }, [created, alreadyCreated, router]);
  // The submit button that had focus is gone: focus goes to the password, which the staff member dictates or copies.
  useEffect(() => {
    if (created) createdRef.current?.focus();
  }, [created]);

  if (state.status === "created") {
    const { account } = state;
    const copy = async () => {
      try {
        await navigator.clipboard.writeText(studentAccountMessage(account, portalOrigin));
        setCopied(true);
      } catch {
        setCopied(false);
      }
    };
    return (
      <div ref={createdRef} tabIndex={-1} aria-labelledby={`${id}-created`} className="space-y-2 text-sm text-fg-2" data-testid="case-cabinet-created" data-shows-sign-in="">
        <p id={`${id}-created`} role="alert" className="t-body-compact text-danger">{cabinetWords.once.warning}</p>
        <p>{cabinetWords.labels.login}: <span className="break-all font-mono text-fg">{account.login}</span></p>
        <p>{cabinetWords.reset.temporary}: <span className="font-mono text-fg">{account.password}</span></p>
        <button type="button" className={cn(btnGhostCls, "min-h-11")} onClick={copy}>{cabinetWords.once.copy}</button>
        <p role="status" aria-live="polite" className="t-meta">{copied ? cabinetWords.once.copied : ""}</p>
      </div>
    );
  }
  if (mode === "reset") return <CaseCabinetReset studentCaseId={studentCaseId} portalOrigin={portalOrigin} {...reset} />;

  return (
    <form action={action} className="grid gap-3 text-sm text-fg-2 md:grid-cols-2" data-testid="case-cabinet-account">
      <input type="hidden" name="request_id" value={state.requestId} />
      <input type="hidden" name="student_case_id" value={studentCaseId} />
      <label className="block min-w-0">
        <span className={fieldLabelCls}>{cabinetWords.open.firstName}</span>
        <input name="first_name" value={first} onChange={(event) => setFirst(event.target.value)} required maxLength={60}
          autoComplete="off" className={cn(inputCls, "min-h-11 w-full")} />
      </label>
      <label className="block min-w-0">
        <span className={fieldLabelCls}>{cabinetWords.open.lastName}</span>
        <input name="last_name" value={last} onChange={(event) => setLast(event.target.value)} required maxLength={60}
          autoComplete="off" className={cn(inputCls, "min-h-11 w-full")} />
      </label>
      <label className="block min-w-0 md:col-span-2">
        <span className={fieldLabelCls}>{cabinetWords.open.email}</span>
        <input name="email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} maxLength={254}
          autoComplete="off" className={cn(inputCls, "min-h-11 w-full")} />
      </label>
      <p className="t-meta md:col-span-2">{cabinetWords.labels.login}: <span className="break-all font-mono text-fg">{studentLoginBase(first, last)}</span></p>
      <div className="md:col-span-2">
        <button type="submit" disabled={pending} className={cn(btnGhostCls, "min-h-11")}>{pending ? cabinetWords.open.submitting : cabinetWords.open.submit}</button>
      </div>
      {state.status === "already_created" ? (
        <p role="alert" className="t-body-compact text-danger md:col-span-2">{cabinetWords.refusals.already_created(state.login)}</p>
      ) : state.status !== "idle" ? (
        <p role="alert" className="t-body-compact text-danger md:col-span-2">{cabinetWords.refusals[state.status]}</p>
      ) : null}
    </form>
  );
}
