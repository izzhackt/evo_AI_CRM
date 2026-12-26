"use client";

import { useRouter } from "next/navigation";
import { startTransition, useActionState, useEffect, useRef } from "react";

import { updatePlatformSalesWorkflowAction, type PlatformSalesWorkflowActionState } from "@/lib/platform-sales-actions";
import type { PlatformSalesWorkflowLead } from "@/lib/platform-sales-contract";

import { buildWorkflowForm, type WorkflowChange } from "./workflow-form";

/** Правка этапа, ответственного и шага прямо на карточке: то же действие и та же `expected_version`, что у панели доски. */
export function useLeadWorkflow(lead: PlatformSalesWorkflowLead) {
  const router = useRouter();
  const [state, action, pending] = useActionState(updatePlatformSalesWorkflowAction, {
    status: "idle", requestId: "", version: null, changedAt: null,
  } as PlatformSalesWorkflowActionState);
  const firstRequestId = useRef<string | null>(null);
  useEffect(() => {
    if (state.status === "saved") router.refresh();
  }, [router, state.status, state.changedAt]);

  function save(change: WorkflowChange) {
    const requestId = state.requestId || (firstRequestId.current ??= crypto.randomUUID());
    const form = buildWorkflowForm(lead, change, requestId, state.version);
    startTransition(() => action(form));
  }

  return { state, pending, save, refresh: () => router.refresh() };
}

export const WORKFLOW_ERRORS: Record<Exclude<PlatformSalesWorkflowActionState["status"], "idle" | "saved">, string> = {
  invalid: "Проверьте этап, действие, срок и причину.",
  forbidden: "У вашей роли нет прав на это изменение.",
  stale: "Лида только что изменили. Обновите и повторите.",
  request_conflict: "Это уже отправлялось. Сохраните ещё раз.",
  unavailable: "Не удалось подтвердить сохранение. Проверьте связь и повторите.",
};
