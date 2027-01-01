/**
 * «История» дела (решение владельца 03.12.2026): одна хронология вместо «Ленты» на «Обзоре» и «Что происходило» на
 * «Истории». Чистая логика без React: строки из уже прочитанного — заметки, события журнала дела (388: с автором, а у
 * читателя документов — с названием и временем документа), последнее сообщение переписки. Новых чтений здесь нет.
 *
 * Заметки и журнал читаются двумя страницами по своим курсорам. Чтобы порядок не врал при листании, страница показывает
 * только то, что не старше общей границы: самого раннего момента среди потоков, у которых есть продолжение. Остальное
 * переносится на следующую страницу, курсор каждого потока ставится на его последнюю показанную строку.
 */
import { admissionsPipelineDirectionOfCountry } from "../../../lib/admissions-pipeline-steps.ts";
import type { CaseEventAuthor, CaseDocumentDetail } from "../../../lib/platform-case-history-detail.ts";
import { caseEventDetailLine } from "../../../lib/v3/case-event-words.ts";
import type { CaseTaskResult } from "../../../lib/v3/case-task-result-source.ts";
import { caseEventAuthorWord, journalEventText, taskChangeField } from "../../../lib/v3/wording.ts";
import { CASE_FACTS_ID, CASE_HEADER_ID, type CaseWorkChat } from "./case-work-view.ts";
import type { RemovedDocumentItem, RemovedDocumentVersion } from "./document-types.ts";
import type { ProfileEvent } from "./types.ts";

/** Курсор заметок (`created_at`, id) и курсор журнала (`at`, id) — те же, что принимают их чтения. */
export type CaseHistoryNoteCursor = Readonly<{ createdAt: string; id: string }>;
export type CaseHistoryActivityCursor = Readonly<{ at: string; id: string }>;
export type CaseHistoryCursors = Readonly<{ notes: CaseHistoryNoteCursor | null; activity: CaseHistoryActivityCursor | null }>;

/** Заметка страницы с её id (нужен только для курсора; на экран id не идёт). */
export type CaseHistoryNote = Readonly<{ id: string; body: string; authorDisplayName: string; createdAt: string }>;

export type CaseHistoryJournal =
  | Readonly<{
    kind: "ready"; events: readonly ProfileEvent[]; next: CaseHistoryActivityCursor | null;
    /** Результаты выполненных задач по id события (`readCaseHistoryResults`). */
    results?: ReadonlyMap<string, CaseTaskResult>;
  }>
  | Readonly<{ kind: "forbidden" }>;

/** Адреса объектов: вкладки дела (null — вкладки у сотрудника нет), «Обзор» для «Сведений», переписка. */
export type CaseHistoryLinks = Readonly<{
  overview: string;
  route: string | null;
  money: string | null;
  documents: string | null;
  messages: string;
}>;

/**
 * Строка «Истории»: что, когда и кто. `by` — имя сотрудника, «Студент» или «Система»; null — автор не известен и не
 * пишется. `href` — объект строки или null.
 */
export type CaseHistoryItem =
  | Readonly<{ kind: "note"; key: string; at: string; body: string; by: string }>
  | Readonly<{
    kind: "event"; key: string; at: string; text: string; by: string | null; changed: string | null; href: string | null;
    /** Убранный пункт документов: причина и файлы из прочитанных документов дела (то же право); null — у других событий. */
    removed: CaseHistoryRemoved | null;
    /** Результат выполненной задачи по студенту — у события её завершения; null — у других. */
    result: string | null;
  }>
  | Readonly<{ kind: "chat"; key: string; at: string; text: string; by: string; href: string }>;

/** Причина и версии файла убранного пункта — то, что раньше показывала «История удалённых пунктов» на «Документах». */
export type CaseHistoryRemoved = Readonly<{ reason: string; versions: readonly RemovedDocumentVersion[] }>;

export type CaseHistoryView = Readonly<{
  items: readonly CaseHistoryItem[];
  /** Курсоры следующей страницы; null — раньше ничего нет. */
  older: CaseHistoryCursors | null;
  /** Журнал закрыт этому читателю («Ждут куратора» без права на дело): заметки есть, событий нет. */
  journalForbidden: boolean;
}>;

/** События дела, которые меняют шапку («Что дальше», «Состояние», этап): она есть на каждой вкладке. */
const HEADER_EVENTS: ReadonlySet<string> = new Set(["case.next.action.change", "case.lifecycle.change", "case.pipeline.move"]);
/** События дела, которые видно в «Сведениях» «Обзора»: куратор, замещение, передача, ответ, маршрут, направление. */
const FACTS_EVENTS: ReadonlySet<string> = new Set([
  "case.curator.set", "case.coverage.start", "case.coverage.return", "case.handoff.acknowledge",
  "case.handoff.clarification", "lead.admissions.handoff.completed", "case.route.change", "case.direction.set",
]);
/**
 * Запись каждого сообщения WhatsApp — не событие для человека: переписку представляет её последнее сообщение, а сама
 * переписка открывается из него.
 */
const SKIPPED: ReadonlySet<string> = new Set(["communication.message.record"]);

const valid = (value: string | null | undefined): value is string => typeof value === "string" && Number.isFinite(Date.parse(value));
const time = (value: string) => Date.parse(value);

/** Куда ведёт событие журнала: свой объект на своей вкладке, шапка или «Сведения» на «Обзоре». */
export function caseHistoryEventLink(event: Pick<ProfileEvent, "transition" | "targetKind" | "href">, links: CaseHistoryLinks): string | null {
  switch (event.targetKind) {
    case "money": return links.money;
    // Убранного пункта на «Документах» больше нет: его причина и файлы — под самой строкой.
    case "documents": return event.transition === "document.slot.remove" ? null : links.documents;
    case "task": case "conversation": return event.href ?? null;
    case "overview":
      if (event.transition.startsWith("application.")) return links.route;
      if (HEADER_EVENTS.has(event.transition)) return `#${CASE_HEADER_ID}`;
      if (FACTS_EVENTS.has(event.transition)) return `${links.overview.split("#")[0]}#${CASE_FACTS_ID}`;
      return null;
    default: return null;
  }
}

/** Момент события: у документа — из `documentDetail` (388), у остальных — `occurredAt`. Без момента строки нет. */
export function caseHistoryEventMoment(event: Pick<ProfileEvent, "occurredAt"> & { documentDetail?: CaseDocumentDetail }): string | null {
  const at = event.documentDetail?.at ?? event.occurredAt ?? null;
  return valid(at) ? at : null;
}

function eventItem(event: ProfileEvent, at: string, links: CaseHistoryLinks, applicationTitle: ReadonlyMap<string, string>,
  removedSlots: ReadonlyMap<string, RemovedDocumentItem>, boardDirection: string | null, result: string | null): CaseHistoryItem | null {
  const words = caseEventDetailLine(event, boardDirection)
    ?? journalEventText(event.transition, event.directionChange, event.paymentDetail, event.documentDetail);
  if (!words) return null;
  const title = event.transition.startsWith("application.") && event.targetId ? applicationTitle.get(event.targetId) : undefined;
  const changed = [...new Set((event.changedFields ?? []).map(taskChangeField).filter(Boolean))].join(", ");
  return Object.freeze({
    kind: "event", key: `activity:${event.id}`, at,
    text: title ? `${words} · ${title}` : words,
    by: caseEventAuthorWord(event.author as CaseEventAuthor | null | undefined),
    changed: changed || null,
    href: caseHistoryEventLink(event, links),
    removed: removedOf(event, removedSlots),
    result,
  });
}

/** Убранный пункт: событие `document.slot.remove` журнала (его id пункта — `targetId`) и тот же пункт в документах дела. */
function removedOf(event: ProfileEvent, removedSlots: ReadonlyMap<string, RemovedDocumentItem>): CaseHistoryRemoved | null {
  if (event.transition !== "document.slot.remove" || !event.targetId) return null;
  const slot = removedSlots.get(event.targetId);
  return slot ? Object.freeze({ reason: slot.removalReason, versions: slot.versions }) : null;
}

/**
 * Одна страница «Истории». `cursors` — с какой страницы читали (оба null — первая). Последнее сообщение переписки
 * стоит только на первой странице и только если не старше её границы.
 */
export function caseHistory(input: Readonly<{
  notes: Readonly<{ rows: readonly CaseHistoryNote[]; more: boolean }>;
  journal: CaseHistoryJournal;
  cursors: CaseHistoryCursors;
  chat: CaseWorkChat | null;
  links: CaseHistoryLinks;
  /** Заявки дела: событие заявки называет вуз и программу по её id. */
  applications: readonly Readonly<{ id: string; title: string }>[];
  /** Убранные пункты документов дела (вкладка «Документы» того же чтения); пусто — права на документы нет или их нет. */
  removedDocuments?: readonly RemovedDocumentItem[];
  /** Строка очереди дела: по стране её доски этапы переноса называются как колонки (как чип этапа в шапке). */
  boardRow?: Readonly<{ targetCountry: string | null }> | null;
}>): CaseHistoryView {
  const notes = input.notes.rows.filter((note) => valid(note.createdAt));
  const journal = input.journal.kind === "ready" ? input.journal : null;
  // Событие без момента (документ у читателя без права на документы) в хронологии не ставится.
  const events = (journal?.events ?? []).flatMap((event) => {
    const at = caseHistoryEventMoment(event);
    return at && !SKIPPED.has(event.transition) ? [{ event, at }] : [];
  });
  // Граница страницы: самый поздний из «последних моментов» потоков, у которых есть продолжение.
  const bounds: number[] = [];
  const lastNote = input.notes.rows.at(-1);
  if (input.notes.more && lastNote && valid(lastNote.createdAt)) bounds.push(time(lastNote.createdAt));
  if (journal?.next && valid(journal.next.at)) bounds.push(time(journal.next.at));
  const cutoff = bounds.length > 0 ? Math.max(...bounds) : null;
  const shown = (at: string) => cutoff === null || time(at) >= cutoff;

  const shownNotes = notes.filter((note) => shown(note.createdAt));
  const shownEvents = events.filter(({ at }) => shown(at));
  const applicationTitle = new Map(input.applications.map((application) => [application.id, application.title]));
  const removedSlots = new Map((input.removedDocuments ?? []).map((slot) => [slot.id, slot]));
  const boardDirection = admissionsPipelineDirectionOfCountry(input.boardRow?.targetCountry);
  const items: CaseHistoryItem[] = [
    ...shownNotes.map((note): CaseHistoryItem => Object.freeze({
      kind: "note", key: `note:${note.id}`, at: note.createdAt, body: note.body, by: note.authorDisplayName,
    })),
    ...shownEvents.flatMap(({ event, at }) => {
      const item = eventItem(event, at, input.links, applicationTitle, removedSlots, boardDirection,
        journal?.results?.get(event.id)?.note ?? null);
      return item ? [item] : [];
    }),
  ];
  const firstPage = input.cursors.notes === null && input.cursors.activity === null;
  if (firstPage && input.chat?.kind === "ready" && input.chat.last && valid(input.chat.last.createdAt) && shown(input.chat.last.createdAt)) {
    const last = input.chat.last;
    items.push(Object.freeze({ kind: "chat", key: "chat:last", at: last.createdAt, text: last.text, by: last.mine ? "Вы" : last.authorName, href: input.links.messages }));
  }

  // Курсоры следующей страницы: у потока, показанного целиком, — его собственный следующий курсор (или последняя строка,
  // если продолжения нет); у потока, срезанного границей, — последняя показанная строка; ничего не показано — прежний.
  const noteCursor = (): CaseHistoryNoteCursor | null => {
    const last = shownNotes.at(-1);
    return last ? Object.freeze({ createdAt: last.createdAt, id: last.id }) : input.cursors.notes;
  };
  const activityCursor = (): CaseHistoryActivityCursor | null => {
    if (!journal) return null;
    if (journal.next && shownEvents.length === events.length) return journal.next;
    const last = shownEvents.at(-1);
    return last ? Object.freeze({ at: last.at, id: last.event.id }) : input.cursors.activity;
  };
  const deferred = shownNotes.length < notes.length || shownEvents.length < events.length;
  const older = input.notes.more || Boolean(journal?.next) || deferred
    ? Object.freeze({ notes: noteCursor(), activity: activityCursor() }) : null;

  // Новые сверху; при равном моменте — заметка, затем события в порядке журнала.
  const rank = (item: CaseHistoryItem) => item.kind === "note" ? 0 : item.kind === "event" ? 1 : 2;
  const sorted = items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => (time(b.item.at) - time(a.item.at)) || (rank(a.item) - rank(b.item)) || (a.index - b.index))
    .map(({ item }) => item);
  return Object.freeze({ items: Object.freeze(sorted), older, journalForbidden: input.journal.kind === "forbidden" });
}
