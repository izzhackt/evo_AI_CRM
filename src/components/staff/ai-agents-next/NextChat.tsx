"use client";

import { useRouter } from "next/navigation";
import type { ReactNode } from "react";

import { SetupAction } from "@/components/staff/ai-agents/AgentSetup";
import { CommandWorkspace } from "@/components/staff/ai-agents/CommandWorkspace";
import { AI_AGENT_STARTERS, aiAgentRoleLine } from "@/lib/v3/ai-agents-view";

import type { NextAgentPageProps } from "./agent-defaults";
import type { AgentGate } from "./agent-gate";
import { hubGlyph } from "./hub-model";

/**
 * Вкладка «Чат» страницы агента — на весь экран (решение владельца 27.11.2026, холст «Чат C v2» 28.11.2026). Пока эта рамка
 * на экране (`data-aia-full`), оболочка CRM прячет боковое меню, а на телефоне — строку с логотипом и панель вкладок
 * (staff.css): выход — «← ИИ-агенты» в панели чата. Данные, права и действия — прежние: чат `CommandWorkspace` получает свои
 * разговоры, условия запуска (`agentGate`), агентов роли для переключателя и черновики своих разговоров. Новые черновики,
 * которые увидел опрос, страница перечитывает сама (`router.refresh`): чат при этом не сбрасывается.
 */
export function NextChat({ props, gate, alerts }: Readonly<{ props: NextAgentPageProps; gate: AgentGate; alerts: ReactNode }>) {
  const router = useRouter();
  const { detail, now, canManage, preview, runtimeConfigured } = props;
  const key = detail.key;
  // Агенты выключены: клиентам уходит только то, что одобрил человек, — «Авто» и «Без черновика» не предлагаются и не обещаются.
  const off = props.power?.off === true;
  return (
    <main data-testid="v3-ai-agent-page" data-aia-full="" className="flex h-dvh min-h-0 w-full min-w-0 bg-bg">
      <div className="flex min-h-0 min-w-0 flex-1" data-testid="v3-aia-agent" data-tab="command">
        <CommandWorkspace
          agentKey={key} agentTitle={detail.title} autoSend={detail.autoSend && !off} canRun={gate.canRun} blockedNote={gate.blockedNote}
          noteAbove={!runtimeConfigured} canDirect={canManage && !preview && !off && key !== "b2b"} canMakeTasks={Boolean(props.canMakeTasks) && !preview} now={now}
          conversations={props.conversations ?? []} resume={off && props.resume ? { ...props.resume, sendAuthority: false } : props.resume} starters={AI_AGENT_STARTERS[key]}
          nextStep={gate.step ? <SetupAction step={gate.step} agentKey={key} configVersion={detail.configVersion} /> : null}
          glyph={hubGlyph(detail)} roleLine={aiAgentRoleLine(detail.roleLine)} agents={props.chat?.agents} drafts={props.chat?.drafts}
          canDecideDrafts={canManage && !preview} alerts={alerts} onDraftsChanged={() => router.refresh()}
        />
      </div>
    </main>
  );
}
