/**
 * OTH-1 «Воронка поступления» — client-safe contract: stage/tab dictionaries
 * and row shapes shared by the board client component and the server module.
 * MUST stay free of any server-only import (supabase/server is traced into
 * the client bundle otherwise — the Build gate enforces it).
 */
/**
 * The 12 known step keys, in board order — the database rule (`CHECK` of migration 187, widened by 401 with
 * `scholarship`, `ddv` and `insurance` for the Europe boards; the lists of `move_case_pipeline_v2`; `tests/admissions-pipeline-steps.test.mjs` pins both sides). Which of them a board shows,
 * their words and tabs live per direction in `src/content/pipelines/admissions/*.json`, read only through
 * `admissions-pipeline-steps.ts`.
 */
export const ADMISSIONS_PIPELINE_STAGES = [
  "new",
  "shortlist",
  "documents",
  "ready_to_submit",
  "awaiting_decision",
  "confirmed",
  "scholarship",
  "ddv",
  "visa",
  "insurance",
  "predeparture",
  "arrived",
] as const;
export type AdmissionsPipelineStage = (typeof ADMISSIONS_PIPELINE_STAGES)[number];

export type AdmissionsPipelineTab = "admission" | "visa";

export type AdmissionsPipelineRow = Readonly<{
  studentCaseId: string;
  studentDisplayName: string;
  targetCountry: string | null;
  primaryInstitutionName: string | null;
  currentCuratorMembershipId: string | null;
  currentCuratorDisplayName: string | null;
  pipelineStage: AdmissionsPipelineStage;
  awaitingAck: boolean;
  overdue: boolean;
  /** OTH-5: the case's per-case chat thread has await_state='needs_reply'. */
  needsReply: boolean;
  /**
   * Набор словами («Осень 2027»). null — ни анкета, ни пожелания лида, ни
   * текст дела его не назвали. Старая доска (RPC до 362) ключей не шлёт:
   * это тоже null, карточка набор не рисует.
   */
  intakeLabel: string | null;
}>;

export type AdmissionsPipelineBoard = Readonly<{
  rows: readonly AdmissionsPipelineRow[];
  /** Honest truncation: true only when the read actually stopped at the 400-row cap. */
  truncated: boolean;
}>;

export type AdmissionsPipelineBoardFilters = Readonly<{
  curatorMembershipId?: string | null;
  country?: string | null;
  /** Направление дела (раздел «Европа» фильтра «Страна», 17.12.2026); `null` — любое. */
  direction?: string | null;
  query?: string | null;
}>;

/** Колонка «Успешно завершённые» (26.12.2026): не этап дела; так же называется в `?stage=` телефона. */
export const ADMISSIONS_COMPLETED_COLUMN = "completed";
