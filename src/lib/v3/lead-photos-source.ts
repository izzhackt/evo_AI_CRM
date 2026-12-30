import "server-only";

import { staffCan, staffCanAccessRoute } from "../platform-access.ts";
import type { ActivePlatformActor } from "../platform-auth.ts";
import {
  conversationAvatarUrl,
  getPlatformConversationAvatars,
  getPlatformLeadAvatars,
  type PlatformCommunicationsDependencies,
} from "../platform-communications.ts";

/** Адреса фото на карточках воронки: у лидов (509) и у чатов «Неразобранного» (482). Чего нет в карте, то без фото. */
export type FunnelPhotos = Readonly<{ byLead: ReadonlyMap<string, string>; byConversation: ReadonlyMap<string, string> }>;

/** Сколько чатов спрашивает база за один раз (482). */
const CHAT_BATCH = 100;

/**
 * `null` — фото смотрящему не положены (нет переписки или раздела «Inbox», как у маршрута самого фото) или не
 * прочитались: доска рисуется как раньше, без места под фото.
 */
export async function readFunnelPhotos(
  actor: ActivePlatformActor,
  leadIds: readonly string[],
  conversationIds: readonly string[],
  dependencies: PlatformCommunicationsDependencies = {},
): Promise<FunnelPhotos | null> {
  if (!staffCan(actor, "messaging.read") || !staffCanAccessRoute(actor, "/inbox")) return null;
  try {
    const chatBatches = Array.from({ length: Math.ceil(conversationIds.length / CHAT_BATCH) },
      (_, index) => conversationIds.slice(index * CHAT_BATCH, (index + 1) * CHAT_BATCH));
    const [leads, chats] = await Promise.all([
      getPlatformLeadAvatars(actor, leadIds, dependencies),
      Promise.all(chatBatches.map((batch) => getPlatformConversationAvatars(actor, batch, dependencies))),
    ]);
    return {
      byLead: new Map([...leads].map(([leadId, photo]) => [leadId, conversationAvatarUrl(photo.conversationId, photo.version)])),
      byConversation: new Map(chats.flatMap((batch) => [...batch]).map(([id, version]) => [id, conversationAvatarUrl(id, version)])),
    };
  } catch {
    return null;
  }
}
