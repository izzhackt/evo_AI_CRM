"use client";

import { startTransition, useActionState, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { saveChineseCourseAction, type ChineseCourseFormState } from "@/lib/platform-chinese-course-actions";
import {
  CHINESE_COURSE_FOR_WHOM_LIMIT, CHINESE_COURSE_LEVELS, CHINESE_COURSE_SCHEDULE_LIMIT, CHINESE_COURSE_SEATS_LIMIT,
  CHINESE_COURSE_TITLE_LIMIT, CHINESE_PROGRAM_TEMPLATES, chineseCourseLevelLabel, type ChineseCourseLevel, type ChineseStaffCourse,
} from "@/lib/portal/chinese-course";

const IDLE: ChineseCourseFormState = { status: "idle" };
export const CHINESE_COURSE_LIMIT_MESSAGE = "Открытых курсов уже 20. Закройте набор на один из них.";
const MESSAGES: Record<ChineseCourseFormState["status"], string> = {
  idle: "",
  saved: "Курс сохранён.",
  invalid: "Проверьте поля формы.",
  forbidden: "Нет права на это действие. Обновите страницу.",
  limit: CHINESE_COURSE_LIMIT_MESSAGE,
  missing: "Курс не найден. Обновите страницу.",
  unavailable: "Не получилось сохранить. Данные остались в форме, повторите.",
};
const FIELD_NAMES = { title: "название", level: "уровень", forWhom: "«для кого»", schedule: "«когда»", seats: "число мест", program: "программу" } as const;

function Field({ id, label, children }: Readonly<{ id: string; label: string; children: React.ReactNode }>) {
  return <div className="grid gap-1.5"><Label htmlFor={id}>{label}</Label>{children}</div>;
}

/** Курс: название и уровень обязательны; остальное — если известно (пустое студенту не показывается). Программа — по шагу в строке. */
export function ChineseCourseForm({ course }: Readonly<{ course: ChineseStaffCourse | null }>) {
  const [level, setLevel] = useState<ChineseCourseLevel>(course?.level ?? "hsk1");
  const formRef = useRef<HTMLFormElement>(null);
  const program = useRef<HTMLTextAreaElement>(null);
  const [state, save, saving] = useActionState(async (previous: ChineseCourseFormState, form: FormData) => {
    const next = await saveChineseCourseAction(previous, form);
    // Новый курс сохранён: форма пустеет, а «Курс сохранён.» остаётся на месте.
    if (next.status === "saved" && !course) { formRef.current?.reset(); setLevel("hsk1"); }
    return next;
  }, IDLE);
  const uid = course?.id ?? "new";
  const template = CHINESE_PROGRAM_TEMPLATES[level];
  return (
    <form ref={formRef} aria-busy={saving} className="grid gap-3" onSubmit={(event) => {
      // Не `<form action>`: React 19 сбросил бы введённое после любого ответа.
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      startTransition(() => save(form));
    }}>
      <input type="hidden" name="id" value={course?.id ?? ""} />
      <div className="grid gap-3 @2xl:grid-cols-[2fr_1fr_1fr]">
        <Field id={`course-title-${uid}`} label="Название"><Input id={`course-title-${uid}`} name="title" required maxLength={CHINESE_COURSE_TITLE_LIMIT} defaultValue={course?.title ?? ""} /></Field>
        <Field id={`course-level-${uid}`} label="Уровень">
          <select id={`course-level-${uid}`} name="level" value={level} onChange={(event) => setLevel(event.target.value as ChineseCourseLevel)} className="h-9 rounded-md border border-input bg-background px-3 text-sm">
            {CHINESE_COURSE_LEVELS.map((item) => <option key={item} value={item}>{chineseCourseLevelLabel(item)}</option>)}
          </select>
        </Field>
        <Field id={`course-seats-${uid}`} label="Мест в группе"><Input id={`course-seats-${uid}`} name="seats" type="number" min={1} max={CHINESE_COURSE_SEATS_LIMIT} defaultValue={course?.seats ?? ""} /></Field>
      </div>
      <Field id={`course-for-${uid}`} label="Для кого"><Input id={`course-for-${uid}`} name="forWhom" maxLength={CHINESE_COURSE_FOR_WHOM_LIMIT} defaultValue={course?.forWhom ?? ""} /></Field>
      <Field id={`course-when-${uid}`} label="Когда"><Input id={`course-when-${uid}`} name="schedule" maxLength={CHINESE_COURSE_SCHEDULE_LIMIT} defaultValue={course?.schedule ?? ""} /></Field>
      <Field id={`course-program-${uid}`} label="Программа по шагам (каждый шаг с новой строки)">
        <Textarea ref={program} id={`course-program-${uid}`} name="program" rows={6} defaultValue={course?.program.join("\n") ?? ""} />
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={saving}>{saving ? "Сохраняем…" : course ? "Сохранить" : "Добавить курс"}</Button>
        {template ? (
          <Button type="button" variant="outline" onClick={() => { if (program.current && !program.current.value.trim()) program.current.value = template.join("\n"); }}>
            Заполнить по уровню
          </Button>
        ) : null}
      </div>
      {state.status !== "idle" ? (
        <p role={state.status === "saved" ? "status" : "alert"} className={`t-body-compact ${state.status === "saved" ? "text-fg-2" : "text-danger"}`}>
          {MESSAGES[state.status]}{state.status === "invalid" && state.field ? ` Исправьте ${FIELD_NAMES[state.field]}.` : ""}
        </p>
      ) : null}
    </form>
  );
}
