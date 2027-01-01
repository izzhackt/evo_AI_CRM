import Link from "next/link";

import { WidgetCard } from "@/components/kit";
import { Button } from "@/components/ui/button";
import type { AiAgentAutopilotKey, AutopilotView } from "@/lib/ai-agents/autopilot";
import { aiAgentHref } from "@/lib/v3/ai-agents-view";

import { NEXT_TITLE } from "./AutopilotCard";
import { AutopilotRows } from "./AutopilotRows";

/** Полный список «Авторежима» (все дела или журнал за сутки) на месте «Обзора», в основной колонке: без правой панели. */
export function AutopilotList({ agentKey, view, list }: Readonly<{ agentKey: AiAgentAutopilotKey; view: AutopilotView; list: "next" | "log" }>) {
  const journal = list === "log";
  const rows = journal ? view.log : view.next;
  return (
    <div data-testid="v3-aia-autopilot-list">
      <WidgetCard title={journal ? "Журнал за сутки" : NEXT_TITLE[view.mode]}
        actions={<Button variant="outline" asChild><Link href={aiAgentHref(agentKey, { tab: "overview" })}>К обзору</Link></Button>}>
        {rows.length > 0 ? <AutopilotRows rows={rows} journal={journal} /> : <p className="t-body-compact text-fg-2">{journal ? "Записей за сутки нет." : "Сейчас делать нечего."}</p>}
      </WidgetCard>
    </div>
  );
}
