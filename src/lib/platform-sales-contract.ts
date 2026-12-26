/** Этапы лида по порядку воронки — правило базы (`leads_u4_stage_key_check`, миграция 459). */
export const PLATFORM_SALES_STAGES = [
  "new",
  "no_answer",
  "qualified",
  "region",
  "meeting_scheduled",
  "meeting_completed",
  "meeting_no_show",
  "potential",
  "partnership",
] as const;

export type PlatformSalesStage = (typeof PLATFORM_SALES_STAGES)[number];

/**
 * Шаги, которых в воронке больше нет («Связались» убран по решению владельца 25.12.2026, миграция 459). Лид на них стоять не
 * может; ключ остаётся только в истории переходов, и её читают прежними словами.
 */
export const PLATFORM_SALES_PAST_STAGES = ["contacting"] as const;
export type PlatformSalesHistoryStage = PlatformSalesStage | (typeof PLATFORM_SALES_PAST_STAGES)[number];

export type PlatformSalesOwnerOption = Readonly<{
  membershipId: string;
  displayLabel: string;
}>;

export type PlatformSalesWorkflowLead = Readonly<{
  leadId: string;
  currentOwnerMembershipId: string | null;
  currentOwnerDisplayName: string | null;
  stageKey: PlatformSalesStage;
  nextActionText: string | null;
  nextActionDueDate: string | null;
  workflowVersion: string;
}>;
