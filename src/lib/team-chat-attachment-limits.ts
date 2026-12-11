import { UPLOAD_DOCUMENT_MIME_TYPES, UPLOAD_MAX_BYTES } from "./portal/upload-limits.ts";

/**
 * Единственный источник правил вложений «Командного чата» (миграция 435): предел размера, допустимые типы, вид
 * вложения, голосовые. Чистый модуль без `server-only` и DOM: его берут форма отправки, маршруты загрузки и тесты.
 * Те же числа и список живут в SQL (миграция 435), в `supabase/config.toml` (корзина `platform-team-chat-files`);
 * их сверяет `tests/team-chat-attachment-limits.test.mjs`. Менять — здесь, в новой миграции и в config.toml разом.
 */

/** Предел одного вложения — общий предел загрузки продукта (25 МиБ). */
export const TEAM_CHAT_ATTACHMENT_MAX_BYTES = UPLOAD_MAX_BYTES;
/** Вложений в одном сообщении. */
export const TEAM_CHAT_ATTACHMENTS_PER_MESSAGE = 5;
/** Голосовое — не дольше пяти минут. */
export const TEAM_CHAT_VOICE_MAX_MS = 300_000;
/** Длина имени файла, которую хранит база. */
export const TEAM_CHAT_ATTACHMENT_NAME_LIMIT = 200;
export const TEAM_CHAT_ATTACHMENT_BUCKET = "platform-team-chat-files";

export const TEAM_CHAT_VOICE_MIME_TYPES = ["audio/webm", "audio/mp4", "audio/ogg", "audio/mpeg", "audio/wav"] as const;
export const TEAM_CHAT_IMAGE_MIME_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;
/** Порядок важен для сверки с SQL и config.toml. */
export const TEAM_CHAT_ATTACHMENT_MIME_TYPES = [
  ...UPLOAD_DOCUMENT_MIME_TYPES,
  "image/webp",
  "image/gif",
  "text/plain",
  "text/csv",
  "application/msword",
  "application/vnd.ms-excel",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ...TEAM_CHAT_VOICE_MIME_TYPES,
] as const;

export type TeamChatAttachmentKind = "file" | "image" | "pdf" | "voice";
export const TEAM_CHAT_ATTACHMENT_KINDS: readonly TeamChatAttachmentKind[] = ["file", "image", "pdf", "voice"];

/** Значение `accept` для выбора файла: без голосовых форматов, их записывает микрофон. */
export const TEAM_CHAT_ATTACHMENT_ACCEPT = TEAM_CHAT_ATTACHMENT_MIME_TYPES
  .filter((type) => !(TEAM_CHAT_VOICE_MIME_TYPES as readonly string[]).includes(type)).join(",");

/** «audio/webm;codecs=opus» → «audio/webm». Тип без параметров, в нижнем регистре. */
export function teamChatBaseMime(value: unknown): string {
  return typeof value === "string" ? (value.split(";", 1)[0] ?? "").trim().toLowerCase() : "";
}

export function isTeamChatAttachmentMime(value: unknown): boolean {
  return (TEAM_CHAT_ATTACHMENT_MIME_TYPES as readonly string[]).includes(teamChatBaseMime(value));
}

/** Вид вложения по типу файла. Голосовое — только когда отправитель записал его микрофоном (`voice`) и тип звуковой. */
export function teamChatAttachmentKind(mime: unknown, voice = false): TeamChatAttachmentKind | null {
  const base = teamChatBaseMime(mime);
  if (!isTeamChatAttachmentMime(base)) return null;
  if ((TEAM_CHAT_VOICE_MIME_TYPES as readonly string[]).includes(base)) return voice ? "voice" : "file";
  if (voice) return null;
  if (base === "application/pdf") return "pdf";
  return (TEAM_CHAT_IMAGE_MIME_TYPES as readonly string[]).includes(base) ? "image" : "file";
}

export type TeamChatAttachmentCheck =
  | Readonly<{ ok: true; kind: TeamChatAttachmentKind; mimeType: string }>
  | Readonly<{ ok: false; reason: "empty" | "too_large" | "type" | "duration" }>;

/** Проверка файла до отправки на сервер; сервер и база проверяют то же самое заново. */
export function checkTeamChatAttachment(input: Readonly<{ size: number; type: string; voice?: boolean; durationMs?: number | null }>): TeamChatAttachmentCheck {
  if (!Number.isSafeInteger(input.size) || input.size < 1) return { ok: false, reason: "empty" };
  if (input.size > TEAM_CHAT_ATTACHMENT_MAX_BYTES) return { ok: false, reason: "too_large" };
  const kind = teamChatAttachmentKind(input.type, input.voice === true);
  if (!kind) return { ok: false, reason: "type" };
  if (kind === "voice") {
    const ms = input.durationMs;
    if (!Number.isSafeInteger(ms) || (ms as number) < 1 || (ms as number) > TEAM_CHAT_VOICE_MAX_MS) return { ok: false, reason: "duration" };
  } else if (input.durationMs != null) return { ok: false, reason: "duration" };
  return { ok: true, kind, mimeType: teamChatBaseMime(input.type) };
}

/** Имя файла для базы: без путей и управляющих знаков, не длиннее предела; пустое → null. */
export function cleanTeamChatFileName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const last = value.split(/[\\/]/u).pop() ?? "";
  const cleaned = last.replace(/[\u0000-\u001F\u007F]/gu, "").trim();
  if (!cleaned) return null;
  return Array.from(cleaned).slice(0, TEAM_CHAT_ATTACHMENT_NAME_LIMIT).join("");
}

const startsWith = (bytes: Uint8Array, signature: readonly number[], offset = 0) => signature.every((byte, index) => bytes[offset + index] === byte);

/**
 * Первые байты файла согласны с заявленным типом. Проверяются типы, которые окно просмотра открывает само
 * (PDF, фото), чтобы под видом картинки не лёг другой файл; остальные пропускает антивирус и список типов.
 */
export function teamChatBytesMatchMime(bytes: Uint8Array, mime: string): boolean {
  switch (teamChatBaseMime(mime)) {
    case "application/pdf": return startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d]);
    case "image/png": return startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case "image/jpeg": return startsWith(bytes, [0xff, 0xd8, 0xff]);
    case "image/gif": return startsWith(bytes, [0x47, 0x49, 0x46, 0x38]);
    case "image/webp": return startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8);
    default: return true;
  }
}

export function formatTeamChatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(".", ",")} МБ`;
}

export const TEAM_CHAT_ATTACHMENT_FAILURE_COPY: Record<"empty" | "too_large" | "type" | "duration", string> = {
  empty: "Файл пустой.",
  too_large: "Файл больше 25 МБ.",
  type: "Такой тип файла отправить нельзя.",
  duration: "Голосовое длиннее 5 минут.",
};
