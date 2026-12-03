/** The shared public contract. Editorial playbooks never confer immigration eligibility. */
import { STAFF_DIRECTIONS, type StaffDirection } from "./study-countries.ts";

/** Пять направлений сотрудников — из `study-countries.json` (03.12.2026: один файл для всех списков направлений). */
export const ADMISSIONS_DIRECTIONS: readonly StaffDirection[] = STAFF_DIRECTIONS;
export type AdmissionsDirection = StaffDirection;
export const ADMISSIONS_ATTENTION = ['overdue', 'awaiting_partner', 'submitted', 'decisions', 'visas', 'arrivals', 'awaiting_ack', 'needs_curator'] as const;
export type AdmissionsAttention = typeof ADMISSIONS_ATTENTION[number];
