"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import type { useAdmissionsBoard } from "@/components/staff/admissions-board/useAdmissionsBoard";
import { ClosureDialog } from "@/components/staff/closure/Closure";
import { caseCompletionCheckAction } from "@/lib/platform-closure-actions";
import type { AdmissionsPipelineRow } from "@/lib/platform-admissions-pipeline-contract";
import type { AdmissionsBoardCard } from "@/lib/v3/admissions-board-filters";

type Board = Pick<ReturnType<typeof useAdmissionsBoard>, "cards" | "refuseCompletion" | "settleCompletion">;

/**
 * «Завершить дело» с доски (26.12.2026): дело бросили в «Успешно завершённые» или выбрали это в меню (`studentCaseId`).
 * Отказ — строкой доски, отмена возвращает фокус на карточку, успех убирает её с этапа и перечитывает доску.
 */
export function CompleteCaseFlow({ studentCaseId, setStudentCaseId, board }: Readonly<{
  studentCaseId: string | null;
  setStudentCaseId: (next: string | null) => void;
  board: Board;
}>) {
  const router = useRouter();
  const { refuseCompletion } = board;
  const refused = useCallback((message: string) => {
    setStudentCaseId(null);
    refuseCompletion(message);
  }, [setStudentCaseId, refuseCompletion]);
  const row = board.cards.find((card) => card.studentCaseId === studentCaseId);
  if (!row) return null;
  const close = () => {
    setStudentCaseId(null);
    requestAnimationFrame(() => document.querySelector<HTMLElement>(
      `[data-testid="v3-admissions-pipeline-card"][data-student-case-id="${CSS.escape(row.studentCaseId)}"] a`)?.focus());
  };
  return (
    <CompleteCase key={row.studentCaseId} row={row} onRefused={refused} onClose={close} onDone={() => {
      setStudentCaseId(null);
      board.settleCompletion(row);
      router.refresh();
    }} />
  );
}

/** Сперва право и версия дела, потом обычное окно завершения с исходом «Поступил»; одна проверка на открытие (`key` дела). */
function CompleteCase({ row, onRefused, onClose, onDone }: Readonly<{
  row: AdmissionsPipelineRow;
  onRefused: (message: string) => void;
  onClose: () => void;
  onDone: () => void;
}>) {
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    caseCompletionCheckAction(row.studentCaseId)
      .catch(() => ({ status: "refused" as const, message: "Ответ сервера не получен. Обновите страницу." }))
      .then((check) => {
        if (!current) return;
        if (check.status === "ready") setVersion(check.version);
        else onRefused(check.message);
      });
    return () => {
      current = false;
    };
  }, [row.studentCaseId, onRefused]);
  if (version === null) return <p role="status" className="sr-only">Проверяем дело «{row.studentDisplayName}»…</p>;
  return (
    <ClosureDialog kind="case" subjectId={row.studentCaseId} subjectName={row.studentDisplayName} expectedVersion={version}
      openTasks={(row as AdmissionsBoardCard).openTasks ?? null} fixedKey="enrolled" onClose={onClose} onDone={onDone} />
  );
}
