"use client";

import Link from "next/link";
import { useId, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { PlatformSalesWorkflowLead } from "@/lib/platform-sales-contract";

import { useDirtyGuard } from "../../ai-agents/useDirtyGuard";
import { DateWarning } from "../../blocks/DateWarning";
import { DueWord } from "../../blocks/DueWord";
import type { DueWordView } from "../../queue/due-bucket";
import { LEAVE_CONFIRM } from "./lead-fields";
import { useLeadWorkflow, WORKFLOW_ERRORS } from "./useLeadWorkflow";

export type OpenTaskLine = Readonly<{ href: string; title: string; more: number }>;

/** «Следующий шаг»: строка на карточке, правка — тут же. Снять шаг можно только с причиной (правило воронки). */
export function LeadStepField({ lead, editable, dueLabel, dueWord, openTask }: Readonly<{
  lead: PlatformSalesWorkflowLead;
  editable: boolean;
  dueLabel: string | null;
  dueWord: DueWordView | null;
  openTask: OpenTaskLine | null;
}>) {
  const { state, pending, save, refresh } = useLeadWorkflow(lead);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [reason, setReason] = useState("");
  const [handled, setHandled] = useState(state);
  if (handled !== state) {
    setHandled(state);
    if (state.status === "saved") setEditing(false);
  }
  const clearing = text.trim() === "" && lead.nextActionText !== null;
  const warningId = useId();
  useDirtyGuard(editing && (text !== (lead.nextActionText ?? "") || dueDate !== (lead.nextActionDueDate ?? "")), LEAVE_CONFIRM);
  const open = () => {
    setText(lead.nextActionText ?? "");
    setDueDate(lead.nextActionDueDate ?? "");
    setReason("");
    setEditing(true);
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save({ text, dueDate, reason });
  };
  const error = state.status === "idle" || state.status === "saved" ? null : WORKFLOW_ERRORS[state.status];

  return (
    <section aria-label="Следующий шаг" data-testid="v3-lead-next-step">
      <div className="flex items-center justify-between gap-2">
        <h2 className="t-caption text-fg-2">Следующий шаг</h2>
        {editable && !editing ? (
          <button type="button" onClick={open} className="inline-flex min-h-11 items-center t-label text-fg-2 underline underline-offset-4 hover:text-fg">
            {lead.nextActionText ? "Изменить" : "Задать шаг"}
          </button>
        ) : null}
      </div>
      {editing ? (
        <form onSubmit={submit} className="mt-1.5 grid gap-2" aria-busy={pending} data-testid="v3-lead-step-form">
          <Textarea aria-label="Что сделать" placeholder="Что сделать дальше" rows={2} maxLength={500} className="min-h-16" value={text}
            required={!clearing} autoFocus onChange={(event) => setText(event.target.value)} />
          {text.trim() !== "" ? (
            <div>
              <Input type="date" aria-label="Срок" aria-describedby={warningId} required value={dueDate} onChange={(event) => setDueDate(event.target.value)} />
              <DateWarning id={warningId} value={dueDate} kind="plan" />
            </div>
          ) : null}
          {clearing ? <Input aria-label="Почему снимаете шаг" placeholder="Почему снимаете шаг" required maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} /> : null}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="secondary" disabled={pending}>{pending ? "Сохраняем…" : "Сохранить"}</Button>
            <Button type="button" variant="ghost" disabled={pending} onClick={() => setEditing(false)}>Отмена</Button>
          </div>
        </form>
      ) : lead.nextActionText ? (
        <p className="t-body-compact text-fg [overflow-wrap:anywhere]">
          {lead.nextActionText}
          {dueLabel ? <span className="text-fg-2"> · <time dateTime={lead.nextActionDueDate ?? undefined} className="font-mono tabular-nums">{dueLabel}</time></span> : null}
          {dueWord ? <> <DueWord view={dueWord} /></> : null}
        </p>
      ) : openTask ? (
        <p className="t-body-compact text-fg [overflow-wrap:anywhere]">
          <Link href={openTask.href} className="inline-flex min-h-11 items-center underline underline-offset-4 hover:text-fg-2">{openTask.title}</Link>
          <span className="text-fg-2"> · открытая задача{openTask.more > 0 ? ` и ещё ${openTask.more}` : ""}</span>
        </p>
      ) : <p className="t-body-compact text-fg-2">Шаг не задан</p>}
      {error ? (
        <p role="alert" className="t-meta text-danger">
          {error}{" "}
          {state.status === "stale" ? <button type="button" className="inline-flex min-h-11 items-center underline underline-offset-4" onClick={refresh}>Обновить</button> : null}
        </p>
      ) : null}
    </section>
  );
}
