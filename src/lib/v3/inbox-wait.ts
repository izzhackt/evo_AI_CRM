/**
 * Срок ожидания ответа клиенту (решение владельца 11.12.2026): нейтральный до 15 минут, жёлтый с 15-й, красный с 30-й,
 * «Круглые сутки» - без рабочих часов. Чистые функции: строка и цвет считаются из времени первого неотвеченного
 * сообщения (`waitingSince`) и «сейчас», поэтому бейдж обновляется в браузере без запроса к серверу.
 */
export type InboxWaitTone = "neutral" | "warn" | "danger";

export const WAIT_WARN_MINUTES = 15;
export const WAIT_DANGER_MINUTES = 30;

/** Целые минуты ожидания; сбой часов (будущее время) - 0, неразборчивое время - null. */
export function waitingMinutes(sinceIso: string, nowMs: number): number | null {
  const since = Date.parse(sinceIso);
  if (!Number.isFinite(since) || !Number.isFinite(nowMs)) return null;
  return Math.max(0, Math.floor((nowMs - since) / 60_000));
}

export function waitTone(minutes: number): InboxWaitTone {
  if (minutes >= WAIT_DANGER_MINUTES) return "danger";
  if (minutes >= WAIT_WARN_MINUTES) return "warn";
  return "neutral";
}

/** «14 мин», «2 ч», «3 д»; меньше минуты - «1 мин», как в прежней подписи. */
export function formatWaitShort(minutes: number): string {
  if (minutes < 60) return `${Math.max(minutes, 1)} мин`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} ч`;
  return `${Math.floor(hours / 24)} д`;
}

function plural(count: number, one: string, few: string, many: string): string {
  const tail = count % 100;
  if (tail >= 11 && tail <= 14) return many;
  const last = count % 10;
  if (last === 1) return one;
  return last >= 2 && last <= 4 ? few : many;
}

/** Для читалки: «ждёт ответа 40 минут» - цвет сам по себе ничего не сообщает. */
export function waitSpoken(minutes: number): string {
  if (minutes < 60) {
    const count = Math.max(minutes, 1);
    return `ждёт ответа ${count} ${plural(count, "минуту", "минуты", "минут")}`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `ждёт ответа ${hours} ${plural(hours, "час", "часа", "часов")}`;
  const days = Math.floor(hours / 24);
  return `ждёт ответа ${days} ${plural(days, "день", "дня", "дней")}`;
}
