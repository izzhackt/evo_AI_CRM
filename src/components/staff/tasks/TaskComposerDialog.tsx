"use client";

import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icons";
import type { ActivePlatformActor } from "@/lib/platform-auth";
import { isStaffPreview, staffHasPermission } from "@/lib/platform-access";
import type { StaffParticipant } from "@/lib/platform-staff-task-contract";
import { mutateStaffTaskAction } from "@/lib/platform-staff-task-actions";
import { createPlatformAdmissionsTaskAction } from "@/lib/platform-admissions-task-actions";
import { PLATFORM_CASE_TASK_PRIORITIES, type PlatformCaseTaskPriority } from "@/lib/platform-admissions-task-contract";
import { readTaskCaseAssigneesAction } from "@/lib/v3/task-case-actions";
import { readTaskComposerAssigneesAction } from "@/lib/v3/task-composer-actions";
import { VIEW_ONLY_MESSAGE } from "@/lib/view-as";
import { ComposerDeadlineField } from "./ComposerDeadlineField";
import { TaskCasePicker } from "./TaskCasePicker";
import { nextComposerRequestId } from "./composer-request-id";
import { browserComposerDraftStore as drafts, composerDraftContext, EMPTY_COMPOSER_DRAFT, openComposerDraft, switchComposerDraft } from "./composer-draft";
import { QUEUE_SECONDARY } from "../queue/queue-buttons";
import type { CalendarCaseOption, Day } from "../calendar/types";

/** Поле диалога: 16 px (`t-body`) — без увеличения на iPhone, как у полей очереди. */
const CONTROL = "mt-1 min-h-11 w-full rounded-ctl border border-control-edge bg-surface px-3 py-2.5 t-body text-fg outline-none placeholder:text-fg-3 focus:border-accent focus:ring-2 focus:ring-accent/10 disabled:bg-surface-2";
/** Единственный сплошной красный — «Создать задачу» (и «Открыть задачу» после сохранения). */
const PRIMARY = "v3-raised inline-flex min-h-11 items-center justify-center rounded-ctl border border-accent bg-accent px-4 t-label text-on-accent hover:border-accent-2 hover:bg-accent-2 disabled:cursor-not-allowed disabled:border-border disabled:bg-surface-2 disabled:text-fg-3";
const SECONDARY = QUEUE_SECONDARY;
/** Подпись поля — роль `t-label`, как у окон массовых действий. */
const LABEL = "block t-label text-fg";
/** Тихая кнопка в строке контекста: «Убрать» дело, «Повторить» чтение. */
const QUIET = "inline-flex min-h-11 items-center rounded-ctl px-2 t-label text-fg-2 underline underline-offset-4 hover:text-fg";
/** Свёрнутые необязательные поля: без треугольника браузера, рисованная стрелка рядом с подписью (как у фильтров). */
const DISCLOSURE = "flex min-h-11 w-full cursor-pointer list-none items-center gap-1.5 t-label text-fg-2 hover:text-fg [&::-webkit-details-marker]:hidden";
const PRIORITY_LABEL: Record<PlatformCaseTaskPriority, string> = { low: "Низкий", normal: "Обычный", high: "Высокий", urgent: "Срочный" };

type ComposerStatus = "idle" | "saved" | "invalid" | "forbidden" | "view_only" | "stale" | "request_conflict" | "unavailable";
type ComposerState = Readonly<{ status: ComposerStatus; href: string | null }>;
type CaseAssignee = Readonly<{ membershipId: string; displayName: string }>;
type StaffPeople = Readonly<{ status: "loading" | "ready" | "unavailable"; rows: readonly StaffParticipant[] }>;

/**
 * Единственный диалог создания задачи (Э7, «Один способ создать задачу»).
 * Его открывает каждый вход: «Создать задачу» оболочки и Ctrl+K
 * (`TaskComposerHost`), строка «Новая задача…» «Задач», «Новая задача»
 * календаря, «+ Задача» дела и «Быстрого просмотра», «Задача по лиду» Lead
 * 360. Вход заполняет контекст — дело, лид, сообщение, день срока, набранное
 * название; поля и команды одни: с делом — задача по студенту
 * (`create_case_task`), без дела — рабочая (`mutate_staff_task` create).
 */
export function TaskComposerDialog({
  participants = null, actorMembershipId, actor, staffAllowed, caseAllowed, day,
  defaultDueDay = null, initialCase = null, initialCaseAssignees = [], initialCases = [], casesHaveMore = false,
  caseRemovable = false, sourceMessageId, sourceMessageVersion, sourceLeadId, sourceLeadVersion, sourceLeadName = null,
  triggerLabel = "+ Задача", triggerClassName, triggerChildren, triggerTitle, triggerTestId, openIntent = null,
  hideTrigger = false, initialTitle = "", initialDescription = "", onClosed,
}: Readonly<{
  /** Исполнители рабочей задачи; null — диалог прочитает их сам при открытии. */
  participants?: readonly StaffParticipant[] | null;
  actorMembershipId: string; actor: ActivePlatformActor;
  staffAllowed: boolean; caseAllowed: boolean;
  /** Сегодня в Бишкеке: от него считаются «Сегодня», «Завтра», «Пт». */
  day: Day;
  /** День срока по умолчанию (выбранный день календаря); null — сегодня. */
  defaultDueDay?: Day | null;
  initialCase?: CalendarCaseOption | null;
  initialCaseAssignees?: readonly CaseAssignee[];
  /** Первая страница активных дел для поиска (календарь уже прочитал её). */
  initialCases?: readonly CalendarCaseOption[];
  casesHaveMore?: boolean;
  /** Дело пришло из контекста страницы, а не из входа дела: его можно убрать и поставить рабочую задачу. */
  caseRemovable?: boolean;
  sourceMessageId?: string; sourceMessageVersion?: string;
  sourceLeadId?: string; sourceLeadVersion?: string;
  /** Имя лида для строки контекста в диалоге. */
  sourceLeadName?: string | null;
  triggerLabel?: string; triggerClassName?: string;
  /** Содержимое своей кнопки (значок и подпись); по умолчанию — `triggerLabel`. */
  triggerChildren?: ReactNode;
  triggerTitle?: string;
  triggerTestId?: string;
  /** A fresh, non-null value (e.g. a query-string uuid) reopens the dialog
   * even while already mounted -- the tasks page URL intent (`?create=…&open=…`)
   * and the «Новая задача…» row both rely on this to force-open. */
  openIntent?: string | null;
  /** Без своей кнопки: диалог открывают адрес (`openIntent`), строка «Новая задача…» или оболочка. */
  hideTrigger?: boolean;
  /** Название, набранное до открытия (строка «Новая задача…»); важнее черновика. */
  initialTitle?: string;
  /** Описание, заполненное входом («Сделать задачей» под ответом ИИ-агента); важнее черновика. */
  initialDescription?: string;
  /** Куда вернуть фокус, если своей кнопки нет. */
  onClosed?: () => void;
}>) {
  const [open, setOpen] = useState(openIntent !== null);
  const [seenIntent, setSeenIntent] = useState(openIntent);
  if (seenIntent !== openIntent) {
    setSeenIntent(openIntent);
    if (openIntent !== null) setOpen(true);
  }
  const trigger = useRef<HTMLButtonElement>(null);
  if ((!staffAllowed && !caseAllowed) || isStaffPreview(actor)) return null;
  return <>
    {!hideTrigger ? <button ref={trigger} type="button" aria-haspopup="dialog" title={triggerTitle} data-testid={triggerTestId}
      className={triggerClassName ?? "min-h-11 rounded-ctl bg-accent px-4 t-label text-on-accent hover:bg-accent-2"}
      onClick={() => setOpen(true)}>{triggerChildren ?? triggerLabel}</button> : null}
    {open ? <TaskComposerModal
      participants={participants} actorMembershipId={actorMembershipId} actor={actor} day={day}
      defaultDueDay={defaultDueDay}
      staffAllowed={staffAllowed} caseAllowed={caseAllowed && !sourceMessageId && !sourceLeadId}
      initialCase={initialCase} initialCaseAssignees={initialCaseAssignees}
      initialCases={initialCases} casesHaveMore={casesHaveMore} caseRemovable={caseRemovable}
      sourceMessageId={sourceMessageId} sourceMessageVersion={sourceMessageVersion}
      sourceLeadId={sourceLeadId} sourceLeadVersion={sourceLeadVersion} sourceLeadName={sourceLeadName}
      initialTitle={initialTitle} initialDescription={initialDescription}
      onClose={() => { setOpen(false); if (trigger.current) trigger.current.focus(); else onClosed?.(); }}
    /> : null}
  </>;
}

function TaskComposerModal({
  participants, actorMembershipId, actor, staffAllowed, caseAllowed, day, defaultDueDay,
  initialCase, initialCaseAssignees, initialCases, casesHaveMore, caseRemovable,
  sourceMessageId, sourceMessageVersion, sourceLeadId, sourceLeadVersion, sourceLeadName, initialTitle, initialDescription, onClose,
}: Readonly<{
  participants: readonly StaffParticipant[] | null; actorMembershipId: string; actor: ActivePlatformActor;
  staffAllowed: boolean; caseAllowed: boolean; day: Day; defaultDueDay: Day | null;
  initialCase: CalendarCaseOption | null;
  initialCaseAssignees: readonly CaseAssignee[];
  initialCases: readonly CalendarCaseOption[]; casesHaveMore: boolean; caseRemovable: boolean;
  sourceMessageId?: string; sourceMessageVersion?: string;
  sourceLeadId?: string; sourceLeadVersion?: string; sourceLeadName: string | null;
  initialTitle: string;
  initialDescription: string;
  onClose: () => void;
}>) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  // Дело входа (дело студента, «Быстрый просмотр», контекст страницы) стоит
  // строкой, а не поиском; из контекста страницы его можно убрать.
  const [attachedCase, setAttachedCase] = useState(caseAllowed ? initialCase : null);
  const [caseSectionOpen, setCaseSectionOpen] = useState(Boolean(attachedCase) || !staffAllowed);
  const [caseId, setCaseId] = useState(attachedCase?.id ?? "");
  const caseMode = caseAllowed && (caseSectionOpen || !staffAllowed);
  // Черновик — под видом задачи, которую создала бы отправка сейчас
  // (`composer-draft.ts`): дело считается, только пока задача идёт по делу.
  const draftContext = composerDraftContext({ caseId: caseMode ? caseId : "", sourceMessageId, sourceLeadId });
  // Поля входа читаются один раз: диалог создаётся заново при каждом открытии.
  const [opened] = useState(() => openComposerDraft(drafts, draftContext, initialTitle, initialDescription));
  const [title, setTitle] = useState(opened.title);
  const [description, setDescription] = useState(opened.description);
  const [priority, setPriority] = useState<PlatformCaseTaskPriority>("normal");
  const [studentVisible, setStudentVisible] = useState(false);
  const [staffAssignee, setStaffAssignee] = useState(actorMembershipId);
  const [caseAssignee, setCaseAssignee] = useState(actorMembershipId);
  const [caseCandidates, setCaseCandidates] = useState<Readonly<{
    caseId: string; status: "ready" | "unavailable"; assignees: readonly CaseAssignee[];
  }>>(attachedCase && initialCaseAssignees.length > 0
    ? { caseId: attachedCase.id, status: "ready", assignees: initialCaseAssignees }
    : { caseId: "", status: "unavailable", assignees: [] });
  // Исполнители дела входа уже прочитаны страницей — второе чтение не нужно.
  const knownCaseId = attachedCase && initialCaseAssignees.length > 0 ? attachedCase.id : null;
  // Исполнители рабочей задачи: страница «Задач» передаёт прочитанных, другие
  // входы читают тем же чтением при открытии.
  const [staffPeople, setStaffPeople] = useState<StaffPeople>(participants ? { status: "ready", rows: participants } : { status: "loading", rows: [] });
  const [staffRead, setStaffRead] = useState(0);
  const [state, setState] = useState<ComposerState>({ status: "idle", href: null });
  // Название из одних пробелов: поле `required` его пропускает — говорим под полем, что не так.
  const [titleMissing, setTitleMissing] = useState(false);
  const [pending, setPending] = useState(false);
  // Каждая новая задача («Создать ещё») — свой срок по умолчанию и свой ключ формы.
  const [attempt, setAttempt] = useState(0);
  const requestId = useRef(crypto.randomUUID());
  const previousDraftContext = useRef(draftContext);

  useEffect(() => {
    if (state.status === "saved") return;
    if (previousDraftContext.current !== draftContext) {
      // Дело выбрано, убрано («Без дела») или раздел свёрнут: набранное
      // остаётся в полях и переезжает на новый ключ; черновик нового ключа
      // заполняет только пустые поля (`switchComposerDraft`).
      const from = previousDraftContext.current;
      previousDraftContext.current = draftContext;
      const next = switchComposerDraft(drafts, from, draftContext, { title, description });
      if (next.title !== title) setTitle(next.title);
      if (next.description !== description) setDescription(next.description);
      return;
    }
    // Нетронутое описание, которое дал вход («Сделать задачей» под ответом ИИ-агента), черновиком не
    // становится: отменённый диалог не подставит ответ агента в следующую, другую задачу.
    if (initialDescription.trim() && title === opened.title && description === opened.description) return;
    drafts.write(draftContext, { title, description });
  }, [draftContext, title, description, state.status, initialDescription, opened]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    // A field inside a <dialog> is not a focusable area until the dialog is
    // actually shown -- React's own autoFocus commit can land before that,
    // so focus the title explicitly once showModal() has run.
    titleInputRef.current?.focus();
    return () => dialog.close();
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!caseId || knownCaseId === caseId) return;
    // No synchronous "loading" setState here: candidatesReady already reads
    // as false for any caseId the last-landed caseCandidates doesn't match.
    void readTaskCaseAssigneesAction(caseId).then((result) => {
      if (!cancelled) setCaseCandidates({ caseId, status: result.status === "ready" ? "ready" : "unavailable", assignees: result.assignees });
    }).catch(() => { if (!cancelled) setCaseCandidates({ caseId, status: "unavailable", assignees: [] }); });
    return () => { cancelled = true; };
  }, [caseId, knownCaseId]);

  useEffect(() => {
    let cancelled = false;
    if (participants || !staffAllowed) return;
    void readTaskComposerAssigneesAction().then((result) => {
      if (!cancelled) setStaffPeople(result.status === "ready" ? { status: "ready", rows: result.participants } : { status: "unavailable", rows: [] });
    }).catch(() => { if (!cancelled) setStaffPeople({ status: "unavailable", rows: [] }); });
    return () => { cancelled = true; };
  }, [participants, staffAllowed, staffRead]);

  const candidatesReady = caseCandidates.caseId === caseId && caseCandidates.status === "ready";
  // Without "task.assign" the actor may only assign a case task to
  // themselves -- the same guard the case task command enforces.
  const canAssignCaseTask = staffHasPermission(actor, "task.assign");
  // «Показать студенту» — только с отдельным правом; иначе задача скрыта от студента.
  const canChangeVisibility = staffHasPermission(actor, "task.visibility.manage");
  const caseAssigneeOptions = candidatesReady
    ? (canAssignCaseTask ? caseCandidates.assignees : caseCandidates.assignees.filter((person) => person.membershipId === actorMembershipId))
    : [];
  // A selection left over from a previously selected case must not submit
  // once the case switches and the new candidate list no longer contains it.
  const eligibleCaseAssignee = caseAssigneeOptions.some((person) => person.membershipId === caseAssignee);
  const locked = pending || state.status === "saved";
  const submitBlocked = locked || (caseMode
    ? !caseId || !candidatesReady || !eligibleCaseAssignee
    : !staffAllowed || staffPeople.status !== "ready");

  // Окно закрывается до возврата фокуса: пока модальное окно открыто,
  // страница под ним инертна и фокус на её кнопку не встанет.
  function close() {
    dialogRef.current?.close();
    onClose();
  }

  function detachCase() {
    setAttachedCase(null);
    setCaseId("");
    setCaseSectionOpen(false);
  }

  function createAnother() {
    setState({ status: "idle", href: null });
    // Дело, найденное поиском, выбирается заново: поиск после сохранения пуст.
    if (!attachedCase) setCaseId("");
    setTitle("");
    setDescription("");
    setAttempt((value) => value + 1);
    requestId.current = crypto.randomUUID();
    requestAnimationFrame(() => titleInputRef.current?.focus());
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitBlocked) return;
    if (!title.trim()) {
      setTitleMissing(true);
      titleInputRef.current?.focus();
      return;
    }
    const raw = new FormData(event.currentTarget);
    const text = (name: string) => String(raw.get(name) ?? "").trim();
    setPending(true);
    try {
      if (caseMode) {
        const form = new FormData();
        form.set("student_case_id", caseId);
        form.set("task_type", "follow_up");
        form.set("title", title.trim());
        form.set("assignee_membership_id", caseAssignee);
        form.set("priority", priority);
        form.set("deadline_kind", text("deadline_kind"));
        form.set("due_on", text("due_on"));
        form.set("due_at", text("due_at"));
        form.set("status", "open");
        form.set("student_visible", canChangeVisibility && studentVisible ? "true" : "false");
        form.set("request_id", requestId.current);
        form.set("expected_version", "0");
        const result = await createPlatformAdmissionsTaskAction(
          { status: "idle", requestId: requestId.current, caseTaskId: null, version: null, changedAt: null }, form,
        );
        if (result.status === "saved" && result.caseTaskId) {
          setState({ status: "saved", href: `/tasks?task=${result.caseTaskId}&kind=case&case=${caseId}` });
          drafts.write(draftContext, EMPTY_COMPOSER_DRAFT);
          router.refresh();
        } else {
          const shown = result.status === "saved" ? "unavailable" : result.status;
          setState({ status: shown, href: null });
          // Не подтверждено — тот же ключ: повтор вернёт уже сохранённую задачу, а не создаст вторую.
          requestId.current = nextComposerRequestId(shown, requestId.current);
        }
      } else {
        const form = new FormData();
        form.set("operation", "create");
        form.set("request_id", requestId.current);
        form.set("expected_version", "0");
        form.set("task_id", "");
        form.set("title", title.trim());
        form.set("assignee_membership_id", staffAssignee);
        form.set("description", description.trim());
        form.set("status", "open");
        form.set("priority", priority);
        form.set("deadline_kind", text("deadline_kind"));
        form.set("due_on", text("due_on"));
        form.set("due_at", text("due_at"));
        form.set("source_message_id", sourceMessageId ?? "");
        form.set("source_message_version", sourceMessageVersion ?? "");
        form.set("source_lead_id", sourceLeadId ?? "");
        form.set("source_lead_version", sourceLeadVersion ?? "");
        form.set("completion_note", "");
        const result = await mutateStaffTaskAction({ status: "idle", requestId: requestId.current, taskId: null, version: null }, form);
        if (result.status === "saved" && result.taskId) {
          setState({ status: "saved", href: `/tasks?task=${result.taskId}` });
          drafts.write(draftContext, EMPTY_COMPOSER_DRAFT);
          router.refresh();
        } else {
          const shown = result.status === "saved" ? "unavailable" : result.status;
          setState({ status: shown, href: null });
          // Не подтверждено — тот же ключ: повтор вернёт уже сохранённую задачу, а не создаст вторую.
          requestId.current = nextComposerRequestId(shown, requestId.current);
        }
      }
    } catch {
      // Ответ потерян — ключ остаётся прежним (см. nextComposerRequestId).
      setState({ status: "unavailable", href: null });
    } finally {
      setPending(false);
    }
  }

  const errorCopy: Partial<Record<ComposerStatus, string>> = {
    invalid: "Проверьте название, исполнителя и срок.",
    forbidden: "Нет доступа к созданию такой задачи. Обновите страницу.",
    view_only: VIEW_ONLY_MESSAGE,
    stale: "Данные только что изменились. Обновите страницу и повторите.",
    request_conflict: "Это уже отправлялось. Проверьте список задач, прежде чем создавать снова.",
    unavailable: "Не удалось подтвердить сохранение. Проверьте список задач и повторите.",
  };
  const extrasLabel = caseMode ? "Приоритет" : "Описание и приоритет";

  return <dialog ref={dialogRef} aria-labelledby={titleId} className="m-auto w-[min(40rem,calc(100vw-2rem))] max-w-none rounded-card border border-border bg-surface p-0 text-fg backdrop:bg-black/45"
    onCancel={(event) => { event.preventDefault(); close(); }} data-testid="v3-task-composer-dialog">
    <div className="flex max-h-[85dvh] flex-col">
      <header className="flex items-center justify-between gap-3 border-b border-border p-4">
        <h2 id={titleId} className="t-section">Новая задача</h2>
        <button type="button" onClick={close} aria-label="Закрыть" className="inline-flex size-11 shrink-0 items-center justify-center rounded-ctl text-fg-2 hover:bg-surface-2 hover:text-fg">
          <Icon name="x" size={18} />
        </button>
      </header>
      {state.status === "saved" ? <div className="space-y-4 p-4">
        <p role="status" className="t-body-compact text-ok">Задача создана.</p>
        <div className="flex flex-wrap gap-3">
          {state.href ? <a href={state.href} className={PRIMARY}>Открыть задачу</a> : null}
          <button type="button" className={SECONDARY} onClick={createAnother}>Создать ещё</button>
          <button type="button" className={SECONDARY} onClick={close}>Готово</button>
        </div>
      </div> : <form onSubmit={submit} className="flex min-h-0 flex-col" data-composer-mode={caseMode ? "case" : "staff"}>
        {/* Поля прокручиваются, «Создать задачу» — в закреплённом низу окна:
            на телефоне с открытыми «Дата» и «Время» главная кнопка остаётся видна. */}
        <div className="min-h-0 space-y-4 overflow-y-auto overscroll-contain p-4">
          <div>
            <label className={LABEL}>Название
              <input ref={titleInputRef} name="title" required maxLength={1000} autoFocus value={title} placeholder="Например: позвонить семье, проверить перевод аттестата"
                aria-invalid={titleMissing || undefined} aria-describedby={titleMissing ? `${titleId}-missing` : undefined}
                onChange={(event) => { setTitle(event.target.value); setTitleMissing(false); }} disabled={locked} autoComplete="off" className={CONTROL} />
            </label>
            {titleMissing ? <p id={`${titleId}-missing`} role="alert" className="mt-1 t-body-compact text-danger">Введите название задачи</p> : null}
          </div>

          {sourceLeadId ? <p className="t-body-compact [overflow-wrap:anywhere]" data-composer-context="lead">
            <span className="text-fg-2">Лид: </span>{sourceLeadName ?? "Имя клиента не указано"}
          </p> : null}

          {/* «Без дела» — рядом с именем; перенесённое на телефоне — по левому краю полей (-ms-2 снимает отступ зоны нажатия). */}
          {caseAllowed ? (attachedCase ? <div className="flex flex-wrap items-center gap-x-4 t-body-compact" data-composer-context="case">
            <span className="min-w-0 [overflow-wrap:anywhere]"><span className="text-fg-2">Студент: </span>{attachedCase.name}</span>
            {caseRemovable && staffAllowed ? <button type="button" className={`${QUIET} -ms-2`} disabled={locked} onClick={detachCase}>
              Без дела
            </button> : null}
          </div> : !staffAllowed ? <div className="grid gap-3 sm:grid-cols-2" data-composer-context="case-search">
            {/* Без права на рабочую задачу дело обязательно: поиск открыт сразу, без раскрытия «· необязательно», которое можно свернуть. */}
            <TaskCasePicker initialCases={initialCases} initialHasMore={casesHaveMore} onCaseChange={setCaseId} disabled={locked} />
          </div> : <details open={caseSectionOpen} onToggle={(event) => setCaseSectionOpen(event.currentTarget.open)} className="group">
            <summary className={DISCLOSURE}>
              Студент или дело
              <Icon name="chevron-down" size={16} className="shrink-0 text-fg-3 group-open:rotate-180" />
            </summary>
            <div className="grid gap-3 pt-2 sm:grid-cols-2">
              <TaskCasePicker initialCases={initialCases} initialHasMore={casesHaveMore} onCaseChange={setCaseId} disabled={locked || !caseMode} />
            </div>
          </details>) : null}

          <label className={LABEL}>Исполнитель
            {caseMode
              ? <select required disabled={locked || !candidatesReady} value={caseAssignee}
                  onChange={(event) => setCaseAssignee(event.target.value)} className={CONTROL}>
                  {!eligibleCaseAssignee ? <option value={caseAssignee} disabled>Выберите исполнителя</option> : null}
                  {caseAssigneeOptions.map((person) => <option key={person.membershipId} value={person.membershipId}>{person.displayName}</option>)}
                </select>
              : <select required disabled={locked || staffPeople.status !== "ready"} value={staffAssignee} onChange={(event) => setStaffAssignee(event.target.value)} className={CONTROL}>
                  {!staffPeople.rows.some((person) => person.membershipId === staffAssignee) ? <option value={staffAssignee} disabled>{staffPeople.status === "loading" ? "Загружаем сотрудников…" : "Выберите сотрудника"}</option> : null}
                  {staffPeople.rows.map((person) => <option key={person.membershipId} value={person.membershipId}>{person.displayName}</option>)}
                </select>}
            {caseMode && !candidatesReady ? <span className="mt-1 block t-meta text-fg-2">{!caseId ? "Выберите дело студента." : caseCandidates.caseId === caseId && caseCandidates.status === "unavailable" ? "Не удалось проверить исполнителей. Обновите страницу." : "Проверяем исполнителей выбранного дела…"}</span> : null}
            {caseMode && candidatesReady && caseAssigneeOptions.length === 0 ? <span role="alert" className="mt-1 block t-body-compact text-danger">Нет доступного исполнителя для этого дела.</span> : null}
          </label>
          {!caseMode && staffPeople.status === "unavailable" ? <p role="alert" className="flex flex-wrap items-center gap-x-2 t-body-compact text-danger">
            Не удалось загрузить сотрудников.
            <button type="button" className={QUIET} onClick={() => { setStaffPeople({ status: "loading", rows: [] }); setStaffRead((value) => value + 1); }}>Повторить</button>
          </p> : null}

          <ComposerDeadlineField key={attempt} day={day} defaultDay={defaultDueDay} disabled={locked} />

          {/* 23.12.2026: задача студенту видна в его кабинете и приложении («Что сделать сейчас»), поэтому галочка на виду. */}
          {caseMode && canChangeVisibility ? <label className="flex min-h-11 cursor-pointer items-center gap-3 t-body text-fg">
            <input type="checkbox" name="student_visible" checked={studentVisible} disabled={locked} data-testid="v3-task-student-visible"
              onChange={(event) => setStudentVisible(event.target.checked)} className="size-5 shrink-0 accent-accent" />
            Показать студенту: он увидит название и срок
          </label> : null}

          <details className="group">
            <summary className={DISCLOSURE}>
              {extrasLabel}
              <Icon name="chevron-down" size={16} className="shrink-0 text-fg-3 group-open:rotate-180" />
            </summary>
            <div className="grid gap-3 pt-2 sm:grid-cols-2">
              {!caseMode ? <label className={`${LABEL} sm:col-span-2`}>Описание
                <textarea maxLength={10000} rows={3} value={description} disabled={locked}
                  onChange={(event) => setDescription(event.target.value)} className={CONTROL} />
              </label> : null}
              <label className={LABEL}>Приоритет
                <select name="priority" value={priority} disabled={locked} onChange={(event) => setPriority(event.target.value as PlatformCaseTaskPriority)} className={CONTROL}>
                  {PLATFORM_CASE_TASK_PRIORITIES.map((value) => <option key={value} value={value}>{PRIORITY_LABEL[value]}</option>)}
                </select>
              </label>
            </div>
          </details>
        </div>

        <div className="shrink-0 space-y-2 border-t border-border p-4">
          {state.status !== "idle" && errorCopy[state.status] ? <p role="alert" className="flex flex-wrap items-center gap-x-2 t-body-compact text-danger">
            {errorCopy[state.status]}
            {state.status === "stale" ? <button type="button" className={QUIET} onClick={() => router.refresh()}>Обновить данные</button> : null}
          </p> : null}
          {/* Как «Своя задача» у «Акылмана» (15.11.2026): кнопки справа, «Отмена» — перед главной. */}
          <div className="flex flex-wrap justify-end gap-3">
            <button type="button" className={SECONDARY} onClick={close}>Отмена</button>
            <button type="submit" disabled={submitBlocked} className={PRIMARY}>
              {pending ? "Создаём…" : "Создать задачу"}
            </button>
          </div>
        </div>
      </form>}
    </div>
  </dialog>;
}
