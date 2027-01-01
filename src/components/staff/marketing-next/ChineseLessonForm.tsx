"use client";

import { startTransition, useActionState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  CHINESE_LESSON_TITLE_LIMIT,
  CHINESE_LESSON_URL_LIMIT,
  isoToBishkekFields,
  type ChineseLessonStaff,
} from "@/lib/portal/chinese-lesson";
import {
  clearChineseLessonAction,
  setChineseLessonAction,
  type ChineseLessonFormState,
} from "@/lib/platform-chinese-lesson-actions";

const MESSAGES: Record<ChineseLessonFormState["status"], string> = {
  idle: "",
  saved: "Урок сохранён.",
  cleared: "Урок снят.",
  invalid: "Проверьте дату, время и ссылку.",
  forbidden: "Нет права на это действие. Обновите страницу.",
  unavailable: "Не получилось сохранить. Данные остались в форме, повторите.",
};
const FIELD_NAMES = { date: "дату", time: "время", title: "название", url: "ссылку" } as const;
const IDLE: ChineseLessonFormState = { status: "idle" };

function Field({ id, label, children }: Readonly<{ id: string; label: string; children: React.ReactNode }>) {
  return <div className="grid gap-1.5"><Label htmlFor={id}>{label}</Label>{children}</div>;
}

/** Форма «следующий урок»: дата и время по Бишкеку, ссылка на урок (любой https) и необязательное название. Тот же вид правил, что в базе. */
export function ChineseLessonForm({ lesson }: Readonly<{ lesson: ChineseLessonStaff["lesson"] }>) {
  const fields = lesson ? isoToBishkekFields(lesson.startsAt) : null;
  const [saveState, save, saving] = useActionState(setChineseLessonAction, IDLE);
  const [clearState, clear, clearing] = useActionState(clearChineseLessonAction, IDLE);
  const state = clearState.status !== "idle" ? clearState : saveState;
  return (
    <div className="grid gap-4">
      <form aria-busy={saving} className="grid gap-4" onSubmit={(event) => {
        // Не `<form action>`: React 19 сбросил бы введённое после любого ответа, а при ошибке данные должны остаться в форме.
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        startTransition(() => save(form));
      }}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="chinese-date" label="Дата"><Input id="chinese-date" name="date" type="date" required defaultValue={fields?.date ?? ""} /></Field>
          <Field id="chinese-time" label="Время (Бишкек)"><Input id="chinese-time" name="time" type="time" required defaultValue={fields?.time ?? ""} /></Field>
        </div>
        <Field id="chinese-url" label="Ссылка на урок"><Input id="chinese-url" name="url" type="url" required maxLength={CHINESE_LESSON_URL_LIMIT} defaultValue={lesson?.joinUrl ?? ""} /></Field>
        <Field id="chinese-title" label="Тема, если есть"><Input id="chinese-title" name="title" maxLength={CHINESE_LESSON_TITLE_LIMIT} defaultValue={lesson?.title ?? ""} /></Field>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={saving || clearing}>{saving ? "Сохраняем…" : lesson ? "Сохранить изменения" : "Назначить урок"}</Button>
        </div>
      </form>
      {lesson ? (
        <form aria-busy={clearing} onSubmit={(event) => {
          event.preventDefault();
          if (!window.confirm("Снять урок? Студенты перестанут его видеть. Записавшиеся не переносятся на новый урок.")) return;
          startTransition(() => clear(new FormData()));
        }}>
          <Button type="submit" variant="outline" disabled={saving || clearing}>{clearing ? "Снимаем…" : "Снять урок"}</Button>
        </form>
      ) : null}
      {state.status !== "idle" ? (
        <p role={state.status === "saved" || state.status === "cleared" ? "status" : "alert"} className={`t-body-compact ${state.status === "saved" || state.status === "cleared" ? "text-fg-2" : "text-danger"}`}>
          {MESSAGES[state.status]}{state.status === "invalid" && state.field ? ` Исправьте ${FIELD_NAMES[state.field]}.` : ""}
        </p>
      ) : null}
    </div>
  );
}
