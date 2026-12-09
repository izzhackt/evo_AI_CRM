"use client";

import { useState, useTransition } from "react";

import type { Locale } from "@/lib/i18n";
import {
  chineseLessonLinkText,
  chineseLessonState,
  chineseLessonWhen,
  type ChineseLessonActionResult,
  type ChineseLessonCard,
} from "@/lib/portal/chinese-lesson";
import {
  cancelChineseLessonSignUpAction,
  signUpForChineseLessonAction,
} from "@/lib/portal/chinese-lesson-actions";
import { getPortalStrings } from "@/lib/portal/i18n";

type Notice = "unavailable" | "changed" | null;

/** Карточка следующего урока: «Записаться», затем «Вы записаны», ссылка, «Скопировать», «Отменить запись». Тексты и правила живут в `src/lib/portal`. */
/** Адрес с местами переноса после «/» и «.»: на узкой карточке он рвётся по ним, а не посреди слова. */
function breakableUrl(text: string) {
  return text.split(/(?<=[/.])/u).flatMap((part, index) => (index ? [<wbr key={`b${index}`} />, part] : [part]));
}

export function ChineseLessonCardView({ initial, locale }: Readonly<{ initial: ChineseLessonCard; locale: Locale }>) {
  const strings = getPortalStrings("chinese", locale);
  const [card, setCard] = useState(initial);
  const [notice, setNotice] = useState<Notice>(null);
  const [copied, setCopied] = useState<"done" | "failed" | null>(null);
  const [pending, start] = useTransition();
  const state = chineseLessonState(card);
  const lesson = card.lesson;

  if (state === "empty" || lesson === null) {
    return (
      <div className="pt-empty" data-testid="chinese-lesson-empty">
        <p className="pt-empty-title">{strings.emptyTitle}</p>
        <p className="pt-empty-body">{strings.emptyBody}</p>
      </div>
    );
  }

  const apply = (result: ChineseLessonActionResult) => {
    setCopied(null);
    if (result.ok) { setCard(result.card); setNotice(null); return; }
    if (result.reason === "changed" && result.card) { setCard(result.card); setNotice("changed"); return; }
    setNotice("unavailable");
  };
  const run = (action: (id: string) => Promise<ChineseLessonActionResult>) =>
    start(async () => { apply(await action(lesson.id)); });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(lesson.joinUrl ?? "");
      setCopied("done");
    } catch {
      setCopied("failed");
    }
  };

  return (
    <article className="pt-chinese-card" aria-labelledby="chinese-lesson-title" data-testid="chinese-lesson-card">
      <p className="pt-page-kicker">{strings.nextLesson}</p>
      <h2 id="chinese-lesson-title" className="pt-section-title">{lesson.title ?? strings.lessonTitleFallback}</h2>
      <p className="pt-chinese-when pt-data">{chineseLessonWhen(lesson.startsAt, locale)}</p>
      <p className="pt-chip-row">
        <span className="pt-chip">{strings.free}</span>
        {state === "signed" ? <span className="pt-chip pt-chinese-signed">{strings.signedUp}</span> : null}
      </p>

      {state === "open" ? (
        <button type="button" className="pt-btn" disabled={pending} onClick={() => run(signUpForChineseLessonAction)}>
          {pending ? strings.signingUp : strings.signUp}
        </button>
      ) : (
        <>
          <a className="pt-btn" href={lesson.joinUrl ?? "#"} target="_blank" rel="noopener noreferrer">{strings.join}</a>
          <div className="pt-chinese-link">
            <span className="pt-chinese-link-text">
              <span className="pt-page-kicker">{strings.linkLabel}</span>
              <span className="pt-data pt-chinese-url">{breakableUrl(chineseLessonLinkText(lesson.joinUrl ?? ""))}</span>
            </span>
            <button type="button" className="pt-btn-ghost" onClick={copy}>{copied === "done" ? strings.copied : strings.copyLink}</button>
          </div>
          <button type="button" className="pt-link pt-chinese-cancel" disabled={pending} onClick={() => run(cancelChineseLessonSignUpAction)}>
            {pending ? strings.cancelling : strings.cancel}
          </button>
        </>
      )}
      <p className="pt-sr-only" role="status">{copied === "done" ? strings.copied : ""}</p>
      {copied === "failed" ? <p role="alert" className="pt-chinese-note">{strings.copyFailed}</p> : null}
      {notice === "unavailable" ? <p role="alert" className="pt-chinese-note">{strings.errorUnavailable}</p> : null}
      {notice === "changed" ? <p role="status" className="pt-chinese-note">{strings.errorChanged}</p> : null}
    </article>
  );
}
