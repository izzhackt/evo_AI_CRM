/** Что сказать о файлах альбома: состояние каждого, одна строка под сеткой и общая отметка доставки. Без React. */
import { ackMark, type WhatsAppAckName } from "../../../lib/v3/whatsapp-chat.ts";
import type { AlbumFile } from "./feed-albums.ts";

/** Эхо Wazzup приходит примерно за минуту; через десять минут «отправляется» уже неправда. */
export const ALBUM_ECHO_MS = 10 * 60_000;

/**
 * ready — вложение есть; sending — уходит или ждёт копию из Wazzup; missing — ушло, а копия так и не пришла; loading —
 * файл ещё загружается в CRM; broken — не загрузился; failed — не ушёл; unknown — неизвестно, ушёл ли; undelivered —
 * WhatsApp не доставил.
 */
export type AlbumFileState = "ready" | "sending" | "missing" | "loading" | "broken" | "failed" | "unknown" | "undelivered";

export function albumFileState(file: AlbumFile, now: number): AlbumFileState {
  if (file.bubble) {
    const { state } = file.bubble;
    if (state === "unknown" || state === "lost") return "unknown";
    return state === "sending" || state === "queued" || state === "sent" ? "sending" : "failed";
  }
  if (file.message?.ack === "ERROR") return "undelivered";
  if (file.media === null) return now - Date.parse(file.at) < ALBUM_ECHO_MS ? "sending" : "missing";
  if (file.media.state === "available" && file.media.previewHref !== null) return "ready";
  return file.media.state === "processing" || file.media.retrying ? "loading" : "broken";
}

const WORDS = { photo: "Фото", video: "Видео", document: "Файл" } as const;

export function albumFileWord(file: AlbumFile): string {
  return WORDS[file.kind];
}

/** «Фото», «Видео», «Файл» — пока они одного вида, иначе «Файлы». */
function subject(files: readonly AlbumFile[]): Readonly<{ word: string; many: boolean }> {
  const kind = files[0]?.kind;
  if (!kind || files.some((file) => file.kind !== kind)) return { word: "Файлы", many: true };
  return kind === "document" && files.length > 1 ? { word: "Файлы", many: true } : { word: WORDS[kind], many: false };
}

/** Строка под сеткой: только то, чего ещё не видно. Всё дошло — строки нет. */
export function albumNote(files: readonly AlbumFile[], pack: string | null, now: number): string | null {
  const name = pack ? ` · ${pack}` : "";
  const sending = files.filter((file) => albumFileState(file, now) === "sending");
  if (sending.length > 0) {
    const { word, many } = subject(sending);
    return `${word} ${many ? "отправляются" : "отправляется"}…${name}`;
  }
  const missing = files.filter((file) => albumFileState(file, now) === "missing");
  if (missing.length === 0) return null;
  const { word, many } = subject(missing);
  return `Отправлено, но ${word.toLowerCase()} в CRM не ${many ? "появились" : word === "Файл" ? "появился" : "появилось"}${name}`;
}

const ACK_ORDER = ["pending", "sent", "delivered", "read"];

/** Общая отметка альбома — самая ранняя ступень среди сообщений; ошибки называются отдельно по файлам. */
export function albumAck(files: readonly AlbumFile[]): WhatsAppAckName | null {
  if (files.some((file) => file.bubble)) return null;
  const acks = files.flatMap((file) => {
    const ack = file.message?.ack ?? null;
    const step = ACK_ORDER.indexOf(ackMark(ack) ?? "");
    return ack !== null && step >= 0 ? [{ ack, step }] : [];
  });
  return acks.sort((left, right) => left.step - right.step)[0]?.ack ?? null;
}

/**
 * Когда перечитать чат, пока вложения ещё нет: опрос видит только новые сообщения, а не приход файла. Отсчёт один на
 * альбом — от его самого позднего сообщения, поэтому десять файлов не дают десять расписаний.
 */
const REFRESH_AFTER_MS = [15, 30, 45, 60, 90, 120, 180, 300, 600].map((seconds) => seconds * 1000);

/** Через сколько миллисекунд перечитать ради этих файлов; null — ждать больше нечего. */
export function albumRefreshDelay(files: readonly AlbumFile[], now: number): number | null {
  const messages = files.filter((file) => file.message !== null);
  const pending = messages.some((file) => file.message?.ack !== "ERROR" && file.media?.state !== "available");
  if (!pending) return null;
  const age = now - Math.max(...messages.map((file) => Date.parse(file.at)));
  const next = REFRESH_AFTER_MS.find((checkpoint) => checkpoint > age);
  return next === undefined ? null : Math.max(1_000, next - age);
}
