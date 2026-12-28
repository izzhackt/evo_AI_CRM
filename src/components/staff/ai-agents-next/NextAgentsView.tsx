import { BotIcon, BotOffIcon } from "lucide-react";

import { EmptyState } from "@/components/kit";
import { AgentsPower } from "@/components/staff/ai-agents/AgentsPower";
import type { AiAgentsListResult } from "@/lib/ai-agents/contract";
import { aiAgentsOffFor, type AiAgentsPower } from "@/lib/ai-agents/power";
import { AI_AGENTS_HUB_HREF } from "@/lib/v3/ai-agents-view";

import type { NextAgentsHasDefault } from "./agent-defaults";
import type { HubRunning, HubUnsynced } from "./hub-model";
import { HUB_ALL_HREF, HUB_WEEK_HREF } from "./hub-start";
import { NextHub } from "./NextHub";
import { NextHubAll } from "./NextHubAll";
import { NextHubGemini, NextHubPreviewChip } from "./NextHubHeader";
import { NextHubWeek } from "./NextHubWeek";
import { NextNotReady, NextUnavailable } from "./NextNotices";

/** Вид страницы `/ai-agents`: старт, «Все агенты» (`?view=all`) или «Работа агентов за 7 дней» (`?view=week`). */
export type NextHubView = "start" | "all" | "week";
const RETRY: Readonly<Record<NextHubView, string>> = { start: AI_AGENTS_HUB_HREF, all: HUB_ALL_HREF, week: HUB_WEEK_HREF };

/** Страница без агентов (не прочиталось или агентов роли нет): заголовок «ИИ-агенты» и то, что случилось, — колонкой 720 px. */
function Plain({ preview, previewRole, children }: Readonly<{ preview: boolean; previewRole: string | null; children: React.ReactNode }>) {
  return (
    <main data-testid="v3-ai-agents" className="@container mx-auto w-full max-w-[48rem] px-4 py-8 sm:px-6">
      <div data-slot="page-header" className="flex flex-wrap items-center justify-between gap-x-6">
        <div className="flex min-w-0 items-center">
          <h1 className="t-page-title text-fg">ИИ-агенты</h1>
        </div>
      </div>
      <div className="mt-4 grid min-w-0 gap-4">
        {preview ? <div><NextHubPreviewChip role={previewRole} /></div> : null}
        {children}
      </div>
    </main>
  );
}

/**
 * Страница «ИИ-агенты»: старт хаба C «Старт как ChatGPT» (выбор владельца 29.11.2026, `NextHub`), подробный список
 * «Все агенты» (`view="all"`, `?view=all`, `NextHubAll`) или «Работа агентов за 7 дней» (`view="week"`, `?view=week`,
 * `NextHubWeek`); не прочиталось — «Раздел готовится» или отказ; агентов нет — честное «нет», а куратору без направления —
 * где его указать. Раскладка телефона и компьютера — по ширине области (`@container`, порог `@2xl`), а не окна.
 */
export function NextAgentsView({
  read,
  view = "start",
  running = {},
  runtimeConfigured,
  preview,
  previewRole = null,
  hasDefault,
  unsynced = {},
  assistant = false,
  needsDirection = false,
  power = null,
}: Readonly<{
  read: Readonly<{ status: "available"; data: AiAgentsListResult }> | Readonly<{ status: "not_ready" | "denied" | "missing" | "unavailable" }>;
  /** `all` — «Все агенты и их работа», `week` — «Работа агентов за 7 дней»; иначе старт с полем поручения. */
  view?: NextHubView;
  /** Чем занят работающий агент (повод и начало запуска); пусто — строка говорит то, что знает список. */
  running?: HubRunning;
  runtimeConfigured: boolean;
  preview: boolean;
  /** Чьими глазами смотрит администратор («Приёмная»); вне просмотра роли — null. */
  previewRole?: string | null;
  hasDefault: NextAgentsHasDefault;
  /** Не синхронизированные с Claude агенты роли (считает сервер); пусто — значков нет. */
  unsynced?: HubUnsynced;
  /** Открыт ли сотруднику «Помощник в чате ОП» (отдел продаж и администратор): нет — ни плитки, ни ссылок на него. */
  assistant?: boolean;
  /** Куратор: агент открывается по направлению, поэтому пустой список значит «направление не указано». */
  needsDirection?: boolean;
  /** Общий выключатель (496); `canSwitch` уже без просмотра чужой роли. null — не прочиталось, про это молчим. */
  power?: AiAgentsPower | null;
}>) {
  // Выключено, а зритель не администратор: у него нет ни одного агента — говорим об этом, а не «агентов нет».
  if (aiAgentsOffFor(power)) {
    return (
      <Plain preview={preview} previewRole={previewRole}>
        <AgentsPower power={power} preview={preview} />
      </Plain>
    );
  }
  if (read.status !== "available") {
    return (
      <Plain preview={preview} previewRole={previewRole}>
        {read.status === "not_ready" ? <NextNotReady />
          : <NextUnavailable what="агентов" retryHref={RETRY[view]} denied={read.status === "denied"} />}
      </Plain>
    );
  }
  const list = read.data;
  if (list.agents.length === 0) {
    return (
      <Plain preview={preview} previewRole={previewRole}>
        <AgentsPower power={power} preview={preview} />
        <div className="rounded-card border border-border bg-surface" data-testid="v3-aia-none">
          {needsDirection
            ? <EmptyState icon={BotOffIcon} title="Не указано ваше направление" description="Агент-куратор открывается по направлению. Администратор указывает его в карточке сотрудника: «Настройки» → «Сотрудники»." />
            // Продажник: Closer не для него (владелец 28.12.2026), но помощник в чате остаётся — не пишем, что агентов нет.
            : assistant ? <EmptyState icon={BotIcon} title="Вам доступен помощник в чате ОП." />
              : <EmptyState icon={BotOffIcon} title="Для вашей роли ИИ-агентов нет." />}
        </div>
        {assistant ? <NextHubGemini testId="v3-aia-gemini-phone" className="justify-self-start px-1 t-label text-fg-2" /> : null}
      </Plain>
    );
  }
  if (view === "week") return <NextHubWeek list={list} preview={preview} previewRole={previewRole} />;
  // Выключено (остаётся только администратор): агент сам клиентам не пишет и по расписанию не идёт — экран этого не обещает.
  const shown = power?.off ? { ...list, agents: list.agents.map((agent) => ({ ...agent, autoSend: false, scheduleCron: null })) } : list;
  const props = { list: shown, running, runtimeConfigured, preview, previewRole, hasDefault, unsynced, assistant, power };
  return view === "all" ? <NextHubAll {...props} /> : <NextHub {...props} />;
}
