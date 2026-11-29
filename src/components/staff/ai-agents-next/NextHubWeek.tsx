import { HistoryIcon } from "lucide-react";

import { EmptyState } from "@/components/kit";
import type { AiAgentsListResult } from "@/lib/ai-agents/contract";

import { NextHubBack, NextHubPreviewChip } from "./NextHubHeader";
import { NextHubWeekAgents, NextHubWeekTotals, WEEK_PANEL } from "./NextHubWeekParts";
import { hubWeek } from "./week-model";

/**
 * «Работа агентов за 7 дней» (`/ai-agents?view=week`, решение Айвара 29.11.2026: числа недели — не строкой над стартом, а своей
 * тихой страницей): возврат на старт, три итога и агенты роли со своими числами — из того же списка, что старт (правило роли
 * применяет сервер, `readAiAgents`). Колонкой 720 px, как «Все агенты»; на телефоне всё одно под другим. Запусков за 7 дней
 * не было — так и сказано, без нулевых итогов и пустых строк.
 */
export function NextHubWeek({ list, preview, previewRole }: Readonly<{ list: AiAgentsListResult; preview: boolean; previewRole: string | null }>) {
  const week = hubWeek(list);
  return (
    <main data-testid="v3-ai-agents" data-aia-view="week" className="@container mx-auto w-full max-w-[48rem] px-4 py-8 sm:px-6">
      <NextHubBack />
      <div data-slot="page-header" className="flex min-w-0 items-center @2xl:ps-[1.125rem] @2xl:pe-4">
        <h1 className="t-page-title text-fg">Работа агентов за 7 дней</h1>
      </div>
      <div className="mt-4 grid min-w-0 gap-4" data-testid="v3-aia-week-page">
        {preview ? <div><NextHubPreviewChip role={previewRole} /></div> : null}
        {week.totals ? (
          <>
            <NextHubWeekTotals totals={week.totals} />
            <NextHubWeekAgents rows={week.rows} quiet={week.quiet} />
          </>
        ) : (
          <div className={WEEK_PANEL} data-testid="v3-aia-week-empty">
            <EmptyState icon={HistoryIcon} title="За 7 дней запусков не было." />
          </div>
        )}
      </div>
    </main>
  );
}
