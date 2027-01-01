"use client";

import { useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { PlatformSalesOwnerOption, PlatformSalesWorkflowLead } from "@/lib/platform-sales-contract";

import { useDirtyGuard } from "../../ai-agents/useDirtyGuard";

import { FIELD_BUTTON, FIELD_LINK } from "./lead-field-styles";
import { LEAVE_CONFIRM } from "./lead-fields";
import { LeadSelect } from "./LeadSelect";
import { useLeadWorkflow, WORKFLOW_ERRORS } from "./useLeadWorkflow";

/** «Ведёт»: выбор в строке. Передать чужого лида другому можно только с причиной (то же правило, что у панели доски). */
export function LeadOwnerField({ lead, options }: Readonly<{
  lead: PlatformSalesWorkflowLead;
  /** Кому можно назначить; null — права назначать нет, видно только имя. */
  options: readonly PlatformSalesOwnerOption[] | null;
}>) {
  const { state, pending, save, refresh } = useLeadWorkflow(lead);
  const current = lead.currentOwnerMembershipId ?? "";
  const [choice, setChoice] = useState(current);
  const [seen, setSeen] = useState(current);
  if (seen !== current) {
    setSeen(current);
    setChoice(current);
  }
  const [reason, setReason] = useState("");
  const [handled, setHandled] = useState(state);
  if (handled !== state) {
    setHandled(state);
    if (state.status === "saved") setReason("");
    // Назначение без причины не прошло — в списке снова то, что сохранено; с причиной выбор остаётся для повтора.
    else if (state.status !== "idle" && lead.currentOwnerMembershipId === null) setChoice(current);
  }
  const asking = choice !== current && lead.currentOwnerMembershipId !== null;
  // Набранную, но не отправленную причину передачи при уходе не теряем молча (п. 43).
  useDirtyGuard(asking && !pending && reason.trim() !== "", LEAVE_CONFIRM);
  const error = state.status === "idle" || state.status === "saved" ? null : WORKFLOW_ERRORS[state.status];
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save({ owner: choice, reason });
  };

  if (!options) return <span className="flex min-h-8 items-center t-body-compact text-fg">{lead.currentOwnerDisplayName ?? "не назначен"}</span>;
  const listed = options.some((option) => option.membershipId === current);
  return (
    // На 7 px левее колонки, как значения полей ниже (`FIELD_VALUE`).
    <div className="-ml-[7px] grid min-w-0 gap-1.5" data-testid="v3-lead-owner">
      <LeadSelect
        aria-label="Ведёт"
        value={choice}
        disabled={pending}
        onChange={(event) => {
          const next = event.target.value;
          setChoice(next);
          if (lead.currentOwnerMembershipId === null) save({ owner: next });
        }}
      >
        <option value="">Не назначен</option>
        {current && !listed ? <option value={current}>{lead.currentOwnerDisplayName ?? "Текущий ответственный"}</option> : null}
        {options.map((option) => <option key={option.membershipId} value={option.membershipId}>{option.displayLabel}</option>)}
      </LeadSelect>
      {asking ? (
        <form onSubmit={submit} className="grid gap-1.5" aria-busy={pending}>
          <Input aria-label="Причина передачи" placeholder="Причина передачи" required maxLength={500} className="h-8 px-1.5 text-sm pointer-coarse:min-h-11"
            value={reason} onChange={(event) => setReason(event.target.value)} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="secondary" className={FIELD_BUTTON} disabled={pending}>{pending ? "Сохраняем…" : "Передать"}</Button>
            <Button type="button" variant="ghost" className={FIELD_BUTTON} disabled={pending} onClick={() => setChoice(current)}>Отмена</Button>
          </div>
        </form>
      ) : null}
      {error ? (
        <p role="alert" className="pl-[7px] t-meta text-danger">
          {error}{" "}
          {state.status === "stale" ? <button type="button" className={FIELD_LINK} onClick={refresh}>Обновить</button> : null}
        </p>
      ) : null}
    </div>
  );
}
