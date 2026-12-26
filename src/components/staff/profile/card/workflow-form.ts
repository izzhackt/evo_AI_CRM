import type { PlatformSalesWorkflowLead } from "../../../../lib/platform-sales-contract.ts";

/** Что меняет одна правка на карточке: остальное уходит текущим, как если бы его не трогали. */
export type WorkflowChange = Readonly<{
  stage?: string;
  /** "" — снять ответственного. */
  owner?: string;
  /** "" — снять следующий шаг. */
  text?: string;
  dueDate?: string;
  reason?: string;
}>;

/**
 * Закрытый набор полей формы воронки (`updatePlatformSalesWorkflowAction`). Версия — новее из двух: из квитанции своего
 * сохранения или из перечитанной карточки, чтобы вторая правка подряд не считалась устаревшей.
 */
export function buildWorkflowForm(
  lead: PlatformSalesWorkflowLead,
  change: WorkflowChange,
  requestId: string,
  savedVersion: string | null,
): FormData {
  const text = (change.text ?? lead.nextActionText ?? "").trim();
  const dueDate = change.dueDate ?? lead.nextActionDueDate ?? "";
  const version = savedVersion && BigInt(savedVersion) > BigInt(lead.workflowVersion) ? savedVersion : lead.workflowVersion;
  const form = new FormData();
  form.set("lead_id", lead.leadId);
  form.set("expected_version", version);
  form.set("request_id", requestId);
  form.set("stage_key", change.stage ?? lead.stageKey);
  form.set("current_owner_membership_id", change.owner ?? lead.currentOwnerMembershipId ?? "");
  form.set("next_action_text", text);
  form.set("next_action_due_date", text ? dueDate : "");
  form.set("clear_next_action", text ? "false" : "true");
  form.set("reason", (change.reason ?? "").trim());
  return form;
}
