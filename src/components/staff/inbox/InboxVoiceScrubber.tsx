"use client";

import { useRef, useState, type KeyboardEvent } from "react";

import { formatClock } from "@/lib/v3/inbox-voice-player";

// Based on chatcn audio-player via 21st.dev (https://21st.dev/@aadixc0de/components/audio-player): полоса перемотки как `slider`
// с захватом указателя и клавишами; токены EVO вместо переменных chatcn. Полоса двигается только через transform, анимации нет.

const SEEK_KEYS: Readonly<Record<string, number>> = { ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5, l: 10, j: -10, PageUp: 30, PageDown: -30 };

export function InboxVoiceScrubber({
  value,
  duration,
  onSeek,
  onToggle,
}: Readonly<{ value: number; duration: number; onSeek: (seconds: number) => void; onToggle: () => void }>) {
  const ref = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const disabled = !(duration > 0);
  const ratio = disabled ? 0 : Math.min(1, Math.max(0, value / duration));
  const seek = (seconds: number) => onSeek(Math.min(duration, Math.max(0, seconds)));
  const seekAt = (clientX: number) => {
    const rect = ref.current?.getBoundingClientRect();
    if (rect && rect.width > 0) seek(((clientX - rect.left) / rect.width) * duration);
  };

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (disabled) return;
    if (event.key === " " || event.key === "k") {
      event.preventDefault();
      return onToggle();
    }
    const step = SEEK_KEYS[event.key];
    const target = step !== undefined ? value + step : event.key === "Home" ? 0 : event.key === "End" ? duration : null;
    if (target === null) return;
    event.preventDefault();
    seek(target);
  }

  return (
    <div
      ref={ref}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label="Перемотка голосового"
      aria-valuemin={0}
      aria-valuemax={Math.round(duration) || 0}
      aria-valuenow={Math.round(value)}
      aria-valuetext={`${formatClock(value)} из ${disabled ? "неизвестно" : formatClock(duration)}`}
      aria-disabled={disabled || undefined}
      data-testid="v3-inbox-voice-scrubber"
      onKeyDown={onKeyDown}
      onPointerDown={(event) => {
        if (disabled || event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        setDragging(true);
        seekAt(event.clientX);
      }}
      onPointerMove={(event) => dragging && seekAt(event.clientX)}
      onPointerUp={() => setDragging(false)}
      onPointerCancel={() => setDragging(false)}
      className={`relative flex h-11 min-w-0 flex-1 touch-none select-none items-center rounded-nav focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring ${disabled ? "cursor-default" : "cursor-pointer"}`}
    >
      <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-control-edge">
        <div style={{ transform: `scaleX(${ratio})` }} className="absolute inset-0 origin-left bg-fg" />
      </div>
      <span
        aria-hidden="true"
        style={{ left: `${ratio * 100}%` }}
        className="pointer-events-none absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-surface bg-fg"
      />
    </div>
  );
}
