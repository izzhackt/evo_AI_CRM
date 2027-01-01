"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef, useState } from "react";

import {
  createCaseNoteAction,
  type PlatformCaseNoteActionState,
} from "@/lib/platform-case-note-actions";
import { isPlatformCaseNoteBodyWithinCodePointLimit } from "@/lib/platform-case-note-contract";
import { VIEW_ONLY_MESSAGE } from "@/lib/view-as";
import { QUEUE_SECONDARY } from "../queue/queue-buttons";
import type { ProfileNotesSnapshot } from "./types";

const NOTE_TIME = new Intl.DateTimeFormat("ru-RU", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Bishkek",
});

const STATUS_COPY: Readonly<
  Record<Exclude<PlatformCaseNoteActionState["status"], "idle">, string>
> = Object.freeze({
  saved: "Заметка сохранена.",
  invalid: "Проверьте текст заметки и попробуйте снова.",
  forbidden: "Нет доступа к заметкам этого профиля.",
  view_only: VIEW_ONLY_MESSAGE,
  request_conflict: "Этот запрос уже использован. Повторите сохранение.",
  unavailable: "Заметки временно недоступны.",
});

function formatNoteTime(value: string): string {
  return NOTE_TIME.format(new Date(value));
}

export function ProfileNotes({
  notes,
  requestId,
  olderHref,
  latestHref,
}: {
  notes: ProfileNotesSnapshot;
  requestId: string;
  olderHref: string | null;
  latestHref: string | null;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const acceptedBodyRef = useRef("");
  const initialState: PlatformCaseNoteActionState = Object.freeze({
    status: "idle",
    requestId,
    caseNoteId: null,
    createdAt: null,
  });
  const [state, action, pending] = useActionState(
    createCaseNoteAction,
    initialState,
  );
  const [lengthRejected, setLengthRejected] = useState(false);

  useEffect(() => {
    if (state.status === "saved") {
      acceptedBodyRef.current = "";
      formRef.current?.reset();
    }
  }, [state.status, state.caseNoteId]);

  return (
    <section
      aria-labelledby="profile-notes-title"
      className="rounded-card border border-border bg-surface"
    >
      <div className="border-b border-border px-4 py-3">
        <h2 id="profile-notes-title" className="t-section text-fg">
          Заметки
        </h2>
        <p className="t-meta mt-0.5 text-fg-3">
          Исправление записывается новой заметкой; сохранённые записи не редактируются.
        </p>
      </div>

      <form ref={formRef} action={action} className="space-y-2 border-b border-border p-4">
        <input type="hidden" name="lead_id" value={notes.subject.leadId ?? ""} />
        <input
          type="hidden"
          name="student_case_id"
          value={notes.subject.studentCaseId ?? ""}
        />
        <input type="hidden" name="request_id" value={state.requestId} />
        <label htmlFor="profile-note-body" className="block t-label text-fg-2">
          Новая заметка
        </label>
        <textarea
          id="profile-note-body"
          name="body"
          required
          rows={3}
          disabled={pending}
          onChange={(event) => {
            const value = event.currentTarget.value;
            if (!isPlatformCaseNoteBodyWithinCodePointLimit(value)) {
              event.currentTarget.value = acceptedBodyRef.current;
              setLengthRejected(true);
              return;
            }
            acceptedBodyRef.current = value;
            setLengthRejected(false);
          }}
          aria-describedby={
            lengthRejected ? "profile-note-body-length-error" : undefined
          }
          className="w-full resize-y rounded-ctl border border-control-edge bg-bg px-3 py-2 text-sm text-fg outline-none focus:border-accent disabled:opacity-60"
        />
        {lengthRejected ? (
          <p
            id="profile-note-body-length-error"
            role="alert"
            className="t-body-compact text-danger"
          >
            Изменение не применено: заметка не может превышать 4000 символов.
          </p>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="t-body-compact text-fg-3" aria-live="polite">
            {state.status === "idle" ? "" : STATUS_COPY[state.status]}
          </p>
          <button
            type="submit"
            disabled={pending || lengthRejected}
            // Спокойная кнопка 44 px и в деле студента, и в Lead 360: сплошной
            // красный отдан одному главному действию страницы (решение
            // владельца 26.09; Э2 — и в карточке лида).
            className={QUEUE_SECONDARY}
          >
            {pending ? "Сохраняем…" : "Добавить заметку"}
          </button>
        </div>
      </form>

      {notes.rows.length > 0 ? (
        <ol className="divide-y divide-border">
          {notes.rows.map((note, index) => (
            <li key={`${note.createdAt}:${index}`} className="px-4 py-3">
              <p className="whitespace-pre-wrap break-words text-sm text-fg">{note.body}</p>
              <p className="t-meta mt-1 text-fg-3">
                <span>{note.authorDisplayName}</span>
                {" · "}
                <time dateTime={note.createdAt}>{formatNoteTime(note.createdAt)}</time>
              </p>
            </li>
          ))}
        </ol>
      ) : (
        <p className="px-4 py-5 text-sm text-fg-3">Заметок пока нет.</p>
      )}

      {olderHref || latestHref ? (
        <nav aria-label="Страницы заметок" className="flex items-center gap-4 border-t border-border px-4 text-xs font-semibold">
          {latestHref ? (
            <Link href={latestHref} prefetch={false} className="inline-flex min-h-11 items-center text-fg-2 underline underline-offset-4 hover:text-fg">
              К последним
            </Link>
          ) : null}
          {olderHref ? (
            <Link href={olderHref} prefetch={false} className="inline-flex min-h-11 items-center text-fg-2 underline underline-offset-4 hover:text-fg">
              Ранее
            </Link>
          ) : null}
        </nav>
      ) : null}
    </section>
  );
}
