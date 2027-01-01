"use client";

import { PhoneIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useRef, useState } from "react";

import { EmptyState, PageShell, SectionTabs } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { TASK_QUEUE_WINDOWS } from "@/lib/v3/task-queue";
import { pileIsPartial } from "@/lib/v3/task-piles";

import { UndoToast } from "../../blocks/UndoToast";
import { useQueueKeyboard } from "../../queue/useQueueKeyboard";
import { DialListHint } from "../../telephony/DialButton";
import { TaskBulkActions } from "../TaskBulkActions";
import { taskPanelHref } from "../TaskQueueList";
import { useUndoToasts } from "../useRecentCompletions";
import { CallRun } from "./CallRun";
import { NewTaskButton } from "./NewTaskButton";
import { TaskList } from "./TaskList";
import { TaskPileRow } from "./TaskPileRow";
import { TaskSearch } from "./TaskSearch";
import { TaskSheetHost } from "./TaskSheetHost";
import { TaskMessageCard } from "./TaskSourceCards";
import { TaskTableProvider } from "./TaskTableContext";
import type { TasksNextProps } from "./TasksNext";
import { PILE_COPY } from "./pile-copy";
import { useKeepRowFocus } from "./useKeepRowFocus";
import { useTaskBoard } from "./useTaskBoard";

/** Клавиши списка (j/k, «x», «/») живут, пока поверх него нет панели или окна: те держат фокус внутри себя. */
function QueueKeys() {
  useQueueKeyboard({ openKey: null });
  return null;
}

/** «Задачи»: стопки, под ними задачи открытой стопки. Права, чтения и команды — на сервере; здесь только что открыто и что показано. */
export function TaskBoardPage(props: TasksNextProps) {
  const { board, dial, permissions, nowIso } = props;
  const router = useRouter();
  const state = useTaskBoard(props);
  const { completions, clients, pile, searching, href, hash, bulk } = state;
  const toasts = useUndoToasts(completions.recent, completions.undo);
  const [calling, setCalling] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const startCalls = useRef<HTMLButtonElement>(null);
  useKeepRowFocus(state.groups.flatMap((group) => group.rows.map((task) => task.key)), title);
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const setError = useCallback((key: string, text: string | null) => setErrors((current) => {
    const next = { ...current };
    if (text) next[key] = text; else delete next[key];
    return next;
  }), []);

  const calls = state.piles.calls.filter((task) => !completions.recent[task.key]);
  const canCall = board.view === "mine" && pile === "calls" && !searching && calls.length > 0 && !permissions.preview;
  const cut = searching ? board.cutOff.length > 0 || !board.finishedComplete : pile === "done" ? !board.finishedComplete : pileIsPartial(pile, board.cutOff);
  // По клиентам собрана стопка «По лидам», и по ним же ищет поиск: прочитаны не у всех — ни «нет», ни число ещё не доказаны.
  const unnamed = !props.clientsRead && (searching || pile === "leads");
  const nextWindow = TASK_QUEUE_WINDOWS.find((value) => value > props.window);
  const tabs = [
    { key: "mine", label: "Мои", href: `${href({ view: null })}${hash}` },
    ...(props.access.staffTasks ? [{ key: "created", label: "Поставил я", href: `${href({ view: "created" })}${hash}` }] : []),
    ...(props.teamView ? [{ key: "all", label: "Вся команда", href: `${href({ view: "all" })}${hash}` }] : []),
  ];
  const partialNote = cut || unnamed ? (
    <span className="flex flex-wrap items-center gap-x-3">
      {cut ? "Показаны не все задачи." : "Клиентов удалось прочитать не у всех задач."}
      {!cut ? <Button variant="link" onClick={() => router.refresh()}>Обновить</Button>
        : nextWindow ? <Button variant="link" asChild><Link href={`${href({ window: String(nextWindow) })}${hash}`} scroll={false}>Показать больше задач</Link></Button> : null}
    </span>
  ) : null;

  return (
    <TaskTableProvider value={{
      nowIso, open: true, permissions, recent: completions.recent, selection: bulk.any ? bulk.selection : null, selectable: new Set(bulk.selectable.keys()), dial,
      errors, setError, announce: completions.announce, onCompleted: state.onCompleted,
      panelHref: (task, move) => `${taskPanelHref(state.params, task, move)}${hash}`, navigate: (target) => router.push(target, { scroll: false }),
    }}>
      <PageShell
        title="Задачи" look="soft" testId="v3-tasks-next"
        help={<>Нажмите стопку, и её задачи откроются ниже. Число на стопке говорит, сколько в ней задач. Все звонки лежат в «Перезвонить», даже если их время прошло.
          «По лидам», «По студентам» и «Поручили мне» показывают те же задачи: о ком они и кто их поставил.
          {board.view === "created" && props.access.caseTasks ? " На этой вкладке только рабочие задачи: у задач по студентам автор не записан." : null}</>}
        toolbar={<div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          {tabs.length > 1 ? <SectionTabs label="Чьи задачи" look="segments" value={board.view} tabs={tabs} /> : <span />}
          <TaskSearch value={state.query} onChange={state.setQuery} />
        </div>}
        actions={<NewTaskButton key={props.composerKey} composer={props.composer} urlIntent={props.urlIntent} showButton={props.canCreate} />}
      >
        <p role="status" aria-live="polite" className="sr-only">{completions.message}</p>
        {dial?.status === "ready" ? <DialListHint /> : null}
        {props.sheet || calling ? null : <QueueKeys />}
        {props.taskUnavailable ? <p role="status" className="v3-soft-card px-5 py-3 t-body-compact text-fg">Задача не найдена или недоступна.</p> : null}
        {props.sourceMessage ? <TaskMessageCard message={props.sourceMessage} /> : null}
        <TaskPileRow items={state.items} current={searching ? null : pile} />
        <section aria-labelledby="task-pile-title" className="grid min-w-0 gap-3 pt-1">
          <div className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 px-1">
            <h2 id="task-pile-title" ref={title} tabIndex={-1} className="mr-auto t-record-title text-fg outline-none">{searching ? `Найдено: ${state.found}` : PILE_COPY[pile].title}</h2>
            {bulk.any ? <Button variant="ghost" data-testid="queue-bulk-pick" onClick={() => (bulk.selection.revealed ? bulk.selection.clear() : bulk.selection.pick())}>{bulk.selection.revealed ? "Отмена" : "Выбрать"}</Button> : null}
            {canCall ? <button ref={startCalls} type="button" data-tone="call" onClick={() => setCalling(true)} className="v3-row-button t-label"><PhoneIcon aria-hidden="true" className="size-4" />Начать обзвон</button> : null}
          </div>
          {state.groups.length ? (
            <TaskList groups={state.groups} clients={clients} pile={searching ? null : pile} showAssignee={board.view !== "mine"} hidden={state.hidden} onMore={state.showMore} footer={partialNote} />
          ) : (
            <div className="v3-soft-card" role="status">
              <EmptyState title={cut || unnamed ? "В прочитанной части таких задач нет." : searching ? "Ничего не нашлось." : PILE_COPY[pile].empty}
                action={partialNote ?? (searching && !board.finished ? <Button variant="link" asChild><Link href={href({ status: "done", window: null, q: state.query.trim() })} scroll={false}>Искать в сделанных</Link></Button> : undefined)} />
            </div>
          )}
        </section>
        <TaskBulkActions selection={bulk.selection} tasks={bulk.selectable} allKeys={bulk.keys} nowIso={nowIso} skip={bulk.skip} />
      </PageShell>
      <TaskSheetHost sheet={props.sheet} closeHref={`${href()}${hash}`} moveOpen={props.moveOpen} readOnly={permissions.preview} />
      {calling ? <CallRun calls={calls} open={completions.shown[0].rows} recent={completions.recent} undo={completions.undo} clients={clients} onClose={() => setCalling(false)} returnFocus={(over) => ((over ? null : startCalls.current) ?? title.current)?.focus()} /> : null}
      <UndoToast items={calling ? [] : toasts} onHold={completions.hold} />
    </TaskTableProvider>
  );
}
