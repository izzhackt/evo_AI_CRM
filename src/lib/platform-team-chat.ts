import type { IconName } from "@/components/icons";
import type { FixedRole } from "./fixed-role-policy.ts";
import type { ActivePlatformActor } from "./platform-auth.ts";
import { isStaffPreview, staffHasPermission } from "./platform-access.ts";

export const TEAM_CHAT_CHANNELS = ["general", "sales", "admissions"] as const;
export type TeamChatChannelKey = (typeof TEAM_CHAT_CHANNELS)[number];
export const TEAM_CHAT_LABELS: Record<TeamChatChannelKey, string> = {
  general: "Общий", sales: "Продажи", admissions: "Поступление",
};
/**
 * Знак канала — знак его места в меню (Э8.9, 28.09.2026): «Общий» — пункт
 * «Командный чат», «Продажи» и «Поступление» — группы меню. Нейтральный круг
 * со знаком вместо первой буквы: у «Продаж» и «Поступления» она одна — «П».
 * Совпадение с `LINK_ICONS`/`GROUP_ICONS` меню закреплено тестом.
 */
export const TEAM_CHAT_CHANNEL_ICONS = {
  general: "messages-square", sales: "wallet", admissions: "circle-check",
} as const satisfies Record<TeamChatChannelKey, IconName>;
export const TEAM_CHAT_BODY_LIMIT = 8000;
export const TEAM_CHAT_PAGE_MODES = ["latest", "before", "changes", "thread", "search", "message"] as const;
export type TeamChatPageMode = (typeof TEAM_CHAT_PAGE_MODES)[number];
export type TeamChatParticipant = Readonly<{ membershipId: string; displayName: string; role: FixedRole | null }>;
export type TeamChatChannelPreview = Readonly<{
  id: string; sequence: string; version: string; authorMembershipId: string;
  authorName: string; bodyPreview: string; deletedAt: string | null;
}>;
export type TeamChatChannel = Readonly<{
  key: TeamChatChannelKey; muted: boolean; preferenceVersion: string;
  readSequence: string; unreadCount: number; firstUnreadId: string | null;
  latestPreview: TeamChatChannelPreview | null;
  /** Absent on legacy readers; null only when the channel has no latest row. */
  latestPreviewCreatedAt?: string | null;
}>;
/** Вложение сообщения (миграция 436). Имени объекта в хранилище здесь нет: файл открывается по `/api/v3/team-chat-attachments/<id>`. */
export type TeamChatAttachment = Readonly<{
  id: string; kind: "file" | "image" | "pdf" | "voice"; fileName: string; mimeType: string;
  byteSize: number; durationMs: number | null;
}>;
export type TeamChatMessage = Readonly<{
  id: string; channelKey: TeamChatChannelKey; sequence: string; authorMembershipId: string;
  authorName: string; body: string; parentMessageId: string | null;
  mentionedMembershipIds: readonly string[]; version: string; createdAt: string;
  editedAt: string | null; deletedAt: string | null; replyCount: number;
  /** Enriched only after independent source AND task authorization. */
  linkedTaskIds?: readonly string[];
  /** Absent on readers older than migration 436. */
  attachments?: readonly TeamChatAttachment[];
}>;
export type TeamChatPage = Readonly<{
  messages: readonly TeamChatMessage[]; cursor: string; watermark: string;
  hasMore: boolean; latestMessageId: string | null; rootId: string | null;
}>;
export type TeamChatQuery = Readonly<{
  channel: TeamChatChannelKey; mode: TeamChatPageMode; cursor?: string;
  messageId?: string | null; query?: string | null;
}>;
export type TeamChatSnapshot = Readonly<{
  page: TeamChatPage; channels: readonly TeamChatChannel[]; participants: readonly TeamChatParticipant[];
}>;
export type TeamChatFailure = "invalid" | "forbidden" | "conflict" | "not_found" | "unavailable";
export type TeamChatActionState = Readonly<{
  status: "idle" | "saved" | TeamChatFailure; requestId: string | null; messageId: string | null;
}>;
export const TEAM_CHAT_INITIAL_ACTION: TeamChatActionState = { status: "idle", requestId: null, messageId: null };
export const TEAM_CHAT_FAILURE_COPY: Record<TeamChatFailure, string> = {
  invalid: "Проверьте текст и выбранных участников. Сообщение должно содержать от 1 до 8000 символов.",
  forbidden: "Доступ изменился. Обновите страницу или войдите снова. Новые сообщения недоступны.",
  conflict: "Сообщение уже изменилось или этот запрос был использован. Обновите данные и проверьте черновик перед повтором.",
  not_found: "Сообщение недоступно. Обновите историю канала.",
  unavailable: "Не удалось подтвердить результат. Черновик сохранён в этой вкладке; повтор использует тот же запрос.",
};

export function isTeamChatChannel(value: unknown): value is TeamChatChannelKey {
  return typeof value === "string" && TEAM_CHAT_CHANNELS.some((key) => key === value);
}
export function teamChatRoleCanAccess(role: FixedRole, channel: TeamChatChannelKey): boolean {
  return role === "admin" || channel === "general" || role === channel;
}
export function staffCanAccessChatChannel(actor: ActivePlatformActor, channel: TeamChatChannelKey): boolean {
  if (isStaffPreview(actor) && actor.presentationRole !== null) return teamChatRoleCanAccess(actor.presentationRole, channel);
  return staffHasPermission(actor, `team.chat.${channel}`);
}
export function teamChatUuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
export function teamChatAttachmentValid(value: unknown): value is TeamChatAttachment {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    && teamChatUuid((value as Record<string, unknown>).id)
    && ["file", "image", "pdf", "voice"].includes(String((value as Record<string, unknown>).kind))
    && typeof (value as Record<string, unknown>).fileName === "string" && typeof (value as Record<string, unknown>).mimeType === "string"
    && Number.isSafeInteger((value as Record<string, unknown>).byteSize) && Number((value as Record<string, unknown>).byteSize) >= 0
    && ((value as Record<string, unknown>).durationMs === null || Number.isSafeInteger((value as Record<string, unknown>).durationMs));
}
/** Список вложений: отсутствует (старый читатель) или до 5 верных вложений. Неизвестные поля вложения читатель не отвергает. */
export function teamChatAttachmentsValid(value: unknown): boolean {
  return value === undefined || (Array.isArray(value) && value.length <= 5 && value.every(teamChatAttachmentValid));
}
export function teamChatCursor(value: unknown): value is string {
  return typeof value === "string" && /^(0|[1-9]\d{0,18})$/.test(value) && BigInt(value) <= BigInt("9223372036854775807");
}
export function teamChatValidQuery(value: TeamChatQuery): boolean {
  return Boolean(value && isTeamChatChannel(value.channel) && TEAM_CHAT_PAGE_MODES.includes(value.mode)
    && (value.cursor === undefined || teamChatCursor(value.cursor))
    && (value.messageId == null || teamChatUuid(value.messageId))
    && (!["thread", "message"].includes(value.mode) || teamChatUuid(value.messageId))
    && (value.mode !== "search" || (typeof value.query === "string" && value.query.trim().length >= 2 && value.query.length <= 200)));
}
export function teamChatMergeMessages(current: readonly TeamChatMessage[], incoming: readonly TeamChatMessage[]): TeamChatMessage[] {
  const indexed = new Map(current.map((message) => [message.id, message]));
  for (const message of incoming) {
    const previous = indexed.get(message.id);
    if (!previous || BigInt(message.version) >= BigInt(previous.version)) indexed.set(message.id, message);
  }
  return Array.from(indexed.values()).sort((left, right) => BigInt(left.sequence) < BigInt(right.sequence) ? -1 : 1);
}
