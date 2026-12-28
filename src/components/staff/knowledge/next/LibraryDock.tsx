"use client";

import { useEffect, useRef } from "react";
import { XIcon } from "lucide-react";

import { Button } from "@/components/ui/button";

import { ItemMenu } from "./ItemMenu";
import { ACT_NAMES, actsFor, MAIN_ACTS, type KnowledgeAct } from "./library-actions";
import type { KnowledgeActions } from "./useKnowledgeActions";
import type { KnowledgeData } from "./useKnowledgeData";

const isMain = (act: KnowledgeAct) => MAIN_ACTS.includes(act);

/** Кнопки над выбранным: главное — кнопками, остальное — в «⋯», как в меню одного материала. */
function Chosen({ data, actions }: Readonly<{ data: KnowledgeData; actions: KnowledgeActions }>) {
  const { chosen, busy } = actions;
  return (
    <div className="flex w-full flex-wrap items-center gap-2" data-testid="knowledge-selection">
      <p className="me-1 t-item text-fg" aria-live="polite">Выбрано: <span className="tabular-nums">{chosen.length}</span></p>
      <Button variant="ghost" onClick={() => data.setSelected(new Set())}>Снять выбор</Button>
      <div className="flex flex-wrap items-center gap-2 sm:ms-auto">
        {actsFor(chosen, data.listView).filter(isMain).map((act) => (
          <Button key={act} variant="outline" disabled={busy} data-testid={`knowledge-${act}`} onClick={(event) => actions.act(act, chosen, event.currentTarget)}>{ACT_NAMES[act]}</Button>
        ))}
        <ItemMenu items={chosen} label="Ещё действия с выбранным" only={(act) => !isMain(act)} data={data} actions={actions} variant="outline" testId="knowledge-selection-menu" />
      </div>
    </div>
  );
}

/**
 * Полоса у нижнего края окна: что делать с выбранным, как идёт загрузка, чем кончилось последнее действие — с «Отменить» — или почему не
 * вышло. Список над ней не сдвигается. Если строка, с которой действовали, ушла вместе с фокусом, фокус переходит сюда.
 */
export function LibraryDock({ data, actions }: Readonly<{ data: KnowledgeData; actions: KnowledgeActions }>) {
  const dock = useRef<HTMLDivElement>(null);
  const { chosen, busy, status, failure, canUndo, windows } = actions;
  const { loadedAt, folderRevision } = data;
  const problem = windows.current ? "" : failure;
  const note = problem || status;
  useEffect(() => {
    if (note && !busy && document.activeElement === document.body) dock.current?.focus({ preventScroll: true });
  }, [note, busy, loadedAt, folderRevision]);
  if (chosen.length === 0 && !note) return null;
  return (
    <div className="v3-bulk-dock sticky z-30 bg-bg pt-2 pb-3" data-bulk-dock="">
      <div ref={dock} role="region" aria-label="Действия с материалами" tabIndex={-1} data-testid="knowledge-dock" className="grid gap-1 rounded-ctl border border-border bg-surface px-3 py-2 shadow-evo-lg">
        {chosen.length ? <Chosen data={data} actions={actions} /> : null}
        {note ? (
          <div className="flex min-h-11 flex-wrap items-center gap-x-3">
            {problem ? <p role="alert" className="min-w-0 flex-1 t-body-compact text-danger [overflow-wrap:anywhere]">{problem}</p>
              : <p role="status" className="min-w-0 flex-1 t-body-compact text-fg tabular-nums [overflow-wrap:anywhere]">{status}</p>}
            {canUndo ? <Button variant="outline" disabled={busy} onClick={() => void actions.undoLast()}>Отменить</Button> : null}
            {busy ? null : <Button variant="ghost" size="icon" aria-label="Скрыть сообщение" onClick={actions.dismiss}><XIcon aria-hidden="true" /></Button>}
          </div>
        ) : null}
      </div>
    </div>
  );
}
