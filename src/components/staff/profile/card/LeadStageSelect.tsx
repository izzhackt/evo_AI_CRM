"use client";

import { useState } from "react";

import { NativeSelect } from "@/components/ui/native-select";
import type { PlatformSalesStage, PlatformSalesWorkflowLead } from "@/lib/platform-sales-contract";

import { useLeadWorkflow, WORKFLOW_ERRORS } from "./useLeadWorkflow";

/** Этап у имени лида: выбрал — сохранилось, как в amoCRM. Ошибка остаётся на виду, выбор возвращается. */
export function LeadStageSelect({ lead, stages, stageTitle }: Readonly<{
  lead: PlatformSalesWorkflowLead;
  stages: readonly Readonly<{ key: PlatformSalesStage; title: string }>[];
  stageTitle: string;
}>) {
  const { state, pending, save, refresh } = useLeadWorkflow(lead);
  const [choice, setChoice] = useState<string>(lead.stageKey);
  const [seen, setSeen] = useState<string>(lead.stageKey);
  if (seen !== lead.stageKey) {
    setSeen(lead.stageKey);
    setChoice(lead.stageKey);
  }
  const [handled, setHandled] = useState(state);
  if (handled !== state) {
    setHandled(state);
    if (state.status !== "idle" && state.status !== "saved") setChoice(lead.stageKey);
  }
  const listed = stages.some((stage) => stage.key === lead.stageKey);
  const error = state.status === "idle" || state.status === "saved" ? null : WORKFLOW_ERRORS[state.status];

  return (
    <div className="flex min-w-0 flex-col" data-testid="v3-lead-stage">
      <NativeSelect
        aria-label="Этап"
        className="w-auto max-w-full"
        value={choice}
        disabled={pending}
        onChange={(event) => {
          setChoice(event.target.value);
          save({ stage: event.target.value });
        }}
      >
        {listed ? null : <option value={lead.stageKey}>{stageTitle}</option>}
        {stages.map((stage) => <option key={stage.key} value={stage.key}>{stage.title}</option>)}
      </NativeSelect>
      {error ? (
        <p role="alert" className="t-meta text-danger">
          {error}{" "}
          {state.status === "stale" ? <button type="button" className="inline-flex min-h-11 items-center underline underline-offset-4" onClick={refresh}>Обновить</button> : null}
        </p>
      ) : null}
    </div>
  );
}
