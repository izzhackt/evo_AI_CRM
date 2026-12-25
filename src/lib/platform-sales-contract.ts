/** Этапы лида по порядку воронки — правило базы (`leads_u4_stage_key_check`, миграция 459). */
export const PLATFORM_SALES_STAGES = [
  "new",
  "no_answer",
  "contacting",
  "qualified",
  "region",
  "meeting_scheduled",
  "meeting_completed",
  "meeting_no_show",
  "potential",
  "partnership",
] as const;

export type PlatformSalesStage = (typeof PLATFORM_SALES_STAGES)[number];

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
