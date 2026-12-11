// Чистая часть плеера голосовых в чате «WhatsApp»: время, скорость, запоминание скорости на вкладку. Без React и без DOM.

export const VOICE_SPEEDS = Object.freeze([1, 1.5, 2] as const);
export const VOICE_SPEED_KEY = "evo-inbox-voice-speed";

/** «0:12», «12:05», «1:02:03». Нет длины или минус — «0:00». */
export function formatClock(seconds: number): string {
  const total = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const s = String(total % 60).padStart(2, "0");
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${s}` : `${minutes}:${s}`;
}

/** 1× → 1,5× → 2× → 1×. Неизвестная скорость начинает круг заново. */
export function nextSpeed(current: number): number {
  const index = VOICE_SPEEDS.indexOf(current as (typeof VOICE_SPEEDS)[number]);
  return VOICE_SPEEDS[(index + 1) % VOICE_SPEEDS.length];
}

/** «1×», «1,5×», «2×» — как читает человек и скринридер. */
export function speedLabel(speed: number): string {
  return `${String(speed).replace(".", ",")}×`;
}

/** Из хранилища берём только известные скорости. */
export function parseSpeed(raw: string | null): number {
  const value = Number(raw);
  return VOICE_SPEEDS.find((speed) => speed === value) ?? 1;
}

type SpeedStorage = Pick<Storage, "getItem" | "setItem">;

function session(): SpeedStorage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

export function readStoredSpeed(storage: SpeedStorage | null = session()): number {
  try {
    return parseSpeed(storage?.getItem(VOICE_SPEED_KEY) ?? null);
  } catch {
    return 1;
  }
}

export function storeSpeed(speed: number, storage: SpeedStorage | null = session()): void {
  try {
    storage?.setItem(VOICE_SPEED_KEY, String(speed));
  } catch {
    /* Хранилище закрыто (приватный режим): скорость живёт до перезагрузки. */
  }
}
