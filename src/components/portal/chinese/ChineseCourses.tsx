"use client";

import { useState, useTransition } from "react";

import type { Locale } from "@/lib/i18n";
import { chineseCourseLevelLabel, type ChineseCourse, type ChineseCourseActionResult, type ChineseCourseList } from "@/lib/portal/chinese-course";
import { cancelChineseCourseSignUpAction, signUpForChineseCourseAction } from "@/lib/portal/chinese-course-actions";
import { getPortalStrings } from "@/lib/portal/i18n";

type Notice = Readonly<{ courseId: string; reason: "unavailable" | "closed" }> | null;

/** Курсы с записью: «Записаться», затем «Вы записаны, с вами свяжутся». Незаполненных полей нет, расписание честно «уточняется». */
export function ChineseCourses({ initial, locale }: Readonly<{ initial: ChineseCourseList; locale: Locale }>) {
  const strings = getPortalStrings("chinese", locale);
  const [list, setList] = useState(initial);
  const [notice, setNotice] = useState<Notice>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const run = (course: ChineseCourse, action: (id: string) => Promise<ChineseCourseActionResult>) => {
    setBusyId(course.id);
    start(async () => {
      const result = await action(course.id);
      if (result.ok) { setList(result.list); setNotice(null); return; }
      if (result.reason === "closed" && result.list) setList(result.list);
      setNotice({ courseId: course.id, reason: result.reason });
    });
  };

  // Сообщение стоит на своей карточке. Курс мог пропасть из списка из-за закрытого набора: тогда оно остаётся сверху.
  const message = (reason: "unavailable" | "closed") => (
    <p role="alert" className="pt-chinese-note">{reason === "closed" ? strings.courseClosedNotice : strings.errorUnavailable}</p>
  );
  const orphan = notice !== null && !list.courses.some((course) => course.id === notice.courseId) ? notice.reason : null;
  if (list.courses.length === 0 && !notice) return null;
  return (
    <section className="pt-chinese-courses" aria-label={strings.coursesHeading}>
      {list.courses.length > 0 ? <h2 className="pt-section-title">{strings.coursesHeading}</h2> : null}
      {orphan ? message(orphan) : null}
      <ul className="pt-chinese-course-list">
        {list.courses.map((course) => {
          const busy = pending && busyId === course.id;
          return (
            <li key={course.id}>
              <article className="pt-chinese-card pt-chinese-course" aria-labelledby={`course-${course.id}`} data-testid="chinese-course">
                <p className="pt-chip-row">
                  <span className="pt-chip">{chineseCourseLevelLabel(course.level)}</span>
                  {course.seats ? <span className="pt-chip">{strings.seats} {course.seats}</span> : null}
                  {course.open ? null : <span className="pt-chip">{strings.courseClosed}</span>}
                </p>
                <h3 id={`course-${course.id}`} className="pt-card-title">{course.title}</h3>
                {course.forWhom ? <p className="pt-chinese-when">{course.forWhom}</p> : null}
                <p className="pt-chinese-when pt-data">{course.schedule ?? strings.scheduleLater}</p>
                {course.program.length > 0 ? (
                  <details className="pt-chinese-program">
                    <summary>{strings.program}: {course.program.length}</summary>
                    <ol>{course.program.map((step, index) => <li key={`${index}-${step}`}>{step}</li>)}</ol>
                  </details>
                ) : null}
                {notice?.courseId === course.id ? message(notice.reason) : null}
                {course.signedUp ? (
                  <>
                    <p className="pt-chinese-signed-note" role="status">{strings.courseSigned}</p>
                    <button type="button" className="pt-link pt-chinese-cancel" disabled={pending} onClick={() => run(course, cancelChineseCourseSignUpAction)}>
                      {busy ? strings.cancelling : strings.cancel}
                    </button>
                  </>
                ) : (
                  <button type="button" className="pt-btn" disabled={pending} onClick={() => run(course, signUpForChineseCourseAction)}>
                    {busy ? strings.signingUp : strings.signUp}
                  </button>
                )}
              </article>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
