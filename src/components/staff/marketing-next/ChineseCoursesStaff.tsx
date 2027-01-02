"use client";

import { startTransition, useActionState, useState } from "react";

import { EmptyState, WidgetCard } from "@/components/kit";
import { CHINESE_COURSE_LIMIT_MESSAGE, ChineseCourseForm } from "@/components/staff/marketing-next/ChineseCourseForm";
import { ChineseSignups } from "@/components/staff/marketing-next/ChineseSignups";
import { Button } from "@/components/ui/button";
import { setChineseCourseOpenAction, type ChineseCourseFormState } from "@/lib/platform-chinese-course-actions";
import { chineseCourseLevelLabel, type ChineseStaffCourse } from "@/lib/portal/chinese-course";

const IDLE: ChineseCourseFormState = { status: "idle" };

function CourseRow({ course }: Readonly<{ course: ChineseStaffCourse }>) {
  const [state, toggle, pending] = useActionState(setChineseCourseOpenAction, IDLE);
  const [panel, setPanel] = useState<"none" | "signups" | "edit">("none");
  const flip = () => {
    const form = new FormData();
    form.set("id", course.id);
    form.set("open", course.open ? "false" : "true");
    startTransition(() => toggle(form));
  };
  return (
    <li className="grid gap-3 py-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <span className="t-body-compact min-w-0 break-words">
          <span className="font-semibold">{course.title}</span>
          <span className="text-fg-3"> · {chineseCourseLevelLabel(course.level)}{course.open ? "" : " · набор закрыт"}</span>
        </span>
        <span className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" aria-expanded={panel === "signups"} onClick={() => setPanel(panel === "signups" ? "none" : "signups")}>
            Записались: {course.signups.count}
          </Button>
          <Button type="button" variant="outline" size="sm" aria-expanded={panel === "edit"} onClick={() => setPanel(panel === "edit" ? "none" : "edit")}>Изменить</Button>
          <Button type="button" variant="outline" size="sm" disabled={pending} onClick={flip}>{course.open ? "Закрыть набор" : "Открыть набор"}</Button>
        </span>
      </div>
      {state.status !== "idle" && state.status !== "saved" ? (
        <p role="alert" className="t-body-compact text-danger">{state.status === "limit" ? CHINESE_COURSE_LIMIT_MESSAGE : "Не получилось. Обновите страницу."}</p>
      ) : null}
      {panel === "signups" ? <ChineseSignups signups={course.signups} label={`Записавшиеся на курс «${course.title}»`} /> : null}
      {panel === "edit" ? <ChineseCourseForm course={course} /> : null}
    </li>
  );
}

/** «Курсы» в «Китайском»: список с записавшимися и форма нового курса. Читает страница, здесь только вёрстка. */
export function ChineseCoursesStaff({ courses }: Readonly<{ courses: readonly ChineseStaffCourse[] }>) {
  return (
    <>
      <WidgetCard title="Курсы" help="Студенты видят открытые курсы в разделе «Китайский» и записываются одним нажатием. Запись не клиента идёт в его лид; если лида нет, создаётся новый с источником «Китайский: курс»." className="@4xl:col-span-2">
        {courses.length === 0 ? <EmptyState title="Курсов пока нет" /> : (
          <ul className="divide-y divide-border" aria-label="Курсы">
            {courses.map((course) => <CourseRow key={course.id} course={course} />)}
          </ul>
        )}
      </WidgetCard>
      <WidgetCard title="Новый курс" className="@4xl:col-span-2">
        <ChineseCourseForm course={null} />
      </WidgetCard>
    </>
  );
}
