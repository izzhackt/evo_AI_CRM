import { EvoLogo } from "@/components/platform/brand/EvoLogo";
import type { TimelineVideoLang, TimelineVideoPlayback } from "@/lib/timeline-video-player";

/**
 * Публичная страница обучающего ролика пути (`/videos/<key>`). Ничего не грузит: заголовок и адрес приходят готовыми.
 * Встроенный плеер браузера без autoplay и без своей анимации; YouTube - окно youtube-nocookie. Нет ролика - один
 * заголовок и короткая подсказка, без ошибки.
 */
export function TimelineVideoView({
  lang,
  title,
  hint,
  playback,
}: Readonly<{
  lang: TimelineVideoLang;
  title: string;
  /** Подсказка спокойного состояния; у ролика её нет. */
  hint: string | null;
  playback: TimelineVideoPlayback | null;
}>) {
  const titleId = "timeline-video-title";
  return (
    <main lang={lang} className="flex min-h-dvh flex-col bg-bg px-4 py-6 sm:px-6">
      <div className="mx-auto flex w-full max-w-[960px] flex-col gap-6">
        <div data-theme="light" className="w-fit rounded-ctl bg-surface p-3">
          <EvoLogo width={132} />
        </div>
        <section aria-labelledby={titleId} className="rounded-card border border-border bg-surface p-4 sm:p-6">
          <h1 id={titleId} className="text-xl font-semibold leading-tight tracking-[-0.01em] text-fg sm:text-2xl">
            {title}
          </h1>
          {hint ? <p className="mt-2 text-sm leading-6 text-fg-2">{hint}</p> : null}
          {playback?.kind === "video" ? (
            <video
              aria-labelledby={titleId}
              className="mt-4 aspect-video w-full rounded-ctl border border-border bg-surface-2"
              controls
              playsInline
              preload="metadata"
              src={playback.src}
            />
          ) : null}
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
        </section>
      </div>
    </main>
  );
}
