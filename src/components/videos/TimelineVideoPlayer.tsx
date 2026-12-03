"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";

const subscribeNothing = () => () => {};

/**
 * Плеер ролика пути: встроенный `<video>` браузера без autoplay. До первого запуска поверх кадра - круглая красная кнопка
 * «Смотреть видео» (вид «карточка шага», 03.12.2026); после запуска её нет, дальше только родные кнопки плеера.
 * `#t=0.1` к адресу файла - браузер показывает первый кадр вместо пустого прямоугольника (preload="metadata").
 * Кнопка появляется только после гидратации (до неё работает родной плеер) и не появляется, если ролик уже идёт или
 * файл не открылся: тогда виден родной значок ошибки плеера. Нажатие переводит фокус на плеер. Своей анимации нет.
 */
export function TimelineVideoPlayer({ src, titleId, playLabel }: Readonly<{ src: string; titleId: string; playLabel: string }>) {
  const video = useRef<HTMLVideoElement>(null);
  // На сервере и до гидратации - `false`: кнопки нет, работает родной плеер.
  const ready = useSyncExternalStore(subscribeNothing, () => true, () => false);
  const [started, setStarted] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    // Запущен или сломался до гидратации: `play`/`error` пришли раньше React - повторяем их для своих обработчиков.
    const el = video.current;
    if (el?.error) el.dispatchEvent(new Event("error"));
    else if (el && !el.paused) el.dispatchEvent(new Event("play"));
  }, []);
  return (
    <div className="relative mt-4 aspect-video w-full overflow-hidden rounded-ctl border border-border bg-surface-2">
      <video
        ref={video}
        aria-labelledby={titleId}
        className="block h-full w-full"
        controls
        playsInline
        preload="metadata"
        src={src.includes("#") ? src : `${src}#t=0.1`}
        onPlay={() => setStarted(true)}
        onError={() => setFailed(true)}
      />
      {!ready || started || failed ? null : (
        <button
          type="button"
          aria-label={playLabel}
          className="absolute left-1/2 top-1/2 grid size-[72px] -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-accent text-on-accent shadow-evo-lg"
          onClick={() => {
            const el = video.current;
            el?.focus();
            setStarted(true);
            void el?.play().catch(() => (el?.error ? setFailed(true) : setStarted(false)));
          }}
        >
          <svg aria-hidden="true" width="26" height="26" viewBox="0 0 24 24" fill="currentColor">
            <path d="M8 5.14v13.72a1 1 0 0 0 1.5.86l11-6.86a1 1 0 0 0 0-1.72l-11-6.86A1 1 0 0 0 8 5.14z" />
          </svg>
        </button>
      )}
    </div>
  );
}
