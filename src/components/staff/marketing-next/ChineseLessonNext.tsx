"use client";

import Link from "next/link";

import { WidgetCard } from "@/components/kit";
import { ChineseCoursesStaff } from "@/components/staff/marketing-next/ChineseCoursesStaff";
import { ChineseLessonForm } from "@/components/staff/marketing-next/ChineseLessonForm";
import { ChineseLessonRecordings } from "@/components/staff/marketing-next/ChineseLessonRecordings";
import { ChineseSignups } from "@/components/staff/marketing-next/ChineseSignups";
import type { MarketingChineseBody } from "@/components/staff/marketing-next/marketing-next-types";
import { chineseLessonWhen, type ChineseLessonStaff } from "@/lib/portal/chinese-lesson";

/** Чтение не вышло: словом, что именно, и «Повторить»; отказ по праву повтором не чинится. */
function ReadFailed({ title, what, reason, retryHref }: Readonly<{ title: string; what: string; reason: string; retryHref: string }>) {
  return (
    <WidgetCard title={title} className="@4xl:col-span-2">
      <p role="alert" className="t-body-compact text-danger">
        {reason === "forbidden" ? "Нет права открыть этот раздел." : `Не удалось загрузить ${what}.`}{" "}
        {reason !== "forbidden" ? <Link href={retryHref} className="underline underline-offset-4">Повторить</Link> : null}
      </p>
    </WidgetCard>
  );
}

function Lesson({ staff }: Readonly<{ staff: ChineseLessonStaff }>) {
  const lesson = staff.lesson;
  return (
    <>
      <WidgetCard title="Следующий урок" help="Студенты Портала видят урок, пока он идёт и три часа после начала. Ссылку получает только записавшийся.">
        {lesson ? <p className="t-body-compact mb-4">{chineseLessonWhen(lesson.startsAt, "ru")}{lesson.past ? " · урок уже идёт или прошёл" : ""}</p> : null}
        <ChineseLessonForm key={lesson ? `${lesson.id}:${lesson.startsAt}:${lesson.joinUrl}:${lesson.title ?? ""}` : "none"} lesson={lesson} />
      </WidgetCard>
      <WidgetCard title={`Записались: ${staff.signups.count}`}>
        <ChineseSignups signups={staff.signups} label="Записавшиеся на урок" />
      </WidgetCard>
      <WidgetCard title="Записи уроков" className="@4xl:col-span-2">
        <ChineseLessonRecordings recordings={staff.recordings} />
      </WidgetCard>
    </>
  );
}

/** Вкладка «Китайский»: курсы с записавшимися, следующий урок (задать, поправить, снять) и записи. Читает страница; здесь только вёрстка набора. */
export function ChineseLessonNext({ body }: Readonly<{ body: MarketingChineseBody }>) {
  return (
    <div className="grid gap-4 @4xl:grid-cols-2" data-testid="marketing-chinese">
      {body.courses.ok ? <ChineseCoursesStaff courses={body.courses.courses} />
        : <ReadFailed title="Курсы" what="курсы" reason={body.courses.reason} retryHref={body.retryHref} />}
      {body.read.ok ? <Lesson staff={body.read.staff} />
        : <ReadFailed title="Урок" what="урок" reason={body.read.reason} retryHref={body.retryHref} />}
    </div>
  );
}
