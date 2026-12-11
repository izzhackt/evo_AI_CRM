"use client";

import { Mic, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import {
  classifyMicError, formatVoiceClock, pickVoiceMimeType, reduceVoiceRecorder, voiceElapsedMs, voiceFileName,
  VOICE_RECORDER_MAX_MS, VOICE_REFUSAL_COPY, type VoiceRecorderEffect, type VoiceRecorderEvent, type VoiceRecorderState,
} from "@/lib/voice-recorder-state";

export type RecordedVoice = Readonly<{ file: File; durationMs: number }>;

const clock = () => Date.now();
const focusCls = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/**
 * Запись голосового микрофоном браузера (MediaRecorder), общая для чатов. Нажатие на микрофон начинает запись (доступ к
 * микрофону просится только тогда), «Отправить» заканчивает и отдаёт файл `onRecorded`, «Отменить» выбрасывает запись;
 * пять минут — предел, дальше запись заканчивается сама. Отказ микрофона называется словами под кнопкой.
 * Что делать с файлом, решает чат: компонент сам ничего не отправляет и не хранит.
 */
export function VoiceRecorder({ onRecorded, onActiveChange, disabled = false, sendLabel = "Отправить" }: Readonly<{
  onRecorded: (recorded: RecordedVoice) => void; onActiveChange?: (active: boolean) => void; disabled?: boolean; sendLabel?: string;
}>) {
  const [state, setState] = useState<VoiceRecorderState>({ phase: "idle" });
  const [now, setNow] = useState(() => clock());
  const stateRef = useRef<VoiceRecorderState>(state);
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const chunks = useRef<Blob[]>([]);
  const discarded = useRef(false);
  const startedAt = useRef(0);
  const onRecordedRef = useRef(onRecorded);
  useEffect(() => { onRecordedRef.current = onRecorded; });

  const releaseMic = () => { stream.current?.getTracks().forEach((track) => track.stop()); stream.current = null; };
  function dispatch(event: VoiceRecorderEvent) {
    const next = reduceVoiceRecorder(stateRef.current, event);
    stateRef.current = next.state;
    setState(next.state);
    if (next.effect) run(next.effect);
  }
  function run(effect: Exclude<VoiceRecorderEffect, null>) {
    if (effect === "start") void start();
    else {
      discarded.current = effect === "discard";
      if (recorder.current && recorder.current.state !== "inactive") recorder.current.stop();
      else releaseMic();
    }
  }
  async function start() {
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") throw Object.assign(new Error("no recorder"), { name: "NotFoundError" });
      const mic = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.current = mic;
      const mime = pickVoiceMimeType((type) => MediaRecorder.isTypeSupported(type));
      const next = mime ? new MediaRecorder(mic, { mimeType: mime }) : new MediaRecorder(mic);
      chunks.current = [];
      discarded.current = false;
      next.ondataavailable = (event) => { if (event.data.size > 0) chunks.current.push(event.data); };
      next.onstop = () => {
        releaseMic();
        const type = (next.mimeType || mime || "audio/webm").split(";", 1)[0] ?? "audio/webm";
        const durationMs = Math.min(VOICE_RECORDER_MAX_MS, Math.max(1, clock() - startedAt.current));
        if (!discarded.current && chunks.current.length > 0) {
          const file = new File(chunks.current, voiceFileName(type, new Date()), { type });
          onRecordedRef.current({ file, durationMs });
        }
        chunks.current = [];
        recorder.current = null;
      };
      recorder.current = next;
      startedAt.current = clock();
      next.start(1000);
      dispatch({ type: "granted", at: startedAt.current });
    } catch (error) {
      releaseMic();
      dispatch({ type: "refused", reason: classifyMicError(error) });
    }
  }

  useEffect(() => {
    if (state.phase !== "recording") return undefined;
    const timer = setInterval(() => { const at = clock(); setNow(at); dispatch({ type: "tick", at }); }, 250);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `dispatch` читает только ссылки
  }, [state.phase]);
  useEffect(() => { onActiveChange?.(state.phase === "recording" || state.phase === "asking"); }, [state.phase, onActiveChange]);
  // Уход со страницы во время записи выбрасывает её и освобождает микрофон.
  useEffect(() => () => {
    discarded.current = true;
    if (recorder.current && recorder.current.state !== "inactive") recorder.current.stop();
    releaseMic();
  }, []);

  if (state.phase === "recording" || state.phase === "asking") {
    return <div className="flex min-h-11 min-w-0 flex-1 items-center gap-2" data-testid="voice-recorder-active" role="group" aria-label="Запись голосового">
      <button type="button" onClick={() => dispatch({ type: "cancel" })} aria-label="Отменить запись"
        className={`inline-flex size-11 shrink-0 items-center justify-center rounded-full text-fg-2 hover:bg-surface-2 ${focusCls}`}><X size={20} aria-hidden="true" /></button>
      <span className="flex min-w-0 flex-1 items-center gap-2 t-body-compact text-fg">
        <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full border border-fg" />
        <span className="font-mono tabular-nums" role="timer" aria-label="Длина записи">{state.phase === "recording" ? formatVoiceClock(voiceElapsedMs(state, now)) : "0:00"}</span>
        <span className="t-caption text-fg-2">{state.phase === "asking" ? "Ждём доступ к микрофону" : "из 5:00"}</span>
      </span>
      <button type="button" disabled={state.phase !== "recording"} onClick={() => dispatch({ type: "finish" })}
        className={`inline-flex min-h-11 shrink-0 items-center rounded-ctl bg-accent px-4 t-label text-on-accent hover:bg-accent-text disabled:bg-surface-2 disabled:text-fg-3 ${focusCls}`}>{sendLabel}</button>
    </div>;
  }
  return <>
    <button type="button" disabled={disabled} onClick={() => dispatch({ type: "press" })} aria-label="Записать голосовое" title="Записать голосовое"
      className={`inline-flex size-11 shrink-0 items-center justify-center rounded-full text-fg-2 hover:bg-surface-2 disabled:text-fg-3 ${focusCls}`}><Mic size={22} aria-hidden="true" /></button>
    {state.phase === "refused" ? <p role="alert" className="basis-full t-body-compact text-danger">
      {VOICE_REFUSAL_COPY[state.reason]}{" "}
      <button type="button" className={`underline underline-offset-2 ${focusCls}`} onClick={() => dispatch({ type: "dismiss" })}>Понятно</button>
    </p> : null}
  </>;
}
