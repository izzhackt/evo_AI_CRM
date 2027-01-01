import Link from "next/link";

import type { Locale } from "@/lib/i18n-data";
import { cscaMomentDayLabel, type CscaSubject } from "@/lib/portal/csca";
import { cscaTargetHref, type CscaModuleStage, type CscaPath, type CscaTestStage } from "@/lib/portal/csca-path";
import { formatPortalString, type PortalStrings } from "@/lib/portal/i18n";

import { CheckMark } from "../CheckMark";
import { StateChip, TopicStrip } from "./StateChip";

type Strings = PortalStrings<"csca">;


function Chevron({ size = 18 }: { size?: number }) {
  return (
    <svg className="cs-mod-chevron" width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="m4 6 4 4 4-4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Диагностика и пробный тест: название, объём, прошлый результат и кнопка. Если тест и есть главный шаг, кнопка наверху. */
function TestStage({ stage, primary, subject, locale, strings }: {
  stage: CscaTestStage; primary: boolean; subject: CscaSubject; locale: Locale; strings: Strings;
}) {
  const href = cscaTargetHref({ kind: "test", formId: stage.formId }, subject);
  return (
    <div className="cs-stage-card cs-stage-test">
      <div className="cs-stage-text">
        <h3 className="cs-mod-title">{stage.title}</h3>
        <p className="cs-stage-meta">{stage.meta}</p>
        {stage.status === "current" ? <span className="cs-here">{strings["path.here"]}</span> : null}
        {stage.last ? (
          <Link className="cs-inline-link" href={`${href}?attempt=${stage.last.attemptId}`}>
            {formatPortalString(strings.testLast, {
              date: cscaMomentDayLabel(stage.last.completedAt, locale),
              correct: String(stage.last.correct),
              total: String(stage.last.total),
            })}
          </Link>
        ) : null}
      </div>
      {primary ? null : <Link className="pt-btn-ghost" href={href}>{stage.action}</Link>}
    </div>
  );
}

/** Модуль свёрнут в строку (номер, название, сколько пройдено); открыт тот, где ученик сейчас. */
function ModuleStage({ stage, currentLessonId, subject, strings }: {
  stage: CscaModuleStage; currentLessonId: string | null; subject: CscaSubject; strings: Strings;
}) {
  return (
    <details className="cs-mod" open={stage.status === "current"}>
      <summary className="cs-mod-head">
        <span className="cs-mod-n">{stage.label}</span>
        <h3 className="cs-mod-title">{stage.title}</h3>
        <span className="cs-mod-done">{stage.progress}</span>
        <TopicStrip states={[...stage.states]} />
        {stage.status === "current" ? <span className="cs-here">{strings["path.here"]}</span> : null}
        <Chevron />
      </summary>
      {stage.topics.length > 0 ? (
        <ul className="cs-trows">
          {stage.topics.map((topic) => (
            <li key={topic.topicKey} className="cs-trow">
              <div className="cs-trow-main">
                <h4 className="cs-trow-title">{topic.title}</h4>
                <StateChip state={topic.state} strings={strings} />
              </div>
              <div className="cs-trow-actions">
                {topic.lessons.map((lesson) => (
                  <Link
                    key={lesson.lessonId}
                    className="cs-tbtn"
                    data-done={lesson.done ? "" : undefined}
                    data-current={lesson.lessonId === currentLessonId ? "" : undefined}
                    aria-current={lesson.lessonId === currentLessonId ? "true" : undefined}
                    href={cscaTargetHref({ kind: "lesson", lessonId: lesson.lessonId }, subject)}
                  >
                    <span className="cs-tbtn-kind">{lesson.kindLabel}</span>
                    <span className="cs-tbtn-meta">{lesson.meta}</span>
                  </Link>
                ))}
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {stage.quiet.length > 0 ? (
        <details className="cs-quiet-topics">
          <summary>
            <span>{formatPortalString(strings.quietTopics, { count: String(stage.quiet.length) })}</span>
            <Chevron size={16} />
          </summary>
          <ul className="cs-quiet-list">
            {stage.quiet.map((topic) => (
              <li key={topic.topicKey}>
                <span className="cs-topic-title">{topic.title}</span>
                {topic.state !== "not_started" ? <StateChip state={topic.state} strings={strings} /> : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </details>
  );
}

/**
 * Путь к экзамену: диагностика, модули программы, пробный тест. Отметка слева говорит, что пройдено (галочка), где ученик
 * сейчас (красная точка и «Вы здесь») и что впереди (пустой круг).
 */
export function PathView({ path, subject, locale, strings }: {
  path: CscaPath; subject: CscaSubject; locale: Locale; strings: Strings;
}) {
  return (
    <section className="cs-path" aria-labelledby="cs-path-title">
      <div className="cs-path-head">
        <h2 id="cs-path-title" className="cs-section-title">{strings["path.heading"]}</h2>
        <Link className="cs-inline-link" href={`/portal/csca/${subject}/progress`}>{strings["path.map"]}</Link>
      </div>
      <p className="cs-path-progress">
        {formatPortalString(strings["path.topicsDone"], { done: String(path.topicsDone), total: String(path.topicsTotal) })}
      </p>
      <span className="cs-meter" aria-hidden="true">
        <span style={{ transform: `scaleX(${path.topicsTotal > 0 ? path.topicsDone / path.topicsTotal : 0})` }} />
      </span>
      <ol className="cs-stages">
        {path.stages.map((stage) => (
          <li
            key={stage.kind === "test" ? stage.formId : `module-${stage.section}`}
            className="cs-stage"
            data-status={stage.status}
            aria-current={stage.status === "current" ? "step" : undefined}
          >
            <span className="cs-stage-mark">
              {stage.status === "done" ? <><CheckMark /><span className="pt-sr-only">{strings["path.stageDone"]}</span></> : null}
            </span>
            {stage.kind === "test"
              ? <TestStage stage={stage} primary={stage.formId === path.currentTestId} subject={subject} locale={locale} strings={strings} />
              : <ModuleStage stage={stage} currentLessonId={path.currentLessonId} subject={subject} strings={strings} />}
          </li>
        ))}
      </ol>
    </section>
  );
}
