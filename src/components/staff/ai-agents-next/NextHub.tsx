import { BotOffIcon, TriangleAlertIcon } from "lucide-react";

import { EmptyState } from "@/components/kit";
import type { AiAgentsListResult } from "@/lib/ai-agents/contract";

import type { NextAgentsHasDefault } from "./agent-defaults";
import { hubModel, type HubRunning } from "./hub-model";
import { NextHubAgents } from "./NextHubAgents";
import { NextHubComposer } from "./NextHubComposer";
import { NextHubGeminiPhone } from "./NextHubHeader";
import { NextHubIsland } from "./NextHubIsland";

/**
 * Хаб «ИИ-агенты» v2 (холст владельца «тихая шапка», 27.11.2026): поле «Что поручить?», список агентов роли и островок
 * «N ждут решения». Список уже отфильтрован сервером по роли (`readAiAgents`). Без ключа Claude — одна строка вместо поля
 * (поручить некому), агенты остаются на виду со своим состоянием. Сотруднику без агентов роли — честное «агентов нет».
 */
export function NextHub({ list, running, faces, runtimeConfigured, preview, hasDefault }: Readonly<{
  list: AiAgentsListResult;
  running: HubRunning;
  faces: readonly string[];
  runtimeConfigured: boolean;
  preview: boolean;
  hasDefault: NextAgentsHasDefault;
}>) {
  if (list.agents.length === 0) {
    return (
      <div className="grid gap-2" data-testid="v3-aia-none">
        <div className="rounded-card border border-border bg-surface">
          <EmptyState icon={BotOffIcon} title="Для вашей роли ИИ-агентов нет." />
        </div>
        <NextHubGeminiPhone />
      </div>
    );
  }
  const model = hubModel({ list, running, runtimeConfigured, preview, hasDefault });
  return (
    <div className="flex min-w-0 flex-col" data-testid="v3-aia-hub">
      {runtimeConfigured ? null : (
        <p role="status" className="flex items-start gap-2 px-1 t-body-compact text-warn" data-testid="v3-aia-key-missing">
          <TriangleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span className="@2xl:hidden">Нет ключа Claude: агенты не запустятся.</span>
          <span className="hidden @2xl:inline">Ключ Claude не задан: агенты не запустятся. Его добавляет администратор.</span>
        </p>
      )}
      {model.options.length > 0 ? <NextHubComposer options={model.options} disabled={preview} /> : null}
      <div className="mt-6 @2xl:mt-11">
        <NextHubAgents rows={model.rows} rules={model.rules} />
      </div>
      {model.waiting ? <NextHubIsland total={model.waiting.total} href={model.waiting.href} faces={faces} /> : null}
    </div>
  );
}
