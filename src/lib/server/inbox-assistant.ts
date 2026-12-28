import "server-only";

import type { InboxAssistantConfig } from "@/components/staff/inbox/InboxAiAssistant";

import { aiAgentsOffFor } from "../ai-agents/power.ts";
import { isStaffPreview, staffCanAccessRoute } from "../platform-access.ts";
import type { ActivePlatformActor } from "../platform-auth.ts";
import { aiAgentFeatureOn } from "./ai-agent-internal-auth.ts";

/**
 * Окно «Помочь с ответом» у чата: одно правило для «WhatsApp» и карточки лида. Это «Помощник в чате ОП», поэтому окно есть у
 * тех, кому открыта его страница (отдел продаж и администратор); в просмотре роли его нет. `featureOn: false` — секрет агента
 * не задан, окно честно говорит «не подключён».
 */
export function inboxAssistantConfig(actor: ActivePlatformActor): InboxAssistantConfig | null {
  return !isStaffPreview(actor) && staffCanAccessRoute(actor, "/ai-agent") ? { featureOn: aiAgentFeatureOn() } : null;
}

/** То же окно, но пока все агенты выключены (493), его нет ни у кого, кроме администратора. */
export async function readInboxAssistantConfig(actor: ActivePlatformActor): Promise<InboxAssistantConfig | null> {
  const config = inboxAssistantConfig(actor);
  if (!config) return null;
  // Отложенный импорт: правило выше проверяется без базы и без Next.
  const { readAiAgentsPower } = await import("../v3/ai-agents-source.ts");
  return aiAgentsOffFor(await readAiAgentsPower(actor)) ? null : config;
}
