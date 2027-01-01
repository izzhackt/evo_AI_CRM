import Link from "next/link";
import { SearchXIcon } from "lucide-react";

import { EmptyState } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { isAutopilotKey } from "@/lib/ai-agents/autopilot";
import { spentTodayCents } from "@/lib/ai-agents/daily-cap";
import { aiAgentHref } from "@/lib/v3/ai-agents-view";

import type { TabRead } from "@/components/staff/ai-agents/AgentBody";
import { AgentSetup } from "@/components/staff/ai-agents/AgentSetup";
import type { NextAgentPageProps } from "./agent-defaults";
import { AutopilotCard } from "./autopilot/AutopilotCard";
import { AutopilotList } from "./autopilot/AutopilotList";
import type { AgentGate } from "./agent-gate";
import { BrainPanel } from "./brain/BrainPanel";
import { AgentAlert, NextNotReady, NextUnavailable } from "./NextNotices";
import { NextDrafts } from "./NextDrafts";
import { NextOverview } from "./NextOverview";
import { NextRules } from "./NextRules";
import { NextRunDetail } from "./NextRunDetail";
import { NextRuns } from "./NextRuns";
import { NextSettings } from "./NextSettings";

function failure(read: TabRead<unknown>, what: string, retryHref: string) {
  return read.status === "not_ready" ? <NextNotReady /> : <NextUnavailable what={what} retryHref={retryHref} denied={read.status === "denied"} />;
}

/** Содержимое выбранной вкладки страницы агента в «Новом виде»: те же чтения и условия, что у `AgentBody`, другие виджеты. */
export function NextAgentTab({ props, gate }: Readonly<{ props: NextAgentPageProps; gate: AgentGate }>) {
  const { detail, tab, now, canEdit, canManage, preview, runtimeConfigured, needsSync } = props;
  const { defaults } = props;
  const { canRun, step, blockedNote, hasInstructions } = gate;
  const key = detail.key;
  // Что мешает запуску: администратору — шаги и кнопка первого несделанного шага, остальным — слова. Ключ Claude и просмотр роли уже сказаны плашками выше.
  const setup = canRun ? null
    : step ? <AgentSetup agentKey={key} configVersion={detail.configVersion} step={step} />
      : preview || !runtimeConfigured || !blockedNote ? null
        : <AgentAlert tone="muted" testId="v3-aia-blocked-note">{blockedNote}</AgentAlert>;

  switch (tab) {
    case "overview": {
      // Авторежим куратора: миграции ещё нет в базе — карточки нет, сбой чтения говорится словами.
      const auto = props.autopilot;
      if (auto?.status === "available" && isAutopilotKey(key) && props.autopilotList) {
        return <AutopilotList agentKey={key} view={auto.data} list={props.autopilotList} />;
      }
      const autopilot = auto && isAutopilotKey(key)
        ? auto.status === "available" ? <AutopilotCard agentKey={key} view={auto.data} canEdit={canEdit} agentEnabled={detail.enabled} />
          : auto.status === "not_ready" ? null : failure(auto, "авторежим", aiAgentHref(key, { tab: "overview" }))
        : null;
      return <NextOverview detail={detail} digests={props.digests?.status === "available" ? props.digests.data.digests : []} now={now} canRun={canRun} setup={setup} autopilot={autopilot} canMakeTasks={Boolean(props.canMakeTasks) && !preview} />;
    }
    case "command":
      // «Чат» рисует полноэкранная рамка `NextChat` (холст «Чат C v2»), а не тело вкладки.
      return null;
    case "runs": {
      const retry = aiAgentHref(key, { tab: "runs", run: props.runId });
      if (props.runId) {
        const read = props.run;
        if (!read) return null;
        if (read.status === "missing") {
          return (
            <div data-testid="v3-aia-run-missing" className="rounded-card border border-border bg-surface">
              <EmptyState icon={SearchXIcon} title="Такого запуска нет." action={<Button variant="outline" asChild><Link href={aiAgentHref(key, { tab: "runs" })}>Вся история работы</Link></Button>} />
            </div>
          );
        }
        return read.status === "available"
          ? <NextRunDetail agentKey={key} agentTitle={detail.title} data={read.data} now={now} viewerMembershipId={props.viewerMembershipId} canAct={!preview} canStopAny={canEdit} canRun={canRun} />
          : failure(read, "запуск", retry);
      }
      const read = props.runs;
      if (!read) return null;
      if (read.status !== "available") return failure(read, "запуски", retry);
      const { runs, hasMore } = read.data;
      return <NextRuns agentKey={key} runs={runs.slice(0, props.runsLimit)} hasMore={hasMore || runs.length > props.runsLimit} limit={props.runsLimit} now={now} viewerMembershipId={props.viewerMembershipId} canRun={canRun} canAct={!preview} canStopAny={canEdit} />;
    }
    case "drafts": {
      const read = props.drafts;
      if (!read) return null;
      return read.status === "available"
        ? <NextDrafts agentKey={key} drafts={read.data.drafts} counts={read.data.counts} filter={props.draftsFilter} canManage={canManage && !preview} now={now} elsewhere={props.elsewhere} />
        : failure(read, "черновики", aiAgentHref(key, { tab: "drafts", show: props.draftsFilter === "all" ? "all" : null }));
    }
    case "instructions":
      return (
        <NextRules
          agentKey={key} configVersion={detail.configVersion} current={detail.instructionsOverride?.trim() ? detail.instructionsOverride : (defaults.instructions ?? "")}
          isOverride={Boolean(detail.instructionsOverride?.trim())} defaultText={defaults.instructions ?? ""} starter={defaults.starter ?? ""} prohibitions={defaults.prohibitions ?? ""}
          canEdit={canEdit} runtimeConfigured={runtimeConfigured}
        />
      );
    case "settings":
      // «Включён» и «Авто» живут только в шапке страницы: здесь второй пары переключателей нет.
      return (
        <div className="grid min-w-0 gap-4">
          {props.brain ? <BrainPanel agentKey={key} settings={props.brain} /> : null}
          <NextSettings
            detail={detail} defaultSchedulePrompt={defaults.schedulePrompt ?? null} canEdit={canEdit} canRunNow={canRun} runNowNote={runtimeConfigured ? blockedNote : null}
            whatsappCap={props.whatsappDailyCapCents ? {
              capCents: props.whatsappDailyCapCents,
              spentTodayCents: props.whatsappCapState?.spentCents ?? spentTodayCents(detail.charts.spendPerDay, Date.parse(now)),
              reservedCents: props.whatsappCapState?.reservedCents ?? 0,
            } : null}
            sync={{ agentKey: key, sync: detail.sync, enabled: detail.enabled, needsSync, runtimeConfigured, hasInstructions, canEdit: canEdit && !preview, now }}
          />
        </div>
      );
  }
}
