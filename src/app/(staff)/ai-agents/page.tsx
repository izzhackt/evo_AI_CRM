import "../ai-agents.css";

import { NextAgentsViewLazy } from "@/components/staff/ai-agents-next/NextAgentsLazy";
import { personInitials } from "@/components/staff/queue/person-name";
import { isStaffPreview } from "@/lib/platform-access";
import { requireV3PageActor } from "@/lib/platform-guards";
import { aiAgentKeysFor } from "@/lib/server/ai-agents/agent-access";
import { nextAgentsHasDefault } from "@/lib/server/ai-agents/next-defaults";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { aiAgentsRuntimeAvailability, reconcileAiAgentRuns } from "@/lib/server/ai-agents/runtime";
import { readAiAgentSyncBadges } from "@/lib/server/ai-agents/sync-badges";
import { readAiAgents, readAiAgentsHubNow } from "@/lib/v3/ai-agents-source";
import { roleTitle } from "@/lib/v3/wording";

export const dynamic = "force-dynamic";
export const metadata = { title: "ИИ-агенты" };

type Query = Record<string, string | string[] | undefined>;

/**
 * «ИИ-агенты» (решение владельца 22.10.2026, docs/design/ai-agents/contract.md §D.3; хаб C «Старт как ChatGPT» — выбор
 * владельца 29.11.2026): старт «Что поручить агентам?» — плитки агентов, поле поручения, «N ждут решения»; `?view=all` —
 * «Все агенты и их работа» (строки агентов вида v2); `?view=week` — «Работа агентов за 7 дней» (числа недели своей страницей,
 * решение Айвара 29.11.2026). Все сотрудники (право ai.agent.use), но каждый видит только агентов своей
 * роли: список фильтрует `readAiAgents` (правило владельца 27.11.2026). Чтения — RPC сотрудника, сверка запусков — через
 * рантайм (не бросает). Просмотр роли видит то же, что роль, и ничего не меняет. Каталог текстов агентов остаётся на сервере:
 * новому виду уходит только «есть ли инструкция» — и только про агентов роли (`nextAgentsHasDefault`). Адресаты ждущих
 * черновиков (инициалы) читаются и уходят в браузер только для «Всех агентов»: старту и «Работе за 7 дней» они не нужны.
 */
export default async function AiAgentsPage({ searchParams }: Readonly<{ searchParams: Promise<Query> }>) {
  const { view } = await searchParams;
  const hubView = view === "all" || view === "week" ? view : "start";
  const actor = await requireV3PageActor("/ai-agents");
  const preview = isStaffPreview(actor);
  const runtime = aiAgentsRuntimeAvailability();
  if (runtime.configured && !preview) {
    // Дёшево (внутри ограничитель на агента) и не мешает показу: сбой сверки молчит.
    try { await reconcileAiAgentRuns({ staffClient: await createSupabaseServerClient(), actor }, {}); } catch { /* сверка ленивая */ }
  }
  const list = await readAiAgents(actor);
  // «Работе за 7 дней» хватает чисел списка: чем занят агент и кому черновики, она не дочитывает. Кому черновики (инициалы) —
  // только «Всем агентам»: старт их не рисует, и семь лишних чтений ему ни к чему.
  // «Не синхронизирован» (03.12.2026): только агенты роли, наружу — ключ и причина словами; сбой чтения — значков нет.
  const [now, unsynced] = list.status === "available" && hubView !== "week"
    ? await Promise.all([
      readAiAgentsHubNow(actor, list.data, { faces: hubView === "all" }),
      readAiAgentSyncBadges(actor.organizationId, list.data.agents.map((agent) => agent.key)),
    ])
    : [null, {}];
  // «N ждут решения» называет людей только инициалами: имена клиентов в браузер не уходят.
  const faces = hubView === "all" ? (now?.waitingTargets ?? []).map(personInitials).filter(Boolean) : [];
  return (
    <NextAgentsViewLazy
      read={list}
      view={hubView}
      running={now?.running ?? {}}
      faces={faces}
      runtimeConfigured={runtime.configured}
      preview={preview}
      previewRole={preview ? roleTitle(actor.presentationRole) : null}
      hasDefault={nextAgentsHasDefault(aiAgentKeysFor(actor))}
      unsynced={unsynced}
    />
  );
}
