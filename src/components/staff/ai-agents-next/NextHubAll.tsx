import { AgentsPower } from "@/components/staff/ai-agents/AgentsPower";
import type { AiAgentsListResult } from "@/lib/ai-agents/contract";
import type { AiAgentsPower } from "@/lib/ai-agents/power";

import type { NextAgentsHasDefault } from "./agent-defaults";
import { hubModel, type HubRunning, type HubUnsynced } from "./hub-model";
import { NextHubAgents } from "./NextHubAgents";
import { NextHubBack, NextHubGemini, NextHubPreviewChip, NextHubWeekLink } from "./NextHubHeader";
import { NextHubKeyMissing } from "./NextHubParts";
import { NextHubPending } from "./NextHubPending";

/**
 * «Все агенты и их работа» (`/ai-agents?view=all`, хаб C, 29.11.2026): подробный список агентов роли — строки вида v2
 * (`NextHubRow`: что делает или когда работал, состояние словом, «Поручить», «N ждут»), агенты без правил одной строкой и
 * «N ждут решения». Своя небольшая шапка «Все агенты» с возвратом на старт и тихими ссылками «Работа за 7 дней» (числа недели —
 * на своей странице, решение Айвара 29.11.2026) и «Помощник в чате ОП» (на телефоне старта их нет); поля поручения здесь нет — оно на старте.
 */
export function NextHubAll({ list, running, runtimeConfigured, preview, previewRole, hasDefault, unsynced = {}, assistant = false, power = null }: Readonly<{
  list: AiAgentsListResult;
  running: HubRunning;
  runtimeConfigured: boolean;
  preview: boolean;
  previewRole: string | null;
  hasDefault: NextAgentsHasDefault;
  /** Не синхронизированные с Claude агенты роли (значок у имени, «!» на плитке). */
  unsynced?: HubUnsynced;
  /** Ссылка «Помощник в чате ОП» в шапке: только отдел продаж и администратор. */
  assistant?: boolean;
  /** Общий выключатель всех агентов (как на старте). */
  power?: AiAgentsPower | null;
}>) {
  const model = hubModel({ list, running, runtimeConfigured, preview, hasDefault, unsynced });
  return (
    <main data-testid="v3-ai-agents" data-aia-view="all" className="@container mx-auto w-full max-w-[48rem] px-4 py-8 sm:px-6">
      <NextHubBack />
      <div data-slot="page-header" className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 @2xl:ps-[1.125rem] @2xl:pe-4">
        <div className="flex min-w-0 items-center">
          <h1 className="t-page-title text-fg">Все агенты</h1>
        </div>
        <div className="flex flex-wrap items-center gap-x-5">
          <NextHubWeekLink testId="v3-aia-week-link" className="t-caption text-fg" />
          {assistant ? <NextHubGemini testId="v3-aia-gemini" className="t-caption text-fg" /> : null}
        </div>
      </div>
      <div className="mt-4 grid min-w-0 gap-4" data-testid="v3-aia-hub">
        {preview ? <div><NextHubPreviewChip role={previewRole} /></div> : null}
        <AgentsPower power={power} preview={preview} />
        {runtimeConfigured ? null : <NextHubKeyMissing className="px-1" />}
        {/* Выключатель у каждого агента — только администратору и вне «Смотреть как»; права проверяют действие и база. */}
        <NextHubAgents rows={model.rows} rules={model.rules} canSwitch={list.isAdmin && !preview} />
        {model.waiting ? (
          <NextHubPending waiting={model.waiting} className="justify-self-center" />
        ) : null}
      </div>
    </main>
  );
}
