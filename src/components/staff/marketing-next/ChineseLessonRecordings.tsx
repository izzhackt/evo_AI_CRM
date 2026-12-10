"use client";

import { startTransition, useActionState, useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  CHINESE_RECORDING_TITLE_LIMIT,
  CHINESE_RECORDING_URL_LIMIT,
  type ChineseLessonRecording,
} from "@/lib/portal/chinese-lesson";
import {
  addChineseRecordingAction,
  removeChineseRecordingAction,
  type ChineseRecordingFormState,
} from "@/lib/platform-chinese-lesson-actions";

const ADDED_ON = new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Bishkek", day: "2-digit", month: "2-digit", year: "numeric" });
const IDLE: ChineseRecordingFormState = { status: "idle" };
const MESSAGES: Record<ChineseRecordingFormState["status"], string> = {
  idle: "",
  added: "Запись добавлена.",
  removed: "Запись убрана.",
  invalid: "Проверьте тему и ссылку.",
  forbidden: "Нет права на это действие. Обновите страницу.",
  unavailable: "Не получилось. Повторите.",
};
const FIELD_NAMES = { title: "тему", url: "ссылку" } as const;

/** «Записи уроков» в «Китайском»: администратор вставляет тему и ссылку на запись прошедшего урока; студенты видят список в Портале. */
export function ChineseLessonRecordings({ recordings }: Readonly<{ recordings: readonly ChineseLessonRecording[] }>) {
  const formRef = useRef<HTMLFormElement>(null);
  const [addState, add, adding] = useActionState(addChineseRecordingAction, IDLE);
  const [removeState, remove, removing] = useActionState(removeChineseRecordingAction, IDLE);
  const [shown, setShown] = useState<"add" | "remove">("add");
  useEffect(() => { if (addState.status === "added") formRef.current?.reset(); }, [addState]);
  const state = shown === "remove" ? removeState : addState;
  const ok = state.status === "added" || state.status === "removed";
  return (
    <div className="grid gap-4">
      <form ref={formRef} aria-busy={adding} className="grid gap-3 @2xl:grid-cols-[1fr_1.4fr_auto] @2xl:items-end" onSubmit={(event) => {
        // Не `<form action>`: при ошибке введённое должно остаться в форме.
        event.preventDefault();
        setShown("add");
        const form = new FormData(event.currentTarget);
        startTransition(() => add(form));
      }}>
        <div className="grid gap-1.5"><Label htmlFor="chinese-rec-title">Тема</Label>
          <Input id="chinese-rec-title" name="title" required maxLength={CHINESE_RECORDING_TITLE_LIMIT} /></div>
        <div className="grid gap-1.5"><Label htmlFor="chinese-rec-url">Ссылка на запись</Label>
          <Input id="chinese-rec-url" name="url" type="url" required maxLength={CHINESE_RECORDING_URL_LIMIT} /></div>
        <Button type="submit" disabled={adding}>{adding ? "Добавляем…" : "Добавить"}</Button>
      </form>
      {state.status !== "idle" ? (
        <p role={ok ? "status" : "alert"} className={`t-body-compact ${ok ? "text-fg-2" : "text-danger"}`}>
          {MESSAGES[state.status]}{state.status === "invalid" && state.field ? ` Исправьте ${FIELD_NAMES[state.field]}.` : ""}
        </p>
      ) : null}
      {recordings.length === 0 ? <p className="t-body-compact text-fg-3">Записей пока нет</p> : (
        <ul className="grid gap-2" aria-label="Записи уроков">
          {recordings.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
              <span className="t-body-compact min-w-0 break-words">{item.title}</span>
              <span className="flex items-center gap-4">
                <span className="t-meta text-fg-3 tabular-nums">{ADDED_ON.format(new Date(item.addedAt))}</span>
                <a href={item.url} target="_blank" rel="noopener noreferrer" className="t-body-compact underline underline-offset-4">Открыть</a>
                <Button type="button" variant="outline" size="sm" disabled={removing} onClick={() => {
                  const form = new FormData();
                  form.set("id", item.id);
                  setShown("remove");
                  startTransition(() => remove(form));
                }}>Убрать</Button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
