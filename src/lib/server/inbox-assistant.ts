import "server-only";

import type { InboxAssistantConfig } from "@/components/staff/inbox/InboxAiAssistant";

import { isStaffPreview, staffHasPermission } from "../platform-access.ts";
import type { ActivePlatformActor } from "../platform-auth.ts";
import { aiAgentFeatureOn } from "./ai-agent-internal-auth.ts";

/**
 * Окно «Помочь с ответом» у чата: одно правило для «WhatsApp» и карточки лида. Есть у того, у кого есть `ai.agent.use`,
 * в просмотре роли его нет. `featureOn: false` — секрет агента не задан, окно честно говорит «не подключён».
 */
export function inboxAssistantConfig(actor: ActivePlatformActor): InboxAssistantConfig | null {
  return !isStaffPreview(actor) && staffHasPermission(actor, "ai.agent.use") ? { featureOn: aiAgentFeatureOn() } : null;
}
