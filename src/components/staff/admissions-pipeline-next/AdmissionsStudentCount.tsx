"use client";

import { useLiveSearchParam } from "@/components/staff/board/BoardInstantSearch";
import type { AdmissionsPipelineRow } from "@/lib/platform-admissions-pipeline-contract";
import { admissionsBoardStudentTotal, admissionsStudentsWord } from "@/lib/v3/admissions-board-search";

/**
 * Общее число студентов на доске под текущими фильтрами и поиском. Считает все совпавшие дела, включая скрытые
 * за «Показать ещё» в колонке. Поиск отбирает на месте, поэтому число обновляется при наборе.
 */
export function AdmissionsStudentCount({ rows, truncated }: Readonly<{
  rows: readonly AdmissionsPipelineRow[];
  truncated: boolean;
}>) {
  const total = admissionsBoardStudentTotal(rows, useLiveSearchParam(), truncated);
  return (
    <span className="inline-flex items-baseline gap-1.5 rounded-full bg-accent-weak px-3 py-1 t-label text-fg" data-testid="v3-admissions-student-count">
      {total === null ? "Больше 400 студентов" : <><span className="text-lg font-semibold leading-none tabular-nums">{total}</span> {admissionsStudentsWord(total)}</>}
    </span>
  );
}
