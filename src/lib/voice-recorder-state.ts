// Чистая часть записи голосового в браузере (MediaRecorder): состояния, выбор формата, таймер, имя файла. Без React и DOM:
// её берёт `src/components/staff/chat-shared/VoiceRecorder.tsx` (Командный чат; позже его же возьмёт чат «WhatsApp»).

/** Не дольше пяти минут. */
export const VOICE_RECORDER_MAX_MS = 300_000;

/** Что браузер умеет писать, в порядке предпочтения: Chrome и Firefox — webm/ogg с opus, Safari — mp4. */
export const VOICE_MIME_CANDIDATES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus", "audio/ogg"] as const;

export function pickVoiceMimeType(isSupported: (type: string) => boolean): string | null {
  for (const type of VOICE_MIME_CANDIDATES) {
    try { if (isSupported(type)) return type; } catch { /* браузер не знает такой тип */ }
  }
  return null;
}

export type VoiceRefusal = "denied" | "unsupported" | "failed";
export type VoiceRecorderState =
  | Readonly<{ phase: "idle" }>
  | Readonly<{ phase: "asking" }>
  | Readonly<{ phase: "recording"; startedAt: number }>
  | Readonly<{ phase: "refused"; reason: VoiceRefusal }>;
export type VoiceRecorderEvent =
  | Readonly<{ type: "press" }>
  | Readonly<{ type: "granted"; at: number }>
  | Readonly<{ type: "refused"; reason: VoiceRefusal }>
  | Readonly<{ type: "tick"; at: number }>
  | Readonly<{ type: "finish" }>
  | Readonly<{ type: "cancel" }>
  | Readonly<{ type: "dismiss" }>;
/** Что должен сделать оболочка: начать запись, закончить и отдать файл, выбросить запись. */
export type VoiceRecorderEffect = "start" | "finish" | "discard" | null;

const IDLE: VoiceRecorderState = Object.freeze({ phase: "idle" });

/**
 * Первое нажатие просит микрофон (`start`), запись идёт до «Отправить» (`finish`), «Отменить» выбрасывает её (`discard`),
 * по истечении пяти минут запись заканчивается сама (`finish`). Отказ микрофона остаётся словом, пока его не закроют.
 */
export function reduceVoiceRecorder(state: VoiceRecorderState, event: VoiceRecorderEvent): Readonly<{ state: VoiceRecorderState; effect: VoiceRecorderEffect }> {
  switch (event.type) {
    case "press":
      return state.phase === "idle" || state.phase === "refused" ? { state: { phase: "asking" }, effect: "start" } : { state, effect: null };
    case "granted":
      return state.phase === "asking" ? { state: { phase: "recording", startedAt: event.at }, effect: null } : { state, effect: "discard" };
    case "refused":
      return { state: { phase: "refused", reason: event.reason }, effect: null };
    case "tick":
      return state.phase === "recording" && event.at - state.startedAt >= VOICE_RECORDER_MAX_MS
        ? { state: IDLE, effect: "finish" } : { state, effect: null };
    case "finish":
      return state.phase === "recording" ? { state: IDLE, effect: "finish" } : { state, effect: null };
    case "cancel":
      return state.phase === "recording" || state.phase === "asking" ? { state: IDLE, effect: "discard" } : { state, effect: null };
    case "dismiss":
      return state.phase === "refused" ? { state: IDLE, effect: null } : { state, effect: null };
  }
}

/** Сколько записано; не больше предела. */
export function voiceElapsedMs(state: VoiceRecorderState, now: number): number {
  return state.phase === "recording" ? Math.min(VOICE_RECORDER_MAX_MS, Math.max(0, now - state.startedAt)) : 0;
}

/** «0:07», «4:59». */
export function formatVoiceClock(ms: number): string {
  const total = Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 1000) : 0;
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/** Причина отказа по имени ошибки `getUserMedia`: запрет, нет микрофона или браузер без записи. */
export function classifyMicError(error: unknown): VoiceRefusal {
  const name = typeof error === "object" && error !== null && "name" in error ? String((error as { name: unknown }).name) : "";
  if (name === "NotAllowedError" || name === "SecurityError" || name === "PermissionDeniedError") return "denied";
  if (name === "NotFoundError" || name === "OverconstrainedError" || name === "DevicesNotFoundError") return "unsupported";
  return "failed";
}

export const VOICE_REFUSAL_COPY: Record<VoiceRefusal, string> = {
  denied: "Нет доступа к микрофону. Разрешите его в настройках сайта в браузере и нажмите снова.",
  unsupported: "Микрофон не найден или этот браузер не записывает звук.",
  failed: "Не удалось начать запись. Попробуйте ещё раз.",
};

/** Имя файла голосового: «Голосовое 2026-12-11 14-05.webm»; расширение по типу записи. */
export function voiceFileName(mimeType: string, at: Date): string {
  const base = mimeType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  const extension = base === "audio/mp4" ? "m4a" : base === "audio/ogg" ? "ogg" : "webm";
  const pad = (value: number) => String(value).padStart(2, "0");
  return `Голосовое ${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}-${pad(at.getMinutes())}.${extension}`;
}
