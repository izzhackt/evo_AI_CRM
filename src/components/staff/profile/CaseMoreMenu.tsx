"use client";

import { CloseRecordMenu } from "../closure/Closure";

/**
 * «⋯» Student 360 (Э4), как у Lead 360: «Завершить дело…» — прежнее окно закрытия (246), пока дело в работе и сервер
 * подсказал право; нет права — «⋯» нет. Пункта «Доступ к порталу» здесь больше нет (03.12.2026): кабинет студента —
 * карточка на «Обзоре», к ней ведёт значок «Кабинет» в шапке дела на любой вкладке.
 */
export function CaseMoreMenu({
  studentCaseId,
  name,
  expectedVersion,
  closable,
  openTasks,
}: Readonly<{
  studentCaseId: string;
  name: string;
  /** Версия дела для закрытия (`admissions_version` чтения 246); пусто — закрыть нельзя. */
  expectedVersion: string;
  closable: boolean;
  /** Открытые задачи «Обзора» для окна закрытия; null — не прочитаны. */
  openTasks: number | null;
}>) {
  if (!closable) return null;
  return (
    <CloseRecordMenu
      kind="case"
      subjectId={studentCaseId}
      subjectName={name}
      expectedVersion={expectedVersion}
      openTasks={openTasks}
      closable={closable}
      triggerClassName="flex size-11 shrink-0 items-center justify-center rounded-ctl border border-control-edge bg-surface text-fg-2 hover:bg-surface-2 hover:text-fg"
    />
  );
}
