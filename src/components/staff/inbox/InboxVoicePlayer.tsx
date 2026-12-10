"use client";

import { Loader2, Pause, Play, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { InboxVoiceScrubber } from "./InboxVoiceScrubber";
import {
  formatClock,
  nextSpeed,
  readStoredSpeed,
  speedLabel,
  storeSpeed,
} from "@/lib/v3/inbox-voice-player";

// Based on chatcn audio-player via 21st.dev: состояния «загрузка / буферизация / ошибка с повтором» и полоса перемотки.
/** Скорость на вкладку; если хранилище закрыто, держим её здесь до перезагрузки. */
let chosenSpeed: number | null = null;
const currentSpeed = () => chosenSpeed ?? readStoredSpeed();
const speedListeners = new Set<() => void>();
function subscribeSpeed(listener: () => void) {
  speedListeners.add(listener);
  return () => void speedListeners.delete(listener);
}

/** Играет один: следующая запись останавливает ту, что шла до неё. */
let playing: HTMLAudioElement | null = null;

const focusCls = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/**
 * Голосовое в пузыре: пауза/пуск, перемотка (полоса принимает стрелки), время «0:12 / 0:47» и скорость 1× → 1,5× → 2×.
 * Построено на родном `<audio>`; длина узнаётся после первого нажатия (предзагрузки нет: каждая загрузка берёт короткую ссылку).
 */
export function InboxVoicePlayer({ src }: Readonly<{ src: string }>) {
  const audio = useRef<HTMLAudioElement>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const speed = useSyncExternalStore(subscribeSpeed, currentSpeed, () => 1);
  const [failed, setFailed] = useState(false);
  const [buffering, setBuffering] = useState(false);

  useEffect(() => {
    if (audio.current) audio.current.playbackRate = speed;
  }, [speed]);

  function toggle() {
    const el = audio.current;
    if (!el) return;
    if (!el.paused) return el.pause();
    setFailed(false);
    setBuffering(true);
    el.playbackRate = speed;
    if (failed) el.load();
    el.play().catch(() => {
      setFailed(true);
      setBuffering(false);
    });
  }

  const known = Number.isFinite(duration) && duration > 0;
  return (
    <div className="mt-1 flex min-h-11 w-60 min-w-0 max-w-full sm:w-72 items-center gap-1.5" data-testid="v3-inbox-voice-player">
      <audio
        ref={audio}
        src={src}
        preload="none"
        onPlay={(event) => {
          if (playing && playing !== event.currentTarget) playing.pause();
          playing = event.currentTarget;
          event.currentTarget.playbackRate = speed;
          setIsPlaying(true);
        }}
        onPause={() => setIsPlaying(false)}
        onWaiting={() => setBuffering(true)}
        onPlaying={() => setBuffering(false)}
        onCanPlay={() => setBuffering(false)}
        onEnded={() => setIsPlaying(false)}
        onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
        onLoadedMetadata={(event) => setDuration(event.currentTarget.duration)}
        onDurationChange={(event) => setDuration(event.currentTarget.duration)}
        onError={() => {
          setFailed(true);
          setBuffering(false);
        }}
      />
      <button type="button" onClick={toggle} aria-label={failed ? "Повторить" : isPlaying ? "Пауза" : "Слушать голосовое"} className={`-mx-1 inline-flex size-11 shrink-0 items-center justify-center rounded-full ${focusCls}`}>
        <span className="inline-flex size-9 items-center justify-center rounded-full border border-control-edge bg-surface text-fg">
          {failed ? <RotateCcw size={16} aria-hidden="true" /> : buffering && isPlaying ? <Loader2 size={16} aria-hidden="true" className="animate-spin motion-reduce:animate-none" /> : isPlaying ? <Pause size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
        </span>
      </button>
      <InboxVoiceScrubber
        value={time}
        duration={duration}
        onSeek={(next) => {
          if (audio.current) audio.current.currentTime = next;
          setTime(next);
        }}
        onToggle={toggle}
      />
      <p className="t-caption shrink-0 whitespace-nowrap text-fg-2 tabular-nums" role={failed ? "alert" : undefined}>
        {failed ? "Ошибка" : known ? `${formatClock(time)} / ${formatClock(duration)}` : formatClock(time)}
      </p>
      <button
        type="button"
        onClick={() => {
          const next = nextSpeed(speed);
          chosenSpeed = next;
          storeSpeed(next);
          speedListeners.forEach((notify) => notify());
        }}
        aria-label={`Скорость ${speedLabel(speed)}`}
        className={`-mx-1 inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-nav px-1 t-label text-fg-2 tabular-nums hover:text-fg ${focusCls}`}
      >
        {speedLabel(speed)}
      </button>
    </div>
  );
}
