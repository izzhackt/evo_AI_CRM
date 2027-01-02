import Link from "next/link";

import type { PortalStrings } from "@/lib/portal/i18n";
import type { CscaSubject } from "@/lib/portal/csca";
import { cscaTargetHref, type CscaContinueView } from "@/lib/portal/csca-path";

type Strings = PortalStrings<"csca">;

/**
 * Единственный главный шаг раздела: что делать сейчас и одна большая кнопка («Начать» или «Продолжить»). Пока диагностика не
 * пройдена, рядом тихая ссылка на первый урок. «Урок дня» входит в сам заголовок (без ярлыка над ним, critique F5).
 */
export function ContinueCard({ view, subject, strings }: { view: CscaContinueView; subject: CscaSubject; strings: Strings }) {
  return (
    <section id="cs-next" className="cs-next" aria-labelledby="cs-next-title">
      <h2 id="cs-next-title" className="cs-next-title">
        {view.lead ? <span className="cs-next-lead">{view.lead}: </span> : null}
        {view.title}
      </h2>
      {view.meta.length > 0 ? (
        <p className="cs-next-meta">
          {view.meta.map((entry) => <span key={entry} className="cs-chip">{entry}</span>)}
        </p>
      ) : null}
      {view.note ? <p className="cs-next-why">{view.note}</p> : null}
      {view.action && view.target ? (
        <Link className="pt-btn cs-next-action" href={cscaTargetHref(view.target, subject)}>{view.action}</Link>
      ) : null}
      {view.skip ? (
        <Link className="cs-inline-link" href={cscaTargetHref({ kind: "lesson", lessonId: view.skip.lessonId }, subject)}>{view.skip.label}</Link>
      ) : null}
      {view.target === null ? <Link className="cs-inline-link" href={cscaTargetHref({ kind: "review" }, subject)}>{strings.openReview}</Link> : null}
    </section>
  );
}
