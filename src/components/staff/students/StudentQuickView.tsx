"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";

import type { CaseClosure, CaseClosureReceipt } from "@/lib/platform-closure-contract";
import type { CaseNextActionReceipt, StudentCaseQueueRow } from "@/lib/platform-student-case-queue-contract";
import { caseDocumentsAwaitCurator } from "@/lib/v3/case-access-contract";
import { admissionsPipelineDirectionOfCountry, stageLabel } from "@/lib/admissions-pipeline-steps";
import { caseDocumentsWords, taskStatus } from "@/lib/v3/wording";

import { DueWord } from "../blocks/DueWord";
import { Initials } from "../blocks/Initials";
import { ProgressBar } from "../blocks/ProgressBar";
import { StageTrack } from "../blocks/StageTrack";
import { StatusChip } from "../blocks/StatusChip";
import { dueWordOf, queueDue } from "../queue/due-bucket";
import { QUEUE_SECONDARY } from "../queue/queue-buttons";
import { queueRowReturn } from "../panel/side-panel";
import { SidePanel } from "../panel/SidePanel";
import { ProfileHandoffAcknowledgement } from "../profile/ProfileSalesTransition";
import { ClosedLine, CloseRecordButton } from "../closure/Closure";
import { openTaskComposer, TaskComposerContextMark } from "../tasks/task-composer-context";
import { NextStepEditor } from "./NextStepEditor";
import { studentsRowMeta } from "./StudentsQueueTable";
import { studentsDocumentsLine, type NextStepAccess, type StudentsHandoff, type StudentsOpenTasks } from "./students-queue-view";

const SECTION = "space-y-2 border-t border-border pt-4";
const LINK = "inline-flex min-h-11 items-center t-label text-fg-2 underline underline-offset-4 hover:text-fg";
/** Сколько открытых задач показывает панель; остальные — в деле. */
export const QUICK_VIEW_TASKS = 5;

export type QuickViewLinks = Readonly<{
  close: string;
  /** Student 360 на «Обзоре» с возвратом в очередь. */
  case: string;
  documents: string;
  tasks: string;
  /**
   * «+ Задача»: диалог «Новая задача» оболочки на месте с этим делом (Э7);
   * адрес — прежний путь без скрипта и в новой вкладке. null — создавать нельзя.
   */
  createTask: string | null;
  task: (taskId: string) => string;
  /**
   * «Написать» (03.11.2026): переписка с этим студентом в «Переписке». null — дело не в работе: в списке «Переписки» только
   * дела в работе. Студенту без кабинета переписка сама скажет, что он сообщение не увидит.
   */
  messages: string | null;
}>;

function Fact({ term, children }: Readonly<{ term: string; children: React.ReactNode }>) {
  return (
    <div className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-3 py-2">
      <dt className="t-caption text-fg-2">{term}</dt>
      <dd className="min-w-0 t-body-compact text-fg">{children}</dd>
    </div>
  );
}

/**
 * «Быстрый просмотр» дела в правой панели очереди: факты дела, редактор
 * «Следующего шага», открытые задачи и строка документов. Всё правится
 * существующими командами; права проверяет сервер.
 */
export function StudentQuickView({
  row,
  today,
  now,
  access,
  tasks,
  handoff = null,
  links,
  requestId,
  onSaved,
  closure = null,
  onClosureChanged,
}: Readonly<{
  row: StudentCaseQueueRow;
  today: string;
  now: Date;
  access: NextStepAccess;
  tasks: StudentsOpenTasks | null;
  /** «Приём дела»: тот же блок, что в карточке дела; только текущему куратору, пока дело не принято. */
  handoff?: StudentsHandoff | null;
  links: QuickViewLinks;
  requestId: string;
  onSaved: (receipt: CaseNextActionReceipt) => void;
  /** Закрытие этого дела (246): исход, дата и подсказка права; null — не прочитано. */
  closure?: CaseClosure | null;
  /** «Завершить дело» или «Вернуть в работу» подтверждены сервером. */
  onClosureChanged?: (receipt: CaseClosureReceipt) => void;
}>) {
  // Э1.3–Э1.4: дорожка этапа, инициалы куратора, срок словом и полоса
  // документов «N из M принято» из прочитанных чисел чек-листа.
  const headingId = useId();
  // Квитанция последнего закрытия/возврата — до того, как придёт новое чтение.
  const [receipt, setReceipt] = useState<CaseClosureReceipt | null>(null);
  const changed = (update: CaseClosureReceipt) => { setReceipt(update); onClosureChanged?.(update); };
  const known = receipt && receipt.state === row.state ? receipt : null;
  const closedFacts = known && known.state === "closed"
    ? { outcome: known.outcome, note: known.note, closedAt: known.closedAt }
    : closure?.state === "closed" && row.state === "closed" ? { outcome: closure.outcome, note: closure.note, closedAt: closure.closedAt } : null;
  const canChange = closure?.canChange === true;
  const headingRef = useRef<HTMLHeadingElement>(null);
  const stepHeadingId = `${headingId}-step`;
  // Приём или отказ записан: перечитанный снимок больше не ждёт ответа, и блок уходит —
  // итог называет панель, фокус с исчезнувшей кнопки переходит на заголовок. Строка
  // панели может быть прежней (дело ушло из вида), поэтому «ждёт принятия» гаснет по ответу.
  const [answered, setAnswered] = useState<"accepted" | "declined" | null>(null);
  useEffect(() => {
    if (!answered || handoff) return;
    const active = document.activeElement;
    if (active === null || active === document.body) headingRef.current?.focus();
  }, [answered, handoff]);
  // Неизвестный этап не показывается ключом базы (CLAUDE.md).
  const stage = stageLabel(row.pipelineStage);
  const awaiting = !answered && row.attentionFlags.includes("awaiting_ack");
  // Рабочего места документов у дела без куратора нет (113): причина — состояние дела, а не права
  // и не «чек-лист не собран»; вкладки «Документы» у такого дела тоже нет.
  const documentsAwaitCurator = caseDocumentsAwaitCurator(row.state);
  const documents = studentsDocumentsLine(row.documents);
  // Шаг ведётся только у дела в работе: у закрытого и ожидающего начала дата без «прошёл».
  const due = row.nextAction && row.nextActionDueOn ? queueDue({ dueOn: row.nextActionDueOn, dueAt: null }, now, row.state === "active") : null;
  const dueWord = due ? dueWordOf({ dueOn: row.nextActionDueOn, dueAt: null }, now, row.state === "active") : null;
  const openTasks = tasks?.kind === "ready" ? tasks.tasks : [];

  return (
    <SidePanel
      closeHref={links.close}
      backLabel="К студентам"
      headingId={headingId}
      headingRef={headingRef}
      title={row.studentDisplayName}
      context={studentsRowMeta(row)}
      open={{ href: links.case, label: "Открыть дело" }}
      returnTo={queueRowReturn(row.studentCaseId)}
    >
      {/* Принять дело — главное действие куратора по переданному делу: первым под шапкой. */}
      {handoff ? (
        <div className="mb-4" data-testid="v3-students-panel-handoff">
          <ProfileHandoffAcknowledgement snapshot={handoff} onSaved={(decision) => setAnswered(decision === "clarification_requested" ? null : decision)} />
        </div>
      ) : answered ? (
        <p role="status" className="mb-4 t-body-compact text-fg" data-testid="v3-students-panel-handoff-answered">
          {/* Отказ в той же записи возвращает дело в ожидание без куратора (182); вид не называем —
              куратору со своей областью дело без куратора не видно. */}
          {answered === "accepted" ? "Дело принято." : "Назначение отклонено. Дело снова ждёт куратора."}
        </p>
      ) : null}

      <dl className="divide-y divide-border">
        {stage ? <Fact term="Этап"><StageTrack kind="admissions" current={row.pipelineStage} direction={admissionsPipelineDirectionOfCountry(row.targetCountry)} closed={row.state === "closed"} /></Fact> : null}
        <Fact term="Куратор">
          {/* Отказ возможен только по переданному делу, поэтому после него дело ждёт куратора — как в строке списка. */}
          {answered === "declined" ? <span className="font-medium text-danger">нужен куратор</span>
            : (row.currentCuratorDisplayName ? (
              <span className="inline-flex items-center gap-2"><Initials name={row.currentCuratorDisplayName} decorative />{row.currentCuratorDisplayName}</span>
            ) : null) ?? (row.attentionFlags.includes("needs_curator") ? <span className="font-medium text-danger">нужен куратор</span> : <span className="text-fg-3">не назначен</span>)}
          {awaiting ? <span className="block font-medium text-warn">ждёт принятия</span> : null}
        </Fact>
        {links.messages ? <Fact term="Переписка"><Link href={links.messages} className="inline-flex min-h-6 items-center underline underline-offset-4 hover:text-fg-2">Написать студенту</Link></Fact> : null}
        {row.state === "closed" && closedFacts ? (
          <Fact term="Состояние">
            <ClosedLine key={row.admissionsVersion} kind="case" subjectId={row.studentCaseId} expectedVersion={row.admissionsVersion}
              reasonKey={closedFacts.outcome} note={closedFacts.note} closedAt={closedFacts.closedAt}
              canReopen={canChange} onReopened={changed} />
          </Fact>
        ) : row.state !== "active" ? <Fact term="Состояние">{row.state === "closed" ? "Дело закрыто" : "Ожидает начала"}</Fact> : null}
      </dl>
      {row.state === "active" && known ? (
        <p role="status" className="py-2 t-body-compact text-ok">Дело снова в работе.</p>
      ) : null}

      <section aria-labelledby={stepHeadingId} className={`mt-2 ${SECTION}`}>
        <h3 id={stepHeadingId} className="t-item text-fg">Следующий шаг</h3>
        {access.kind === "edit" ? (
          <NextStepEditor key={row.studentCaseId} row={row} today={today} requestId={requestId} onSaved={onSaved} />
        ) : (
          <>
            {row.nextAction ? (
              <p className="t-body-compact break-words text-fg">
                {row.nextAction}
                {due ? <> · <time dateTime={due.dateTime} className="font-mono tabular-nums">{due.text}</time>{dueWord ? <> <DueWord view={dueWord} /></> : null}</> : null}
              </p>
            ) : <p className="t-body-compact text-fg-3">Шаг не задан</p>}
            {access.reason ? <p className="t-body-compact text-fg-2">{access.reason}</p> : null}
          </>
        )}
      </section>

      <section aria-label="Задачи дела" className={`mt-4 ${SECTION}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="t-item text-fg">Задачи</h3>
          {links.createTask ? <>
            <TaskComposerContextMark value={{ case: { id: row.studentCaseId, name: row.studentDisplayName } }} />
            <Link href={links.createTask} className={LINK} aria-haspopup="dialog" onClick={(event) => {
              if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
              if (openTaskComposer({ case: { id: row.studentCaseId, name: row.studentDisplayName }, caseFixed: true })) event.preventDefault();
            }}>+ Задача</Link>
          </> : null}
        </div>
        {tasks === null || tasks.kind === "unavailable" ? (
          <p className="t-body-compact text-fg-2">
            Задачи сейчас недоступны. <Link href={links.tasks} className="underline underline-offset-4">Задачи в деле</Link>
          </p>
        ) : openTasks.length === 0 ? (
          <p className="t-body-compact text-fg-3">Открытых задач нет.</p>
        ) : (
          <ul className="divide-y divide-border">
            {openTasks.slice(0, QUICK_VIEW_TASKS).map((task) => {
              const taskDue = queueDue({ dueOn: task.dueOn, dueAt: task.dueAt }, now);
              const taskDueWord = taskDue ? dueWordOf({ dueOn: task.dueOn, dueAt: task.dueAt }, now) : null;
              const word = task.status === "blocked" ? taskStatus(task.status) : null;
              return (
                <li key={task.id} className="py-2">
                  <Link href={links.task(task.id)} className="block break-words t-body-compact text-fg underline-offset-4 hover:underline">{task.title}</Link>
                  <p className="t-meta text-fg-2">
                    {taskDue ? <><time dateTime={taskDue.dateTime} className="font-mono tabular-nums">{taskDue.text}</time>{taskDueWord ? <> <DueWord view={taskDueWord} /></> : null}</> : "без срока"}
                    {word ? <span className="text-warn"> · {word}</span> : null}
                    <span> · исп. {task.assigneeDisplayName}</span>
                  </p>
                </li>
              );
            })}
          </ul>
        )}
        {openTasks.length > QUICK_VIEW_TASKS ? <Link href={links.tasks} className={LINK}>Все задачи дела · {openTasks.length}</Link> : null}
      </section>

      <section aria-label="Документы дела" className={`mt-4 ${SECTION}`}>
        <h3 className="t-item text-fg">Документы</h3>
        {documentsAwaitCurator ? (
          <p className="t-body-compact text-fg-2" data-testid="v3-students-panel-documents-await">{caseDocumentsWords.awaitCurator}</p>
        ) : documents ? (
          // Полоса «N из M принято» — только из прочитанных чисел чек-листа;
          // пустой чек-лист или числа, которые не сходятся, — строка итога, без полосы.
          <div className="space-y-2">
            <ProgressBar done={row.documents?.approved} total={row.documents?.total} word="принято"
              fallback={<p className="t-body-compact text-fg">{documents.summary}</p>} />
            {documents.parts.length ? (
              <p className="flex flex-wrap gap-1">
                {documents.parts.map((part) => <StatusChip key={part.key} label={part.text} tone={part.tone === "warn" ? "warn" : part.tone === "danger" ? "danger" : "neutral"} />)}
              </p>
            ) : null}
          </div>
        ) : <p className="t-body-compact text-fg-3">Нет доступа к документам этого дела.</p>}
        {/* У дела без куратора вкладки «Документы» нет — ссылке вести некуда. */}
        {documentsAwaitCurator ? null : <Link href={links.documents} className={LINK}>Документы дела</Link>}
      </section>

      {/* Редкое действие — последним: ежедневные (принять, шаг, задачи) выше. */}
      {row.state === "active" && canChange && (known !== null || closure?.state === "active") ? (
        <div className={`mt-4 ${SECTION}`}>
          <CloseRecordButton kind="case" subjectId={row.studentCaseId} subjectName={row.studentDisplayName}
            expectedVersion={row.admissionsVersion} onClosed={changed} className={QUEUE_SECONDARY}
            openTasks={tasks?.kind === "ready" ? tasks.tasks.length : null} />
        </div>
      ) : null}
    </SidePanel>
  );
}

/** Панель для строки, которой нет на открытой странице списка (ссылка на другую страницу). */
export function StudentQuickViewMissing({ closeHref, caseHref }: Readonly<{ closeHref: string; caseHref: string }>) {
  return (
    <SidePanel
      closeHref={closeHref}
      backLabel="К студентам"
      title="Дела нет в этом списке"
      context="Оно в другом виде, на другой странице или недоступно вам."
      open={{ href: caseHref, label: "Открыть дело" }}
    />
  );
}
