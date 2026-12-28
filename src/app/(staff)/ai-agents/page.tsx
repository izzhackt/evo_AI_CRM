import "../ai-agents.css";

import { NextAgentsViewLazy } from "@/components/staff/ai-agents-next/NextAgentsLazy";
import { isStaffPreview, staffCan, staffCanAccessRoute } from "@/lib/platform-access";
import { requireV3PageActor } from "@/lib/platform-guards";
import { nextAgentsHasDefault } from "@/lib/server/ai-agents/next-defaults";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { aiAgentsRuntimeAvailability, reconcileAiAgentRuns } from "@/lib/server/ai-agents/runtime";
import { readAiAgentSyncBadges } from "@/lib/server/ai-agents/sync-badges";
import { readAiAgents, readAiAgentsHubNow, readAiAgentsPower } from "@/lib/v3/ai-agents-source";
import { roleTitle } from "@/lib/v3/wording";

export const dynamic = "force-dynamic";
export const metadata = { title: "ИИ-агенты" };

type Query = Record<string, string | string[] | undefined>;

/**
 * «ИИ-агенты» (решение владельца 22.10.2026, docs/design/ai-agents/contract.md §D.3; хаб C «Старт как ChatGPT» — выбор
 * владельца 29.11.2026): старт «Что поручить агентам?» — плитки агентов, поле поручения, «N ждут решения»; `?view=all` —
 * «Все агенты и их работа» (строки агентов вида v2); `?view=week` — «Работа агентов за 7 дней» (числа недели своей страницей,
 * решение Айвара 29.11.2026). Все сотрудники (право ai.agent.use), но каждый видит только своих агентов: список отбирает
 * база (правило владельца 27.11.2026), «Помощник в чате ОП» — только у отдела продаж (28.12.2026). Чтения — RPC сотрудника,
 * сверка запусков — через рантайм (не бросает). Просмотр роли видит то же, что роль, и ничего не меняет. Каталог текстов агентов остаётся на сервере:
 * новому виду уходит только «есть ли инструкция» — и только про агентов сотрудника (`nextAgentsHasDefault`). Адресаты ждущих
 * черновиков не читаются и в браузер не уходят: «N ждут решения» — только число (без инициалов, решение владельца 07.12.2026).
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
  const [list, powerRead] = await Promise.all([readAiAgents(actor), readAiAgentsPower(actor)]);
  // Просмотр чужой роли база видит администратором: переключать в нём нечем, и выключенное выглядит как у самой роли.
  const power = powerRead && preview && actor.presentationRole !== "admin" ? { ...powerRead, canSwitch: false } : powerRead;
  // «Работе за 7 дней» хватает чисел списка: чем занят агент, она не дочитывает. Кому черновики, хаб не читает нигде.
  // «Не синхронизирован» (03.12.2026): только агенты сотрудника, наружу — ключ и причина словами; сбой чтения — значков нет.
  const keys = list.status === "available" ? list.data.agents.map((agent) => agent.key) : [];
  const [now, unsynced] = list.status === "available" && hubView !== "week"
    ? await Promise.all([readAiAgentsHubNow(actor, list.data), readAiAgentSyncBadges(actor.organizationId, keys)])
    : [null, {}];
  return (
    <NextAgentsViewLazy
      read={list}
      view={hubView}
      running={now?.running ?? {}}
      runtimeConfigured={runtime.configured}
      preview={preview}
      previewRole={preview ? roleTitle(actor.presentationRole) : null}
      hasDefault={nextAgentsHasDefault(keys)}
      unsynced={unsynced}
      assistant={staffCanAccessRoute(actor, "/ai-agent")}
      needsDirection={!preview && staffCan(actor, "admissions.read")}
      power={power}
    />
  );
}
