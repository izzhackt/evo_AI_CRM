"use client";

import { useId } from "react";

import { btnGhostCls } from "@/components/ui";
import { UNIVERSITY_LEVEL_LABELS, type PublishedUniversity, type UniversityProgram } from "@/lib/platform-university-catalog";
import type { CatalogPreparation } from "@/lib/portal/catalog-preparations";

/**
 * Программы выбранного вуза в окне «Вуз из каталога». Уже выбранная программа открывается всегда; новый выбор запрещён,
 * когда `locked`, а когда его не примет база (392: страна вуза не из списка или Портал закрыт), причина написана рядом
 * с кнопками (DESIGN.md «Недоступное»).
 */
export function StaffPreparationPrograms({ university, preparations, busy, locked, unsupportedCountry = false, portalOpen, onOpen, onChoose }: Readonly<{
  university: PublishedUniversity;
  /** Сохранённые подготовки дела; null — не прочитаны, тогда все кнопки выключены. */
  preparations: readonly CatalogPreparation[] | null;
  busy: boolean;
  /** Новый выбор сейчас нельзя отправить (прежний запрос, хранилище, права). */
  locked: boolean;
  /** Вуз страны, для которой база подготовку из каталога не принимает (`CATALOG_PREPARATION_COUNTRIES`). */
  unsupportedCountry?: boolean;
  /** null или нет — состояние Портала не прочитано: кнопка работает, отказ скажет база. */
  portalOpen?: boolean | null;
  onOpen: (applicationId: string) => void;
  onChoose: (program: UniversityProgram) => void;
}>) {
  const reasonId = useId();
  const rows = university.content.programs.map((program) => ({
    program,
    existing: preparations?.find((item) => item.institutionId === university.id && item.programId === program.id),
  }));
  // Одна причина: страну открытие Портала не меняет.
  const reason = !rows.some((row) => !row.existing) ? null
    : unsupportedCountry ? "Для этой страны пока доступно ручное добавление заявки."
    : portalOpen === false ? "Начать подготовку можно после открытия Портала на «Обзоре» дела." : null;
  return <>
    {reason ? <p id={reasonId} className="text-sm text-fg-2">{reason}</p> : null}
    <ul className="divide-y divide-border">{rows.map(({ program, existing }) => <li key={program.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0"><h5 className="t-item break-words text-fg">{program.title}</h5><p className="mt-1 text-sm text-fg-3">{UNIVERSITY_LEVEL_LABELS[program.level]}{program.language ? ` · ${program.language}` : ""}</p></div>
      <button type="button" className={`${btnGhostCls} shrink-0`} aria-describedby={!existing && reason ? reasonId : undefined}
        disabled={busy || preparations === null || (!existing && (locked || unsupportedCountry || portalOpen === false))}
        onClick={() => existing ? onOpen(existing.applicationId) : onChoose(program)}>{existing ? "Открыть подготовку" : "Начать подготовку"}</button>
    </li>)}</ul>
  </>;
}
