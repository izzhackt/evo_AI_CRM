import "../ai-agents.css";

import { NextAgentsViewLazy } from "@/components/staff/ai-agents-next/NextAgentsLazy";
import { personInitials } from "@/components/staff/queue/person-name";
import { isStaffPreview } from "@/lib/platform-access";
import { requireV3PageActor } from "@/lib/platform-guards";
import { nextAgentsHasDefault } from "@/lib/server/ai-agents/next-defaults";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { aiAgentsRuntimeAvailability, reconcileAiAgentRuns } from "@/lib/server/ai-agents/runtime";
import { readAiAgents, readAiAgentsHubNow } from "@/lib/v3/ai-agents-source";

export const dynamic = "force-dynamic";
export const metadata = { title: "ИИ-агенты" };

/**
 * «ИИ-агенты» (решение владельца 22.10.2026, docs/design/ai-agents/contract.md §D.3; вид v2 «тихая шапка» — холст владельца
 * 27.11.2026): поле «Что поручить?», список агентов одной панелью и тёмный островок «N ждут решения». Все сотрудники (право
 * ai.agent.use), но каждый видит только агентов своей роли: список фильтрует `readAiAgents` (правило владельца 27.11.2026).
 * Чтения — RPC сотрудника, сверка запусков — через рантайм (не бросает). Просмотр роли видит то же, что роль, и ничего не меняет.
 * Каталог текстов агентов остаётся на сервере: новому виду уходит только «есть ли инструкция» (`nextAgentsHasDefault`).
 */
export default async function AiAgentsPage() {
  const actor = await requireV3PageActor("/ai-agents");
  const preview = isStaffPreview(actor);
  const runtime = aiAgentsRuntimeAvailability();
  if (runtime.configured && !preview) {
    // Дёшево (внутри ограничитель на агента) и не мешает показу: сбой сверки молчит.
    try { await reconcileAiAgentRuns({ staffClient: await createSupabaseServerClient(), actor }, {}); } catch { /* сверка ленивая */ }
  }
  const list = await readAiAgents(actor);
  const now = list.status === "available" ? await readAiAgentsHubNow(actor, list.data) : null;
  // Островок называет людей только инициалами: имена клиентов в браузер не уходят.
  const faces = (now?.waitingTargets ?? []).map(personInitials).filter(Boolean);
  return (
    <NextAgentsViewLazy
      read={list}
      running={now?.running ?? {}}
      faces={faces}
      runtimeConfigured={runtime.configured}
      preview={preview}
      hasDefault={nextAgentsHasDefault()}
    />
  );
}
