import { teamChatAttachmentValid, type TeamChatAttachment, type TeamChatChannelKey } from "./platform-team-chat.ts";
import { TEAM_CHAT_ATTACHMENT_FAILURE_COPY, checkTeamChatAttachment } from "./team-chat-attachment-limits.ts";

export const TEAM_CHAT_ATTACHMENT_ROUTE = "/api/v3/team-chat-attachments";

/** Адрес файла для окна просмотра, плеера и «Скачать». Маршрут сам проверяет доступ и подписывает короткую ссылку. */
export function teamChatAttachmentHref(id: string, download = false): string {
  return `${TEAM_CHAT_ATTACHMENT_ROUTE}/${id}${download ? "?download=1" : ""}`;
}

export type TeamChatUploadResult =
  | Readonly<{ ok: true; attachment: TeamChatAttachment }>
  /** `retryable: false` — тот же файл получит тот же отказ: остаётся только «Убрать». */
  | Readonly<{ ok: false; message: string; retryable: boolean }>;

/** Отказы, которые повтор того же файла не изменит: файл не принят или нет доступа к каналу. */
const FINAL_STATUSES: ReadonlySet<number> = new Set([400, 403, 413, 422]);

const STATUS_COPY: Readonly<Record<number, string>> = {
  400: "Файл не принят. Проверьте тип и размер.",
  401: "Сессия закончилась. Войдите снова.",
  403: "Нет доступа к этому каналу.",
  409: "Этот файл уже загружается. Повторите позже.",
  413: TEAM_CHAT_ATTACHMENT_FAILURE_COPY.too_large,
  422: "Файл не прошёл проверку безопасности и не отправлен.",
  429: "Слишком много загрузок подряд. Подождите немного.",
};
export const TEAM_CHAT_UPLOAD_UNAVAILABLE = "Не удалось загрузить файл. Проверьте связь и повторите.";

/** Загрузка одного вложения на сервер: проверка на месте, затем маршрут (резерв, антивирус, хранилище, «готово»). */
export async function uploadTeamChatAttachment(input: Readonly<{
  channel: TeamChatChannelKey; requestId: string; file: File; voice?: boolean; durationMs?: number | null; fetcher?: typeof fetch;
}>): Promise<TeamChatUploadResult> {
  const check = checkTeamChatAttachment({ size: input.file.size, type: input.file.type, voice: input.voice, durationMs: input.durationMs ?? null });
  if (!check.ok) return { ok: false, message: TEAM_CHAT_ATTACHMENT_FAILURE_COPY[check.reason], retryable: false };
  const form = new FormData();
  form.set("channel", input.channel);
  form.set("requestId", input.requestId);
  form.set("file", input.file, input.file.name);
  if (input.voice) { form.set("voice", "1"); form.set("durationMs", String(input.durationMs)); }
  try {
    const response = await (input.fetcher ?? fetch)(TEAM_CHAT_ATTACHMENT_ROUTE, { method: "POST", body: form });
    if (!response.ok) return { ok: false, message: STATUS_COPY[response.status] ?? TEAM_CHAT_UPLOAD_UNAVAILABLE, retryable: !FINAL_STATUSES.has(response.status) };
    const body: unknown = await response.json();
    const attachment = typeof body === "object" && body !== null ? (body as { attachment?: unknown }).attachment : null;
    return teamChatAttachmentValid(attachment) ? { ok: true, attachment } : { ok: false, message: TEAM_CHAT_UPLOAD_UNAVAILABLE, retryable: true };
  } catch {
    return { ok: false, message: TEAM_CHAT_UPLOAD_UNAVAILABLE, retryable: true };
  }
}
