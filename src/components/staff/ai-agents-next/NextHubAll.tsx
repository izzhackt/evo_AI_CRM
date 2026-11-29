import Link from "next/link";
import { ArrowLeftIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { AiAgentsListResult } from "@/lib/ai-agents/contract";
import { AI_AGENTS_HUB_HREF } from "@/lib/v3/ai-agents-view";

import type { NextAgentsHasDefault } from "./agent-defaults";
import { hubModel, hubWeekLine, type HubRunning } from "./hub-model";
import { NextHubAgents } from "./NextHubAgents";
import { NextHubPreviewChip } from "./NextHubHeader";
import { NextHubKeyMissing } from "./NextHubParts";
import { NextHubPending } from "./NextHubPending";

/**
 * «Все агенты и их работа» (`/ai-agents?view=all`, хаб C, 29.11.2026): подробный список агентов роли — строки вида v2
 * (`NextHubRow`: что делает или когда работал, состояние словом, «Поручить», «N ждут»), агенты без правил одной строкой и
 * «N ждут решения». Своя небольшая шапка «Все агенты» с возвратом на старт; поля поручения здесь нет — оно на старте.
 */
export function NextHubAll({ list, running, faces, runtimeConfigured, preview, previewRole, hasDefault }: Readonly<{
  list: AiAgentsListResult;
  running: HubRunning;
  faces: readonly string[];
  runtimeConfigured: boolean;
  preview: boolean;
  previewRole: string | null;
  hasDefault: NextAgentsHasDefault;
}>) {
  const model = hubModel({ list, running, runtimeConfigured, preview, hasDefault });
  const week = hubWeekLine(list);
  return (
    <main data-testid="v3-ai-agents" data-aia-view="all" className="@container mx-auto w-full max-w-[48rem] px-4 py-8 sm:px-6">
      <Button variant="ghost" asChild className="-ms-3 mb-2 @2xl:ms-0.5">
        <Link href={AI_AGENTS_HUB_HREF} data-testid="v3-aia-back"><ArrowLeftIcon aria-hidden="true" /> ИИ-агенты</Link>
      </Button>
      <div data-slot="page-header" className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 @2xl:ps-[1.125rem] @2xl:pe-4">
        <div className="flex min-w-0 items-center">
          <h1 className="t-page-title text-fg">Все агенты</h1>
        </div>
        {week ? <p className="t-meta text-fg-3 tabular-nums" data-testid="v3-aia-week-line">{week}</p> : null}
      </div>
      <div className="mt-4 grid min-w-0 gap-4" data-testid="v3-aia-hub">
        {preview ? <div><NextHubPreviewChip role={previewRole} /></div> : null}
        {runtimeConfigured ? null : <NextHubKeyMissing className="px-1" />}
        <NextHubAgents rows={model.rows} rules={model.rules} />
        {model.waiting ? (
          <NextHubPending total={model.waiting.total} href={model.waiting.href} faces={faces} className="justify-self-center" />
        ) : null}
      </div>
    </main>
  );
}
