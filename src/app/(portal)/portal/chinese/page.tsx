import type { Metadata } from "next";

import { ChineseCourses } from "@/components/portal/chinese/ChineseCourses";
import { ChineseLessonCardView } from "@/components/portal/chinese/ChineseLessonCardView";
import { getLocale } from "@/lib/i18n";
import { readChineseCourses } from "@/lib/portal/chinese-course-source";
import { chineseRecordingDate } from "@/lib/portal/chinese-lesson";
import { requireChineseLessonPortalActor } from "@/lib/portal/chinese-lesson-access";
import { readChineseLessonCard } from "@/lib/portal/chinese-lesson-source";
import { getPortalStrings } from "@/lib/portal/i18n";

export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  const strings = getPortalStrings("chinese", await getLocale());
  return { title: `${strings.title} — EVO Admissions` };
}

/**
 * Раздел «Китайский»: ближайший бесплатный урок (417, датированный, поэтому первым), курсы с записью (миграция курсов) и
 * «Записи уроков» (422). Нет ни урока, ни курсов — одно честное пустое состояние. Видимость раздела решает
 * `requireChineseLessonPortalActor`; ссылку на урок и запись на курс проверяет база.
 */
export default async function ChinesePage() {
  const [, locale] = await Promise.all([requireChineseLessonPortalActor(), getLocale()]);
  const strings = getPortalStrings("chinese", locale);
  const [lesson, courses] = await Promise.all([readChineseLessonCard(), readChineseCourses()]);
  const hasLesson = lesson.status === "ok" && lesson.card.lesson !== null;
  const hasCourses = courses.status === "ok" && courses.list.courses.length > 0;
  const failed = lesson.status !== "ok" || courses.status !== "ok";

  return (
    <main className="pt-page">
      <header className="pt-page-header">
        <h1 className="pt-page-title">{strings.title}</h1>
      </header>
      {failed ? <p role="alert" className="pt-alert">{strings.unavailable}</p> : null}
      {hasLesson && lesson.status === "ok" ? <ChineseLessonCardView initial={lesson.card} locale={locale} /> : null}
      {courses.status === "ok" ? <ChineseCourses initial={courses.list} locale={locale} /> : null}
      {!failed && !hasLesson && !hasCourses ? (
        <div className="pt-empty" data-testid="chinese-empty">
          <p className="pt-empty-title">{strings.emptyAllTitle}</p>
          <p className="pt-empty-body">{strings.emptyAllBody}</p>
        </div>
      ) : null}
      {lesson.status === "ok" && lesson.card.recordings.length > 0 ? (
        <section className="pt-chinese-records" aria-labelledby="chinese-records">
          <h2 id="chinese-records" className="pt-section-title">{strings.recordsHeading}</h2>
          <ul className="pt-chinese-record-list">
            {lesson.card.recordings.map((item) => (
              <li key={item.id}>
                <a className="pt-chinese-record" href={item.url} target="_blank" rel="noopener noreferrer">
                  <span className="pt-chinese-record-text">
                    <span className="pt-chinese-record-title">{item.title}</span>
                    <span className="pt-data pt-chinese-record-date">{chineseRecordingDate(item.addedAt, locale)}</span>
                  </span>
                  <span className="pt-chinese-record-arrow" aria-hidden="true">→</span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </main>
  );
}
