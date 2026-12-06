import { EvoLogo } from "@/components/platform/brand/EvoLogo";
import { TimelineVideoPlayer } from "@/components/videos/TimelineVideoPlayer";
import type { TimelineVideoContext } from "@/lib/timeline-video-context";
import type { TimelineVideoLang, TimelineVideoPlayback } from "@/lib/timeline-video-player";

/** `backToPath: null` - ссылки «К моему пути» нет (пришли не из веб-кабинета). */
export type TimelineVideoViewStrings = Readonly<{ backToPath: string | null; play: string; stepOf: string }>;

/**
 * Публичная страница обучающего ролика пути (`/videos/<key>`), вид «карточка шага» (выбор владельца 03.12.2026): номер
 * шага красным кружком, шаг и страна, название, плеер, текст пункта и его ссылки - посмотрел и сразу сделал. Ничего не
 * грузит: всё приходит готовым. Всегда светлая (`data-theme="light"`): чёрные буквы логотипа и бренд без тёмной темы.
 * Нет места в пути - карточка без шага; нет ролика - заголовок и короткая подсказка.
 */
export function TimelineVideoView({
  lang,
  title,
  hint,
  credit,
  playback,
  context,
  strings,
}: Readonly<{
  lang: TimelineVideoLang;
  title: string;
  /** Подсказка спокойного состояния; у ролика её нет. */
  hint: string | null;
  /** Строка автора («Видео: …») уже собрана; `null` - строки нет. */
  credit: string | null;
  playback: TimelineVideoPlayback | null;
  context: TimelineVideoContext | null;
  /** `stepOf` уже с подставленными номерами. */
  strings: TimelineVideoViewStrings;
}>) {
  const titleId = "timeline-video-title";
  return (
    <main lang={lang} data-theme="light" className="flex min-h-dvh flex-col bg-bg px-4 py-5 sm:px-6 sm:py-8">
      <div className="mx-auto flex w-full max-w-[760px] flex-col gap-4">
        <header className="flex items-center justify-between gap-4">
          <EvoLogo width={96} />
          {strings.backToPath ? (
            <a href="/portal" className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-fg underline underline-offset-4">
              <span aria-hidden="true">←</span>
              {strings.backToPath}
            </a>
          ) : null}
        </header>
        <section aria-labelledby={titleId} className="rounded-card border border-border bg-surface p-4 sm:p-6">
          {context ? (
            <div className="mb-4 flex items-center gap-3">
              <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-full bg-accent text-sm font-semibold text-on-accent">
                {context.step}
              </span>
              <p className="min-w-0 text-sm font-medium text-fg-2">
                <span className="sr-only">{strings.stepOf}. </span>
                {context.stepTitle} · {context.country}
              </p>
            </div>
          ) : null}
          <h1 id={titleId} className="text-xl font-semibold leading-tight tracking-[-0.01em] text-fg sm:text-2xl">
            {title}
          </h1>
          {hint ? <p className="mt-2 text-sm leading-6 text-fg-2">{hint}</p> : null}
          {playback?.kind === "video" ? <TimelineVideoPlayer src={playback.src} titleId={titleId} playLabel={strings.play} /> : null}
          {playback?.kind === "youtube" ? (
            <iframe
              allow="encrypted-media; fullscreen; picture-in-picture"
              allowFullScreen
              className="mt-4 aspect-video w-full rounded-ctl border border-border bg-surface-2"
              referrerPolicy="strict-origin-when-cross-origin"
              src={playback.src}
              title={title}
            />
          ) : null}
          {credit ? <p className="mt-2 text-sm leading-6 text-fg-2 [overflow-wrap:anywhere]">{credit}</p> : null}
          {context ? <p className="mt-4 text-[15px] leading-6 text-fg">{context.item}</p> : null}
          {context && context.links.length > 0 ? (
            <ul className="mt-3 flex flex-wrap gap-2">
              {context.links.map((link) => (
                <li key={link.id}>
                  <a
                    href={link.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-11 items-center gap-2 rounded-ctl border border-control-edge bg-surface px-4 py-2 text-sm font-medium text-fg"
                  >
                    {link.label}
                    <span aria-hidden="true">↗</span>
                  </a>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      </div>
    </main>
  );
}
